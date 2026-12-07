// Pure ESM Unit Tests for Flottenkampf (2–4 Player Shared 16x16 Ocean Battleship)
// Zero external dependencies, zero DOM imports.
// Executable directly in Node (`node Flottenkampf/tests/unit.test.mjs`).

import {
  BOARD_SIZE,
  CELL_COUNT,
  MAX_HIT_STREAK,
  MODES,
  SHIPS,
  generateSharedFleets,
  createMatch,
  applyAction,
  toPublicView,
  areAllies,
  getSonarCells,
  getTorpedoCells
} from '../js/engine.js';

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
      assertEqual(s.cells.length, s.len);
      for (const c of s.cells) {
        assert(c >= 0 && c < CELL_COUNT, 'cell in bounds');
        assert(!seen.has(c), `overlap at cell ${c}`);
        seen.add(c);
      }
    }
  }
  assertEqual(seen.size, 4 * 17, '68 total ship cells for 4 players');
});

test('toPublicView hides unhit enemy ships while showing own & teammate ships in 2v2', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
    mode: MODES.TEAMS,
    tactical: true
  });

  const view0 = toPublicView(state, 0);
  // Seat 0 and Seat 2 are Team Blau -> both visible to Seat 0
  assert(view0.fleets[0].every((s) => Array.isArray(s.cells)), 'own ships visible');
  assert(view0.fleets[2].every((s) => Array.isArray(s.cells)), 'teammate ships visible');
  // Seat 1 and Seat 3 are Team Orange -> hidden from Seat 0
  assert(view0.fleets[1].every((s) => s.cells === null), 'enemy 1 ships hidden');
  assert(view0.fleets[3].every((s) => s.cells === null), 'enemy 3 ships hidden');
});

test('Cannot fire at own or teammate ships, and hit streak caps at 3', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
    mode: MODES.TEAMS,
    tactical: true
  });
  state.turn = 0;

  // Shooting own ship fails
  const ownCell = state.fleets[0][0].cells[0];
  assertEqual(applyAction(state, 0, { type: 'fire', cell: ownCell }).ok, false, 'own ship blocked');

  // Shooting teammate ship fails
  const allyCell = state.fleets[2][0].cells[0];
  assertEqual(applyAction(state, 0, { type: 'fire', cell: allyCell }).ok, false, 'ally ship blocked');

  // Hit streak: 3 hits on enemy carrier (len 5) -> keeps turn on hits 1 & 2, advances turn on hit 3
  const enemyCarrier = state.fleets[1][0].cells;
  assertEqual(applyAction(state, 0, { type: 'fire', cell: enemyCarrier[0] }).ok, true);
  assertEqual(state.turn, 0, 'still seat 0 after hit 1');
  assertEqual(state.streak, 1);

  assertEqual(applyAction(state, 0, { type: 'fire', cell: enemyCarrier[1] }).ok, true);
  assertEqual(state.turn, 0, 'still seat 0 after hit 2');
  assertEqual(state.streak, 2);

  assertEqual(applyAction(state, 0, { type: 'fire', cell: enemyCarrier[2] }).ok, true);
  assertEqual(state.turn, 1, 'turn advances after 3rd consecutive hit');
  assertEqual(state.streak, 0);
});

test('Sonar counts enemy unhit cells in 3x3 and Torpedo hits up to 3 cells in a line', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    mode: MODES.FFA,
    tactical: true
  });
  state.turn = 0;

  const targetCell = state.fleets[1][0].cells[1];
  const sonarRes = applyAction(state, 0, { type: 'sonar', cell: targetCell });
  assertEqual(sonarRes.ok, true, 'sonar succeeded');
  assert(sonarRes.events[0].count >= 1, 'sonar detected enemy segment');
  assertEqual(state.players[0].sonarLeft, 0);
  assertEqual(state.turn, 1, 'sonar ends turn');

  // Seat 1 fires torpedo centered on Seat 2's carrier
  const s2Cell = state.fleets[2][0].cells[1];
  const torpRes = applyAction(state, 1, { type: 'torpedo', cell: s2Cell, vertical: false });
  assertEqual(torpRes.ok, true, 'torpedo succeeded');
  assertEqual(state.players[1].torpedoLeft, 0);
  assert(torpRes.events.some((e) => e.type === 'hit' || e.type === 'sunk'), 'torpedo scored hit');
  assertEqual(state.turn, 2, 'torpedo ends turn');
});

test('FFA eliminates sunk players, skips them in turn order, and declares last fleet winner', () => {
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }],
    mode: MODES.FFA,
    tactical: false
  });
  state.turn = 0;

  // Sink all of Seat 1's ships
  for (const ship of state.fleets[1]) {
    for (const c of ship.cells) {
      state.turn = 0;
      state.streak = 0;
      applyAction(state, 0, { type: 'fire', cell: c });
    }
  }
  assertEqual(state.players[1].alive, false, 'Seat 1 eliminated');
  assertEqual(state.phase, 'play', 'game continues with 2 alive');

  // Verify turn skips eliminated Seat 1
  state.turn = 0;
  // Find an empty water cell
  const water = state.cellOwner.findIndex((o, idx) => o === null && state.shots[idx] === null);
  applyAction(state, 0, { type: 'fire', cell: water });
  assertEqual(state.turn, 2, 'turn skipped eliminated Seat 1 -> Seat 2');

  // Sink all of Seat 2's ships -> Seat 0 wins!
  for (const ship of state.fleets[2]) {
    for (const c of ship.cells) {
      if (state.phase === 'over') break;
      state.turn = 0;
      state.streak = 0;
      applyAction(state, 0, { type: 'fire', cell: c });
    }
  }
  assertEqual(state.phase, 'over');
  assertEqual(state.winner.seat, 0);
  // At game over, all remaining ships are revealed in publicView
  const endView = toPublicView(state, 2);
  assert(endView.fleets[0].every((s) => Array.isArray(s.cells)), 'winner fleet revealed at game over');
});

console.log(`\nAll ${passed} Flottenkampf tests passed!`);
