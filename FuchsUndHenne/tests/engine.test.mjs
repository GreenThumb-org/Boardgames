import assert from 'node:assert/strict';
import {
  ALL_NODES,
  STALL_NODES,
  EMPTY,
  HEN,
  FOX,
  createInitialState,
  countPieces,
  getLegalMoves,
  isCaptureForced,
  applyMove
} from '../js/engine.js';
import { chooseAiMove } from '../js/ai.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Fuchs & Henne unit tests...');

test('Board has exact 33 cross nodes, 9 Stall nodes, 20 Hens and 2 Foxes', () => {
  assert.equal(ALL_NODES.length, 33);
  assert.equal(STALL_NODES.length, 9);
  const s = createInitialState();
  const c = countPieces(s.board);
  assert.equal(c.hens, 20);
  assert.equal(c.foxes, 2);
  assert.equal(c.hensInStall, 0);
  assert.equal(s.turn, 'hen');
});

test('Hens move forward or sideways, never backwards', () => {
  const s = createInitialState();
  const moves = getLegalMoves(s);
  assert.ok(moves.length > 0);
  for (const m of moves) {
    assert.ok(m.to[0] <= m.from[0], 'Hen must never move downwards (backwards)');
  }
});

test('Fox mandatory capture (Schlagzwang) blocks normal steps when a jump exists', () => {
  const s = createInitialState();
  // Clear board and set up 1 Fox at (2,2), 1 Hen at (3,2), landing at (4,2) empty
  s.board.forEach((row) => row.fill(EMPTY));
  s.board[2][2] = FOX;
  s.board[3][2] = HEN;
  // Add 9 other hens elsewhere so game doesn't end on <=8 hens
  for (let c = 0; c < 7; c++) s.board[4][c] = c === 2 ? EMPTY : HEN;
  s.board[5][2] = HEN; s.board[5][3] = HEN; s.board[5][4] = HEN; s.board[6][3] = HEN;
  s.turn = 'fox';

  assert.equal(isCaptureForced(s), true);
  const moves = getLegalMoves(s);
  assert.ok(moves.length >= 1);
  assert.ok(moves.every((m) => m.isJump), 'All legal moves must be jumps during Schlagzwang');
});

test('Fox multi-jump (Mehrfachsprung) keeps turn on the same Fox until chain ends', () => {
  const s = createInitialState();
  s.board.forEach((row) => row.fill(EMPTY));
  s.board[2][2] = FOX;
  s.board[3][2] = HEN; // First victim
  s.board[4][2] = EMPTY; // First landing
  s.board[4][3] = HEN; // Second victim
  s.board[4][4] = EMPTY; // Second landing
  // Extra hens so count stays >= 9 after 2 captures
  s.board[5][2] = HEN; s.board[5][3] = HEN; s.board[5][4] = HEN;
  s.board[6][2] = HEN; s.board[6][3] = HEN; s.board[6][4] = HEN;
  s.board[3][0] = HEN; s.board[3][1] = HEN; s.board[3][6] = HEN;
  s.turn = 'fox';

  const after1 = applyMove(s, { from: [2, 2], to: [4, 2] });
  assert.ok(after1);
  assert.equal(after1.turn, 'fox');
  assert.deepEqual(after1.chainFox, [4, 2]);
  assert.equal(after1.capturedHens, 1);

  const after2 = applyMove(after1, { from: [4, 2], to: [4, 4] });
  assert.ok(after2);
  assert.equal(after2.turn, 'hen');
  assert.equal(after2.chainFox, null);
  assert.equal(after2.capturedHens, 2);
});

test('Hens win when all 9 Stall cells are filled', () => {
  const s = createInitialState();
  s.board.forEach((row) => row.fill(EMPTY));
  for (const [r, c] of STALL_NODES) s.board[r][c] = HEN;
  s.board[2][3] = EMPTY; // 8 in stall
  s.board[3][3] = HEN;   // Moves into (2,3) to complete 9/9
  s.board[4][0] = FOX;
  s.board[4][6] = FOX;
  s.turn = 'hen';

  const next = applyMove(s, { from: [3, 3], to: [2, 3] });
  assert.equal(next.winner, 'hen');
});

test('Foxes win when Hen count drops to 8', () => {
  const s = createInitialState();
  s.board.forEach((row) => row.fill(EMPTY));
  s.board[2][2] = FOX;
  s.board[3][2] = HEN; // 9th hen, about to be captured
  // 8 other hens
  s.board[5][2] = HEN; s.board[5][3] = HEN; s.board[5][4] = HEN;
  s.board[6][2] = HEN; s.board[6][3] = HEN; s.board[6][4] = HEN;
  s.board[4][0] = HEN; s.board[4][6] = HEN;
  s.turn = 'fox';

  const next = applyMove(s, { from: [2, 2], to: [4, 2] });
  assert.equal(next.winner, 'fox');
});

test('AI chooses a valid move for both Hens and Foxes', () => {
  const s = createInitialState();
  const henMove = chooseAiMove(s, 2);
  assert.ok(henMove);
  const s2 = applyMove(s, henMove);
  assert.ok(s2);
  const foxMove = chooseAiMove(s2, 2);
  assert.ok(foxMove);
  assert.ok(applyMove(s2, foxMove));
});

console.log(`\nAll ${passed} Fuchs & Henne tests passed!`);
