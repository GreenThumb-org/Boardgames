// Pure ESM Unit & Integration Tests for PosePop Tube-Flight
// Zero external dependencies, zero DOM/Canvas imports.
// Executable directly in Node (`node PosePop/tests/unit.test.mjs`).

import {
  POSES,
  POSE_COUNT,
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
  TubeGateEngine,
  evaluateSurvivalOutcome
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

console.log('Running PosePop Tube-Flight unit tests...');

test('5 poses cycle cleanly and angle wrapping works across ±180°', () => {
  assertEqual(POSE_COUNT, 5);
  assertEqual(POSES.length, 5);
  assertEqual(stepPoseIndex(0, -1), 4);
  assertEqual(stepPoseIndex(4, 1), 0);
  assertEqual(normalizeAngleDeg(195), -165);
  assertEqual(angleDiffDeg(175, -175), 10);
});

test('Seeded TubeGateEngine generates identical gates for all players in a room', () => {
  const e1 = new TubeGateEngine();
  const e2 = new TubeGateEngine();
  e1.reset({ mode: MODES.SURVIVAL, seed: 'TUBE_99', playerCount: 4 });
  e2.reset({ mode: MODES.SURVIVAL, seed: 'TUBE_99', playerCount: 4 });

  for (let i = 0; i < 6; i++) {
    const g1 = e1.spawnGate();
    const g2 = e2.spawnGate();
    assertEqual(g1.isDouble, g2.isDouble, `gate ${i} isDouble`);
    assertEqual(g1.holes[0].pose, g2.holes[0].pose, `gate ${i} pose`);
    assertEqual(g1.holes[0].angleDeg, g2.holes[0].angleDeg, `gate ${i} angle`);
  }
});

test('Player fits through gate only when pose, rotation angle, and position match', () => {
  const engine = new TubeGateEngine();
  engine.reset({ mode: MODES.SOLO, seed: 'FIT_1', playerCount: 1 });

  const gate = engine.spawnGate();
  const hole = gate.holes[0];
  gate.z = 0.005;

  // Matching pose, angle, and position -> PASS
  const goodPlayer = { x: hole.x, y: hole.y, pose: hole.pose, angleDeg: hole.angleDeg + 10 };
  const res1 = engine.step(0.05, goodPlayer);
  assertEqual(res1.passed.length, 1, 'passed gate');
  assertEqual(engine.score, 100);
  assertEqual(engine.hearts, STARTING_HEARTS);

  // Wrong angle -> BONK & lose 1 heart
  const g2 = engine.spawnGate();
  g2.z = 0.005;
  const badAnglePlayer = {
    x: g2.holes[0].x,
    y: g2.holes[0].y,
    pose: g2.holes[0].pose,
    angleDeg: normalizeAngleDeg(g2.holes[0].angleDeg + 90)
  };
  const res2 = engine.step(0.05, badAnglePlayer);
  assertEqual(res2.bonked.length, 1, 'bonked gate with wrong angle');
  assertEqual(engine.hearts, STARTING_HEARTS - 1);
});

test('evaluateSurvivalOutcome detects ongoing, single winner, tie, and all-lost', () => {
  // Ongoing: 2 alive
  assertEqual(evaluateSurvivalOutcome([
    { id: '1', name: 'A', alive: true, hearts: 2, score: 200, eliminatedAtGate: 0 },
    { id: '2', name: 'B', alive: true, hearts: 1, score: 100, eliminatedAtGate: 0 }
  ]), null, 'still ongoing');

  // Winner: 1 alive
  const win = evaluateSurvivalOutcome([
    { id: '1', name: 'A', alive: true, hearts: 1, score: 300, eliminatedAtGate: 0 },
    { id: '2', name: 'B', alive: false, hearts: 0, score: 200, eliminatedAtGate: 4 }
  ]);
  assertEqual(win.outcome, 'winner');
  assertEqual(win.winner.id, '1');

  // Tie: both eliminated on same gate with equal score > 0
  const tie = evaluateSurvivalOutcome([
    { id: '1', name: 'A', alive: false, hearts: 0, score: 300, eliminatedAtGate: 5 },
    { id: '2', name: 'B', alive: false, hearts: 0, score: 300, eliminatedAtGate: 5 }
  ]);
  assertEqual(tie.outcome, 'tie');

  // All lost with 0 score on same gate
  const allLost = evaluateSurvivalOutcome([
    { id: '1', name: 'A', alive: false, hearts: 0, score: 0, eliminatedAtGate: 3 },
    { id: '2', name: 'B', alive: false, hearts: 0, score: 0, eliminatedAtGate: 3 }
  ]);
  assertEqual(allLost.outcome, 'all_lost');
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

test('PoseNetClient handles 4-player tube room, rejects 5th, and syncs player stats', () => {
  const hub = createMockHub();
  const code = generateRoomCode();
  const stats = [];

  const host = new PoseNetClient({
    code,
    isHost: true,
    name: 'Host',
    createTransport: hub,
    onPlayerStat: (id, st) => stats.push({ id, st })
  });

  const guests = [];
  for (let i = 0; i < MAX_PLAYERS - 1; i++) {
    guests.push(new PoseNetClient({ code, isHost: false, name: `P${i + 2}`, createTransport: hub }));
  }
  assertEqual(host.players.size, MAX_PLAYERS);

  let errMsg = null;
  const extra = new PoseNetClient({ code, isHost: false, name: 'P5', createTransport: hub, onError: (e) => { errMsg = e; } });
  assert(errMsg && errMsg.includes('voll'), '5th player rejected');

  guests[0].sendPlayerStat({ score: 200, hearts: 0, alive: false, eliminatedAtGate: 5 });
  assertEqual(stats.length, 1);
  assertEqual(stats[0].st.eliminatedAtGate, 5);

  extra.close();
  guests.forEach((g) => g.close());
  host.close();
});

console.log(`\nAll ${passed} PosePop Tube-Flight tests passed!`);
