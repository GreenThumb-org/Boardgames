/* Ultimate Tic Tac Toe – Spiellogik (ohne Oberfläche, ohne Netzwerk)
 *
 * Das Spielfeld besteht aus 9 kleinen Feldern (3x3), jedes mit 9 Zellen.
 * Eine Zelle wird über einen Index 0..80 angesprochen: index = feld * 9 + zelle
 * (feld und zelle zählen jeweils zeilenweise von 0 bis 8, oben links beginnend).
 *
 * Regeln:
 *  - X beginnt und darf in jedem Feld starten.
 *  - Die gewählte Zelle (0..8) bestimmt das Feld, in dem der Gegner als Nächstes spielen muss.
 *  - Ist dieses Feld schon entschieden (gewonnen oder voll), darf der Gegner frei in jedem offenen Feld spielen.
 *  - Wer drei Zellen in einer Reihe hat, gewinnt das kleine Feld.
 *  - Wer drei kleine Felder in einer Reihe gewinnt, gewinnt das Spiel.
 *  - Sind alle Felder entschieden und niemand hat eine Reihe, ist es unentschieden.
 */
(function (global) {
  'use strict';

  const X = 'X';
  const O = 'O';
  const DRAW = 'D'; // Marker für ein volles Feld ohne Sieger

  const LINES = [
    [0, 1, 2], [3, 4, 5], [6, 7, 8],
    [0, 3, 6], [1, 4, 7], [2, 5, 8],
    [0, 4, 8], [2, 4, 6]
  ];

  function lineWinner(cells) {
    for (const [a, b, c] of LINES) {
      if ((cells[a] === X || cells[a] === O) && cells[a] === cells[b] && cells[a] === cells[c]) return cells[a];
    }
    return null;
  }

  function newGame() {
    return {
      cells: Array(81).fill(null),   // 'X' | 'O' | null
      boards: Array(9).fill(null),   // 'X' | 'O' | 'D' | null
      turn: X,
      next: null,                    // erzwungenes Feld (0..8) oder null = freie Wahl
      winner: null,                  // 'X' | 'O' | 'draw' | null
      reason: '',
      last: null                     // Index des letzten Zuges
    };
  }

  function clone(state) {
    return {
      cells: state.cells.slice(),
      boards: state.boards.slice(),
      turn: state.turn,
      next: state.next,
      winner: state.winner,
      reason: state.reason,
      last: state.last
    };
  }

  /* Alle erlaubten Zellen-Indizes für den Spieler, der am Zug ist */
  function getMoves(state) {
    if (state.winner) return [];
    const moves = [];
    const open = b => state.boards[b] === null;
    const boardsToUse = (state.next !== null && open(state.next))
      ? [state.next]
      : [0, 1, 2, 3, 4, 5, 6, 7, 8].filter(open);
    for (const b of boardsToUse) {
      for (let c = 0; c < 9; c++) {
        if (state.cells[b * 9 + c] === null) moves.push(b * 9 + c);
      }
    }
    return moves;
  }

  /* Führt einen Zug aus. Gibt den neuen Zustand zurück oder null, wenn der Zug ungültig ist. */
  function applyMove(state, index) {
    if (!Number.isInteger(index) || index < 0 || index > 80) return null;
    if (!getMoves(state).includes(index)) return null;

    const s = clone(state);
    const b = Math.floor(index / 9);
    const c = index % 9;
    const me = s.turn;

    s.cells[index] = me;
    s.last = index;

    // Kleines Feld auswerten
    const sub = s.cells.slice(b * 9, b * 9 + 9);
    const subWinner = lineWinner(sub);
    if (subWinner) s.boards[b] = subWinner;
    else if (sub.every(v => v !== null)) s.boards[b] = DRAW;

    // Gesamtspiel auswerten
    const bigWinner = lineWinner(s.boards);
    if (bigWinner) {
      s.winner = bigWinner;
      s.reason = 'Drei Felder in einer Reihe.';
      s.next = null;
      return s;
    }
    if (s.boards.every(v => v !== null)) {
      s.winner = 'draw';
      s.reason = 'Alle Felder sind entschieden, keiner hat eine Reihe.';
      s.next = null;
      return s;
    }

    // Nächstes Feld bestimmen: die Zelle zeigt auf das Feld des Gegners
    s.next = s.boards[c] === null ? c : null;
    s.turn = me === X ? O : X;
    return s;
  }

  function countBoards(state, side) {
    return state.boards.filter(v => v === side).length;
  }

  global.UTTTEngine = { X, O, DRAW, LINES, newGame, getMoves, applyMove, countBoards, lineWinner };
  if (typeof module !== 'undefined' && module.exports) module.exports = global.UTTTEngine;
})(typeof window !== 'undefined' ? window : globalThis);
