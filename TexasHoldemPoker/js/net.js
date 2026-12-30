// TexasHoldemPoker – Zero-Backend Multiplayer Transport (2–6 Players)
// Tier 1: Multi-broker MQTT over Secure WebSockets with private per-seat subtopics (/host, /bcast, /p/<id>)
// Tier 2: Port-443 HTTPS SSE/POST fallback (ntfy.sh) via shared/menu-helpers.js

export const TOPIC_PREFIX = 'greenthumb-texasholdem-v1-';

export const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
];

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_SEEN = 1800;
const JOIN_RETRY_MS = 1600;
const JOIN_TIMEOUT_MS = 12000;
const HEARTBEAT_MS = 3500;
const STALE_CHECK_MS = 4000;
const OFFLINE_GRACE_MS = 15000;

export function randomId(len = 8, alphabet = CODE_CHARS) {
  let out = '';
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c && typeof c.getRandomValues === 'function') {
    const arr = new Uint8Array(len);
    c.getRandomValues(arr);
    for (let i = 0; i < len; i++) out += alphabet[arr[i] % alphabet.length];
    return out;
  }
  for (let i = 0; i < len; i++) out += alphabet[Math.floor(Math.random() * alphabet.length)];
  return out;
}

export function generateRoomCode() {
  return randomId(5, CODE_CHARS);
}

export function getOrCreateTabPlayerId(code, isHost = false) {
  const rolePrefix = isHost ? 'H_' : 'P_';
  const key = `gt_poker_pid_${isHost ? 'HOST' : 'GUEST'}_${String(code || 'LOCAL').toUpperCase()}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const fresh = rolePrefix + randomId(10, 'abcdefghijklmnopqrstuvwxyz0123456789');
    sessionStorage.setItem(key, fresh);
    return fresh;
  } catch {
    return rolePrefix + randomId(10, 'abcdefghijklmnopqrstuvwxyz0123456789');
  }
}

export class PokerNet {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = opts.playerId || getOrCreateTabPlayerId(this.code, this.isHost);
    this.myName = String(opts.name || 'Spieler').trim().slice(0, 18) || 'Spieler';

    this.onStatus = opts.onStatus || (() => {});
    this.onError = opts.onError || (() => {});
    this.onConnected = opts.onConnected || (() => {});
    this.onMessage = opts.onMessage || (() => {});
    this.onPeerOffline = opts.onPeerOffline || (() => {});

    this.createTransport = typeof opts.createTransport === 'function'
      ? opts.createTransport
      : ((url, mqttOpts) => {
          if (url === 'ntfy://fallback') {
            return (typeof window !== 'undefined' && window.GTMenu?.createNtfyClient)
              ? window.GTMenu.createNtfyClient()
              : null;
          }
          const m = typeof window !== 'undefined' ? window.mqtt : globalThis.mqtt;
          return m && typeof m.connect === 'function' ? m.connect(url, mqttOpts) : null;
        });

    this.baseTopic = TOPIC_PREFIX + this.code;
    this.topicHost = this.baseTopic + '/host';
    this.topicBcast = this.baseTopic + '/bcast';
    this.topicDirect = (pid) => `${this.baseTopic}/p/${pid}`;

    this.clients = new Map();
    this.connectedBrokers = new Set();
    this.peerBrokers = new Map();
    this.peerLastSeen = new Map();
    this.activeBrokerId = null;
    this.closed = false;
    this.welcomed = this.isHost;
    this._hasConnectedOnce = false;
    this._seq = 0;

    this.seenIds = new Set();
    this._seenQueue = [];

    this._joinRetryTimer = null;
    this._joinTimeoutTimer = null;
    this._hbTimer = setInterval(() => this._tickHeartbeat(), HEARTBEAT_MS);
    this._staleTimer = setInterval(() => this._tickStale(), STALE_CHECK_MS);

    this._connectAll();
  }

  _nextMsgId() {
    this._seq += 1;
    return `${this.myId}_${this._seq}_${randomId(4, 'abcdefghijklmnopqrstuvwxyz0123456789')}`;
  }

  _markSeen(id) {
    if (!id) return true;
    if (this.seenIds.has(id)) return false;
    this.seenIds.add(id);
    this._seenQueue.push(id);
    while (this._seenQueue.length > MAX_SEEN) {
      this.seenIds.delete(this._seenQueue.shift());
    }
    return true;
  }

  _connectAll() {
    this.onStatus('Verbinde mit Salon-Servern…');
    let started = false;
    for (const broker of MQTT_BROKERS) {
      if (this._connectBroker(broker, false)) started = true;
    }

    const startNtfy = () => {
      if (this.closed || this.clients.has('ntfy')) return;
      if (this._connectBroker({ id: 'ntfy', url: 'ntfy://fallback' }, true)) {
        started = true;
      }
    };

    if (this.isHost || !started) {
      startNtfy();
    } else {
      setTimeout(() => {
        if (!this.closed && !this.welcomed) startNtfy();
      }, 2800);
    }

    if (!started) {
      this.onError('Netzwerk-Bibliothek nicht erreichbar. Bitte Verbindung prüfen.');
      return;
    }

    if (!this.isHost) {
      this._joinRetryTimer = setInterval(() => {
        if (this.closed || this.welcomed) {
          clearInterval(this._joinRetryTimer);
          this._joinRetryTimer = null;
          return;
        }
        this.sendToHost('join', { name: this.myName });
      }, JOIN_RETRY_MS);

      this._joinTimeoutTimer = setTimeout(() => {
        if (!this.closed && !this.welcomed) {
          this.onError(`Kein aktiver Pokertisch mit Code „${this.code}“ gefunden.`);
        }
      }, JOIN_TIMEOUT_MS);
    }
  }

  _connectBroker(broker, isSingleTopicFallback = false) {
    const client = this.createTransport(broker.url, {
      clientId: 'gtpk_' + randomId(10, 'abcdefghijklmnopqrstuvwxyz0123456789'),
      clean: true,
      keepalive: 25,
      reconnectPeriod: 2500,
      connectTimeout: 6000
    });
    if (!client) return false;

    client._isSingleTopic = isSingleTopicFallback;
    this.clients.set(broker.id, client);

    client.on('connect', () => {
      if (this.closed) return;
      const subs = isSingleTopicFallback
        ? [this.baseTopic]
        : (this.isHost ? [this.topicHost] : [this.topicBcast, this.topicDirect(this.myId)]);

      let pending = subs.length;
      const onSubDone = () => {
        pending -= 1;
        if (pending > 0 || this.closed) return;
        this.connectedBrokers.add(broker.id);

        if (this.isHost) {
          this.onStatus('Salon bereit');
          if (!this._hasConnectedOnce) {
            this._hasConnectedOnce = true;
            this.onConnected();
          }
        } else if (!this.welcomed) {
          this.onStatus('Suche Pokertisch…');
          this.sendToHost('join', { name: this.myName }, broker.id);
        } else if (this.activeBrokerId === broker.id) {
          this.onStatus('Verbunden');
          this.sendToHost('join', { name: this.myName }, broker.id);
        }
      };

      for (const t of subs) {
        client.subscribe(t, { qos: 0 }, () => onSubDone());
      }
    });

    client.on('message', (_topic, rawPayload) => {
      if (this.closed) return;
      if (!this.isHost && this.activeBrokerId && this.activeBrokerId !== broker.id) return;

      let str = '';
      try {
        str = typeof rawPayload === 'string'
          ? rawPayload
          : new TextDecoder().decode(rawPayload);
      } catch {
        str = String(rawPayload || '');
      }
      if (!str) return;

      let pkt;
      try {
        pkt = JSON.parse(str);
      } catch {
        return;
      }
      if (!pkt || pkt.sender === this.myId) return;
      if (pkt.target && pkt.target !== this.myId) return;
      if (!this._markSeen(pkt.id)) return;

      this._handleEnvelope(broker.id, pkt);
    });

    client.on('error', () => {});
    return true;
  }

  _handleEnvelope(brokerId, pkt) {
    const sender = pkt.sender;
    if (this.isHost) {
      if (!String(sender || '').startsWith('P_')) return;
      const cur = this.peerBrokers.get(sender);
      if (!cur || !this.connectedBrokers.has(cur) || pkt.type !== 'join') {
        this.peerBrokers.set(sender, brokerId);
      }
      this.peerLastSeen.set(sender, Date.now());
    } else {
      if (!String(sender || '').startsWith('H_')) return;
      this.peerLastSeen.set(sender, Date.now());

      if (!this.welcomed) {
        this.welcomed = true;
        this.activeBrokerId = brokerId;
        clearInterval(this._joinRetryTimer);
        clearTimeout(this._joinTimeoutTimer);
        this._joinRetryTimer = null;
        this._joinTimeoutTimer = null;

        for (const [id, c] of this.clients.entries()) {
          if (id !== brokerId) {
            try { c.end(true); } catch {}
            this.clients.delete(id);
            this.connectedBrokers.delete(id);
          }
        }
        this.onStatus('Am Tisch verbunden');
        if (!this._hasConnectedOnce) {
          this._hasConnectedOnce = true;
          this.onConnected();
        }
      }
    }

    if (pkt.type === 'hb') return;
    this.onMessage(pkt.type, pkt.payload || {}, sender);
  }

  _publishRaw(topic, strPayload, preferredBrokerId = null) {
    if (this.closed) return;
    const sendOn = (bid) => {
      const c = this.clients.get(bid);
      if (!c) return false;
      const actualTopic = c._isSingleTopic ? this.baseTopic : topic;
      try {
        c.publish(actualTopic, strPayload, { qos: 0, retain: false });
        return true;
      } catch {
        return false;
      }
    };

    if (preferredBrokerId && this.connectedBrokers.has(preferredBrokerId)) {
      if (sendOn(preferredBrokerId)) return;
    }

    if (!this.isHost && this.activeBrokerId && this.connectedBrokers.has(this.activeBrokerId)) {
      if (sendOn(this.activeBrokerId)) return;
    }

    let sent = false;
    for (const bid of this.connectedBrokers) {
      if (bid === 'ntfy' && sent) continue;
      if (sendOn(bid)) sent = true;
    }
  }

  _sendPacket(topic, type, payload = {}, target = null, preferredBrokerId = null) {
    if (this.closed) return;
    const msgId = this._nextMsgId();
    const raw = JSON.stringify({
      id: msgId,
      sender: this.myId,
      target: target || null,
      type,
      payload
    });
    this._publishRaw(topic, raw, preferredBrokerId);
  }

  sendToHost(type, payload = {}, preferredBrokerId = null) {
    this._sendPacket(this.topicHost, type, payload, null, preferredBrokerId);
  }

  sendToPeer(peerId, type, payload = {}) {
    const preferred = this.peerBrokers.get(peerId) || null;
    this._sendPacket(this.topicDirect(peerId), type, payload, peerId, preferred);
  }

  broadcast(type, payload = {}) {
    if (this.isHost) {
      for (const bid of this.connectedBrokers) {
        if (bid === 'ntfy') {
          const usesNtfy = Array.from(this.peerBrokers.values()).includes('ntfy');
          if (!usesNtfy) continue;
        }
        const msgId = this._nextMsgId();
        const raw = JSON.stringify({
          id: msgId,
          sender: this.myId,
          target: null,
          type,
          payload
        });
        this._publishRaw(this.topicBcast, raw, bid);
      }
    }
  }

  _tickHeartbeat() {
    if (this.closed) return;
    if (this.isHost) {
      if (this.peerBrokers.size > 0) this.broadcast('hb', { t: Date.now() });
    } else if (this.welcomed) {
      this.sendToHost('hb', { t: Date.now() });
    }
  }

  _tickStale() {
    if (this.closed || !this.isHost) return;
    const now = Date.now();
    for (const [pid, seenAt] of this.peerLastSeen.entries()) {
      if (now - seenAt > OFFLINE_GRACE_MS) {
        this.peerLastSeen.delete(pid);
        this.onPeerOffline(pid);
      }
    }
  }

  destroy() {
    if (this.closed) return;
    this.closed = true;
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    clearInterval(this._hbTimer);
    clearInterval(this._staleTimer);
    for (const c of this.clients.values()) {
      try { c.end(true); } catch {}
    }
    this.clients.clear();
    this.connectedBrokers.clear();
  }
}
