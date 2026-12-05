const assert = require('assert');
const E = require('./engine.js');

// 1. 2-Spieler Setup (Solo-Läufer bekommt 3 AP und 3 Sprengladungen)
{
  const s = E.newGame({ size: 11, turns: 18, architect: 'host' }, [0, 1]);
  assert.strictEqual(s.architect, 0);
  assert.deepStrictEqual(s.runnerSeats, [1]);
  assert.strictEqual(s.apPerTurn, 3);
  assert.strictEqual(s.runners[1].blasts, 3);
  assert.strictEqual(s.hand.length, 3);
  assert.strictEqual(s.turn, 0);
}

// 2. 4-Spieler Setup (Team aus 3 Läufern bekommt je 2 AP und 2 Sprengladungen)
{
  const s = E.newGame({ size: 9, turns: 14, architect: 'host' }, [0, 1, 2, 3]);
  assert.strictEqual(s.size, 9);
  assert.strictEqual(s.runnerSeats.length, 3);
  assert.strictEqual(s.apPerTurn, 2);
  assert.strictEqual(s.runners[1].blasts, 2);
  assert.strictEqual(s.runners[3].blasts, 2);
}

// 3. Fair-Play-Prüfung: Relikt/Ausgang darf nicht komplett zugemauert werden
{
  const s = E.newGame({ size: 9, turns: 18, architect: 'host' }, [0, 1]);
  // Ausgang ist (8, 0), Nachbarn sind (7, 0) und (8, 1)
  s.grid[0 * 9 + 7] = 2; // (7, 0) schon blockiert
  s.hand[0] = 'I3'; // 3x1 horizontal -> (6,1),(7,1),(8,1) würde (8,1) blockieren
  const check = E.canPlacePiece(s, 0, 0, 6, 1);
  assert.strictEqual(check.ok, false, 'Ausgang darf nicht komplett zugemauert werden');
}

// 4. Architekt platziert Teil -> Läufer zieht, springt über Mauer, sprengt Mauer
{
  let s = E.newGame({ size: 9, turns: 18, architect: 'host' }, [0, 1]);
  s.hand[0] = 'I3';
  // Platziere vertikale 3er-Mauer bei x=1, y=6..8 (neben Läufer bei (0,8))
  s = E.apply(s, 0, { type: 'place', handIndex: 0, rot: 1, x: 1, y: 6 });
  assert.ok(s, 'Architekt-Platzierung sollte gültig sein');
  assert.strictEqual(s.turn, 1);
  assert.strictEqual(s.ap, 3);

  const moves = E.runnerMoves(s, 1);
  assert.ok(moves.vaults.some(m => m.x === 2 && m.y === 8), 'Läufer muss über 1-Feld-Mauer nach (2,8) springen können');
  assert.ok(moves.blasts.some(m => m.x === 1 && m.y === 8), 'Läufer muss angrenzende Mauer bei (1,8) sprengen können');

  // Sprung über die Mauer (2 AP)
  s = E.apply(s, 1, { type: 'vault', x: 2, y: 8 });
  assert.ok(s);
  assert.strictEqual(s.runners[1].x, 2);
  assert.strictEqual(s.runners[1].y, 8);
  assert.strictEqual(s.ap, 1);

  // Sprengung der Mauer bei (1,8) (1 AP) -> Zug endet automatisch bei 0 AP
  s = E.apply(s, 1, { type: 'blast', x: 1, y: 8 });
  assert.ok(s);
  assert.strictEqual(s.grid[8 * 9 + 1], 0, 'Gesprengte Mauer muss wieder frei sein');
  assert.strictEqual(s.runners[1].blasts, 2);
  assert.strictEqual(s.turn, 0, 'Nach 0 AP ist wieder der Architekt dran');
}

// 5. Relikte sammeln (+1 Sprengladung) & Ausgang gewinnen
{
  let s = E.newGame({ size: 9, turns: 18, architect: 'host' }, [0, 1]);
  s.turn = 1; s.turnIndex = 1; s.ap = 3;
  // Zwei Relikte schon eingesammelt, drittes direkt neben dem Läufer
  s.relics[0].got = true;
  s.relics[1].got = true;
  s.relics[2] = { x: 7, y: 0, got: false };
  s.runners[1].x = 6; s.runners[1].y = 0;
  const blastsBefore = s.runners[1].blasts;

  s = E.apply(s, 1, { type: 'step', x: 7, y: 0 });
  assert.strictEqual(E.allRelicsCollected(s), true);
  assert.strictEqual(s.runners[1].blasts, blastsBefore + 1);
  assert.strictEqual(s.over, false);

  s = E.apply(s, 1, { type: 'step', x: 8, y: 0 });
  assert.strictEqual(s.over, true);
  assert.strictEqual(s.winner, 'runners');
}

// 6. Drop-Handling
{
  const s = E.newGame({ size: 9, turns: 18, architect: 'host' }, [0, 1]);
  const sArchLeft = E.drop(s, 0);
  assert.strictEqual(sArchLeft.over, true);
  assert.strictEqual(sArchLeft.winner, 'runners');

  const sRunLeft = E.drop(s, 1);
  assert.strictEqual(sRunLeft.over, true);
  assert.strictEqual(sRunLeft.winner, 'architect');
}

console.log('ArchitectVsRunner engine tests passed!');
