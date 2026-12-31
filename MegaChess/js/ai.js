/**
 * Mega Chess AI module (draft selection + alpha-beta minimax search).
 */

import {
  MEGA_ELIGIBLE,
  getMegaFootprintForPiece,
  getLegalMoves,
  applyMove,
} from './engine.js';

const WIN_SCORE = 50000;

const SINGLE_VALUE = {
  P: 100,
  N: 320,
  B: 335,
  R: 500,
  Q: 950,
  K: 20000,
};

const MEGA_VALUE = {
  P: 520,
  N: 1380,
  B: 1220,
  R: 1480,
  Q: 1850,
  K: 20300,
};

const DRAFT_BASE_SCORE = {
  N: 105,
  R: 100,
  B: 90,
  P: 42,
  K: 8,
};

function pieceValue(piece) {
  if (piece.size === 2) {
    const base = MEGA_VALUE[piece.type] || 1000;
    const hpBonus = piece.hp > 1 ? (piece.hp - 1) * 320 : 0;
    return base + hpBonus;
  }
  return SINGLE_VALUE[piece.type] || 100;
}

function centerDistance(piece) {
  const cr = piece.size === 2 ? piece.r + 0.5 : piece.r;
  const cc = piece.size === 2 ? piece.c + 0.5 : piece.c;
  return Math.abs(cr - 3.5) + Math.abs(cc - 3.5);
}

/**
 * Picks a strong Mega-eligible piece ('N', 'R', 'B', 'P', or 'K') for the draft phase.
 * Strongly prefers Knights, Rooks, and Bishops while avoiding absorbing high-value pieces.
 */
export function chooseAiDraftPick(state, color) {
  if (!state || state.phase !== 'draft') return null;
  if (state.draftPicks?.[color]) return null;

  const pieceById = new Map(state.pieces.map((p) => [p.id, p]));
  const candidates = [];

  for (const piece of state.pieces) {
    if (piece.color !== color) continue;
    if (!MEGA_ELIGIBLE.has(piece.type)) continue;

    const fp = getMegaFootprintForPiece(state, piece.id);
    if (!fp) continue;

    let absorbedCost = 0;
    let absorbedQueen = false;
    for (const id of fp.absorbedIds) {
      const victim = pieceById.get(id);
      if (!victim) continue;
      if (victim.type === 'Q') absorbedQueen = true;
      absorbedCost += (SINGLE_VALUE[victim.type] || 100) / 100;
    }

    const base = DRAFT_BASE_SCORE[piece.type] ?? 0;
    const queenPenalty = absorbedQueen ? 80 : 0;
    const centerBonus = (3.5 - Math.abs(fp.anchorC - 3)) * 1.5;
    const jitter = Math.random() * 14;

    const score = base - absorbedCost * 3.5 - queenPenalty + centerBonus + jitter;
    candidates.push({ pieceId: piece.id, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].pieceId;
}

/**
 * Heuristic board evaluation from `rootColor`'s perspective.
 */
function evaluateState(state, rootColor) {
  if (state.winner) {
    return state.winner === rootColor
      ? WIN_SCORE - state.moveCount
      : -WIN_SCORE + state.moveCount;
  }

  const enemyColor = rootColor === 'w' ? 'b' : 'w';
  let ownKing = null;
  let enemyKing = null;
  let score = 0;

  for (const p of state.pieces) {
    const sign = p.color === rootColor ? 1 : -1;
    let val = pieceValue(p);

    const dist = centerDistance(p);
    if (p.type === 'K') {
      if (p.color === rootColor) ownKing = p;
      else enemyKing = p;

      // Encourage keeping a 1x1 King slightly tucked back during the middlegame
      if (p.size === 1) {
        const homeR = p.color === 'w' ? 7 : 0;
        const driftFromHome = Math.abs(p.r - homeR);
        val -= driftFromHome * 12;
      } else {
        val += (7 - dist) * 6;
      }
    } else if (p.type === 'P') {
      const progress = p.color === 'w' ? (6 - p.r) : (p.r - 1);
      val += p.size === 2 ? Math.max(0, progress) * 42 : Math.max(0, progress) * 14;
      val += (7 - dist) * (p.size === 2 ? 12 : 4);
    } else if (p.size === 2) {
      val += (7 - dist) * 14;
    } else if (p.type === 'N' || p.type === 'B') {
      val += (7 - dist) * 7;
    } else if (p.type === 'Q' || p.type === 'R') {
      val += (7 - dist) * 3;
    }

    score += sign * val;
  }

  // King-proximity pressure: reward bringing threats (especially Mega pieces) near enemy King
  if (ownKing && enemyKing) {
    for (const p of state.pieces) {
      if (p.type === 'K') continue;
      const pr = p.size === 2 ? p.r + 0.5 : p.r;
      const pc = p.size === 2 ? p.c + 0.5 : p.c;
      const weight = p.size === 2 ? 18 : p.type === 'Q' ? 10 : (p.type === 'R' || p.type === 'N') ? 6 : 2;

      if (p.color === rootColor) {
        const er = enemyKing.size === 2 ? enemyKing.r + 0.5 : enemyKing.r;
        const ec = enemyKing.size === 2 ? enemyKing.c + 0.5 : enemyKing.c;
        const d = Math.abs(pr - er) + Math.abs(pc - ec);
        score += Math.max(0, 7 - d) * weight;
      } else if (p.color === enemyColor) {
        const or = ownKing.size === 2 ? ownKing.r + 0.5 : ownKing.r;
        const oc = ownKing.size === 2 ? ownKing.c + 0.5 : ownKing.c;
        const d = Math.abs(pr - or) + Math.abs(pc - oc);
        score -= Math.max(0, 7 - d) * weight;
      }
    }
  }

  return score;
}

/**
 * Fast heuristic ordering score for alpha-beta pruning.
 */
function scoreMoveOrder(move, pieceById) {
  let order = 0;
  const mover = pieceById.get(move.pieceId);

  if (move.captures && move.captures.length > 0) {
    let victimSum = 0;
    for (const id of move.captures) {
      const victim = pieceById.get(id);
      if (!victim) continue;
      if (victim.type === 'K') {
        return 1000000;
      }
      victimSum += pieceValue(victim);
    }
    order += 2000 + victimSum;
    if (move.captures.length > 1) {
      // Multi-crush tactical bonus
      order += move.captures.length * 240;
    }
  }

  if (move.promotion) {
    order += mover?.size === 2 ? 1100 : 900;
  }

  if (move.armorHit) {
    order += 420;
  }

  if (move.castling) {
    order += 120;
  }

  if (mover) {
    const cr = mover.size === 2 ? move.toR + 0.5 : move.toR;
    const cc = mover.size === 2 ? move.toC + 0.5 : move.toC;
    order += (7 - (Math.abs(cr - 3.5) + Math.abs(cc - 3.5))) * 3;
  }

  return order;
}

function orderMoves(state, moves) {
  const pieceById = new Map(state.pieces.map((p) => [p.id, p]));
  const scored = moves.map((move) => ({
    move,
    order: scoreMoveOrder(move, pieceById),
  }));
  scored.sort((a, b) => b.order - a.order);
  return scored;
}

function alphabeta(state, depth, alpha, beta, maximizing, rootColor) {
  if (depth === 0 || state.phase !== 'playing' || state.winner) {
    return evaluateState(state, rootColor);
  }

  const legalMoves = getLegalMoves(state);
  if (legalMoves.length === 0) {
    return evaluateState(state, rootColor);
  }

  const ordered = orderMoves(state, legalMoves);

  // Soft beam cap at higher depths to keep browser UI snappy
  let limit = ordered.length;
  if (depth >= 3 && ordered.length > 26) {
    let tacticalCount = 0;
    while (tacticalCount < ordered.length && ordered[tacticalCount].order >= 400) {
      tacticalCount++;
    }
    limit = Math.max(26, tacticalCount);
  }

  if (maximizing) {
    let best = -Infinity;
    for (let i = 0; i < limit; i++) {
      const next = applyMove(state, ordered[i].move);
      if (!next) continue;
      const val = alphabeta(next, depth - 1, alpha, beta, false, rootColor);
      if (val > best) best = val;
      if (val > alpha) alpha = val;
      if (beta <= alpha) break;
    }
    return best;
  }

  let best = Infinity;
  for (let i = 0; i < limit; i++) {
    const next = applyMove(state, ordered[i].move);
    if (!next) continue;
    const val = alphabeta(next, depth - 1, alpha, beta, true, rootColor);
    if (val < best) best = val;
    if (val < beta) beta = val;
    if (beta <= alpha) break;
  }
  return best;
}

/**
 * Selects the best move for the side to move (`state.turn`) using alpha-beta minimax.
 * Returns a legal move object, or null if no legal move exists.
 */
export function chooseAiMove(state, depth = 2) {
  if (!state || state.phase !== 'playing' || state.winner) return null;

  const legalMoves = getLegalMoves(state);
  if (legalMoves.length === 0) return null;
  if (legalMoves.length === 1) return legalMoves[0];

  const rootColor = state.turn;
  const searchDepth = Math.max(1, Math.floor(depth));
  const ordered = orderMoves(state, legalMoves);

  // Instant win check: if a King capture is available, take it immediately
  if (ordered[0].order >= 1000000) {
    return ordered[0].move;
  }

  let bestScore = -Infinity;
  let bestMove = ordered[0].move;
  let alpha = -Infinity;
  const beta = Infinity;

  for (let i = 0; i < ordered.length; i++) {
    const move = ordered[i].move;
    const next = applyMove(state, move);
    if (!next) continue;

    const baseVal = alphabeta(next, searchDepth - 1, alpha, beta, false, rootColor);
    // Tiny tie-breaking noise so identical-strength openings stay varied
    const jitter = Math.random() * 4;
    const score = baseVal + jitter;

    if (score > bestScore) {
      bestScore = score;
      bestMove = move;
    }
    if (baseVal > alpha) {
      alpha = baseVal;
    }
  }

  return bestMove;
}
