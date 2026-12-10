// Pure ESM Unit Tests for ThumbParty (Dynamic Repo-Game Discovery, Player-Count Filter & Disabled Pool)
import {
  parsePlayerRange,
  setCatalogGames,
  getEligibleMinigames,
  pickVoteOptions
} from '../js/catalog.js';

import {
  resolveGameVote,
  scoreMinigameResults,
  PartyTournament
} from '../js/partyState.js';

let passed = 0;
function assert(cond, msg) {
  if (!cond) throw new Error(msg || 'Assertion failed');
}
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    throw err;
  }
}

console.log('Running ThumbParty unit tests...');

test('parsePlayerRange parses exact and range badges from card.js', () => {
  assert(JSON.stringify(parsePlayerRange({ badge: 'Online &middot; 2 Spieler' })) === '{"minPlayers":2,"maxPlayers":2}');
  assert(JSON.stringify(parsePlayerRange({ badge: 'Online &middot; 2–4 Spieler' })) === '{"minPlayers":2,"maxPlayers":4}');
  assert(JSON.stringify(parsePlayerRange({ badge: 'Online &middot; 4–10 Spieler' })) === '{"minPlayers":4,"maxPlayers":10}');
  assert(JSON.stringify(parsePlayerRange({ badge: 'Online &middot; 3 Spieler' })) === '{"minPlayers":3,"maxPlayers":3}');
});

test('getEligibleMinigames filters by player count, played games, and disabled games', () => {
  setCatalogGames([
    { folder: 'ChessVSCheckers', title: 'Chess vs Checkers', badge: 'Online · 2 Spieler' },
    { folder: 'ArchitectVsRunner', title: 'Architekt vs. Läufer', badge: 'Online · 2–4 Spieler' },
    { folder: '3ManChess', title: '3-Man Chess', badge: 'Online · 3 Spieler' },
    { folder: 'AmoungThumb', title: 'Amoung Thumb', badge: 'Online · 4–10 Spieler' }
  ]);

  const for2 = getEligibleMinigames(2).map((g) => g.id);
  assert(for2.includes('ChessVSCheckers') && for2.includes('ArchitectVsRunner'), '2p should include 2p and 2-4p games');
  assert(!for2.includes('3ManChess') && !for2.includes('AmoungThumb'), '2p should exclude 3p and 4-10p games');

  const for3 = getEligibleMinigames(3).map((g) => g.id);
  assert(for3.includes('3ManChess') && for3.includes('ArchitectVsRunner'), '3p should include 3-Man Chess and AvR');
  assert(!for3.includes('ChessVSCheckers'), '3p should exclude 2p-only games');

  const disabled = new Set(['ArchitectVsRunner']);
  const for2Filtered = getEligibleMinigames(2, new Set(), disabled).map((g) => g.id);
  assert(for2Filtered.length === 1 && for2Filtered[0] === 'ChessVSCheckers', 'Disabled games must be excluded');
});

test('PartyTournament respects disabledGameIds and never repeats a played game', () => {
  setCatalogGames([
    { folder: 'ArchitectVsRunner', title: 'Architekt vs. Läufer', badge: 'Online · 2–4 Spieler' },
    { folder: 'PrismDuel', title: 'Spiegel-Duell', badge: 'Online · 2–4 Spieler' },
    { folder: 'Flottenkampf', title: 'Flottenkampf', badge: 'Online · 2–4 Spieler' },
    { folder: 'Ubongo', title: 'Ubongo', badge: 'Online · 1–4 Spieler' }
  ]);

  const t = new PartyTournament({ totalRounds: 3 });
  t.syncPlayers([
    { id: 'p0', name: 'Ben', slot: 0, isHost: true },
    { id: 'p1', name: 'Tom', slot: 1, isHost: false }
  ]);
  t.toggleGameDisabled('Ubongo');

  const start = t.startTournament(3, () => 0);
  assert(!start.finished, 'Tournament should start with 3 eligible enabled games');
  assert(!t.voteOptions.includes('Ubongo'), 'Disabled game Ubongo must never appear in vote options');

  t.castVote('p0', t.voteOptions[0]);
  t.castVote('p1', t.voteOptions[0]);
  const v = t.finalizeVote(() => 0);
  assert(v.wasTie === false, 'Unanimous vote should not tie');
  assert(t.playedGameIds.has(v.chosenId), 'Chosen game must be marked played');

  const opts2 = pickVoteOptions(2, t.playedGameIds, 3, () => 0, t.disabledGameIds);
  assert(!opts2.some((g) => g.id === v.chosenId), 'Played game must not repeat');
});

test('resolveGameVote triggers roulette on tie and scoreMinigameResults awards points', () => {
  const tie = resolveGameVote(['A', 'B', 'C'], { p0: 'A', p1: 'B' }, () => 0.1);
  assert(tie.wasTie === true && tie.tiedIds.length === 2, 'Tie should trigger roulette');

  const ranked = scoreMinigameResults({ p0: 100, p1: 10 });
  assert(ranked[0].id === 'p0' && ranked[0].points === 10, 'Winner gets 10 points');
  assert(ranked[1].id === 'p1' && ranked[1].points === 6, 'Runner-up gets 6 points');
});

console.log(`\nAll ${passed} ThumbParty tests passed!`);
