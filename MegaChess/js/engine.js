/**
 * Mega Chess core rules engine (immutable state, pure ES module).
 *
 * Board coordinates:
 *   r = 0 is Black's back rank (a8..h8)
 *   r = 1 is Black's pawn rank
 *   r = 6 is White's pawn rank
 *   r = 7 is White's back rank (a1..h1)
 *   c = 0..7 corresponds to files a..h
 *
 * For size === 2 (Mega) pieces, (r, c) is the top-left anchor (0..6, 0..6)
 * occupying (r,c), (r,c+1), (r+1,c), (r+1,c+1).
 */

export const SIZE = 8;
export const MEGA_ELIGIBLE = new Set(['P', 'N', 'B', 'R', 'K']);

const PIECE_DRAFT_VALUE = {
  P: 1,
  N: 3,
  B: 3,
  R: 5,
  Q: 9,
  K: 1000,
};

const KNIGHT_OFFSETS = [
  [-2, -1], [-2, 1], [-1, -2], [-1, 2],
  [1, -2], [1, 2], [2, -1], [2, 1],
];

const ORTHO_DIRS = [
  [-1, 0], [1, 0], [0, -1], [0, 1],
];

const DIAG_DIRS = [
  [-1, -1], [-1, 1], [1, -1], [1, 1],
];

const ALL_DIRS = [...ORTHO_DIRS, ...DIAG_DIRS];

const BACK_RANK_TYPES = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];

function otherColor(color) {
  return color === 'w' ? 'b' : 'w';
}

function inBounds(r, c, size = 1) {
  const max = SIZE - size;
  return r >= 0 && r <= max && c >= 0 && c <= max;
}

function clonePiece(piece) {
  return {
    id: piece.id,
    color: piece.color,
    type: piece.type,
    r: piece.r,
    c: piece.c,
    size: piece.size,
    hp: piece.hp,
    maxHp: piece.maxHp,
    moved: piece.moved,
  };
}

function buildGrid(pieces) {
  const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  for (const piece of pieces) {
    const cells = getPieceCells(piece);
    for (const [r, c] of cells) {
      if (r >= 0 && r < SIZE && c >= 0 && c < SIZE) {
        grid[r][c] = piece;
      }
    }
  }
  return grid;
}

/**
 * Returns the board cells occupied by a piece.
 * 1 cell for size === 1, 4 cells for size === 2.
 */
export function getPieceCells(piece) {
  if (!piece) return [];
  if (piece.size === 2) {
    return [
      [piece.r, piece.c],
      [piece.r, piece.c + 1],
      [piece.r + 1, piece.c],
      [piece.r + 1, piece.c + 1],
    ];
  }
  return [[piece.r, piece.c]];
}

/**
 * Creates the initial draft-phase Mega Chess state with 32 standard pieces.
 */
export function createInitialState() {
  const pieces = [];

  // Black back rank (r = 0)
  for (let c = 0; c < SIZE; c++) {
    const type = BACK_RANK_TYPES[c];
    pieces.push({
      id: `b${type}${c}`,
      color: 'b',
      type,
      r: 0,
      c,
      size: 1,
      hp: 1,
      maxHp: 1,
      moved: false,
    });
  }

  // Black pawns (r = 1)
  for (let c = 0; c < SIZE; c++) {
    pieces.push({
      id: `bP${c}`,
      color: 'b',
      type: 'P',
      r: 1,
      c,
      size: 1,
      hp: 1,
      maxHp: 1,
      moved: false,
    });
  }

  // White pawns (r = 6)
  for (let c = 0; c < SIZE; c++) {
    pieces.push({
      id: `wP${c}`,
      color: 'w',
      type: 'P',
      r: 6,
      c,
      size: 1,
      hp: 1,
      maxHp: 1,
      moved: false,
    });
  }

  // White back rank (r = 7)
  for (let c = 0; c < SIZE; c++) {
    const type = BACK_RANK_TYPES[c];
    pieces.push({
      id: `w${type}${c}`,
      color: 'w',
      type,
      r: 7,
      c,
      size: 1,
      hp: 1,
      maxHp: 1,
      moved: false,
    });
  }

  return {
    phase: 'draft',
    turn: 'w',
    pieces,
    draftPicks: { w: null, b: null },
    winner: null,
    winReason: '',
    moveCount: 0,
    lastMove: null,
    absorbedHistory: [],
  };
}

/**
 * Computes the best valid 2x2 footprint covering the chosen piece.
 * Strictly returns null for Queens ('Q'), missing pieces, or if no valid footprint exists.
 * Never absorbs the player's own King unless the player literally chose their own King.
 * Never overlaps enemy pieces.
 */
export function getMegaFootprintForPiece(state, pieceId) {
  if (!state || !Array.isArray(state.pieces)) return null;
  const piece = state.pieces.find((p) => p.id === pieceId);
  if (!piece) return null;
  if (!MEGA_ELIGIBLE.has(piece.type)) return null;
  if (piece.size === 2) return null;

  const grid = buildGrid(state.pieces);
  const candidates = [];

  // Possible top-left anchors covering (piece.r, piece.c)
  for (let dr = -1; dr <= 0; dr++) {
    for (let dc = -1; dc <= 0; dc++) {
      const anchorR = piece.r + dr;
      const anchorC = piece.c + dc;
      if (!inBounds(anchorR, anchorC, 2)) continue;

      const cells = [
        [anchorR, anchorC],
        [anchorR, anchorC + 1],
        [anchorR + 1, anchorC],
        [anchorR + 1, anchorC + 1],
      ];

      let valid = true;
      let absorbsQueen = false;
      let absorbedValue = 0;
      const absorbedIds = [];
      const seen = new Set();

      for (const [r, c] of cells) {
        const occ = grid[r][c];
        if (!occ || occ.id === piece.id) continue;
        if (seen.has(occ.id)) continue;
        seen.add(occ.id);

        if (occ.color !== piece.color) {
          valid = false;
          break;
        }
        if (occ.type === 'K' && piece.type !== 'K') {
          valid = false;
          break;
        }
        if (occ.type === 'Q') {
          absorbsQueen = true;
        }
        absorbedValue += PIECE_DRAFT_VALUE[occ.type] || 1;
        absorbedIds.push(occ.id);
      }

      if (!valid) continue;

      // Prefer inward placement toward center/enemy:
      // For White (moving up toward r=0), anchorR === piece.r - 1 is inward.
      // For Black (moving down toward r=7), anchorR === piece.r is inward.
      const inwardScore = piece.color === 'w'
        ? (anchorR === piece.r - 1 ? 10000 : 0)
        : (anchorR === piece.r ? 10000 : 0);
      const queenAvoidScore = absorbsQueen ? 0 : 1000;
      const materialScore = -absorbedValue * 20;
      const centerScore = -Math.abs(anchorC - 3);

      const score = inwardScore + queenAvoidScore + materialScore + centerScore;
      candidates.push({
        anchorR,
        anchorC,
        cells,
        absorbedIds,
        score,
      });
    }
  }

  if (candidates.length === 0) return null;

  candidates.sort((a, b) => b.score - a.score);
  const best = candidates[0];
  return {
    anchorR: best.anchorR,
    anchorC: best.anchorC,
    cells: best.cells,
    absorbedIds: best.absorbedIds,
  };
}

/**
 * Applies a player's Mega draft pick.
 * When both White and Black have picked, both pieces evolve into 2x2 Mega pieces,
 * absorbed friendly pieces are removed and logged, and phase transitions to 'playing'.
 * Returns null if the pick is invalid.
 */
export function applyMegaDraftPick(state, color, pieceId) {
  if (!state || state.phase !== 'draft') return null;
  if (color !== 'w' && color !== 'b') return null;
  if (state.draftPicks[color] !== null) return null;

  const chosen = state.pieces.find((p) => p.id === pieceId);
  if (!chosen || chosen.color !== color) return null;
  if (!MEGA_ELIGIBLE.has(chosen.type)) return null;

  const fp = getMegaFootprintForPiece(state, pieceId);
  if (!fp) return null;

  const nextDraftPicks = {
    w: state.draftPicks.w,
    b: state.draftPicks.b,
    [color]: pieceId,
  };

  // Only one side has picked so far
  if (!nextDraftPicks.w || !nextDraftPicks.b) {
    return {
      ...state,
      pieces: state.pieces.map(clonePiece),
      draftPicks: nextDraftPicks,
      absorbedHistory: state.absorbedHistory.map((e) => ({ ...e })),
    };
  }

  // Both sides have picked: evolve both pieces simultaneously
  const fpW = getMegaFootprintForPiece(state, nextDraftPicks.w);
  const fpB = getMegaFootprintForPiece(state, nextDraftPicks.b);
  if (!fpW || !fpB) return null;

  const removedIds = new Set([...fpW.absorbedIds, ...fpB.absorbedIds]);
  if (removedIds.has(nextDraftPicks.w) || removedIds.has(nextDraftPicks.b)) {
    return null;
  }

  const pieceById = new Map(state.pieces.map((p) => [p.id, p]));
  const absorbedHistory = state.absorbedHistory.map((e) => ({ ...e }));

  for (const [c, megaId, footprint] of [
    ['w', nextDraftPicks.w, fpW],
    ['b', nextDraftPicks.b, fpB],
  ]) {
    const absorbedTypes = footprint.absorbedIds.map((id) => pieceById.get(id)?.type || '');
    absorbedHistory.push({
      color: c,
      megaId,
      absorbedIds: [...footprint.absorbedIds],
      absorbedTypes,
    });
  }

  const nextPieces = [];
  for (const p of state.pieces) {
    if (removedIds.has(p.id)) continue;

    if (p.id === nextDraftPicks.w) {
      const hp = p.type === 'K' ? 1 : 2;
      nextPieces.push({
        ...clonePiece(p),
        r: fpW.anchorR,
        c: fpW.anchorC,
        size: 2,
        hp,
        maxHp: hp,
        moved: false,
      });
    } else if (p.id === nextDraftPicks.b) {
      const hp = p.type === 'K' ? 1 : 2;
      nextPieces.push({
        ...clonePiece(p),
        r: fpB.anchorR,
        c: fpB.anchorC,
        size: 2,
        hp,
        maxHp: hp,
        moved: false,
      });
    } else {
      nextPieces.push(clonePiece(p));
    }
  }

  return {
    ...state,
    phase: 'playing',
    turn: 'w',
    pieces: nextPieces,
    draftPicks: nextDraftPicks,
    absorbedHistory,
  };
}

function makeMove(pieceId, toR, toC, opts = {}) {
  return {
    pieceId,
    toR,
    toC,
    captures: opts.captures || [],
    armorHit: Boolean(opts.armorHit),
    targetId: opts.targetId ?? null,
    promotion: Boolean(opts.promotion),
    castling: opts.castling ?? null,
  };
}

function pushSingleAttackOrCapture(moves, piece, toR, toC, target, promotion = false) {
  if (target.hp > 1) {
    moves.push(makeMove(piece.id, toR, toC, {
      captures: [],
      armorHit: true,
      targetId: target.id,
      promotion: false,
    }));
  } else {
    moves.push(makeMove(piece.id, toR, toC, {
      captures: [target.id],
      armorHit: false,
      targetId: target.id,
      promotion,
    }));
  }
}

function inspectMegaLanding(grid, piece, toR, toC) {
  if (!inBounds(toR, toC, 2)) {
    return { valid: false, captures: [] };
  }

  const enemyIds = new Set();
  for (let dr = 0; dr < 2; dr++) {
    for (let dc = 0; dc < 2; dc++) {
      const occ = grid[toR + dr][toC + dc];
      if (!occ || occ.id === piece.id) continue;
      if (occ.color === piece.color) {
        return { valid: false, captures: [] };
      }
      enemyIds.add(occ.id);
    }
  }

  return { valid: true, captures: Array.from(enemyIds) };
}

function generateSingleMoves(state, grid, piece) {
  const moves = [];
  const { r, c, color, type } = piece;

  if (type === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const startR = color === 'w' ? 6 : 1;
    const promoR = color === 'w' ? 0 : 7;

    // Forward 1
    const r1 = r + dir;
    if (inBounds(r1, c, 1) && !grid[r1][c]) {
      moves.push(makeMove(piece.id, r1, c, { promotion: r1 === promoR }));

      // Forward 2 from starting rank
      const r2 = r + 2 * dir;
      if (r === startR && !piece.moved && inBounds(r2, c, 1) && !grid[r2][c]) {
        moves.push(makeMove(piece.id, r2, c));
      }
    }

    // Diagonal captures / armor hits
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      if (!inBounds(r1, nc, 1)) continue;
      const target = grid[r1][nc];
      if (target && target.color !== color) {
        pushSingleAttackOrCapture(moves, piece, r1, nc, target, r1 === promoR);
      }
    }
    return moves;
  }

  if (type === 'N') {
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc, 1)) continue;
      const occ = grid[nr][nc];
      if (!occ) {
        moves.push(makeMove(piece.id, nr, nc));
      } else if (occ.color !== color) {
        pushSingleAttackOrCapture(moves, piece, nr, nc, occ);
      }
    }
    return moves;
  }

  if (type === 'B' || type === 'R' || type === 'Q') {
    const dirs = type === 'B' ? DIAG_DIRS : type === 'R' ? ORTHO_DIRS : ALL_DIRS;
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc, 1)) {
        const occ = grid[nr][nc];
        if (!occ) {
          moves.push(makeMove(piece.id, nr, nc));
        } else {
          if (occ.color !== color) {
            pushSingleAttackOrCapture(moves, piece, nr, nc, occ);
          }
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
    return moves;
  }

  if (type === 'K') {
    for (const [dr, dc] of ALL_DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      if (!inBounds(nr, nc, 1)) continue;
      const occ = grid[nr][nc];
      if (!occ) {
        moves.push(makeMove(piece.id, nr, nc));
      } else if (occ.color !== color) {
        pushSingleAttackOrCapture(moves, piece, nr, nc, occ);
      }
    }

    // Castling (unmoved King + unmoved 1x1 Rook + clear path)
    const homeR = color === 'w' ? 7 : 0;
    if (!piece.moved && r === homeR && c === 4) {
      // Kingside
      const kRook = grid[homeR][7];
      if (
        kRook &&
        kRook.color === color &&
        kRook.type === 'R' &&
        kRook.size === 1 &&
        !kRook.moved &&
        !grid[homeR][5] &&
        !grid[homeR][6]
      ) {
        moves.push(makeMove(piece.id, homeR, 6, { castling: 'K' }));
      }

      // Queenside
      const qRook = grid[homeR][0];
      if (
        qRook &&
        qRook.color === color &&
        qRook.type === 'R' &&
        qRook.size === 1 &&
        !qRook.moved &&
        !grid[homeR][1] &&
        !grid[homeR][2] &&
        !grid[homeR][3]
      ) {
        moves.push(makeMove(piece.id, homeR, 2, { castling: 'Q' }));
      }
    }
    return moves;
  }

  return moves;
}

function generateMegaMoves(grid, piece) {
  const moves = [];
  const { r, c, color, type } = piece;

  if (type === 'N') {
    for (const [dr, dc] of KNIGHT_OFFSETS) {
      const nr = r + dr;
      const nc = c + dc;
      const res = inspectMegaLanding(grid, piece, nr, nc);
      if (res.valid) {
        moves.push(makeMove(piece.id, nr, nc, { captures: res.captures }));
      }
    }
    return moves;
  }

  if (type === 'R' || type === 'B') {
    const dirs = type === 'R' ? ORTHO_DIRS : DIAG_DIRS;
    for (const [dr, dc] of dirs) {
      let step = 1;
      while (true) {
        const nr = r + dr * step;
        const nc = c + dc * step;
        const res = inspectMegaLanding(grid, piece, nr, nc);
        if (!res.valid) break;
        moves.push(makeMove(piece.id, nr, nc, { captures: res.captures }));
        if (res.captures.length > 0) break;
        step++;
      }
    }
    return moves;
  }

  if (type === 'P') {
    const dir = color === 'w' ? -1 : 1;
    const promoR = color === 'w' ? 0 : 6;

    // Forward 1 (may crush enemies in its 2x2 landing zone)
    const r1 = r + dir;
    const res1 = inspectMegaLanding(grid, piece, r1, c);
    if (res1.valid) {
      moves.push(makeMove(piece.id, r1, c, {
        captures: res1.captures,
        promotion: r1 === promoR,
      }));

      // Forward 2 on first move if both steps are completely clear of friendlies & enemies
      if (!piece.moved && res1.captures.length === 0) {
        const r2 = r + 2 * dir;
        const res2 = inspectMegaLanding(grid, piece, r2, c);
        if (res2.valid && res2.captures.length === 0) {
          moves.push(makeMove(piece.id, r2, c, {
            captures: [],
            promotion: r2 === promoR,
          }));
        }
      }
    }

    // Diagonal forward 1 (only if at least one enemy occupies the landing 2x2)
    for (const dc of [-1, 1]) {
      const nc = c + dc;
      const resDiag = inspectMegaLanding(grid, piece, r1, nc);
      if (resDiag.valid && resDiag.captures.length > 0) {
        moves.push(makeMove(piece.id, r1, nc, {
          captures: resDiag.captures,
          promotion: r1 === promoR,
        }));
      }
    }
    return moves;
  }

  if (type === 'K') {
    for (const [dr, dc] of ALL_DIRS) {
      const nr = r + dr;
      const nc = c + dc;
      const res = inspectMegaLanding(grid, piece, nr, nc);
      if (res.valid) {
        moves.push(makeMove(piece.id, nr, nc, { captures: res.captures }));
      }
    }
    return moves;
  }

  return moves;
}

/**
 * Generates all legal moves for the current turn (or a single piece if pieceId is specified).
 * King-capture wins immediately, so moves that leave own King attacked are NOT filtered out.
 */
export function getLegalMoves(state, pieceId = null) {
  if (!state || state.phase !== 'playing' || state.winner) return [];

  const grid = buildGrid(state.pieces);
  let targetPieces;

  if (pieceId !== null) {
    const piece = state.pieces.find((p) => p.id === pieceId);
    if (!piece || piece.color !== state.turn) return [];
    targetPieces = [piece];
  } else {
    targetPieces = state.pieces.filter((p) => p.color === state.turn);
  }

  const moves = [];
  for (const piece of targetPieces) {
    const pieceMoves = piece.size === 2
      ? generateMegaMoves(grid, piece)
      : generateSingleMoves(state, grid, piece);
    for (const m of pieceMoves) {
      moves.push(m);
    }
  }
  return moves;
}

/**
 * Validates and applies a move, returning a new immutable state (or null if illegal).
 */
export function applyMove(state, move) {
  if (!state || !move || state.phase !== 'playing' || state.winner) return null;

  const legalMoves = getLegalMoves(state, move.pieceId);
  const canonical = legalMoves.find((m) => (
    m.pieceId === move.pieceId &&
    m.toR === move.toR &&
    m.toC === move.toC &&
    Boolean(m.armorHit) === Boolean(move.armorHit) &&
    (m.targetId ?? null) === (move.targetId ?? null) &&
    (m.castling ?? null) === (move.castling ?? null)
  ));
  if (!canonical) return null;

  const nextPieces = state.pieces.map(clonePiece);
  const mover = nextPieces.find((p) => p.id === canonical.pieceId);
  if (!mover) return null;

  const moverColor = mover.color;
  const enemyColor = otherColor(moverColor);
  const fromR = mover.r;
  const fromC = mover.c;

  const lastMove = {
    ...canonical,
    captures: [...canonical.captures],
    color: moverColor,
    fromR,
    fromC,
  };

  // Armor hit: strip 1 HP from target Mega piece; attacker stays on origin square
  if (canonical.armorHit) {
    const target = nextPieces.find((p) => p.id === canonical.targetId);
    if (!target) return null;
    target.hp = Math.max(1, target.hp - 1);

    return {
      ...state,
      pieces: nextPieces,
      turn: enemyColor,
      moveCount: state.moveCount + 1,
      lastMove,
    };
  }

  // Standard move / crush capture
  const capturedSet = new Set(canonical.captures);
  const survivingPieces = capturedSet.size > 0
    ? nextPieces.filter((p) => !capturedSet.has(p.id))
    : nextPieces;

  const movedPiece = survivingPieces.find((p) => p.id === canonical.pieceId);
  movedPiece.r = canonical.toR;
  movedPiece.c = canonical.toC;
  movedPiece.moved = true;

  // Handle promotion
  if (canonical.promotion) {
    if (movedPiece.size === 1) {
      movedPiece.type = 'Q';
    } else {
      movedPiece.type = 'R';
      movedPiece.hp = 2;
      movedPiece.maxHp = 2;
    }
  }

  // Handle castling rook slide
  if (canonical.castling === 'K') {
    const rook = survivingPieces.find((p) => (
      p.color === moverColor && p.type === 'R' && p.size === 1 && p.r === fromR && p.c === 7
    ));
    if (rook) {
      rook.c = 5;
      rook.moved = true;
    }
  } else if (canonical.castling === 'Q') {
    const rook = survivingPieces.find((p) => (
      p.color === moverColor && p.type === 'R' && p.size === 1 && p.r === fromR && p.c === 0
    ));
    if (rook) {
      rook.c = 3;
      rook.moved = true;
    }
  }

  // Check if any King was captured
  const enemyKingAlive = survivingPieces.some((p) => p.color === enemyColor && p.type === 'K');
  const ownKingAlive = survivingPieces.some((p) => p.color === moverColor && p.type === 'K');

  if (!enemyKingAlive) {
    const winnerName = moverColor === 'w' ? 'White' : 'Black';
    const capturedName = enemyColor === 'w' ? 'White' : 'Black';
    return {
      ...state,
      phase: 'over',
      pieces: survivingPieces,
      winner: moverColor,
      winReason: `${winnerName} captured the ${capturedName} King!`,
      moveCount: state.moveCount + 1,
      lastMove,
    };
  }

  if (!ownKingAlive) {
    const winnerName = enemyColor === 'w' ? 'White' : 'Black';
    const capturedName = moverColor === 'w' ? 'White' : 'Black';
    return {
      ...state,
      phase: 'over',
      pieces: survivingPieces,
      winner: enemyColor,
      winReason: `${winnerName} captured the ${capturedName} King!`,
      moveCount: state.moveCount + 1,
      lastMove,
    };
  }

  return {
    ...state,
    pieces: survivingPieces,
    turn: enemyColor,
    moveCount: state.moveCount + 1,
    lastMove,
  };
}

/**
 * Returns true if the opponent could capture `color`'s King on their next turn.
 */
export function isKingThreatened(state, color) {
  if (!state || state.phase !== 'playing' || state.winner) return false;
  const king = state.pieces.find((p) => p.color === color && p.type === 'K');
  if (!king) return false;

  const oppState = {
    ...state,
    turn: otherColor(color),
  };
  const oppMoves = getLegalMoves(oppState);
  for (const move of oppMoves) {
    if (move.captures.includes(king.id)) {
      return true;
    }
  }
  return false;
}
