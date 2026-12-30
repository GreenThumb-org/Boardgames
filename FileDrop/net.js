/* GreenThumbGames – FileDrop (ThumbDrop) Multi-Peer Room Mesh & Dual-Lane Transfer Engine
 *
 * Zero-Backend Cross-Network Architecture (Static GitHub Pages compatible):
 *  - Signaling & Room Mesh: Parallel MQTT-over-WSS relays (EMQX, HiveMQ, Mosquitto)
 *    with automatic Port-443 HTTPS fallback (ntfy.sh SSE + POST) after 3.5s.
 *  - Presence & Late-Joiner Sync: Peer mesh (no single host SPOF), 5s heartbeats,
 *    16s peer expiry, automatic offer sync via `peer-welcome`, directory announce via GTMenu.
 *  - Explicit Offer -> Accept Flow: Metadata-only `offer-add`; bytes only stream per
 *    accepted `transferId` between sender and receiver.
 *  - Dual-Lane Streaming per Transfer:
 *      Tier 1: Direct WebRTC RTCDataChannel (64 KB binary chunks + 256 KB / 1 MB backpressure).
 *      Tier 2: Automatic fallback after 3.5s (or immediately when `forceRelay` is set) to
 *              MQTT WSS binary packets ('FD' 8-byte header + 32 KB raw Uint8Array payload)
 *              with 6-chunk (192 KB) sliding-window flow control & 1.5s retransmit timer
 *              (plus <= 512 KB paced base64 fallback if only ntfy.sh is reachable).
 *  - End-to-End Integrity: Optional SHA-256 verification on reassembled Blob before completion.
 */
(function (global) {
  'use strict';

  const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const ROOM_TOPIC_PREFIX = 'greenthumb-filedrop-v1-';
  const XFER_TOPIC_PREFIX = 'greenthumb-fdxfer-v1-';

  const MQTT_BROKERS = [
    { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt' },
    { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt' },
    { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081' }
  ];
  const NTFY_BASE = 'https://ntfy.sh';

  const STUN_SERVERS = [
    { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }
  ];

  const DEFAULTS = {
    ntfyFallbackMs: 3500,
    connectErrorMs: 15000,
    peerPingMs: 5000,
    peerSweepMs: 2000,
    peerExpireMs: 16000,
    webrtcFallbackMs: 3500,
    webrtcChunkSize: 65536,          // 64 KB
    webrtcLowThreshold: 262144,      // 256 KB
    webrtcHighWater: 1048576,        // 1 MB
    mqttChunkSize: 32768,            // 32 KB
    mqttWindowSize: 6,               // 6 chunks = 192 KB in flight
    mqttRetransmitMs: 1500,
    mqttMaxRetries: 6,
    ntfyMaxBytes: 524288,            // 512 KB
    ntfyChunkSize: 16384,            // 16 KB
    ntfyPaceMs: 320,
    sha256MaxBytes: 134217728        // 128 MB
  };

  // Binary packet constants ('F' = 0x46, 'D' = 0x44)
  const MAGIC_0 = 0x46;
  const MAGIC_1 = 0x44;
  const PKT_DATA = 1;
  const PKT_ACK = 2;
  const FLAG_LAST = 0x01;

  const textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const textDecoder = typeof TextDecoder !== 'undefined' ? new TextDecoder('utf-8') : null;

  function randomBytes(len) {
    const out = new Uint8Array(len);
    if (global.crypto && typeof global.crypto.getRandomValues === 'function') {
      global.crypto.getRandomValues(out);
    } else {
      for (let i = 0; i < len; i++) out[i] = Math.floor(Math.random() * 256);
    }
    return out;
  }

  function uid(len) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    const rnd = randomBytes(len);
    let s = '';
    for (let i = 0; i < len; i++) s += chars[rnd[i] % chars.length];
    return s;
  }

  function generateCode() {
    const rnd = randomBytes(5);
    let code = '';
    for (let i = 0; i < 5; i++) {
      code += CODE_ALPHABET[rnd[i] & 31];
    }
    return code;
  }

  function cleanCode(raw) {
    return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  }

  function sanitizeName(raw, fallback) {
    const trimmed = String(raw == null ? '' : raw).trim().replace(/\s+/g, ' ').slice(0, 32);
    return trimmed || fallback || 'Gast';
  }

  function toUint8Array(payload) {
    if (!payload) return new Uint8Array(0);
    if (payload instanceof Uint8Array) {
      return new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    }
    if (ArrayBuffer.isView(payload)) {
      return new Uint8Array(payload.buffer, payload.byteOffset, payload.byteLength);
    }
    if (payload instanceof ArrayBuffer) {
      return new Uint8Array(payload);
    }
    if (typeof payload === 'string') {
      if (textEncoder) return textEncoder.encode(payload);
      const arr = new Uint8Array(payload.length);
      for (let i = 0; i < payload.length; i++) arr[i] = payload.charCodeAt(i) & 0xff;
      return arr;
    }
    return new Uint8Array(0);
  }

  function toUtf8String(payload) {
    if (typeof payload === 'string') return payload;
    const u8 = toUint8Array(payload);
    if (textDecoder) return textDecoder.decode(u8);
    let s = '';
    for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
    return s;
  }

  function uint8ToBase64(u8) {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      return Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength).toString('base64');
    }
    let bin = '';
    const step = 0x8000;
    for (let i = 0; i < u8.length; i += step) {
      bin += String.fromCharCode.apply(null, u8.subarray(i, i + step));
    }
    return btoa(bin);
  }

  function base64ToUint8(b64) {
    if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
      const buf = Buffer.from(b64, 'base64');
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength).slice();
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i) & 0xff;
    return out;
  }

  function readBlobSliceBuffer(blobSlice) {
    if (blobSlice && typeof blobSlice.arrayBuffer === 'function') {
      return blobSlice.arrayBuffer();
    }
    if (typeof FileReader !== 'undefined') {
      return new Promise((resolve, reject) => {
        const fr = new FileReader();
        fr.onload = () => resolve(fr.result);
        fr.onerror = () => reject(fr.error || new Error('Datei konnte nicht gelesen werden.'));
        fr.readAsArrayBuffer(blobSlice);
      });
    }
    return Promise.reject(new Error('Blob.arrayBuffer wird in dieser Umgebung nicht unterstützt.'));
  }

  async function computeSha256Hex(blob, maxBytes) {
    if (!blob) return '';
    if (global.FDZip && typeof global.FDZip.sha256 === 'function') {
      try {
        const h = await global.FDZip.sha256(blob);
        if (typeof h === 'string') return h.toLowerCase();
      } catch (e) { /* fallback below */ }
    }
    if (blob.size > maxBytes) return '';
    const subtle = global.crypto && global.crypto.subtle;
    if (!subtle || typeof subtle.digest !== 'function') return '';
    try {
      const ab = await readBlobSliceBuffer(blob);
      const digest = await subtle.digest('SHA-256', ab);
      const bytes = new Uint8Array(digest);
      let hex = '';
      for (let i = 0; i < bytes.length; i++) {
        hex += bytes[i].toString(16).padStart(2, '0');
      }
      return hex;
    } catch (e) {
      return '';
    }
  }

  function encodeDataPacket(chunkIndex, flags, chunkUint8) {
    const pkt = new Uint8Array(8 + chunkUint8.byteLength);
    pkt[0] = MAGIC_0;
    pkt[1] = MAGIC_1;
    pkt[2] = PKT_DATA;
    pkt[3] = flags & 0xff;
    const dv = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
    dv.setUint32(4, chunkIndex >>> 0, false);
    pkt.set(chunkUint8, 8);
    return pkt;
  }

  function encodeAckPacket(nextChunk, receivedBytes) {
    const pkt = new Uint8Array(16);
    pkt[0] = MAGIC_0;
    pkt[1] = MAGIC_1;
    pkt[2] = PKT_ACK;
    pkt[3] = 0;
    const dv = new DataView(pkt.buffer, pkt.byteOffset, pkt.byteLength);
    dv.setUint32(4, nextChunk >>> 0, false);
    dv.setFloat64(8, Number(receivedBytes) || 0, false);
    return pkt;
  }

  function decodeBinaryPacket(rawPayload) {
    const u8 = toUint8Array(rawPayload);
    if (u8.byteLength < 8) return null;
    if (u8[0] !== MAGIC_0 || u8[1] !== MAGIC_1) return null;
    const packetType = u8[2];
    const flags = u8[3];
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    const index = dv.getUint32(4, false);
    if (packetType === PKT_DATA) {
      return {
        packetType: PKT_DATA,
        flags,
        chunkIndex: index,
        data: u8.slice(8)
      };
    }
    if (packetType === PKT_ACK && u8.byteLength >= 16) {
      return {
        packetType: PKT_ACK,
        flags,
        nextChunk: index,
        receivedBytes: dv.getFloat64(8, false)
      };
    }
    return null;
  }

  function hasWebRTCSupport() {
    return typeof global.RTCPeerConnection === 'function';
  }

  function safeCall(fn, arg) {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (e) {
      if (typeof console !== 'undefined' && console.error) {
        console.error('[FDNet callback error]', e);
      }
    }
  }

  /* ==========================================================================
   * joinRoom(opts)
   * ========================================================================== */
  function joinRoom(opts) {
    const options = opts || {};
    const cfg = Object.assign({}, DEFAULTS, global.FDNet && global.FDNet._config, options._config);

    const code = cleanCode(options.code) || generateCode();
    const myPeerId = (typeof options.peerId === 'string' && options.peerId.trim())
      ? options.peerId.trim()
      : ('p_' + uid(12));
    let myName = sanitizeName(options.name, 'Gast');
    let myForceRelay = Boolean(options.forceRelay);
    const myJoinedAt = Date.now();

    const onStatus = options.onStatus;
    const onPeers = options.onPeers;
    const onOffers = options.onOffers;
    const onIncomingOffer = options.onIncomingOffer;
    const onTransferUpdate = options.onTransferUpdate;

    const roomTopic = ROOM_TOPIC_PREFIX + code;

    let closed = false;
    let announcedDir = false;
    let ntfyFallbackTimer = null;
    let connectErrorTimer = null;
    let pingInterval = null;
    let sweepInterval = null;

    // Relay tracking
    const mqttRelays = new Map(); // brokerId -> { id, url, client, connected, subscribed }
    let ntfyRelay = null;         // { id: 'ntfy', connected, send, close }
    const xferTopicHandlers = new Map(); // topic -> Set<fn(brokerId, payload)>

    // Message deduplication ring buffer
    const seenMsgIds = new Set();
    const seenMsgQueue = [];

    // Peer mesh state: peerId -> { peerId, name, joinedAt, lastSeen, relays: Map<relayId, ts>, lastWelcomeAt }
    const peers = new Map();
    // Separate relay sighting tracker (populated even before Peer profile is built)
    const peerRelaySightings = new Map(); // peerId -> Map<relayId, ts>

    // Offers state
    // myOffers: offerId -> { blob, meta }
    const myOffers = new Map();
    // remoteOffers: offerId -> meta
    const remoteOffers = new Map();
    // Locally declined remote offer IDs (hidden from receiver's offer list after decline)
    const declinedRemoteOfferIds = new Set();
    // Ensure onIncomingOffer only fires once per offerId
    const notifiedIncomingOffers = new Set();

    // Active & historical transfers: transferId -> xfer object
    const transfers = new Map();

    let lastStatusSig = '';

    function rememberMsgId(id) {
      if (!id) return false;
      if (seenMsgIds.has(id)) return false;
      seenMsgIds.add(id);
      seenMsgQueue.push(id);
      if (seenMsgQueue.length > 2400) {
        seenMsgIds.delete(seenMsgQueue.shift());
      }
      return true;
    }

    function recordPeerSighting(peerId, relayId) {
      if (!peerId || peerId === myPeerId || !relayId) return;
      let rMap = peerRelaySightings.get(peerId);
      if (!rMap) {
        rMap = new Map();
        peerRelaySightings.set(peerId, rMap);
      }
      rMap.set(relayId, Date.now());
      const p = peers.get(peerId);
      if (p) {
        p.lastSeen = Date.now();
        p.relays.set(relayId, Date.now());
      }
    }

    function getConnectedMqttRelays() {
      const list = [];
      mqttRelays.forEach((r) => {
        if (r.connected && r.subscribed) list.push(r);
      });
      return list;
    }

    function getConnectionSummary() {
      const mqttCount = getConnectedMqttRelays().length;
      const ntfyCount = (ntfyRelay && ntfyRelay.connected) ? 1 : 0;
      const total = mqttCount + ntfyCount;
      const mode = mqttCount > 0 ? 'mqtt' : (ntfyCount > 0 ? 'ntfy' : 'none');
      return { mqttCount, ntfyCount, total, mode };
    }

    function emitStatus(overrideState, overrideMsg) {
      if (closed) return;
      const { mqttCount, total, mode } = getConnectionSummary();
      let state = overrideState;
      let message = overrideMsg;
      if (!state) {
        if (total > 0) {
          state = 'online';
          message = mode === 'mqtt'
            ? ('Verbunden · ' + mqttCount + (mqttCount === 1 ? ' WSS-Relay' : ' WSS-Relays'))
            : 'Verbunden · HTTPS-Fallback (ntfy)';
        } else {
          state = 'connecting';
          message = 'Verbinde mit Raum-Relays…';
        }
      }
      const sig = state + '|' + total + '|' + mode + '|' + message;
      if (sig === lastStatusSig) return;
      lastStatusSig = sig;

      if (state === 'online' && !announcedDir) {
        announcedDir = true;
        if (global.GTMenu && typeof global.GTMenu.announceRoom === 'function') {
          try { global.GTMenu.announceRoom(code, 'FileDrop'); } catch (e) {}
        }
      }

      safeCall(onStatus, {
        state,
        connectedRelays: total,
        mode,
        message
      });
    }

    function getPeerVia(peer) {
      if (!peer || !peer.relays || peer.relays.size === 0) {
        return getConnectionSummary().mode === 'ntfy' ? 'ntfy' : 'mqtt';
      }
      let hasMqtt = false;
      let hasNtfy = false;
      peer.relays.forEach((_ts, rId) => {
        if (rId === 'ntfy') hasNtfy = true;
        else hasMqtt = true;
      });
      return hasMqtt ? 'mqtt' : (hasNtfy ? 'ntfy' : 'mqtt');
    }

    function emitPeers() {
      if (closed) return;
      const { mode } = getConnectionSummary();
      const list = [{
        peerId: myPeerId,
        name: myName,
        isSelf: true,
        joinedAt: myJoinedAt,
        via: mode === 'none' ? 'self' : mode
      }];

      const remotes = Array.from(peers.values()).sort((a, b) => {
        if (a.joinedAt !== b.joinedAt) return a.joinedAt - b.joinedAt;
        return a.peerId < b.peerId ? -1 : (a.peerId > b.peerId ? 1 : 0);
      });

      for (let i = 0; i < remotes.length; i++) {
        const p = remotes[i];
        list.push({
          peerId: p.peerId,
          name: p.name,
          isSelf: false,
          joinedAt: p.joinedAt,
          via: getPeerVia(p)
        });
      }
      safeCall(onPeers, list);
    }

    function getPeerName(peerId, fallbackName) {
      if (peerId === myPeerId) return myName;
      const p = peers.get(peerId);
      return (p && p.name) || sanitizeName(fallbackName, 'Teilnehmer');
    }

    function toOfferView(meta, isMine) {
      return {
        offerId: meta.offerId,
        senderId: meta.senderId,
        senderName: isMine ? myName : getPeerName(meta.senderId, meta.senderName),
        isMine: Boolean(isMine),
        targetPeerId: meta.targetPeerId || 'all',
        targetName: meta.targetPeerId === myPeerId
          ? myName
          : (meta.targetPeerId && meta.targetPeerId !== 'all'
            ? getPeerName(meta.targetPeerId, meta.targetName)
            : (meta.targetName || 'Alle im Raum')),
        name: meta.name,
        size: meta.size,
        mime: meta.mime,
        isArchive: Boolean(meta.isArchive),
        fileCount: meta.fileCount || 1,
        summary: meta.summary || (meta.isArchive ? 'Archiv' : '1 Datei'),
        sha256: meta.sha256 || '',
        createdAt: meta.createdAt || Date.now(),
        declinedBy: Array.isArray(meta.declinedBy) ? meta.declinedBy.slice() : []
      };
    }

    function serializeOfferForWire(meta) {
      return {
        offerId: meta.offerId,
        senderId: myPeerId,
        senderName: myName,
        targetPeerId: meta.targetPeerId || 'all',
        targetName: meta.targetName || 'Alle im Raum',
        name: meta.name,
        size: meta.size,
        mime: meta.mime,
        isArchive: Boolean(meta.isArchive),
        fileCount: meta.fileCount || 1,
        summary: meta.summary,
        sha256: meta.sha256 || '',
        createdAt: meta.createdAt,
        declinedBy: Array.isArray(meta.declinedBy) ? meta.declinedBy.slice() : []
      };
    }

    function emitOffers() {
      if (closed) return;
      const list = [];
      myOffers.forEach((entry) => {
        list.push(toOfferView(entry.meta, true));
      });
      remoteOffers.forEach((meta) => {
        if (meta.targetPeerId && meta.targetPeerId !== 'all' && meta.targetPeerId !== myPeerId) return;
        list.push(toOfferView(meta, false));
      });
      list.sort((a, b) => b.createdAt - a.createdAt);
      safeCall(onOffers, list);
    }

    /* ---------- Control Channel Send / Receive ---------- */
    function sendControl(payload, sendOpts) {
      if (closed) return false;
      const optsSend = sendOpts || {};
      const envelope = Object.assign({}, payload, {
        v: 1,
        id: payload.id || ('m_' + uid(12)),
        from: myPeerId,
        to: payload.to || null,
        ts: Date.now()
      });
      rememberMsgId(envelope.id);
      const raw = JSON.stringify(envelope);

      if (optsSend.onlyRelayId) {
        const mr = mqttRelays.get(optsSend.onlyRelayId);
        if (mr && mr.connected && mr.subscribed) {
          try { mr.client.publish(roomTopic, raw, { qos: 0, retain: false }); return true; } catch (e) {}
        }
        if (optsSend.onlyRelayId === 'ntfy' && ntfyRelay) {
          return ntfyRelay.send(raw, optsSend.keepalive);
        }
        return false;
      }

      let sentMqtt = false;
      mqttRelays.forEach((r) => {
        if (r.connected && r.subscribed) {
          try {
            r.client.publish(roomTopic, raw, { qos: 0, retain: false });
            sentMqtt = true;
          } catch (e) {}
        }
      });

      // Use ntfy if no MQTT broker is connected, or if recipient was only seen via ntfy
      let needNtfy = !sentMqtt;
      if (!needNtfy && ntfyRelay && ntfyRelay.connected && envelope.to) {
        const sightings = peerRelaySightings.get(envelope.to);
        if (sightings && sightings.has('ntfy')) {
          let seenOnConnectedMqtt = false;
          mqttRelays.forEach((r) => {
            if (r.connected && r.subscribed && sightings.has(r.id)) seenOnConnectedMqtt = true;
          });
          if (!seenOnConnectedMqtt) needNtfy = true;
        }
      }

      let sentNtfy = false;
      if (needNtfy && ntfyRelay) {
        sentNtfy = ntfyRelay.send(raw, optsSend.keepalive);
      }
      return sentMqtt || sentNtfy;
    }

    function sendHello(onlyRelayId) {
      sendControl({
        type: 'peer-hello',
        name: myName,
        joinedAt: myJoinedAt
      }, onlyRelayId ? { onlyRelayId } : undefined);
    }

    function getOffersForPeer(targetPeerId) {
      const arr = [];
      myOffers.forEach((entry) => {
        const t = entry.meta.targetPeerId || 'all';
        if (t === 'all' || t === targetPeerId) {
          arr.push(serializeOfferForWire(entry.meta));
        }
      });
      return arr;
    }

    function sendWelcome(targetPeerId) {
      const p = peers.get(targetPeerId);
      const now = Date.now();
      if (p && p.lastWelcomeAt && now - p.lastWelcomeAt < 400) return;
      if (p) p.lastWelcomeAt = now;

      sendControl({
        type: 'peer-welcome',
        to: targetPeerId,
        name: myName,
        joinedAt: myJoinedAt,
        offers: getOffersForPeer(targetPeerId)
      });
    }

    function upsertPeer(peerId, name, joinedAt, relayId) {
      if (!peerId || peerId === myPeerId) return { isNew: false, changed: false };
      let p = peers.get(peerId);
      const clean = sanitizeName(name, 'Teilnehmer');
      const now = Date.now();
      let isNew = false;
      let changed = false;

      if (!p) {
        const existingSightings = peerRelaySightings.get(peerId);
        const relays = new Map(existingSightings ? existingSightings.entries() : []);
        if (relayId) relays.set(relayId, now);
        p = {
          peerId,
          name: clean,
          joinedAt: Number(joinedAt) || now,
          lastSeen: now,
          relays,
          lastWelcomeAt: 0
        };
        peers.set(peerId, p);
        isNew = true;
        changed = true;
      } else {
        p.lastSeen = now;
        if (relayId) p.relays.set(relayId, now);
        if (clean && p.name !== clean) {
          p.name = clean;
          changed = true;
          // Refresh cached senderName on their offers
          remoteOffers.forEach((off) => {
            if (off.senderId === peerId) off.senderName = clean;
          });
        }
      }
      return { isNew, changed, peer: p };
    }

    function ingestRemoteOffer(rawOffer) {
      if (!rawOffer || typeof rawOffer.offerId !== 'string' || !rawOffer.senderId) return false;
      if (rawOffer.senderId === myPeerId) return false;
      const target = rawOffer.targetPeerId || 'all';
      if (target !== 'all' && target !== myPeerId) return false;

      const existing = remoteOffers.get(rawOffer.offerId);
      const meta = {
        offerId: rawOffer.offerId,
        senderId: rawOffer.senderId,
        senderName: sanitizeName(rawOffer.senderName, getPeerName(rawOffer.senderId, 'Teilnehmer')),
        targetPeerId: target,
        targetName: rawOffer.targetName || (target === 'all' ? 'Alle im Raum' : myName),
        name: String(rawOffer.name || 'Datei'),
        size: Math.max(0, Number(rawOffer.size) || 0),
        mime: String(rawOffer.mime || 'application/octet-stream'),
        isArchive: Boolean(rawOffer.isArchive),
        fileCount: Math.max(1, Number(rawOffer.fileCount) || 1),
        summary: String(rawOffer.summary || (rawOffer.isArchive ? 'Archiv' : '1 Datei')),
        sha256: typeof rawOffer.sha256 === 'string' ? rawOffer.sha256.toLowerCase() : '',
        createdAt: Number(rawOffer.createdAt) || Date.now(),
        declinedBy: Array.isArray(rawOffer.declinedBy) ? rawOffer.declinedBy.slice() : []
      };
      remoteOffers.set(meta.offerId, meta);

      const isBrandNew = !existing && !notifiedIncomingOffers.has(meta.offerId) && !declinedRemoteOfferIds.has(meta.offerId);
      if (isBrandNew) {
        notifiedIncomingOffers.add(meta.offerId);
      }
      return isBrandNew ? meta : Boolean(!existing);
    }

    function removePeerAndCleanup(peerId, reasonMsg) {
      const existed = peers.delete(peerId);
      peerRelaySightings.delete(peerId);
      let offersChanged = false;
      remoteOffers.forEach((off, offerId) => {
        if (off.senderId === peerId) {
          remoteOffers.delete(offerId);
          offersChanged = true;
        }
      });

      // Fail any in-flight transfers with this peer
      transfers.forEach((xfer) => {
        if (xfer.peerId === peerId && !isTerminalState(xfer.state)) {
          failTransfer(xfer, reasonMsg || 'Teilnehmer hat den Raum verlassen.', false);
        }
      });

      if (existed) emitPeers();
      if (offersChanged) emitOffers();
    }

    /* ---------- Transfer Engine ---------- */
    function isTerminalState(st) {
      return st === 'completed' || st === 'cancelled' || st === 'declined' || st === 'failed';
    }

    function buildTransferSnapshot(xfer) {
      const total = Math.max(0, Number(xfer.totalBytes) || 0);
      const done = Math.min(total, Math.max(0, Number(xfer.bytesTransferred) || 0));
      const progress = total > 0
        ? Math.min(1, Math.max(0, done / total))
        : (xfer.state === 'completed' || xfer.state === 'verifying' ? 1 : 0);

      return {
        transferId: xfer.transferId,
        offerId: xfer.offerId,
        direction: xfer.direction,
        peerId: xfer.peerId,
        peerName: getPeerName(xfer.peerId, xfer.peerName),
        fileName: xfer.fileName,
        fileSize: xfer.fileSize,
        mime: xfer.mime,
        isArchive: Boolean(xfer.isArchive),
        fileCount: xfer.fileCount || 1,
        state: xfer.state,
        lane: xfer.lane,
        bytesTransferred: done,
        totalBytes: total,
        progress,
        speedBps: isTerminalState(xfer.state) && xfer.state !== 'completed' ? 0 : (xfer.speedBps || 0),
        etaSec: xfer.state === 'completed'
          ? 0
          : (isTerminalState(xfer.state) ? null : xfer.etaSec),
        sha256Verified: Boolean(xfer.sha256Verified),
        blob: xfer.blob || null,
        error: xfer.error || null
      };
    }

    function updateTransferMetrics(xfer, newBytes) {
      const now = Date.now();
      if (!xfer.startedAt) xfer.startedAt = now;
      xfer.bytesTransferred = Math.min(xfer.totalBytes, Math.max(xfer.bytesTransferred || 0, newBytes));

      if (!xfer.samples) xfer.samples = [{ ts: xfer.startedAt, bytes: 0 }];
      xfer.samples.push({ ts: now, bytes: xfer.bytesTransferred });
      const cutoff = now - 2500;
      while (xfer.samples.length > 2 && xfer.samples[1].ts < cutoff) {
        xfer.samples.shift();
      }

      const first = xfer.samples[0];
      const dt = (now - first.ts) / 1000;
      const db = xfer.bytesTransferred - first.bytes;
      if (dt >= 0.06 && db > 0) {
        const inst = db / dt;
        xfer.speedBps = xfer.speedBps > 0
          ? Math.round(xfer.speedBps * 0.6 + inst * 0.4)
          : Math.round(inst);
      } else if (xfer.bytesTransferred > 0 && now > xfer.startedAt) {
        xfer.speedBps = Math.round(xfer.bytesTransferred / Math.max(0.05, (now - xfer.startedAt) / 1000));
      }

      const rem = Math.max(0, xfer.totalBytes - xfer.bytesTransferred);
      xfer.etaSec = rem === 0
        ? 0
        : (xfer.speedBps > 0 ? Math.ceil(rem / xfer.speedBps) : null);
    }

    function emitTransfer(xfer, throttled) {
      if (closed) return;
      const now = Date.now();
      if (throttled && xfer.lastEmitAt && now - xfer.lastEmitAt < 65 && !isTerminalState(xfer.state)) {
        if (!xfer.emitTimer) {
          xfer.emitTimer = setTimeout(() => {
            xfer.emitTimer = null;
            if (!closed) {
              xfer.lastEmitAt = Date.now();
              safeCall(onTransferUpdate, buildTransferSnapshot(xfer));
            }
          }, 65);
        }
        return;
      }
      if (xfer.emitTimer) {
        clearTimeout(xfer.emitTimer);
        xfer.emitTimer = null;
      }
      xfer.lastEmitAt = now;
      safeCall(onTransferUpdate, buildTransferSnapshot(xfer));
    }

    function subscribeXferTopic(topic, handler) {
      let set = xferTopicHandlers.get(topic);
      const firstForTopic = !set;
      if (!set) {
        set = new Set();
        xferTopicHandlers.set(topic, set);
      }
      set.add(handler);
      if (firstForTopic) {
        mqttRelays.forEach((r) => {
          if (r.connected) {
            try { r.client.subscribe(topic, { qos: 0 }); } catch (e) {}
          }
        });
      }
    }

    function unsubscribeXferTopic(topic, handler) {
      if (!topic) return;
      const set = xferTopicHandlers.get(topic);
      if (!set) return;
      if (handler) set.delete(handler);
      else set.clear();
      if (set.size === 0) {
        xferTopicHandlers.delete(topic);
        mqttRelays.forEach((r) => {
          if (r.connected) {
            try { r.client.unsubscribe(topic); } catch (e) {}
          }
        });
      }
    }

    function closeWebRTC(xfer) {
      if (xfer.webrtcTimer) {
        clearTimeout(xfer.webrtcTimer);
        xfer.webrtcTimer = null;
      }
      if (xfer.dc) {
        try {
          xfer.dc.onopen = null;
          xfer.dc.onmessage = null;
          xfer.dc.onerror = null;
          xfer.dc.onclose = null;
          xfer.dc.close();
        } catch (e) {}
        xfer.dc = null;
      }
      if (xfer.pc) {
        try {
          xfer.pc.onicecandidate = null;
          xfer.pc.ondatachannel = null;
          xfer.pc.oniceconnectionstatechange = null;
          xfer.pc.onconnectionstatechange = null;
          xfer.pc.close();
        } catch (e) {}
        xfer.pc = null;
      }
      xfer.pendingCandidates = [];
    }

    function cleanupTransferResources(xfer) {
      if (xfer.webrtcTimer) { clearTimeout(xfer.webrtcTimer); xfer.webrtcTimer = null; }
      if (xfer.retransmitTimer) { clearTimeout(xfer.retransmitTimer); xfer.retransmitTimer = null; }
      if (xfer.connectWatchdog) { clearTimeout(xfer.connectWatchdog); xfer.connectWatchdog = null; }
      if (xfer.receiverFallbackTimer) { clearTimeout(xfer.receiverFallbackTimer); xfer.receiverFallbackTimer = null; }
      if (xfer.emitTimer) { clearTimeout(xfer.emitTimer); xfer.emitTimer = null; }
      if (xfer.ntfyTimer) { clearTimeout(xfer.ntfyTimer); xfer.ntfyTimer = null; }
      closeWebRTC(xfer);
      if (xfer.xferTopic && xfer.binaryHandler) {
        unsubscribeXferTopic(xfer.xferTopic, xfer.binaryHandler);
        xfer.binaryHandler = null;
      }
      if (xfer.inFlight) xfer.inFlight.clear();
      xfer.orderedChunks = null;
      xfer.rtcChunks = null;
      xfer.sourceBlob = null;
    }

    function failTransfer(xfer, errorMsg, notifyPeer) {
      if (!xfer || isTerminalState(xfer.state)) return;
      xfer.aborted = true;
      xfer.state = 'failed';
      xfer.error = errorMsg || 'Übertragung fehlgeschlagen.';
      cleanupTransferResources(xfer);
      if (notifyPeer) {
        sendControl({
          type: 'xfer-error',
          to: xfer.peerId,
          transferId: xfer.transferId,
          error: xfer.error
        });
      }
      emitTransfer(xfer, false);
    }

    function selectMqttRelayForPeer(peerId, offsetIndex) {
      const connected = getConnectedMqttRelays();
      if (connected.length === 0) return null;
      const sightings = peerRelaySightings.get(peerId);
      const mutual = sightings
        ? connected.filter((r) => sightings.has(r.id))
        : [];
      const pool = mutual.length > 0 ? mutual : connected;
      const idx = (offsetIndex || 0) % pool.length;
      return pool[idx];
    }

    function publishBinaryOnMqtt(xfer, packetUint8, retryCount) {
      const relay = selectMqttRelayForPeer(xfer.peerId, retryCount && retryCount >= 2 ? retryCount - 1 : 0);
      if (!relay) return false;
      try {
        relay.client.publish(xfer.xferTopic, packetUint8, { qos: 0, retain: false });
        return true;
      } catch (e) {
        return false;
      }
    }

    /* ---------- Receiver Finalization & SHA-256 Verification ---------- */
    async function finalizeReceivedTransfer(xfer, chunksArray) {
      if (xfer.aborted || xfer.finalizing || isTerminalState(xfer.state)) return;
      xfer.finalizing = true;

      if (xfer.connectWatchdog) { clearTimeout(xfer.connectWatchdog); xfer.connectWatchdog = null; }
      if (xfer.receiverFallbackTimer) { clearTimeout(xfer.receiverFallbackTimer); xfer.receiverFallbackTimer = null; }

      updateTransferMetrics(xfer, xfer.totalBytes);
      xfer.bytesTransferred = xfer.totalBytes;
      xfer.etaSec = 0;

      // Inform sender right away so sender's progress bar hits 100%
      sendControl({
        type: 'xfer-done',
        to: xfer.peerId,
        transferId: xfer.transferId,
        receivedBytes: xfer.totalBytes
      });
      if (xfer.dc && xfer.dc.readyState === 'open') {
        try {
          xfer.dc.send(JSON.stringify({ type: 'dc-done', receivedBytes: xfer.totalBytes }));
        } catch (e) {}
      }

      xfer.state = 'verifying';
      emitTransfer(xfer, false);

      let assembledBlob;
      try {
        assembledBlob = new Blob(chunksArray || [], { type: xfer.mime || 'application/octet-stream' });
      } catch (e) {
        failTransfer(xfer, 'Datei konnte im Browser nicht zusammengesetzt werden.', true);
        return;
      }

      // Release intermediate chunk references immediately
      xfer.orderedChunks = null;
      xfer.rtcChunks = null;

      if (assembledBlob.size !== xfer.totalBytes) {
        failTransfer(
          xfer,
          'Dateigröße stimmt nicht überein (' + assembledBlob.size + ' statt ' + xfer.totalBytes + ' Bytes).',
          true
        );
        return;
      }

      let sha256Verified = false;
      if (xfer.sha256) {
        const computed = await computeSha256Hex(assembledBlob, cfg.sha256MaxBytes);
        if (xfer.aborted || isTerminalState(xfer.state)) return;
        if (computed) {
          if (computed.toLowerCase() !== xfer.sha256.toLowerCase()) {
            failTransfer(xfer, 'SHA-256-Prüfsumme stimmt nicht überein – Übertragung beschädigt.', true);
            return;
          }
          sha256Verified = true;
        }
      }

      if (xfer.aborted || isTerminalState(xfer.state)) return;

      xfer.blob = assembledBlob;
      xfer.sha256Verified = sha256Verified;
      xfer.state = 'completed';
      xfer.bytesTransferred = xfer.totalBytes;
      xfer.etaSec = 0;

      sendControl({
        type: 'xfer-complete',
        to: xfer.peerId,
        transferId: xfer.transferId,
        sha256Verified
      });

      cleanupTransferResources(xfer);
      emitTransfer(xfer, false);
    }

    /* ---------- Tier 2: MQTT WSS Binary Sliding-Window Transfer ---------- */
    function initReceiverMqttBuffer(xfer) {
      const totalChunks = xfer.totalBytes === 0 ? 1 : Math.ceil(xfer.totalBytes / cfg.mqttChunkSize);
      xfer.mqttTotalChunks = totalChunks;
      xfer.orderedChunks = new Array(totalChunks);
      xfer.expectedChunk = 0;
      xfer.receivedBytes = 0;
      xfer.chunksSinceAck = 0;
    }

    function sendReceiverMqttAck(xfer, forceControl) {
      const selective = [];
      const maxLookahead = Math.min(xfer.mqttTotalChunks, xfer.expectedChunk + cfg.mqttWindowSize + 2);
      for (let i = xfer.expectedChunk + 1; i < maxLookahead; i++) {
        if (xfer.orderedChunks && xfer.orderedChunks[i]) selective.push(i);
      }

      // Send compact binary ACK on dedicated transfer topic
      const ackPkt = encodeAckPacket(xfer.expectedChunk, xfer.receivedBytes);
      publishBinaryOnMqtt(xfer, ackPkt, 0);

      // Also send control-plane JSON ACK when window advances, selective gaps exist, or transfer completes
      if (forceControl || selective.length > 0 || xfer.expectedChunk >= xfer.mqttTotalChunks) {
        sendControl({
          type: 'xfer-ack',
          to: xfer.peerId,
          transferId: xfer.transferId,
          nextChunk: xfer.expectedChunk,
          receivedBytes: xfer.receivedBytes,
          selective: selective.length > 0 ? selective : undefined
        });
      }
    }

    function handleReceiverBinaryChunk(xfer, pkt) {
      if (xfer.aborted || xfer.finalizing || isTerminalState(xfer.state)) return;
      if (xfer.lane === 'webrtc') return; // Ignore stray relay packets if WebRTC won

      if (xfer.lane !== 'mqtt-wss') {
        closeWebRTC(xfer);
        xfer.lane = 'mqtt-wss';
      }
      if (!xfer.orderedChunks) {
        initReceiverMqttBuffer(xfer);
      }
      if (xfer.connectWatchdog) { clearTimeout(xfer.connectWatchdog); xfer.connectWatchdog = null; }
      if (xfer.receiverFallbackTimer) { clearTimeout(xfer.receiverFallbackTimer); xfer.receiverFallbackTimer = null; }

      if (xfer.state === 'connecting') {
        xfer.state = 'transferring';
        emitTransfer(xfer, false);
      }

      const idx = pkt.chunkIndex;
      const totalChunks = xfer.mqttTotalChunks;
      if (idx >= totalChunks) return;
      if (idx > xfer.expectedChunk + cfg.mqttWindowSize * 3) return;

      // Duplicate chunk -> re-ACK immediately so sender advances even if previous ACK was lost
      if (xfer.orderedChunks[idx] || idx < xfer.expectedChunk) {
        sendReceiverMqttAck(xfer, true);
        return;
      }

      const expectedLen = xfer.totalBytes === 0
        ? 0
        : (idx === totalChunks - 1
          ? (xfer.totalBytes - idx * cfg.mqttChunkSize)
          : cfg.mqttChunkSize);
      if (pkt.data.byteLength !== expectedLen) return;

      xfer.orderedChunks[idx] = pkt.data;
      xfer.receivedBytes += pkt.data.byteLength;
      xfer.chunksSinceAck++;

      const prevExpected = xfer.expectedChunk;
      while (xfer.expectedChunk < totalChunks && xfer.orderedChunks[xfer.expectedChunk]) {
        xfer.expectedChunk++;
      }

      updateTransferMetrics(xfer, xfer.receivedBytes);

      if (xfer.expectedChunk >= totalChunks && xfer.receivedBytes === xfer.totalBytes) {
        sendReceiverMqttAck(xfer, true);
        const finalChunks = xfer.totalBytes === 0 ? [] : xfer.orderedChunks;
        finalizeReceivedTransfer(xfer, finalChunks);
        return;
      }

      const windowAdvanced = xfer.expectedChunk > prevExpected;
      const outOfOrder = idx > xfer.expectedChunk;
      if (
        outOfOrder ||
        xfer.chunksSinceAck >= 2 ||
        (windowAdvanced && (xfer.expectedChunk % 2 === 0 || xfer.expectedChunk - prevExpected >= 2))
      ) {
        xfer.chunksSinceAck = 0;
        sendReceiverMqttAck(xfer, true);
      }
      emitTransfer(xfer, true);
    }

    function scheduleSenderRetransmit(xfer) {
      if (xfer.retransmitTimer) {
        clearTimeout(xfer.retransmitTimer);
        xfer.retransmitTimer = null;
      }
      if (xfer.aborted || xfer.lane !== 'mqtt-wss' || !xfer.inFlight || xfer.inFlight.size === 0) return;

      const now = Date.now();
      let earliestDue = Infinity;
      xfer.inFlight.forEach((entry) => {
        const due = entry.sentAt + cfg.mqttRetransmitMs;
        if (due < earliestDue) earliestDue = due;
      });
      const waitMs = Math.max(15, earliestDue - now);

      xfer.retransmitTimer = setTimeout(() => {
        xfer.retransmitTimer = null;
        if (closed || xfer.aborted || xfer.lane !== 'mqtt-wss' || isTerminalState(xfer.state)) return;

        const ts = Date.now();
        let failedMax = false;
        xfer.inFlight.forEach((entry) => {
          if (failedMax) return;
          if (ts - entry.sentAt >= cfg.mqttRetransmitMs) {
            if (entry.retries >= cfg.mqttMaxRetries) {
              failedMax = true;
              return;
            }
            entry.retries += 1;
            entry.sentAt = ts;
            publishBinaryOnMqtt(xfer, entry.packet, entry.retries);
          }
        });

        if (failedMax) {
          failTransfer(
            xfer,
            'Zeitüberschreitung beim WSS-Relay: Empfänger bestätigt Datenpakete nicht.',
            true
          );
          return;
        }
        scheduleSenderRetransmit(xfer);
      }, waitMs);
    }

    async function pumpSenderMqttWindow(xfer) {
      if (xfer.pumpingMqtt || xfer.aborted || xfer.lane !== 'mqtt-wss' || isTerminalState(xfer.state)) return;
      xfer.pumpingMqtt = true;
      try {
        while (
          !xfer.aborted &&
          xfer.lane === 'mqtt-wss' &&
          !isTerminalState(xfer.state) &&
          xfer.nextChunkToSend < xfer.mqttTotalChunks &&
          xfer.nextChunkToSend < xfer.ackBase + cfg.mqttWindowSize
        ) {
          const idx = xfer.nextChunkToSend++;
          if (xfer.selectiveAcked && xfer.selectiveAcked.has(idx)) continue;

          let sliceBytes;
          if (xfer.totalBytes === 0) {
            sliceBytes = new Uint8Array(0);
          } else {
            const start = idx * cfg.mqttChunkSize;
            const end = Math.min(xfer.totalBytes, start + cfg.mqttChunkSize);
            const ab = await readBlobSliceBuffer(xfer.sourceBlob.slice(start, end));
            sliceBytes = new Uint8Array(ab);
          }

          if (xfer.aborted || xfer.lane !== 'mqtt-wss' || isTerminalState(xfer.state)) return;
          if (idx < xfer.ackBase || (xfer.selectiveAcked && xfer.selectiveAcked.has(idx))) continue;

          const flags = idx === xfer.mqttTotalChunks - 1 ? FLAG_LAST : 0;
          const pkt = encodeDataPacket(idx, flags, sliceBytes);
          xfer.inFlight.set(idx, {
            packet: pkt,
            sentAt: Date.now(),
            retries: 0
          });
          publishBinaryOnMqtt(xfer, pkt, 0);
          scheduleSenderRetransmit(xfer);
        }
      } catch (err) {
        failTransfer(xfer, 'Fehler beim Lesen der lokalen Datei für den Relay-Versand.', true);
      } finally {
        xfer.pumpingMqtt = false;
      }
    }

    function handleSenderMqttAck(xfer, nextChunk, receivedBytes, selective) {
      if (!xfer || xfer.aborted || xfer.lane !== 'mqtt-wss' || isTerminalState(xfer.state)) return;
      const next = Number(nextChunk);
      if (!Number.isFinite(next) || next < 0) return;

      if (!xfer.selectiveAcked) xfer.selectiveAcked = new Set();
      if (Array.isArray(selective)) {
        for (let i = 0; i < selective.length; i++) {
          const sIdx = Number(selective[i]);
          if (Number.isInteger(sIdx) && sIdx >= next) {
            xfer.selectiveAcked.add(sIdx);
            if (xfer.inFlight) xfer.inFlight.delete(sIdx);
          }
        }
      }

      if (next > xfer.ackBase) {
        for (let i = xfer.ackBase; i < next; i++) {
          if (xfer.inFlight) xfer.inFlight.delete(i);
          xfer.selectiveAcked.delete(i);
        }
        xfer.ackBase = next;
      }

      const ackedBytes = Number.isFinite(receivedBytes)
        ? receivedBytes
        : Math.min(xfer.totalBytes, xfer.ackBase * cfg.mqttChunkSize);
      updateTransferMetrics(xfer, ackedBytes);
      emitTransfer(xfer, true);

      scheduleSenderRetransmit(xfer);
      pumpSenderMqttWindow(xfer);
    }

    /* ---------- Emergency ntfy-only Small File Fallback (<= 512 KB) ---------- */
    async function startSenderNtfyFallback(xfer) {
      if (xfer.totalBytes > cfg.ntfyMaxBytes) {
        failTransfer(
          xfer,
          'Datei zu groß für den HTTPS-Notfallkanal (> 512 KB): Sowohl direktes WebRTC als auch alle MQTT-WSS-Relays werden durch das Netzwerk/die Firewall blockiert.',
          true
        );
        return;
      }
      xfer.lane = 'mqtt-wss';
      xfer.state = 'transferring';
      xfer.ntfyMode = true;
      xfer.ntfyTotalChunks = xfer.totalBytes === 0 ? 1 : Math.ceil(xfer.totalBytes / cfg.ntfyChunkSize);
      xfer.ackBase = 0;
      xfer.nextChunkToSend = 0;

      sendControl({
        type: 'xfer-lane',
        to: xfer.peerId,
        transferId: xfer.transferId,
        lane: 'mqtt-wss',
        ntfyMode: true,
        totalChunks: xfer.ntfyTotalChunks,
        chunkSize: cfg.ntfyChunkSize
      });
      emitTransfer(xfer, false);

      const sendNextNtfyChunk = async () => {
        if (closed || xfer.aborted || isTerminalState(xfer.state)) return;
        const idx = xfer.ackBase;
        if (idx >= xfer.ntfyTotalChunks) return;
        try {
          let b64 = '';
          if (xfer.totalBytes > 0) {
            const start = idx * cfg.ntfyChunkSize;
            const end = Math.min(xfer.totalBytes, start + cfg.ntfyChunkSize);
            const ab = await readBlobSliceBuffer(xfer.sourceBlob.slice(start, end));
            b64 = uint8ToBase64(new Uint8Array(ab));
          }
          if (closed || xfer.aborted || isTerminalState(xfer.state)) return;
          sendControl({
            type: 'xfer-ntfy-chunk',
            to: xfer.peerId,
            transferId: xfer.transferId,
            chunkIndex: idx,
            totalChunks: xfer.ntfyTotalChunks,
            dataB64: b64
          });
          xfer.ntfyTimer = setTimeout(sendNextNtfyChunk, Math.max(cfg.mqttRetransmitMs, cfg.ntfyPaceMs * 4));
        } catch (e) {
          failTransfer(xfer, 'Fehler beim Lesen der Datei für HTTPS-Fallback.', true);
        }
      };

      xfer._sendNextNtfyChunk = sendNextNtfyChunk;
      sendNextNtfyChunk();
    }

    function switchToMqttLane(xfer, _reason) {
      if (!xfer || xfer.aborted || isTerminalState(xfer.state)) return;
      if (xfer.lane === 'mqtt-wss' && xfer.mqttStarted) return;

      // Immediately close WebRTC so both lanes NEVER double-send
      closeWebRTC(xfer);

      const connectedMqtt = getConnectedMqttRelays();
      if (connectedMqtt.length === 0) {
        if (ntfyRelay && ntfyRelay.connected) {
          xfer.mqttStarted = true;
          startSenderNtfyFallback(xfer);
        } else {
          failTransfer(
            xfer,
            'Keine aktive Relay-Verbindung verfügbar (WebRTC und MQTT-WSS nicht erreichbar).',
            true
          );
        }
        return;
      }

      xfer.lane = 'mqtt-wss';
      xfer.mqttStarted = true;
      xfer.state = 'transferring';
      xfer.mqttTotalChunks = xfer.totalBytes === 0 ? 1 : Math.ceil(xfer.totalBytes / cfg.mqttChunkSize);
      xfer.ackBase = 0;
      xfer.nextChunkToSend = 0;
      xfer.inFlight = new Map();
      xfer.selectiveAcked = new Set();

      if (!xfer.binaryHandler) {
        xfer.binaryHandler = (_brokerId, rawPayload) => {
          const pkt = decodeBinaryPacket(rawPayload);
          if (pkt && pkt.packetType === PKT_ACK) {
            handleSenderMqttAck(xfer, pkt.nextChunk, pkt.receivedBytes, null);
          }
        };
        subscribeXferTopic(xfer.xferTopic, xfer.binaryHandler);
      }

      sendControl({
        type: 'xfer-lane',
        to: xfer.peerId,
        transferId: xfer.transferId,
        lane: 'mqtt-wss',
        totalChunks: xfer.mqttTotalChunks,
        chunkSize: cfg.mqttChunkSize
      });

      emitTransfer(xfer, false);
      pumpSenderMqttWindow(xfer);
    }

    /* ---------- Tier 1: Direct WebRTC RTCDataChannel ---------- */
    function waitForBufferedAmountLow(dc, xfer) {
      return new Promise((resolve) => {
        if (!dc || dc.readyState !== 'open' || (dc.bufferedAmount || 0) <= cfg.webrtcHighWater) {
          resolve();
          return;
        }
        let done = false;
        let pollTimer = null;
        const finish = () => {
          if (done) return;
          done = true;
          if (pollTimer) clearInterval(pollTimer);
          try { dc.removeEventListener('bufferedamountlow', onLow); } catch (e) {}
          try { dc.removeEventListener('close', finish); } catch (e) {}
          resolve();
        };
        const onLow = () => {
          if ((dc.bufferedAmount || 0) <= cfg.webrtcHighWater) finish();
        };
        try {
          dc.addEventListener('bufferedamountlow', onLow);
          dc.addEventListener('close', finish);
        } catch (e) {}
        pollTimer = setInterval(() => {
          if (
            xfer.aborted ||
            xfer.lane !== 'webrtc' ||
            dc.readyState !== 'open' ||
            (dc.bufferedAmount || 0) <= cfg.webrtcLowThreshold
          ) {
            finish();
          }
        }, 40);
      });
    }

    async function streamSenderWebRTC(xfer, dc) {
      try {
        if (xfer.totalBytes === 0) {
          dc.send(JSON.stringify({ type: 'dc-eof', totalBytes: 0 }));
          updateTransferMetrics(xfer, 0);
          emitTransfer(xfer, false);
          return;
        }

        let offset = 0;
        while (offset < xfer.totalBytes) {
          if (closed || xfer.aborted || xfer.lane !== 'webrtc' || isTerminalState(xfer.state)) return;
          if (dc.readyState !== 'open') {
            // Mid-transfer WebRTC drop -> fall back seamlessly to MQTT WSS
            switchToMqttLane(xfer, 'dc-closed-midstream');
            return;
          }

          if ((dc.bufferedAmount || 0) > cfg.webrtcHighWater) {
            await waitForBufferedAmountLow(dc, xfer);
            if (closed || xfer.aborted || xfer.lane !== 'webrtc' || isTerminalState(xfer.state)) return;
            if (dc.readyState !== 'open') {
              switchToMqttLane(xfer, 'dc-closed-backpressure');
              return;
            }
          }

          const end = Math.min(xfer.totalBytes, offset + cfg.webrtcChunkSize);
          const ab = await readBlobSliceBuffer(xfer.sourceBlob.slice(offset, end));
          if (closed || xfer.aborted || xfer.lane !== 'webrtc' || isTerminalState(xfer.state)) return;
          if (dc.readyState !== 'open') {
            switchToMqttLane(xfer, 'dc-closed-read');
            return;
          }

          dc.send(ab);
          offset = end;

          const effectiveDelivered = Math.max(
            xfer.receiverAckedBytes || 0,
            Math.min(xfer.totalBytes, offset - (dc.bufferedAmount || 0))
          );
          updateTransferMetrics(xfer, effectiveDelivered);
          emitTransfer(xfer, true);
        }

        if (dc.readyState === 'open') {
          dc.send(JSON.stringify({ type: 'dc-eof', totalBytes: xfer.totalBytes }));
        }
      } catch (err) {
        if (!xfer.aborted && !isTerminalState(xfer.state)) {
          switchToMqttLane(xfer, 'webrtc-send-error');
        }
      }
    }

    async function flushPendingIceCandidates(xfer) {
      if (!xfer.pc || !xfer.pc.remoteDescription || !xfer.pendingCandidates) return;
      const list = xfer.pendingCandidates.splice(0, xfer.pendingCandidates.length);
      for (let i = 0; i < list.length; i++) {
        try {
          await xfer.pc.addIceCandidate(list[i]);
        } catch (e) {}
      }
    }

    async function startSenderWebRTC(xfer) {
      xfer.pendingCandidates = [];
      xfer.webrtcTimer = setTimeout(() => {
        xfer.webrtcTimer = null;
        if (!closed && !xfer.aborted && xfer.lane === 'negotiating' && !isTerminalState(xfer.state)) {
          switchToMqttLane(xfer, 'webrtc-timeout');
        }
      }, cfg.webrtcFallbackMs);

      let pc;
      try {
        pc = new global.RTCPeerConnection({ iceServers: STUN_SERVERS });
      } catch (e) {
        switchToMqttLane(xfer, 'rtc-ctor-error');
        return;
      }
      xfer.pc = pc;

      pc.onicecandidate = (ev) => {
        if (!ev || !ev.candidate || xfer.aborted || xfer.lane === 'mqtt-wss') return;
        const cand = typeof ev.candidate.toJSON === 'function' ? ev.candidate.toJSON() : ev.candidate;
        sendControl({
          type: 'rtc-ice',
          to: xfer.peerId,
          transferId: xfer.transferId,
          candidate: cand
        });
      };

      const checkPcFailure = () => {
        if (xfer.aborted || isTerminalState(xfer.state) || xfer.lane === 'mqtt-wss') return;
        const ice = pc.iceConnectionState;
        const conn = pc.connectionState;
        if (ice === 'failed' || conn === 'failed') {
          switchToMqttLane(xfer, 'rtc-ice-failed');
        }
      };
      pc.oniceconnectionstatechange = checkPcFailure;
      pc.onconnectionstatechange = checkPcFailure;

      let dc;
      try {
        dc = pc.createDataChannel('filedrop', { ordered: true });
        dc.binaryType = 'arraybuffer';
        try { dc.bufferedAmountLowThreshold = cfg.webrtcLowThreshold; } catch (e) {}
      } catch (e) {
        switchToMqttLane(xfer, 'dc-create-error');
        return;
      }
      xfer.dc = dc;

      dc.onopen = () => {
        if (closed || xfer.aborted || xfer.lane !== 'negotiating' || isTerminalState(xfer.state)) {
          closeWebRTC(xfer);
          return;
        }
        if (xfer.webrtcTimer) {
          clearTimeout(xfer.webrtcTimer);
          xfer.webrtcTimer = null;
        }
        xfer.lane = 'webrtc';
        xfer.state = 'transferring';
        sendControl({
          type: 'xfer-lane',
          to: xfer.peerId,
          transferId: xfer.transferId,
          lane: 'webrtc'
        });
        emitTransfer(xfer, false);
        streamSenderWebRTC(xfer, dc);
      };

      dc.onmessage = (ev) => {
        if (typeof ev.data !== 'string') return;
        let ctrl;
        try { ctrl = JSON.parse(ev.data); } catch (e) { return; }
        if (!ctrl) return;
        if (ctrl.type === 'dc-progress' && Number.isFinite(ctrl.receivedBytes)) {
          xfer.receiverAckedBytes = Math.max(xfer.receiverAckedBytes || 0, ctrl.receivedBytes);
          updateTransferMetrics(xfer, xfer.receiverAckedBytes);
          emitTransfer(xfer, true);
        } else if (ctrl.type === 'dc-done') {
          xfer.receiverAckedBytes = xfer.totalBytes;
          updateTransferMetrics(xfer, xfer.totalBytes);
          if (xfer.state !== 'completed') {
            if (xfer.sha256) xfer.state = 'verifying';
            emitTransfer(xfer, false);
          }
        }
      };

      dc.onerror = () => {
        if (xfer.lane === 'negotiating') switchToMqttLane(xfer, 'dc-error');
      };

      try {
        const offerDesc = await pc.createOffer();
        if (xfer.aborted || xfer.lane !== 'negotiating') return;
        await pc.setLocalDescription(offerDesc);
        if (xfer.aborted || xfer.lane !== 'negotiating') return;
        const local = pc.localDescription || offerDesc;
        sendControl({
          type: 'rtc-offer',
          to: xfer.peerId,
          transferId: xfer.transferId,
          sdp: { type: local.type, sdp: local.sdp }
        });
      } catch (e) {
        switchToMqttLane(xfer, 'rtc-offer-error');
      }
    }

    function attachReceiverDataChannel(xfer, dc) {
      xfer.dc = dc;
      try { dc.binaryType = 'arraybuffer'; } catch (e) {}

      const onOpen = () => {
        if (closed || xfer.aborted || xfer.lane === 'mqtt-wss' || isTerminalState(xfer.state)) {
          try { dc.close(); } catch (e) {}
          return;
        }
        if (xfer.connectWatchdog) { clearTimeout(xfer.connectWatchdog); xfer.connectWatchdog = null; }
        if (xfer.receiverFallbackTimer) { clearTimeout(xfer.receiverFallbackTimer); xfer.receiverFallbackTimer = null; }
        xfer.lane = 'webrtc';
        xfer.state = 'transferring';
        xfer.rtcChunks = [];
        xfer.receivedBytes = 0;
        xfer.lastProgressAckBytes = 0;
        emitTransfer(xfer, false);
      };

      dc.onopen = onOpen;
      if (dc.readyState === 'open') onOpen();

      dc.onmessage = async (ev) => {
        if (closed || xfer.aborted || xfer.lane === 'mqtt-wss' || xfer.finalizing || isTerminalState(xfer.state)) return;

        if (typeof ev.data === 'string') {
          let ctrl;
          try { ctrl = JSON.parse(ev.data); } catch (e) { return; }
          if (ctrl && ctrl.type === 'dc-eof' && (xfer.receivedBytes || 0) >= xfer.totalBytes) {
            finalizeReceivedTransfer(xfer, xfer.rtcChunks || []);
          }
          return;
        }

        let u8;
        if (ev.data instanceof ArrayBuffer) {
          u8 = new Uint8Array(ev.data);
        } else if (ArrayBuffer.isView(ev.data)) {
          u8 = new Uint8Array(ev.data.buffer, ev.data.byteOffset, ev.data.byteLength).slice();
        } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
          const ab = await readBlobSliceBuffer(ev.data);
          u8 = new Uint8Array(ab);
        } else {
          return;
        }

        if (!xfer.rtcChunks) xfer.rtcChunks = [];
        xfer.rtcChunks.push(u8);
        xfer.receivedBytes = (xfer.receivedBytes || 0) + u8.byteLength;
        updateTransferMetrics(xfer, xfer.receivedBytes);

        if (xfer.receivedBytes - (xfer.lastProgressAckBytes || 0) >= 262144) {
          xfer.lastProgressAckBytes = xfer.receivedBytes;
          if (dc.readyState === 'open') {
            try { dc.send(JSON.stringify({ type: 'dc-progress', receivedBytes: xfer.receivedBytes })); } catch (e) {}
          }
        }

        if (xfer.receivedBytes >= xfer.totalBytes) {
          finalizeReceivedTransfer(xfer, xfer.rtcChunks);
        } else {
          emitTransfer(xfer, true);
        }
      };
    }

    async function handleReceiverRtcOffer(xfer, sdp) {
      if (!xfer || xfer.aborted || xfer.lane === 'mqtt-wss' || isTerminalState(xfer.state)) return;
      if (myForceRelay || !hasWebRTCSupport()) {
        sendControl({
          type: 'xfer-force-relay',
          to: xfer.peerId,
          transferId: xfer.transferId
        });
        return;
      }

      let pc;
      try {
        pc = new global.RTCPeerConnection({ iceServers: STUN_SERVERS });
      } catch (e) {
        sendControl({ type: 'xfer-force-relay', to: xfer.peerId, transferId: xfer.transferId });
        return;
      }
      xfer.pc = pc;
      if (!xfer.pendingCandidates) xfer.pendingCandidates = [];

      pc.onicecandidate = (ev) => {
        if (!ev || !ev.candidate || xfer.aborted || xfer.lane === 'mqtt-wss') return;
        const cand = typeof ev.candidate.toJSON === 'function' ? ev.candidate.toJSON() : ev.candidate;
        sendControl({
          type: 'rtc-ice',
          to: xfer.peerId,
          transferId: xfer.transferId,
          candidate: cand
        });
      };

      pc.ondatachannel = (ev) => {
        if (ev && ev.channel) attachReceiverDataChannel(xfer, ev.channel);
      };

      try {
        await pc.setRemoteDescription(sdp);
        await flushPendingIceCandidates(xfer);
        const answer = await pc.createAnswer();
        if (xfer.aborted || xfer.lane === 'mqtt-wss') return;
        await pc.setLocalDescription(answer);
        const local = pc.localDescription || answer;
        sendControl({
          type: 'rtc-answer',
          to: xfer.peerId,
          transferId: xfer.transferId,
          sdp: { type: local.type, sdp: local.sdp }
        });
      } catch (e) {
        sendControl({ type: 'xfer-force-relay', to: xfer.peerId, transferId: xfer.transferId });
      }
    }

    /* ---------- Control Message Dispatcher ---------- */
    function handleControlMessage(msg, relayId) {
      if (closed || !msg || typeof msg !== 'object' || msg.v !== 1) return;
      if (typeof msg.id !== 'string' || typeof msg.from !== 'string' || typeof msg.type !== 'string') return;
      if (msg.from === myPeerId) return;

      // Always record sighting BEFORE dedup early-return so multi-broker overlap is known accurately
      recordPeerSighting(msg.from, relayId);

      if (msg.to && msg.to !== myPeerId) return;
      if (!rememberMsgId(msg.id)) return;

      switch (msg.type) {
        case 'peer-hello': {
          const { changed } = upsertPeer(msg.from, msg.name, msg.joinedAt, relayId);
          if (changed) emitPeers();
          sendWelcome(msg.from);
          break;
        }

        case 'peer-welcome': {
          const { changed } = upsertPeer(msg.from, msg.name, msg.joinedAt, relayId);
          if (changed) emitPeers();
          if (Array.isArray(msg.offers) && msg.offers.length > 0) {
            let anyOfferChanged = false;
            const newlyArrived = [];
            for (let i = 0; i < msg.offers.length; i++) {
              const res = ingestRemoteOffer(msg.offers[i]);
              if (res) {
                anyOfferChanged = true;
                if (typeof res === 'object') newlyArrived.push(res);
              }
            }
            if (anyOfferChanged) emitOffers();
            for (let i = 0; i < newlyArrived.length; i++) {
              safeCall(onIncomingOffer, toOfferView(newlyArrived[i], false));
            }
          }
          break;
        }

        case 'peer-ping': {
          const { isNew, changed } = upsertPeer(msg.from, msg.name, msg.joinedAt, relayId);
          if (changed) emitPeers();
          if (isNew) {
            // Heal mesh automatically if we missed their initial hello
            sendWelcome(msg.from);
            sendControl({
              type: 'peer-hello',
              to: msg.from,
              name: myName,
              joinedAt: myJoinedAt
            });
          }
          break;
        }

        case 'peer-update': {
          const { changed } = upsertPeer(msg.from, msg.name, msg.joinedAt, relayId);
          if (changed) {
            emitPeers();
            emitOffers();
          }
          break;
        }

        case 'peer-leave': {
          removePeerAndCleanup(msg.from, 'Teilnehmer hat den Raum verlassen.');
          break;
        }

        case 'offer-add': {
          const { changed } = upsertPeer(msg.from, msg.offer && msg.offer.senderName, null, relayId);
          if (changed) emitPeers();
          const res = ingestRemoteOffer(msg.offer);
          if (res) {
            emitOffers();
            if (typeof res === 'object') {
              safeCall(onIncomingOffer, toOfferView(res, false));
            }
          }
          break;
        }

        case 'offer-revoke': {
          if (msg.offerId && remoteOffers.has(msg.offerId)) {
            const off = remoteOffers.get(msg.offerId);
            if (off && off.senderId === msg.from) {
              remoteOffers.delete(msg.offerId);
              emitOffers();
            }
          }
          break;
        }

        case 'offer-decline': {
          const myEntry = msg.offerId ? myOffers.get(msg.offerId) : null;
          if (myEntry) {
            const declinerName = getPeerName(msg.from, msg.peerName);
            if (!myEntry.meta.declinedBy.includes(msg.from)) {
              myEntry.meta.declinedBy.push(msg.from);
              emitOffers();
            }
            const declXfer = {
              transferId: msg.transferId || ('decl_' + uid(10)),
              offerId: msg.offerId,
              direction: 'send',
              peerId: msg.from,
              peerName: declinerName,
              fileName: myEntry.meta.name,
              fileSize: myEntry.meta.size,
              mime: myEntry.meta.mime,
              isArchive: myEntry.meta.isArchive,
              fileCount: myEntry.meta.fileCount,
              state: 'declined',
              lane: 'negotiating',
              bytesTransferred: 0,
              totalBytes: myEntry.meta.size,
              speedBps: 0,
              etaSec: null,
              sha256Verified: false,
              blob: null,
              error: 'Abgelehnt von ' + declinerName
            };
            transfers.set(declXfer.transferId, declXfer);
            emitTransfer(declXfer, false);
          }
          break;
        }

        case 'xfer-accept': {
          const myEntry = msg.offerId ? myOffers.get(msg.offerId) : null;
          if (!msg.transferId || !myEntry) {
            if (msg.transferId) {
              sendControl({
                type: 'xfer-error',
                to: msg.from,
                transferId: msg.transferId,
                error: 'Das Datei-Angebot ist nicht mehr verfügbar.'
              });
            }
            break;
          }
          if (transfers.has(msg.transferId)) break;

          const decIdx = myEntry.meta.declinedBy.indexOf(msg.from);
          if (decIdx !== -1) {
            myEntry.meta.declinedBy.splice(decIdx, 1);
            emitOffers();
          }

          const useRelayOnly = Boolean(myForceRelay || msg.forceRelay || !hasWebRTCSupport());
          const xferTopic = XFER_TOPIC_PREFIX + code + '-' + msg.transferId;
          const xfer = {
            transferId: msg.transferId,
            offerId: msg.offerId,
            direction: 'send',
            peerId: msg.from,
            peerName: getPeerName(msg.from, msg.receiverName),
            fileName: myEntry.meta.name,
            fileSize: myEntry.meta.size,
            mime: myEntry.meta.mime,
            isArchive: myEntry.meta.isArchive,
            fileCount: myEntry.meta.fileCount,
            sha256: myEntry.meta.sha256,
            sourceBlob: myEntry.blob,
            xferTopic,
            state: 'connecting',
            lane: useRelayOnly ? 'mqtt-wss' : 'negotiating',
            bytesTransferred: 0,
            totalBytes: myEntry.meta.size,
            speedBps: 0,
            etaSec: null,
            sha256Verified: false,
            blob: null,
            error: null
          };
          transfers.set(xfer.transferId, xfer);
          emitTransfer(xfer, false);

          if (useRelayOnly) {
            switchToMqttLane(xfer, 'force-relay');
          } else {
            startSenderWebRTC(xfer);
          }
          break;
        }

        case 'xfer-force-relay': {
          const xfer = transfers.get(msg.transferId);
          if (xfer && xfer.direction === 'send' && xfer.peerId === msg.from && !isTerminalState(xfer.state)) {
            switchToMqttLane(xfer, 'receiver-force-relay');
          }
          break;
        }

        case 'rtc-offer': {
          const xfer = transfers.get(msg.transferId);
          if (xfer && xfer.direction === 'receive' && xfer.peerId === msg.from && msg.sdp) {
            handleReceiverRtcOffer(xfer, msg.sdp);
          }
          break;
        }

        case 'rtc-answer': {
          const xfer = transfers.get(msg.transferId);
          if (xfer && xfer.direction === 'send' && xfer.peerId === msg.from && xfer.pc && msg.sdp && xfer.lane === 'negotiating') {
            xfer.pc.setRemoteDescription(msg.sdp)
              .then(() => flushPendingIceCandidates(xfer))
              .catch(() => switchToMqttLane(xfer, 'rtc-answer-error'));
          }
          break;
        }

        case 'rtc-ice': {
          const xfer = transfers.get(msg.transferId);
          if (xfer && xfer.peerId === msg.from && msg.candidate && xfer.lane !== 'mqtt-wss') {
            if (xfer.pc && xfer.pc.remoteDescription) {
              xfer.pc.addIceCandidate(msg.candidate).catch(() => {});
            } else {
              if (!xfer.pendingCandidates) xfer.pendingCandidates = [];
              xfer.pendingCandidates.push(msg.candidate);
            }
          }
          break;
        }

        case 'xfer-lane': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.direction !== 'receive' || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          if (xfer.connectWatchdog) { clearTimeout(xfer.connectWatchdog); xfer.connectWatchdog = null; }
          if (xfer.receiverFallbackTimer) { clearTimeout(xfer.receiverFallbackTimer); xfer.receiverFallbackTimer = null; }

          if (msg.lane === 'mqtt-wss') {
            closeWebRTC(xfer);
            xfer.lane = 'mqtt-wss';
            xfer.ntfyMode = Boolean(msg.ntfyMode);
            if (xfer.ntfyMode) {
              xfer.ntfyTotalChunks = Number(msg.totalChunks) || 1;
              xfer.orderedChunks = new Array(xfer.ntfyTotalChunks);
              xfer.expectedChunk = 0;
              xfer.receivedBytes = 0;
            } else if (!xfer.orderedChunks) {
              initReceiverMqttBuffer(xfer);
            }
            if (xfer.state === 'connecting') xfer.state = 'transferring';
            emitTransfer(xfer, false);
          } else if (msg.lane === 'webrtc' && xfer.lane !== 'mqtt-wss') {
            xfer.lane = 'webrtc';
            if (xfer.state === 'connecting') xfer.state = 'transferring';
            emitTransfer(xfer, false);
          }
          break;
        }

        case 'xfer-ntfy-chunk': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.direction !== 'receive' || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          if (!xfer.ntfyMode) {
            closeWebRTC(xfer);
            xfer.lane = 'mqtt-wss';
            xfer.ntfyMode = true;
            xfer.ntfyTotalChunks = Number(msg.totalChunks) || 1;
            xfer.orderedChunks = new Array(xfer.ntfyTotalChunks);
            xfer.expectedChunk = 0;
            xfer.receivedBytes = 0;
          }
          if (xfer.state === 'connecting') xfer.state = 'transferring';
          const idx = Number(msg.chunkIndex);
          if (!Number.isInteger(idx) || idx < 0 || idx >= xfer.ntfyTotalChunks) break;
          if (!xfer.orderedChunks[idx]) {
            const bytes = msg.dataB64 ? base64ToUint8(msg.dataB64) : new Uint8Array(0);
            xfer.orderedChunks[idx] = bytes;
            xfer.receivedBytes += bytes.byteLength;
            while (xfer.expectedChunk < xfer.ntfyTotalChunks && xfer.orderedChunks[xfer.expectedChunk]) {
              xfer.expectedChunk++;
            }
            updateTransferMetrics(xfer, xfer.receivedBytes);
          }
          sendControl({
            type: 'xfer-ack',
            to: xfer.peerId,
            transferId: xfer.transferId,
            nextChunk: xfer.expectedChunk,
            receivedBytes: xfer.receivedBytes
          });
          if (xfer.expectedChunk >= xfer.ntfyTotalChunks && xfer.receivedBytes === xfer.totalBytes) {
            finalizeReceivedTransfer(xfer, xfer.totalBytes === 0 ? [] : xfer.orderedChunks);
          } else {
            emitTransfer(xfer, true);
          }
          break;
        }

        case 'xfer-ack': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.direction !== 'send' || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          if (xfer.ntfyMode) {
            const next = Number(msg.nextChunk);
            if (Number.isFinite(next) && next > xfer.ackBase) {
              xfer.ackBase = next;
              if (xfer.ntfyTimer) { clearTimeout(xfer.ntfyTimer); xfer.ntfyTimer = null; }
              updateTransferMetrics(xfer, Number(msg.receivedBytes) || 0);
              emitTransfer(xfer, true);
              if (xfer.ackBase < xfer.ntfyTotalChunks && xfer._sendNextNtfyChunk) {
                setTimeout(xfer._sendNextNtfyChunk, cfg.ntfyPaceMs);
              }
            }
          } else {
            handleSenderMqttAck(xfer, msg.nextChunk, msg.receivedBytes, msg.selective);
          }
          break;
        }

        case 'xfer-done': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.direction !== 'send' || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          if (xfer.retransmitTimer) { clearTimeout(xfer.retransmitTimer); xfer.retransmitTimer = null; }
          if (xfer.ntfyTimer) { clearTimeout(xfer.ntfyTimer); xfer.ntfyTimer = null; }
          if (xfer.inFlight) xfer.inFlight.clear();
          updateTransferMetrics(xfer, xfer.totalBytes);
          xfer.bytesTransferred = xfer.totalBytes;
          xfer.etaSec = 0;
          if (xfer.sha256) xfer.state = 'verifying';
          emitTransfer(xfer, false);
          break;
        }

        case 'xfer-complete': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.direction !== 'send' || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          updateTransferMetrics(xfer, xfer.totalBytes);
          xfer.bytesTransferred = xfer.totalBytes;
          xfer.etaSec = 0;
          xfer.sha256Verified = Boolean(msg.sha256Verified);
          xfer.state = 'completed';
          cleanupTransferResources(xfer);
          emitTransfer(xfer, false);
          break;
        }

        case 'xfer-cancel': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          xfer.aborted = true;
          xfer.state = 'cancelled';
          xfer.error = 'Vom Gegenüber abgebrochen.';
          cleanupTransferResources(xfer);
          emitTransfer(xfer, false);
          break;
        }

        case 'xfer-error': {
          const xfer = transfers.get(msg.transferId);
          if (!xfer || xfer.peerId !== msg.from || isTerminalState(xfer.state)) break;
          failTransfer(xfer, String(msg.error || 'Übertragungsfehler beim Gegenüber.'), false);
          break;
        }

        default:
          break;
      }
    }

    /* ---------- Relay Connection Startup (MQTT WSS + ntfy.sh 3.5s Fallback) ---------- */
    function startNtfyFallback() {
      if (closed || ntfyRelay) return;
      if (getConnectedMqttRelays().length > 0) return;
      if (typeof global.EventSource === 'undefined' || typeof global.fetch !== 'function') return;

      let es = null;
      let reconnectTimer = null;
      let lastEventId = '';
      let dead = false;

      const relay = {
        id: 'ntfy',
        connected: false,
        send(payloadStr, useKeepalive) {
          if (dead) return false;
          try {
            global.fetch(NTFY_BASE + '/' + encodeURIComponent(roomTopic), {
              method: 'POST',
              body: payloadStr,
              keepalive: Boolean(useKeepalive)
            }).catch(() => {});
            return true;
          } catch (e) {
            return false;
          }
        },
        close() {
          dead = true;
          relay.connected = false;
          if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
          if (es) {
            try { es.close(); } catch (e) {}
            es = null;
          }
        }
      };
      ntfyRelay = relay;

      const openSse = () => {
        if (closed || dead) return;
        let url = NTFY_BASE + '/' + encodeURIComponent(roomTopic) + '/sse';
        if (lastEventId) url += '?since=' + encodeURIComponent(lastEventId);
        try {
          es = new global.EventSource(url);
        } catch (e) {
          return;
        }

        es.onopen = () => {
          if (closed || dead) return;
          relay.connected = true;
          if (connectErrorTimer) { clearTimeout(connectErrorTimer); connectErrorTimer = null; }
          emitStatus();
          emitPeers();
          sendHello('ntfy');
        };

        es.onmessage = (ev) => {
          if (closed || dead || !ev || !ev.data) return;
          let wrapper;
          try { wrapper = JSON.parse(ev.data); } catch (e) { return; }
          if (!wrapper || wrapper.event !== 'message' || typeof wrapper.message !== 'string') return;
          if (wrapper.id) lastEventId = wrapper.id;
          let parsed;
          try { parsed = JSON.parse(wrapper.message); } catch (e) { return; }
          handleControlMessage(parsed, 'ntfy');
        };

        es.onerror = () => {
          if (closed || dead) return;
          relay.connected = false;
          emitStatus();
          try { if (es) es.close(); } catch (e) {}
          es = null;
          reconnectTimer = setTimeout(openSse, 3000);
        };
      };

      openSse();
    }

    function startMqttBrokers() {
      if (typeof global.mqtt === 'undefined' || typeof global.mqtt.connect !== 'function') {
        return false;
      }

      MQTT_BROKERS.forEach((broker) => {
        let client;
        try {
          client = global.mqtt.connect(broker.url, {
            clientId: 'gtfd_' + uid(12),
            clean: true,
            protocolVersion: 4,
            keepalive: 30,
            reconnectPeriod: 2500,
            connectTimeout: 6000
          });
        } catch (e) {
          return;
        }

        const relay = {
          id: broker.id,
          url: broker.url,
          client,
          connected: false,
          subscribed: false
        };
        mqttRelays.set(broker.id, relay);

        client.on('connect', () => {
          if (closed) return;
          relay.connected = true;

          // Subscribe to control room topic
          client.subscribe(roomTopic, { qos: 0 }, (err) => {
            if (err || closed) return;
            relay.subscribed = true;
            if (ntfyFallbackTimer) {
              clearTimeout(ntfyFallbackTimer);
              ntfyFallbackTimer = null;
            }
            if (connectErrorTimer) {
              clearTimeout(connectErrorTimer);
              connectErrorTimer = null;
            }
            emitStatus();
            emitPeers();
            sendHello(broker.id);
          });

          // Subscribe to any currently active binary transfer topics
          xferTopicHandlers.forEach((_handlers, topic) => {
            try { client.subscribe(topic, { qos: 0 }); } catch (e) {}
          });
        });

        client.on('message', (topic, payload) => {
          if (closed) return;
          if (topic === roomTopic) {
            let parsed;
            try { parsed = JSON.parse(toUtf8String(payload)); } catch (e) { return; }
            handleControlMessage(parsed, broker.id);
            return;
          }
          const handlers = xferTopicHandlers.get(topic);
          if (handlers && handlers.size > 0) {
            handlers.forEach((fn) => {
              try { fn(broker.id, payload); } catch (e) {}
            });
          }
        });

        const handleDisconnect = () => {
          if (closed) return;
          const wasReady = relay.connected || relay.subscribed;
          relay.connected = false;
          relay.subscribed = false;
          if (wasReady) emitStatus();
        };

        client.on('close', handleDisconnect);
        client.on('offline', handleDisconnect);
        client.on('error', () => {});
      });

      return mqttRelays.size > 0;
    }

    /* ---------- Page Unload Hook ---------- */
    function handlePageUnload() {
      if (closed) return;
      sendControl({ type: 'peer-leave' }, { keepalive: true });
    }

    if (typeof global.addEventListener === 'function') {
      global.addEventListener('pagehide', handlePageUnload);
      global.addEventListener('beforeunload', handlePageUnload);
    }

    /* ---------- Public Client Methods ---------- */
    function setName(newName) {
      if (closed) return;
      const clean = sanitizeName(newName, 'Gast');
      if (clean === myName) return;
      myName = clean;
      myOffers.forEach((entry) => {
        entry.meta.senderName = myName;
      });
      emitPeers();
      emitOffers();
      sendControl({
        type: 'peer-update',
        name: myName,
        joinedAt: myJoinedAt
      });
    }

    function setForceRelay(flag) {
      myForceRelay = Boolean(flag);
      if (!myForceRelay || closed) return;
      // If any active transfer is still negotiating WebRTC, immediately switch to MQTT WSS relay
      transfers.forEach((xfer) => {
        if (xfer.lane === 'negotiating' && !isTerminalState(xfer.state)) {
          if (xfer.direction === 'send') {
            switchToMqttLane(xfer, 'user-force-relay');
          } else {
            sendControl({
              type: 'xfer-force-relay',
              to: xfer.peerId,
              transferId: xfer.transferId
            });
          }
        }
      });
    }

    function publishOffer(payload, targetPeerId, targetName) {
      if (closed) return null;
      if (!payload || !payload.blob) {
        throw new Error('Ungültiges Datei-Paket für publishOffer.');
      }
      const offerId = 'off_' + uid(12);
      const tPeer = (typeof targetPeerId === 'string' && targetPeerId.trim()) ? targetPeerId.trim() : 'all';
      const tName = tPeer === 'all'
        ? (targetName || 'Alle im Raum')
        : sanitizeName(targetName, getPeerName(tPeer, 'Teilnehmer'));

      const meta = {
        offerId,
        senderId: myPeerId,
        senderName: myName,
        targetPeerId: tPeer,
        targetName: tName,
        name: String(payload.name || 'Datei'),
        size: Number.isFinite(payload.size) ? payload.size : (payload.blob.size || 0),
        mime: String(payload.mime || payload.blob.type || 'application/octet-stream'),
        isArchive: Boolean(payload.isArchive),
        fileCount: Math.max(1, Number(payload.fileCount) || 1),
        summary: String(payload.summary || (payload.isArchive ? 'Archiv' : '1 Datei')),
        sha256: typeof payload.sha256 === 'string' ? payload.sha256.toLowerCase() : '',
        createdAt: Date.now(),
        declinedBy: []
      };

      myOffers.set(offerId, { blob: payload.blob, meta });
      emitOffers();

      sendControl({
        type: 'offer-add',
        to: tPeer === 'all' ? null : tPeer,
        offer: serializeOfferForWire(meta)
      });

      return offerId;
    }

    function revokeOffer(offerId) {
      if (closed || !offerId || !myOffers.has(offerId)) return;
      const entry = myOffers.get(offerId);
      myOffers.delete(offerId);

      // Cancel any still-running outgoing transfers for this revoked offer
      transfers.forEach((xfer) => {
        if (xfer.offerId === offerId && xfer.direction === 'send' && !isTerminalState(xfer.state)) {
          cancelTransfer(xfer.transferId);
        }
      });

      emitOffers();
      sendControl({
        type: 'offer-revoke',
        to: entry.meta.targetPeerId === 'all' ? null : entry.meta.targetPeerId,
        offerId
      });
    }

    function acceptOffer(offerId) {
      if (closed || !offerId) return null;
      const offer = remoteOffers.get(offerId);
      if (!offer) return null;

      // Clear local decline state if user decides to accept after previously declining
      if (declinedRemoteOfferIds.delete(offerId)) {
        const dIdx = Array.isArray(offer.declinedBy) ? offer.declinedBy.indexOf(myPeerId) : -1;
        if (dIdx !== -1) offer.declinedBy.splice(dIdx, 1);
        emitOffers();
      }

      // Prevent accidental duplicate active receive transfer on rapid double-click
      let existingActiveId = null;
      transfers.forEach((xf) => {
        if (xf.offerId === offerId && xf.direction === 'receive' && !isTerminalState(xf.state)) {
          existingActiveId = xf.transferId;
        }
      });
      if (existingActiveId) return existingActiveId;

      const transferId = 'xf_' + uid(12);
      const useRelayOnly = Boolean(myForceRelay || !hasWebRTCSupport());
      const xferTopic = XFER_TOPIC_PREFIX + code + '-' + transferId;

      const xfer = {
        transferId,
        offerId,
        direction: 'receive',
        peerId: offer.senderId,
        peerName: getPeerName(offer.senderId, offer.senderName),
        fileName: offer.name,
        fileSize: offer.size,
        mime: offer.mime || 'application/octet-stream',
        isArchive: Boolean(offer.isArchive),
        fileCount: offer.fileCount || 1,
        sha256: offer.sha256 || '',
        xferTopic,
        state: 'connecting',
        lane: useRelayOnly ? 'mqtt-wss' : 'negotiating',
        bytesTransferred: 0,
        totalBytes: offer.size,
        speedBps: 0,
        etaSec: null,
        sha256Verified: false,
        blob: null,
        error: null
      };

      // Subscribe binary transfer topic immediately so zero early relay packets are missed
      xfer.binaryHandler = (_brokerId, rawPayload) => {
        const pkt = decodeBinaryPacket(rawPayload);
        if (pkt && pkt.packetType === PKT_DATA) {
          handleReceiverBinaryChunk(xfer, pkt);
        }
      };
      subscribeXferTopic(xferTopic, xfer.binaryHandler);

      if (useRelayOnly) {
        initReceiverMqttBuffer(xfer);
      } else {
        // Safety fallback request from receiver if WebRTC still hasn't opened shortly after sender's 3.5s window
        xfer.receiverFallbackTimer = setTimeout(() => {
          xfer.receiverFallbackTimer = null;
          if (!closed && !xfer.aborted && xfer.lane === 'negotiating' && !isTerminalState(xfer.state)) {
            sendControl({
              type: 'xfer-force-relay',
              to: xfer.peerId,
              transferId: xfer.transferId
            });
          }
        }, cfg.webrtcFallbackMs + 600);
      }

      xfer.connectWatchdog = setTimeout(() => {
        xfer.connectWatchdog = null;
        if (!closed && !xfer.aborted && xfer.state === 'connecting' && (xfer.bytesTransferred || 0) === 0) {
          failTransfer(xfer, 'Zeitüberschreitung beim Verbindungsaufbau mit dem Sender.', false);
        }
      }, 20000);

      transfers.set(transferId, xfer);
      emitTransfer(xfer, false);

      sendControl({
        type: 'xfer-accept',
        to: offer.senderId,
        transferId,
        offerId,
        receiverName: myName,
        forceRelay: useRelayOnly
      });

      return transferId;
    }

    function declineOffer(offerId) {
      if (closed || !offerId) return;
      const offer = remoteOffers.get(offerId);
      if (!offer || declinedRemoteOfferIds.has(offerId)) return;

      declinedRemoteOfferIds.add(offerId);
      if (!Array.isArray(offer.declinedBy)) offer.declinedBy = [];
      if (!offer.declinedBy.includes(myPeerId)) offer.declinedBy.push(myPeerId);
      emitOffers();

      const declTransferId = 'decl_' + uid(10);
      const declXfer = {
        transferId: declTransferId,
        offerId,
        direction: 'receive',
        peerId: offer.senderId,
        peerName: getPeerName(offer.senderId, offer.senderName),
        fileName: offer.name,
        fileSize: offer.size,
        mime: offer.mime,
        isArchive: offer.isArchive,
        fileCount: offer.fileCount,
        state: 'declined',
        lane: 'negotiating',
        bytesTransferred: 0,
        totalBytes: offer.size,
        speedBps: 0,
        etaSec: null,
        sha256Verified: false,
        blob: null,
        error: 'Angebot abgelehnt.'
      };
      transfers.set(declTransferId, declXfer);
      emitTransfer(declXfer, false);

      sendControl({
        type: 'offer-decline',
        to: offer.senderId,
        offerId,
        transferId: declTransferId,
        peerName: myName
      });
    }

    function cancelTransfer(transferId) {
      if (closed || !transferId) return;
      const xfer = transfers.get(transferId);
      if (!xfer || isTerminalState(xfer.state)) return;

      xfer.aborted = true;
      xfer.state = 'cancelled';
      xfer.error = 'Abgebrochen.';
      cleanupTransferResources(xfer);

      sendControl({
        type: 'xfer-cancel',
        to: xfer.peerId,
        transferId
      });

      emitTransfer(xfer, false);
    }

    function leave() {
      if (closed) return;
      // Cancel active transfers and notify peers before closing relays
      transfers.forEach((xfer) => {
        if (!isTerminalState(xfer.state)) {
          xfer.aborted = true;
          xfer.state = 'cancelled';
          xfer.error = 'Raum verlassen.';
          cleanupTransferResources(xfer);
          sendControl({
            type: 'xfer-cancel',
            to: xfer.peerId,
            transferId: xfer.transferId
          });
        }
      });

      sendControl({ type: 'peer-leave' }, { keepalive: true });
      closed = true;

      if (typeof global.removeEventListener === 'function') {
        global.removeEventListener('pagehide', handlePageUnload);
        global.removeEventListener('beforeunload', handlePageUnload);
      }

      if (ntfyFallbackTimer) { clearTimeout(ntfyFallbackTimer); ntfyFallbackTimer = null; }
      if (connectErrorTimer) { clearTimeout(connectErrorTimer); connectErrorTimer = null; }
      if (pingInterval) { clearInterval(pingInterval); pingInterval = null; }
      if (sweepInterval) { clearInterval(sweepInterval); sweepInterval = null; }

      if (announcedDir && global.GTMenu && typeof global.GTMenu.clearRoomAnnouncement === 'function') {
        try { global.GTMenu.clearRoomAnnouncement(); } catch (e) {}
      }

      xferTopicHandlers.clear();
      myOffers.clear();
      remoteOffers.clear();
      peers.clear();
      peerRelaySightings.clear();

      mqttRelays.forEach((r) => {
        r.connected = false;
        r.subscribed = false;
        try { r.client.end(false); } catch (e) {}
      });
      mqttRelays.clear();

      if (ntfyRelay) {
        ntfyRelay.close();
        ntfyRelay = null;
      }
    }

    /* ---------- Boot Room Mesh ---------- */
    emitStatus('connecting', 'Verbinde mit Raum-Relays…');
    emitPeers();
    emitOffers();

    const mqttStarted = startMqttBrokers();
    if (!mqttStarted) {
      startNtfyFallback();
    } else {
      ntfyFallbackTimer = setTimeout(() => {
        ntfyFallbackTimer = null;
        if (!closed && getConnectedMqttRelays().length === 0) {
          startNtfyFallback();
        }
      }, cfg.ntfyFallbackMs);
    }

    connectErrorTimer = setTimeout(() => {
      connectErrorTimer = null;
      if (!closed && getConnectionSummary().total === 0) {
        emitStatus(
          'error',
          'Keine Verbindung zu den Raum-Relays möglich. Bitte Internetverbindung oder Firewall prüfen.'
        );
      }
    }, cfg.connectErrorMs);

    pingInterval = setInterval(() => {
      if (closed || getConnectionSummary().total === 0) return;
      sendControl({
        type: 'peer-ping',
        name: myName,
        joinedAt: myJoinedAt
      });
    }, cfg.peerPingMs);

    sweepInterval = setInterval(() => {
      if (closed) return;
      const now = Date.now();
      const expired = [];
      peers.forEach((p, peerId) => {
        if (now - p.lastSeen > cfg.peerExpireMs) {
          expired.push(peerId);
        }
      });
      for (let i = 0; i < expired.length; i++) {
        removePeerAndCleanup(expired[i], 'Verbindung zum Teilnehmer unterbrochen (Timeout).');
      }
    }, cfg.peerSweepMs);

    return {
      peerId: myPeerId,
      code,
      setName,
      setForceRelay,
      publishOffer,
      revokeOffer,
      acceptOffer,
      declineOffer,
      cancelTransfer,
      leave
    };
  }

  global.FDNet = {
    generateCode,
    joinRoom
  };
})(typeof window !== 'undefined' ? window : globalThis);
