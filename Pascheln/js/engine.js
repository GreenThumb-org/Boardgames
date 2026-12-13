// Pascheln – Classic 3-Dice Pub Game Engine (Pure, Deterministic, Unit-Testable)
// Rules:
//  - 2–6 players (or Solo vs. AI Bots), each starts with `startLives` lives (default 3)
//  - First player of each round ("Vorleger") gets up to 3 rolls, locking any dice between rolls
//  - Stopping after k rolls (1..3) sets the roll cap `maxRollsThisRound = k` for all other players!
//  - Hand ranking (high -> low):
//      4: Dreier-Pasch (Triple): 6-6-6 > 5-5-5 > ... > 1-1-1
//      3: Straße (Straight):     4-5-6 > 3-4-5 > 2-3-4 > 1-2-3
//      2: Zweier-Pasch (Pair):   6-6-5 > 6-6-4 > ... > 1-1-2
//      1: Hohe Zahl (3-digit):   6-5-3 (653) > ... > 4-2-1 (421)
//  - At the end of each round, the player(s) with the weakest hand lose 1 life.
//  - Last player standing wins!

export const MAX_PLAYERS = 6;
export const PLAYER_COLORS = ['#38bdf8', '#fb7185', '#cde291', '#fbbf24', '#a78bfa', '#34d399'];

/**
 * Evaluates a 3-dice roll `[d1, d2, d3]` (values 1..6) into a comparable rank object.
 */
export function evaluateRoll(dice) {
  const sorted = (dice || [1, 1, 1]).map(Number).sort((a, b) => b - a);
  const [a, b, c] = sorted;

  // 4. Dreier-Pasch (Triple)
  if (a === b && b === c) {
    return {
      category: 4,
      score: 40000 + a * 100,
      label: `Dreier-Pasch (${a}-${a}-${a})`,
      shortLabel: `Pasch ${a}er`,
      dice: sorted
    };
  }

  // 3. Straße (Straight)
  if (a === b + 1 && b === c + 1) {
    return {
      category: 3,
      score: 30000 + a * 100,
      label: `Straße (${c}-${b}-${a})`,
      shortLabel: `Straße ${c}-${a}`,
      dice: sorted
    };
  }

  // 2. Zweier-Pasch (Pair + Kicker)
  if (a === b || b === c) {
    const pair = a === b ? a : b;
    const kicker = a === b ? c : a;
    return {
      category: 2,
      score: 20000 + pair * 100 + kicker,
      label: `Paar ${pair}er (+${kicker})`,
      shortLabel: `Paar ${pair}er`,
      dice: sorted
    };
  }

  // 1. Hohe Zahl (sorted high-to-low, e.g. 6-5-3 -> 653)
  const num = a * 100 + b * 10 + c;
  return {
    category: 1,
    score: 10000 + num,
    label: `Zahl ${num}`,
    shortLabel: `${num}`,
    dice: sorted
  };
}

export function compareRolls(diceA, diceB) {
  return evaluateRoll(diceA).score - evaluateRoll(diceB).score;
}

export function createMatchState(players, { startLives = 3 } = {}) {
  const lives = Math.max(1, Math.min(9, Number(startLives) || 3));
  const list = players.map((p, idx) => ({
    id: p.id,
    name: p.name,
    color: p.color || PLAYER_COLORS[idx % PLAYER_COLORS.length],
    isBot: !!p.isBot,
    lives,
    eliminated: false,
    roundRoll: null,      // [d1, d2, d3] finalized for current round
    roundEval: null
  }));

  return {
    players: list,
    round: 1,
    starterIdx: 0,        // Index of Vorleger for current round
    turnOrder: list.map((_, i) => i),
    turnPos: 0,           // Position in turnOrder
    maxRollsThisRound: 3, // Set by Vorleger when they lock in
    rollsUsed: 0,
    dice: [1, 2, 3],
    locked: [false, false, false],
    phase: 'playing',     // 'playing' | 'round_end' | 'game_over'
    lastRoundSummary: null,
    winnerId: null
  };
}

export function getActivePlayerIndex(state) {
  if (!state || !state.turnOrder || state.turnOrder.length === 0) return 0;
  return state.turnOrder[state.turnPos % state.turnOrder.length];
}

export function getActivePlayer(state) {
  return state.players[getActivePlayerIndex(state)] || null;
}

export function canRollNow(state) {
  if (!state || state.phase !== 'playing') return false;
  if (state.rollsUsed >= state.maxRollsThisRound) return false;
  if (state.rollsUsed > 0 && state.locked.every(Boolean)) return false;
  return true;
}

export function toggleDieLock(state, dieIdx) {
  if (!state || state.phase !== 'playing' || state.rollsUsed === 0) return false;
  if (dieIdx < 0 || dieIdx > 2) return false;
  state.locked[dieIdx] = !state.locked[dieIdx];
  return true;
}

/**
 * Applies a roll result `newDice` (array of 3 values 1..6; locked dice keep their previous values).
 */
export function applyRollResult(state, newDice) {
  if (!canRollNow(state)) return null;
  for (let i = 0; i < 3; i++) {
    if (!state.locked[i] || state.rollsUsed === 0) {
      const v = Math.max(1, Math.min(6, Math.round(Number(newDice[i]) || 1)));
      state.dice[i] = v;
    }
  }
  state.rollsUsed += 1;
  return evaluateRoll(state.dice);
}

/**
 * Current player stands with their current dice (or automatically stands when rollsUsed === maxRollsThisRound).
 */
export function finishPlayerTurn(state) {
  if (!state || state.phase !== 'playing' || state.rollsUsed === 0) return null;

  const pIdx = getActivePlayerIndex(state);
  const p = state.players[pIdx];
  p.roundRoll = state.dice.slice();
  p.roundEval = evaluateRoll(p.roundRoll);

  // If this player was the Vorleger (turnPos === 0), their roll count sets the cap for everyone else!
  if (state.turnPos === 0) {
    state.maxRollsThisRound = Math.max(1, Math.min(3, state.rollsUsed));
  }

  state.turnPos += 1;
  state.rollsUsed = 0;
  state.locked = [false, false, false];

  // Everyone in the round finished? -> Resolve round!
  if (state.turnPos >= state.turnOrder.length) {
    return resolveRound(state);
  }

  return { phase: 'playing', nextPlayerIdx: getActivePlayerIndex(state) };
}

function resolveRound(state) {
  const activeIndices = state.turnOrder.slice();
  let minScore = Infinity;
  let maxScore = -Infinity;

  for (const idx of activeIndices) {
    const sc = state.players[idx].roundEval ? state.players[idx].roundEval.score : 0;
    if (sc < minScore) minScore = sc;
    if (sc > maxScore) maxScore = sc;
  }

  const losers = activeIndices.filter((idx) => (state.players[idx].roundEval?.score ?? 0) === minScore);
  const winners = activeIndices.filter((idx) => (state.players[idx].roundEval?.score ?? 0) === maxScore);

  // Only deduct lives if not everyone tied identically
  const isFullTie = losers.length === activeIndices.length;
  if (!isFullTie) {
    for (const idx of losers) {
      state.players[idx].lives = Math.max(0, state.players[idx].lives - 1);
      if (state.players[idx].lives === 0) {
        state.players[idx].eliminated = true;
      }
    }
  }

  const alive = state.players.map((p, i) => ({ p, i })).filter((x) => !x.p.eliminated);
  state.lastRoundSummary = {
    round: state.round,
    losers: isFullTie ? [] : losers.map((i) => state.players[i].name),
    winners: winners.map((i) => state.players[i].name),
    isFullTie,
    rolls: activeIndices.map((i) => ({
      id: state.players[i].id,
      name: state.players[i].name,
      color: state.players[i].color,
      dice: state.players[i].roundRoll,
      label: state.players[i].roundEval?.label || '-',
      score: state.players[i].roundEval?.score || 0,
      lostLife: !isFullTie && losers.includes(i),
      lives: state.players[i].lives
    })).sort((a, b) => b.score - a.score)
  };

  if (alive.length <= 1) {
    state.phase = 'game_over';
    state.winnerId = alive[0] ? alive[0].p.id : (state.players[winners[0]]?.id || null);
    return { phase: 'game_over', summary: state.lastRoundSummary };
  }

  // First surviving loser (or next alive player) becomes Vorleger next round
  const nextStarter = losers.find((i) => !state.players[i].eliminated);
  state.starterIdx = nextStarter !== undefined ? nextStarter : alive[0].i;
  state.phase = 'round_end';
  return { phase: 'round_end', summary: state.lastRoundSummary };
}

export function startNextRound(state) {
  if (!state || state.phase !== 'round_end') return false;
  state.round += 1;
  const n = state.players.length;
  const order = [];
  for (let offset = 0; offset < n; offset++) {
    const idx = (state.starterIdx + offset) % n;
    if (!state.players[idx].eliminated) order.push(idx);
  }
  for (const p of state.players) {
    p.roundRoll = null;
    p.roundEval = null;
  }
  state.turnOrder = order;
  state.turnPos = 0;
  state.maxRollsThisRound = 3;
  state.rollsUsed = 0;
  state.locked = [false, false, false];
  state.phase = 'playing';
  return true;
}

/**
 * Smart AI decision for Pascheln: decides which dice to lock and whether to stand or roll again.
 */
export function decideBotAction(state) {
  if (state.rollsUsed === 0) return { action: 'roll', lock: [false, false, false] };
  if (state.rollsUsed >= state.maxRollsThisRound) return { action: 'stand', lock: [true, true, true] };

  const ev = evaluateRoll(state.dice);
  // Find current lowest score among players who already rolled this round
  let lowestSoFar = Infinity;
  for (let i = 0; i < state.turnPos; i++) {
    const p = state.players[state.turnOrder[i]];
    if (p.roundEval && p.roundEval.score < lowestSoFar) lowestSoFar = p.roundEval.score;
  }

  // If Vorleger: stand early on strong hands (Triple, Straight, or High Pair 5s/6s) to pressure others!
  if (state.turnPos === 0) {
    if (ev.category >= 3 || (ev.category === 2 && ev.score >= 20500)) {
      return { action: 'stand', lock: [true, true, true] };
    }
  } else {
    // Already safely beating the lowest roll? Stand!
    if (ev.score > lowestSoFar && (ev.category >= 2 || ev.score >= 10640)) {
      return { action: 'stand', lock: [true, true, true] };
    }
  }

  // Otherwise choose smart locks: keep pair or highest die (5 or 6)
  const d = state.dice;
  const lock = [false, false, false];
  if (d[0] === d[1]) { lock[0] = true; lock[1] = true; }
  else if (d[1] === d[2]) { lock[1] = true; lock[2] = true; }
  else if (d[0] === d[2]) { lock[0] = true; lock[2] = true; }
  else {
    // Keep any 6 (or 5 if no 6)
    const maxV = Math.max(d[0], d[1], d[2]);
    if (maxV >= 5) {
      const idx = d.indexOf(maxV);
      lock[idx] = true;
    }
  }

  return { action: 'roll', lock };
}
