/* Ultimate Tic Tac Toe – Netzwerk-Schicht (kein WebRTC, kein eigener Server)
 *
 * Tier 1: MQTT über Secure WebSockets (mqtt.js, öffentliche Broker)
 * Tier 2: ntfy.sh über HTTPS (Port 443): SSE zum Empfangen, POST zum Senden
 *
 * Ablauf:
 *  - Host hört auf allen Relays. Der Gast schickt "hello" über MQTT und schaltet nach 2,5 s
 *    ntfy.sh dazu, falls noch niemand geantwortet hat.
 *  - Sobald die erste passende Nachricht (Host: "hello", Gast: "start") auf einem Relay ankommt,
 *    wird dieser Relay "gelockt" und alle anderen werden geschlossen.
 *  - Jede Nachricht hat eine eindeutige id und einen Absender (from). Eigene Nachrichten und
 *    doppelte ids werden ignoriert.
 *
 * Nutzung:
 *   const net = UTTTNet.createRoomClient({ code, isHost, onMessage(msg), onState(state, why) });
 *   net.send({ type: '...' });  net.close(true);
 *
 * onState: 'ready' (mind. ein Relay verbunden), 'linked' (Gegenüber gefunden, Relay steht),
 *          'lost' (Relay des Spiels unterbrochen, verbindet automatisch neu),
 *          'failed' (nichts erreichbar; why = 'no-relay' | 'no-host')
 *
 * Für ein anderes Spiel: TOPIC_PREFIX ändern, damit sich Räume nicht überschneiden.
 */
(function (global) {
  'use strict';

  const TOPIC_PREFIX = 'greenthumb-uttt-v1-';
  const MQTT_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081'
  ];
  const NTFY_BASE = 'https://ntfy.sh/';

  const GUEST_NTFY_DELAY = 2500;   // Gast: ntfy dazuschalten, wenn bis dahin keine Antwort kam
  const HELLO_INTERVAL = 3000;     // Gast: "hello" wiederholen, bis der Host antwortet
  const HOST_READY_TIMEOUT = 12000;
  const GUEST_TIMEOUT = 25000;

  function uid(n) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function createRoomClient(opts) {
    const isHost = !!opts.isHost;
    const topic = TOPIC_PREFIX + opts.code;
    const me = uid(12);

    let transports = [];
    let locked = null, peerId = null, closed = false, everReady = false, ntfyStarted = false;
    let lastHello = null, helloTimer = null, fallbackTimer = null, failTimer = null;
    const seen = new Set(), seenOrder = [];

    const emit = (fn, a, b) => { try { if (opts[fn]) opts[fn](a, b); } catch (e) { console.error(e); } };
    const envelope = msg => Object.assign({}, msg, { id: uid(10), from: me });

    function remember(id) {
      seen.add(id); seenOrder.push(id);
      if (seenOrder.length > 500) seen.delete(seenOrder.shift());
    }

    /* ---------- gemeinsame Ereignisse der Transporte ---------- */
    function onReady(t) {
      if (closed || t.dead) return;
      if (failTimer && isHost) { clearTimeout(failTimer); failTimer = null; }
      if (!everReady) { everReady = true; emit('onState', 'ready'); }
      if (locked === t) emit('onState', 'linked');
      else if (!locked && !isHost && lastHello) t.send(lastHello);
    }

    function onDown(t) {
      if (closed || t.dead) return;
      if (locked === t) emit('onState', 'lost');
    }

    function lock(t, from) {
      locked = t; peerId = from;
      clearInterval(helloTimer); clearTimeout(fallbackTimer); clearTimeout(failTimer);
      helloTimer = fallbackTimer = failTimer = null;
      transports.forEach(x => { if (x !== t) x.close(); });
      transports = [t];
      emit('onState', 'linked');
    }

    function onRaw(t, str) {
      if (closed || t.dead) return;
      let m;
      try { m = JSON.parse(str); } catch (e) { return; }
      if (!m || typeof m !== 'object') return;
      if (typeof m.id !== 'string' || typeof m.from !== 'string' || typeof m.type !== 'string') return;
      if (m.from === me || seen.has(m.id)) return;
      remember(m.id);
      if (!locked) {
        if (m.type !== (isHost ? 'hello' : 'start')) return;
        lock(t, m.from);
      } else if (m.from !== peerId) {
        return;
      }
      emit('onMessage', m);
    }

    /* ---------- Tier 1: MQTT ---------- */
    function startMqtt() {
      if (typeof global.mqtt === 'undefined' || !global.mqtt.connect) return false;
      MQTT_URLS.forEach(url => {
        const t = { name: url, ready: false, dead: false, client: null };
        try {
          t.client = global.mqtt.connect(url, {
            clientId: 'gt-' + uid(12), clean: true, keepalive: 30,
            reconnectPeriod: 2000, connectTimeout: 6000
          });
        } catch (e) { return; }
        t.client.on('connect', () => {
          t.client.subscribe(topic, { qos: 0 }, err => {
            if (err || t.dead) return;
            t.ready = true; onReady(t);
          });
        });
        t.client.on('message', (_topic, payload) => onRaw(t, payload.toString()));
        t.client.on('close', () => { if (t.ready) { t.ready = false; onDown(t); } });
        t.client.on('error', () => {});
        t.send = s => { try { t.client.publish(topic, s, { qos: 0 }); } catch (e) {} };
        t.close = () => { t.dead = true; try { t.client.end(false); } catch (e) {} };
        transports.push(t);
      });
      return true;
    }

    /* ---------- Tier 2: ntfy.sh über HTTPS (Port 443) ---------- */
    function startNtfy() {
      if (ntfyStarted || closed) return;
      ntfyStarted = true;
      const t = { name: 'ntfy', ready: false, dead: false, es: null };
      t.start = () => {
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
          if (t.es.readyState === 2) { // dauerhaft geschlossen: selbst neu versuchen
            try { t.es.close(); } catch (err) {}
            setTimeout(t.start, 3000);
          }
        };
      };
      t.send = s => {
        try { fetch(NTFY_BASE + topic, { method: 'POST', body: s, keepalive: s.length < 60000 }).catch(() => {}); } catch (e) {}
      };
      t.close = () => { t.dead = true; try { if (t.es) t.es.close(); } catch (e) {} };
      transports.push(t);
      t.start();
    }

    /* ---------- Gast: hello ---------- */
    function helloRound() {
      if (closed || locked) return;
      lastHello = JSON.stringify(envelope({ type: 'hello' }));
      transports.forEach(t => { if (t.ready) t.send(lastHello); });
    }

    /* ---------- Senden / Schließen ---------- */
    function send(msg) {
      if (closed) return;
      const s = JSON.stringify(envelope(msg));
      if (locked) locked.send(s);
      else transports.forEach(t => { if (t.ready) t.send(s); });
    }

    function close(notifyLeave) {
      if (closed) return;
      if (notifyLeave && locked) { try { locked.send(JSON.stringify(envelope({ type: 'leave' }))); } catch (e) {} }
      closed = true;
      clearInterval(helloTimer); clearTimeout(fallbackTimer); clearTimeout(failTimer);
      transports.forEach(t => t.close());
      transports = [];
    }

    /* ---------- Start ---------- */
    if (isHost) {
      startMqtt();
      startNtfy();
      failTimer = setTimeout(() => { if (!everReady && !closed) emit('onState', 'failed', 'no-relay'); }, HOST_READY_TIMEOUT);
    } else {
      helloRound();
      const haveMqtt = startMqtt();
      if (!haveMqtt) startNtfy();
      else fallbackTimer = setTimeout(() => { if (!locked) startNtfy(); }, GUEST_NTFY_DELAY);
      helloTimer = setInterval(helloRound, HELLO_INTERVAL);
      failTimer = setTimeout(() => {
        if (locked || closed) return;
        emit('onState', 'failed', 'no-host');
        close(false);
      }, GUEST_TIMEOUT);
    }

    return { send, close };
  }

  global.UTTTNet = { createRoomClient };
})(window);
