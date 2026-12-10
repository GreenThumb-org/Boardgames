// Amoung Thumb – 4–10 Player Real-Time Multiplayer over MQTT over Secure WebSockets (WSS)
// Works on 100% static hosting (GitHub Pages) with no backend server.

import { MAX_PLAYERS } from './gameState.js';
import { getFirstFreeColor, canClaimColor, sanitizeWearables } from './cosmetics.js';

export const TOPIC_PREFIX = 'greenthumb-amoungthumb-v1-';
const MAX_SEEN = 1000;
const JOIN_RETRY_MS = 1500;
const JOIN_TIMEOUT_MS = 9000;
const HEARTBEAT_INTERVAL_MS = 2500;
const HEARTBEAT_IDLE_MS = 2000;
const STALE_PLAYER_MS = 11000;

export const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
];

function uid(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint8Array(len);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
    return s;
  }
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function generateRoomCode() {
  return uid(5);
}

export class AmongNetClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Thumb').slice(0, 14);

    this.onConnected = opts.onConnected || (() => {});
    this.onWelcome = opts.onWelcome || (() => {});
    this.onRoster = opts.onRoster || (() => {});
    this.onSettings = opts.onSettings || (() => {});
    this.onMatchStart = opts.onMatchStart || (() => {});
    this.onRemoteMove = opts.onRemoteMove || (() => {});
    this.onGameEvent = opts.onGameEvent || (() => {});
    this.onHostCommand = opts.onHostCommand || (() => {});
    this.onPlayerLeave = opts.onPlayerLeave || (() => {});
    this.onError = opts.onError || (() => {});
    this.onStatus = opts.onStatus || (() => {});

    this.createTransport = typeof opts.createTransport === 'function'
      ? opts.createTransport
      : ((url, mqttOpts) => {
          if (url === 'ntfy://fallback') {
            return (typeof window !== 'undefined' && window.GTMenu?.createNtfyClient) ? window.GTMenu.createNtfyClient() : null;
          }
          const mqttGlobal = typeof window !== 'undefined' ? window.mqtt : globalThis.mqtt;
          return mqttGlobal ? mqttGlobal.connect(url, mqttOpts) : null;
        });

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.connectedBrokers = new Set();
    this.peerBrokers = new Map();
    this.activeBrokerId = null;
    this.closed = false;

    this._seq = 0;
    this._hasConnectedOnce = false;
    this._welcomed = this.isHost;
    this._lastOutboundAt = Date.now();
    this.seenIds = new Set();
    this._seenQueue = [];

    this.players = new Map();
    if (this.isHost) {
      this.players.set(this.myId, {
        id: this.myId,
        name: this.myName,
        isHost: true,
        color: 'red',
        wearables: sanitizeWearables({}),
        lastSeen: Date.now()
      });
    }

    this._cleanupTimer = setInterval(() => this._pruneStale(), 3000);
    this._heartbeatTimer = setInterval(() => this._sendHeartbeat(), HEARTBEAT_INTERVAL_MS);
    this._joinRetryTimer = null;
    this._joinTimeoutTimer = null;
    this._connectTimeoutTimer = null;

    this._connect();
  }

  _nextMsgId() {
    this._seq += 1;
    return `${this.myId}_${this._seq}_${uid(4)}`;
  }

  _markSeen(msgId) {
    if (!msgId) return true;
    if (this.seenIds.has(msgId)) return false;
    this.seenIds.add(msgId);
    this._seenQueue.push(msgId);
    while (this._seenQueue.length > MAX_SEEN) {
      this.seenIds.delete(this._seenQueue.shift());
    }
    return true;
  }

  _connect() {
    this.onStatus('Verbinde mit Relay...');
    let startedAny = false;
    for (const broker of MQTT_BROKERS) {
      if (this.closed) return;
      if (this._connectBroker(broker)) startedAny = true;
    }
    const startNtfy = () => {
      if (!this.closed && !this.clients.has('ntfy')) {
        if (this._connectBroker({ id: 'ntfy', url: 'ntfy://fallback' })) startedAny = true;
      }
    };
    if (this.isHost || !startedAny) {
      startNtfy();
    } else {
      setTimeout(() => { if (!this.closed && this.connectedBrokers.size === 0) startNtfy(); }, 2500);
    }
    if (!startedAny) {
      this.onError('MQTT-Bibliothek konnte nicht geladen werden.');
      return;
    }
    if (!this.isHost) this._startGuestJoinTimers();
    this._connectTimeoutTimer = setTimeout(() => {
      if (!this.closed && this.connectedBrokers.size === 0) {
        this.onError('Verbindung zum Multiplayer-Relay fehlgeschlagen.');
      }
    }, 14000);
  }

  _connectBroker(broker) {
    try {
      const client = this.createTransport(broker.url, {
        clientId: `at_${this.myId}_${broker.id}_${Math.random().toString(16).slice(2, 6)}`,
        clean: true,
        connectTimeout: 5000,
        reconnectPeriod: 3000
      });
      if (!client) return false;
      this.clients.set(broker.id, client);

      const onSubscribed = () => {
        if (this.closed) return;
        if (!this.isHost && this._welcomed && this.activeBrokerId && this.activeBrokerId !== broker.id) {
          this._closeBroker(broker.id);
          return;
        }
        this.connectedBrokers.add(broker.id);
        if (!this._hasConnectedOnce) {
          this._hasConnectedOnce = true;
          this.onStatus(this.isHost ? `Verbunden (${broker.id})` : 'Suche Host...');
          this.onConnected();
        }
        if (!this.isHost && !this._welcomed) {
          this._send({ type: 'join', name: this.myName }, { brokerId: broker.id });
        }
      };

      const onConnect = () => {
        if (this.closed) { try { client.end(true); } catch {} return; }
        client.subscribe(this.topic, { qos: 0 }, (err) => {
          if (!err && !this.closed) onSubscribed();
        });
      };

      client.on('connect', onConnect);
      client.on('message', (_topic, payload) => {
        if (this.closed) return;
        let msg;
        try { msg = JSON.parse(payload.toString()); } catch { return; }
        if (!msg || msg.from === this.myId) return;
        if (msg.to && msg.to !== this.myId) return;
        if (!this._markSeen(msg.id)) return;
        this.peerBrokers.set(msg.from, broker.id);
        this._handleMessage(msg, broker.id);
      });
      client.on('error', () => {});

      if (client.connected && !this.connectedBrokers.has(broker.id)) onConnect();
      return true;
    } catch {
      return false;
    }
  }

  _startGuestJoinTimers() {
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    this._joinRetryTimer = setInterval(() => {
      if (this.closed || this.isHost || this._welcomed) {
        clearInterval(this._joinRetryTimer);
        return;
      }
      for (const brokerId of this.connectedBrokers) {
        this._send({ type: 'join', name: this.myName }, { brokerId });
      }
    }, JOIN_RETRY_MS);

    this._joinTimeoutTimer = setTimeout(() => {
      if (!this.closed && !this.isHost && !this._welcomed) {
        clearInterval(this._joinRetryTimer);
        this.onError('Kein Host im Raum gefunden (Zeitüberschreitung).');
      }
    }, JOIN_TIMEOUT_MS);
  }

  _closeBroker(brokerId) {
    const client = this.clients.get(brokerId);
    if (client) {
      try { client.end(true); } catch {}
      this.clients.delete(brokerId);
    }
    this.connectedBrokers.delete(brokerId);
  }

  _closeUnusedBrokers(keepId) {
    for (const id of Array.from(this.clients.keys())) {
      if (id !== keepId) this._closeBroker(id);
    }
  }

  _getBroadcastBrokers() {
    if (!this.isHost && this.activeBrokerId) {
      return this.connectedBrokers.has(this.activeBrokerId) ? [this.activeBrokerId] : [];
    }
    return Array.from(this.connectedBrokers);
  }

  _send(obj, opts = {}) {
    if (this.closed) return;
    const payload = { ...obj, from: this.myId, id: obj.id || this._nextMsgId() };
    const str = JSON.stringify(payload);

    let targets = [];
    if (opts.brokerId) {
      if (this.connectedBrokers.has(opts.brokerId)) targets = [opts.brokerId];
    } else if (payload.to && this.peerBrokers.has(payload.to)) {
      const b = this.peerBrokers.get(payload.to);
      targets = this.connectedBrokers.has(b) ? [b] : this._getBroadcastBrokers();
    } else {
      targets = this._getBroadcastBrokers();
    }

    let sent = false;
    for (const bId of targets) {
      const client = this.clients.get(bId);
      if (!client || !client.connected) continue;
      try { client.publish(this.topic, str, { qos: 0 }); sent = true; } catch {}
    }
    if (sent) this._lastOutboundAt = Date.now();
  }

  _relayToOtherBrokers(msg, sourceBrokerId) {
    if (!this.isHost || this.closed) return;
    const str = JSON.stringify(msg);
    for (const bId of this.connectedBrokers) {
      if (bId === sourceBrokerId) continue;
      const client = this.clients.get(bId);
      if (!client || !client.connected) continue;
      try { client.publish(this.topic, str, { qos: 0 }); } catch {}
    }
  }

  _sendHeartbeat() {
    if (this.closed) return;
    if (!this.isHost && !this._welcomed) return;
    if (Date.now() - this._lastOutboundAt > HEARTBEAT_IDLE_MS) {
      this._send({ type: 'hb' });
    }
  }

  _rebuildPlayers(list, now) {
    this.players.clear();
    for (const p of list || []) {
      if (!p || !p.id) continue;
      this.players.set(p.id, { ...p, lastSeen: now });
    }
  }

  _handleMessage(msg, brokerId) {
    const now = Date.now();
    if (this.players.has(msg.from)) {
      this.players.get(msg.from).lastSeen = now;
    }

    switch (msg.type) {
      case 'hb':
        break;

      case 'join': {
        if (!this.isHost) return;
        if (this.players.size >= MAX_PLAYERS && !this.players.has(msg.from)) {
          this._send({ type: 'full', to: msg.from }, { brokerId });
          return;
        }
        const prev = this.players.get(msg.from);
        this.players.set(msg.from, {
          id: msg.from,
          name: String(msg.name || 'Thumb').slice(0, 14),
          isHost: false,
          color: prev ? prev.color : getFirstFreeColor(this.players, msg.from),
          wearables: prev ? prev.wearables : sanitizeWearables({}),
          lastSeen: now
        });
        const list = Array.from(this.players.values());
        this._send({ type: 'welcome', to: msg.from, players: list }, { brokerId });
        this._send({ type: 'roster', players: list });
        this.onRoster(list);
        break;
      }

      case 'full': {
        clearInterval(this._joinRetryTimer);
        clearTimeout(this._joinTimeoutTimer);
        this.onError(`Raum ist voll (max. ${MAX_PLAYERS} Spieler).`);
        this.close();
        break;
      }

      case 'welcome': {
        if (this.isHost) return;
        const first = !this._welcomed;
        this._welcomed = true;
        clearInterval(this._joinRetryTimer);
        clearTimeout(this._joinTimeoutTimer);
        if (!this.activeBrokerId) {
          this.activeBrokerId = brokerId;
          this._closeUnusedBrokers(brokerId);
          this.onStatus(`Verbunden (${brokerId})`);
        }
        this._rebuildPlayers(msg.players, now);
        const list = Array.from(this.players.values());
        if (first) this.onWelcome({ players: list });
        else this.onRoster(list);
        break;
      }

      case 'roster': {
        if (this.isHost) return;
        const prevIds = new Set(this.players.keys());
        this._rebuildPlayers(msg.players, now);
        for (const id of prevIds) {
          if (!this.players.has(id) && id !== this.myId) {
            this.peerBrokers.delete(id);
            this.onPlayerLeave(id);
          }
        }
        this.onRoster(Array.from(this.players.values()));
        break;
      }

      case 'cosmetic_req': {
        if (!this.isHost) return;
        const p = this.players.get(msg.from);
        if (!p) return;
        if (msg.color && canClaimColor(msg.color, msg.from, this.players)) {
          p.color = msg.color;
        }
        if (msg.wearables) {
          p.wearables = sanitizeWearables(msg.wearables);
        }
        const list = Array.from(this.players.values());
        this._send({ type: 'roster', players: list });
        this.onRoster(list);
        break;
      }

      case 'settings': {
        if (!this.isHost && msg.settings) {
          this.onSettings(msg.settings);
        }
        break;
      }

      case 'move': {
        if (msg.mv) {
          this.onRemoteMove(msg.from, msg.mv);
          if (this.isHost) this._relayToOtherBrokers(msg, brokerId);
        }
        break;
      }

      case 'cmd': {
        if (this.isHost) {
          this.onHostCommand(msg.from, msg.cmd);
        }
        break;
      }

      case 'evt': {
        if (!this.isHost && msg.evt) {
          this.onGameEvent(msg.evt);
        }
        break;
      }

      case 'leave': {
        if (this.players.delete(msg.from)) {
          this.peerBrokers.delete(msg.from);
          this.onPlayerLeave(msg.from);
          const list = Array.from(this.players.values());
          if (this.isHost) this._send({ type: 'roster', players: list });
          this.onRoster(list);
        }
        break;
      }
    }
  }

  _pruneStale() {
    if (this.closed) return;
    const now = Date.now();
    for (const [id, p] of Array.from(this.players.entries())) {
      if (id === this.myId) continue;
      if (now - (p.lastSeen || 0) > STALE_PLAYER_MS) {
        this.players.delete(id);
        this.peerBrokers.delete(id);
        this.onPlayerLeave(id);
        const list = Array.from(this.players.values());
        if (this.isHost) this._send({ type: 'roster', players: list });
        this.onRoster(list);
      }
    }
  }

  requestCosmetic({ color, wearables }) {
    if (this.closed) return;
    if (this.isHost) {
      const me = this.players.get(this.myId);
      if (!me) return;
      if (color && canClaimColor(color, this.myId, this.players)) me.color = color;
      if (wearables) me.wearables = sanitizeWearables(wearables);
      const list = Array.from(this.players.values());
      this._send({ type: 'roster', players: list });
      this.onRoster(list);
    } else {
      this._send({ type: 'cosmetic_req', color, wearables });
    }
  }

  broadcastSettings(settings) {
    if (!this.isHost || this.closed) return;
    this._send({ type: 'settings', settings });
  }

  sendMove(mv) {
    if (this.closed || (!this.isHost && !this._welcomed)) return;
    this._send({ type: 'move', mv });
  }

  sendCommand(cmd) {
    if (this.closed) return;
    this._send({ type: 'cmd', cmd });
  }

  broadcastEvent(evt, toId = null) {
    if (!this.isHost || this.closed) return;
    const payload = toId ? { type: 'evt', to: toId, evt } : { type: 'evt', evt };
    this._send(payload);
  }

  close() {
    if (this.closed) return;
    try { this._send({ type: 'leave' }); } catch {}
    this.closed = true;
    clearInterval(this._cleanupTimer);
    clearInterval(this._heartbeatTimer);
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    clearTimeout(this._connectTimeoutTimer);
    for (const id of Array.from(this.clients.keys())) this._closeBroker(id);
    this.clients.clear();
    this.connectedBrokers.clear();
  }
}
