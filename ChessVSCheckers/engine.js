/* Chess vs Checkers – Spiellogik (ohne Oberfläche, ohne Netzwerk)
 *
 * Koordinaten: x = Spalte 0..9, y = Zeile 0..9 (y=0 ist oben).
 * Das innere 8x8-Schachbrett liegt auf x,y = 1..8, der äußere Ring auf x/y = 0 oder 9.
 * Schach (weiß) startet unten und zieht nach oben (y wird kleiner).
 * Checkers (rot) startet auf dem Ring und zieht nach unten (y wird größer).
 */
(function (global) {
  'use strict';

  const SIZE = 10;
  const CHESS = 'chess';
  const CHECKERS = 'checkers';

  // Normale Dame-Aufstellung: 12 Steine auf den dunklen Feldern
  // in den oberen drei Reihen des inneren 8x8-Schachbretts.
  const CHECKERS_START = [];
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 8; x++) {
      if ((x + y) % 2 === 1) CHECKERS_START.push([x, y]);
    }
  }

  const inBoard = (x, y) => x >= 0 && x < SIZE && y >= 0 && y < SIZE;
  const inInner = (x, y) => x >= 1 && x <= 8 && y >= 1 && y <= 8;
  const isRing = (x, y) => inBoard(x, y) && !inInner(x, y);
  const isDark = (x, y) => (x + y) % 2 === 1;

  function newGame() {
    const board = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
    const back = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];
    for (let i = 0; i < 8; i++) {
      board[8][i + 1] = { side: CHESS, type: back[i] };
      board[7][i + 1] = { side: CHESS, type: 'p' };
    }
    CHECKERS_START.forEach(([x, y]) => {
      board[y][x] = { side: CHECKERS, type: 'man' };
    });
    return { board, turn: CHESS, chain: null, winner: null, reason: '', last: null };
  }

  function clone(state) {
    return {
      board: state.board.map(row => row.map(p => (p ? { side: p.side, type: p.type } : null))),
      turn: state.turn,
      chain: state.chain ? { x: state.chain.x, y: state.chain.y } : null,
      winner: state.winner,
      reason: state.reason,
      last: state.last
    };
  }

  /* ---------- Schach-Züge (ohne Schach/Matt, ohne Rochade, ohne en passant) ---------- */
  const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
  const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];

  function chessMovesFrom(state, x, y) {
    const b = state.board;
    const p = b[y][x];
    const res = [];
    const emptyAt = (tx, ty) => inInner(tx, ty) && !b[ty][tx];
    const enemyAt = (tx, ty) => inInner(tx, ty) && b[ty][tx] && b[ty][tx].side !== CHESS;
    const add = (tx, ty) => res.push({ from: { x, y }, to: { x: tx, y: ty } });

    const slide = dirs => dirs.forEach(([dx, dy]) => {
      let tx = x + dx, ty = y + dy;
      while (inInner(tx, ty)) {
        if (!b[ty][tx]) add(tx, ty);
        else { if (b[ty][tx].side !== CHESS) add(tx, ty); break; }
        tx += dx; ty += dy;
      }
    });
    const step = dirs => dirs.forEach(([dx, dy]) => {
      const tx = x + dx, ty = y + dy;
      if (emptyAt(tx, ty) || enemyAt(tx, ty)) add(tx, ty);
    });

    switch (p.type) {
      case 'p':
        if (emptyAt(x, y - 1)) {
          add(x, y - 1);
          if (y === 7 && emptyAt(x, y - 2)) add(x, y - 2);
        }
        [-1, 1].forEach(dx => { if (enemyAt(x + dx, y - 1)) add(x + dx, y - 1); });
        break;
      case 'n': step(KNIGHT); break;
      case 'k': step(DIAG.concat(ORTHO)); break;
      case 'b': slide(DIAG); break;
      case 'r': slide(ORTHO); break;
      case 'q': slide(DIAG.concat(ORTHO)); break;
    }
    return res;
  }

  /* ---------- Checkers-Züge (amerikanisch: Männer vorwärts, Damen 1 Feld, Schlagzwang) ---------- */
  function checkerDirs(p) {
    return p.type === 'king' ? DIAG : [[-1, 1], [1, 1]];
  }

  function jumpsFrom(state, x, y) {
    const b = state.board;
    const p = b[y][x];
    const res = [];
    checkerDirs(p).forEach(([dx, dy]) => {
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
    checkerDirs(p).forEach(([dx, dy]) => {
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

  function countPieces(state, side) {
    let n = 0;
    state.board.forEach(row => row.forEach(p => { if (p && p.side === side) n++; }));
    return n;
  }

  /* ---------- Zug ausführen. Gibt neuen Zustand zurück oder null, wenn der Zug nicht erlaubt ist ---------- */
  function applyMove(state, move) {
    if (!move || !move.from || !move.to) return null;
    const legal = getMoves(state).find(m =>
      m.from.x === move.from.x && m.from.y === move.from.y &&
      m.to.x === move.to.x && m.to.y === move.to.y);
    if (!legal) return null;

    const s = clone(state);
    const b = s.board;
    const piece = b[legal.from.y][legal.from.x];
    let captured = b[legal.to.y][legal.to.x]; // Schach-Schlag: Zielfeld belegt
    if (legal.cap) {                           // Checkers-Sprung
      captured = b[legal.cap.y][legal.cap.x];
      b[legal.cap.y][legal.cap.x] = null;
    }
    b[legal.from.y][legal.from.x] = null;
    b[legal.to.y][legal.to.x] = piece;

    let promoted = false;
    if (piece.side === CHESS && piece.type === 'p' && legal.to.y === 1) { piece.type = 'q'; promoted = true; }
    if (piece.side === CHECKERS && piece.type === 'man' && legal.to.y === 9) { piece.type = 'king'; promoted = true; }

    s.last = { from: legal.from, to: legal.to, cap: legal.cap || null };
    s.chain = null;

    // Schach verliert, sobald der König geschlagen wird
    if (captured && captured.side === CHESS && captured.type === 'k') {
      s.winner = CHECKERS;
      s.reason = 'Der Schach-König wurde geschlagen.';
      return s;
    }

    // Mehrfachsprung: Checkers muss weiterspringen (nicht nach Umwandlung in eine Dame)
    if (piece.side === CHECKERS && legal.cap && !promoted &&
        jumpsFrom(s, legal.to.x, legal.to.y).length) {
      s.chain = { x: legal.to.x, y: legal.to.y };
      return s;
    }

    s.turn = piece.side === CHESS ? CHECKERS : CHESS;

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
    SIZE, CHESS, CHECKERS, CHECKERS_START,
    inBoard, inInner, isRing, isDark,
    newGame, getMoves, applyMove, countPieces
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else global.CvCEngine = Engine;
})(typeof window !== 'undefined' ? window : globalThis);
