// Fuchs & Henne – Alpha-Beta Minimax AI Bot (plays either Foxes or Hens cleanly)

import {
  ALL_NODES,
  HEN,
  FOX,
  isStallCell,
  countPieces,
  getLegalMoves,
  getFoxJumpsFrom,
  getFoxStepsFrom,
  applyMove
} from './engine.js';

/**
 * Evaluates board from the Fox's perspective (positive = good for Foxes, negative = good for Hens).
 */
function evaluate(state) {
  if (state.winner === 'fox') return 10000 - state.moveCount;
  if (state.winner === 'hen') return -10000 + state.moveCount;

  const { board } = state;
  const { hens, hensInStall } = countPieces(board);

  let score = 0;

  // 1. Captured hens are huge for Foxes (need 12 captures to reach 8 hens)
  score += (20 - hens) * 140;

  // 2. Hens inside the 3x3 Stall are huge for Hens
  score -= hensInStall * 95;

  // 3. Hen advancement toward the Stall & Fox mobility / central control
  let foxMobility = 0;
  let foxJumpPotential = 0;
  let henAdvancement = 0;

  for (const [r, c] of ALL_NODES) {
    const v = board[r][c];
    if (v === HEN) {
      // Closer to row 0 and center columns (2..4) is stronger for Hens
      const distCenter = Math.abs(c - 3);
      henAdvancement += (6 - r) * 9 - distCenter * 2.5;
      if (isStallCell(r, c)) henAdvancement += 18;
    } else if (v === FOX) {
      const jumps = getFoxJumpsFrom(board, r, c).length;
      const steps = getFoxStepsFrom(board, r, c).length;
      foxJumpPotential += jumps;
      foxMobility += steps + jumps * 2;
      // Foxes like staying near the Stall entrance / center (rows 1..3, cols 2..4)
      if (r >= 1 && r <= 3 && c >= 2 && c <= 4) score += 16;
    }
  }

  score += foxMobility * 14;
  score += foxJumpPotential * 42;
  score -= henAdvancement;

  return score;
}

function orderMoves(state, moves) {
  return moves.slice().sort((a, b) => {
    // Prioritize jumps for Foxes and advancing into Stall for Hens
    if (a.isJump !== b.isJump) return a.isJump ? -1 : 1;
    if (state.turn === 'hen') {
      const aStall = isStallCell(a.to[0], a.to[1]) ? 1 : 0;
      const bStall = isStallCell(b.to[0], b.to[1]) ? 1 : 0;
      if (aStall !== bStall) return bStall - aStall;
      return a.to[0] - b.to[0]; // Prefer moving up (smaller row)
    }
    return 0;
  });
}

function alphabeta(state, depth, alpha, beta) {
  if (depth <= 0 || state.winner) {
    return evaluate(state);
  }
  const moves = orderMoves(state, getLegalMoves(state));
  if (moves.length === 0) return evaluate(state);

  const maximizing = state.turn === 'fox';
  if (maximizing) {
    let best = -Infinity;
    for (const m of moves) {
      const next = applyMove(state, m);
      if (!next) continue;
      // Don't burn depth on forced multi-jump continuations
      const nextDepth = next.chainFox ? depth : depth - 1;
      const val = alphabeta(next, nextDepth, alpha, beta);
      if (val > best) best = val;
      if (best > alpha) alpha = best;
      if (beta <= alpha) break;
    }
    return best;
  } else {
    let best = Infinity;
    for (const m of moves) {
      const next = applyMove(state, m);
      if (!next) continue;
      const val = alphabeta(next, depth - 1, alpha, beta);
      if (val < best) best = val;
      if (best < beta) beta = best;
      if (beta <= alpha) break;
    }
    return best;
  }
}

/**
 * Picks a strong move for the current turn (`state.turn`).
 */
export function chooseAiMove(state, depth = 3) {
  const moves = orderMoves(state, getLegalMoves(state));
  if (moves.length === 0) return null;
  if (moves.length === 1) return moves[0];

  const maximizing = state.turn === 'fox';
  let bestVal = maximizing ? -Infinity : Infinity;
  let bestMoves = [];

  // Limit search depth slightly when hens have very high branching factor (early game)
  const effectiveDepth = moves.length > 18 ? Math.min(depth, 2) : depth;

  for (const m of moves) {
    const next = applyMove(state, m);
    if (!next) continue;
    const val = alphabeta(next, effectiveDepth - 1, -Infinity, Infinity);
    if (maximizing ? val > bestVal + 1 : val < bestVal - 1) {
      bestVal = val;
      bestMoves = [m];
    } else if (Math.abs(val - bestVal) <= 1) {
      bestMoves.push(m);
    }
  }

  return bestMoves[Math.floor(Math.random() * bestMoves.length)] || moves[0];
}
