/* Schiffe versenken – Spiellogik
 *
 * 10x10 Felder, Index = zeile*10 + spalte. Flotte: 5, 4, 3, 3, 2.
 * Die Aufstellung bleibt beim jeweiligen Spieler: Der Schütze schickt nur das Zielfeld,
 * der Verteidiger antwortet mit Wasser / Treffer / versenkt.
 *
 * shots[s] = 100 Zeichen für die Schüsse AUF das Feld von Spieler s: '.' 'm' (Wasser) 'h' (Treffer) 's' (versenkt)
 * fleet    = [{ cells: [...] }, ...] in der Reihenfolge von SHIPS
 */
(function (global) {
  'use strict';

  const SIZE = 10;
  const SHIPS = [
    { name: 'Flugzeugträger', len: 5 },
    { name: 'Schlachtschiff', len: 4 },
    { name: 'Kreuzer', len: 3 },
    { name: 'U-Boot', len: 3 },
    { name: 'Zerstörer', len: 2 }
  ];

  // Zellen eines Schiffs ab (row, col); null, wenn es aus dem Feld ragt
  function shipCells(row, col, len, vertical) {
    if (row < 0 || col < 0 || (vertical ? row + len : row + 1) > SIZE || (vertical ? col + 1 : col + len) > SIZE) return null;
    const cells = [];
    for (let k = 0; k < len; k++) cells.push((row + (vertical ? k : 0)) * SIZE + col + (vertical ? 0 : k));
    return cells;
  }

  const fits = (fleet, cells, skip) =>
    !!cells && !fleet.some((ship, i) => i !== skip && ship && ship.cells.some(c => cells.includes(c)));

  function randomFleet(rng) {
    const random = rng || Math.random;
    const fleet = [];
    SHIPS.forEach((ship, i) => {
      let cells = null;
      while (!fits(fleet, cells)) {
        cells = shipCells(Math.floor(random() * SIZE), Math.floor(random() * SIZE), ship.len, random() < .5);
      }
      fleet[i] = { cells };
    });
    return fleet;
  }

  function newGame() {
    return {
      phase: 'setup',            // 'setup' | 'play' | 'over'
      ready: [false, false],
      turn: Math.random() < .5 ? 0 : 1,
      shots: ['.'.repeat(100), '.'.repeat(100)],
      sunk: [0, 0],              // versenkte Schiffe je Verteidiger
      pending: null,             // { by, cell } – wartet auf die Antwort des Verteidigers
      last: null,                // { by, cell, res }
      winner: null,
      aborted: false,
      reveal: [null, null]       // Aufstellungen nach Spielende
    };
  }

  const setChars = (str, cells, ch) => {
    const a = str.split('');
    cells.forEach(c => (a[c] = ch));
    return a.join('');
  };
  const isCell = c => Number.isInteger(c) && c >= 0 && c < 100;

  function apply(state, seat, action) {
    if (seat !== 0 && seat !== 1) return null;
    const s = Object.assign({}, state, {
      ready: state.ready.slice(), shots: state.shots.slice(), sunk: state.sunk.slice(), reveal: state.reveal.slice()
    });

    if (action.t === 'ready') {
      if (s.phase !== 'setup' || s.ready[seat]) return null;
      s.ready[seat] = true;
      if (s.ready[0] && s.ready[1]) s.phase = 'play';
      return s;
    }

    if (action.t === 'shot') {
      if (s.phase !== 'play' || s.pending || s.turn !== seat) return null;
      if (!isCell(action.cell) || s.shots[1 - seat][action.cell] !== '.') return null;
      s.pending = { by: seat, cell: action.cell };
      return s;
    }

    if (action.t === 'answer') {
      const p = s.pending;
      if (s.phase !== 'play' || !p || p.by === seat || action.cell !== p.cell) return null;
      if (!['m', 'h', 's'].includes(action.res)) return null;
      let cells = [p.cell];
      if (action.res === 's') {
        const sunk = action.sunk;
        if (!Array.isArray(sunk) || sunk.length < 2 || sunk.length > 5 || !sunk.includes(p.cell)) return null;
        if (!sunk.every(c => isCell(c) && (c === p.cell || s.shots[seat][c] === 'h'))) return null;
        cells = sunk;
        s.sunk[seat]++;
      }
      s.shots[seat] = setChars(s.shots[seat], cells, action.res);
      s.last = { by: p.by, cell: p.cell, res: action.res };
      s.pending = null;
      if (s.sunk[seat] === SHIPS.length) { s.phase = 'over'; s.winner = p.by; }
      else if (action.res === 'm') s.turn = seat; // nach einem Treffer darf man nochmal
      return s;
    }

    if (action.t === 'reveal') {
      if (s.phase !== 'over' || s.reveal[seat] || !Array.isArray(action.fleet) || action.fleet.length !== SHIPS.length) return null;
      if (!action.fleet.every(c => Array.isArray(c) && c.length <= 5 && c.every(isCell))) return null;
      s.reveal[seat] = action.fleet;
      return s;
    }
    return null;
  }

  // Antwort des Verteidigers aus seiner geheimen Flotte berechnen
  function answerFor(fleet, shotsOnMe, cell) {
    const ship = fleet.find(sh => sh.cells.includes(cell));
    if (!ship) return { t: 'answer', cell, res: 'm' };
    const done = ship.cells.every(c => c === cell || shotsOnMe[c] === 'h');
    return done ? { t: 'answer', cell, res: 's', sunk: ship.cells } : { t: 'answer', cell, res: 'h' };
  }

  function drop(state) {
    if (state.phase === 'over') return state;
    return Object.assign({}, state, { phase: 'over', aborted: true, pending: null });
  }

  const api = { SIZE, SHIPS, shipCells, fits, randomFleet, newGame, apply, answerFor, drop };
  global.BattleshipEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
