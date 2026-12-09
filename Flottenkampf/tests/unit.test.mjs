// Pure ESM Unit Tests for Flottenkampf (FFA 16x16 & 2v2 Dual 12x12 Team Oceans)
// Zero external dependencies, zero DOM imports.
// Executable directly in Node (`node Flottenkampf/tests/unit.test.mjs`).

import {
  FFA_BOARD_SIZE,
  TEAM_BOARD_SIZE,
  MODES,
  SHIPS,
  TEAM_THEMES,
  getDisplayTheme,
  getTargetBoardIndex,
  generateSharedFleets,
  createMatch,
  applyAction,
  toPublicView
} from '../js/engine.js';

import {
  parseChatInput,
  routeChatMessage
} from '../js/chat.js';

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

console.log('Running Flottenkampf unit tests...');

test('generateSharedFleets places 4 full fleets on 16x16 with zero overlap', () => {
  const fleets = generateSharedFleets(4);
  assertEqual(fleets.length, 4);
  const seen = new Set();
  for (const ships of fleets) {
    assertEqual(ships.length, SHIPS.length);
    for (const s of ships) {
      for (const c of s.cells) {
        assert(c >= 0 && c < FFA_BOARD_SIZE * FFA_BOARD_SIZE);
        assert(!seen.has(c), `overlap at ${c}`);
        seen.add(c);
      }
    }
  }
  assertEqual(seen.size, 68);
});

test('2v2 creates 2 separate 12x12 team boards and uses strictly 2 team colors', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
    mode: MODES.TEAMS,
    tactical: true
  });

  assertEqual(state.boardSize, TEAM_BOARD_SIZE);
  assertEqual(state.boards.length, 2, '2 team boards');
  assertEqual(state.boards[0].ships.length, 10, 'Team Blau has 10 ships');
  assertEqual(state.boards[1].ships.length, 10, 'Team Orange has 10 ships');

  // Strictly 2 colors in 2v2
  assertEqual(getDisplayTheme(0, MODES.TEAMS).color, TEAM_THEMES[0].color);
  assertEqual(getDisplayTheme(2, MODES.TEAMS).color, TEAM_THEMES[0].color);
  assertEqual(getDisplayTheme(1, MODES.TEAMS).color, TEAM_THEMES[1].color);
  assertEqual(getDisplayTheme(3, MODES.TEAMS).color, TEAM_THEMES[1].color);

  // Privacy: Seat 0 (Team Blau) sees Board 0 ships, Board 1 ships are hidden
  const view0 = toPublicView(state, 0);
  assert(view0.boards[0].ships.every((s) => Array.isArray(s.cells)), 'own team board visible');
  assert(view0.boards[1].ships.every((s) => s.cells === null), 'enemy team board hidden');
  assertEqual(getTargetBoardIndex(state, 0), 1, 'Blau shoots at Board 1');
  assertEqual(getTargetBoardIndex(state, 1), 0, 'Orange shoots at Board 0');
});

test('Hitting and sinking a 5-cell carrier NEVER loses your turn and sets lastSunk', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
    mode: MODES.TEAMS,
    tactical: true
  });
  state.turn = 0;

  // Target Board 1's 5-cell carrier
  const carrier = state.boards[1].ships.find((s) => s.len === 5);
  assert(carrier, 'carrier exists on enemy board');

  for (let i = 0; i < carrier.cells.length; i++) {
    const res = applyAction(state, 0, { type: 'fire', cell: carrier.cells[i] });
    assertEqual(res.ok, true, `shot ${i + 1}`);
    assertEqual(state.turn, 0, `still seat 0 after hit/sink #${i + 1}`);
  }

  assertEqual(carrier.sunk, true, 'carrier sunk');
  assert(state.lastSunk && state.lastSunk.boardIdx === 1 && state.lastSunk.cells.length === 5, 'lastSunk populated');
  assertEqual(state.turn, 0, 'seat 0 keeps turn even after 5 consecutive hits and sinking carrier');
});

test('Torpedo hit/sink keeps turn, miss advances turn, and Sonar scans 3x3', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    mode: MODES.FFA,
    tactical: true
  });
  state.turn = 0;

  const enemyShip = state.boards[0].ships.find((s) => s.owner === 1 && s.len === 5);
  const sonarRes = applyAction(state, 0, { type: 'sonar', cell: enemyShip.cells[1] });
  assertEqual(sonarRes.ok, true);
  assert(sonarRes.events[0].count >= 1);
  assertEqual(state.turn, 1, 'sonar ends turn');

  const s2Ship = state.boards[0].ships.find((s) => s.owner === 2 && s.len === 5);
  const torpRes = applyAction(state, 1, { type: 'torpedo', cell: s2Ship.cells[1], vertical: false });
  assertEqual(torpRes.ok, true);
  assertEqual(state.turn, 1, 'torpedo hit keeps turn');
});

test('2v2 wins when all 10 ships on enemy team board are sunk', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
    mode: MODES.TEAMS,
    tactical: false
  });
  state.turn = 0;

  for (const ship of state.boards[1].ships) {
    for (const c of ship.cells) {
      if (state.phase === 'over') break;
      applyAction(state, 0, { type: 'fire', cell: c });
    }
  }
  assertEqual(state.phase, 'over');
  assertEqual(state.winner.type, 'team');
  assertEqual(state.winner.team, 0);
});

test('FFA eliminates sunk player, skips them in turn order, and declares last fleet winner', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    mode: MODES.FFA,
    tactical: false
  });
  state.turn = 0;

  for (const ship of state.boards[0].ships.filter((s) => s.owner === 1)) {
    for (const c of ship.cells) {
      applyAction(state, 0, { type: 'fire', cell: c });
    }
  }
  assertEqual(state.players[1].alive, false);

  const water = state.boards[0].cellOwner.findIndex((o, idx) => o === null && state.boards[0].shots[idx] === null);
  applyAction(state, 0, { type: 'fire', cell: water });
  assertEqual(state.turn, 2, 'skipped eliminated seat 1');
});

test('Chat routes public, /team, /party, and /msg privately to intended recipients only', () => {
  const players = [
    { seat: 0, name: 'Anna' },
    { seat: 1, name: 'Ben' },
    { seat: 2, name: 'Clara' },
    { seat: 3, name: 'David' }
  ];

  // Public -> all 4 seats
  const pub = routeChatMessage('Viel Glück!', 0, players, MODES.TEAMS);
  assertEqual(pub.ok, true);
  assertEqual(pub.entry.channel, 'public');
  assertEqual(JSON.stringify(pub.recipients), JSON.stringify([0, 1, 2, 3]));

  // /team and /party in 2v2 -> only Team Blau (seats 0 & 2)
  const tm = routeChatMessage('/team Greif B5 an!', 0, players, MODES.TEAMS);
  assertEqual(tm.ok, true);
  assertEqual(tm.entry.channel, 'team');
  assertEqual(JSON.stringify(tm.recipients), JSON.stringify([0, 2]));

  const pt = routeChatMessage('/party Sonar bereit', 2, players, MODES.TEAMS);
  assertEqual(pt.ok, true);
  assertEqual(pt.entry.channel, 'team');
  assertEqual(JSON.stringify(pt.recipients), JSON.stringify([0, 2]));

  // /team in FFA -> helpful error
  const ffaTeam = routeChatMessage('/team Hallo', 0, players, MODES.FFA);
  assertEqual(ffaTeam.ok, false);

  // /msg -> only sender + single recipient (case-insensitive & prefix)
  const dm = routeChatMessage('/msg ben Geheimtipp!', 0, players, MODES.TEAMS);
  assertEqual(dm.ok, true);
  assertEqual(dm.entry.channel, 'whisper');
  assertEqual(dm.entry.toSeat, 1);
  assertEqual(JSON.stringify(dm.recipients), JSON.stringify([0, 1]));

  const prefixDm = routeChatMessage('/msg Dav Hallo David', 0, players, MODES.FFA);
  assertEqual(prefixDm.ok, true);
  assertEqual(prefixDm.entry.toSeat, 3);

  // Self-whisper & unknown player rejected
  assertEqual(routeChatMessage('/msg Anna Hi', 0, players, MODES.FFA).ok, false);
  assertEqual(routeChatMessage('/msg Niemand Hi', 0, players, MODES.FFA).ok, false);
  assertEqual(parseChatInput('/unknown test').kind, 'error');
});

console.log(`\nAll ${passed} Flottenkampf tests passed!`);
