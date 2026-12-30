/* GreenThumbGames – Netzwerk-Schicht für Räume mit 1 Host und bis zu 3 Gästen
 *
 * Gleiches Prinzip wie in ChessVSCheckers/UltimateTTT (kein WebRTC, kein eigener Server):
 *   Tier 1: MQTT über Secure WebSockets, Tier 2: ntfy.sh über HTTPS (Port 443).
 *
 * Unterschied zu den 2-Spieler-Spielen: Der Host bleibt auf allen Relays, weil verschiedene
 * Gäste über verschiedene Relays kommen können. Jeder Gast sucht sich den Relay aus, auf dem
 * der Host zuerst antwortet, und bleibt dabei.
 *
 *   const room = GTRoom.create({ game, code, isHost, onMessage(msg), onStatus(status) });
 *   room.send(msg)          Gast -> Host
 *   room.send(msg, peerId)  Host -> ein Gast
 *   room.isSlow(peerId)     true, wenn die Verbindung über ntfy.sh läuft (Tageslimit!)
 *   room.close()
 *
 * onStatus: 'ready' (mind. ein Relay verbunden), 'linked' (Gast hat den Host gefunden),
 *           'lost' (Relay unterbrochen), 'failed' (nichts erreichbar)
 */
(function (global) {
  'use strict';

  const MQTT_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081'
  ];
  const NTFY_BASE = 'https://ntfy.sh/';
  const NTFY_DELAY = 3000;
  const FAIL_TIMEOUT = 25000;

  function uid(n) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function create(opts) {
    const isHost = !!opts.isHost;
    const topic = 'greenthumb-' + opts.game + '-v1-' + opts.code;
    const me = (isHost ? 'h-' : 'g-') + uid(12);

    const transports = [];
    const peers = new Map();  // nur Host: peerId -> Transport
    let locked = null;        // nur Gast
    let closed = false, ready = false, ntfyStarted = false;
    let ntfyTimer = null, failTimer = null;
    const seen = new Set(), seenOrder = [];

    const status = s => { if (!closed && opts.onStatus) opts.onStatus(s); };

    function onReady(t) {
      if (closed || t.dead) return;
      if (!ready) { ready = true; status('ready'); }
      if (isHost) { clearTimeout(failTimer); }
      else if (locked === t) status('linked');
    }

    function onDown(t) {
      if (closed || t.dead) return;
      if (locked === t) status('lost');
    }

    function onRaw(t, str) {
      if (closed || t.dead) return;
      let m;
      try { m = JSON.parse(str); } catch (e) { return; }
      if (!m || typeof m.id !== 'string' || typeof m.from !== 'string' || typeof m.type !== 'string') return;
      // Host hört nur auf Gäste, Gäste nur auf den Host
      if (!m.from.startsWith(isHost ? 'g-' : 'h-')) return;
      if (!isHost && m.to !== me) return;
      if (seen.has(m.id)) return;
      seen.add(m.id); seenOrder.push(m.id);
      if (seenOrder.length > 600) seen.delete(seenOrder.shift());

      if (isHost) {
        // Never let a late duplicate 'hello' on a slower broker overwrite an active transport
        // that the guest already locked onto!
        const cur = peers.get(m.from);
        if (!cur || !cur.ready || m.type !== 'hello') {
          peers.set(m.from, t);
        }
      } else if (!locked) {
        locked = t;
        clearTimeout(ntfyTimer); clearTimeout(failTimer);
        transports.forEach(x => { if (x !== t) x.close(); });
        status('linked');
      } else if (locked !== t) {
        return;
      }
      opts.onMessage(m);
    }

    function startMqtt() {
      if (typeof global.mqtt === 'undefined' || !global.mqtt.connect) return false;
      const dirTopic = isHost ? ('greenthumb-dir-v1-' + opts.code) : '';
      const dirFolder = (location.pathname || '').split('/').filter(Boolean);
      const gameFolder = dirFolder.length >= 2 ? dirFolder[dirFolder.length - 2] : '';
      const dirPayload = (isHost && gameFolder)
        ? JSON.stringify({ folder: gameFolder, href: gameFolder + '/index.html', ts: Date.now() })
        : '';
      MQTT_URLS.forEach(url => {
        const t = { slow: false, ready: false, dead: false, client: null };
        try {
          t.client = global.mqtt.connect(url, {
            clientId: 'gt-' + uid(12), clean: true, keepalive: 30,
            reconnectPeriod: 2000, connectTimeout: 6000
          });
        } catch (e) { return; }
        t.client.on('connect', () => {
          if (dirTopic && dirPayload) {
            try { t.client.publish(dirTopic, dirPayload, { qos: 0, retain: true }); } catch (e) {}
          }
          t.client.subscribe(topic, { qos: 0 }, err => {
            if (err || t.dead) return;
            t.ready = true; onReady(t);
          });
        });
        t.client.on('message', (_t, payload) => onRaw(t, payload.toString()));
        t.client.on('close', () => { if (t.ready) { t.ready = false; onDown(t); } });
        t.client.on('error', () => {});
        t.send = s => { try { t.client.publish(topic, s, { qos: 0 }); } catch (e) {} };
        t.close = () => {
          t.dead = true;
          try {
            if (dirTopic && t.client.connected) t.client.publish(dirTopic, '', { qos: 0, retain: true });
            t.client.end(false);
          } catch (e) {}
        };
        transports.push(t);
      });
      return true;
    }

    function startNtfy() {
      if (ntfyStarted || closed || typeof global.EventSource === 'undefined') return;
      ntfyStarted = true;
      const t = { slow: true, ready: false, dead: false, es: null };
      const open = () => {
        if (t.dead) return;
        try { t.es = new EventSource(NTFY_BASE + topic + '/sse'); } catch (e) { return; }
        t.es.onopen = () => { t.ready = true; onReady(t); };
        t.es.onmessage = e => {
          try {
            const d = JSON.parse(e.data);
            if (d && d.event === 'message' && typeof d.message === 'string') onRaw(t, d.message);
          } catch (err) {}
        };
        t.es.onerror = () => {
          if (t.dead) return;
          if (t.ready) { t.ready = false; onDown(t); }
          if (t.es.readyState === 2) { t.es.close(); setTimeout(open, 3000); }
        };
      };
      t.send = s => {
        try { fetch(NTFY_BASE + topic, { method: 'POST', body: s, keepalive: true }).catch(() => {}); } catch (e) {}
      };
      t.close = () => { t.dead = true; try { if (t.es) t.es.close(); } catch (e) {} };
      transports.push(t);
      open();
    }

    function send(msg, to) {
      if (closed) return;
      const s = JSON.stringify(Object.assign({}, msg, { id: uid(10), from: me, to }));
      if (isHost) {
        const t = peers.get(to);
        if (t && t.ready) {
          t.send(s);
        } else {
          // Fallback if peer's last transport momentarily dropped: try any ready transport
          transports.forEach(x => { if (x.ready && !x.dead) x.send(s); });
        }
      } else if (locked) {
        if (locked.ready) locked.send(s);
      } else {
        transports.forEach(t => { if (t.ready && !t.dead) t.send(s); });
      }
    }

    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(ntfyTimer); clearTimeout(failTimer);
      if (isHost && global.GTFreeJoin) {
        try { global.GTFreeJoin.clearOpenRoom(); } catch (e) {}
      }
      // kurz warten, damit Abschiedsnachrichten noch rausgehen
      transports.forEach(t => t.close());
    }

    if (isHost) {
      startMqtt();
      startNtfy();
    } else if (!startMqtt()) {
      startNtfy();
    } else {
      ntfyTimer = setTimeout(() => { if (!locked) startNtfy(); }, NTFY_DELAY);
    }
    failTimer = setTimeout(() => {
      if (isHost ? !ready : !locked) status('failed');
    }, isHost ? 12000 : FAIL_TIMEOUT);

    return {
      send,
      close,
      isLinked: () => !!locked,
      isSlow: peer => { const t = isHost ? peers.get(peer) : locked; return !!(t && t.slow); }
    };
  }

  global.GTRoom = { create };
})(window);
