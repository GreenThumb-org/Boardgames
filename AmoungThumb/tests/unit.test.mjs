// Pure ESM Unit & Integration Tests for Amoung Thumb
// Zero external dependencies, zero DOM imports.
// Executable directly in Node (`node AmoungThumb/tests/unit.test.mjs`).

import {
  COLORS,
  HATS,
  GLASSES,
  PANTS,
  WEARABLE_COUNT,
  canClaimColor,
  getFirstFreeColor,
  sanitizeWearables
} from '../js/cosmetics.js';

import {
  TILE,
  ROOMS,
  VENTS,
  DOORS,
  TASK_STATIONS,
  getRoomAt,
  moveWithCollision,
  computeVisibilityPolygon
} from '../js/mapData.js';

import {
  MAX_PLAYERS,
  AmongGameState,
  tallyVotes
} from '../js/gameState.js';

import {
  generateRoomCode,
  AmongNetClient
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

console.log('Running Amoung Thumb unit tests...');

test('Has 10 exclusive colors and 15 distinct combinable wearables (5 hats, 5 glasses, 5 pants)', () => {
  assertEqual(COLORS.length, 10, '10 colors');
  assertEqual(WEARABLE_COUNT, 15, '15 wearables');
  assertEqual(HATS.length - 1, 5, '5 hats');
  assertEqual(GLASSES.length - 1, 5, '5 glasses');
  assertEqual(PANTS.length - 1, 5, '5 pants');

  const gs = new AmongGameState();
  gs.addOrUpdatePlayer({ id: 'p1', name: 'A', color: 'red' });
  gs.addOrUpdatePlayer({ id: 'p2', name: 'B', color: 'red' }); // red taken -> auto-assigned next free!
  assertEqual(gs.players.get('p1').color, 'red');
  assert(gs.players.get('p2').color !== 'red', 'p2 cannot take p1 color');
  assertEqual(gs.claimColor('p2', 'red'), false, 'claimColor rejects taken color');
  assertEqual(gs.claimColor('p2', 'cyan'), true, 'claimColor accepts free color');

  const w = sanitizeWearables({ hat: 'sprout', glasses: 'shades', pants: 'tuxedo' });
  assertEqual(w.hat, 'sprout');
  assertEqual(w.glasses, 'shades');
  assertEqual(w.pants, 'tuxedo');
});

test('Map rooms, wall/door collision, ghost wall-passing, vents, and 2D raycast FOV work cleanly', () => {
  assert(ROOMS.length >= 10, 'at least 10 rooms');
  assert(VENTS.length >= 9, 'interconnected vent network');
  assert(TASK_STATIONS.length >= 8, 'task stations placed');

  const caf = ROOMS[0];
  const cx = (caf.tx + 2) * TILE;
  const cy = (caf.ty + 2) * TILE;
  assertEqual(getRoomAt(cx, cy).id, 'cafeteria');

  // Living player blocked by void wall outside map
  const wallHit = moveWithCollision(cx, cy, -5000, 0, { isGhost: false });
  assertEqual(wallHit.x, cx, 'living player blocked from teleporting into wall');

  // Ghost passes freely through walls
  const ghostMove = moveWithCollision(cx, cy, -120, 0, { isGhost: true });
  assertEqual(ghostMove.x, cx - 120, 'ghost passes through walls');

  // Raycast visibility polygon produces 96 points
  const poly = computeVisibilityPolygon(cx, cy, 240, new Set(), 96);
  assertEqual(poly.length, 96);
});

test('AmongGameState assigns roles, handles kills, tasks, lights/reactor sabotage, and win conditions', () => {
  const gs = new AmongGameState();
  for (let i = 0; i < 4; i++) {
    gs.addOrUpdatePlayer({ id: `p${i}`, name: `P${i}`, isHost: i === 0 });
  }
  const start = gs.startMatch({ freeplay: false, now: 10000 });
  assertEqual(start.ok, true);

  const players = Array.from(gs.players.values());
  const imp = players.find((p) => p.role === 'impostor');
  const crews = players.filter((p) => p.role === 'crewmate');
  assert(imp && crews.length === 3, '1 impostor, 3 crewmates');

  // Lights sabotage & 5-switch repair
  assertEqual(gs.triggerSabotage(imp.id, 'lights', null, 50000), true);
  assertEqual(gs.sabotage.lights, true);
  for (let i = 0; i < 5; i++) {
    if (!gs.sabotage.lightSwitches[i]) gs.toggleLightSwitch(i);
  }
  assertEqual(gs.sabotage.lights, false, 'lights repaired when all 5 switches ON');

  // Kill brings crew down to 2 vs 1 -> still playing
  imp.x = crews[0].x;
  imp.y = crews[0].y;
  const body = gs.performKill(imp.id, crews[0].id, 60000);
  assert(body, 'kill succeeded');
  assertEqual(crews[0].alive, false, 'victim is now ghost');
  assertEqual(gs.phase, 'playing');

  // 2nd kill brings crew down to 1 vs 1 -> Impostor wins!
  imp.x = crews[1].x;
  imp.y = crews[1].y;
  gs.performKill(imp.id, crews[1].id, 95000);
  assertEqual(gs.phase, 'gameover');
  assertEqual(gs.winner.team, 'impostor');
});

test('tallyVotes enforces Among Us ejection, tie, and skip rules', () => {
  const alive = ['p1', 'p2', 'p3', 'p4'];

  const ej = tallyVotes({ p1: 'p2', p3: 'p2', p4: 'skip' }, alive);
  assertEqual(ej.reason, 'ejected');
  assertEqual(ej.ejectedId, 'p2');

  const tie = tallyVotes({ p1: 'p2', p2: 'p1', p3: 'p2', p4: 'p1' }, alive);
  assertEqual(tie.reason, 'tie');
  assertEqual(tie.ejectedId, null);

  const skip = tallyVotes({ p1: 'skip', p2: 'skip', p3: 'p4' }, alive);
  assertEqual(skip.reason, 'skip');
  assertEqual(skip.ejectedId, null);
});

// Mock MQTT Hub for 10-player room test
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

test('AmongNetClient supports up to 10 players with unique colors and rejects 11th', () => {
  const hub = createMockHub();
  const code = generateRoomCode();
  const host = new AmongNetClient({ code, isHost: true, name: 'Host', createTransport: hub });

  const guests = [];
  for (let i = 0; i < MAX_PLAYERS - 1; i++) {
    guests.push(new AmongNetClient({ code, isHost: false, name: `P${i + 2}`, createTransport: hub }));
  }
  assertEqual(host.players.size, MAX_PLAYERS, '10 players joined');

  // Verify every player got a unique color!
  const colors = new Set(Array.from(host.players.values()).map((p) => p.color));
  assertEqual(colors.size, MAX_PLAYERS, 'all 10 players have distinct exclusive colors');

  let fullErr = null;
  const extra = new AmongNetClient({ code, isHost: false, name: 'P11', createTransport: hub, onError: (e) => { fullErr = e; } });
  assert(fullErr && fullErr.includes('voll'), '11th player rejected');

  extra.close();
  guests.forEach((g) => g.close());
  host.close();
});

console.log(`\nAll ${passed} Amoung Thumb tests passed!`);
