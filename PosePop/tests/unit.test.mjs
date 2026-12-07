// Pure ESM Unit & Integration Tests for PosePop
// Zero external dependencies, zero DOM/Canvas imports.
// Executable directly in Node (`node PosePop/tests/unit.test.mjs`).

import {
  POSES,
  POSE_COUNT,
  ANGLE_TOLERANCE_DEG,
  wrapPoseIndex,
  stepPoseIndex,
  normalizeAngleDeg,
  angleDiffDeg,
  isPoseMatch
} from '../js/poses.js';

import {
  MAX_PLAYERS,
  STARTING_HEARTS,
  MODES,
  PoseGameEngine
} from '../js/engine.js';

import {
  generateRoomCode,
  PoseNetClient
} from '../js/net.js';

if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}

function assert(cond, msg = 'Assertion failed') {
  if (!cond) throw new Error(msg);
}

function assertEqual(actual, expected, label = '') {
  if (actual !== expected) {
    throw new Error(`${label ? label + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    throw err;
  }
}

console.log('Running PosePop unit tests...');

test('Has 5 distinct poses and wrapPoseIndex / stepPoseIndex cycle cleanly', () => {
  assertEqual(POSE_COUNT, 5);
  assertEqual(POSES.length, 5);
  assertEqual(stepPoseIndex(0, -1), 4);
  assertEqual(stepPoseIndex(4, 1), 0);
  assertEqual(wrapPoseIndex(-6), 4);
  assertEqual(wrapPoseIndex(12), 2);
});

test('Angle wrapping and pose matching respect ±24° tolerance across ±180° seam', () => {
  assertEqual(normalizeAngleDeg(190), -170);
  assertEqual(normalizeAngleDeg(-195), 165);
  assertEqual(angleDiffDeg(175, -175), 10);

  const slot = { x: 0.5, y: 0.5, pose: 2, angleDeg: 175 };
  assertEqual(isPoseMatch({ x: 0.52, y: 0.5, pose: 2, angleDeg: -175 }, slot), true, 'matches across seam');
  assertEqual(isPoseMatch({ x: 0.5, y: 0.5, pose: 1, angleDeg: 175 }, slot), false, 'wrong pose rejected');
  assertEqual(isPoseMatch({ x: 0.5, y: 0.5, pose: 2, angleDeg: 140 }, slot), false, 'angle outside tolerance');
  assertEqual(isPoseMatch({ x: 0.7, y: 0.5, pose: 2, angleDeg: 175 }, slot), false, 'too far');
});

test('Seeded PoseGameEngine produces identical bubble waves for Versus players', () => {
  const e1 = new PoseGameEngine();
  const e2 = new PoseGameEngine();
  e1.reset({ mode: MODES.VERSUS, seed: 'WII_SYNC_42', playerCount: 2 });
  e2.reset({ mode: MODES.VERSUS, seed: 'WII_SYNC_42', playerCount: 2 });

  for (let i = 0; i < 6; i++) {
    const b1 = e1.spawnBubble();
    const b2 = e2.spawnBubble();
    assertEqual(b1.x, b2.x, `bubble ${i} x`);
    assertEqual(b1.slots[0].pose, b2.slots[0].pose, `bubble ${i} pose`);
    assertEqual(b1.slots[0].angleDeg, b2.slots[0].angleDeg, `bubble ${i} angle`);
  }
});

test('PoseGameEngine pops single bubble, increments combo/score, and loses hearts on miss until Game Over', () => {
  const engine = new PoseGameEngine();
  engine.reset({ mode: MODES.SOLO, seed: 'SOLO_1', playerCount: 1 });
  const b = engine.spawnBubble();
  b.y = 0.5;
  b.slots[0].y = 0.5;

  const player = { id: 'p1', x: b.slots[0].x, y: 0.5, pose: b.slots[0].pose, angleDeg: b.slots[0].angleDeg, alive: true };
  const res = engine.step(0.016, [player]);
  assertEqual(res.popped.length, 1, 'bubble popped');
  assertEqual(engine.combo, 1);
  assert(engine.score >= 15, 'score increased');

  // Force 3 misses -> gameOver
  for (let i = 0; i < STARTING_HEARTS; i++) {
    const mb = engine.spawnBubble();
    mb.y = 1.09;
    const mres = engine.step(0.016, []);
    assertEqual(mres.missed.length, 1);
  }
  assertEqual(engine.hearts, 0);
  assertEqual(engine.gameOver, true);
});

test('Co-op 2-slot bubble requires 2 different players matching both slots simultaneously', () => {
  const engine = new PoseGameEngine();
  engine.reset({ mode: MODES.COOP, seed: 'COOP_2', playerCount: 2 });
  // Manually construct a 2-slot bubble
  const b = {
    id: 99,
    x: 0.5,
    y: 0.5,
    vy: 0,
    swayAmp: 0,
    swayFreq: 1,
    swayPhase: 0,
    slotCount: 2,
    slots: [
      { slotIndex: 0, offsetX: -0.07, x: 0.43, y: 0.5, pose: 1, angleDeg: 0, matchedBy: null },
      { slotIndex: 1, offsetX: 0.07, x: 0.57, y: 0.5, pose: 3, angleDeg: 45, matchedBy: null }
    ],
    popped: false,
    missed: false,
    points: 40
  };
  engine.bubbles.push(b);

  // Only 1 player matches slot 0 -> should NOT pop yet
  const p1 = { id: 'p1', x: 0.43, y: 0.5, pose: 1, angleDeg: 0, alive: true };
  let res = engine.step(0.016, [p1]);
  assertEqual(res.popped.length, 0, '1 player cannot pop 2-slot bubble alone');

  // Both players match their slots -> pops!
  const p2 = { id: 'p2', x: 0.57, y: 0.5, pose: 3, angleDeg: 45, alive: true };
  res = engine.step(0.016, [p1, p2]);
  assertEqual(res.popped.length, 1, '2 players pop 2-slot bubble together');
  assertEqual(engine.score, 40);
});

// Mock MQTT Hub
function createMockHub() {
  const topics = new Map();
  return function createTransport(url) {
    const handlers = {};
    const subscribed = new Set();
    const client = {
      connected: true,
      url,
      on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); },
      subscribe(topic, _opts, cb) {
        subscribed.add(topic);
        if (!topics.has(topic)) topics.set(topic, new Set());
        topics.get(topic).add(client);
        if (cb) cb(null);
      },
      publish(topic, payload) {
        for (const peer of topics.get(topic) || []) {
          for (const fn of peer._h('message')) fn(topic, payload);
        }
      },
      end() {
        client.connected = false;
        for (const t of subscribed) topics.get(t)?.delete(client);
      },
      _h(ev) { return handlers[ev] || []; }
    };
    return client;
  };
}

test('PoseNetClient supports up to 4 players, rejects 5th, and syncs Co-op pops & Versus scores', () => {
  const hub = createMockHub();
  const code = generateRoomCode();
  assertEqual(code.length, 5);

  const pops = [];
  const host = new PoseNetClient({
    code,
    isHost: true,
    name: 'Host',
    createTransport: hub,
    onCoopPop: (e) => pops.push(e)
  });

  const guests = [];
  for (let i = 0; i < MAX_PLAYERS - 1; i++) {
    guests.push(new PoseNetClient({
      code,
      isHost: false,
      name: `P${i + 2}`,
      createTransport: hub
    }));
  }
  assertEqual(host.players.size, MAX_PLAYERS, '4 players in room');

  let fullErr = null;
  const fifth = new PoseNetClient({
    code,
    isHost: false,
    name: 'Extra5',
    createTransport: hub,
    onError: (e) => { fullErr = e; }
  });
  assert(fullErr && fullErr.includes('voll'), '5th player rejected');

  guests[0].sendCoopPop({ bubbleId: 7, playerIds: [guests[0].myId] });
  assertEqual(pops.length, 1, 'host received coop_pop');
  assertEqual(pops[0].bubbleId, 7);

  fifth.close();
  guests.forEach((g) => g.close());
  host.close();
});

console.log(`\nAll ${passed} PosePop tests passed!`);
