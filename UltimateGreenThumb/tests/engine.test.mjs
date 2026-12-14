import assert from 'node:assert/strict';
import { UltimateGreenThumbEngine } from '../js/engine.js';
import { PREDEFINED_MAPS } from '../js/maps.js';
import { PARTS } from '../js/catalog.js';

assert.equal(PREDEFINED_MAPS.length, 5);
assert.ok(PARTS.length >= 20);

for (const map of PREDEFINED_MAPS) {
  const e = new UltimateGreenThumbEngine({ map });
  const roster = [0, 1, 2, 3, 4, 5].map((i) => ({ id: 'P' + i, name: 'P' + i, slot: i, isBot: true }));
  e.startMatch(map, roster);
  assert.equal(e.phase, 'partybox');
  // auto-grab
  for (const p of e.players) e.tryGrabPartyBoxItem(p);
  assert.equal(e.phase, 'place');
  for (let i = 0; i < 60 * 40 && e.phase !== 'gameover'; i++) e.step(1 / 60);
  assert.ok(e.round >= 1, map.id);
}

// editor test run
const t = new UltimateGreenThumbEngine({});
t.startEditorTestRun(PREDEFINED_MAPS[0]);
for (let i = 0; i < 300; i++) t.step(1 / 60);
assert.equal(t.phase, 'run');

// snapshot roundtrip
const a = new UltimateGreenThumbEngine({ map: PREDEFINED_MAPS[2] });
const roster = [0, 1].map((i) => ({ id: 'P' + i, name: 'P' + i, slot: i }));
a.startMatch(PREDEFINED_MAPS[2], roster);
const b = new UltimateGreenThumbEngine({ map: PREDEFINED_MAPS[2] });
b.setPlayers(roster);
b.applySnapshot(JSON.parse(JSON.stringify(a.exportSnapshot())));
assert.equal(b.phase, a.phase);
console.log('OK');
