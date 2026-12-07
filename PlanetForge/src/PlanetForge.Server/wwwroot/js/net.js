import {
  DEFAULT_CATALOG,
  MAP_SIZES,
  getMapSizeConfig,
  buildCatalogIndex,
  decodeBase64ToUint8Array
} from "./catalog.js";
import {
  MAX_PLAYERS,
  TICK_INTERVAL_MS,
  generateRandomSeed,
  createGameState,
  createBiomeParams,
  getPlayerPlanet,
  decodeExploredRleB64,
  sanitizePlayerName,
  addOrReconnectPlayer,
  setPlayerConnected,
  removePlayer,
  applyAction,
  tickSimulation,
  buildLobbyStatePayload,
  buildGameStatePayload
} from "./engine.js";
import {
  createSaveSnapshot,
  restoreGameStateFromSnapshot
} from "./save.js";
import {
  createRelayRoom,
  generateRoomCode
} from "./relay.js";

export { decodeBase64ToUint8Array, buildCatalogIndex, MAP_SIZES } from "./catalog.js";

const TAB_PLAYER_ID_KEY = "pf_tab_player_id";
const JOIN_RETRY_MS = 1400;
const JOIN_TIMEOUT_MS = 12000;
const HEARTBEAT_INTERVAL_MS = 2500;
const HOST_SILENCE_TIMEOUT_MS = 12000;
const SLOW_PEER_PACING_MS = 1500;

function generatePlayerId() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let out = "p_";
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const buf = new Uint8Array(10);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < 10; i += 1) {
      out += chars[buf[i] % chars.length];
    }
    return out;
  }
  for (let i = 0; i < 10; i += 1) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function resolveSessionStorage(customStorage) {
  if (customStorage) {
    return customStorage;
  }
  try {
    if (typeof globalThis !== "undefined" && globalThis.sessionStorage) {
      return globalThis.sessionStorage;
    }
  } catch (_err) {
    return null;
  }
  return null;
}

function getOrCreateTabPlayerId(options = {}) {
  if (options.playerId) {
    return String(options.playerId);
  }
  const storage = resolveSessionStorage(options.storage);
  if (storage) {
    try {
      const existing = storage.getItem(TAB_PLAYER_ID_KEY);
      if (existing) {
        return existing;
      }
      const created = generatePlayerId();
      storage.setItem(TAB_PLAYER_ID_KEY, created);
      return created;
    } catch (_err) {}
  }
  return generatePlayerId();
}

function resolveTransportMode(options = {}) {
  if (options.transportMode === "ws" || options.transportMode === "relay") {
    return options.transportMode;
  }
  try {
    if (typeof window !== "undefined" && window.location && typeof window.location.search === "string") {
      const params = new URLSearchParams(window.location.search);
      if (params.get("transport") === "ws") {
        return "ws";
      }
    }
  } catch (_err) {}
  return "relay";
}

export class PlanetForgeNet {
  constructor(handlers = {}, options = {}) {
    this.handlers = handlers || {};
    this.options = options || {};
    this.transportMode = resolveTransportMode(this.options);

    this.ws = null;
    this.connectPromise = null;
    this.nextReqId = 1;
    this.catalog = null;

    this.cachedBiomeParams = null;
    this.cachedBiomeParamsSeed = null;
    this.cachedExploredBitset = null;
    this.cachedExploredRev = -1;
    this.cachedMountainBitset = null;
    this.cachedMountainRev = -1;
    this.cachedPlanetId = null;
    this.latestLobbyState = null;
    this.latestEnrichedGameState = null;

    this.playerId = getOrCreateTabPlayerId(this.options);
    this.seat = -1;
    this.hostSeat = 0;
    this.roomCode = null;
    this.isHost = false;
    this.phase = "lobby";
    this.epoch = 0;
    this.resumedFromSave = false;

    this.relay = null;
    this.gameState = null;
    this._welcomed = false;
    this._playerName = "";
    this._joinRetryTimer = null;
    this._joinTimeoutTimer = null;
    this._heartbeatTimer = null;
    this._hostCheckTimer = null;
    this._tickTimer = null;
    this._slowSyncTimer = null;
    this._lastHostSeenAt = 0;
    this._lastSlowSentAt = new Map();
    this._peerLastSeen = new Map();
    this._peerExploredRev = new Map();
    this._joinResolver = null;
  }

  async fetchCatalog() {
    if (this.transportMode === "ws") {
      try {
        const resp = await fetch("/api/catalog", { cache: "no-store" });
        if (resp.ok) {
          const json = await resp.json();
          this.catalog = buildCatalogIndex(json);
          return this.catalog;
        }
      } catch (_err) {}
    }
    this.catalog = buildCatalogIndex(DEFAULT_CATALOG);
    return this.catalog;
  }

  resetRoomCache() {
    this.cachedBiomeParams = null;
    this.cachedBiomeParamsSeed = null;
    this.cachedExploredBitset = null;
    this.cachedExploredRev = -1;
    this.cachedMountainBitset = null;
    this.cachedMountainRev = -1;
    this.cachedPlanetId = null;
    this.latestLobbyState = null;
    this.latestEnrichedGameState = null;
    this.seat = -1;
    this.hostSeat = 0;
    this.roomCode = null;
    this.isHost = false;
    this.phase = "lobby";
    this.epoch = 0;
    this.resumedFromSave = false;
    this.gameState = null;
    this._welcomed = false;
    this._lastHostSeenAt = 0;
    this._lastSlowSentAt.clear();
    this._peerLastSeen.clear();
    this._peerExploredRev.clear();
  }

  isConnected() {
    if (this.transportMode === "ws") {
      return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
    }
    return this.relay !== null;
  }

  async ensureConnected() {
    if (this.transportMode !== "ws") {
      return;
    }
    if (this.isConnected()) {
      return;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }

    const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const url = proto + "//" + window.location.host + "/ws";

    this.connectPromise = new Promise((resolve, reject) => {
      let settled = false;
      let socket;
      try {
        socket = new WebSocket(url);
      } catch (err) {
        this.connectPromise = null;
        reject(err);
        return;
      }

      this.ws = socket;

      socket.addEventListener("open", () => {
        this.connectPromise = null;
        settled = true;
        if (this.handlers.onConnectionChange) {
          this.handlers.onConnectionChange(true);
        }
        resolve();
      });

      socket.addEventListener("message", (event) => {
        this._handleWsRawMessage(event.data);
      });

      socket.addEventListener("error", () => {
        if (!settled) {
          this.connectPromise = null;
          settled = true;
          reject(new Error("WebSocket connection failed."));
        }
      });

      socket.addEventListener("close", () => {
        if (this.ws === socket) {
          this.ws = null;
        }
        this.connectPromise = null;
        if (!settled) {
          settled = true;
          reject(new Error("WebSocket closed before opening."));
        }
        if (this.handlers.onConnectionChange) {
          this.handlers.onConnectionChange(false);
        }
      });
    });

    return this.connectPromise;
  }

  _handleWsRawMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (_err) {
      return;
    }
    if (!msg || typeof msg !== "object") {
      return;
    }

    switch (msg.type) {
      case "welcome":
        this.playerId = msg.playerId || this.playerId;
        this.seat = typeof msg.seat === "number" ? msg.seat : -1;
        this.roomCode = msg.roomCode || null;
        this.cachedBiomeParams = null;
        this.cachedBiomeParamsSeed = null;
        this.cachedExploredBitset = null;
        this.cachedExploredRev = -1;
        if (this.handlers.onWelcome) {
          this.handlers.onWelcome(msg);
        }
        break;
      case "lobby_state":
        if (!this.roomCode || msg.roomCode !== this.roomCode) {
          return;
        }
        this.latestLobbyState = msg;
        if (this.handlers.onLobbyState) {
          this.handlers.onLobbyState(msg);
        }
        break;
      case "game_state": {
        if (!this.roomCode || msg.roomCode !== this.roomCode) {
          return;
        }
        const enriched = this._enrichReceivedGameState(msg);
        this.latestEnrichedGameState = enriched;
        if (this.handlers.onGameState) {
          this.handlers.onGameState(enriched);
        }
        break;
      }
      case "action_result":
        if (this.handlers.onActionResult) {
          this.handlers.onActionResult(msg);
        }
        break;
      case "error":
        if (this.handlers.onError) {
          this.handlers.onError(msg);
        }
        break;
      case "pong":
        if (this.handlers.onPong) {
          this.handlers.onPong(msg);
        }
        break;
      default:
        break;
    }
  }

  _sendWs(obj) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    try {
      this.ws.send(JSON.stringify(obj));
      return true;
    } catch (_err) {
      return false;
    }
  }

  _clearTimers() {
    if (this._joinRetryTimer) {
      clearInterval(this._joinRetryTimer);
      this._joinRetryTimer = null;
    }
    if (this._joinTimeoutTimer) {
      clearTimeout(this._joinTimeoutTimer);
      this._joinTimeoutTimer = null;
    }
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
      this._heartbeatTimer = null;
    }
    if (this._hostCheckTimer) {
      clearInterval(this._hostCheckTimer);
      this._hostCheckTimer = null;
    }
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
      this._tickTimer = null;
    }
    if (this._slowSyncTimer) {
      clearTimeout(this._slowSyncTimer);
      this._slowSyncTimer = null;
    }
  }

  _teardownRelayRoom() {
    this._clearTimers();
    if (this._joinResolver) {
      const resolve = this._joinResolver;
      this._joinResolver = null;
      resolve(false);
    }
    const oldRelay = this.relay;
    this.relay = null;
    if (oldRelay) {
      try {
        oldRelay.close();
      } catch (_err) {}
    }
  }

  async createLobby(playerName, seedOrOptions = null) {
    let seed = null;
    let mapSize = null;
    let snapshot = null;
    if (typeof seedOrOptions === "number" && Number.isFinite(seedOrOptions)) {
      seed = seedOrOptions;
    } else if (seedOrOptions && typeof seedOrOptions === "object") {
      if (typeof seedOrOptions.seed === "number" && Number.isFinite(seedOrOptions.seed)) {
        seed = seedOrOptions.seed;
      }
      if (typeof seedOrOptions.mapSize === "string" && seedOrOptions.mapSize.length > 0) {
        mapSize = seedOrOptions.mapSize;
      } else if (typeof seedOrOptions.mapSizeId === "string" && seedOrOptions.mapSizeId.length > 0) {
        mapSize = seedOrOptions.mapSizeId;
      }
      if (seedOrOptions.snapshot) {
        snapshot = seedOrOptions.snapshot;
      }
    }

    if (seed === null || seed === undefined) {
      if (!snapshot) {
        seed = generateRandomSeed();
      }
    } else {
      seed = seed | 0;
    }

    if (this.transportMode === "ws") {
      await this.ensureConnected();
      this.resetRoomCache();
      const payload = {
        type: "create_lobby",
        playerName: playerName || ""
      };
      if (this.playerId) {
        payload.playerId = this.playerId;
      }
      if (typeof seed === "number" && Number.isFinite(seed)) {
        payload.seed = seed;
      }
      if (mapSize) {
        payload.mapSize = mapSize;
      }
      return this._sendWs(payload);
    }

    if (!this.catalog) {
      await this.fetchCatalog();
    }

    this._teardownRelayRoom();
    this.resetRoomCache();

    const roomCode = generateRoomCode();
    if (snapshot) {
      this.gameState = restoreGameStateFromSnapshot(snapshot, this.catalog);
      this.resumedFromSave = true;
    } else {
      const sizeCfg = getMapSizeConfig(mapSize || "small");
      this.gameState = createGameState(seed, this.catalog, sizeCfg.width, sizeCfg.height);
      this.resumedFromSave = false;
    }

    this.roomCode = roomCode;
    this.isHost = true;
    this.hostSeat = 0;
    this.seat = 0;
    this.phase = "lobby";
    this.epoch = 1;
    this._welcomed = true;
    this._playerName = sanitizePlayerName(playerName, 0);

    addOrReconnectPlayer(this.gameState, this.playerId, this._playerName, 0, true);

    const relayOpts = Object.assign({}, this.options.relayOptions || {}, {
      roomCode,
      isHost: true,
      peerId: this.playerId,
      onMessage: (msg, meta) => {
        if (this.relay !== room) {
          return;
        }
        this._handleRelayMessage(msg, meta);
      },
      onStatus: (status) => {
        if (this.relay !== room) {
          return;
        }
        this._handleRelayStatus(status);
      }
    });

    const room = createRelayRoom(relayOpts);
    this.relay = room;
    this._startHostTimers();

    if (this.handlers.onConnectionChange) {
      this.handlers.onConnectionChange(true);
    }

    const welcomeMsg = {
      type: "welcome",
      playerId: this.playerId,
      seat: 0,
      roomCode: this.roomCode,
      hostSeat: 0,
      isHost: true,
      epoch: this.epoch
    };
    if (this.handlers.onWelcome) {
      this.handlers.onWelcome(welcomeMsg);
    }

    this._emitAndBroadcastLobbyState(false);
    return true;
  }

  async joinLobby(roomCode, playerName) {
    const code = String(roomCode || "").trim().toUpperCase();
    if (this.transportMode === "ws") {
      await this.ensureConnected();
      this.resetRoomCache();
      const payload = {
        type: "join_lobby",
        roomCode: code,
        playerName: playerName || ""
      };
      if (this.playerId) {
        payload.playerId = this.playerId;
      }
      return this._sendWs(payload);
    }

    if (code.length !== 5) {
      if (this.handlers.onError) {
        this.handlers.onError({
          type: "error",
          code: "INVALID_ROOM_CODE",
          message: "Please enter a 5-character room code."
        });
      }
      return false;
    }

    if (!this.catalog) {
      await this.fetchCatalog();
    }

    this._teardownRelayRoom();
    this.resetRoomCache();

    this.roomCode = code;
    this.isHost = false;
    this.phase = "lobby";
    this._welcomed = false;
    this._playerName = String(playerName || "").trim();

    return new Promise((resolve) => {
      this._joinResolver = resolve;

      const relayOpts = Object.assign({}, this.options.relayOptions || {}, {
        roomCode: code,
        isHost: false,
        peerId: this.playerId,
        onMessage: (msg, meta) => {
          if (this.relay !== room) {
            return;
          }
          this._handleRelayMessage(msg, meta);
        },
        onStatus: (status) => {
          if (this.relay !== room) {
            return;
          }
          this._handleRelayStatus(status);
        }
      });

      const room = createRelayRoom(relayOpts);
      this.relay = room;

      const sendJoinReq = () => {
        if (this.relay !== room || this._welcomed || this.isHost) {
          return;
        }
        room.send({
          type: "join_req",
          playerId: this.playerId,
          playerName: this._playerName
        });
      };

      sendJoinReq();

      this._joinRetryTimer = setInterval(() => {
        sendJoinReq();
      }, JOIN_RETRY_MS);

      this._joinTimeoutTimer = setTimeout(() => {
        if (this.relay !== room || this._welcomed) {
          return;
        }
        const errPayload = {
          type: "error",
          code: "JOIN_TIMEOUT",
          message: "No host found in room (timed out)."
        };
        this._teardownRelayRoom();
        if (this.handlers.onError) {
          this.handlers.onError(errPayload);
        }
      }, JOIN_TIMEOUT_MS);
    });
  }

  _startHostTimers() {
    if (this._heartbeatTimer) {
      clearInterval(this._heartbeatTimer);
    }
    this._heartbeatTimer = setInterval(() => {
      if (!this.relay || !this.isHost) {
        return;
      }
      this.relay.broadcast({
        type: "hb",
        epoch: this.epoch,
        hostId: this.playerId,
        hostSeat: this.hostSeat
      }, { excludeSlow: true });
    }, HEARTBEAT_INTERVAL_MS);
  }

  _startGuestHostMonitor() {
    if (this._hostCheckTimer) {
      clearInterval(this._hostCheckTimer);
    }
    this._hostCheckTimer = setInterval(() => {
      if (!this.relay || this.isHost || !this._welcomed) {
        return;
      }
      if (this._lastHostSeenAt > 0 && Date.now() - this._lastHostSeenAt > HOST_SILENCE_TIMEOUT_MS) {
        this._handleHostDeparture();
      }
    }, 2000);
  }

  _startSimulationTickLoop() {
    if (this._tickTimer) {
      clearInterval(this._tickTimer);
    }
    this._tickTimer = setInterval(() => {
      if (!this.isHost || !this.gameState || this.phase !== "playing") {
        return;
      }
      tickSimulation(this.gameState, TICK_INTERVAL_MS);
      this._broadcastGameState(false);
    }, TICK_INTERVAL_MS);
  }

  startGame() {
    if (this.transportMode === "ws") {
      return this._sendWs({ type: "start_game" });
    }
    if (!this.isHost || !this.gameState || !this.relay) {
      return false;
    }
    this.phase = "playing";
    this._emitAndBroadcastLobbyState(true);
    this._startSimulationTickLoop();
    this._broadcastGameState(true);
    return true;
  }

  leaveLobby() {
    if (this.transportMode === "ws") {
      const ok = this._sendWs({ type: "leave_lobby" });
      this.resetRoomCache();
      return ok;
    }
    if (this.relay) {
      try {
        this.relay.broadcast({
          type: "leave_req",
          playerId: this.playerId,
          seat: this.seat
        });
      } catch (_err) {}
    }
    this._teardownRelayRoom();
    this.resetRoomCache();
    if (this.handlers.onConnectionChange) {
      this.handlers.onConnectionChange(false);
    }
    return true;
  }

  sendAction(kind, params = {}) {
    const reqId = this.nextReqId;
    this.nextReqId += 1;
    const action = Object.assign({ kind }, params);

    if (this.transportMode === "ws") {
      return this._sendWs({
        type: "action",
        reqId,
        action
      });
    }

    if (!this.relay) {
      return false;
    }

    if (this.isHost && this.gameState) {
      const res = applyAction(this.gameState, this.playerId, action, Date.now());
      const resultMsg = Object.assign({ type: "action_result", reqId }, res);
      if (this.handlers.onActionResult) {
        this.handlers.onActionResult(resultMsg);
      }
      if (res.stateChanged) {
        this._broadcastGameState(true);
      }
      return true;
    }

    return this.relay.send({
      type: "action",
      reqId,
      playerId: this.playerId,
      action
    });
  }

  ping() {
    if (this.transportMode === "ws") {
      return this._sendWs({
        type: "ping",
        clientTime: Date.now()
      });
    }
    if (this.handlers.onPong) {
      this.handlers.onPong({ type: "pong", clientTime: Date.now(), serverTime: Date.now() });
    }
    return true;
  }

  createCurrentSaveSnapshot(meta = {}) {
    if (this.isHost && this.gameState) {
      return createSaveSnapshot(this.gameState, Object.assign({ roomCode: this.roomCode }, meta));
    }
    if (this.latestEnrichedGameState) {
      return createSaveSnapshot(this.latestEnrichedGameState, Object.assign({ roomCode: this.roomCode }, meta));
    }
    return null;
  }

  _handleRelayStatus(status) {
    if (this.handlers.onTransportStatus) {
      this.handlers.onTransportStatus(status);
    }
    if (!this.isHost && !this._welcomed && status && status.state === "ready" && this.relay) {
      this.relay.send({
        type: "join_req",
        playerId: this.playerId,
        playerName: this._playerName
      });
    }
  }

  _allocateLowestFreeSeat() {
    const used = new Set();
    for (const p of this.gameState.players.values()) {
      used.add(p.seat);
    }
    for (let s = 0; s < MAX_PLAYERS; s += 1) {
      if (!used.has(s)) {
        return s;
      }
    }
    return -1;
  }

  _emitAndBroadcastLobbyState(broadcast = true) {
    if (!this.gameState) {
      return;
    }
    const payload = buildLobbyStatePayload(
      this.roomCode,
      this.phase,
      this.hostSeat,
      this.gameState.world.seed,
      this.gameState
    );
    if (this.resumedFromSave) {
      payload.resumedFromSave = true;
    }
    this.latestLobbyState = payload;
    if (this.handlers.onLobbyState) {
      this.handlers.onLobbyState(payload);
    }
    if (broadcast && this.relay) {
      this.relay.broadcast(payload);
    }
  }

  _enrichReceivedGameState(rawMsg) {
    let msg = rawMsg;
    if (rawMsg && rawMsg.planetStates && Array.isArray(rawMsg.players) && this.playerId) {
      const me = rawMsg.players.find((p) => p && p.playerId === this.playerId);
      const myPlanetId = me && me.planetId ? me.planetId : (rawMsg.planetId || "home");
      if (myPlanetId !== rawMsg.planetId && rawMsg.planetStates[myPlanetId]) {
        msg = Object.assign({}, rawMsg, rawMsg.planetStates[myPlanetId]);
      }
    }
    const incomingPlanetId = msg.planetId || "home";
    if (this.cachedPlanetId !== incomingPlanetId) {
      this.cachedPlanetId = incomingPlanetId;
      this.cachedExploredBitset = null;
      this.cachedExploredRev = -1;
      this.cachedMountainBitset = null;
      this.cachedMountainRev = -1;
      this.cachedBiomeParamsSeed = null;
    }
    if (typeof msg.seed === "number" && this.cachedBiomeParamsSeed !== msg.seed) {
      this.cachedBiomeParamsSeed = msg.seed;
      this.cachedBiomeParams = createBiomeParams(msg.seed);
    }
    const totalTiles = (msg.mapWidth | 0) * (msg.mapHeight | 0);
    if (typeof msg.exploredRleB64 === "string" && msg.exploredRleB64.length > 0 && totalTiles > 0) {
      this.cachedExploredBitset = decodeExploredRleB64(msg.exploredRleB64, totalTiles);
      if (typeof msg.exploredRev === "number") {
        this.cachedExploredRev = msg.exploredRev;
      }
    }
    if (typeof msg.mountainRleB64 === "string" && msg.mountainRleB64.length > 0 && totalTiles > 0) {
      this.cachedMountainBitset = decodeExploredRleB64(msg.mountainRleB64, totalTiles);
      if (typeof msg.mountainRev === "number") {
        this.cachedMountainRev = msg.mountainRev;
      }
    }
    return Object.assign({}, msg, {
      biomeParams: this.cachedBiomeParams,
      exploredBitset: this.cachedExploredBitset,
      mountainBitset: this.cachedMountainBitset
    });
  }

  _buildLocalEnrichedGameState() {
    const hostPlayer = this.gameState.players ? this.gameState.players.get(this.playerId) : null;
    const hostPlanet = getPlayerPlanet(this.gameState, hostPlayer) || { id: "home", world: this.gameState.world };
    const hostPlanetId = hostPlanet.id || "home";
    const base = buildGameStatePayload(this.roomCode, this.phase, this.gameState, false, hostPlanetId);
    const world = hostPlanet.world || this.gameState.world;
    return Object.assign({}, base, {
      biomeParams: world.biomeParams,
      exploredBitset: world.exploredBitset,
      mountainBitset: world.mountainBitset || null
    });
  }

  _attachOtherPlanetStates(payload, includeExplored) {
    if (!this.gameState || !this.gameState.players) return payload;
    const hostPlanetId = payload.planetId || "home";
    const extraPlanets = new Set();
    for (const p of this.gameState.players.values()) {
      const pId = p.planetId || "home";
      if (pId !== hostPlanetId) {
        extraPlanets.add(pId);
      }
    }
    if (extraPlanets.size === 0) return payload;
    const planetStates = {};
    for (const pId of extraPlanets) {
      planetStates[pId] = buildGameStatePayload(this.roomCode, this.phase, this.gameState, includeExplored, pId);
    }
    return Object.assign({}, payload, { planetStates });
  }

  _broadcastGameState(immediateSlow = false) {
    if (!this.isHost || !this.gameState || !this.relay) {
      return;
    }

    const enrichedLocal = this._buildLocalEnrichedGameState();
    this.latestEnrichedGameState = enrichedLocal;
    if (this.handlers.onGameState) {
      this.handlers.onGameState(enrichedLocal);
    }

    const hostPlanetId = enrichedLocal.planetId || "home";
    const currentExploredRev = this.gameState.world.exploredRev || 0;
    let anyFastNeedsExplored = false;
    const fastPeerIds = [];
    for (const pid of this.gameState.players.keys()) {
      if (pid === this.playerId) {
        continue;
      }
      if (!this.relay.isSlowPeer(pid)) {
        fastPeerIds.push(pid);
        if (this._peerExploredRev.get(pid) !== currentExploredRev) {
          anyFastNeedsExplored = true;
        }
      }
    }

    if (anyFastNeedsExplored) {
      const fullPayload = this._attachOtherPlanetStates(
        buildGameStatePayload(this.roomCode, this.phase, this.gameState, true, hostPlanetId),
        true
      );
      if (this.relay.broadcast(fullPayload, { excludeSlow: true })) {
        for (const pid of fastPeerIds) {
          this._peerExploredRev.set(pid, currentExploredRev);
        }
      }
    } else {
      const deltaPayload = this._attachOtherPlanetStates(
        buildGameStatePayload(this.roomCode, this.phase, this.gameState, false, hostPlanetId),
        true
      );
      this.relay.broadcast(deltaPayload, { excludeSlow: true });
    }

    // Adaptive pacing for slow (ntfy.sh) peers
    if (this.relay.hasSlowPeers()) {
      this._syncSlowPeers(immediateSlow);
    }
  }

  _syncSlowPeers(forceCheck = false) {
    if (!this.isHost || !this.gameState || !this.relay) {
      return;
    }
    const now = Date.now();
    const currentExploredRev = this.gameState.world.exploredRev || 0;
    let earliestRemaining = 0;

    for (const [pid, player] of this.gameState.players.entries()) {
      if (pid === this.playerId || !this.relay.isSlowPeer(pid)) {
        continue;
      }
      const lastSent = this._lastSlowSentAt.get(pid) || 0;
      const elapsed = now - lastSent;
      if (elapsed >= SLOW_PEER_PACING_MS || (forceCheck && lastSent === 0)) {
        const needExplored = this._peerExploredRev.get(pid) !== currentExploredRev;
        const pId = player.planetId || "home";
        const payload = buildGameStatePayload(this.roomCode, this.phase, this.gameState, needExplored, pId);
        if (this.relay.send(payload, pid)) {
          this._lastSlowSentAt.set(pid, now);
          if (needExplored) {
            this._peerExploredRev.set(pid, currentExploredRev);
          }
        }
      } else {
        const rem = SLOW_PEER_PACING_MS - elapsed;
        if (earliestRemaining === 0 || rem < earliestRemaining) {
          earliestRemaining = rem;
        }
      }
    }

    if (earliestRemaining > 0 && !this._slowSyncTimer) {
      this._slowSyncTimer = setTimeout(() => {
        this._slowSyncTimer = null;
        this._syncSlowPeers(false);
      }, earliestRemaining);
    }
  }

  _handleRelayMessage(msg, _meta) {
    if (!msg || typeof msg !== "object") {
      return;
    }
    const senderId = msg.playerId || msg.from;
    if (this.isHost) {
      this._peerLastSeen.set(senderId, Date.now());
      this._handleHostMessage(msg, senderId);
    } else {
      this._handleGuestMessage(msg, senderId);
    }
  }

  _handleHostMessage(msg, senderId) {
    switch (msg.type) {
      case "join_req": {
        const existing = this.gameState.players.get(senderId);
        let seat = existing ? existing.seat : -1;
        if (!existing) {
          if (this.gameState.players.size >= MAX_PLAYERS) {
            this.relay.send({
              type: "error",
              code: "LOBBY_FULL",
              message: "Lobby is full (max 6 players)."
            }, msg.from);
            return;
          }
          seat = this._allocateLowestFreeSeat();
          if (seat < 0) {
            this.relay.send({
              type: "error",
              code: "LOBBY_FULL",
              message: "Lobby is full (max 6 players)."
            }, msg.from);
            return;
          }
        }

        const cleanName = sanitizePlayerName(msg.playerName, seat);
        addOrReconnectPlayer(this.gameState, senderId, cleanName, seat, true);

        this.relay.send({
          type: "welcome",
          playerId: senderId,
          seat,
          roomCode: this.roomCode,
          hostSeat: this.hostSeat,
          epoch: this.epoch,
          phase: this.phase
        }, msg.from);

        this._emitAndBroadcastLobbyState(true);

        if (this.phase === "playing") {
          this._peerExploredRev.delete(senderId);
          const fullPayload = buildGameStatePayload(this.roomCode, this.phase, this.gameState, true);
          if (this.relay.send(fullPayload, msg.from)) {
            this._peerExploredRev.set(senderId, this.gameState.world.exploredRev || 0);
            if (this.relay.isSlowPeer(msg.from)) {
              this._lastSlowSentAt.set(msg.from, Date.now());
            }
          }
          this._broadcastGameState(false);
        }
        break;
      }

      case "action": {
        if (!this.gameState.players.has(senderId)) {
          return;
        }
        const res = applyAction(this.gameState, senderId, msg.action || {}, Date.now());
        this.relay.send(Object.assign({
          type: "action_result",
          reqId: msg.reqId
        }, res), msg.from);
        if (res.stateChanged) {
          this._broadcastGameState(true);
        }
        break;
      }

      case "sync_req": {
        if (!this.gameState.players.has(senderId)) {
          return;
        }
        const fullPayload = buildGameStatePayload(this.roomCode, this.phase, this.gameState, true);
        if (this.relay.send(fullPayload, msg.from)) {
          this._peerExploredRev.set(senderId, this.gameState.world.exploredRev || 0);
        }
        break;
      }

      case "leave_req": {
        if (removePlayer(this.gameState, senderId)) {
          this._peerExploredRev.delete(senderId);
          this._peerLastSeen.delete(senderId);
          this._lastSlowSentAt.delete(senderId);
          this._emitAndBroadcastLobbyState(true);
          if (this.phase === "playing") {
            this._broadcastGameState(false);
          }
        }
        break;
      }

      default:
        break;
    }
  }

  _handleGuestMessage(msg, senderId) {
    if (msg.type === "hb" || msg.type === "lobby_state" || msg.type === "game_state" || msg.type === "welcome" || msg.type === "host_promote") {
      this._lastHostSeenAt = Date.now();
    }

    switch (msg.type) {
      case "error": {
        if (msg.code === "LOBBY_FULL") {
          this._teardownRelayRoom();
          if (this.handlers.onError) {
            this.handlers.onError(msg);
          }
          return;
        }
        if (this.handlers.onError) {
          this.handlers.onError(msg);
        }
        break;
      }

      case "welcome": {
        const firstWelcome = !this._welcomed;
        this._welcomed = true;
        if (this._joinRetryTimer) {
          clearInterval(this._joinRetryTimer);
          this._joinRetryTimer = null;
        }
        if (this._joinTimeoutTimer) {
          clearTimeout(this._joinTimeoutTimer);
          this._joinTimeoutTimer = null;
        }
        this.playerId = msg.playerId || this.playerId;
        this.seat = typeof msg.seat === "number" ? msg.seat : -1;
        this.hostSeat = typeof msg.hostSeat === "number" ? msg.hostSeat : 0;
        this.roomCode = msg.roomCode || this.roomCode;
        if (typeof msg.epoch === "number") {
          this.epoch = Math.max(this.epoch, msg.epoch);
        }
        if (msg.phase) {
          this.phase = msg.phase;
        }

        if (firstWelcome) {
          this._startGuestHostMonitor();
          if (this.handlers.onConnectionChange) {
            this.handlers.onConnectionChange(true);
          }
          if (this.handlers.onWelcome) {
            this.handlers.onWelcome(msg);
          }
          if (this._joinResolver) {
            const resolve = this._joinResolver;
            this._joinResolver = null;
            resolve(true);
          }
        }
        break;
      }

      case "lobby_state": {
        if (!this.roomCode || msg.roomCode !== this.roomCode) {
          return;
        }
        this.phase = msg.phase || this.phase;
        if (typeof msg.hostSeat === "number") {
          this.hostSeat = msg.hostSeat;
        }
        this.latestLobbyState = msg;
        if (this.handlers.onLobbyState) {
          this.handlers.onLobbyState(msg);
        }
        break;
      }

      case "game_state": {
        if (!this.roomCode || msg.roomCode !== this.roomCode) {
          return;
        }
        if (msg.phase) {
          this.phase = msg.phase;
        }
        const enriched = this._enrichReceivedGameState(msg);
        if (!this.cachedExploredBitset && this.relay) {
          this.relay.send({ type: "sync_req", playerId: this.playerId, needExplored: true });
        }
        this.latestEnrichedGameState = enriched;
        if (this.handlers.onGameState) {
          this.handlers.onGameState(enriched);
        }
        break;
      }

      case "action_result":
        if (this.handlers.onActionResult) {
          this.handlers.onActionResult(msg);
        }
        break;

      case "leave_req": {
        const hostPlayer = this._findCurrentHostPlayer();
        const hostPid = hostPlayer ? (hostPlayer.playerId || hostPlayer.id) : null;
        if (hostPlayer && (senderId === hostPid || msg.seat === this.hostSeat)) {
          this._handleHostDeparture();
        }
        break;
      }

      case "host_promote": {
        const incomingEpoch = typeof msg.epoch === "number" ? msg.epoch : 0;
        if (incomingEpoch > this.epoch) {
          this.epoch = incomingEpoch;
          if (typeof msg.hostSeat === "number") {
            this.hostSeat = msg.hostSeat;
          }
          if (msg.phase) {
            this.phase = msg.phase;
          }
          if (this.handlers.onHostMigrated) {
            this.handlers.onHostMigrated({
              hostId: msg.hostId,
              hostSeat: this.hostSeat,
              epoch: this.epoch,
              isLocalHost: false
            });
          }
        }
        break;
      }

      default:
        break;
    }
  }

  _findCurrentHostPlayer() {
    const list = (this.latestLobbyState && this.latestLobbyState.players)
      || (this.latestEnrichedGameState && this.latestEnrichedGameState.players)
      || [];
    return list.find((p) => p && p.seat === this.hostSeat) || null;
  }

  _handleHostDeparture() {
    if (this.isHost || !this._welcomed || !this.relay) {
      return;
    }
    const lobbyPlayers = (this.latestLobbyState && Array.isArray(this.latestLobbyState.players))
      ? this.latestLobbyState.players
      : ((this.latestEnrichedGameState && Array.isArray(this.latestEnrichedGameState.players))
        ? this.latestEnrichedGameState.players
        : []);

    const remaining = lobbyPlayers
      .filter((p) => p && p.seat !== this.hostSeat && p.connected !== false)
      .sort((a, b) => a.seat - b.seat);

    if (remaining.length === 0) {
      return;
    }

    const lowestId = remaining[0].playerId || remaining[0].id;
    if (lowestId !== this.playerId) {
      // Another lower-seat guest will promote; reset silence timer so we wait cleanly
      this._lastHostSeenAt = Date.now();
      return;
    }

    this._promoteSelfToHost(remaining);
  }

  _promoteSelfToHost(remainingPlayers) {
    if (this.isHost || !this.relay) {
      return;
    }
    if (this._hostCheckTimer) {
      clearInterval(this._hostCheckTimer);
      this._hostCheckTimer = null;
    }

    if (this.latestEnrichedGameState) {
      const snap = createSaveSnapshot(this.latestEnrichedGameState, { roomCode: this.roomCode });
      this.gameState = restoreGameStateFromSnapshot(snap, this.catalog);
    } else {
      const seed = this.latestLobbyState && typeof this.latestLobbyState.seed === "number"
        ? this.latestLobbyState.seed
        : null;
      const mapSizeId = this.latestLobbyState && typeof this.latestLobbyState.mapSizeId === "string"
        ? this.latestLobbyState.mapSizeId
        : "small";
      const sizeCfg = getMapSizeConfig(mapSizeId);
      const width = this.latestLobbyState && typeof this.latestLobbyState.mapWidth === "number"
        ? this.latestLobbyState.mapWidth
        : sizeCfg.width;
      const height = this.latestLobbyState && typeof this.latestLobbyState.mapHeight === "number"
        ? this.latestLobbyState.mapHeight
        : sizeCfg.height;
      this.gameState = createGameState(seed, this.catalog, width, height);
    }

    const gamePlayers = (this.latestEnrichedGameState && Array.isArray(this.latestEnrichedGameState.players))
      ? this.latestEnrichedGameState.players
      : [];
    const gamePlayersById = new Map();
    for (const gp of gamePlayers) {
      const gpId = gp && (gp.playerId || gp.id);
      if (gpId) {
        gamePlayersById.set(gpId, gp);
      }
    }

    this._peerExploredRev.clear();
    for (const rp of remainingPlayers) {
      const rpId = rp.playerId || rp.id;
      const restored = addOrReconnectPlayer(this.gameState, rpId, rp.name, rp.seat, rp.connected !== false);
      const gp = gamePlayersById.get(rpId);
      if (restored && gp) {
        if (typeof gp.x === "number" && typeof gp.y === "number") {
          restored.x = gp.x;
          restored.y = gp.y;
        }
        if (gp.inventory && typeof gp.inventory === "object") {
          const clonedInv = {};
          for (const [itemId, qty] of Object.entries(gp.inventory)) {
            const n = Math.trunc(Number(qty));
            if (Number.isFinite(n) && n > 0) {
              clonedInv[itemId] = n;
            }
          }
          restored.inventory = clonedInv;
        }
        if (typeof gp.scannerOreId === "string" && gp.scannerOreId.length > 0) {
          restored.scannerOreId = gp.scannerOreId;
        } else if (gp.scannerOreId === null) {
          restored.scannerOreId = null;
        }
      }
      if (rpId !== this.playerId) {
        this._peerLastSeen.set(rpId, Date.now());
      }
    }

    this.isHost = true;
    this.hostSeat = this.seat;
    this.epoch += 1;

    this.relay.promoteToHost();
    this._startHostTimers();
    if (this.phase === "playing") {
      this._startSimulationTickLoop();
    }

    this.relay.broadcast({
      type: "host_promote",
      hostId: this.playerId,
      hostSeat: this.hostSeat,
      epoch: this.epoch,
      phase: this.phase
    });

    this._emitAndBroadcastLobbyState(true);
    if (this.phase === "playing") {
      this._broadcastGameState(true);
    }

    if (this.handlers.onHostMigrated) {
      this.handlers.onHostMigrated({
        hostId: this.playerId,
        hostSeat: this.hostSeat,
        epoch: this.epoch,
        isLocalHost: true
      });
    }
  }
}
