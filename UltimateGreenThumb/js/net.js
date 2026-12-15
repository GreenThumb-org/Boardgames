// Ultimate GreenThumb – 2–6 Player Online Multiplayer Relay + WebRTC P2P Upgrade
// Signaling & fallback over MQTT/WSS (3 public brokers) + Port-443 ntfy.sh fallback,
// with automatic upgrade to direct WebRTC DataChannel (unordered, 0 retransmits) for 60Hz action.
// Host also transfers the full custom/GitHub map JSON on match start so all 6 players stay in sync!

import { MAX_PLAYERS, CHARACTERS, PLAYER_SLOT_COLORS } from './catalog.js';

export const TOPIC_PREFIX = 'greenthumb-ultimategreenthumb-v1-';
const MAX_SEEN = 900;
const JOIN_RETRY_MS = 1500;
const JOIN_TIMEOUT_MS = 12000;
const HEARTBEAT_MS = 2600;
const STALE_PLAYER_MS = 14000;

export const MQTT_BROKERS = [
  { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
  { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
  { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
];

const RTC_CONFIG = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' }
  ]
};

function uid(len = 8) {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (c && typeof c.getRandomValues === 'function') {
    const buf = new Uint8Array(len);
    c.getRandomValues(buf);
    for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
    return s;
  }
  for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

export function generateRoomCode() {
  return uid(5);
}

function waitIceComplete(pc, timeoutMs = 800) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(t);
      pc.removeEventListener?.('icegatheringstatechange', onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const t = setTimeout(finish, timeoutMs);
    pc.addEventListener?.('icegatheringstatechange', onState);
  });
}

export class UGTNetClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Gärtner').trim().slice(0, 16) || 'Gärtner';
    this.myCharId = opts.charId || CHARACTERS[0].id;

    this.onStatus = opts.onStatus || (() => {});
    this.onError = opts.onError || (() => {});
    this.onWelcome = opts.onWelcome || (() => {});
    this.onLobby = opts.onLobby || (() => {});
    this.onStart = opts.onStart || (() => {});
    this.onSnapshot = opts.onSnapshot || (() => {});
    this.onGuestInput = opts.onGuestInput || (() => {});
    this.onGuestState = opts.onGuestState || (() => {});
    this.onGuestAction = opts.onGuestAction || (() => {});
    this.onBackLobby = opts.onBackLobby || (() => {});

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.connected = new Set();
    this.activeBroker = null;
    this.ntfySource = null;
    this.usingNtfy = false;

    this.seen = new Set();
    this.seenOrder = [];
    this.closed = false;
    this.joined = this.isHost;

    // WebRTC fast P2P channels
    this.peers = new Map(); // peerId -> { pc, dc, ready }
    this.hostId = this.isHost ? this.myId : null;

    // Host authoritative lobby state (up to 6 players!)
    this.players = new Map();
    this.settings = {
      winScore: 12,
      botCount: 0,
      mapId: 'pre_greenhouse',
      mapName: 'Scheune & Gewächshaus'
    };

    if (this.isHost) {
      this.players.set(this.myId, {
        id: this.myId,
        name: this.myName,
        slot: 0,
        charId: this.myCharId,
        color: PLAYER_SLOT_COLORS[0],
        isHost: true,
        lastSeen: Date.now()
      });
    }

    this._joinTimer = null;
    this._joinDeadline = null;
    this._hbTimer = null;
  }

  connect() {
    if (!this.code || this.code.length < 4) {
      this.onError('Bitte einen gültigen 5-stelligen Raumcode eingeben.');
      return;
    }

    this.onStatus('connecting', 'Verbinde mit Raum ' + this.code + '…');
    const mqttLib = typeof globalThis !== 'undefined' ? globalThis.mqtt : null;

    if (mqttLib && typeof mqttLib.connect === 'function') {
      for (const b of MQTT_BROKERS) {
        this._connectMqttBroker(mqttLib, b);
      }
      // Fallback to ntfy on port 443 if MQTT doesn't connect within 3s
      setTimeout(() => {
        if (!this.closed && this.connected.size === 0) {
          this._startNtfyFallback();
        }
      }, 3000);
    } else {
      this._startNtfyFallback();
    }

    if (this.isHost && typeof window !== 'undefined' && window.GTMenu?.announceRoom) {
      window.GTMenu.announceRoom(this.code, 'UltimateGreenThumb');
    }

    this._hbTimer = setInterval(() => this._tickHeartbeat(), HEARTBEAT_MS);

    if (!this.isHost) {
      this._joinTimer = setInterval(() => {
        if (!this.joined && (this.connected.size > 0 || this.usingNtfy)) {
          this._sendSignal({ t: 'join', name: this.myName, charId: this.myCharId });
        }
      }, JOIN_RETRY_MS);

      this._joinDeadline = setTimeout(() => {
        if (!this.joined && !this.closed) {
          if (!this.usingNtfy) {
            this._startNtfyFallback();
            this._sendSignal({ t: 'join', name: this.myName, charId: this.myCharId });
          } else {
            this.onError('Raum ' + this.code + ' wurde nicht gefunden oder antwortet nicht.');
          }
        }
      }, JOIN_TIMEOUT_MS);
    }
  }

  _connectMqttBroker(mqttLib, broker) {
    let client;
    try {
      client = mqttLib.connect(broker.url, {
        clientId: 'ugt_' + uid(10),
        clean: true,
        connectTimeout: 6000,
        reconnectPeriod: 2500,
        keepalive: 25
      });
    } catch (_) {
      return;
    }

    this.clients.set(broker.id, client);

    client.on('connect', () => {
      if (this.closed) { client.end(true); return; }
      client.subscribe(this.topic, { qos: 0 }, (err) => {
        if (err || this.closed) return;
        this.connected.add(broker.id);
        if (!this.activeBroker) this.activeBroker = broker.id;
        if (this.isHost) {
          this.onStatus('ready', 'Raum bereit (' + this.code + ')');
          this.broadcastLobby();
        } else if (!this.joined) {
          this._sendSignal({ t: 'join', name: this.myName, charId: this.myCharId });
        }
      });
    });

    client.on('message', (_topic, payload) => {
      if (this.closed) return;
      let msg;
      try {
        const str = typeof payload === 'string' ? payload : new TextDecoder().decode(payload);
        msg = JSON.parse(str);
      } catch (_) {
        return;
      }
      this._handleEnvelope(msg, broker.id);
    });

    client.on('close', () => {
      this.connected.delete(broker.id);
      if (this.activeBroker === broker.id) {
        this.activeBroker = this.connected.values().next().value || null;
      }
    });

    client.on('error', () => {});
  }

  _startNtfyFallback() {
    if (this.usingNtfy || this.closed || typeof EventSource === 'undefined') return;
    this.usingNtfy = true;
    try {
      const es = new EventSource(`https://ntfy.sh/${this.topic}/sse`);
      this.ntfySource = es;
      es.onopen = () => {
        if (this.closed) return;
        if (this.isHost) this.onStatus('ready', 'Raum bereit via HTTPS (' + this.code + ')');
        else if (!this.joined) this._sendSignal({ t: 'join', name: this.myName, charId: this.myCharId });
      };
      es.onmessage = (e) => {
        try {
          const d = JSON.parse(e.data);
          if (d?.event === 'message' && typeof d.message === 'string') {
            this._handleEnvelope(JSON.parse(d.message), 'ntfy');
          }
        } catch (_) {}
      };
      es.onerror = () => {};
    } catch (_) {}
  }

  _sendSignal(body, targetId = null, fanoutAll = false) {
    if (this.closed) return;
    const env = {
      ...body,
      mid: body.mid || uid(10),
      from: this.myId,
      to: targetId || undefined
    };
    const raw = JSON.stringify(env);

    if (this.connected.size > 0) {
      if (this.isHost || fanoutAll || !this.activeBroker || !this.connected.has(this.activeBroker)) {
        for (const id of this.connected) {
          const c = this.clients.get(id);
          if (c) { try { c.publish(this.topic, raw, { qos: 0 }); } catch (_) {} }
        }
      } else {
        const c = this.clients.get(this.activeBroker);
        if (c) { try { c.publish(this.topic, raw, { qos: 0 }); } catch (_) {} }
      }
      return;
    }

    if (this.usingNtfy && typeof fetch === 'function') {
      fetch(`https://ntfy.sh/${this.topic}`, { method: 'POST', body: raw, keepalive: true }).catch(() => {});
    }
  }

  _sendFast(body, targetId = null) {
    if (this.closed) return;
    const raw = JSON.stringify({ ...body, mid: uid(9), from: this.myId });

    if (this.isHost) {
      if (targetId) {
        const peer = this.peers.get(targetId);
        if (peer?.ready && peer.dc?.readyState === 'open') {
          try { peer.dc.send(raw); return; } catch (_) {}
        }
        this._sendSignal(body, targetId);
        return;
      }
      // Broadcast to all guests: fast DC where available, MQTT fallback for others
      let needMqttFallback = false;
      for (const [pid] of this.players) {
        if (pid === this.myId) continue;
        const peer = this.peers.get(pid);
        if (peer?.ready && peer.dc?.readyState === 'open') {
          try { peer.dc.send(raw); } catch (_) { needMqttFallback = true; }
        } else {
          needMqttFallback = true;
        }
      }
      if (needMqttFallback && this.connected.size > 0) {
        this._sendSignal(body);
      }
    } else {
      const hostPeer = this.hostId ? this.peers.get(this.hostId) : null;
      if (hostPeer?.ready && hostPeer.dc?.readyState === 'open') {
        try { hostPeer.dc.send(raw); return; } catch (_) {}
      }
      if (this.connected.size > 0) {
        this._sendSignal(body, this.hostId);
      }
    }
  }

  _handleEnvelope(msg, brokerId) {
    if (!msg || typeof msg !== 'object' || msg.from === this.myId) return;
    if (msg.to && msg.to !== this.myId) return;
    if (msg.mid) {
      if (this.seen.has(msg.mid)) return;
      this.seen.add(msg.mid);
      this.seenOrder.push(msg.mid);
      if (this.seenOrder.length > MAX_SEEN) {
        this.seen.delete(this.seenOrder.shift());
      }
    }

    if (!this.isHost && brokerId && brokerId !== 'ntfy') {
      this.activeBroker = brokerId;
    }

    if (this.isHost) {
      const pl = this.players.get(msg.from);
      if (pl) pl.lastSeen = Date.now();
    }

    switch (msg.t) {
      case 'join':
        if (this.isHost) this._handleGuestJoin(msg);
        break;
      case 'welcome':
        if (!this.isHost && !this.joined) {
          this.joined = true;
          this.hostId = msg.from;
          clearInterval(this._joinTimer);
          clearTimeout(this._joinDeadline);
          this.onStatus('connected', 'Verbunden mit Raum ' + this.code);
          this.onWelcome(msg);
          this._initiateWebRtcOffer(msg.from);
        }
        break;
      case 'full':
        if (!this.isHost && !this.joined) {
          clearInterval(this._joinTimer);
          clearTimeout(this._joinDeadline);
          this.onError('Dieser Raum ist bereits voll (max. 6 Spieler).');
        }
        break;
      case 'lobby':
        if (!this.isHost) {
          this.hostId = msg.from;
          this.settings = msg.settings || this.settings;
          this.onLobby(msg.players || [], this.settings);
        }
        break;
      case 'char':
        if (this.isHost) {
          const p = this.players.get(msg.from);
          if (p && CHARACTERS.some((c) => c.id === msg.charId)) {
            p.charId = msg.charId;
            this.broadcastLobby();
          }
        }
        break;
      case 'rtc-offer':
        if (this.isHost) this._handleRtcOffer(msg.from, msg.sdp);
        break;
      case 'rtc-answer':
        if (!this.isHost) this._handleRtcAnswer(msg.from, msg.sdp);
        break;
      case 'start':
        if (!this.isHost) this.onStart(msg);
        break;
      case 'snap':
        if (!this.isHost) this.onSnapshot(msg.s, msg.seq, msg.ev);
        break;
      case 'inp':
        if (this.isHost) this.onGuestInput(msg.from, msg.i);
        break;
      case 'st':
        if (this.isHost) this.onGuestState(msg.from, msg.s);
        break;
      case 'act':
        if (this.isHost) this.onGuestAction(msg.from, msg.a);
        break;
      case 'back-lobby':
        if (!this.isHost) this.onBackLobby();
        break;
      case 'leave':
        if (this.isHost && this.players.has(msg.from)) {
          this.players.delete(msg.from);
          this._closePeer(msg.from);
          this.broadcastLobby();
        }
        break;
      case 'hb':
        break;
    }
  }

  _handleGuestJoin(msg) {
    let existing = this.players.get(msg.from);
    if (!existing) {
      if (this.players.size >= MAX_PLAYERS) {
        this._sendSignal({ t: 'full' }, msg.from);
        return;
      }
      const usedSlots = new Set(Array.from(this.players.values()).map((p) => p.slot));
      let slot = 0;
      while (usedSlots.has(slot) && slot < MAX_PLAYERS) slot += 1;
      existing = {
        id: msg.from,
        name: String(msg.name || `Gast ${slot + 1}`).trim().slice(0, 16) || `Gast ${slot + 1}`,
        slot,
        charId: CHARACTERS.some((c) => c.id === msg.charId) ? msg.charId : CHARACTERS[slot % CHARACTERS.length].id,
        color: PLAYER_SLOT_COLORS[slot % PLAYER_SLOT_COLORS.length],
        isHost: false,
        lastSeen: Date.now()
      };
      this.players.set(msg.from, existing);
    } else {
      existing.lastSeen = Date.now();
    }

    this._sendSignal({ t: 'welcome', slot: existing.slot, settings: this.settings }, msg.from);
    this.broadcastLobby();
  }

  // ---------- Automatic WebRTC P2P Upgrade ----------

  async _initiateWebRtcOffer(hostId) {
    if (typeof RTCPeerConnection === 'undefined') return;
    try {
      this._closePeer(hostId);
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const dc = pc.createDataChannel('ugt-fast', { ordered: false, maxRetransmits: 0 });
      const entry = { pc, dc, ready: false };
      this.peers.set(hostId, entry);
      this._bindDataChannel(hostId, entry);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIceComplete(pc, 900);
      if (pc.localDescription) {
        this._sendSignal({ t: 'rtc-offer', sdp: pc.localDescription }, hostId);
      }
    } catch (_) {}
  }

  async _handleRtcOffer(guestId, sdp) {
    if (typeof RTCPeerConnection === 'undefined' || !sdp) return;
    try {
      this._closePeer(guestId);
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const entry = { pc, dc: null, ready: false };
      this.peers.set(guestId, entry);

      pc.ondatachannel = (ev) => {
        entry.dc = ev.channel;
        this._bindDataChannel(guestId, entry);
      };

      await pc.setRemoteDescription(sdp);
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitIceComplete(pc, 900);
      if (pc.localDescription) {
        this._sendSignal({ t: 'rtc-answer', sdp: pc.localDescription }, guestId);
      }
    } catch (_) {}
  }

  async _handleRtcAnswer(hostId, sdp) {
    const entry = this.peers.get(hostId);
    if (!entry || !sdp) return;
    try {
      await entry.pc.setRemoteDescription(sdp);
    } catch (_) {}
  }

  _bindDataChannel(peerId, entry) {
    const dc = entry.dc;
    if (!dc) return;
    dc.onopen = () => {
      entry.ready = true;
      if (!this.isHost) {
        this.onStatus('p2p', 'P2P Direktverbindung aktiv (' + this.code + ')');
      }
    };
    dc.onclose = () => { entry.ready = false; };
    dc.onerror = () => { entry.ready = false; };
    dc.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        this._handleEnvelope(msg, 'rtc');
      } catch (_) {}
    };
  }

  _closePeer(peerId) {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    this.peers.delete(peerId);
    try { entry.dc?.close(); } catch (_) {}
    try { entry.pc?.close(); } catch (_) {}
  }

  // ---------- Public Host / Guest Methods ----------

  getRosterArray() {
    return Array.from(this.players.values()).sort((a, b) => a.slot - b.slot);
  }

  setHostSettings(patch) {
    if (!this.isHost) return;
    Object.assign(this.settings, patch);
    this.broadcastLobby();
  }

  selectCharacter(charId) {
    this.myCharId = charId;
    if (this.isHost) {
      const me = this.players.get(this.myId);
      if (me) me.charId = charId;
      this.broadcastLobby();
    } else {
      this._sendSignal({ t: 'char', charId }, this.hostId);
    }
  }

  broadcastLobby() {
    if (!this.isHost) return;
    const list = this.getRosterArray();
    this.onLobby(list, this.settings);
    this._sendSignal({ t: 'lobby', players: list, settings: this.settings });
  }

  broadcastStart(payload) {
    if (!this.isHost) return;
    this._sendSignal({ t: 'start', ...payload });
  }

  broadcastSnapshot(snap, seq, events = []) {
    if (!this.isHost) return;
    this._sendFast({ t: 'snap', s: snap, seq, ev: events.length ? events : undefined });
  }

  broadcastBackToLobby() {
    if (!this.isHost) return;
    this._sendSignal({ t: 'back-lobby' });
  }

  sendInput(inputState) {
    if (this.isHost) return;
    this._sendFast({ t: 'inp', i: inputState }, this.hostId);
  }

  sendGuestState(state, reliable = false) {
    if (this.isHost) return;
    const mid = uid(10);
    if (reliable) {
      // Send on BOTH WebRTC DataChannel (instant) AND all connected MQTT brokers (redundant!)
      const hostPeer = this.hostId ? this.peers.get(this.hostId) : null;
      if (hostPeer?.ready && hostPeer.dc?.readyState === 'open') {
        try { hostPeer.dc.send(JSON.stringify({ t: 'st', s: state, mid, from: this.myId, to: this.hostId })); } catch (_) {}
      }
      this._sendSignal({ t: 'st', s: state, mid }, this.hostId, true);
    } else {
      this._sendFast({ t: 'st', s: state }, this.hostId);
    }
  }

  sendAction(action) {
    if (this.isHost) return;
    // Critical action (Party-Box grab / Part place): send via WebRTC AND all MQTT brokers with same mid!
    const mid = uid(10);
    const hostPeer = this.hostId ? this.peers.get(this.hostId) : null;
    if (hostPeer?.ready && hostPeer.dc?.readyState === 'open') {
      try { hostPeer.dc.send(JSON.stringify({ t: 'act', a: action, mid, from: this.myId, to: this.hostId })); } catch (_) {}
    }
    this._sendSignal({ t: 'act', a: action, mid }, this.hostId, true);
  }

  _tickHeartbeat() {
    if (this.closed) return;
    this._sendSignal({ t: 'hb' });
    if (this.isHost) {
      const now = Date.now();
      let changed = false;
      for (const [id, p] of this.players.entries()) {
        if (id !== this.myId && now - p.lastSeen > STALE_PLAYER_MS) {
          this.players.delete(id);
          this._closePeer(id);
          changed = true;
        }
      }
      if (changed) this.broadcastLobby();
    }
  }

  close() {
    if (this.closed) return;
    try { this._sendSignal({ t: 'leave' }); } catch (_) {}
    this.closed = true;
    clearInterval(this._joinTimer);
    clearTimeout(this._joinDeadline);
    clearInterval(this._hbTimer);

    if (this.isHost && typeof window !== 'undefined' && window.GTMenu?.clearRoomAnnouncement) {
      window.GTMenu.clearRoomAnnouncement();
    }

    for (const id of Array.from(this.peers.keys())) {
      this._closePeer(id);
    }
    for (const c of this.clients.values()) {
      try { c.end(true); } catch (_) {}
    }
    this.clients.clear();
    if (this.ntfySource) {
      try { this.ntfySource.close(); } catch (_) {}
      this.ntfySource = null;
    }
  }
}
