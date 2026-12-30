// Pascheln – Classic 5-Dice Yahtzee / Kniffel Engine (Pure, Deterministic, Unit-Testable)
// Rules (Official Yahtzee / Kniffel):
//  - 5 dice, up to 3 rolls per turn; players may lock/unlock any dice between rolls
//  - 13 rounds: each player fills all 13 categories on their scorecard ("Spielblock") once
//  - Upper Section (Einser..Sechser): sum of matching dice; +35 Bonus if Upper Sum >= 63
//  - Lower Section:
//      * Dreierpasch (3 of a kind): sum of all 5 dice
//      * Viererpasch (4 of a kind): sum of all 5 dice
//      * Full House (3 + 2): 25 pts
//      * Kleine Straße (4 in a row): 30 pts
//      * Große Straße (5 in a row): 40 pts
//      * Pasch / Yahtzee (5 of a kind): 50 pts (+100 Bonus for each additional 5-of-a-kind if Yahtzee = 50)
//      * Chance: sum of all 5 dice
//  - Highest Grand Total after 13 rounds wins!

export const DICE_COUNT = 5;
export const MAX_ROLLS = 3;
export const TOTAL_ROUNDS = 13;
export const MAX_PLAYERS = 6;
export const UPPER_BONUS_THRESHOLD = 63;
export const UPPER_BONUS_POINTS = 35;
export const YAHTZEE_BONUS_POINTS = 100;

export const PLAYER_COLORS = ['#38bdf8', '#fb7185', '#cde291', '#fbbf24', '#a78bfa', '#34d399'];

export const CATEGORIES = [
  { id: 'ones',          label: 'Einser',        short: '1er',   section: 'upper', face: 1, hint: 'Nur Einser zählen' },
  { id: 'twos',          label: 'Zweier',        short: '2er',   section: 'upper', face: 2, hint: 'Nur Zweier zählen' },
  { id: 'threes',        label: 'Dreier',        short: '3er',   section: 'upper', face: 3, hint: 'Nur Dreier zählen' },
  { id: 'fours',         label: 'Vierer',        short: '4er',   section: 'upper', face: 4, hint: 'Nur Vierer zählen' },
  { id: 'fives',         label: 'Fünfer',        short: '5er',   section: 'upper', face: 5, hint: 'Nur Fünfer zählen' },
  { id: 'sixes',         label: 'Sechser',       short: '6er',   section: 'upper', face: 6, hint: 'Nur Sechser zählen' },
  { id: 'threeOfKind',   label: 'Dreierpasch',   short: '3er-P', section: 'lower', hint: 'Alle Augen (mind. 3 Gleiche)' },
  { id: 'fourOfKind',    label: 'Viererpasch',   short: '4er-P', section: 'lower', hint: 'Alle Augen (mind. 4 Gleiche)' },
  { id: 'fullHouse',     label: 'Full House',    short: 'Full',  section: 'lower', hint: '3 Gleiche + 2 Gleiche = 25 Pkt.' },
  { id: 'smallStraight', label: 'Kleine Straße', short: 'Kl.Str', section: 'lower', hint: '4 aufeinanderfolgende = 30 Pkt.' },
  { id: 'largeStraight', label: 'Große Straße',  short: 'Gr.Str', section: 'lower', hint: '5 aufeinanderfolgende = 40 Pkt.' },
  { id: 'yahtzee',       label: 'Pasch (5er)',   short: 'Pasch', section: 'lower', hint: '5 Gleiche = 50 Pkt. (+100 Bonus)' },
  { id: 'chance',        label: 'Chance',        short: 'Chance', section: 'lower', hint: 'Summe aller 5 Würfel' }
];

export const UPPER_IDS = CATEGORIES.filter((c) => c.section === 'upper').map((c) => c.id);
export const LOWER_IDS = CATEGORIES.filter((c) => c.section === 'lower').map((c) => c.id);
export const CATEGORY_MAP = Object.fromEntries(CATEGORIES.map((c) => [c.id, c]));

export function createEmptySheet() {
  const sheet = {};
  for (const c of CATEGORIES) sheet[c.id] = null;
  return sheet;
}

function getCounts(dice) {
  const counts = [0, 0, 0, 0, 0, 0, 0];
  let sum = 0;
  for (let i = 0; i < DICE_COUNT; i++) {
    const v = Math.max(1, Math.min(6, Math.round(Number(dice[i]) || 1)));
    counts[v]++;
    sum += v;
  }
  return { counts, sum };
}

export function isYahtzeeRoll(dice) {
  if (!Array.isArray(dice) || dice.length !== DICE_COUNT) return false;
  const first = Number(dice[0]);
  if (first < 1 || first > 6) return false;
  return dice.every((v) => Number(v) === first);
}

/**
 * Calculates the Yahtzee score for `dice` (array of 5 values 1..6) in `categoryId`.
 * Pass `sheet` to apply official Yahtzee Joker rules when a bonus 5-of-a-kind is rolled.
 */
export function scoreCategory(dice, categoryId, sheet = null) {
  const { counts, sum } = getCounts(dice);
  const maxCount = Math.max(counts[1], counts[2], counts[3], counts[4], counts[5], counts[6]);
  const yahtzee = maxCount === 5;
  const isJoker = yahtzee && sheet && sheet.yahtzee === 50;

  switch (categoryId) {
    case 'ones':   return counts[1] * 1;
    case 'twos':   return counts[2] * 2;
    case 'threes': return counts[3] * 3;
    case 'fours':  return counts[4] * 4;
    case 'fives':  return counts[5] * 5;
    case 'sixes':  return counts[6] * 6;

    case 'threeOfKind':
      return maxCount >= 3 ? sum : 0;

    case 'fourOfKind':
      return maxCount >= 4 ? sum : 0;

    case 'fullHouse': {
      const has3 = counts.includes(3);
      const has2 = counts.includes(2);
      return (has3 && has2) || isJoker ? 25 : 0;
    }

    case 'smallStraight': {
      if (isJoker) return 30;
      const mask =
        (counts[1] > 0 ? 1 : 0) |
        (counts[2] > 0 ? 2 : 0) |
        (counts[3] > 0 ? 4 : 0) |
        (counts[4] > 0 ? 8 : 0) |
        (counts[5] > 0 ? 16 : 0) |
        (counts[6] > 0 ? 32 : 0);
      const hasSmall = (mask & 0b001111) === 0b001111 ||
                       (mask & 0b011110) === 0b011110 ||
                       (mask & 0b111100) === 0b111100;
      return hasSmall ? 30 : 0;
    }

    case 'largeStraight': {
      if (isJoker) return 40;
      const mask =
        (counts[1] > 0 ? 1 : 0) |
        (counts[2] > 0 ? 2 : 0) |
        (counts[3] > 0 ? 4 : 0) |
        (counts[4] > 0 ? 8 : 0) |
        (counts[5] > 0 ? 16 : 0) |
        (counts[6] > 0 ? 32 : 0);
      return (mask === 0b011111 || mask === 0b111110) ? 40 : 0;
    }

    case 'yahtzee':
      return yahtzee ? 50 : 0;

    case 'chance':
      return sum;

    default:
      return 0;
  }
}

/**
 * Returns a human-readable highlight label for the current 5-dice roll.
 */
export function describeRoll(dice) {
  if (!Array.isArray(dice) || dice.length !== DICE_COUNT) return '-';
  if (scoreCategory(dice, 'yahtzee') === 50) return `PASCH! (${dice[0]}-${dice[0]}-${dice[0]}-${dice[0]}-${dice[0]})`;
  if (scoreCategory(dice, 'largeStraight') === 40) return 'Große Straße (40)';
  if (scoreCategory(dice, 'smallStraight') === 30) return 'Kleine Straße (30)';
  if (scoreCategory(dice, 'fullHouse') === 25) return 'Full House (25)';
  const f4 = scoreCategory(dice, 'fourOfKind');
  if (f4 > 0) return `Viererpasch (${f4})`;
  const f3 = scoreCategory(dice, 'threeOfKind');
  if (f3 > 0) return `Dreierpasch (${f3})`;
  const sum = dice.reduce((a, b) => a + Number(b || 0), 0);
  return `Augensumme ${sum}`;
}

/**
 * Computes Upper Sum, Upper Bonus (+35 at >=63), Lower Sum, Yahtzee Bonus (+100 each), and Grand Total.
 */
export function computeSheetTotals(sheet, yahtzeeBonuses = 0) {
  let upperSum = 0;
  let lowerSum = 0;
  let filledCount = 0;

  for (const id of UPPER_IDS) {
    if (sheet[id] !== null && sheet[id] !== undefined) {
      upperSum += sheet[id];
      filledCount++;
    }
  }
  for (const id of LOWER_IDS) {
    if (sheet[id] !== null && sheet[id] !== undefined) {
      lowerSum += sheet[id];
      filledCount++;
    }
  }

  const upperBonus = upperSum >= UPPER_BONUS_THRESHOLD ? UPPER_BONUS_POINTS : 0;
  const yahtzeeBonus = Math.max(0, Number(yahtzeeBonuses) || 0) * YAHTZEE_BONUS_POINTS;
  const grandTotal = upperSum + upperBonus + lowerSum + yahtzeeBonus;

  return {
    upperSum,
    upperBonus,
    upperRemaining: Math.max(0, UPPER_BONUS_THRESHOLD - upperSum),
    lowerSum,
    yahtzeeBonus,
    grandTotal,
    filledCount
  };
}

/**
 * Evaluates live preview points for every unfilled category on `sheet`.
 */
export function evaluateAllCategories(dice, sheet) {
  const previews = {};
  for (const c of CATEGORIES) {
    if (sheet[c.id] === null || sheet[c.id] === undefined) {
      previews[c.id] = scoreCategory(dice, c.id, sheet);
    }
  }
  return previews;
}

export function createMatchState(players) {
  const list = players.map((p, idx) => ({
    id: p.id,
    name: p.name,
    color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
    isBot: !!p.isBot,
    sheet: createEmptySheet(),
    yahtzeeBonuses: 0,
    lastScored: null // { categoryId, points, bonusAwarded }
  }));

  return {
    players: list,
    round: 1,
    activePlayerIdx: 0,
    rollsUsed: 0,
    dice: [1, 2, 3, 4, 5],
    locked: [false, false, false, false, false],
    phase: 'playing', // 'playing' | 'game_over'
    winnerId: null,
    standings: null
  };
}

export function getActivePlayerIndex(state) {
  if (!state || !state.players || state.players.length === 0) return 0;
  return state.activePlayerIdx % state.players.length;
}

export function getActivePlayer(state) {
  return state.players[getActivePlayerIndex(state)] || null;
}

export function canRollNow(state) {
  if (!state || state.phase !== 'playing') return false;
  if (state.rollsUsed >= MAX_ROLLS) return false;
  if (state.rollsUsed > 0 && state.locked.every(Boolean)) return false;
  return true;
}

export function toggleDieLock(state, dieIdx) {
  if (!state || state.phase !== 'playing' || state.rollsUsed === 0) return false;
  if (dieIdx < 0 || dieIdx >= DICE_COUNT) return false;
  state.locked[dieIdx] = !state.locked[dieIdx];
  return true;
}

/**
 * Applies a roll result `newDice` (array of 5 values 1..6; locked dice keep their previous values).
 */
export function applyRollResult(state, newDice) {
  if (!canRollNow(state)) return null;
  for (let i = 0; i < DICE_COUNT; i++) {
    if (!state.locked[i] || state.rollsUsed === 0) {
      const v = Math.max(1, Math.min(6, Math.round(Number(newDice[i]) || 1)));
      state.dice[i] = v;
    }
  }
  state.rollsUsed += 1;
  return {
    dice: state.dice.slice(),
    label: describeRoll(state.dice),
    isYahtzee: isYahtzeeRoll(state.dice)
  };
}

/**
 * Records the current dice in `categoryId` for the active player and advances to the next turn.
 */
export function chooseCategory(state, categoryId) {
  if (!state || state.phase !== 'playing' || state.rollsUsed === 0) return null;
  if (!CATEGORY_MAP[categoryId]) return null;

  const p = getActivePlayer(state);
  if (!p || p.sheet[categoryId] !== null) return null;

  const bonusAwarded = isYahtzeeRoll(state.dice) && p.sheet.yahtzee === 50;
  const points = scoreCategory(state.dice, categoryId, p.sheet);

  p.sheet[categoryId] = points;
  if (bonusAwarded) p.yahtzeeBonuses += 1;
  p.lastScored = { categoryId, points, bonusAwarded };

  const totals = computeSheetTotals(p.sheet, p.yahtzeeBonuses);

  // Advance to next player / round
  state.rollsUsed = 0;
  state.locked = [false, false, false, false, false];

  const nextIdx = (state.activePlayerIdx + 1) % state.players.length;
  if (nextIdx === 0) {
    state.round += 1;
  }
  state.activePlayerIdx = nextIdx;

  // Check if all players have filled all 13 categories
  const allDone = state.players.every(
    (pl) => computeSheetTotals(pl.sheet, pl.yahtzeeBonuses).filledCount >= TOTAL_ROUNDS
  );

  if (allDone) {
    state.phase = 'game_over';
    state.round = TOTAL_ROUNDS;
    state.standings = state.players
      .map((pl) => {
        const t = computeSheetTotals(pl.sheet, pl.yahtzeeBonuses);
        return {
          id: pl.id,
          name: pl.name,
          color: pl.color,
          ...t
        };
      })
      .sort((a, b) => b.grandTotal - a.grandTotal);
    state.winnerId = state.standings[0]?.id || null;
    return { phase: 'game_over', points, bonusAwarded, totals, standings: state.standings };
  }

  return {
    phase: 'playing',
    points,
    bonusAwarded,
    totals,
    nextPlayerIdx: state.activePlayerIdx
  };
}

// ---------- Smart Yahtzee AI ----------

function lockMaskForFace(dice, face) {
  return dice.map((v) => v === face);
}

function lockMaskForStraight(dice) {
  // Keep unique dice that belong to the longest consecutive run
  const unique = Array.from(new Set(dice)).sort((a, b) => a - b);
  let bestRun = [];
  let cur = [];
  for (let i = 0; i < unique.length; i++) {
    if (cur.length === 0 || unique[i] === cur[cur.length - 1] + 1) {
      cur.push(unique[i]);
    } else {
      if (cur.length > bestRun.length) bestRun = cur;
      cur = [unique[i]];
    }
  }
  if (cur.length > bestRun.length) bestRun = cur;

  const needed = new Set(bestRun);
  const used = new Set();
  return dice.map((v) => {
    if (needed.has(v) && !used.has(v)) {
      used.add(v);
      return true;
    }
    return false;
  });
}

/**
 * Picks the best open category for `dice` given `sheet`.
 */
export function chooseBotCategory(dice, sheet) {
  const open = CATEGORIES.filter((c) => sheet[c.id] === null);
  if (open.length === 0) return null;

  const totals = computeSheetTotals(sheet, 0);
  let bestId = open[0].id;
  let bestUtility = -Infinity;

  for (const c of open) {
    const pts = scoreCategory(dice, c.id, sheet);
    let util = pts;

    if (c.id === 'yahtzee') {
      util = pts === 50 ? 200 : -22; // Never waste Yahtzee early if avoidable
    } else if (c.id === 'largeStraight') {
      util = pts === 40 ? 90 : -14;
    } else if (c.id === 'smallStraight') {
      util = pts === 30 ? 60 : -10;
    } else if (c.id === 'fullHouse') {
      util = pts === 25 ? 52 : -8;
    } else if (c.section === 'upper') {
      const target = c.face * 3; // 3 of a kind in upper keeps pace for 63 bonus
      if (pts >= target) util += 14 + (totals.upperRemaining > 0 ? 6 : 0);
      else if (pts === 0) util -= c.face * 2.5; // Prefer scratching 1s/2s over 5s/6s
    } else if (c.id === 'chance') {
      util = pts >= 22 ? pts - 4 : pts - 14; // Save Chance as safety net
    } else if (c.id === 'fourOfKind') {
      util = pts > 0 ? pts + 8 : -9;
    } else if (c.id === 'threeOfKind') {
      util = pts > 0 ? pts + 2 : -7;
    }

    if (util > bestUtility) {
      bestUtility = util;
      bestId = c.id;
    }
  }

  return bestId;
}

/**
 * Smart AI turn step: returns `{ action: 'roll', lock: boolean[5] }` or `{ action: 'score', categoryId }`.
 */
export function decideBotAction(state) {
  const p = getActivePlayer(state);
  if (!p) return { action: 'roll', lock: [false, false, false, false, false] };

  if (state.rollsUsed === 0) {
    return { action: 'roll', lock: [false, false, false, false, false] };
  }

  const dice = state.dice;
  const sheet = p.sheet;

  if (state.rollsUsed >= MAX_ROLLS) {
    return { action: 'score', categoryId: chooseBotCategory(dice, sheet) };
  }

  // Stop early if we already hit a premium open category!
  if (isYahtzeeRoll(dice) && (sheet.yahtzee === null || sheet.yahtzee === 50)) {
    return { action: 'score', categoryId: chooseBotCategory(dice, sheet) };
  }
  if (sheet.largeStraight === null && scoreCategory(dice, 'largeStraight', sheet) === 40) {
    return { action: 'score', categoryId: 'largeStraight' };
  }
  if (sheet.fullHouse === null && scoreCategory(dice, 'fullHouse', sheet) === 25 && sheet.yahtzee !== null) {
    return { action: 'score', categoryId: 'fullHouse' };
  }

  // Decide which dice to keep for next roll
  const { counts } = getCounts(dice);
  let bestFace = 6;
  let bestFreq = 0;
  for (let f = 6; f >= 1; f--) {
    if (counts[f] > bestFreq) {
      bestFreq = counts[f];
      bestFace = f;
    }
  }

  // 4 of a kind -> chase Yahtzee!
  if (bestFreq === 4) {
    return { action: 'roll', lock: lockMaskForFace(dice, bestFace) };
  }

  // Small straight achieved and Large Straight still open -> keep the 4-run!
  if (sheet.largeStraight === null && scoreCategory(dice, 'smallStraight', sheet) === 30) {
    return { action: 'roll', lock: lockMaskForStraight(dice) };
  }

  // 3 of a kind -> keep the triple to chase 4-of-a-kind / Full House / Yahtzee
  if (bestFreq === 3) {
    return { action: 'roll', lock: lockMaskForFace(dice, bestFace) };
  }

  // Two pairs and Full House open -> keep both pairs
  const pairs = [];
  for (let f = 6; f >= 1; f--) if (counts[f] === 2) pairs.push(f);
  if (pairs.length === 2 && sheet.fullHouse === null) {
    return { action: 'roll', lock: dice.map((v) => v === pairs[0] || v === pairs[1]) };
  }

  // If either straight is open and we have a 3-run, chase the straight
  if (sheet.smallStraight === null || sheet.largeStraight === null) {
    const strMask = lockMaskForStraight(dice);
    if (strMask.filter(Boolean).length >= 3 && bestFreq <= 2) {
      return { action: 'roll', lock: strMask };
    }
  }

  // Single pair -> keep the pair
  if (bestFreq === 2) {
    return { action: 'roll', lock: lockMaskForFace(dice, bestFace) };
  }

  // Otherwise keep 6s or 5s if present
  const highMask = dice.map((v) => v >= 5);
  return { action: 'roll', lock: highMask.some(Boolean) ? highMask : [false, false, false, false, false] };
}
