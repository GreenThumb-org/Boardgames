import assert from 'node:assert/strict';
import { UltimateGreenThumbEngine } from '../js/engine.js';
import { PREDEFINED_MAPS } from '../js/maps.js';
import { PARTS } from '../js/catalog.js';

assert.equal(PREDEFINED_MAPS.length, 5);
assert.ok(PARTS.length >= 20);

// 1. All 5 predefined maps run cleanly with 6 players
for (const map of PREDEFINED_MAPS) {
  const e = new UltimateGreenThumbEngine({ map });
  const roster = [0, 1, 2, 3, 4, 5].map((i) => ({ id: 'P' + i, name: 'P' + i, slot: i, isBot: true }));
  e.startMatch(map, roster);
  assert.equal(e.phase, 'partybox');
  for (const p of e.players) e.tryGrabPartyBoxItem(p, p.slot);
  assert.equal(e.phase, 'place');
  for (let i = 0; i < 60 * 40 && e.phase !== 'gameover'; i++) e.step(1 / 60);
  assert.ok(e.round >= 1, map.id);
}

// 2. Party-Box stays pickable after 6+ rounds & stale inputs are cleared
{
  const e = new UltimateGreenThumbEngine({ map: PREDEFINED_MAPS[0], winScore: 50, maxRounds: 20 });
  const roster = [
    { id: 'P1', name: 'Host', slot: 0 },
    { id: 'P2', name: 'Guest', slot: 1 }
  ];
  e.startMatch(PREDEFINED_MAPS[0], roster);
  for (let r = 1; r <= 6; r++) {
    assert.equal(e.phase, 'partybox', `Round ${r} should be partybox`);
    // Simulate stale jump/action flag from previous round
    e.players[0].input.actionPressed = false;
    e.players[1].input.actionPressed = false;
    assert.equal(e.tryGrabPartyBoxItem(e.players[0], 0), true, `P1 must be able to grab in round ${r}`);
    assert.equal(e.tryGrabPartyBoxItem(e.players[1], 1), true, `P2 must be able to grab in round ${r}`);
    assert.equal(e.phase, 'place');
    e.startRunPhase();
    // Simulate pressing jump in run phase
    e.players[0].input.actionPressed = true;
    e.players[1].input.actionPressed = true;
    // Kill everyone so nobody reaches goal
    for (const p of e.players) e.killPlayer(p, 'P1', 'Kreissäge');
    e.finishRunAndScore();
    assert.equal(e.players[0].score, 0, 'Nobody finished -> 0 points even for trap owner');
    assert.equal(e.players[1].score, 0, 'Nobody finished -> 0 points for everyone');
    e.startNextRound();
    assert.equal(e.players[0].input.actionPressed, false, 'Stale actionPressed must be cleared on new round');
  }
  assert.ok(e.noWinnerStreak >= 6);
  assert.equal(e.getBombSpawnChance(), 1.0, 'After 3+ no-winner rounds bomb chance must reach 100%');
  assert.ok(e.partyBoxItems.some((item) => item.type === 'bomb'), 'Guaranteed bomb should appear in party box');
}

// 3. Guest local 60Hz simulation & snapshot sync (does not overwrite local cursor/runner)
{
  const host = new UltimateGreenThumbEngine({ map: PREDEFINED_MAPS[0] });
  const guest = new UltimateGreenThumbEngine({ map: PREDEFINED_MAPS[0] });
  const roster = [
    { id: 'H1', name: 'Host', slot: 0 },
    { id: 'G1', name: 'Guest', slot: 1 }
  ];
  host.startMatch(PREDEFINED_MAPS[0], roster);
  guest.startMatch(PREDEFINED_MAPS[0], roster);

  guest.applySnapshot(JSON.parse(JSON.stringify(host.exportSnapshot(true))), 'G1');
  const gPlayer = guest.players.find((p) => p.id === 'G1');
  gPlayer.boxCursorX = 0.77;
  gPlayer.boxCursorY = 0.66;
  // Incoming host snapshot during same phase must NOT rubberband local guest cursor!
  guest.applySnapshot(JSON.parse(JSON.stringify(host.exportSnapshot(false))), 'G1');
  assert.equal(gPlayer.boxCursorX, 0.77);
  assert.equal(gPlayer.boxCursorY, 0.66);

  // Run phase local 60Hz guest physics + Host accepting guest state
  host.startRunPhase();
  guest.applySnapshot(JSON.parse(JSON.stringify(host.exportSnapshot(true))), 'G1');
  gPlayer.input.right = true;
  const startX = gPlayer.x;
  for (let i = 0; i < 30; i++) guest.stepLocalClient(1 / 60, 'G1');
  assert.ok(gPlayer.x > startX + 20, 'Guest should move smoothly locally at 60Hz');

  host.applyGuestRunnerState('G1', { x: gPlayer.x, y: gPlayer.y, vx: gPlayer.vx, vy: gPlayer.vy, fc: 1, og: 1, wd: 0, al: 1, fn: 0, pm: 0, ch: 0 });
  const hGuest = host.players.find((p) => p.id === 'G1');
  assert.ok(Math.abs(hGuest.x - gPlayer.x) < 1, 'Host should accept guest authoritative runner position');
}

console.log('ALL TESTS PASSED');
