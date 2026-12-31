import assert from 'node:assert/strict';
import {
  SIZE,
  MEGA_ELIGIBLE,
  getPieceCells,
  createInitialState,
  getMegaFootprintForPiece,
  applyMegaDraftPick,
  getLegalMoves,
  applyMove,
  isKingThreatened
} from '../js/engine.js';
import { chooseAiDraftPick, chooseAiMove } from '../js/ai.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Mega Chess QA unit tests...');

test('Queen is strictly excluded from Mega Draft while P, N, B, R, K are eligible', () => {
  const st = createInitialState();
  assert.equal(SIZE, 8);
  assert.equal(MEGA_ELIGIBLE.has('Q'), false);
  for (const t of ['P', 'N', 'B', 'R', 'K']) {
    assert.equal(MEGA_ELIGIBLE.has(t), true);
  }

  const wQueen = st.pieces.find((p) => p.color === 'w' && p.type === 'Q');
  assert.equal(getMegaFootprintForPiece(st, wQueen.id), null);
  assert.equal(applyMegaDraftPick(st, 'w', wQueen.id), null);

  for (const t of ['P', 'N', 'B', 'R', 'K']) {
    const piece = st.pieces.find((p) => p.color === 'w' && p.type === t);
    const fp = getMegaFootprintForPiece(st, piece.id);
    assert.ok(fp, `Expected valid 2x2 footprint for ${t}`);
    assert.equal(fp.cells.length, 4);
  }
});

test('Mega Draft absorbs adjacent friendly pieces (not own King unless picked) and enters playing phase', () => {
  let st = createInitialState();
  const wKnight = st.pieces.find((p) => p.color === 'w' && p.type === 'N' && p.c === 1);
  const bRook = st.pieces.find((p) => p.color === 'b' && p.type === 'R' && p.c === 0);
  const wKing = st.pieces.find((p) => p.color === 'w' && p.type === 'K');

  const wFp = getMegaFootprintForPiece(st, wKnight.id);
  assert.ok(wFp.absorbedIds.length >= 1, '2x2 footprint should absorb friendly neighbors');
  assert.ok(!wFp.absorbedIds.includes(wKing.id), 'Must not absorb own King');

  st = applyMegaDraftPick(st, 'w', wKnight.id);
  assert.equal(st.phase, 'draft');
  st = applyMegaDraftPick(st, 'b', bRook.id);
  assert.equal(st.phase, 'playing');

  const megaW = st.pieces.find((p) => p.id === wKnight.id);
  const megaB = st.pieces.find((p) => p.id === bRook.id);
  assert.equal(megaW.size, 2);
  assert.equal(megaW.hp, 2);
  assert.equal(megaB.size, 2);
  assert.equal(megaB.hp, 2);
  assert.equal(getPieceCells(megaW).length, 4);
});

test('Mega Knight L-jumps and simultaneously crushes multiple enemy pieces', () => {
  const st = {
    phase: 'playing',
    turn: 'w',
    draftPicks: { w: 'wN', b: 'bR' },
    winner: null,
    winReason: '',
    moveCount: 0,
    lastMove: null,
    absorbedHistory: [],
    pieces: [
      { id: 'wK', color: 'w', type: 'K', r: 7, c: 4, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'wN', color: 'w', type: 'N', r: 5, c: 2, size: 2, hp: 2, maxHp: 2, moved: false },
      { id: 'bK', color: 'b', type: 'K', r: 0, c: 7, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'bP1', color: 'b', type: 'P', r: 3, c: 3, size: 1, hp: 1, maxHp: 1, moved: true },
      { id: 'bP2', color: 'b', type: 'P', r: 3, c: 4, size: 1, hp: 1, maxHp: 1, moved: true },
      { id: 'bP3', color: 'b', type: 'P', r: 4, c: 3, size: 1, hp: 1, maxHp: 1, moved: true }
    ]
  };
  const moves = getLegalMoves(st, 'wN');
  const slam = moves.find((m) => m.toR === 3 && m.toC === 3);
  assert.ok(slam, 'Mega Knight should L-jump from (5,2) to (3,3)');
  assert.equal(slam.captures.length, 3, 'Should crush all 3 enemy pawns simultaneously');

  const next = applyMove(st, slam);
  assert.equal(next.pieces.filter((p) => p.type === 'P').length, 0);
});

test('2-HP Mega armor cracks on 1st hit (attacker stays put) and breaks on 2nd hit', () => {
  let st = {
    phase: 'playing',
    turn: 'w',
    draftPicks: { w: 'wN', b: 'bR' },
    winner: null,
    winReason: '',
    moveCount: 0,
    lastMove: null,
    absorbedHistory: [],
    pieces: [
      { id: 'wK', color: 'w', type: 'K', r: 7, c: 4, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'wR', color: 'w', type: 'R', r: 7, c: 0, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'bK', color: 'b', type: 'K', r: 0, c: 7, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'bR', color: 'b', type: 'R', r: 2, c: 0, size: 2, hp: 2, maxHp: 2, moved: true }
    ]
  };
  const hit1 = getLegalMoves(st, 'wR').find((m) => m.armorHit && m.targetId === 'bR');
  assert.ok(hit1, '1x1 Rook should strike Mega Rook armor');
  st = applyMove(st, hit1);
  const bR1 = st.pieces.find((p) => p.id === 'bR');
  const wR1 = st.pieces.find((p) => p.id === 'wR');
  assert.equal(bR1.hp, 1, 'Armor should drop from 2 to 1');
  assert.equal(wR1.r, 7, 'Attacker stays put on armor hit');

  // Switch back to White for 2nd hit
  st = { ...st, turn: 'w' };
  const hit2 = getLegalMoves(st, 'wR').find((m) => !m.armorHit && m.captures.includes('bR'));
  assert.ok(hit2, '2nd hit should destroy cracked Mega Rook');
  st = applyMove(st, hit2);
  assert.equal(st.pieces.find((p) => p.id === 'bR'), undefined);
});

test('Mega Rook slides while 2x2 is clear and crushes on first enemy contact', () => {
  const st = {
    phase: 'playing',
    turn: 'w',
    draftPicks: { w: 'wR', b: 'bB' },
    winner: null,
    winReason: '',
    moveCount: 0,
    lastMove: null,
    absorbedHistory: [],
    pieces: [
      { id: 'wK', color: 'w', type: 'K', r: 7, c: 7, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'wR', color: 'w', type: 'R', r: 5, c: 0, size: 2, hp: 2, maxHp: 2, moved: false },
      { id: 'bK', color: 'b', type: 'K', r: 0, c: 7, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'bP', color: 'b', type: 'P', r: 3, c: 1, size: 1, hp: 1, maxHp: 1, moved: true }
    ]
  };
  const upMoves = getLegalMoves(st, 'wR').filter((m) => m.toC === 0 && m.toR < 5);
  // Step to (4,0) clear, step to (3,0) hits bP, cannot pass (2,0)
  assert.ok(upMoves.some((m) => m.toR === 4 && m.captures.length === 0));
  assert.ok(upMoves.some((m) => m.toR === 3 && m.captures.includes('bP')));
  assert.ok(!upMoves.some((m) => m.toR === 2));
});

test('Capturing opponent King wins immediately and AI plays cleanly', () => {
  let st = {
    phase: 'playing',
    turn: 'w',
    draftPicks: { w: 'wN', b: 'bR' },
    winner: null,
    winReason: '',
    moveCount: 0,
    lastMove: null,
    absorbedHistory: [],
    pieces: [
      { id: 'wK', color: 'w', type: 'K', r: 7, c: 4, size: 1, hp: 1, maxHp: 1, moved: false },
      { id: 'wN', color: 'w', type: 'N', r: 5, c: 2, size: 2, hp: 2, maxHp: 2, moved: false },
      { id: 'bK', color: 'b', type: 'K', r: 3, c: 3, size: 2, hp: 1, maxHp: 1, moved: false }
    ]
  };
  assert.equal(isKingThreatened(st, 'b'), true);
  const winMove = getLegalMoves(st, 'wN').find((m) => m.captures.includes('bK'));
  assert.ok(winMove);
  const end = applyMove(st, winMove);
  assert.equal(end.winner, 'w');
  assert.equal(end.phase, 'over');

  // Fresh draft AI pick + move smoke test
  let fresh = createInitialState();
  const wPick = chooseAiDraftPick(fresh, 'w');
  const bPick = chooseAiDraftPick(fresh, 'b');
  fresh = applyMegaDraftPick(fresh, 'w', wPick);
  fresh = applyMegaDraftPick(fresh, 'b', bPick);
  assert.equal(fresh.phase, 'playing');
  const m = chooseAiMove(fresh, 2);
  assert.ok(m);
  assert.ok(applyMove(fresh, m));
});

console.log(`\nAll ${passed} Mega Chess tests passed!`);
