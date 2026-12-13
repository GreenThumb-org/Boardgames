import assert from 'node:assert/strict';
import {
  RINK_W,
  RINK_H,
  MALLET_R,
  PUCK_R,
  createMatchState,
  clampMalletTarget,
  updateAiTarget,
  stepMatch
} from '../js/engine.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Table Hockey engine unit tests...');

test('Mallet clamping strictly keeps Player 1 on left half and Player 2 on right half', () => {
  const c0 = clampMalletTarget(0, RINK_W * 0.9, -20);
  assert.ok(c0.x <= RINK_W / 2 - MALLET_R);
  assert.ok(c0.y >= MALLET_R);

  const c1 = clampMalletTarget(1, 50, RINK_H + 50);
  assert.ok(c1.x >= RINK_W / 2 + MALLET_R);
  assert.ok(c1.y <= RINK_H - MALLET_R);
});

test('Puck bounces cleanly off top and bottom walls', () => {
  const s = createMatchState({ targetScore: 7 });
  s.pauseTimer = 0;
  s.puck.x = RINK_W / 2;
  s.puck.y = PUCK_R + 2;
  s.puck.vy = -500;
  const events = stepMatch(s, 0.03);
  assert.ok(s.puck.vy > 0, 'Puck should bounce downward off top wall');
  assert.ok(events.some((e) => e.type === 'wall'));
});

test('Mallet striking puck imparts forward slap-shot velocity', () => {
  const s = createMatchState({ targetScore: 7 });
  s.pauseTimer = 0;
  s.puck.x = 260;
  s.puck.y = RINK_H / 2;
  s.mallets[0].x = 210;
  s.mallets[0].y = RINK_H / 2;
  s.mallets[0].tx = 320;
  s.mallets[0].ty = RINK_H / 2;
  const events = stepMatch(s, 0.04);
  assert.ok(s.puck.vx > 200, 'Puck should accelerate right after slap-shot');
  assert.ok(events.some((e) => e.type === 'hit' && e.side === 0));
});

test('Crossing right goal mouth awards goal to Player 1 and resets puck to Player 2', () => {
  const s = createMatchState({ targetScore: 5 });
  s.pauseTimer = 0;
  s.puck.x = RINK_W - 5;
  s.puck.y = RINK_H / 2;
  s.puck.vx = 900;
  const events = stepMatch(s, 0.05);
  assert.equal(s.scores[0], 1);
  assert.ok(events.some((e) => e.type === 'goal' && e.scorer === 0));
  assert.ok(s.puck.x > RINK_W / 2, 'Serve drops on conceded right side');
});

test('Reaching targetScore declares winner', () => {
  const s = createMatchState({ targetScore: 1 });
  s.pauseTimer = 0;
  s.puck.x = 5;
  s.puck.y = RINK_H / 2;
  s.puck.vx = -900;
  const events = stepMatch(s, 0.05);
  assert.equal(s.scores[1], 1);
  assert.equal(s.winner, 1);
  assert.ok(events.some((e) => e.type === 'win' && e.winner === 1));
});

test('AI moves right mallet to defend and stays inside right half', () => {
  const s = createMatchState({ aiLevel: 'hard' });
  s.pauseTimer = 0;
  s.puck.x = RINK_W * 0.72;
  s.puck.y = RINK_H * 0.3;
  updateAiTarget(s, 0.016);
  assert.ok(s.mallets[1].tx >= RINK_W / 2 + MALLET_R);
  assert.ok(s.mallets[1].tx <= RINK_W - MALLET_R);
});

console.log(`\nAll ${passed} Table Hockey tests passed!`);
