// Blackjack – Isomorphic Unit & Open-Tables Free-Join Integration Tests
import {
  BlackjackHostEngine,
  STARTING_CHIPS,
  evaluateBlackjackHand
} from '../js/engine.js';
import {
  BlackjackNet,
  BlackjackTableDirectory,
  TABLE_DIR_WILDCARD
} from '../js/net.js';

function assert(cond, msg = 'Assertion failed') {
  if (!cond) throw new Error(msg);
}

function assertEqual(actual, expected, msg = '') {
  if (actual !== expected) {
    throw new Error(`${msg ? msg + ': ' : ''}Expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

export async function runAllTests() {
  const suites = [
    {
      name: 'Soft/Hard Ace Valuation & Natural Blackjack vs Split 21',
      fn: async () => {
        const bj = evaluateBlackjackHand(['As', 'Kd'], false);
        assertEqual(bj.total, 21);
        assertEqual(bj.isNaturalBlackjack, true);

        const split21 = evaluateBlackjackHand(['As', 'Kd'], true);
        assertEqual(split21.total, 21);
        assertEqual(split21.isNaturalBlackjack, false, '21 after split is not natural 3:2 Blackjack');

        const soft17 = evaluateBlackjackHand(['Ah', '6c'], false);
        assertEqual(soft17.total, 17);
        assertEqual(soft17.isSoft, true);

        const hard15 = evaluateBlackjackHand(['Ah', '6c', '8d'], false);
        assertEqual(hard15.total, 15);
        assertEqual(hard15.isSoft, false);

        const multiAce = evaluateBlackjackHand(['As', 'Ah', '9d'], false);
        assertEqual(multiAce.total, 21);
      }
    },
    {
      name: 'Bot Dealer Rule: Must Hit <= 16, Must Stand >= 17, Plus 3:2 Blackjack Payout',
      fn: async () => {
        const eng = new BlackjackHostEngine({ id: 'H_1', name: 'Victoria' });
        eng.addOrReconnectPlayer({ id: 'P_2', name: 'Julian' });

        // Stack top of shoe (popped from end!):
        // Deal order: P1_c1, P2_c1, Dealer_up, P1_c2, P2_c2, Dealer_hole, Dealer_draw1
        // Victoria gets As + Kh (Natural Blackjack!), Julian gets 9s + 9d (18),
        // Dealer gets Ts + 6c (16 -> MUST HIT!) and draws Ad -> 17 (MUST STAND at 17!)
        eng.shoe.push('5c', 'Ad', '6c', '9d', 'Kh', 'Ts', '9s', 'As');

        eng.stageBet('H_1', 100, true, 1000);
        eng.stageBet('P_2', 100, true, 1010);

        // Victoria already has Natural Blackjack (auto-stood), so Julian acts at seat 1
        assertEqual(eng.phase, 'player_turns');
        assertEqual(eng.actingSeat, 1);

        // Verify Dealer hole card is hidden from players before Dealer's turn
        const viewMid = eng.getViewForPlayer('P_2', 1020);
        assertEqual(viewMid.dealer.cards[1], '??', 'Dealer hole card hidden during player turns');

        // Julian stands on 18 -> Bot Dealer reveals 16, hits once to 17, and stands!
        eng.applyAction('P_2', 'stand', 1050);
        assertEqual(eng.phase, 'dealer_turn');
        eng.runDealerToCompletion(2000);

        assertEqual(eng.phase, 'round_end');
        assertEqual(eng.dealer.cards.length, 3, 'Dealer drew 1 card from 16 to 17 and stood');
        assertEqual(evaluateBlackjackHand(eng.dealer.cards).total, 17);

        // Victoria: 1500 - 100 + 250 (3:2 Blackjack!) = 1650
        // Julian:   1500 - 100 + 200 (18 beats 17, 1:1) = 1600
        assertEqual(eng.players[0].chips, STARTING_CHIPS + 150, '3:2 Natural Blackjack profit');
        assertEqual(eng.players[1].chips, STARTING_CHIPS + 100, '1:1 Regular win profit');
      }
    },
    {
      name: 'Double Down, Pair Split & 2:1 Insurance Against Dealer Ace',
      fn: async () => {
        const eng = new BlackjackHostEngine({ id: 'H_1', name: 'Leo' });

        // Round 1: Split 8-8!
        // Deal order (popped): P1_c1(8s), Dealer_up(6h), P1_c2(8d), Dealer_hole(Tc),
        // Split cards: hand0_c2(3c -> 11), hand1_c2(Ts -> 18), Double card on hand0: (Kd -> 21), Dealer draw: (Kc -> 26 bust!)
        eng.shoe.push('Kc', 'Kd', 'Ts', '3c', 'Tc', '8d', '6h', '8s');
        eng.stageBet('H_1', 100, true, 1000);

        assertEqual(eng.phase, 'player_turns');
        const legal = eng.getLegalActionsForPlayer('H_1');
        assert(legal.canSplit, '8-8 can split');

        eng.applyAction('H_1', 'split', 1100);
        assertEqual(eng.players[0].hands.length, 2, 'Split created 2 hands');
        assertEqual(eng.actingHandIndex, 0);

        // Double down on Hand 0 (8 + 3 = 11 -> draws K = 21!)
        assert(eng.applyAction('H_1', 'double', 1200).ok);
        assertEqual(eng.actingHandIndex, 1, 'Moved to second split hand');

        // Stand on Hand 1 (8 + 10 = 18)
        assert(eng.applyAction('H_1', 'stand', 1300).ok);
        eng.runDealerToCompletion(2000);

        // Hand 0 bet was doubled to 200 (won +200), Hand 1 bet was 100 (won +100) -> net +300!
        assertEqual(eng.players[0].chips, STARTING_CHIPS + 300, 'Both split hands paid accurately');

        // Round 2: Insurance 2:1 when Dealer shows Ace and has Blackjack!
        eng.startNextBettingRound();
        // Deal order (popped): P1_c1(9s), Dealer_up(As), P1_c2(8h), Dealer_hole(Kd)
        eng.shoe.push('Kd', '8h', 'As', '9s');
        const beforeInsRound = eng.players[0].chips;
        eng.stageBet('H_1', 100, true, 3000);

        assertEqual(eng.phase, 'insurance', 'Insurance offered on Dealer Ace');
        eng.decideInsurance('H_1', true, 3100); // Costs 50, pays 150 back; main bet 100 lost -> net 0!
        assertEqual(eng.phase, 'round_end', 'Dealer Blackjack resolved immediately after insurance');
        assertEqual(eng.players[0].chips, beforeInsRound, '2:1 insurance broke even against Dealer Blackjack');
      }
    },
    {
      name: 'Live Open-Tables Directory & Free-Join Mid-Round up to 6 Players Max',
      fn: async () => {
        // In-memory MQTT wildcard broker mock supporting retained messages
        const topics = new Map();
        const retained = new Map();

        function matchTopic(filter, topic) {
          if (filter === topic) return true;
          if (filter === TABLE_DIR_WILDCARD && topic.startsWith('greenthumb-blackjack-tables-v1/')) return true;
          return false;
        }

        const makeMockBroker = () => {
          const handlers = {};
          const subs = [];
          const client = {
            on(ev, fn) { handlers[ev] = fn; return client; },
            subscribe(filter, _opts, cb) {
              subs.push(filter);
              if (!topics.has(filter)) topics.set(filter, new Set());
              topics.get(filter).add(client);
              // Deliver retained messages matching filter
              for (const [rTopic, rPayload] of retained.entries()) {
                if (rPayload && matchTopic(filter, rTopic)) {
                  setTimeout(() => client._deliver(rTopic, rPayload), 0);
                }
              }
              if (cb) setTimeout(() => cb(null), 0);
            },
            publish(topic, payload, opts = {}) {
              if (opts.retain) {
                if (!payload) retained.delete(topic);
                else retained.set(topic, payload);
              }
              for (const [filter, clients] of topics.entries()) {
                if (matchTopic(filter, topic)) {
                  for (const c of clients) {
                    setTimeout(() => c._deliver(topic, payload), 0);
                  }
                }
              }
            },
            end() {
              for (const f of subs) topics.get(f)?.delete(client);
            },
            _deliver(t, p) { if (handlers.message) handlers.message(t, p); }
          };
          setTimeout(() => handlers.connect && handlers.connect(), 0);
          return client;
        };

        const code = 'OPEN6';
        const hostEngine = new BlackjackHostEngine({ id: 'H_HOST', name: 'Clara' }, { isPublic: true, tableName: 'Claras Salon' });

        let listedTables = [];
        const directory = new BlackjackTableDirectory({
          createTransport: (url) => (url.includes('emqx') ? makeMockBroker() : null),
          onUpdate: (list) => { listedTables = list; }
        });

        const hostNet = new BlackjackNet({
          code,
          isHost: true,
          playerId: 'H_HOST',
          name: 'Clara',
          getDirectorySummary: () => hostEngine.getPublicListingSummary(code),
          createTransport: (url) => (url.includes('emqx') ? makeMockBroker() : null),
          onMessage: (type, payload, sender) => {
            if (type === 'join') {
              const r = hostEngine.addOrReconnectPlayer({ id: sender, name: payload.name });
              hostNet.publishTableListing();
              if (r.ok) {
                hostNet.sendToPeer(sender, 'state', hostEngine.getViewForPlayer(sender));
              } else {
                hostNet.sendToPeer(sender, 'reject', { reason: r.reason });
              }
            }
          }
        });

        await new Promise(r => setTimeout(r, 60));
        assertEqual(listedTables.length, 1, 'Open table appears live in directory');
        assertEqual(listedTables[0].code, code);
        assertEqual(listedTables[0].playerCount, 1);

        // Host starts playing a solo round -> Guest Free-Joins mid-round!
        hostEngine.shoe.push('5d', '7c', '9h', 'Ts', '8c');
        hostEngine.stageBet('H_HOST', 50, true, 1000);
        assertEqual(hostEngine.phase, 'player_turns');

        // 5 Free-Join guests join seats 1..5 while round is active, 6th guest (seat #7) gets rejected & open listing auto-hides at 6/6!
        const guests = [];
        let seventhRejected = false;
        for (let i = 1; i <= 6; i++) {
          const gid = `P_FREE_${i}`;
          guests.push(new BlackjackNet({
            code,
            isHost: false,
            playerId: gid,
            name: `Gast_${i}`,
            createTransport: (url) => (url.includes('emqx') ? makeMockBroker() : null),
            onMessage: (type) => {
              if (type === 'reject' && i === 6) seventhRejected = true;
            }
          }));
        }

        await new Promise(r => setTimeout(r, 80));
        assertEqual(hostEngine.players.length, 6, 'Table filled to max 6 players via Free-Join');
        assert(seventhRejected, '7th player cleanly rejected at 6-player max');
        assertEqual(listedTables.length, 0, 'Full 6/6 table automatically disappears from Open Tables list');

        directory.destroy();
        hostNet.destroy();
        guests.forEach(g => g.destroy());
      }
    }
  ];

  const results = [];
  for (const s of suites) {
    await s.fn();
    results.push({ name: s.name, ok: true });
  }
  return results;
}

if (typeof process !== 'undefined' && process.versions?.node) {
  runAllTests()
    .then((res) => {
      for (const r of res) console.log(`PASS: ${r.name}`);
      console.log(`All ${res.length} Blackjack test suites passed!`);
    })
    .catch((err) => {
      console.error('TEST FAILURE:', err);
      process.exit(1);
    });
}
