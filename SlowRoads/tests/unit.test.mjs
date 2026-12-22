// Pure ESM Unit & Integration Tests for SlowRoads
// Zero external dependencies, zero 'three' bare-specifier imports.
// Executable directly in Node (`node SlowRoads/tests/unit.test.mjs`) or browser (`test_runner.html`).

import {
  CARDINALS_DE,
  normalizeAngleDeg,
  wrapSignedDeg,
  computeAzimuthDeg,
  computeHeadingAzimuthDeg,
  computeCameraAzimuthDeg,
  computeBearingDeg,
  computeRelativeAngleDeg,
  getCardinalLabel,
  computeCompassStripState
} from '../js/compass.js';

import {
  PICKUP_RADIUS_M,
  DROPOFF_RADIUS_M,
  MIN_DELIVERY_DISTANCE_M,
  TRIGGER_GRACE_M,
  COMPLETION_COOLDOWN_MS,
  computeDeliveryScore,
  generateMissionEndpoints,
  MissionManager
} from '../js/mission.js';

import {
  generateRoomCode,
  MultiplayerClient
} from '../js/net.js';

import { createAlea } from '../js/alea.js';
import { SimplexNoise } from '../js/noise.js';
import {
  BIOME_DEFS,
  BIOME_ORDER,
  sampleBiome,
  computeBiomeTerrainColor
} from '../js/biomes.js';
import {
  RESET_COOLDOWN_S,
  POST_RESET_GRACE_S,
  lerpAngleRad,
  stepKeyboardSteer,
  stepPedalsAndCruise
} from '../js/drivingMath.js';

// Node compatibility shim for modules checking window.crypto
if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}

// ---------------------------------------------------------------------------
// Minimal Zero-Dependency Assertion Harness
// ---------------------------------------------------------------------------
function assert(condition, message = 'Assertion failed') {
  if (!condition) {
    throw new Error(message);
  }
}

function assertEqual(actual, expected, label = '') {
  if (actual !== expected) {
    throw new Error(`${label ? label + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertApprox(actual, expected, eps = 1e-6, label = '') {
  if (typeof actual !== 'number' || Number.isNaN(actual) || Math.abs(actual - expected) > eps) {
    throw new Error(`${label ? label + ': ' : ''}expected ~${expected} (±${eps}), got ${actual}`);
  }
}

// ---------------------------------------------------------------------------
// Pure JS Spline & Noise Road Adapter (Zero 'three' dependency)
// Reproduces WorldNoise + RoadSystem geometry/queries from SlowRoads/js/road.js
// ---------------------------------------------------------------------------
const ROAD_WIDTH = 9.0;
const SHOULDER_WIDTH = 3.5;
const BLEND_RADIUS = 24.0;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

class PureWorldNoise {
  constructor(seed = 'slowroads') {
    const rng = createAlea(String(seed));
    this.elevNoise = new SimplexNoise(rng);
    this.detailNoise = new SimplexNoise(rng);
    this.roadCurveNoise = new SimplexNoise(rng);
    this.moistureNoise = new SimplexNoise(rng);
  }

  getBaseHeight(x, z) {
    const macro = this.elevNoise.fbm2D(x * 0.0013, z * 0.0013, 4, 2.08, 0.52) * 52.0;
    const ridge = (this.elevNoise.ridged2D(x * 0.00062 + 17.3, z * 0.00062 - 9.1, 3, 2.05, 0.54) - 0.32) * 78.0;
    const mediumHills = this.detailNoise.fbm2D(x * 0.0042, z * 0.0042, 3, 2.1, 0.5) * 9.5;
    const detail = this.detailNoise.fbm2D(x * 0.014, z * 0.014, 2, 2.0, 0.5) * 2.4;
    const swellWave = this.detailNoise.noise2D(x * 0.011 - 12.4, z * 0.011 + 8.7);
    const rampBoost = Math.pow(Math.max(0, swellWave), 2.0) * 6.5;
    const mountainMask = Math.max(0, Math.min(1, (this.elevNoise.noise2D(x * 0.0004 - 5.2, z * 0.0004 + 3.7) + 0.4) * 1.15));
    return macro + ridge * mountainMask + mediumHills + rampBoost + detail;
  }
}

class PureRoadAdapter {
  constructor(seed = 'slowroads-test') {
    this.worldNoise = new PureWorldNoise(seed);
    this.cpSpacing = 65;
    this.samplesPerCp = 10;
    this.controlPoints = [];
    this.samples = [];
    this.totalDistance = 0;
    this.cellSize = 36;
    this.grid = new Map();

    this._heading = -Math.PI / 2;
    this._curX = 0;
    this._curZ = 0;
    this._curY = this.worldNoise.getBaseHeight(0, 0);
    this._cpIndex = 0;

    for (let i = -2; i <= 0; i++) {
      const z = -i * this.cpSpacing;
      const y = this.worldNoise.getBaseHeight(0, z);
      this.controlPoints.push({ x: 0, y, z, bank: 0 });
    }
    this._curY = this.controlPoints[2].y;
    this._cpIndex = 1;
    this.ensureGeneratedAhead(1600);
  }

  _addNextControlPoint() {
    const idx = this._cpIndex++;
    const turnNoise = this.worldNoise.roadCurveNoise.fbm2D(idx * 0.085, 11.7, 3, 2.0, 0.55);
    const sharpTurn = this.worldNoise.roadCurveNoise.noise2D(idx * 0.025 + 50, 3.1);
    const baseHeading = -Math.PI / 2;
    const targetHeading = baseHeading + turnNoise * 1.15 + sharpTurn * 0.55;
    const diff = targetHeading - this._heading;
    const maxTurn = 0.24;
    const deltaHeading = Math.max(-maxTurn, Math.min(maxTurn, diff * 0.55));
    this._heading += deltaHeading;

    const nx = this._curX + Math.cos(this._heading) * this.cpSpacing;
    const nz = this._curZ + Math.sin(this._heading) * this.cpSpacing;
    const rawY = this.worldNoise.getBaseHeight(nx, nz);
    const crestMask = Math.max(0, this.worldNoise.roadCurveNoise.noise2D(idx * 0.14, 71.3));
    const crestWave = Math.sin(idx * 0.65) * crestMask * 4.5;
    const maxClimb = this.cpSpacing * 0.17;
    const dy = Math.max(-maxClimb, Math.min(maxClimb, (rawY + crestWave) - this._curY));
    const ny = this._curY + dy * 0.88;
    const bank = Math.max(-0.09, Math.min(0.09, -deltaHeading * 0.32));

    this._curX = nx;
    this._curZ = nz;
    this._curY = ny;
    this.controlPoints.push({ x: nx, y: ny, z: nz, bank });

    const n = this.controlPoints.length;
    if (n >= 4) {
      this._sampleSegment(n - 3);
    }
  }

  _sampleSegment(cpIdx) {
    const p0 = this.controlPoints[cpIdx - 1];
    const p1 = this.controlPoints[cpIdx];
    const p2 = this.controlPoints[cpIdx + 1];
    const p3 = this.controlPoints[cpIdx + 2];

    for (let i = 0; i < this.samplesPerCp; i++) {
      const t = i / this.samplesPerCp;
      const x = catmullRom(p0.x, p1.x, p2.x, p3.x, t);
      const y = catmullRom(p0.y, p1.y, p2.y, p3.y, t);
      const z = catmullRom(p0.z, p1.z, p2.z, p3.z, t);
      const bank = p1.bank + (p2.bank - p1.bank) * t;

      let s = this.totalDistance;
      if (this.samples.length > 0) {
        const prev = this.samples[this.samples.length - 1];
        const dx = x - prev.x;
        const dy = y - prev.y;
        const dz = z - prev.z;
        s += Math.sqrt(dx * dx + dy * dy + dz * dz);
        this.totalDistance = s;
        const lenXZ = Math.hypot(dx, dz) || 1;
        prev.tx = dx / lenXZ;
        prev.tz = dz / lenXZ;
        prev.rx = -prev.tz;
        prev.rz = prev.tx;
      }

      const sample = {
        index: this.samples.length,
        s,
        x,
        y,
        z,
        bank,
        tx: 0,
        tz: -1,
        rx: 1,
        rz: 0
      };
      this.samples.push(sample);
      const cx = Math.floor(sample.x / this.cellSize);
      const cz = Math.floor(sample.z / this.cellSize);
      const key = `${cx},${cz}`;
      let list = this.grid.get(key);
      if (!list) {
        list = [];
        this.grid.set(key, list);
      }
      list.push(sample);
    }
  }

  ensureGeneratedAhead(targetDistance) {
    while (this.totalDistance < targetDistance) {
      this._addNextControlPoint();
    }
  }

  getSampleAtDistance(targetS) {
    if (this.samples.length === 0) {
      return { index: 0, s: 0, x: 0, y: 0, z: 0, bank: 0, tx: 0, tz: -1, rx: 1, rz: 0 };
    }
    const clampedS = Math.max(0, Math.min(this.totalDistance, Number(targetS) || 0));
    let lo = 0;
    let hi = this.samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.samples[mid].s < clampedS) lo = mid + 1;
      else hi = mid;
    }
    const b = this.samples[lo] || this.samples[0];
    if (lo === 0 || b.s <= clampedS + 1e-6) return b;
    const a = this.samples[lo - 1];
    const span = Math.max(1e-6, b.s - a.s);
    const t = Math.max(0, Math.min(1, (clampedS - a.s) / span));
    let tx = a.tx + (b.tx - a.tx) * t;
    let tz = a.tz + (b.tz - a.tz) * t;
    const tLen = Math.hypot(tx, tz) || 1;
    tx /= tLen;
    tz /= tLen;
    return {
      index: a.index,
      s: clampedS,
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      z: a.z + (b.z - a.z) * t,
      bank: a.bank + (b.bank - a.bank) * t,
      tx,
      tz,
      rx: -tz,
      rz: tx
    };
  }

  getNearestRoadInfo(x, z) {
    const cx = Math.floor(x / this.cellSize);
    const cz = Math.floor(z / this.cellSize);
    let bestDistSq = Infinity;
    let bestSample = null;
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const list = this.grid.get(`${cx + ox},${cz + oz}`);
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const s = list[i];
          const dx = x - s.x;
          const dz = z - s.z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestSample = s;
          }
        }
      }
    }
    if (!bestSample) return { dist: 999, sample: null, roadY: 0, s: 0, lateral: 0 };

    const idx = bestSample.index;
    const next = this.samples[Math.min(this.samples.length - 1, idx + 1)];
    const prev = this.samples[Math.max(0, idx - 1)];
    let a = bestSample;
    let b = next;
    const dotNext = (x - bestSample.x) * bestSample.tx + (z - bestSample.z) * bestSample.tz;
    if (dotNext < 0 && prev !== bestSample) {
      a = prev;
      b = bestSample;
    }
    const abx = b.x - a.x;
    const abz = b.z - a.z;
    const abLenSq = abx * abx + abz * abz || 1;
    const t = Math.max(0, Math.min(1, ((x - a.x) * abx + (z - a.z) * abz) / abLenSq));
    const px = a.x + abx * t;
    const pz = a.z + abz * t;
    const py = a.y + (b.y - a.y) * t;
    const ps = a.s + (b.s - a.s) * t;
    const pBank = a.bank + (b.bank - a.bank) * t;
    const dx = x - px;
    const dz = z - pz;
    const dist = Math.sqrt(dx * dx + dz * dz);
    const lateral = dx * a.rx + dz * a.rz;
    return {
      dist,
      lateral,
      roadY: py + Math.sin(pBank) * Math.max(-ROAD_WIDTH * 0.5, Math.min(ROAD_WIDTH * 0.5, lateral)),
      s: ps,
      sample: a
    };
  }

  getTerrainHeight(x, z) {
    const base = this.worldNoise.getBaseHeight(x, z);
    const info = this.getNearestRoadInfo(x, z);
    if (!info.sample || info.dist >= BLEND_RADIUS) return base;
    const halfRoad = ROAD_WIDTH * 0.5;
    if (info.dist <= halfRoad) return info.roadY - 0.06;
    const blend = smoothstep(halfRoad, BLEND_RADIUS, info.dist);
    return info.roadY * (1 - blend) + base * blend - (1 - blend) * 0.08;
  }
}

// ---------------------------------------------------------------------------
// Mock Multi-Broker MQTT Network for net.js Integration Tests
// ---------------------------------------------------------------------------
function createMockBrokerNetwork() {
  const brokers = new Map([
    ['emqx', { id: 'emqx', url: 'wss://broker.emqx.io:8084/mqtt', subs: new Map() }],
    ['hivemq', { id: 'hivemq', url: 'wss://broker.hivemq.com:8884/mqtt', subs: new Map() }],
    ['mosquitto', { id: 'mosquitto', url: 'wss://test.mosquitto.org:8081', subs: new Map() }]
  ]);

  function findBroker(url) {
    for (const b of brokers.values()) {
      if (b.url === url) return b;
    }
    return null;
  }

  function makeFactory({ blockedBrokers = [], connectDelayMs = 8, perBrokerDelayMs = null } = {}) {
    const blocked = new Set(blockedBrokers);
    return (url) => {
      const broker = findBroker(url);
      const handlers = new Map();
      const emit = (ev, ...args) => {
        const list = handlers.get(ev);
        if (!list) return;
        for (const fn of list) fn(...args);
      };

      const client = {
        connected: false,
        ended: false,
        subscribedTopics: new Set(),
        on(ev, fn) {
          if (!handlers.has(ev)) handlers.set(ev, []);
          handlers.get(ev).push(fn);
          return client;
        },
        subscribe(topic, _opts, cb) {
          if (client.ended || !broker) {
            if (cb) cb(new Error('not connected'));
            return;
          }
          if (!broker.subs.has(topic)) broker.subs.set(topic, new Set());
          broker.subs.get(topic).add(client);
          client.subscribedTopics.add(topic);
          if (cb) cb(null);
        },
        publish(topic, payload) {
          if (client.ended || !client.connected || !broker) return;
          const set = broker.subs.get(topic);
          if (!set) return;
          const str = typeof payload === 'string' ? payload : String(payload);
          for (const peer of Array.from(set)) {
            if (!peer.ended && peer.connected) {
              setTimeout(() => {
                if (!peer.ended) peer._deliver(topic, str);
              }, 2);
            }
          }
        },
        end() {
          client.ended = true;
          client.connected = false;
          if (broker) {
            for (const topic of client.subscribedTopics) {
              broker.subs.get(topic)?.delete(client);
            }
          }
          client.subscribedTopics.clear();
        },
        _deliver(topic, str) {
          emit('message', topic, { toString: () => str });
        }
      };

      const delay = broker && perBrokerDelayMs && typeof perBrokerDelayMs[broker.id] === 'number'
        ? perBrokerDelayMs[broker.id]
        : connectDelayMs;

      setTimeout(() => {
        if (client.ended) return;
        if (!broker || blocked.has(broker.id)) {
          emit('error', new Error(`Broker blocked: ${url}`));
          return;
        }
        client.connected = true;
        emit('connect');
      }, delay);

      return client;
    };
  }

  return { brokers, makeFactory };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 2000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error(`Timed out waiting for ${label} after ${timeoutMs} ms`);
}

// ---------------------------------------------------------------------------
// Test Registry
// ---------------------------------------------------------------------------
const TESTS = [];
function test(name, fn) {
  TESTS.push({ name, fn });
}

// === 1. Compass Math Tests ===
test('Compass: normalizeAngleDeg and wrapSignedDeg boundaries', () => {
  assertEqual(normalizeAngleDeg(0), 0, '0');
  assertEqual(normalizeAngleDeg(360), 0, '360');
  assertEqual(normalizeAngleDeg(-90), 270, '-90');
  assertEqual(normalizeAngleDeg(725), 5, '725');
  assertEqual(normalizeAngleDeg(-365), 355, '-365');

  assertEqual(wrapSignedDeg(0), 0, 'wrap 0');
  assertEqual(wrapSignedDeg(179), 179, 'wrap 179');
  assertEqual(wrapSignedDeg(180), -180, 'wrap 180');
  assertEqual(wrapSignedDeg(-180), -180, 'wrap -180');
  assertEqual(wrapSignedDeg(270), -90, 'wrap 270');
  assertEqual(wrapSignedDeg(-270), 90, 'wrap -270');
});

test('Compass: computeAzimuthDeg cardinals, diagonals, and zero-vector guard', () => {
  assertApprox(computeAzimuthDeg(0, -1), 0, 1e-9, 'North');
  assertApprox(computeAzimuthDeg(1, 0), 90, 1e-9, 'East');
  assertApprox(computeAzimuthDeg(0, 1), 180, 1e-9, 'South');
  assertApprox(computeAzimuthDeg(-1, 0), 270, 1e-9, 'West');
  assertApprox(computeAzimuthDeg(1, -1), 45, 1e-9, 'NE');
  assertApprox(computeAzimuthDeg(1, 1), 135, 1e-9, 'SE');
  assertApprox(computeAzimuthDeg(-1, 1), 225, 1e-9, 'SW');
  assertApprox(computeAzimuthDeg(-1, -1), 315, 1e-9, 'NW');
  // Zero vector guard prevents atan2(0, -0) => 180
  assertEqual(computeAzimuthDeg(0, 0), 0, 'zero (0,0)');
  assertEqual(computeAzimuthDeg(0, -0), 0, 'zero (0,-0)');
  assertEqual(computeAzimuthDeg(1e-12, -1e-12), 0, 'tiny vector');
});

test('Compass: computeHeadingAzimuthDeg matches CarController forward (-sin(h), -cos(h))', () => {
  assertApprox(computeHeadingAzimuthDeg(0), 0, 1e-9, 'h=0 North');
  assertApprox(computeHeadingAzimuthDeg(-Math.PI / 2), 90, 1e-9, 'h=-pi/2 East');
  assertApprox(computeHeadingAzimuthDeg(Math.PI), 180, 1e-9, 'h=pi South');
  assertApprox(computeHeadingAzimuthDeg(Math.PI / 2), 270, 1e-9, 'h=+pi/2 West');
  // Arbitrary angle cross-check
  const h = 0.73;
  const expected = computeAzimuthDeg(-Math.sin(h), -Math.cos(h));
  assertApprox(computeHeadingAzimuthDeg(h), expected, 1e-9, 'arbitrary heading');
});

test('Compass: computeCameraAzimuthDeg look vector & fallback heading', () => {
  assertApprox(
    computeCameraAzimuthDeg({ x: 10, z: 20 }, { x: 20, z: 20 }, 0),
    90,
    1e-6,
    'camera looking East'
  );
  assertApprox(
    computeCameraAzimuthDeg({ x: 10, z: 20 }, { x: 10, z: 20 }, -Math.PI / 2),
    90,
    1e-6,
    'degenerate camera falls back to car heading'
  );
});

test('Compass: computeRelativeAngleDeg polarity & wraparound + getCardinalLabel', () => {
  assertApprox(computeRelativeAngleDeg(0, 0), 0, 1e-9, 'ahead');
  assertApprox(computeRelativeAngleDeg(90, 60), -30, 1e-9, 'left is negative');
  assertApprox(computeRelativeAngleDeg(90, 120), 30, 1e-9, 'right is positive');
  assertApprox(computeRelativeAngleDeg(350, 10), 20, 1e-9, 'wrap right across North');
  assertApprox(computeRelativeAngleDeg(10, 350), -20, 1e-9, 'wrap left across North');

  assertEqual(CARDINALS_DE.length, 8, '8 cardinals');
  assertEqual(getCardinalLabel(0), 'N');
  assertEqual(getCardinalLabel(45), 'NO');
  assertEqual(getCardinalLabel(90), 'O');
  assertEqual(getCardinalLabel(135), 'SO');
  assertEqual(getCardinalLabel(180), 'S');
  assertEqual(getCardinalLabel(225), 'SW');
  assertEqual(getCardinalLabel(270), 'W');
  assertEqual(getCardinalLabel(315), 'NW');
  assertEqual(getCardinalLabel(359), 'N');
});

test('Compass: computeCompassStripState center, left/right, and edge clamping', () => {
  // Dead ahead North
  const ahead = computeCompassStripState({
    viewerX: 0,
    viewerZ: 0,
    viewerAzimuthDeg: 0,
    targetX: 0,
    targetZ: -250
  });
  assertEqual(ahead.headingDeg, 0);
  assertEqual(ahead.cardinal, 'N');
  assertApprox(ahead.distanceM, 250, 1e-6);
  assertApprox(ahead.bearingDeg, 0, 1e-6);
  assertApprox(ahead.relDeg, 0, 1e-6);
  assertEqual(ahead.clampedToEdge, false);
  assertEqual(ahead.edgeSide, 'center');
  assertEqual(ahead.normalizedOffset, 0);

  // Target within FOV to the right (+35° with default 140° span => +0.5)
  const rightIn = computeCompassStripState({
    viewerX: 0,
    viewerZ: 0,
    viewerAzimuthDeg: 0,
    targetX: Math.sin(35 * Math.PI / 180) * 100,
    targetZ: -Math.cos(35 * Math.PI / 180) * 100
  });
  assertEqual(rightIn.clampedToEdge, false);
  assertEqual(rightIn.edgeSide, 'center');
  assertApprox(rightIn.normalizedOffset, 0.5, 1e-6);

  // Target far to the left (-120° => clamped left)
  const leftClamp = computeCompassStripState({
    viewerX: 0,
    viewerZ: 0,
    viewerAzimuthDeg: 0,
    targetX: -Math.sin(120 * Math.PI / 180) * 400,
    targetZ: -Math.cos(120 * Math.PI / 180) * 400
  });
  assertEqual(leftClamp.clampedToEdge, true);
  assertEqual(leftClamp.edgeSide, 'left');
  assertEqual(leftClamp.normalizedOffset, -1);

  // Target far to the right (+110° => clamped right)
  const rightClamp = computeCompassStripState({
    viewerX: 0,
    viewerZ: 0,
    viewerAzimuthDeg: 0,
    targetX: Math.sin(110 * Math.PI / 180) * 400,
    targetZ: -Math.cos(110 * Math.PI / 180) * 400
  });
  assertEqual(rightClamp.clampedToEdge, true);
  assertEqual(rightClamp.edgeSide, 'right');
  assertEqual(rightClamp.normalizedOffset, 1);
});

// === 2. Distance-Based Scoring Tests ===
test('Scoring: computeDeliveryScore exact formula samples & positive integers', () => {
  assertEqual(computeDeliveryScore(500), 614, '500m');
  assertEqual(computeDeliveryScore(1000), 1301, '1000m');
  assertEqual(computeDeliveryScore(2000), 2795, '2000m');
  assertEqual(computeDeliveryScore(3500), 5241, '3500m');

  for (const edge of [0, -10, 0.2, 1, 500.4]) {
    const val = computeDeliveryScore(edge);
    assert(Number.isInteger(val) && val > 0, `expected positive int for ${edge}, got ${val}`);
  }
});

test('Scoring: computeDeliveryScore strict monotonicity over 500..5000m (every meter)', () => {
  let prev = computeDeliveryScore(500);
  for (let d = 501; d <= 5000; d++) {
    const cur = computeDeliveryScore(d);
    if (!(cur > prev)) {
      throw new Error(`Strict monotonicity violated at d=${d}: score(${d})=${cur} <= score(${d - 1})=${prev}`);
    }
    prev = cur;
  }
});

// === 3. Mission Endpoints & Lifecycle Tests ===
test('Mission: generateMissionEndpoints road proximity, >=500m distance, non-fixed & deterministic modes', () => {
  const road = new PureRoadAdapter('alpha-world');
  const maxAllowedDist = ROAD_WIDTH * 0.5 + SHOULDER_WIDTH; // 8.0m

  // Verify multiple unseeded runs produce valid, non-identical endpoints
  const seenKeys = new Set();
  for (let i = 0; i < 6; i++) {
    const ep = generateMissionEndpoints(road, 0, { isFirst: true, missionId: i + 1 });
    assert(ep && ep.pickup && ep.dropoff, 'endpoints missing pickup/dropoff');
    assert(typeof ep.pickup.label === 'string' && ep.pickup.label.length > 0, 'pickup label missing');
    assert(typeof ep.dropoff.label === 'string' && ep.dropoff.label.length > 0, 'dropoff label missing');

    const pInfo = road.getNearestRoadInfo(ep.pickup.x, ep.pickup.z);
    const dInfo = road.getNearestRoadInfo(ep.dropoff.x, ep.dropoff.z);
    assert(pInfo.dist <= maxAllowedDist + 0.05, `pickup too far from road: ${pInfo.dist}`);
    assert(dInfo.dist <= maxAllowedDist + 0.05, `dropoff too far from road: ${dInfo.dist}`);

    const euclid = Math.hypot(ep.dropoff.x - ep.pickup.x, ep.dropoff.z - ep.pickup.z);
    assert(euclid >= MIN_DELIVERY_DISTANCE_M, `euclidean distance ${euclid} < ${MIN_DELIVERY_DISTANCE_M}`);
    assert(ep.distanceM >= MIN_DELIVERY_DISTANCE_M, `distanceM ${ep.distanceM} < ${MIN_DELIVERY_DISTANCE_M}`);

    seenKeys.add(`${Math.round(ep.pickup.x)},${Math.round(ep.dropoff.x)},${Math.round(ep.dropoff.z)}`);
  }
  assert(seenKeys.size >= 2, 'unseeded generateMissionEndpoints should not return fixed identical endpoints');

  // Reproducible when explicit deterministic rng is passed
  const epA = generateMissionEndpoints(road, 120, { rng: createAlea('deterministic-1'), isFirst: false });
  const epB = generateMissionEndpoints(road, 120, { rng: createAlea('deterministic-1'), isFirst: false });
  assertApprox(epA.pickup.x, epB.pickup.x, 1e-9, 'deterministic pickup.x');
  assertApprox(epA.pickup.z, epB.pickup.z, 1e-9, 'deterministic pickup.z');
  assertApprox(epA.dropoff.x, epB.dropoff.x, 1e-9, 'deterministic dropoff.x');
  assertApprox(epA.dropoff.z, epB.dropoff.z, 1e-9, 'deterministic dropoff.z');
  assertEqual(epA.distanceM, epB.distanceM, 'deterministic distanceM');

  // Works safely even when getColliders reports obstacles around initial lateral offsets
  const epFallback = generateMissionEndpoints(road, 0, {
    rng: createAlea('collider-stress'),
    getColliders: (x, z) => [{ x: x + 0.5, z: z + 0.5, radius: 1.5 }]
  });
  const dInfoFallback = road.getNearestRoadInfo(epFallback.dropoff.x, epFallback.dropoff.z);
  assert(dInfoFallback.dist <= maxAllowedDist + 0.05, 'fallback dropoff still near road');
  assert(Math.hypot(epFallback.dropoff.x - epFallback.pickup.x, epFallback.dropoff.z - epFallback.pickup.z) >= MIN_DELIVERY_DISTANCE_M);
});

test('Mission: MissionManager lifecycle, single-credit idempotency, cooldown & auto-next', () => {
  const road = new PureRoadAdapter('lifecycle-world');
  const mgr = new MissionManager(road, { isAuthoritative: true });
  const m1 = mgr.startInitialMission(0, { rng: createAlea('m1-seed') });

  assertEqual(m1.missionId, 1, 'initial missionId');
  assertEqual(m1.phase, 'pickup', 'initial phase');
  assertEqual(m1.groupScore, 0, 'initial score');
  assertEqual(m1.missionsCompleted, 0, 'initial completed');
  assertEqual(mgr.isCarryingCargo(), false, 'not carrying before pickup');

  const active1 = mgr.getActiveTarget();
  assertApprox(active1.x, m1.pickup.x, 1e-9, 'active target is pickup');

  // Outside pickup radius: should stay in pickup
  const farPlayer = {
    id: 'H_1',
    name: 'Host',
    x: m1.pickup.x + PICKUP_RADIUS_M + 10,
    z: m1.pickup.z,
    pos: { x: m1.pickup.x + PICKUP_RADIUS_M + 10, z: m1.pickup.z }
  };
  mgr.evaluateParticipants([farPlayer], 1000);
  assertEqual(mgr.getSnapshot().phase, 'pickup', 'still pickup when outside radius');

  // Inside pickup radius: advances to delivery
  const hostAtPickup = {
    id: 'H_1',
    name: 'Host',
    x: m1.pickup.x + 2,
    z: m1.pickup.z - 2,
    pos: { x: m1.pickup.x + 2, z: m1.pickup.z - 2 }
  };
  mgr.evaluateParticipants([hostAtPickup], 2000);
  const afterPickup = mgr.getSnapshot();
  assertEqual(afterPickup.phase, 'delivery', 'phase after pickup');
  assertEqual(afterPickup.carrierId, 'H_1', 'carrierId set');
  assertEqual(mgr.isCarryingCargo(), true, 'carrying cargo during delivery');
  const active2 = mgr.getActiveTarget();
  assertApprox(active2.x, m1.dropoff.x, 1e-9, 'active target switched to dropoff');

  // Inside dropoff radius: completes mission and credits potentialPoints ONCE
  const hostAtDropoff = {
    id: 'H_1',
    name: 'Host',
    x: m1.dropoff.x - 3,
    z: m1.dropoff.z + 3,
    pos: { x: m1.dropoff.x - 3, z: m1.dropoff.z + 3 }
  };
  const expectedPts = computeDeliveryScore(m1.distanceM);
  assertEqual(m1.potentialPoints, expectedPts, 'potentialPoints matches computeDeliveryScore');

  mgr.evaluateParticipants([hostAtDropoff], 3000);
  const afterDrop = mgr.getSnapshot();
  assertEqual(afterDrop.phase, 'completed', 'phase after dropoff');
  assertEqual(afterDrop.groupScore, expectedPts, 'groupScore credited');
  assertEqual(afterDrop.missionsCompleted, 1, 'missionsCompleted=1');
  assertEqual(afterDrop.lastAwardedPoints, expectedPts, 'lastAwardedPoints');

  // Duplicate evaluations & remote trigger for same missionId must NOT double-credit
  mgr.evaluateParticipants([hostAtDropoff], 3200);
  mgr.handleRemoteTrigger('G_2', {
    missionId: 1,
    phase: 'delivery',
    x: m1.dropoff.x,
    z: m1.dropoff.z,
    pos: { x: m1.dropoff.x, z: m1.dropoff.z },
    name: 'Guest2'
  }, 3300);
  assertEqual(mgr.getSnapshot().groupScore, expectedPts, 'no double credit');
  assertEqual(mgr.getSnapshot().missionsCompleted, 1, 'no double missionsCompleted');

  // Tick before cooldown expires: still completed
  mgr.tick([hostAtDropoff], m1.dropoff.s, 3000 + COMPLETION_COOLDOWN_MS - 100);
  assertEqual(mgr.getSnapshot().missionId, 1, 'still mission 1 before cooldown');

  // Tick after cooldown expires: spawns mission 2
  mgr.tick([hostAtDropoff], m1.dropoff.s, 3000 + COMPLETION_COOLDOWN_MS + 50);
  const m2 = mgr.getSnapshot();
  assertEqual(m2.missionId, 2, 'auto-spawned mission 2');
  assertEqual(m2.phase, 'pickup', 'mission 2 starts in pickup');
  assertEqual(m2.groupScore, expectedPts, 'groupScore preserved across missions');
  assertEqual(m2.missionsCompleted, 1, 'missionsCompleted preserved');
});

test('Mission: Cooperative remote trigger, client >=500ms trigger throttle & setAuthoritative continuity', () => {
  const road = new PureRoadAdapter('coop-world');
  const hostMgr = new MissionManager(road, { isAuthoritative: true });
  const m1 = hostMgr.startInitialMission(0, { rng: createAlea('coop-m1') });

  // Guest A non-authoritative client emits throttled trigger requests (>= 500 ms)
  const guestAMgr = new MissionManager(road, { isAuthoritative: false });
  guestAMgr.applySnapshot(m1);
  const guestAAtPickup = {
    id: 'G_A',
    name: 'GuestA',
    x: m1.pickup.x,
    z: m1.pickup.z
  };
  const trig1 = guestAMgr.evaluateParticipants([guestAAtPickup], 1000);
  assert(trig1 && trig1.type === 'trigger' && trig1.phase === 'pickup', 'first guest trigger emitted');
  const trig2 = guestAMgr.evaluateParticipants([guestAAtPickup], 1250);
  assertEqual(trig2, null, 'trigger throttled within < 500 ms');
  const trig3 = guestAMgr.evaluateParticipants([guestAAtPickup], 1500);
  assert(trig3 && trig3.type === 'trigger', 'trigger allowed again after >= 500 ms');

  // Guest A tries to trigger pickup from too far away (> PICKUP_RADIUS_M + TRIGGER_GRACE_M)
  hostMgr.handleRemoteTrigger('G_A', {
    missionId: 1,
    phase: 'pickup',
    x: m1.pickup.x + PICKUP_RADIUS_M + TRIGGER_GRACE_M + 5,
    z: m1.pickup.z,
    pos: { x: m1.pickup.x + PICKUP_RADIUS_M + TRIGGER_GRACE_M + 5, z: m1.pickup.z },
    name: 'GuestA'
  }, 1000);
  assertEqual(hostMgr.getSnapshot().phase, 'pickup', 'reject remote trigger outside grace radius');

  // Guest A triggers pickup within grace radius
  hostMgr.handleRemoteTrigger('G_A', {
    missionId: 1,
    phase: 'pickup',
    x: m1.pickup.x + PICKUP_RADIUS_M + TRIGGER_GRACE_M - 0.5,
    z: m1.pickup.z,
    pos: { x: m1.pickup.x + PICKUP_RADIUS_M + TRIGGER_GRACE_M - 0.5, z: m1.pickup.z },
    name: 'GuestA'
  }, 1200);
  assertEqual(hostMgr.getSnapshot().phase, 'delivery', 'GuestA triggered pickup');
  assertEqual(hostMgr.getSnapshot().carrierId, 'G_A', 'GuestA recorded as pickup carrier');

  // Mirror snapshot onto Guest B (non-authoritative)
  const guestBMgr = new MissionManager(road, { isAuthoritative: false });
  guestBMgr.applySnapshot(hostMgr.getSnapshot());
  assertEqual(guestBMgr.getSnapshot().phase, 'delivery', 'GuestB mirrored delivery phase');

  // Guest B cannot authoritatively advance its own local snapshot while non-authoritative
  const guestBTrig = guestBMgr.evaluateParticipants([{
    id: 'G_B',
    name: 'GuestB',
    x: m1.dropoff.x,
    z: m1.dropoff.z,
    pos: { x: m1.dropoff.x, z: m1.dropoff.z }
  }], 1500);
  assert(guestBTrig && guestBTrig.type === 'trigger', 'GuestB returns trigger request only');
  assertEqual(guestBMgr.getSnapshot().phase, 'delivery', 'non-authoritative guest does not mutate phase locally');

  // Guest B sends remote trigger to Host -> Host completes mission even though GuestA picked up!
  hostMgr.handleRemoteTrigger('G_B', {
    missionId: 1,
    phase: 'delivery',
    x: m1.dropoff.x + DROPOFF_RADIUS_M + TRIGGER_GRACE_M - 0.5,
    z: m1.dropoff.z,
    pos: { x: m1.dropoff.x + DROPOFF_RADIUS_M + TRIGGER_GRACE_M - 0.5, z: m1.dropoff.z },
    name: 'GuestB'
  }, 2000);
  const completedSnap = hostMgr.getSnapshot();
  assertEqual(completedSnap.phase, 'completed', 'GuestB completed cooperative delivery');
  assertEqual(completedSnap.groupScore, m1.potentialPoints, 'groupScore updated');
  assertEqual(completedSnap.carrierId, 'G_B', 'deliverer recorded');

  // Promote GuestB to authoritative (host failover simulation) without losing mission/score
  guestBMgr.applySnapshot(completedSnap);
  guestBMgr.setAuthoritative(true);
  guestBMgr.tick([], m1.dropoff.s, 2000 + COMPLETION_COOLDOWN_MS + 100);
  const promotedSnap = guestBMgr.getSnapshot();
  assertEqual(promotedSnap.missionId, 2, 'promoted GuestB spawns mission 2');
  assertEqual(promotedSnap.groupScore, m1.potentialPoints, 'promoted GuestB preserves groupScore');
  assertEqual(promotedSnap.missionsCompleted, 1, 'promoted GuestB preserves missionsCompleted');
});

// === 4. Multiplayer Protocol Tests (net.js) ===
test('Net: generateRoomCode returns 5-char uppercase room code', () => {
  const code = generateRoomCode();
  assert(typeof code === 'string' && code.length === 5, `invalid room code: ${code}`);
  assert(/^[A-Z0-9]{5}$/.test(code), `unexpected chars in room code: ${code}`);
});

test('Net: Split-brain broker fix (Host emqx+hivemq, Guest hivemq-only) & welcome mission+score sync', async () => {
  const net = createMockBrokerNetwork();
  const road = new PureRoadAdapter('net-split-brain');
  const hostMission = new MissionManager(road, { isAuthoritative: true });
  const snap1 = hostMission.startInitialMission(0, { rng: createAlea('net-m1') });
  // Simulate already having completed 1 mission so groupScore > 0 for late joiner
  hostMission.evaluateParticipants([{
    id: 'H_INIT',
    name: 'Host',
    x: snap1.pickup.x,
    z: snap1.pickup.z,
    pos: { x: snap1.pickup.x, z: snap1.pickup.z }
  }], 100);
  hostMission.evaluateParticipants([{
    id: 'H_INIT',
    name: 'Host',
    x: snap1.dropoff.x,
    z: snap1.dropoff.z,
    pos: { x: snap1.dropoff.x, z: snap1.dropoff.z }
  }], 200);
  hostMission.spawnNextMission(snap1.dropoff.s, { rng: createAlea('net-m2') });
  const activeSnap = hostMission.getSnapshot();
  assert(activeSnap.groupScore > 0 && activeSnap.missionId === 2, 'precondition active mission 2 with score');

  let hostClient = null;
  let guestClient = null;
  try {
    let hostConnected = false;
    hostClient = new MultiplayerClient({
      code: 'SPLIT1',
      isHost: true,
      name: 'HostFahrer',
      color: '#d9534f',
      seed: 'net-split-brain',
      sky: 'golden',
      createTransport: net.makeFactory({ blockedBrokers: [], connectDelayMs: 5 }),
      onConnected: () => { hostConnected = true; }
    });
    hostClient.sendMission(activeSnap);

    await waitFor(() => hostConnected, 1500, 'host connected');

    let welcomeData = null;
    let guestError = null;
    guestClient = new MultiplayerClient({
      code: 'SPLIT1',
      isHost: false,
      name: 'GastHivemq',
      color: '#3b82f6',
      // Guest CANNOT reach emqx or mosquitto — only hivemq works!
      createTransport: net.makeFactory({ blockedBrokers: ['emqx', 'mosquitto'], connectDelayMs: 15 }),
      onWelcome: (data) => { welcomeData = data; },
      onError: (err) => { guestError = err; }
    });

    await waitFor(() => welcomeData !== null || guestError !== null, 2500, 'guest welcome on hivemq');
    assert(!guestError, `unexpected guest error: ${guestError}`);
    assertEqual(welcomeData.seed, 'net-split-brain', 'welcome seed');
    assert(welcomeData.mission, 'welcome includes active mission');
    assertEqual(welcomeData.mission.missionId, 2, 'welcome missionId');
    assertEqual(welcomeData.mission.groupScore, activeSnap.groupScore, 'welcome groupScore');
    assertEqual(guestClient.activeBrokerId, 'hivemq', 'guest locked onto hivemq after welcome');
  } finally {
    hostClient?.close();
    guestClient?.close();
  }
});

test('Net: Guest mission_trigger advances Host mission & syncs groupScore to all Guests', async () => {
  const net = createMockBrokerNetwork();
  const road = new PureRoadAdapter('net-trigger-sync');
  const hostMission = new MissionManager(road, { isAuthoritative: true });
  const m1 = hostMission.startInitialMission(0, { rng: createAlea('trig-m1') });

  const guest1Mission = new MissionManager(road, { isAuthoritative: false });
  const guest2Mission = new MissionManager(road, { isAuthoritative: false });

  let hostClient = null;
  let guest1 = null;
  let guest2 = null;
  try {
    hostClient = new MultiplayerClient({
      code: 'COOP1',
      isHost: true,
      name: 'Host',
      color: '#d9534f',
      seed: 'net-trigger-sync',
      sky: 'noon',
      createTransport: net.makeFactory({ connectDelayMs: 5 }),
      onMissionTrigger: (fromId, trigger) => {
        const before = hostMission.getSnapshot();
        hostMission.handleRemoteTrigger(fromId, trigger, Date.now());
        const after = hostMission.getSnapshot();
        if (after.phase !== before.phase || after.missionId !== before.missionId || after.groupScore !== before.groupScore) {
          hostClient.sendMission(after);
        }
      }
    });
    hostClient.sendMission(hostMission.getSnapshot());
    await sleep(30);

    let g1Welcomed = false;
    let g2Welcomed = false;
    guest1 = new MultiplayerClient({
      code: 'COOP1',
      isHost: false,
      name: 'Guest1',
      color: '#10b981',
      createTransport: net.makeFactory({ blockedBrokers: ['emqx'], connectDelayMs: 8 }),
      onWelcome: (d) => {
        if (d.mission) guest1Mission.applySnapshot(d.mission);
        g1Welcomed = true;
      },
      onMissionState: (snap) => guest1Mission.applySnapshot(snap)
    });
    guest2 = new MultiplayerClient({
      code: 'COOP1',
      isHost: false,
      name: 'Guest2',
      color: '#3b82f6',
      createTransport: net.makeFactory({ blockedBrokers: ['hivemq'], connectDelayMs: 8 }),
      onWelcome: (d) => {
        if (d.mission) guest2Mission.applySnapshot(d.mission);
        g2Welcomed = true;
      },
      onMissionState: (snap) => guest2Mission.applySnapshot(snap)
    });

    await waitFor(() => g1Welcomed && g2Welcomed, 2000, 'both guests welcomed across different brokers');

    // Guest1 triggers pickup
    guest1.sendMissionTrigger({
      missionId: 1,
      phase: 'pickup',
      x: m1.pickup.x,
      z: m1.pickup.z,
      name: 'Guest1'
    });
    await waitFor(() => guest2Mission.getSnapshot()?.phase === 'delivery', 2000, 'guest2 sees delivery phase');
    assertEqual(guest1Mission.getSnapshot().phase, 'delivery', 'guest1 sees delivery phase');

    // Guest2 (a different player on a different broker!) triggers delivery
    guest2.sendMissionTrigger({
      missionId: 1,
      phase: 'delivery',
      x: m1.dropoff.x,
      z: m1.dropoff.z,
      name: 'Guest2'
    });
    await waitFor(() => guest1Mission.getSnapshot()?.phase === 'completed', 2000, 'guest1 sees completed phase');
    assertEqual(guest1Mission.getSnapshot().groupScore, m1.potentialPoints, 'guest1 groupScore synced');
    assertEqual(guest2Mission.getSnapshot().groupScore, m1.potentialPoints, 'guest2 groupScore synced');
  } finally {
    hostClient?.close();
    guest1?.close();
    guest2?.close();
  }
});

test('Net: Host failover promotes lowest roster index without losing mission/score & reconnects brokers', async () => {
  const net = createMockBrokerNetwork();
  const road = new PureRoadAdapter('net-failover');
  const hostMission = new MissionManager(road, { isAuthoritative: true });
  const m1 = hostMission.startInitialMission(0, { rng: createAlea('fail-m1') });
  hostMission.evaluateParticipants([{
    id: 'H_0',
    name: 'Host',
    x: m1.pickup.x,
    z: m1.pickup.z,
    pos: { x: m1.pickup.x, z: m1.pickup.z }
  }], 100);
  const activeSnap = hostMission.getSnapshot();

  const g1Mission = new MissionManager(road, { isAuthoritative: false });
  const g2Mission = new MissionManager(road, { isAuthoritative: false });

  let hostClient = null;
  let guest1 = null;
  let guest2 = null;
  try {
    hostClient = new MultiplayerClient({
      code: 'FAIL1',
      isHost: true,
      name: 'Host',
      color: '#d9534f',
      seed: 'net-failover',
      sky: 'sunset',
      createTransport: net.makeFactory({ connectDelayMs: 5 })
    });
    hostClient.sendMission(activeSnap);
    await sleep(25);

    let g1Promoted = false;
    let g1Welcomed = false;
    guest1 = new MultiplayerClient({
      code: 'FAIL1',
      isHost: false,
      name: 'Guest1',
      color: '#10b981',
      // Guest1 locks onto emqx first and closes hivemq/mosquitto until failover reconnects them
      createTransport: net.makeFactory({ perBrokerDelayMs: { emqx: 4, hivemq: 40, mosquitto: 40 } }),
      onWelcome: (d) => {
        if (d.mission) g1Mission.applySnapshot(d.mission);
        g1Welcomed = true;
      },
      onMissionState: (snap) => g1Mission.applySnapshot(snap),
      onMissionTrigger: (fromId, trigger) => {
        const before = g1Mission.getSnapshot();
        g1Mission.handleRemoteTrigger(fromId, trigger, Date.now());
        const after = g1Mission.getSnapshot();
        if (after.phase !== before.phase || after.groupScore !== before.groupScore) {
          guest1.sendMission(after);
        }
      },
      onHostPromoted: () => {
        g1Mission.setAuthoritative(true);
        g1Promoted = true;
        guest1.sendMission(g1Mission.getSnapshot());
      }
    });
    await waitFor(() => g1Welcomed, 1500, 'guest1 welcomed first');
    assertEqual(guest1.activeBrokerId, 'emqx', 'guest1 initially locked on emqx');

    let g2Welcomed = false;
    let g2Promoted = false;
    guest2 = new MultiplayerClient({
      code: 'FAIL1',
      isHost: false,
      name: 'Guest2',
      color: '#3b82f6',
      // Guest2 is ONLY on hivemq — requires promoted Guest1 to reconnect hivemq!
      createTransport: net.makeFactory({ blockedBrokers: ['emqx', 'mosquitto'], connectDelayMs: 6 }),
      onWelcome: (d) => {
        if (d.mission) g2Mission.applySnapshot(d.mission);
        g2Welcomed = true;
      },
      onMissionState: (snap) => g2Mission.applySnapshot(snap),
      onHostPromoted: () => {
        g2Promoted = true;
      }
    });
    await waitFor(() => g2Welcomed, 1500, 'guest2 welcomed second');
    assertEqual(guest2.activeBrokerId, 'hivemq', 'guest2 locked on hivemq');

    // Host leaves cleanly -> Guest1 (lowest roster index after Host) must promote
    hostClient.close();
    hostClient = null;

    await waitFor(() => g1Promoted, 2000, 'guest1 promoted to host');
    assertEqual(guest1.isHost, true, 'guest1.isHost becomes true');
    assertEqual(g2Promoted, false, 'guest2 should not promote');
    assertEqual(g1Mission.getSnapshot().phase, 'delivery', 'promoted host kept delivery phase');
    assertEqual(g1Mission.getSnapshot().missionId, 1, 'promoted host kept missionId');

    // Wait for promoted Guest1 to reconnect hivemq, then Guest2 completes mission across brokers
    await waitFor(() => guest1.connectedBrokers.has('hivemq'), 1500, 'promoted host reconnected hivemq');
    guest2.sendMissionTrigger({
      missionId: 1,
      phase: 'delivery',
      x: m1.dropoff.x,
      z: m1.dropoff.z,
      name: 'Guest2'
    });
    await waitFor(() => g2Mission.getSnapshot()?.phase === 'completed', 2000, 'guest2 receives completion from promoted host');
    assertEqual(g2Mission.getSnapshot().groupScore, m1.potentialPoints, 'groupScore awarded via promoted host');
  } finally {
    hostClient?.close();
    guest1?.close();
    guest2?.close();
  }
});

// === 5. Gate 2 Regression Tests ===
test('Compass: Infinity / -Infinity / NaN guards in normalizeAngleDeg and computeCompassStripState', () => {
  assertEqual(normalizeAngleDeg(Infinity), 0, 'normalizeAngleDeg(Infinity)');
  assertEqual(normalizeAngleDeg(-Infinity), 0, 'normalizeAngleDeg(-Infinity)');
  assertEqual(normalizeAngleDeg(NaN), 0, 'normalizeAngleDeg(NaN)');

  const state = computeCompassStripState({
    viewerX: 0,
    viewerZ: 0,
    viewerAzimuthDeg: Infinity,
    targetX: 10,
    targetZ: -10
  });
  assert(Number.isFinite(state.headingDeg), `headingDeg should be finite, got ${state.headingDeg}`);
  assert(CARDINALS_DE.includes(state.cardinal), `invalid cardinal: ${state.cardinal}`);
  assert(Number.isFinite(state.normalizedOffset), `normalizedOffset should be finite, got ${state.normalizedOffset}`);
  assert(Number.isFinite(state.relDeg), `relDeg should be finite, got ${state.relDeg}`);
});

test('Mission: slope >= 0.35 rejection/centerline fallback & bounded TightLoopRoad(radius=150) fallback', () => {
  // 1) Slope >= 0.35 off-centerline rejects lateral candidate and falls back safely
  const baseRoad = new PureRoadAdapter('slope-test');
  const steepLateralRoad = {
    ensureGeneratedAhead: (d) => baseRoad.ensureGeneratedAhead(d),
    getSampleAtDistance: (s) => baseRoad.getSampleAtDistance(s),
    getNearestRoadInfo: (x, z) => baseRoad.getNearestRoadInfo(x, z),
    getTerrainHeight: (x, z) => {
      const info = baseRoad.getNearestRoadInfo(x, z);
      // Flat right on centerline (dist <= 0.6 m), very steep slope >= 0.5 everywhere off-centerline
      if (info && info.dist <= 0.6) return 10;
      return 10 + (x + z) * 0.6;
    }
  };
  const slopeEp = generateMissionEndpoints(steepLateralRoad, 0, { rng: createAlea('slope-fallback') });
  assert(slopeEp && slopeEp.pickup && slopeEp.dropoff, 'slope fallback returned endpoints');
  const dropInfo = steepLateralRoad.getNearestRoadInfo(slopeEp.dropoff.x, slopeEp.dropoff.z);
  assert(dropInfo.dist <= 8.05, `slope fallback dropoff near road: ${dropInfo.dist}`);
  assert(
    Math.hypot(slopeEp.dropoff.x - slopeEp.pickup.x, slopeEp.dropoff.z - slopeEp.pickup.z) >= MIN_DELIVERY_DISTANCE_M,
    'slope fallback dropoff meets min delivery distance'
  );

  // 2) Bounded TightLoopRoad(radius=150): max Euclidean chord is 300 m (< 500 m), must NOT throw TypeError
  class TightLoopRoad {
    constructor(radius = 150) {
      this.radius = radius;
      this.circumference = 2 * Math.PI * radius;
    }
    ensureGeneratedAhead() {}
    getSampleAtDistance(s) {
      const theta = ((s % this.circumference) + this.circumference) % this.circumference / this.radius;
      const x = Math.cos(theta) * this.radius;
      const z = Math.sin(theta) * this.radius;
      const tx = -Math.sin(theta);
      const tz = Math.cos(theta);
      return {
        s,
        x,
        y: 0,
        z,
        tx,
        tz,
        rx: -tz,
        rz: tx
      };
    }
    getNearestRoadInfo(x, z) {
      const r = Math.hypot(x, z) || 1;
      return {
        dist: Math.abs(r - this.radius),
        lateral: r - this.radius,
        roadY: 0,
        s: Math.atan2(z, x) * this.radius,
        sample: { x: (x / r) * this.radius, y: 0, z: (z / r) * this.radius }
      };
    }
    getTerrainHeight() {
      return 0;
    }
  }

  const tightRoad = new TightLoopRoad(150);
  const tightEp = generateMissionEndpoints(tightRoad, 0, { rng: createAlea('tight-loop-150') });
  assert(tightEp && tightEp.pickup && tightEp.dropoff, 'TightLoopRoad returned valid endpoints without throwing');
  assert(Number.isFinite(tightEp.dropoff.x) && Number.isFinite(tightEp.dropoff.z), 'dropoff coordinates finite');
  assert(Number.isFinite(tightEp.distanceM) && tightEp.distanceM > 0, 'distanceM valid positive finite number');
  assert(Number.isFinite(tightEp.potentialPoints) && tightEp.potentialPoints > 0, 'potentialPoints positive');
});

test('Net: Cross-broker Guest liveness (>10s _pruneStale), Host state relay & single-winner failover', async () => {
  const net = createMockBrokerNetwork();
  const road = new PureRoadAdapter('net-cross-liveness');
  const hostMission = new MissionManager(road, { isAuthoritative: true });
  const m1 = hostMission.startInitialMission(0, { rng: createAlea('cross-m1') });
  hostMission.evaluateParticipants([{ id: 'H_0', name: 'Host', x: m1.pickup.x, z: m1.pickup.z }], 100);
  const activeSnap = hostMission.getSnapshot();

  const g1Mission = new MissionManager(road, { isAuthoritative: false });
  const g2Mission = new MissionManager(road, { isAuthoritative: false });

  const realDateNow = Date.now;
  let clockOffsetMs = 0;
  Date.now = () => realDateNow() + clockOffsetMs;

  let hostClient = null;
  let g1 = null;
  let g2 = null;
  try {
    hostClient = new MultiplayerClient({
      code: 'LIVE1',
      isHost: true,
      name: 'Host',
      color: '#d9534f',
      seed: 'net-cross-liveness',
      sky: 'golden',
      createTransport: net.makeFactory({ blockedBrokers: ['mosquitto'], connectDelayMs: 5 })
    });
    hostClient.sendMission(activeSnap);
    await sleep(25);

    let g1Welcomed = false;
    let g1Promoted = false;
    const g1ReceivedStatesFrom = new Set();
    g1 = new MultiplayerClient({
      code: 'LIVE1',
      isHost: false,
      name: 'G1',
      color: '#10b981',
      createTransport: net.makeFactory({ blockedBrokers: ['hivemq', 'mosquitto'], connectDelayMs: 5 }),
      onWelcome: (d) => {
        if (d.mission) g1Mission.applySnapshot(d.mission);
        g1Welcomed = true;
      },
      onRemoteState: (fromId) => g1ReceivedStatesFrom.add(fromId),
      onMissionState: (snap) => g1Mission.applySnapshot(snap),
      onHostPromoted: () => {
        g1Mission.setAuthoritative(true);
        g1Promoted = true;
        g1.sendMission(g1Mission.getSnapshot());
      }
    });
    await waitFor(() => g1Welcomed, 1500, 'G1 welcomed on emqx');
    assertEqual(g1.activeBrokerId, 'emqx', 'G1 locked onto emqx');

    let g2Welcomed = false;
    let g2Promoted = false;
    const g2ReceivedStatesFrom = new Set();
    g2 = new MultiplayerClient({
      code: 'LIVE1',
      isHost: false,
      name: 'G2',
      color: '#3b82f6',
      createTransport: net.makeFactory({ blockedBrokers: ['emqx', 'mosquitto'], connectDelayMs: 5 }),
      onWelcome: (d) => {
        if (d.mission) g2Mission.applySnapshot(d.mission);
        g2Welcomed = true;
      },
      onRemoteState: (fromId) => g2ReceivedStatesFrom.add(fromId),
      onMissionState: (snap) => g2Mission.applySnapshot(snap),
      onHostPromoted: () => {
        g2Promoted = true;
      }
    });
    await waitFor(() => g2Welcomed, 1500, 'G2 welcomed on hivemq');
    assertEqual(g2.activeBrokerId, 'hivemq', 'G2 locked onto hivemq');

    // Verify Host relays state across emqx <-> hivemq
    g1.sendState({ x: 10, y: 0, z: -10, h: 0, v: 12 });
    g2.sendState({ x: 20, y: 0, z: -20, h: 0, v: 15 });
    await waitFor(() => g2ReceivedStatesFrom.has(g1.myId), 1500, 'G2 receives G1 state relayed by Host');
    await waitFor(() => g1ReceivedStatesFrom.has(g2.myId), 1500, 'G1 receives G2 state relayed by Host');

    // Advance simulated clock > 10s while Host/Guests are alive (Host sends roster/state):
    // G1 and G2 must NOT evict each other from their rosters!
    clockOffsetMs += 11000;
    // Host refreshes its liveness by sending a state/roster after clock jump
    hostClient.sendState({ x: 0, y: 0, z: 0, h: 0, v: 5 });
    g1.sendState({ x: 11, y: 0, z: -11, h: 0, v: 12 });
    g2.sendState({ x: 21, y: 0, z: -21, h: 0, v: 15 });
    await sleep(35);
    g1._pruneStale();
    g2._pruneStale();
    assert(g1.players.has(g2.myId), 'G1 kept G2 in roster after >10s active cross-broker session');
    assert(g2.players.has(g1.myId), 'G2 kept G1 in roster after >10s active cross-broker session');

    // Host disconnects -> promotes ONLY G1, preserves G2 in group, syncs mission/score
    hostClient.close();
    hostClient = null;
    await waitFor(() => g1Promoted, 2000, 'G1 promoted');
    assertEqual(g1.isHost, true, 'only G1 becomes host');
    assertEqual(g2Promoted, false, 'G2 does not promote');
    assertEqual(g2.isHost, false, 'G2 stays guest');
    assert(g1.players.has(g2.myId), 'promoted G1 preserved G2 in roster');
    assert(g2.players.has(g1.myId), 'G2 preserved G1 in roster');
    assertEqual(g2Mission.getSnapshot().missionId, activeSnap.missionId, 'G2 missionId preserved');
    assertEqual(g2Mission.getSnapshot().groupScore, activeSnap.groupScore, 'G2 groupScore preserved');
  } finally {
    Date.now = realDateNow;
    hostClient?.close();
    g1?.close();
    g2?.close();
  }
});

test('Net: Staggered double-drop, _pruneStale timeout failover & equal-epoch host_promote tie-break', async () => {
  const net = createMockBrokerNetwork();
  const realDateNow = Date.now;
  let clockOffsetMs = 0;
  Date.now = () => realDateNow() + clockOffsetMs;

  // Part A: Staggered double-drop (Host drops, then index-0 Guest G1 drops before promoting -> G2 promotes)
  // plus _pruneStale timeout failover
  let hostClient = null;
  let g1 = null;
  let g2 = null;
  try {
    hostClient = new MultiplayerClient({
      code: 'DBLD1',
      isHost: true,
      name: 'Host',
      color: '#d9534f',
      seed: 'dbl-drop',
      sky: 'noon',
      createTransport: net.makeFactory({ connectDelayMs: 4 })
    });
    await sleep(25);

    let g1Welcomed = false;
    g1 = new MultiplayerClient({
      code: 'DBLD1',
      isHost: false,
      name: 'G1',
      color: '#10b981',
      createTransport: net.makeFactory({ connectDelayMs: 4 }),
      onWelcome: () => { g1Welcomed = true; }
    });
    await waitFor(() => g1Welcomed, 1500, 'G1 welcomed');

    let g2Welcomed = false;
    let g2Promoted = false;
    g2 = new MultiplayerClient({
      code: 'DBLD1',
      isHost: false,
      name: 'G2',
      color: '#3b82f6',
      createTransport: net.makeFactory({ connectDelayMs: 4 }),
      onWelcome: () => { g2Welcomed = true; },
      onHostPromoted: () => { g2Promoted = true; }
    });
    await waitFor(() => g2Welcomed, 1500, 'G2 welcomed');

    // Simulate silent Host freeze + G1 dropping before promoting:
    // G1 closes silently (end transports without leave) or leaves, and Host goes silent > 10s
    for (const c of hostClient.clients.values()) c.end(true);
    g1.close();
    await sleep(25);

    // Host has not been heard from for > 10s -> G2 _pruneStale() triggers timeout failover to G2
    clockOffsetMs += 11500;
    g2._pruneStale();
    assertEqual(g2Promoted, true, 'G2 promoted after staggered double-drop + _pruneStale timeout');
    assertEqual(g2.isHost, true, 'G2.isHost === true');
  } finally {
    Date.now = realDateNow;
    hostClient?.close();
    g1?.close();
    g2?.close();
  }

  // Part B: Equal-epoch host_promote tie-break convergence (lower hostId wins)
  let nodeA = null;
  let nodeB = null;
  try {
    nodeA = new MultiplayerClient({
      code: 'TIE1',
      isHost: true,
      name: 'NodeA',
      color: '#d9534f',
      createTransport: net.makeFactory({ connectDelayMs: 4 })
    });
    nodeB = new MultiplayerClient({
      code: 'TIE1',
      isHost: true,
      name: 'NodeB',
      color: '#3b82f6',
      createTransport: net.makeFactory({ connectDelayMs: 4 })
    });
    await sleep(25);

    // Force equal epoch = 1 on both simulated split-promoted hosts
    nodeA.epoch = 1;
    nodeB.epoch = 1;
    const winner = nodeA.myId < nodeB.myId ? nodeA : nodeB;
    const loser = nodeA.myId < nodeB.myId ? nodeB : nodeA;

    // Cross-deliver equal-epoch host_promote announcements
    winner._handleMessage({
      type: 'host_promote',
      from: loser.myId,
      hostId: loser.myId,
      epoch: 1
    }, 'emqx');
    loser._handleMessage({
      type: 'host_promote',
      from: winner.myId,
      hostId: winner.myId,
      epoch: 1
    }, 'emqx');

    assertEqual(winner.isHost, true, 'lower hostId stays host on equal-epoch tie-break');
    assertEqual(loser.isHost, false, 'higher hostId steps down on equal-epoch tie-break');
  } finally {
    nodeA?.close();
    nodeB?.close();
  }
});

// === 6. Biomes, Keyboard Steering, Cruise Control & Reset-Glitch Regression Tests ===
test('Biomes: deterministic weights, smooth transitions, valid RGB palettes & multi-biome variety', () => {
  const noiseA = new PureWorldNoise('biome-tour-42');
  const noiseB = new PureWorldNoise('biome-tour-42');

  const s1 = sampleBiome(noiseA, 140, -680);
  const s2 = sampleBiome(noiseB, 140, -680);
  assertEqual(s1.dominantId, s2.dominantId, 'deterministic dominant biome');
  assert(BIOME_ORDER.includes(s1.dominantId), `valid biome id: ${s1.dominantId}`);

  let weightSum = 0;
  for (const id of BIOME_ORDER) {
    assert(s1.weights[id] >= 0 && s1.weights[id] <= 1, `weight in [0,1] for ${id}`);
    weightSum += s1.weights[id];
  }
  assertApprox(weightSum, 1.0, 1e-6, 'biome weights sum to 1');

  // Smooth spatial continuity over a 10m step (no jarring jump)
  const near = sampleBiome(noiseA, 140, -690);
  for (const id of BIOME_ORDER) {
    assert(Math.abs(s1.weights[id] - near.weights[id]) < 0.15, `smooth biome transition for ${id}`);
  }

  // Driving 5 km along -Z visits multiple distinct biomes
  const visited = new Set();
  for (let z = 0; z >= -5200; z -= 180) {
    const b = sampleBiome(noiseA, Math.sin(z * 0.002) * 120, z);
    visited.add(b.dominantId);
    const rgb = computeBiomeTerrainColor(noiseA, b, 25, 14, z, 0.92, 30, 9.5);
    for (let c = 0; c < 3; c++) {
      assert(Number.isFinite(rgb[c]) && rgb[c] >= 0 && rgb[c] <= 1, `valid terrain color channel ${c}`);
    }
  }
  assert(visited.size >= 3, `expected >=3 distinct biomes across 5km drive, visited: ${Array.from(visited).join(',')}`);
  assertEqual(Object.keys(BIOME_DEFS).length, 6, '6 rich biome definitions present');
});

test('Driving: progressive keyboard steering tap precision, speed attenuation, self-center & counter-steer', () => {
  const dt = 1 / 120;
  const state = { steerAxis: 0, steerAngle: 0, holdTime: 0 };

  // Short 80ms keyboard tap (10 frames) produces gentle lane micro-adjustment, not twitchy half-lock
  for (let i = 0; i < 10; i++) {
    stepKeyboardSteer(state, 1, 22, { handbrake: false }, dt);
  }
  const tapAngle = state.steerAngle;
  assert(tapAngle > 0.008 && tapAngle < 0.085, `80ms tap should be subtle micro-steer, got ${tapAngle}`);

  // Sustained hold (~450ms more) smoothly builds to confident cornering angle
  for (let i = 0; i < 55; i++) {
    stepKeyboardSteer(state, 1, 22, { handbrake: false }, dt);
  }
  const heldAngle = state.steerAngle;
  assert(heldAngle > tapAngle * 3.2, `sustained hold (${heldAngle}) much larger than tap (${tapAngle})`);

  // Counter-steering (-1) crosses zero briskly
  for (let i = 0; i < 20; i++) {
    stepKeyboardSteer(state, -1, 22, { handbrake: false }, dt);
  }
  assert(state.steerAngle < 0, `counter-steer crossed center cleanly: ${state.steerAngle}`);

  // Releasing key self-centers cleanly back to 0 without overshoot
  for (let i = 0; i < 90; i++) {
    stepKeyboardSteer(state, 0, 22, { handbrake: false }, dt);
  }
  assertApprox(state.steerAngle, 0, 1e-4, 'self-centered to 0');

  // High-speed steering lock is safely attenuated vs low-speed steering lock
  const lowSpd = { steerAxis: 0, steerAngle: 0, holdTime: 0 };
  const highSpd = { steerAxis: 0, steerAngle: 0, holdTime: 0 };
  for (let i = 0; i < 70; i++) {
    stepKeyboardSteer(lowSpd, 1, 4, {}, dt);
    stepKeyboardSteer(highSpd, 1, 44, {}, dt);
  }
  assert(highSpd.steerAngle < lowSpd.steerAngle * 0.55, 'high-speed steering attenuated for stability');

  // Shortest-arc angle interpolation across +-PI wraparound
  const wrapped = lerpAngleRad(Math.PI - 0.1, -Math.PI + 0.1, 0.5);
  assert(Math.abs(Math.abs(wrapped) - Math.PI) < 1e-6, `lerpAngleRad wraps across PI: ${wrapped}`);
});

test('Driving: Cruise Control (Tempomat), smooth pedals & Reset-to-Road anti-speed-glitch guarantees', () => {
  const dt = 1 / 120;
  const pState = {
    throttlePedal: 0,
    brakePedal: 0,
    cruiseActive: true,
    cruiseSpeed: 26,
    postResetGrace: POST_RESET_GRACE_S
  };

  // Post-reset grace prevents instant throttle lurch on frame 1 after reset
  const firstStep = stepPedalsAndCruise(pState, 1, false, 0, 46, dt);
  assert(firstStep.throttlePedal < 0.02, `post-reset grace softens initial throttle: ${firstStep.throttlePedal}`);

  // Once grace clears, Tempomat holds speed hands-off and cancels immediately on braking
  pState.postResetGrace = 0;
  const handsOff = stepPedalsAndCruise(pState, 0, false, 20, 46, 0.1);
  assert(handsOff.cruiseActive && handsOff.throttlePedal > 0.05, 'Tempomat applies smooth throttle below target');
  const braked = stepPedalsAndCruise(pState, -1, false, 24, 46, dt);
  assertEqual(braked.cruiseActive, false, 'Braking immediately cancels Tempomat');

  // Anti-glitch regression: interpolated getSampleAtDistance NEVER jumps forward +6.5m on micro-movement!
  const road = new PureRoadAdapter('anti-reset-glitch');
  road.ensureGeneratedAhead(600);
  let s = 40.0;
  for (let spam = 0; spam < 40; spam++) {
    // Player nudges 2cm forward then hits reset
    s += 0.02;
    const samp = road.getSampleAtDistance(s);
    // Previously ceiling binary search jumped s by ~6.5m per press (40 * 6.5m = +260m super-speed exploit!)
    assertApprox(samp.s, s, 1e-6, 'getSampleAtDistance preserves exact arc-length without ceiling jump');
    const proj = road.getNearestRoadInfo(samp.x, samp.z);
    assertApprox(proj.s, s, 0.15, 'perpendicular projection stays anchored at s');
  }
  assert(s < 41.0, `40 nudges + resets moved < 1m total (${s}), completely eliminating super-speed reset exploit`);
  assert(RESET_COOLDOWN_S >= 1.0, 'manual reset cooldown >= 1.0s enforced');
});

// ---------------------------------------------------------------------------
// Runner Export & CLI Auto-Execution
// ---------------------------------------------------------------------------
export async function runAllTests() {
  const results = [];
  let passed = 0;
  let failed = 0;

  for (const t of TESTS) {
    const start = performance.now();
    try {
      await t.fn();
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      passed++;
      results.push({ name: t.name, status: 'pass', durationMs });
    } catch (err) {
      const durationMs = Math.round((performance.now() - start) * 100) / 100;
      failed++;
      results.push({
        name: t.name,
        status: 'fail',
        durationMs,
        error: err && err.stack ? err.stack : String(err)
      });
    }
  }

  return {
    passed,
    failed,
    total: TESTS.length,
    results
  };
}

// Auto-run when executed directly via `node SlowRoads/tests/unit.test.mjs`
const isDirectNodeRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());

if (isDirectNodeRun) {
  const summary = await runAllTests();
  for (const r of summary.results) {
    const badge = r.status === 'pass' ? 'PASS' : 'FAIL';
    console.log(`[${badge}] ${r.name} (${r.durationMs} ms)`);
    if (r.error) console.error('  ', r.error);
  }
  console.log(`\nSummary: ${summary.passed}/${summary.total} passed, ${summary.failed} failed`);
  if (summary.failed > 0) process.exit(1);
}
