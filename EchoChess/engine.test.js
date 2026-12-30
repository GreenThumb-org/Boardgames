'use strict';

const assert = require('assert');
const E = require('./engine.js');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('  OK:', name);
  } catch (err) {
    failed++;
    console.error('  FAIL:', name, '\n   ', err.message);
  }
}

function emptyState(turn) {
  const s = E.newGame();
  s.board = Array.from({ length: 8 }, () => Array(8).fill(null));
  s.castling = { w: { k: false, q: false }, b: { k: false, q: false } };
  s.turn = turn || 'w';
  s.inCheck = false;
  return s;
}

function put(state, sq, color, type) {
  const { r, c } = E.parseSq(sq);
  const piece = { id: state.nextPieceId++, color, type };
  state.board[r][c] = piece;
  return piece;
}

console.log('Running Echo Chess Engine Tests...');

test('Startposition hat 20 legale Züge für Weiß', () => {
  const s = E.newGame();
  const moves = E.getLegalMoves(s);
  assert.strictEqual(moves.length, 20);
  assert.strictEqual(s.echoes.w, null);
  assert.strictEqual(s.echoes.b, null);
});

test('Offizierszug (Springer g1->f3) erzeugt Echo auf g1, Bauernzug erzeugt kein Echo', () => {
  let s = E.newGame();
  // Bauer e2->e4: kein Echo
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('e2'), to: E.parseSq('e4') });
  assert.ok(s);
  assert.strictEqual(s.echoes.w, null);

  // Schwarzer Springer g8->f6: erzeugt Echo auf g8
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('g8'), to: E.parseSq('f6') });
  assert.ok(s);
  assert.ok(s.echoes.b);
  assert.strictEqual(s.echoes.b.r, 0);
  assert.strictEqual(s.echoes.b.c, 6);
  assert.strictEqual(s.echoes.b.type, 'N');
});

test('Echo-Rückruf teleportiert Figur zurück auf Echo-Feld und löscht Echo', () => {
  let s = E.newGame();
  // Weiß: Springer g1->f3 (Echo auf g1)
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('g1'), to: E.parseSq('f3') });
  assert.ok(s.echoes.w);
  // Schwarz: Bauer a7->a6
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('a7'), to: E.parseSq('a6') });

  const legal = E.getLegalMoves(s);
  const recall = legal.find((m) => m.kind === 'echo-recall');
  assert.ok(recall, 'Echo-Rückruf muss legal sein');
  assert.deepStrictEqual(recall.to, E.parseSq('g1'));

  s = E.applyAction(s, recall);
  assert.ok(s);
  assert.strictEqual(s.board[7][6].type, 'N');
  assert.strictEqual(s.board[5][5], null);
  assert.strictEqual(s.echoes.w, null);
});

test('Echo-Schlag schlägt gegnerische Figur aus dem Echo heraus und gibt +1 Chrono-Energie', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'e8', 'b', 'K');
  const rook = put(s, 'a1', 'w', 'R');
  put(s, 'a6', 'b', 'P');
  // Weiß zieht Turm a1->c1 -> Echo entsteht auf a1
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('a1'), to: E.parseSq('c1') });
  assert.ok(s.echoes.w);
  assert.strictEqual(s.echoes.w.pieceId, rook.id);
  // Schwarz zieht König e8->d8
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('e8'), to: E.parseSq('d8') });

  const legal = E.getLegalMoves(s);
  const strike = legal.find((m) => m.kind === 'echo-strike' && m.to.r === 2 && m.to.c === 0);
  assert.ok(strike, 'Turm muss aus Echo auf a1 den Bauern auf a6 schlagen können');

  s = E.applyAction(s, strike);
  assert.ok(s);
  assert.strictEqual(s.board[2][0].id, rook.id);
  assert.strictEqual(s.board[7][2], null);
  assert.strictEqual(s.echoes.w, null);
  assert.strictEqual(s.energy.w, 1);
});

test('Zertreten eines gegnerischen Echos löscht es und gibt +1 Chrono-Energie', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'e8', 'b', 'K');
  put(s, 'd4', 'w', 'R');
  put(s, 'd6', 'b', 'R');

  // Weiß: Turm d4->f4 -> Echo auf d4
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('d4'), to: E.parseSq('f4') });
  assert.ok(s.echoes.w);
  assert.strictEqual(s.energy.b, 0);

  // Schwarz: Turm d6->d4 zertritt weißes Echo auf d4
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('d6'), to: E.parseSq('d4') });
  assert.strictEqual(s.echoes.w, null);
  assert.strictEqual(s.energy.b, 1);
});

test('Schlagen der Originalfigur löscht ihr Echo sofort', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'e8', 'b', 'K');
  put(s, 'a1', 'w', 'R');
  put(s, 'd1', 'b', 'R');

  // Weiß: Turm a1->c1 -> Echo auf a1
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('a1'), to: E.parseSq('c1') });
  assert.ok(s.echoes.w);

  // Schwarz: Turm d1->c1 schlägt Originalturm
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('d1'), to: E.parseSq('c1') });
  assert.strictEqual(s.echoes.w, null);
});

test('Resonanzfeld-Schlag auf d4 gibt +1 Chrono-Energie', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'e8', 'b', 'K');
  put(s, 'd2', 'w', 'R');
  put(s, 'd4', 'b', 'P');

  s = E.applyAction(s, { kind: 'move', from: E.parseSq('d2'), to: E.parseSq('d4') });
  assert.strictEqual(s.energy.w, 1);
});

test('Stasis friert gegnerische Figur für genau 1 Zug ein und kostet 2 Energie', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'e8', 'b', 'K');
  put(s, 'a2', 'w', 'P');
  const bQueen = put(s, 'h5', 'b', 'Q');
  s.energy.w = 2;

  const targets = E.getStasisTargets(s);
  assert.strictEqual(targets.length, 1);
  assert.strictEqual(targets[0].pieceId, bQueen.id);

  // Stasis auf schwarze Dame anwenden (verbraucht keinen Zug!)
  s = E.applyAction(s, { kind: 'stasis', target: E.parseSq('h5') });
  assert.strictEqual(s.turn, 'w');
  assert.strictEqual(s.energy.w, 0);
  assert.ok(s.frozen && s.frozen.pieceId === bQueen.id);

  // Weiß zieht Bauer a2->a3
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('a2'), to: E.parseSq('a3') });
  assert.strictEqual(s.turn, 'b');

  // Schwarz ist dran: Dame auf h5 darf KEINE Züge haben
  const bMoves = E.getLegalMoves(s);
  const queenMoves = bMoves.filter((m) => m.from.r === 3 && m.from.c === 7);
  assert.strictEqual(queenMoves.length, 0, 'Eingefrorene Dame darf nicht ziehen');

  // Schwarz zieht König e8->d8 -> Stasis läuft ab
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('e8'), to: E.parseSq('d8') });
  assert.strictEqual(s.frozen, null);
});

test('Schachmatt (Narrenmatt) wird korrekt erkannt', () => {
  let s = E.newGame();
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('f2'), to: E.parseSq('f3') });
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('e7'), to: E.parseSq('e5') });
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('g2'), to: E.parseSq('g4') });
  s = E.applyAction(s, { kind: 'move', from: E.parseSq('d8'), to: E.parseSq('h4') });
  assert.strictEqual(s.status, 'checkmate');
  assert.strictEqual(s.winner, 'b');
});

test('Kurze Rochade funktioniert und setzt König & Turm korrekt', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'h1', 'w', 'R');
  put(s, 'e8', 'b', 'K');
  s.castling.w.k = true;

  const castle = E.getLegalMoves(s).find((m) => m.castle === 'k');
  assert.ok(castle);
  s = E.applyAction(s, castle);
  assert.strictEqual(s.board[7][6].type, 'K');
  assert.strictEqual(s.board[7][5].type, 'R');
});

test('En Passant funktioniert korrekt', () => {
  let s = emptyState('w');
  put(s, 'e1', 'w', 'K');
  put(s, 'e8', 'b', 'K');
  put(s, 'e5', 'w', 'P');
  put(s, 'd7', 'b', 'P');
  s.turn = 'b';

  s = E.applyAction(s, { kind: 'move', from: E.parseSq('d7'), to: E.parseSq('d5') });
  assert.deepStrictEqual(s.enPassant, E.parseSq('d6'));

  const ep = E.getLegalMoves(s).find((m) => m.enPassant);
  assert.ok(ep);
  s = E.applyAction(s, ep);
  assert.strictEqual(s.board[2][3].type, 'P');
  assert.strictEqual(s.board[3][3], null);
});

test('Bot wählt gültige Züge', () => {
  let s = E.newGame();
  for (let i = 0; i < 6; i++) {
    const action = E.chooseBotAction(s, 'normal');
    assert.ok(action);
    s = E.applyAction(s, action);
    assert.ok(s);
  }
  assert.strictEqual(s.history.length >= 6, true);
});

console.log(`\nErgebnis: ${passed} bestanden, ${failed} fehlgeschlagen.`);
if (failed > 0) process.exit(1);
