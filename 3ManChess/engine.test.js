/* Universelle Unit-Tests für ThreeManChessEngine (Node.js & Browser) */
(function (global) {
  'use strict';

  if (typeof global.ThreeManChessEngine === 'undefined' && typeof require === 'function') {
    require('./engine.js');
  }

  const E = global.ThreeManChessEngine;

  function assertEqual(actual, expected, msg) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b) {
      throw new Error(`${msg || 'Assertion failed'}: expected ${b}, got ${a}`);
    }
  }

  function assertOk(cond, msg) {
    if (!cond) throw new Error(msg || 'Assertion failed');
  }

  function targetsOf(state, coord) {
    const id = E.parseCoord(coord);
    return E.getLegalMovesForSquare(state, id)
      .map(m => E.coordLabel(m.to))
      .sort();
  }

  function emptyState(turn) {
    const s = E.newGame();
    s.board.fill(null);
    s.turn = turn || 0;
    s.board[E.parseCoord('A8')] = { owner: 0, type: 'k', moved: true };
    s.board[E.parseCoord('L12')] = { owner: 1, type: 'k', moved: true };
    s.board[E.parseCoord('H1')] = { owner: 2, type: 'k', moved: true };
    return s;
  }

  function runAllEngineTests() {
    // 1. 96 eindeutige Koordinaten & Feldfarben wie im Referenzbild
    assertEqual(E.NUM_CELLS, 96, 'NUM_CELLS');
    assertEqual(Object.keys(E.COORD_TO_ID).length, 96, 'unique coords');
    assertEqual(E.CELLS[E.parseCoord('L8')].isLight, false, 'L8 dark');
    assertEqual(E.CELLS[E.parseCoord('I8')].isLight, true, 'I8 light');
    assertEqual(E.CELLS[E.parseCoord('D8')].isLight, false, 'D8 dark');
    assertEqual(E.CELLS[E.parseCoord('A8')].isLight, true, 'A8 light');
    assertEqual(E.CELLS[E.parseCoord('H12')].isLight, false, 'H12 dark');
    assertEqual(E.CELLS[E.parseCoord('E12')].isLight, true, 'E12 light');
    assertEqual(E.CELLS[E.parseCoord('I12')].isLight, false, 'I12 dark');
    assertEqual(E.CELLS[E.parseCoord('L12')].isLight, true, 'L12 light');
    assertEqual(E.CELLS[E.parseCoord('A1')].isLight, false, 'A1 dark');
    assertEqual(E.CELLS[E.parseCoord('D1')].isLight, true, 'D1 light');
    assertEqual(E.CELLS[E.parseCoord('E1')].isLight, false, 'E1 dark');
    assertEqual(E.CELLS[E.parseCoord('H1')].isLight, true, 'H1 light');

    // 2. Exakte Partie aus dem Referenz-Screenshot nachspielen
    {
      let s = E.newGame();
      const seq = [
        ['I7', 'I5'],
        ['J11', 'J9'],
        ['F2', 'F4'],
        ['I5', 'J9'],
        ['F11', 'F10'],
        ['D2', 'D4']
      ];
      for (const [from, to] of seq) {
        const res = E.applyMove(s, { from, to });
        assertOk(res.ok, `Expected move ${from}->${to} to be legal`);
        s = res.state;
      }
      assertEqual(s.turn, 0, 'White turn');
      assertEqual(targetsOf(s, 'J8'), ['A3', 'B4', 'C5', 'D6', 'I7'], 'J8 bishop targets match screenshot');
      assertEqual(targetsOf(s, 'J9'), ['J10'], 'White pawn on J9 advances toward J10');
    }

    // 3. Turm orthogonal über Sektorgrenzen (8 Felder pro Linie/Reihe)
    {
      const s = emptyState(0);
      s.board[E.parseCoord('I5')] = { owner: 0, type: 'r', moved: true };
      assertEqual(
        targetsOf(s, 'I5'),
        ['A5', 'B5', 'C5', 'D5', 'I10', 'I11', 'I12', 'I6', 'I7', 'I8', 'I9', 'J5', 'K5', 'L5'],
        'Rook on I5'
      );
    }

    // 4. Läufer-Verzweigung durch den Mittelpunkt O
    {
      const s = emptyState(0);
      s.board[E.parseCoord('J6')] = { owner: 0, type: 'b', moved: true };
      const bMoves = targetsOf(s, 'J6');
      for (const expected of ['I5', 'E9', 'F10', 'G11', 'H12', 'D4', 'C3', 'B2', 'A1', 'K7', 'L8', 'I7', 'D8', 'K5', 'L9']) {
        assertOk(bMoves.includes(expected), `Expected bishop on J6 to reach ${expected}, got ${bMoves.join(',')}`);
      }
      for (const c of bMoves) {
        assertEqual(E.CELLS[E.parseCoord(c)].isLight, false, `Bishop color complex preserved on ${c}`);
      }
    }

    // 5. Springer auf Zentrumsfeld I5 erreicht exakt 10 Felder + strikte Symmetrie & Farbwechsel überall
    {
      const s = emptyState(0);
      s.board[E.parseCoord('I5')] = { owner: 0, type: 'n', moved: true };
      const nMoves = targetsOf(s, 'I5');
      assertEqual(nMoves.length, 10, 'Knight on I5 reaches 10 squares');
      assertEqual(nMoves, ['C4', 'C6', 'D3', 'D7', 'E10', 'F9', 'J10', 'J7', 'K6', 'K9'], 'Knight I5 targets');

      for (let a = 0; a < E.NUM_CELLS; a++) {
        const st = emptyState(0);
        st.board.fill(null);
        st.board[a === 0 ? 95 : 0] = { owner: 0, type: 'k', moved: true };
        st.board[a] = { owner: 0, type: 'n', moved: true };
        const ms = E.getLegalMovesForSquare(st, a).map(m => m.to);
        for (const b of ms) {
          assertOk(E.CELLS[a].isLight !== E.CELLS[b].isLight, `Knight parity ${E.coordLabel(a)}->${E.coordLabel(b)}`);
          assertOk(E.getKnightElbow(b, a) !== -1, `Knight symmetry ${E.coordLabel(a)}->${E.coordLabel(b)}`);
        }
      }
    }

    // 6. Bauern 3-Wege-Schlag am Zentrum & Umwandlung in beiden Gegnersektoren
    {
      const s = emptyState(0);
      s.board[E.parseCoord('I5')] = { owner: 0, type: 'p', moved: true };
      s.board[E.parseCoord('J9')] = { owner: 1, type: 'p', moved: true };
      s.board[E.parseCoord('E9')] = { owner: 1, type: 'n', moved: true };
      s.board[E.parseCoord('D4')] = { owner: 2, type: 'p', moved: true };
      assertEqual(targetsOf(s, 'I5'), ['D4', 'E9', 'I9', 'J9'], '3-way center pawn capture');

      const r1 = E.applyMove(s, { from: 'I5', to: 'D4' });
      assertOk(r1.ok, 'I5xD4');
      const st = r1.state;
      st.turn = 0;
      assertEqual(targetsOf(st, 'D4'), ['D3'], 'Pawn continues D4->D3');

      st.board[E.parseCoord('D4')] = null;
      st.board[E.parseCoord('D2')] = { owner: 0, type: 'p', moved: true };
      assertEqual(E.applyMove(st, { from: 'D2', to: 'D1' }).ok, false, 'Requires promo');
      const withPromo = E.applyMove(st, { from: 'D2', to: 'D1', promo: 'q' });
      assertOk(withPromo.ok, 'Promotes on D1');
      assertEqual(withPromo.state.board[E.parseCoord('D1')].type, 'q', 'Promoted to Queen');
    }

    // 7. Kurze & lange Rochade für alle 3 Spieler
    {
      for (let owner = 0; owner < 3; owner++) {
        const s = E.newGame();
        const row = E.BACK_RANKS[owner];
        for (const idx of [1, 2, 3, 5, 6]) s.board[row[idx]] = null;
        s.turn = owner;
        const kingMoves = E.getLegalMovesForSquare(s, row[4]);
        assertOk(kingMoves.some(m => m.castle === 'kingside'), `Kingside castle owner ${owner}`);
        assertOk(kingMoves.some(m => m.castle === 'queenside'), `Queenside castle owner ${owner}`);
        const resK = E.applyMove(s, { from: row[4], to: row[6] });
        assertOk(resK.ok, '0-0 ok');
        assertEqual(resK.notation, '0-0', '0-0 notation');
      }
    }

    // 8. En Passant über 3-Spieler-Zugfolge hinweg
    {
      const s = emptyState(0);
      s.board[E.parseCoord('D7')] = { owner: 0, type: 'p', moved: false };
      s.board[E.parseCoord('C5')] = { owner: 2, type: 'p', moved: true };
      s.board[E.parseCoord('H11')] = { owner: 1, type: 'p', moved: false };

      const r1 = E.applyMove(s, { from: 'D7', to: 'D5' });
      assertOk(r1.ok, 'D7-D5');
      const r2 = E.applyMove(r1.state, { from: 'H11', to: 'H10' });
      assertOk(r2.ok, 'H11-H10');
      assertOk(targetsOf(r2.state, 'C5').includes('D6'), 'Red can capture en passant on D6');
      const r3 = E.applyMove(r2.state, { from: 'C5', to: 'D6' });
      assertOk(r3.ok, 'C5xD6 e.p.');
      assertEqual(r3.state.board[E.parseCoord('D5')], null, 'D5 pawn captured e.p.');
    }

    return 'ALL 8 TEST SUITES PASSED';
  }

  global.runThreeManChessTests = runAllEngineTests;

  if (typeof module !== 'undefined' && module.exports) {
    console.log(runAllEngineTests());
  }
})(typeof window !== 'undefined' ? window : globalThis);
