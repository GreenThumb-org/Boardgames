// Pascheln – 2–6 Player Online Relay (MQTT/WSS + Port-443 ntfy.sh HTTPS Fallback)

import { MAX_PLAYERS, PLAYER_COLORS } from './engine.js';

export const TOPIC_PREFIX = 'greenthumb-pascheln-v1-';
const MAX_SEEN = 500;
const JOIN_RETRY_MS = 1400;
const JOIN_TIMEOUT_MS = 14000;

export const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
];

function uid(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function generateRoomCode() {
  return uid(5);
}

export class PaschelnNetClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Spieler').slice(0, 14);

    this.onStatus = opts.onStatus || (() => {});
    this.onError = opts.onError || (() => {});
    this.onLobby = opts.onLobby || (() => {});
    this.onStart = opts.onStart || (() => {});
    this.onAction = opts.onAction || (() => {});
    this.onBackLobby = opts.onBackLobby || (() => {});

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.connected = new Set();
    this.activeBroker = null;
    this.seen = new Set();
    this.seenOrder = [];
    this.closed = false;
    this.joined = this.isHost;

    this.startLives = 3;
    this.players = this.isHost
      ? [{ id: this.myId, name: this.myName, color: PLAYER_COLORS[0], isHost: true, isBot: false }]
      : [];

    this._connect();
  }

  _connect() {
    this.onStatus('Verbinde mit Relays…');
    const mqttGlobal = typeof window !== 'undefined' ? window.mqtt : null;

    const attach = (id, client) => {
      if (!client) return;
      this.clients.set(id, client);
      client.on('connect', () => {
        if (this.closed) return;
        client.subscribe(this.topic, { qos: 0 }, (err) => {
          if (err || this.closed) return;
          this.connected.add(id);
          if (!this.activeBroker || this.activeBroker === 'ntfy') this.activeBroker = id;
          this.onStatus(id === 'ntfy' ? 'Verbunden (HTTPS)' : 'Verbunden');
          if (this.isHost) this.broadcastLobby();
          else if (!this.joined) this._send({ type: 'join', name: this.myName });
        });
      });
      client.on('message', (_t, payload) => {
        if (this.closed) return;
        try {
          const msg = JSON.parse(typeof payload === 'string' ? payload : payload.toString());
          this._handleMessage(id, msg);
        } catch {}
      });
      client.on('error', () => {});
    };

    if (mqttGlobal && typeof mqttGlobal.connect === 'function') {
      for (const b of MQTT_BROKERS) {
        try {
          const c = mqttGlobal.connect(b.url, {
            clientId: `gt-pa-${this.myId}-${uid(4)}`,
            clean: true,
            keepalive: 25,
            reconnectPeriod: 4000,
            connectTimeout: 7000
          });
          attach(b.id, c);
        } catch {}
      }
    }

    this._ntfyTimer = setTimeout(() => {
      if (this.closed || this.connected.size > 0) return;
      if (typeof window !== 'undefined' && window.GTMenu?.createNtfyClient) {
        const ntfy = window.GTMenu.createNtfyClient();
        if (ntfy) attach('ntfy', ntfy);
      }
    }, 2500);

    if (!this.isHost) {
      this._joinRetry = setInterval(() => {
        if (!this.joined && !this.closed && this.connected.size > 0) {
          this._send({ type: 'join', name: this.myName });
        }
      }, JOIN_RETRY_MS);
      this._joinTimeout = setTimeout(() => {
        if (!this.joined && !this.closed) {
          this.onError('Raum nicht gefunden oder Host nicht erreichbar.');
        }
      }, JOIN_TIMEOUT_MS);
    } else {
      this._hostTimeout = setTimeout(() => {
        if (!this.closed && this.connected.size === 0) {
          this.onError('Verbindung zum Multiplayer-Relay fehlgeschlagen.');
        }
      }, JOIN_TIMEOUT_MS);
    }
  }

  _markSeen(mid) {
    if (!mid) return false;
    if (this.seen.has(mid)) return true;
    this.seen.add(mid);
    this.seenOrder.push(mid);
    if (this.seenOrder.length > MAX_SEEN) this.seen.delete(this.seenOrder.shift());
    return false;
  }

  _send(payload) {
    if (this.closed) return;
    const msg = { ...payload, from: this.myId, mid: uid(7) };
    const raw = JSON.stringify(msg);
    this._markSeen(msg.mid);

    const targets = Array.from(this.connected);
    for (const bid of targets) {
      const c = this.clients.get(bid);
      if (c && c.connected) {
        try { c.publish(this.topic, raw, { qos: 0 }); } catch {}
      }
    }
  }

  _handleMessage(brokerId, msg) {
    if (!msg || !msg.type || msg.from === this.myId) return;
    if (msg.mid && this._markSeen(msg.mid)) return;

    if (this.isHost) {
      if (msg.type === 'join') {
        if (!this.players.some((p) => p.id === msg.from)) {
          if (this.players.length >= MAX_PLAYERS) {
            this._send({ type: 'full', to: msg.from });
            return;
          }
          const idx = this.players.length;
          this.players.push({
            id: msg.from,
            name: String(msg.name || 'Spieler').slice(0, 14),
            color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
            isHost: false,
            isBot: false
          });
        }
        this._send({ type: 'welcome', to: msg.from });
        this.broadcastLobby();
        return;
      }
      if (msg.type === 'leave') {
        this.players = this.players.filter((p) => p.id !== msg.from);
        this.broadcastLobby();
        return;
      }
      if (msg.type === 'act') {
        // Relay action to all peers & apply locally
        this._send({ type: 'act', action: msg.action, actorId: msg.from });
        this.onAction(msg.from, msg.action);
      }
      return;
    }

    // Guest
    if (msg.type === 'full' && msg.to === this.myId) {
      this.onError('Raum ist voll (max. 6 Spieler).');
      return;
    }
    if (msg.type === 'welcome' && msg.to === this.myId && !this.joined) {
      this.joined = true;
      this.activeBroker = brokerId;
      clearInterval(this._joinRetry);
      clearTimeout(this._joinTimeout);
      return;
    }
    if (msg.type === 'lobby') {
      if (!this.joined && (msg.players || []).some((p) => p.id === this.myId)) {
        this.joined = true;
        this.activeBroker = brokerId;
        clearInterval(this._joinRetry);
        clearTimeout(this._joinTimeout);
      }
      this.startLives = msg.startLives || 3;
      this.players = msg.players || [];
      this.onLobby({ players: this.players, startLives: this.startLives });
      return;
    }
    if (msg.type === 'start') {
      this.onStart(msg);
      return;
    }
    if (msg.type === 'act') {
      if (msg.actorId === this.myId) return;
      this.onAction(msg.actorId || msg.from, msg.action);
      return;
    }
    if (msg.type === 'back_lobby') {
      this.onBackLobby();
    }
  }

  setStartLives(n) {
    if (!this.isHost) return;
    this.startLives = Number(n) || 3;
    this.broadcastLobby();
  }

  broadcastLobby() {
    if (!this.isHost) return;
    this._send({ type: 'lobby', players: this.players, startLives: this.startLives });
    this.onLobby({ players: this.players, startLives: this.startLives });
  }

  broadcastStart(payload) {
    if (!this.isHost) return;
    this._send({ type: 'start', ...payload });
  }

  sendAction(action) {
    this._send({ type: 'act', action, actorId: this.myId });
  }

  broadcastBackLobby() {
    if (!this.isHost) return;
    this._send({ type: 'back_lobby' });
  }

  close() {
    if (this.closed) return;
    try { this._send({ type: 'leave' }); } catch {}
    this.closed = true;
    clearTimeout(this._ntfyTimer);
    clearTimeout(this._joinTimeout);
    clearTimeout(this._hostTimeout);
    clearInterval(this._joinRetry);
    for (const c of this.clients.values()) {
      try { c.end(true); } catch {}
    }
    this.clients.clear();
    this.connected.clear();
  }
}
