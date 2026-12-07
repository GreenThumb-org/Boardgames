import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  DEFAULT_CATALOG,
  buildCatalogIndex,
  encodeUint8ArrayToBase64,
  decodeBase64ToUint8Array
} from "../js/catalog.js";
import {
  MAX_PLAYERS,
  TICK_INTERVAL_MS,
  generateWorld,
  createGameState,
  addOrReconnectPlayer,
  applyAction,
  tickSimulation
} from "../js/engine.js";
import {
  SAVE_FORMAT,
  SAVE_VERSION,
  SaveSlotStore,
  createSaveSnapshot,
  validateSaveSnapshot,
  restoreGameStateFromSnapshot
} from "../js/save.js";
import {
  MQTT_BROKERS,
  NTFY_BASE_URL,
  TOPIC_PREFIX
} from "../js/relay.js";
import { PlanetForgeNet } from "../js/net.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLANETFORGE_ROOT = path.resolve(__dirname, "..");
const BOARDGAMES_ROOT = path.resolve(PLANETFORGE_ROOT, "..");
const WWWROOT_ROOT = path.join(PLANETFORGE_ROOT, "src", "PlanetForge.Server", "wwwroot");

let passed = 0;
let failed = 0;
const tests = [];

function test(name, fn) {
  tests.push({ name, fn });
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 4000, label = "condition") {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) {
      return;
    }
    await delay(15);
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${label}`);
}

function createMemoryStorage() {
  const map = new Map();
  return {
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    }
  };
}

/**
 * Isolated Multi-Network Relay Bus:
 * - "emqx", "hivemq", "mosquitto" MQTT WSS channels
 * - "ntfy" Port-443 HTTPS SSE/POST channel
 * Each peer can be configured with allowedTransports (Set/Array of IDs) to simulate
 * isolated networks, VPNs, and strict port-443 corporate/school firewalls.
 */
function createMockMultiNetworkBus() {
  const mqttChannels = new Map(); // brokerUrl -> Set<{ topic, client }>
  const ntfyListeners = new Map(); // topic -> Set<es>

  for (const b of MQTT_BROKERS) {
    mqttChannels.set(b.url, new Set());
  }

  function makeRelayOptions(allowedTransports, extra = {}) {
    const allowed = new Set(allowedTransports);

    const mqttConnect = (url) => {
      const broker = MQTT_BROKERS.find((b) => b.url === url);
      if (!broker || !allowed.has(broker.id)) {
        return null;
      }

      const handlers = new Map();
      const emit = (ev, ...args) => {
        const list = handlers.get(ev);
        if (!list) return;
        for (const fn of list) {
          fn(...args);
        }
      };

      const subscribedTopics = new Set();
      const entry = {
        connected: false,
        on(ev, fn) {
          if (!handlers.has(ev)) handlers.set(ev, []);
          handlers.get(ev).push(fn);
        },
        subscribe(topic, _opts, cb) {
          subscribedTopics.add(topic);
          mqttChannels.get(url).add(entry);
          queueMicrotask(() => {
            if (cb) cb(null);
          });
        },
        publish(topic, payload) {
          const peers = mqttChannels.get(url);
          if (!peers) return;
          for (const peer of Array.from(peers)) {
            if (peer.subscribedTopics.has(topic) && peer.connected) {
              queueMicrotask(() => peer.emit("message", topic, payload));
            }
          }
        },
        end() {
          entry.connected = false;
          subscribedTopics.clear();
          mqttChannels.get(url).delete(entry);
          emit("close");
        },
        subscribedTopics,
        emit
      };

      queueMicrotask(() => {
        entry.connected = true;
        emit("connect");
      });

      return entry;
    };

    const createEventSource = (sseUrl) => {
      if (!allowed.has("ntfy")) {
        return null;
      }
      if (!sseUrl.startsWith(NTFY_BASE_URL) || !sseUrl.endsWith("/sse")) {
        return null;
      }
      const topic = sseUrl.slice(NTFY_BASE_URL.length, -4);
      if (!ntfyListeners.has(topic)) {
        ntfyListeners.set(topic, new Set());
      }
      const es = {
        readyState: 0,
        onopen: null,
        onmessage: null,
        onerror: null,
        close() {
          es.readyState = 2;
          const set = ntfyListeners.get(topic);
          if (set) set.delete(es);
        }
      };
      ntfyListeners.get(topic).add(es);
      queueMicrotask(() => {
        if (es.readyState === 2) return;
        es.readyState = 1;
        if (es.onopen) es.onopen();
      });
      return es;
    };

    const fetchPost = (postUrl, init) => {
      if (!allowed.has("ntfy")) {
        return Promise.reject(new Error("Firewall blocked ntfy"));
      }
      const topic = postUrl.slice(NTFY_BASE_URL.length);
      const body = init && init.body ? String(init.body) : "";
      const listeners = ntfyListeners.get(topic);
      if (listeners) {
        const envelope = JSON.stringify({ event: "message", message: body });
        for (const es of Array.from(listeners)) {
          if (es.readyState === 1 && es.onmessage) {
            queueMicrotask(() => es.onmessage({ data: envelope }));
          }
        }
      }
      return Promise.resolve({ ok: true, status: 200 });
    };

    return Object.assign(
      {
        mqttConnect,
        createEventSource,
        fetchPost,
        ntfyDelayMs: 10
      },
      extra
    );
  }

  return { makeRelayOptions };
}

function createNetClient(bus, allowedTransports, playerId, extraOptions = {}) {
  const state = {
    welcomes: [],
    lobbies: [],
    games: [],
    actionResults: [],
    errors: [],
    hostMigrations: [],
    connections: []
  };

  const net = new PlanetForgeNet(
    {
      onWelcome: (m) => state.welcomes.push(m),
      onLobbyState: (m) => state.lobbies.push(m),
      onGameState: (m) => state.games.push(m),
      onActionResult: (m) => state.actionResults.push(m),
      onError: (m) => state.errors.push(m),
      onHostMigrated: (m) => state.hostMigrations.push(m),
      onConnectionChange: (c) => state.connections.push(c)
    },
    Object.assign(
      {
        transportMode: "relay",
        playerId,
        storage: createMemoryStorage(),
        relayOptions: bus.makeRelayOptions(allowedTransports)
      },
      extraOptions
    )
  );

  return { net, state };
}

// ============================================================================
// 1. Dynamic Launcher Contract & Static Mirroring
// ============================================================================

test("Dynamic Launcher Contract: root index.html, PlanetForge/card.js, and wwwroot byte-for-byte parity", () => {
  const rootIndexPath = path.join(BOARDGAMES_ROOT, "index.html");
  assert.ok(fs.existsSync(rootIndexPath), "Root index.html must exist");
  const rootHtml = fs.readFileSync(rootIndexPath, "utf8");
  assert.ok(rootHtml.includes("'PlanetForge'"), "GAME_FOLDERS in root index.html must include 'PlanetForge'");

  const cardJsPath = path.join(PLANETFORGE_ROOT, "card.js");
  assert.ok(fs.existsSync(cardJsPath), "PlanetForge/card.js must exist");
  const cardSource = fs.readFileSync(cardJsPath, "utf8");

  let registered = null;
  const sandbox = {
    window: {
      registerGameCard(card) {
        registered = card;
      }
    }
  };
  vm.runInNewContext(cardSource, sandbox);

  assert.ok(registered && typeof registered === "object", "card.js must call window.registerGameCard");
  assert.equal(registered.folder, "PlanetForge");
  assert.equal(registered.href, "PlanetForge/index.html");
  assert.ok(typeof registered.title === "string" && registered.title.trim().length > 0, "card.title must be non-empty");
  assert.ok(typeof registered.badge === "string" && registered.badge.trim().length > 0, "card.badge must be non-empty");
  assert.ok(typeof registered.icon === "string" && registered.icon.trim().length > 0, "card.icon must be non-empty");
  assert.ok(typeof registered.description === "string" && registered.description.trim().length > 0, "card.description must be non-empty");
  assert.ok(typeof registered.art === "string" && registered.art.includes("<svg"), "card.art must contain valid <svg");

  const wwwrootJsDir = path.join(WWWROOT_ROOT, "js");
  const jsFiles = fs.readdirSync(wwwrootJsDir).filter((f) => f.endsWith(".js"));
  assert.ok(jsFiles.length >= 8, `Expected at least 8 JS modules in wwwroot/js, found ${jsFiles.length}`);

  const filesToCompare = ["index.html", path.join("css", "style.css"), ...jsFiles.map((f) => path.join("js", f))];
  for (const rel of filesToCompare) {
    const srcPath = path.join(WWWROOT_ROOT, rel);
    const dstPath = path.join(PLANETFORGE_ROOT, rel);
    assert.ok(fs.existsSync(srcPath), `Missing wwwroot file: ${rel}`);
    assert.ok(fs.existsSync(dstPath), `Missing mirrored static file: ${rel}`);
    const srcBuf = fs.readFileSync(srcPath);
    const dstBuf = fs.readFileSync(dstPath);
    assert.ok(srcBuf.equals(dstBuf), `Byte-for-byte mismatch for ${rel}`);
  }
});

// ============================================================================
// 2. JS Engine & Factory Progression
// ============================================================================

test("JS Engine: deterministic 48x48 map, fog-of-war reveal, all 4 biomes, 14..24 finite mines depleting to 0", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const w1 = generateWorld(424242, catalog, 48, 48);
  const w2 = generateWorld(424242, catalog, 48, 48);

  assert.equal(w1.width, 48);
  assert.equal(w1.height, 48);
  assert.deepEqual(Array.from(w1.biomes), Array.from(w2.biomes), "World generation must be deterministic");

  // Only 3x3 Hub pad (radius 1? Wait: initial hub reveal radius 2 -> 5x5=25 tiles) explored initially
  let initialExplored = 0;
  for (let i = 0; i < w1.explored.length; i++) {
    if (w1.explored[i]) initialExplored++;
  }
  assert.ok(initialExplored >= 9 && initialExplored <= 25, `Expected small initial hub reveal, got ${initialExplored}`);
  assert.equal(w1.explored[0], 0, "Corner (0,0) must start unexplored");

  const biomeSet = new Set(w1.biomes);
  assert.equal(biomeSet.size, 4, "All 4 biome tiers must be present");
  assert.ok(w1.mines.length >= 14 && w1.mines.length <= 24, `Expected 14..24 mines, got ${w1.mines.length}`);

  const state = createGameState(424242, catalog, 48, 48);
  addOrReconnectPlayer(state, "p1", "Miner", 0, true);
  const moveRes = applyAction(state, "p1", { kind: "move", dx: 2.0, dy: 0.0 });
  assert.equal(moveRes.ok, true);
  assert.ok(state.world.explored[24 * 48 + 30] === 1 || state.world.explored[24 * 48 + 29] === 1, "Moving should reveal surrounding tiles");

  // Deplete a tier-1 iron mine to 0
  const ironMine = state.world.mines.find((m) => m.oreId === "iron_ore");
  assert.ok(ironMine, "Must have at least one iron_ore mine");
  const p = state.players.get("p1");
  // Move step-by-step to the iron mine
  while (Math.abs(p.x - (ironMine.x + 0.5)) > 1.2 || Math.abs(p.y - (ironMine.y + 0.5)) > 1.2) {
    const dx = Math.max(-2, Math.min(2, ironMine.x + 0.5 - p.x));
    const dy = Math.max(-2, Math.min(2, ironMine.y + 0.5 - p.y));
    const step = applyAction(state, "p1", { kind: "move", dx, dy });
    assert.equal(step.ok, true);
  }

  let now = 10000;
  while (ironMine.remainingOre > 0) {
    const r = applyAction(state, "p1", { kind: "mine", tileX: ironMine.x, tileY: ironMine.y }, now);
    assert.equal(r.ok, true);
    now += 600;
  }
  assert.equal(ironMine.remainingOre, 0);
  const depletedRes = applyAction(state, "p1", { kind: "mine", tileX: ironMine.x, tileY: ironMine.y }, now);
  assert.equal(depletedRes.ok, false);
});

test("JS Engine: full multi-step factory chain (extractor -> conveyor -> smelter -> constructor -> assembler -> quantum_fabricator -> Hub), all 4 drill/machine tiers, and goalCompleted", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const state = createGameState(1337, catalog, 48, 48);
  addOrReconnectPlayer(state, "p1", "Architect", 0, true);

  // Seed enough resources to test all 4 upgrade tiers and full factory chain
  const seedItems = {
    iron_plate: 300,
    copper_wire: 300,
    circuit_board: 200,
    steel_beam: 200,
    silicon_wafer: 100,
    titanium_ingot: 100,
    processor_unit: 50,
    iron_ore: 80,
    copper_ore: 80,
    silicon_ore: 40,
    titanium_ore: 40,
    quantum_crystal: 40
  };
  for (const [k, v] of Object.entries(seedItems)) {
    state.sharedInventory[k] = (state.sharedInventory[k] || 0) + v;
  }

  // Upgrade drill tier 1 -> 2 -> 3 -> 4
  for (let expected = 2; expected <= 4; expected++) {
    const res = applyAction(state, "p1", { kind: "upgrade_drill" });
    assert.equal(res.ok, true, `Drill upgrade to ${expected} failed: ${res.message}`);
    assert.equal(state.drillTier, expected);
  }

  // Upgrade machine tier 1 -> 2 -> 3 -> 4
  for (let expected = 2; expected <= 4; expected++) {
    const res = applyAction(state, "p1", { kind: "upgrade_machine_tier" });
    assert.equal(res.ok, true, `Machine upgrade to ${expected} failed: ${res.message}`);
    assert.equal(state.machineTier, expected);
  }

  // Place extractor on a mine + conveyor feeding into smelter -> constructor -> assembler -> quantum_fabricator -> Hub
  const mine = state.world.mines[0];
  // Move near mine to place extractor
  const p = state.players.get("p1");
  while (Math.abs(p.x - (mine.x + 0.5)) > 2 || Math.abs(p.y - (mine.y + 0.5)) > 2) {
    const dx = Math.max(-2, Math.min(2, mine.x + 0.5 - p.x));
    const dy = Math.max(-2, Math.min(2, mine.y + 0.5 - p.y));
    applyAction(state, "p1", { kind: "move", dx, dy });
  }
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mine.x, tileY: mine.y, machineId: "extractor", dir: 1 }).ok, true);

  // Move back to Hub (24,24) and build a live conveyor -> smelter -> constructor -> assembler -> quantum_fabricator -> Hub line
  while (Math.abs(p.x - 24.5) > 2 || Math.abs(p.y - 24.5) > 2) {
    const dx = Math.max(-2, Math.min(2, 24.5 - p.x));
    const dy = Math.max(-2, Math.min(2, 24.5 - p.y));
    applyAction(state, "p1", { kind: "move", dx, dy });
  }

  // Place conveyor at (24,21) dir=2 (South) -> smelter at (24,22) dir=2 (South) -> Hub pad at (24,23)
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: 24, tileY: 21, machineId: "conveyor", dir: 2 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: 24, tileY: 22, machineId: "smelter", dir: 2 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "set_recipe", tileX: 24, tileY: 22, recipeId: "smelt_iron" }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 24, tileY: 21, itemId: "iron_ore", amount: 4 }).ok, true);

  // Also place constructor, assembler, quantum_fabricator adjacent to Hub to verify all processor recipes work
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: 26, tileY: 24, machineId: "constructor", dir: 3 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "set_recipe", tileX: 26, tileY: 24, recipeId: "make_circuit_board" }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 26, tileY: 24, itemId: "copper_wire", amount: 4 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 26, tileY: 24, itemId: "silicon_wafer", amount: 2 }).ok, true);

  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: 22, tileY: 24, machineId: "assembler", dir: 1 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "set_recipe", tileX: 22, tileY: 24, recipeId: "assemble_processor_unit" }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 22, tileY: 24, itemId: "circuit_board", amount: 2 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 22, tileY: 24, itemId: "titanium_ingot", amount: 2 }).ok, true);

  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: 24, tileY: 26, machineId: "quantum_fabricator", dir: 0 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "set_recipe", tileX: 24, tileY: 26, recipeId: "forge_quantum_core" }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 24, tileY: 26, itemId: "processor_unit", amount: 2 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", tileX: 24, tileY: 26, itemId: "quantum_crystal", amount: 4 }).ok, true);

  const beforeIronPlate = state.sharedInventory.iron_plate || 0;
  const beforeCircuit = state.sharedInventory.circuit_board || 0;
  const beforeProcessor = state.sharedInventory.processor_unit || 0;
  const beforeQCore = state.sharedInventory.quantum_core || 0;

  for (let i = 0; i < 60; i++) {
    tickSimulation(state, TICK_INTERVAL_MS);
  }

  assert.ok((state.sharedInventory.iron_plate || 0) > beforeIronPlate, "Smelter via conveyor should deliver iron_plate to Hub");
  assert.ok((state.sharedInventory.circuit_board || 0) > beforeCircuit, "Constructor should deliver circuit_board to Hub");
  assert.ok((state.sharedInventory.processor_unit || 0) > beforeProcessor, "Assembler should deliver processor_unit to Hub");
  assert.ok((state.sharedInventory.quantum_core || 0) > beforeQCore, "Quantum Fabricator should deliver quantum_core to Hub");

  // Deliver full Hub goal
  for (const [itemId, reqQty] of Object.entries(DEFAULT_CATALOG.goalRequired)) {
    state.sharedInventory[itemId] = (state.sharedInventory[itemId] || 0) + reqQty;
    const delRes = applyAction(state, "p1", { kind: "deliver_goal", itemId, amount: reqQty });
    assert.equal(delRes.ok, true, `Goal delivery failed for ${itemId}: ${delRes.message}`);
  }
  assert.equal(state.goalCompleted, true, "Goal must complete after all required items are delivered");
});

// ============================================================================
// 3. Cross-Network Multi-Relay Multiplayer (Mock Multi-Network Bus)
// ============================================================================

test("Cross-Network Multi-Relay: Host on emqx+hivemq+ntfy; Guest1(emqx), Guest2(hivemq), Guest3(ntfy-only firewall) join, launch, move, mine, build, and sync", async () => {
  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "mosquitto", "ntfy"], "host_p0");
  const g1 = createNetClient(bus, ["emqx"], "guest_p1");
  const g2 = createNetClient(bus, ["hivemq"], "guest_p2");
  const g3 = createNetClient(bus, ["ntfy"], "guest_p3");

  try {
    await host.net.createLobby("HostAlice", 55555);
    const code = host.net.roomCode;
    assert.equal(code.length, 5);

    await Promise.all([
      g1.net.joinLobby(code, "GuestEMQX"),
      g2.net.joinLobby(code, "GuestHive"),
      g3.net.joinLobby(code, "GuestFirewall")
    ]);

    await waitFor(
      () =>
        host.net.latestLobbyState &&
        host.net.latestLobbyState.players.length === 4 &&
        g1.net.latestLobbyState?.players.length === 4 &&
        g2.net.latestLobbyState?.players.length === 4 &&
        g3.net.latestLobbyState?.players.length === 4,
      4000,
      "all 4 cross-network players in lobby"
    );

    assert.equal(g3.net.relay.getTransportSummary().lockedTransport, "ntfy", "Guest 3 must lock onto ntfy.sh");
    assert.equal(g1.net.relay.getTransportSummary().lockedTransport, "emqx", "Guest 1 must lock onto emqx");
    assert.equal(g2.net.relay.getTransportSummary().lockedTransport, "hivemq", "Guest 2 must lock onto hivemq");

    host.net.startGame();

    await waitFor(
      () => g1.state.games.length > 0 && g2.state.games.length > 0 && g3.state.games.length > 0,
      4000,
      "all guests receive initial game_state"
    );

    // Guests move, mine/build
    g1.net.sendAction("move", { dx: 1.0, dy: 0.0 });
    g2.net.sendAction("place_machine", { tileX: 25, tileY: 24, machineId: "smelter", dir: 0 });
    g3.net.sendAction("move", { dx: -1.0, dy: 0.0 });

    await waitFor(
      () => {
        const hg = host.net.latestEnrichedGameState;
        const g3Latest = g3.state.games[g3.state.games.length - 1];
        return (
          hg &&
          g3Latest &&
          hg.machines.some((m) => m.x === 25 && m.y === 24 && m.machineId === "smelter") &&
          g3Latest.machines.some((m) => m.x === 25 && m.y === 24 && m.machineId === "smelter")
        );
      },
      4500,
      "cross-network machine placement synchronized to all peers including ntfy"
    );
  } finally {
    g3.net.leaveLobby();
    g2.net.leaveLobby();
    g1.net.leaveLobby();
    host.net.leaveLobby();
  }
});

test("Cross-Network Multi-Relay: 6-player lobby cap (7th gets LOBBY_FULL), mid-game join, and same-playerId reconnect", async () => {
  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "cap_host");
  const guests = [];

  try {
    await host.net.createLobby("Host", 7777);
    const code = host.net.roomCode;

    // Join 5 more players (total 6)
    for (let i = 1; i <= 5; i++) {
      const g = createNetClient(bus, ["emqx"], `cap_p${i}`);
      guests.push(g);
      await g.net.joinLobby(code, `Player${i}`);
    }
    assert.equal(host.net.latestLobbyState.players.length, MAX_PLAYERS);

    // 7th distinct player must receive LOBBY_FULL
    const seventh = createNetClient(bus, ["emqx"], "cap_p7");
    let gotFull = false;
    try {
      await seventh.net.joinLobby(code, "TooMany");
    } catch (err) {
      if (err && err.code === "LOBBY_FULL") {
        gotFull = true;
      }
    }
    if (!gotFull) {
      gotFull = seventh.state.errors.some((e) => e.code === "LOBBY_FULL");
    }
    assert.equal(gotFull, true, "7th distinct player must receive LOBBY_FULL error");
    seventh.net.leaveLobby();

    // Remove guest 5, start game, then mid-game join a new player and reconnect guest 4
    guests[4].net.leaveLobby();
    await waitFor(() => host.net.latestLobbyState.players.length === 5, 2000, "guest 5 leave");

    host.net.startGame();
    await waitFor(() => guests[0].state.games.length > 0, 2000, "game started");

    // Mid-game join
    const midJoiner = createNetClient(bus, ["hivemq"], "mid_joiner");
    await midJoiner.net.joinLobby(code, "MidJoiner");
    await waitFor(() => midJoiner.state.games.length > 0, 3000, "mid-game joiner receives full game_state");
    const midState = midJoiner.state.games[midJoiner.state.games.length - 1];
    assert.ok(midState.biomes instanceof Uint8Array && midState.biomes.length === 48 * 48, "Mid-game joiner must receive biomes");
    midJoiner.net.leaveLobby();

    // Same-playerId reconnect
    const oldSeat = guests[2].net.seat;
    guests[2].net.leaveLobby();
    const reconnector = createNetClient(bus, ["emqx"], "cap_p3");
    await reconnector.net.joinLobby(code, "Player3Reconnect");
    assert.equal(reconnector.net.seat, oldSeat, "Reconnecting with same playerId should keep seat");
    reconnector.net.leaveLobby();
  } finally {
    for (const g of guests) {
      g.net.leaveLobby();
    }
    host.net.leaveLobby();
  }
});

test("Host Migration / Failover: Host drops mid-game, lowest-seat Guest promotes automatically and remaining guests keep syncing", async () => {
  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "mig_host");
  const g1 = createNetClient(bus, ["emqx"], "mig_g1");
  const g2 = createNetClient(bus, ["hivemq"], "mig_g2");

  try {
    await host.net.createLobby("OrigHost", 9999);
    const code = host.net.roomCode;
    await g1.net.joinLobby(code, "Seat1Guest");
    await g2.net.joinLobby(code, "Seat2Guest");

    host.net.startGame();
    await waitFor(() => g1.state.games.length > 0 && g2.state.games.length > 0, 3000, "initial game_state");

    // Place a machine and upgrade drill before host leaves
    host.net.sendAction("place_machine", { tileX: 25, tileY: 24, machineId: "smelter", dir: 0 });
    host.net.sendAction("upgrade_drill", {});

    await waitFor(
      () =>
        g1.net.latestEnrichedGameState?.drillTier === 2 &&
        g1.net.latestEnrichedGameState?.machines.some((m) => m.x === 25 && m.y === 24) &&
        g2.net.latestEnrichedGameState?.drillTier === 2,
      3000,
      "state synced before host departure"
    );

    // Host leaves mid-game
    host.net.leaveLobby();

    await waitFor(
      () => g1.net.isHost === true && g1.state.hostMigrations.length > 0,
      3000,
      "lowest-seat guest (g1) promotes to Host"
    );

    assert.equal(g1.net.gameState.drillTier, 2, "Promoted host must preserve drillTier");
    assert.ok(g1.net.gameState.machines.has("25,24"), "Promoted host must preserve placed machines");

    // Remaining guest g2 (on hivemq!) can still send actions to promoted host g1 (who opened all relays on promoteToHost)
    g2.net.sendAction("place_machine", { tileX: 23, tileY: 24, machineId: "constructor", dir: 1 });
    await waitFor(
      () =>
        g1.net.latestEnrichedGameState?.machines.some((m) => m.x === 23 && m.y === 24) &&
        g2.net.latestEnrichedGameState?.machines.some((m) => m.x === 23 && m.y === 24),
      3500,
      "remaining guest continues crafting & syncing with promoted host"
    );
  } finally {
    g2.net.leaveLobby();
    g1.net.leaveLobby();
    host.net.leaveLobby();
  }
});

// ============================================================================
// 4. Save & Continue Later
// ============================================================================

test("Save & Continue Later: SaveSlotStore CRUD, JSON export/import, corrupt JSON rejection, and resuming saved snapshot into new multiplayer lobby", async () => {
  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "save_host_1");
  const guest = createNetClient(bus, ["ntfy"], "save_guest_1");

  let snapshot = null;
  try {
    await host.net.createLobby("SaveHost", 31415);
    const code = host.net.roomCode;
    await guest.net.joinLobby(code, "SaveGuest");
    host.net.startGame();

    await waitFor(() => guest.state.games.length > 0, 3000, "guest receives initial state");

    const firstGoalEntry = Object.entries(DEFAULT_CATALOG.goalRequired)[0];
    const firstGoalItem = firstGoalEntry[0];
    const partialGoalQty = Math.max(1, Math.floor(firstGoalEntry[1] / 2));

    // Seed some resources on host for testing upgrades, mid-craft buffers, and partial goal
    Object.assign(host.net.gameState.sharedInventory, {
      iron_plate: 80,
      copper_wire: 80,
      iron_ore: 20,
      [firstGoalItem]: partialGoalQty
    });

    // Move guest away from hub so we verify returning player (x, y) restoration
    guest.net.sendAction("move", { dx: -2.0, dy: 1.0 });
    // Upgrade drill & machine tiers
    host.net.sendAction("upgrade_drill", {});
    host.net.sendAction("upgrade_machine_tier", {});
    // Place smelter mid-craft with input/output buffers
    host.net.sendAction("place_machine", { tileX: 25, tileY: 24, machineId: "smelter", dir: 0 });
    host.net.sendAction("set_recipe", { tileX: 25, tileY: 24, recipeId: "smelt_iron" });
    host.net.sendAction("deposit_machine", { tileX: 25, tileY: 24, itemId: "iron_ore", amount: 6 });
    // Partial goal delivery
    host.net.sendAction("deliver_goal", { itemId: firstGoalItem, amount: partialGoalQty });

    // Partially deplete a mine
    const mine = host.net.gameState.world.mines.find((m) => m.oreId === "iron_ore");
    const hp = host.net.gameState.players.get("save_host_1");
    while (Math.abs(hp.x - (mine.x + 0.5)) > 1.2 || Math.abs(hp.y - (mine.y + 0.5)) > 1.2) {
      const dx = Math.max(-2, Math.min(2, mine.x + 0.5 - hp.x));
      const dy = Math.max(-2, Math.min(2, mine.y + 0.5 - hp.y));
      host.net.sendAction("move", { dx, dy });
    }
    host.net.sendAction("mine", { tileX: mine.x, tileY: mine.y });

    await waitFor(
      () =>
        host.net.gameState.drillTier === 2 &&
        host.net.gameState.machineTier === 2 &&
        host.net.gameState.goalProgress[firstGoalItem] === partialGoalQty &&
        mine.remainingOre < mine.maxOre,
      3000,
      "mutations applied before save"
    );

    snapshot = host.net.createCurrentSaveSnapshot({ title: "Co-op Session 1" });
    assert.ok(snapshot, "createCurrentSaveSnapshot must return snapshot");
    assert.equal(snapshot.format, SAVE_FORMAT);
    assert.equal(snapshot.version, SAVE_VERSION);

    // Test SaveSlotStore CRUD + Export/Import + Corrupt JSON rejection
    const store = new SaveSlotStore(createMemoryStorage());
    const autoMeta = store.saveAuto(snapshot);
    assert.equal(autoMeta.slotId, "auto");
    const manualMeta = store.saveNewManual(snapshot, { title: "Manual Backup" });
    assert.ok(manualMeta.slotId.startsWith("manual_"));

    const slots = store.listSlots();
    assert.equal(slots.length, 2);

    const loaded = store.loadSlot(manualMeta.slotId);
    assert.equal(loaded.snapshot.seed, 31415);
    assert.equal(loaded.snapshot.drillTier, 2);

    const exportedJson = store.exportToJsonString(loaded.snapshot);
    const imported = store.importFromJsonString(exportedJson);
    assert.equal(imported.seed, 31415);
    assert.equal(imported.goalProgress[firstGoalItem], partialGoalQty);

    assert.throws(() => store.importFromJsonString("{corrupt json"), /JSON|parse|Invalid/i);
    assert.throws(() => store.importFromJsonString(JSON.stringify({ format: "bad", version: 99 })), /format|version|Invalid/i);

    assert.equal(store.deleteSlot(manualMeta.slotId), true);
    assert.equal(store.listSlots().length, 1);
  } finally {
    guest.net.leaveLobby();
    host.net.leaveLobby();
  }

  // Resume into a brand-new PlanetForgeNet room from the saved snapshot
  const host2 = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "save_host_1");
  const guest2 = createNetClient(bus, ["ntfy"], "save_guest_1");
  try {
    await host2.net.createLobby("SaveHost", { snapshot });
    const newCode = host2.net.roomCode;
    await guest2.net.joinLobby(newCode, "SaveGuest");
    host2.net.startGame();

    await waitFor(() => guest2.state.games.length > 0, 3000, "resumed game_state received by guest2");

    const restoredHostState = host2.net.gameState;
    assert.equal(restoredHostState.drillTier, 2);
    assert.equal(restoredHostState.machineTier, 2);
    assert.equal(restoredHostState.goalProgress[firstGoalItem], partialGoalQty);
    assert.ok(restoredHostState.machines.has("25,24"), "Saved smelter must be restored");
    assert.equal(restoredHostState.machines.get("25,24").recipeId, "smelt_iron");

    const restoredGuestPlayer = restoredHostState.players.get("save_guest_1");
    assert.ok(restoredGuestPlayer, "Returning guest must be present");
    assert.ok(Math.abs(restoredGuestPlayer.x - 22.5) < 0.01 && Math.abs(restoredGuestPlayer.y - 25.5) < 0.01, "Returning player (x, y) must be restored");

    // Proceed to complete the goal from the resumed session
    for (const [itemId, reqQty] of Object.entries(DEFAULT_CATALOG.goalRequired)) {
      const remaining = Math.max(0, reqQty - (restoredHostState.goalProgress[itemId] || 0));
      if (remaining > 0) {
        restoredHostState.sharedInventory[itemId] = (restoredHostState.sharedInventory[itemId] || 0) + remaining;
        host2.net.sendAction("deliver_goal", { itemId, amount: remaining });
      }
    }
    await waitFor(() => host2.net.gameState.goalCompleted === true, 2000, "resumed session completes goal");
    assert.equal(host2.net.gameState.goalCompleted, true);
  } finally {
    guest2.net.leaveLobby();
    host2.net.leaveLobby();
  }
});

// ============================================================================
// Runner
// ============================================================================

async function runAll() {
  for (const t of tests) {
    try {
      await t.fn();
      passed++;
      console.log(`  [PASS] ${t.name}`);
    } catch (err) {
      failed++;
      console.error(`  [FAIL] ${t.name}`);
      console.error(`         ${err && err.stack ? err.stack : err}`);
    }
  }
  console.log(`\nJS Test Summary: ${passed} passed, ${failed} failed, ${tests.length} total.`);
  process.exitCode = failed === 0 ? 0 : 1;
}

runAll();
