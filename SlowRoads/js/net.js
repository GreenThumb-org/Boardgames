// 4-Player Real-Time Multiplayer over MQTT over Secure WebSockets (WSS)
// Works on 100% static hosting (GitHub Pages) with no backend server.

const TOPIC_PREFIX = 'greenthumb-slowroads-v1-';
const MAX_PLAYERS = 4;

const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
];

function uid(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  if (window.crypto && window.crypto.getRandomValues) {
    const buf = new Uint8Array(len);
    window.crypto.getRandomValues(buf);
    for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
    return s;
  }
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function generateRoomCode() {
  return uid(5);
}

export class MultiplayerClient {
  constructor(opts) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = opts.name || 'Fahrer';
    this.myColor = opts.color || '#d9534f';
    this.seed = opts.seed || 'slowroads';
    this.sky = opts.sky || 'golden';

    this.onConnected = opts.onConnected || (() => {});
    this.onWelcome = opts.onWelcome || (() => {});
    this.onRoster = opts.onRoster || (() => {});
    this.onRemoteState = opts.onRemoteState || (() => {});
    this.onSkyChange = opts.onSkyChange || (() => {});
    this.onPlayerLeave = opts.onPlayerLeave || (() => {});
    this.onError = opts.onError || (() => {});
    this.onStatus = opts.onStatus || (() => {});

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.activeBrokerId = null;
    this.closed = false;

    // Roster map: id -> { id, name, color, isHost, lastSeen }
    this.players = new Map();
    if (this.isHost) {
      this.players.set(this.myId, {
        id: this.myId,
        name: this.myName,
        color: this.myColor,
        isHost: true,
        lastSeen: Date.now()
      });
    }

    this._cleanupTimer = setInterval(() => this._pruneStale(), 3000);
    this._connect();
  }

  _connect() {
    if (!window.mqtt) {
      this.onError('MQTT-Bibliothek konnte nicht geladen werden.');
      return;
    }

    this.onStatus('Verbinde mit Relay...');

    for (const broker of MQTT_BROKERS) {
      if (this.closed) return;
      try {
        const client = window.mqtt.connect(broker.url, {
          clientId: `sr_${this.myId}_${Math.random().toString(16).slice(2, 6)}`,
          clean: true,
          connectTimeout: 5000,
          reconnectPeriod: 3000
        });

        this.clients.set(broker.id, client);

        client.on('connect', () => {
          if (this.closed) {
            client.end(true);
            return;
          }
          client.subscribe(this.topic, { qos: 0 }, (err) => {
            if (err || this.closed) return;
            if (!this.activeBrokerId) {
              this.activeBrokerId = broker.id;
              this._closeUnusedBrokers(broker.id);
              this.onStatus(`Verbunden (${broker.id})`);
              this.onConnected();
              if (!this.isHost) {
                this._send({
                  type: 'join',
                  name: this.myName,
                  color: this.myColor
                });
              }
            }
          });
        });

        client.on('message', (_topic, payload) => {
          if (this.closed) return;
          let msg;
          try {
            msg = JSON.parse(payload.toString());
          } catch {
            return;
          }
          if (!msg || msg.from === this.myId) return;
          if (msg.to && msg.to !== this.myId) return;
          this._handleMessage(msg);
        });

        client.on('error', () => {
          // Handled by fallback / other brokers
        });
      } catch {
        // Ignore individual broker failure
      }
    }

    // Timeout if no broker connects within 7s
    setTimeout(() => {
      if (!this.closed && !this.activeBrokerId) {
        this.onError('Verbindung zum Multiplayer-Relay fehlgeschlagen.');
      }
    }, 7000);
  }

  _closeUnusedBrokers(keepId) {
    for (const [id, client] of this.clients.entries()) {
      if (id !== keepId) {
        try {
          client.end(true);
        } catch {}
        this.clients.delete(id);
      }
    }
  }

  _send(obj) {
    if (this.closed || !this.activeBrokerId) return;
    const client = this.clients.get(this.activeBrokerId);
    if (!client || !client.connected) return;
    obj.from = this.myId;
    try {
      client.publish(this.topic, JSON.stringify(obj), { qos: 0 });
    } catch {}
  }

  _handleMessage(msg) {
    const now = Date.now();
    if (this.players.has(msg.from)) {
      this.players.get(msg.from).lastSeen = now;
    }

    switch (msg.type) {
      case 'join': {
        if (!this.isHost) return;
        if (this.players.size >= MAX_PLAYERS && !this.players.has(msg.from)) {
          this._send({ type: 'full', to: msg.from });
          return;
        }
        this.players.set(msg.from, {
          id: msg.from,
          name: String(msg.name || 'Fahrer').slice(0, 14),
          color: msg.color || '#3b82f6',
          isHost: false,
          lastSeen: now
        });
        const list = Array.from(this.players.values());
        this._send({
          type: 'welcome',
          to: msg.from,
          seed: this.seed,
          sky: this.sky,
          players: list
        });
        this._send({ type: 'roster', players: list });
        this.onRoster(list);
        break;
      }

      case 'full': {
        this.onError('Raum ist voll (max. 4 Spieler).');
        this.close();
        break;
      }

      case 'welcome': {
        if (this.isHost) return;
        this.seed = msg.seed;
        this.sky = msg.sky;
        this.players.clear();
        for (const p of msg.players || []) {
          p.lastSeen = now;
          this.players.set(p.id, p);
        }
        this.onWelcome({
          seed: msg.seed,
          sky: msg.sky,
          players: Array.from(this.players.values())
        });
        break;
      }

      case 'roster': {
        if (this.isHost) return;
        const incomingIds = new Set();
        for (const p of msg.players || []) {
          incomingIds.add(p.id);
          p.lastSeen = now;
          this.players.set(p.id, p);
        }
        for (const id of Array.from(this.players.keys())) {
          if (!incomingIds.has(id) && id !== this.myId) {
            this.players.delete(id);
            this.onPlayerLeave(id);
          }
        }
        this.onRoster(Array.from(this.players.values()));
        break;
      }

      case 'state': {
        if (msg.st) {
          this.onRemoteState(msg.from, msg.st, msg.name, msg.color);
        }
        break;
      }

      case 'sky': {
        if (msg.sky) {
          this.sky = msg.sky;
          this.onSkyChange(msg.sky);
        }
        break;
      }

      case 'leave': {
        if (this.players.has(msg.from)) {
          this.players.delete(msg.from);
          this.onPlayerLeave(msg.from);
          if (this.isHost) {
            const list = Array.from(this.players.values());
            this._send({ type: 'roster', players: list });
            this.onRoster(list);
          } else {
            this.onRoster(Array.from(this.players.values()));
          }
        }
        break;
      }
    }
  }

  _pruneStale() {
    if (this.closed) return;
    const now = Date.now();
    let changed = false;
    for (const [id, p] of this.players.entries()) {
      if (id === this.myId) continue;
      if (now - p.lastSeen > 10000) {
        this.players.delete(id);
        this.onPlayerLeave(id);
        changed = true;
      }
    }
    if (changed) {
      const list = Array.from(this.players.values());
      if (this.isHost) this._send({ type: 'roster', players: list });
      this.onRoster(list);
    }
  }

  sendState(state) {
    this._send({
      type: 'state',
      name: this.myName,
      color: this.myColor,
      st: state
    });
  }

  sendSky(skyKey) {
    if (!this.isHost) return;
    this.sky = skyKey;
    this._send({ type: 'sky', sky: skyKey });
  }

  close() {
    if (this.closed) return;
    this._send({ type: 'leave' });
    this.closed = true;
    clearInterval(this._cleanupTimer);
    for (const client of this.clients.values()) {
      try {
        client.end(true);
      } catch {}
    }
    this.clients.clear();
  }
}
