import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const GTFreeJoin = require('../free-join.js');

const {
  OPEN_ROOMS_PREFIX,
  BJ_TABLES_PREFIX,
  OpenRoomsDirectory,
  OpenRoomPublisher
} = GTFreeJoin;

// Simple in-memory mock MQTT broker supporting retained messages & wildcard (+ / +/+) subscriptions
function createMockBroker() {
  const retained = new Map();
  const subscribers = [];

  function topicMatches(pattern, topic) {
    const pParts = pattern.split('/');
    const tParts = topic.split('/');
    if (pParts.length !== tParts.length) return false;
    for (let i = 0; i < pParts.length; i++) {
      if (pParts[i] !== '+' && pParts[i] !== tParts[i]) return false;
    }
    return true;
  }

  return {
    retained,
    createClient() {
      const handlers = { connect: [], message: [], close: [], error: [] };
      const subs = new Set();
      const client = {
        connected: true,
        on(ev, fn) {
          if (handlers[ev]) handlers[ev].push(fn);
          if (ev === 'connect') fn();
        },
        subscribe(pattern) {
          subs.add(pattern);
          for (const [t, val] of retained.entries()) {
            if (topicMatches(pattern, t)) {
              handlers.message.forEach((fn) => fn(t, val));
            }
          }
        },
        publish(topic, payload, opts = {}) {
          if (opts.retain) {
            if (!payload) retained.delete(topic);
            else retained.set(topic, payload);
          }
          for (const sub of subscribers) {
            for (const pat of sub.subs) {
              if (topicMatches(pat, topic)) {
                sub.handlers.message.forEach((fn) => fn(topic, payload));
              }
            }
          }
        },
        end() {
          client.connected = false;
        }
      };
      subscribers.push({ subs, handlers });
      return client;
    }
  };
}

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Universal Free Join (shared/free-join.js) unit tests...');

test('Publisher publishes with retain:true so late-joining directory sees room instantly', () => {
  const broker = createMockBroker();
  let now = 1_000_000;
  const pub = new OpenRoomPublisher({
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    heartbeatMs: 60000
  });

  pub.publish({
    code: 'ABCDE',
    folder: 'Pascheln',
    title: 'Pascheln',
    hostName: 'Ben',
    playerCount: 1,
    maxPlayers: 6
  });

  assert.ok(broker.retained.has(`${OPEN_ROOMS_PREFIX}Pascheln/ABCDE`));

  // Late subscriber opens index.html AFTER room was already created -> receives immediately!
  let latest = [];
  const dir = new OpenRoomsDirectory({
    folder: null,
    includeBlackjack: true,
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    onUpdate: (rooms) => { latest = rooms; }
  });

  assert.equal(latest.length, 1);
  assert.equal(latest[0].folder, 'Pascheln');
  assert.equal(latest[0].code, 'ABCDE');
  assert.equal(latest[0].hostName, 'Ben');
  assert.equal(latest[0].playerCount, 1);
  assert.equal(latest[0].maxPlayers, 6);

  pub.destroy();
  dir.destroy();
});

test('Hub directory merges universal rooms AND Blackjack Salon tables cleanly', () => {
  const broker = createMockBroker();
  const now = 2_000_000;
  const pub = new OpenRoomPublisher({
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    heartbeatMs: 60000
  });

  pub.publish({ code: 'TRK12', folder: 'TrickyTowers', title: 'Tricky Towers', hostName: 'Lea', playerCount: 2, maxPlayers: 4 });

  // Simulate Blackjack Salon publishing to greenthumb-blackjack-tables-v1/BJ999
  const bjClient = broker.createClient();
  bjClient.publish(
    `${BJ_TABLES_PREFIX}BJ999`,
    JSON.stringify({ code: 'BJ999', tableName: 'Smaragd Salon', hostName: 'Max', playerCount: 3, maxPlayers: 6, isOpen: true, ts: now }),
    { qos: 0, retain: true }
  );

  let hubRooms = [];
  const hubDir = new OpenRoomsDirectory({
    folder: null,
    includeBlackjack: true,
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    onUpdate: (r) => { hubRooms = r; }
  });

  assert.equal(hubRooms.length, 2);
  assert.equal(hubRooms[0].folder, 'Blackjack'); // Sorted by playerCount desc (3 > 2)
  assert.equal(hubRooms[1].folder, 'TrickyTowers');

  // Single-game lobby directory only sees its own game!
  let ttRooms = [];
  const ttDir = new OpenRoomsDirectory({
    folder: 'TrickyTowers',
    includeBlackjack: false,
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    onUpdate: (r) => { ttRooms = r; }
  });

  assert.equal(ttRooms.length, 1);
  assert.equal(ttRooms[0].code, 'TRK12');

  pub.destroy();
  hubDir.destroy();
  ttDir.destroy();
});

test('Visibility toggle (Privat vs Offen) & clear() remove retained listing immediately', () => {
  const broker = createMockBroker();
  const now = 3_000_000;
  const pub = new OpenRoomPublisher({
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    heartbeatMs: 60000
  });

  let rooms = [];
  const dir = new OpenRoomsDirectory({
    folder: 'Flottenkampf',
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    onUpdate: (r) => { rooms = r; }
  });

  pub.publish({ code: 'SHIP1', folder: 'Flottenkampf', title: 'Flottenkampf', hostName: 'Ben', playerCount: 1, maxPlayers: 4 });
  assert.equal(rooms.length, 1);

  // Switch to Privat -> immediately removed from broker & directory
  pub.setPublic(false);
  assert.equal(rooms.length, 0);
  assert.equal(broker.retained.has(`${OPEN_ROOMS_PREFIX}Flottenkampf/SHIP1`), false);

  // Switch back to Offen -> re-appears immediately
  pub.setPublic(true);
  assert.equal(rooms.length, 1);

  // Match starts -> clear() removes listing
  pub.clear();
  assert.equal(rooms.length, 0);
  assert.equal(broker.retained.has(`${OPEN_ROOMS_PREFIX}Flottenkampf/SHIP1`), false);

  pub.destroy();
  dir.destroy();
});

test('TTL expiration and full rooms (playerCount >= maxPlayers) are filtered out', () => {
  const broker = createMockBroker();
  let now = 4_000_000;
  const pub = new OpenRoomPublisher({
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    heartbeatMs: 60000
  });

  let rooms = [];
  const dir = new OpenRoomsDirectory({
    folder: 'StickBrawl',
    createTransport: () => broker.createClient(),
    nowFn: () => now,
    onUpdate: (r) => { rooms = r; }
  });

  pub.publish({ code: 'BRAWL', folder: 'StickBrawl', title: 'Stick Brawl', hostName: 'Ben', playerCount: 2, maxPlayers: 4 });
  assert.equal(rooms.length, 1);

  // Room becomes full (4/4) -> hidden from Free Join
  pub.update({ playerCount: 4 });
  assert.equal(rooms.length, 0);

  // Seat frees up (3/4) -> visible again
  pub.update({ playerCount: 3 });
  assert.equal(rooms.length, 1);

  // Advance clock beyond 32s TTL -> pruned!
  now += 35000;
  dir._pruneStale();
  assert.equal(rooms.length, 0);

  pub.destroy();
  dir.destroy();
});

console.log(`\nAll ${passed} Universal Free Join tests passed!`);
