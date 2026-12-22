/* SketchRacer 3D – 6-Player Online Multiplayer Transport (MQTT over WSS)
 *
 * Zero-Lag Guest Architecture:
 * - Every client (Host & Guests) runs full 60-FPS local physics for its own car.
 * - Compact car states are broadcast at ~15 Hz over MQTT QoS 0 (no ACK stall).
 * - Host runs AI bots locally and broadcasts bot states in a single batched packet (~12-15 Hz).
 * - Reliable control messages (roster, phase, blueprints, finish, leave) use QoS 1 + dedup.
 */
(function (global) {
  'use strict';

  const SR = (global.SketchRacer = global.SketchRacer || {});

  const TOPIC_PREFIX = 'greenthumb-sketchracer-v1-';
  const MAX_PLAYERS = 6;
  const CUP_POINTS = [10, 8, 6, 4, 2, 1];
  const PLAYER_COLORS = ['#ff4d6d', '#38bdf8', '#facc15', '#4ade80', '#c084fc', '#fb923c'];

  const MQTT_BROKERS = [
    { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
    { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
    { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
  ];

  function uid(len) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    if (global.crypto && global.crypto.getRandomValues) {
      const buf = new Uint8Array(len);
      global.crypto.getRandomValues(buf);
      for (let i = 0; i < len; i++) s += chars[buf[i] % chars.length];
      return s;
    }
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let code = '';
    if (global.crypto && global.crypto.getRandomValues) {
      const buf = new Uint8Array(5);
      global.crypto.getRandomValues(buf);
      for (let i = 0; i < 5; i++) code += chars[buf[i] % chars.length];
      return code;
    }
    for (let i = 0; i < 5; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  function round2(n) {
    return Math.round((n || 0) * 100) / 100;
  }

  function round3(n) {
    return Math.round((n || 0) * 1000) / 1000;
  }

  function createSession(opts) {
    const code = String(opts.code || '').trim().toUpperCase();
    const isHost = !!opts.isHost;
    const playerName = String(opts.playerName || (isHost ? 'Host' : 'Racer')).trim().slice(0, 16) || 'Racer';
    const topic = TOPIC_PREFIX + code;
    const myId = (isHost ? 'h_' : 'g_') + uid(8);

    const cb = {
      onConnected: opts.onConnected || function () {},
      onRoster: opts.onRoster || function () {},
      onPhase: opts.onPhase || function () {},
      onBlueprint: opts.onBlueprint || function () {},
      onCarState: opts.onCarState || function () {},
      onBotStates: opts.onBotStates || function () {},
      onFinish: opts.onFinish || function () {},
      onStatus: opts.onStatus || function () {},
      onError: opts.onError || function () {},
      onPeerLeave: opts.onPeerLeave || function () {}
    };

    const relays = Object.create(null); // brokerId -> handle
    const peerRelays = Object.create(null); // peerId -> brokerId (host tracks which broker each guest uses)
    let activeRelayId = null; // guest locks onto first broker that receives 'welcome'
    let closed = false;
    let connectedFired = false;
    let joinedRoom = isHost;
    let timeoutTimer = null;
    let heartbeatTimer = null;
    let pruneTimer = null;

    // Reliable message dedup
    const seenIds = new Set();
    const seenOrder = [];
    // High-frequency state sequence tracking (per sender)
    const lastStateSeq = Object.create(null);
    let myStateSeq = 0;
    let myBotSeq = 0;

    // Authoritative room state (maintained by host, mirrored by guests)
    let currentPhase = 'lobby';
    let currentPhasePayload = null;
    let roster = [];
    const blueprints = Object.create(null); // id -> bp
    const lastSeen = Object.create(null); // id -> timestamp

    if (isHost) {
      roster = [{
        id: myId,
        name: playerName,
        isHost: true,
        ready: false,
        slot: 0,
        cupPoints: 0,
        color: PLAYER_COLORS[0]
      }];
      lastSeen[myId] = Date.now();
    }

    function rememberId(mid) {
      if (!mid) return true;
      if (seenIds.has(mid)) return false;
      seenIds.add(mid);
      seenOrder.push(mid);
      if (seenOrder.length > 400) {
        seenIds.delete(seenOrder.shift());
      }
      return true;
    }

    function getPublishRelayIds() {
      if (!isHost && activeRelayId && relays[activeRelayId]) {
        return [activeRelayId];
      }
      if (isHost) {
        const used = new Set();
        Object.keys(peerRelays).forEach(pid => {
          const rid = peerRelays[pid];
          if (rid && relays[rid] && relays[rid].subscribed) used.add(rid);
        });
        if (used.size > 0) return Array.from(used);
      }
      return Object.keys(relays).filter(id => relays[id] && relays[id].subscribed);
    }

    function publishRaw(obj, qos, targetRelayId) {
      if (closed) return false;
      const payloadStr = JSON.stringify(obj);
      if (targetRelayId && relays[targetRelayId]) {
        return relays[targetRelayId].send(payloadStr, qos);
      }
      const ids = getPublishRelayIds();
      let sent = false;
      for (let i = 0; i < ids.length; i++) {
        if (relays[ids[i]].send(payloadStr, qos)) sent = true;
      }
      return sent;
    }

    function sendReliable(obj, targetRelayId) {
      obj.v = 1;
      obj.mid = uid(10);
      obj.from = myId;
      return publishRaw(obj, 1, targetRelayId);
    }

    function sendFast(obj) {
      obj.v = 1;
      obj.from = myId;
      return publishRaw(obj, 0, null);
    }

    function closeRelay(id) {
      const r = relays[id];
      if (!r) return;
      delete relays[id];
      try { r.close(); } catch (e) {}
    }

    function lockGuestRelay(relayId) {
      activeRelayId = relayId;
      Object.keys(relays).forEach(id => {
        if (id !== relayId) closeRelay(id);
      });
      if (timeoutTimer) {
        clearTimeout(timeoutTimer);
        timeoutTimer = null;
      }
    }

    function broadcastRoster() {
      if (!isHost) return;
      sendReliable({ t: 'roster', roster: roster });
      cb.onRoster(roster.slice());
    }

    function handleIncoming(relayId, rawStr) {
      if (closed) return;
      let msg;
      try {
        msg = JSON.parse(rawStr);
      } catch (e) {
        return;
      }
      if (!msg || typeof msg !== 'object' || msg.v !== 1) return;
      if (msg.from === myId) return;
      if (msg.to && msg.to !== myId) return;

      const t = msg.t;
      lastSeen[msg.from] = Date.now();

      function unpackSnap(s) {
        return {
          id: s.id,
          x: s.x,
          y: s.y,
          z: s.z,
          yaw: s.yaw,
          vx: s.vx,
          vz: s.vz,
          speed: s.sp || 0,
          driftAngle: s.da || 0,
          boosting: !!s.b,
          lap: s.lap || 1,
          totalProgress: s.prog || 0,
          finished: !!s.fin,
          finishTime: s.ft || 0
        };
      }

      // Fast-path high-frequency state packets (no seenIds allocation)
      if (t === 's') {
        const prev = lastStateSeq[msg.from] || 0;
        if (msg.seq && msg.seq <= prev) return;
        if (msg.seq) lastStateSeq[msg.from] = msg.seq;
        cb.onCarState(unpackSnap(msg));
        return;
      }
      if (t === 'bots') {
        const prev = lastStateSeq['__bots__'] || 0;
        if (msg.seq && msg.seq <= prev) return;
        if (msg.seq) lastStateSeq['__bots__'] = msg.seq;
        if (Array.isArray(msg.list)) cb.onBotStates(msg.list.map(unpackSnap));
        return;
      }
      if (t === 'ping') {
        if (isHost && msg.from) peerRelays[msg.from] = relayId;
        return;
      }

      // Reliable messages: deduplicate
      if (!rememberId(msg.mid)) return;

      if (t === 'hello' && isHost) {
        peerRelays[msg.from] = relayId;
        let existing = roster.find(p => p.id === msg.from);
        if (!existing) {
          if (roster.length >= MAX_PLAYERS) {
            sendReliable({ t: 'full', to: msg.from }, relayId);
            return;
          }
          // Find lowest free slot 0..5
          const usedSlots = new Set(roster.map(p => p.slot));
          let slot = 0;
          while (usedSlots.has(slot) && slot < MAX_PLAYERS) slot++;
          existing = {
            id: msg.from,
            name: String(msg.name || 'Racer').trim().slice(0, 16) || 'Racer',
            isHost: false,
            ready: false,
            slot: slot,
            cupPoints: 0,
            color: PLAYER_COLORS[slot % PLAYER_COLORS.length]
          };
          roster.push(existing);
        }
        // Send welcome with current roster, phase, and cached blueprints
        sendReliable({
          t: 'welcome',
          to: msg.from,
          roster: roster,
          phase: currentPhase,
          phasePayload: currentPhasePayload,
          blueprints: blueprints
        }, relayId);
        broadcastRoster();
        return;
      }

      if (t === 'welcome' && !isHost) {
        if (!joinedRoom) {
          joinedRoom = true;
          lockGuestRelay(relayId);
          cb.onStatus('connected', relayId);
          cb.onConnected(code, relayId);
        }
        if (Array.isArray(msg.roster)) {
          roster = msg.roster;
          cb.onRoster(roster.slice());
        }
        if (msg.blueprints && typeof msg.blueprints === 'object') {
          Object.keys(msg.blueprints).forEach(pid => {
            blueprints[pid] = msg.blueprints[pid];
            cb.onBlueprint(pid, msg.blueprints[pid]);
          });
        }
        if (msg.phase && msg.phase !== 'lobby') {
          currentPhase = msg.phase;
          currentPhasePayload = msg.phasePayload || {};
          cb.onPhase(currentPhase, currentPhasePayload);
        }
        return;
      }

      if (t === 'full' && !isHost) {
        cb.onError('full', 'Room is full (max 6 players).');
        close();
        return;
      }

      if (t === 'roster' && !isHost) {
        if (Array.isArray(msg.roster)) {
          roster = msg.roster;
          cb.onRoster(roster.slice());
        }
        return;
      }

      if (t === 'ready' && isHost) {
        const p = roster.find(r => r.id === msg.from);
        if (p) {
          p.ready = !!msg.ready;
          broadcastRoster();
        }
        return;
      }

      if (t === 'bp') {
        const pid = msg.id || msg.from;
        if (pid && msg.bp) {
          blueprints[pid] = msg.bp;
          cb.onBlueprint(pid, msg.bp);
        }
        return;
      }

      if (t === 'phase' && !isHost) {
        currentPhase = msg.phase;
        currentPhasePayload = msg.payload || {};
        if (Array.isArray(msg.roster)) {
          roster = msg.roster;
          cb.onRoster(roster.slice());
        }
        cb.onPhase(currentPhase, currentPhasePayload);
        return;
      }

      if (t === 'fin') {
        cb.onFinish(msg.id || msg.from, msg.ft);
        return;
      }

      if (t === 'leave') {
        const leftId = msg.id || msg.from;
        if (isHost) {
          const idx = roster.findIndex(r => r.id === leftId);
          if (idx !== -1) {
            roster.splice(idx, 1);
            delete peerRelays[leftId];
            broadcastRoster();
          }
        }
        cb.onPeerLeave(leftId);
        return;
      }
    }

    function startMqttRelay(broker) {
      if (closed || typeof global.mqtt === 'undefined' || relays[broker.id]) return;
      let client;
      try {
        client = global.mqtt.connect(broker.url, {
          clientId: 'sr_' + myId + '_' + uid(4),
          clean: true,
          protocolVersion: 4,
          connectTimeout: 5000,
          reconnectPeriod: 2500,
          keepalive: 25
        });
      } catch (e) {
        return;
      }

      const handle = {
        id: broker.id,
        subscribed: false,
        send(payloadStr, qos) {
          if (!handle.subscribed) return false;
          try {
            client.publish(topic, payloadStr, { qos: qos ? 1 : 0, retain: false });
            return true;
          } catch (e) {
            return false;
          }
        },
        close() {
          handle.subscribed = false;
          try { client.end(true); } catch (e) {}
        }
      };
      relays[broker.id] = handle;

      client.on('connect', () => {
        if (closed || !relays[broker.id]) return;
        client.subscribe(topic, { qos: 1 }, err => {
          if (err || closed || !relays[broker.id]) return;
          handle.subscribed = true;
          if (isHost) {
            if (!connectedFired) {
              connectedFired = true;
              if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
              cb.onStatus('connected', broker.id);
              cb.onConnected(code, broker.id);
              cb.onRoster(roster.slice());
            }
          } else if (!joinedRoom) {
            // Guest immediately says hello on this broker
            sendReliable({ t: 'hello', name: playerName }, broker.id);
          } else if (activeRelayId === broker.id) {
            cb.onStatus('connected', broker.id);
          }
        });
      });

      client.on('reconnect', () => {
        if (!closed && (!isHost ? activeRelayId === broker.id : true)) {
          cb.onStatus('reconnecting', broker.id);
        }
      });

      client.on('offline', () => {
        if (!closed && (!isHost ? activeRelayId === broker.id : true)) {
          cb.onStatus('reconnecting', broker.id);
        }
      });

      client.on('message', (t, payload) => {
        if (t !== topic) return;
        handleIncoming(broker.id, payload.toString());
      });

      client.on('error', () => {
        // Silent; other relays handle connectivity
      });
    }

    function onPageHide() {
      if (!closed) {
        try {
          sendReliable({ t: 'leave', id: myId });
        } catch (e) {}
      }
    }

    function start() {
      if (typeof global.mqtt === 'undefined') {
        cb.onError('no-mqtt', 'MQTT library failed to load. Check your internet connection.');
        return;
      }

      if (global.addEventListener) {
        global.addEventListener('pagehide', onPageHide);
        global.addEventListener('beforeunload', onPageHide);
      }

      MQTT_BROKERS.forEach(startMqttRelay);

      timeoutTimer = setTimeout(() => {
        if (closed) return;
        if (isHost && !connectedFired) {
          cb.onError('no-relay', 'Could not connect to multiplayer relays. Please check your internet connection.');
        } else if (!isHost && !joinedRoom) {
          cb.onError('timeout', 'Room "' + code + '" not found. Check the code and make sure the host is waiting.');
        }
      }, 10000);

      heartbeatTimer = setInterval(() => {
        if (closed) return;
        if (joinedRoom) {
          sendFast({ t: 'ping' });
        }
      }, 4000);

      if (isHost) {
        pruneTimer = setInterval(() => {
          if (closed) return;
          const now = Date.now();
          let changed = false;
          for (let i = roster.length - 1; i >= 0; i--) {
            const p = roster[i];
            if (p.id === myId) continue;
            const seen = lastSeen[p.id] || now;
            if (now - seen > 18000) {
              roster.splice(i, 1);
              delete peerRelays[p.id];
              cb.onPeerLeave(p.id);
              changed = true;
            }
          }
          if (changed) broadcastRoster();
        }, 5000);
      }
    }

    function close() {
      if (closed) return;
      try {
        sendReliable({ t: 'leave', id: myId });
      } catch (e) {}
      closed = true;
      if (timeoutTimer) { clearTimeout(timeoutTimer); timeoutTimer = null; }
      if (heartbeatTimer) { clearInterval(heartbeatTimer); heartbeatTimer = null; }
      if (pruneTimer) { clearInterval(pruneTimer); pruneTimer = null; }
      if (global.removeEventListener) {
        global.removeEventListener('pagehide', onPageHide);
        global.removeEventListener('beforeunload', onPageHide);
      }
      Object.keys(relays).forEach(closeRelay);
    }

    function setReady(ready) {
      if (isHost) {
        const me = roster.find(r => r.id === myId);
        if (me) {
          me.ready = !!ready;
          broadcastRoster();
        }
      } else {
        sendReliable({ t: 'ready', ready: !!ready });
      }
    }

    function resetReadyStates() {
      if (!isHost) return;
      roster.forEach(p => { p.ready = false; });
      broadcastRoster();
    }

    function sendBlueprint(bp) {
      blueprints[myId] = bp;
      sendReliable({ t: 'bp', id: myId, bp: bp });
    }

    function sendCarState(car) {
      myStateSeq++;
      sendFast({
        t: 's',
        seq: myStateSeq,
        id: car.id,
        x: round2(car.x),
        y: round2(car.y),
        z: round2(car.z),
        yaw: round3(car.yaw),
        vx: round2(car.vx),
        vz: round2(car.vz),
        sp: round2(car.speed),
        da: round3(car.driftAngle),
        b: car.boosting ? 1 : 0,
        lap: car.lap,
        prog: round2(car.totalProgress),
        fin: car.finished ? 1 : 0,
        ft: car.finishTime ? round2(car.finishTime) : 0
      });
    }

    function sendBotStates(bots) {
      if (!isHost || !bots || bots.length === 0) return;
      myBotSeq++;
      const list = new Array(bots.length);
      for (let i = 0; i < bots.length; i++) {
        const c = bots[i];
        list[i] = {
          id: c.id,
          x: round2(c.x),
          y: round2(c.y),
          z: round2(c.z),
          yaw: round3(c.yaw),
          vx: round2(c.vx),
          vz: round2(c.vz),
          sp: round2(c.speed),
          da: round3(c.driftAngle),
          b: c.boosting ? 1 : 0,
          lap: c.lap,
          prog: round2(c.totalProgress),
          fin: c.finished ? 1 : 0,
          ft: c.finishTime ? round2(c.finishTime) : 0
        };
      }
      sendFast({ t: 'bots', seq: myBotSeq, list: list });
    }

    function sendFinish(finishTime) {
      sendReliable({ t: 'fin', id: myId, ft: round2(finishTime) });
    }

    function broadcastPhase(phase, payload) {
      if (!isHost) return;
      currentPhase = phase;
      currentPhasePayload = payload || {};
      sendReliable({
        t: 'phase',
        phase: phase,
        payload: currentPhasePayload,
        roster: roster
      });
      cb.onPhase(currentPhase, currentPhasePayload);
    }

    function updateCupPoints(pointsById) {
      if (!isHost || !pointsById) return;
      roster.forEach(p => {
        if (typeof pointsById[p.id] === 'number') {
          p.cupPoints = pointsById[p.id];
        }
      });
      broadcastRoster();
    }

    return {
      myId,
      isHost,
      code,
      start,
      close,
      getRoster: () => roster.slice(),
      getBlueprints: () => Object.assign({}, blueprints),
      setReady,
      resetReadyStates,
      sendBlueprint,
      sendCarState,
      sendBotStates,
      sendFinish,
      broadcastPhase,
      updateCupPoints
    };
  }

  SR.Net = {
    MAX_PLAYERS,
    CUP_POINTS,
    PLAYER_COLORS,
    generateRoomCode,
    createSession
  };
})(typeof window !== 'undefined' ? window : globalThis);
