import assert from 'node:assert/strict';
import {
  BRICK_TYPES,
  PALETTE,
  normalizeRot,
  getBrickDims,
  rotateAnchorIndex,
  getOccupiedCells,
  cellKey,
  isInsideGrid,
  hasOverlap,
  findDropY,
} from '../js/bricks.js';
import {
  BLUEPRINTS,
  getBlueprintById,
  getBlueprintTrayItems,
} from '../js/blueprints.js';
import { BausteineEngine } from '../js/engine.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(`        ${err.message}`);
  }
}

console.log('Running Bausteine unit tests...\n');

// ---------------------------------------------------------------------------
// 1. All 6 starter blueprints: valid brick types, inside grid, zero overlap
// ---------------------------------------------------------------------------
test('All 6 required starter blueprints exist', () => {
  const expectedIds = ['carrot', 'letter_a', 'letter_b', 'tree', 'house', 'cup'];
  assert.equal(BLUEPRINTS.length, 6, 'Expected exactly 6 starter blueprints');
  for (const id of expectedIds) {
    const bp = getBlueprintById(id);
    assert.equal(bp.id, id, `Missing blueprint ${id}`);
    assert.ok(bp.pieces.length >= 6, `Blueprint ${id} should have at least 6 pieces`);
  }
});

for (const bp of BLUEPRINTS) {
  test(`Blueprint "${bp.id}" (${bp.name}): valid types, inside grid, zero internal overlap`, () => {
    const occupied = new Set();
    for (let i = 0; i < bp.pieces.length; i++) {
      const piece = bp.pieces[i];
      assert.ok(
        Boolean(BRICK_TYPES[piece.type]),
        `${bp.id}[${i}] invalid brick type "${piece.type}"`
      );
      assert.ok(
        isInsideGrid(piece),
        `${bp.id}[${i}] outside grid: ${JSON.stringify(piece)}`
      );
      assert.equal(
        hasOverlap(piece, occupied),
        false,
        `${bp.id}[${i}] overlaps an earlier piece: ${JSON.stringify(piece)}`
      );
      for (const c of getOccupiedCells(piece)) {
        occupied.add(cellKey(c.x, c.y, c.z));
      }
    }

    const tray = getBlueprintTrayItems(bp);
    const totalFromTray = tray.reduce((sum, item) => sum + item.count, 0);
    assert.equal(totalFromTray, bp.pieces.length, 'Tray item counts must sum to total pieces');
  });
}

// ---------------------------------------------------------------------------
// 2. Top-stacking findDropY and collision rejection
// ---------------------------------------------------------------------------
test('findDropY stacks on top of occupied bricks and respects minY', () => {
  const engine = new BausteineEngine();
  engine.loadBlueprint('carrot');

  const r1 = engine.placeBrick({ type: '2x2', color: PALETTE.orange, x: 0, y: 0, z: 0, rot: 0 });
  assert.equal(r1.ok, true);

  const occ1 = engine.getOccupiedSet();
  assert.equal(findDropY('2x2', 0, 0, 0, occ1, 0), 1, 'Should stack at y=1');
  assert.equal(findDropY('1x1', 1, 1, 0, occ1, 0), 1, 'Overlapping corner should stack at y=1');
  assert.equal(findDropY('1x1', 2, 0, 0, occ1, 0), 0, 'Adjacent empty stud should drop to y=0');

  const r2 = engine.placeBrick({ type: '2x2', color: PALETTE.green, x: 0, y: 1, z: 0, rot: 0 });
  assert.equal(r2.ok, true);

  const occ2 = engine.getOccupiedSet();
  assert.equal(findDropY('2x2', 0, 0, 0, occ2, 0), 2, 'Should stack at y=2 above two bricks');
  assert.equal(findDropY('1x1', 3, 3, 0, occ2, 2), 2, 'Should respect minY=2');
});

test('Collision rejection and out-of-bounds rejection', () => {
  const engine = new BausteineEngine();
  engine.loadBlueprint('carrot');

  assert.equal(
    engine.placeBrick({ type: '2x2', color: PALETTE.red, x: 0, y: 0, z: 0, rot: 0 }).ok,
    true
  );
  // Exact overlap
  assert.equal(
    engine.placeBrick({ type: '1x1', color: PALETTE.blue, x: 1, y: 0, z: 1, rot: 0 }).ok,
    false
  );
  // Out of bounds (grid is [-6, 5])
  assert.equal(
    engine.placeBrick({ type: '2x2', color: PALETTE.blue, x: 5, y: 0, z: 0, rot: 0 }).ok,
    false
  );
  assert.equal(
    engine.placeBrick({ type: '1x1', color: PALETTE.blue, x: -7, y: 0, z: 0, rot: 0 }).ok,
    false
  );
});

// ---------------------------------------------------------------------------
// 3. Z/Y Undo/Redo (BuildHistory) for place, move, rotate, remove
// ---------------------------------------------------------------------------
test('BuildHistory Undo/Redo for place, move, rotate, and remove', () => {
  const engine = new BausteineEngine();
  engine.loadBlueprint('letter_a');

  // 1. Place
  const placed = engine.placeBrick({
    type: '1x2',
    color: PALETTE.yellow,
    x: 0,
    y: 0,
    z: 0,
    rot: 0,
  });
  assert.equal(placed.ok, true);
  const id = placed.brick.id;
  assert.equal(engine.getBricks().length, 1);

  // 2. Move
  const moved = engine.moveBrick(id, { x: 1, y: 0, z: 2, rot: 0 });
  assert.equal(moved.ok, true);
  assert.equal(engine.getBrickById(id).x, 1);
  assert.equal(engine.getBrickById(id).z, 2);

  // 3. Rotate
  const rotated = engine.rotateBrick(id, 90);
  assert.equal(rotated.ok, true);
  assert.equal(engine.getBrickById(id).rot, 90);

  // 4. Remove
  const removed = engine.removeBrick(id);
  assert.equal(removed.ok, true);
  assert.equal(engine.getBricks().length, 0);

  // Undo remove -> brick is back with rot 90 at (1, 0, 2)
  assert.equal(engine.undo().changed, true);
  assert.equal(engine.getBricks().length, 1);
  assert.equal(engine.getBrickById(id).rot, 90);
  assert.equal(engine.getBrickById(id).x, 1);

  // Undo rotate -> rot back to 0
  assert.equal(engine.undo().changed, true);
  assert.equal(engine.getBrickById(id).rot, 0);

  // Undo move -> back to (0, 0, 0)
  assert.equal(engine.undo().changed, true);
  assert.equal(engine.getBrickById(id).x, 0);
  assert.equal(engine.getBrickById(id).z, 0);

  // Undo place -> empty
  assert.equal(engine.undo().changed, true);
  assert.equal(engine.getBricks().length, 0);
  assert.equal(engine.undo().changed, false);

  // Redo all 4 steps
  assert.equal(engine.redo().changed, true); // place
  assert.equal(engine.getBrickById(id).x, 0);
  assert.equal(engine.redo().changed, true); // move
  assert.equal(engine.getBrickById(id).x, 1);
  assert.equal(engine.redo().changed, true); // rotate
  assert.equal(engine.getBrickById(id).rot, 90);
  assert.equal(engine.redo().changed, true); // remove
  assert.equal(engine.getBricks().length, 0);
  assert.equal(engine.redo().changed, false);
});

// ---------------------------------------------------------------------------
// 4. Order-independent computeProgress() & extra misplaced brick detection
// ---------------------------------------------------------------------------
test('Order-independent computeProgress reaches 100% and flags extra bricks', () => {
  const engine = new BausteineEngine();
  const bp = engine.loadBlueprint('tree');

  // Place blueprint pieces in reverse order
  const reversed = [...bp.pieces].reverse();
  for (const p of reversed) {
    const res = engine.placeBrick(p);
    assert.equal(res.ok, true, `Failed placing reversed piece: ${JSON.stringify(p)}`);
  }

  const done = engine.computeProgress();
  assert.equal(done.pct, 100);
  assert.equal(done.complete, true);
  assert.equal(done.extraCells, 0);
  assert.equal(done.correctCells, done.totalCells);

  // Add one extra misplaced brick -> must NOT be complete, pct capped at 99
  const extra = engine.placeBrick({
    type: '1x1',
    color: PALETTE.red,
    x: 4,
    y: 0,
    z: 4,
    rot: 0,
  });
  assert.equal(extra.ok, true);

  const withExtra = engine.computeProgress();
  assert.equal(withExtra.complete, false);
  assert.equal(withExtra.extraCells, 1);
  assert.equal(withExtra.pct, 99);

  // Remove the extra brick -> back to 100% complete
  engine.removeBrick(extra.brick.id);
  const cleanAgain = engine.computeProgress();
  assert.equal(cleanAgain.complete, true);
  assert.equal(cleanAgain.pct, 100);
  assert.equal(cleanAgain.extraCells, 0);
});

// ---------------------------------------------------------------------------
// 5. Compact brick serialization round-trip & < 1000 bytes wire size
// ---------------------------------------------------------------------------
test('Compact brick serialization round-trips and stays < 1000 bytes for all blueprints', () => {
  for (const bp of BLUEPRINTS) {
    const src = new BausteineEngine();
    src.loadBlueprint(bp.id);
    for (const p of bp.pieces) {
      assert.equal(src.placeBrick(p).ok, true);
    }

    const compact = src.getCompactBricks();
    const wire = JSON.stringify(compact);
    assert.ok(
      wire.length < 1000,
      `Blueprint "${bp.id}" compact payload too large: ${wire.length} bytes`
    );

    const dst = new BausteineEngine();
    dst.loadBlueprint(bp.id);
    dst.loadCompactBricks(JSON.parse(wire));

    const prog = dst.computeProgress();
    assert.equal(prog.complete, true, `Round-trip for "${bp.id}" did not complete`);
    assert.equal(prog.pct, 100);
    assert.equal(dst.getBricks().length, bp.pieces.length);
  }
});

test('rotateAnchorIndex pivots a held brick through all 4 distinct directions with +90° (D) and -90° (A)', () => {
  // Trace a 1x4 brick anchored at end stud (0,0) rotated 4 times by +90°
  let rot = 0;
  let anchor = 0;
  const footprints = new Set();
  for (let i = 0; i < 4; i++) {
    const { w, d } = getBrickDims('1x4', rot);
    const ax = anchor % w;
    const az = Math.floor(anchor / w);
    const gx = -ax;
    const gz = -az;
    footprints.add(`${gx},${gz},${w}x${d}`);
    anchor = rotateAnchorIndex('1x4', rot, anchor, 90);
    rot = normalizeRot(rot + 90);
  }
  assert.equal(footprints.size, 4, 'Must visit all 4 distinct cardinal directions (+Z, -X, -Z, +X)');
  assert.equal(rot, 0);
  assert.equal(anchor, 0);

  // Verify -90° (A) is the exact inverse of +90° (D)
  const a1 = rotateAnchorIndex('2x4', 0, 1, 90);
  const back = rotateAnchorIndex('2x4', 90, a1, -90);
  assert.equal(back, 1);
});

console.log(`\nSummary: ${passed} passed, ${failed} failed.`);
if (failed > 0) {
  process.exit(1);
}
