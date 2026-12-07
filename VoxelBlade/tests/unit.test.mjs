// Pure ESM Unit & Integration Tests for VoxelBlade
// Zero external dependencies, zero 'three' imports.
// Executable directly in Node (`node VoxelBlade/tests/unit.test.mjs`).

import {
  MAX_PLAYERS,
  WIN_SCORE,
  RESPAWN_DELAY_MS,
  SPAWN_SHIELD_MS,
  MODES,
  TEAMS,
  createLimbState,
  encodeLimbMask,
  decodeLimbMask,
  applyLimbHit,
  getMovementMultiplier,
  canDamage,
  autoBalanceTeams,
  MatchState
} from '../js/rules.js';

import {
  SWING_TYPES,
  PARRY_WINDOW_MS,
  chooseSwingType,
  computeBladeSegment,
  computeSwordPose,
  evaluateSwordStrike
} from '../js/combat.js';

import {
  ARENAS,
  PLAYER_RADIUS,
  PLAYER_HEIGHT,
  resolveArenaPhysics
} from '../js/arenaData.js';

import {
  generateRoomCode,
  MultiplayerClient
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

// ---------------------------------------------------------------------------
// 1. Rules & Limb Slicing Tests
// ---------------------------------------------------------------------------
console.log('Running VoxelBlade unit tests...');

test('Limb bitmask round-trip preserves all limbs and swordHand', () => {
  const limbs = createLimbState();
  limbs.rightArm = false;
  limbs.swordHand = 'left';
  limbs.leftLeg = false;
  const mask = encodeLimbMask(limbs);
  const decoded = decodeLimbMask(mask);
  assertEqual(decoded.head, true, 'head');
  assertEqual(decoded.torso, true, 'torso');
  assertEqual(decoded.rightArm, false, 'rightArm');
  assertEqual(decoded.leftArm, true, 'leftArm');
  assertEqual(decoded.leftLeg, false, 'leftLeg');
  assertEqual(decoded.rightLeg, true, 'rightLeg');
  assertEqual(decoded.swordHand, 'left', 'swordHand');
});

test('Head or torso hit causes instant elimination', () => {
  const h = createLimbState();
  const r1 = applyLimbHit(h, 'head');
  assertEqual(r1.eliminated, true);
  assertEqual(r1.detached, 'head');

  const t = createLimbState();
  const r2 = applyLimbHit(t, 'torso');
  assertEqual(r2.eliminated, true);
  assertEqual(r2.detached, 'torso');
});

test('Leg hits reduce speed to 0.56 on 1 leg, eliminate on 2nd leg', () => {
  const limbs = createLimbState();
  assertEqual(getMovementMultiplier(limbs), 1.0);

  const first = applyLimbHit(limbs, 'leftLeg');
  assertEqual(first.eliminated, false);
  assertEqual(first.detached, 'leftLeg');
  assertEqual(getMovementMultiplier(limbs), 0.56);

  // Hitting already-missing leg is ignored
  const dup = applyLimbHit(limbs, 'leftLeg');
  assertEqual(dup.ignored, true);

  const second = applyLimbHit(limbs, 'rightLeg');
  assertEqual(second.eliminated, true);
  assertEqual(second.reason, 'both_legs');
  assertEqual(getMovementMultiplier(limbs), 0);
});

test('Sword arm hit switches sword to off-hand; both arms lost eliminates', () => {
  const limbs = createLimbState();
  assertEqual(limbs.swordHand, 'right');

  const first = applyLimbHit(limbs, 'rightArm');
  assertEqual(first.eliminated, false);
  assertEqual(first.switchedHand, true);
  assertEqual(limbs.swordHand, 'left');

  const second = applyLimbHit(limbs, 'leftArm');
  assertEqual(second.eliminated, true);
  assertEqual(second.reason, 'both_arms');
});

test('canDamage blocks friendly fire in Teams mode and spawn-shielded targets', () => {
  const now = 10000;
  const a = { id: 'p1', alive: true, team: TEAMS.BLUE, spawnShieldUntil: 0 };
  const b = { id: 'p2', alive: true, team: TEAMS.BLUE, spawnShieldUntil: 0 };
  const c = { id: 'p3', alive: true, team: TEAMS.ORANGE, spawnShieldUntil: now + 1000 };

  assertEqual(canDamage(a, a, MODES.FFA, now), false, 'self');
  assertEqual(canDamage(a, b, MODES.TEAMS, now), false, 'same team');
  assertEqual(canDamage(a, b, MODES.FFA, now), true, 'FFA allows');
  assertEqual(canDamage(a, c, MODES.TEAMS, now), false, 'spawn shield');
  assertEqual(canDamage(a, c, MODES.TEAMS, now + 1500), true, 'shield expired');
});

test('autoBalanceTeams splits 6 players evenly 3 vs 3', () => {
  const list = [
    { id: '1', team: TEAMS.BLUE },
    { id: '2', team: TEAMS.BLUE },
    { id: '3', team: TEAMS.BLUE },
    { id: '4', team: TEAMS.BLUE },
    { id: '5', team: TEAMS.ORANGE },
    { id: '6', team: TEAMS.BLUE }
  ];
  autoBalanceTeams(list);
  const blue = list.filter((p) => p.team === TEAMS.BLUE).length;
  const orange = list.filter((p) => p.team === TEAMS.ORANGE).length;
  assertEqual(blue, 3, 'blue count');
  assertEqual(orange, 3, 'orange count');
});

test('MatchState FFA wins at 10 eliminations & handles 3s respawn', () => {
  const ms = new MatchState({ mode: MODES.FFA, arenaId: 'colosseum' });
  ms.syncRoster([
    { id: 'p1', name: 'Alpha', isHost: true },
    { id: 'p2', name: 'Beta', isHost: false }
  ]);
  const t0 = 1000;
  ms.startMatch(t0);

  for (let i = 0; i < WIN_SCORE - 1; i++) {
    const info = ms.recordElimination('p1', 'p2', 'torso', t0 + i * 4000);
    assertEqual(info.matchEnded, false);
    const resp = ms.processRespawns(t0 + i * 4000 + RESPAWN_DELAY_MS);
    assertEqual(resp.length, 1);
    assertEqual(resp[0].id, 'p2');
  }

  const finalElim = ms.recordElimination('p1', 'p2', 'head', t0 + 40000);
  assertEqual(finalElim.matchEnded, true);
  assertEqual(finalElim.winner.id, 'p1');
  assertEqual(ms.phase, 'ended');
});

test('MatchState Teams sums team eliminations to win at 10', () => {
  const ms = new MatchState({ mode: MODES.TEAMS, arenaId: 'jumppad' });
  ms.syncRoster([
    { id: 'b1', name: 'B1', team: TEAMS.BLUE, isHost: true },
    { id: 'b2', name: 'B2', team: TEAMS.BLUE, isHost: false },
    { id: 'o1', name: 'O1', team: TEAMS.ORANGE, isHost: false }
  ]);
  const t0 = 5000;
  ms.startMatch(t0);

  for (let i = 0; i < 5; i++) {
    ms.recordElimination('b1', 'o1', 'torso', t0 + i * 5000);
    ms.processRespawns(t0 + i * 5000 + RESPAWN_DELAY_MS);
  }
  for (let i = 0; i < 4; i++) {
    ms.recordElimination('b2', 'o1', 'torso', t0 + 30000 + i * 5000);
    ms.processRespawns(t0 + 30000 + i * 5000 + RESPAWN_DELAY_MS);
  }
  const winElim = ms.recordElimination('b2', 'o1', 'head', t0 + 55000);
  assertEqual(winElim.matchEnded, true);
  assertEqual(winElim.winner.team, TEAMS.BLUE);
  assertEqual(ms.teamScores.blue, 10);
});

// ---------------------------------------------------------------------------
// 2. Combat Tests
// ---------------------------------------------------------------------------
test('chooseSwingType maps strafe input to directional slashes and overhead', () => {
  assertEqual(chooseSwingType(-1), SWING_TYPES.LEFT);
  assertEqual(chooseSwingType(1), SWING_TYPES.RIGHT);
  assertEqual(chooseSwingType(0), SWING_TYPES.OVERHEAD);
});

test('evaluateSwordStrike detects hit on unguarded opponent and clash/parry on guarded opponent', () => {
  const attacker = {
    pos: { x: 0, y: 0, z: 1.45 },
    yaw: 0, // facing -Z toward z=0
    limbs: createLimbState(),
    guarding: false,
    guardStartAt: 0
  };
  const victim = {
    pos: { x: 0, y: 0, z: 0 },
    yaw: Math.PI, // facing +Z toward attacker
    limbs: createLimbState(),
    guarding: false,
    guardStartAt: 0
  };

  // Overhead swing mid-arc hits head or torso
  const hit = evaluateSwordStrike(attacker, victim, SWING_TYPES.OVERHEAD, 0.55, 2000);
  assert(hit && hit.type === 'hit', 'Expected hit on unguarded defender');

  // Guarding within PARRY_WINDOW_MS triggers perfect parry clash
  victim.guarding = true;
  victim.guardStartAt = 1900;
  const parry = evaluateSwordStrike(attacker, victim, SWING_TYPES.OVERHEAD, 0.5, 2000);
  assert(parry && parry.type === 'clash', 'Expected clash when guarding');
  assertEqual(parry.perfectParry, true, 'perfectParry within window');

  // Guard held long (> PARRY_WINDOW_MS) triggers normal clash
  victim.guardStartAt = 1000;
  const block = evaluateSwordStrike(attacker, victim, SWING_TYPES.OVERHEAD, 0.5, 2000);
  assert(block && block.type === 'clash', 'Expected clash on held guard');
  assertEqual(block.perfectParry, false, 'normal block');
});

// Forward-kinematics helpers matching Three.js Euler 'YXZ' (arms) and 'XYZ' (sword)
function rotX(v, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v.x, y: v.y * c - v.z * s, z: v.y * s + v.z * c };
}
function rotY(v, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v.x * c + v.z * s, y: v.y, z: -v.x * s + v.z * c };
}
function rotZ(v, a) {
  const c = Math.cos(a), s = Math.sin(a);
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c, z: v.z };
}
function applyEulerXYZ(v, r) {
  return rotX(rotY(rotZ(v, r.z), r.y), r.x);
}
function applyEulerYXZ(v, r) {
  return rotY(rotX(rotZ(v, r.z), r.x), r.y);
}
function evalVisualSword(opts) {
  const pose = computeSwordPose(opts);
  const sideSign = opts.swordHand === 'left' ? -1 : 1;
  const shoulder = { x: 0.42 * sideSign, y: 1.38, z: 0 };
  const swordMountLocal = { x: 0, y: -0.5, z: -0.05 };
  const tipInSword = { x: 0, y: 1.56, z: 0 };

  const tipInArm = applyEulerXYZ(tipInSword, pose.swordRot);
  tipInArm.x += swordMountLocal.x;
  tipInArm.y += swordMountLocal.y;
  tipInArm.z += swordMountLocal.z;

  const handOffset = applyEulerYXZ(swordMountLocal, pose.activeArmRot);
  const tipOffset = applyEulerYXZ(tipInArm, pose.activeArmRot);

  return {
    hand: {
      x: shoulder.x + handOffset.x,
      y: shoulder.y + handOffset.y,
      z: shoulder.z + handOffset.z
    },
    tip: {
      x: shoulder.x + tipOffset.x,
      y: shoulder.y + tipOffset.y,
      z: shoulder.z + tipOffset.z
    }
  };
}

test('computeSwordPose keeps sword in front of robot in ready, guard, and stagger stances for both hands', () => {
  for (const swordHand of ['right', 'left']) {
    const sideSign = swordHand === 'left' ? -1 : 1;

    // Ready stance: hand and tip in front (-Z), blade extending forward
    const ready = evalVisualSword({ swordHand });
    assert(ready.hand.z < -0.2, `${swordHand} ready hand in front (z=${ready.hand.z.toFixed(2)})`);
    assert(ready.tip.z < -1.4, `${swordHand} ready tip well in front (z=${ready.tip.z.toFixed(2)})`);
    assert(ready.tip.z < ready.hand.z - 1.0, `${swordHand} ready blade points forward`);

    // Guard stance: blade held diagonally across the front of the chest
    const guard = evalVisualSword({ swordHand, guarding: true });
    assert(guard.hand.z < -0.35, `${swordHand} guard hand in front of chest (z=${guard.hand.z.toFixed(2)})`);
    assert(guard.tip.z < -0.35, `${swordHand} guard tip in front of chest (z=${guard.tip.z.toFixed(2)})`);
    assert(guard.tip.y > guard.hand.y + 0.3, `${swordHand} guard blade angled upward`);
    assert(guard.tip.x * sideSign < guard.hand.x * sideSign - 0.5, `${swordHand} guard blade crosses chest`);

    // Staggered stance: arm/sword stay in front, not behind the back
    const stag = evalVisualSword({ swordHand, staggered: true });
    assert(stag.hand.z < 0, `${swordHand} staggered hand not behind back`);
    assert(stag.tip.z < -0.5, `${swordHand} staggered tip in front`);
  }
});

test('computeSwordPose swing arcs stay in front and match computeBladeSegment directions for both hands', () => {
  for (const swordHand of ['right', 'left']) {
    // LEFT swing: sweeps right (+X) -> center (-Z) -> left (-X) in front of robot
    const leftStart = evalVisualSword({ swordHand, swingType: SWING_TYPES.LEFT, swingProgress: 0 });
    const leftMid = evalVisualSword({ swordHand, swingType: SWING_TYPES.LEFT, swingProgress: 0.5 });
    const leftEnd = evalVisualSword({ swordHand, swingType: SWING_TYPES.LEFT, swingProgress: 1 });
    assert(leftStart.tip.z < -0.5 && leftMid.tip.z < -1.8 && leftEnd.tip.z < -0.5, `${swordHand} LEFT swing stays in front`);
    assert(leftStart.tip.x > 1.0, `${swordHand} LEFT swing starts on right (+X)`);
    assert(leftEnd.tip.x < -1.0, `${swordHand} LEFT swing ends on left (-X)`);

    // RIGHT swing: sweeps left (-X) -> center (-Z) -> right (+X) in front of robot
    const rightStart = evalVisualSword({ swordHand, swingType: SWING_TYPES.RIGHT, swingProgress: 0 });
    const rightMid = evalVisualSword({ swordHand, swingType: SWING_TYPES.RIGHT, swingProgress: 0.5 });
    const rightEnd = evalVisualSword({ swordHand, swingType: SWING_TYPES.RIGHT, swingProgress: 1 });
    assert(rightStart.tip.z < -0.5 && rightMid.tip.z < -1.8 && rightEnd.tip.z < -0.5, `${swordHand} RIGHT swing stays in front`);
    assert(rightStart.tip.x < -1.0, `${swordHand} RIGHT swing starts on left (-X)`);
    assert(rightEnd.tip.x > 1.0, `${swordHand} RIGHT swing ends on right (+X)`);

    // OVERHEAD swing: chops high-front -> mid-front -> low-front
    const ohStart = evalVisualSword({ swordHand, swingType: SWING_TYPES.OVERHEAD, swingProgress: 0 });
    const ohMid = evalVisualSword({ swordHand, swingType: SWING_TYPES.OVERHEAD, swingProgress: 0.5 });
    const ohEnd = evalVisualSword({ swordHand, swingType: SWING_TYPES.OVERHEAD, swingProgress: 1 });
    assert(ohStart.tip.z < -0.5 && ohMid.tip.z < -1.8 && ohEnd.tip.z < -1.0, `${swordHand} OVERHEAD stays in front`);
    assert(ohStart.tip.y > 2.4, `${swordHand} OVERHEAD starts high (y=${ohStart.tip.y.toFixed(2)})`);
    assert(ohEnd.tip.y < 0.7, `${swordHand} OVERHEAD ends low (y=${ohEnd.tip.y.toFixed(2)})`);

    // Dot-product alignment between visual blade direction and combat.js hit-detection blade direction
    for (const swingType of [SWING_TYPES.LEFT, SWING_TYPES.RIGHT, SWING_TYPES.OVERHEAD]) {
      for (const p of [0, 0.25, 0.5, 0.75, 1]) {
        const vis = evalVisualSword({ swordHand, swingType, swingProgress: p });
        const seg = computeBladeSegment({ x: 0, y: 0, z: 0 }, 0, swordHand, swingType, p);
        const vx = vis.tip.x - vis.hand.x, vy = vis.tip.y - vis.hand.y, vz = vis.tip.z - vis.hand.z;
        const vLen = Math.hypot(vx, vy, vz) || 1;
        const sx = seg.tip.x - seg.base.x, sy = seg.tip.y - seg.base.y, sz = seg.tip.z - seg.base.z;
        const sLen = Math.hypot(sx, sy, sz) || 1;
        const dot = (vx * sx + vy * sy + vz * sz) / (vLen * sLen);
        assert(dot > 0.92, `${swordHand} ${swingType}@${p} visual vs hitbox dot=${dot.toFixed(3)}`);
      }
    }
  }
});

// ---------------------------------------------------------------------------
// 3. Arena Physics Tests
// ---------------------------------------------------------------------------
test('resolveArenaPhysics lands on floor, boosts on jump pad, collides with pillar, detects ringout', () => {
  // Floor landing in Colosseum
  const pos = { x: 0, y: 1.0, z: 0 };
  const vel = { x: 0, y: -5, z: 0 };
  let res;
  for (let i = 0; i < 30; i++) {
    res = resolveArenaPhysics(pos, vel, PLAYER_RADIUS, PLAYER_HEIGHT, ARENAS.colosseum, 1 / 60);
  }
  assertEqual(res.grounded, true, 'grounded on floor');
  assertEqual(pos.y, 0, 'y clamped to floor topY=0');

  // Jump pad boost in jumppad arena
  const jpPos = { x: 0, y: 0.05, z: 0 };
  const jpVel = { x: 0, y: 0, z: 0 };
  const jpRes = resolveArenaPhysics(jpPos, jpVel, PLAYER_RADIUS, PLAYER_HEIGHT, ARENAS.jumppad, 1 / 60);
  assertEqual(jpRes.hitJumpPad, true, 'jump pad triggered');
  assert(jpVel.y > 15, 'upward boost applied');

  // Pillar collision at (-7.5, -7.5) in Colosseum (halfW=1.2)
  const pilPos = { x: -7.5, y: 0, z: -7.5 + 1.2 + 0.1 };
  const pilVel = { x: 0, y: 0, z: -4 };
  resolveArenaPhysics(pilPos, pilVel, PLAYER_RADIUS, PLAYER_HEIGHT, ARENAS.colosseum, 1 / 60);
  assert(pilPos.z >= -7.5 + 1.2 + PLAYER_RADIUS - 0.01, 'pushed out of pillar');

  // Ring-out in bridges arena
  const roPos = { x: 25, y: -7.0, z: 25 };
  const roVel = { x: 0, y: -10, z: 0 };
  const roRes = resolveArenaPhysics(roPos, roVel, PLAYER_RADIUS, PLAYER_HEIGHT, ARENAS.bridges, 1 / 60);
  assertEqual(roRes.ringOut, true, 'ringOut detected below ringOutY');
});

// ---------------------------------------------------------------------------
// 4. Multiplayer Client Mock-Transport Tests
// ---------------------------------------------------------------------------
function createMockHub() {
  const topics = new Map();
  return function createTransport(url) {
    const handlers = {};
    const subscribed = new Set();
    const client = {
      connected: true,
      url,
      on(ev, fn) {
        handlers[ev] = handlers[ev] || [];
        handlers[ev].push(fn);
      },
      subscribe(topic, _opts, cb) {
        subscribed.add(topic);
        if (!topics.has(topic)) topics.set(topic, new Set());
        topics.get(topic).add(client);
        if (cb) cb(null);
      },
      publish(topic, payload) {
        const peers = topics.get(topic);
        if (!peers) return;
        for (const peer of peers) {
          for (const fn of peer._handlers('message')) {
            fn(topic, payload);
          }
        }
      },
      end() {
        client.connected = false;
        for (const t of subscribed) {
          topics.get(t)?.delete(client);
        }
      },
      _handlers(ev) {
        return handlers[ev] || [];
      }
    };
    return client;
  };
}

test('generateRoomCode creates 5-char uppercase alphanumeric code', () => {
  const c = generateRoomCode();
  assertEqual(c.length, 5);
  assert(/^[A-Z2-9]{5}$/.test(c), `Unexpected code format: ${c}`);
});

test('MultiplayerClient supports 6-player join, rejects 7th, and relays hit claims', () => {
  const hub = createMockHub();
  const code = 'VB123';
  const claims = [];
  const confirms = [];

  const host = new MultiplayerClient({
    code,
    isHost: true,
    name: 'HostBot',
    createTransport: hub,
    onHitClaim: (from, claim) => claims.push({ from, claim })
  });

  const guests = [];
  for (let i = 0; i < MAX_PLAYERS - 1; i++) {
    const g = new MultiplayerClient({
      code,
      isHost: false,
      name: `Guest${i + 1}`,
      createTransport: hub,
      onHitConfirm: (msg) => confirms.push(msg)
    });
    guests.push(g);
  }

  assertEqual(host.players.size, MAX_PLAYERS, 'host has 6 players');

  let seventhError = null;
  const extra = new MultiplayerClient({
    code,
    isHost: false,
    name: 'Extra7',
    createTransport: hub,
    onError: (err) => { seventhError = err; }
  });
  assert(seventhError && seventhError.includes('voll'), '7th player rejected when room is full');

  guests[0].sendHitClaim({ swingId: 1, victimId: guests[1].myId, region: 'head' });
  assertEqual(claims.length, 1, 'host received hit_claim');
  assertEqual(claims[0].claim.region, 'head');

  host.sendHitConfirm({ victimId: guests[1].myId, eliminated: true });
  assert(confirms.length >= 1, 'guests received hit_confirm');

  extra.close();
  guests.forEach((g) => g.close());
  host.close();
});

console.log(`\nAll ${passed} VoxelBlade tests passed!`);
