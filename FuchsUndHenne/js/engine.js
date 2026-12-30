// Fuchs & Henne – Classic 33-Field Cross Board Engine (2 Foxes vs. 20 Hens)
// Pure, deterministic, unit-testable rules:
//  - 33-node cross board (7x7 minus 4x 2x2 corners) with orthogonal + alternating diagonal lines
//  - Hens move 1 step forward or sideways along connected lines
//  - Foxes move 1 step in any connected direction, or jump over adjacent Hens
//  - Mandatory capture (Schlagzwang) & mandatory multi-jumps (Mehrfachsprünge) for Foxes
//  - Hens win: all 9 upper Stall cells filled OR both Foxes completely trapped
//  - Foxes win: <= 8 Hens remaining OR Hens have no legal moves

export const EMPTY = 0;
export const HEN = 1;
export const FOX = 2;

export const ROWS = 7;
export const COLS = 7;
export const MIN_HENS_TO_WIN = 9;

export function isValidCell(r, c) {
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return false;
  if ((r < 2 || r > 4) && (c < 2 || c > 4)) return false;
  return true;
}

export function isStallCell(r, c) {
  return r >= 0 && r <= 2 && c >= 2 && c <= 4;
}

export function cellKey(r, c) {
  return `${r},${c}`;
}

export const ALL_NODES = [];
export const STALL_NODES = [];
for (let r = 0; r < ROWS; r++) {
  for (let c = 0; c < COLS; c++) {
    if (isValidCell(r, c)) {
      ALL_NODES.push([r, c]);
      if (isStallCell(r, c)) STALL_NODES.push([r, c]);
    }
  }
}

/**
 * Classic Fox & Geese graph connectivity:
 * Orthogonal neighbors are always connected; diagonal neighbors are connected
 * whenever the node has even parity `(r + c) % 2 === 0` (exact classic X-grid).
 */
export function areConnected(r1, c1, r2, c2) {
  if (!isValidCell(r1, c1) || !isValidCell(r2, c2)) return false;
  const dr = Math.abs(r2 - r1);
  const dc = Math.abs(c2 - c1);
  if (dr + dc === 1) return true;
  if (dr === 1 && dc === 1) {
    return ((r1 + c1) % 2 === 0) && ((r2 + c2) % 2 === 0);
  }
  return false;
}

const ADJ = new Map();
for (const [r, c] of ALL_NODES) {
  const list = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      if (dr === 0 && dc === 0) continue;
      const nr = r + dr;
      const nc = c + dc;
      if (areConnected(r, c, nr, nc)) list.push([nr, nc, dr, dc]);
    }
  }
  ADJ.set(cellKey(r, c), list);
}

export function getNeighbors(r, c) {
  return ADJ.get(cellKey(r, c)) || [];
}

/**
 * Builds the classic 2-Fox vs. 20-Hen starting board:
 *  - 20 Hens: rows 3, 4, 5, 6 (7 + 7 + 3 + 3 = 20)
 *  - 2 Foxes: front corners of the upper 3x3 Stall at (2, 2) and (2, 4)
 */
export function createInitialState() {
  const board = Array.from({ length: ROWS }, () => Array(COLS).fill(EMPTY));
  for (const [r, c] of ALL_NODES) {
    if (r >= 3) board[r][c] = HEN;
  }
  board[2][2] = FOX;
  board[2][4] = FOX;

  return {
    board,
    turn: 'hen',         // 'hen' | 'fox'
    chainFox: null,      // [r, c] if a Fox is mid-multi-jump and must continue
    winner: null,        // null | 'hen' | 'fox'
    winReason: '',
    moveCount: 0,
    capturedHens: 0,
    lastMove: null       // { from:[r,c], to:[r,c], jumped:[r,c]|null, side:'hen'|'fox' }
  };
}

export function cloneState(state) {
  return {
    board: state.board.map((row) => row.slice()),
    turn: state.turn,
    chainFox: state.chainFox ? state.chainFox.slice() : null,
    winner: state.winner,
    winReason: state.winReason,
    moveCount: state.moveCount,
    capturedHens: state.capturedHens,
    lastMove: state.lastMove ? { ...state.lastMove } : null
  };
}

export function countPieces(board) {
  let hens = 0;
  let foxes = 0;
  let hensInStall = 0;
  for (const [r, c] of ALL_NODES) {
    const v = board[r][c];
    if (v === HEN) {
      hens++;
      if (isStallCell(r, c)) hensInStall++;
    } else if (v === FOX) {
      foxes++;
    }
  }
  return { hens, foxes, hensInStall };
}

/**
 * Returns all legal jump moves for a single Fox at (r, c).
 */
export function getFoxJumpsFrom(board, r, c) {
  if (!isValidCell(r, c) || board[r][c] !== FOX) return [];
  const jumps = [];
  for (const [mr, mc, dr, dc] of getNeighbors(r, c)) {
    if (board[mr][mc] !== HEN) continue;
    const lr = mr + dr;
    const lc = mc + dc;
    if (areConnected(mr, mc, lr, lc) && board[lr][lc] === EMPTY) {
      jumps.push({
        from: [r, c],
        to: [lr, lc],
        jumped: [mr, mc],
        isJump: true
      });
    }
  }
  return jumps;
}

/**
 * Returns all legal 1-step non-capturing moves for a single Fox at (r, c).
 */
export function getFoxStepsFrom(board, r, c) {
  if (!isValidCell(r, c) || board[r][c] !== FOX) return [];
  const steps = [];
  for (const [nr, nc] of getNeighbors(r, c)) {
    if (board[nr][nc] === EMPTY) {
      steps.push({
        from: [r, c],
        to: [nr, nc],
        jumped: null,
        isJump: false
      });
    }
  }
  return steps;
}

/**
 * Returns all legal moves for a single Hen at (r, c):
 * Forward (dr === -1) or Sideways (dr === 0) along connected lines only.
 */
export function getHenMovesFrom(board, r, c) {
  if (!isValidCell(r, c) || board[r][c] !== HEN) return [];
  const moves = [];
  for (const [nr, nc, dr] of getNeighbors(r, c)) {
    if (dr > 0) continue; // Hens never move backwards
    if (board[nr][nc] === EMPTY) {
      moves.push({
        from: [r, c],
        to: [nr, nc],
        jumped: null,
        isJump: false
      });
    }
  }
  return moves;
}

/**
 * Returns all legal moves for the current turn, strictly enforcing:
 *  - Chain multi-jump continuation when `state.chainFox` is set
 *  - Mandatory capture (Schlagzwang) whenever any Fox can jump
 */
export function getLegalMoves(state) {
  if (!state || state.winner) return [];
  const { board, turn, chainFox } = state;

  if (turn === 'fox') {
    if (chainFox) {
      return getFoxJumpsFrom(board, chainFox[0], chainFox[1]);
    }
    const allJumps = [];
    const allSteps = [];
    for (const [r, c] of ALL_NODES) {
      if (board[r][c] !== FOX) continue;
      allJumps.push(...getFoxJumpsFrom(board, r, c));
      allSteps.push(...getFoxStepsFrom(board, r, c));
    }
    return allJumps.length > 0 ? allJumps : allSteps;
  }

  // turn === 'hen'
  const henMoves = [];
  for (const [r, c] of ALL_NODES) {
    if (board[r][c] !== HEN) continue;
    henMoves.push(...getHenMovesFrom(board, r, c));
  }
  return henMoves;
}

export function isCaptureForced(state) {
  if (!state || state.winner || state.turn !== 'fox') return false;
  const moves = getLegalMoves(state);
  return moves.length > 0 && moves[0].isJump;
}

/**
 * Applies a move `{ from: [r,c], to: [r,c] }` and returns a new state (or null if illegal).
 */
export function applyMove(state, move) {
  if (!state || state.winner || !move || !move.from || !move.to) return null;
  const legal = getLegalMoves(state);
  const match = legal.find(
    (m) =>
      m.from[0] === move.from[0] &&
      m.from[1] === move.from[1] &&
      m.to[0] === move.to[0] &&
      m.to[1] === move.to[1]
  );
  if (!match) return null;

  const next = cloneState(state);
  const piece = next.board[match.from[0]][match.from[1]];
  next.board[match.from[0]][match.from[1]] = EMPTY;
  next.board[match.to[0]][match.to[1]] = piece;

  if (match.jumped) {
    next.board[match.jumped[0]][match.jumped[1]] = EMPTY;
    next.capturedHens += 1;
  }

  next.moveCount += 1;
  next.lastMove = {
    from: match.from.slice(),
    to: match.to.slice(),
    jumped: match.jumped ? match.jumped.slice() : null,
    side: state.turn
  };

  // Check immediate count-based win conditions
  const counts = countPieces(next.board);
  if (counts.hensInStall >= 9) {
    next.chainFox = null;
    next.winner = 'hen';
    next.winReason = 'Alle 9 Stall-Felder sind mit Hennen besetzt!';
    return next;
  }
  if (counts.hens < MIN_HENS_TO_WIN) {
    next.chainFox = null;
    next.winner = 'fox';
    next.winReason = `Nur noch ${counts.hens} Hennen übrig – der Stall kann nicht mehr gefüllt werden!`;
    return next;
  }

  // Multi-jump check for Foxes
  if (state.turn === 'fox' && match.isJump) {
    const furtherJumps = getFoxJumpsFrom(next.board, match.to[0], match.to[1]);
    if (furtherJumps.length > 0) {
      next.turn = 'fox';
      next.chainFox = match.to.slice();
      return next;
    }
  }

  // Switch turn
  next.chainFox = null;
  next.turn = state.turn === 'hen' ? 'fox' : 'hen';

  // Check if next side has any legal moves (trapped!)
  const nextMoves = getLegalMoves(next);
  if (nextMoves.length === 0) {
    if (next.turn === 'fox') {
      next.winner = 'hen';
      next.winReason = 'Beide Füchse sind komplett eingekesselt!';
    } else {
      next.winner = 'fox';
      next.winReason = 'Die Hennen haben keinen legalen Zug mehr!';
    }
  }

  return next;
}
