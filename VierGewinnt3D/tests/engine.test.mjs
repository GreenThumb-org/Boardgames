import assert from 'node:assert/strict';
import {
  SIZE,
  EMPTY,
  LIGHT,
  DARK,
  WIN_LINES,
  createInitialState,
  getPegHeight,
  canDrop,
  getLegalPegs,
  applyDrop,
  undoLastMove
} from '../js/engine.js';
import { chooseAiMove } from '../js/ai.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running 3D Vier Gewinnt QA unit tests...');

test('WIN_LINES contains exact 76 distinct 4-cell collinear lines', () => {
  assert.equal(SIZE, 4);
  assert.equal(WIN_LINES.length, 76);

  const unique = new Set();
  for (const line of WIN_LINES) {
    assert.equal(line.length, 4);
    const sig = line
      .map(([x, y, z]) => `${x},${y},${z}`)
      .sort()
      .join('|');
    assert.ok(!unique.has(sig), `Duplicate line: ${sig}`);
    unique.add(sig);
  }
  assert.equal(unique.size, 76);
});

test('Gravity stacks beads on peg y=0..3 and rejects 5th drop on full peg', () => {
  let s = createInitialState();
  for (let i = 0; i < 4; i++) {
    assert.equal(getPegHeight(s, 1, 2), i);
    assert.equal(canDrop(s, 1, 2), true);
    s = applyDrop(s, 1, 2);
    assert.ok(s);
  }
  assert.equal(getPegHeight(s, 1, 2), 4);
  assert.equal(canDrop(s, 1, 2), false);
  assert.equal(applyDrop(s, 1, 2), null);
});

test('Detects wins on vertical peg, horizontal row, planar diagonal, and 3D space diagonal', () => {
  // 1. Vertical peg (0,0)
  let v = createInitialState();
  v = applyDrop(v, 0, 0); // L 0
  v = applyDrop(v, 1, 0); // D
  v = applyDrop(v, 0, 0); // L 1
  v = applyDrop(v, 1, 0); // D
  v = applyDrop(v, 0, 0); // L 2
  v = applyDrop(v, 2, 0); // D
  v = applyDrop(v, 0, 0); // L 3 -> win
  assert.equal(v.winner, LIGHT);
  assert.equal(v.winLine.length, 4);

  // 2. Horizontal X row at y=0, z=0
  let h = createInitialState();
  h = applyDrop(h, 0, 0); // L
  h = applyDrop(h, 0, 1); // D
  h = applyDrop(h, 1, 0); // L
  h = applyDrop(h, 1, 1); // D
  h = applyDrop(h, 2, 0); // L
  h = applyDrop(h, 2, 1); // D
  h = applyDrop(h, 3, 0); // L -> win
  assert.equal(h.winner, LIGHT);

  // 3. Planar XZ diagonal at y=0
  let pd = createInitialState();
  pd = applyDrop(pd, 0, 0); // L
  pd = applyDrop(pd, 0, 1); // D
  pd = applyDrop(pd, 1, 1); // L
  pd = applyDrop(pd, 0, 2); // D
  pd = applyDrop(pd, 2, 2); // L
  pd = applyDrop(pd, 0, 3); // D
  pd = applyDrop(pd, 3, 3); // L -> win
  assert.equal(pd.winner, LIGHT);

  // 4. 3D Space Diagonal (0,0,0) -> (1,1,1) -> (2,2,2) -> (3,3,3)
  let sd = createInitialState();
  sd.grid[0][0][0] = LIGHT; sd.heights[0][0] = 1;
  sd.grid[1][1][1] = LIGHT; sd.heights[1][1] = 2; sd.grid[1][0][1] = DARK;
  sd.grid[2][2][2] = LIGHT; sd.heights[2][2] = 3; sd.grid[2][0][2] = DARK; sd.grid[2][1][2] = DARK;
  sd.grid[3][0][3] = DARK;  sd.grid[3][1][3] = DARK; sd.grid[3][2][3] = DARK; sd.heights[3][3] = 3;
  sd.turn = LIGHT;
  sd.moveCount = 9;
  const won = applyDrop(sd, 3, 3);
  assert.equal(won.winner, LIGHT);
  assert.equal(won.winLine.length, 4);
});

test('Detects draw state when all 64 cells are filled without a winner', () => {
  // Proven win-free 4x4x4 coloring (32 LIGHT, 32 DARK, 0 monochromatic WIN_LINES)
  const drawGrid = [
    [[1,2,1,1],[2,2,1,2],[2,1,1,1],[2,2,2,1]],
    [[1,2,1,1],[1,1,2,2],[1,1,2,2],[2,2,2,1]],
    [[1,2,1,2],[2,2,1,1],[2,1,2,1],[1,1,1,2]],
    [[2,1,2,1],[1,2,1,1],[2,2,1,2],[1,2,2,2]]
  ];
  const s = createInitialState();
  for (let x = 0; x < 4; x++) {
    for (let y = 0; y < 4; y++) {
      for (let z = 0; z < 4; z++) {
        s.grid[x][y][z] = drawGrid[x][y][z];
      }
    }
    for (let z = 0; z < 4; z++) s.heights[x][z] = 4;
  }

  const finalVal = s.grid[3][3][3];
  s.grid[3][3][3] = EMPTY;
  s.heights[3][3] = 3;
  s.moveCount = 63;
  s.turn = finalVal;
  const end = applyDrop(s, 3, 3);
  assert.equal(end.winner, 0);
  assert.equal(end.draw, true);
  assert.equal(getLegalPegs(end).length, 0);
});

test('undoLastMove restores previous turn, height, and clears win state', () => {
  let s = createInitialState();
  assert.equal(undoLastMove(s), null);

  s = applyDrop(s, 2, 3);
  assert.equal(s.turn, DARK);
  assert.equal(getPegHeight(s, 2, 3), 1);

  const prev = undoLastMove(s);
  assert.equal(prev.turn, LIGHT);
  assert.equal(getPegHeight(prev, 2, 3), 0);
  assert.equal(prev.moveCount, 0);
});

test('AI immediately takes a winning drop and blocks opponent threats on all levels', () => {
  for (const level of ['easy', 'medium', 'hard']) {
    // Immediate win
    const winState = createInitialState();
    winState.grid[0][0][0] = DARK; winState.heights[0][0] = 1;
    winState.grid[1][0][0] = DARK; winState.heights[1][0] = 1;
    winState.grid[2][0][0] = DARK; winState.heights[2][0] = 1;
    winState.turn = DARK;
    winState.moveCount = 3;
    const wm = chooseAiMove(winState, level);
    assert.deepEqual(wm, [3, 0], `${level} AI must take immediate win`);

    // Immediate block
    const blockState = createInitialState();
    blockState.grid[0][0][0] = LIGHT; blockState.heights[0][0] = 1;
    blockState.grid[1][1][0] = LIGHT; blockState.grid[1][0][0] = DARK; blockState.heights[1][0] = 2;
    blockState.grid[2][2][0] = LIGHT; blockState.grid[2][0][0] = DARK; blockState.grid[2][1][0] = DARK; blockState.heights[2][0] = 3;
    blockState.grid[3][0][0] = DARK; blockState.grid[3][1][0] = DARK; blockState.grid[3][2][0] = DARK; blockState.heights[3][0] = 3;
    blockState.turn = DARK;
    blockState.moveCount = 9;
    const bm = chooseAiMove(blockState, level);
    assert.deepEqual(bm, [3, 0], `${level} AI must block immediate diagonal win`);
  }
});

console.log(`\nAll ${passed} 3D Vier Gewinnt tests passed!`);
