/* Echo Chess – Deterministische Spiel-Engine & KI
 * Funktioniert sowohl im Browser (window.EchoEngine) als auch in Node.js (module.exports).
 *
 * Regeln:
 * - Klassisches 8x8-Schach (Schach, Schachmatt, Patt, Rochade, En Passant, Umwandlung).
 * - Zeitschatten (Echo):
 *   * Zieht ein Offizier (N, B, R, Q) normal, hinterlässt er auf seinem Startfeld ein Echo.
 *   * Max. 1 aktives Echo pro Spieler (ein neuer Offizierszug ersetzt das alte eigene Echo).
 *   * Echos blockieren keine Zuglinien. Zieht irgendeine Figur auf ein Echo-Feld, wird es zerstört.
 *     Zerstört man ein gegnerisches Echo, erhält man +1 Chrono-Energie (max. 3).
 *   * Wird die Originalfigur geschlagen, erlischt ihr Echo sofort.
 *   * Echo-Rückruf: Originalfigur teleportiert zurück auf ihr Echo-Feld (verbraucht Zug, Echo erlischt).
 *   * Echo-Schlag: Originalfigur schlägt aus dem Echo heraus eine gegnerische Figur in Schlagreichweite
 *     des Echos (verbraucht Zug, Figur materialisiert am Zielfeld, Echo erlischt, +1 Chrono-Energie).
 * - Resonanzfelder (d4, e4, d5, e5):
 *   * Schlägt man eine gegnerische Figur auf einem Resonanzfeld, erhält man +1 Chrono-Energie.
 * - Stasis (kostet 2 Chrono-Energie, freie Bonusaktion vor dem eigenen Zug):
 *   * Friert eine gegnerische Figur (nicht den König) für deren nächsten Zug ein.
 *   * Eingefrorene Figuren können im Zug ihres Besitzers nicht ziehen, nicht zurückrufen und keinen
 *     Echo-Schlag ausführen (decken aber weiterhin Felder gegen den König).
 *   * Nicht einsetzbar, wenn man selbst im Schach steht oder bereits Stasis in diesem Zug genutzt hat.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.EchoEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const OFFICERS = new Set(['N', 'B', 'R', 'Q']);
  const MAX_ENERGY = 3;
  const STASIS_COST = 2;

  const PIECE_VALUES = {
    P: 100,
    N: 320,
    B: 335,
    R: 500,
    Q: 900,
    K: 20000
  };

  const KNIGHT_DELTAS = [
    [-2, -1], [-2, 1], [-1, -2], [-1, 2],
    [1, -2], [1, 2], [2, -1], [2, 1]
  ];
  const KING_DELTAS = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],           [0, 1],
    [1, -1],  [1, 0],  [1, 1]
  ];
  const BISHOP_DIRS = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
  const ROOK_DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1]];
  const QUEEN_DIRS = BISHOP_DIRS.concat(ROOK_DIRS);

  function opponent(color) {
    return color === 'w' ? 'b' : 'w';
  }

  function inBounds(r, c) {
    return r >= 0 && r < 8 && c >= 0 && c < 8;
  }

  function isResonanceSquare(r, c) {
    return (r === 3 || r === 4) && (c === 3 || c === 4);
  }

  function sqName(r, c) {
    return FILES[c] + String(8 - r);
  }

  function parseSq(str) {
    const c = FILES.indexOf(str[0]);
    const r = 8 - parseInt(str[1], 10);
    return { r, c };
  }

  function cloneBoard(board) {
    return board.map((row) => row.map((cell) => (cell ? { ...cell } : null)));
  }

  function cloneState(state) {
    return {
      board: cloneBoard(state.board),
      turn: state.turn,
      castling: {
        w: { ...state.castling.w },
        b: { ...state.castling.b }
      },
      enPassant: state.enPassant ? { ...state.enPassant } : null,
      echoes: {
        w: state.echoes.w ? { ...state.echoes.w } : null,
        b: state.echoes.b ? { ...state.echoes.b } : null
      },
      energy: { ...state.energy },
      frozen: state.frozen ? { ...state.frozen } : null,
      stasisUsedThisTurn: state.stasisUsedThisTurn,
      halfMoveClock: state.halfMoveClock,
      fullMoveNumber: state.fullMoveNumber,
      nextPieceId: state.nextPieceId,
      lastMove: state.lastMove ? { ...state.lastMove } : null,
      history: state.history.map((h) => ({ ...h })),
      captured: {
        w: state.captured.w.slice(),
        b: state.captured.b.slice()
      },
      status: state.status, // 'playing' | 'checkmate' | 'stalemate' | 'draw' | 'resigned'
      winner: state.winner,
      winReason: state.winReason,
      inCheck: state.inCheck
    };
  }

  function newGame() {
    let nextId = 1;
    const mk = (color, type) => ({ id: nextId++, color, type });

    const board = Array.from({ length: 8 }, () => Array(8).fill(null));
    const backRank = ['R', 'N', 'B', 'Q', 'K', 'B', 'N', 'R'];

    for (let c = 0; c < 8; c++) {
      board[0][c] = mk('b', backRank[c]);
      board[1][c] = mk('b', 'P');
      board[6][c] = mk('w', 'P');
      board[7][c] = mk('w', backRank[c]);
    }

    return {
      board,
      turn: 'w',
      castling: {
        w: { k: true, q: true },
        b: { k: true, q: true }
      },
      enPassant: null,
      echoes: { w: null, b: null },
      energy: { w: 0, b: 0 },
      frozen: null, // { pieceId, owner, r, c } — eingefroren für den nächsten Zug von `owner`
      stasisUsedThisTurn: false,
      halfMoveClock: 0,
      fullMoveNumber: 1,
      nextPieceId: nextId,
      lastMove: null,
      history: [],
      captured: { w: [], b: [] }, // captured.w = Figuren, die Weiß geschlagen hat (schwarze Typen)
      status: 'playing',
      winner: null,
      winReason: null,
      inCheck: false
    };
  }

  function findKing(board, color) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.color === color && p.type === 'K') return { r, c };
      }
    }
    return null;
  }

  function findPieceById(board, id) {
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.id === id) return { r, c, piece: p };
      }
    }
    return null;
  }

  /**
   * Prüft, ob Feld (tr, tc) von einer regulären Figur der Farbe `byColor` angegriffen wird.
   * Echos geben KEIN direktes Schach (klare, faire Schachregeln).
   */
  function isSquareAttacked(board, tr, tc, byColor) {
    // Bauern
    const pawnRow = byColor === 'w' ? tr + 1 : tr - 1;
    if (inBounds(pawnRow, tc - 1)) {
      const p = board[pawnRow][tc - 1];
      if (p && p.color === byColor && p.type === 'P') return true;
    }
    if (inBounds(pawnRow, tc + 1)) {
      const p = board[pawnRow][tc + 1];
      if (p && p.color === byColor && p.type === 'P') return true;
    }

    // Springer
    for (const [dr, dc] of KNIGHT_DELTAS) {
      const r = tr + dr;
      const c = tc + dc;
      if (inBounds(r, c)) {
        const p = board[r][c];
        if (p && p.color === byColor && p.type === 'N') return true;
      }
    }

    // König
    for (const [dr, dc] of KING_DELTAS) {
      const r = tr + dr;
      const c = tc + dc;
      if (inBounds(r, c)) {
        const p = board[r][c];
        if (p && p.color === byColor && p.type === 'K') return true;
      }
    }

    // Läufer / Dame (Diagonalen)
    for (const [dr, dc] of BISHOP_DIRS) {
      let r = tr + dr;
      let c = tc + dc;
      while (inBounds(r, c)) {
        const p = board[r][c];
        if (p) {
          if (p.color === byColor && (p.type === 'B' || p.type === 'Q')) return true;
          break;
        }
        r += dr;
        c += dc;
      }
    }

    // Turm / Dame (Orthogonal)
    for (const [dr, dc] of ROOK_DIRS) {
      let r = tr + dr;
      let c = tc + dc;
      while (inBounds(r, c)) {
        const p = board[r][c];
        if (p) {
          if (p.color === byColor && (p.type === 'R' || p.type === 'Q')) return true;
          break;
        }
        r += dr;
        c += dc;
      }
    }

    return false;
  }

  function isInCheck(board, color) {
    const king = findKing(board, color);
    if (!king) return false;
    return isSquareAttacked(board, king.r, king.c, opponent(color));
  }

  function isPieceFrozen(state, piece) {
    return !!(state.frozen && state.frozen.pieceId === piece.id && state.frozen.owner === state.turn);
  }

  /**
   * Generiert alle pseudo-legalen Züge (ohne Schach-Filter) für eine Farbe.
   */
  function generatePseudoMoves(state, color) {
    const moves = [];
    const board = state.board;
    const enemy = opponent(color);

    // 1. Normale Schachzüge
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p || p.color !== color) continue;
        if (isPieceFrozen(state, p)) continue;

        if (p.type === 'P') {
          const dir = color === 'w' ? -1 : 1;
          const startRow = color === 'w' ? 6 : 1;
          const promoRow = color === 'w' ? 0 : 7;

          // Vorwärts 1
          const r1 = r + dir;
          if (inBounds(r1, c) && !board[r1][c]) {
            if (r1 === promoRow) {
              for (const promo of ['Q', 'R', 'B', 'N']) {
                moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c }, promotion: promo });
              }
            } else {
              moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c } });
              // Vorwärts 2
              const r2 = r + dir * 2;
              if (r === startRow && !board[r2][c]) {
                moves.push({ kind: 'move', from: { r, c }, to: { r: r2, c }, doublePush: true });
              }
            }
          }

          // Diagonal schlagen + En Passant
          for (const dc of [-1, 1]) {
            const nc = c + dc;
            if (!inBounds(r1, nc)) continue;
            const target = board[r1][nc];
            if (target && target.color === enemy) {
              if (r1 === promoRow) {
                for (const promo of ['Q', 'R', 'B', 'N']) {
                  moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c: nc }, promotion: promo, capture: true });
                }
              } else {
                moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c: nc }, capture: true });
              }
            } else if (state.enPassant && state.enPassant.r === r1 && state.enPassant.c === nc) {
              moves.push({ kind: 'move', from: { r, c }, to: { r: r1, c: nc }, enPassant: true, capture: true });
            }
          }
        } else if (p.type === 'N') {
          for (const [dr, dc] of KNIGHT_DELTAS) {
            const nr = r + dr;
            const nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const target = board[nr][nc];
            if (!target || target.color === enemy) {
              moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc }, capture: !!target });
            }
          }
        } else if (p.type === 'B' || p.type === 'R' || p.type === 'Q') {
          const dirs = p.type === 'B' ? BISHOP_DIRS : p.type === 'R' ? ROOK_DIRS : QUEEN_DIRS;
          for (const [dr, dc] of dirs) {
            let nr = r + dr;
            let nc = c + dc;
            while (inBounds(nr, nc)) {
              const target = board[nr][nc];
              if (!target) {
                moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc } });
              } else {
                if (target.color === enemy) {
                  moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc }, capture: true });
                }
                break;
              }
              nr += dr;
              nc += dc;
            }
          }
        } else if (p.type === 'K') {
          for (const [dr, dc] of KING_DELTAS) {
            const nr = r + dr;
            const nc = c + dc;
            if (!inBounds(nr, nc)) continue;
            const target = board[nr][nc];
            if (!target || target.color === enemy) {
              moves.push({ kind: 'move', from: { r, c }, to: { r: nr, c: nc }, capture: !!target });
            }
          }

          // Rochade (nur wenn König nicht im Schach steht)
          const homeRow = color === 'w' ? 7 : 0;
          if (r === homeRow && c === 4 && !isSquareAttacked(board, homeRow, 4, enemy)) {
            // Kurz (0-0)
            if (state.castling[color].k) {
              const rook = board[homeRow][7];
              if (
                rook && rook.color === color && rook.type === 'R' &&
                !isPieceFrozen(state, rook) &&
                !board[homeRow][5] && !board[homeRow][6] &&
                !isSquareAttacked(board, homeRow, 5, enemy) &&
                !isSquareAttacked(board, homeRow, 6, enemy)
              ) {
                moves.push({ kind: 'move', from: { r: homeRow, c: 4 }, to: { r: homeRow, c: 6 }, castle: 'k' });
              }
            }
            // Lang (0-0-0)
            if (state.castling[color].q) {
              const rook = board[homeRow][0];
              if (
                rook && rook.color === color && rook.type === 'R' &&
                !isPieceFrozen(state, rook) &&
                !board[homeRow][1] && !board[homeRow][2] && !board[homeRow][3] &&
                !isSquareAttacked(board, homeRow, 3, enemy) &&
                !isSquareAttacked(board, homeRow, 2, enemy)
              ) {
                moves.push({ kind: 'move', from: { r: homeRow, c: 4 }, to: { r: homeRow, c: 2 }, castle: 'q' });
              }
            }
          }
        }
      }
    }

    // 2. Echo-Aktionen (Rückruf & Echo-Schlag)
    const echo = state.echoes[color];
    if (echo) {
      const orig = findPieceById(board, echo.pieceId);
      if (orig && orig.piece.color === color && !isPieceFrozen(state, orig.piece)) {
        const er = echo.r;
        const ec = echo.c;

        // 2a. Echo-Rückruf (nur wenn Echo-Feld leer ist)
        if (!board[er][ec]) {
          moves.push({
            kind: 'echo-recall',
            from: { r: orig.r, c: orig.c },
            echoFrom: { r: er, c: ec },
            to: { r: er, c: ec },
            pieceId: orig.piece.id
          });
        }

        // 2b. Echo-Schlag (aus dem Echo heraus eine gegnerische Figur schlagen, kein König)
        const echoTargets = getEchoStrikeTargets(board, echo, color);
        for (const t of echoTargets) {
          moves.push({
            kind: 'echo-strike',
            from: { r: orig.r, c: orig.c },
            echoFrom: { r: er, c: ec },
            to: { r: t.r, c: t.c },
            pieceId: orig.piece.id,
            capture: true
          });
        }
      }
    }

    return moves;
  }

  /**
   * Ermittelt alle gegnerischen Figuren, die vom Echo aus geschlagen werden können.
   * (Gegnerischer König darf nicht direkt per Echo-Schlag geschlagen werden — echtes Schachmatt bleibt Pflicht.)
   */
  function getEchoStrikeTargets(board, echo, color) {
    const targets = [];
    const enemy = opponent(color);
    const { r, c, type } = echo;

    if (type === 'N') {
      for (const [dr, dc] of KNIGHT_DELTAS) {
        const nr = r + dr;
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const t = board[nr][nc];
        if (t && t.color === enemy && t.type !== 'K') {
          targets.push({ r: nr, c: nc });
        }
      }
    } else if (type === 'B' || type === 'R' || type === 'Q') {
      const dirs = type === 'B' ? BISHOP_DIRS : type === 'R' ? ROOK_DIRS : QUEEN_DIRS;
      for (const [dr, dc] of dirs) {
        let nr = r + dr;
        let nc = c + dc;
        while (inBounds(nr, nc)) {
          const t = board[nr][nc];
          if (t) {
            // Die Originalfigur selbst blockiert nicht ihren eigenen Echo-Strahl? Doch, physische Figuren blockieren Sichtlinien.
            if (t.color === enemy && t.type !== 'K') {
              targets.push({ r: nr, c: nc });
            }
            break;
          }
          nr += dr;
          nc += dc;
        }
      }
    }
    return targets;
  }

  /**
   * Simuliert einen Zug auf einer Kopie des Bretts, um zu prüfen, ob der eigene König sicher bleibt.
   */
  function leavesKingInCheck(state, move, color) {
    const board = cloneBoard(state.board);
    const piece = board[move.from.r][move.from.c];
    if (!piece) return true;

    board[move.from.r][move.from.c] = null;

    if (move.enPassant) {
      const capRow = color === 'w' ? move.to.r + 1 : move.to.r - 1;
      board[capRow][move.to.c] = null;
    }

    if (move.castle) {
      const homeRow = color === 'w' ? 7 : 0;
      if (move.castle === 'k') {
        board[homeRow][5] = board[homeRow][7];
        board[homeRow][7] = null;
      } else {
        board[homeRow][3] = board[homeRow][0];
        board[homeRow][0] = null;
      }
    }

    const placed = move.promotion ? { ...piece, type: move.promotion } : piece;
    board[move.to.r][move.to.c] = placed;

    return isInCheck(board, color);
  }

  function getLegalMoves(state) {
    if (state.status !== 'playing') return [];
    const color = state.turn;
    const pseudo = generatePseudoMoves(state, color);
    return pseudo.filter((m) => !leavesKingInCheck(state, m, color));
  }

  /**
   * Ermittelt gültige Ziele für die Stasis-Bonusaktion (kostet 2 Chrono-Energie).
   */
  function getStasisTargets(state) {
    if (state.status !== 'playing') return [];
    const color = state.turn;
    if (state.stasisUsedThisTurn) return [];
    if (state.energy[color] < STASIS_COST) return [];
    if (state.inCheck) return [];

    const enemy = opponent(color);
    const targets = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = state.board[r][c];
        if (p && p.color === enemy && p.type !== 'K') {
          targets.push({ r, c, pieceId: p.id, type: p.type });
        }
      }
    }
    return targets;
  }

  function addEnergy(state, color, amount) {
    state.energy[color] = Math.min(MAX_ENERGY, state.energy[color] + amount);
  }

  function buildNotation(pieceType, move, capturedType, energyGain, checkSuffix) {
    const pChar = pieceType === 'P' ? '' : pieceType;
    if (move.castle === 'k') return 'O-O' + checkSuffix;
    if (move.castle === 'q') return 'O-O-O' + checkSuffix;
    if (move.kind === 'echo-recall') {
      return '↺' + pChar + sqName(move.to.r, move.to.c) + checkSuffix;
    }
    if (move.kind === 'echo-strike') {
      return '⚡' + pChar + '×' + sqName(move.to.r, move.to.c) + checkSuffix;
    }
    const fromPrefix = pieceType === 'P' && capturedType ? FILES[move.from.c] : pChar;
    const capSym = capturedType ? '×' : '';
    const promo = move.promotion ? '=' + move.promotion : '';
    const ep = move.enPassant ? ' e.p.' : '';
    return fromPrefix + capSym + sqName(move.to.r, move.to.c) + promo + ep + checkSuffix;
  }

  /**
   * Wendet eine Aktion deterministisch an und gibt einen neuen State zurück.
   * Unterstützte Aktionen:
   *  - { kind: 'move' | 'echo-recall' | 'echo-strike', from: {r,c}, to: {r,c}, promotion? }
   *  - { kind: 'stasis', target: {r,c} }
   *  - { kind: 'resign', color }
   */
  function applyAction(state, action) {
    if (!state || state.status !== 'playing' || !action) return null;

    // Aufgeben
    if (action.kind === 'resign') {
      const next = cloneState(state);
      const loser = action.color || state.turn;
      next.status = 'resigned';
      next.winner = opponent(loser);
      next.winReason = 'Aufgabe';
      return next;
    }

    // Stasis (Bonusaktion vor dem Zug)
    if (action.kind === 'stasis') {
      const targets = getStasisTargets(state);
      const match = targets.find((t) => t.r === action.target.r && t.c === action.target.c);
      if (!match) return null;

      const next = cloneState(state);
      const color = next.turn;
      next.energy[color] -= STASIS_COST;
      next.stasisUsedThisTurn = true;
      next.frozen = {
        pieceId: match.pieceId,
        owner: opponent(color),
        r: match.r,
        c: match.c
      };
      next.history.push({
        turn: color,
        fullMove: next.fullMoveNumber,
        notation: '❄' + match.type + sqName(match.r, match.c),
        kind: 'stasis'
      });
      return next;
    }

    // Regulärer Zug / Echo-Rückruf / Echo-Schlag
    const legal = getLegalMoves(state);
    const match = legal.find((m) =>
      m.kind === action.kind &&
      m.from.r === action.from.r && m.from.c === action.from.c &&
      m.to.r === action.to.r && m.to.c === action.to.c &&
      (m.promotion || null) === (action.promotion || null)
    );
    if (!match) return null;

    const next = cloneState(state);
    const color = next.turn;
    const enemy = opponent(color);
    const piece = next.board[match.from.r][match.from.c];
    const origType = piece.type;

    let capturedPiece = next.board[match.to.r][match.to.c];
    if (match.enPassant) {
      const capRow = color === 'w' ? match.to.r + 1 : match.to.r - 1;
      capturedPiece = next.board[capRow][match.to.c];
      next.board[capRow][match.to.c] = null;
    }

    // Figur versetzen
    next.board[match.from.r][match.from.c] = null;
    if (match.promotion) {
      piece.type = match.promotion;
    }
    next.board[match.to.r][match.to.c] = piece;

    // Rochade-Turm versetzen
    if (match.castle) {
      const homeRow = color === 'w' ? 7 : 0;
      if (match.castle === 'k') {
        next.board[homeRow][5] = next.board[homeRow][7];
        next.board[homeRow][7] = null;
      } else {
        next.board[homeRow][3] = next.board[homeRow][0];
        next.board[homeRow][0] = null;
      }
    }

    // Rochaderechte aktualisieren
    if (origType === 'K') {
      next.castling[color].k = false;
      next.castling[color].q = false;
    }
    if (origType === 'R') {
      if (match.from.r === 7 && match.from.c === 0) next.castling.w.q = false;
      if (match.from.r === 7 && match.from.c === 7) next.castling.w.k = false;
      if (match.from.r === 0 && match.from.c === 0) next.castling.b.q = false;
      if (match.from.r === 0 && match.from.c === 7) next.castling.b.k = false;
    }
    if (capturedPiece && capturedPiece.type === 'R') {
      if (match.to.r === 7 && match.to.c === 0) next.castling.w.q = false;
      if (match.to.r === 7 && match.to.c === 7) next.castling.w.k = false;
      if (match.to.r === 0 && match.to.c === 0) next.castling.b.q = false;
      if (match.to.r === 0 && match.to.c === 7) next.castling.b.k = false;
    }

    // En-Passant-Feld setzen
    if (match.doublePush) {
      next.enPassant = {
        r: (match.from.r + match.to.r) / 2,
        c: match.from.c
      };
    } else {
      next.enPassant = null;
    }

    // Geschlagene Figur erfassen & ihr Echo ggf. löschen
    let energyGained = 0;
    const events = [];

    if (capturedPiece) {
      next.captured[color].push(capturedPiece.type);
      // Echo der geschlagenen Figur erlischt
      if (next.echoes[enemy] && next.echoes[enemy].pieceId === capturedPiece.id) {
        next.echoes[enemy] = null;
      }
      // Falls eingefrorene Figur geschlagen wurde
      if (next.frozen && next.frozen.pieceId === capturedPiece.id) {
        next.frozen = null;
      }
      // Resonanzfeld-Bonus
      if (isResonanceSquare(match.to.r, match.to.c)) {
        addEnergy(next, color, 1);
        energyGained += 1;
        events.push('resonance');
      }
    }

    // Zertreten von Echos auf dem Zielfeld (für beide Farben prüfen)
    for (const cKey of ['w', 'b']) {
      const e = next.echoes[cKey];
      if (e && e.r === match.to.r && e.c === match.to.c) {
        const wasEnemyEcho = cKey === enemy;
        // Beim eigenen Echo-Rückruf wird es separat behandelt (kein Zertreten-Bonus)
        if (!(match.kind === 'echo-recall' && cKey === color)) {
          next.echoes[cKey] = null;
          if (wasEnemyEcho) {
            addEnergy(next, color, 1);
            energyGained += 1;
            events.push('echo-crush');
          }
        }
      }
    }

    // Eigene Echo-Logik nach dem Zug
    if (match.kind === 'echo-recall') {
      next.echoes[color] = null;
      events.push('echo-recall');
    } else if (match.kind === 'echo-strike') {
      next.echoes[color] = null;
      addEnergy(next, color, 1);
      energyGained += 1;
      events.push('echo-strike');
    } else if (match.kind === 'move' && OFFICERS.has(origType)) {
      // Offizierszug hinterlässt neues Echo auf Startfeld
      next.echoes[color] = {
        pieceId: piece.id,
        type: piece.type,
        r: match.from.r,
        c: match.from.c
      };
      events.push('echo-spawn');
    }

    // Stasis, die auf dem aktuell ziehenden Spieler lag, läuft nach diesem Zug ab
    if (next.frozen && next.frozen.owner === color) {
      next.frozen = null;
    }

    // Halbzug-Uhr
    if (origType === 'P' || capturedPiece) {
      next.halfMoveClock = 0;
    } else {
      next.halfMoveClock += 1;
    }

    // Zugwechsel
    next.turn = enemy;
    next.stasisUsedThisTurn = false;
    if (enemy === 'w') {
      next.fullMoveNumber += 1;
    }

    // Schach / Schachmatt / Patt prüfen
    const oppInCheck = isInCheck(next.board, enemy);
    next.inCheck = oppInCheck;
    const oppMoves = getLegalMoves(next);

    let checkSuffix = '';
    if (oppMoves.length === 0) {
      if (oppInCheck) {
        next.status = 'checkmate';
        next.winner = color;
        next.winReason = 'Schachmatt';
        checkSuffix = '#';
      } else {
        next.status = 'stalemate';
        next.winner = null;
        next.winReason = 'Patt';
      }
    } else if (oppInCheck) {
      checkSuffix = '+';
    } else if (next.halfMoveClock >= 100) {
      next.status = 'draw';
      next.winner = null;
      next.winReason = '50-Züge-Regel';
    } else if (isInsufficientMaterial(next.board)) {
      next.status = 'draw';
      next.winner = null;
      next.winReason = 'Ungenügendes Material';
    }

    const notation = buildNotation(origType, match, capturedPiece ? capturedPiece.type : null, energyGained, checkSuffix);
    next.lastMove = {
      kind: match.kind,
      from: { ...match.from },
      to: { ...match.to },
      echoFrom: match.echoFrom ? { ...match.echoFrom } : null,
      color,
      pieceType: origType,
      captured: capturedPiece ? capturedPiece.type : null,
      events,
      energyGained,
      notation
    };

    next.history.push({
      turn: color,
      fullMove: color === 'w' ? next.fullMoveNumber : next.fullMoveNumber - 1,
      notation,
      kind: match.kind,
      events
    });

    return next;
  }

  function isInsufficientMaterial(board) {
    const pieces = [];
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (p && p.type !== 'K') pieces.push(p.type);
      }
    }
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && (pieces[0] === 'N' || pieces[0] === 'B')) return true;
    return false;
  }

  // ==================== KI (Bot) ====================

  function evaluateState(state, perspective) {
    if (state.status === 'checkmate') {
      return state.winner === perspective ? 100000 : -100000;
    }
    if (state.status === 'stalemate' || state.status === 'draw') return 0;

    let score = 0;
    const board = state.board;

    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        const p = board[r][c];
        if (!p) continue;
        let val = PIECE_VALUES[p.type] || 0;

        // Zentrumskontrolle & Resonanzfelder belohnen
        const distCenter = Math.abs(3.5 - r) + Math.abs(3.5 - c);
        if (p.type !== 'K') {
          val += (7 - distCenter) * (p.type === 'P' ? 4 : 7);
          if (isResonanceSquare(r, c)) val += 22;
        }
        // Bauernfortschritt
        if (p.type === 'P') {
          const advance = p.color === 'w' ? (6 - r) : (r - 1);
          val += advance * 12;
        }

        score += p.color === perspective ? val : -val;
      }
    }

    // Echo- & Chrono-Energie-Bewertung
    const opp = opponent(perspective);
    score += (state.energy[perspective] - state.energy[opp]) * 45;
    if (state.echoes[perspective]) score += 28;
    if (state.echoes[opp]) score -= 28;
    if (state.frozen) {
      score += state.frozen.owner === opp ? 75 : -75;
    }

    return score;
  }

  function orderMoves(moves, state) {
    return moves.slice().sort((a, b) => {
      const scoreMove = (m) => {
        let s = 0;
        if (m.kind === 'echo-strike') s += 450;
        if (m.capture) {
          const target = state.board[m.to.r][m.to.c];
          s += 300 + (target ? (PIECE_VALUES[target.type] || 0) : 100);
        }
        if (m.promotion) s += 600;
        if (isResonanceSquare(m.to.r, m.to.c)) s += 40;
        const enemyEcho = state.echoes[opponent(state.turn)];
        if (enemyEcho && enemyEcho.r === m.to.r && enemyEcho.c === m.to.c) s += 85;
        return s;
      };
      return scoreMove(b) - scoreMove(a);
    });
  }

  function alphaBeta(state, depth, alpha, beta, maximizing, perspective) {
    if (depth === 0 || state.status !== 'playing') {
      return evaluateState(state, perspective);
    }
    const moves = orderMoves(getLegalMoves(state), state);
    if (moves.length === 0) return evaluateState(state, perspective);

    if (maximizing) {
      let best = -Infinity;
      for (const m of moves) {
        const next = applyAction(state, m);
        if (!next) continue;
        const val = alphaBeta(next, depth - 1, alpha, beta, false, perspective);
        if (val > best) best = val;
        if (val > alpha) alpha = val;
        if (beta <= alpha) break;
      }
      return best;
    } else {
      let best = Infinity;
      for (const m of moves) {
        const next = applyAction(state, m);
        if (!next) continue;
        const val = alphaBeta(next, depth - 1, alpha, beta, true, perspective);
        if (val < best) best = val;
        if (val < beta) beta = val;
        if (beta <= alpha) break;
      }
      return best;
    }
  }

  /**
   * Wählt eine Aktion für den Bot (ggf. zuerst Stasis, sonst besten Zug).
   */
  function chooseBotAction(state, difficulty) {
    if (state.status !== 'playing') return null;
    const color = state.turn;
    const level = difficulty || 'normal';

    // Stasis prüfen: lohnt sich, wenn der Gegner eine wertvolle Figur (Q, R, B, N) hat
    const stasisTargets = getStasisTargets(state);
    if (stasisTargets.length > 0 && level !== 'easy') {
      stasisTargets.sort((a, b) => (PIECE_VALUES[b.type] || 0) - (PIECE_VALUES[a.type] || 0));
      const top = stasisTargets[0];
      if (PIECE_VALUES[top.type] >= 500 || (state.energy[color] >= MAX_ENERGY && PIECE_VALUES[top.type] >= 320)) {
        return { kind: 'stasis', target: { r: top.r, c: top.c } };
      }
    }

    const moves = orderMoves(getLegalMoves(state), state);
    if (moves.length === 0) return null;

    if (level === 'easy') {
      // Leichte KI: wählt aus den Top-5 Zügen zufällig
      const pool = moves.slice(0, Math.min(5, moves.length));
      return pool[Math.floor(Math.random() * pool.length)];
    }

    const depth = level === 'hard' ? 3 : 2;
    let bestScore = -Infinity;
    let bestMoves = [];

    for (const m of moves) {
      const next = applyAction(state, m);
      if (!next) continue;
      const val = alphaBeta(next, depth - 1, -Infinity, Infinity, false, color);
      if (val > bestScore) {
        bestScore = val;
        bestMoves = [m];
      } else if (val === bestScore) {
        bestMoves.push(m);
      }
    }

    if (bestMoves.length === 0) return moves[0];
    return bestMoves[Math.floor(Math.random() * bestMoves.length)];
  }

  return {
    FILES,
    OFFICERS,
    MAX_ENERGY,
    STASIS_COST,
    opponent,
    inBounds,
    isResonanceSquare,
    sqName,
    parseSq,
    newGame,
    cloneState,
    findKing,
    findPieceById,
    isSquareAttacked,
    isInCheck,
    isPieceFrozen,
    getLegalMoves,
    getStasisTargets,
    applyAction,
    chooseBotAction
  };
});
