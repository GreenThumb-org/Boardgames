import assert from 'node:assert/strict';
import {
  DICE_COUNT,
  MAX_ROLLS,
  TOTAL_ROUNDS,
  CATEGORIES,
  scoreCategory,
  computeSheetTotals,
  evaluateAllCategories,
  createMatchState,
  toggleDieLock,
  applyRollResult,
  chooseCategory,
  canRollNow,
  decideBotAction,
  chooseBotCategory
} from '../js/engine.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Pascheln (5-Dice Yahtzee) engine unit tests...');

test('Upper section scoring (Einser..Sechser)', () => {
  assert.equal(scoreCategory([1, 1, 3, 5, 1], 'ones'), 3);
  assert.equal(scoreCategory([2, 2, 2, 4, 6], 'twos'), 6);
  assert.equal(scoreCategory([3, 3, 3, 3, 1], 'threes'), 12);
  assert.equal(scoreCategory([4, 4, 2, 1, 6], 'fours'), 8);
  assert.equal(scoreCategory([5, 5, 5, 5, 5], 'fives'), 25);
  assert.equal(scoreCategory([6, 6, 6, 2, 1], 'sixes'), 18);
  assert.equal(scoreCategory([1, 2, 3, 4, 5], 'sixes'), 0);
});

test('Lower section scoring: 3er-Pasch, 4er-Pasch, Full House, Straßen, Pasch, Chance', () => {
  // Dreierpasch & Viererpasch
  assert.equal(scoreCategory([4, 4, 4, 2, 6], 'threeOfKind'), 20);
  assert.equal(scoreCategory([4, 4, 3, 2, 6], 'threeOfKind'), 0);
  assert.equal(scoreCategory([5, 5, 5, 5, 2], 'fourOfKind'), 22);
  assert.equal(scoreCategory([5, 5, 5, 2, 2], 'fourOfKind'), 0);

  // Full House (3 + 2 = 25; 5 of a kind without Yahtzee bonus is NOT Full House)
  assert.equal(scoreCategory([3, 3, 3, 6, 6], 'fullHouse'), 25);
  assert.equal(scoreCategory([3, 3, 3, 3, 3], 'fullHouse'), 0);
  assert.equal(scoreCategory([1, 2, 3, 4, 5], 'fullHouse'), 0);

  // Kleine Straße (30) & Große Straße (40)
  assert.equal(scoreCategory([1, 2, 3, 4, 6], 'smallStraight'), 30);
  assert.equal(scoreCategory([2, 3, 4, 5, 5], 'smallStraight'), 30);
  assert.equal(scoreCategory([6, 4, 3, 5, 1], 'smallStraight'), 30);
  assert.equal(scoreCategory([1, 2, 3, 5, 6], 'smallStraight'), 0);

  assert.equal(scoreCategory([1, 2, 3, 4, 5], 'largeStraight'), 40);
  assert.equal(scoreCategory([6, 5, 4, 3, 2], 'largeStraight'), 40);
  assert.equal(scoreCategory([1, 2, 3, 4, 6], 'largeStraight'), 0);

  // Pasch / Yahtzee (50) & Chance
  assert.equal(scoreCategory([6, 6, 6, 6, 6], 'yahtzee'), 50);
  assert.equal(scoreCategory([6, 6, 6, 6, 5], 'yahtzee'), 0);
  assert.equal(scoreCategory([1, 2, 3, 4, 6], 'chance'), 16);
});

test('Upper bonus (+35) triggers at >= 63 upper points', () => {
  const below = { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 17 };
  assert.equal(computeSheetTotals(below).upperSum, 62);
  assert.equal(computeSheetTotals(below).upperBonus, 0);
  assert.equal(computeSheetTotals(below).upperRemaining, 1);

  const exact = { ones: 3, twos: 6, threes: 9, fours: 12, fives: 15, sixes: 18 };
  assert.equal(computeSheetTotals(exact).upperSum, 63);
  assert.equal(computeSheetTotals(exact).upperBonus, 35);
  assert.equal(computeSheetTotals(exact).grandTotal, 98);
});

test('5-dice locks persist across rolls and 3-roll cap is enforced', () => {
  const s = createMatchState([{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }]);
  assert.equal(s.dice.length, DICE_COUNT);
  assert.equal(s.locked.length, DICE_COUNT);

  applyRollResult(s, [6, 2, 6, 1, 6]);
  assert.equal(s.rollsUsed, 1);
  toggleDieLock(s, 0);
  toggleDieLock(s, 2);
  toggleDieLock(s, 4);

  applyRollResult(s, [1, 5, 1, 6, 1]);
  assert.deepEqual(s.dice, [6, 5, 6, 6, 6]);
  assert.equal(s.rollsUsed, 2);

  applyRollResult(s, [2, 6, 2, 2, 2]);
  assert.equal(s.rollsUsed, MAX_ROLLS);
  assert.equal(canRollNow(s), false);
});

test('Yahtzee bonus (+100) and Joker rule on second 5-of-a-kind', () => {
  const s = createMatchState([{ id: 'a', name: 'A' }]);
  applyRollResult(s, [5, 5, 5, 5, 5]);
  const r1 = chooseCategory(s, 'yahtzee');
  assert.equal(r1.points, 50);
  assert.equal(r1.bonusAwarded, false);

  // Second 5-of-a-kind -> +100 bonus AND Joker allows Full House = 25!
  applyRollResult(s, [4, 4, 4, 4, 4]);
  const previews = evaluateAllCategories(s.dice, s.players[0].sheet);
  assert.equal(previews.fullHouse, 25);
  assert.equal(previews.largeStraight, 40);

  const r2 = chooseCategory(s, 'fullHouse');
  assert.equal(r2.points, 25);
  assert.equal(r2.bonusAwarded, true);
  assert.equal(s.players[0].yahtzeeBonuses, 1);
  assert.equal(computeSheetTotals(s.players[0].sheet, s.players[0].yahtzeeBonuses).grandTotal, 175);
});

test('Full 13-round 2-player match completes and ranks winner by grandTotal', () => {
  const s = createMatchState([
    { id: 'p1', name: 'Alice' },
    { id: 'p2', name: 'Bob' }
  ]);
  const catIds = CATEGORIES.map((c) => c.id);

  let lastRes = null;
  for (let round = 0; round < TOTAL_ROUNDS; round++) {
    // Player 1 rolls high 6s
    applyRollResult(s, [6, 6, 6, 6, 6]);
    lastRes = chooseCategory(s, catIds[round]);

    // Player 2 rolls low 1s
    applyRollResult(s, [1, 1, 1, 1, 1]);
    lastRes = chooseCategory(s, catIds[round]);
  }

  assert.equal(lastRes.phase, 'game_over');
  assert.equal(s.phase, 'game_over');
  assert.equal(s.winnerId, 'p1');
  assert.ok(s.standings[0].grandTotal > s.standings[1].grandTotal);
});

test('Bot AI scores Yahtzee immediately and keeps multiples on re-rolls', () => {
  const s = createMatchState([{ id: 'bot', name: 'Bot', isBot: true }]);
  applyRollResult(s, [6, 6, 6, 6, 6]);
  const dec1 = decideBotAction(s);
  assert.equal(dec1.action, 'score');
  assert.equal(dec1.categoryId, 'yahtzee');

  const s2 = createMatchState([{ id: 'bot', name: 'Bot', isBot: true }]);
  applyRollResult(s2, [4, 4, 4, 2, 1]);
  const dec2 = decideBotAction(s2);
  assert.equal(dec2.action, 'roll');
  assert.deepEqual(dec2.lock, [true, true, true, false, false]);

  // Bot picks Large Straight when rolled on final roll
  assert.equal(chooseBotCategory([2, 3, 4, 5, 6], s2.players[0].sheet), 'largeStraight');
});

console.log(`\nAll ${passed} Pascheln (Yahtzee) tests passed!`);
