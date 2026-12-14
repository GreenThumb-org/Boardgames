// TexasHoldemPoker – Isomorphic Unit & 6-Player Multiplayer Integration Tests
import { evaluateHand } from '../js/evaluator.js';
import {
  PokerHostEngine,
  STARTING_CHIPS,
  getBlindInfoForHand
} from '../js/engine.js';
import { PokerNet } from '../js/net.js';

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
      name: '7-Card Hand Evaluator (All 10 Categories, Wheel Straight & Kickers)',
      fn: async () => {
        const rf = evaluateHand(['As', 'Ks', 'Qs', 'Js', 'Ts', '2d', '3c']);
        assertEqual(rf.category, 9, 'Royal Flush');

        const sf = evaluateHand(['9h', '8h', '7h', '6h', '5h', 'Ad', 'Kc']);
        assertEqual(sf.category, 8, 'Straight Flush');
        assert(rf.score > sf.score, 'Royal beats Straight Flush');

        const wheelSf = evaluateHand(['As', '2s', '3s', '4s', '5s', 'Kd', 'Qc']);
        assertEqual(wheelSf.category, 8, 'Steel Wheel Straight Flush');
        assertEqual(wheelSf.tiebreakers[0], 5, '5-high straight flush');
        assert(sf.score > wheelSf.score, '9-high SF beats 5-high SF');

        const quads = evaluateHand(['Jc', 'Jd', 'Jh', 'Js', '2c', 'Ah', 'Kd']);
        assertEqual(quads.category, 7, 'Four of a Kind');
        assertEqual(quads.tiebreakers[1], 14, 'Ace kicker selected from 7 cards');

        const fh1 = evaluateHand(['Ac', 'Ad', 'Ah', 'Kc', 'Kd', '2s', '3h']);
        const fh2 = evaluateHand(['Kc', 'Kd', 'Kh', 'Ac', 'Ad', 'Qs', 'Jh']);
        assertEqual(fh1.category, 6, 'Full House');
        assert(fh1.score > fh2.score, 'Aces full of Kings beats Kings full of Aces');

        const flush = evaluateHand(['Ad', 'Jd', '9d', '6d', '3d', '2d', 'Ks']);
        assertEqual(flush.category, 5, 'Flush picks highest 5 diamonds');
        assertEqual(flush.tiebreakers[4], 3, '3d beats 2d in flush');

        const wheel = evaluateHand(['Ah', '2d', '3c', '4s', '5h', 'Kd', '9c']);
        const sixHigh = evaluateHand(['2h', '3d', '4c', '5s', '6h', 'Qd', '8c']);
        assertEqual(wheel.category, 4, 'Wheel Straight');
        assert(sixHigh.score > wheel.score, '6-high straight beats 5-high wheel');

        const trips = evaluateHand(['8s', '8h', '8d', 'Ac', 'Ks', '4d', '2c']);
        const twoPair = evaluateHand(['As', 'Ah', 'Kd', 'Kc', 'Qs', 'Jd', '9c']);
        const onePairA = evaluateHand(['Qs', 'Qh', 'Ad', 'Kc', '9s', '4d', '2c']);
        const onePairB = evaluateHand(['Qs', 'Qh', 'Ad', 'Kc', '8s', '7d', '6c']);
        const highCard = evaluateHand(['As', 'Kd', 'Jh', '9c', '7s', '4d', '2c']);

        assertEqual(trips.category, 3);
        assertEqual(twoPair.category, 2);
        assertEqual(onePairA.category, 1);
        assertEqual(highCard.category, 0);
        assert(onePairA.score > onePairB.score, '3rd kicker 9 beats 8');
      }
    },
    {
      name: 'Tournament Setup: Fixed 1,500 Chips, Heads-Up Rules & Blind Escalation',
      fn: async () => {
        const eng = new PokerHostEngine({ id: 'H_1', name: 'Anna' });
        eng.addOrReconnectPlayer({ id: 'P_2', name: 'Ben' });
        const start = eng.startMatch(1000);
        assert(start.ok, '2-player match starts');

        assertEqual(eng.players[0].chips + eng.players[0].totalCommitted, STARTING_CHIPS);
        assertEqual(eng.players[1].chips + eng.players[1].totalCommitted, STARTING_CHIPS);

        // Heads-up rule: Dealer IS Small Blind and acts FIRST preflop!
        assertEqual(eng.sbSeat, eng.dealerSeat, 'Heads-up Dealer posts SB');
        assertEqual(eng.actingSeat, eng.dealerSeat, 'Heads-up SB/Dealer acts first preflop');

        // Call preflop -> BB gets option to check!
        const sbId = eng.players[eng.sbSeat].id;
        const bbId = eng.players[eng.bbSeat].id;
        assert(eng.applyPlayerAction(sbId, { type: 'call' }, 1100).ok);
        assertEqual(eng.street, 'preflop', 'BB must still get preflop option');
        assertEqual(eng.actingSeat, eng.bbSeat);

        assert(eng.applyPlayerAction(bbId, { type: 'check' }, 1200).ok);
        assertEqual(eng.street, 'flop', 'Advances to Flop');
        assertEqual(eng.communityCards.length, 3);
        // Postflop in Heads-up: BB (non-dealer) acts FIRST!
        assertEqual(eng.actingSeat, eng.bbSeat, 'Postflop non-dealer acts first');

        // Check blind schedule escalation every 5 hands
        assertEqual(getBlindInfoForHand(1).smallBlind, 10);
        assertEqual(getBlindInfoForHand(5).smallBlind, 10);
        assertEqual(getBlindInfoForHand(6).smallBlind, 15);
        assertEqual(getBlindInfoForHand(11).smallBlind, 25);
      }
    },
    {
      name: 'Multi-Way All-In Side Pots & Uncalled Overbet Refund',
      fn: async () => {
        const eng = new PokerHostEngine({ id: 'H_1', name: 'Shorty' });
        eng.addOrReconnectPlayer({ id: 'P_2', name: 'MidStack' });
        eng.addOrReconnectPlayer({ id: 'P_3', name: 'BigStack' });
        eng.addOrReconnectPlayer({ id: 'P_4', name: 'Folder' });
        eng.startMatch(2000);

        // Manually configure deterministic stacks & cards mid-test before starting next hand
        eng.phase = 'hand_end';
        eng.players[0].chips = 100;  // Shorty
        eng.players[1].chips = 300;  // MidStack
        eng.players[2].chips = 1000; // BigStack
        eng.players[3].chips = 1000; // Folder
        eng.startNextHand(3000);

        // Force known cards so Shorty wins Main Pot (Royal Flush), MidStack beats BigStack for Side Pot 1!
        eng.communityCards = ['Ts', 'Js', 'Qs', '2c', '3d'];
        // Replace top of deck so burn + flop/turn/river yield Ts Js Qs 2c 3d!
        // Deck pops from end: burn1, flop1, flop2, flop3, burn2, turn, burn3, river
        eng.communityCards = [];
        eng.deck.push('3d', '7c', '2c', '8c', 'Qs', 'Js', 'Ts', '9c');

        eng.players[0].holeCards = ['As', 'Ks']; // Royal Flush! (wins Main Pot)
        eng.players[1].holeCards = ['Qd', 'Qh']; // Three Queens! (wins Side Pot 1)
        eng.players[2].holeCards = ['Ad', 'Ac']; // Pair of Aces (gets uncalled 700 back, loses Side Pot 1)
        eng.players[3].holeCards = ['4h', '7d']; // Folds

        // Play preflop around the table:
        // Everyone except Folder goes All-In; Folder puts 50 in then folds when facing 1000!
        let safety = 0;
        while (eng.phase === 'playing' && safety++ < 12) {
          const actor = eng.players[eng.actingSeat];
          if (actor.id === 'P_4') {
            if (eng.currentBet <= 20) {
              assert(eng.applyPlayerAction(actor.id, { type: 'raise', amount: 50 }, 3100).ok);
            } else {
              assert(eng.applyPlayerAction(actor.id, { type: 'fold' }, 3200).ok);
            }
          } else {
            assert(eng.applyPlayerAction(actor.id, { type: 'allin' }, 3150).ok);
          }
        }

        assertEqual(eng.phase, 'hand_end', 'Hand resolved via All-In Runout');
        assertEqual(eng.communityCards.length, 5, 'All 5 community cards dealt');

        // Expected chip math:
        // Total chips before hand = 100 + 300 + 1000 + 1000 = 2400
        // Folder committed 50 and folded (950 left).
        // Main Pot (up to 100 level): Shorty(100) + Mid(100) + Big(100) + Folder(50) = 350 -> won by Shorty!
        // Side Pot 1 (100..300 level): Mid(200) + Big(200) = 400 -> won by MidStack!
        // Uncalled top slice (300..1000): Big(700) refunded directly to BigStack!
        assertEqual(eng.players[0].chips, 350, 'Shorty wins 350 Main Pot');
        assertEqual(eng.players[1].chips, 400, 'MidStack wins 400 Side Pot 1');
        assertEqual(eng.players[2].chips, 700, 'BigStack refunded 700 uncalled overbet');
        assertEqual(eng.players[3].chips, 950, 'Folder keeps remaining 950');
      }
    },
    {
      name: 'Direct Chip Gifting (Mid-Hand Pending + 0-Chip Player Rescue) & Anti-Cheat View',
      fn: async () => {
        const eng = new PokerHostEngine({ id: 'H_1', name: 'Clara' });
        eng.addOrReconnectPlayer({ id: 'P_2', name: 'David' });
        eng.addOrReconnectPlayer({ id: 'P_3', name: ' Elena' });
        eng.startMatch(5000);

        // Anti-cheat check: Clara sees her own cards, NOT David's or Elena's!
        const claraView = eng.getViewForPlayer('H_1', 5010);
        assert(!claraView.players[0].cards.includes('??'), 'Clara sees own cards');
        assertEqual(claraView.players[1].cards[0], '??', 'Opponent card 0 hidden');
        assertEqual(claraView.players[1].cards[1], '??', 'Opponent card 1 hidden');

        // Mid-hand transfer: Clara sends 200 chips to David while hand is playing
        const claraBefore = eng.players[0].chips;
        const trMid = eng.transferChips('H_1', 'P_2', 200, 5100);
        assert(trMid.ok && trMid.immediate === false, 'Mid-hand transfer queued for next hand');
        assertEqual(eng.players[0].chips, claraBefore - 200, 'Deducted immediately from donor uncommitted stack');
        assertEqual(eng.players[1].pendingChips, 200, 'Held in recipient pendingChips');

        // Fold out the hand so hand_end triggers pendingChips flush
        while (eng.phase === 'playing') {
          const actor = eng.players[eng.actingSeat];
          eng.applyPlayerAction(actor.id, { type: 'fold' }, 5200);
        }
        assertEqual(eng.phase, 'hand_end');
        assertEqual(eng.players[1].pendingChips, 0, 'Pending chips flushed on hand end');

        // Simulate Elena busting to 0 chips while Clara & David still have chips
        eng.players[2].chips = 0;
        const rescue = eng.transferChips('P_2', 'P_3', 300, 5300);
        assert(rescue.ok && rescue.immediate === true, 'Inter-hand rescue is immediate');
        assertEqual(eng.players[2].chips, 300, 'Elena rescued to 300 chips');

        eng.startNextHand(6000);
        assertEqual(eng.players[2].inHand, true, 'Rescued player is dealt into the next hand!');
      }
    },
    {
      name: 'Host Manual Abort (Fair Mid-Hand Refund) & 6-Player Network Routing',
      fn: async () => {
        // In-memory MQTT broker mock for 6 players (1 Host + 5 Guests)
        const bus = new Map();
        const makeMockTransport = () => {
          const handlers = {};
          const subs = new Set();
          const client = {
            on(ev, fn) { handlers[ev] = fn; return client; },
            subscribe(topic, _o, cb) {
              subs.add(topic);
              if (!bus.has(topic)) bus.set(topic, new Set());
              bus.get(topic).add(client);
              if (cb) setTimeout(() => cb(null), 0);
            },
            publish(topic, payload) {
              const set = bus.get(topic);
              if (!set) return;
              for (const c of set) {
                if (c._deliver) setTimeout(() => c._deliver(topic, payload), 0);
              }
            },
            end() {
              for (const t of subs) bus.get(t)?.delete(client);
              subs.clear();
            },
            _deliver(t, p) { if (handlers.message) handlers.message(t, p); }
          };
          setTimeout(() => handlers.connect && handlers.connect(), 0);
          return client;
        };

        const code = 'LUX99';
        const hostEngine = new PokerHostEngine({ id: 'H_HOST', name: 'Host' });
        const guestViews = new Map();

        const hostNet = new PokerNet({
          code,
          isHost: true,
          playerId: 'H_HOST',
          name: 'Host',
          createTransport: (url) => (url.includes('emqx') ? makeMockTransport() : null),
          onMessage: (type, payload, sender) => {
            if (type === 'join') {
              hostEngine.addOrReconnectPlayer({ id: sender, name: payload.name });
              for (const p of hostEngine.players) {
                if (p.id !== 'H_HOST') hostNet.sendToPeer(p.id, 'state', hostEngine.getViewForPlayer(p.id));
              }
            }
          }
        });

        const guests = [];
        for (let i = 1; i <= 5; i++) {
          const gid = `P_G${i}`;
          guests.push(new PokerNet({
            code,
            isHost: false,
            playerId: gid,
            name: `Gast_${i}`,
            createTransport: (url) => (url.includes('emqx') ? makeMockTransport() : null),
            onMessage: (type, payload) => {
              if (type === 'state') guestViews.set(gid, payload);
            }
          }));
        }

        await new Promise(r => setTimeout(r, 80));
        assertEqual(hostEngine.players.length, 6, 'All 6 players seated');

        hostEngine.startMatch(9000);
        for (const p of hostEngine.players) {
          if (p.id !== 'H_HOST') hostNet.sendToPeer(p.id, 'state', hostEngine.getViewForPlayer(p.id));
        }
        await new Promise(r => setTimeout(r, 50));

        // Verify Guest 1 only knows Guest 1's cards and NOT Guest 2's cards!
        const g1View = guestViews.get('P_G1');
        assert(g1View && g1View.phase === 'playing', 'Guest 1 received live game state');
        const g1Self = g1View.players.find(p => p.id === 'P_G1');
        const g2Other = g1View.players.find(p => p.id === 'P_G2');
        assert(!g1Self.cards.includes('??'), 'Guest 1 sees own private cards');
        assertEqual(g2Other.cards[0], '??', 'Guest 2 cards stay hidden from Guest 1');

        // Place a raise mid-hand, then execute Host Immediate Manual Abort -> verify 1,500 * 6 = 9,000 total chips refunded!
        const actor = hostEngine.players[hostEngine.actingSeat];
        hostEngine.applyPlayerAction(actor.id, { type: 'raise', amount: 120 }, 9100);
        const abortRes = hostEngine.abortMatch('immediate', 9200);
        assert(abortRes.ok, 'Immediate abort succeeded');
        assertEqual(hostEngine.phase, 'match_over');
        assertEqual(hostEngine.matchSummary.reason, 'manual');

        const totalChipsAfterAbort = hostEngine.players.reduce((s, p) => s + p.chips, 0);
        assertEqual(totalChipsAfterAbort, STARTING_CHIPS * 6, 'Every mid-hand bet was fairly refunded');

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

// Allow direct Node CLI execution: `node TexasHoldemPoker/tests/unit.test.mjs`
if (typeof process !== 'undefined' && process.versions?.node) {
  runAllTests()
    .then((res) => {
      for (const r of res) console.log(`PASS: ${r.name}`);
      console.log(`All ${res.length} test suites passed!`);
    })
    .catch((err) => {
      console.error('TEST FAILURE:', err);
      process.exit(1);
    });
}
