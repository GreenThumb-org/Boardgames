// ThumbPhone – Isomorphic Unit & Large-Lobby Stress Tests (Browser & Node.js)
import {
  ThumbPhoneHostEngine,
  getBookIndexForSeat,
  getSeatForBook,
  resolveTotalSteps
} from '../js/engine.js';
import { ThumbPhoneNet } from '../js/net.js';
import {
  simplifyFlatPoints,
  scanlineFloodFill,
  renderDrawingEntry
} from '../js/canvas.js';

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
      name: 'Latin-Square Book Routing (2, 3, 7, 15, 32 & 64 Players)',
      fn: async () => {
        for (const n of [2, 3, 4, 7, 15, 32, 64]) {
          const steps = resolveTotalSteps(n, { mode: 'classic', chainLength: 'auto', drawSeconds: 75 });
          assert(steps >= 3, `Expected >=3 steps for N=${n}, got ${steps}`);

          for (let s = 0; s < steps; s++) {
            const assignedBooks = new Set();
            for (let seat = 0; seat < n; seat++) {
              const b = getBookIndexForSeat(seat, s, n);
              assert(b >= 0 && b < n, 'Book index in bounds');
              assignedBooks.add(b);
              assertEqual(getSeatForBook(b, s, n), seat, 'Inverse seat lookup');
            }
            assertEqual(assignedBooks.size, n, `Step ${s} for N=${n} must cover all ${n} books`);
          }

          if (n >= 4) {
            for (let seat = 0; seat < n; seat++) {
              const seenByPlayer = new Set();
              for (let s = 0; s < steps; s++) {
                const b = getBookIndexForSeat(seat, s, n);
                assert(!seenByPlayer.has(b), `Player ${seat} saw book ${b} twice at N=${n}`);
                seenByPlayer.add(b);
              }
            }
          }
        }
      }
    },
    {
      name: '45-Player Match + Late Spectator #46 + Reconnect + Showtime Reveal',
      fn: async () => {
        const engine = new ThumbPhoneHostEngine({ id: 'H_HOST', name: 'HostLeo' });
        for (let i = 2; i <= 45; i++) {
          const res = engine.addOrReconnectPlayer({ id: `P_${i}`, name: `Spieler_${i}` });
          assertEqual(res.role, 'player');
        }
        assertEqual(engine.players.length, 45);

        engine.updateSettings({ mode: 'classic', chainLength: 'auto', drawSeconds: 75 });
        engine.startMatch(1000);
        assertEqual(engine.phase, 'playing');
        assertEqual(engine.books.length, 45);
        assertEqual(engine.totalSteps, 7);

        // Late joiner #46 joins mid-match -> spectator without cap limit
        const late = engine.addOrReconnectPlayer({ id: 'P_LATE_46', name: 'Nachzügler' });
        assertEqual(late.role, 'spectator');
        assertEqual(engine.spectators.length, 1);

        // Player 10 briefly disconnects, then reconnects on step 1
        engine.markOffline('P_10');
        assertEqual(engine.players.find(p => p.id === 'P_10').online, false);

        for (let step = 0; step < engine.totalSteps; step++) {
          assertEqual(engine.phase, 'playing');
          assertEqual(engine.step, step);

          if (step === 1) {
            const rec = engine.addOrReconnectPlayer({ id: 'P_10', name: 'Spieler_10' });
            assertEqual(rec.reconnected, true);
            assertEqual(rec.role, 'player');
          }

          for (const p of engine.players) {
            if (!p.online) continue;
            const task = engine.getTaskForPlayer(p.id);
            assert(!!task, 'Task must exist');
            if (task.taskType === 'prompt') {
              engine.submitForPlayer(p.id, { ready: true, text: `Startsatz von ${p.name}` });
            } else if (task.taskType === 'draw') {
              engine.submitForPlayer(p.id, {
                ready: true,
                ops: [{ t: 'bg', c: '#fbfcf8' }, { t: 'path', c: '#131917', w: 8, pts: [10, 10, 200, 150, 420, 310] }]
              });
            } else {
              engine.submitForPlayer(p.id, { ready: true, text: `Tipp von ${p.name} in Schritt ${step}` });
            }
          }
        }

        assertEqual(engine.phase, 'reveal');
        for (const b of engine.books) {
          assertEqual(b.entries.length, 7);
          assertEqual(b.entries[0].type, 'prompt');
          assertEqual(b.entries[1].type, 'draw');
          assertEqual(b.entries[2].type, 'guess');
        }

        engine.toggleReaction('P_2', 0, 1, 'laugh');
        engine.toggleReaction('P_3', 0, 1, 'laugh');
        engine.toggleReaction('P_4', 0, 1, 'art');
        const rCounts = engine.getEntryReactions(0, 1);
        assertEqual(rCounts.laugh, 2);
        assertEqual(rCounts.art, 1);

        let guard = 0;
        while (!engine.revealFinished && guard < 500) {
          engine.advanceReveal();
          guard++;
        }
        assertEqual(engine.revealFinished, true);
        const hof = engine.computeHallOfFame();
        assert(hof.length >= 1 && hof[0].total === 3, 'Hall of Fame computes top reacted entries');

        // Return to lobby promotes spectator #46 -> 46 active players
        engine.returnToLobby();
        assertEqual(engine.phase, 'lobby');
        assertEqual(engine.players.length, 46);
        assertEqual(engine.spectators.length, 0);
      }
    },
    {
      name: 'Network Subtopic Isolation & 42 KB Chunked Drawing Reassembly',
      fn: async () => {
        class MockMqttBus {
          constructor() { this.subs = new Map(); }
          connect() { return new MockClient(this); }
          publish(topic, msg) {
            const set = this.subs.get(topic);
            if (!set) return;
            for (const c of set) c._emit('message', topic, msg);
          }
        }
        class MockClient {
          constructor(bus) {
            this.bus = bus;
            this.connected = true;
            this.handlers = {};
            queueMicrotask(() => this._emit('connect'));
          }
          on(ev, fn) { (this.handlers[ev] ||= []).push(fn); }
          _emit(ev, ...args) { for (const fn of this.handlers[ev] || []) fn(...args); }
          subscribe(topic, _opts, cb) {
            if (!this.bus.subs.has(topic)) this.bus.subs.set(topic, new Set());
            this.bus.subs.get(topic).add(this);
            if (cb) cb(null);
          }
          publish(topic, payload) { this.bus.publish(topic, payload); }
          end() {
            this.connected = false;
            for (const set of this.bus.subs.values()) set.delete(this);
          }
        }

        const bus = new MockMqttBus();
        const createTransport = (url) => (url.startsWith('wss://broker.emqx') ? bus.connect() : null);

        const hostReceived = [];
        const g1Received = [];
        const g2Received = [];

        const hostNet = new ThumbPhoneNet({
          code: 'TEST9', isHost: true, playerId: 'H_1', name: 'Host',
          createTransport, onMessage: (m) => hostReceived.push(m)
        });
        const g1Net = new ThumbPhoneNet({
          code: 'TEST9', isHost: false, playerId: 'G_1', name: 'Anna',
          createTransport, onMessage: (m) => g1Received.push(m)
        });
        const g2Net = new ThumbPhoneNet({
          code: 'TEST9', isHost: false, playerId: 'G_2', name: 'Ben',
          createTransport, onMessage: (m) => g2Received.push(m)
        });

        await new Promise(r => setTimeout(r, 40));

        hostNet.sendToPlayer('G_1', { type: 'welcome', hello: 1 });
        hostNet.sendToPlayer('G_2', { type: 'welcome', hello: 2 });
        await new Promise(r => setTimeout(r, 25));

        assertEqual(g1Received.filter(m => m.type === 'welcome').length, 1);
        assertEqual(g2Received.filter(m => m.type === 'welcome').length, 1);

        const bigOps = Array.from({ length: 450 }, (_, i) => ({
          t: 'path', c: '#16a34a', w: 8,
          pts: [i, 10, i + 15, 80, i + 30, 190, i + 45, 310, i + 60, 420]
        }));
        assert(JSON.stringify(bigOps).length > 35000, 'Payload exceeds 35 KB');

        const g2Before = g2Received.length;
        g1Net.sendToHost({ type: 'submit', step: 1, ready: true, ops: bigOps });
        await new Promise(r => setTimeout(r, 25));

        const subMsg = hostReceived.find(m => m.type === 'submit' && m.from === 'G_1');
        assert(!!subMsg, 'Host reassembled chunked 42 KB drawing');
        assertEqual(subMsg.ops.length, 450);
        assertEqual(g2Received.length, g2Before, 'Guest 2 isolated from Guest 1 upload');

        hostNet.close();
        g1Net.close();
        g2Net.close();
      }
    },
    {
      name: 'Vector Simplification & Scanline Flood-Fill Canvas Rendering',
      fn: async () => {
        const noisy = [];
        for (let x = 0; x <= 200; x += 2) {
          noisy.push(x, 100 + Math.sin(x * 0.01) * 0.3);
        }
        const simplified = simplifyFlatPoints(noisy, 1.15);
        assert(simplified.length <= 8, `Expected <=8 coords, got ${simplified.length}`);

        if (typeof document !== 'undefined') {
          const cv = document.createElement('canvas');
          renderDrawingEntry(cv, {
            ops: [
              { t: 'bg', c: '#fbfcf8' },
              { t: 'rect', c: '#131917', w: 6, f: 0, x1: 100, y1: 100, x2: 300, y2: 300 },
              { t: 'fill', c: '#16a34a', x: 200, y: 200 }
            ]
          });
          const ctx = cv.getContext('2d');
          const inside = ctx.getImageData(200, 200, 1, 1).data;
          const outside = ctx.getImageData(50, 50, 1, 1).data;
          // Inside rectangle must be green (#16a34a -> R=22, G=163, B=74)
          assertEqual(inside[0], 22, 'Flood fill R inside');
          assertEqual(inside[1], 163, 'Flood fill G inside');
          // Outside rectangle must remain paper (#fbfcf8 -> R=251)
          assertEqual(outside[0], 251, 'Paper untouched outside rect');
        }
      }
    }
  ];

  const results = [];
  let passed = 0;
  let failed = 0;

  for (const s of suites) {
    const t0 = performance.now();
    try {
      await s.fn();
      passed += 1;
      results.push({ name: s.name, status: 'pass', durationMs: Math.round(performance.now() - t0) });
    } catch (err) {
      failed += 1;
      results.push({
        name: s.name,
        status: 'fail',
        durationMs: Math.round(performance.now() - t0),
        error: err && err.stack ? err.stack : String(err)
      });
    }
  }

  return { passed, failed, total: suites.length, results };
}

// Auto-run when executed directly under Node.js CLI
if (typeof window === 'undefined') {
  runAllTests().then((res) => {
    for (const r of res.results) {
      console.log(`[${r.status.toUpperCase()}] ${r.name} (${r.durationMs}ms)`);
      if (r.error) console.error(r.error);
    }
    if (res.failed > 0) process.exit(1);
  });
}
