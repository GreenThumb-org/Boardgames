import assert from 'node:assert/strict';
import {
  CELL,
  TETROMINOES,
  rotateCells,
  createBagQueue
} from '../js/tetrominoes.js';
import {
  SPELL_META,
  SPELL_INTERVAL_BRICKS,
  SPELL_COOLDOWN_SEC,
  shouldAwardSpell
} from '../js/spells.js';
import { TowerWorld } from '../js/physics.js';
import { WizardAI } from '../js/ai.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

function forceLandActive(world, x = 0) {
  world.activeBrick.x = x;
  world.setSoftDrop(true);
  const startCount = world.bricksPlaced;
  for (let i = 0; i < 400 && world.bricksPlaced === startCount && world.alive && !world.finished; i++) {
    world.step(0.05);
  }
  world.setSoftDrop(false);
}

console.log('Running Tricky Towers QA unit tests...');

test('Seeded 7-bag generator is fair and deterministic across clients', () => {
  const qA = createBagQueue(424242);
  const qB = createBagQueue(424242);
  const keys = Object.keys(TETROMINOES).sort();

  const bag1A = [];
  const bag1B = [];
  for (let i = 0; i < 7; i++) {
    bag1A.push(qA.next().key);
    bag1B.push(qB.next().key);
  }
  assert.deepEqual(bag1A, bag1B, 'Same seed must produce identical brick sequences');
  assert.deepEqual(bag1A.slice().sort(), keys, 'Each 7-bag must contain all 7 tetromino types');
  assert.equal(qA.peek(3).length, 3);
});

test('rotateCells performs 4-step 90° clockwise rotation and wraps cleanly', () => {
  const orig = TETROMINOES.L.cells;
  const r1 = rotateCells(orig, 1);
  const r2 = rotateCells(orig, 2);
  const r4 = rotateCells(orig, 4);
  assert.notDeepEqual(r1, orig);
  assert.notDeepEqual(r2, r1);
  assert.deepEqual(r4, orig);
});

test('Pure Mode disables spell awards while Magic Mode awards spells every 9 bricks with cooldown', () => {
  assert.equal(SPELL_INTERVAL_BRICKS, 9);
  assert.equal(SPELL_COOLDOWN_SEC, 15);
  assert.equal(shouldAwardSpell(9, false).award, null);
  assert.equal(shouldAwardSpell(18, false).award, null);

  assert.equal(shouldAwardSpell(4, true).award, null);
  assert.equal(shouldAwardSpell(9, true).award, 'light');
  assert.equal(shouldAwardSpell(18, true).award, 'dark');
  assert.ok(SPELL_META.ivy && SPELL_META.wind);
});

test('Free continuous horizontal movement (no grid snap) and side contact does not prematurely lock brick', () => {
  const w = new TowerWorld({ id: 'fm1', mode: 'race', seed: 12, magicEnabled: false });
  // Place a brick at x = 0 so it sits on the island
  forceLandActive(w, 0);
  assert.equal(w.bricksPlaced, 1);

  // Move next active brick smoothly using free continuous movement (non-grid offset)
  const startX = w.activeBrick.x;
  w.setMoveDir(1);
  w.step(0.05);
  w.setMoveDir(0);
  const movedX = w.activeBrick.x;
  assert.ok(movedX > startX && movedX < startX + CELL / 2, `Expected smooth sub-grid movement, got delta=${movedX - startX}`);

  // Position active brick right beside the settled brick's vertical side wall (no bottom support underneath)
  const settled = w.settledBricks[0];
  w.activeBrick.x = settled.x + CELL * 2.1; // right beside it, off the side
  w.activeBrick.y = settled.y - 2; // same vertical level (grazing side, not above)
  const beforeCount = w.bricksPlaced;
  w.step(0.05);
  assert.equal(w.bricksPlaced, beforeCount, 'Side contact must NOT lock the falling brick');
});

test('Survival mode starts with 3 hearts, deducts hearts on fall-off, and eliminates at 0', () => {
  const w = new TowerWorld({ id: 's1', mode: 'survival', seed: 123, magicEnabled: false });
  assert.equal(w.hearts, 3);

  // Drop 3 bricks far off the edge of the floating island to miss completely
  for (let i = 0; i < 3; i++) {
    w.activeBrick.x = 195;
    w.setSoftDrop(true);
    for (let step = 0; step < 300 && w.hearts === 3 - i && w.alive; step++) {
      w.step(0.05);
    }
  }
  assert.equal(w.hearts, 0);
  assert.equal(w.alive, false);
});

test('Off-center overhang topples under gravity while centered base stays stable', () => {
  // Stable centered base
  const stable = new TowerWorld({ id: 'b1', mode: 'survival', seed: 9, magicEnabled: false });
  forceLandActive(stable, 0);
  forceLandActive(stable, 0);
  for (let i = 0; i < 40; i++) stable.step(0.05);
  assert.equal(stable.hearts, 3, 'Balanced tower keeps all 3 hearts');
  assert.ok(stable.heightCells >= 2);

  // Extreme cantilever overhang -> topples off
  const tippy = new TowerWorld({ id: 'b2', mode: 'survival', seed: 9, magicEnabled: false });
  forceLandActive(tippy, 0);
  forceLandActive(tippy, 155); // Far overhanging next brick
  for (let i = 0; i < 80; i++) tippy.step(0.05);
  assert.ok(tippy.hearts < 3, 'Overhanging brick/tower must topple and cost a heart');
});

test('Race mode awards victory after holding tower above finish line for 3 seconds', () => {
  const race = new TowerWorld({ id: 'r1', mode: 'race', finishHeightCells: 3, seed: 77, magicEnabled: false });
  while (!race.winner && race.heightCells < 3 && race.bricksPlaced < 10) {
    forceLandActive(race, 0);
  }
  assert.ok(race.heightCells >= 3, `Expected height >= 3, got ${race.heightCells}`);
  for (let i = 0; i < 70 && !race.winner; i++) {
    race.step(0.05);
  }
  assert.equal(race.winner, true);
  assert.equal(race.finished, true);
});

test('Puzzle mode tracks placed bricks below laser line and ends run on laser violation', () => {
  const puzzle = new TowerWorld({ id: 'pz', mode: 'puzzle', laserHeightCells: 2, seed: 55, magicEnabled: false });
  forceLandActive(puzzle, 0);
  assert.ok(puzzle.puzzleScore >= 1);

  // Stack straight up past the 2-cell laser line and let violation timer expire
  for (let b = 0; b < 5 && !puzzle.finished; b++) {
    forceLandActive(puzzle, 0);
  }
  for (let i = 0; i < 60 && !puzzle.finished; i++) {
    puzzle.step(0.05);
  }
  assert.equal(puzzle.finished, true);
});

test('WizardAI controls active brick cleanly without throwing', () => {
  const w = new TowerWorld({ id: 'ai1', mode: 'race', seed: 11, magicEnabled: true });
  const ai = new WizardAI(w, 'medium');
  for (let i = 0; i < 80; i++) {
    ai.update(0.05);
    w.step(0.05);
  }
  const snap = w.getRenderSnapshot();
  assert.equal(snap.id, 'ai1');
  assert.ok(JSON.stringify(w.getCompactNetworkSnapshot()).length < 4000);
});

test('Compact network snapshot preserves exact finishHeightCells & laserHeightCells for rivals', () => {
  const w = new TowerWorld({ mode: 'race', seed: 42 });
  const localSnap = w.getRenderSnapshot();
  const netSnap = w.getCompactNetworkSnapshot();
  assert.equal(netSnap.finishHeightCells, localSnap.finishHeightCells);
  assert.equal(netSnap.laserHeightCells, localSnap.laserHeightCells);
  assert.equal(netSnap.finishHeightCells, 18);
  assert.equal(netSnap.laserHeightCells, 11);
});

console.log(`\nAll ${passed} Tricky Towers tests passed!`);
