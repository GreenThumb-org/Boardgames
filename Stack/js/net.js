// Stack – 1–6 Player Online Multiplayer Relay
// Uses MQTT/WSS across 3 public brokers with automatic Port-443 HTTPS (ntfy.sh) fallback.

import { MAX_PLAYERS, PLAYER_COLORS } from './engine.js';

export const TOPIC_PREFIX = 'greenthumb-stack-v1-';
const MAX_SEEN = 600;
const JOIN_RETRY_MS = 1400;
const JOIN_TIMEOUT_MS = 14000;
const HEARTBEAT_MS = 2800;
const STALE_MS = 14000;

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

export class StackNetClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Spieler').slice(0, 14);

    this.onStatus = opts.onStatus || (() => {});
    this.onError = opts.onError || (() => {});
    this.onWelcome = opts.onWelcome || (() => {});
    this.onLobby = opts.onLobby || (() => {});
    this.onStart = opts.onStart || (() => {});
    this.onTower = opts.onTower || (() => {});
    this.onTeamDrop = opts.onTeamDrop || (() => {});
    this.onRematch = opts.onRematch || (() => {});
    this.onBackLobby = opts.onBackLobby || (() => {});

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.connected = new Set();
    this.activeBroker = null;
    this.seen = new Set();
    this.seenOrder = [];
    this.closed = false;
    this.joined = this.isHost;

    // Host authoritative lobby state
    this.mode = 'ffa'; // 'ffa' | 'team'
    this.players = new Map(); // id -> { id, name, slot, color, team, isHost, lastSeen }

    if (this.isHost) {
      this.players.set(this.myId, {
        id: this.myId,
        name: this.myName,
        slot: 0,
        color: PLAYER_COLORS[0],
        team: 'blue',
        isHost: true,
        lastSeen: Date.now()
      });
    }

    this._connect();
  }

  _connect() {
    this.onStatus('Verbinde mit Relays…');
    const mqttGlobal = typeof window !== 'undefined' ? window.mqtt : null;

    const attachClient = (id, client) => {
      if (!client) return;
      this.clients.set(id, client);
      client.on('connect', () => {
        if (this.closed) return;
        client.subscribe(this.topic, { qos: 0 }, (err) => {
          if (err || this.closed) return;
          this.connected.add(id);
          if (!this.activeBroker) this.activeBroker = id;
          this.onStatus(id === 'ntfy' ? 'Verbunden (HTTPS)' : 'Verbunden');
          if (this.isHost) {
            this.broadcastLobby();
          } else if (!this.joined) {
            this._sendJoin();
          }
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
            clientId: `gt-stack-${this.myId}-${uid(4)}`,
            clean: true,
            keepalive: 25,
            reconnectPeriod: 4000,
            connectTimeout: 7000
          });
          attachClient(b.id, c);
        } catch {}
      }
    }

    // Port-443 HTTPS fallback (ntfy.sh) if MQTT brokers haven't connected within 2.5s
    this._ntfyTimer = setTimeout(() => {
      if (this.closed || this.connected.size > 0) return;
      if (typeof window !== 'undefined' && window.GTMenu?.createNtfyClient) {
        const ntfy = window.GTMenu.createNtfyClient();
        if (ntfy) attachClient('ntfy', ntfy);
      }
    }, 2500);

    // Join retry + timeout for Guests
    if (!this.isHost) {
      this._joinRetry = setInterval(() => {
        if (!this.joined && !this.closed && this.connected.size > 0) this._sendJoin();
      }, JOIN_RETRY_MS);
      this._joinTimeout = setTimeout(() => {
        if (!this.joined && !this.closed) {
          this.onError('Raum nicht gefunden oder Host nicht erreichbar.');
        }
      }, JOIN_TIMEOUT_MS);
    } else {
      // Host timeout if zero relays connect at all
      this._hostTimeout = setTimeout(() => {
        if (!this.closed && this.connected.size === 0) {
          this.onError('Verbindung zum Multiplayer-Relay fehlgeschlagen.');
        }
      }, JOIN_TIMEOUT_MS);
    }

    // Heartbeat & stale-player pruning
    this._hbTimer = setInterval(() => {
      if (this.closed || this.connected.size === 0) return;
      this.send({ type: 'hb' });
      if (this.isHost) {
        const now = Date.now();
        let changed = false;
        for (const [id, p] of this.players.entries()) {
          if (id === this.myId) continue;
          if (now - p.lastSeen > STALE_MS) {
            this.players.delete(id);
            changed = true;
          }
        }
        if (changed) this.broadcastLobby();
      }
    }, HEARTBEAT_MS);
  }

  _sendJoin() {
    this.send({ type: 'join', name: this.myName });
  }

  send(payload) {
    if (this.closed) return;
    const msg = { ...payload, from: this.myId, mid: uid(7) };
    const raw = JSON.stringify(msg);
    this._markSeen(msg.mid);

    // Publish to active broker (or all connected brokers if host broadcasting important state)
    const targets = (this.isHost || payload.type === 'join')
      ? Array.from(this.connected)
      : (this.activeBroker && this.connected.has(this.activeBroker) ? [this.activeBroker] : Array.from(this.connected).slice(0, 1));

    for (const bid of targets) {
      const c = this.clients.get(bid);
      if (c && c.connected) {
        try { c.publish(this.topic, raw, { qos: 0 }); } catch {}
      }
    }
  }

  _markSeen(mid) {
    if (!mid) return false;
    if (this.seen.has(mid)) return true;
    this.seen.add(mid);
    this.seenOrder.push(mid);
    if (this.seenOrder.length > MAX_SEEN) {
      const old = this.seenOrder.shift();
      this.seen.delete(old);
    }
    return false;
  }

  _handleMessage(brokerId, msg) {
    if (!msg || !msg.type || msg.from === this.myId) return;
    if (msg.mid && this._markSeen(msg.mid)) return;

    if (this.isHost) {
      const p = this.players.get(msg.from);
      if (p) p.lastSeen = Date.now();

      if (msg.type === 'join') {
        if (!this.players.has(msg.from)) {
          if (this.players.size >= MAX_PLAYERS) {
            this.send({ type: 'full', to: msg.from });
            return;
          }
          const slot = this.players.size;
          const blueCount = Array.from(this.players.values()).filter((x) => x.team === 'blue').length;
          const orangeCount = Array.from(this.players.values()).filter((x) => x.team === 'orange').length;
          this.players.set(msg.from, {
            id: msg.from,
            name: String(msg.name || 'Spieler').slice(0, 14),
            slot,
            color: PLAYER_COLORS[slot % PLAYER_COLORS.length],
            team: blueCount <= orangeCount ? 'blue' : 'orange',
            isHost: false,
            lastSeen: Date.now()
          });
        }
        this.send({ type: 'welcome', to: msg.from });
        this.broadcastLobby();
        return;
      }

      if (msg.type === 'leave') {
        if (this.players.delete(msg.from)) this.broadcastLobby();
        return;
      }

      if (msg.type === 'switch_team') {
        const target = this.players.get(msg.from);
        if (target && (msg.team === 'blue' || msg.team === 'orange')) {
          target.team = msg.team;
          this.broadcastLobby();
        }
        return;
      }

      if (msg.type === 'team_drop') {
        this.onTeamDrop(msg.from, msg);
        return;
      }

      if (msg.type === 'tower') {
        this.onTower(msg.from, msg.tower);
        return;
      }
      return;
    }

    // Guest message handling
    if (msg.type === 'full' && msg.to === this.myId) {
      this.onError('Raum ist voll (max. 6 Spieler).');
      return;
    }

    if (msg.type === 'welcome' && msg.to === this.myId && !this.joined) {
      this.joined = true;
      this.activeBroker = brokerId;
      clearInterval(this._joinRetry);
      clearTimeout(this._joinTimeout);
      this.onWelcome({ myId: this.myId });
      return;
    }

    if (msg.type === 'lobby') {
      if (!this.joined && (msg.players || []).some((p) => p.id === this.myId)) {
        this.joined = true;
        this.activeBroker = brokerId;
        clearInterval(this._joinRetry);
        clearTimeout(this._joinTimeout);
        this.onWelcome({ myId: this.myId });
      }
      this.mode = msg.mode || 'ffa';
      this.players = new Map((msg.players || []).map((p) => [p.id, p]));
      this.onLobby({ mode: this.mode, players: Array.from(this.players.values()) });
      return;
    }

    if (msg.type === 'start') {
      this.onStart(msg);
      return;
    }

    if (msg.type === 'tower') {
      this.onTower(msg.from, msg.tower);
      return;
    }

    if (msg.type === 'rematch') {
      this.onRematch(msg);
      return;
    }

    if (msg.type === 'back_lobby') {
      this.onBackLobby();
    }
  }

  // Host helpers
  setMode(mode) {
    if (!this.isHost) return;
    this.mode = mode === 'team' ? 'team' : 'ffa';
    this.broadcastLobby();
  }

  setPlayerTeam(playerId, team) {
    if (!this.isHost) return;
    const p = this.players.get(playerId);
    if (!p || (team !== 'blue' && team !== 'orange')) return;
    p.team = team;
    this.broadcastLobby();
  }

  requestSwitchTeam(team) {
    if (this.isHost) {
      this.setPlayerTeam(this.myId, team);
    } else {
      this.send({ type: 'switch_team', team });
    }
  }

  broadcastLobby() {
    if (!this.isHost) return;
    const list = Array.from(this.players.values()).map((p, idx) => ({
      id: p.id,
      name: p.name,
      slot: idx,
      color: PLAYER_COLORS[idx % PLAYER_COLORS.length],
      team: p.team || (idx % 2 === 0 ? 'blue' : 'orange'),
      isHost: !!p.isHost
    }));
    this.send({ type: 'lobby', mode: this.mode, players: list });
    this.onLobby({ mode: this.mode, players: list });
  }

  broadcastStart(payload) {
    if (!this.isHost) return;
    this.send({ type: 'start', ...payload });
  }

  broadcastTower(towerSummary) {
    this.send({ type: 'tower', tower: towerSummary });
  }

  sendTeamDrop(teamId, pos, dir, level) {
    this.send({ type: 'team_drop', teamId, pos, dir, level });
  }

  broadcastRematch(payload) {
    if (!this.isHost) return;
    this.send({ type: 'rematch', ...payload });
  }

  broadcastBackLobby() {
    if (!this.isHost) return;
    this.send({ type: 'back_lobby' });
  }

  close() {
    if (this.closed) return;
    try { this.send({ type: 'leave' }); } catch {}
    this.closed = true;
    clearTimeout(this._ntfyTimer);
    clearTimeout(this._joinTimeout);
    clearTimeout(this._hostTimeout);
    clearInterval(this._joinRetry);
    clearInterval(this._hbTimer);
    for (const c of this.clients.values()) {
      try { c.end(true); } catch {}
    }
    this.clients.clear();
    this.connected.clear();
  }
}
