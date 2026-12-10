// StickBrawl – Comprehensive Unit & Integration Test Suite (Pure ESM, zero external deps)
// Run with: node StickBrawl/tests/unit.test.mjs

import assert from 'node:assert/strict';
import { WEAPONS, pickRandomDropWeapon } from '../js/weapons.js';
import { LEVELS, WORLD_W, VOID_Y, cloneLevelPlatforms } from '../js/levels.js';
import {
  StickBrawlEngine,
  MAX_HP,
  MAX_PLAYERS,
  MAX_DROP_FALL_SPEED,
  JUMP_VY,
  WALL_JUMP_VX,
  WALL_JUMP_VY
} from '../js/engine.js';
import { StickNetClient, generateRoomCode } from '../js/net.js';

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed += 1;
    console.error(`  FAIL  ${name}\n        ${err.stack || err.message}`);
  }
}

function makeTwoPlayerEngine(startLevelIndex = 0, winTarget = 3) {
  let seed = 42;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 0x100000000;
  };
  const eng = new StickBrawlEngine({ winTarget, rng });
  eng.syncPlayers([
    { id: 'p1', name: 'Gold', slot: 0, isBot: false },
    { id: 'p2', name: 'Cyan', slot: 1, isBot: false }
  ]);
  eng.startMatch({ winTarget, startLevelIndex });
  return eng;
}

console.log('Running StickBrawl unit tests...\n');

await test('1. All 10 Landfall-inspired weapons exist & pickRandomDropWeapon excludes fists', () => {
  const expected = ['fists', 'pistol', 'shotgun', 'smg', 'railgun', 'rocket', 'minigun', 'katana', 'disc', 'snake'];
  assert.equal(Object.keys(WEAPONS).length, 10);
  for (const id of expected) {
    assert.ok(WEAPONS[id], `Missing weapon: ${id}`);
    assert.ok(WEAPONS[id].name && WEAPONS[id].kind);
  }
  const seen = new Set();
  for (let i = 0; i < 200; i++) {
    const id = pickRandomDropWeapon(() => (i * 0.00499) % 1);
    assert.notEqual(id, 'fists', 'fists must never be sky-dropped');
    assert.ok(WEAPONS[id], `Invalid dropped weapon: ${id}`);
    seen.add(id);
  }
  assert.equal(seen.size, 9, 'All 9 droppable weapons should be reachable');
});

await test('2. All 8 arenas have valid platforms, 4 spawns & isolated cloneLevelPlatforms', () => {
  assert.equal(LEVELS.length, 8);
  const ids = new Set();
  for (const lvl of LEVELS) {
    assert.ok(lvl.id && lvl.name);
    assert.ok(!ids.has(lvl.id), `Duplicate level id: ${lvl.id}`);
    ids.add(lvl.id);
    assert.ok(Array.isArray(lvl.platforms) && lvl.platforms.length >= 3);
    assert.equal(lvl.spawns.length, 4, `${lvl.id} must have 4 spawns`);
    const cloned = cloneLevelPlatforms(lvl);
    assert.equal(cloned.length, lvl.platforms.length);
    cloned[0].x += 999;
    assert.notEqual(lvl.platforms[0].x, cloned[0].x, 'cloneLevelPlatforms must not mutate definition');
  }
});

await test('3. Physics: gravity landing, double-jump, wall-jump, bounce pad, ice, moving platforms & ring-out', () => {
  // Gravity landing & double-jump on pillars (index 0)
  const eng = makeTwoPlayerEngine(0);
  const p1 = eng.players.get('p1');
  let now = 1000;
  for (let i = 0; i < 30; i++) {
    now += 16;
    eng.step(0.016, {}, now);
  }
  assert.equal(p1.grounded, true, 'p1 should land on starting platform');
  assert.equal(p1.jumpsLeft, 2);

  // First jump
  now += 16;
  eng.step(0.016, { p1: { jump: true } }, now);
  assert.ok(p1.vy <= JUMP_VY + 40, 'First jump should apply JUMP_VY');
  assert.equal(p1.jumpsLeft, 1);

  // Mid-air double jump
  now += 16;
  eng.step(0.016, { p1: { jump: true } }, now);
  assert.equal(p1.jumpsLeft, 0);

  // Wall-jump
  p1.grounded = false;
  p1.wallDir = -1;
  p1.jumpsLeft = 0;
  now += 16;
  eng.step(0.016, { p1: { jump: true } }, now);
  assert.ok(p1.vx >= WALL_JUMP_VX - 20, 'Wall jump off left wall should push right');
  assert.ok(p1.vy <= WALL_JUMP_VY + 40);

  // Bounce pad on 'bounce' arena (index 2)
  const bounceIdx = LEVELS.findIndex((l) => l.id === 'bounce');
  const engB = makeTwoPlayerEngine(bounceIdx);
  const bp = engB.players.get('p1');
  const pad = engB.levelDef.bouncePads[0];
  bp.x = pad.x + pad.w / 2;
  bp.y = pad.y - 24;
  bp.vy = 100;
  engB.step(0.016, {}, 2000);
  assert.ok(bp.vy < -700, `Bounce pad should launch player upward, got vy=${bp.vy}`);

  // Moving platforms on 'elevators' arena
  const elevIdx = LEVELS.findIndex((l) => l.id === 'elevators');
  const engE = makeTwoPlayerEngine(elevIdx);
  const moving = engE.platforms.find((pl) => pl.moveAxis);
  assert.ok(moving, 'elevators arena should have a moving platform');
  const origX = moving.x;
  const origY = moving.y;
  for (let i = 0; i < 20; i++) engE.step(0.02, {}, 3000 + i * 20);
  assert.ok(moving.x !== origX || moving.y !== origY, 'Moving platform should move over time');

  // Ice arena low friction
  const iceIdx = LEVELS.findIndex((l) => l.id === 'ice');
  const engI = makeTwoPlayerEngine(iceIdx);
  const ip = engI.players.get('p1');
  for (let i = 0; i < 25; i++) engI.step(0.016, {}, 4000 + i * 16);
  assert.equal(ip.onIce, true, 'Player standing on ice platform should have onIce=true');

  // Ring-out KO
  ip.y = VOID_Y + 20;
  engI.step(0.016, {}, 5000);
  assert.equal(ip.alive, false, 'Falling below VOID_Y must KO player');
  assert.equal(engI.phase, 'round_over');
});

await test('4. Combat: shotgun recoil, rocket explosion & destructible block shattering', () => {
  const eng = makeTwoPlayerEngine(0); // pillars has destructible center bridge
  const p1 = eng.players.get('p1');
  const p2 = eng.players.get('p2');
  // Place p1 on left platform aiming right at destructible center block
  p1.x = 400; p1.y = 490; p1.vx = 0; p1.vy = 0;
  p2.x = 950; p2.y = 490; // safe away from blast
  p1.weaponId = 'shotgun';
  p1.ammo = 6;

  // Fire shotgun right -> should produce leftward recoil & 6 pellets
  eng.step(0.016, { p1: { fire: true, aimAngle: 0 } }, 2000);
  assert.ok(p1.vx < -200, `Shotgun should apply strong backward recoil, got vx=${p1.vx}`);
  assert.equal(p1.ammo, 5);
  assert.equal(eng.projectiles.length, 6);

  // Now test rocket shattering destructible block
  const block = eng.platforms.find((pl) => pl.destructible);
  assert.ok(block && !block.destroyed);
  eng.projectiles = [];
  p1.weaponId = 'rocket';
  p1.ammo = 4;
  p1.x = block.x - 40;
  p1.y = block.y - 34;
  p1.vx = 0; p1.vy = 0;
  eng.step(0.016, { p1: { fire: true, aimAngle: 0.45 } }, 4000);
  assert.equal(eng.projectiles.length, 1);
  assert.equal(eng.projectiles[0].kind, 'rocket');
  for (let i = 0; i < 25; i++) {
    eng.step(0.016, {}, 4016 + i * 16);
  }
  assert.equal(block.destroyed, true, 'Rocket explosion should shatter destructible block');
});

await test('5. Bullet Deflection Parry reflects projectile & increments deflects', () => {
  const eng = makeTwoPlayerEngine(0);
  const p1 = eng.players.get('p1');
  const p2 = eng.players.get('p2');
  p1.x = 300; p1.y = 490;
  p2.x = 420; p2.y = 490;
  p1.weaponId = 'pistol';
  p1.ammo = 10;

  let now = 2000;
  // p1 shoots right, p2 activates block/parry
  eng.step(0.016, {
    p1: { fire: true, aimAngle: 0 },
    p2: { block: true, aimAngle: Math.PI }
  }, now);
  assert.ok(p2.blockingUntil > now, 'p2 should be in active block/parry window');
  assert.equal(eng.projectiles.length, 1);
  assert.equal(eng.projectiles[0].ownerId, 'p1');

  // Step until bullet reaches p2 and gets deflected
  let deflected = false;
  for (let i = 0; i < 15; i++) {
    now += 16;
    eng.step(0.016, {}, now);
    if (p2.deflects > 0) {
      deflected = true;
      break;
    }
  }
  assert.equal(deflected, true, 'Parrying should deflect incoming bullet');
  assert.equal(p2.hp, MAX_HP, 'Deflected bullet must not damage parrying player');
  assert.ok(eng.slowMoTimer > 0, 'Deflect should trigger brief slow-mo impact');
  const proj = eng.projectiles[0];
  if (proj) {
    assert.equal(proj.ownerId, 'p2', 'Deflected bullet ownership should transfer to p2');
    assert.ok(proj.vx < 0, 'Deflected bullet should fly back toward p1');
  }
});

await test('6. Katana slices bullets, Disc ricochets, Snake homes, Throw & Ammo exhaustion revert to fists', () => {
  const eng = makeTwoPlayerEngine(0);
  const p1 = eng.players.get('p1');
  const p2 = eng.players.get('p2');
  p1.x = 300; p1.y = 490;
  p2.x = 800; p2.y = 490;

  // Katana slices & deflects an incoming bullet right in front of p1
  p1.weaponId = 'katana';
  p1.ammo = 10;
  eng.projectiles.push({
    id: 999,
    kind: 'bullet',
    ownerId: 'p2',
    x: p1.x + 30,
    y: p1.y - 6,
    vx: -500,
    vy: 0,
    damage: 20,
    knockback: 200,
    radius: 4,
    color: '#fff',
    life: 2
  });
  eng.step(0.016, { p1: { fire: true, aimAngle: 0 } }, 2000);
  assert.equal(p1.deflects, 1, 'Katana swing should deflect nearby enemy bullet');
  assert.equal(eng.projectiles[0].ownerId, 'p1', 'Katana-deflected bullet should change owner to p1');
  assert.ok(eng.projectiles[0].vx > 0, 'Katana-deflected bullet should reverse direction');

  // Disc ricochets off platform
  eng.projectiles = [];
  p1.weaponId = 'disc';
  p1.ammo = 5;
  p1.x = 300; p1.y = 460;
  eng.step(0.016, { p1: { fire: true, aimAngle: Math.PI / 2 } }, 4000);
  assert.equal(eng.projectiles.length, 1);
  const disc = eng.projectiles[0];
  const initialBounces = disc.bouncesLeft;
  for (let i = 0; i < 12; i++) eng.step(0.016, {}, 4016 + i * 16);
  assert.ok(disc.bouncesLeft < initialBounces, 'Sawblade disc should bounce off platform');
  assert.ok(disc.vy < 0, 'Sawblade disc should reflect upward after hitting floor');

  // Homing Snake accelerates toward p2
  eng.projectiles = [];
  p1.weaponId = 'snake';
  p1.ammo = 1; // also tests ammo exhaustion!
  p1.x = 300; p1.y = 480;
  p2.x = 880; p2.y = 480;
  eng.step(0.016, { p1: { fire: true, aimAngle: 0 } }, 6000);
  assert.equal(p1.weaponId, 'fists', 'Exhausting last ammo should revert weapon to fists');
  const snake = eng.projectiles.find((pr) => pr.kind === 'snake');
  assert.ok(snake, 'Snake launcher should spawn a snake projectile');
  const sx0 = snake.x;
  for (let i = 0; i < 15; i++) eng.step(0.016, {}, 6016 + i * 16);
  assert.ok(snake.x > sx0, 'Snake should move toward enemy on the right');

  // Weapon throwing
  p1.weaponId = 'pistol';
  p1.ammo = 10;
  const dropsBefore = eng.drops.length;
  eng.step(0.016, { p1: { throwW: true, aimAngle: 0 } }, 8000);
  assert.equal(p1.weaponId, 'fists', 'Throwing weapon should revert player to fists');
  assert.equal(eng.drops.length, dropsBefore + 1, 'Throwing weapon should spawn a drop');
});

await test('7. Bot AI computes valid inputs & runs multi-second bot-vs-bot match cleanly', () => {
  const eng = new StickBrawlEngine({ winTarget: 2 });
  eng.syncPlayers([
    { id: 'b1', name: 'Bot 1', slot: 0, isBot: true },
    { id: 'b2', name: 'Bot 2', slot: 1, isBot: true },
    { id: 'b3', name: 'Bot 3', slot: 2, isBot: true }
  ]);
  eng.startMatch({ winTarget: 2, startLevelIndex: 0 });
  const sample = eng.computeBotInput(eng.players.get('b1'), 1000);
  assert.equal(typeof sample.aimAngle, 'number');
  assert.equal(typeof sample.fire, 'boolean');

  for (let i = 0; i < 180; i++) {
    eng.step(0.016, {}, 1000 + i * 16);
  }
  assert.ok(['fighting', 'round_over', 'match_over'].includes(eng.phase));
});

await test('8. Round progression, level cycling, match_over & snapshot sync', () => {
  const eng = makeTwoPlayerEngine(0, 2);
  const p1 = eng.players.get('p1');
  const p2 = eng.players.get('p2');
  const firstLevelId = eng.levelDef.id;

  // Round 1: p2 falls out -> p1 wins round 1
  p2.y = VOID_Y + 50;
  eng.step(0.016, {}, 1000);
  assert.equal(eng.phase, 'round_over');
  assert.equal(p1.wins, 1);
  assert.equal(eng.lastRoundWinnerId, 'p1');

  // Advance past roundOverCountdown (2.0s) -> transitions to level 2
  for (let i = 0; i < 80; i++) eng.step(0.04, {}, 2000 + i * 40);
  assert.equal(eng.phase, 'fighting');
  assert.notEqual(eng.levelDef.id, firstLevelId, 'Next round must cycle to next arena');
  assert.equal(p2.alive, true, 'Eliminated player must respawn next round');
  assert.equal(eng.roundNumber, 2);

  // Round 2: p2 falls out -> p1 reaches winTarget (2) -> match_over
  p2.y = VOID_Y + 50;
  eng.step(0.016, {}, 9000);
  assert.equal(eng.phase, 'match_over');
  assert.equal(eng.matchWinnerId, 'p1');
});

await test('9. StickNetClient mock-transport: 4-player room, 5th rejected, input & snapshot relay', async () => {
  // Minimal in-memory MQTT broker shared across clients
  const subscribers = new Map(); // topic -> Set<mockClient>
  function createMockTransport() {
    const handlers = new Map();
    const client = {
      connected: false,
      on(ev, fn) {
        if (!handlers.has(ev)) handlers.set(ev, []);
        handlers.get(ev).push(fn);
      },
      subscribe(topic, optsOrCb, maybeCb) {
        const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
        if (!subscribers.has(topic)) subscribers.set(topic, new Set());
        subscribers.get(topic).add(client);
        if (typeof cb === 'function') cb(null);
      },
      publish(topic, payload) {
        const set = subscribers.get(topic);
        if (!set) return;
        for (const sub of set) {
          queueMicrotask(() => {
            for (const fn of (sub._handlers.get('message') || [])) {
              fn(topic, Buffer.from(payload));
            }
          });
        }
      },
      end() {
        client.connected = false;
        for (const set of subscribers.values()) set.delete(client);
      },
      _handlers: handlers
    };
    queueMicrotask(() => {
      client.connected = true;
      for (const fn of (handlers.get('connect') || [])) fn();
    });
    return client;
  }

  const code = generateRoomCode();
  assert.equal(code.length, 5);

  let receivedGuestInput = null;
  let receivedSnapshot = null;
  let fifthError = null;

  const host = new StickNetClient({
    code,
    isHost: true,
    name: 'Host',
    createTransport: createMockTransport,
    onGuestInput: (fromId, input) => { receivedGuestInput = { fromId, input }; }
  });

  const guests = [];
  for (let i = 1; i <= 3; i++) {
    const g = new StickNetClient({
      code,
      isHost: false,
      name: `Guest${i}`,
      createTransport: createMockTransport,
      onSnapshot: (snap) => { if (i === 1) receivedSnapshot = snap; }
    });
    guests.push(g);
  }

  // Wait for microtasks to settle
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(host.players.size, MAX_PLAYERS, 'Host + 3 guests = 4 players');

  // 5th player tries to join -> should receive room full error
  const fifth = new StickNetClient({
    code,
    isHost: false,
    name: 'Extra',
    createTransport: createMockTransport,
    onError: (msg) => { fifthError = msg; }
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(fifthError && fifthError.includes('voll'), `5th player should be rejected, got: ${fifthError}`);
  assert.equal(host.players.size, MAX_PLAYERS);

  // Guest 1 sends input -> Host receives it
  guests[0].sendInput({ right: true, fire: true, aimAngle: 0.5 });
  // Host broadcasts snapshot -> Guest 1 receives it
  host.broadcastSnapshot({ phase: 'fighting', roundNumber: 1, players: [] });
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(receivedGuestInput && receivedGuestInput.input.fire === true, 'Host should receive guest input');
  assert.ok(receivedSnapshot && receivedSnapshot.phase === 'fighting', 'Guest should receive host snapshot');

  // Cleanup all clients & timers
  host.close();
  fifth.close();
  guests.forEach((g) => g.close());
});

await test('10. Snappy ground traction (zero ice-slide), Coyote Time + Jump Buffer + air puff, and slow parachute drops', () => {
  // 1) Normal ground stops crisply when releasing movement; Ice arena stays slippery
  const eng = makeTwoPlayerEngine(0); // pillars (normal ground)
  const p1 = eng.players.get('p1');
  let now = 1000;
  for (let i = 0; i < 30; i++) { now += 16; eng.step(0.016, {}, now); }
  assert.equal(p1.grounded, true);

  // Run right to full speed
  for (let i = 0; i < 15; i++) { now += 16; eng.step(0.016, { p1: { right: true } }, now); }
  assert.ok(p1.vx > 300, 'p1 should reach run speed');

  // Release movement -> should stop almost immediately (~100ms)
  for (let i = 0; i < 7; i++) { now += 16; eng.step(0.016, {}, now); }
  assert.ok(Math.abs(p1.vx) < 25, `Normal ground should stop crisply without ice slide, got vx=${p1.vx}`);

  // Compare with Ice arena -> still slides!
  const iceIdx = LEVELS.findIndex((l) => l.id === 'ice');
  const engIce = makeTwoPlayerEngine(iceIdx);
  const ip = engIce.players.get('p1');
  for (let i = 0; i < 30; i++) { now += 16; engIce.step(0.016, {}, now); }
  for (let i = 0; i < 20; i++) { now += 16; engIce.step(0.016, { p1: { right: true } }, now); }
  const vxBeforeRelease = ip.vx;
  for (let i = 0; i < 7; i++) { now += 16; engIce.step(0.016, {}, now); }
  assert.ok(ip.vx > vxBeforeRelease * 0.7, 'Ice arena should remain slippery');

  // 2) Coyote time: walk off ledge and jump within 100ms -> still keeps 1 air double-jump!
  p1.grounded = false;
  p1.coyoteTimer = 0.08;
  p1.jumpsLeft = 2;
  now += 16;
  eng.step(0.016, { p1: { jump: true } }, now);
  assert.equal(p1.jumpsLeft, 1, 'Coyote jump must leave 1 double-jump ready');

  // Double-jump in mid-air spawns jump_ring air puff and spends last jump
  now += 16;
  eng.step(0.016, { p1: { jump: true } }, now);
  assert.equal(p1.jumpsLeft, 0);
  assert.ok(eng.beams.some((b) => b.kind === 'jump_ring'), 'Double jump should spawn jump_ring air puff');

  // 3) Sky-dropped weapon floats gently (terminal speed <= MAX_DROP_FALL_SPEED)
  const drop = eng.spawnWeaponDrop('pistol', 600);
  assert.equal(drop.isSkyDrop, true);
  for (let i = 0; i < 60; i++) {
    now += 16;
    eng.step(0.016, {}, now);
  }
  assert.ok(drop.vy <= MAX_DROP_FALL_SPEED + 0.1, `Sky drop vy must stay <= ${MAX_DROP_FALL_SPEED}, got ${drop.vy}`);
});

await test('11. StickNetClient upgrades to direct WebRTC P2P DataChannel and avoids relay spam', async () => {
  const subscribers = new Map();
  let relayPublishesAfterP2P = 0;
  let countingRelay = false;

  function createMockTransport() {
    const handlers = new Map();
    const client = {
      connected: false,
      on(ev, fn) {
        if (!handlers.has(ev)) handlers.set(ev, []);
        handlers.get(ev).push(fn);
      },
      subscribe(topic, optsOrCb, maybeCb) {
        const cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
        if (!subscribers.has(topic)) subscribers.set(topic, new Set());
        subscribers.get(topic).add(client);
        if (typeof cb === 'function') cb(null);
      },
      publish(topic, payload) {
        if (countingRelay) relayPublishesAfterP2P += 1;
        const set = subscribers.get(topic);
        if (!set) return;
        for (const sub of set) {
          queueMicrotask(() => {
            for (const fn of (sub._handlers.get('message') || [])) {
              fn(topic, Buffer.from(payload));
            }
          });
        }
      },
      end() {
        client.connected = false;
        for (const set of subscribers.values()) set.delete(client);
      },
      _handlers: handlers
    };
    queueMicrotask(() => {
      client.connected = true;
      for (const fn of (handlers.get('connect') || [])) fn();
    });
    return client;
  }

  // Paired mock RTCPeerConnections that wire DataChannels directly together
  let hostDc = null;
  let guestPc = null;
  function createMockPC() {
    const pc = {
      iceGatheringState: 'complete',
      localDescription: null,
      ondatachannel: null,
      createDataChannel() {
        hostDc = {
          readyState: 'connecting',
          onopen: null, onmessage: null, onclose: null, onerror: null,
          send(data) { queueMicrotask(() => guestPc?._dc?.onmessage?.({ data })); },
          close() { this.readyState = 'closed'; }
        };
        return hostDc;
      },
      async createOffer() { return { type: 'offer', sdp: 'mock-offer-sdp' }; },
      async createAnswer() { return { type: 'answer', sdp: 'mock-answer-sdp' }; },
      async setLocalDescription(d) { this.localDescription = d; },
      async setRemoteDescription(d) {
        if (d.type === 'offer') {
          guestPc = this;
          this._dc = {
            readyState: 'open',
            onopen: null, onmessage: null, onclose: null, onerror: null,
            send(data) { queueMicrotask(() => hostDc?.onmessage?.({ data })); },
            close() { this.readyState = 'closed'; }
          };
          queueMicrotask(() => {
            this.ondatachannel?.({ channel: this._dc });
            this._dc.onopen?.();
            if (hostDc) {
              hostDc.readyState = 'open';
              hostDc.onopen?.();
            }
          });
        }
      },
      close() {}
    };
    return pc;
  }

  const code = generateRoomCode();
  let gotInp = null;
  let gotSnap = null;
  const host = new StickNetClient({
    code, isHost: true, name: 'Host',
    createTransport: createMockTransport,
    createPeerConnection: createMockPC,
    onGuestInput: (_id, inp) => { gotInp = inp; }
  });
  const guest = new StickNetClient({
    code, isHost: false, name: 'Guest',
    createTransport: createMockTransport,
    createPeerConnection: createMockPC,
    onSnapshot: (snap) => { gotSnap = snap; }
  });

  await new Promise((r) => setTimeout(r, 80));
  assert.equal(host.hasDirectP2P(), true, 'Host should upgrade to direct P2P');
  assert.equal(guest.hasDirectP2P(), true, 'Guest should upgrade to direct P2P');
  assert.equal(guest.isSlowTransport(), false);

  // Send input & snapshot -> must go purely over WebRTC DataChannel (0 relay publishes!)
  countingRelay = true;
  guest.sendInput({ jump: true, right: true, aimAngle: 0 });
  host.broadcastSnapshot({ seq: 1, phase: 'fighting', players: [] });
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(gotInp?.jump, true, 'Host received guest jump over WebRTC');
  assert.equal(gotSnap?.seq, 1, 'Guest received snapshot over WebRTC');
  assert.equal(relayPublishesAfterP2P, 0, 'Zero relay traffic once WebRTC DataChannel is open');

  host.close();
  guest.close();
});

console.log(`\nResult: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
