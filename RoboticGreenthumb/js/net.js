// Robotic Greenthumb – Multi-Broker MQTT + HTTPS (ntfy) Multiplayer & Free Join Client
// Pure ES Module (zero external build tools)

import { TEAM_SLOTS } from './constants.js';

export const TOPIC_PREFIX = 'greenthumb-roboticgreenthumb-v1-';
export const DISCONNECT_GRACE_MS = 12000;
const HEARTBEAT_MS = 3000;
const WATCHDOG_MS = 1500;
const MAX_SEEN_MIDS = 600;

const MQTT_BROKERS = [
  'wss://broker.emqx.io:8084/mqtt',
  'wss://broker.hivemq.com:8884/mqtt',
  'wss://test.mosquitto.org:8081'
];

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const memoryTokens = new Map();

function randomId(len = 10) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function cleanCode(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/^CODE:\s*/i, '')
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 5);
}

function sanitizeName(raw, fallback = 'Commander') {
  const cleaned = String(raw || '').trim().replace(/\s+/g, ' ').slice(0, 20);
  return cleaned || fallback;
}

/**
 * Generates a 5-character room code compatible with GreenThumbGames Quick-Join & Free Join.
 */
export function generateRoomCode() {
  let code = '';
  for (let i = 0; i < 5; i++) {
    code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return code;
}

/**
 * Retrieves or creates a persistent seat token for a given room code so a player
 * can reconnect to their exact seat after a refresh or temporary drop.
 */
export function getOrCreateSeatToken(code) {
  const c = cleanCode(code) || 'LOCAL';
  const key = `gt_rg_seat_token_${c}`;

  try {
    if (typeof globalThis !== 'undefined' && globalThis.sessionStorage) {
      const existing = globalThis.sessionStorage.getItem(key);
      if (existing) return existing;
    }
  } catch (_) {}

  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      const existing = globalThis.localStorage.getItem(key);
      if (existing) return existing;
    }
  } catch (_) {}

  if (memoryTokens.has(key)) return memoryTokens.get(key);

  const token = `rg_${c}_${randomId(14)}`;
  memoryTokens.set(key, token);

  try {
    if (typeof globalThis !== 'undefined' && globalThis.sessionStorage) {
      globalThis.sessionStorage.setItem(key, token);
    }
  } catch (_) {}

  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      globalThis.localStorage.setItem(key, token);
    }
  } catch (_) {}

  return token;
}

function createInitialSeats(mode) {
  const slots = TEAM_SLOTS[mode] || TEAM_SLOTS['1v1'];
  return slots.map((slot) => ({
    seat: slot.seat,
    team: slot.team,
    color: slot.color,
    label: slot.label,
    occupied: false,
    isHost: false,
    isBot: false,
    name: '',
    ready: false,
    disconnected: false,
    aiTakeover: false,
    seatToken: null,
    clientId: null,
    lastSeen: 0
  }));
}

function publicSeatView(s) {
  return {
    seat: s.seat,
    team: s.team,
    color: s.color,
    label: s.label,
    occupied: Boolean(s.occupied),
    isHost: Boolean(s.isHost),
    isBot: Boolean(s.isBot),
    name: s.name || '',
    ready: Boolean(s.ready),
    disconnected: Boolean(s.disconnected),
    aiTakeover: Boolean(s.aiTakeover)
  };
}

export class RoboticNetClient {
  constructor(callbacks = {}) {
    this.callbacks = {
      onStatus: typeof callbacks.onStatus === 'function' ? callbacks.onStatus : (() => {}),
      onLobbyUpdate: typeof callbacks.onLobbyUpdate === 'function' ? callbacks.onLobbyUpdate : (() => {}),
      onMatchStart: typeof callbacks.onMatchStart === 'function' ? callbacks.onMatchStart : (() => {}),
      onSnapshot: typeof callbacks.onSnapshot === 'function' ? callbacks.onSnapshot : (() => {}),
      onCommand: typeof callbacks.onCommand === 'function' ? callbacks.onCommand : (() => {}),
      onSeatDisconnect: typeof callbacks.onSeatDisconnect === 'function' ? callbacks.onSeatDisconnect : (() => {}),
      onSeatReconnect: typeof callbacks.onSeatReconnect === 'function' ? callbacks.onSeatReconnect : (() => {}),
      onError: typeof callbacks.onError === 'function' ? callbacks.onError : (() => {})
    };

    this.clientId = `rgc_${randomId(12)}`;
    this.code = '';
    this.topic = '';
    this.isHost = false;
    this.isPublic = true;
    this.started = false;
    this.closed = false;

    this.mySeat = -1;
    this.myName = 'Commander';
    this.seatToken = '';

    this.settings = {
      mode: '1v1',
      mapSize: 'medium',
      difficulty: 'normal',
      savedGameMeta: null
    };
    this.seats = createInitialSeats('1v1');
    this.lastSnapshot = null;

    this._transports = [];
    this._connectedCount = 0;
    this._seq = 0;
    this._seenSet = new Set();
    this._seenQueue = [];

    this._heartbeatTimer = null;
    this._watchdogTimer = null;
    this._joinRetryTimer = null;
    this._joinedConfirmed = false;
    this._pagehideHandler = null;
  }

  /**
   * Hosts a new multiplayer room (1v1 or 2v2) and registers it with Free Join & Quick Join.
   */
  hostRoom(opts = {}) {
    this.close();
    this.closed = false;

    const code = cleanCode(opts.code) || generateRoomCode();
    const mode = opts.mode === '2v2' ? '2v2' : '1v1';

    this.code = code;
    this.topic = TOPIC_PREFIX + code;
    this.isHost = true;
    this.isPublic = opts.isPublic !== false;
    this.started = false;
    this.myName = sanitizeName(opts.name, 'Host');
    this.seatToken = getOrCreateSeatToken(code);
    this.mySeat = 0;
    this._joinedConfirmed = true;
    this.lastSnapshot = null;

    this.settings = {
      mode,
      mapSize: opts.mapSize || 'medium',
      difficulty: opts.difficulty || 'normal',
      savedGameMeta: opts.savedGameMeta || null
    };

    this.seats = createInitialSeats(mode);
    const hostSeat = this.seats[0];
    hostSeat.occupied = true;
    hostSeat.isHost = true;
    hostSeat.isBot = false;
    hostSeat.name = this.myName;
    hostSeat.ready = true;
    hostSeat.seatToken = this.seatToken;
    hostSeat.clientId = this.clientId;
    hostSeat.lastSeen = Date.now();

    this._connectTransports();
    this._startTimers();
    this._registerDirectoryListings();
    this._emitLobbyUpdate();

    return code;
  }

  /**
   * Joins an existing room by 5-char code (supports seatToken reconnects).
   */
  joinRoom(opts = {}) {
    const code = cleanCode(opts.code);
    if (code.length !== 5) {
      this.callbacks.onError('Please enter a valid 5-character room code.');
      return false;
    }

    this.close();
    this.closed = false;

    this.code = code;
    this.topic = TOPIC_PREFIX + code;
    this.isHost = false;
    this.started = false;
    this.myName = sanitizeName(opts.name, 'Player');
    this.seatToken = getOrCreateSeatToken(code);
    this.mySeat = -1;
    this._joinedConfirmed = false;
    this.lastSnapshot = null;

    this._connectTransports();
    this._startTimers();

    // Send join request immediately once connected and retry every 2s until confirmed
    this._sendJoinRequest();
    this._joinRetryTimer = setInterval(() => {
      if (this.closed || this._joinedConfirmed) {
        clearInterval(this._joinRetryTimer);
        this._joinRetryTimer = null;
        return;
      }
      this._sendJoinRequest();
    }, 2000);

    return true;
  }

  /**
   * Host updates lobby settings (`mode`, `mapSize`, `difficulty`, `savedGameMeta`).
   */
  updateSettings(patch = {}) {
    if (!this.isHost || this.closed) return;

    const prevMode = this.settings.mode;
    if (patch.mode === '1v1' || patch.mode === '2v2') {
      this.settings.mode = patch.mode;
    }
    if (typeof patch.mapSize === 'string') {
      this.settings.mapSize = patch.mapSize;
    }
    if (typeof patch.difficulty === 'string') {
      this.settings.difficulty = patch.difficulty;
    }
    if ('savedGameMeta' in patch) {
      this.settings.savedGameMeta = patch.savedGameMeta || null;
    }

    if (this.settings.mode !== prevMode) {
      const nextSeats = createInitialSeats(this.settings.mode);
      for (let i = 0; i < nextSeats.length; i++) {
        const old = this.seats[i];
        if (old && old.occupied) {
          nextSeats[i].occupied = true;
          nextSeats[i].isHost = old.isHost;
          nextSeats[i].isBot = old.isBot;
          nextSeats[i].name = old.name;
          nextSeats[i].ready = old.ready;
          nextSeats[i].disconnected = old.disconnected;
          nextSeats[i].aiTakeover = old.aiTakeover;
          nextSeats[i].seatToken = old.seatToken;
          nextSeats[i].clientId = old.clientId;
          nextSeats[i].lastSeen = old.lastSeen;
        }
      }
      this.seats = nextSeats;
    }

    this._updateFreeJoinListing();
    this._broadcastLobby();
    this._emitLobbyUpdate();
  }

  /**
   * Host toggles whether a non-host seat is filled by a CPU bot.
   */
  setSeatBot(seatIdx, isBot) {
    if (!this.isHost || this.closed) return;
    const seat = this.seats[seatIdx];
    if (!seat || seat.isHost) return;

    if (isBot) {
      seat.occupied = true;
      seat.isBot = true;
      seat.name = `CPU (${seat.label})`;
      seat.ready = true;
      seat.disconnected = false;
      seat.aiTakeover = false;
      seat.seatToken = null;
      seat.clientId = null;
      seat.lastSeen = 0;
    } else if (seat.isBot) {
      seat.occupied = false;
      seat.isBot = false;
      seat.name = '';
      seat.ready = false;
      seat.disconnected = false;
      seat.aiTakeover = false;
      seat.seatToken = null;
      seat.clientId = null;
      seat.lastSeen = 0;
    }

    this._updateFreeJoinListing();
    this._broadcastLobby();
    this._emitLobbyUpdate();
  }

  /**
   * Host clears a non-host seat in the lobby.
   */
  kickSeat(seatIdx) {
    if (!this.isHost || this.closed) return;
    const seat = this.seats[seatIdx];
    if (!seat || seat.isHost) return;

    const kickedClient = seat.clientId;
    seat.occupied = false;
    seat.isBot = false;
    seat.name = '';
    seat.ready = false;
    seat.disconnected = false;
    seat.aiTakeover = false;
    seat.seatToken = null;
    seat.clientId = null;
    seat.lastSeen = 0;

    if (kickedClient) {
      this._publish({ type: 'kicked', targetClientId: kickedClient, seat: seatIdx });
    }
    this._updateFreeJoinListing();
    this._broadcastLobby();
    this._emitLobbyUpdate();
  }

  /**
   * Toggles local player's ready state in the lobby.
   */
  setReady(ready) {
    if (this.closed) return;
    const flag = Boolean(ready);
    if (this.isHost) {
      if (this.seats[0]) this.seats[0].ready = flag;
      this._broadcastLobby();
      this._emitLobbyUpdate();
    } else if (this.mySeat >= 0) {
      this._publish({ type: 'ready', seat: this.mySeat, seatToken: this.seatToken, ready: flag });
    }
  }

  /**
   * Host toggles Free Join public listing visibility.
   */
  setPublic(isPublic) {
    this.isPublic = Boolean(isPublic);
    if (this.isHost && typeof globalThis !== 'undefined' && globalThis.GTFreeJoin) {
      try {
        globalThis.GTFreeJoin.setOpenRoomPublic(this.isPublic);
      } catch (_) {}
    }
  }

  /**
   * Host starts the match, clears Free Join open room listing, and notifies all seats.
   */
  startMatch(payload = {}) {
    if (!this.isHost || this.closed) return;
    this.started = true;

    if (payload && payload.initialSnapshot) {
      this.lastSnapshot = payload.initialSnapshot;
    }

    this._clearFreeJoinListing();

    const startPayload = {
      settings: { ...this.settings },
      seats: this.seats.map(publicSeatView),
      ...payload
    };

    this._publish({ type: 'start', payload: startPayload });
    this._emitLobbyUpdate();
    this.callbacks.onMatchStart(startPayload);
  }

  /**
   * Host broadcasts an authoritative simulation snapshot to all clients.
   */
  broadcastSnapshot(snap) {
    if (!this.isHost || this.closed || !snap) return;
    this.lastSnapshot = snap;
    this._publish({
      type: 'snapshot',
      snap,
      ts: Date.now()
    });
  }

  /**
   * Client sends a gameplay command to the host.
   * If invoked on the host, dispatches directly to `onCommand` for uniform handling.
   */
  sendCommand(cmd) {
    if (this.closed || !cmd) return;
    if (this.isHost) {
      this.callbacks.onCommand(this.mySeat, cmd, { local: true, ts: Date.now() });
      return;
    }
    if (this.mySeat < 0) return;
    this._publish({
      type: 'cmd',
      seat: this.mySeat,
      seatToken: this.seatToken,
      cmd,
      ts: Date.now()
    });
  }

  /**
   * Returns a clean snapshot of the current lobby/session state.
   */
  getLobbyState() {
    return {
      code: this.code,
      isHost: this.isHost,
      mySeat: this.mySeat,
      started: this.started,
      connected: this._connectedCount > 0,
      settings: { ...this.settings },
      seats: this.seats.map(publicSeatView)
    };
  }

  /**
   * Gracefully closes all transports, timers, and directory announcements.
   */
  close() {
    if (this.code && !this.closed) {
      if (this.isHost) {
        this._publish({ type: 'roomClosed', code: this.code });
      } else if (this.mySeat >= 0) {
        this._publish({ type: 'leave', seat: this.mySeat, seatToken: this.seatToken });
      }
    }

    this.closed = true;

    if (this._heartbeatTimer) { clearInterval(this._heartbeatTimer); this._heartbeatTimer = null; }
    if (this._watchdogTimer) { clearInterval(this._watchdogTimer); this._watchdogTimer = null; }
    if (this._joinRetryTimer) { clearInterval(this._joinRetryTimer); this._joinRetryTimer = null; }

    if (this._pagehideHandler && typeof window !== 'undefined') {
      window.removeEventListener('pagehide', this._pagehideHandler);
      this._pagehideHandler = null;
    }

    if (this.isHost) {
      this._clearFreeJoinListing();
      this._clearRoomDirectoryAnnouncement();
    }

    for (const entry of this._transports) {
      try {
        if (entry.client && typeof entry.client.end === 'function') {
          entry.client.end(true);
        }
      } catch (_) {}
    }
    this._transports = [];
    this._connectedCount = 0;
    this._seenSet.clear();
    this._seenQueue.length = 0;

    this.callbacks.onStatus('closed', { code: this.code });
  }

  destroy() {
    this.close();
  }

  // ---------- Internal Transport Wiring ----------

  _connectTransports() {
    this.callbacks.onStatus('connecting', { code: this.code });
    const mqttLib = (typeof globalThis !== 'undefined' && globalThis.mqtt) || null;
    const gtMenu = (typeof globalThis !== 'undefined' && globalThis.GTMenu) || null;

    if (mqttLib && typeof mqttLib.connect === 'function') {
      MQTT_BROKERS.forEach((url, idx) => {
        try {
          const client = mqttLib.connect(url, {
            clientId: `rg_${this.clientId}_b${idx}`,
            clean: true,
            keepalive: 25,
            reconnectPeriod: 4000,
            connectTimeout: 5500
          });
          this._attachTransport(`mqtt-${idx}`, client);
        } catch (_) {}
      });
    }

    // Port-443 HTTPS fallback via shared/menu-helpers.js (`window.GTMenu.createNtfyClient()`)
    if (gtMenu && typeof gtMenu.createNtfyClient === 'function') {
      try {
        const ntfy = gtMenu.createNtfyClient();
        if (ntfy) {
          this._attachTransport('ntfy', ntfy);
        }
      } catch (_) {}
    }

    if (this._transports.length === 0) {
      this.callbacks.onStatus('error', { reason: 'No network transport available.' });
    }

    if (typeof window !== 'undefined' && !this._pagehideHandler) {
      this._pagehideHandler = () => {
        if (this.isHost) {
          this._clearFreeJoinListing();
          this._clearRoomDirectoryAnnouncement();
        }
      };
      window.addEventListener('pagehide', this._pagehideHandler);
    }
  }

  _attachTransport(label, client) {
    const entry = { label, client, connected: false };
    this._transports.push(entry);

    const onConnected = () => {
      if (this.closed) return;
      if (!entry.connected) {
        entry.connected = true;
        this._connectedCount++;
      }
      try {
        client.subscribe(this.topic, { qos: 0 });
      } catch (_) {}

      if (this._connectedCount === 1) {
        this.callbacks.onStatus('connected', { code: this.code, transport: label });
      }

      if (this.isHost) {
        this._broadcastLobby();
      } else if (!this._joinedConfirmed) {
        this._sendJoinRequest();
      }
    };

    client.on('connect', onConnected);

    client.on('message', (_topic, rawPayload) => {
      if (this.closed) return;
      const text = typeof rawPayload === 'string'
        ? rawPayload
        : (rawPayload && typeof rawPayload.toString === 'function' ? rawPayload.toString() : '');
      if (!text) return;

      let msg = null;
      try {
        msg = JSON.parse(text);
      } catch (_) {
        return;
      }
      this._handleMessage(msg);
    });

    client.on('close', () => {
      if (entry.connected) {
        entry.connected = false;
        this._connectedCount = Math.max(0, this._connectedCount - 1);
        if (!this.closed && this._connectedCount === 0) {
          this.callbacks.onStatus('reconnecting', { code: this.code });
        }
      }
    });

    client.on('error', () => {
      // Individual broker errors are silent as long as another broker or ntfy succeeds
    });
  }

  _publish(payload) {
    if (this.closed || !this.topic) return;
    const envelope = {
      ...payload,
      mid: `${this.clientId}_${++this._seq}`,
      senderId: this.clientId
    };
    const serialized = JSON.stringify(envelope);
    for (const entry of this._transports) {
      if (entry.client && entry.client.connected) {
        try {
          entry.client.publish(this.topic, serialized, { qos: 0 });
        } catch (_) {}
      }
    }
  }

  _markSeen(mid) {
    if (!mid) return false;
    if (this._seenSet.has(mid)) return true;
    this._seenSet.add(mid);
    this._seenQueue.push(mid);
    if (this._seenQueue.length > MAX_SEEN_MIDS) {
      const oldest = this._seenQueue.shift();
      this._seenSet.delete(oldest);
    }
    return false;
  }

  // ---------- Message Handling ----------

  _handleMessage(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.senderId === this.clientId) return;
    if (this._markSeen(msg.mid)) return;

    if (this.isHost) {
      this._handleHostMessage(msg);
    } else {
      this._handleClientMessage(msg);
    }
  }

  _handleHostMessage(msg) {
    const now = Date.now();

    if (msg.type === 'join') {
      const token = String(msg.seatToken || '');
      const name = sanitizeName(msg.name, 'Player');

      // 1. Check for existing seat matching seatToken (reconnect or duplicate join)
      let seat = token ? this.seats.find((s) => s.seatToken === token && !s.isHost) : null;
      let wasDisconnected = false;

      if (seat) {
        wasDisconnected = Boolean(seat.disconnected);
        seat.occupied = true;
        seat.isBot = false;
        seat.name = name;
        seat.disconnected = false;
        seat.aiTakeover = false;
        seat.clientId = msg.senderId;
        seat.lastSeen = now;
      } else {
        // 2. If match already started, do not allow brand-new strangers to take seats
        if (this.started) {
          this._publish({
            type: 'reject',
            targetClientId: msg.senderId,
            reason: 'Match is already in progress.'
          });
          return;
        }
        // 3. Assign first open seat
        seat = this.seats.find((s) => !s.occupied && !s.isBot);
        if (!seat) {
          this._publish({
            type: 'reject',
            targetClientId: msg.senderId,
            reason: 'Room is full.'
          });
          return;
        }
        seat.occupied = true;
        seat.isHost = false;
        seat.isBot = false;
        seat.name = name;
        seat.ready = false;
        seat.disconnected = false;
        seat.aiTakeover = false;
        seat.seatToken = token || `tok_${msg.senderId}`;
        seat.clientId = msg.senderId;
        seat.lastSeen = now;
      }

      this._publish({
        type: 'welcome',
        targetClientId: msg.senderId,
        seat: seat.seat,
        started: this.started,
        settings: { ...this.settings },
        seats: this.seats.map(publicSeatView)
      });

      if (this.started && this.lastSnapshot) {
        this._publish({
          type: 'snapshot',
          targetClientId: msg.senderId,
          snap: this.lastSnapshot,
          ts: now
        });
      }

      this._updateFreeJoinListing();
      this._broadcastLobby();
      this._emitLobbyUpdate();

      if (wasDisconnected) {
        this.callbacks.onSeatReconnect(seat.seat, publicSeatView(seat));
      }
      return;
    }

    if (msg.type === 'ping') {
      const seat = this._findSeatByTokenOrClient(msg.seat, msg.seatToken, msg.senderId);
      if (seat && !seat.isHost) {
        const wasDisconnected = Boolean(seat.disconnected);
        seat.lastSeen = now;
        seat.clientId = msg.senderId;
        if (wasDisconnected) {
          seat.disconnected = false;
          seat.aiTakeover = false;
          this._broadcastLobby();
          this._emitLobbyUpdate();
          this.callbacks.onSeatReconnect(seat.seat, publicSeatView(seat));
        }
      }
      return;
    }

    if (msg.type === 'ready') {
      const seat = this._findSeatByTokenOrClient(msg.seat, msg.seatToken, msg.senderId);
      if (seat && !seat.isHost) {
        seat.ready = Boolean(msg.ready);
        seat.lastSeen = now;
        this._broadcastLobby();
        this._emitLobbyUpdate();
      }
      return;
    }

    if (msg.type === 'cmd') {
      const seat = this._findSeatByTokenOrClient(msg.seat, msg.seatToken, msg.senderId);
      if (seat && !seat.isHost && !seat.isBot) {
        seat.lastSeen = now;
        if (seat.disconnected) {
          seat.disconnected = false;
          seat.aiTakeover = false;
          this._broadcastLobby();
          this._emitLobbyUpdate();
          this.callbacks.onSeatReconnect(seat.seat, publicSeatView(seat));
        }
        this.callbacks.onCommand(seat.seat, msg.cmd, { local: false, ts: msg.ts || now });
      }
      return;
    }

    if (msg.type === 'leave') {
      const seat = this._findSeatByTokenOrClient(msg.seat, msg.seatToken, msg.senderId);
      if (!seat || seat.isHost) return;
      if (this.started) {
        if (!seat.disconnected) {
          seat.disconnected = true;
          seat.aiTakeover = true;
          this._broadcastLobby();
          this._emitLobbyUpdate();
          this.callbacks.onSeatDisconnect(seat.seat, publicSeatView(seat));
        }
      } else {
        seat.occupied = false;
        seat.isBot = false;
        seat.name = '';
        seat.ready = false;
        seat.disconnected = false;
        seat.aiTakeover = false;
        seat.seatToken = null;
        seat.clientId = null;
        seat.lastSeen = 0;
        this._updateFreeJoinListing();
        this._broadcastLobby();
        this._emitLobbyUpdate();
      }
    }
  }

  _handleClientMessage(msg) {
    if (msg.targetClientId && msg.targetClientId !== this.clientId) return;

    if (msg.type === 'welcome') {
      this._joinedConfirmed = true;
      this.mySeat = Number.isInteger(msg.seat) ? msg.seat : -1;
      if (this._joinRetryTimer) {
        clearInterval(this._joinRetryTimer);
        this._joinRetryTimer = null;
      }
      if (msg.settings) this.settings = { ...this.settings, ...msg.settings };
      if (Array.isArray(msg.seats)) this.seats = msg.seats.map((s) => ({ ...s }));
      const wasStarted = this.started;
      this.started = Boolean(msg.started);
      this._emitLobbyUpdate();

      if (this.started && !wasStarted) {
        this.callbacks.onMatchStart({
          settings: { ...this.settings },
          seats: this.seats.map(publicSeatView),
          reconnected: true
        });
      }
      return;
    }

    if (msg.type === 'reject') {
      if (this._joinRetryTimer) {
        clearInterval(this._joinRetryTimer);
        this._joinRetryTimer = null;
      }
      this.callbacks.onError(msg.reason || 'Could not join room.');
      return;
    }

    if (msg.type === 'kicked') {
      this.callbacks.onError('You were removed from the lobby by the host.');
      this.close();
      return;
    }

    if (msg.type === 'roomClosed') {
      this.callbacks.onError('The host closed the room.');
      this.close();
      return;
    }

    if (msg.type === 'lobby') {
      if (msg.settings) this.settings = { ...this.settings, ...msg.settings };
      if (Array.isArray(msg.seats)) this.seats = msg.seats.map((s) => ({ ...s }));
      this.started = Boolean(msg.started);
      this._emitLobbyUpdate();
      return;
    }

    if (msg.type === 'start') {
      this.started = true;
      if (msg.payload?.settings) this.settings = { ...this.settings, ...msg.payload.settings };
      if (Array.isArray(msg.payload?.seats)) this.seats = msg.payload.seats.map((s) => ({ ...s }));
      this._emitLobbyUpdate();
      this.callbacks.onMatchStart(msg.payload || {});
      return;
    }

    if (msg.type === 'snapshot') {
      if (msg.snap) {
        this.lastSnapshot = msg.snap;
        this.callbacks.onSnapshot(msg.snap, { ts: msg.ts || Date.now() });
      }
    }
  }

  _findSeatByTokenOrClient(seatIdx, seatToken, senderId) {
    if (seatToken) {
      const byToken = this.seats.find((s) => s.seatToken === seatToken);
      if (byToken) return byToken;
    }
    if (Number.isInteger(seatIdx) && this.seats[seatIdx]) {
      const s = this.seats[seatIdx];
      if (!s.clientId || s.clientId === senderId) return s;
    }
    return this.seats.find((s) => s.clientId === senderId) || null;
  }

  // ---------- Timers, Heartbeats & 12s Grace Watchdog ----------

  _startTimers() {
    this._heartbeatTimer = setInterval(() => {
      if (this.closed) return;
      if (this.isHost) {
        this._publish({ type: 'hostPing', ts: Date.now() });
      } else if (this.mySeat >= 0) {
        this._publish({ type: 'ping', seat: this.mySeat, seatToken: this.seatToken, ts: Date.now() });
      }
    }, HEARTBEAT_MS);

    if (this._heartbeatTimer && typeof this._heartbeatTimer.unref === 'function') {
      this._heartbeatTimer.unref();
    }

    if (this.isHost) {
      this._watchdogTimer = setInterval(() => {
        if (this.closed) return;
        const now = Date.now();
        let changed = false;
        const newlyDisconnected = [];

        for (const seat of this.seats) {
          if (!seat.occupied || seat.isHost || seat.isBot || seat.disconnected) continue;
          if (seat.lastSeen > 0 && now - seat.lastSeen > DISCONNECT_GRACE_MS) {
            seat.disconnected = true;
            seat.aiTakeover = true;
            changed = true;
            newlyDisconnected.push(seat);
          }
        }

        if (changed) {
          this._broadcastLobby();
          this._emitLobbyUpdate();
          for (const seat of newlyDisconnected) {
            this.callbacks.onSeatDisconnect(seat.seat, publicSeatView(seat));
          }
        }
      }, WATCHDOG_MS);

      if (this._watchdogTimer && typeof this._watchdogTimer.unref === 'function') {
        this._watchdogTimer.unref();
      }
    }
  }

  _sendJoinRequest() {
    if (this.closed || this.isHost) return;
    this._publish({
      type: 'join',
      name: this.myName,
      seatToken: this.seatToken
    });
  }

  _broadcastLobby() {
    if (!this.isHost || this.closed) return;
    this._publish({
      type: 'lobby',
      started: this.started,
      settings: { ...this.settings },
      seats: this.seats.map(publicSeatView)
    });
  }

  _emitLobbyUpdate() {
    this.callbacks.onLobbyUpdate(this.getLobbyState());
  }

  // ---------- GreenThumbGames Free Join & Room Directory ----------

  _getSeatCounts() {
    const maxPlayers = this.seats.length;
    const playerCount = Math.max(1, this.seats.filter((s) => s.occupied).length);
    return { playerCount, maxPlayers };
  }

  _registerDirectoryListings() {
    const { playerCount, maxPlayers } = this._getSeatCounts();
    if (typeof globalThis !== 'undefined' && globalThis.GTMenu && typeof globalThis.GTMenu.announceRoom === 'function') {
      try {
        globalThis.GTMenu.announceRoom(this.code, 'RoboticGreenthumb');
      } catch (_) {}
    }
    if (typeof globalThis !== 'undefined' && globalThis.GTFreeJoin && typeof globalThis.GTFreeJoin.registerOpenRoom === 'function') {
      try {
        globalThis.GTFreeJoin.setOpenRoomPublic(this.isPublic);
        globalThis.GTFreeJoin.registerOpenRoom({
          code: this.code,
          folder: 'RoboticGreenthumb',
          title: 'Robotic Greenthumb',
          hostName: this.myName,
          playerCount,
          maxPlayers
        });
      } catch (_) {}
    }
  }

  _updateFreeJoinListing() {
    if (!this.isHost || this.started) return;
    const { playerCount, maxPlayers } = this._getSeatCounts();
    if (typeof globalThis !== 'undefined' && globalThis.GTFreeJoin && typeof globalThis.GTFreeJoin.updateOpenRoom === 'function') {
      try {
        globalThis.GTFreeJoin.updateOpenRoom({
          hostName: this.myName,
          playerCount,
          maxPlayers
        });
      } catch (_) {}
    }
  }

  _clearFreeJoinListing() {
    if (typeof globalThis !== 'undefined' && globalThis.GTFreeJoin && typeof globalThis.GTFreeJoin.clearOpenRoom === 'function') {
      try {
        globalThis.GTFreeJoin.clearOpenRoom();
      } catch (_) {}
    }
  }

  _clearRoomDirectoryAnnouncement() {
    if (typeof globalThis !== 'undefined' && globalThis.GTMenu && typeof globalThis.GTMenu.clearRoomAnnouncement === 'function') {
      try {
        globalThis.GTMenu.clearRoomAnnouncement();
      } catch (_) {}
    }
  }
}
