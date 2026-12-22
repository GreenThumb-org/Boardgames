/* Chess vs Checkers – Spiellogik (ohne Oberfläche, ohne Netzwerk)
 *
 * Koordinaten: x = Spalte 0..9, y = Zeile 0..9 (y=0 ist oben).
 * Das innere 8x8-Schachbrett liegt auf x,y = 1..8, der äußere Ring auf x/y = 0 oder 9.
 * Schach (weiß) startet unten und zieht nach oben (y wird kleiner).
 * Checkers (rot) startet oben im Innenbrett und zieht nach unten (y wird größer).
 */
(function (global) {
  'use strict';

  const SIZE = 10;
  const CHESS = 'chess';
  const CHECKERS = 'checkers';
  const PROMO_TYPES = ['q', 'r', 'b', 'n'];

  const CHECKERS_START = [];
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 8; x++) {
      CHECKERS_START.push([x, y]);
    }
  }

  const inBoard = (x, y) => x >= 0 && x < SIZE && y >= 0 && y < SIZE;
  const inInner = (x, y) => x >= 1 && x <= 8 && y >= 1 && y <= 8;
  const isRing = (x, y) => inBoard(x, y) && !inInner(x, y);
  const isDark = (x, y) => (x + y) % 2 === 1;

  function coordName(x, y) {
    if (inInner(x, y)) {
      const file = String.fromCharCode(96 + x); // a..h
      const rank = 9 - y; // 1..8
      return file + rank;
    }
    return 'R(' + x + ',' + y + ')';
  }

  function newGame() {
    const board = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
    for (let i = 0; i < 8; i++) {
      board[8][i + 1] = { side: CHESS, type: back[i] };
      board[7][i + 1] = { side: CHESS, type: 'p' };
      board[6][i + 1] = { side: CHESS, type: 'p' };
    }
    CHECKERS_START.forEach(([x, y]) => {
      board[y][x] = { side: CHECKERS, type: 'man' };
    });
    return {
      board,
      turn: CHESS,
      chain: null,
      castle: { K: true, Q: true },
      ep: null,
      ringTurns: 0,
      winner: null,
      reason: '',
      last: null,
      history: []
    };
  }

  function clone(state) {
    return {
      board: state.board.map(row => row.map(p => (p ? { side: p.side, type: p.type } : null))),
      turn: state.turn,
      chain: state.chain ? { x: state.chain.x, y: state.chain.y } : null,
      castle: state.castle ? { K: !!state.castle.K, Q: !!state.castle.Q } : { K: false, Q: false },
      ep: state.ep ? { x: state.ep.x, y: state.ep.y } : null,
      ringTurns: state.ringTurns || 0,
      winner: state.winner,
      reason: state.reason,
      last: state.last,
      history: state.history ? state.history.slice() : []
    };
  }

  /* ---------- Schach-Züge (ohne Schachgebot, mit Rochade, En Passant & Beförderung) ---------- */
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  function chessMovesFrom(state, x, y) {
    const b = state.board;
    const p = b[y][x];
    const res = [];
    const emptyAt = (tx, ty) => inInner(tx, ty) && !b[ty][tx];
    const enemyAt = (tx, ty) => inInner(tx, ty) && b[ty][tx] && b[ty][tx].side !== CHESS;
    const add = (tx, ty, extra) => res.push(Object.assign({ from: { x, y }, to: { x: tx, y: ty } }, extra));

    const slide = dirs => dirs.forEach(([dx, dy]) => {
      let tx = x + dx, ty = y + dy;
      while (inInner(tx, ty)) {
        if (!b[ty][tx]) add(tx, ty);
        else { if (b[ty][tx].side !== CHESS) add(tx, ty, { chessCap: true }); break; }
        tx += dx; ty += dy;
      }
    });
    const step = dirs => dirs.forEach(([dx, dy]) => {
      const tx = x + dx, ty = y + dy;
      if (emptyAt(tx, ty)) add(tx, ty);
      else if (enemyAt(tx, ty)) add(tx, ty, { chessCap: true });
    });

    switch (p.type) {
      case 'p':
        if (emptyAt(x, y - 1)) {
          add(x, y - 1, y - 1 === 1 ? { promo: true } : null);
          if (y === 7 && emptyAt(x, y - 2)) add(x, y - 2, { doubleStep: true });
        }
        [-1, 1].forEach(dx => {
          const tx = x + dx, ty = y - 1;
          if (enemyAt(tx, ty)) {
            add(tx, ty, Object.assign({ chessCap: true }, ty === 1 ? { promo: true } : null));
          } else if (state.ep && state.ep.x === tx && state.ep.y === ty && inInner(tx, ty) && !b[ty][tx]) {
            const epTarget = b[y][tx];
            if (epTarget && epTarget.side !== CHESS) {
              add(tx, ty, { chessCap: true, epCap: { x: tx, y } });
            }
          }
        });
        break;
      case 'n': step(KNIGHT); break;
      case 'k':
        step(DIAG.concat(ORTHO));
        if (x === 5 && y === 8 && state.castle) {
          if (state.castle.K && !b[8][6] && !b[8][7] &&
              b[8][8] && b[8][8].side === CHESS && b[8][8].type === 'r') {
            add(7, 8, { castle: 'K' });
          }
          if (state.castle.Q && !b[8][4] && !b[8][3] && !b[8][2] &&
              b[8][1] && b[8][1].side === CHESS && b[8][1].type === 'r') {
            add(3, 8, { castle: 'Q' });
          }
        }
        break;
      case 'b': slide(DIAG); break;
      case 'r': slide(ORTHO); break;
      case 'q': slide(DIAG.concat(ORTHO)); break;
    }
    return res;
  }

  /* ---------- Checkers-Züge (Männer vorwärts, schlagen vorwärts & rückwärts, Damen alle 4 Diagonalen) ---------- */
  function checkerStepDirs(p) {
    return p.type === 'king' ? DIAG : [[-1, 1], [1, 1]];
  }

  function jumpsFrom(state, x, y) {
    const b = state.board;
    const res = [];
    // Checkers dürfen sowohl vorwärts als auch rückwärts schlagen
    DIAG.forEach(([dx, dy]) => {
      const mx = x + dx, my = y + dy, lx = x + 2 * dx, ly = y + 2 * dy;
      if (!inBoard(lx, ly)) return;
      const mid = b[my][mx];
      if (mid && mid.side === CHESS && !b[ly][lx]) {
        res.push({ from: { x, y }, to: { x: lx, y: ly }, cap: { x: mx, y: my } });
      }
    });
    return res;
  }

  function stepsFrom(state, x, y) {
    const b = state.board;
    const p = b[y][x];
    const res = [];
    checkerStepDirs(p).forEach(([dx, dy]) => {
      const tx = x + dx, ty = y + dy;
      if (inBoard(tx, ty) && !b[ty][tx]) res.push({ from: { x, y }, to: { x: tx, y: ty } });
    });
    return res;
  }

  /* ---------- Alle erlaubten Züge der Seite, die am Zug ist ---------- */
  function getMoves(state) {
    if (state.winner) return [];
    const b = state.board;
    if (state.turn === CHESS) {
      const all = [];
      for (let y = 1; y <= 8; y++) for (let x = 1; x <= 8; x++) {
        const p = b[y][x];
        if (p && p.side === CHESS) all.push(...chessMovesFrom(state, x, y));
      }
      return all;
    }
    if (state.chain) return jumpsFrom(state, state.chain.x, state.chain.y);
    const jumps = [], steps = [];
    for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
      const p = b[y][x];
      if (p && p.side === CHECKERS) {
        jumps.push(...jumpsFrom(state, x, y));
        steps.push(...stepsFrom(state, x, y));
      }
    }
    return jumps.length ? jumps : steps;
  }

  // Nicht-König-Schachfiguren, die aktuell einen Checkers-Stein schlagen können
  function getChessForcedSquares(state) {
    if (state.winner || state.turn !== CHESS) return [];
    const moves = getMoves(state);
    const seen = new Set();
    const res = [];
    moves.forEach(m => {
      if (!m.chessCap) return;
      const p = state.board[m.from.y][m.from.x];
      if (!p || p.type === 'k') return;
      const key = m.from.x + ',' + m.from.y;
      if (!seen.has(key)) {
        seen.add(key);
        res.push({ x: m.from.x, y: m.from.y });
      }
    });
    return res;
  }

  function countPieces(state, side) {
    let n = 0;
    state.board.forEach(row => row.forEach(p => { if (p && p.side === side) n++; }));
    return n;
  }

  function allCheckersOnRing(state) {
    let hasAny = false;
    for (let y = 0; y < SIZE; y++) {
      for (let x = 0; x < SIZE; x++) {
        const p = state.board[y][x];
        if (p && p.side === CHECKERS) {
          hasAny = true;
          if (!isRing(x, y)) return false;
        }
      }
    }
    return hasAny;
  }

  const PIECE_LETTER = { p: '', n: 'S', b: 'L', r: 'T', q: 'D', k: 'K' };

  function formatNotation(piece, legal, captured, promoType, huffedCount) {
    if (legal.castle === 'K') return 'O-O';
    if (legal.castle === 'Q') return 'O-O-O';
    let s = '';
    if (piece.side === CHESS) {
      s += PIECE_LETTER[piece.type] || '';
      s += coordName(legal.from.x, legal.from.y);
      s += captured ? 'x' : '–';
      s += coordName(legal.to.x, legal.to.y);
      if (promoType) s += '=' + (PIECE_LETTER[promoType] || 'D');
      if (huffedCount > 0) s += ' (!)';
    } else {
      s += (piece.type === 'king' ? '★ ' : '');
      s += coordName(legal.from.x, legal.from.y);
      s += legal.cap ? 'x' : '–';
      s += coordName(legal.to.x, legal.to.y);
    }
    return s;
  }

  /* ---------- Zug ausführen. Gibt neuen Zustand zurück oder null, wenn der Zug nicht erlaubt ist ---------- */
  function applyMove(state, move) {
    if (!move || !move.from || !move.to) return null;
    const legal = getMoves(state).find(m =>
      m.from.x === move.from.x && m.from.y === move.from.y &&
      m.to.x === move.to.x && m.to.y === move.to.y);
    if (!legal) return null;

    const forcedSquares = state.turn === CHESS ? getChessForcedSquares(state) : [];

    const s = clone(state);
    const b = s.board;
    const piece = b[legal.from.y][legal.from.x];
    const origPiece = { side: piece.side, type: piece.type };

    let captured = b[legal.to.y][legal.to.x]; // Schach-Schlag: Zielfeld belegt
    if (legal.epCap) {
      captured = b[legal.epCap.y][legal.epCap.x];
      b[legal.epCap.y][legal.epCap.x] = null;
    }
    if (legal.cap) {                           // Checkers-Sprung
      captured = b[legal.cap.y][legal.cap.x];
      b[legal.cap.y][legal.cap.x] = null;
    }

    b[legal.from.y][legal.from.x] = null;
    b[legal.to.y][legal.to.x] = piece;

    // Rochade: Turm mitbewegen
    if (legal.castle === 'K') {
      b[8][6] = b[8][8];
      b[8][8] = null;
    } else if (legal.castle === 'Q') {
      b[8][4] = b[8][1];
      b[8][1] = null;
    }

    // Rochaderechte aktualisieren
    if (piece.side === CHESS) {
      if (piece.type === 'k') { s.castle.K = false; s.castle.Q = false; }
      if (piece.type === 'r' && legal.from.y === 8) {
        if (legal.from.x === 8) s.castle.K = false;
        if (legal.from.x === 1) s.castle.Q = false;
      }
    }
    if (captured && captured.side === CHESS && captured.type === 'r') {
      const capX = legal.cap ? legal.cap.x : legal.to.x;
      const capY = legal.cap ? legal.cap.y : legal.to.y;
      if (capY === 8 && capX === 8) s.castle.K = false;
      if (capY === 8 && capX === 1) s.castle.Q = false;
    }

    // En-Passant-Feld aktualisieren
    s.ep = legal.doubleStep ? { x: legal.from.x, y: legal.from.y - 1 } : null;

    let promoted = false;
    let promoType = null;
    if (piece.side === CHESS && piece.type === 'p' && legal.to.y === 1) {
      promoType = PROMO_TYPES.includes(move.promo) ? move.promo : 'q';
      piece.type = promoType;
      promoted = true;
    }
    if (piece.side === CHECKERS && piece.type === 'man' && legal.to.y === 9) {
      piece.type = 'king';
      promoted = true;
    }

    // Schach-Schlagzwang: Wenn eine Nicht-König-Schachfigur schlagen konnte, es aber nicht getan wurde,
    // wird die betroffene Schachfigur aus dem Spiel genommen.
    let huffedCount = 0;
    if (origPiece.side === CHESS && !captured && forcedSquares.length > 0) {
      forcedSquares.forEach(sq => {
        const curX = (sq.x === legal.from.x && sq.y === legal.from.y) ? legal.to.x : sq.x;
        const curY = (sq.x === legal.from.x && sq.y === legal.from.y) ? legal.to.y : sq.y;
        const target = b[curY][curX];
        if (target && target.side === CHESS && target.type !== 'k') {
          b[curY][curX] = null;
          huffedCount++;
          if (curY === 8 && curX === 8) s.castle.K = false;
          if (curY === 8 && curX === 1) s.castle.Q = false;
        }
      });
    }

    s.last = { from: legal.from, to: legal.to, cap: legal.cap || null, huffed: huffedCount > 0 };
    s.chain = null;

    const notation = formatNotation(origPiece, legal, captured, promoType, huffedCount);
    s.history.push({ side: origPiece.side, text: notation });

    // Schach verliert, sobald der König geschlagen wird
    if (captured && captured.side === CHESS && captured.type === 'k') {
      s.winner = CHECKERS;
      s.reason = 'Der Schach-König wurde geschlagen.';
      return s;
    }

    // Mehrfachsprung: Checkers muss weiterspringen (nicht nach Umwandlung in eine Dame)
    if (origPiece.side === CHECKERS && legal.cap && !promoted &&
        jumpsFrom(s, legal.to.x, legal.to.y).length) {
      s.chain = { x: legal.to.x, y: legal.to.y };
      return s;
    }

    // Checkers-Ring-Regel: 10 Züge hintereinander komplett im äußersten Ring -> Schach gewinnt
    if (origPiece.side === CHECKERS) {
      if (allCheckersOnRing(s)) {
        s.ringTurns = (s.ringTurns || 0) + 1;
        if (s.ringTurns >= 10) {
          s.winner = CHESS;
          s.reason = 'Checkers war 10 Züge hintereinander nur im äußersten Ring.';
          return s;
        }
      } else {
        s.ringTurns = 0;
      }
    }

    s.turn = origPiece.side === CHESS ? CHECKERS : CHESS;

    if (countPieces(s, CHECKERS) === 0) {
      s.winner = CHESS;
      s.reason = 'Checkers hat keine Figuren mehr.';
    } else if (getMoves(s).length === 0) {
      if (s.turn === CHECKERS) {
        s.winner = CHESS;
        s.reason = 'Checkers kann keinen Zug mehr machen.';
      } else {
        s.winner = 'draw';
        s.reason = 'Schach kann keinen Zug mehr machen – Unentschieden.';
      }
    }
    return s;
  }

  const Engine = {
    SIZE, CHESS, CHECKERS, CHECKERS_START, PROMO_TYPES,
    inBoard, inInner, isRing, isDark,
    newGame, getMoves, getChessForcedSquares, applyMove, countPieces
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else global.CvCEngine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
