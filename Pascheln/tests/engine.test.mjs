import assert from 'node:assert/strict';
import {
  evaluateRoll,
  compareRolls,
  createMatchState,
  toggleDieLock,
  applyRollResult,
  finishPlayerTurn,
  startNextRound,
  decideBotAction
} from '../js/engine.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Pascheln engine unit tests...');

test('Hand ranking: Dreier-Pasch > Straße > Paar > Hohe Zahl', () => {
  assert.ok(compareRolls([6, 6, 6], [1, 1, 1]) > 0);
  assert.ok(compareRolls([1, 1, 1], [6, 5, 4]) > 0);
  assert.ok(compareRolls([4, 5, 6], [1, 2, 3]) > 0);
  assert.ok(compareRolls([1, 2, 3], [6, 6, 5]) > 0);
  assert.ok(compareRolls([6, 6, 5], [6, 5, 3]) > 0);
  assert.equal(evaluateRoll([3, 6, 5]).shortLabel, '653');
  assert.equal(evaluateRoll([5, 5, 5]).category, 4);
});

test('Locked dice keep their values across re-rolls', () => {
  const s = createMatchState([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  applyRollResult(s, [6, 2, 6]);
  toggleDieLock(s, 0);
  toggleDieLock(s, 2);
  applyRollResult(s, [1, 5, 1]); // Locked 0 and 2 must remain 6!
  assert.deepEqual(s.dice, [6, 5, 6]);
  assert.equal(s.rollsUsed, 2);
});

test('Vorleger roll count caps maxRollsThisRound for subsequent players', () => {
  const s = createMatchState([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  applyRollResult(s, [5, 5, 5]); // Vorleger stops after 1 roll!
  finishPlayerTurn(s);
  assert.equal(s.maxRollsThisRound, 1);
  assert.equal(s.turnPos, 1);
});

test('Lowest hand loses 1 life and eliminated players leave next round', () => {
  const s = createMatchState(
    [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    { startLives: 1 }
  );
  applyRollResult(s, [6, 6, 6]);
  finishPlayerTurn(s);

  applyRollResult(s, [4, 2, 1]);
  const res = finishPlayerTurn(s);
  assert.equal(res.phase, 'game_over');
  assert.equal(s.winnerId, 'a');
  assert.equal(s.players[1].lives, 0);
  assert.equal(s.players[1].eliminated, true);
});

test('startNextRound advances round with surviving loser as Vorleger', () => {
  const s = createMatchState(
    [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
    { startLives: 3 }
  );
  applyRollResult(s, [6, 5, 4]);
  finishPlayerTurn(s);
  applyRollResult(s, [4, 2, 1]);
  const res = finishPlayerTurn(s);
  assert.equal(res.phase, 'round_end');
  assert.equal(s.players[1].lives, 2);

  assert.equal(startNextRound(s), true);
  assert.equal(s.round, 2);
  assert.equal(s.turnOrder[0], 1); // Loser starts as Vorleger
});

test('Bot AI stands on strong triple and locks pairs on re-roll', () => {
  const s = createMatchState([{ id: 'a', name: 'Bot', isBot: true }, { id: 'b', name: 'B' }]);
  applyRollResult(s, [4, 4, 4]);
  assert.equal(decideBotAction(s).action, 'stand');

  const s2 = createMatchState([{ id: 'a', name: 'Bot', isBot: true }, { id: 'b', name: 'B' }]);
  applyRollResult(s2, [3, 3, 1]);
  const dec = decideBotAction(s2);
  assert.equal(dec.action, 'roll');
  assert.deepEqual(dec.lock, [true, true, false]);
});

console.log(`\nAll ${passed} Pascheln tests passed!`);
