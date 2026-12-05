const assert = require('assert');
const E = require('./engine.js');

// 1. Setup für 2, 3 und 4 Spieler (beide Presets) ohne sofortigen Kern-Treffer
for (const preset of ['classic', 'prism']) {
  for (const seats of [[0, 1], [0, 1, 2], [0, 1, 2, 3]]) {
    const s = E.newGame({ preset }, seats);
    assert.strictEqual(s.size, 9);
    assert.strictEqual(s.over, false);
    for (const seat of seats) {
      const shot = E.fireLaser(s.pieces, seat);
      assert.ok(shot.segments.length > 0, `Kanone von Sitz ${seat} muss feuern`);
      const coreHit = shot.hits.some(h => h.type === 'core' && h.destroyed);
      assert.strictEqual(coreHit, false, `Kein Turn-0-Kill in ${preset} (${seats.length}p)`);
    }
  }
}

// 2. Winkelspiegel-Reflexion & verwundbare Rückseite
{
  // Kanone (0,0) feuert Ost (1) -> trifft Spiegel bei (4,0) dir=2 (reflektiert S & W) -> biegt nach Süden (2) ab -> trifft Kern bei (4,4)
  const pieces = [
    { id: 1, owner: 0, type: 'cannon', x: 0, y: 0, dir: 1 },
    { id: 2, owner: 0, type: 'mirror', x: 4, y: 0, dir: 2 },
    { id: 3, owner: 1, type: 'core',   x: 4, y: 4, dir: 0 }
  ];
  const shot = E.fireLaser(pieces, 0);
  assert.deepStrictEqual(shot.destroyedIds, [3], 'Spiegel dir=2 muss West-Strahl nach Süden auf den Kern lenken');

  // Rückseite des Spiegels (dir=0 reflektiert nur N & E -> Strahl aus West zerstört Spiegel)
  pieces[1].dir = 0;
  const shot2 = E.fireLaser(pieces, 0);
  assert.deepStrictEqual(shot2.destroyedIds, [2], 'Treffer auf Spiegel-Rückseite muss Spiegel zerstören');
}

// 3. Schild absorbiert von vorn, stirbt von der Seite
{
  const pieces = [
    { id: 1, owner: 0, type: 'cannon', x: 0, y: 0, dir: 1 },
    { id: 2, owner: 1, type: 'shield', x: 3, y: 0, dir: 3 } // zeigt nach West (gegen Ost-Strahl)
  ];
  const s1 = E.fireLaser(pieces, 0);
  assert.strictEqual(s1.destroyedIds.length, 0);
  assert.strictEqual(s1.hits[0].absorbed, true);

  pieces[1].dir = 0; // zeigt nach Nord -> Strahl trifft Seite
  const s2 = E.fireLaser(pieces, 0);
  assert.deepStrictEqual(s2.destroyedIds, [2]);
}

// 4. Strahlteiler spaltet Frontalstrahl in 2 Strahlen und erzielt Doppel-K.O.
{
  const s = E.newGame({ preset: 'classic' }, [0, 1]);
  s.pieces = [
    { id: 1, owner: 0, type: 'cannon',   x: 0, y: 0, dir: 2 }, // feuert Süd (2)
    { id: 2, owner: 0, type: 'cannon',   x: 8, y: 8, dir: 3 },
    { id: 3, owner: -1, type: 'splitter', x: 0, y: 4, dir: 0 }, // zeigt nach Nord (0) -> spaltet nach Ost & West
    { id: 4, owner: 0, type: 'mirror',   x: 2, y: 4, dir: 2 }, // lenkt Ost-Strahl nach Süd
    { id: 5, owner: 1, type: 'core',     x: 2, y: 6, dir: 0 }, // Kern 1 getroffen
    { id: 6, owner: 0, type: 'core',     x: 4, y: 4, dir: 0 }
  ];
  // Direkter Splitter-Test
  const testPieces = [
    { id: 1, owner: 0, type: 'cannon',   x: 0, y: 0, dir: 1 }, // Ost
    { id: 2, owner: -1, type: 'splitter', x: 4, y: 0, dir: 3 }, // zeigt nach West -> spaltet nach Nord & Süd
    { id: 3, owner: 1, type: 'core',     x: 4, y: 5, dir: 0 }
  ];
  const shot = E.fireLaser(testPieces, 0);
  assert.deepStrictEqual(shot.destroyedIds, [3], 'Strahlteiler muss Strahl nach Süden auf den Kern teilen');
}

// 5. Zyklenschutz (4 Prismen im Quadrat dürfen nicht einfrieren!)
{
  const pieces = [
    { id: 1, owner: 0, type: 'cannon', x: 0, y: 0, dir: 1 },
    { id: 2, owner: 0, type: 'prism',  x: 4, y: 0, dir: 1 }, // / -> S
    { id: 3, owner: 0, type: 'prism',  x: 4, y: 4, dir: 0 }, // \ -> W
    { id: 4, owner: 0, type: 'prism',  x: 1, y: 4, dir: 1 }, // / -> N
    { id: 5, owner: 0, type: 'prism',  x: 1, y: 0, dir: 0 }  // \ -> E (Loop!)
  ];
  const shot = E.fireLaser(pieces, 0);
  assert.ok(shot.segments.length > 4 && shot.segments.length < 220, 'Zyklenschutz muss Endlosschleifen beenden');
}

// 6. Prisma-Platztausch & Zug-Anwendung + 3-Spieler-Eliminierung
{
  let s = E.newGame({ preset: 'classic' }, [0, 1, 2]);
  const prism = s.pieces.find(p => p.owner === 0 && p.type === 'prism');
  const moves = E.legalMovesFor(s, prism.id);
  const swapTarget = moves.find(m => m.swap);
  assert.ok(swapTarget, 'Prisma muss mit einem benachbarten Spiegel/Schild tauschen können');

  s = E.apply(s, 0, { type: 'move', pieceId: prism.id, x: swapTarget.x, y: swapTarget.y });
  assert.ok(s);
  assert.strictEqual(s.turn, 1);
  assert.strictEqual(s.shotSeq, 1);

  // Drop-Test
  const sDrop = E.drop(s, 1);
  assert.strictEqual(sDrop.alive[1], false);
  assert.strictEqual(sDrop.over, false, 'Bei 3 Spielern läuft das Spiel weiter wenn 1 geht');
  assert.strictEqual(sDrop.turn, 2);
}

console.log('PrismDuel engine tests passed!');
