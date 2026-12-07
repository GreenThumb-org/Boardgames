// PlanetForge/js/save.js
// Lossless save/restore for PlanetForge GameState and client game_state payloads.

import {
    DEFAULT_CATALOG,
    buildCatalogIndex,
    encodeUint8ArrayToBase64,
    decodeBase64ToUint8Array
} from "./catalog.js";

export const SAVE_FORMAT = "planetforge-save";
export const SAVE_VERSION = 1;
export const STORAGE_KEY_SAVES = "planetforge_saves_v1";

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

function toUint8Array(val) {
    if (val instanceof Uint8Array) return val;
    if (Array.isArray(val)) return Uint8Array.from(val);
    return null;
}

function computeExploredPct(exploredBytes) {
    if (!exploredBytes || exploredBytes.length === 0) return 0;
    let count = 0;
    for (let i = 0; i < exploredBytes.length; i++) {
        if (exploredBytes[i]) count++;
    }
    return Math.round((count * 1000) / exploredBytes.length) / 10;
}

function computeGoalPct(goalProgress, goalRequired, goalCompleted) {
    if (goalCompleted) return 100;
    const req = goalRequired || DEFAULT_CATALOG.goalRequired;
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

export function createSaveSnapshot(source, meta = {}) {
    if (!source || typeof source !== "object") {
        throw new Error("Save source must be an object.");
    }

    const isEngineState = Boolean(source.world && typeof source.world === "object");

    const mapWidth = isEngineState ? (source.world.width | 0) : (source.mapWidth | 0);
    const mapHeight = isEngineState ? (source.world.height | 0) : (source.mapHeight | 0);
    const hubX = isEngineState ? (source.world.hubX | 0) : (source.hubX | 0);
    const hubY = isEngineState ? (source.world.hubY | 0) : (source.hubY | 0);
    const seed = isEngineState
        ? (source.world.seed | 0)
        : (Number.isFinite(source.seed) ? (source.seed | 0) : (meta.seed ? (meta.seed | 0) : 0));

    const tick = isEngineState ? Number(source.tickCount || 0) : Number(source.tick || 0);
    const rev = isEngineState ? Number(source.revision || 0) : Number(source.rev || 0);
    const drillTier = Number(source.drillTier || 1);
    const machineTier = Number(source.machineTier || 1);
    const goalCompleted = Boolean(source.goalCompleted);

    let biomesBytes = null;
    let biomesB64 = "";
    if (isEngineState) {
        biomesBytes = toUint8Array(source.world.biomes);
        biomesB64 = biomesBytes ? encodeUint8ArrayToBase64(biomesBytes) : "";
    } else if (typeof source.biomesB64 === "string" && source.biomesB64.length > 0) {
        biomesB64 = source.biomesB64;
        biomesBytes = decodeBase64ToUint8Array(biomesB64);
    } else if (source.biomes) {
        biomesBytes = toUint8Array(source.biomes);
        biomesB64 = biomesBytes ? encodeUint8ArrayToBase64(biomesBytes) : "";
    }

    let exploredBytes = null;
    let exploredB64 = "";
    if (isEngineState) {
        exploredBytes = toUint8Array(source.world.explored);
        exploredB64 = exploredBytes ? encodeUint8ArrayToBase64(exploredBytes) : "";
    } else if (typeof source.exploredB64 === "string" && source.exploredB64.length > 0) {
        exploredB64 = source.exploredB64;
        exploredBytes = decodeBase64ToUint8Array(exploredB64);
    } else if (source.explored) {
        exploredBytes = toUint8Array(source.explored);
        exploredB64 = exploredBytes ? encodeUint8ArrayToBase64(exploredBytes) : "";
    }

    const rawMines = isEngineState ? source.world.mines : source.mines;
    const mines = Array.isArray(rawMines)
        ? rawMines.map((m) => ({
            id: String(m.id),
            x: m.x | 0,
            y: m.y | 0,
            oreId: String(m.oreId),
            remainingOre: m.remainingOre | 0,
            maxOre: m.maxOre | 0
        }))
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
                : null
        }));

    const sharedInventory = cloneIntMapObj(source.sharedInventory);
    const goalRequired = (isEngineState && source.catalog && source.catalog.raw && source.catalog.raw.goalRequired)
        || source.goalRequired
        || DEFAULT_CATALOG.goalRequired;
    const goalProgress = {};
    for (const itemId of Object.keys(goalRequired)) {
        const val = source.goalProgress && Number.isFinite(Number(source.goalProgress[itemId]))
            ? Math.max(0, Math.trunc(Number(source.goalProgress[itemId])))
            : 0;
        goalProgress[itemId] = val;
    }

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
            x: Number.isFinite(Number(p.x)) ? Number(p.x) : hubX + 0.5,
            y: Number.isFinite(Number(p.y)) ? Number(p.y) : hubY + 0.5
        });
    }

    if (isEngineState && source.savedPlayerPositions instanceof Map) {
        for (const [key, pos] of source.savedPlayerPositions.entries()) {
            if (typeof key === "string" && !key.startsWith("name:") && !seenPlayerIds.has(key) && pos) {
                seenPlayerIds.add(key);
                savedPlayers.push({
                    playerId: key,
                    name: typeof pos.name === "string" ? pos.name : "Player",
                    seat: 0,
                    x: Number.isFinite(Number(pos.x)) ? Number(pos.x) : hubX + 0.5,
                    y: Number.isFinite(Number(pos.y)) ? Number(pos.y) : hubY + 0.5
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
        mapWidth,
        mapHeight,
        hubX,
        hubY,
        tick,
        rev,
        drillTier,
        machineTier,
        goalCompleted,
        exploredPct: computeExploredPct(exploredBytes),
        goalPct: computeGoalPct(goalProgress, goalRequired, goalCompleted),
        biomesB64,
        exploredB64,
        mines,
        machines,
        sharedInventory,
        goalProgress,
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
    if (data.version !== SAVE_VERSION) {
        return { ok: false, error: "Unsupported save version: " + data.version, snapshot: null };
    }

    const mapWidth = data.mapWidth | 0;
    const mapHeight = data.mapHeight | 0;
    if (mapWidth < 8 || mapHeight < 8) {
        return { ok: false, error: "Invalid map dimensions.", snapshot: null };
    }

    const hubX = data.hubX | 0;
    const hubY = data.hubY | 0;
    if (hubX < 0 || hubX >= mapWidth || hubY < 0 || hubY >= mapHeight) {
        return { ok: false, error: "Hub coordinates out of bounds.", snapshot: null };
    }

    if (typeof data.biomesB64 !== "string" || typeof data.exploredB64 !== "string") {
        return { ok: false, error: "Missing biomesB64 or exploredB64.", snapshot: null };
    }

    let biomesBytes;
    let exploredBytes;
    try {
        biomesBytes = decodeBase64ToUint8Array(data.biomesB64);
        exploredBytes = decodeBase64ToUint8Array(data.exploredB64);
    } catch (_err) {
        return { ok: false, error: "Corrupted base64 map data.", snapshot: null };
    }

    const expectedLen = mapWidth * mapHeight;
    if (biomesBytes.length !== expectedLen || exploredBytes.length !== expectedLen) {
        return { ok: false, error: "Map array lengths do not match dimensions.", snapshot: null };
    }

    const drillTier = data.drillTier | 0;
    const machineTier = data.machineTier | 0;
    if (!catalogIndex.drillTiersByTier.has(drillTier)) {
        return { ok: false, error: "Invalid drillTier: " + drillTier, snapshot: null };
    }
    if (!catalogIndex.machineTiersByTier.has(machineTier)) {
        return { ok: false, error: "Invalid machineTier: " + machineTier, snapshot: null };
    }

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
        if ((m.maxOre | 0) <= 0 || (m.remainingOre | 0) < 0 || (m.remainingOre | 0) > (m.maxOre | 0)) {
            return { ok: false, error: "Invalid mine reserve values.", snapshot: null };
        }
    }

    if (!Array.isArray(data.machines)) {
        return { ok: false, error: "Machines must be an array.", snapshot: null };
    }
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
        if (mach.recipeId !== null && mach.recipeId !== undefined) {
            if (typeof mach.recipeId !== "string" || !catalogIndex.recipesById.has(mach.recipeId)) {
                return { ok: false, error: "Unknown recipeId: " + mach.recipeId, snapshot: null };
            }
        }
    }

    const snapshot = {
        format: SAVE_FORMAT,
        version: SAVE_VERSION,
        slotId: typeof data.slotId === "string" && data.slotId.trim().length > 0 ? data.slotId.trim() : "imported_" + Date.now(),
        title: typeof data.title === "string" && data.title.trim().length > 0 ? data.title.trim() : "Imported Save",
        savedAt: typeof data.savedAt === "string" && data.savedAt.length > 0 ? data.savedAt : new Date().toISOString(),
        roomCode: typeof data.roomCode === "string" ? data.roomCode : "",
        seed: Number.isFinite(Number(data.seed)) ? (Number(data.seed) | 0) : 0,
        mapWidth,
        mapHeight,
        hubX,
        hubY,
        tick: Math.max(0, Number(data.tick || 0)),
        rev: Math.max(0, Number(data.rev || 0)),
        drillTier,
        machineTier,
        goalCompleted: Boolean(data.goalCompleted),
        exploredPct: Number.isFinite(Number(data.exploredPct)) ? Number(data.exploredPct) : computeExploredPct(exploredBytes),
        goalPct: Number.isFinite(Number(data.goalPct)) ? Number(data.goalPct) : 0,
        biomesB64: data.biomesB64,
        exploredB64: data.exploredB64,
        mines: data.mines.map((m) => ({
            id: String(m.id || ("mine_" + m.x + "_" + m.y)),
            x: m.x | 0,
            y: m.y | 0,
            oreId: String(m.oreId),
            remainingOre: m.remainingOre | 0,
            maxOre: m.maxOre | 0
        })),
        machines: data.machines.map((m) => ({
            x: m.x | 0,
            y: m.y | 0,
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
                : null
        })),
        sharedInventory: cloneIntMapObj(data.sharedInventory),
        goalProgress: cloneIntMapObj(data.goalProgress),
        savedPlayers: Array.isArray(data.savedPlayers)
            ? data.savedPlayers
                .filter((p) => p && typeof p.playerId === "string")
                .map((p) => ({
                    playerId: p.playerId,
                    name: typeof p.name === "string" ? p.name : "Player",
                    seat: p.seat | 0,
                    x: Number.isFinite(Number(p.x)) ? Number(p.x) : hubX + 0.5,
                    y: Number.isFinite(Number(p.y)) ? Number(p.y) : hubY + 0.5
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

    const biomes = decodeBase64ToUint8Array(snap.biomesB64);
    const explored = decodeBase64ToUint8Array(snap.exploredB64);
    let exploredCount = 0;
    for (let i = 0; i < explored.length; i++) {
        if (explored[i] !== 0) {
            explored[i] = 1;
            exploredCount++;
        }
    }

    const mines = snap.mines.map((m) => ({
        id: m.id,
        x: m.x,
        y: m.y,
        oreId: m.oreId,
        maxOre: m.maxOre,
        remainingOre: m.remainingOre
    }));

    const minesByTile = new Map();
    for (const mine of mines) {
        minesByTile.set(mine.y * snap.mapWidth + mine.x, mine);
    }

    const world = {
        width: snap.mapWidth,
        height: snap.mapHeight,
        hubX: snap.hubX,
        hubY: snap.hubY,
        seed: snap.seed,
        biomes,
        explored,
        mines,
        minesByTile,
        exploredCount
    };

    const machines = new Map();
    for (const m of snap.machines) {
        machines.set(m.x + "," + m.y, {
            x: m.x,
            y: m.y,
            machineId: m.machineId,
            dir: m.dir,
            recipeId: m.recipeId,
            inputBuffer: cloneIntMapObj(m.inputBuffer),
            outputBuffer: cloneIntMapObj(m.outputBuffer),
            progressMs: m.progressMs,
            activeCraftRemainingMs: m.activeCraftRemainingMs,
            activeCraftRecipeId: m.activeCraftRecipeId,
            activeCraftConsumedInputs: cloneIntMapObj(m.activeCraftConsumedInputs),
            stalledReason: m.stalledReason
        });
    }

    const goalRequired = (catalogIndex.raw && catalogIndex.raw.goalRequired) || DEFAULT_CATALOG.goalRequired;
    const goalProgress = {};
    for (const itemId of Object.keys(goalRequired)) {
        goalProgress[itemId] = snap.goalProgress[itemId] || 0;
    }

    const savedPlayerPositions = new Map();
    for (const p of snap.savedPlayers) {
        const pos = { x: p.x, y: p.y, name: p.name };
        savedPlayerPositions.set(p.playerId, pos);
        if (p.name) {
            savedPlayerPositions.set("name:" + p.name.toLowerCase(), pos);
        }
    }

    return {
        world,
        catalog: catalogIndex,
        tickCount: snap.tick,
        revision: snap.rev,
        drillTier: snap.drillTier,
        machineTier: snap.machineTier,
        goalCompleted: snap.goalCompleted,
        sharedInventory: cloneIntMapObj(snap.sharedInventory),
        goalProgress,
        machines,
        players: new Map(),
        savedPlayerPositions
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
