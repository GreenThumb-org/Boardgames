// Serverless Cross-Network Multi-Relay Transport (Tier 1: MQTT over WSS, Tier 2: ntfy.sh Port-443 HTTPS)

export const TOPIC_PREFIX = "greenthumb-planetforge-v1-";

export const MQTT_BROKERS = [
  { id: "emqx", url: "wss://broker.emqx.io:8084/mqtt" },
  { id: "hivemq", url: "wss://broker.hivemq.com:8884/mqtt" },
  { id: "mosquitto", url: "wss://test.mosquitto.org:8081" }
];

export const NTFY_BASE_URL = "https://ntfy.sh/";

const ROOM_CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const MAX_SEEN_IDS = 1200;

function randomUid(len) {
  let out = "";
  const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
    const buf = new Uint8Array(len);
    cryptoObj.getRandomValues(buf);
    for (let i = 0; i < len; i += 1) {
      out += ROOM_CODE_CHARS[buf[i] % ROOM_CODE_CHARS.length];
    }
    return out;
  }
  for (let i = 0; i < len; i += 1) {
    out += ROOM_CODE_CHARS[Math.floor(Math.random() * ROOM_CODE_CHARS.length)];
  }
  return out;
}

export function generateRoomCode() {
  return randomUid(5);
}

export function createRelayRoom(opts = {}) {
  const roomCode = String(opts.roomCode || "").trim().toUpperCase();
  const topic = TOPIC_PREFIX + roomCode;
  let isHost = !!opts.isHost;
  const peerId = String(opts.peerId || ("p-" + randomUid(10)));
  const onMessage = typeof opts.onMessage === "function" ? opts.onMessage : () => {};
  const onStatus = typeof opts.onStatus === "function" ? opts.onStatus : () => {};
  const ntfyDelayMs = typeof opts.ntfyDelayMs === "number" && opts.ntfyDelayMs >= 0 ? opts.ntfyDelayMs : 2800;

  const mqttConnect = typeof opts.mqttConnect === "function"
    ? opts.mqttConnect
    : (url, mqttOpts) => {
        const mqttGlobal = typeof globalThis !== "undefined" ? globalThis.mqtt : null;
        if (!mqttGlobal || typeof mqttGlobal.connect !== "function") {
          return null;
        }
        return mqttGlobal.connect(url, mqttOpts);
      };

  const createEventSource = typeof opts.createEventSource === "function"
    ? opts.createEventSource
    : (url) => {
        if (typeof globalThis === "undefined" || typeof globalThis.EventSource !== "function") {
          return null;
        }
        return new globalThis.EventSource(url);
      };

  const fetchPost = typeof opts.fetchPost === "function"
    ? opts.fetchPost
    : (url, init) => {
        if (typeof globalThis === "undefined" || typeof globalThis.fetch !== "function") {
          return null;
        }
        return globalThis.fetch(url, init);
      };

  const transports = new Map();
  const peerTransports = new Map();
  let lockedTransport = null;
  let closed = false;
  let hasReadyOnce = false;
  let ntfyTimer = null;
  let msgSeq = 0;

  const seenIds = new Set();
  const seenQueue = [];

  function nextMsgId() {
    msgSeq += 1;
    return peerId + "_" + msgSeq + "_" + randomUid(4);
  }

  function markSeen(msgId) {
    if (!msgId || typeof msgId !== "string") {
      return false;
    }
    if (seenIds.has(msgId)) {
      return false;
    }
    seenIds.add(msgId);
    seenQueue.push(msgId);
    while (seenQueue.length > MAX_SEEN_IDS) {
      const oldest = seenQueue.shift();
      seenIds.delete(oldest);
    }
    return true;
  }

  function getTransportSummary() {
    const readyTransports = [];
    const activeTransports = [];
    for (const t of transports.values()) {
      if (!t.dead) {
        activeTransports.push({ id: t.id, ready: t.ready, slow: t.slow });
        if (t.ready) {
          readyTransports.push(t.id);
        }
      }
    }
    return {
      isHost,
      lockedTransport: lockedTransport ? lockedTransport.id : null,
      isSlow: lockedTransport ? lockedTransport.slow : hasSlowPeers(),
      readyTransports,
      activeTransports,
      peerCount: peerTransports.size
    };
  }

  function emitStatus(state, extra = {}) {
    if (closed) {
      return;
    }
    onStatus(Object.assign({ state, transport: extra.transport || null }, getTransportSummary(), extra));
  }

  function onTransportReady(t) {
    if (closed || t.dead) {
      return;
    }
    if (!isHost && lockedTransport && lockedTransport !== t) {
      t.close();
      transports.delete(t.id);
      return;
    }
    if (!hasReadyOnce) {
      hasReadyOnce = true;
    }
    emitStatus("ready", { transport: t.id, slow: t.slow });
  }

  function onTransportDown(t) {
    if (closed || t.dead) {
      return;
    }
    if (lockedTransport === t) {
      emitStatus("lost", { transport: t.id, slow: t.slow });
    } else {
      emitStatus("transport_down", { transport: t.id, slow: t.slow });
    }
  }

  function handleRawPayload(t, rawStr) {
    if (closed || t.dead) {
      return;
    }
    let msg;
    try {
      msg = JSON.parse(rawStr);
    } catch (_err) {
      return;
    }
    if (!msg || typeof msg !== "object") {
      return;
    }
    if (typeof msg.id !== "string" || typeof msg.from !== "string") {
      return;
    }
    if (msg.from === peerId) {
      return;
    }
    if (msg.to && msg.to !== peerId) {
      return;
    }
    if (!markSeen(msg.id)) {
      return;
    }

    if (isHost) {
      peerTransports.set(msg.from, t);
    } else {
      if (!lockedTransport) {
        lockedTransport = t;
        if (ntfyTimer) {
          clearTimeout(ntfyTimer);
          ntfyTimer = null;
        }
        for (const [id, other] of Array.from(transports.entries())) {
          if (other !== t) {
            other.close();
            transports.delete(id);
          }
        }
        emitStatus("linked", { transport: t.id, slow: t.slow });
      } else if (lockedTransport !== t) {
        return;
      }
    }

    onMessage(msg, { transport: t.id, slow: t.slow });
  }

  function startMqttBroker(broker) {
    if (closed || transports.has(broker.id)) {
      return false;
    }
    let client = null;
    try {
      client = mqttConnect(broker.url, {
        clientId: "pf_" + peerId + "_" + broker.id + "_" + randomUid(4),
        clean: true,
        keepalive: 30,
        reconnectPeriod: 2000,
        connectTimeout: 6000
      });
    } catch (_err) {
      return false;
    }
    if (!client) {
      return false;
    }

    const t = {
      id: broker.id,
      kind: "mqtt",
      slow: false,
      ready: false,
      dead: false,
      send(serialized) {
        if (t.dead || !t.ready) {
          return false;
        }
        if (client.connected === false) {
          return false;
        }
        try {
          client.publish(topic, serialized, { qos: 0 });
          return true;
        } catch (_err) {
          return false;
        }
      },
      close() {
        if (t.dead) {
          return;
        }
        t.dead = true;
        t.ready = false;
        try {
          client.end(true);
        } catch (_err) {}
      }
    };

    transports.set(broker.id, t);

    let subscribing = false;
    const handleConnect = () => {
      if (closed || t.dead) {
        try {
          client.end(true);
        } catch (_err) {}
        return;
      }
      if (subscribing || t.ready) {
        return;
      }
      subscribing = true;
      client.subscribe(topic, { qos: 0 }, (err) => {
        subscribing = false;
        if (err || closed || t.dead) {
          return;
        }
        t.ready = true;
        onTransportReady(t);
      });
    };

    client.on("connect", handleConnect);
    client.on("message", (_t, payload) => {
      if (closed || t.dead) {
        return;
      }
      const str = typeof payload === "string" ? payload : (payload && typeof payload.toString === "function" ? payload.toString() : "");
      if (str) {
        handleRawPayload(t, str);
      }
    });
    client.on("close", () => {
      if (t.ready) {
        t.ready = false;
        onTransportDown(t);
      }
    });
    client.on("error", () => {});

    if (client.connected && !t.ready) {
      handleConnect();
    }

    return true;
  }

  function startAllMqtt() {
    let startedAny = false;
    for (const broker of MQTT_BROKERS) {
      if (closed) {
        break;
      }
      if (startMqttBroker(broker)) {
        startedAny = true;
      }
    }
    return startedAny;
  }

  function startNtfy() {
    if (closed || transports.has("ntfy")) {
      return false;
    }

    let es = null;
    let reconnectTimer = null;

    const t = {
      id: "ntfy",
      kind: "ntfy",
      slow: true,
      ready: false,
      dead: false,
      send(serialized) {
        if (t.dead) {
          return false;
        }
        try {
          const res = fetchPost(NTFY_BASE_URL + topic, {
            method: "POST",
            body: serialized,
            keepalive: true
          });
          if (res && typeof res.catch === "function") {
            res.catch(() => {});
          }
          return true;
        } catch (_err) {
          return false;
        }
      },
      close() {
        if (t.dead) {
          return;
        }
        t.dead = true;
        t.ready = false;
        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        try {
          if (es && typeof es.close === "function") {
            es.close();
          }
        } catch (_err) {}
        es = null;
      }
    };

    const openSse = () => {
      if (closed || t.dead) {
        return;
      }
      try {
        es = createEventSource(NTFY_BASE_URL + topic + "/sse");
      } catch (_err) {
        es = null;
      }
      if (!es) {
        return;
      }
      es.onopen = () => {
        if (closed || t.dead) {
          return;
        }
        t.ready = true;
        onTransportReady(t);
      };
      es.onmessage = (evt) => {
        if (closed || t.dead || !evt) {
          return;
        }
        try {
          const data = typeof evt.data === "string" ? JSON.parse(evt.data) : evt.data;
          if (data && data.event === "message" && typeof data.message === "string") {
            handleRawPayload(t, data.message);
          }
        } catch (_err) {}
      };
      es.onerror = () => {
        if (closed || t.dead) {
          return;
        }
        if (t.ready) {
          t.ready = false;
          onTransportDown(t);
        }
        if (es && es.readyState === 2) {
          try {
            es.close();
          } catch (_err) {}
          es = null;
          if (!reconnectTimer) {
            reconnectTimer = setTimeout(() => {
              reconnectTimer = null;
              openSse();
            }, 3000);
          }
        }
      };
    };

    transports.set("ntfy", t);
    openSse();
    return true;
  }

  function hasSlowPeers() {
    if (!isHost) {
      return !!(lockedTransport && lockedTransport.slow);
    }
    for (const t of peerTransports.values()) {
      if (t && t.slow && !t.dead) {
        return true;
      }
    }
    return false;
  }

  function isSlowPeer(targetPeerId) {
    if (!isHost) {
      return !!(lockedTransport && lockedTransport.slow);
    }
    const t = peerTransports.get(targetPeerId);
    return !!(t && t.slow && !t.dead);
  }

  function serializeMessage(msg, toPeerId) {
    const envelope = Object.assign({}, msg, {
      id: msg && msg.id ? msg.id : nextMsgId(),
      from: peerId
    });
    if (toPeerId) {
      envelope.to = toPeerId;
    }
    return JSON.stringify(envelope);
  }

  function send(msg, toPeerId = null) {
    if (closed) {
      return false;
    }
    const serialized = serializeMessage(msg, toPeerId);

    if (isHost) {
      if (toPeerId) {
        const target = peerTransports.get(toPeerId);
        if (target && !target.dead && target.ready) {
          return target.send(serialized);
        }
        // Fallback if peer transport not yet mapped or temporarily down: try ready MQTT transports
        let sent = false;
        for (const t of transports.values()) {
          if (!t.dead && t.ready && !t.slow) {
            if (t.send(serialized)) {
              sent = true;
            }
          }
        }
        return sent;
      }
      return broadcast(msg);
    }

    if (lockedTransport) {
      return lockedTransport.ready && !lockedTransport.dead ? lockedTransport.send(serialized) : false;
    }

    let sentAny = false;
    for (const t of transports.values()) {
      if (!t.dead && t.ready) {
        if (t.send(serialized)) {
          sentAny = true;
        }
      }
    }
    return sentAny;
  }

  function broadcast(msg, broadcastOpts = {}) {
    if (closed) {
      return false;
    }
    const serialized = serializeMessage(msg, null);

    if (!isHost) {
      if (lockedTransport) {
        return lockedTransport.ready && !lockedTransport.dead ? lockedTransport.send(serialized) : false;
      }
      let sentAny = false;
      for (const t of transports.values()) {
        if (!t.dead && t.ready) {
          if (t.send(serialized)) {
            sentAny = true;
          }
        }
      }
      return sentAny;
    }

    const excludeSlow = !!broadcastOpts.excludeSlow;
    const includeNtfy = !excludeSlow && (!!broadcastOpts.includeNtfy || hasSlowPeers());

    let sentAny = false;
    for (const t of transports.values()) {
      if (t.dead || !t.ready) {
        continue;
      }
      if (t.slow && !includeNtfy) {
        continue;
      }
      if (t.send(serialized)) {
        sentAny = true;
      }
    }
    return sentAny;
  }

  function promoteToHost() {
    if (closed) {
      return;
    }
    isHost = true;
    lockedTransport = null;
    if (ntfyTimer) {
      clearTimeout(ntfyTimer);
      ntfyTimer = null;
    }
    startAllMqtt();
    startNtfy();
    emitStatus("promoted", { transport: null });
  }

  function close() {
    if (closed) {
      return;
    }
    closed = true;
    if (ntfyTimer) {
      clearTimeout(ntfyTimer);
      ntfyTimer = null;
    }
    for (const t of transports.values()) {
      t.close();
    }
    transports.clear();
    peerTransports.clear();
    lockedTransport = null;
  }

  if (isHost) {
    startAllMqtt();
    startNtfy();
  } else {
    const mqttStarted = startAllMqtt();
    if (!mqttStarted) {
      startNtfy();
    } else {
      ntfyTimer = setTimeout(() => {
        ntfyTimer = null;
        if (!closed && !isHost && !lockedTransport) {
          startNtfy();
        }
      }, ntfyDelayMs);
    }
  }

  return {
    send,
    broadcast,
    isSlowPeer,
    hasSlowPeers,
    getTransportSummary,
    promoteToHost,
    close
  };
}
