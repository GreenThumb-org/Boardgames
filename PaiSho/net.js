/* Skud Pai Sho – Dual-tier room transport (MQTT over WSS + ntfy.sh Port-443 HTTPS fallback)
 *
 * Mirrors UltimateTTT/net.js with an isolated TOPIC_PREFIX so Pai Sho rooms
 * never collide with other games on GreenThumbGames.
 */
(function (global) {
  'use strict';

  const TOPIC_PREFIX = 'greenthumb-paisho-v1-';
  const MQTT_URLS = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081'
  ];
  const NTFY_BASE = 'https://ntfy.sh/';

  const GUEST_NTFY_DELAY = 2500;
  const HELLO_INTERVAL = 3000;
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
          if (t.es.readyState === 2) {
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

    function helloRound() {
      if (closed || locked) return;
      lastHello = JSON.stringify(envelope({ type: 'hello' }));
      transports.forEach(t => { if (t.ready) t.send(lastHello); });
    }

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

  global.PaiShoNet = { createRoomClient };
})(window);
