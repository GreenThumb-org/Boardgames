// PlanetForge/js/engine.js
// PlanetForge V2 Deterministic World Generator, Simulation Engine, Multi-Tile Occupancy & Protocol Snapshots.

import {
    MAX_TIER,
    MAP_SIZES,
    MILESTONES,
    FINAL_GOAL,
    DEFAULT_CATALOG,
    PLANET_CATALOG,
    buildCatalogIndex,
    getEndlessWaveGoal,
    encodeUint8ArrayToBase64,
    decodeBase64ToUint8Array
} from "./catalog.js";

export const MAX_PLAYERS = 6;
export const TICK_INTERVAL_MS = 100;

export const INITIAL_HUB_REVEAL_RADIUS = 8;
export const INITIAL_SPAWN_REVEAL_RADIUS = 8;
export const VISION_RADIUS = 7;
export const MAX_MOVE_STEP = 1.35;
export const MAX_MINE_REACH = 3.2;
export const WORKBENCH_RANGE = 4.5;
export const HUB_INTERACT_RANGE = 4.5;
export const ROCKET_INTERACT_RANGE = 5.5;
export const MAX_MACHINE_BUFFER_PER_OUTPUT = 10;
export const MAX_PROCESSOR_INPUT_PER_ITEM = 24;
export const MAX_HUB_BUFFER = 200;

export const ERROR_INVALID_ACTION = "INVALID_ACTION";
export const ERROR_DRILL_TIER_TOO_LOW = "DRILL_TIER_TOO_LOW";
export const ERROR_MACHINE_TIER_TOO_LOW = "MACHINE_TIER_TOO_LOW";
export const ERROR_COOLDOWN_ACTIVE = "COOLDOWN_ACTIVE";
export const ERROR_WORKBENCH_OUT_OF_RANGE = "WORKBENCH_OUT_OF_RANGE";
export const ERROR_LOCKED_TIER = "LOCKED_TIER";
export const ERROR_STORAGE_FULL = "STORAGE_FULL";
export const ERROR_HUB_ALREADY_PLACED = "HUB_ALREADY_PLACED";
export const ERROR_HUB_NOT_PLACED = "HUB_NOT_PLACED";
export const ERROR_HUB_OUT_OF_RANGE = "HUB_OUT_OF_RANGE";
export const ERROR_MOUNTAIN_BLOCKED = "MOUNTAIN_BLOCKED";
export const ERROR_NO_TNT_PLACED = "NO_TNT_PLACED";
export const ERROR_ROCKET_NOT_IN_RANGE = "ROCKET_NOT_IN_RANGE";
export const ERROR_INVALID_PLANET = "INVALID_PLANET";

const SPLITMIX_GAMMA = 0x9E3779B97F4A7C15n;
const SPLITMIX_MUL1 = 0xBF58476D1CE4E5B9n;
const SPLITMIX_MUL2 = 0x94D049BB133111EBn;
const U64_MAX = 0xFFFFFFFFFFFFFFFFn;
const INV_2_POW_53 = 1.0 / 9007199254740992.0;

const POPCOUNT_TABLE = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
    let v = i;
    let c = 0;
    while (v !== 0) {
        c += v & 1;
        v >>= 1;
    }
    POPCOUNT_TABLE[i] = c;
}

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

function tileKey(x, y) {
    return x + "," + y;
}

function inBounds(world, x, y) {
    return x >= 0 && x < world.width && y >= 0 && y < world.height;
}

export function generateRandomSeed() {
    let s = 0;
    const cryptoObj = typeof globalThis !== "undefined" ? globalThis.crypto : null;
    if (cryptoObj && typeof cryptoObj.getRandomValues === "function") {
        const buf = new Int32Array(1);
        while (s === 0) {
            cryptoObj.getRandomValues(buf);
            s = buf[0] | 0;
        }
        return s;
    }
    while (s === 0) {
        s = ((Math.random() * 0x7FFFFFFF) | 0) ^ ((Date.now() & 0xFFFF) << 15);
    }
    return s;
}

export function isOnHubPad(world, x, y) {
    if (!world || world.hubPlaced === false) {
        return false;
    }
    if (world.hubX === null || world.hubX === undefined || world.hubY === null || world.hubY === undefined) {
        return false;
    }
    const hx = world.hubX | 0;
    const hy = world.hubY | 0;
    return Math.abs(x - hx) <= 1 && Math.abs(y - hy) <= 1;
}

export function createBiomeParams(seed) {
    const rng = new DeterministicRng(seed | 0);
    const p1 = rng.nextDouble() * 2 * Math.PI;
    const p2 = rng.nextDouble() * 2 * Math.PI;
    const p3 = rng.nextDouble() * 2 * Math.PI;
    const freq1 = 2.0 + rng.nextInt(0, 3);
    const freq2 = 7.0 + rng.nextDouble() * 4.0;
    return {
        p1,
        p2,
        p3,
        freq1,
        freq2,
        biomeCount: 4
    };
}

export function getBiomeIndexAt(x, y, width, height, biomeParams) {
    const hubX = Math.floor(width / 2);
    const hubY = Math.floor(height / 2);
    if (Math.abs(x - hubX) <= 2 && Math.abs(y - hubY) <= 2) {
        return 0;
    }

    const maxDx = Math.max(hubX, width - 1 - hubX);
    const maxDy = Math.max(hubY, height - 1 - hubY);
    const maxDist = Math.max(1.0, Math.hypot(maxDx, maxDy));
    const normDist = Math.hypot(x - hubX, y - hubY) / maxDist;
    const angle = Math.atan2(y - hubY, x - hubX);
    const wave =
        0.06 * Math.sin(angle * biomeParams.freq1 + biomeParams.p1) +
        0.04 * Math.cos(normDist * biomeParams.freq2 + biomeParams.p2) +
        0.025 * Math.sin(x * 0.08 + y * 0.07 + biomeParams.p3);
    const d = Math.max(0, Math.min(0.9999, normDist + wave));

    if (d < 0.28) return 0;
    if (d < 0.54) return 1;
    if (d < 0.78) return 2;
    return 3;
}

function resolveWorldShape(worldOrState) {
    if (!worldOrState || typeof worldOrState !== "object") {
        return null;
    }
    if (worldOrState.world && typeof worldOrState.world === "object") {
        const w = worldOrState.world;
        return {
            width: w.width | 0,
            height: w.height | 0,
            bitset: w.exploredBitset || null
        };
    }
    if (worldOrState.exploredBitset) {
        return {
            width: (worldOrState.width !== undefined ? worldOrState.width : worldOrState.mapWidth) | 0,
            height: (worldOrState.height !== undefined ? worldOrState.height : worldOrState.mapHeight) | 0,
            bitset: worldOrState.exploredBitset
        };
    }
    return null;
}

export function isTileMountain(worldOrState, x, y) {
    if (!worldOrState || typeof worldOrState !== "object") return false;
    const w = worldOrState.world ? worldOrState.world : worldOrState;
    const bitset = w.mountainBitset || null;
    if (!bitset) return false;
    const width = (w.width !== undefined ? w.width : w.mapWidth) | 0;
    const height = (w.height !== undefined ? w.height : w.mapHeight) | 0;
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= width || iy < 0 || iy >= height) return false;
    const idx = iy * width + ix;
    const byteIdx = idx >> 3;
    if (byteIdx >= bitset.length) return false;
    return (bitset[byteIdx] & (1 << (idx & 7))) !== 0;
}

export function setTileMountain(world, x, y, value) {
    if (!world || !world.mountainBitset) return false;
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= world.width || iy < 0 || iy >= world.height) return false;
    const idx = iy * world.width + ix;
    const byteIdx = idx >> 3;
    const mask = 1 << (idx & 7);
    const has = (world.mountainBitset[byteIdx] & mask) !== 0;
    if (has === Boolean(value)) return false;
    if (value) {
        world.mountainBitset[byteIdx] |= mask;
    } else {
        world.mountainBitset[byteIdx] &= ~mask;
    }
    world.mountainRev = (world.mountainRev || 0) + 1;
    return true;
}

export function clearMountainBox(world, cx, cy, halfExtent = 2) {
    if (!world || !world.mountainBitset || halfExtent < 0) return 0;
    const minX = Math.max(0, (cx | 0) - halfExtent);
    const maxX = Math.min(world.width - 1, (cx | 0) + halfExtent);
    const minY = Math.max(0, (cy | 0) - halfExtent);
    const maxY = Math.min(world.height - 1, (cy | 0) + halfExtent);
    let cleared = 0;
    for (let y = minY; y <= maxY; y++) {
        const rowOffset = y * world.width;
        for (let x = minX; x <= maxX; x++) {
            const idx = rowOffset + x;
            const byteIdx = idx >> 3;
            const mask = 1 << (idx & 7);
            if ((world.mountainBitset[byteIdx] & mask) !== 0) {
                world.mountainBitset[byteIdx] &= ~mask;
                cleared++;
            }
        }
    }
    if (cleared > 0) {
        world.mountainRev = (world.mountainRev || 0) + 1;
    }
    return cleared;
}

export function isTileExplored(worldOrState, x, y) {
    const shape = resolveWorldShape(worldOrState);
    if (!shape || !shape.bitset) return false;
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= shape.width || iy < 0 || iy >= shape.height) {
        return false;
    }
    const idx = iy * shape.width + ix;
    const byteIdx = idx >> 3;
    if (byteIdx >= shape.bitset.length) return false;
    return (shape.bitset[byteIdx] & (1 << (idx & 7))) !== 0;
}

export function setTileExplored(world, x, y) {
    if (!world || !world.exploredBitset) return false;
    const ix = x | 0;
    const iy = y | 0;
    if (ix < 0 || ix >= world.width || iy < 0 || iy >= world.height) {
        return false;
    }
    const idx = iy * world.width + ix;
    const byteIdx = idx >> 3;
    const mask = 1 << (idx & 7);
    if ((world.exploredBitset[byteIdx] & mask) !== 0) {
        return false;
    }
    world.exploredBitset[byteIdx] |= mask;
    world.exploredCount++;
    world.exploredRev = (world.exploredRev || 0) + 1;
    return true;
}

export function revealAround(world, tileX, tileY, radius = VISION_RADIUS) {
    if (!world || !world.exploredBitset || radius < 0) return false;
    const cx = tileX | 0;
    const cy = tileY | 0;
    const minX = Math.max(0, cx - radius);
    const maxX = Math.min(world.width - 1, cx + radius);
    const minY = Math.max(0, cy - radius);
    const maxY = Math.min(world.height - 1, cy + radius);
    const radiusSq = radius * radius;
    const bitset = world.exploredBitset;
    const width = world.width;

    let revealedAny = false;
    for (let y = minY; y <= maxY; y++) {
        const dy = y - cy;
        const dySq = dy * dy;
        const rowOffset = y * width;
        for (let x = minX; x <= maxX; x++) {
            const dx = x - cx;
            if (dx * dx + dySq <= radiusSq) {
                const idx = rowOffset + x;
                const byteIdx = idx >> 3;
                const mask = 1 << (idx & 7);
                if ((bitset[byteIdx] & mask) === 0) {
                    bitset[byteIdx] |= mask;
                    world.exploredCount++;
                    revealedAny = true;
                }
            }
        }
    }

    if (revealedAny) {
        world.exploredRev = (world.exploredRev || 0) + 1;
    }
    return revealedAny;
}

export function countExploredBits(bitset, totalTiles) {
    if (!bitset || totalTiles <= 0) return 0;
    const fullBytes = totalTiles >> 3;
    const remBits = totalTiles & 7;
    let count = 0;
    const limit = Math.min(fullBytes, bitset.length);
    for (let i = 0; i < limit; i++) {
        count += POPCOUNT_TABLE[bitset[i]];
    }
    if (remBits > 0 && fullBytes < bitset.length) {
        const mask = (1 << remBits) - 1;
        count += POPCOUNT_TABLE[bitset[fullBytes] & mask];
    }
    return count;
}

function writeVarint(out, value) {
    let v = value >>> 0;
    while (v >= 0x80) {
        out.push((v & 0x7F) | 0x80);
        v >>>= 7;
    }
    out.push(v);
}

export function encodeExploredRleB64(bitset, totalTiles) {
    if (!bitset || totalTiles <= 0) {
        return "";
    }
    const out = [];
    let currentBit = 0;
    let runLen = 0;
    let idx = 0;

    while (idx < totalTiles) {
        const bitPos = idx & 7;
        if (bitPos === 0 && idx + 8 <= totalTiles) {
            const byteVal = bitset[idx >> 3];
            if (byteVal === 0 && currentBit === 0) {
                runLen += 8;
                idx += 8;
                continue;
            }
            if (byteVal === 0xFF && currentBit === 1) {
                runLen += 8;
                idx += 8;
                continue;
            }
        }

        const bit = (bitset[idx >> 3] >> bitPos) & 1;
        if (bit === currentBit) {
            runLen++;
        } else {
            writeVarint(out, runLen);
            currentBit = bit;
            runLen = 1;
        }
        idx++;
    }

    if (runLen > 0) {
        writeVarint(out, runLen);
    }

    return encodeUint8ArrayToBase64(new Uint8Array(out));
}

export function decodeExploredRleB64(b64, totalTiles) {
    const byteLen = Math.ceil(Math.max(0, totalTiles) / 8);
    const bitset = new Uint8Array(byteLen);
    if (!b64 || totalTiles <= 0) {
        return bitset;
    }

    const bytes = decodeBase64ToUint8Array(b64);
    let pos = 0;
    let bitIdx = 0;
    let currentBit = 0;

    while (pos < bytes.length && bitIdx < totalTiles) {
        let runLen = 0;
        let shift = 0;
        while (pos < bytes.length) {
            const b = bytes[pos++];
            runLen += (b & 0x7F) * Math.pow(2, shift);
            if ((b & 0x80) === 0) break;
            shift += 7;
        }

        const endIdx = Math.min(totalTiles, bitIdx + runLen);
        if (currentBit === 1) {
            while (bitIdx < endIdx && (bitIdx & 7) !== 0) {
                bitset[bitIdx >> 3] |= (1 << (bitIdx & 7));
                bitIdx++;
            }
            while (bitIdx + 8 <= endIdx) {
                bitset[bitIdx >> 3] = 0xFF;
                bitIdx += 8;
            }
            while (bitIdx < endIdx) {
                bitset[bitIdx >> 3] |= (1 << (bitIdx & 7));
                bitIdx++;
            }
        } else {
            bitIdx = endIdx;
        }

        currentBit = 1 - currentBit;
    }

    return bitset;
}

function resolveMapSizeProfile(width, height) {
    for (const cfg of Object.values(MAP_SIZES)) {
        if (cfg.width === width && cfg.height === height) {
            return {
                mapSizeId: cfg.id,
                mineCount: cfg.mineCount,
                minSpacing: cfg.minSpacing
            };
        }
    }
    const areaRatio = (width * height) / (200 * 200);
    const mineCount = clamp(Math.round(18 * Math.sqrt(areaRatio)), 6, 54);
    const minSpacing = clamp(Math.round(Math.min(width, height) / 12), 2, 110);
    return {
        mapSizeId: "custom",
        mineCount,
        minSpacing
    };
}

function isTooCloseToMines(x, y, mines, minSpacing) {
    const minSq = minSpacing * minSpacing;
    for (let i = 0; i < mines.length; i++) {
        const m = mines[i];
        const dx = x - m.x;
        const dy = y - m.y;
        if (dx * dx + dy * dy < minSq) {
            return true;
        }
    }
    return false;
}

function rollMinePurity(normDist, rng) {
    const r = rng.nextDouble();
    if (normDist < 0.22) {
        if (r < 0.45) return { purity: "impure", purityMul: 0.5 };
        if (r < 0.90) return { purity: "normal", purityMul: 1.0 };
        return { purity: "pure", purityMul: 2.0 };
    }
    if (normDist < 0.58) {
        if (r < 0.25) return { purity: "impure", purityMul: 0.5 };
        if (r < 0.75) return { purity: "normal", purityMul: 1.0 };
        return { purity: "pure", purityMul: 2.0 };
    }
    if (r < 0.10) return { purity: "impure", purityMul: 0.5 };
    if (r < 0.45) return { purity: "normal", purityMul: 1.0 };
    return { purity: "pure", purityMul: 2.0 };
}

function generateScarceMines(width, height, spawnX, spawnY, biomeParams, catalogIndex, rng, profile) {
    const ores = catalogIndex.raw.ores || [];
    const mines = [];
    if (ores.length === 0) return mines;

    const occupied = new Set();
    const centerX = Math.floor(width / 2);
    const centerY = Math.floor(height / 2);
    const maxDx = Math.max(centerX, width - 1 - centerX);
    const maxDy = Math.max(centerY, height - 1 - centerY);
    const maxDist = Math.max(1.0, Math.hypot(maxDx, maxDy));
    let mineIdCounter = 0;

    function isInSpawnPad(x, y) {
        return Math.abs(x - spawnX) <= 1 && Math.abs(y - spawnY) <= 1;
    }

    function addMine(x, y, oreId) {
        const key = y * width + x;
        occupied.add(key);
        const normDist = Math.hypot(x - centerX, y - centerY) / maxDist;
        const { purity, purityMul } = rollMinePurity(normDist, rng);
        mines.push({
            id: "mine_" + (mineIdCounter++),
            x,
            y,
            oreId,
            purity,
            purityMul,
            infinite: true
        });
    }

    // Step 1: Guarantee at least 1 iron_ore, 1 copper_ore, 1 limestone, and 1 sulfur_ore within radius 8..34 of spawn (clamped for tiny maps)
    const starterOres = ["iron_ore", "copper_ore", "limestone", "sulfur_ore"];
    const maxStarterRadius = Math.min(34, Math.max(6, Math.floor(Math.min(width, height) / 2) - 1));
    const minStarterRadius = Math.min(8, Math.max(3, Math.floor(maxStarterRadius * 0.4)));
    const starterSpacing = Math.max(3, Math.min(profile.minSpacing, Math.floor(maxStarterRadius * 0.45)));

    for (const oreId of starterOres) {
        if (!catalogIndex.oresById.has(oreId)) continue;
        let placed = false;
        for (let attempt = 0; attempt < 500; attempt++) {
            const angle = rng.nextDouble() * 2 * Math.PI;
            const r = minStarterRadius + rng.nextDouble() * (maxStarterRadius - minStarterRadius);
            const x = clamp(Math.round(spawnX + Math.cos(angle) * r), 0, width - 1);
            const y = clamp(Math.round(spawnY + Math.sin(angle) * r), 0, height - 1);
            if (isInSpawnPad(x, y)) continue;
            if (occupied.has(y * width + x)) continue;
            const spacing = attempt < 350 ? starterSpacing : 2;
            if (isTooCloseToMines(x, y, mines, spacing)) continue;
            addMine(x, y, oreId);
            placed = true;
            break;
        }
        if (!placed) {
            // Deterministic fallback outside 3x3 spawn pad
            for (let radius = 2; radius < Math.max(width, height) && !placed; radius++) {
                const candidates = [
                    [spawnX + radius, spawnY],
                    [spawnX - radius, spawnY],
                    [spawnX, spawnY + radius],
                    [spawnX, spawnY - radius]
                ];
                for (const [cx, cy] of candidates) {
                    const x = clamp(cx, 0, width - 1);
                    const y = clamp(cy, 0, height - 1);
                    if (!isInSpawnPad(x, y) && !occupied.has(y * width + x)) {
                        addMine(x, y, oreId);
                        placed = true;
                        break;
                    }
                }
            }
        }
    }

    // Step 2: Guarantee at least 1 of every remaining ore (coal, quartz_ore, titanium_ore, etc.)
    for (const ore of ores) {
        const alreadyHas = mines.some((m) => m.oreId === ore.id);
        if (alreadyHas) continue;
        const primaryBiomeIdx = catalogIndex.biomeIndexById.has(ore.biomeId)
            ? catalogIndex.biomeIndexById.get(ore.biomeId)
            : 0;
        const secondaryBiomeSet = new Set();
        if (Array.isArray(ore.secondaryBiomeIds)) {
            for (const sb of ore.secondaryBiomeIds) {
                if (catalogIndex.biomeIndexById.has(sb)) {
                    secondaryBiomeSet.add(catalogIndex.biomeIndexById.get(sb));
                }
            }
        }

        for (let attempt = 0; attempt < 500; attempt++) {
            const x = rng.nextInt(0, width);
            const y = rng.nextInt(0, height);
            if (isInSpawnPad(x, y)) continue;
            if (occupied.has(y * width + x)) continue;

            if (attempt < 300) {
                const b = getBiomeIndexAt(x, y, width, height, biomeParams);
                if (b !== primaryBiomeIdx && !secondaryBiomeSet.has(b)) continue;
            }
            const spacing = attempt < 350 ? profile.minSpacing : Math.max(2, Math.floor(profile.minSpacing * 0.4));
            if (isTooCloseToMines(x, y, mines, spacing)) continue;

            addMine(x, y, ore.id);
            break;
        }
    }

    // Step 3: Fill remaining scarce mines up to profile.mineCount
    let oreCursor = 0;
    let safety = 0;
    while (mines.length < profile.mineCount && safety < profile.mineCount * 2) {
        safety++;
        const ore = ores[oreCursor % ores.length];
        oreCursor++;

        const primaryBiomeIdx = catalogIndex.biomeIndexById.has(ore.biomeId)
            ? catalogIndex.biomeIndexById.get(ore.biomeId)
            : 0;
        const secondaryBiomeSet = new Set();
        if (Array.isArray(ore.secondaryBiomeIds)) {
            for (const sb of ore.secondaryBiomeIds) {
                if (catalogIndex.biomeIndexById.has(sb)) {
                    secondaryBiomeSet.add(catalogIndex.biomeIndexById.get(sb));
                }
            }
        }

        for (let attempt = 0; attempt < 500; attempt++) {
            const x = rng.nextInt(0, width);
            const y = rng.nextInt(0, height);
            if (isInSpawnPad(x, y)) continue;
            if (occupied.has(y * width + x)) continue;

            if (attempt < 280) {
                const b = getBiomeIndexAt(x, y, width, height, biomeParams);
                if (b !== primaryBiomeIdx && !secondaryBiomeSet.has(b)) continue;
            }
            const spacing = attempt < 350
                ? profile.minSpacing
                : (attempt < 450 ? Math.max(3, Math.floor(profile.minSpacing * 0.5)) : 2);
            if (isTooCloseToMines(x, y, mines, spacing)) continue;

            addMine(x, y, ore.id);
            break;
        }
    }

    return mines;
}

export function generateWorld(seed, catalogIndex = buildCatalogIndex(), width = 200, height = 200) {
    if (width < 24) throw new RangeError("Width must be at least 24.");
    if (height < 24) throw new RangeError("Height must be at least 24.");

    let intSeed;
    if (seed === null || seed === undefined) {
        intSeed = generateRandomSeed();
    } else if (typeof seed === "number") {
        intSeed = Number.isFinite(seed) ? (seed | 0) : generateRandomSeed();
    } else {
        const parsed = Number(seed);
        intSeed = Number.isFinite(parsed) && String(seed).trim().length > 0 ? (parsed | 0) : generateRandomSeed();
    }

    const rng = new DeterministicRng(intSeed);
    const p1 = rng.nextDouble() * 2 * Math.PI;
    const p2 = rng.nextDouble() * 2 * Math.PI;
    const p3 = rng.nextDouble() * 2 * Math.PI;
    const freq1 = 2.0 + rng.nextInt(0, 3);
    const freq2 = 7.0 + rng.nextDouble() * 4.0;
    const biomeParams = { p1, p2, p3, freq1, freq2, biomeCount: 4 };

    const margin = Math.min(12, Math.max(4, Math.floor(Math.min(width, height) / 6)));
    const spawnX = rng.nextInt(margin, width - margin);
    const spawnY = rng.nextInt(margin, height - margin);

    const profile = resolveMapSizeProfile(width, height);
    const mines = generateScarceMines(width, height, spawnX, spawnY, biomeParams, catalogIndex, rng, profile);

    const totalTiles = width * height;
    const exploredBitset = new Uint8Array(Math.ceil(totalTiles / 8));
    const mountainBitset = new Uint8Array(Math.ceil(totalTiles / 8));
    const minesByTile = new Map();
    for (const mine of mines) {
        minesByTile.set(mine.y * width + mine.x, mine);
    }

    const world = {
        width,
        height,
        mapSizeId: profile.mapSizeId,
        spawnX,
        spawnY,
        hubX: null,
        hubY: null,
        seed: intSeed,
        biomeParams,
        exploredBitset,
        exploredCount: 0,
        exploredRev: 0,
        mountainBitset,
        mountainRev: 0,
        mines,
        minesByTile
    };

    generateMountains(world, rng);
    revealAround(world, spawnX, spawnY, INITIAL_SPAWN_REVEAL_RADIUS);
    return world;
}

function generateMountains(world, rng) {
    const width = world.width;
    const height = world.height;
    const totalTiles = width * height;
    const targetClusters = clamp(Math.floor(totalTiles / 180), 12, 160);

    const mineBuffer = new Set();
    for (const mine of world.mines) {
        for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
                const nx = mine.x + dx;
                const ny = mine.y + dy;
                if (nx >= 0 && nx < width && ny >= 0 && ny < height) {
                    mineBuffer.add(ny * width + nx);
                }
            }
        }
    }

    const spawnSafeRadiusSq = 10 * 10;
    for (let c = 0; c < targetClusters; c++) {
        const cx = rng.nextInt(2, Math.max(3, width - 2));
        const cy = rng.nextInt(2, Math.max(3, height - 2));
        const rx = rng.nextInt(2, 6);
        const ry = rng.nextInt(2, 6);
        const rot = rng.nextDouble() * Math.PI;
        const cosR = Math.cos(rot);
        const sinR = Math.sin(rot);

        const bound = Math.max(rx, ry) + 1;
        const minX = Math.max(0, cx - bound);
        const maxX = Math.min(width - 1, cx + bound);
        const minY = Math.max(0, cy - bound);
        const maxY = Math.min(height - 1, cy + bound);

        for (let y = minY; y <= maxY; y++) {
            for (let x = minX; x <= maxX; x++) {
                const sdx = x - world.spawnX;
                const sdy = y - world.spawnY;
                if (sdx * sdx + sdy * sdy <= spawnSafeRadiusSq) continue;
                if (mineBuffer.has(y * width + x)) continue;

                const ox = x - cx;
                const oy = y - cy;
                const lx = ox * cosR + oy * sinR;
                const ly = -ox * sinR + oy * cosR;
                const norm = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
                const jitter = 0.15 * Math.sin(x * 0.7 + y * 0.5 + c);
                if (norm + jitter <= 1.0) {
                    setTileMountain(world, x, y, true);
                }
            }
        }
    }
    world.mountainRev = 0;
}

export function createDestinationPlanetSpecs(homeSeed) {
    const rng = new DeterministicRng((homeSeed ^ 0x51F7A39B) | 0);
    const defs = PLANET_CATALOG.filter((p) => !p.isHome);
    return defs.map((def) => ({
        id: def.id,
        name: def.name,
        seed: rng.nextInt(1, 0x7FFFFFFF),
        width: rng.nextInt(150, 601),
        height: rng.nextInt(150, 601),
        isHome: false
    }));
}

export function createPlanetRuntime(spec, world = null) {
    return {
        id: spec.id,
        name: spec.name,
        seed: spec.seed,
        width: spec.width,
        height: spec.height,
        isHome: Boolean(spec.isHome),
        world,
        hubPlaced: world ? Boolean(world.hubX !== null && world.hubY !== null) : false,
        visited: Boolean(spec.isHome || world),
        machines: new Map(),
        occupiedMap: new Map(),
        tntCharges: [],
        explosions: []
    };
}

export function ensurePlanetLoaded(state, planetId) {
    const planets = state.planets;
    if (!planets || !planets.has(planetId)) {
        return state.planets ? state.planets.get("home") : null;
    }
    const planet = planets.get(planetId);
    if (!planet.world) {
        const generated = generateWorld(planet.seed, state.catalog, planet.width, planet.height);
        planet.world = generated;
        planet.visited = true;

        let padX = clamp(generated.spawnX - 1, 0, Math.max(0, generated.width - 3));
        let padY = clamp(generated.spawnY - 4, 0, Math.max(0, generated.height - 3));
        if (padY + 2 >= generated.spawnY - 1 && padY <= generated.spawnY + 1) {
            padY = clamp(generated.spawnY + 2, 0, Math.max(0, generated.height - 3));
        }
        for (let dy = 0; dy < 3; dy++) {
            for (let dx = 0; dx < 3; dx++) {
                setTileMountain(generated, padX + dx, padY + dy, false);
            }
        }
        const padKey = tileKey(padX, padY);
        planet.machines.set(padKey, {
            x: padX,
            y: padY,
            w: 3,
            h: 3,
            machineId: "rocket_pad",
            dir: 0,
            recipeId: null,
            inputBuffer: {},
            outputBuffer: {},
            progressMs: 0,
            activeCraftRemainingMs: 0,
            activeCraftRecipeId: null,
            activeCraftConsumedInputs: {},
            stalledReason: null,
            roundRobinIndex: 0
        });
        for (let dy = 0; dy < 3; dy++) {
            for (let dx = 0; dx < 3; dx++) {
                planet.occupiedMap.set(tileKey(padX + dx, padY + dy), padKey);
            }
        }
        revealAround(generated, generated.spawnX, generated.spawnY, INITIAL_SPAWN_REVEAL_RADIUS);
    }
    return planet;
}

export function getPlayerPlanet(state, player) {
    if (state && state.planets instanceof Map) {
        if (player && typeof player.planetId === "string" && state.planets.has(player.planetId)) {
            return ensurePlanetLoaded(state, player.planetId);
        }
        return state.planets.get("home") || null;
    }
    return null;
}

export function createGameState(seed, catalogIndex = buildCatalogIndex(), width = 200, height = 200) {
    const world = generateWorld(seed, catalogIndex, width, height);
    const raw = catalogIndex.raw || DEFAULT_CATALOG;

    const milestones = Array.isArray(raw.milestones) && raw.milestones.length > 0
        ? raw.milestones
        : MILESTONES;
    const firstStage = milestones[0];
    const goalRequired = Object.assign({}, firstStage.required);
    const goalProgress = {};
    for (const itemId of Object.keys(goalRequired)) {
        goalProgress[itemId] = 0;
    }

    const homePlanet = createPlanetRuntime(
        { id: "home", name: "Terra Prime", seed: world.seed, width: world.width, height: world.height, isHome: true },
        world
    );
    const planets = new Map();
    planets.set("home", homePlanet);
    for (const spec of createDestinationPlanetSpecs(world.seed)) {
        planets.set(spec.id, createPlanetRuntime(spec, null));
    }

    return {
        world,
        planets,
        catalog: catalogIndex,
        tickCount: 0,
        revision: 0,
        drillTier: 1,
        machineTier: 1,
        currentTier: 1,
        currentStageIndex: 0,
        currentStageId: firstStage.id,
        endlessWave: 0,
        unlockedIds: [],
        goalRequired,
        goalProgress,
        goalCompleted: false,
        hubPlaced: false,
        machines: homePlanet.machines,
        occupiedMap: homePlanet.occupiedMap,
        players: new Map(),
        savedPlayerStates: new Map(),
        nextTntSeq: 0
    };
}

function clonePositiveIntMap(obj) {
    const out = {};
    if (!obj || typeof obj !== "object") return out;
    for (const [k, v] of Object.entries(obj)) {
        const n = Math.trunc(Number(v));
        if (Number.isFinite(n) && n > 0) {
            out[k] = n;
        }
    }
    return out;
}

function createStarterInventory(catalogIndex) {
    const raw = (catalogIndex && catalogIndex.raw) || DEFAULT_CATALOG;
    return clonePositiveIntMap(raw.starterInventory || DEFAULT_CATALOG.starterInventory);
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

function applyBibUnlock(state, player, grantTestItems) {
    if (!player || player.name.trim() !== "BiB") return;
    const raw = (state.catalog && state.catalog.raw) || DEFAULT_CATALOG;
    const milestones = Array.isArray(raw.milestones) && raw.milestones.length > 0 ? raw.milestones : MILESTONES;
    state.currentTier = MAX_TIER;
    state.drillTier = MAX_TIER;
    state.machineTier = MAX_TIER;
    state.currentStageIndex = milestones.length;
    state.goalCompleted = true;
    const unlockedSet = new Set(Array.isArray(state.unlockedIds) ? state.unlockedIds : []);
    for (const ms of milestones) {
        unlockedSet.add(ms.id);
        if (Array.isArray(ms.unlocks)) {
            for (const u of ms.unlocks) unlockedSet.add(u);
        }
    }
    unlockedSet.add("final_goal");
    unlockedSet.add("rocket_pad");
    state.unlockedIds = Array.from(unlockedSet);

    if (grantTestItems) {
        const kit = {
            iron_plate: 500, iron_rod: 300, copper_wire: 500, concrete: 500,
            cable: 200, steel_ingot: 200, reinforced_plate: 200, rotor: 200,
            stator: 200, modular_frame: 200, circuit_board: 200,
            heavy_modular_frame: 200, computer: 200, motor: 200,
            orbital_core: 100, sulfur_ore: 100, gunpowder: 100, tnt: 50
        };
        for (const [id, qty] of Object.entries(kit)) {
            if (getInventoryCount(player, id) < qty) {
                addInventory(player, id, qty - getInventoryCount(player, id));
            }
        }
    }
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
        if (!existing.inventory || typeof existing.inventory !== "object") {
            existing.inventory = createStarterInventory(state.catalog);
        }
        if (existing.scannerOreId === undefined) {
            existing.scannerOreId = null;
        }
        if (!existing.planetId) {
            existing.planetId = "home";
        }
        const planet = getPlayerPlanet(state, existing);
        const world = planet ? planet.world : state.world;
        revealAround(world, Math.floor(existing.x), Math.floor(existing.y), VISION_RADIUS);
        applyBibUnlock(state, existing, false);
        state.revision++;
        return existing;
    }

    const savedMap = state.savedPlayerStates;
    const savedById = savedMap ? savedMap.get(playerId) : null;
    const savedByName = savedMap ? savedMap.get("name:" + cleanName.toLowerCase()) : null;
    let saved = savedById || savedByName || null;
    let matchedByFallback = false;

    if (!saved && seat === 0 && savedMap && savedMap.has("__singleplayer_fallback__")) {
        saved = savedMap.get("__singleplayer_fallback__") || null;
        matchedByFallback = Boolean(saved);
    }

    const isFreshJoin = !saved;
    if (saved) {
        consumeSavedPlayerState(state, saved, matchedByFallback);
    } else if (seat === 0 && savedMap && savedMap.has("__singleplayer_fallback__")) {
        savedMap.delete("__singleplayer_fallback__");
    }

    const targetPlanetId = saved && typeof saved.planetId === "string" && state.planets && state.planets.has(saved.planetId)
        ? saved.planetId
        : "home";
    const targetPlanet = state.planets ? ensurePlanetLoaded(state, targetPlanetId) : null;
    const targetWorld = targetPlanet ? targetPlanet.world : state.world;

    const defaultSpawnX = Number.isFinite(targetWorld.spawnX)
        ? targetWorld.spawnX + 0.5
        : Math.floor(targetWorld.width / 2) + 0.5;
    const defaultSpawnY = Number.isFinite(targetWorld.spawnY)
        ? targetWorld.spawnY + 0.5
        : Math.floor(targetWorld.height / 2) + 0.5;

    let spawnX = defaultSpawnX;
    let spawnY = defaultSpawnY;

    if (saved && Number.isFinite(saved.x) && Number.isFinite(saved.y)) {
        spawnX = clamp(saved.x, 0.5, targetWorld.width - 0.5);
        spawnY = clamp(saved.y, 0.5, targetWorld.height - 0.5);
    }

    const inventory = saved && saved.inventory
        ? clonePositiveIntMap(saved.inventory)
        : createStarterInventory(state.catalog);

    const scannerOreId = saved && typeof saved.scannerOreId === "string" &&
        state.catalog && state.catalog.oresById && state.catalog.oresById.has(saved.scannerOreId)
        ? saved.scannerOreId
        : null;

    const player = {
        seat,
        playerId,
        name: cleanName,
        connected: Boolean(connected),
        x: spawnX,
        y: spawnY,
        inventory,
        scannerOreId,
        planetId: targetPlanetId,
        lastMineMs: null
    };

    applyBibUnlock(state, player, isFreshJoin);
    state.players.set(playerId, player);
    revealAround(targetWorld, Math.floor(spawnX), Math.floor(spawnY), VISION_RADIUS);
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

function consumeSavedPlayerState(state, saved, matchedByFallback = false) {
    const savedMap = state && state.savedPlayerStates;
    if (!savedMap || !saved) return;

    if (matchedByFallback) {
        savedMap.clear();
        return;
    }

    if (typeof saved.playerId === "string" && saved.playerId.length > 0) {
        savedMap.delete(saved.playerId);
    }
    if (typeof saved.name === "string" && saved.name.trim().length > 0) {
        const nameKey = "name:" + saved.name.trim().toLowerCase();
        if (savedMap.get(nameKey) === saved) {
            savedMap.delete(nameKey);
        }
    }
    if (savedMap.has("__singleplayer_fallback__")) {
        const fb = savedMap.get("__singleplayer_fallback__");
        if (fb === saved || (fb && fb.name === saved.name)) {
            savedMap.delete("__singleplayer_fallback__");
        }
    }
    for (const [key, val] of Array.from(savedMap.entries())) {
        if (val === saved) {
            savedMap.delete(key);
        }
    }
}

export function removePlayer(state, playerId) {
    if (typeof playerId !== "string" || playerId.trim().length === 0) {
        return false;
    }
    const player = state.players.get(playerId);
    if (!player) return false;

    const savedRecord = {
        playerId: player.playerId,
        x: player.x,
        y: player.y,
        name: player.name,
        seat: player.seat,
        inventory: clonePositiveIntMap(player.inventory),
        scannerOreId: typeof player.scannerOreId === "string" ? player.scannerOreId : null,
        planetId: typeof player.planetId === "string" ? player.planetId : "home"
    };
    if (!state.savedPlayerStates) {
        state.savedPlayerStates = new Map();
    }
    state.savedPlayerStates.set(playerId, savedRecord);
    state.savedPlayerStates.set("name:" + player.name.toLowerCase(), savedRecord);

    state.players.delete(playerId);
    state.revision++;
    return true;
}

// --- Inventory & Machine buffer helpers ---

function getInventoryCount(player, itemId) {
    return (player && player.inventory && player.inventory[itemId]) || 0;
}

function addInventory(player, itemId, amount) {
    if (!player || amount <= 0) return;
    if (!player.inventory || typeof player.inventory !== "object") {
        player.inventory = {};
    }
    player.inventory[itemId] = getInventoryCount(player, itemId) + amount;
}

function consumeInventory(player, itemId, amount) {
    if (amount <= 0) return true;
    const current = getInventoryCount(player, itemId);
    if (current < amount) return false;
    const remaining = current - amount;
    if (remaining === 0) {
        delete player.inventory[itemId];
    } else {
        player.inventory[itemId] = remaining;
    }
    return true;
}

function hasItems(player, required) {
    if (!required) return true;
    for (const [itemId, amount] of Object.entries(required)) {
        if (amount > 0 && getInventoryCount(player, itemId) < amount) {
            return false;
        }
    }
    return true;
}

function tryConsumeItems(player, cost) {
    if (!hasItems(player, cost)) return false;
    if (!cost) return true;
    for (const [itemId, amount] of Object.entries(cost)) {
        if (amount > 0) {
            consumeInventory(player, itemId, amount);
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

export function getMachineAtTile(state, x, y) {
    const key = tileKey(x, y);
    if (state.machines.has(key)) {
        return state.machines.get(key);
    }
    if (state.occupiedMap && state.occupiedMap.has(key)) {
        const anchorKey = state.occupiedMap.get(key);
        return state.machines.get(anchorKey) || null;
    }
    return null;
}

function setOccupiedTiles(state, anchorKey, x, y, w, h) {
    if (!state.occupiedMap) {
        state.occupiedMap = new Map();
    }
    for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
            state.occupiedMap.set(tileKey(x + dx, y + dy), anchorKey);
        }
    }
}

function clearOccupiedTiles(state, machine) {
    if (!state.occupiedMap) return;
    const w = machine.w || 1;
    const h = machine.h || 1;
    for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
            state.occupiedMap.delete(tileKey(machine.x + dx, machine.y + dy));
        }
    }
}

function isMachineUnlocked(state, machineDef) {
    const tier = Math.max(state.currentTier || 1, state.machineTier || 1);
    if (tier < (machineDef.requiredMachineTier || 1)) {
        return false;
    }
    if (machineDef.unlockedByMilestone) {
        const unlocked = Array.isArray(state.unlockedIds) ? state.unlockedIds : [];
        if (!unlocked.includes(machineDef.unlockedByMilestone) && !unlocked.includes(machineDef.id)) {
            return false;
        }
    }
    return true;
}

export function isPlayerNearWorkbench(state, player) {
    if (!state || !player) return false;
    const planet = (state.planets instanceof Map ? getPlayerPlanet(state, player) : null) || state;
    const machines = planet && planet.machines instanceof Map
        ? planet.machines.values()
        : (planet && Array.isArray(planet.machines) ? planet.machines : []);
    for (const machine of machines) {
        if (machine && (machine.machineId === "workbench" || machine.machineId === "hub")) {
            const cx = machine.x + (machine.w || 1) * 0.5;
            const cy = machine.y + (machine.h || 1) * 0.5;
            const dist = Math.hypot(player.x - cx, player.y - cy);
            if (dist <= WORKBENCH_RANGE + 1e-9) {
                return true;
            }
        }
    }
    return false;
}

export function isPlayerNearHub(state, player) {
    if (!state || !player) return false;
    const planet = (state.planets instanceof Map ? getPlayerPlanet(state, player) : null) || state;
    if (!planet || !planet.hubPlaced) return false;
    const world = planet.world || planet;
    if (world.hubX === null || world.hubX === undefined || world.hubY === null || world.hubY === undefined) {
        return false;
    }
    const cx = world.hubX + 0.5;
    const cy = world.hubY + 0.5;
    return Math.hypot(player.x - cx, player.y - cy) <= HUB_INTERACT_RANGE + 1e-9;
}

export function isPlayerNearRocketPad(state, player) {
    if (!state || !player) return false;
    const planet = (state.planets instanceof Map ? getPlayerPlanet(state, player) : null) || state;
    const machines = planet && planet.machines instanceof Map
        ? planet.machines.values()
        : (planet && Array.isArray(planet.machines) ? planet.machines : []);
    for (const machine of machines) {
        if (machine && machine.machineId === "rocket_pad") {
            const cx = machine.x + (machine.w || 1) * 0.5;
            const cy = machine.y + (machine.h || 1) * 0.5;
            if (Math.hypot(player.x - cx, player.y - cy) <= ROCKET_INTERACT_RANGE + 1e-9) {
                return true;
            }
        }
    }
    return false;
}

export function scanNearestResource(state, playerOrPos, oreId) {
    const cleanOreId = typeof oreId === "string" && oreId.trim().length > 0 ? oreId.trim() : null;
    const emptyResult = {
        found: false,
        oreId: cleanOreId,
        targetX: null,
        targetY: null,
        purity: null,
        purityMul: 0,
        dx: 0,
        dy: 0,
        distance: 0,
        angleRad: 0,
        bearingDeg: 0,
        cardinal: "N"
    };
    if (!state || !cleanOreId || !playerOrPos) {
        return emptyResult;
    }
    const px = Array.isArray(playerOrPos) ? Number(playerOrPos[0]) : Number(playerOrPos.x);
    const py = Array.isArray(playerOrPos) ? Number(playerOrPos[1]) : Number(playerOrPos.y);
    if (!Number.isFinite(px) || !Number.isFinite(py)) {
        return emptyResult;
    }
    const mines = state.world && Array.isArray(state.world.mines)
        ? state.world.mines
        : (Array.isArray(state.mines) ? state.mines : []);

    let best = null;
    let bestDistSq = Infinity;
    for (let i = 0; i < mines.length; i++) {
        const m = mines[i];
        if (!m || m.oreId !== cleanOreId) continue;
        const dx = (m.x + 0.5) - px;
        const dy = (m.y + 0.5) - py;
        const distSq = dx * dx + dy * dy;
        if (
            distSq < bestDistSq - 1e-9 ||
            (Math.abs(distSq - bestDistSq) <= 1e-9 && best && (m.y < best.y || (m.y === best.y && m.x < best.x)))
        ) {
            best = m;
            bestDistSq = distSq;
        }
    }
    if (!best) {
        return emptyResult;
    }

    const dx = (best.x + 0.5) - px;
    const dy = (best.y + 0.5) - py;
    if (dx === 0 && dy === 0) {
        return {
            found: true,
            oreId: cleanOreId,
            targetX: best.x,
            targetY: best.y,
            purity: best.purity || "normal",
            purityMul: Number.isFinite(Number(best.purityMul)) ? Number(best.purityMul) : 1.0,
            dx: 0,
            dy: 0,
            distance: 0,
            angleRad: 0,
            bearingDeg: 0,
            cardinal: "N"
        };
    }

    const distance = Math.hypot(dx, dy);
    const angleRad = Math.atan2(dy, dx);
    const bearingDeg = ((Math.atan2(dx, -dy) * 180 / Math.PI) + 360) % 360;
    const cardinals = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
    const cardinal = cardinals[Math.round(bearingDeg / 45) % 8];

    return {
        found: true,
        oreId: cleanOreId,
        targetX: best.x,
        targetY: best.y,
        purity: best.purity || "normal",
        purityMul: Number.isFinite(Number(best.purityMul)) ? Number(best.purityMul) : 1.0,
        dx,
        dy,
        distance,
        angleRad,
        bearingDeg,
        cardinal
    };
}

function getMachineFrontTiles(machine) {
    const w = machine.w || 1;
    const h = machine.h || 1;
    const dir = ((machine.dir % 4) + 4) % 4;
    const tiles = [];

    if (dir === 0) {
        const centerX = machine.x + Math.floor(w / 2);
        tiles.push([centerX, machine.y - 1]);
        for (let dx = 0; dx < w; dx++) {
            if (machine.x + dx !== centerX) tiles.push([machine.x + dx, machine.y - 1]);
        }
    } else if (dir === 1) {
        const centerY = machine.y + Math.floor(h / 2);
        tiles.push([machine.x + w, centerY]);
        for (let dy = 0; dy < h; dy++) {
            if (machine.y + dy !== centerY) tiles.push([machine.x + w, machine.y + dy]);
        }
    } else if (dir === 2) {
        const centerX = machine.x + Math.floor(w / 2);
        tiles.push([centerX, machine.y + h]);
        for (let dx = 0; dx < w; dx++) {
            if (machine.x + dx !== centerX) tiles.push([machine.x + dx, machine.y + h]);
        }
    } else {
        const centerY = machine.y + Math.floor(h / 2);
        tiles.push([machine.x - 1, centerY]);
        for (let dy = 0; dy < h; dy++) {
            if (machine.y + dy !== centerY) tiles.push([machine.x - 1, machine.y + dy]);
        }
    }

    return tiles;
}

function outcomeOk(kind, stateChanged = true) {
    return { ok: true, kind, errorCode: null, message: null, stateChanged };
}

function outcomeFail(kind, errorCode, message) {
    return { ok: false, kind, errorCode, message, stateChanged: false };
}

function resolveActionCoords(action) {
    const rawX = action.x !== undefined && action.x !== null ? action.x : action.tileX;
    const rawY = action.y !== undefined && action.y !== null ? action.y : action.tileY;
    return [rawX | 0, rawY | 0];
}

export function applyAction(state, playerId, action, nowMs = Date.now()) {
    if (!action || typeof action.kind !== "string") {
        return outcomeFail("unknown", ERROR_INVALID_ACTION, "Invalid action payload.");
    }

    const kind = action.kind;

    if (kind === "move") {
        const player = state.players.get(playerId);
        if (!player) return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");

        const planet = getPlayerPlanet(state, player);
        const world = planet ? planet.world : state.world;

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

        const tileX = clamp(Math.floor(player.x), 0, world.width - 1);
        const tileY = clamp(Math.floor(player.y), 0, world.height - 1);
        const biomeIdx = getBiomeIndexAt(
            tileX,
            tileY,
            world.width,
            world.height,
            world.biomeParams
        );
        const biomeDef = state.catalog.biomesByIndex[biomeIdx];
        const speedMul = biomeDef ? biomeDef.moveSpeedMul : 1.0;

        const targetX = clamp(player.x + stepX * speedMul, 0.5, world.width - 0.5);
        const targetY = clamp(player.y + stepY * speedMul, 0.5, world.height - 0.5);

        let newX = targetX;
        let newY = targetY;
        if (isTileMountain(world, Math.floor(targetX), Math.floor(targetY))) {
            if (!isTileMountain(world, Math.floor(targetX), Math.floor(player.y))) {
                newY = player.y;
            } else if (!isTileMountain(world, Math.floor(player.x), Math.floor(targetY))) {
                newX = player.x;
            } else {
                newX = player.x;
                newY = player.y;
            }
        }

        const moved = Math.abs(newX - player.x) > 1e-12 || Math.abs(newY - player.y) > 1e-12;
        player.x = newX;
        player.y = newY;

        const revealed = revealAround(world, Math.floor(newX), Math.floor(newY), VISION_RADIUS);
        if (moved || revealed) {
            state.revision++;
            return outcomeOk(kind, true);
        }
        return outcomeOk(kind, false);
    }

    if (kind === "mine") {
        const player = state.players.get(playerId);
        if (!player) return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");

        const planet = getPlayerPlanet(state, player);
        const world = planet ? planet.world : state.world;
        const [x, y] = resolveActionCoords(action);
        const mine = getMineAt(world, x, y);
        if (!mine) return outcomeFail(kind, ERROR_INVALID_ACTION, "No ore mine at target tile.");

        const distX = player.x - (x + 0.5);
        const distY = player.y - (y + 0.5);
        if (distX * distX + distY * distY > MAX_MINE_REACH * MAX_MINE_REACH + 1e-9) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Too far from ore mine.");
        }

        const ore = state.catalog.oresById.get(mine.oreId);
        const effectiveDrillTier = Math.max(state.drillTier || 1, state.currentTier || 1);
        const drillDef = state.catalog.drillTiersByTier.get(effectiveDrillTier);
        if (!ore || !drillDef) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Invalid ore or drill tier.");
        }

        if (drillDef.maxOreTier < ore.requiredDrillTier) {
            return outcomeFail(
                kind,
                ERROR_DRILL_TIER_TOO_LOW,
                "Requires Tier " + ore.requiredDrillTier + " to mine " + ore.name + "."
            );
        }

        if (player.lastMineMs !== null && nowMs - player.lastMineMs < drillDef.cooldownMs) {
            return outcomeFail(kind, ERROR_COOLDOWN_ACTIVE, "Drill is on cooldown.");
        }

        const extracted = Math.max(1, Math.round(drillDef.extractYield * (mine.purityMul || 1.0)));
        player.lastMineMs = nowMs;
        addInventory(player, mine.oreId, extracted);
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "place_machine" || kind === "place_hub") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const planet = getPlayerPlanet(state, player) || state;
        const world = planet.world || state.world;
        const machineId = kind === "place_hub" ? "hub" : action.machineId;
        const [x, y] = resolveActionCoords(action);
        const dir = action.dir !== undefined && action.dir !== null ? (action.dir | 0) : 0;
        const recipeId = kind === "place_hub" ? null : action.recipeId;

        if (typeof machineId !== "string" || machineId.trim().length === 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown machine ''.");
        }
        const machineDef = state.catalog.machinesById.get(machineId);
        if (!machineDef) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown machine '" + machineId + "'.");
        }

        if (machineId === "hub" && planet.hubPlaced) {
            return outcomeFail(kind, ERROR_HUB_ALREADY_PLACED, "Expedition Hub has already been placed.");
        }

        if (!isMachineUnlocked(state, machineDef)) {
            return outcomeFail(
                kind,
                ERROR_MACHINE_TIER_TOO_LOW,
                "Machine '" + machineDef.name + "' is locked at current tier/milestone."
            );
        }

        const w = machineDef.footprintW || 1;
        const h = machineDef.footprintH || 1;

        for (let dy = 0; dy < h; dy++) {
            for (let dx = 0; dx < w; dx++) {
                const tx = x + dx;
                const ty = y + dy;
                if (!inBounds(world, tx, ty)) {
                    return outcomeFail(kind, ERROR_INVALID_ACTION, "Target footprint is out of bounds.");
                }
                if (isTileMountain(world, tx, ty)) {
                    return outcomeFail(kind, ERROR_MOUNTAIN_BLOCKED, "Cannot build on a mountain. Use TNT to clear mountains first.");
                }
                if (machineId !== "hub" && isOnHubPad(world, tx, ty)) {
                    return outcomeFail(kind, ERROR_INVALID_ACTION, "Cannot place a machine on the 3x3 Hub pad.");
                }
            }
        }

        // In-place reorient for same conveyor belt when dragging around corners (only when direction differs)
        const existingAtAnchor = getMachineAtTile(planet, x, y);
        const normBeltDir = ((dir % 4) + 4) % 4;
        if (w === 1 && h === 1 && machineId.indexOf("conveyor_") === 0 && existingAtAnchor && existingAtAnchor.machineId === machineId && existingAtAnchor.dir !== normBeltDir) {
            existingAtAnchor.dir = normBeltDir;
            state.revision++;
            return outcomeOk(kind, true);
        }

        // Check for in-place upgrade on 1x1 Transport or Extractor
        if (w === 1 && h === 1 && existingAtAnchor && existingAtAnchor.x === x && existingAtAnchor.y === y) {
            const existingDef = state.catalog.machinesById.get(existingAtAnchor.machineId);
            if (
                existingDef &&
                existingDef.category === machineDef.category &&
                (machineDef.category === "Transport" || machineDef.category === "Extractor") &&
                existingAtAnchor.machineId !== machineId &&
                (existingAtAnchor.machineId.indexOf("conveyor_") === 0) === (machineId.indexOf("conveyor_") === 0)
            ) {
                if (!hasItems(player, machineDef.buildCost)) {
                    return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources in personal inventory.");
                }
                tryConsumeItems(player, machineDef.buildCost);
                if (existingDef.buildCost) {
                    for (const [itemId, amount] of Object.entries(existingDef.buildCost)) {
                        addInventory(player, itemId, amount);
                    }
                }
                existingAtAnchor.machineId = machineId;
                existingAtAnchor.progressMs = 0;
                existingAtAnchor.stalledReason = null;
                if (action.dir !== undefined && action.dir !== null) {
                    existingAtAnchor.dir = ((dir % 4) + 4) % 4;
                }
                if (machineDef.category === "Extractor") {
                    const mine = getMineAt(world, x, y);
                    const ore = mine ? state.catalog.oresById.get(mine.oreId) : null;
                    if (ore && (machineDef.maxOreTier || 1) < ore.requiredDrillTier) {
                        existingAtAnchor.stalledReason = ERROR_MACHINE_TIER_TOO_LOW;
                    }
                }
                state.revision++;
                return outcomeOk(kind, true);
            }
        }

        // Check occupancy across full w x h footprint
        for (let dy = 0; dy < h; dy++) {
            for (let dx = 0; dx < w; dx++) {
                if (getMachineAtTile(planet, x + dx, y + dy)) {
                    return outcomeFail(kind, ERROR_INVALID_ACTION, "A machine is already placed in this footprint.");
                }
            }
        }

        const mine = getMineAt(world, x, y);
        if (machineDef.category === "Extractor") {
            if (!mine) {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "Extractor must be placed on an ore mine.");
            }
        } else {
            for (let dy = 0; dy < h; dy++) {
                for (let dx = 0; dx < w; dx++) {
                    if (getMineAt(world, x + dx, y + dy)) {
                        return outcomeFail(kind, ERROR_INVALID_ACTION, "Cannot place a non-extractor machine on an ore mine.");
                    }
                }
            }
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
            if (Math.max(state.currentTier || 1, state.machineTier || 1) < recipe.requiredMachineTier) {
                return outcomeFail(
                    kind,
                    ERROR_MACHINE_TIER_TOO_LOW,
                    "Recipe '" + normalizedRecipeId + "' requires Tier " + recipe.requiredMachineTier + "."
                );
            }
        }

        if (!hasItems(player, machineDef.buildCost)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources in personal inventory.");
        }

        tryConsumeItems(player, machineDef.buildCost);

        let stalledReason = null;
        if (machineDef.category === "Extractor" && mine) {
            const ore = state.catalog.oresById.get(mine.oreId);
            if (ore && (machineDef.maxOreTier || 1) < ore.requiredDrillTier) {
                stalledReason = ERROR_MACHINE_TIER_TOO_LOW;
            }
        }

        const key = tileKey(x, y);
        const normalizedDir = ((dir % 4) + 4) % 4;
        planet.machines.set(key, {
            x,
            y,
            w,
            h,
            machineId,
            dir: normalizedDir,
            recipeId: normalizedRecipeId,
            inputBuffer: {},
            outputBuffer: {},
            progressMs: 0,
            activeCraftRemainingMs: 0,
            activeCraftRecipeId: null,
            activeCraftConsumedInputs: {},
            stalledReason,
            roundRobinIndex: 0
        });
        setOccupiedTiles(planet, key, x, y, w, h);

        if (machineId === "hub") {
            planet.hubPlaced = true;
            if (planet.id === "home") {
                state.hubPlaced = true;
            }
            world.hubX = x + 1;
            world.hubY = y + 1;
            revealAround(world, x + 1, y + 1, INITIAL_HUB_REVEAL_RADIUS);
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "remove_machine" || kind === "dismantle_machine") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const planet = getPlayerPlanet(state, player) || state;
        const [x, y] = resolveActionCoords(action);
        const machine = getMachineAtTile(planet, x, y);
        if (!machine) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No machine at target tile.");
        }
        if (machine.machineId === "hub") {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Cannot dismantle the Expedition Hub.");
        }

        const anchorKey = tileKey(machine.x, machine.y);
        planet.machines.delete(anchorKey);
        clearOccupiedTiles(planet, machine);

        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (machineDef && machineDef.buildCost) {
            for (const [itemId, amount] of Object.entries(machineDef.buildCost)) {
                addInventory(player, itemId, amount);
            }
        }

        for (const [itemId, amount] of Object.entries(machine.inputBuffer)) {
            addInventory(player, itemId, amount);
        }
        for (const [itemId, amount] of Object.entries(machine.outputBuffer)) {
            addInventory(player, itemId, amount);
        }
        if (machine.activeCraftRemainingMs > 0 && machine.activeCraftConsumedInputs) {
            for (const [itemId, amount] of Object.entries(machine.activeCraftConsumedInputs)) {
                addInventory(player, itemId, amount);
            }
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "set_recipe") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const planet = getPlayerPlanet(state, player) || state;
        const [x, y] = resolveActionCoords(action);
        const recipeId = action.recipeId;
        const machine = getMachineAtTile(planet, x, y);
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
        if (Math.max(state.currentTier || 1, state.machineTier || 1) < recipe.requiredMachineTier) {
            return outcomeFail(
                kind,
                ERROR_MACHINE_TIER_TOO_LOW,
                "Recipe '" + recipeId + "' requires Tier " + recipe.requiredMachineTier + "."
            );
        }

        if (machine.recipeId === recipeId) {
            return outcomeOk(kind, false);
        }

        if (machine.activeCraftRemainingMs > 0 && machine.activeCraftConsumedInputs) {
            for (const [itemId, amount] of Object.entries(machine.activeCraftConsumedInputs)) {
                addInventory(player, itemId, amount);
            }
        }
        for (const [itemId, amount] of Object.entries(machine.inputBuffer)) {
            addInventory(player, itemId, amount);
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

    if (kind === "deposit_machine" || kind === "deposit_storage") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const planet = getPlayerPlanet(state, player) || state;
        const [x, y] = resolveActionCoords(action);
        const itemId = action.itemId;
        const amount = action.amount | 0;

        if (amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Deposit amount must be positive.");
        }
        if (typeof itemId !== "string" || !state.catalog.itemsById.has(itemId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown item '" + itemId + "'.");
        }

        const machine = getMachineAtTile(planet, x, y);
        if (!machine) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No machine at target tile.");
        }

        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || (machineDef.category !== "Processor" && machineDef.category !== "Storage")) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Items can only be deposited into processor or storage machines.");
        }

        const available = getInventoryCount(player, itemId);
        if (available <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No '" + itemId + "' available in personal inventory.");
        }

        if (machineDef.category === "Storage") {
            const capacity = machineDef.storageCapacity || 0;
            const remaining = capacity - getTotalOutputCount(machine);
            if (remaining <= 0) {
                return outcomeFail(kind, ERROR_STORAGE_FULL, "Storage container is full.");
            }
            const moved = Math.min(amount, available, remaining);
            consumeInventory(player, itemId, moved);
            addOutput(machine, itemId, moved);
            state.revision++;
            return outcomeOk(kind, true);
        }

        const moved = Math.min(amount, available);
        consumeInventory(player, itemId, moved);
        addInput(machine, itemId, moved);
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "collect_machine" || kind === "withdraw_storage") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const [x, y] = resolveActionCoords(action);
        const itemId = action.itemId;
        const hasAmount = action.amount !== undefined && action.amount !== null;
        const amount = hasAmount ? (action.amount | 0) : null;

        if (hasAmount && amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Collect amount must be positive.");
        }

        const planet = getPlayerPlanet(state, player) || state;
        const machine = getMachineAtTile(planet, x, y);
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
            addInventory(player, itemId, collected);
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
            addInventory(player, key, collected);
            remainingQuota -= collected;
            anyCollected = true;
        }

        if (!anyCollected) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine output buffer is empty.");
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "craft_manual") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const recipeId = action.recipeId;
        const amount = action.amount !== undefined && action.amount !== null ? (action.amount | 0) : 1;
        if (amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Craft amount must be positive.");
        }
        if (typeof recipeId !== "string" || !state.catalog.manualRecipesById.has(recipeId)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown manual recipe '" + recipeId + "'.");
        }

        const recipe = state.catalog.manualRecipesById.get(recipeId);
        const effectiveTier = Math.max(state.currentTier || 1, state.machineTier || 1);
        if (effectiveTier < (recipe.requiredTier || 1)) {
            return outcomeFail(
                kind,
                ERROR_LOCKED_TIER,
                "Recipe '" + recipe.name + "' requires Tier " + recipe.requiredTier + "."
            );
        }

        if (recipe.requiresWorkbench && !isPlayerNearWorkbench(state, player)) {
            return outcomeFail(
                kind,
                ERROR_WORKBENCH_OUT_OF_RANGE,
                "Move within " + WORKBENCH_RANGE + " tiles of a placed Workbench or Expedition Hub to craft '" + recipe.name + "'."
            );
        }

        const scaledInputs = {};
        for (const [inItem, inAmt] of Object.entries(recipe.inputs || {})) {
            scaledInputs[inItem] = inAmt * amount;
        }
        if (!hasItems(player, scaledInputs)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources in personal inventory.");
        }

        tryConsumeItems(player, scaledInputs);
        for (const [outItem, outAmt] of Object.entries(recipe.outputs || {})) {
            addInventory(player, outItem, outAmt * amount);
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "upgrade_drill") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const drillTiers = (state.catalog.raw.drillTiers || []).slice().sort((a, b) => a.tier - b.tier);
        const maxTier = Math.min(MAX_TIER, drillTiers.length > 0 ? drillTiers[drillTiers.length - 1].tier : state.drillTier);
        if (state.drillTier >= maxTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Drill is already at maximum tier.");
        }

        const nextTier = drillTiers.find((t) => t.tier > state.drillTier && t.tier <= MAX_TIER);
        if (!nextTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Drill is already at maximum tier.");
        }

        if (!hasItems(player, nextTier.cost)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources for drill upgrade.");
        }

        tryConsumeItems(player, nextTier.cost);
        state.drillTier = nextTier.tier;
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "upgrade_machine_tier") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        if (state.machineTier >= MAX_TIER) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine tier is already at maximum.");
        }

        const nextTierNum = Math.min(MAX_TIER, state.machineTier + 1);
        const nextTier = state.catalog.machineTiersByTier.get(nextTierNum);
        if (!nextTier) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Machine tier is already at maximum.");
        }

        if (!hasItems(player, nextTier.cost)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Insufficient resources for machine tier upgrade.");
        }

        tryConsumeItems(player, nextTier.cost);
        state.machineTier = nextTier.tier;
        state.currentTier = Math.min(MAX_TIER, Math.max(state.currentTier || 1, nextTier.tier));
        state.drillTier = Math.min(MAX_TIER, Math.max(state.drillTier || 1, nextTier.tier));
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "deliver_goal") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        if (!state.hubPlaced) {
            return outcomeFail(
                kind,
                ERROR_HUB_NOT_PLACED,
                "Place the Expedition Hub on the map before delivering goal materials."
            );
        }
        if (!isPlayerNearHub(state, player)) {
            return outcomeFail(
                kind,
                ERROR_HUB_OUT_OF_RANGE,
                "Move within " + HUB_INTERACT_RANGE + " tiles of the Expedition Hub to deliver goal materials."
            );
        }

        const itemId = action.itemId;
        const amount = action.amount | 0;
        if (amount <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Delivery amount must be positive.");
        }

        const goalReq = state.goalRequired || {};
        if (typeof itemId !== "string" || !(itemId in goalReq)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Item '" + itemId + "' is not part of the current goal.");
        }

        const required = goalReq[itemId];
        const current = state.goalProgress[itemId] || 0;
        if (current >= required) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Goal requirement for '" + itemId + "' is already satisfied.");
        }

        const available = getInventoryCount(player, itemId);
        if (available <= 0) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No '" + itemId + "' available in personal inventory.");
        }

        const delivered = Math.min(amount, Math.min(available, required - current));
        consumeInventory(player, itemId, delivered);
        state.goalProgress[itemId] = current + delivered;

        let allComplete = true;
        for (const [reqItem, reqAmount] of Object.entries(goalReq)) {
            if ((state.goalProgress[reqItem] || 0) < reqAmount) {
                allComplete = false;
                break;
            }
        }

        if (allComplete) {
            advanceStage(state);
        }

        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "set_scanner") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }

        const rawOreId = action.oreId;
        let nextOreId = null;
        if (rawOreId !== null && rawOreId !== undefined) {
            if (typeof rawOreId !== "string") {
                return outcomeFail(kind, ERROR_INVALID_ACTION, "Invalid oreId for scanner.");
            }
            const trimmed = rawOreId.trim();
            if (trimmed.length > 0) {
                if (!state.catalog.oresById.has(trimmed)) {
                    return outcomeFail(kind, ERROR_INVALID_ACTION, "Unknown ore '" + trimmed + "'.");
                }
                nextOreId = trimmed;
            }
        }

        if (player.scannerOreId === nextOreId) {
            return outcomeOk(kind, false);
        }

        player.scannerOreId = nextOreId;
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "place_tnt") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }
        if (getInventoryCount(player, "tnt") < 1) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "No TNT available in personal inventory.");
        }
        const planet = getPlayerPlanet(state, player) || state;
        const world = planet.world || state.world;
        const [x, y] = resolveActionCoords(action);
        if (!inBounds(world, x, y)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Target tile is out of bounds.");
        }
        if (isTileMountain(world, x, y)) {
            return outcomeFail(kind, ERROR_MOUNTAIN_BLOCKED, "Cannot place TNT directly on a mountain tile.");
        }
        if (getMachineAtTile(planet, x, y) || getMineAt(world, x, y) || isOnHubPad(world, x, y)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Target tile is occupied.");
        }
        if (Array.isArray(planet.tntCharges) && planet.tntCharges.some((c) => c.x === x && c.y === y)) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "TNT is already placed on that tile.");
        }
        consumeInventory(player, "tnt", 1);
        if (!Array.isArray(planet.tntCharges)) {
            planet.tntCharges = [];
        }
        state.nextTntSeq = (state.nextTntSeq || 0) + 1;
        planet.tntCharges.push({
            id: "tnt_" + state.nextTntSeq,
            x,
            y,
            ownerPlayerId: player.playerId
        });
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "detonate_tnt") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }
        const planet = getPlayerPlanet(state, player) || state;
        const world = planet.world || state.world;
        const charges = Array.isArray(planet.tntCharges) ? planet.tntCharges : [];
        const owned = charges.filter((c) => c.ownerPlayerId === player.playerId);
        if (owned.length === 0) {
            return outcomeFail(kind, ERROR_NO_TNT_PLACED, "You have no TNT placed on this planet.");
        }
        planet.tntCharges = charges.filter((c) => c.ownerPlayerId !== player.playerId);
        if (!Array.isArray(planet.explosions)) {
            planet.explosions = [];
        }
        for (const c of owned) {
            clearMountainBox(world, c.x, c.y, 2);
            planet.explosions.push({ x: c.x, y: c.y, tick: state.tickCount });
        }
        state.revision++;
        return outcomeOk(kind, true);
    }

    if (kind === "travel_planet") {
        const player = state.players.get(playerId);
        if (!player) {
            return outcomeFail(kind, ERROR_INVALID_ACTION, "Player not found.");
        }
        const targetId = typeof action.planetId === "string" ? action.planetId.trim() : "";
        if (!targetId || !state.planets || !state.planets.has(targetId)) {
            return outcomeFail(kind, ERROR_INVALID_PLANET, "Unknown planet '" + targetId + "'.");
        }
        if ((player.planetId || "home") === targetId) {
            return outcomeOk(kind, false);
        }
        if (!isPlayerNearRocketPad(state, player)) {
            return outcomeFail(kind, ERROR_ROCKET_NOT_IN_RANGE, "Move within 5.5 tiles of a Rocket Launchpad to travel.");
        }
        const targetPlanet = ensurePlanetLoaded(state, targetId);
        const targetWorld = targetPlanet.world;
        player.planetId = targetId;
        player.x = targetWorld.spawnX + 0.5;
        player.y = targetWorld.spawnY + 0.5;
        revealAround(targetWorld, targetWorld.spawnX, targetWorld.spawnY, VISION_RADIUS);
        state.revision++;
        return outcomeOk(kind, true);
    }

    return outcomeFail(kind, ERROR_INVALID_ACTION, "Unsupported action '" + kind + "'.");
}

function advanceStage(state) {
    const milestones = Array.isArray(state.catalog.milestones) && state.catalog.milestones.length > 0
        ? state.catalog.milestones
        : MILESTONES;

    if (state.currentStageIndex < milestones.length) {
        const completedMilestone = milestones[state.currentStageIndex];
        if (Array.isArray(completedMilestone.unlocks)) {
            for (const uId of completedMilestone.unlocks) {
                if (!state.unlockedIds.includes(uId)) {
                    state.unlockedIds.push(uId);
                }
            }
        }
        const nextTier = Math.min(MAX_TIER, Math.max(state.currentTier || 1, completedMilestone.nextTier || 1));
        state.currentTier = nextTier;
        state.machineTier = Math.min(MAX_TIER, Math.max(state.machineTier || 1, nextTier));
        state.drillTier = Math.min(MAX_TIER, Math.max(state.drillTier || 1, nextTier));

        state.currentStageIndex++;
        if (state.currentStageIndex < milestones.length) {
            const nextMilestone = milestones[state.currentStageIndex];
            state.currentStageId = nextMilestone.id;
            state.goalRequired = Object.assign({}, nextMilestone.required);
        } else {
            const finalGoal = (state.catalog.raw && state.catalog.raw.finalGoal) || FINAL_GOAL;
            state.currentStageId = finalGoal.id || "final_goal";
            state.goalRequired = Object.assign({}, finalGoal.required);
        }
    } else if (state.currentStageId === "final_goal") {
        state.goalCompleted = true;
        state.currentStageIndex++;
        state.endlessWave = 1;
        state.currentStageId = "endless_1";
        state.goalRequired = getEndlessWaveGoal(1);
    } else {
        state.goalCompleted = true;
        state.currentStageIndex++;
        state.endlessWave = (state.endlessWave || 0) + 1;
        state.currentStageId = "endless_" + state.endlessWave;
        state.goalRequired = getEndlessWaveGoal(state.endlessWave);
    }

    const newProgress = {};
    for (const reqItem of Object.keys(state.goalRequired)) {
        newProgress[reqItem] = 0;
    }
    state.goalProgress = newProgress;
}

function tryPushItemToTile(state, planet, fx, fy, itemId) {
    const world = planet.world || state.world;
    if (!inBounds(world, fx, fy)) {
        return false;
    }
    if (isOnHubPad(world, fx, fy)) {
        const hubMachine = getMachineAtTile(planet, fx, fy);
        if (!hubMachine || hubMachine.machineId !== "hub") {
            return false;
        }
        const hubDef = state.catalog.machinesById.get("hub");
        const hubCap = (hubDef && hubDef.storageCapacity) || MAX_HUB_BUFFER;
        if (getTotalOutputCount(hubMachine) >= hubCap) {
            return false;
        }
        addOutput(hubMachine, itemId, 1);
        return true;
    }

    const target = getMachineAtTile(planet, fx, fy);
    if (!target) return false;

    const targetDef = state.catalog.machinesById.get(target.machineId);
    if (!targetDef) return false;

    if (targetDef.category === "Transport") {
        const cap = targetDef.storageCapacity > 0 ? targetDef.storageCapacity : 1;
        if (getTotalOutputCount(target) < cap) {
            addOutput(target, itemId, 1);
            target.progressMs = 0;
            return true;
        }
        return false;
    }

    if (targetDef.category === "Storage") {
        const cap = targetDef.storageCapacity || 0;
        if (getTotalOutputCount(target) < cap) {
            addOutput(target, itemId, 1);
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
                getInputCount(target, itemId) < Math.max(MAX_PROCESSOR_INPUT_PER_ITEM, (recipe.inputs[itemId] || 0) * 2)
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

    const effectiveTier = Math.max(state.currentTier || 1, state.machineTier || 1);
    const machineTierDef = state.catalog.machineTiersByTier.get(effectiveTier);
    const speedMul = machineTierDef ? machineTierDef.speedMultiplier : 1.0;
    let stateChanged = false;

    const activePlanetIds = new Set();
    if (state.players) {
        for (const p of state.players.values()) {
            const pId = p.planetId || "home";
            if (!state.planets || state.planets.has(pId)) {
                activePlanetIds.add(pId);
            }
        }
    }
    if (activePlanetIds.size === 0) {
        activePlanetIds.add("home");
    }

    for (const pId of activePlanetIds) {
        const planet = state.planets ? ensurePlanetLoaded(state, pId) : state;
        if (tickPlanet(state, planet, dtMs, effectiveTier, speedMul)) {
            stateChanged = true;
        }
    }

    if (stateChanged) {
        state.revision++;
    }

    return stateChanged;
}

function tickPlanet(state, planet, dtMs, effectiveTier, speedMul) {
    const world = planet.world || state.world;
    let stateChanged = false;

    if (Array.isArray(planet.explosions) && planet.explosions.length > 0) {
        const before = planet.explosions.length;
        planet.explosions = planet.explosions.filter((e) => state.tickCount - e.tick <= 20);
        if (planet.explosions.length !== before) {
            stateChanged = true;
        }
    }

    const orderedMachines = Array.from(planet.machines.values()).sort((a, b) => {
        if (a.y !== b.y) return a.y - b.y;
        return a.x - b.x;
    });

    // Step 1: Extractors (infinite mines with purity multiplier)
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (!machineDef || machineDef.category !== "Extractor") continue;

        const mine = getMineAt(world, machine.x, machine.y);
        if (!mine) {
            if (machine.stalledReason !== "NO_MINE") {
                machine.stalledReason = "NO_MINE";
                stateChanged = true;
            }
            machine.progressMs = 0;
            continue;
        }

        const oreDef = state.catalog.oresById.get(mine.oreId);
        if (oreDef && (machineDef.maxOreTier || 1) < oreDef.requiredDrillTier) {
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

        const purityMul = mine.purityMul || 1.0;
        machine.progressMs += dtMs * purityMul * speedMul;
        stateChanged = true;

        while (
            machine.progressMs >= machineDef.baseCycleMs &&
            getTotalOutputCount(machine) < MAX_MACHINE_BUFFER_PER_OUTPUT
        ) {
            machine.progressMs -= machineDef.baseCycleMs;
            addOutput(machine, mine.oreId, 1);
        }

        if (getTotalOutputCount(machine) >= MAX_MACHINE_BUFFER_PER_OUTPUT) {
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

        if (effectiveTier < recipe.requiredMachineTier) {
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
            let recipeOutputTotal = 0;
            for (const outAmt of Object.values(recipe.outputs || {})) {
                if (outAmt > 0) recipeOutputTotal += outAmt;
            }
            const curOutTotal = getTotalOutputCount(machine);
            const canFitOutput = curOutTotal === 0 || (curOutTotal + recipeOutputTotal <= MAX_MACHINE_BUFFER_PER_OUTPUT);

            if (canFitOutput && hasAllInputs(machine, recipe.inputs)) {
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
            } else if (!canFitOutput) {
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

    // Step 3a: Output Push (Extractors, Processors & Storage -> Front Port; exclude Transport, Workbench, Hub)
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (
            !machineDef ||
            machineDef.category === "Transport" ||
            machineDef.category === "Workbench" ||
            machineDef.category === "Hub"
        ) {
            continue;
        }

        const candidateItems = Object.keys(machine.outputBuffer)
            .filter((k) => machine.outputBuffer[k] > 0)
            .sort();
        if (candidateItems.length === 0) continue;

        const frontTiles = getMachineFrontTiles(machine);
        let pushed = false;
        for (const [fx, fy] of frontTiles) {
            if (!inBounds(world, fx, fy)) continue;
            for (const itemId of candidateItems) {
                if (tryPushItemToTile(state, planet, fx, fy, itemId)) {
                    removeOutput(machine, itemId, 1);
                    stateChanged = true;
                    pushed = true;
                    break;
                }
            }
            if (pushed) break;
        }
    }

    // Step 3b: Downstream-first relaxation loop for Conveyors, Splitters & Mergers
    const conveyors = [];
    for (const machine of orderedMachines) {
        const machineDef = state.catalog.machinesById.get(machine.machineId);
        if (machineDef && machineDef.category === "Transport") {
            conveyors.push({ machine, def: machineDef });
        }
    }

    for (const entry of conveyors) {
        const { machine, def } = entry;
        if (getTotalOutputCount(machine) === 0) {
            if (machine.progressMs !== 0) {
                machine.progressMs = 0;
                stateChanged = true;
            }
        } else {
            machine.progressMs = Math.min(def.baseCycleMs, machine.progressMs + dtMs * speedMul);
            stateChanged = true;
        }
    }

    if (conveyors.length > 0) {
        let anyMoved = true;
        let pass = 0;
        const maxPasses = conveyors.length;
        while (anyMoved && pass < maxPasses) {
            anyMoved = false;
            pass++;
            for (const entry of conveyors) {
                const { machine, def } = entry;
                if (getTotalOutputCount(machine) === 0) continue;
                if (machine.progressMs < def.baseCycleMs) continue;

                const itemKeys = Object.keys(machine.outputBuffer)
                    .filter((k) => machine.outputBuffer[k] > 0)
                    .sort();
                const itemId = itemKeys.length > 0 ? itemKeys[0] : null;
                if (!itemId) continue;

                if (machine.machineId === "splitter") {
                    const dirs = [machine.dir, (machine.dir + 1) % 4, (machine.dir + 3) % 4];
                    const rr = machine.roundRobinIndex || 0;
                    for (let k = 0; k < 3; k++) {
                        const outIdx = (rr + k) % 3;
                        const delta = getDirectionDelta(dirs[outIdx]);
                        const fx = machine.x + delta[0];
                        const fy = machine.y + delta[1];
                        if (tryPushItemToTile(state, planet, fx, fy, itemId)) {
                            removeOutput(machine, itemId, 1);
                            machine.progressMs = 0;
                            machine.roundRobinIndex = (outIdx + 1) % 3;
                            anyMoved = true;
                            stateChanged = true;
                            break;
                        }
                    }
                } else {
                    const delta = getDirectionDelta(machine.dir);
                    const fx = machine.x + delta[0];
                    const fy = machine.y + delta[1];

                    if (tryPushItemToTile(state, planet, fx, fy, itemId)) {
                        removeOutput(machine, itemId, 1);
                        machine.progressMs = 0;
                        anyMoved = true;
                        stateChanged = true;
                    }
                }
            }
        }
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
        mapSizeId: state.world ? state.world.mapSizeId : "small",
        mapWidth: state.world ? state.world.width : 200,
        mapHeight: state.world ? state.world.height : 200,
        players: orderedPlayers.map((p) => ({
            seat: p.seat,
            playerId: p.playerId,
            name: p.name,
            connected: p.connected
        }))
    };
}

export function buildGameStatePayload(roomCode, phase, state, includeExplored = true, targetPlanetId = "home") {
    const planet = state.planets && state.planets.has(targetPlanetId)
        ? ensurePlanetLoaded(state, targetPlanetId)
        : { id: "home", name: "Terra Prime", world: state.world, machines: state.machines, hubPlaced: state.hubPlaced, tntCharges: [], explosions: [] };
    const world = planet.world;
    const totalTiles = world.width * world.height;
    const exploredRleB64 = includeExplored
        ? encodeExploredRleB64(world.exploredBitset, totalTiles)
        : null;
    const mountainRleB64 = world.mountainBitset
        ? encodeExploredRleB64(world.mountainBitset, totalTiles)
        : null;

    const mines = world.mines.map((m) => ({
        id: m.id,
        x: m.x,
        y: m.y,
        oreId: m.oreId,
        purity: m.purity,
        purityMul: m.purityMul,
        infinite: true
    }));

    const orderedMachines = Array.from(planet.machines.values()).sort((a, b) => {
        if (a.y !== b.y) return a.y - b.y;
        return a.x - b.x;
    });
    const machines = orderedMachines.map((m) => ({
        x: m.x,
        y: m.y,
        w: m.w || 1,
        h: m.h || 1,
        machineId: m.machineId,
        dir: m.dir,
        recipeId: m.recipeId,
        inputBuffer: Object.assign({}, m.inputBuffer),
        outputBuffer: Object.assign({}, m.outputBuffer),
        progressMs: m.progressMs,
        activeCraftRemainingMs: m.activeCraftRemainingMs,
        stalledReason: m.stalledReason,
        roundRobinIndex: m.roundRobinIndex || 0
    }));

    const orderedPlayers = Array.from(state.players.values()).sort((a, b) => a.seat - b.seat);
    const players = orderedPlayers.map((p) => ({
        seat: p.seat,
        playerId: p.playerId,
        name: p.name,
        connected: p.connected,
        x: p.x,
        y: p.y,
        inventory: Object.assign({}, p.inventory || {}),
        scannerOreId: typeof p.scannerOreId === "string" && p.scannerOreId.length > 0 ? p.scannerOreId : null,
        planetId: p.planetId || "home"
    }));

    const hubPlaced = Boolean(planet.hubPlaced);
    const planets = state.planets
        ? Array.from(state.planets.values()).map((pl) => ({
            id: pl.id,
            name: pl.name,
            width: pl.width,
            height: pl.height,
            isHome: Boolean(pl.isHome),
            visited: Boolean(pl.visited),
            playerCount: orderedPlayers.filter((op) => (op.planetId || "home") === pl.id).length
        }))
        : [{ id: "home", name: "Terra Prime", width: world.width, height: world.height, isHome: true, visited: true, playerCount: orderedPlayers.length }];

    return {
        type: "game_state",
        roomCode,
        phase,
        seed: world.seed,
        rev: state.revision,
        tick: state.tickCount,
        planetId: planet.id,
        planetName: planet.name,
        mapSizeId: world.mapSizeId,
        mapWidth: world.width,
        mapHeight: world.height,
        spawnX: world.spawnX,
        spawnY: world.spawnY,
        hubPlaced,
        hubX: hubPlaced && world.hubX !== null && world.hubX !== undefined ? world.hubX : null,
        hubY: hubPlaced && world.hubY !== null && world.hubY !== undefined ? world.hubY : null,
        exploredRev: world.exploredRev || 0,
        exploredRleB64,
        mountainRev: world.mountainRev || 0,
        mountainRleB64,
        mines,
        machines,
        tntCharges: Array.isArray(planet.tntCharges) ? planet.tntCharges.map((t) => Object.assign({}, t)) : [],
        explosions: Array.isArray(planet.explosions) ? planet.explosions.map((e) => Object.assign({}, e)) : [],
        planets,
        players,
        drillTier: state.drillTier,
        machineTier: state.machineTier,
        currentTier: state.currentTier,
        currentStageIndex: state.currentStageIndex,
        currentStageId: state.currentStageId,
        endlessWave: state.endlessWave,
        unlockedIds: Array.isArray(state.unlockedIds) ? state.unlockedIds.slice() : [],
        goalProgress: Object.assign({}, state.goalProgress),
        goalRequired: Object.assign({}, state.goalRequired),
        goalCompleted: Boolean(state.goalCompleted)
    };
}
