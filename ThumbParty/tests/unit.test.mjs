// Pure ESM Unit & Integration Tests for ThumbParty
// Zero external dependencies, zero DOM imports.
// Executable directly in Node (`node ThumbParty/tests/unit.test.mjs`).

import {
  MINIGAMES,
  getEligibleMinigames,
  pickVoteOptions
} from '../js/catalog.js';

import {
  MAX_PLAYERS,
  PLACEMENT_POINTS,
  resolveGameVote,
  scoreMinigameResults,
  PartyTournament
} from '../js/partyState.js';

import {
  generateRoomCode,
  PartyNetClient
} from '../js/net.js';

if (typeof globalThis.window === 'undefined') {
  globalThis.window = globalThis;
}

function assert(cond, msg = 'Assertion failed') {
  if (!cond) throw new Error(msg);
}

function assertEqual(actual, expected, label = '') {
  if (actual !== expected) {
    throw new Error(`${label ? label + ': ' : ''}expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}: ${err.message}`);
    throw err;
  }
}

console.log('Running ThumbParty unit tests...');

test('pickVoteOptions filters by playerCount, excludes played games, and allows unchosen options again', () => {
  assert(MINIGAMES.length >= 10, 'at least 10 minigames');

  const played = new Set(['reaction', 'mash']);
  const opts = pickVoteOptions(4, played, 3);
  assertEqual(opts.length, 3, '3 options');
  for (const g of opts) {
    assert(!played.has(g.id), `played game ${g.id} must not be offered again`);
    assert(4 >= g.minPlayers && 4 <= g.maxPlayers, 'fits 4 players');
  }

  // An unchosen option from round 1 is NOT in `played`, so it stays eligible in round 2
  const unchosenId = opts[1].id;
  const stillEligible = getEligibleMinigames(4, played).some((g) => g.id === unchosenId);
  assertEqual(stillEligible, true, 'unchosen option remains eligible');
});

test('resolveGameVote picks clear majority directly and triggers roulette tie-breaker on ties', () => {
  const options = ['reaction', 'mash', 'bomb_stop'];

  const clear = resolveGameVote(options, { p1: 'mash', p2: 'mash', p3: 'reaction' });
  assertEqual(clear.wasTie, false, 'clear majority');
  assertEqual(clear.chosenId, 'mash');

  const tie = resolveGameVote(options, { p1: 'reaction', p2: 'bomb_stop' }, () => 0.9);
  assertEqual(tie.wasTie, true, 'tie triggers roulette');
  assertEqual(JSON.stringify(tie.tiedIds), JSON.stringify(['reaction', 'bomb_stop']));
  assert(tie.tiedIds.includes(tie.chosenId), 'chosen from tied candidates only');
});

test('scoreMinigameResults awards 10 / 6 / 3 / 1 placement points and shares rank on ties', () => {
  const res = scoreMinigameResults({ p1: 500, p2: 320, p3: 320, p4: 100 });
  assertEqual(res[0].id, 'p1');
  assertEqual(res[0].rank, 1);
  assertEqual(res[0].points, PLACEMENT_POINTS[0]); // 10

  // p2 & p3 tie for 2nd -> both get 6 pts
  assertEqual(res[1].rank, 2);
  assertEqual(res[1].points, PLACEMENT_POINTS[1]);
  assertEqual(res[2].rank, 2);
  assertEqual(res[2].points, PLACEMENT_POINTS[1]);

  // p4 is 4th -> 1 pt
  assertEqual(res[3].id, 'p4');
  assertEqual(res[3].rank, 4);
  assertEqual(res[3].points, PLACEMENT_POINTS[3]);
});

test('PartyTournament runs 5 rounds without ever playing a game twice and ends on podium', () => {
  const t = new PartyTournament();
  t.syncPlayers([
    { id: 'p1', name: 'A', slot: 0, isHost: true },
    { id: 'p2', name: 'B', slot: 1 }
  ]);
  t.startTournament(5);
  assertEqual(t.totalRounds, 5);

  const seenPlayed = new Set();
  for (let r = 1; r <= 5; r++) {
    assertEqual(t.phase, 'voting');
    assertEqual(t.voteOptions.length, 3);
    // Cast a tie vote on odd rounds to exercise roulette phase!
    t.castVote('p1', t.voteOptions[0]);
    t.castVote('p2', r % 2 === 1 ? t.voteOptions[1] : t.voteOptions[0]);

    const vRes = t.finalizeVote();
    assert(!seenPlayed.has(vRes.chosenId), 'never plays a game twice');
    seenPlayed.add(vRes.chosenId);

    if (vRes.wasTie) {
      assertEqual(t.phase, 'roulette');
      t.startActiveMinigame();
    }
    assertEqual(t.phase, 'playing');

    t.submitMinigameScore('p1', 100 + r);
    t.submitMinigameScore('p2', 50);
    t.finalizeRound();
    assertEqual(t.phase, 'round_results');
    t.beginNextVote();
  }

  assertEqual(t.phase, 'podium');
  assertEqual(seenPlayed.size, 5);
  assertEqual(t.getStandings()[0].id, 'p1');
  assertEqual(t.getStandings()[0].totalPoints, 50);
});

// Mock MQTT Hub
function createMockHub() {
  const topics = new Map();
  return function createTransport(url) {
    const handlers = {};
    const subscribed = new Set();
    const client = {
      connected: true,
      url,
      on(ev, fn) { (handlers[ev] = handlers[ev] || []).push(fn); },
      subscribe(topic, _opts, cb) {
        subscribed.add(topic);
        if (!topics.has(topic)) topics.set(topic, new Set());
        topics.get(topic).add(client);
        if (cb) cb(null);
      },
      publish(topic, payload) {
        for (const peer of topics.get(topic) || []) {
          for (const fn of peer._h('message')) fn(topic, payload);
        }
      },
      end() {
        client.connected = false;
        for (const t of subscribed) topics.get(t)?.delete(client);
      },
      _h(ev) { return handlers[ev] || []; }
    };
    return client;
  };
}

test('PartyNetClient supports 4 players and rejects 5th', () => {
  const hub = createMockHub();
  const code = generateRoomCode();
  const host = new PartyNetClient({ code, isHost: true, name: 'Host', createTransport: hub });
  const guests = [];
  for (let i = 0; i < MAX_PLAYERS - 1; i++) {
    guests.push(new PartyNetClient({ code, isHost: false, name: `P${i + 2}`, createTransport: hub }));
  }
  assertEqual(host.players.size, MAX_PLAYERS);

  let err = null;
  const extra = new PartyNetClient({ code, isHost: false, name: 'P5', createTransport: hub, onError: (e) => { err = e; } });
  assert(err && err.includes('voll'), '5th player rejected');

  extra.close();
  guests.forEach((g) => g.close());
  host.close();
});

console.log(`\nAll ${passed} ThumbParty tests passed!`);
