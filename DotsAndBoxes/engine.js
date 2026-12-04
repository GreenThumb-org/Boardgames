/* Käsekästchen (Dots and Boxes) – Spiellogik
 *
 * size = Anzahl Kästchen pro Seite. Striche werden durchnummeriert:
 *   waagrecht: 0 .. (size+1)*size-1            Index = zeile*size + spalte
 *   senkrecht: danach                          Index = H + zeile*(size+1) + spalte
 * lines und boxes sind Strings: '.' = frei, sonst die Nummer des Spielers.
 */
(function (global) {
  'use strict';

  const hCount = n => (n + 1) * n;
  const lineCount = n => 2 * n * (n + 1);

  function boxLines(n, b) {
    const r = Math.floor(b / n), c = b % n, H = hCount(n);
    return [r * n + c, (r + 1) * n + c, H + r * (n + 1) + c, H + r * (n + 1) + c + 1];
  }

  function newGame(options, seats) {
    const size = [3, 5, 7].includes(options.size) ? options.size : 5;
    return {
      size,
      lines: '.'.repeat(lineCount(size)),
      boxes: '.'.repeat(size * size),
      active: seats.slice(),
      turn: seats[0],
      last: null,
      over: false
    };
  }

  const setChar = (s, i, ch) => s.slice(0, i) + ch + s.slice(i + 1);

  function nextTurn(s, from) {
    for (let k = 1; k <= 4; k++) {
      const seat = (from + k) % 4;
      if (s.active.includes(seat)) return seat;
    }
    return from;
  }

  function apply(state, seat, action) {
    if (state.over || seat !== state.turn || action.t !== 'line') return null;
    const i = action.i;
    if (!Number.isInteger(i) || i < 0 || i >= state.lines.length || state.lines[i] !== '.') return null;
    const s = Object.assign({}, state, { lines: setChar(state.lines, i, String(seat)), last: i });
    let closed = 0;
    for (let b = 0; b < s.size * s.size; b++) {
      if (s.boxes[b] === '.' && boxLines(s.size, b).every(l => s.lines[l] !== '.')) {
        s.boxes = setChar(s.boxes, b, String(seat));
        closed++;
      }
    }
    if (!s.boxes.includes('.')) s.over = true;
    else if (!closed) s.turn = nextTurn(s, seat); // wer ein Kästchen schließt, bleibt dran
    return s;
  }

  function drop(state, seat) {
    const s = Object.assign({}, state, { active: state.active.filter(x => x !== seat) });
    if (s.active.length < 2) s.over = true;
    else if (s.turn === seat) s.turn = nextTurn(s, seat);
    return s;
  }

  const score = (state, seat) => state.boxes.split(String(seat)).length - 1;

  const api = { newGame, apply, drop, score, boxLines, hCount, lineCount };
  global.DotsEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
