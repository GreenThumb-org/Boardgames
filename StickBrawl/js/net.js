// StickBrawl – 2–4 Player Online Multiplayer
// Signaling & fallback over MQTT/WSS (and ntfy.sh HTTPS), with automatic upgrade to
// direct Peer-to-Peer WebRTC DataChannel (UDP-style, unordered, 0 retransmits) for
// ultra-low-latency 60Hz action without ever hitting ntfy.sh rate limits!

import { MAX_PLAYERS } from './engine.js';

export const TOPIC_PREFIX = 'greenthumb-stickbrawl-v1-';
const MAX_SEEN = 800;
const JOIN_RETRY_MS = 1500;
const JOIN_TIMEOUT_MS = 10000;
const HEARTBEAT_INTERVAL_MS = 2500;
const HEARTBEAT_IDLE_MS = 2000;
const STALE_PLAYER_MS = 12000;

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

function waitIceComplete(pc, timeoutMs = 800) {
  return new Promise((resolve) => {
    if (pc.iceGatheringState === 'complete') { resolve(); return; }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pc.removeEventListener?.('icegatheringstatechange', onState);
      resolve();
    };
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish();
    };
    const timer = setTimeout(finish, timeoutMs);
    pc.addEventListener?.('icegatheringstatechange', onState);
  });
}

export class StickNetClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Stick').slice(0, 14);

    this.onWelcome = opts.onWelcome || (() => {});
    this.onRoster = opts.onRoster || (() => {});
    this.onGuestInput = opts.onGuestInput || (() => {});
    this.onSnapshot = opts.onSnapshot || (() => {});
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

    this.createPeerConnection = typeof opts.createPeerConnection === 'function'
      ? opts.createPeerConnection
      : (typeof RTCPeerConnection !== 'undefined' ? (() => new RTCPeerConnection(RTC_CONFIG)) : null);

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();
    this.connectedBrokers = new Set();
    this.activeBrokerId = null; // Guest's locked broker
    this.guestBrokers = new Map(); // Host: guestId -> brokerId
    this.rtcPeers = new Map(); // peerId -> { pc, dc, open }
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
        slot: 0,
        isHost: true,
        isBot: false,
        lastSeen: Date.now()
      });
    }

    this._cleanupTimer = setInterval(() => this._pruneStale(), 3000);
    this._heartbeatTimer = setInterval(() => this._sendHeartbeat(), HEARTBEAT_INTERVAL_MS);
    this._joinRetryTimer = null;
    this._joinTimeoutTimer = null;
    this._connectTimeoutTimer = null;
    this._ntfyDelayTimer = null;

    this._connect();
  }

  /**
   * Returns true if realtime gameplay packets must traverse slow HTTP ntfy.sh
   * (i.e. WebRTC P2P is not open AND we are relying on ntfy).
   */
  isSlowTransport() {
    if (this.isHost) {
      for (const p of this.players.values()) {
        if (p.id === this.myId || p.isBot) continue;
        const rtc = this.rtcPeers.get(p.id);
        if (rtc && rtc.open) continue;
        if (this.guestBrokers.get(p.id) === 'ntfy') return true;
      }
      return false;
    }
    const hostRtc = this._getOpenGuestRtc();
    if (hostRtc) return false;
    return this.activeBrokerId === 'ntfy';
  }

  hasDirectP2P() {
    if (this.isHost) {
      let anyGuest = false;
      for (const p of this.players.values()) {
        if (p.id === this.myId || p.isBot) continue;
        anyGuest = true;
        if (this.rtcPeers.get(p.id)?.open) return true;
      }
      return !anyGuest ? false : false;
    }
    return !!this._getOpenGuestRtc();
  }

  _getOpenGuestRtc() {
    for (const entry of this.rtcPeers.values()) {
      if (entry.open && entry.dc && entry.dc.readyState === 'open') return entry;
    }
    return null;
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
    while (this._seenQueue.length > MAX_SEEN) this.seenIds.delete(this._seenQueue.shift());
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
      // Delay host ntfy slightly so MQTT connects first when available
      this._ntfyDelayTimer = setTimeout(startNtfy, startedAny ? 1200 : 0);
    } else {
      this._ntfyDelayTimer = setTimeout(() => {
        if (!this.closed && !this._welcomed) startNtfy();
      }, 2500);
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
        clientId: `sb_${this.myId}_${broker.id}_${Math.random().toString(16).slice(2, 6)}`,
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
        }
        if (!this.isHost && !this._welcomed) {
          this._send({ type: 'join', name: this.myName }, { brokerId: broker.id });
        }
      };

      const onConnect = () => {
        if (this.closed) { try { client.end(true); } catch {} return; }
        client.subscribe(this.topic, { qos: 0 }, (err) => { if (!err && !this.closed) onSubscribed(); });
      };

      client.on('connect', onConnect);
      client.on('message', (_topic, payload) => {
        if (this.closed) return;
        let msg;
        try { msg = JSON.parse(payload.toString()); } catch { return; }
        if (!msg || msg.from === this.myId) return;
        if (msg.to && msg.to !== this.myId) return;
        if (!this._markSeen(msg.id)) return;
        this._handleMessage(msg, broker.id);
      });
      client.on('error', () => {});

      if (client.connected && !this.connectedBrokers.has(broker.id)) onConnect();
      return true;
    } catch {
      return false;
    }
  }

  // ---------- WebRTC Direct P2P DataChannel Upgrade (Bundled ICE = 1 Offer + 1 Answer!) ----------
  _closeRtcPeer(peerId) {
    const entry = this.rtcPeers.get(peerId);
    if (!entry) return;
    this.rtcPeers.delete(peerId);
    try { entry.dc?.close(); } catch {}
    try { entry.pc?.close(); } catch {}
  }

  _bindDataChannel(peerId, dc, entry) {
    dc.onopen = () => {
      if (this.closed) { try { dc.close(); } catch {} return; }
      entry.open = true;
      if (!this.isHost) {
        this.onStatus('Verbunden (Direkt P2P ⚡)');
      } else {
        this.onStatus('Host (Direkt P2P ⚡)');
      }
    };
    dc.onclose = () => { entry.open = false; };
    dc.onerror = () => { entry.open = false; };
    dc.onmessage = (ev) => {
      if (this.closed) return;
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch { return; }
      if (!msg || !msg.type) return;
      const now = Date.now();
      if (this.players.has(peerId)) this.players.get(peerId).lastSeen = now;
      if (msg.type === 'inp' && this.isHost && msg.inp) {
        this.onGuestInput(peerId, msg.inp);
      } else if (msg.type === 'snap' && !this.isHost && msg.snap) {
        this.onSnapshot(msg.snap);
      }
    };
  }

  async _startHostRtcOffer(guestId, brokerId) {
    if (!this.isHost || !this.createPeerConnection || this.closed) return;
    if (this.rtcPeers.has(guestId)) return;
    try {
      const pc = this.createPeerConnection();
      if (!pc || typeof pc.createDataChannel !== 'function') return;
      const dc = pc.createDataChannel('sb', { ordered: false, maxRetransmits: 0 });
      const entry = { pc, dc, open: false };
      this.rtcPeers.set(guestId, entry);
      this._bindDataChannel(guestId, dc, entry);

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      await waitIceComplete(pc, 800);
      if (this.closed || !this.rtcPeers.has(guestId)) return;

      this._send({
        type: 'rtc_offer',
        to: guestId,
        sdp: pc.localDescription?.sdp || offer.sdp
      }, { brokerId });
    } catch {
      this._closeRtcPeer(guestId);
    }
  }

  async _handleGuestRtcOffer(hostId, sdp, brokerId) {
    if (this.isHost || !this.createPeerConnection || !sdp || this.closed) return;
    this._closeRtcPeer(hostId);
    try {
      const pc = this.createPeerConnection();
      if (!pc) return;
      const entry = { pc, dc: null, open: false };
      this.rtcPeers.set(hostId, entry);
      pc.ondatachannel = (ev) => {
        entry.dc = ev.channel;
        this._bindDataChannel(hostId, ev.channel, entry);
      };

      await pc.setRemoteDescription({ type: 'offer', sdp });
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      await waitIceComplete(pc, 800);
      if (this.closed || !this.rtcPeers.has(hostId)) return;

      this._send({
        type: 'rtc_answer',
        to: hostId,
        sdp: pc.localDescription?.sdp || answer.sdp
      }, { brokerId });
    } catch {
      this._closeRtcPeer(hostId);
    }
  }

  async _handleHostRtcAnswer(guestId, sdp) {
    if (!this.isHost || !sdp || this.closed) return;
    const entry = this.rtcPeers.get(guestId);
    if (!entry || !entry.pc) return;
    try {
      await entry.pc.setRemoteDescription({ type: 'answer', sdp });
    } catch {}
  }

  _startGuestJoinTimers() {
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    this._joinRetryTimer = setInterval(() => {
      if (this.closed || this.isHost || this._welcomed) { clearInterval(this._joinRetryTimer); return; }
      for (const bId of this.connectedBrokers) this._send({ type: 'join', name: this.myName }, { brokerId: bId });
    }, JOIN_RETRY_MS);
    this._joinTimeoutTimer = setTimeout(() => {
      if (!this.closed && !this.isHost && !this._welcomed) {
        clearInterval(this._joinRetryTimer);
        this.onError('Kein Host im Raum gefunden (Zeitüberschreitung).');
      }
    }, JOIN_TIMEOUT_MS);
  }

  _closeBroker(id) {
    const c = this.clients.get(id);
    if (c) { try { c.end(true); } catch {} this.clients.delete(id); }
    this.connectedBrokers.delete(id);
  }

  _closeUnusedBrokers(keepId) {
    for (const id of Array.from(this.clients.keys())) {
      if (id !== keepId) this._closeBroker(id);
    }
  }

  _send(obj, opts = {}) {
    if (this.closed) return;
    const payload = { ...obj, from: this.myId, id: obj.id || this._nextMsgId() };
    const str = JSON.stringify(payload);
    let targets = [];
    if (opts.brokerId) {
      if (this.connectedBrokers.has(opts.brokerId)) targets = [opts.brokerId];
    } else if (opts.brokerIds) {
      targets = opts.brokerIds.filter((id) => this.connectedBrokers.has(id));
    } else if (!this.isHost && this.activeBrokerId) {
      targets = this.connectedBrokers.has(this.activeBrokerId) ? [this.activeBrokerId] : [];
    } else {
      // Host default: send only on brokers where guests actually live (never spam ntfy if no guest uses it!)
      if (this.isHost && this.guestBrokers.size > 0) {
        const needed = new Set(this.guestBrokers.values());
        targets = Array.from(needed).filter((id) => this.connectedBrokers.has(id));
      }
      if (targets.length === 0) {
        targets = Array.from(this.connectedBrokers).filter((id) => id !== 'ntfy');
        if (targets.length === 0 && this.connectedBrokers.has('ntfy')) targets = ['ntfy'];
      }
    }
    let sent = false;
    for (const bId of targets) {
      const c = this.clients.get(bId);
      if (!c || !c.connected) continue;
      try { c.publish(this.topic, str, { qos: 0 }); sent = true; } catch {}
    }
    if (sent) this._lastOutboundAt = Date.now();
  }

  _sendHeartbeat() {
    if (this.closed) return;
    if (!this.isHost && !this._welcomed) return;
    // Skip relay heartbeat if direct P2P is already carrying live traffic
    if (!this.isHost && this._getOpenGuestRtc()) return;
    if (Date.now() - this._lastOutboundAt > HEARTBEAT_IDLE_MS) this._send({ type: 'hb' });
  }

  _assignSlot() {
    const used = new Set(Array.from(this.players.values()).map((p) => p.slot));
    for (let i = 0; i < MAX_PLAYERS; i++) if (!used.has(i)) return i;
    return 0;
  }

  _handleMessage(msg, brokerId) {
    const now = Date.now();
    if (this.players.has(msg.from)) this.players.get(msg.from).lastSeen = now;

    switch (msg.type) {
      case 'hb': break;
      case 'join': {
        if (!this.isHost) return;
        const humans = Array.from(this.players.values()).filter((p) => !p.isBot);
        if (humans.length >= MAX_PLAYERS && !this.players.has(msg.from)) {
          this._send({ type: 'full', to: msg.from }, { brokerId });
          return;
        }
        const prev = this.players.get(msg.from);
        this.players.set(msg.from, {
          id: msg.from,
          name: String(msg.name || 'Stick').slice(0, 14),
          slot: prev ? prev.slot : this._assignSlot(),
          isHost: false,
          isBot: false,
          lastSeen: now
        });
        // Remember which broker this guest uses (prefer non-ntfy if already set)
        if (!this.guestBrokers.has(msg.from) || this.guestBrokers.get(msg.from) === 'ntfy') {
          this.guestBrokers.set(msg.from, brokerId);
        }
        const list = Array.from(this.players.values());
        this._send({ type: 'welcome', to: msg.from, players: list }, { brokerId });
        this._send({ type: 'roster', players: list });
        this.onRoster(list);

        // Immediately initiate direct WebRTC DataChannel upgrade!
        this._startHostRtcOffer(msg.from, brokerId);
        break;
      }
      case 'rtc_offer': {
        this._handleGuestRtcOffer(msg.from, msg.sdp, brokerId);
        break;
      }
      case 'rtc_answer': {
        this._handleHostRtcAnswer(msg.from, msg.sdp);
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
        this.players.clear();
        for (const p of msg.players || []) this.players.set(p.id, { ...p, lastSeen: now });
        const list = Array.from(this.players.values());
        if (first) this.onWelcome(list);
        else this.onRoster(list);
        break;
      }
      case 'roster': {
        if (this.isHost) return;
        this.players.clear();
        for (const p of msg.players || []) this.players.set(p.id, { ...p, lastSeen: now });
        this.onRoster(Array.from(this.players.values()));
        break;
      }
      case 'inp': {
        if (this.isHost && msg.inp) this.onGuestInput(msg.from, msg.inp);
        break;
      }
      case 'snap': {
        if (!this.isHost && msg.snap) this.onSnapshot(msg.snap);
        break;
      }
      case 'leave': {
        this.guestBrokers.delete(msg.from);
        this._closeRtcPeer(msg.from);
        if (this.players.delete(msg.from)) {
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
      if (id === this.myId || p.isBot) continue;
      if (now - (p.lastSeen || 0) > STALE_PLAYER_MS) {
        this.players.delete(id);
        this.guestBrokers.delete(id);
        this._closeRtcPeer(id);
        this.onPlayerLeave(id);
        const list = Array.from(this.players.values());
        if (this.isHost) this._send({ type: 'roster', players: list });
        this.onRoster(list);
      }
    }
  }

  sendInput(inp) {
    if (this.closed || this.isHost || !this._welcomed) return;
    const rtc = this._getOpenGuestRtc();
    if (rtc) {
      try {
        rtc.dc.send(JSON.stringify({ type: 'inp', inp }));
        this._lastOutboundAt = Date.now();
        return;
      } catch {}
    }
    this._send({ type: 'inp', inp });
  }

  broadcastSnapshot(snap) {
    if (!this.isHost || this.closed) return;
    const rtcStr = JSON.stringify({ type: 'snap', snap });
    const fallbackBrokers = new Set();

    for (const p of this.players.values()) {
      if (p.id === this.myId || p.isBot) continue;
      const rtc = this.rtcPeers.get(p.id);
      if (rtc && rtc.open && rtc.dc && rtc.dc.readyState === 'open') {
        try {
          rtc.dc.send(rtcStr);
          continue;
        } catch {}
      }
      const bId = this.guestBrokers.get(p.id);
      if (bId) fallbackBrokers.add(bId);
    }

    if (fallbackBrokers.size > 0) {
      this._send({ type: 'snap', snap }, { brokerIds: Array.from(fallbackBrokers) });
    }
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
    clearTimeout(this._ntfyDelayTimer);
    for (const id of Array.from(this.rtcPeers.keys())) this._closeRtcPeer(id);
    for (const id of Array.from(this.clients.keys())) this._closeBroker(id);
  }
}
