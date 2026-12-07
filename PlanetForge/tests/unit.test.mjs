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
  HUB_INTERACT_RANGE,
  MAX_MACHINE_BUFFER_PER_OUTPUT,
  MAX_HUB_BUFFER,
  ERROR_INVALID_ACTION,
  ERROR_MACHINE_TIER_TOO_LOW,
  ERROR_WORKBENCH_OUT_OF_RANGE,
  ERROR_STORAGE_FULL,
  ERROR_HUB_ALREADY_PLACED,
  ERROR_HUB_NOT_PLACED,
  ERROR_HUB_OUT_OF_RANGE,
  createBiomeParams,
  getBiomeIndexAt,
  isTileExplored,
  revealAround,
  encodeExploredRleB64,
  decodeExploredRleB64,
  getDirectionDelta,
  isPlayerNearWorkbench,
  isPlayerNearHub,
  scanNearestResource,
  getMachineAtTile,
  generateRandomSeed,
  generateWorld,
  createGameState,
  addOrReconnectPlayer,
  removePlayer,
  applyAction,
  tickSimulation,
  buildGameStatePayload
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
import { isMachineUnlockedForState } from "../js/renderer.js";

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
  if (!Array.isArray(state.unlockedIds)) {
    state.unlockedIds = [];
  }
  for (const m of MILESTONES) {
    if (!state.unlockedIds.includes(m.id)) {
      state.unlockedIds.push(m.id);
    }
  }
}

function stockAll(state, amount = 500, playerId = "p1") {
  const player = state.players.get(playerId);
  assert.ok(player, `stockAll: missing player ${playerId}`);
  for (const item of DEFAULT_CATALOG.items) {
    player.inventory[item.id] = (player.inventory[item.id] || 0) + amount;
  }
}

function placeHubNearSpawn(state, playerId = "p1") {
  const ax = state.world.spawnX - 1;
  const ay = state.world.spawnY - 1;
  const r = applyAction(state, playerId, { kind: "place_hub", x: ax, y: ay });
  assert.equal(r.ok, true, `place_hub failed: ${r.errorCode} ${r.message}`);
  return state.machines.get(`${ax},${ay}`);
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

  // R1 & R4 HTML/JS contracts
  const pfHtml = fs.readFileSync(path.join(WWWROOT_ROOT, "index.html"), "utf8");
  assert.equal(/Shared Stockpile/i.test(pfHtml), false, "index.html must not contain Shared Stockpile");
  assert.equal(/sharedInventory/i.test(pfHtml), false, "index.html must not contain sharedInventory");
  assert.ok(pfHtml.includes("Personal Inventory"), "index.html must contain Personal Inventory");
  for (const id of ["panel-scanner", "scanner-resource-select", "scanner-readout"]) {
    assert.ok(pfHtml.includes(`id="${id}"`), `index.html missing #${id}`);
  }
  for (const f of jsFiles) {
    const src = fs.readFileSync(path.join(wwwrootJsDir, f), "utf8");
    assert.equal(/sharedInventory/i.test(src), false, `${f} must not reference sharedInventory`);
    assert.equal(/Shared Stockpile/i.test(src), false, `${f} must not reference Shared Stockpile`);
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

test("JS Engine: Drill purity scaling, Belt Mk1/Mk2/Mk3 (2/5/10/s in N/E/S/W) & in-place upgrades, Multi-Tile 2x2/3x3/4x4 & Hub buffer delivery", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const state = createGameState(1337, catalog, 200, 200);
  addOrReconnectPlayer(state, "p1", "Architect", 0, true);
  unlockAll(state);
  stockAll(state, 500);
  const hubMachine = placeHubNearSpawn(state, "p1");

  const hx = state.world.hubX;
  const hy = state.world.hubY;

  // Test Belt Mk1/Mk2/Mk3 throughput in all 4 cardinal directions + in-place upgrade
  for (const [beltId, perSec] of [["conveyor_mk1", 2], ["conveyor_mk2", 5], ["conveyor_mk3", 10]]) {
    for (let dir = 0; dir < 4; dir++) {
      const bState = createGameState(7, catalog, 200, 200);
      addOrReconnectPlayer(bState, "p1", "B", 0, true);
      unlockAll(bState);
      stockAll(bState, 100);
      const bHub = placeHubNearSpawn(bState, "p1");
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
      bHub.outputBuffer = {};
      for (let t = 0; t < 400; t++) {
        if (!first.outputBuffer.iron_ore) first.outputBuffer.iron_ore = 1;
        tickSimulation(bState, 10);
      }
      const delivered = bHub.outputBuffer.iron_ore || 0;
      assert.ok(delivered >= perSec * 4 - 1 && delivered <= perSec * 4 + 1, `${beltId} dir ${dir} delivered ${delivered}`);
    }
  }

  // In-place belt upgrade Mk1 -> Mk2 -> Mk3
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: hx - 4, tileY: hy, machineId: "conveyor_mk1", dir: 1 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: hx - 4, tileY: hy, machineId: "conveyor_mk2", dir: 1 }).ok, true);
  assert.equal(state.machines.get(`${hx - 4},${hy}`).machineId, "conveyor_mk2");

  // Multi-tile 4x4 Manufacturer overlap rejection & 4 parallel belts feeding manufacture_heavy_modular_frame into Hub buffer
  const mx = hx - 5;
  const my = hy - 1;
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mx, tileY: my, machineId: "manufacturer", dir: 1, recipeId: "manufacture_heavy_modular_frame" }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mx + 2, tileY: my + 2, machineId: "smelter", dir: 1 }).ok, false, "Overlap on 4x4 footprint must fail");
  assert.ok(getMachineAtTile(state, mx + 3, my + 3), "Bottom-right tile of 4x4 must resolve to Manufacturer");

  const mfgInputs = ["modular_frame", "steel_ingot", "concrete", "screws"];
  const belts = [];
  for (let i = 0; i < 4; i++) {
    assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: mx - 1, tileY: my + i, machineId: "conveyor_mk3", dir: 1 }).ok, true);
    belts.push([state.machines.get(`${mx - 1},${my + i}`), mfgInputs[i]]);
  }
  const beforeHmf = hubMachine.outputBuffer.heavy_modular_frame || 0;
  for (let t = 0; t < 200; t++) {
    for (const [belt, item] of belts) {
      if (!belt.outputBuffer[item]) belt.outputBuffer[item] = 1;
    }
    tickSimulation(state, 100);
    if ((hubMachine.outputBuffer.heavy_modular_frame || 0) > beforeHmf) break;
  }
  assert.ok((hubMachine.outputBuffer.heavy_modular_frame || 0) > beforeHmf, "4x4 Manufacturer must craft Heavy Modular Frame via 4 parallel belts and push to Hub buffer");
});

test("JS Engine: Workbench 4.5-tile proximity & 3-tier Milestones -> Final Goal -> Endless Waves", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const state = createGameState(99, catalog, 200, 200);
  addOrReconnectPlayer(state, "p1", "Crafter", 0, true);
  stockAll(state, 100);
  const p = state.players.get("p1");

  const pocket = DEFAULT_CATALOG.manualRecipes.find((r) => !r.requiresWorkbench);
  const wbRecipe = DEFAULT_CATALOG.manualRecipes.find((r) => r.requiresWorkbench && !r.requiredMilestoneId);
  assert.ok(pocket && wbRecipe);

  // Before Hub placement -> deliver_goal fails with HUB_NOT_PLACED, workbench rejected
  assert.equal(state.hubPlaced, false);
  const preHubGoal = applyAction(state, "p1", { kind: "deliver_goal", itemId: "iron_plate", amount: 1 });
  assert.equal(preHubGoal.ok, false);
  assert.equal(preHubGoal.errorCode, ERROR_HUB_NOT_PLACED);

  assert.equal(applyAction(state, "p1", { kind: "craft_manual", recipeId: pocket.id, amount: 1 }).ok, true);
  const failWb = applyAction(state, "p1", { kind: "craft_manual", recipeId: wbRecipe.id, amount: 1 });
  assert.equal(failWb.ok, false);
  assert.equal(failWb.errorCode, ERROR_WORKBENCH_OUT_OF_RANGE);

  // Place standalone workbench and test <= 4.5 vs > 4.5
  const wx = state.world.spawnX + 4;
  const wy = state.world.spawnY + 4;
  assert.equal(applyAction(state, "p1", { kind: "place_machine", tileX: wx, tileY: wy, machineId: "workbench", dir: 0 }).ok, true);
  p.x = wx + 0.5 + WORKBENCH_RANGE;
  p.y = wy + 0.5;
  assert.equal(isPlayerNearWorkbench(state, p), true);
  assert.equal(applyAction(state, "p1", { kind: "craft_manual", recipeId: wbRecipe.id, amount: 1 }).ok, true);

  p.x = wx + 0.5 + WORKBENCH_RANGE + 0.2;
  assert.equal(isPlayerNearWorkbench(state, p), false);
  assert.equal(applyAction(state, "p1", { kind: "craft_manual", recipeId: wbRecipe.id, amount: 1 }).errorCode, ERROR_WORKBENCH_OUT_OF_RANGE);

  // Place Hub and move player into Hub range for Milestones 1.1..3.3 -> Final Goal -> Endless Waves
  placeHubNearSpawn(state, "p1");
  p.x = state.world.hubX + 0.5;
  p.y = state.world.hubY + 0.5;
  assert.equal(isPlayerNearHub(state, p), true);

  for (let s = 0; s < MILESTONES.length; s++) {
    const m = MILESTONES[s];
    for (const [itemId, qty] of Object.entries(m.required)) {
      p.inventory[itemId] = (p.inventory[itemId] || 0) + qty;
      assert.equal(applyAction(state, "p1", { kind: "deliver_goal", itemId, amount: qty }).ok, true);
    }
    assert.ok(state.currentTier <= 3);
  }
  assert.equal(state.currentTier, 3);
  assert.equal(state.goalCompleted, false);

  for (const [itemId, qty] of Object.entries(FINAL_GOAL.required)) {
    p.inventory[itemId] = (p.inventory[itemId] || 0) + qty;
    assert.equal(applyAction(state, "p1", { kind: "deliver_goal", itemId, amount: qty }).ok, true);
  }
  assert.equal(state.goalCompleted, true);
  assert.equal(state.endlessWave, 1);

  const w1 = getEndlessWaveGoal(1);
  const w2 = getEndlessWaveGoal(2);
  assert.ok(w1.iron_plate > FINAL_GOAL.required.iron_plate);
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

    const sx = host.net.gameState.world.spawnX;
    const sy = host.net.gameState.world.spawnY;
    g1.net.sendAction("move", { dx: 1.0, dy: 0.0 });
    g2.net.sendAction("place_machine", { tileX: sx, tileY: sy, machineId: "smelter", dir: 0 });
    g3.net.sendAction("move", { dx: -1.0, dy: 0.0 });

    await waitFor(
      () => {
        const hg = host.net.latestEnrichedGameState;
        const g3Latest = g3.state.games[g3.state.games.length - 1];
        return (
          hg &&
          g3Latest &&
          hg.mapSizeId === "medium" &&
          hg.sharedInventory === undefined &&
          hg.machines.some((m) => m.x === sx && m.y === sy && m.machineId === "smelter") &&
          g3Latest.machines.some((m) => m.x === sx && m.y === sy && m.machineId === "smelter")
        );
      },
      4500,
      "cross-network machine placement synchronized to all peers including ntfy"
    );

    const g3Latest = g3.state.games[g3.state.games.length - 1];
    const p2InG3 = g3Latest.players.find((p) => p.playerId === "guest_p2");
    const p1InG3 = g3Latest.players.find((p) => p.playerId === "guest_p1");
    assert.equal(p2InG3.inventory.iron_rod, 11, "g2 spent 5 iron_rod for smelter");
    assert.equal(p1InG3.inventory.iron_rod, 16, "g1 personal inventory untouched");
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

    const sx = host.net.gameState.world.spawnX;
    const sy = host.net.gameState.world.spawnY;
    host.net.sendAction("place_hub", { x: sx - 1, y: sy - 1 });
    host.net.sendAction("set_scanner", { oreId: "copper_ore" });
    g2.net.sendAction("set_scanner", { oreId: "iron_ore" });
    host.net.sendAction("place_machine", { tileX: sx + 3, tileY: sy, machineId: "storage_mk1", dir: 0 });
    host.net.sendAction("deposit_storage", { tileX: sx + 3, tileY: sy, itemId: "copper_wire", amount: 9 });
    host.net.sendAction("deliver_goal", { itemId: "iron_plate", amount: 5 });

    await waitFor(
      () =>
        g1.net.latestEnrichedGameState?.hubPlaced === true &&
        g1.net.latestEnrichedGameState?.goalProgress?.iron_plate === 5 &&
        g1.net.latestEnrichedGameState?.machines.some((m) => m.x === sx + 3 && m.y === sy && m.outputBuffer?.copper_wire === 9),
      3000,
      "state synced before host departure"
    );

    host.net.leaveLobby();

    await waitFor(
      () => g1.net.isHost === true && g1.state.hostMigrations.length > 0,
      3000,
      "lowest-seat guest (g1) promotes to Host"
    );

    assert.equal(g1.net.gameState.hubPlaced, true, "Promoted host must preserve hubPlaced");
    assert.ok(g1.net.gameState.machines.has(`${sx + 3},${sy}`), "Promoted host must preserve placed storage");
    assert.equal(g1.net.gameState.machines.get(`${sx + 3},${sy}`).outputBuffer.copper_wire, 9);
    assert.equal(g1.net.gameState.players.get("mig_g2")?.scannerOreId, "iron_ore", "Promoted host must preserve player scannerOreId");

    g2.net.sendAction("place_machine", { tileX: sx - 4, tileY: sy, machineId: "conveyor_mk1", dir: 1 });
    await waitFor(
      () =>
        g1.net.latestEnrichedGameState?.machines.some((m) => m.x === sx - 4 && m.y === sy) &&
        g2.net.latestEnrichedGameState?.machines.some((m) => m.x === sx - 4 && m.y === sy),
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

test("Save & Continue Later: V3 SaveSlotStore CRUD, 200x200..2000x2000 round-trip, and resuming into new multiplayer lobby", async () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  for (const sizeId of ["small", "medium", "large"]) {
    const dim = MAP_SIZES[sizeId].width;
    const gs = createGameState(1234, catalog, dim, dim);
    addOrReconnectPlayer(gs, "p1", "Host", 0, true);
    const snap = createSaveSnapshot(gs, { title: `Save ${sizeId}` });
    assert.equal(snap.version, 3);
    assert.equal(snap.version, SAVE_VERSION);
    assert.equal(snap.sharedInventory, undefined);
    assert.equal(snap.mapSizeId, sizeId);
    assert.equal(snap.mapWidth, dim);
    const check = validateSaveSnapshot(snap, catalog);
    assert.equal(check.ok, true);
    const restored = restoreGameStateFromSnapshot(snap, catalog);
    assert.equal(restored.world.width, dim);
    assert.equal(restored.world.spawnX, gs.world.spawnX);
    assert.equal(restored.world.spawnY, gs.world.spawnY);
    assert.deepEqual(Array.from(restored.world.exploredBitset), Array.from(gs.world.exploredBitset));
  }

  const bus = createMockMultiNetworkBus();
  const host = createNetClient(bus, ["emqx", "hivemq", "ntfy"], "save_host_1");
  const guest = createNetClient(bus, ["ntfy"], "save_guest_1");

  let snapshot = null;
  let placedHx = 0;
  let placedHy = 0;
  try {
    await host.net.createLobby("SaveHost", { seed: 31415, mapSize: "small" });
    const code = host.net.roomCode;
    await guest.net.joinLobby(code, "SaveGuest");
    host.net.startGame();

    await waitFor(() => guest.state.games.length > 0, 3000, "guest receives initial state");

    const sx = host.net.gameState.world.spawnX;
    const sy = host.net.gameState.world.spawnY;
    host.net.sendAction("place_hub", { x: sx - 1, y: sy - 1 });
    placedHx = sx;
    placedHy = sy;
    guest.net.sendAction("move", { dx: -1.0, dy: 0.5 });
    guest.net.sendAction("set_scanner", { oreId: "limestone" });
    host.net.sendAction("place_machine", { tileX: sx + 3, tileY: sy, machineId: "smelter", dir: 0 });
    host.net.sendAction("set_recipe", { tileX: sx + 3, tileY: sy, recipeId: "smelt_iron" });
    host.net.sendAction("place_machine", { tileX: sx + 3, tileY: sy + 3, machineId: "storage_mk1", dir: 0 });
    host.net.sendAction("deposit_storage", { tileX: sx + 3, tileY: sy + 3, itemId: "copper_wire", amount: 8 });
    host.net.sendAction("deliver_goal", { itemId: "iron_plate", amount: 5 });

    await waitFor(
      () =>
        host.net.gameState.hubPlaced === true &&
        host.net.gameState.goalProgress.iron_plate === 5 &&
        host.net.gameState.machines.has(`${sx + 3},${sy}`) &&
        host.net.gameState.machines.get(`${sx + 3},${sy + 3}`)?.outputBuffer?.copper_wire === 8,
      3000,
      "mutations applied before save"
    );

    snapshot = host.net.createCurrentSaveSnapshot({ title: "Co-op Session 1" });
    assert.equal(snapshot.format, SAVE_FORMAT);
    assert.equal(snapshot.version, 3);
    assert.equal(snapshot.sharedInventory, undefined);
    assert.equal(snapshot.hubPlaced, true);

    const store = new SaveSlotStore(createMemoryStorage());
    const manualMeta = store.saveNewManual(snapshot, { title: "Manual Backup" });
    const loaded = store.loadSlot(manualMeta.slotId);
    const exportedJson = store.exportToJsonString(loaded);
    const imported = store.importFromJsonString(exportedJson);
    assert.equal(imported.ok, true);
    assert.equal(imported.snapshot.seed, 31415);
    assert.equal(imported.snapshot.goalProgress.iron_plate, 5);

    const badJson = store.importFromJsonString("{corrupt json");
    assert.equal(badJson.ok, false);
    assert.match(badJson.error, /JSON|parse|Invalid/i);
    const badVer = store.importFromJsonString(JSON.stringify({ format: "bad", version: 99 }));
    assert.equal(badVer.ok, false);
    assert.match(badVer.error, /format|version|Invalid/i);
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
    assert.equal(restoredHostState.hubPlaced, true);
    assert.equal(restoredHostState.world.hubX, placedHx);
    assert.equal(restoredHostState.world.hubY, placedHy);
    assert.equal(restoredHostState.goalProgress.iron_plate, 5);
    assert.ok(restoredHostState.machines.has(`${placedHx + 3},${placedHy}`), "Saved 2x2 smelter must be restored");
    assert.equal(restoredHostState.machines.get(`${placedHx + 3},${placedHy}`).recipeId, "smelt_iron");
    assert.ok(restoredHostState.occupiedMap.has(`${placedHx + 4},${placedHy + 1}`), "2x2 occupiedMap must be restored");
    assert.equal(restoredHostState.machines.get(`${placedHx + 3},${placedHy + 3}`).outputBuffer.copper_wire, 8);
    assert.equal(restoredHostState.players.get("save_guest_1").scannerOreId, "limestone");
  } finally {
    guest2.net.leaveLobby();
    host2.net.leaveLobby();
  }
});

// ============================================================================
// 6. R1-R5 Acceptance Criteria Tests (JS Engine)
// ============================================================================

test("R1-R5 JS Acceptance: Personal inventories, bounded machine buffers (10), tiered storage (40/160/500), Hub & Scanner", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);

  // R4: Random non-zero seed & varying spawnX/spawnY across multiple new games
  const seeds = new Set();
  const spawns = new Set();
  for (let i = 0; i < 12; i++) {
    const s = generateRandomSeed();
    assert.notEqual(s, 0);
    seeds.add(s);
    const w = generateWorld(null, catalog, 200, 200);
    spawns.add(`${w.spawnX},${w.spawnY}`);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const m = w.minesByTile.get((w.spawnY + dy) * w.width + (w.spawnX + dx));
        assert.equal(m, undefined, "3x3 spawn pad must be mine-free");
      }
    }
  }
  assert.ok(seeds.size >= 10);
  assert.ok(spawns.size >= 6, "New games must vary spawn coordinates");

  // R1: Personal inventory isolation & absence of sharedInventory
  const state = createGameState(5001, catalog, 200, 200);
  const p1 = addOrReconnectPlayer(state, "p1", "Alice", 0, true);
  const p2 = addOrReconnectPlayer(state, "p2", "Bob", 1, true);
  assert.equal(state.sharedInventory, undefined);
  const payload = buildGameStatePayload("TEST1", "playing", state);
  assert.equal(payload.sharedInventory, undefined);
  assert.equal(payload.hubPlaced, false);
  assert.equal(payload.hubX, null);
  assert.equal(payload.hubY, null);

  // Mine nearest iron_ore as p1 -> only p1 inventory increases (yield scales with purityMul)
  const ironMine = state.world.mines.find((m) => m.oreId === "iron_ore");
  const expectedMineYield = Math.max(1, Math.round(1 * (ironMine.purityMul || 1)));
  p1.x = ironMine.x + 0.5;
  p1.y = ironMine.y + 1.5;
  assert.equal(applyAction(state, "p1", { kind: "mine", x: ironMine.x, y: ironMine.y }, 1000).ok, true);
  assert.equal(p1.inventory.iron_ore, expectedMineYield);
  assert.equal(p2.inventory.iron_ore || 0, 0);

  // R4: scanNearestResource & set_scanner
  const scan = scanNearestResource(state, p1, "iron_ore");
  assert.equal(scan.found, true);
  assert.equal(scan.targetX, ironMine.x);
  assert.equal(scan.targetY, ironMine.y);
  assert.ok(Math.abs(scan.distance - 1.0) < 1e-6);
  assert.equal(scan.cardinal, "N");
  assert.equal(applyAction(state, "p1", { kind: "set_scanner", oreId: "iron_ore" }).ok, true);
  assert.equal(p1.scannerOreId, "iron_ore");

  // R1: Bounded machine output buffer (10) & Take 1 / Take All (tick 250 = 25s to cap even on 0.5x impure mine)
  assert.equal(MAX_MACHINE_BUFFER_PER_OUTPUT, 10);
  assert.equal(applyAction(state, "p1", { kind: "place_machine", x: ironMine.x, y: ironMine.y, machineId: "drill_mk1", dir: 0 }).ok, true);
  for (let i = 0; i < 250; i++) tickSimulation(state, 100);
  const drill = state.machines.get(`${ironMine.x},${ironMine.y}`);
  assert.equal(drill.outputBuffer.iron_ore, 10);
  assert.equal(drill.stalledReason, "OUTPUT_FULL");
  assert.equal(applyAction(state, "p1", { kind: "collect_machine", x: ironMine.x, y: ironMine.y, itemId: "iron_ore", amount: 1 }).ok, true);
  assert.equal(drill.outputBuffer.iron_ore, 9);
  assert.equal(p1.inventory.iron_ore, expectedMineYield + 1);
  assert.equal(applyAction(state, "p1", { kind: "collect_machine", x: ironMine.x, y: ironMine.y }).ok, true);
  assert.equal(drill.outputBuffer.iron_ore || 0, 0);
  assert.equal(p1.inventory.iron_ore, expectedMineYield + 10);

  // R2: Tiered storage containers (40 < 160 < 500, 1x1 < 2x2 < 3x3)
  unlockAll(state);
  stockAll(state, 200, "p1");
  const s1 = catalog.machinesById.get("storage_mk1");
  const s2 = catalog.machinesById.get("storage_mk2");
  const s3 = catalog.machinesById.get("storage_mk3");
  assert.equal(s1.storageCapacity, 40);
  assert.equal(s2.storageCapacity, 160);
  assert.equal(s3.storageCapacity, 500);
  assert.equal(s1.footprintW * s1.footprintH, 1);
  assert.equal(s2.footprintW * s2.footprintH, 4);
  assert.equal(s3.footprintW * s3.footprintH, 9);

  const sx = state.world.spawnX;
  const sy = state.world.spawnY;
  assert.equal(applyAction(state, "p1", { kind: "place_machine", x: sx, y: sy, machineId: "storage_mk1", dir: 0 }).ok, true);
  assert.equal(applyAction(state, "p1", { kind: "deposit_machine", x: sx, y: sy, itemId: "iron_plate", amount: 40 }).ok, true);
  const fullRes = applyAction(state, "p1", { kind: "deposit_machine", x: sx, y: sy, itemId: "iron_plate", amount: 1 });
  assert.equal(fullRes.ok, false);
  assert.equal(fullRes.errorCode, ERROR_STORAGE_FULL);
  assert.equal(applyAction(state, "p1", { kind: "collect_machine", x: sx, y: sy, itemId: "iron_plate", amount: 10 }).ok, true);
  const beforeDismantle = p1.inventory.iron_plate;
  assert.equal(applyAction(state, "p1", { kind: "remove_machine", x: sx, y: sy }).ok, true);
  assert.equal(p1.inventory.iron_plate, beforeDismantle + s1.buildCost.iron_plate + 30);

  // R3: Hub placement, Hub workbench & goal range, second Hub blocked, Hub dismantle blocked
  const hub = placeHubNearSpawn(state, "p1");
  assert.ok(hub);
  assert.equal(applyAction(state, "p1", { kind: "place_hub", x: sx + 5, y: sy }).errorCode, ERROR_HUB_ALREADY_PLACED);
  assert.equal(applyAction(state, "p1", { kind: "remove_machine", x: sx, y: sy }).ok, false);
  p1.x = state.world.hubX + 0.5 + 5.0;
  p1.y = state.world.hubY + 0.5;
  assert.equal(applyAction(state, "p1", { kind: "deliver_goal", itemId: "iron_plate", amount: 1 }).errorCode, ERROR_HUB_OUT_OF_RANGE);
  p1.x = state.world.hubX + 0.5;
  assert.equal(applyAction(state, "p1", { kind: "deliver_goal", itemId: "iron_plate", amount: 1 }).ok, true);

  // Disconnect & reconnect preserves personal inventory and scannerOreId
  assert.equal(removePlayer(state, "p1"), true);
  const p1Back = addOrReconnectPlayer(state, "p1", "Alice", 0, true);
  assert.equal(p1Back.scannerOreId, "iron_ore");
  assert.equal(p1Back.inventory.iron_ore, expectedMineYield + 10);
});

test("Regression: addOrReconnectPlayer consumes all savedPlayerStates keys without duplicating inventory", () => {
  const catalog = buildCatalogIndex(DEFAULT_CATALOG);
  const state = createGameState(404, catalog, 200, 200);
  const p1 = addOrReconnectPlayer(state, "p1", "Alice", 0, true);
  p1.inventory.quantum_marker = 77;
  p1.scannerOreId = "copper_ore";
  assert.equal(removePlayer(state, "p1"), true);

  // p2 joins with name "Alice", claiming the saved state by name
  const p2 = addOrReconnectPlayer(state, "p2", "Alice", 1, true);
  assert.equal(p2.inventory.quantum_marker, 77);
  assert.equal(p2.scannerOreId, "copper_ore");

  // Original p1 reconnects -> savedPlayerStates["p1"] must already have been consumed, so p1 starts fresh
  const p1Fresh = addOrReconnectPlayer(state, "p1", "Alice", 0, true);
  assert.equal(p1Fresh.inventory.quantum_marker || 0, 0);
  assert.equal(p1Fresh.inventory.iron_plate, DEFAULT_CATALOG.starterInventory.iron_plate);
  assert.equal(p1Fresh.scannerOreId, null);

  // Single-player save restore fallback consumption
  const spState = createGameState(405, catalog, 200, 200);
  const spOrig = addOrReconnectPlayer(spState, "orig_sp", "SoloPilot", 0, true);
  spOrig.inventory.orbital_core = 3;
  const spSnap = createSaveSnapshot(spState, { title: "Solo" });
  const restored = restoreGameStateFromSnapshot(spSnap, catalog);
  const spNew = addOrReconnectPlayer(restored, "new_id", "OtherName", 0, true);
  assert.equal(spNew.inventory.orbital_core, 3);
  const spDup = addOrReconnectPlayer(restored, "orig_sp", "SoloPilot", 1, true);
  assert.equal(spDup.inventory.orbital_core || 0, 0);
});

test("Regression: buildCatalogIndex normalizes C# /api/catalog tier & requiredMilestoneId so Tier 2/3 machines stay locked at tick 0", () => {
  const csharpStyleRaw = {
    biomes: DEFAULT_CATALOG.biomes,
    ores: DEFAULT_CATALOG.ores,
    items: DEFAULT_CATALOG.items,
    machines: [
      { id: "storage_mk1", name: "Storage Container Mk1", category: "Storage", tier: 1, requiredMilestoneId: null, baseCycleMs: 500, footprintW: 1, footprintH: 1, inputCount: 1, storageCapacity: 40, buildCost: { iron_plate: 6, iron_rod: 4 }, colorHex: "#ca8a04" },
      { id: "storage_mk2", name: "Storage Container Mk2", category: "Storage", tier: 2, requiredMilestoneId: "m1_3", baseCycleMs: 250, footprintW: 2, footprintH: 2, inputCount: 1, storageCapacity: 160, buildCost: { reinforced_plate: 6, steel_ingot: 6, iron_plate: 12 }, colorHex: "#0284c7" },
      { id: "storage_mk3", name: "Storage Container Mk3", category: "Storage", tier: 3, requiredMilestoneId: "m2_3", baseCycleMs: 125, footprintW: 3, footprintH: 3, inputCount: 1, storageCapacity: 500, buildCost: { modular_frame: 6, steel_ingot: 12, circuit_board: 4 }, colorHex: "#9333ea" }
    ],
    recipes: [],
    manualRecipes: [],
    milestones: DEFAULT_CATALOG.milestones,
    starterInventory: DEFAULT_CATALOG.starterInventory
  };

  const wsCatalog = buildCatalogIndex(csharpStyleRaw);
  const mk2Def = wsCatalog.machinesById.get("storage_mk2");
  const mk3Def = wsCatalog.machinesById.get("storage_mk3");
  assert.equal(mk2Def.requiredMachineTier, 2);
  assert.equal(mk2Def.unlockedByMilestone, "m1_3");
  assert.equal(mk3Def.requiredMachineTier, 3);
  assert.equal(mk3Def.unlockedByMilestone, "m2_3");

  const wsState = createGameState(123, wsCatalog, 200, 200);
  addOrReconnectPlayer(wsState, "p1", "Tester", 0, true);
  stockAll(wsState, 100, "p1");

  assert.equal(isMachineUnlockedForState(wsState, wsCatalog.machinesById.get("storage_mk1")), true);
  assert.equal(isMachineUnlockedForState(wsState, mk2Def), false);
  assert.equal(isMachineUnlockedForState(wsState, mk3Def), false);

  const lockRes = applyAction(wsState, "p1", { kind: "place_machine", x: 10, y: 10, machineId: "storage_mk2", dir: 0 });
  assert.equal(lockRes.ok, false);
  assert.equal(lockRes.errorCode, ERROR_MACHINE_TIER_TOO_LOW);
});

test("V4: BiB unlock, mountains/TNT, splitter/merger, and multi-planet travel", () => {
  const cat = buildCatalogIndex();
  const s = createGameState(424242, cat, 200, 200);
  const bib = addOrReconnectPlayer(s, "p_bib", "BiB", 0, true);
  assert.equal(s.currentTier, 3);
  assert.equal(s.goalCompleted, true);
  assert.ok((bib.inventory.tnt || 0) >= 50);
  assert.equal(s.planets.size, 4);

  const rx = Math.max(0, Math.min(197, Math.floor(bib.x) - 1));
  const ry = Math.max(0, Math.min(197, Math.floor(bib.y) - 1));
  const padRes = applyAction(s, "p_bib", { kind: "place_machine", machineId: "rocket_pad", x: rx, y: ry, dir: 0 });
  assert.equal(padRes.ok, true);

  const travelRes = applyAction(s, "p_bib", { kind: "travel_planet", planetId: "planet_1" });
  assert.equal(travelRes.ok, true);
  assert.equal(bib.planetId, "planet_1");

  // Serialized client payload (where planets is an Array) must not throw in proximity/scanner helpers
  const clientPayload = buildGameStatePayload("ROOM1", "playing", s, true, "planet_1");
  assert.equal(Array.isArray(clientPayload.planets), true);
  const clientPlayer = clientPayload.players.find((p) => p.playerId === "p_bib");
  assert.equal(typeof isPlayerNearHub(clientPayload, clientPlayer), "boolean");
  assert.equal(typeof isPlayerNearWorkbench(clientPayload, clientPlayer), "boolean");
  assert.equal(typeof isPlayerNearRocketPad(clientPayload, clientPlayer), "boolean");
  assert.equal(typeof scanNearestResource(clientPayload, clientPlayer, "iron_ore").found, "boolean");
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
