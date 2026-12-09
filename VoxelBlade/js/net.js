// 6-Player Real-Time Multiplayer over MQTT over Secure WebSockets (WSS)
// Works on 100% static hosting (GitHub Pages) with no backend server.

import { MAX_PLAYERS, MODES, TEAMS, autoBalanceTeams } from './rules.js';

export const TOPIC_PREFIX = 'greenthumb-voxelblade-v1-';
const MAX_SEEN = 800;
const JOIN_RETRY_MS = 1500;
const JOIN_TIMEOUT_MS = 9000;
const HEARTBEAT_INTERVAL_MS = 2500;
const HEARTBEAT_IDLE_MS = 2000;
const STALE_PLAYER_MS = 10000;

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

export class MultiplayerClient {
  constructor(opts = {}) {
    this.code = String(opts.code || '').trim().toUpperCase();
    this.isHost = !!opts.isHost;
    this.myId = (this.isHost ? 'H_' : 'G_') + uid(8);
    this.myName = String(opts.name || 'Bot').slice(0, 14);
    this.mode = opts.mode === MODES.TEAMS ? MODES.TEAMS : MODES.FFA;
    this.arenaId = opts.arenaId || 'colosseum';
    this.phase = opts.phase || 'lobby';

    this.onConnected = opts.onConnected || (() => {});
    this.onWelcome = opts.onWelcome || (() => {});
    this.onRoster = opts.onRoster || (() => {});
    this.onLobbyConfig = opts.onLobbyConfig || (() => {});
    this.onMatchStart = opts.onMatchStart || (() => {});
    this.onMatchEnd = opts.onMatchEnd || (() => {});
    this.onRemoteState = opts.onRemoteState || (() => {});
    this.onHitClaim = opts.onHitClaim || (() => {});
    this.onHitConfirm = opts.onHitConfirm || (() => {});
    this.onClashEvent = opts.onClashEvent || (() => {});
    this.onRingOut = opts.onRingOut || (() => {});
    this.onRespawn = opts.onRespawn || (() => {});
    this.onPlayerLeave = opts.onPlayerLeave || (() => {});
    this.onHostPromoted = opts.onHostPromoted || (() => {});
    this.onHostSteppedDown = opts.onHostSteppedDown || (() => {});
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

    this.epoch = 0;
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
        team: TEAMS.BLUE,
        isHost: true,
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

    if (!this.isHost) {
      this._startGuestJoinTimers();
    }

    this._connectTimeoutTimer = setTimeout(() => {
      if (!this.closed && this.connectedBrokers.size === 0) {
        this.onError('Verbindung zum Multiplayer-Relay fehlgeschlagen.');
      }
    }, 14000);
  }

  _connectMissingBrokers() {
    for (const broker of MQTT_BROKERS) {
      if (this.closed) return;
      if (!this.clients.has(broker.id)) {
        this._connectBroker(broker);
      }
    }
  }

  _connectBroker(broker) {
    try {
      const client = this.createTransport(broker.url, {
        clientId: `vb_${this.myId}_${broker.id}_${Math.random().toString(16).slice(2, 6)}`,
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
          this._sendJoinOnBroker(broker.id);
        } else if (this.isHost && this.epoch > 0) {
          this._send({
            type: 'host_promote',
            hostId: this.myId,
            epoch: this.epoch,
            mode: this.mode,
            arenaId: this.arenaId,
            phase: this.phase,
            players: Array.from(this.players.values())
          }, { brokerId: broker.id });
        }
      };

      const onConnect = () => {
        if (this.closed) {
          try { client.end(true); } catch {}
          return;
        }
        client.subscribe(this.topic, { qos: 0 }, (err) => {
          if (err || this.closed) return;
          onSubscribed();
        });
      };

      client.on('connect', onConnect);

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
        if (!this._markSeen(msg.id)) return;

        this.peerBrokers.set(msg.from, broker.id);
        this._handleMessage(msg, broker.id);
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

  _startGuestJoinTimers() {
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);

    this._joinRetryTimer = setInterval(() => {
      if (this.closed || this.isHost || this._welcomed) {
        clearInterval(this._joinRetryTimer);
        return;
      }
      for (const brokerId of this.connectedBrokers) {
        this._sendJoinOnBroker(brokerId);
      }
    }, JOIN_RETRY_MS);

    this._joinTimeoutTimer = setTimeout(() => {
      if (!this.closed && !this.isHost && !this._welcomed) {
        clearInterval(this._joinRetryTimer);
        this.onError('Kein Host im Raum gefunden (Zeitüberschreitung).');
      }
    }, JOIN_TIMEOUT_MS);
  }

  _sendJoinOnBroker(brokerId) {
    this._send({ type: 'join', name: this.myName }, { brokerId });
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

  _getBroadcastBrokerIds(allConnected = false) {
    if (!this.isHost && this.activeBrokerId) {
      return this.connectedBrokers.has(this.activeBrokerId) ? [this.activeBrokerId] : [];
    }
    if (!allConnected && this.isHost && this.players.size > 1) {
      const peerCount = this.players.size - 1;
      if (this.peerBrokers.size < peerCount) {
        return Array.from(this.connectedBrokers);
      }
      const peerSet = new Set();
      let knownCount = 0;
      for (const id of this.players.keys()) {
        if (id === this.myId) continue;
        const bId = this.peerBrokers.get(id);
        if (bId && this.connectedBrokers.has(bId)) {
          peerSet.add(bId);
          knownCount++;
        }
      }
      if (peerSet.size > 0 && knownCount >= peerCount) {
        return Array.from(peerSet);
      }
    }
    return Array.from(this.connectedBrokers);
  }

  _send(obj, opts = {}) {
    if (this.closed) return;
    const payloadObj = { ...obj, from: this.myId, id: obj.id || this._nextMsgId() };
    const serialized = JSON.stringify(payloadObj);

    let targetBrokers = [];
    if (opts.brokerId) {
      if (this.connectedBrokers.has(opts.brokerId)) targetBrokers = [opts.brokerId];
    } else if (payloadObj.to && this.peerBrokers.has(payloadObj.to)) {
      const known = this.peerBrokers.get(payloadObj.to);
      targetBrokers = this.connectedBrokers.has(known) ? [known] : this._getBroadcastBrokerIds(true);
    } else {
      targetBrokers = this._getBroadcastBrokerIds(!!opts.allBrokers);
    }

    if (targetBrokers.length === 0) return;

    let sentAny = false;
    for (const brokerId of targetBrokers) {
      const client = this.clients.get(brokerId);
      if (!client || !client.connected) continue;
      try {
        client.publish(this.topic, serialized, { qos: 0 });
        sentAny = true;
      } catch {}
    }
    if (sentAny) this._lastOutboundAt = Date.now();
  }

  _relayToOtherBrokers(msg, sourceBrokerId) {
    if (!this.isHost || this.closed) return;
    const targets = this._getBroadcastBrokerIds(false).filter((id) => id !== sourceBrokerId);
    if (targets.length === 0) return;
    const serialized = JSON.stringify(msg);
    for (const brokerId of targets) {
      const client = this.clients.get(brokerId);
      if (!client || !client.connected) continue;
      try { client.publish(this.topic, serialized, { qos: 0 }); } catch {}
    }
  }

  _sendHeartbeat() {
    if (this.closed) return;
    if (!this.isHost && !this._welcomed) return;
    if (Date.now() - this._lastOutboundAt > HEARTBEAT_IDLE_MS) {
      this._send({ type: 'hb' });
    }
  }

  _rebuildPlayers(playerList, now) {
    this.players.clear();
    for (const p of playerList || []) {
      if (!p || !p.id) continue;
      this.players.set(p.id, { ...p, lastSeen: now });
    }
  }

  _assignSmallerTeam() {
    let blue = 0;
    let orange = 0;
    for (const p of this.players.values()) {
      if (p.team === TEAMS.ORANGE) orange++;
      else blue++;
    }
    return blue <= orange ? TEAMS.BLUE : TEAMS.ORANGE;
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
        const existing = this.players.get(msg.from);
        this.players.set(msg.from, {
          id: msg.from,
          name: String(msg.name || 'Bot').slice(0, 14),
          team: existing ? existing.team : this._assignSmallerTeam(),
          isHost: false,
          lastSeen: now
        });
        const list = Array.from(this.players.values());
        this._send({
          type: 'welcome',
          to: msg.from,
          epoch: this.epoch,
          mode: this.mode,
          arenaId: this.arenaId,
          phase: this.phase,
          players: list
        }, { brokerId });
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
        const firstWelcome = !this._welcomed;
        this._welcomed = true;
        clearInterval(this._joinRetryTimer);
        clearTimeout(this._joinTimeoutTimer);

        if (!this.activeBrokerId) {
          this.activeBrokerId = brokerId;
          this._closeUnusedBrokers(brokerId);
          this.onStatus(`Verbunden (${brokerId})`);
        }

        if (typeof msg.epoch === 'number') this.epoch = Math.max(this.epoch, msg.epoch);
        if (msg.mode) this.mode = msg.mode;
        if (msg.arenaId) this.arenaId = msg.arenaId;
        if (msg.phase) this.phase = msg.phase;
        this._rebuildPlayers(msg.players, now);

        const list = Array.from(this.players.values());
        if (firstWelcome) {
          this.onWelcome({
            mode: this.mode,
            arenaId: this.arenaId,
            phase: this.phase,
            players: list
          });
        } else {
          this.onRoster(list);
        }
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

      case 'lobby_cfg': {
        if (!this.isHost) {
          if (msg.mode) this.mode = msg.mode;
          if (msg.arenaId) this.arenaId = msg.arenaId;
          this.onLobbyConfig({ mode: this.mode, arenaId: this.arenaId });
        }
        break;
      }

      case 'team_req': {
        if (!this.isHost) return;
        if (msg.balance) {
          autoBalanceTeams(this.players);
        } else {
          const targetId = msg.targetId || msg.from;
          const p = this.players.get(targetId);
          if (p && (msg.team === TEAMS.BLUE || msg.team === TEAMS.ORANGE)) {
            p.team = msg.team;
          }
        }
        const list = Array.from(this.players.values());
        this._send({ type: 'roster', players: list });
        this.onRoster(list);
        break;
      }

      case 'match_start': {
        this.phase = msg.phase || 'playing';
        if (msg.mode) this.mode = msg.mode;
        if (msg.arenaId) this.arenaId = msg.arenaId;
        if (Array.isArray(msg.players)) this._rebuildPlayers(msg.players, now);
        this.onMatchStart(msg);
        break;
      }

      case 'match_end': {
        this.phase = 'ended';
        this.onMatchEnd(msg);
        break;
      }

      case 'state': {
        if (msg.st) {
          this.onRemoteState(msg.from, msg.st);
          if (this.isHost) this._relayToOtherBrokers(msg, brokerId);
        }
        break;
      }

      case 'hit_claim': {
        if (this.isHost) {
          this.onHitClaim(msg.from, msg);
        }
        break;
      }

      case 'hit_confirm': {
        if (!this.isHost) {
          this.onHitConfirm(msg);
        }
        break;
      }

      case 'clash_event': {
        this.onClashEvent(msg);
        if (this.isHost) this._relayToOtherBrokers(msg, brokerId);
        break;
      }

      case 'ringout': {
        if (this.isHost) {
          this.onRingOut(msg.from, msg);
        } else {
          this.onRingOut(msg.victimId || msg.from, msg);
        }
        break;
      }

      case 'respawn': {
        if (!this.isHost) {
          this.onRespawn(msg);
        }
        break;
      }

      case 'host_promote': {
        const incomingEpoch = Number(msg.epoch) || 0;
        const currentHost = Array.from(this.players.values()).find((p) => p.isHost);
        const refId = this.isHost ? this.myId : (currentHost?.id || '');
        const shouldAccept =
          incomingEpoch > this.epoch ||
          (incomingEpoch === this.epoch && (!refId || String(msg.hostId || '') < refId));
        if (!shouldAccept) return;

        const wasHost = this.isHost;
        this.epoch = incomingEpoch;
        if (this.isHost && msg.hostId !== this.myId) this.isHost = false;

        if (Array.isArray(msg.players)) {
          const prevIds = new Set(this.players.keys());
          this._rebuildPlayers(msg.players, now);
          for (const p of this.players.values()) p.isHost = p.id === msg.hostId;
          for (const id of prevIds) {
            if (!this.players.has(id) && id !== this.myId) {
              this.peerBrokers.delete(id);
              this.onPlayerLeave(id);
            }
          }
        }
        if (msg.mode) this.mode = msg.mode;
        if (msg.arenaId) this.arenaId = msg.arenaId;
        if (msg.phase) this.phase = msg.phase;

        this.onRoster(Array.from(this.players.values()));
        if (wasHost && !this.isHost) {
          this.onHostSteppedDown({ newHostId: msg.hostId, epoch: this.epoch });
        }
        break;
      }

      case 'leave': {
        this._removePlayerAndMaybePromote(msg.from);
        break;
      }
    }
  }

  _removePlayerAndMaybePromote(playerId) {
    const removed = this.players.get(playerId);
    if (!removed) return false;

    this.players.delete(playerId);
    this.peerBrokers.delete(playerId);
    this.onPlayerLeave(playerId);

    const hasHost = Array.from(this.players.values()).some((p) => p.isHost);
    if (!hasHost && !this.isHost) {
      this._maybePromoteToHost();
    }

    const list = Array.from(this.players.values());
    if (this.isHost) this._send({ type: 'roster', players: list });
    this.onRoster(list);
    return true;
  }

  _maybePromoteToHost() {
    const list = Array.from(this.players.values());
    if (list.length === 0 || list[0].id !== this.myId) return;

    this.isHost = true;
    this.epoch += 1;
    this.activeBrokerId = null;
    this.peerBrokers.clear();

    for (const p of this.players.values()) p.isHost = p.id === this.myId;
    this._connectMissingBrokers();

    const updatedList = Array.from(this.players.values());
    this._send({
      type: 'host_promote',
      hostId: this.myId,
      epoch: this.epoch,
      mode: this.mode,
      arenaId: this.arenaId,
      phase: this.phase,
      players: updatedList
    }, { allBrokers: true });

    this.onHostPromoted({ epoch: this.epoch, players: updatedList });
  }

  _pruneStale() {
    if (this.closed) return;
    const now = Date.now();
    for (const [id, p] of Array.from(this.players.entries())) {
      if (id === this.myId) continue;
      if (now - (p.lastSeen || 0) > STALE_PLAYER_MS) {
        this._removePlayerAndMaybePromote(id);
      }
    }
  }

  sendState(st) {
    if (this.closed) return;
    if (!this.isHost && !this._welcomed) return;
    this._send({ type: 'state', st });
  }

  sendLobbyConfig({ mode, arenaId }) {
    if (!this.isHost || this.closed) return;
    if (mode) this.mode = mode;
    if (arenaId) this.arenaId = arenaId;
    this._send({ type: 'lobby_cfg', mode: this.mode, arenaId: this.arenaId });
  }

  requestTeamChange(team) {
    if (this.closed) return;
    if (this.isHost) {
      const me = this.players.get(this.myId);
      if (me && (team === TEAMS.BLUE || team === TEAMS.ORANGE)) {
        me.team = team;
        const list = Array.from(this.players.values());
        this._send({ type: 'roster', players: list });
        this.onRoster(list);
      }
    } else {
      this._send({ type: 'team_req', team });
    }
  }

  requestAutoBalance() {
    if (!this.isHost || this.closed) return;
    autoBalanceTeams(this.players);
    const list = Array.from(this.players.values());
    this._send({ type: 'roster', players: list });
    this.onRoster(list);
  }

  sendMatchStart({ phase = 'playing', mode, arenaId }) {
    if (!this.isHost || this.closed) return;
    this.phase = phase;
    if (mode) this.mode = mode;
    if (arenaId) this.arenaId = arenaId;
    this._send({
      type: 'match_start',
      phase: this.phase,
      mode: this.mode,
      arenaId: this.arenaId,
      players: Array.from(this.players.values())
    });
  }

  sendMatchEnd({ winner, scoreboard }) {
    if (!this.isHost || this.closed) return;
    this.phase = 'ended';
    this._send({ type: 'match_end', winner, scoreboard });
  }

  sendHitClaim(claim) {
    if (this.closed) return;
    this._send({ type: 'hit_claim', ...claim });
  }

  sendHitConfirm(payload) {
    if (!this.isHost || this.closed) return;
    this._send({ type: 'hit_confirm', ...payload });
  }

  sendClashEvent(payload) {
    if (this.closed) return;
    this._send({ type: 'clash_event', ...payload });
  }

  sendRingOut(payload = {}) {
    if (this.closed) return;
    this._send({ type: 'ringout', ...payload });
  }

  sendRespawn(payload) {
    if (!this.isHost || this.closed) return;
    this._send({ type: 'respawn', ...payload });
  }

  close() {
    if (this.closed) return;
    try { this._send({ type: 'leave' }, { allBrokers: true }); } catch {}
    this.closed = true;
    clearInterval(this._cleanupTimer);
    clearInterval(this._heartbeatTimer);
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    clearTimeout(this._connectTimeoutTimer);
    for (const brokerId of Array.from(this.clients.keys())) {
      this._closeBroker(brokerId);
    }
    this.clients.clear();
    this.connectedBrokers.clear();
  }
}
