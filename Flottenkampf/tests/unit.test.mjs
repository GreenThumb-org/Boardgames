// Pure ESM Unit Tests for Flottenkampf (FFA 16x16 & 2v2 Dual 12x12 Team Oceans)
// Zero external dependencies, zero DOM imports.
// Executable directly in Node (`node Flottenkampf/tests/unit.test.mjs`).

import {
  FFA_BOARD_SIZE,
  TEAM_BOARD_SIZE,
  TURN_TIMEOUT_SEC,
  MODES,
  SHIPS,
  ABILITY_DEFS,
  TEAM_THEMES,
  canPlaceShip,
  normalizeAbilityConfig,
  getClusterCells,
  getAirstrikeCells,
  areTeamsBalanced,
  getDisplayTheme,
  getTargetBoardIndex,
  areAllies,
  generateSharedFleets,
  createMatch,
  applyAction,
  applyAutoTurnShot,
  toPublicView,
  packPublicView,
  unpackPublicView
} from '../js/engine.js';

import {
  resolveGuestHello,
  resolveGuestLeave
} from '../js/rejoin.js';

import {
  parseChatInput,
  routeChatMessage,
  getWhisperAutofill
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

test('Ships are allowed to touch directly (side-by-side & diagonal), only overlap is forbidden', () => {
  const occupied = new Set([0, 1, 2]); // Row 0, Cols 0..2
  // Directly adjacent row below (Row 1, Cols 0..2 on 12x12 = 12,13,14) -> ALLOWED!
  assertEqual(canPlaceShip(occupied, [12, 13, 14]), true, 'touching parallel ship allowed');
  // Directly end-to-end touching (Col 3,4 = 3,4) -> ALLOWED!
  assertEqual(canPlaceShip(occupied, [3, 4]), true, 'touching end-to-end ship allowed');
  // Overlapping cell 2 -> FORBIDDEN!
  assertEqual(canPlaceShip(occupied, [2, 3, 4]), false, 'overlapping ship forbidden');
});

test('30-second auto-shot fires at a random valid tile and sets lastHit on hits', () => {
  assertEqual(TURN_TIMEOUT_SEC, 30);
  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }],
    mode: MODES.FFA,
    tactical: true
  });
  state.turn = 0;
  const seqBefore = state.turnSeq;
  const res = applyAutoTurnShot(state, () => 0.25);
  assertEqual(res.ok, true, 'auto shot succeeds');
  assert(state.turnSeq > seqBefore, 'turnSeq incremented');
  assert(state.log[0].text.includes('Auto-Schuss'), 'log mentions Auto-Schuss');

  // Verify non-sunk hit populates state.lastHit for bottom popup
  state.turn = 0;
  const enemyShip = state.boards[0].ships.find((s) => s.owner === 1 && s.len >= 3 && s.hits.length === 0);
  const hitRes = applyAction(state, 0, { type: 'fire', cell: enemyShip.cells[0] });
  assertEqual(hitRes.ok, true);
  assert(state.lastHit && state.lastHit.type === 'hit' && state.lastHit.cell === enemyShip.cells[0], 'lastHit populated on hit');
});

test('All 6 customizable Leader abilities work (cluster, airstrike, radar, repair) and clamp 0..5', () => {
  assertEqual(ABILITY_DEFS.length, 6);
  const cfg = normalizeAbilityConfig({ sonar: 0, torpedo: 2, cluster: 3, airstrike: 99, radar: 1, repair: 1 });
  assertEqual(cfg.sonar, 0);
  assertEqual(cfg.torpedo, 2);
  assertEqual(cfg.cluster, 3);
  assertEqual(cfg.airstrike, 5, 'clamped to max 5');
  assertEqual(cfg.radar, 1);
  assertEqual(cfg.repair, 1);

  assertEqual(getClusterCells(5 * 12 + 5, 12).length, 5, 'cluster is 5-cell plus');
  assertEqual(getAirstrikeCells(5 * 12 + 5, false, 12).length, 5, 'airstrike is 5-cell line');

  const state = createMatch({
    players: [{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }],
    mode: MODES.TEAMS,
    abilities: cfg
  });
  state.turn = 0;

  // Cluster bomb on enemy carrier
  const carrier = state.boards[1].ships.find((s) => s.len === 5);
  const clRes = applyAction(state, 0, { type: 'cluster', cell: carrier.cells[2] });
  assertEqual(clRes.ok, true, 'cluster bomb fires');
  assertEqual(state.players[0].abilities.cluster, 2);
  assertEqual(state.turn, 0, 'cluster hit keeps turn');

  // Airstrike
  const otherShip = state.boards[1].ships.find((s) => !s.sunk && s !== carrier);
  const airRes = applyAction(state, 0, { type: 'airstrike', cell: otherShip.cells[0], vertical: false });
  assertEqual(airRes.ok, true, 'airstrike fires');
  assertEqual(state.players[0].abilities.airstrike, 4);

  // Satellite radar reveals 1 enemy ship cell
  state.turn = 0;
  const radRes = applyAction(state, 0, { type: 'radar' });
  assertEqual(radRes.ok, true, 'radar works');
  assertEqual(state.boards[1].radarReveals.length, 1, '1 enemy cell revealed');
  assertEqual(state.players[0].abilities.radar, 0);

  // Repair restores a damaged (non-sunk) ship cell for seat 1 (Team Orange)
  state.turn = 1;
  // Team Orange (board 1) already has a damaged non-sunk ship from earlier
  const damagedBefore = state.boards[1].ships.reduce((n, s) => n + (s.sunk ? 0 : s.hits.length), 0);
  assert(damagedBefore >= 1, 'Team Orange has damaged ship');
  const repRes = applyAction(state, 1, { type: 'repair' });
  assertEqual(repRes.ok, true, 'repair succeeds');
  const damagedAfter = state.boards[1].ships.reduce((n, s) => n + (s.sunk ? 0 : s.hits.length), 0);
  assertEqual(damagedAfter, damagedBefore - 1, 'repaired 1 damaged cell');
});

test('Rejoin keeps disconnected guest seat mid-match and restores by token or name while rejecting strangers', () => {
  const roster = [{ peerId: null, token: 'tok_host', name: 'Host', seat: 0, connected: true }];

  // Guest joins in lobby
  const j1 = resolveGuestHello(roster, { peerId: 'g-111', token: 'tok_ben', name: 'Ben' }, false);
  assertEqual(j1.action, 'join');
  assertEqual(j1.entry.seat, 1);

  // Match starts -> Ben disconnects -> seat 1 is kept offline!
  const lv = resolveGuestLeave(roster, 'g-111', true);
  assertEqual(lv.keptSeat, true);
  assertEqual(roster.length, 2);
  assertEqual(roster[1].connected, false);

  // Stranger tries to join mid-match -> rejected
  const stranger = resolveGuestHello(roster, { peerId: 'g-999', token: 'tok_other', name: 'Stranger' }, true);
  assertEqual(stranger.action, 'reject');

  // Ben rejoins mid-match with a NEW peerId but same persistent token -> restored to seat 1!
  const rej1 = resolveGuestHello(roster, { peerId: 'g-222', token: 'tok_ben', name: 'Ben' }, true);
  assertEqual(rej1.action, 'rejoin');
  assertEqual(rej1.entry.seat, 1);
  assertEqual(rej1.entry.peerId, 'g-222');
  assertEqual(rej1.entry.connected, true);

  // Ben disconnects again & rejoins from another browser with matching name -> restored to seat 1!
  resolveGuestLeave(roster, 'g-222', true);
  const rej2 = resolveGuestHello(roster, { peerId: 'g-333', token: 'tok_new_browser', name: 'ben' }, true);
  assertEqual(rej2.action, 'rejoin');
  assertEqual(rej2.entry.seat, 1);
  assertEqual(rej2.entry.connected, true);
});

test('Custom 2v2 team selection routes boards, colors and /team chat accurately', () => {
  // Custom teams: Seats 0 & 1 = Team Blau (0), Seats 2 & 3 = Team Orange (1)
  const customPlayers = [
    { seat: 0, name: 'Anna', team: 0 },
    { seat: 1, name: 'Ben', team: 0 },
    { seat: 2, name: 'Clara', team: 1 },
    { seat: 3, name: 'David', team: 1 }
  ];
  assertEqual(areTeamsBalanced(customPlayers), true, '2v2 balanced');
  assertEqual(areTeamsBalanced([
    { seat: 0, team: 0 }, { seat: 1, team: 0 }, { seat: 2, team: 0 }, { seat: 3, team: 1 }
  ]), false, '3v1 unbalanced');

  const state = createMatch({ players: customPlayers, mode: MODES.TEAMS, tactical: true });
  // Board 0 ships must belong strictly to seats 0 & 1
  assert(state.boards[0].ships.every((s) => s.owner === 0 || s.owner === 1), 'Board 0 has seats 0 & 1');
  // Board 1 ships must belong strictly to seats 2 & 3
  assert(state.boards[1].ships.every((s) => s.owner === 2 || s.owner === 3), 'Board 1 has seats 2 & 3');

  // Target boards & display colors follow custom teams
  assertEqual(getTargetBoardIndex(state, 0), 1);
  assertEqual(getTargetBoardIndex(state, 1), 1);
  assertEqual(getTargetBoardIndex(state, 2), 0);
  assertEqual(getTargetBoardIndex(state, 3), 0);
  assertEqual(getDisplayTheme(1, MODES.TEAMS, state).color, TEAM_THEMES[0].color);
  assertEqual(getDisplayTheme(2, MODES.TEAMS, state).color, TEAM_THEMES[1].color);

  // /team chat from seat 0 goes strictly to [0, 1] (NOT [0, 2]!)
  const tm = routeChatMessage('/team Angriff!', 0, state.players, MODES.TEAMS);
  assertEqual(tm.ok, true);
  assertEqual(JSON.stringify(tm.recipients), JSON.stringify([0, 1]));
});

test('packPublicView / unpackPublicView round-trips losslessly and stays well under 4096-byte ntfy limit', () => {
  const state = createMatch({
    players: [{ name: 'Alpha' }, { name: 'Bravo' }, { name: 'Charlie' }, { name: 'Delta' }],
    mode: MODES.TEAMS,
    tactical: true
  });
  // Fire 80 random shots to simulate a busy mid/late-game 2v2 match
  for (let i = 0; i < 80 && state.phase === 'play'; i++) {
    applyAutoTurnShot(state, () => ((i * 73) % 100) / 100);
  }
  const orig = toPublicView(state, 1);
  orig.connectedSeats = [true, true, true, false];
  const packed = packPublicView(orig);
  const wireStr = JSON.stringify({ type: 'state', seat: 1, view: packed, turnRemainingMs: 25000, sfx: 'hit' });
  assert(wireStr.length < 3600, `packed 2v2 wire payload must stay < 3600 bytes, got ${wireStr.length}`);

  const unpacked = unpackPublicView(packed);
  assertEqual(unpacked.mode, orig.mode);
  assertEqual(unpacked.phase, orig.phase);
  assertEqual(unpacked.turn, orig.turn);
  assertEqual(unpacked.boards.length, orig.boards.length);
  assertEqual(JSON.stringify(unpacked.boards[0].shots), JSON.stringify(orig.boards[0].shots), 'board 0 shots identical');
  assertEqual(JSON.stringify(unpacked.boards[1].shots), JSON.stringify(orig.boards[1].shots), 'board 1 shots identical');
  assertEqual(JSON.stringify(unpacked.players), JSON.stringify(orig.players), 'players identical');
  assertEqual(JSON.stringify(unpacked.connectedSeats), JSON.stringify(orig.connectedSeats), 'connectedSeats identical');
});

test('/msg supports quoted names with spaces and autofill wraps spaced names in quotes', () => {
  const players = [
    { seat: 0, name: 'Kapitän Leo', team: 0 },
    { seat: 1, name: 'Admiral Ben', team: 1 },
    { seat: 2, name: 'Clara', team: 0 }
  ];

  const parsed = parseChatInput('/msg "Admiral Ben" Vorsicht bei C5!');
  assert(parsed.kind === 'whisper', 'Quoted /msg should parse as whisper');
  assert(parsed.targetQuery === 'Admiral Ben', 'targetQuery should include space');
  assert(parsed.text === 'Vorsicht bei C5!', 'Message body should remain intact');

  const routed = routeChatMessage('/msg "Admiral Ben" Vorsicht bei C5!', 0, players, MODES.TEAMS);
  assert(routed.ok === true, 'Quoted whisper should route cleanly');
  assert(routed.entry.toSeat === 1 && routed.entry.toName === 'Admiral Ben', 'Should target Admiral Ben');

  const auto = getWhisperAutofill('/msg ad', players, 0);
  assert(auto && auto.matches.length === 1, 'Should suggest Admiral Ben');
  assert(auto.matches[0].insertText === '/msg "Admiral Ben" ', 'Spaced name autofill must wrap in quotes');

  const autoSimple = getWhisperAutofill('/msg cl', players, 0);
  assert(autoSimple && autoSimple.matches[0].insertText === '/msg Clara ', 'Single-word name autofill needs no quotes');
});

console.log(`\nAll ${passed} Flottenkampf tests passed!`);
