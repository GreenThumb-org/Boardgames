import { SIZE, EMPTY, LIGHT, DARK, WIN_LINES, getLegalPegs } from './engine.js';

export const AI_LEVELS = {
  easy: { label: 'Leicht', depth: 1 },
  medium: { label: 'Mittel', depth: 2 },
  hard: { label: 'Schwer', depth: 3 },
};

const WIN_SCORE = 1_000_000;
const BLUNDER_ABOVE_PENALTY = 60_000;
const TOTAL_CELLS = SIZE * SIZE * SIZE;
const TOTAL_PEGS = SIZE * SIZE;
const NUM_LINES = WIN_LINES.length;

function cellIndex(x, y, z) {
  return (x << 4) | (y << 2) | z;
}

function pegIndex(x, z) {
  return (x << 2) | z;
}

function otherPlayer(player) {
  return player === LIGHT ? DARK : LIGHT;
}

// Precompute flat indexing tables for fast alpha-beta search across all 76 WIN_LINES.
const LINE_CELLS = new Int8Array(NUM_LINES * SIZE);
const CELL_X = new Int8Array(TOTAL_CELLS);
const CELL_Y = new Int8Array(TOTAL_CELLS);
const CELL_Z = new Int8Array(TOTAL_CELLS);
const CELL_LINES = Array.from({ length: TOTAL_CELLS }, () => []);
const INNER_CUBE_CELLS = [];
const PEG_CENTER_WEIGHT = new Int8Array(TOTAL_PEGS);

for (let x = 0; x < SIZE; x++) {
  for (let z = 0; z < SIZE; z++) {
    const pIdx = pegIndex(x, z);
    const isCenterPeg = (x === 1 || x === 2) && (z === 1 || z === 2);
    const isCornerPeg = (x === 0 || x === 3) && (z === 0 || z === 3);
    PEG_CENTER_WEIGHT[pIdx] = isCenterPeg ? 4 : isCornerPeg ? 2 : 0;

    for (let y = 0; y < SIZE; y++) {
      const cIdx = cellIndex(x, y, z);
      CELL_X[cIdx] = x;
      CELL_Y[cIdx] = y;
      CELL_Z[cIdx] = z;
      if (isCenterPeg && (y === 1 || y === 2)) {
        INNER_CUBE_CELLS.push(cIdx);
      }
    }
  }
}

for (let i = 0; i < NUM_LINES; i++) {
  const line = WIN_LINES[i];
  for (let k = 0; k < SIZE; k++) {
    const [x, y, z] = line[k];
    const cIdx = cellIndex(x, y, z);
    LINE_CELLS[i * SIZE + k] = cIdx;
    CELL_LINES[cIdx].push(i);
  }
}

function createSearchBoard(state) {
  const cells = new Int8Array(TOTAL_CELLS);
  const heights = new Int8Array(TOTAL_PEGS);
  const countLight = new Int8Array(NUM_LINES);
  const countDark = new Int8Array(NUM_LINES);

  for (let x = 0; x < SIZE; x++) {
    for (let z = 0; z < SIZE; z++) {
      heights[pegIndex(x, z)] = state.heights[x][z];
      for (let y = 0; y < SIZE; y++) {
        const val = state.grid[x][y][z];
        if (val !== EMPTY) {
          const cIdx = cellIndex(x, y, z);
          cells[cIdx] = val;
          const lines = CELL_LINES[cIdx];
          const counter = val === LIGHT ? countLight : countDark;
          for (let i = 0; i < lines.length; i++) {
            counter[lines[i]] += 1;
          }
        }
      }
    }
  }

  return {
    cells,
    heights,
    countLight,
    countDark,
    moveCount: state.moveCount,
  };
}

function makeMove(board, x, z, player) {
  const pIdx = pegIndex(x, z);
  const y = board.heights[pIdx];
  const cIdx = cellIndex(x, y, z);

  board.cells[cIdx] = player;
  board.heights[pIdx] = y + 1;
  board.moveCount += 1;

  const counter = player === LIGHT ? board.countLight : board.countDark;
  const lines = CELL_LINES[cIdx];
  let won = false;
  for (let i = 0; i < lines.length; i++) {
    const lineIdx = lines[i];
    const c = counter[lineIdx] + 1;
    counter[lineIdx] = c;
    if (c === SIZE) {
      won = true;
    }
  }
  return won;
}

function unmakeMove(board, x, z, player) {
  const pIdx = pegIndex(x, z);
  const y = board.heights[pIdx] - 1;
  const cIdx = cellIndex(x, y, z);

  board.cells[cIdx] = EMPTY;
  board.heights[pIdx] = y;
  board.moveCount -= 1;

  const counter = player === LIGHT ? board.countLight : board.countDark;
  const lines = CELL_LINES[cIdx];
  for (let i = 0; i < lines.length; i++) {
    counter[lines[i]] -= 1;
  }
}

function wouldWinAtCell(board, cIdx, player) {
  const myCount = player === LIGHT ? board.countLight : board.countDark;
  const lines = CELL_LINES[cIdx];
  for (let i = 0; i < lines.length; i++) {
    if (myCount[lines[i]] === SIZE - 1) {
      return true;
    }
  }
  return false;
}

function givesOpponentWinAtTop(board, x, z, opponent) {
  const topY = board.heights[pegIndex(x, z)];
  if (topY >= SIZE) {
    return false;
  }
  return wouldWinAtCell(board, cellIndex(x, topY, z), opponent);
}

function evaluateBoard(board, aiPlayer, sideToMove) {
  const oppPlayer = otherPlayer(aiPlayer);
  const myCounts = aiPlayer === LIGHT ? board.countLight : board.countDark;
  const oppCounts = aiPlayer === LIGHT ? board.countDark : board.countLight;
  const { cells, heights } = board;

  let score = 0;
  let myThreats = 0;
  let oppThreats = 0;
  let myPlayableThreats = 0;
  let oppPlayableThreats = 0;

  for (let i = 0; i < NUM_LINES; i++) {
    const mc = myCounts[i];
    const oc = oppCounts[i];

    if (mc > 0 && oc > 0) {
      continue;
    }

    if (mc > 0) {
      if (mc === 4) {
        return WIN_SCORE;
      }
      if (mc === 3) {
        myThreats += 1;
        const base = i * SIZE;
        let gap = 2;
        for (let k = 0; k < SIZE; k++) {
          const cIdx = LINE_CELLS[base + k];
          if (cells[cIdx] === EMPTY) {
            const h = heights[pegIndex(CELL_X[cIdx], CELL_Z[cIdx])];
            gap = CELL_Y[cIdx] - h;
            break;
          }
        }
        if (gap === 0) {
          myPlayableThreats += 1;
          score += 280;
        } else if (gap === 1) {
          score += 145;
        } else {
          score += 90;
        }
      } else if (mc === 2) {
        score += 24;
      } else {
        score += 3;
      }
    } else if (oc > 0) {
      if (oc === 4) {
        return -WIN_SCORE;
      }
      if (oc === 3) {
        oppThreats += 1;
        const base = i * SIZE;
        let gap = 2;
        for (let k = 0; k < SIZE; k++) {
          const cIdx = LINE_CELLS[base + k];
          if (cells[cIdx] === EMPTY) {
            const h = heights[pegIndex(CELL_X[cIdx], CELL_Z[cIdx])];
            gap = CELL_Y[cIdx] - h;
            break;
          }
        }
        if (gap === 0) {
          oppPlayableThreats += 1;
          score -= 300;
        } else if (gap === 1) {
          score -= 155;
        } else {
          score -= 95;
        }
      } else if (oc === 2) {
        score -= 24;
      } else {
        score -= 3;
      }
    }
  }

  // Fork bonuses for multiple simultaneous threats
  if (myThreats >= 2) {
    score += 190 * (myThreats - 1);
  }
  if (oppThreats >= 2) {
    score -= 205 * (oppThreats - 1);
  }

  // Immediately playable threat tempo / unblockable double-threat recognition
  if (sideToMove === aiPlayer) {
    if (myPlayableThreats >= 1) {
      score += 4500;
    } else if (oppPlayableThreats >= 2) {
      score -= 3500;
    } else if (oppPlayableThreats === 1) {
      score -= 400;
    }
  } else {
    if (oppPlayableThreats >= 1) {
      score -= 4500;
    } else if (myPlayableThreats >= 2) {
      score += 3500;
    } else if (myPlayableThreats === 1) {
      score += 400;
    }
  }

  // Inner 2x2x2 cube center control
  for (let i = 0; i < INNER_CUBE_CELLS.length; i++) {
    const occupant = cells[INNER_CUBE_CELLS[i]];
    if (occupant === aiPlayer) {
      score += 18;
    } else if (occupant === oppPlayer) {
      score -= 18;
    }
  }

  // Light control bias for central 2x2 pegs and corners
  for (let x = 0; x < SIZE; x++) {
    for (let z = 0; z < SIZE; z++) {
      const pIdx = pegIndex(x, z);
      const w = PEG_CENTER_WEIGHT[pIdx];
      if (w === 0) continue;
      const h = heights[pIdx];
      for (let y = 0; y < h; y++) {
        const occupant = cells[cellIndex(x, y, z)];
        if (occupant === aiPlayer) {
          score += w;
        } else if (occupant === oppPlayer) {
          score -= w;
        }
      }
    }
  }

  return score;
}

function getOrderedMoves(board, player) {
  const opp = otherPlayer(player);
  const myCounts = player === LIGHT ? board.countLight : board.countDark;
  const oppCounts = player === LIGHT ? board.countDark : board.countLight;
  const moves = [];

  for (let x = 0; x < SIZE; x++) {
    for (let z = 0; z < SIZE; z++) {
      const pIdx = pegIndex(x, z);
      const y = board.heights[pIdx];
      if (y >= SIZE) continue;

      const cIdx = cellIndex(x, y, z);
      const lines = CELL_LINES[cIdx];
      let priority = PEG_CENTER_WEIGHT[pIdx] * 5;
      if ((x === 1 || x === 2) && (y === 1 || y === 2) && (z === 1 || z === 2)) {
        priority += 25;
      }

      for (let i = 0; i < lines.length; i++) {
        const lIdx = lines[i];
        const mc = myCounts[lIdx];
        const oc = oppCounts[lIdx];
        if (mc === 3) priority += 10000;
        else if (oc === 3) priority += 4000;
        else if (oc === 0 && mc === 2) priority += 45;
        else if (mc === 0 && oc === 2) priority += 35;
        else if (oc === 0 && mc === 1) priority += 6;
      }

      // Avoid ordering moves that feed an immediate win on the cell directly above first
      if (y + 1 < SIZE) {
        const aboveIdx = cellIndex(x, y + 1, z);
        const aboveLines = CELL_LINES[aboveIdx];
        for (let i = 0; i < aboveLines.length; i++) {
          if (oppCounts[aboveLines[i]] === 3) {
            priority -= 500;
            break;
          }
        }
      }

      moves.push({ x, z, priority });
    }
  }

  moves.sort((a, b) => b.priority - a.priority);
  return moves;
}

function alphaBeta(board, depth, alpha, beta, maximizing, aiPlayer) {
  if (board.moveCount >= TOTAL_CELLS) {
    return 0;
  }

  const sideToMove = maximizing ? aiPlayer : otherPlayer(aiPlayer);
  if (depth <= 0) {
    return evaluateBoard(board, aiPlayer, sideToMove);
  }

  const moves = getOrderedMoves(board, sideToMove);
  if (moves.length === 0) {
    return 0;
  }

  if (maximizing) {
    let best = -Infinity;
    for (let i = 0; i < moves.length; i++) {
      const { x, z } = moves[i];
      const won = makeMove(board, x, z, sideToMove);
      const value = won
        ? WIN_SCORE + depth
        : alphaBeta(board, depth - 1, alpha, beta, false, aiPlayer);
      unmakeMove(board, x, z, sideToMove);

      if (value > best) {
        best = value;
      }
      if (best > alpha) {
        alpha = best;
      }
      if (alpha >= beta) {
        break;
      }
    }
    return best;
  }

  let best = Infinity;
  for (let i = 0; i < moves.length; i++) {
    const { x, z } = moves[i];
    const won = makeMove(board, x, z, sideToMove);
    const value = won
      ? -(WIN_SCORE + depth)
      : alphaBeta(board, depth - 1, alpha, beta, true, aiPlayer);
    unmakeMove(board, x, z, sideToMove);

    if (value < best) {
      best = value;
    }
    if (best < beta) {
      beta = best;
    }
    if (alpha >= beta) {
      break;
    }
  }
  return best;
}

export function chooseAiMove(state, difficulty = 'medium') {
  const legalPegs = getLegalPegs(state);
  if (legalPegs.length === 0) {
    return null;
  }
  if (legalPegs.length === 1) {
    return [legalPegs[0][0], legalPegs[0][1]];
  }

  const level = AI_LEVELS[difficulty] || AI_LEVELS.medium;
  const depth = level.depth;
  const aiPlayer = state.turn;
  const oppPlayer = otherPlayer(aiPlayer);
  const board = createSearchBoard(state);

  // 1. ALWAYS take an immediate 1-move winning drop for the current player.
  for (let i = 0; i < legalPegs.length; i++) {
    const [x, z] = legalPegs[i];
    const y = board.heights[pegIndex(x, z)];
    if (wouldWinAtCell(board, cellIndex(x, y, z), aiPlayer)) {
      return [x, z];
    }
  }

  // 2. ALWAYS immediately block an opponent's 1-move winning threat.
  const forcedBlocks = [];
  for (let i = 0; i < legalPegs.length; i++) {
    const [x, z] = legalPegs[i];
    const y = board.heights[pegIndex(x, z)];
    if (wouldWinAtCell(board, cellIndex(x, y, z), oppPlayer)) {
      forcedBlocks.push([x, z]);
    }
  }
  if (forcedBlocks.length === 1) {
    return [forcedBlocks[0][0], forcedBlocks[0][1]];
  }

  // If multiple immediate opponent threats exist, evaluate among the blocking moves
  // (preferring one that does not lose immediately above or has strongest counterplay).
  const candidatePegs = forcedBlocks.length > 1 ? forcedBlocks : legalPegs;
  const ordered = getOrderedMoves(board, aiPlayer).filter((m) =>
    candidatePegs.some((p) => p[0] === m.x && p[1] === m.z)
  );

  const scored = [];
  for (let i = 0; i < ordered.length; i++) {
    const { x, z } = ordered[i];
    const won = makeMove(board, x, z, aiPlayer);

    let score;
    if (won) {
      score = WIN_SCORE + depth;
    } else {
      const blundersAbove = givesOpponentWinAtTop(board, x, z, oppPlayer);
      if (depth <= 1) {
        score = evaluateBoard(board, aiPlayer, oppPlayer);
      } else {
        score = alphaBeta(board, depth - 1, -Infinity, Infinity, false, aiPlayer);
      }
      if (blundersAbove) {
        score -= BLUNDER_ABOVE_PENALTY;
      }
    }

    unmakeMove(board, x, z, aiPlayer);
    scored.push({ x, z, score });
  }

  scored.sort((a, b) => b.score - a.score);

  // Subtle randomness on easy only when there is no forced win/block.
  if (difficulty === 'easy' && forcedBlocks.length === 0) {
    const bestScore = scored[0].score;
    const isBlunderFree = bestScore > -BLUNDER_ABOVE_PENALTY / 2;
    const pool = scored.filter((item) => {
      if (isBlunderFree && item.score <= -BLUNDER_ABOVE_PENALTY / 2) {
        return false;
      }
      return bestScore - item.score <= 95;
    });

    if (pool.length > 1) {
      // Weighted pick favoring higher-scored candidates while adding gentle variety
      const topPool = pool.slice(0, 4);
      const weights = topPool.map((item) => Math.max(1, 120 - (bestScore - item.score)));
      const total = weights.reduce((sum, w) => sum + w, 0);
      let roll = Math.random() * total;
      for (let i = 0; i < topPool.length; i++) {
        roll -= weights[i];
        if (roll <= 0) {
          return [topPool[i].x, topPool[i].z];
        }
      }
    }
  }

  return [scored[0].x, scored[0].z];
}
