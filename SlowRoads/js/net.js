// 4-Player Real-Time Multiplayer over MQTT over Secure WebSockets (WSS)
// Works on 100% static hosting (GitHub Pages) with no backend server.

const TOPIC_PREFIX = 'greenthumb-slowroads-v1-';
const MAX_PLAYERS = 4;
const MAX_SEEN = 600;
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
    this.onMissionState = opts.onMissionState || (() => {});
    this.onMissionTrigger = opts.onMissionTrigger || (() => {});
    this.onHostPromoted = opts.onHostPromoted || (() => {});
    this.onHostSteppedDown = opts.onHostSteppedDown || (() => {});
    this.onError = opts.onError || (() => {});
    this.onStatus = opts.onStatus || (() => {});

    this.createTransport = typeof opts.createTransport === 'function'
      ? opts.createTransport
      : ((url, mqttOpts) => {
          const mqttGlobal = typeof window !== 'undefined' ? window.mqtt : globalThis.mqtt;
          return mqttGlobal ? mqttGlobal.connect(url, mqttOpts) : null;
        });

    this.topic = TOPIC_PREFIX + this.code;
    this.clients = new Map();          // brokerId -> mqtt client
    this.connectedBrokers = new Set(); // brokerIds subscribed to this.topic
    this.peerBrokers = new Map();      // peerId -> brokerId
    this.activeBrokerId = null;        // Locked on Guest only after receiving welcome
    this.closed = false;

    this.epoch = 0;
    this.currentMission = opts.mission || opts.initialMission || null;
    this._seq = 0;
    this._hasConnectedOnce = false;
    this._welcomed = this.isHost;
    this._lastOutboundAt = Date.now();

    // Bounded message deduplication set
    this.seenIds = new Set();
    this._seenQueue = [];

    // Deterministic join-order roster: id -> { id, name, color, isHost, lastSeen }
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
      const oldest = this._seenQueue.shift();
      this.seenIds.delete(oldest);
    }
    return true;
  }

  _connect() {
    this.onStatus('Verbinde mit Relay...');

    let startedAny = false;
    for (const broker of MQTT_BROKERS) {
      if (this.closed) return;
      if (this._connectBroker(broker)) {
        startedAny = true;
      }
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
    }, 7000);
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
        clientId: `sr_${this.myId}_${broker.id}_${Math.random().toString(16).slice(2, 6)}`,
        clean: true,
        connectTimeout: 5000,
        reconnectPeriod: 3000
      });

      if (!client) return false;

      this.clients.set(broker.id, client);

      const onSubscribed = () => {
        if (this.closed) return;
        // If Guest already locked onto another broker, close this extra one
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
          // Newly reconnected broker after host failover: announce promotion on this broker
          const list = Array.from(this.players.values());
          this._send({
            type: 'host_promote',
            hostId: this.myId,
            epoch: this.epoch,
            players: list,
            mission: this.currentMission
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

        if (msg.type !== 'join' || !this.peerBrokers.has(msg.from)) {
          this.peerBrokers.set(msg.from, broker.id);
        }
        this._handleMessage(msg, broker.id);
      });

      client.on('error', () => {
        // Handled by fallback / other brokers
      });

      // Handle synchronous mock transports that mark connected immediately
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
    this._send(
      {
        type: 'join',
        name: this.myName,
        color: this.myColor
      },
      { brokerId }
    );
  }

  _closeBroker(brokerId) {
    const client = this.clients.get(brokerId);
    if (client) {
      try {
        client.end(true);
      } catch {}
      this.clients.delete(brokerId);
    }
    this.connectedBrokers.delete(brokerId);
  }

  _closeUnusedBrokers(keepId) {
    for (const id of Array.from(this.clients.keys())) {
      if (id !== keepId) {
        this._closeBroker(id);
      }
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
      if (this.connectedBrokers.has(opts.brokerId)) {
        targetBrokers = [opts.brokerId];
      }
    } else if (payloadObj.to && this.peerBrokers.has(payloadObj.to)) {
      const known = this.peerBrokers.get(payloadObj.to);
      if (this.connectedBrokers.has(known)) {
        targetBrokers = [known];
      } else {
        targetBrokers = this._getBroadcastBrokerIds(true);
      }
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

    if (sentAny) {
      this._lastOutboundAt = Date.now();
    }
  }

  _relayToOtherBrokers(msg, sourceBrokerId) {
    if (!this.isHost || this.closed) return;
    const targets = this._getBroadcastBrokerIds(false).filter((id) => id !== sourceBrokerId);
    if (targets.length === 0) return;
    const serialized = JSON.stringify(msg);
    for (const brokerId of targets) {
      const client = this.clients.get(brokerId);
      if (!client || !client.connected) continue;
      try {
        client.publish(this.topic, serialized, { qos: 0 });
      } catch {}
    }
  }

  _sendHeartbeat() {
    if (this.closed) return;
    if (!this.isHost && !this._welcomed) return;
    if (Date.now() - this._lastOutboundAt > HEARTBEAT_IDLE_MS) {
      this._send({ type: 'ping' });
    }
  }

  _rebuildPlayers(playerList, now) {
    this.players.clear();
    for (const p of playerList || []) {
      if (!p || !p.id) continue;
      this.players.set(p.id, {
        ...p,
        lastSeen: now
      });
    }
  }

  _handleMessage(msg, brokerId) {
    const now = Date.now();
    if (this.players.has(msg.from)) {
      this.players.get(msg.from).lastSeen = now;
    }

    switch (msg.type) {
      case 'ping': {
        // Presence refreshed above via lastSeen
        break;
      }

      case 'join': {
        if (!this.isHost) return;
        if (this.players.size >= MAX_PLAYERS && !this.players.has(msg.from)) {
          this._send({ type: 'full', to: msg.from }, { brokerId });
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
        this._send(
          {
            type: 'welcome',
            to: msg.from,
            seed: this.seed,
            sky: this.sky,
            epoch: this.epoch,
            players: list,
            mission: this.currentMission
          },
          { brokerId }
        );
        this._send({ type: 'roster', players: list }, { allBrokers: true });
        this.onRoster(list);
        break;
      }

      case 'full': {
        clearInterval(this._joinRetryTimer);
        clearTimeout(this._joinTimeoutTimer);
        this.onError('Raum ist voll (max. 4 Spieler).');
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

        this.seed = msg.seed;
        this.sky = msg.sky;
        if (typeof msg.epoch === 'number') {
          this.epoch = Math.max(this.epoch, msg.epoch);
        }
        this._rebuildPlayers(msg.players, now);

        if (msg.mission) {
          this.currentMission = msg.mission;
        }

        if (firstWelcome) {
          this.onWelcome({
            seed: msg.seed,
            sky: msg.sky,
            epoch: this.epoch,
            players: Array.from(this.players.values()),
            mission: msg.mission || null
          });
        } else {
          this.onRoster(Array.from(this.players.values()));
        }

        if (msg.mission) {
          this.onMissionState(msg.mission);
        }
        break;
      }

      case 'roster': {
        if (this.isHost) return;
        const prevIds = new Set(this.players.keys());
        const incomingIds = new Set();
        this._rebuildPlayers(msg.players, now);
        for (const id of this.players.keys()) {
          incomingIds.add(id);
        }
        for (const id of prevIds) {
          if (!incomingIds.has(id) && id !== this.myId) {
            this.peerBrokers.delete(id);
            this.onPlayerLeave(id);
          }
        }
        this.onRoster(Array.from(this.players.values()));
        break;
      }

      case 'state': {
        if (msg.st) {
          this.onRemoteState(msg.from, msg.st, msg.name, msg.color);
          if (this.isHost) {
            this._relayToOtherBrokers(msg, brokerId);
          }
        }
        break;
      }

      case 'sky': {
        if (msg.sky) {
          this.sky = msg.sky;
          this.onSkyChange(msg.sky);
          if (this.isHost) {
            this._relayToOtherBrokers(msg, brokerId);
          }
        }
        break;
      }

      case 'mission': {
        if (!this.isHost && msg.mission) {
          this.currentMission = msg.mission;
          this.onMissionState(msg.mission);
        }
        break;
      }

      case 'mission_trigger': {
        if (this.isHost && msg.trigger) {
          this.onMissionTrigger(msg.from, msg.trigger);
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
        if (this.isHost && msg.hostId !== this.myId) {
          // Returning or conflicting Host steps down cleanly
          this.isHost = false;
        }

        if (Array.isArray(msg.players)) {
          const prevIds = new Set(this.players.keys());
          this._rebuildPlayers(msg.players, now);
          for (const p of this.players.values()) {
            p.isHost = p.id === msg.hostId;
          }
          for (const id of prevIds) {
            if (!this.players.has(id) && id !== this.myId) {
              this.peerBrokers.delete(id);
              this.onPlayerLeave(id);
            }
          }
        } else {
          for (const p of this.players.values()) {
            p.isHost = p.id === msg.hostId;
          }
        }

        if (msg.mission) {
          this.currentMission = msg.mission;
          this.onMissionState(msg.mission);
        }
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
    if (this.isHost) {
      this._send({ type: 'roster', players: list }, { allBrokers: true });
    }
    this.onRoster(list);
    return true;
  }

  _maybePromoteToHost() {
    const list = Array.from(this.players.values());
    if (list.length === 0) return;

    const nextHost = list[0];
    if (nextHost.id !== this.myId) return;

    this.isHost = true;
    this.epoch += 1;
    this.activeBrokerId = null;
    this.peerBrokers.clear();

    for (const p of this.players.values()) {
      p.isHost = p.id === this.myId;
    }

    // Reconnect/subscribe to all MQTT brokers so Guests on any broker stay connected
    this._connectMissingBrokers();

    const updatedList = Array.from(this.players.values());
    this._send(
      {
        type: 'host_promote',
        hostId: this.myId,
        epoch: this.epoch,
        players: updatedList,
        mission: this.currentMission
      },
      { allBrokers: true }
    );
    if (this.currentMission) {
      this._send({ type: 'mission', mission: this.currentMission }, { allBrokers: true });
    }

    this.onStatus('Host übernommen');
    this.onHostPromoted({
      hostId: this.myId,
      epoch: this.epoch,
      mission: this.currentMission
    });
  }

  _pruneStale() {
    if (this.closed) return;
    const now = Date.now();
    let changed = false;

    for (const [id, p] of Array.from(this.players.entries())) {
      if (id === this.myId) continue;
      if (!this.isHost && !p.isHost) continue;
      if (now - p.lastSeen > STALE_PLAYER_MS) {
        this.players.delete(id);
        this.peerBrokers.delete(id);
        this.onPlayerLeave(id);
        changed = true;
      }
    }

    if (changed) {
      const hasHost = Array.from(this.players.values()).some((p) => p.isHost);
      if (!hasHost && !this.isHost) {
        this._maybePromoteToHost();
      }
      const list = Array.from(this.players.values());
      if (this.isHost) this._send({ type: 'roster', players: list }, { allBrokers: true });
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
    this.sky = skyKey;
    this._send({ type: 'sky', sky: skyKey }, { allBrokers: true });
  }

  sendMission(missionSnapshot) {
    this.currentMission = missionSnapshot;
    this._send({ type: 'mission', mission: missionSnapshot }, { allBrokers: true });
  }

  sendMissionTrigger(trigger) {
    this._send({ type: 'mission_trigger', trigger });
  }

  close() {
    if (this.closed) return;
    this._send({ type: 'leave' }, { allBrokers: true });
    this.closed = true;
    clearInterval(this._cleanupTimer);
    clearInterval(this._heartbeatTimer);
    clearInterval(this._joinRetryTimer);
    clearTimeout(this._joinTimeoutTimer);
    clearTimeout(this._connectTimeoutTimer);
    for (const client of this.clients.values()) {
      try {
        client.end(true);
      } catch {}
    }
    this.clients.clear();
    this.connectedBrokers.clear();
    this.peerBrokers.clear();
  }
}
