// Pure ESM cooperative pickup-and-delivery mission logic (zero external dependencies)
import { createAlea } from './alea.js';

export const PICKUP_RADIUS_M = 14;
export const DROPOFF_RADIUS_M = 16;
export const MIN_DELIVERY_DISTANCE_M = 500;
export const TRIGGER_GRACE_M = 4;
export const COMPLETION_COOLDOWN_MS = 3500;

const ROAD_WIDTH_M = 9.0;
const SHOULDER_WIDTH_M = 3.5;
const MAX_ROAD_PROXIMITY_M = ROAD_WIDTH_M * 0.5 + SHOULDER_WIDTH_M; // 8.0 m
const MAX_TERRAIN_SLOPE = 0.35;
const MIN_COLLIDER_CLEARANCE_M = 4.0;
const TRIGGER_THROTTLE_MS = 500;

const WAYPOINT_NAMES = [
  'Tannenpass',
  'Sonnenkehre',
  'Gipfelblick',
  'Waldlichtung',
  'Bergkamm',
  'Talbrücke',
  'Adlerhorst',
  'Felsentor',
  'Nebelhöhe',
  'Birkenhain',
  'Quellenweg',
  'Moosgrund',
  'Alpenblick',
  'Wiesenrand',
  'Kammstraße',
  'Sternwarte'
];

let _entropyCounter = 0;

function createFreshSeed(missionId, referenceS) {
  _entropyCounter = (_entropyCounter + 1) >>> 0;
  let randHex = '';
  const cryptoObj = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint32Array(2);
    cryptoObj.getRandomValues(buf);
    randHex = `${buf[0].toString(36)}-${buf[1].toString(36)}`;
  } else {
    randHex = `${Math.floor(Math.random() * 0xffffffff).toString(36)}-${Math.floor(Math.random() * 0xffffffff).toString(36)}`;
  }
  return `m-${missionId}-${Math.round(referenceS)}-${Date.now().toString(36)}-${_entropyCounter}-${randHex}`;
}

function wrapRng(rngOrSeed, missionId, referenceS) {
  let baseRng;
  if (typeof rngOrSeed === 'function') {
    baseRng = rngOrSeed;
  } else if (rngOrSeed !== null && rngOrSeed !== undefined) {
    baseRng = createAlea(String(rngOrSeed));
  } else {
    baseRng = createAlea(createFreshSeed(missionId, referenceS));
  }

  const fn = () => baseRng();
  fn.range = typeof baseRng.range === 'function'
    ? (min, max) => baseRng.range(min, max)
    : (min, max) => min + baseRng() * (max - min);
  fn.int = typeof baseRng.int === 'function'
    ? (min, max) => baseRng.int(min, max)
    : (min, max) => Math.floor(min + baseRng() * (max - min + 1));
  return fn;
}

function computeTerrainSlope(road, x, z) {
  const h1 = road.getTerrainHeight(x + 2, z);
  const h2 = road.getTerrainHeight(x - 2, z);
  const h3 = road.getTerrainHeight(x, z + 2);
  const h4 = road.getTerrainHeight(x, z - 2);
  return Math.max(Math.abs(h1 - h2), Math.abs(h3 - h4)) / 4.0;
}

function isClearOfColliders(getColliders, x, z) {
  if (typeof getColliders !== 'function') return true;
  const list = getColliders(x, z);
  if (!Array.isArray(list) || list.length === 0) return true;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c) continue;
    if (Math.hypot((c.x || 0) - x, (c.z || 0) - z) < MIN_COLLIDER_CLEARANCE_M) {
      return false;
    }
  }
  return true;
}

function isValidEndpoint(road, x, z, getColliders) {
  const info = road.getNearestRoadInfo(x, z);
  if (!info || info.dist > MAX_ROAD_PROXIMITY_M) return false;
  if (computeTerrainSlope(road, x, z) >= MAX_TERRAIN_SLOPE) return false;
  if (!isClearOfColliders(getColliders, x, z)) return false;
  return true;
}

function cloneEndpoint(ep) {
  if (!ep) return null;
  return {
    x: Number(ep.x) || 0,
    y: Number(ep.y) || 0,
    z: Number(ep.z) || 0,
    s: Number(ep.s) || 0,
    label: String(ep.label || '')
  };
}

function extractPos(p) {
  if (!p) return null;
  if (Number.isFinite(p.x) && Number.isFinite(p.z)) {
    return { x: p.x, z: p.z };
  }
  if (p.pos && Number.isFinite(p.pos.x) && Number.isFinite(p.pos.z)) {
    return { x: p.pos.x, z: p.pos.z };
  }
  if (p.position && Number.isFinite(p.position.x) && Number.isFinite(p.position.z)) {
    return { x: p.position.x, z: p.position.z };
  }
  return null;
}

export function computeDeliveryScore(distanceM) {
  const d = Math.max(1, Math.round(Number(distanceM) || 0));
  return d + Math.floor(Math.pow(d / 100, 1.4) * 12);
}

export function generateMissionEndpoints(road, referenceS = 40, options = {}) {
  if (!road) {
    throw new Error('generateMissionEndpoints requires a road adapter');
  }

  const {
    isFirst = false,
    missionId = 1,
    rng: explicitRng = null,
    missionSeed = null,
    getColliders = null
  } = options;

  const rng = wrapRng(explicitRng || missionSeed, missionId, referenceS);
  const baseS = Math.max(0, Number(referenceS) || 0);

  // Pick distinct scenic German names for pickup and dropoff
  const pickupIdx = rng.int(0, WAYPOINT_NAMES.length - 1);
  let dropoffIdx = rng.int(0, WAYPOINT_NAMES.length - 1);
  if (dropoffIdx === pickupIdx) {
    dropoffIdx = (pickupIdx + 1 + rng.int(0, WAYPOINT_NAMES.length - 2)) % WAYPOINT_NAMES.length;
  }

  // 1. Pickup waypoint
  const pickupS = baseS + rng.range(isFirst ? 180 : 220, isFirst ? 420 : 520);
  road.ensureGeneratedAhead(pickupS + 250);
  const pSamp = road.getSampleAtDistance(pickupS);
  const pLat = rng.range(-2.8, 2.8);
  let px = pSamp.x + (pSamp.rx ?? 1) * pLat;
  let pz = pSamp.z + (pSamp.rz ?? 0) * pLat;

  if (!isValidEndpoint(road, px, pz, getColliders)) {
    px = pSamp.x;
    pz = pSamp.z;
  }
  const py = road.getTerrainHeight(px, pz);

  const pickup = {
    x: px,
    y: py,
    z: pz,
    s: pSamp.s ?? pickupS,
    label: WAYPOINT_NAMES[pickupIdx]
  };

  // 2. Random dropoff waypoint >= 500 m Euclidean distance from pickup
  let dropoffS = pickup.s + rng.range(650, 3800);
  let chosenDropoff = null;
  let bestFallback = null;
  let bestFallbackDist = -1;

  const trackFallback = (samp, sVal) => {
    if (!samp) return;
    const dist = Math.hypot(samp.x - pickup.x, samp.z - pickup.z);
    if (dist > bestFallbackDist) {
      bestFallbackDist = dist;
      bestFallback = {
        x: samp.x,
        y: road.getTerrainHeight(samp.x, samp.z),
        z: samp.z,
        s: samp.s ?? sVal,
        label: WAYPOINT_NAMES[dropoffIdx]
      };
    }
  };

  for (let attempt = 0; attempt < 12; attempt++) {
    road.ensureGeneratedAhead(dropoffS + 300);
    const dSamp = road.getSampleAtDistance(dropoffS);
    trackFallback(dSamp, dropoffS);

    const lat = attempt < 9 ? rng.range(-3.2, 3.2) : 0;
    const dx = dSamp.x + (dSamp.rx ?? 1) * lat;
    const dz = dSamp.z + (dSamp.rz ?? 0) * lat;

    const euclidDist = Math.hypot(dx - pickup.x, dz - pickup.z);
    if (euclidDist < MIN_DELIVERY_DISTANCE_M) {
      dropoffS += 350;
      continue;
    }

    if (isValidEndpoint(road, dx, dz, getColliders)) {
      chosenDropoff = {
        x: dx,
        y: road.getTerrainHeight(dx, dz),
        z: dz,
        s: dSamp.s ?? dropoffS,
        label: WAYPOINT_NAMES[dropoffIdx]
      };
      break;
    }

    // Slightly advance along road if terrain/collider failed
    if (attempt >= 8) {
      dropoffS += 120;
    }
  }

  // Guaranteed centerline fallback
  if (!chosenDropoff) {
    let safety = 0;
    while (safety < 60) {
      road.ensureGeneratedAhead(dropoffS + 300);
      const dSamp = road.getSampleAtDistance(dropoffS);
      trackFallback(dSamp, dropoffS);
      const euclidDist = Math.hypot(dSamp.x - pickup.x, dSamp.z - pickup.z);
      if (euclidDist >= MIN_DELIVERY_DISTANCE_M) {
        chosenDropoff = {
          x: dSamp.x,
          y: road.getTerrainHeight(dSamp.x, dSamp.z),
          z: dSamp.z,
          s: dSamp.s ?? dropoffS,
          label: WAYPOINT_NAMES[dropoffIdx]
        };
        break;
      }
      dropoffS += 250;
      safety++;
    }
  }

  if (!chosenDropoff) {
    chosenDropoff = bestFallback;
  }

  const rawDistanceM = Math.round(Math.hypot(chosenDropoff.x - pickup.x, chosenDropoff.z - pickup.z));
  const distanceM = chosenDropoff === bestFallback && rawDistanceM < MIN_DELIVERY_DISTANCE_M
    ? Math.max(1, rawDistanceM)
    : Math.max(MIN_DELIVERY_DISTANCE_M, rawDistanceM);
  const potentialPoints = computeDeliveryScore(distanceM);

  return {
    pickup,
    dropoff: chosenDropoff,
    distanceM,
    potentialPoints
  };
}

export class MissionManager {
  constructor(road = null, opts = {}) {
    this.road = road;
    this.getColliders = opts.getColliders || null;
    this.isAuthoritative = opts.isAuthoritative !== undefined ? !!opts.isAuthoritative : true;

    this.state = {
      missionId: 0,
      phase: 'pickup',
      pickup: null,
      dropoff: null,
      distanceM: 0,
      potentialPoints: 0,
      groupScore: 0,
      missionsCompleted: 0,
      carrierId: null,
      carrierName: null,
      lastAwardedPoints: 0,
      lastCompletedAt: 0,
      completedAt: 0
    };

    this._lastTriggerKey = '';
    this._lastTriggerAt = -Infinity;
  }

  setAuthoritative(isAuth) {
    this.isAuthoritative = !!isAuth;
  }

  startInitialMission(referenceS = 40, options = {}) {
    const missionId = Number(options.missionId) || 1;
    const endpoints = generateMissionEndpoints(this.road, referenceS, {
      ...options,
      isFirst: true,
      missionId,
      getColliders: options.getColliders ?? this.getColliders
    });

    this.state = {
      missionId,
      phase: 'pickup',
      pickup: endpoints.pickup,
      dropoff: endpoints.dropoff,
      distanceM: endpoints.distanceM,
      potentialPoints: endpoints.potentialPoints,
      groupScore: Number(options.groupScore) || 0,
      missionsCompleted: Number(options.missionsCompleted) || 0,
      carrierId: null,
      carrierName: null,
      lastAwardedPoints: 0,
      lastCompletedAt: 0,
      completedAt: 0
    };
    this._lastTriggerKey = '';
    this._lastTriggerAt = -Infinity;
    return this.getSnapshot();
  }

  spawnNextMission(referenceS = 40, options = {}) {
    const nextId = (this.state.missionId || 0) + 1;
    const endpoints = generateMissionEndpoints(this.road, referenceS, {
      ...options,
      isFirst: false,
      missionId: nextId,
      getColliders: options.getColliders ?? this.getColliders
    });

    this.state = {
      ...this.state,
      missionId: nextId,
      phase: 'pickup',
      pickup: endpoints.pickup,
      dropoff: endpoints.dropoff,
      distanceM: endpoints.distanceM,
      potentialPoints: endpoints.potentialPoints,
      carrierId: null,
      carrierName: null,
      completedAt: 0
    };
    this._lastTriggerKey = '';
    this._lastTriggerAt = -Infinity;
    return this.getSnapshot();
  }

  evaluateParticipants(participants = [], nowMs = Date.now()) {
    if (!this.state || !this.state.missionId) return null;
    const list = Array.isArray(participants) ? participants : [];
    const target = this.getActiveTarget();
    if (!target) return null;

    const radius = this.state.phase === 'pickup' ? PICKUP_RADIUS_M : DROPOFF_RADIUS_M;

    if (!this.isAuthoritative) {
      // Guest mode: detect local arrival and emit throttled trigger request without mutating state
      const triggerKey = `${this.state.missionId}:${this.state.phase}`;
      if (this._lastTriggerKey === triggerKey && nowMs - this._lastTriggerAt < TRIGGER_THROTTLE_MS) {
        return null;
      }

      for (let i = 0; i < list.length; i++) {
        const p = list[i];
        const pos = extractPos(p);
        if (!pos) continue;
        if (Math.hypot(pos.x - target.x, pos.z - target.z) <= radius) {
          this._lastTriggerKey = triggerKey;
          this._lastTriggerAt = nowMs;
          return {
            type: 'trigger',
            missionId: this.state.missionId,
            phase: this.state.phase,
            id: p.id || 'local',
            name: p.name || 'Fahrer',
            x: pos.x,
            z: pos.z
          };
        }
      }
      return null;
    }

    // Authoritative Host mode
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const pos = extractPos(p);
      if (!pos) continue;
      if (Math.hypot(pos.x - target.x, pos.z - target.z) <= radius) {
        return this._advancePhase(p.id || 'local', p.name || 'Fahrer', nowMs);
      }
    }

    return null;
  }

  handleRemoteTrigger(fromId, trigger, participants = null, nowMs = Date.now()) {
    if (!this.isAuthoritative || !trigger || !this.state.missionId) return null;

    // Allow optional 3-arg signature (fromId, trigger, nowMs)
    let resolvedParticipants = participants;
    let resolvedNow = nowMs;
    if (typeof participants === 'number') {
      resolvedNow = participants;
      resolvedParticipants = null;
    }

    if (trigger.missionId !== this.state.missionId) return null;
    if (trigger.phase !== this.state.phase) return null;

    const target = this.getActiveTarget();
    if (!target) return null;

    const allowedRadius = (this.state.phase === 'pickup' ? PICKUP_RADIUS_M : DROPOFF_RADIUS_M) + TRIGGER_GRACE_M;

    let pos = extractPos(trigger);
    let name = trigger.name;

    if (!pos && resolvedParticipants) {
      let participant = null;
      if (resolvedParticipants instanceof Map) {
        participant = resolvedParticipants.get(fromId);
      } else if (Array.isArray(resolvedParticipants)) {
        participant = resolvedParticipants.find((p) => p && p.id === fromId);
      }
      if (participant) {
        pos = extractPos(participant);
        if (!name) name = participant.name;
      }
    }

    if (!pos) return null;
    if (Math.hypot(pos.x - target.x, pos.z - target.z) > allowedRadius) {
      return null;
    }

    return this._advancePhase(fromId || 'remote', name || 'Fahrer', resolvedNow);
  }

  _advancePhase(carrierId, carrierName, nowMs) {
    if (this.state.phase === 'pickup') {
      this.state.phase = 'delivery';
      this.state.carrierId = String(carrierId || 'local');
      this.state.carrierName = String(carrierName || 'Fahrer');
      return {
        type: 'pickup',
        carrierId: this.state.carrierId,
        carrierName: this.state.carrierName,
        snapshot: this.getSnapshot()
      };
    }

    if (this.state.phase === 'delivery') {
      const awarded = this.state.potentialPoints;
      this.state.phase = 'completed';
      this.state.carrierId = String(carrierId || 'local');
      this.state.carrierName = String(carrierName || 'Fahrer');
      this.state.groupScore += awarded;
      this.state.missionsCompleted += 1;
      this.state.lastAwardedPoints = awarded;
      this.state.lastCompletedAt = nowMs;
      this.state.completedAt = nowMs;
      return {
        type: 'completed',
        awardedPoints: awarded,
        carrierId: this.state.carrierId,
        carrierName: this.state.carrierName,
        snapshot: this.getSnapshot()
      };
    }

    return null;
  }

  tick(participants = [], maxRoadS = 40, nowMs = Date.now(), options = {}) {
    if (!this.state || !this.state.missionId) return null;

    if (this.isAuthoritative && this.state.phase === 'completed') {
      if (nowMs - this.state.completedAt >= COMPLETION_COOLDOWN_MS) {
        const snapshot = this.spawnNextMission(maxRoadS, options);
        return {
          type: 'new_mission',
          snapshot
        };
      }
      return null;
    }

    return this.evaluateParticipants(participants, nowMs);
  }

  applySnapshot(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return this.getSnapshot();
    const prevKey = `${this.state.missionId}:${this.state.phase}`;

    this.state = {
      missionId: Number(snapshot.missionId) || 0,
      phase: snapshot.phase === 'delivery' || snapshot.phase === 'completed' ? snapshot.phase : 'pickup',
      pickup: cloneEndpoint(snapshot.pickup),
      dropoff: cloneEndpoint(snapshot.dropoff),
      distanceM: Number(snapshot.distanceM) || 0,
      potentialPoints: Number(snapshot.potentialPoints) || 0,
      groupScore: Number(snapshot.groupScore) || 0,
      missionsCompleted: Number(snapshot.missionsCompleted) || 0,
      carrierId: snapshot.carrierId ?? null,
      carrierName: snapshot.carrierName ?? null,
      lastAwardedPoints: Number(snapshot.lastAwardedPoints) || 0,
      lastCompletedAt: Number(snapshot.lastCompletedAt) || 0,
      completedAt: Number(snapshot.completedAt) || 0
    };

    const nextKey = `${this.state.missionId}:${this.state.phase}`;
    if (prevKey !== nextKey) {
      this._lastTriggerKey = '';
      this._lastTriggerAt = -Infinity;
    }

    return this.getSnapshot();
  }

  getSnapshot() {
    return {
      missionId: this.state.missionId,
      phase: this.state.phase,
      pickup: cloneEndpoint(this.state.pickup),
      dropoff: cloneEndpoint(this.state.dropoff),
      distanceM: this.state.distanceM,
      potentialPoints: this.state.potentialPoints,
      groupScore: this.state.groupScore,
      missionsCompleted: this.state.missionsCompleted,
      carrierId: this.state.carrierId,
      carrierName: this.state.carrierName,
      lastAwardedPoints: this.state.lastAwardedPoints,
      lastCompletedAt: this.state.lastCompletedAt,
      completedAt: this.state.completedAt
    };
  }

  getActiveTarget(mission = this.state) {
    if (!mission) return null;
    if (mission.phase === 'pickup') return mission.pickup || null;
    if (mission.phase === 'delivery') return mission.dropoff || null;
    return null;
  }

  isCarryingCargo() {
    return this.state.phase === 'delivery';
  }
}
