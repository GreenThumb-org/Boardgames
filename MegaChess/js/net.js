// Mega Chess – 2-Player Online Relay (MQTT/WSS + Port-443 ntfy.sh HTTPS Fallback)

export const TOPIC_PREFIX = 'greenthumb-megachess-v1-';
const MAX_SEEN = 400;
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

export class MegaNetClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Spieler').slice(0, 14);
    this.hostRolePref = opts.hostRolePref || opts.rolePref || 'random'; // 'random' | 'w' | 'b'

    this.onStatus = opts.onStatus || (() => {});
    this.onError = opts.onError || (() => {});
    this.onStart = opts.onStart || (() => {});
    this.onDraftPick = opts.onDraftPick || (() => {});
    this.onMove = opts.onMove || (() => {});
    this.onRematch = opts.onRematch || (() => {});
    this.onPeerLeave = opts.onPeerLeave || (() => {});

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.connected = new Set();
    this.activeBroker = null;
    this.seen = new Set();
    this.seenOrder = [];
    this.closed = false;
    this.linked = false;
    this.guestInfo = null;
    this.lastHostColor = null;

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
          if (!this.activeBroker) this.activeBroker = id;
          this.onStatus(this.isHost ? 'Warte auf Mitspieler…' : 'Suche Host…');
          if (!this.isHost && !this.linked) {
            this._send({ type: 'join', name: this.myName });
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
            clientId: `gt-mc-${this.myId}-${uid(4)}`,
            clean: true,
            keepalive: 25,
            reconnectPeriod: 4000,
            connectTimeout: 7000
          });
          attach(b.id, c);
        } catch {}
      }
    }

    // Port-443 HTTPS fallback (ntfy.sh) if MQTT hasn't connected within 2.5s
    this._ntfyTimer = setTimeout(() => {
      if (this.closed || this.connected.size > 0) return;
      if (typeof window !== 'undefined' && window.GTMenu?.createNtfyClient) {
        const ntfy = window.GTMenu.createNtfyClient();
        if (ntfy) attach('ntfy', ntfy);
      }
    }, 2500);

    if (!this.isHost) {
      this._joinRetry = setInterval(() => {
        if (!this.linked && !this.closed && this.connected.size > 0) {
          this._send({ type: 'join', name: this.myName });
        }
      }, JOIN_RETRY_MS);
      this._joinTimeout = setTimeout(() => {
        if (!this.linked && !this.closed) {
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

    const targets = (this.isHost || payload.type === 'join')
      ? Array.from(this.connected)
      : (this.activeBroker && this.connected.has(this.activeBroker)
        ? [this.activeBroker]
        : Array.from(this.connected).slice(0, 1));

    for (const bid of targets) {
      const c = this.clients.get(bid);
      if (c && c.connected) {
        try { c.publish(this.topic, raw, { qos: 0 }); } catch {}
      }
    }
  }

  _pickColors(swapFromPrevious = false) {
    let hostColor;
    if (swapFromPrevious && (this.lastHostColor === 'w' || this.lastHostColor === 'b')) {
      hostColor = this.lastHostColor === 'w' ? 'b' : 'w';
    } else if (this.hostRolePref === 'w' || this.hostRolePref === 'b') {
      hostColor = this.hostRolePref;
    } else {
      hostColor = Math.random() < 0.5 ? 'w' : 'b';
    }
    this.lastHostColor = hostColor;
    const guestColor = hostColor === 'w' ? 'b' : 'w';
    return { hostColor, guestColor };
  }

  _handleMessage(brokerId, msg) {
    if (!msg || !msg.type || msg.from === this.myId) return;
    if (msg.mid && this._markSeen(msg.mid)) return;

    if (this.isHost) {
      if (msg.type === 'join' && !this.linked) {
        this.linked = true;
        this.activeBroker = brokerId;
        this.guestInfo = { id: msg.from, name: String(msg.name || 'Gast').slice(0, 14) };
        const { hostColor, guestColor } = this._pickColors(false);
        const names = {
          w: hostColor === 'w' ? this.myName : this.guestInfo.name,
          b: hostColor === 'b' ? this.myName : this.guestInfo.name
        };
        this._send({ type: 'start', to: msg.from, hostColor, guestColor, names });
        this.onStart({ myColor: hostColor, names });
        return;
      }
      if (msg.type === 'draft_pick') {
        this.onDraftPick({ color: msg.color, pieceId: msg.pieceId });
        return;
      }
      if (msg.type === 'move') {
        this.onMove(msg.move);
        return;
      }
      if (msg.type === 'rematch_req') {
        this.requestRematch();
        return;
      }
      if (msg.type === 'leave') {
        this.onPeerLeave();
      }
      return;
    }

    // Guest
    if (msg.type === 'start' && (!msg.to || msg.to === this.myId)) {
      if (!this.linked) {
        this.linked = true;
        this.activeBroker = brokerId;
        clearInterval(this._joinRetry);
        clearTimeout(this._joinTimeout);
      }
      this.onStart({ myColor: msg.guestColor, names: msg.names });
      return;
    }
    if (msg.type === 'draft_pick') {
      this.onDraftPick({ color: msg.color, pieceId: msg.pieceId });
      return;
    }
    if (msg.type === 'move') {
      this.onMove(msg.move);
      return;
    }
    if (msg.type === 'rematch') {
      this.onRematch({ myColor: msg.guestColor, names: msg.names });
      return;
    }
    if (msg.type === 'leave') {
      this.onPeerLeave();
    }
  }

  sendDraftPick(color, pieceId) {
    this._send({ type: 'draft_pick', color, pieceId });
  }

  sendMove(move) {
    this._send({ type: 'move', move });
  }

  requestRematch() {
    if (this.isHost) {
      const { hostColor, guestColor } = this._pickColors(true);
      const guestName = this.guestInfo ? this.guestInfo.name : 'Gast';
      const names = {
        w: hostColor === 'w' ? this.myName : guestName,
        b: hostColor === 'b' ? this.myName : guestName
      };
      this._send({ type: 'rematch', hostColor, guestColor, names });
      this.onRematch({ myColor: hostColor, names });
    } else {
      this._send({ type: 'rematch_req' });
    }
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
