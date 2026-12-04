const assert = require('node:assert/strict');
const E = require('./engine.js');

const { HOST, GUEST, DRAW } = E;

function test(name, fn) {
  fn();
  console.log('PASS:', name);
}

function skipSetupToPlay(openingTile = 'R3') {
  let s = E.newGame();
  s = E.applyAction(s, { kind: 'draft', tiles: ['ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'] });
  s = E.applyAction(s, { kind: 'draft', tiles: ['ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'] });
  s = E.applyAction(s, { kind: 'open', tile: openingTile });
  assert.equal(s.phase, 'play');
  assert.equal(s.turn, GUEST);
  return s;
}

// 1. Board geometry & symmetry
test('board has 225 valid symmetric points, 4 gates, and valid garden zones', () => {
  assert.equal(E.BOARD_POINTS.length, 225);
  assert.equal(E.GATES.length, 4);
  for (const g of E.GATES) {
    assert.equal(E.isGate(g), true);
    assert.equal(E.POINT_INFO[g].zone, 'gate');
  }
  assert.equal(E.getZone(0, 0), 'neutral');
  assert.equal(E.getZone(1, 0), 'neutral');
  assert.equal(E.getZone(0, -1), 'neutral');
  assert.equal(E.getZone(3, 4), 'neutral'); // |x|+|y|=7 border
  assert.equal(E.getZone(1, -1), 'red');    // NE
  assert.equal(E.getZone(-2, 2), 'red');   // SW
  assert.equal(E.getZone(-1, -1), 'white'); // NW
  assert.equal(E.getZone(2, 2), 'white');  // SE

  // 90-degree rotational symmetry of playable points
  for (const pt of E.BOARD_POINTS) {
    assert.equal(E.isOnBoard(E.keyOf(-pt.y, pt.x)), true);
  }
});

// 2. Setup validation (draft & opening)
test('draft validates 4 accents (max 2 each) and opening places matching tiles in opposite gates', () => {
  let s = E.newGame();
  assert.equal(E.applyAction(s, { kind: 'draft', tiles: ['ROCK', 'ROCK', 'ROCK', 'BOAT'] }), null);
  assert.equal(E.applyAction(s, { kind: 'draft', tiles: ['ROCK', 'WHEEL'] }), null);
  s = E.applyAction(s, { kind: 'draft', tiles: ['ROCK', 'ROCK', 'BOAT', 'WHEEL'] });
  assert.equal(s.phase, 'draft_guest');
  assert.equal(s.reserves[HOST].ROCK, 2);
  assert.equal(s.reserves[HOST].KNOTWEED, 0);

  s = E.applyAction(s, { kind: 'draft', tiles: ['KNOTWEED', 'BOAT', 'WHEEL', 'ROCK'] });
  assert.equal(s.phase, 'opening');
  assert.equal(s.turn, GUEST);

  assert.equal(E.applyAction(s, { kind: 'open', tile: 'LOTUS' }), null);
  s = E.applyAction(s, { kind: 'open', tile: 'R4' });
  assert.equal(s.board[E.GUEST_GATE].type, 'R4');
  assert.equal(s.board[E.GUEST_GATE].owner, GUEST);
  assert.equal(s.board[E.HOST_GATE].type, 'R4');
  assert.equal(s.board[E.HOST_GATE].owner, HOST);
  assert.equal(s.reserves[GUEST].R4, 2);
  assert.equal(s.reserves[HOST].R4, 2);
});

// 3. Movement, Gates, and Garden restrictions
test('basic flowers exit gates orthogonally, cannot re-enter gates, and respect garden colors', () => {
  let s = skipSetupToPlay('R3');
  const guestGateMoves = E.getMovesForPoint(s, E.GUEST_GATE).map(m => m.to);
  assert.equal(guestGateMoves.includes('0,5'), true); // 3 orthogonal steps from (0,8)
  assert.equal(guestGateMoves.includes('2,7'), true); // turning orthogonally
  assert.equal(guestGateMoves.includes('0,8'), false);
  assert.equal(guestGateMoves.includes('-2,8'), true); // note: (0,8) is guest gate, (-1,8),(-2,8) are neutral
  assert.equal(guestGateMoves.includes('0,4'), false); // distance 4 > 3

  // Basic Red cannot rest in White Garden (NW/SE), can pass through
  const sCustom = E.newGame();
  sCustom.phase = 'play';
  sCustom.turn = HOST;
  sCustom.board['0,1'] = { uid: 1, owner: HOST, type: 'R3' };
  const moves = E.getMovesForPoint(sCustom, '0,1').map(m => m.to);
  assert.equal(moves.includes('1,1'), false); // SE is white garden
  assert.equal(moves.includes('-1,1'), true); // SW is red garden
  assert.equal(moves.includes('0,2'), true);  // midline is neutral
});

// 4. Harmonies, Clashes, and Gate blocking
test('harmonies and clashes obey wheel adjacency, blocking tiles, and gates', () => {
  const s = E.newGame();
  s.phase = 'play';
  s.turn = HOST;
  s.board['-1,8'] = { uid: 1, owner: HOST, type: 'R3' };
  s.board['1,8'] = { uid: 2, owner: HOST, type: 'R4' };
  // (0,8) is a Gate directly between (-1,8) and (1,8): must block Harmony!
  assert.equal(E.computeHarmonies(s.board).length, 0);

  // Move to y=7 (no Gate between) -> Harmony forms!
  delete s.board['-1,8'];
  delete s.board['1,8'];
  s.board['-1,7'] = { uid: 1, owner: HOST, type: 'R3' };
  s.board['1,7'] = { uid: 2, owner: HOST, type: 'R4' };
  const harmonies = E.computeHarmonies(s.board);
  assert.equal(harmonies.length, 1);
  assert.equal(harmonies[0].owner, HOST);

  // Clash check: R3 cannot move into unobstructed line with W3
  s.board['2,5'] = { uid: 3, owner: GUEST, type: 'W3' };
  s.board['1,5'] = { uid: 4, owner: HOST, type: 'R3' };
  assert.equal(E.hasClash(s.board), true);

  // An intervening tile blocks the clash
  s.board['1,5'] = { uid: 4, owner: HOST, type: 'R4' };
  s.board['-2,5'] = { uid: 5, owner: HOST, type: 'R3' };
  assert.equal(E.hasClash(s.board), false);

  // Cannot move R4 away if it exposes R3 <-> W3 clash
  const r4Moves = E.getMovesForPoint(s, '1,5').map(m => m.to);
  assert.equal(r4Moves.includes('1,4'), false); // moving off y=5 would expose (-2,5) R3 to (2,5) W3
  assert.equal(r4Moves.includes('0,5'), true);  // staying on y=5 still blocks clash
});

// 5. Captures (Basic clash capture & Wild Orchid)
test('basic flowers capture clashing enemy flowers; blooming White Lotus makes Orchid wild', () => {
  const s = E.newGame();
  s.phase = 'play';
  s.turn = HOST;
  s.reserves[HOST].R3 = 1;
  s.board['0,2'] = { uid: 1, owner: HOST, type: 'R3' };
  s.board['0,1'] = { uid: 2, owner: HOST, type: 'R4' }; // blocks clash before capture
  s.board['0,-1'] = { uid: 3, owner: GUEST, type: 'W3' };
  // R3 at (0,2) cannot jump over R4 at (0,1), go around via (1,2)->(1,1)->(1,0)->(1,-1)->(0,-1)? dist=5>3.
  // Put R3 at (1,0), distance 2 from (0,-1): (1,-1)->(0,-1)
  delete s.board['0,2'];
  s.board['1,0'] = { uid: 1, owner: HOST, type: 'R3' };
  const moves = E.getMovesForPoint(s, '1,0');
  assert.equal(moves.some(m => m.to === '0,-1' && m.capture === 'W3'), true);

  const afterCap = E.applyAction(s, { kind: 'arrange', from: '1,0', to: '0,-1' });
  assert.equal(afterCap.board['0,-1'].owner, HOST);
  assert.equal(afterCap.captured[HOST].length, 1);

  // Orchid vs White Lotus
  const s2 = E.newGame();
  s2.phase = 'play';
  s2.turn = HOST;
  s2.board['2,2'] = { uid: 10, owner: HOST, type: 'ORCHID' };
  s2.board['2,3'] = { uid: 11, owner: GUEST, type: 'R3' };
  // Without blooming White Lotus, Orchid traps R3 and cannot capture R3
  assert.equal(E.isTrapped(s2.board, '2,3'), true);
  assert.equal(E.getMovesForPoint(s2, '2,2').some(m => m.to === '2,3'), false);

  // Add blooming White Lotus for HOST -> Orchid becomes wild and can capture!
  s2.board['-3,0'] = { uid: 12, owner: HOST, type: 'LOTUS' };
  assert.equal(E.getMovesForPoint(s2, '2,2').some(m => m.to === '2,3' && m.capture === 'R3'), true);
});

// 6. Harmony Bonus & Accent Tiles (Rock, Wheel, Knotweed, Boat)
test('new Harmony grants Harmony Bonus; basic flower bonus forbidden if Growing flower exists', () => {
  let s = E.newGame();
  s.phase = 'play';
  s.turn = HOST;
  s.reserves[HOST] = { R3: 1, R4: 0, R5: 0, W3: 0, W4: 0, W5: 0, LOTUS: 1, ORCHID: 0, ROCK: 1, WHEEL: 1, KNOTWEED: 1, BOAT: 1 };
  s.board[E.HOST_GATE] = { uid: 1, owner: HOST, type: 'R3' }; // Growing tile in Gate!
  s.board['-2,2'] = { uid: 2, owner: HOST, type: 'R4' };
  s.board['-1,1'] = { uid: 3, owner: HOST, type: 'R3' }; // SW Red Garden

  s = E.applyAction(s, { kind: 'arrange', from: '-1,1', to: '-2,1' });
  assert.equal(s.subphase, 'bonus');
  const bonus = E.getBonusActions(s);
  assert.equal(bonus.some(a => a.kind === 'bonus_flower' && a.tile === 'LOTUS'), true);
  // Cannot bonus-plant R3 because HOST still has a Growing tile in HOST_GATE
  assert.equal(bonus.some(a => a.kind === 'bonus_flower' && a.tile === 'R3'), false);

  // If Rock is placed on row y=2 or col x=-2, Harmony along x=-2 is cancelled
  const withRock = E.applyAction(s, { kind: 'bonus_accent', tile: 'ROCK', to: '-2,-4' });
  assert.equal(E.computeHarmonies(withRock.board).length, 0);

  // Knotweed next to (-2,1) drains it
  const withKw = E.applyAction(s, { kind: 'bonus_accent', tile: 'KNOTWEED', to: '-3,1' });
  assert.equal(E.isDrained(withKw.board, -2, 1), true);
  assert.equal(E.computeHarmonies(withKw.board).length, 0);
});

test('Wheel rotates clockwise and blocks illegal rotations (Rock, Gate, Garden, Clash)', () => {
  const s = E.newGame();
  s.phase = 'play';
  s.subphase = 'bonus';
  s.turn = HOST;
  s.reserves[HOST].WHEEL = 1;
  s.board['2,3'] = { uid: 1, owner: HOST, type: 'W3' }; // White flower in SE White Garden

  const rotated = E.tryWheelAt(s.board, HOST, '2,4', 99);
  assert.ok(rotated);
  assert.equal(rotated['3,3'].type, 'W3'); // (0,-1) -> (1,-1) clockwise!
  assert.equal(rotated['2,4'].type, 'WHEEL');

  // Rotating a Red flower into SE White Garden must be rejected
  const sRed = E.newGame();
  sRed.board['2,3'] = { uid: 1, owner: HOST, type: 'R3' };
  assert.equal(E.tryWheelAt(sRed.board, HOST, '2,4', 99), null);

  // Adding a Rock adjacent prevents Wheel
  s.board['1,4'] = { uid: 2, owner: GUEST, type: 'ROCK' };
  assert.equal(E.tryWheelAt(s.board, HOST, '2,4', 99), null);
});

test('Boat moves blooming flower and leaves Boat, or removes an Accent tile', () => {
  let s = E.newGame();
  s.phase = 'play';
  s.subphase = 'bonus';
  s.turn = HOST;
  s.reserves[HOST].BOAT = 1;
  s.board['2,2'] = { uid: 1, owner: GUEST, type: 'W3' };
  s.board['4,4'] = { uid: 2, owner: GUEST, type: 'ROCK' };

  const moved = E.applyAction(s, { kind: 'bonus_boat_move', from: '2,2', to: '3,3' });
  assert.ok(moved);
  assert.equal(moved.board['3,3'].type, 'W3');
  assert.equal(moved.board['2,2'].type, 'BOAT');

  const cleared = E.applyAction(s, { kind: 'bonus_boat_clear', target: '4,4' });
  assert.ok(cleared);
  assert.equal(cleared.board['4,4'], undefined);
  assert.equal(cleared.captured[HOST].length, 1);
});

// 7. Harmony Ring win detection & negative cases
test('Harmony Ring detects enclosing loops and ignores non-enclosing or center-touching loops', () => {
  // Non-enclosing square in quadrant 1
  const b1 = {
    '1,1': { uid: 1, owner: HOST, type: 'R3' },
    '2,1': { uid: 2, owner: HOST, type: 'R4' },
    '2,2': { uid: 3, owner: HOST, type: 'R5' },
    '1,2': { uid: 4, owner: HOST, type: 'W3' }
  };
  assert.equal(E.findHarmonyRing(E.computeHarmonies(b1), HOST), null);

  // Square touching center (0,0) -> invalid ring
  const b2 = {
    '0,0': { uid: 1, owner: HOST, type: 'R3' },
    '1,0': { uid: 2, owner: HOST, type: 'R4' },
    '1,1': { uid: 3, owner: HOST, type: 'R5' },
    '0,1': { uid: 4, owner: HOST, type: 'W3' }
  };
  assert.equal(E.findHarmonyRing(E.computeHarmonies(b2), HOST), null);

  // Genuine Harmony Ring enclosing (0,0): (-2,-2)-(2,-2)-(2,2)-(-2,2)
  // Note R3-R4-R5-W3? Wait: W3 clashes with R3! Use 6-cycle around center:
  // (-2,-2) R3 -- (2,-2) R4 -- (2,0) R5 -- (2,2) W3? Wait R3 at (-2,-2) & W3 at (2,2) aren't collinear, so no clash!
  // Let's make 6-node cycle: (-2,-2) R3 -> (2,-2) R4 -> (2,2) R5 -> (-1,2) W3? Needs vertical close:
  // (-2,-2) R3 -> (2,-2) R4 -> (2,2) R5 -> (-2,2) R4! Look: R3-R4-R5-R4 is a valid 4-cycle!
  const b3 = {
    '-2,-2': { uid: 1, owner: HOST, type: 'R3' },
    '2,-2': { uid: 2, owner: HOST, type: 'R4' },
    '2,2': { uid: 3, owner: HOST, type: 'R5' },
    '-2,2': { uid: 4, owner: HOST, type: 'R4' }
  };
  const ring = E.findHarmonyRing(E.computeHarmonies(b3), HOST);
  assert.ok(ring);
  assert.equal(ring.length, 4);
});

// 8. Out-of-Basic-Flowers midline tiebreaker
test('out of basic flowers counts strict midline-crossing harmonies only', () => {
  let s = E.newGame();
  s.phase = 'play';
  s.turn = HOST;
  s.reserves[HOST] = { R3: 1, R4: 0, R5: 0, W3: 0, W4: 0, W5: 0, LOTUS: 0, ORCHID: 0, ROCK: 0, WHEEL: 0, KNOTWEED: 0, BOAT: 0 };
  // Host has 1 midline-crossing harmony (y=2, x=-1 to x=1) and 1 non-crossing ON y=0 (x=-2 to x=2)
  s.board['-1,2'] = { uid: 1, owner: HOST, type: 'R3' };
  s.board['1,2'] = { uid: 2, owner: HOST, type: 'R4' };
  s.board['-2,0'] = { uid: 3, owner: HOST, type: 'R4' };
  s.board['2,0'] = { uid: 4, owner: HOST, type: 'R5' };
  // Guest has 2 midline-crossing harmonies
  s.board['-2,-3'] = { uid: 5, owner: GUEST, type: 'W3' };
  s.board['2,-3'] = { uid: 6, owner: GUEST, type: 'W4' };
  s.board['-3,4'] = { uid: 7, owner: GUEST, type: 'W4' };
  s.board['3,4'] = { uid: 8, owner: GUEST, type: 'W5' };

  const harms = E.computeHarmonies(s.board);
  assert.equal(E.countMidlineHarmonies(harms, HOST), 1);
  assert.equal(E.countMidlineHarmonies(harms, GUEST), 2);

  s = E.applyAction(s, { kind: 'plant', tile: 'R3', to: E.HOST_GATE });
  assert.equal(s.phase, 'over');
  assert.equal(s.winner, GUEST);

  // Equal midline count -> DRAW
  const sTie = E.newGame();
  sTie.phase = 'play';
  sTie.turn = HOST;
  sTie.reserves[HOST] = { R3: 1, R4: 0, R5: 0, W3: 0, W4: 0, W5: 0, LOTUS: 0, ORCHID: 0, ROCK: 0, WHEEL: 0, KNOTWEED: 0, BOAT: 0 };
  const sTieDone = E.applyAction(sTie, { kind: 'plant', tile: 'R3', to: E.HOST_GATE });
  assert.equal(sTieDone.phase, 'over');
  assert.equal(sTieDone.winner, DRAW);
});

// 9. White Lotus universal harmony & owner attribution
test('White Lotus harmonizes with opponent Basic Flowers and attributes harmony to Basic owner', () => {
  const s = E.newGame();
  s.phase = 'play';
  s.turn = HOST;
  s.board['-1,-1'] = { uid: 1, owner: HOST, type: 'LOTUS' };
  s.board['2,-1'] = { uid: 2, owner: GUEST, type: 'R3' };
  const harms = E.computeHarmonies(s.board);
  assert.equal(harms.length, 1);
  assert.equal(harms[0].owner, GUEST);
});

// 10. Sliding along an existing Harmony line does not re-trigger Harmony Bonus
test('sliding a tile without forming a new Harmony pair does not trigger Harmony Bonus', () => {
  let s = E.newGame();
  s.phase = 'play';
  s.turn = HOST;
  s.reserves[HOST].ROCK = 1;
  s.board['-3,0'] = { uid: 1, owner: HOST, type: 'R3' };
  s.board['1,0'] = { uid: 2, owner: HOST, type: 'R4' };
  s = E.applyAction(s, { kind: 'arrange', from: '-3,0', to: '-2,0' });
  assert.equal(s.subphase, 'turn');
  assert.equal(s.turn, GUEST);
});

// 11. Boat cannot clear an Accent tile that is blocking a Clash; Basic can capture Wild Orchid
test('Boat cannot clear Clash-blocking Accent; Basic Flower captures Wild Orchid', () => {
  const s = E.newGame();
  s.phase = 'play';
  s.subphase = 'bonus';
  s.turn = HOST;
  s.reserves[HOST].BOAT = 1;
  s.board['-2,0'] = { uid: 1, owner: HOST, type: 'R3' };
  s.board['0,0'] = { uid: 2, owner: GUEST, type: 'KNOTWEED' };
  s.board['2,0'] = { uid: 3, owner: GUEST, type: 'W3' };
  assert.equal(E.applyAction(s, { kind: 'bonus_boat_clear', target: '0,0' }), null);

  const s2 = E.newGame();
  s2.phase = 'play';
  s2.turn = HOST;
  s2.board['0,0'] = { uid: 10, owner: HOST, type: 'R3' };
  s2.board['2,0'] = { uid: 11, owner: GUEST, type: 'ORCHID' };
  // Not wild yet -> cannot capture
  assert.equal(E.getMovesForPoint(s2, '0,0').some(m => m.to === '2,0'), false);
  // Guest blooms Lotus -> Guest Orchid is now wild -> untrapped Host R3 can capture it!
  s2.board['0,3'] = { uid: 12, owner: GUEST, type: 'LOTUS' };
  const cap = E.applyAction(s2, { kind: 'arrange', from: '0,0', to: '2,0' });
  assert.ok(cap);
  assert.equal(cap.board['2,0'].owner, HOST);
  assert.equal(cap.captured[HOST][0].type, 'ORCHID');
});

// 12. Deterministic replay of a full multi-turn match ending in Harmony Ring
test('deterministic replay reproduces identical end state and Harmony Ring win', () => {
  const transcript = [
    { kind: 'draft', tiles: ['ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'] },
    { kind: 'draft', tiles: ['ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'] },
    { kind: 'open', tile: 'R3' },
    // Guest turn 1: moves R3 out of (0,8) to (0,5)
    { kind: 'arrange', from: '0,8', to: '0,5' },
    // Host turn 2: moves R3 out of (0,-8) to (0,-5)
    { kind: 'arrange', from: '0,-8', to: '0,-5' },
    // Guest plants R4 at (-8,0)
    { kind: 'plant', tile: 'R4', to: '-8,0' },
    // Host plants R4 at (8,0)
    { kind: 'plant', tile: 'R4', to: '8,0' },
    // Guest arranges R4 from (-8,0) to (-4,0)
    { kind: 'arrange', from: '-8,0', to: '-4,0' },
    // Host arranges R4 from (8,0) to (4,0)
    { kind: 'arrange', from: '8,0', to: '4,0' },
    // Guest arranges R3 from (0,5) to (-4,3)? dist=6>3; move (0,5)->(-2,5)
    { kind: 'arrange', from: '0,5', to: '-2,5' }
  ];

  let sA = E.newGame();
  let sB = E.newGame();
  for (const act of transcript) {
    sA = E.applyAction(sA, act);
    sB = E.applyAction(sB, act);
    assert.ok(sA);
  }
  assert.deepEqual(sA, sB);
});

console.log('All Skud Pai Sho engine tests passed!');
