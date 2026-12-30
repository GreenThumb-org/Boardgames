// ThumbPhone – Scalable Unlimited-Lobby Multiplayer Transport
// Uses MQTT over Secure WebSockets (Tier 1) with subtopic routing (/host, /bcast, /p/<id>)
// so 20–60+ player lobbies don't cross-flood guests, plus Port-443 ntfy.sh fallback (Tier 2)
// and automatic transparent packet chunking (>12 KB) so drawings never exceed broker frame limits.

export const TOPIC_PREFIX = 'greenthumb-thumbphone-v1-';
const CHUNK_SIZE = 11500;
const CHUNK_TTL_MS = 35000;
const MAX_SEEN = 2400;
const JOIN_RETRY_MS = 1600;
const JOIN_TIMEOUT_MS = 11000;
const HEARTBEAT_MS = 3500;
const STALE_Check_MS = 4000;
const OFFLINE_GRACE_MS = 15000;

export const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
];

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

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

export function getOrCreateTabPlayerId(code) {
  const key = 'gt_tp_pid_' + String(code || 'LOCAL').toUpperCase();
  try {
    const existing = sessionStorage.getItem(key);
    if (existing && existing.length >= 8) return existing;
    const fresh = 'P_' + randomId(10, 'abcdefghijklmnopqrstuvwxyz0123456789');
    sessionStorage.setItem(key, fresh);
    return fresh;
  } catch {
    return 'P_' + randomId(10, 'abcdefghijklmnopqrstuvwxyz0123456789');
  }
}

export class ThumbPhoneNet {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = opts.playerId || (this.isHost ? 'H_' + randomId(8) : getOrCreateTabPlayerId(this.code));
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

    this.clients = new Map();          // brokerId -> client
    this.connectedBrokers = new Set(); // brokerIds ready
    this.peerBrokers = new Map();      // peerId -> brokerId
    this.peerLastSeen = new Map();     // peerId -> timestamp
    this.activeBrokerId = null;        // Guest locks onto first responsive broker
    this.closed = false;
    this.welcomed = this.isHost;
    this._hasConnectedOnce = false;
    this._seq = 0;
    this._lastSentAt = 0;

    this.seenIds = new Set();
    this._seenQueue = [];
    this.chunkBuffers = new Map();     // cid -> { tot, got, parts, ts }

    this._joinRetryTimer = null;
    this._joinTimeoutTimer = null;
    this._hbTimer = setInterval(() => this._tickHeartbeat(), HEARTBEAT_MS);
    this._staleTimer = setInterval(() => this._tickStale(), STALE_Check_MS);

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
    this.onStatus('Verbinde mit Relays…');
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
      this.onError('Keine Netzwerk-Bibliothek verfügbar. Bitte Internetverbindung prüfen.');
      return;
    }

    if (!this.isHost) {
      this._startGuestJoinLoop();
    }
  }

  _connectBroker(broker, isFlatTopic = false) {
    try {
      const client = this.createTransport(broker.url, {
        clientId: `tp_${this.myId.slice(0, 10)}_${broker.id}_${randomId(4, 'abcdef0123456789')}`,
        clean: true,
        keepalive: 30,
        connectTimeout: 5500,
        reconnectPeriod: 2500
      });
      if (!client) return false;
      client._isFlat = isFlatTopic;
      this.clients.set(broker.id, client);

      const subs = isFlatTopic
        ? [this.baseTopic]
        : (this.isHost
            ? [this.topicHost]
            : [this.topicBcast, this.topicDirect(this.myId)]);

      const onReady = () => {
        if (this.closed) return;
        if (!this.isHost && this.welcomed && this.activeBrokerId && this.activeBrokerId !== broker.id) {
          this._closeBroker(broker.id);
          return;
        }
        this.connectedBrokers.add(broker.id);
        if (!this._hasConnectedOnce) {
          this._hasConnectedOnce = true;
          this.onStatus(this.isHost ? 'Lobby online & bereit' : 'Suche Raum…');
          this.onConnected();
        }
        if (!this.isHost && !this.welcomed) {
          this.sendToHost({ type: 'join', name: this.myName }, broker.id);
        }
      };

      const onConnect = () => {
        if (this.closed) {
          try { client.end(true); } catch {}
          return;
        }
        let pending = subs.length;
        let failed = false;
        subs.forEach((t) => {
          client.subscribe(t, { qos: 0 }, (err) => {
            if (err) failed = true;
            pending -= 1;
            if (pending <= 0 && !failed && !this.closed) onReady();
          });
        });
      };

      client.on('connect', onConnect);
      client.on('message', (_topic, buf) => {
        if (this.closed) return;
        const raw = typeof buf === 'string' ? buf : buf.toString();
        this._handleRawFrame(raw, broker.id);
      });
      client.on('error', () => {});

      if (client.connected && !this.connectedBrokers.has(broker.id)) {
        onConnect();
      }
      return true;
    } catch {
      return false;
    }
  }

  _startGuestJoinLoop() {
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);

    this._joinRetryTimer = setInterval(() => {
      if (this.closed || this.isHost || this.welcomed) {
        clearInterval(this._joinRetryTimer);
        return;
      }
      for (const bId of this.connectedBrokers) {
        this.sendToHost({ type: 'join', name: this.myName }, bId);
      }
    }, JOIN_RETRY_MS);

    this._joinTimeoutTimer = setTimeout(() => {
      if (!this.closed && !this.isHost && !this.welcomed) {
        clearInterval(this._joinRetryTimer);
        this.onError('Raum „' + this.code + '“ wurde nicht gefunden. Prüfe den Code oder frage den Host.');
      }
    }, JOIN_TIMEOUT_MS);
  }

  markWelcomed(brokerId) {
    if (this.isHost) return;
    this.welcomed = true;
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    if (brokerId && !this.activeBrokerId) {
      this.activeBrokerId = brokerId;
      for (const id of Array.from(this.clients.keys())) {
        if (id !== brokerId) this._closeBroker(id);
      }
      this.onStatus('Verbunden');
    }
  }

  _closeBroker(brokerId) {
    const c = this.clients.get(brokerId);
    if (c) {
      try { c.end(true); } catch {}
      this.clients.delete(brokerId);
    }
    this.connectedBrokers.delete(brokerId);
  }

  _handleRawFrame(raw, brokerId) {
    let env;
    try { env = JSON.parse(raw); } catch { return; }
    if (!env || env.from === this.myId) return;

    // Filter destination
    if (this.isHost) {
      if (env.to !== 'HOST') return;
    } else {
      if (env.to !== '*' && env.to !== this.myId) return;
    }

    // Reassemble chunked frames if needed
    if (env._tpChunk === 1) {
      const { cid, idx, tot, data } = env;
      if (!cid || !Number.isInteger(idx) || !Number.isInteger(tot) || tot < 2 || tot > 80) return;
      let entry = this.chunkBuffers.get(cid);
      if (!entry) {
        entry = { tot, got: 0, parts: new Array(tot), ts: Date.now() };
        this.chunkBuffers.set(cid, entry);
      }
      if (entry.parts[idx] === undefined) {
        entry.parts[idx] = data;
        entry.got += 1;
      }
      if (entry.got === entry.tot) {
        this.chunkBuffers.delete(cid);
        const fullStr = entry.parts.join('');
        let fullMsg;
        try { fullMsg = JSON.parse(fullStr); } catch { return; }
        this._dispatchMessage(fullMsg, brokerId);
      }
      return;
    }

    this._dispatchMessage(env, brokerId);
  }

  _dispatchMessage(msg, brokerId) {
    if (!msg || !this._markSeen(msg.id)) return;
    const now = Date.now();
    this.peerLastSeen.set(msg.from, now);

    // Host remembers fastest/active broker for each guest (avoid late duplicate join overwriting)
    if (this.isHost) {
      const prev = this.peerBrokers.get(msg.from);
      if (!prev || !this.connectedBrokers.has(prev) || msg.type !== 'join') {
        this.peerBrokers.set(msg.from, brokerId);
      }
    } else if (!this.welcomed && (msg.type === 'welcome' || msg.type === 'reject')) {
      if (msg.type === 'welcome') this.markWelcomed(brokerId);
    }

    if (msg.type === 'hb') return;
    this.onMessage(msg, brokerId);
  }

  _publishFrame(brokerId, subTopic, str, from, to) {
    const client = this.clients.get(brokerId);
    if (!client || (!client.connected && brokerId !== 'ntfy')) return false;
    const actualTopic = client._isFlat ? this.baseTopic : subTopic;

    if (str.length <= CHUNK_SIZE) {
      try {
        client.publish(actualTopic, str, { qos: 0 });
        return true;
      } catch {
        return false;
      }
    }

    // Split large message into safe ~11.5 KB chunks
    const tot = Math.ceil(str.length / CHUNK_SIZE);
    const cid = this._nextMsgId();
    for (let idx = 0; idx < tot; idx++) {
      const slice = str.slice(idx * CHUNK_SIZE, (idx + 1) * CHUNK_SIZE);
      const chunkEnv = JSON.stringify({
        _tpChunk: 1,
        cid,
        idx,
        tot,
        from,
        to,
        data: slice
      });
      try { client.publish(actualTopic, chunkEnv, { qos: 0 }); } catch {}
    }
    return true;
  }

  sendToHost(obj, specificBrokerId = null) {
    if (this.closed || this.isHost) return;
    const payload = { ...obj, id: obj.id || this._nextMsgId(), from: this.myId, to: 'HOST' };
    const str = JSON.stringify(payload);
    const targets = specificBrokerId
      ? [specificBrokerId]
      : (this.activeBrokerId && this.connectedBrokers.has(this.activeBrokerId)
          ? [this.activeBrokerId]
          : Array.from(this.connectedBrokers));

    let ok = false;
    for (const bId of targets) {
      if (this._publishFrame(bId, this.topicHost, str, this.myId, 'HOST')) ok = true;
    }
    if (ok) this._lastSentAt = Date.now();
  }

  sendToPlayer(targetPlayerId, obj, preferredBrokerId = null) {
    if (this.closed || !this.isHost || !targetPlayerId) return;
    const payload = { ...obj, id: obj.id || this._nextMsgId(), from: this.myId, to: targetPlayerId };
    const str = JSON.stringify(payload);

    const knownBroker = preferredBrokerId || this.peerBrokers.get(targetPlayerId);
    const targets = (knownBroker && this.connectedBrokers.has(knownBroker))
      ? [knownBroker]
      : Array.from(this.connectedBrokers).filter(id => id !== 'ntfy' || this.connectedBrokers.size === 1);

    const subTopic = this.topicDirect(targetPlayerId);
    for (const bId of targets) {
      this._publishFrame(bId, subTopic, str, this.myId, targetPlayerId);
    }
    this._lastSentAt = Date.now();
  }

  broadcast(obj) {
    if (this.closed || !this.isHost) return;
    const payload = { ...obj, id: obj.id || this._nextMsgId(), from: this.myId, to: '*' };
    const str = JSON.stringify(payload);

    // Only publish to ntfy if at least one peer is actually on ntfy (saves ntfy daily quota!)
    const anyPeerOnNtfy = Array.from(this.peerBrokers.values()).includes('ntfy');
    for (const bId of this.connectedBrokers) {
      if (bId === 'ntfy' && !anyPeerOnNtfy && this.connectedBrokers.size > 1) continue;
      this._publishFrame(bId, this.topicBcast, str, this.myId, '*');
    }
    this._lastSentAt = Date.now();
  }

  _tickHeartbeat() {
    if (this.closed) return;
    const now = Date.now();
    // Prune stale incomplete chunks
    for (const [cid, entry] of this.chunkBuffers.entries()) {
      if (now - entry.ts > CHUNK_TTL_MS) this.chunkBuffers.delete(cid);
    }
    if (now - this._lastSentAt < HEARTBEAT_MS * 0.75) return;
    if (this.isHost) {
      this.broadcast({ type: 'hb' });
    } else if (this.welcomed) {
      this.sendToHost({ type: 'hb' });
    }
  }

  _tickStale() {
    if (this.closed || !this.isHost) return;
    const now = Date.now();
    for (const [pid, ts] of Array.from(this.peerLastSeen.entries())) {
      if (now - ts > OFFLINE_GRACE_MS) {
        this.peerLastSeen.delete(pid);
        this.onPeerOffline(pid);
      }
    }
  }

  touchPeer(pid) {
    if (pid) this.peerLastSeen.set(pid, Date.now());
  }

  forgetPeer(pid) {
    this.peerLastSeen.delete(pid);
    this.peerBrokers.delete(pid);
  }

  close() {
    if (this.closed) return;
    try {
      if (this.isHost) this.broadcast({ type: 'room_closed' });
      else if (this.welcomed) this.sendToHost({ type: 'leave' });
    } catch {}
    this.closed = true;
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    clearInterval(this._hbTimer);
    clearInterval(this._staleTimer);
    setTimeout(() => {
      for (const id of Array.from(this.clients.keys())) this._closeBroker(id);
      this.clients.clear();
      this.connectedBrokers.clear();
    }, 120);
  }
}
