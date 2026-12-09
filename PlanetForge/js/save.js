// PlanetForge/js/save.js
// Lossless V3 save/restore for PlanetForge GameState and client game_state payloads.

import {
    MAX_TIER,
    MILESTONES,
    FINAL_GOAL,
    buildCatalogIndex,
    getEndlessWaveGoal
} from "./catalog.js";
import {
    createBiomeParams,
    createPlanetRuntime,
    createDestinationPlanetSpecs,
    encodeExploredRleB64,
    decodeExploredRleB64,
    countExploredBits
} from "./engine.js";

export const SAVE_FORMAT = "planetforge-save";
export const SAVE_VERSION = 4;
export const STORAGE_KEY_SAVES = "planetforge_saves_v3";

function cloneIntMapObj(obj) {
    const out = {};
    if (!obj || typeof obj !== "object") return out;
    for (const [k, v] of Object.entries(obj)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) {
            out[k] = Math.trunc(n);
        }
    }
    return out;
}

function computeExploredPct(exploredCount, totalTiles) {
    if (!totalTiles || totalTiles <= 0) return 0;
    return Math.round((exploredCount * 1000) / totalTiles) / 10;
}

function computeGoalPct(goalProgress, goalRequired, goalCompleted) {
    if (goalCompleted) return 100;
    const req = goalRequired || MILESTONES[0].required;
    let totalReq = 0;
    let totalHave = 0;
    for (const [itemId, amount] of Object.entries(req)) {
        if (amount > 0) {
            totalReq += amount;
            const have = goalProgress && goalProgress[itemId] ? goalProgress[itemId] : 0;
            totalHave += Math.min(have, amount);
        }
    }
    if (totalReq <= 0) return 0;
    return Math.round((totalHave * 1000) / totalReq) / 10;
}

function resolveStageGoalRequired(stageIndex, stageId, endlessWave, catalogIndex) {
    const milestones = (catalogIndex && catalogIndex.milestones) || MILESTONES;
    if (stageIndex >= 0 && stageIndex < milestones.length) {
        return Object.assign({}, milestones[stageIndex].required);
    }
    if (stageId === "final_goal" || stageIndex === milestones.length) {
        return Object.assign({}, FINAL_GOAL.required);
    }
    return getEndlessWaveGoal(Math.max(1, endlessWave || 1));
}

export function createSaveSnapshot(source, meta = {}) {
    if (!source || typeof source !== "object") {
        throw new Error("Save source must be an object.");
    }

    const isEngineState = Boolean(source.world && typeof source.world === "object");

    const mapWidth = isEngineState ? (source.world.width | 0) : (source.mapWidth | 0);
    const mapHeight = isEngineState ? (source.world.height | 0) : (source.mapHeight | 0);
    const mapSizeId = isEngineState
        ? (typeof source.world.mapSizeId === "string" ? source.world.mapSizeId : "custom")
        : (typeof source.mapSizeId === "string" ? source.mapSizeId : "custom");

    const rawSpawnX = isEngineState ? source.world.spawnX : source.spawnX;
    const rawSpawnY = isEngineState ? source.world.spawnY : source.spawnY;
    const spawnX = rawSpawnX !== null && rawSpawnX !== undefined && Number.isFinite(Number(rawSpawnX))
        ? (Number(rawSpawnX) | 0)
        : Math.floor(mapWidth / 2);
    const spawnY = rawSpawnY !== null && rawSpawnY !== undefined && Number.isFinite(Number(rawSpawnY))
        ? (Number(rawSpawnY) | 0)
        : Math.floor(mapHeight / 2);

    const hubPlaced = Boolean(source.hubPlaced);
    const rawHubX = isEngineState ? source.world.hubX : source.hubX;
    const rawHubY = isEngineState ? source.world.hubY : source.hubY;
    const hubX = hubPlaced && rawHubX !== null && rawHubX !== undefined && Number.isFinite(Number(rawHubX))
        ? (Number(rawHubX) | 0)
        : null;
    const hubY = hubPlaced && rawHubY !== null && rawHubY !== undefined && Number.isFinite(Number(rawHubY))
        ? (Number(rawHubY) | 0)
        : null;

    const seed = isEngineState
        ? (source.world.seed | 0)
        : (Number.isFinite(source.seed) ? (source.seed | 0) : (meta.seed ? (meta.seed | 0) : 0));

    const tick = isEngineState ? Number(source.tickCount || 0) : Number(source.tick || 0);
    const rev = isEngineState ? Number(source.revision || 0) : Number(source.rev || 0);
    const exploredRev = isEngineState
        ? Number(source.world.exploredRev || 0)
        : Number(source.exploredRev || 0);

    const currentTier = Math.max(1, Math.min(MAX_TIER, Number(source.currentTier || source.machineTier || 1) | 0));
    const drillTier = Math.max(1, Math.min(MAX_TIER, Number(source.drillTier || currentTier) | 0));
    const machineTier = Math.max(1, Math.min(MAX_TIER, Number(source.machineTier || currentTier) | 0));
    const currentStageIndex = Math.max(0, Number(source.currentStageIndex || 0) | 0);
    const endlessWave = Math.max(0, Number(source.endlessWave || 0) | 0);
    const currentStageId = typeof source.currentStageId === "string" && source.currentStageId.length > 0
        ? source.currentStageId
        : (currentStageIndex < MILESTONES.length ? MILESTONES[currentStageIndex].id : "final_goal");
    const unlockedIds = Array.isArray(source.unlockedIds)
        ? Array.from(new Set(source.unlockedIds.filter((id) => typeof id === "string")))
        : [];
    const goalCompleted = Boolean(source.goalCompleted);

    const totalTiles = Math.max(0, mapWidth * mapHeight);
    let exploredRleB64 = "";
    let exploredCount = 0;

    if (isEngineState && source.world.exploredBitset instanceof Uint8Array) {
        exploredRleB64 = encodeExploredRleB64(source.world.exploredBitset, totalTiles);
        exploredCount = Number.isFinite(source.world.exploredCount)
            ? source.world.exploredCount
            : countExploredBits(source.world.exploredBitset, totalTiles);
    } else if (typeof source.exploredRleB64 === "string" && source.exploredRleB64.length > 0) {
        exploredRleB64 = source.exploredRleB64;
        const decoded = decodeExploredRleB64(exploredRleB64, totalTiles);
        exploredCount = countExploredBits(decoded, totalTiles);
    } else if (source.exploredBitset instanceof Uint8Array) {
        exploredRleB64 = encodeExploredRleB64(source.exploredBitset, totalTiles);
        exploredCount = countExploredBits(source.exploredBitset, totalTiles);
    }

    let mountainRleB64 = "";
    if (isEngineState && source.world.mountainBitset instanceof Uint8Array) {
        mountainRleB64 = encodeExploredRleB64(source.world.mountainBitset, totalTiles);
    } else if (typeof source.mountainRleB64 === "string" && source.mountainRleB64.length > 0) {
        mountainRleB64 = source.mountainRleB64;
    } else if (source.mountainBitset instanceof Uint8Array) {
        mountainRleB64 = encodeExploredRleB64(source.mountainBitset, totalTiles);
    }

    const rawMines = isEngineState ? source.world.mines : source.mines;
    const mines = Array.isArray(rawMines)
        ? rawMines.map((m) => {
            const purity = typeof m.purity === "string" ? m.purity : "normal";
            const purityMul = Number.isFinite(Number(m.purityMul))
                ? Number(m.purityMul)
                : (purity === "pure" ? 2.0 : (purity === "impure" ? 0.5 : 1.0));
            return {
                id: String(m.id),
                x: m.x | 0,
                y: m.y | 0,
                oreId: String(m.oreId),
                purity,
                purityMul,
                infinite: m.infinite !== false
            };
        })
        : [];

    const rawMachines = isEngineState
        ? Array.from(source.machines.values())
        : (Array.isArray(source.machines) ? source.machines : []);
    const machines = rawMachines
        .slice()
        .sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x))
        .map((m) => ({
            x: m.x | 0,
            y: m.y | 0,
            w: Math.max(1, (m.w || 1) | 0),
            h: Math.max(1, (m.h || 1) | 0),
            machineId: String(m.machineId),
            dir: ((m.dir | 0) % 4 + 4) % 4,
            recipeId: typeof m.recipeId === "string" && m.recipeId.length > 0 ? m.recipeId : null,
            inputBuffer: cloneIntMapObj(m.inputBuffer),
            outputBuffer: cloneIntMapObj(m.outputBuffer),
            progressMs: Number(m.progressMs || 0),
            activeCraftRemainingMs: Number(m.activeCraftRemainingMs || 0),
            activeCraftRecipeId: typeof m.activeCraftRecipeId === "string" && m.activeCraftRecipeId.length > 0
                ? m.activeCraftRecipeId
                : null,
            activeCraftConsumedInputs: cloneIntMapObj(m.activeCraftConsumedInputs),
            stalledReason: typeof m.stalledReason === "string" && m.stalledReason.length > 0
                ? m.stalledReason
                : null,
            roundRobinIndex: Number.isFinite(Number(m.roundRobinIndex)) ? (Number(m.roundRobinIndex) | 0) : 0
        }));

    const goalRequired = source.goalRequired && typeof source.goalRequired === "object"
        ? cloneIntMapObj(source.goalRequired)
        : resolveStageGoalRequired(currentStageIndex, currentStageId, endlessWave, source.catalog);
    const goalProgress = {};
    for (const itemId of Object.keys(goalRequired)) {
        const val = source.goalProgress && Number.isFinite(Number(source.goalProgress[itemId]))
            ? Math.max(0, Math.trunc(Number(source.goalProgress[itemId])))
            : 0;
        goalProgress[itemId] = val;
    }

    const defaultPlayerX = spawnX + 0.5;
    const defaultPlayerY = spawnY + 0.5;
    const savedPlayers = [];
    const seenPlayerIds = new Set();
    const rawPlayers = isEngineState
        ? (source.players instanceof Map ? Array.from(source.players.values()) : [])
        : (Array.isArray(source.players) ? source.players : []);

    for (const p of rawPlayers) {
        if (!p || typeof p.playerId !== "string") continue;
        seenPlayerIds.add(p.playerId);
        savedPlayers.push({
            playerId: p.playerId,
            name: typeof p.name === "string" ? p.name : "Player",
            seat: p.seat | 0,
            x: Number.isFinite(Number(p.x)) ? Number(p.x) : defaultPlayerX,
            y: Number.isFinite(Number(p.y)) ? Number(p.y) : defaultPlayerY,
            inventory: cloneIntMapObj(p.inventory),
            scannerOreId: typeof p.scannerOreId === "string" && p.scannerOreId.length > 0 ? p.scannerOreId : null,
            planetId: typeof p.planetId === "string" && p.planetId.length > 0 ? p.planetId : "home"
        });
    }

    if (isEngineState && source.savedPlayerStates instanceof Map) {
        for (const [key, saved] of source.savedPlayerStates.entries()) {
            if (
                typeof key === "string" &&
                !key.startsWith("name:") &&
                key !== "__singleplayer_fallback__" &&
                !seenPlayerIds.has(key) &&
                saved
            ) {
                seenPlayerIds.add(key);
                savedPlayers.push({
                    playerId: key,
                    name: typeof saved.name === "string" ? saved.name : "Player",
                    seat: Number.isFinite(Number(saved.seat)) ? (Number(saved.seat) | 0) : 0,
                    x: Number.isFinite(Number(saved.x)) ? Number(saved.x) : defaultPlayerX,
                    y: Number.isFinite(Number(saved.y)) ? Number(saved.y) : defaultPlayerY,
                    inventory: cloneIntMapObj(saved.inventory),
                    scannerOreId: typeof saved.scannerOreId === "string" && saved.scannerOreId.length > 0
                        ? saved.scannerOreId
                        : null,
                    planetId: typeof saved.planetId === "string" && saved.planetId.length > 0 ? saved.planetId : "home"
                });
            }
        }
    }

    const homePlanet = isEngineState && source.planets instanceof Map ? source.planets.get("home") : null;
    const tntCharges = homePlanet && Array.isArray(homePlanet.tntCharges)
        ? homePlanet.tntCharges.map((t) => ({ id: t.id, x: t.x | 0, y: t.y | 0, ownerPlayerId: String(t.ownerPlayerId) }))
        : (Array.isArray(source.tntCharges) ? source.tntCharges.slice() : []);

    const savedPlanets = [];
    if (isEngineState && source.planets instanceof Map) {
        for (const pl of source.planets.values()) {
            if (pl.world) {
                const plTotal = pl.world.width * pl.world.height;
                savedPlanets.push({
                    id: pl.id,
                    name: pl.name,
                    seed: pl.seed | 0,
                    width: pl.width | 0,
                    height: pl.height | 0,
                    isHome: Boolean(pl.isHome),
                    visited: Boolean(pl.visited),
                    spawnX: pl.world.spawnX | 0,
                    spawnY: pl.world.spawnY | 0,
                    hubPlaced: Boolean(pl.hubPlaced),
                    hubX: pl.hubPlaced && pl.world.hubX !== null ? (pl.world.hubX | 0) : null,
                    hubY: pl.hubPlaced && pl.world.hubY !== null ? (pl.world.hubY | 0) : null,
                    exploredRev: Number(pl.world.exploredRev || 0),
                    exploredRleB64: encodeExploredRleB64(pl.world.exploredBitset, plTotal),
                    mountainRev: Number(pl.world.mountainRev || 0),
                    mountainRleB64: pl.world.mountainBitset ? encodeExploredRleB64(pl.world.mountainBitset, plTotal) : "",
                    mines: pl.world.mines.map((m) => ({
                        id: String(m.id),
                        x: m.x | 0,
                        y: m.y | 0,
                        oreId: String(m.oreId),
                        purity: m.purity || "normal",
                        purityMul: m.purityMul || 1.0,
                        infinite: true
                    })),
                    machines: Array.from(pl.machines.values()).map((m) => ({
                        x: m.x | 0,
                        y: m.y | 0,
                        w: Math.max(1, (m.w || 1) | 0),
                        h: Math.max(1, (m.h || 1) | 0),
                        machineId: String(m.machineId),
                        dir: ((m.dir | 0) % 4 + 4) % 4,
                        recipeId: m.recipeId || null,
                        inputBuffer: cloneIntMapObj(m.inputBuffer),
                        outputBuffer: cloneIntMapObj(m.outputBuffer),
                        progressMs: Number(m.progressMs || 0),
                        activeCraftRemainingMs: Number(m.activeCraftRemainingMs || 0),
                        activeCraftRecipeId: m.activeCraftRecipeId || null,
                        activeCraftConsumedInputs: cloneIntMapObj(m.activeCraftConsumedInputs),
                        stalledReason: m.stalledReason || null,
                        roundRobinIndex: Number(m.roundRobinIndex || 0)
                    })),
                    tntCharges: Array.isArray(pl.tntCharges) ? pl.tntCharges.map((t) => ({ id: t.id, x: t.x | 0, y: t.y | 0, ownerPlayerId: String(t.ownerPlayerId) })) : []
                });
            } else {
                savedPlanets.push({
                    id: pl.id,
                    name: pl.name,
                    seed: pl.seed | 0,
                    width: pl.width | 0,
                    height: pl.height | 0,
                    isHome: Boolean(pl.isHome),
                    visited: false
                });
            }
        }
    }

    const roomCode = typeof meta.roomCode === "string"
        ? meta.roomCode
        : (typeof source.roomCode === "string" ? source.roomCode : "");
    const slotId = typeof meta.slotId === "string" && meta.slotId.trim().length > 0
        ? meta.slotId.trim()
        : ("manual_" + Date.now());
    const title = typeof meta.title === "string" && meta.title.trim().length > 0
        ? meta.title.trim()
        : (roomCode ? ("PlanetForge " + roomCode) : "PlanetForge Save");
    const savedAt = typeof meta.savedAt === "string" && meta.savedAt.length > 0
        ? meta.savedAt
        : new Date().toISOString();

    return {
        format: SAVE_FORMAT,
        version: SAVE_VERSION,
        slotId,
        title,
        savedAt,
        roomCode,
        seed,
        mapSizeId,
        mapWidth,
        mapHeight,
        spawnX,
        spawnY,
        hubPlaced,
        hubX,
        hubY,
        tick,
        rev,
        exploredRev,
        exploredRleB64,
        mountainRleB64,
        currentTier,
        drillTier,
        machineTier,
        currentStageIndex,
        currentStageId,
        endlessWave,
        unlockedIds,
        goalRequired,
        goalProgress,
        goalCompleted,
        exploredPct: computeExploredPct(exploredCount, totalTiles),
        goalPct: computeGoalPct(goalProgress, goalRequired, goalCompleted),
        mines,
        machines,
        tntCharges,
        planets: savedPlanets,
        savedPlayers
    };
}

export function validateSaveSnapshot(data, catalogIndex = buildCatalogIndex()) {
    if (!data || typeof data !== "object") {
        return { ok: false, error: "Snapshot must be an object.", snapshot: null };
    }
    if (data.format !== SAVE_FORMAT) {
        return { ok: false, error: "Invalid save format.", snapshot: null };
    }
    if (data.version !== SAVE_VERSION && data.version !== 3) {
        return { ok: false, error: "Unsupported save version: " + data.version, snapshot: null };
    }

    const mapWidth = data.mapWidth | 0;
    const mapHeight = data.mapHeight | 0;
    if (mapWidth < 24 || mapHeight < 24) {
        return { ok: false, error: "Invalid map dimensions.", snapshot: null };
    }

    if (
        data.spawnX === null || data.spawnX === undefined || !Number.isFinite(Number(data.spawnX)) ||
        data.spawnY === null || data.spawnY === undefined || !Number.isFinite(Number(data.spawnY))
    ) {
        return { ok: false, error: "Missing spawn coordinates.", snapshot: null };
    }
    const spawnX = Number(data.spawnX) | 0;
    const spawnY = Number(data.spawnY) | 0;
    if (spawnX < 0 || spawnX >= mapWidth || spawnY < 0 || spawnY >= mapHeight) {
        return { ok: false, error: "Spawn coordinates out of bounds.", snapshot: null };
    }

    const hubPlaced = Boolean(data.hubPlaced);
    let hubX = null;
    let hubY = null;
    if (hubPlaced) {
        if (
            data.hubX === null || data.hubX === undefined || !Number.isFinite(Number(data.hubX)) ||
            data.hubY === null || data.hubY === undefined || !Number.isFinite(Number(data.hubY))
        ) {
            return { ok: false, error: "Missing Hub coordinates when hubPlaced is true.", snapshot: null };
        }
        hubX = Number(data.hubX) | 0;
        hubY = Number(data.hubY) | 0;
        if (hubX < 1 || hubX >= mapWidth - 1 || hubY < 1 || hubY >= mapHeight - 1) {
            return { ok: false, error: "Hub coordinates out of bounds.", snapshot: null };
        }
    } else if (data.hubX !== null && data.hubX !== undefined) {
        return { ok: false, error: "Hub coordinates must be null when hubPlaced is false.", snapshot: null };
    } else if (data.hubY !== null && data.hubY !== undefined) {
        return { ok: false, error: "Hub coordinates must be null when hubPlaced is false.", snapshot: null };
    }

    if (typeof data.exploredRleB64 !== "string") {
        return { ok: false, error: "Missing exploredRleB64.", snapshot: null };
    }

    const totalTiles = mapWidth * mapHeight;
    let exploredBitset;
    try {
        exploredBitset = decodeExploredRleB64(data.exploredRleB64, totalTiles);
    } catch (_err) {
        return { ok: false, error: "Corrupted exploredRleB64 data.", snapshot: null };
    }

    const expectedByteLen = Math.ceil(totalTiles / 8);
    if (exploredBitset.length !== expectedByteLen) {
        return { ok: false, error: "Explored bitset length mismatch.", snapshot: null };
    }

    const currentTier = Math.max(1, Math.min(MAX_TIER, Number(data.currentTier || data.machineTier || 1) | 0));
    const drillTier = Math.max(1, Math.min(MAX_TIER, Number(data.drillTier || currentTier) | 0));
    const machineTier = Math.max(1, Math.min(MAX_TIER, Number(data.machineTier || currentTier) | 0));

    if (!Array.isArray(data.mines)) {
        return { ok: false, error: "Mines must be an array.", snapshot: null };
    }
    for (const m of data.mines) {
        if (!m || typeof m !== "object") {
            return { ok: false, error: "Invalid mine entry.", snapshot: null };
        }
        const mx = m.x | 0;
        const my = m.y | 0;
        if (mx < 0 || mx >= mapWidth || my < 0 || my >= mapHeight) {
            return { ok: false, error: "Mine coordinates out of bounds.", snapshot: null };
        }
        if (typeof m.oreId !== "string" || !catalogIndex.oresById.has(m.oreId)) {
            return { ok: false, error: "Unknown oreId in mine: " + m.oreId, snapshot: null };
        }
    }

    if (!Array.isArray(data.machines)) {
        return { ok: false, error: "Machines must be an array.", snapshot: null };
    }
    let hubMachineCount = 0;
    for (const mach of data.machines) {
        if (!mach || typeof mach !== "object") {
            return { ok: false, error: "Invalid machine entry.", snapshot: null };
        }
        const mx = mach.x | 0;
        const my = mach.y | 0;
        if (mx < 0 || mx >= mapWidth || my < 0 || my >= mapHeight) {
            return { ok: false, error: "Machine coordinates out of bounds.", snapshot: null };
        }
        if (typeof mach.machineId !== "string" || !catalogIndex.machinesById.has(mach.machineId)) {
            return { ok: false, error: "Unknown machineId: " + mach.machineId, snapshot: null };
        }
        if (mach.machineId === "hub") {
            hubMachineCount++;
            if (!hubPlaced) {
                return { ok: false, error: "Hub machine present while hubPlaced is false.", snapshot: null };
            }
            if (mx + 1 !== hubX || my + 1 !== hubY) {
                return { ok: false, error: "Hub machine coordinates do not match hubX/hubY.", snapshot: null };
            }
        }
        if (mach.recipeId !== null && mach.recipeId !== undefined) {
            if (typeof mach.recipeId !== "string" || !catalogIndex.recipesById.has(mach.recipeId)) {
                return { ok: false, error: "Unknown recipeId: " + mach.recipeId, snapshot: null };
            }
        }
    }
    if (hubMachineCount > 1) {
        return { ok: false, error: "Multiple Hub machines in save snapshot.", snapshot: null };
    }

    const currentStageIndex = Math.max(0, Number(data.currentStageIndex || 0) | 0);
    const endlessWave = Math.max(0, Number(data.endlessWave || 0) | 0);
    const currentStageId = typeof data.currentStageId === "string" && data.currentStageId.length > 0
        ? data.currentStageId
        : (currentStageIndex < MILESTONES.length ? MILESTONES[currentStageIndex].id : "final_goal");
    const unlockedIds = Array.isArray(data.unlockedIds)
        ? Array.from(new Set(data.unlockedIds.filter((id) => typeof id === "string")))
        : [];
    const goalRequired = data.goalRequired && typeof data.goalRequired === "object"
        ? cloneIntMapObj(data.goalRequired)
        : resolveStageGoalRequired(currentStageIndex, currentStageId, endlessWave, catalogIndex);
    const exploredCount = countExploredBits(exploredBitset, totalTiles);

    const snapshot = {
        format: SAVE_FORMAT,
        version: SAVE_VERSION,
        slotId: typeof data.slotId === "string" && data.slotId.trim().length > 0 ? data.slotId.trim() : "imported_" + Date.now(),
        title: typeof data.title === "string" && data.title.trim().length > 0 ? data.title.trim() : "Imported Save",
        savedAt: typeof data.savedAt === "string" && data.savedAt.length > 0 ? data.savedAt : new Date().toISOString(),
        roomCode: typeof data.roomCode === "string" ? data.roomCode : "",
        seed: Number.isFinite(Number(data.seed)) ? (Number(data.seed) | 0) : 0,
        mapSizeId: typeof data.mapSizeId === "string" && data.mapSizeId.length > 0 ? data.mapSizeId : "custom",
        mapWidth,
        mapHeight,
        spawnX,
        spawnY,
        hubPlaced,
        hubX,
        hubY,
        tick: Math.max(0, Number(data.tick || 0)),
        rev: Math.max(0, Number(data.rev || 0)),
        exploredRev: Math.max(0, Number(data.exploredRev || 0)),
        exploredRleB64: data.exploredRleB64,
        mountainRleB64: typeof data.mountainRleB64 === "string" ? data.mountainRleB64 : "",
        currentTier,
        drillTier,
        machineTier,
        currentStageIndex,
        currentStageId,
        endlessWave,
        unlockedIds,
        goalRequired,
        goalProgress: cloneIntMapObj(data.goalProgress),
        goalCompleted: Boolean(data.goalCompleted),
        exploredPct: Number.isFinite(Number(data.exploredPct))
            ? Number(data.exploredPct)
            : computeExploredPct(exploredCount, totalTiles),
        goalPct: Number.isFinite(Number(data.goalPct)) ? Number(data.goalPct) : 0,
        mines: data.mines.map((m) => {
            const purity = typeof m.purity === "string" ? m.purity : "normal";
            const purityMul = Number.isFinite(Number(m.purityMul))
                ? Number(m.purityMul)
                : (purity === "pure" ? 2.0 : (purity === "impure" ? 0.5 : 1.0));
            return {
                id: String(m.id || ("mine_" + m.x + "_" + m.y)),
                x: m.x | 0,
                y: m.y | 0,
                oreId: String(m.oreId),
                purity,
                purityMul,
                infinite: m.infinite !== false
            };
        }),
        machines: data.machines.map((m) => {
            const mDef = catalogIndex.machinesById.get(m.machineId);
            const defW = mDef && mDef.footprintW ? mDef.footprintW : 1;
            const defH = mDef && mDef.footprintH ? mDef.footprintH : 1;
            return {
                x: m.x | 0,
                y: m.y | 0,
                w: Math.max(1, Number(m.w || defW) | 0),
                h: Math.max(1, Number(m.h || defH) | 0),
                machineId: String(m.machineId),
                dir: ((m.dir | 0) % 4 + 4) % 4,
                recipeId: typeof m.recipeId === "string" && m.recipeId.length > 0 ? m.recipeId : null,
                inputBuffer: cloneIntMapObj(m.inputBuffer),
                outputBuffer: cloneIntMapObj(m.outputBuffer),
                progressMs: Number(m.progressMs || 0),
                activeCraftRemainingMs: Number(m.activeCraftRemainingMs || 0),
                activeCraftRecipeId: typeof m.activeCraftRecipeId === "string" && m.activeCraftRecipeId.length > 0
                    ? m.activeCraftRecipeId
                    : null,
                activeCraftConsumedInputs: cloneIntMapObj(m.activeCraftConsumedInputs),
                stalledReason: typeof m.stalledReason === "string" && m.stalledReason.length > 0
                    ? m.stalledReason
                    : null,
                roundRobinIndex: Number.isFinite(Number(m.roundRobinIndex)) ? (Number(m.roundRobinIndex) | 0) : 0
            };
        }),
        tntCharges: Array.isArray(data.tntCharges) ? data.tntCharges.slice() : [],
        planets: Array.isArray(data.planets) ? data.planets.slice() : [],
        savedPlayers: Array.isArray(data.savedPlayers)
            ? data.savedPlayers
                .filter((p) => p && typeof p.playerId === "string")
                .map((p) => ({
                    playerId: p.playerId,
                    name: typeof p.name === "string" ? p.name : "Player",
                    seat: p.seat | 0,
                    x: Number.isFinite(Number(p.x)) ? Number(p.x) : spawnX + 0.5,
                    y: Number.isFinite(Number(p.y)) ? Number(p.y) : spawnY + 0.5,
                    inventory: cloneIntMapObj(p.inventory),
                    scannerOreId: typeof p.scannerOreId === "string" && p.scannerOreId.length > 0
                        ? p.scannerOreId
                        : null,
                    planetId: typeof p.planetId === "string" && p.planetId.length > 0 ? p.planetId : "home"
                }))
            : []
    };

    return { ok: true, error: null, snapshot };
}

export function restoreGameStateFromSnapshot(snapshotData, catalogIndex = buildCatalogIndex()) {
    const validation = validateSaveSnapshot(snapshotData, catalogIndex);
    if (!validation.ok) {
        throw new Error("Invalid save snapshot: " + validation.error);
    }
    const snap = validation.snapshot;

    const totalTiles = snap.mapWidth * snap.mapHeight;
    const exploredBitset = decodeExploredRleB64(snap.exploredRleB64, totalTiles);
    const exploredCount = countExploredBits(exploredBitset, totalTiles);
    const mountainBitset = snap.mountainRleB64
        ? decodeExploredRleB64(snap.mountainRleB64, totalTiles)
        : new Uint8Array(Math.ceil(totalTiles / 8));
    const biomeParams = createBiomeParams(snap.seed);

    const mines = snap.mines.map((m) => ({
        id: m.id,
        x: m.x,
        y: m.y,
        oreId: m.oreId,
        purity: m.purity,
        purityMul: m.purityMul,
        infinite: true
    }));

    const minesByTile = new Map();
    for (const mine of mines) {
        minesByTile.set(mine.y * snap.mapWidth + mine.x, mine);
    }

    const world = {
        width: snap.mapWidth,
        height: snap.mapHeight,
        mapSizeId: snap.mapSizeId,
        spawnX: snap.spawnX,
        spawnY: snap.spawnY,
        hubX: snap.hubPlaced ? snap.hubX : null,
        hubY: snap.hubPlaced ? snap.hubY : null,
        seed: snap.seed,
        biomeParams,
        exploredBitset,
        exploredCount,
        exploredRev: snap.exploredRev,
        mountainBitset,
        mountainRev: 0,
        mines,
        minesByTile
    };

    const machines = new Map();
    const occupiedMap = new Map();
    let hasHubMachine = false;
    for (const m of snap.machines) {
        if (m.machineId === "hub") {
            hasHubMachine = true;
        }
        const anchorKey = m.x + "," + m.y;
        machines.set(anchorKey, {
            x: m.x,
            y: m.y,
            w: m.w || 1,
            h: m.h || 1,
            machineId: m.machineId,
            dir: m.dir,
            recipeId: m.recipeId,
            inputBuffer: cloneIntMapObj(m.inputBuffer),
            outputBuffer: cloneIntMapObj(m.outputBuffer),
            progressMs: m.progressMs,
            activeCraftRemainingMs: m.activeCraftRemainingMs,
            activeCraftRecipeId: m.activeCraftRecipeId,
            activeCraftConsumedInputs: cloneIntMapObj(m.activeCraftConsumedInputs),
            stalledReason: m.stalledReason,
            roundRobinIndex: m.roundRobinIndex || 0
        });
        for (let dy = 0; dy < (m.h || 1); dy++) {
            for (let dx = 0; dx < (m.w || 1); dx++) {
                occupiedMap.set((m.x + dx) + "," + (m.y + dy), anchorKey);
            }
        }
    }

    if (snap.hubPlaced && !hasHubMachine && snap.hubX !== null && snap.hubY !== null) {
        const hx = snap.hubX - 1;
        const hy = snap.hubY - 1;
        const hubKey = hx + "," + hy;
        machines.set(hubKey, {
            x: hx,
            y: hy,
            w: 3,
            h: 3,
            machineId: "hub",
            dir: 0,
            recipeId: null,
            inputBuffer: {},
            outputBuffer: {},
            progressMs: 0,
            activeCraftRemainingMs: 0,
            activeCraftRecipeId: null,
            activeCraftConsumedInputs: {},
            stalledReason: null
        });
        for (let dy = 0; dy < 3; dy++) {
            for (let dx = 0; dx < 3; dx++) {
                occupiedMap.set((hx + dx) + "," + (hy + dy), hubKey);
            }
        }
    }

    const goalRequired = Object.assign({}, snap.goalRequired);
    const goalProgress = {};
    for (const itemId of Object.keys(goalRequired)) {
        goalProgress[itemId] = snap.goalProgress[itemId] || 0;
    }

    const savedPlayerStates = new Map();
    for (const p of snap.savedPlayers) {
        const savedRecord = {
            x: p.x,
            y: p.y,
            name: p.name,
            seat: p.seat,
            inventory: cloneIntMapObj(p.inventory),
            scannerOreId: typeof p.scannerOreId === "string" && p.scannerOreId.length > 0 ? p.scannerOreId : null,
            planetId: typeof p.planetId === "string" && p.planetId.length > 0 ? p.planetId : "home"
        };
        savedPlayerStates.set(p.playerId, savedRecord);
        if (p.name) {
            savedPlayerStates.set("name:" + p.name.toLowerCase(), savedRecord);
        }
    }
    if (snap.savedPlayers.length === 1) {
        const p0 = snap.savedPlayers[0];
        savedPlayerStates.set("__singleplayer_fallback__", {
            x: p0.x,
            y: p0.y,
            name: p0.name,
            seat: 0,
            inventory: cloneIntMapObj(p0.inventory),
            scannerOreId: typeof p0.scannerOreId === "string" && p0.scannerOreId.length > 0 ? p0.scannerOreId : null,
            planetId: typeof p0.planetId === "string" && p0.planetId.length > 0 ? p0.planetId : "home"
        });
    }

    const homePlanet = createPlanetRuntime(
        { id: "home", name: "Terra Prime", seed: world.seed, width: world.width, height: world.height, isHome: true },
        world
    );
    homePlanet.machines = machines;
    homePlanet.occupiedMap = occupiedMap;
    homePlanet.hubPlaced = Boolean(snap.hubPlaced);
    homePlanet.tntCharges = Array.isArray(snap.tntCharges) ? snap.tntCharges.slice() : [];

    const planets = new Map();
    planets.set("home", homePlanet);
    for (const spec of createDestinationPlanetSpecs(world.seed)) {
        planets.set(spec.id, createPlanetRuntime(spec, null));
    }
    if (Array.isArray(snap.planets)) {
        for (const sp of snap.planets) {
            if (!sp || !sp.id || sp.id === "home") continue;
            const rt = createPlanetRuntime(
                { id: sp.id, name: sp.name || sp.id, seed: sp.seed | 0, width: sp.width | 0, height: sp.height | 0, isHome: false },
                null
            );
            rt.visited = Boolean(sp.visited);
            if (sp.visited && sp.width >= 24 && sp.height >= 24) {
                const pTotal = sp.width * sp.height;
                const pExp = sp.exploredRleB64 ? decodeExploredRleB64(sp.exploredRleB64, pTotal) : new Uint8Array(Math.ceil(pTotal / 8));
                const pMtn = sp.mountainRleB64 ? decodeExploredRleB64(sp.mountainRleB64, pTotal) : new Uint8Array(Math.ceil(pTotal / 8));
                const pMines = Array.isArray(sp.mines) ? sp.mines : [];
                const pMinesByTile = new Map();
                for (const m of pMines) pMinesByTile.set(m.y * sp.width + m.x, m);
                rt.world = {
                    width: sp.width,
                    height: sp.height,
                    mapSizeId: "custom",
                    spawnX: sp.spawnX | 0,
                    spawnY: sp.spawnY | 0,
                    hubX: sp.hubPlaced ? sp.hubX : null,
                    hubY: sp.hubPlaced ? sp.hubY : null,
                    seed: sp.seed | 0,
                    biomeParams: createBiomeParams(sp.seed | 0),
                    exploredBitset: pExp,
                    exploredCount: countExploredBits(pExp, pTotal),
                    exploredRev: sp.exploredRev || 0,
                    mountainBitset: pMtn,
                    mountainRev: sp.mountainRev || 0,
                    mines: pMines,
                    minesByTile: pMinesByTile
                };
                rt.hubPlaced = Boolean(sp.hubPlaced);
                rt.tntCharges = Array.isArray(sp.tntCharges) ? sp.tntCharges.slice() : [];
                if (Array.isArray(sp.machines)) {
                    for (const m of sp.machines) {
                        const aKey = m.x + "," + m.y;
                        rt.machines.set(aKey, Object.assign({}, m, {
                            inputBuffer: cloneIntMapObj(m.inputBuffer),
                            outputBuffer: cloneIntMapObj(m.outputBuffer),
                            activeCraftConsumedInputs: cloneIntMapObj(m.activeCraftConsumedInputs)
                        }));
                        for (let dy = 0; dy < (m.h || 1); dy++) {
                            for (let dx = 0; dx < (m.w || 1); dx++) {
                                rt.occupiedMap.set((m.x + dx) + "," + (m.y + dy), aKey);
                            }
                        }
                    }
                }
            }
            planets.set(sp.id, rt);
        }
    }

    return {
        world,
        planets,
        catalog: catalogIndex,
        tickCount: snap.tick,
        revision: snap.rev,
        drillTier: snap.drillTier,
        machineTier: snap.machineTier,
        currentTier: snap.currentTier,
        currentStageIndex: snap.currentStageIndex,
        currentStageId: snap.currentStageId,
        endlessWave: snap.endlessWave,
        unlockedIds: snap.unlockedIds.slice(),
        goalRequired,
        goalProgress,
        goalCompleted: snap.goalCompleted,
        hubPlaced: Boolean(snap.hubPlaced),
        machines,
        occupiedMap,
        players: new Map(),
        savedPlayerStates,
        nextTntSeq: 0
    };
}

function getSafeLocalStorage(provided) {
    if (provided) return provided;
    try {
        if (typeof globalThis !== "undefined" && globalThis.localStorage) {
            return globalThis.localStorage;
        }
    } catch (_err) {
        return null;
    }
    return null;
}

export class SaveSlotStore {
    constructor(storage = null) {
        this._storage = getSafeLocalStorage(storage);
        this._memoryFallback = new Map();
        this._manualCounter = 0;
    }

    _readMap() {
        let rawText = null;
        if (this._storage) {
            try {
                rawText = this._storage.getItem(STORAGE_KEY_SAVES);
            } catch (_err) {
                rawText = this._memoryFallback.get(STORAGE_KEY_SAVES) || null;
            }
        } else {
            rawText = this._memoryFallback.get(STORAGE_KEY_SAVES) || null;
        }

        if (!rawText) return {};
        try {
            const parsed = JSON.parse(rawText);
            return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
        } catch (_err) {
            return {};
        }
    }

    _writeMap(mapObj) {
        const serialized = JSON.stringify(mapObj);
        if (this._storage) {
            try {
                this._storage.setItem(STORAGE_KEY_SAVES, serialized);
                return;
            } catch (_err) {
                // Fall through to memory fallback
            }
        }
        this._memoryFallback.set(STORAGE_KEY_SAVES, serialized);
    }

    listSlots() {
        const mapObj = this._readMap();
        return Object.values(mapObj)
            .filter((s) => s && typeof s === "object" && s.format === SAVE_FORMAT)
            .sort((a, b) => String(b.savedAt || "").localeCompare(String(a.savedAt || "")));
    }

    saveSlot(slotId, source, meta = {}) {
        const cleanSlotId = typeof slotId === "string" && slotId.trim().length > 0
            ? slotId.trim()
            : ("manual_" + Date.now());
        const snapshot = createSaveSnapshot(source, Object.assign({}, meta, { slotId: cleanSlotId }));
        const mapObj = this._readMap();
        mapObj[cleanSlotId] = snapshot;
        this._writeMap(mapObj);
        return snapshot;
    }

    saveAuto(source, meta = {}) {
        const autoMeta = Object.assign({ title: "Autosave" }, meta, { slotId: "autosave" });
        return this.saveSlot("autosave", source, autoMeta);
    }

    saveNewManual(source, meta = {}) {
        this._manualCounter++;
        const slotId = "manual_" + Date.now() + "_" + this._manualCounter;
        return this.saveSlot(slotId, source, meta);
    }

    loadSlot(slotId, catalogIndex = buildCatalogIndex()) {
        if (typeof slotId !== "string" || slotId.trim().length === 0) return null;
        const mapObj = this._readMap();
        const raw = mapObj[slotId];
        if (!raw) return null;
        const res = validateSaveSnapshot(raw, catalogIndex);
        return res.ok ? res.snapshot : null;
    }

    deleteSlot(slotId) {
        if (typeof slotId !== "string" || slotId.trim().length === 0) return false;
        const mapObj = this._readMap();
        if (!Object.prototype.hasOwnProperty.call(mapObj, slotId)) {
            return false;
        }
        delete mapObj[slotId];
        this._writeMap(mapObj);
        return true;
    }

    exportToJsonString(sourceOrSnapshot, meta = {}) {
        let snapshot;
        if (sourceOrSnapshot && typeof sourceOrSnapshot === "object" && sourceOrSnapshot.format === SAVE_FORMAT) {
            snapshot = sourceOrSnapshot;
        } else {
            snapshot = createSaveSnapshot(sourceOrSnapshot, meta);
        }
        return JSON.stringify(snapshot, null, 2);
    }

    importFromJsonString(jsonText, catalogIndex = buildCatalogIndex()) {
        if (typeof jsonText !== "string" || jsonText.trim().length === 0) {
            return { ok: false, error: "Empty JSON input.", snapshot: null };
        }
        let parsed;
        try {
            parsed = JSON.parse(jsonText);
        } catch (err) {
            return { ok: false, error: "Invalid JSON: " + err.message, snapshot: null };
        }

        const validation = validateSaveSnapshot(parsed, catalogIndex);
        if (!validation.ok) {
            return validation;
        }

        const snap = validation.snapshot;
        const mapObj = this._readMap();
        mapObj[snap.slotId] = snap;
        this._writeMap(mapObj);
        return { ok: true, error: null, snapshot: snap };
    }
}
