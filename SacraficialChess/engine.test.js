/* Unit-Tests für SacraficialChess/engine.js */
'use strict';

const assert = require('assert');
const E = require('./engine.js');

function emptyBoardState(turn = E.WHITE) {
  const s = E.newGame();
  for (let r = 0; r < E.ROWS; r++) {
    for (let c = 0; c < E.COLS; c++) s.board[r][c] = null;
  }
  // P-Figuren und beide Könige setzen
  s.board[7][4] = { side: E.WHITE, type: 'P' }; // M1
  s.board[0][4] = { side: E.BLACK, type: 'P' }; // M8
  s.board[7][0] = { side: E.WHITE, type: 'k' }; // a1
  s.board[0][8] = { side: E.BLACK, type: 'k' }; // h8
  s.castling = { wK: false, bK: false };
  s.turn = turn;
  return s;
}

// 1. Startaufstellung 9x8
{
  const g = E.newGame();
  assert.strictEqual(g.board.length, 8);
  assert.strictEqual(g.board[0].length, 9);
  assert.deepStrictEqual(g.board[7][4], { side: 'w', type: 'P' });
  assert.deepStrictEqual(g.board[0][4], { side: 'b', type: 'P' });
  assert.strictEqual(g.board[6][4], null); // M2 frei
  assert.strictEqual(g.board[1][4], null); // M7 frei
  assert.deepStrictEqual(g.board[7][5], { side: 'w', type: 'k' }); // e1
  assert.deepStrictEqual(g.board[0][5], { side: 'b', type: 'k' }); // e8
}

// 2. Läufer-Spiegelung: C1 -> D2 -> E2 in einem Zug UND ab D2 direkt nach E2
{
  const s = emptyBoardState('w');
  s.board[7][2] = { side: 'w', type: 'b' }; // C1 (r=7, c=2)
  const moves = E.movesForSquare(s, 7, 2);
  const toD2 = moves.find(m => m.to[0] === 6 && m.to[1] === 3);
  const toE2 = moves.find(m => m.to[0] === 6 && m.to[1] === 5);
  const toM3 = moves.find(m => m.to[0] === 5 && m.to[1] === 4);
  const toF3 = moves.find(m => m.to[0] === 5 && m.to[1] === 6);
  assert(toD2, 'C1->D2 muss möglich sein');
  assert(toE2 && toE2.mirrored, 'C1->D2->E2 Spiegelung in einem Zug muss möglich sein');
  assert(!toM3, 'Läufer darf nicht auf leerem M3 landen');
  assert(!toF3, 'Zug muss nach Spiegelung auf E2 enden');

  // Nach Zug auf E2 wechselt der Läufer die Feldfarbe und zieht auf E2-Diagonalen (z. B. F3, G4, H5, F1)
  let s2 = E.applyMove(s, { from: [7, 2], to: [6, 5] });
  assert(s2);
  s2.turn = 'w';
  const e2Moves = E.movesForSquare(s2, 6, 5);
  assert(e2Moves.some(m => m.to[0] === 5 && m.to[1] === 6), 'Von E2 nach F3');
  assert(e2Moves.some(m => m.to[0] === 6 && m.to[1] === 3), 'Von E2 direkt zurück nach D2');
}

// 3. P-Figur schlägt jede Figur (auch eigene!) und gibt P-Besitzer +1 Token
{
  let s = emptyBoardState('w');
  s.board[7][3] = { side: 'w', type: 'q' }; // d1
  s = E.applyMove(s, { from: [7, 3], to: [7, 4] }); // Dame fährt in eigenes P auf M1
  assert(s);
  assert.strictEqual(s.board[7][3], null);
  assert.strictEqual(s.board[7][4].type, 'P');
  assert.strictEqual(s.tokens.w, 1, 'Weiß erhält 1 Token für Opferung in eigenes P');
}

// 4. Temporäre Dame: Lebensdauer exakt 4 Halbzüge (0 -> 1 -> 2 -> 3 -> 4 = zerstört) & darf P nicht betreten
{
  let s = emptyBoardState('w');
  s.tokens.w = 1;
  // Weiß löst Token ein (Erhalten: 0)
  s = E.applyMove(s, { kind: 'token', choice: 'tq' });
  assert(s);
  assert.strictEqual(s.tokens.w, 0);
  assert.strictEqual(s.board[6][4].type, 'tq');
  assert.strictEqual(s.board[6][4].turnsLeft, 4);

  // GegnerZug: 1
  s = E.applyMove(s, { from: [0, 8], to: [0, 7] });
  assert.strictEqual(s.board[6][4].turnsLeft, 3);

  // EigenerZug: 2 (Prüfe: Temp-Dame darf M1/M8 nicht betreten)
  const tqMoves = E.movesForSquare(s, 6, 4);
  assert(!tqMoves.some(m => m.to[0] === 7 && m.to[1] === 4), 'Temp-Dame darf eigenes P nicht betreten');
  assert(!tqMoves.some(m => m.to[0] === 0 && m.to[1] === 4), 'Temp-Dame darf gegnerisches P nicht betreten');
  s = E.applyMove(s, { from: [6, 4], to: [4, 4] }); // M2 -> M4
  assert.strictEqual(s.board[4][4].turnsLeft, 2);

  // GegnerZug: 3
  s = E.applyMove(s, { from: [0, 7], to: [0, 8] });
  assert.strictEqual(s.board[4][4].turnsLeft, 1);

  // EigenerZug: 4 -> nach diesem Zug sofort zerstört!
  s = E.applyMove(s, { from: [4, 4], to: [4, 3] }); // M4 -> d4
  assert.strictEqual(s.board[4][3], null, 'Temp-Dame muss direkt nach Zug 4 zerstört sein');
}

// 5. Token-Blockade, wenn eigener König vor P steht; Schlagen anderer Figuren auf M2
{
  let s = emptyBoardState('w');
  s.tokens.w = 1;
  s.board[7][0] = null;
  s.board[6][4] = { side: 'w', type: 'k' }; // Eigener König auf M2
  assert.strictEqual(E.canRedeemToken(s, 'w'), false, 'Token-Einlösen blockiert wenn eigener König auf M2 steht');

  // Steht dort stattdessen eine andere Figur, wird sie geschlagen
  s.board[7][0] = { side: 'w', type: 'k' };
  s.board[6][4] = { side: 'b', type: 'r' };
  assert.strictEqual(E.canRedeemToken(s, 'w'), true);
  s = E.applyMove(s, { kind: 'token', choice: 'pil' });
  assert.strictEqual(s.board[6][4].type, 'pil');
}

// 6. Pillar Auto-Move zu Zugbeginn + Abprall-Physik (3 Abpraller, 4. Kontakt löst auf) + Temp-Dame als Wand
{
  let s = emptyBoardState('w');
  s.tokens.w = 1;
  s = E.applyMove(s, { kind: 'token', choice: 'pil' }); // Spawnt auf M2 (r=6, c=4)
  assert.strictEqual(s.board[6][4].type, 'pil');

  // Schwarz zieht -> zu Beginn des nächsten Weiß-Zuges rückt Pillar automatisch von M2 (6,4) nach M3 (5,4) vor!
  s = E.applyMove(s, { from: [0, 8], to: [1, 8] }); // Schwarz König h8 -> h7
  assert.strictEqual(s.board[6][4], null);
  assert.strictEqual(s.board[5][4].type, 'pil', 'Pillar muss automatisch auf M3 vorgerückt sein');

  // Flug-Vorschau M3 (5,4) diagonal rechts-oben (-1, +1):
  // M3 -> e4(4,5) -> f5(3,6) -> g6(2,7) -> h7(1,8 = Schwarzer König!) -> Sofortiger Sieg für Weiß!
  s = E.applyMove(s, { kind: 'launch', from: [5, 4], to: [4, 5], dir: [-1, 1] });
  assert(s);
  assert.strictEqual(s.winner, 'w', 'Pillar trifft schwarzen König auf h7 und gewinnt sofort');

  // Voller 4-Wand-Flug ohne König im Weg:
  const sB = emptyBoardState('w');
  sB.board[0][8] = null;
  sB.board[0][0] = { side: 'b', type: 'k' }; // Schwarzer König sicher auf a8
  sB.board[5][4] = { side: 'w', type: 'pil' }; // Pillar auf M3
  sB.board[3][6] = { side: 'b', type: 'r' };   // Schwarzer Turm auf f5 (wird unterwegs überrollt)
  const afterFlight = E.applyMove(sB, { kind: 'launch', from: [5, 4], to: [4, 5], dir: [-1, 1] });
  assert(afterFlight);
  assert.strictEqual(afterFlight.board[3][6], null, 'Turm auf f5 wurde vom Pillar geschlagen');
  assert.strictEqual(afterFlight.lastMove.flight.wallContacts, 4, 'Exakt beim 4. Wandkontakt aufgelöst');
  assert.strictEqual(afterFlight.winner, null);
}

// 7. König-Opferung: Kein Token, Temporärer König auf M2 (Dame+Springer), kein Betreten von eigenem P, Niederlage nach 5 eigenen Zügen
{
  let s = emptyBoardState('w');
  s.board[7][0] = null;
  s.board[7][5] = { side: 'w', type: 'k' }; // e1
  s.board[6][4] = { side: 'b', type: 'n' }; // Schwarzer Springer auf M2 wird beim Spawnen geschlagen

  // Weiß opfert König e1 -> M1
  s = E.applyMove(s, { from: [7, 5], to: [7, 4] });
  assert(s);
  assert.strictEqual(s.tokens.w, 0, 'König-Opferung gibt keinen Token');
  assert.strictEqual(s.board[6][4].type, 'tk', 'Temporärer König erscheint auf M2');
  assert.strictEqual(s.board[6][4].ownTurnsLeft, 5);

  // Schwarz zieht 1
  s = E.applyMove(s, { from: [0, 8], to: [0, 7] });
  // Prüfe Springer-Bewegung des Temporären Königs (von M2=6,4 nach e4=4,5) & Verbot von eigenem P (7,4)
  const tkMoves = E.movesForSquare(s, 6, 4);
  assert(tkMoves.some(m => m.to[0] === 4 && m.to[1] === 5), 'Temp-König kann wie Springer ziehen');
  assert(!tkMoves.some(m => m.to[0] === 7 && m.to[1] === 4), 'Temp-König darf eigenes P nicht betreten');

  // 5 eigene Züge von Weiß ohne Königsschlag -> Niederlage nach dem 5. eigenen Zug
  const wPath = [[4, 5], [6, 4], [4, 5], [6, 4], [4, 5]];
  let cur = [6, 4];
  for (let i = 0; i < 5; i++) {
    s = E.applyMove(s, { from: cur, to: wPath[i] });
    cur = wPath[i];
    if (i < 4) {
      assert.strictEqual(s.winner, null, 'Nach eigenem Zug ' + (i + 1) + ' lebt Temp-König noch');
      assert.strictEqual(s.board[cur[0]][cur[1]].ownTurnsLeft, 4 - i);
      // Schwarz macht Wartezug
      const bkFrom = i % 2 === 0 ? [0, 7] : [0, 8];
      const bkTo = i % 2 === 0 ? [0, 8] : [0, 7];
      s = E.applyMove(s, { from: bkFrom, to: bkTo });
    } else {
      assert.strictEqual(s.winner, 'b', 'Nach dem 5. eigenen Zug wird Temp-König zerstört -> Niederlage');
    }
  }
}

// 8. Temporärer König darf GEGNERISCHES P betreten und stirbt dort sofort (Niederlage)
{
  let s = emptyBoardState('w');
  s.board[7][0] = null;
  s.board[1][4] = { side: 'w', type: 'tk', ownTurnsLeft: 3 }; // Weißer Temp-König auf M7 direkt vor schwarzem P (M8)
  const tkMoves = E.movesForSquare(s, 1, 4);
  assert(tkMoves.some(m => m.to[0] === 0 && m.to[1] === 4), 'Temp-König darf gegnerisches P auf M8 betreten');
  s = E.applyMove(s, { from: [1, 4], to: [0, 4] });
  assert(s);
  assert.strictEqual(s.winner, 'b', 'Temp-König stirbt auf gegnerischem P -> Schwarz gewinnt sofort');
}

// 9. Pillar Auto-Move Kollisionen: Zerstörung vor P/Temp-Dame, Verschwinden bei Schlag, Reihenfolge bei 2 Pillars
{
  // a) Vor P auf M7 -> zu Beginn von Weiß' Zug kann Pillar nicht auf M8 (P) -> wird ohne Token zerstört
  let s = emptyBoardState('b');
  s.board[1][4] = { side: 'w', type: 'pil' }; // Weißer Pillar auf M7
  s = E.applyMove(s, { from: [0, 8], to: [0, 7] }); // Schwarz zieht -> Weiß-Zug beginnt -> Auto-Step
  assert.strictEqual(s.board[1][4], null, 'Blockierter Pillar auf M7 muss zerstört werden');
  assert.strictEqual(s.board[0][4].type, 'P', 'Schwarzes P bleibt stehen');
  assert.strictEqual(s.tokens.b, 0, 'Kein Token bei Selbstzerstörung am blockierten Auto-Move');

  // b) Auto-Move schlägt Figur auf M4 und verschwindet dabei selbst
  let s2 = emptyBoardState('b');
  s2.board[5][4] = { side: 'w', type: 'pil' }; // M3
  s2.board[4][4] = { side: 'b', type: 'n' };   // Schwarzer Springer auf M4
  s2 = E.applyMove(s2, { from: [0, 8], to: [0, 7] });
  assert.strictEqual(s2.board[5][4], null);
  assert.strictEqual(s2.board[4][4], null, 'Pillar schlägt Figur bei Auto-Move und verschwindet mit ihr');

  // c) Zwei eigene Pillars hintereinander (M3 & M2) rücken beide sauber auf M4 & M3 vor
  let s3 = emptyBoardState('b');
  s3.board[5][4] = { side: 'w', type: 'pil' }; // M3
  s3.board[6][4] = { side: 'w', type: 'pil' }; // M2
  s3 = E.applyMove(s3, { from: [0, 8], to: [0, 7] });
  assert.strictEqual(s3.board[4][4].type, 'pil', 'Vorderer Pillar auf M4');
  assert.strictEqual(s3.board[5][4].type, 'pil', 'Hinterer Pillar auf M3');
  assert.strictEqual(s3.board[6][4], null);
}

// 10. Temporäre Dame als 1x1-Wand für losgeschickten Pillar (inkl. Einklemmen direkt neben M)
{
  let s = emptyBoardState('w');
  s.board[5][4] = { side: 'w', type: 'pil' }; // Pillar auf M3
  s.board[5][5] = { side: 'b', type: 'tq', turnsLeft: 3 }; // Gegnerische Temp-Dame direkt auf e3!
  s = E.applyMove(s, { kind: 'launch', from: [5, 4], to: [5, 5], dir: [0, 1] });
  assert(s);
  assert.strictEqual(s.board[5][5].type, 'tq', 'Temp-Dame darf vom Pillar nicht geschlagen werden');
  assert.strictEqual(s.lastMove.flight.wallContacts, 4, 'Pillar prallt zwischen e3 (Temp-Dame) und M-Wand 4x ab und löst sich auf');
}

// 11. Kurze Rochade, Bauernumwandlung & Bauern-Opferung auf P ohne Umwandlungszwang
{
  let s = emptyBoardState('w');
  s.board[7][0] = null;
  s.board[7][5] = { side: 'w', type: 'k' }; // e1
  s.board[7][8] = { side: 'w', type: 'r' }; // h1
  s.castling.wK = true;
  s = E.applyMove(s, { from: [7, 5], to: [7, 7] }); // 0-0
  assert(s);
  assert.strictEqual(s.board[7][7].type, 'k', 'König auf g1');
  assert.strictEqual(s.board[7][6].type, 'r', 'Turm auf f1');

  // Bauer auf d7 (1,3): kann nach d8 (0,3) umwandeln ODER diagonal auf M8 (0,4 = P) ziehen
  let sP = emptyBoardState('w');
  sP.board[1][3] = { side: 'w', type: 'p' }; // d7
  const pm = E.movesForSquare(sP, 1, 3);
  assert.strictEqual(pm.filter(m => m.to[0] === 0 && m.to[1] === 3).length, 4, '4 Umwandlungsoptionen auf d8');
  assert.strictEqual(pm.filter(m => m.to[0] === 0 && m.to[1] === 4).length, 1, '1 direkter Opferzug auf M8 (P)');
  sP = E.applyMove(sP, { from: [1, 3], to: [0, 4] });
  assert.strictEqual(sP.tokens.b, 1, 'Schwarzes P frisst weißen Bauern -> +1 Token für Schwarz');
}

console.log('ALL SACRAFICIAL CHESS ENGINE TESTS PASSED (11/11 SUITES)!');
