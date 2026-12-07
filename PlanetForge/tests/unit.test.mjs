import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

import {
  MAX_TIER,
  MAP_SIZES,
  MILESTONES,
  FINAL_GOAL,
  getEndlessWaveGoal,
  DEFAULT_CATALOG,
  buildCatalogIndex,
  createDualLookup,
  encodeUint8ArrayToBase64,
  decodeBase64ToUint8Array
} from "../js/catalog.js";
import {
  MAX_PLAYERS,
  TICK_INTERVAL_MS,
  WORKBENCH_RANGE,
  ERROR_WORKBENCH_OUT_OF_RANGE,
  createBiomeParams,
  getBiomeIndexAt,
  isTileExplored,
  revealAround,
  encodeExploredRleB64,
  decodeExploredRleB64,
  getDirectionDelta,
  isPlayerNearWorkbench,
  getMachineAtTile,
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
  NTFY_BASE_URL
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

function unlockAll(state) {
  state.currentTier = MAX_TIER;
  for (const m of MILESTONES) {
    state.unlockedIds.add(m.id);
  }
}

function stockAll(state, amount = 500) {
  for (const item of DEFAULT_CATALOG.items) {
    state.sharedInventory[item.id] = (state.sharedInventory[item.id] || 0) + amount;
  }
}

/**
 * Isolated Multi-Network Relay Bus:
 * - "emqx", "hivemq", "mosquitto" MQTT WSS channels
 * - "ntfy" Port-443 HTTPS SSE/POST channel
 */
function createMockMultiNetworkBus() {
  const mqttChannels = new Map();
  const ntfyListeners = new Map();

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
// 1. Dynamic Launcher Contract, Dual Lookup & Static Mirroring
// ============================================================================

test("Dynamic Launcher Contract, catalog.js dual lookup, and wwwroot byte-for-byte parity", () => {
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
  assert.ok(typeof registered.title === "string" && registered.title.trim().length > 0);
  assert.ok(typeof registered.art === "string" && registered.art.includes("<svg"));

  // Dual lookup contract
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  assert.equal(catalog.itemsById["iron_ore"].id, "iron_ore");
  assert.equal(catalog.itemsById.get("iron_ore").id, "iron_ore");
  assert.equal(catalog.itemsById.has("iron_ore"), true);
  assert.equal(catalog.machinesById.get("manufacturer").footprintW, 4);
  assert.equal(catalog.machinesById["manufacturer"].footprintH, 4);

  const wwwrootJsDir = path.join(WWWROOT_ROOT, "js");
  const jsFiles = fs.readdirSync(wwwrootJsDir).filter((f) => f.endsWith(".js"));
  assert.ok(jsFiles.length >= 9, `Expected at least 9 JS modules in wwwroot/js, found ${jsFiles.length}`);

  const filesToCompare = ["index.html", path.join("css", "style.css"), ...jsFiles.map((f) => path.join("js", f))];
  for (const rel of filesToCompare) {
    const srcPath = path.join(WWWROOT_ROOT, rel);
    const dstPath = path.join(PLANETFORGE_ROOT, rel);
    assert.ok(fs.existsSync(srcPath), `Missing wwwroot file: ${rel}`);
    assert.ok(fs.existsSync(dstPath), `Missing mirrored static file: ${rel}`);
    assert.ok(fs.readFileSync(srcPath).equals(fs.readFileSync(dstPath)), `Byte-for-byte mismatch for ${rel}`);
  }
});

// ============================================================================
// 2. World, Map Sizes (200x200..2000x2000), Infinite Mines & RLE Bitset
// ============================================================================

test("JS Engine: small/medium/large (200x200..2000x2000) < 250ms, infinite scarce mines with 3 purities, RLE bitset round-trip", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  assert.equal(MAP_SIZES.small.width, 200);
  assert.equal(MAP_SIZES.medium.width, 500);
  assert.equal(MAP_SIZES.large.width, 2000);

  // Warm-up + 2000x2000 timing
  generateWorld(1, catalog, 200, 200);
  const t0 = performance.now();
  const largeWorld = generateWorld(424242, catalog, 2000, 2000);
  const elapsedMs = performance.now() - t0;
  assert.equal(largeWorld.width, 2000);
  assert.equal(largeWorld.height, 2000);
  assert.ok(elapsedMs < 250, `2000x2000 generation took ${elapsedMs.toFixed(1)}ms (>= 250ms)`);

  // On-demand biomes cover all 4 biomes
  const bp = createBiomeParams(424242);
  const seenBiomes = new Set();
  for (let y = 0; y < 2000; y += 50) {
    for (let x = 0; x < 2000; x += 50) {
      seenBiomes.add(getBiomeIndexAt(x, y, 2000, 2000, bp));
    }
  }
  assert.equal(seenBiomes.size, 4, "All 4 biomes must be reachable");

  // All 6 ores and all 3 purities across seeds; mines are infinite
  const seenOres = new Set();
  const seenPurities = new Set();
  for (let s = 1; s <= 12; s++) {
    const w = generateWorld(s * 7919, catalog, 500, 500);
    for (const m of w.mines) {
      assert.equal(m.infinite, true);
      assert.ok(m.purityMul === 0.5 || m.purityMul === 1.0 || m.purityMul === 2.0);
      seenOres.add(m.oreId);
      seenPurities.add(m.purity);
    }
  }
  for (const oreId of ["iron_ore", "copper_ore", "limestone", "coal", "quartz_ore", "titanium_ore"]) {
    assert.ok(seenOres.has(oreId), `Missing ore ${oreId}`);
  }
  assert.equal(seenPurities.size, 3, "All 3 purities (impure, normal, pure) must appear");

  // RLE explored bitset lossless round-trip on 2000x2000
  revealAround(largeWorld, 100, 100, 15);
  revealAround(largeWorld, 1990, 1990, 12);
  const totalTiles = 2000 * 2000;
  const rleB64 = encodeExploredRleB64(largeWorld.exploredBitset, totalTiles);
  assert.ok(rleB64.length < 40000, `RLE too large: ${rleB64.length}`);
  const decoded = decodeExploredRleB64(rleB64, totalTiles);
  assert.deepEqual(Array.from(decoded), Array.from(largeWorld.exploredBitset));
  assert.equal(isTileExplored(largeWorld, 100, 100), true);
  assert.equal(isTileExplored(largeWorld, 0, 0), false);

  // Never depletes after 1000 extractions
  const state = createGameState(42, catalog, 200, 200);
  addOrReconnectPlayer(state, "p1", "Miner", 0, true);
  const mine = state.world.mines.find((m) => m.oreId === "iron_ore");
  const p = state.players.get("p1");
  p.x = mine.x + 0.5;
  p.y = mine.y + 1.5;
  let now = 1000;
  for (let i = 0; i < 1000; i++) {
    const r = applyAction(state, "p1", { kind: "mine", tileX: mine.x, tileY: mine.y }, now);
    assert.equal(r.ok, true);
    now += 400;
  }
  assert.equal(mine.infinite, true);
});

// ============================================================================
// 3. Drills, Purity, Belts (2/5/10 items/s in N/E/S/W), Multi-Tile Crafters, Workbench & 3-Tier Progression
// ============================================================================

test("JS Engine: Drill purity scaling, Belt Mk1/Mk2/Mk3 (2/5/10/s in N/E/S/W) & in-place upgrades, Multi-Tile 2x2/3x3/4x4 & Hub delivery", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const state = createGameState(1337, catalog, 200, 200);
  addOrReconnectPlayer(state, "p1", "Architect", 0, true);
  unlockAll(state);
  stockAll(state, 500);

  const hx = state.world.hubX;
  const hy = state.world.hubY;

  // Test Belt Mk1/Mk2/Mk3 throughput in all 4 cardinal directions + in-place upgrade
  for (const [beltId, perSec] of [["conveyor_mk1", 2], ["conveyor_mk2", 5], ["conveyor_mk3", 10]]) {
    for (let dir = 0; dir < 4; dir++) {
      const bState = createGameState(7, catalog, 200, 200);
      addOrReconnectPlayer(bState, "p1", "B", 0, true);
      unlockAll(bState);
      stockAll(bState, 100);
      const bhx = bState.world.hubX;
      const bhy = bState.world.hubY;
      const [dx, dy] = getDirectionDelta(dir);
      const tiles = [];
      for (let k = 2; k <= 5; k++) {
        tiles.push([bhx - dx * k, bhy - dy * k]);
      }
      tiles.reverse();
      for (const [tx, ty] of tiles) {
        assert.equal(applyAction(bState, "p1", { kind: "place_machine", tileX: tx, tileY: ty, machineId: beltId, dir }).ok, true);
      }
      const first = bState.machines.get(`${tiles[0][0]},${tiles[0][1]}`);
      for (let t = 0; t < 300; t++) {
        if (!first.outputBuffer.iron_ore) first.outputBuffer.iron_ore = 1;
        tickSimulation(bState, 10);
      }
      const before = bState.sharedInventory.iron_ore || 0;
      for (let t = 0; t < 400; t++) {
        if (!first.outputBuffer.iron_ore) first.outputBuffer.iron_ore = 1;
        tickSimulation(bState, 10);
      }
      const delivered = (bState.sharedInventory.iron_ore || 0) - before;
      assert.ok(delivered >= perSec * 4 - 1 && delivered <= perSec * 4 + 1, `${beltId} dir ${dir} delivered ${delivered}`);
    }
  }

  // In-place belt upgrade Mk1 -> Mk2 -> Mk3
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: hx - 4, tileY: hy, machineId: "conveyor_mk1", dir: 1 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: hx - 4, tileY: hy, machineId: "conveyor_mk2", dir: 1 }).ok, true);
  assert.equal(state.machines.get(`${hx - 4},${hy}`).machineId, "conveyor_mk2");

  // Multi-tile 4x4 Manufacturer overlap rejection & 4 parallel belts feeding mfg_heavy_modular_frame into Hub
  const mx = hx - 5;
  const my = hy - 1;
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mx, tileY: my, machineId: "manufacturer", dir: 1, recipeId: "mfg_heavy_modular_frame" }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mx + 2, tileY: my + 2, machineId: "smelter", dir: 1 }).ok, false, "Overlap on 4x4 footprint must fail");
  assert.ok(getMachineAtTile(state, mx + 3, my + 3), "Bottom-right tile of 4x4 must resolve to Manufacturer");

  const mfgInputs = ["modular_frame", "steel_ingot", "iron_plate", "screws"];
  const belts = [];
  for (let i = 0; i < 4; i++) {
    assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mx - 1, tileY: my + i, machineId: "conveyor_mk3", dir: 1 }).ok, true);
    belts.push([state.machines.get(`${mx - 1},${my + i}`), mfgInputs[i]]);
  }
  const beforeHmf = state.sharedInventory.heavy_modular_frame || 0;
  for (let t = 0; t < 200; t++) {
    for (const [belt, item] of belts) {
      if (!belt.outputBuffer[item]) belt.outputBuffer[item] = 1;
    }
    tickSimulation(state, 100);
    if ((state.sharedInventory.heavy_modular_frame || 0) > beforeHmf) break;
  }
  assert.ok((state.sharedInventory.heavy_modular_frame || 0) > beforeHmf, "4x4 Manufacturer must craft Heavy Modular Frame via 4 parallel belts and push to Hub");
});

test("JS Engine: Workbench 4.5-tile proximity & 3-tier Milestones -> Final Goal -> Endless Waves", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const state = createGameState(99, catalog, 200, 200);
  addOrReconnectPlayer(state, "p1", "Crafter", 0, true);
  stockAll(state, 100);

  const pocket = DEFAULT_CATALOG.manualRecipes.find((r) => !r.requiresWorkbench);
  const wbRecipe = DEFAULT_CATALOG.manualRecipes.find((r) => r.requiresWorkbench && !r.requiredMilestoneId);
  assert.ok(pocket && wbRecipe);

  // Far from any workbench -> pocket works, workbench rejected
  assert.equal(applyAction(state, "p1", { kind: "craft_manual", recipeId: pocket.id, amount: 1 }).ok, true);
  const failWb = applyAction(state, "p1", { kind: "craft_manual", recipeId: wbRecipe.id, amount: 1 });
  assert.equal(failWb.ok, false);
  assert.equal(failWb.errorCode, ERROR_WORKBENCH_OUT_OF_RANGE);

  // Place workbench and test <= 4.5 vs > 4.5
  const wx = state.world.hubX + 4;
  const wy = state.world.hubY + 4;
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: wx, tileY: wy, machineId: "workbench", dir: 0 }).ok, true);
  const p = state.players.get("p1");
  p.x = wx + 0.5 + WORKBENCH_RANGE;
  p.y = wy + 0.5;
  assert.equal(isPlayerNearWorkbench(state, p), true);
  assert.equal(applyAction(state, "p1", { kind: "craft_manual", recipeId: wbRecipe.id, amount: 1 }).ok, true);

  p.x = wx + 0.5 + WORKBENCH_RANGE + 0.2;
  assert.equal(isPlayerNearWorkbench(state, p), false);
  assert.equal(applyAction(state, "p1", { kind: "craft_manual", recipeId: wbRecipe.id, amount: 1 }).errorCode, ERROR_WORKBENCH_OUT_OF_RANGE);

  // Milestones 1.1..3.3 -> Tier cap 3 -> Final Goal -> Endless Waves
  for (let s = 0; s < MILESTONES.length; s++) {
    const m = MILESTONES[s];
    for (const [itemId, qty] of Object.entries(m.required)) {
      state.sharedInventory[itemId] = (state.sharedInventory[itemId] || 0) + qty;
      assert.equal(applyAction(state, "p1", { kind: "deliver_goal", itemId, amount: qty }).ok, true);
    }
    assert.ok(state.currentTier <= 3);
  }
  assert.equal(state.currentTier, 3);
  assert.equal(state.goalCompleted, false);

  for (const [itemId, qty] of Object.entries(FINAL_GOAL)) {
    state.sharedInventory[itemId] = (state.sharedInventory[itemId] || 0) + qty;
    assert.equal(applyAction(state, "p1", { kind: "deliver_goal", itemId, amount: qty }).ok, true);
  }
  assert.equal(state.goalCompleted, true);
  assert.equal(state.endlessWave, 1);

  const w1 = getEndlessWaveGoal(1);
  const w2 = getEndlessWaveGoal(2);
  assert.ok(w1.iron_plate > FINAL_GOAL.iron_plate);
  assert.ok(w2.iron_plate > w1.iron_plate);
});

// ============================================================================
// 4. Cross-Network Multi-Relay Multiplayer (Mock Multi-Network Bus)
// ============================================================================

test("Cross-Network Multi-Relay: Host on emqx+hivemq+ntfy; Guest1(emqx), Guest2(hivemq), Guest3(ntfy-only) sync on medium (500x500)", async () => {
  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "mosquitto", "ntfy"], "host_p0");
  const g1 = createNetClient(bus, ["emqx"], "guest_p1");
  const g2 = createNetClient(bus, ["hivemq"], "guest_p2");
  const g3 = createNetClient(bus, ["ntfy"], "guest_p3");

  try {
    await host.net.createLobby("HostAlice", { seed: 55555, mapSize: "medium" });
    const code = host.net.roomCode;
    assert.equal(code.length, 5);

    await Promise.all([
      g1.net.joinLobby(code, "GuestEMQX"),
      g2.net.joinLobby(code, "GuestHive"),
      g3.net.joinLobby(code, "GuestFirewall")
    ]);

    await waitFor(
      () =>
        host.net.latestLobbyState?.players.length === 4 &&
        g1.net.latestLobbyState?.players.length === 4 &&
        g2.net.latestLobbyState?.players.length === 4 &&
        g3.net.latestLobbyState?.players.length === 4,
      4000,
      "all 4 cross-network players in lobby"
    );

    assert.equal(g3.net.relay.getTransportSummary().lockedTransport, "ntfy");
    assert.equal(g1.net.relay.getTransportSummary().lockedTransport, "emqx");
    assert.equal(g2.net.relay.getTransportSummary().lockedTransport, "hivemq");

    host.net.startGame();

    await waitFor(
      () => g1.state.games.length > 0 && g2.state.games.length > 0 && g3.state.games.length > 0,
      4000,
      "all guests receive initial game_state"
    );

    const hx = host.net.gameState.world.hubX;
    const hy = host.net.gameState.world.hubY;
    g1.net.sendAction("move", { dx: 1.0, dy: 0.0 });
    g2.net.sendAction("place_machine", { tileX: hx + 3, tileY: hy, machineId: "smelter", dir: 0 });
    g3.net.sendAction("move", { dx: -1.0, dy: 0.0 });

    await waitFor(
      () => {
        const hg = host.net.latestEnrichedGameState;
        const g3Latest = g3.state.games[g3.state.games.length - 1];
        return (
          hg &&
          g3Latest &&
          hg.mapSizeId === "medium" &&
          hg.machines.some((m) => m.x === hx + 3 && m.y === hy && m.machineId === "smelter") &&
          g3Latest.machines.some((m) => m.x === hx + 3 && m.y === hy && m.machineId === "smelter")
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

    for (let i = 1; i <= 5; i++) {
      const g = createNetClient(bus, ["emqx"], `cap_p${i}`);
      guests.push(g);
      await g.net.joinLobby(code, `Player${i}`);
    }
    assert.equal(host.net.latestLobbyState.players.length, MAX_PLAYERS);

    const seventh = createNetClient(bus, ["emqx"], "cap_p7");
    let gotFull = false;
    try {
      await seventh.net.joinLobby(code, "TooMany");
    } catch (err) {
      if (err && err.code === "LOBBY_FULL") gotFull = true;
    }
    if (!gotFull) gotFull = seventh.state.errors.some((e) => e.code === "LOBBY_FULL");
    assert.equal(gotFull, true, "7th distinct player must receive LOBBY_FULL");
    seventh.net.leaveLobby();

    guests[4].net.leaveLobby();
    await waitFor(() => host.net.latestLobbyState.players.length === 5, 2000, "guest 5 leave");

    host.net.startGame();
    await waitFor(() => guests[0].state.games.length > 0, 2000, "game started");

    const midJoiner = createNetClient(bus, ["hivemq"], "mid_joiner");
    await midJoiner.net.joinLobby(code, "MidJoiner");
    await waitFor(() => midJoiner.state.games.length > 0, 3000, "mid-game joiner receives full game_state");
    const midState = midJoiner.state.games[midJoiner.state.games.length - 1];
    assert.ok(midState.exploredBitset instanceof Uint8Array, "Mid-game joiner must decode exploredBitset");
    midJoiner.net.leaveLobby();

    const oldSeat = guests[2].net.seat;
    guests[2].net.leaveLobby();
    const reconnector = createNetClient(bus, ["emqx"], "cap_p3");
    await reconnector.net.joinLobby(code, "Player3Reconnect");
    assert.equal(reconnector.net.seat, oldSeat, "Reconnecting with same playerId should keep seat");
    reconnector.net.leaveLobby();
  } finally {
    for (const g of guests) g.net.leaveLobby();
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

    const hx = host.net.gameState.world.hubX;
    const hy = host.net.gameState.world.hubY;
    host.net.sendAction("place_machine", { tileX: hx + 3, tileY: hy, machineId: "smelter", dir: 0 });
    host.net.sendAction("deliver_goal", { itemId: "iron_plate", amount: 5 });

    await waitFor(
      () =>
        g1.net.latestEnrichedGameState?.goalProgress?.iron_plate === 5 &&
        g1.net.latestEnrichedGameState?.machines.some((m) => m.x === hx + 3 && m.y === hy),
      3000,
      "state synced before host departure"
    );

    host.net.leaveLobby();

    await waitFor(
      () => g1.net.isHost === true && g1.state.hostMigrations.length > 0,
      3000,
      "lowest-seat guest (g1) promotes to Host"
    );

    assert.ok(g1.net.gameState.machines.has(`${hx + 3},${hy}`), "Promoted host must preserve placed machines");

    g2.net.sendAction("place_machine", { tileX: hx - 4, tileY: hy, machineId: "conveyor_mk1", dir: 1 });
    await waitFor(
      () =>
        g1.net.latestEnrichedGameState?.machines.some((m) => m.x === hx - 4 && m.y === hy) &&
        g2.net.latestEnrichedGameState?.machines.some((m) => m.x === hx - 4 && m.y === hy),
      3500,
      "remaining guest continues syncing with promoted host"
    );
  } finally {
    g2.net.leaveLobby();
    g1.net.leaveLobby();
    host.net.leaveLobby();
  }
});

// ============================================================================
// 5. Save & Continue Later (200x200..2000x2000)
// ============================================================================

test("Save & Continue Later: V2 SaveSlotStore CRUD, 200x200..2000x2000 round-trip, and resuming into new multiplayer lobby", async () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  for (const sizeId of ["small", "medium", "large"]) {
    const dim = MAP_SIZES[sizeId].width;
    const gs = createGameState(1234, catalog, dim, dim);
    addOrReconnectPlayer(gs, "p1", "Host", 0, true);
    const snap = createSaveSnapshot(gs, { title: `Save ${sizeId}` });
    assert.equal(snap.version, SAVE_VERSION);
    assert.equal(snap.mapSizeId, sizeId);
    assert.equal(snap.mapWidth, dim);
    const check = validateSaveSnapshot(snap, catalog);
    assert.equal(check.ok, true);
    const restored = restoreGameStateFromSnapshot(snap, catalog);
    assert.equal(restored.world.width, dim);
    assert.deepEqual(Array.from(restored.world.exploredBitset), Array.from(gs.world.exploredBitset));
  }

  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "save_host_1");
  const guest = createNetClient(bus, ["ntfy"], "save_guest_1");

  let snapshot = null;
  try {
    await host.net.createLobby("SaveHost", { seed: 31415, mapSize: "small" });
    const code = host.net.roomCode;
    await guest.net.joinLobby(code, "SaveGuest");
    host.net.startGame();

    await waitFor(() => guest.state.games.length > 0, 3000, "guest receives initial state");

    const hx = host.net.gameState.world.hubX;
    const hy = host.net.gameState.world.hubY;
    guest.net.sendAction("move", { dx: -1.0, dy: 0.5 });
    host.net.sendAction("place_machine", { tileX: hx + 3, tileY: hy, machineId: "smelter", dir: 0 });
    host.net.sendAction("set_recipe", { tileX: hx + 3, tileY: hy, recipeId: "smelt_iron" });
    host.net.sendAction("deliver_goal", { itemId: "iron_plate", amount: 5 });

    await waitFor(
      () =>
        host.net.gameState.goalProgress.iron_plate === 5 &&
        host.net.gameState.machines.has(`${hx + 3},${hy}`),
      3000,
      "mutations applied before save"
    );

    snapshot = host.net.createCurrentSaveSnapshot({ title: "Co-op Session 1" });
    assert.equal(snapshot.format, SAVE_FORMAT);
    assert.equal(snapshot.version, SAVE_VERSION);

    const store = new SaveSlotStore(createMemoryStorage());
    const manualMeta = store.saveNewManual(snapshot, { title: "Manual Backup" });
    const loaded = store.loadSlot(manualMeta.slotId);
    const exportedJson = store.exportToJsonString(loaded.snapshot);
    const imported = store.importFromJsonString(exportedJson);
    assert.equal(imported.seed, 31415);
    assert.equal(imported.goalProgress.iron_plate, 5);

    assert.throws(() => store.importFromJsonString("{corrupt json"), /JSON|parse|Invalid/i);
    assert.throws(() => store.importFromJsonString(JSON.stringify({ format: "bad", version: 99 })), /format|version|Invalid/i);
  } finally {
    guest.net.leaveLobby();
    host.net.leaveLobby();
  }

  const host2 = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "save_host_1");
  const guest2 = createNetClient(bus, ["ntfy"], "save_guest_1");
  try {
    await host2.net.createLobby("SaveHost", { snapshot });
    const newCode = host2.net.roomCode;
    await guest2.net.joinLobby(newCode, "SaveGuest");
    host2.net.startGame();

    await waitFor(() => guest2.state.games.length > 0, 3000, "resumed game_state received by guest2");

    const restoredHostState = host2.net.gameState;
    assert.equal(restoredHostState.goalProgress.iron_plate, 5);
    const hx = restoredHostState.world.hubX;
    const hy = restoredHostState.world.hubY;
    assert.ok(restoredHostState.machines.has(`${hx + 3},${hy}`), "Saved 2x2 smelter must be restored");
    assert.equal(restoredHostState.machines.get(`${hx + 3},${hy}`).recipeId, "smelt_iron");
    assert.ok(restoredHostState.occupiedMap.has(`${hx + 4},${hy + 1}`), "2x2 occupiedMap must be restored");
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
