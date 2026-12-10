import assert from 'node:assert/strict';
import {
  BASE_SIZE,
  PERFECT_TOLERANCE,
  STREAK_GROW_THRESHOLD,
  createTower,
  stepTower,
  dropBlock,
  canPlayerDrop,
  getActiveTurnMember,
  computeStandings
} from '../js/engine.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Stack engine unit tests...');

test('Perfect drop snaps cleanly, increments combo, and spawns pulse ring', () => {
  const t = createTower({ id: 'p1', label: 'Ben', hueStart: 120 });
  t.moving.x = PERFECT_TOLERANCE * 0.5;
  const res = dropBlock(t, 'Ben');
  assert.equal(res.result, 'perfect');
  assert.equal(t.score, 1);
  assert.equal(t.combo, 1);
  assert.equal(t.blocks.length, 2);
  assert.equal(t.blocks[1].w, BASE_SIZE);
  assert.equal(t.blocks[1].x, 0);
  assert.equal(t.pulses.length, 1);
  assert.equal(t.moving.axis, 'z'); // Alternates from X to Z
});

test('Partial overhang slices block width and creates falling debris', () => {
  const t = createTower({ id: 'p1', label: 'Ben' });
  t.moving.x = 25; // Overhangs +25 on X
  const res = dropBlock(t, 'Ben');
  assert.equal(res.result, 'slice');
  assert.equal(t.score, 1);
  assert.equal(t.combo, 0);
  assert.equal(t.blocks[1].w, BASE_SIZE - 25);
  assert.equal(t.blocks[1].x, 12.5);
  assert.equal(t.debris.length, 1);
  assert.equal(t.debris[0].w, 25);
});

test('8 consecutive perfect drops expand a previously sliced block back up', () => {
  const t = createTower({ id: 'p1', label: 'Ben' });
  // Slice once on X so width < BASE_SIZE
  t.moving.x = 30;
  dropBlock(t, 'Ben');
  const shrunkW = t.blocks[1].w;
  assert.equal(shrunkW, 70);

  let grew = false;
  for (let i = 0; i < STREAK_GROW_THRESHOLD + 2; i++) {
    const top = t.blocks[t.blocks.length - 1];
    t.moving[t.moving.axis] = top[t.moving.axis]; // exact center
    const res = dropBlock(t, 'Ben');
    if (res.result === 'grow') grew = true;
  }
  assert.equal(grew, true);
  assert.ok(t.blocks[t.blocks.length - 1].w > shrunkW);
});

test('Complete miss ends tower and drops entire block as debris', () => {
  const t = createTower({ id: 'p1', label: 'Ben' });
  t.moving.x = BASE_SIZE + 10;
  const res = dropBlock(t, 'Ben');
  assert.equal(res.result, 'miss');
  assert.equal(t.alive, false);
  assert.equal(t.moving, null);
  assert.equal(t.debris.length, 1);
});

test('Team mode rotates active turn between teammates after each successful drop', () => {
  const teamTower = createTower({
    id: 'blue',
    label: 'Team Blau',
    teamId: 'blue',
    members: [{ id: 'p1', name: 'Alice' }, { id: 'p2', name: 'Bob' }]
  });
  assert.equal(getActiveTurnMember(teamTower).id, 'p1');
  assert.equal(canPlayerDrop(teamTower, 'p1'), true);
  assert.equal(canPlayerDrop(teamTower, 'p2'), false);

  teamTower.moving.x = 0;
  dropBlock(teamTower, 'Alice');
  assert.equal(getActiveTurnMember(teamTower).id, 'p2');
  assert.equal(canPlayerDrop(teamTower, 'p1'), false);
  assert.equal(canPlayerDrop(teamTower, 'p2'), true);
});

test('stepTower oscillates moving block and steps debris gravity', () => {
  const t = createTower({ id: 'p1', label: 'Ben' });
  const x0 = t.moving.x;
  stepTower(t, 0.04);
  assert.notEqual(t.moving.x, x0);

  t.moving.x = 20;
  dropBlock(t, 'Ben');
  const y0 = t.debris[0].y;
  stepTower(t, 0.04);
  assert.ok(t.debris[0].y < y0);
});

test('computeStandings ranks by highest tower then perfect count', () => {
  const a = { label: 'A', score: 12, perfectCount: 3, alive: false };
  const b = { label: 'B', score: 18, perfectCount: 1, alive: false };
  const c = { label: 'C', score: 12, perfectCount: 7, alive: false };
  const ranked = computeStandings([a, b, c]);
  assert.deepEqual(ranked.map((x) => x.label), ['B', 'C', 'A']);
});

console.log(`\nAll ${passed} Stack tests passed!`);
