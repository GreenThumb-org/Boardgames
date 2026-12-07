// PlanetForge/js/engine.js
// 1:1 mirror of PlanetForge.Core DeterministicRng, WorldGenerator, GameState, SimulationEngine, and ProtocolSnapshot.

import {
    DEFAULT_CATALOG,
    buildCatalogIndex,
    encodeUint8ArrayToBase64
} from "./catalog.js";

export const MAX_PLAYERS = 6;
export const TICK_INTERVAL_MS = 100;

export const VISION_RADIUS = 5;
export const MAX_MOVE_STEP = 1.5;
export const MAX_MINE_REACH = 2.8;
export const MAX_MACHINE_BUFFER_PER_OUTPUT = 10;
export const MAX_PROCESSOR_INPUT_PER_ITEM = 10;

export const ERROR_INVALID_ACTION = "INVALID_ACTION";
export const ERROR_DRILL_TIER_TOO_LOW = "DRILL_TIER_TOO_LOW";
export const ERROR_MACHINE_TIER_TOO_LOW = "MACHINE_TIER_TOO_LOW";
export const ERROR_COOLDOWN_ACTIVE = "COOLDOWN_ACTIVE";

const SPLITMIX_GAMMA = 0x9E3779B97F4A7C15n;
const SPLITMIX_MUL1 = 0xBF58476D1CE4E5B9n;
const SPLITMIX_MUL2 = 0x94D049BB133111EBn;
const U64_MAX = 0xFFFFFFFFFFFFFFFFn;
const INV_2_POW_53 = 1.0 / 9007199254740992.0;

function mix64(z) {
    let v = BigInt.asUintN(64, (z ^ (z >> 30n)) * SPLITMIX_MUL1);
    v = BigInt.asUintN(64, (v ^ (v >> 27n)) * SPLITMIX_MUL2);
    return BigInt.asUintN(64, v ^ (v >> 31n));
}

export class DeterministicRng {
    constructor(seed) {
        const s32 = seed | 0;
        const u64 = BigInt.asUintN(64, BigInt(s32));
        this._state = mix64(BigInt.asUintN(64, u64 ^ SPLITMIX_GAMMA));
    }

    nextULong() {
        this._state = BigInt.asUintN(64, this._state + SPLITMIX_GAMMA);
        return mix64(this._state);
    }

    nextInt(minOrMax, maxExclusive) {
        let minInclusive = 0;
        let maxEx = minOrMax;
        if (maxExclusive !== undefined) {
            minInclusive = minOrMax | 0;
            maxEx = maxExclusive | 0;
        } else {
            maxEx = minOrMax | 0;
            if (maxEx <= 0) {
                throw new RangeError("maxExclusive must be positive.");
            }
        }

        if (minInclusive > maxEx) {
            throw new RangeError("minInclusive cannot exceed maxExclusive.");
        }
        if (minInclusive === maxEx) {
            return minInclusive;
        }

        const range = BigInt(maxEx - minInclusive);
        const threshold = U64_MAX - (U64_MAX % range);

        let value = this.nextULong();
        while (value >= threshold) {
            value = this.nextULong();
        }

        return minInclusive + Number(value % range);
    }

    nextDouble() {
        return Number(this.nextULong() >> 11n) * INV_2_POW_53;
    }
}

function clamp(val, min, max) {
    if (val < min) return min;
    if (val > max) return max;
    return val;
}

export function revealAround(world, tileX, tileY, radius = VISION_RADIUS) {
    if (radius < 0) return false;
    const minX = Math.max(0, tileX - radius);
    const maxX = Math.min(world.width - 1, tileX + radius);
    const minY = Math.max(0, tileY - radius);
    const maxY = Math.min(world.height - 1, tileY + radius);
    const radiusSq = radius * radius;

    let revealedAny = false;
    for (let y = minY; y <= maxY; y++) {
        const dy = y - tileY;
        const dySq = dy * dy;
        const rowOffset = y * world.width;
        for (let x = minX; x <= maxX; x++) {
            const dx = x - tileX;
            if (dx * dx + dySq <= radiusSq) {
                const idx = rowOffset + x;
                if (world.explored[idx] === 0) {
                    world.explored[idx] = 1;
                    world.exploredCount++;
                    revealedAny = true;
                }
            }
        }
    }
    return revealedAny;
}

function generateBiomes(width, height, hubX, hubY, catalogIndex, rng) {
    const biomeCount = catalogIndex.biomesByIndex.length;
    const biomes = new Uint8Array(width * height);

    const maxDx = Math.max(hubX, width - 1 - hubX);
    const maxDy = Math.max(hubY, height - 1 - hubY);
    const maxDist = Math.max(1.0, Math.sqrt(maxDx * maxDx + maxDy * maxDy));

    const p1 = rng.nextDouble() * Math.PI * 2.0;
    const p2 = rng.nextDouble() * Math.PI * 2.0;
    const p3 = rng.nextDouble() * Math.PI * 2.0;
    const freq1 = 2.0 + rng.nextInt(0, 3);
    const freq2 = 7.0 + rng.nextDouble() * 4.0;

    for (let y = 0; y < height; y++) {
        const dy = y - hubY;
        const rowOffset = y * width;
        for (let x = 0; x < width; x++) {
            if (Math.abs(x - hubX) <= 1 && Math.abs(y - hubY) <= 1) {
                biomes[rowOffset + x] = 0;
                continue;
            }

            const dx = x - hubX;
            const normDist = Math.sqrt(dx * dx + dy * dy) / maxDist;
            const angle = Math.atan2(dy, dx);

            const wave =
                0.06 * Math.sin(angle * freq1 + p1) +
                0.04 * Math.cos(normDist * freq2 + p2) +
                0.025 * Math.sin(x * 0.25 + y * 0.21 + p3);

            const d = clamp(normDist + wave, 0.0, 0.9999);

            let biomeIdx;
            if (biomeCount === 4) {
                if (d < 0.28) biomeIdx = 0;
                else if (d < 0.52) biomeIdx = 1;
                else if (d < 0.76) biomeIdx = 2;
                else biomeIdx = 3;
            } else {
                biomeIdx = clamp(Math.trunc(d * biomeCount), 0, biomeCount - 1);
            }

            biomes[rowOffset + x] = biomeIdx;
        }
    }

    // Ensure all biomes are represented
    if (width * height >= biomeCount + 9) {
        const seen = new Array(biomeCount).fill(false);
        for (let i = 0; i < biomes.length; i++) {
            if (biomes[i] < biomeCount) {
                seen[biomes[i]] = true;
            }
        }

        for (let b = 0; b < biomeCount; b++) {
            if (seen[b]) continue;
            const ratio = (b + 0.5) / biomeCount;
            let targetX = clamp(Math.round(hubX + ratio * (width - 1 - hubX)), 0, width - 1);
            const targetY = clamp(Math.round(hubY + ratio * (height - 1 - hubY)), 0, height - 1);
            if (Math.abs(targetX - hubX) <= 1 && Math.abs(targetY - hubY) <= 1) {
                targetX = Math.min(width - 1, hubX + 2);
            }
            biomes[targetY * width + targetX] = b;
        }
    }

    return biomes;
}

function computeMineCounts(width, height, ores) {
    const oreCount = ores.length;
    const counts = new Array(oreCount).fill(0);

    let totalDefault = 0;
    for (let i = 0; i < oreCount; i++) {
        totalDefault += Math.max(0, ores[i].targetCount || 0);
    }

    if (width === 48 && height === 48 && totalDefault >= 14 && totalDefault <= 24) {
        for (let i = 0; i < oreCount; i++) {
            counts[i] = Math.max(0, ores[i].targetCount || 0);
        }
        return counts;
    }

    const upperBound = Math.max(1, Math.trunc((width * height) / 64));
    const scale = (width * height) / (48 * 48);
    let desiredTotal = Math.round(totalDefault * scale);

    if (width >= 24 && height >= 24 && upperBound >= 10) {
        desiredTotal = clamp(desiredTotal, 10, upperBound);
    } else {
        desiredTotal = clamp(desiredTotal, Math.min(upperBound, oreCount), upperBound);
    }

    if (totalDefault <= 0) {
        for (let i = 0; i < desiredTotal; i++) {
            counts[i % oreCount]++;
        }
        return counts;
    }

    let assigned = 0;
    const remainders = [];
    for (let i = 0; i < oreCount; i++) {
        const target = ores[i].targetCount || 0;
        const exact = desiredTotal * (target / totalDefault);
        let baseCount = Math.floor(exact);
        if (desiredTotal >= oreCount && baseCount === 0 && target > 0) {
            baseCount = 1;
        }
        counts[i] = baseCount;
        assigned += baseCount;
        remainders.push({ index: i, rem: exact - baseCount });
    }

    if (assigned > desiredTotal) {
        const asc = remainders.slice().sort((a, b) => a.rem - b.rem);
        for (const item of asc) {
            if (assigned <= desiredTotal) break;
            if (counts[item.index] > 1) {
                counts[item.index]--;
                assigned--;
            }
        }
        for (const item of asc) {
            if (assigned <= desiredTotal) break;
            if (counts[item.index] > 0) {
                counts[item.index]--;
                assigned--;
            }
        }
    } else if (assigned < desiredTotal) {
        const desc = remainders.slice().sort((a, b) => b.rem - a.rem);
        for (const item of desc) {
            if (assigned >= desiredTotal) break;
            counts[item.index]++;
            assigned++;
        }
    }

    return counts;
}

function isTooClose(x, y, existingMines, minChebyshevDist) {
    for (let i = 0; i < existingMines.length; i++) {
        const m = existingMines[i];
        if (Math.max(Math.abs(x - m.x), Math.abs(y - m.y)) < minChebyshevDist) {
            return true;
        }
    }
    return false;
}

function tryPickMineTile(
    width,
    height,
    hubX,
    hubY,
    biomes,
    primaryBiomeIdx,
    secondaryBiomeIndices,
    occupied,
    existingMines,
    rng
) {
    const passes = [
        [true, false, 3],
        [true, false, 2],
        [false, true, 2],
        [false, true, 1],
        [false, false, 2],
        [false, false, 1]
    ];

    const candidates = [];
    for (const pass of passes) {
        const primaryOnly = pass[0];
        const allowSecondary = pass[1];
        const minSpacing = pass[2];
        candidates.length = 0;

        for (let y = 0; y < height; y++) {
            const rowOffset = y * width;
            for (let x = 0; x < width; x++) {
                if (Math.abs(x - hubX) <= 1 && Math.abs(y - hubY) <= 1) {
                    continue;
                }
                const idx = rowOffset + x;
                if (occupied.has(idx)) {
                    continue;
                }

                const b = biomes[idx];
                if (primaryOnly) {
                    if (b !== primaryBiomeIdx) continue;
                } else if (allowSecondary) {
                    if (b !== primaryBiomeIdx && !secondaryBiomeIndices.has(b)) continue;
                }

                if (minSpacing > 1 && isTooClose(x, y, existingMines, minSpacing)) {
                    continue;
                }

                candidates.push({ x, y });
            }
        }

        if (candidates.length > 0) {
            return candidates[rng.nextInt(candidates.length)];
        }
    }

    return null;
}

function generateMines(width, height, hubX, hubY, biomes, catalogIndex, rng) {
    const ores = catalogIndex.raw.ores || [];
    const mines = [];
    if (ores.length === 0) return mines;

    const oreCounts = computeMineCounts(width, height, ores);
    const occupied = new Set();
    let mineIdCounter = 0;

    for (let i = 0; i < ores.length; i++) {
        const ore = ores[i];
        const countToPlace = oreCounts[i];
        if (countToPlace <= 0) continue;

        const primaryBiomeIdx = catalogIndex.biomeIndexById.has(ore.biomeId)
            ? catalogIndex.biomeIndexById.get(ore.biomeId)
            : 0;

        const secondaryBiomeIndices = new Set();
        if (Array.isArray(ore.secondaryBiomeIds)) {
            for (const secId of ore.secondaryBiomeIds) {
                if (catalogIndex.biomeIndexById.has(secId)) {
                    secondaryBiomeIndices.add(catalogIndex.biomeIndexById.get(secId));
                }
            }
        }

        for (let m = 0; m < countToPlace; m++) {
            const picked = tryPickMineTile(
                width,
                height,
                hubX,
                hubY,
                biomes,
                primaryBiomeIdx,
                secondaryBiomeIndices,
                occupied,
                mines,
                rng
            );
            if (!picked) break;

            occupied.add(picked.y * width + picked.x);
            const minRes = ore.mineReserveRange ? ore.mineReserveRange.min : 100;
            const maxRes = ore.mineReserveRange ? ore.mineReserveRange.max : 150;
            const maxOre = rng.nextInt(minRes, maxRes + 1);
            mines.push({
                id: "mine_" + (mineIdCounter++),
                x: picked.x,
                y: picked.y,
                oreId: ore.id,
                maxOre,
                remainingOre: maxOre
            });
        }
    }

    return mines;
}

export function generateWorld(seed, catalogIndex = buildCatalogIndex(), width = 48, height = 48) {
    if (width < 8) throw new RangeError("Width must be at least 8.");
    if (height < 8) throw new RangeError("Height must be at least 8.");

    const intSeed = seed | 0;
    const rng = new DeterministicRng(intSeed);
    const hubX = Math.trunc(width / 2);
    const hubY = Math.trunc(height / 2);

    const biomes = generateBiomes(width, height, hubX, hubY, catalogIndex, rng);
    const mines = generateMines(width, height, hubX, hubY, biomes, catalogIndex, rng);
    const explored = new Uint8Array(width * height);

    const minesByTile = new Map();
    for (const mine of mines) {
        minesByTile.set(mine.y * width + mine.x, mine);
    }

    const world = {
        width,
        height,
        hubX,
        hubY,
        seed: intSeed,
        biomes,
        explored,
        mines,
        minesByTile,
        exploredCount: 0
    };

    revealAround(world, hubX, hubY, 2);
    return world;
}

export function createGameState(seed, catalogIndex = buildCatalogIndex(), width = 48, height = 48) {
    const world = generateWorld(seed, catalogIndex, width, height);
    const raw = catalogIndex.raw || DEFAULT_CATALOG;

    const sharedInventory = {};
    if (raw.starterInventory) {
        for (const [itemId, amount] of Object.entries(raw.starterInventory)) {
            if (amount > 0) {
                sharedInventory[itemId] = amount;
            }
        }
    }

    const goalProgress = {};
    if (raw.goalRequired) {
        for (const itemId of Object.keys(raw.goalRequired)) {
            goalProgress[itemId] = 0;
        }
    }

    const firstDrillTier = raw.drillTiers && raw.drillTiers.length > 0 ? raw.drillTiers[0].tier : 1;
    const firstMachineTier = raw.machineTiers && raw.machineTiers.length > 0 ? raw.machineTiers[0].tier : 1;

    return {
        world,
        catalog: catalogIndex,
        tickCount: 0,
        revision: 0,
        drillTier: firstDrillTier,
        machineTier: firstMachineTier,
        goalCompleted: false,
        sharedInventory,
        goalProgress,
        machines: new Map(),
        players: new Map(),
        savedPlayerPositions: new Map()
    };
}

export function sanitizePlayerName(rawName, seat = 0) {
    if (typeof rawName !== "string") {
        return "Player " + (seat + 1);
    }
    const trimmed = rawName.trim();
    if (trimmed.length === 0) {
        return "Player " + (seat + 1);
    }
    return trimmed.length > 24 ? trimmed.slice(0, 24) : trimmed;
}

export function addOrReconnectPlayer(state, playerId, name, seat, connected = true) {
    if (typeof playerId !== "string" || playerId.trim().length === 0) {
        throw new Error("PlayerId cannot be empty.");
    }

    const cleanName = sanitizePlayerName(name, seat);

    const existing = state.players.get(playerId);
    if (existing) {
        existing.seat = seat;
        if (typeof name === "string" && name.trim().length > 0) {
            existing.name = cleanName;
        }
        existing.connected = Boolean(connected);
        revealAround(state.world, Math.floor(existing.x), Math.floor(existing.y), VISION_RADIUS);
        state.revision++;
        return existing;
    }

    let spawnX = state.world.hubX + 0.5;
    let spawnY = state.world.hubY + 0.5;

    const savedById = state.savedPlayerPositions.get(playerId);
    const savedByName = state.savedPlayerPositions.get("name:" + cleanName.toLowerCase());
    const saved = savedById || savedByName;
    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        spawnX = clamp(saved.x, 0.5, state.world.width - 0.5);
        spawnY = clamp(saved.y, 0.5, state.world.height - 0.5);
    }

    const player = {
        seat,
        playerId,
        name: cleanName,
        connected: Boolean(connected),
        x: spawnX,
        y: spawnY,
        lastMineMs: null
    };

    state.players.set(playerId, player);
    revealAround(state.world, Math.floor(spawnX), Math.floor(spawnY), VISION_RADIUS);
    state.revision++;
    return player;
}

export function setPlayerConnected(state, playerId, connected) {
    const player = state.players.get(playerId);
    if (!player) return false;
    player.connected = Boolean(connected);
    state.revision++;
    return true;
}

export function removePlayer(state, playerId) {
    if (typeof playerId !== "string" || playerId.trim().length === 0) {
        return false;
    }
    const player = state.players.get(playerId);
    if (!player) return false;

    const posRecord = { x: player.x, y: player.y, name: player.name };
    state.savedPlayerPositions.set(playerId, posRecord);
    state.savedPlayerPositions.set("name:" + player.name.toLowerCase(), posRecord);

    state.players.delete(playerId);
    state.revision++;
    return true;
}

// --- Inventory & Machine buffer helpers ---

function getInventoryCount(state, itemId) {
    return state.sharedInventory[itemId] || 0;
}

function addInventory(state, itemId, amount) {
    if (amount <= 0) return;
    state.sharedInventory[itemId] = getInventoryCount(state, itemId) + amount;
}

function consumeInventory(state, itemId, amount) {
    if (amount <= 0) return true;
    const current = getInventoryCount(state, itemId);
    if (current < amount) return false;
    const remaining = current - amount;
    if (remaining === 0) {
        delete state.sharedInventory[itemId];
    } else {
        state.sharedInventory[itemId] = remaining;
    }
    return true;
}

function hasItems(state, required) {
    if (!required) return true;
    for (const [itemId, amount] of Object.entries(required)) {
        if (amount > 0 && getInventoryCount(state, itemId) < amount) {
            return false;
        }
    }
    return true;
}

function tryConsumeItems(state, cost) {
    if (!hasItems(state, cost)) return false;
    if (!cost) return true;
    for (const [itemId, amount] of Object.entries(cost)) {
        if (amount > 0) {
            consumeInventory(state, itemId, amount);
        }
    }
    return true;
}

function getInputCount(machine, itemId) {
    return machine.inputBuffer[itemId] || 0;
}

function getOutputCount(machine, itemId) {
    return machine.outputBuffer[itemId] || 0;
}

function getTotalOutputCount(machine) {
    let total = 0;
    for (const count of Object.values(machine.outputBuffer)) {
        total += count;
    }
    return total;
}

function addInput(machine, itemId, amount) {
    if (amount <= 0) return;
    machine.inputBuffer[itemId] = getInputCount(machine, itemId) + amount;
}

function removeInput(machine, itemId, amount) {
    if (amount <= 0) return true;
    const current = getInputCount(machine, itemId);
    if (current < amount) return false;
    const remaining = current - amount;
    if (remaining === 0) {
        delete machine.inputBuffer[itemId];
    } else {
        machine.inputBuffer[itemId] = remaining;
    }
    return true;
}

function addOutput(machine, itemId, amount) {
    if (amount <= 0) return;
    machine.outputBuffer[itemId] = getOutputCount(machine, itemId) + amount;
}

function removeOutput(machine, itemId, amount) {
    if (amount <= 0) return true;
    const current = getOutputCount(machine, itemId);
    if (current < amount) return false;
    const remaining = current - amount;
    if (remaining === 0) {
        delete machine.outputBuffer[itemId];
    } else {
        machine.outputBuffer[itemId] = remaining;
    }
    return true;
}

function hasAllInputs(machine, required) {
    for (const [itemId, amount] of Object.entries(required)) {
        if (amount > 0 && getInputCount(machine, itemId) < amount) {
            return false;
        }
    }
    return true;
}

function tileKey(x, y) {
    return x + "," + y;
}

function inBounds(world, x, y) {
    return x >= 0 && x < world.width && y >= 0 && y < world.height;
}

function getMineAt(world, x, y) {
    if (!inBounds(world, x, y)) return null;
    return world.minesByTile.get(y * world.width + x) || null;
}

export function getDirectionDelta(dir) {
    const norm = ((dir % 4) + 4) % 4;
    if (norm === 0) return [0, -1];
    if (norm === 1) return [1, 0];
    if (norm === 2) return [0, 1];
    return [-1, 0];
}

function outcomeOk(kind, stateChanged = true) {
    return { ok: true, kind, errorCode: null, message: null, stateChanged };
}

function outcomeFail(kind, errorCode, message) {
    return { ok: false, kind, errorCode, message, stateChanged: false };
}

export function applyAction(state, playerId, action, nowMs = Date.now()) {
    if (!action || typeof action.kind !== "string") {
        return outcomeFail("unknown", ERROR_INVALID_ACTION, "Invalid action payload.");
    }

    const kind = action.kind;

    if (kind === "move") {
        const player = state.players.get(playerId);
        if (!player) return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");

        const dx = Number(action.dx);
        const dy = Number(action.dy);
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Movement delta must be finite.");
        }

        let stepX = dx;
        let stepY = dy;
        const mag = Math.sqrt(stepX * stepX + stepY * stepY);
        if (mag > MAX_MOVE_STEP) {
            const scale = MAX_MOVE_STEP / mag;
            stepX *= scale;
            stepY *= scale;
        }

        const tileX = clamp(Math.floor(player.x), 0, state.world.width - 1);
        const tileY = clamp(Math.floor(player.y), 0, state.world.height - 1);
        const biomeIdx = state.world.biomes[tileY * state.world.width + tileX];
        const biomeDef = state.catalog.biomesByIndex[biomeIdx];
        const speedMul = biomeDef ? biomeDef.moveSpeedMul : 1.0;

        const newX = clamp(player.x + stepX * speedMul, 0.5, state.world.width - 0.5);
        const newY = clamp(player.y + stepY * speedMul, 0.5, state.world.height - 0.5);

        const moved = Math.abs(newX - player.x) > 1e-12 || Math.abs(newY - player.y) > 1e-12;
        player.x = newX;
        player.y = newY;

        const revealed = revealAround(state.world, Math.floor(newX), Math.floor(newY), VISION_RADIUS);
        if (moved || revealed) {
            state.revision++;
            return outcomeOk(kind, true);
        }
        return outcomeOk(kind, false);
    }

    if (kind === "mine") {
        const player = state.players.get(playerId);
        if (!player) return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");

        const x = action.x | 0;
        const y = action.y | 0;
        const mine = getMineAt(state.world, x, y);
        if (!mine) return outcomeFail(kind, ERROR_INVALID_ACTION, "No ore mine at target tile.");
        if (mine.remainingOre <= 0) return outcomeFail(kind, ERROR_INVALID_ACTION, "Ore mine is depleted.");

        const distX = player.x - (x + 0.5);
        const distY = player.y - (y + 0.5);
        if (distX * distX + distY * distY > MAX_MINE_REACH * MAX_MINE_REACH + 1e-9) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Too far from ore mine.");
        }

        const ore = state.catalog.oresById.get(mine.oreId);
        const drillDef = state.catalog.drillTiersByTier.get(state.drillTier);
        if (!ore || !drillDef) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Invalid ore or drill tier.");
        }

        if (drillDef.maxOreTier < ore.requiredDrillTier) {
            return outcomeFail(
                kind,
                ERROR_DRILL_TIER_TOO_LOW,
                "Requires drill tier " + ore.requiredDrillTier + " to mine " + ore.name + "."
            );
        }

        if (player.lastMineMs !== null && nowMs - player.lastMineMs < drillDef.cooldownMs) {
            return outcomeFail(kind, ERROR_COOLDOWN_ACTIVE, "Drill is on cooldown.");
        }

        const extracted = Math.min(drillDef.extractYield, mine.remainingOre);
        if (extracted <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Ore mine is depleted.");
        }

        mine.remainingOre -= extracted;
        player.lastMineMs = nowMs;
        addInventory(state, mine.oreId, extracted);
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "place_machine") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const machineId = action.machineId;
        const x = action.x | 0;
        const y = action.y | 0;
        const dir = action.dir | 0;
        const recipeId = action.recipeId;

        if (typeof machineId !== "string" || machineId.trim().length === 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown machine ''.");
        }
        const machineDef = state.catalog.machinesById.get(machineId);
        if (!machineDef) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown machine '" + machineId + "'.");
        }

        if (!inBounds(state.world, x, y)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Target coordinates are out of bounds.");
        }

        if (x === state.world.hubX && y === state.world.hubY) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Cannot place a machine on the Hub tile.");
        }

        const key = tileKey(x, y);
        if (state.machines.has(key)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "A machine is already placed at this tile.");
        }

        const mine = getMineAt(state.world, x, y);
        if (machineDef.category === "Extractor") {
            if (!mine) {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "Extractor must be placed on an ore mine.");
            }
        } else {
            if (mine) {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "Cannot place a non-extractor machine on an ore mine.");
            }
        }

        if (state.machineTier < machineDef.requiredMachineTier) {
            return outcomeFail(
                kind,
                ERROR_MACHINE_TIER_TOO_LOW,
                "Requires machine tier " + machineDef.requiredMachineTier + "."
            );
        }

        const normalizedRecipeId = typeof recipeId === "string" && recipeId.trim().length > 0 ? recipeId : null;
        if (normalizedRecipeId !== null) {
            if (machineDef.category !== "Processor") {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "Only processor machines accept recipes.");
            }
            const recipe = state.catalog.recipesById.get(normalizedRecipeId);
            if (!recipe) {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown recipe '" + normalizedRecipeId + "'.");
            }
            if (recipe.machineId !== machineId) {
                return outcomeFail(
                    kind,
                    ERROR_INVALID_ACTION,
                    "Recipe '" + normalizedRecipeId + "' is not valid for '" + machineId + "'."
                );
            }
            if (state.machineTier < recipe.requiredMachineTier) {
                return outcomeFail(
                    kind,
                    ERROR_MACHINE_TIER_TOO_LOW,
                    "Recipe '" + normalizedRecipeId + "' requires machine tier " + recipe.requiredMachineTier + "."
                );
            }
        }

        if (!hasItems(state, machineDef.buildCost)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources in shared inventory.");
        }

        tryConsumeItems(state, machineDef.buildCost);

        let stalledReason = null;
        if (machineDef.category === "Extractor" && mine) {
            const ore = state.catalog.oresById.get(mine.oreId);
            const tierDef = state.catalog.machineTiersByTier.get(state.machineTier);
            if (ore && tierDef && tierDef.maxExtractorOreTier < ore.requiredDrillTier) {
                stalledReason = ERROR_MACHINE_TIER_TOO_LOW;
            }
        }

        const normalizedDir = ((dir % 4) + 4) % 4;
        state.machines.set(key, {
            x,
            y,
            machineId,
            dir: normalizedDir,
            recipeId: normalizedRecipeId,
            inputBuffer: {},
            outputBuffer: {},
            progressMs: 0,
            activeCraftRemainingMs: 0,
            activeCraftRecipeId: null,
            activeCraftConsumedInputs: {},
            stalledReason
        });

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "remove_machine") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const x = action.x | 0;
        const y = action.y | 0;
        const key = tileKey(x, y);
        const machine = state.machines.get(key);
        if (!machine) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No machine at target tile.");
        }

        state.machines.delete(key);

        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (machineDef && machineDef.buildCost) {
            for (const [itemId, amount] of Object.entries(machineDef.buildCost)) {
                addInventory(state, itemId, amount);
            }
        }

        for (const [itemId, amount] of Object.entries(machine.inputBuffer)) {
            addInventory(state, itemId, amount);
        }
        for (const [itemId, amount] of Object.entries(machine.outputBuffer)) {
            addInventory(state, itemId, amount);
        }
        if (machine.activeCraftRemainingMs > 0 && machine.activeCraftConsumedInputs) {
            for (const [itemId, amount] of Object.entries(machine.activeCraftConsumedInputs)) {
                addInventory(state, itemId, amount);
            }
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "set_recipe") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const x = action.x | 0;
        const y = action.y | 0;
        const recipeId = action.recipeId;
        const machine = state.machines.get(tileKey(x, y));
        if (!machine) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No machine at target tile.");
        }

        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category !== "Processor") {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Target machine does not use recipes.");
        }

        if (typeof recipeId !== "string" || recipeId.trim().length === 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown recipe ''.");
        }
        const recipe = state.catalog.recipesById.get(recipeId);
        if (!recipe) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown recipe '" + recipeId + "'.");
        }
        if (recipe.machineId !== machine.machineId) {
            return outcomeFail(
                kind,
                ERROR_INVALID_ACTION,
                "Recipe '" + recipeId + "' cannot be used in '" + machine.machineId + "'."
            );
        }
        if (state.machineTier < recipe.requiredMachineTier) {
            return outcomeFail(
                kind,
                ERROR_MACHINE_TIER_TOO_LOW,
                "Recipe '" + recipeId + "' requires machine tier " + recipe.requiredMachineTier + "."
            );
        }

        if (machine.recipeId === recipeId) {
            return outcomeOk(kind, false);
        }

        if (machine.activeCraftRemainingMs > 0 && machine.activeCraftConsumedInputs) {
            for (const [itemId, amount] of Object.entries(machine.activeCraftConsumedInputs)) {
                addInventory(state, itemId, amount);
            }
        }
        for (const [itemId, amount] of Object.entries(machine.inputBuffer)) {
            addInventory(state, itemId, amount);
        }

        machine.activeCraftRemainingMs = 0;
        machine.activeCraftRecipeId = null;
        machine.activeCraftConsumedInputs = {};
        machine.inputBuffer = {};
        machine.progressMs = 0;
        machine.stalledReason = null;
        machine.recipeId = recipeId;

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "deposit_machine") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const x = action.x | 0;
        const y = action.y | 0;
        const itemId = action.itemId;
        const amount = action.amount | 0;

        if (amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Deposit amount must be positive.");
        }
        if (typeof itemId !== "string" || !state.catalog.itemsById.has(itemId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown item '" + itemId + "'.");
        }

        const machine = state.machines.get(tileKey(x, y));
        if (!machine) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No machine at target tile.");
        }

        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category !== "Processor") {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Items can only be deposited into processor machines.");
        }

        const available = getInventoryCount(state, itemId);
        if (available <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No '" + itemId + "' available in shared inventory.");
        }

        const moved = Math.min(amount, available);
        consumeInventory(state, itemId, moved);
        addInput(machine, itemId, moved);
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "collect_machine") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const x = action.x | 0;
        const y = action.y | 0;
        const itemId = action.itemId;
        const hasAmount = action.amount !== undefined && action.amount !== null;
        const amount = hasAmount ? (action.amount | 0) : null;

        if (hasAmount && amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Collect amount must be positive.");
        }

        const machine = state.machines.get(tileKey(x, y));
        if (!machine) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No machine at target tile.");
        }

        if (typeof itemId === "string" && itemId.trim().length > 0) {
            const available = getOutputCount(machine, itemId);
            if (available <= 0) {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "No '" + itemId + "' in machine output buffer.");
            }
            const collected = hasAmount ? Math.min(amount, available) : available;
            removeOutput(machine, itemId, collected);
            addInventory(state, itemId, collected);
            state.revision++;
            return outcomeOk(kind, true);
        }

        const keys = Object.keys(machine.outputBuffer).sort();
        if (keys.length === 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine output buffer is empty.");
        }

        let remainingQuota = hasAmount ? amount : Number.MAX_SAFE_INTEGER;
        let anyCollected = false;

        for (const key of keys) {
            if (remainingQuota <= 0) break;
            const available = getOutputCount(machine, key);
            if (available <= 0) continue;

            const collected = Math.min(available, remainingQuota);
            removeOutput(machine, key, collected);
            addInventory(state, key, collected);
            remainingQuota -= collected;
            anyCollected = true;
        }

        if (!anyCollected) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine output buffer is empty.");
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "upgrade_drill") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const drillTiers = (state.catalog.raw.drillTiers || []).slice().sort((a, b) => a.tier - b.tier);
        const maxTier = drillTiers.length > 0 ? drillTiers[drillTiers.length - 1].tier : state.drillTier;
        if (state.drillTier >= maxTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Drill is already at maximum tier.");
        }

        const nextTier = drillTiers.find((t) => t.tier > state.drillTier);
        if (!nextTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Drill is already at maximum tier.");
        }

        if (!hasItems(state, nextTier.cost)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources for drill upgrade.");
        }

        tryConsumeItems(state, nextTier.cost);
        state.drillTier = nextTier.tier;
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "upgrade_machine_tier") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const machineTiers = (state.catalog.raw.machineTiers || []).slice().sort((a, b) => a.tier - b.tier);
        const maxTier = machineTiers.length > 0 ? machineTiers[machineTiers.length - 1].tier : state.machineTier;
        if (state.machineTier >= maxTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine tier is already at maximum.");
        }

        const nextTier = machineTiers.find((t) => t.tier > state.machineTier);
        if (!nextTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine tier is already at maximum.");
        }

        if (!hasItems(state, nextTier.cost)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources for machine tier upgrade.");
        }

        tryConsumeItems(state, nextTier.cost);
        state.machineTier = nextTier.tier;

        for (const machine of state.machines.values()) {
            const mDef = state.catalog.machinesById.get(machine.machineId);
            if (mDef && mDef.category === "Extractor" && machine.stalledReason === ERROR_MACHINE_TIER_TOO_LOW) {
                const mine = getMineAt(state.world, machine.x, machine.y);
                if (mine) {
                    const ore = state.catalog.oresById.get(mine.oreId);
                    if (ore && nextTier.maxExtractorOreTier >= ore.requiredDrillTier) {
                        machine.stalledReason = null;
                    }
                }
            }
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "deliver_goal") {
        if (!state.players.has(playerId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const itemId = action.itemId;
        const amount = action.amount | 0;
        if (amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Delivery amount must be positive.");
        }

        const goalReq = state.catalog.raw.goalRequired || {};
        if (typeof itemId !== "string" || !(itemId in goalReq)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Item '" + itemId + "' is not part of the Hub goal.");
        }

        const required = goalReq[itemId];
        const current = state.goalProgress[itemId] || 0;
        if (current >= required) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Goal requirement for '" + itemId + "' is already satisfied.");
        }

        const available = getInventoryCount(state, itemId);
        if (available <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No '" + itemId + "' available in shared inventory.");
        }

        const delivered = Math.min(amount, Math.min(available, required - current));
        consumeInventory(state, itemId, delivered);
        state.goalProgress[itemId] = current + delivered;

        let allComplete = true;
        for (const [reqItem, reqAmount] of Object.entries(goalReq)) {
            if ((state.goalProgress[reqItem] || 0) < reqAmount) {
                allComplete = false;
                break;
            }
        }
        if (allComplete) {
            state.goalCompleted = true;
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    return outcomeFail(kind, ERROR_INVALID_ACTION, "Unsupported action '" + kind + "'.");
}

function tryPushItemToTile(state, fx, fy, itemId, movedConveyors) {
    if (fx === state.world.hubX && fy === state.world.hubY) {
        addInventory(state, itemId, 1);
        return true;
    }

    const key = tileKey(fx, fy);
    const target = state.machines.get(key);
    if (!target) return false;

    const targetDef = state.catalog.machinesById.get(target.machineId);
    if (!targetDef) return false;

    if (targetDef.category === "Transport") {
        if (getTotalOutputCount(target) === 0) {
            addOutput(target, itemId, 1);
            target.progressMs = 0;
            movedConveyors.add(key);
            return true;
        }
        return false;
    }

    if (targetDef.category === "Processor") {
        if (target.recipeId) {
            const recipe = state.catalog.recipesById.get(target.recipeId);
            if (
                recipe &&
                recipe.machineId === target.machineId &&
                Object.prototype.hasOwnProperty.call(recipe.inputs, itemId) &&
                getInputCount(target, itemId) < MAX_PROCESSOR_INPUT_PER_ITEM
            ) {
                addInput(target, itemId, 1);
                return true;
            }
        }
        return false;
    }

    return false;
}

export function tickSimulation(state, dtMs = TICK_INTERVAL_MS) {
    if (!Number.isFinite(dtMs) || dtMs <= 0) {
        return false;
    }

    state.tickCount++;

    const machineTierDef = state.catalog.machineTiersByTier.get(state.machineTier);
    const speedMul = machineTierDef ? machineTierDef.speedMultiplier : 1.0;
    const maxExtractorOreTier = machineTierDef ? machineTierDef.maxExtractorOreTier : 1;
    let stateChanged = false;

    const orderedMachines = Array.from(state.machines.values()).sort((a, b) => {
        if (a.y !== b.y) return a.y - b.y;
        return a.x - b.x;
    });

    // Step 1: Extractors
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category !== "Extractor") continue;

        const mine = getMineAt(state.world, machine.x, machine.y);
        if (!mine || mine.remainingOre <= 0) {
            if (machine.stalledReason !== "DEPLETED") {
                machine.stalledReason = "DEPLETED";
                stateChanged = true;
            }
            machine.progressMs = 0;
            continue;
        }

        const oreDef = state.catalog.oresById.get(mine.oreId);
        if (oreDef && maxExtractorOreTier < oreDef.requiredDrillTier) {
            if (machine.stalledReason !== ERROR_MACHINE_TIER_TOO_LOW) {
                machine.stalledReason = ERROR_MACHINE_TIER_TOO_LOW;
                stateChanged = true;
            }
            continue;
        }

        if (getTotalOutputCount(machine) >= MAX_MACHINE_BUFFER_PER_OUTPUT) {
            if (machine.stalledReason !== "OUTPUT_FULL") {
                machine.stalledReason = "OUTPUT_FULL";
                stateChanged = true;
            }
            continue;
        }

        if (machine.stalledReason !== null) {
            machine.stalledReason = null;
            stateChanged = true;
        }

        machine.progressMs += dtMs * speedMul;
        stateChanged = true;

        while (
            machine.progressMs >= machineDef.baseCycleMs &&
            mine.remainingOre > 0 &&
            getTotalOutputCount(machine) < MAX_MACHINE_BUFFER_PER_OUTPUT
        ) {
            machine.progressMs -= machineDef.baseCycleMs;
            const extracted = Math.min(1, mine.remainingOre);
            if (extracted > 0) {
                mine.remainingOre -= extracted;
                addOutput(machine, mine.oreId, extracted);
            }
        }

        if (mine.remainingOre <= 0 || getTotalOutputCount(machine) >= MAX_MACHINE_BUFFER_PER_OUTPUT) {
            machine.progressMs = 0;
        }
    }

    // Step 2: Processors
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category !== "Processor") continue;

        if (!machine.recipeId) continue;
        const recipe = state.catalog.recipesById.get(machine.recipeId);
        if (!recipe || recipe.machineId !== machine.machineId) continue;

        if (state.machineTier < recipe.requiredMachineTier) {
            if (machine.stalledReason !== ERROR_MACHINE_TIER_TOO_LOW) {
                machine.stalledReason = ERROR_MACHINE_TIER_TOO_LOW;
                stateChanged = true;
            }
            continue;
        }

        if (machine.activeCraftRemainingMs > 0) {
            if (machine.stalledReason !== null) {
                machine.stalledReason = null;
                stateChanged = true;
            }

            machine.activeCraftRemainingMs -= dtMs * speedMul;
            stateChanged = true;

            if (machine.activeCraftRemainingMs <= 0) {
                machine.activeCraftRemainingMs = 0;
                machine.activeCraftRecipeId = null;
                machine.activeCraftConsumedInputs = {};
                machine.progressMs = 0;

                for (const [outItemId, outAmount] of Object.entries(recipe.outputs)) {
                    addOutput(machine, outItemId, outAmount);
                }
            } else {
                machine.progressMs = Math.max(0, recipe.durationMs - machine.activeCraftRemainingMs);
            }
        }

        if (machine.activeCraftRemainingMs <= 0) {
            if (getTotalOutputCount(machine) < MAX_MACHINE_BUFFER_PER_OUTPUT && hasAllInputs(machine, recipe.inputs)) {
                machine.activeCraftConsumedInputs = {};
                for (const [inItemId, inAmount] of Object.entries(recipe.inputs)) {
                    if (inAmount > 0) {
                        removeInput(machine, inItemId, inAmount);
                        machine.activeCraftConsumedInputs[inItemId] = inAmount;
                    }
                }
                machine.activeCraftRecipeId = recipe.id;
                machine.activeCraftRemainingMs = recipe.durationMs;
                machine.progressMs = 0;
                machine.stalledReason = null;
                stateChanged = true;
            } else if (getTotalOutputCount(machine) >= MAX_MACHINE_BUFFER_PER_OUTPUT) {
                if (machine.stalledReason !== "OUTPUT_FULL") {
                    machine.stalledReason = "OUTPUT_FULL";
                    stateChanged = true;
                }
            } else if (machine.stalledReason !== null) {
                machine.stalledReason = null;
                stateChanged = true;
            }
        }
    }

    // Step 3: Two-Phase Output Push & Conveyor Advance
    const movedConveyors = new Set();

    // Phase 3a: Output Push (Extractors & Processors)
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category === "Transport") continue;

        const candidateItems = Object.keys(machine.outputBuffer)
            .filter((k) => machine.outputBuffer[k] > 0)
            .sort();
        if (candidateItems.length === 0) continue;

        const delta = getDirectionDelta(machine.dir);
        const fx = machine.x + delta[0];
        const fy = machine.y + delta[1];
        if (!inBounds(state.world, fx, fy)) continue;

        for (const itemId of candidateItems) {
            if (tryPushItemToTile(state, fx, fy, itemId, movedConveyors)) {
                removeOutput(machine, itemId, 1);
                stateChanged = true;
                break;
            }
        }
    }

    // Phase 3b: Conveyors
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category !== "Transport") continue;

        const key = tileKey(machine.x, machine.y);
        if (movedConveyors.has(key)) continue;

        if (getTotalOutputCount(machine) === 0) {
            if (machine.progressMs !== 0) {
                machine.progressMs = 0;
                stateChanged = true;
            }
            continue;
        }

        machine.progressMs += dtMs * speedMul;
        stateChanged = true;

        if (machine.progressMs >= machineDef.baseCycleMs) {
            const delta = getDirectionDelta(machine.dir);
            const fx = machine.x + delta[0];
            const fy = machine.y + delta[1];

            const itemKeys = Object.keys(machine.outputBuffer)
                .filter((k) => machine.outputBuffer[k] > 0)
                .sort();
            const itemId = itemKeys.length > 0 ? itemKeys[0] : null;

            if (itemId && inBounds(state.world, fx, fy) && tryPushItemToTile(state, fx, fy, itemId, movedConveyors)) {
                removeOutput(machine, itemId, 1);
                machine.progressMs = 0;
            } else {
                machine.progressMs = machineDef.baseCycleMs;
            }
        }
    }

    if (stateChanged) {
        state.revision++;
    }

    return stateChanged;
}

export function buildLobbyStatePayload(roomCode, phase, hostSeat, seed, state) {
    const orderedPlayers = Array.from(state.players.values()).sort((a, b) => a.seat - b.seat);
    return {
        type: "lobby_state",
        roomCode,
        phase,
        hostSeat,
        maxPlayers: MAX_PLAYERS,
        seed,
        players: orderedPlayers.map((p) => ({
            seat: p.seat,
            playerId: p.playerId,
            name: p.name,
            connected: p.connected
        }))
    };
}

export function buildGameStatePayload(roomCode, phase, state, includeBiomes = true) {
    const world = state.world;
    const biomesB64 = includeBiomes ? encodeUint8ArrayToBase64(world.biomes) : null;
    const exploredB64 = encodeUint8ArrayToBase64(world.explored);

    const mines = world.mines.map((m) => ({
        id: m.id,
        x: m.x,
        y: m.y,
        oreId: m.oreId,
        remainingOre: m.remainingOre,
        maxOre: m.maxOre
    }));

    const orderedMachines = Array.from(state.machines.values()).sort((a, b) => {
        if (a.y !== b.y) return a.y - b.y;
        return a.x - b.x;
    });
    const machines = orderedMachines.map((m) => ({
        x: m.x,
        y: m.y,
        machineId: m.machineId,
        dir: m.dir,
        recipeId: m.recipeId,
        inputBuffer: Object.assign({}, m.inputBuffer),
        outputBuffer: Object.assign({}, m.outputBuffer),
        progressMs: m.progressMs,
        activeCraftRemainingMs: m.activeCraftRemainingMs,
        stalledReason: m.stalledReason
    }));

    const orderedPlayers = Array.from(state.players.values()).sort((a, b) => a.seat - b.seat);
    const players = orderedPlayers.map((p) => ({
        seat: p.seat,
        playerId: p.playerId,
        name: p.name,
        connected: p.connected,
        x: p.x,
        y: p.y
    }));

    return {
        type: "game_state",
        roomCode,
        phase,
        seed: world.seed,
        rev: state.revision,
        tick: state.tickCount,
        mapWidth: world.width,
        mapHeight: world.height,
        hubX: world.hubX,
        hubY: world.hubY,
        biomesB64,
        exploredB64,
        mines,
        machines,
        players,
        sharedInventory: Object.assign({}, state.sharedInventory),
        drillTier: state.drillTier,
        machineTier: state.machineTier,
        goalProgress: Object.assign({}, state.goalProgress),
        goalRequired: Object.assign({}, (state.catalog.raw && state.catalog.raw.goalRequired) || DEFAULT_CATALOG.goalRequired),
        goalCompleted: state.goalCompleted
    };
}
