/* Chess vs Checkers – Online-Relay-Transport (MQTT over WSS + ntfy.sh Port-443 Fallback)
 *
 * Warum kein WebRTC/PeerJS?
 *   WebRTC scheitert ohne dedizierten TURN-Server oft bei VPNs, Symmetric NAT, Mobilfunk (CGNAT)
 *   und restriktiven WLANs. Dieser Transport nutzt ausschließlich ausgehende TLS-Verbindungen
 *   (wss:// und https://) und funktioniert dadurch geräte-, netzwerk- und VPN-übergreifend
 *   auf statischem Hosting wie GitHub Pages.
 */
(function (global) {
  'use strict';

  const TOPIC_PREFIX = 'greenthumb-cvc-v2-';
  const MQTT_BROKERS = [
    { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
    { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
    { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
  ];
  const NTFY_BASE = 'https://ntfy.sh';

  function uid(len) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    if (global.crypto && global.crypto.getRandomValues) {
      const buf = new Uint8Array(len);
      global.crypto.getRandomValues(buf);
      for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
      return s;
    }
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function createRoomClient(opts) {
    const code = String(opts.code || '').trim().toUpperCase();
    const isHost = !!opts.isHost;
    const topic = TOPIC_PREFIX + code;
    const myId = (isHost ? 'h_' : 'g_') + uid(10);

    const onReady = opts.onReady || function () {};
    const onMessage = opts.onMessage || function () {};
    const onStatus = opts.onStatus || function () {};
    const onError = opts.onError || function () {};

    const relays = Object.create(null); // id -> relay handle
    const seenIds = new Set();
    const seenOrder = [];
    let activeRelayId = null;
    let closed = false;
    let readyFired = false;
    let fallbackTimer = null;
    let timeoutTimer = null;

    function rememberId(id) {
      if (!id) return true;
      if (seenIds.has(id)) return false;
      seenIds.add(id);
      seenOrder.push(id);
      if (seenOrder.length > 500) {
        const old = seenOrder.shift();
        seenIds.delete(old);
      }
      return true;
    }

    function handleIncoming(relayId, raw) {
      if (closed) return;
      let msg;
      try {
        msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch (e) {
        return;
      }
      if (!msg || typeof msg !== 'object' || msg.v !== 2) return;
      if (msg.from === myId) return;
      if (msg.to && msg.to !== myId) return;
      if (!rememberId(msg.id)) return;
      onMessage(msg, relayId);
    }

    function markReady(relayId) {
      if (closed || readyFired) return;
      readyFired = true;
      onReady(relayId);
    }

    function closeRelay(id) {
      const r = relays[id];
      if (!r) return;
      delete relays[id];
      try { r.close(); } catch (e) {}
    }

    function lockRelay(relayId) {
      if (closed) return;
      activeRelayId = relayId;
      Object.keys(relays).forEach(id => {
        if (id !== relayId) closeRelay(id);
      });
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
    }

    function startMqttRelay(broker, onConnectSend) {
      if (closed || typeof global.mqtt === 'undefined' || relays[broker.id]) return;
      let client;
      try {
        client = global.mqtt.connect(broker.url, {
          clientId: 'cvc_' + myId + '_' + uid(4),
          clean: true,
          protocolVersion: 4,
          connectTimeout: 5000,
          reconnectPeriod: 2500,
          keepalive: 30
        });
      } catch (e) {
        return;
      }

      let subscribed = false;
      const handle = {
        id: broker.id,
        connected: false,
        send(payloadStr) {
          if (!subscribed) return false;
          try {
            client.publish(topic, payloadStr, { qos: 1, retain: false });
            return true;
          } catch (e) {
            return false;
          }
        },
        close() {
          subscribed = false;
          try { client.end(true); } catch (e) {}
        }
      };
      relays[broker.id] = handle;

      client.on('connect', () => {
        if (closed || !relays[broker.id]) return;
        handle.connected = true;
        client.subscribe(topic, { qos: 1 }, err => {
          if (err || closed || !relays[broker.id]) return;
          subscribed = true;
          markReady(broker.id);
          if (activeRelayId === broker.id) onStatus('connected', broker.id);
          if (onConnectSend) onConnectSend(handle);
        });
      });

      client.on('reconnect', () => {
        if (!closed && activeRelayId === broker.id) onStatus('reconnecting', broker.id);
      });

      client.on('offline', () => {
        if (!closed && activeRelayId === broker.id) onStatus('reconnecting', broker.id);
      });

      client.on('message', (t, payload) => {
        if (t !== topic) return;
        handleIncoming(broker.id, payload.toString());
      });

      client.on('error', () => {
        // Fehler wird still behandelt; andere Relays/Fallback übernehmen
      });
    }

    function startNtfyRelay(onConnectSend) {
      if (closed || relays.ntfy || typeof global.EventSource === 'undefined') return;
      let es = null;
      let lastNtfyId = null;
      let openedOnce = false;
      let reconnectTimer = null;

      const handle = {
        id: 'ntfy',
        connected: false,
        send(payloadStr, useKeepalive) {
          try {
            fetch(NTFY_BASE + '/' + encodeURIComponent(topic), {
              method: 'POST',
              body: payloadStr,
              keepalive: !!useKeepalive
            }).catch(() => {});
            return true;
          } catch (e) {
            return false;
          }
        },
        close() {
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          if (es) { try { es.close(); } catch (e) {} es = null; }
        }
      };
      relays.ntfy = handle;

      function openStream() {
        if (closed || !relays.ntfy) return;
        let url = NTFY_BASE + '/' + encodeURIComponent(topic) + '/sse';
        if (lastNtfyId) url += '?since=' + encodeURIComponent(lastNtfyId);
        es = new global.EventSource(url);

        es.onopen = () => {
          if (closed || !relays.ntfy) return;
          handle.connected = true;
          markReady('ntfy');
          if (activeRelayId === 'ntfy') onStatus('connected', 'ntfy');
          if (!openedOnce) {
            openedOnce = true;
            if (onConnectSend) onConnectSend(handle);
          }
        };

        es.onmessage = ev => {
          if (closed || !relays.ntfy) return;
          let wrapper;
          try { wrapper = JSON.parse(ev.data); } catch (e) { return; }
          if (!wrapper || wrapper.event !== 'message') return;
          if (wrapper.id) lastNtfyId = wrapper.id;
          handleIncoming('ntfy', wrapper.message);
        };

        es.onerror = () => {
          if (closed || !relays.ntfy) return;
          handle.connected = false;
          if (activeRelayId === 'ntfy') onStatus('reconnecting', 'ntfy');
          try { es.close(); } catch (e) {}
          es = null;
          reconnectTimer = setTimeout(openStream, 2000);
        };
      }

      openStream();
    }

    function send(msgObj, targetRelayId, useKeepalive) {
      if (closed) return false;
      const envelope = Object.assign({}, msgObj, {
        v: 2,
        id: uid(12),
        from: myId
      });
      const payloadStr = JSON.stringify(envelope);
      const rId = targetRelayId || activeRelayId;
      if (rId && relays[rId]) {
        return relays[rId].send(payloadStr, useKeepalive);
      }
      let sent = false;
      Object.keys(relays).forEach(id => {
        if (relays[id].send(payloadStr, useKeepalive)) sent = true;
      });
      return sent;
    }

    function start() {
      if (isHost) {
        // Host lauscht auf allen verfügbaren Relays (inkl. Port-443-Fallback),
        // damit der Gast unabhängig von seinem Netzwerk/VPN sofort durchkommt.
        MQTT_BROKERS.forEach(b => startMqttRelay(b));
        startNtfyRelay();
        timeoutTimer = setTimeout(() => {
          if (!closed && !readyFired) {
            onError('no-relay', 'Verbindung zum Spielserver fehlgeschlagen. Bitte Internetverbindung prüfen.');
          }
        }, 10000);
      } else {
        // Gast probiert zuerst schnelle MQTT-WSS-Relays.
        const helloPayload = () => JSON.stringify({
          v: 2,
          id: uid(12),
          from: myId,
          type: 'hello'
        });
        const sendHello = handle => handle.send(helloPayload());

        if (typeof global.mqtt !== 'undefined') {
          MQTT_BROKERS.forEach(b => startMqttRelay(b, sendHello));
          // Wenn nach 2,5s kein MQTT-Host geantwortet hat (z. B. Port 8081/8084/8884 blockiert),
          // automatisch Port-443-HTTPS-Fallback (ntfy.sh) aktivieren.
          fallbackTimer = setTimeout(() => {
            if (!closed && !activeRelayId) startNtfyRelay(sendHello);
          }, 2500);
        } else {
          // Falls CDN blockiert ist, direkt über Port-443-Fallback verbinden.
          startNtfyRelay(sendHello);
        }

        timeoutTimer = setTimeout(() => {
          if (!closed && !activeRelayId) {
            onError('timeout', 'Kein Host mit diesem Code gefunden. Prüfe den Code und ob dein Freund auf der Warteseite ist.');
          }
        }, 12000);
      }
    }

    function close() {
      if (closed) return;
      closed = true;
      if (fallbackTimer) { clearTimeout(fallbackTimer); fallbackTimer = null; }
      if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      Object.keys(relays).forEach(closeRelay);
    }

    return {
      myId,
      start,
      send,
      lockRelay,
      close,
      isLocked: () => !!activeRelayId
    };
  }

  global.CvCNet = { createRoomClient };
})(typeof window !== 'undefined' ? window : globalThis);
