// Robotic Greenthumb – Symmetrical Island Map Generation, Elevation, Resources, Territory & Fog of War
// Pure ES Module (zero DOM dependencies, works in browser & Node.js)

import {
  MAP_SIZES,
  ELEVATION,
  RESOURCE_NODES,
  OIL_POOL_CAPACITY,
  TEAM_SLOTS,
  BUILDINGS,
  POWDER_DURATION_SEC,
  getRotatedFootprint,
  getBuildingDoorTile
} from './constants.js';

const NODE_DEFAULTS = {
  [RESOURCE_NODES.NONE]:    { max: 0,                 respawnSec: 0 },
  [RESOURCE_NODES.TREE]:    { max: 3.0,               respawnSec: 28 },
  [RESOURCE_NODES.GRANITE]: { max: 8.0,               respawnSec: 45 },
  [RESOURCE_NODES.IRON]:    { max: 8.0,               respawnSec: 45 },
  [RESOURCE_NODES.QUARTZ]:  { max: 8.0,               respawnSec: 45 },
  [RESOURCE_NODES.OIL]:     { max: OIL_POOL_CAPACITY, respawnSec: 0 }, // Finite 15-barrel pools; NEVER respawn
  [RESOURCE_NODES.CROP]:    { max: 2.0,               respawnSec: 18 }
};

const CARDINAL_DIRS = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1]
];

/**
 * Deterministic Mulberry32 PRNG accepting numeric or string seeds.
 * Returns a callable function `rng()` in [0, 1) with helper methods attached.
 */
export function createSeededRng(seed = 12345) {
  let s = 0;
  if (typeof seed === 'string') {
    for (let i = 0; i < seed.length; i++) {
      s = ((s << 5) - s + seed.charCodeAt(i)) | 0;
    }
  } else {
    s = (Number(seed) || 12345) | 0;
  }
  if (s === 0) s = 0x6d2b79f5;

  function rng() {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  rng.range = (min, max) => min + rng() * (max - min);
  rng.int = (min, max) => Math.floor(min + rng() * (max - min + 1));
  rng.pick = (arr) => arr[Math.floor(rng() * arr.length)];
  return rng;
}

function createTile(x, y, elevation = ELEVATION.WATER) {
  return {
    x,
    y,
    elevation,
    isSlope: false,
    node: RESOURCE_NODES.NONE,
    nodeAmount: 0,
    nodeMax: 0,
    nodeRespawnTimer: 0,
    cropFarmId: null,
    roadOwner: null,
    roadTeam: null,
    buildingId: null,
    powderTimer: 0,
    powderColor: null,
    territoryTeam: 0,
    territorySeat: -1
  };
}

/**
 * Simple deterministic 2D smooth value noise for natural island contours & elevation.
 */
function createValueNoise2D(rng, gridSize = 32) {
  const table = new Float32Array(gridSize * gridSize);
  for (let i = 0; i < table.length; i++) {
    table[i] = rng();
  }

  const sampleGrid = (gx, gy) => {
    const ix = ((gx % gridSize) + gridSize) % gridSize;
    const iy = ((gy % gridSize) + gridSize) % gridSize;
    return table[iy * gridSize + ix];
  };

  const smoothstep = (t) => t * t * (3 - 2 * t);

  return function noise(x, y) {
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const fx = smoothstep(x - x0);
    const fy = smoothstep(y - y0);

    const v00 = sampleGrid(x0, y0);
    const v10 = sampleGrid(x0 + 1, y0);
    const v01 = sampleGrid(x0, y0 + 1);
    const v11 = sampleGrid(x0 + 1, y0 + 1);

    const a = v00 + (v10 - v00) * fx;
    const b = v01 + (v11 - v01) * fx;
    return a + (b - a) * fy;
  };
}

export class GameMap {
  constructor({ width, height, sizeId = 'medium', mode = '1v1', seed = 12345, spawns = [], tiles = null }) {
    this.width = width;
    this.height = height;
    this.sizeId = sizeId;
    this.mode = mode;
    this.seed = seed;
    this.spawns = spawns;

    const total = width * height;
    if (tiles && tiles.length === total) {
      this.tiles = tiles;
    } else {
      this.tiles = new Array(total);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          this.tiles[y * width + x] = createTile(x, y, ELEVATION.WATER);
        }
      }
    }

    // Per-team explored Fog of War memory (0 = hidden, 1 = explored)
    this.exploredByTeam = {
      1: new Uint8Array(total),
      2: new Uint8Array(total)
    };
  }

  inBounds(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height;
  }

  getTile(x, y) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    if (!this.inBounds(ix, iy)) return null;
    return this.tiles[iy * this.width + ix];
  }

  isLand(x, y) {
    const tile = this.getTile(x, y);
    return tile !== null && tile.elevation !== ELEVATION.WATER;
  }

  isWalkableForRoad(x, y) {
    const tile = this.getTile(x, y);
    if (!tile) return false;
    if (tile.elevation === ELEVATION.WATER) return false;
    if (tile.buildingId !== null) return false;
    if (tile.node !== RESOURCE_NODES.NONE && tile.node !== RESOURCE_NODES.CROP) return false;
    return true;
  }

  /**
   * Checks whether a building of size (w x h) can be placed with top-left at (x, y).
   * Requires: in bounds, all land, flat non-slope tiles of identical elevation,
   * no existing building, no powder zone, no road blocking, no solid resource nodes,
   * and (unless `isBase`) inside own or ally territory (`territoryTeam === team`).
   */
  canPlaceBuilding(x, y, w, h, seat, team, isBase = false) {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    let baseElevation = null;

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const tx = ix + dx;
        const ty = iy + dy;
        const tile = this.getTile(tx, ty);
        if (!tile) return false;
        if (tile.elevation === ELEVATION.WATER) return false;
        if (tile.isSlope) return false;

        if (baseElevation === null) {
          baseElevation = tile.elevation;
        } else if (tile.elevation !== baseElevation) {
          return false;
        }

        if (tile.buildingId !== null) return false;
        if (tile.powderTimer > 0) return false;
        if (tile.roadOwner !== null || tile.roadTeam !== null) return false;
        if (tile.node !== RESOURCE_NODES.NONE && tile.node !== RESOURCE_NODES.CROP) return false;

        if (!isBase && tile.territoryTeam !== team) {
          return false;
        }
      }
    }

    return true;
  }

  /**
   * Marks `isSlope = true` on every land tile where an adjacent cardinal land tile
   * differs by exactly 1 elevation level.
   */
  recomputeSlopes() {
    const { width, height, tiles } = this;
    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const tile = tiles[rowOffset + x];
        if (tile.elevation === ELEVATION.WATER) {
          tile.isSlope = false;
          continue;
        }
        let slope = false;
        for (let d = 0; d < CARDINAL_DIRS.length; d++) {
          const nx = x + CARDINAL_DIRS[d][0];
          const ny = y + CARDINAL_DIRS[d][1];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const neighbor = tiles[ny * width + nx];
          if (neighbor.elevation !== ELEVATION.WATER && Math.abs(neighbor.elevation - tile.elevation) === 1) {
            slope = true;
            break;
          }
        }
        tile.isSlope = slope;
      }
    }
  }

  /**
   * Recomputes `territoryTeam` (0 | 1 | 2) and `territorySeat` (-1 | 0..3) per land tile
   * from the nearest active building within its `territoryRadius`.
   */
  recomputeTerritory(buildings = []) {
    const { width, height, tiles } = this;
    const total = width * height;
    const bestDistSq = new Float32Array(total);
    bestDistSq.fill(Infinity);

    for (let i = 0; i < total; i++) {
      tiles[i].territoryTeam = 0;
      tiles[i].territorySeat = -1;
    }

    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (!b) continue;
      if (b.destroyed || (typeof b.hp === 'number' && b.hp <= 0)) continue;
      if (b.type !== 'base' && (b.constructed === false || b.completed === false)) continue;

      const def = BUILDINGS[b.type];
      const radius = b.territoryRadius ?? def?.territoryRadius ?? 6;
      if (radius <= 0) continue;

      const { w, h } = def
        ? getRotatedFootprint(def, b.rot || 0)
        : { w: b.w || 3, h: b.h || 3 };

      const cx = b.x + w * 0.5;
      const cy = b.y + h * 0.5;
      const rSq = radius * radius;

      const minX = Math.max(0, Math.floor(cx - radius));
      const maxX = Math.min(width - 1, Math.ceil(cx + radius));
      const minY = Math.max(0, Math.floor(cy - radius));
      const maxY = Math.min(height - 1, Math.ceil(cy + radius));

      for (let ty = minY; ty <= maxY; ty++) {
        const dy = (ty + 0.5) - cy;
        const dySq = dy * dy;
        const rowOffset = ty * width;
        for (let tx = minX; tx <= maxX; tx++) {
          const dx = (tx + 0.5) - cx;
          const dSq = dx * dx + dySq;
          if (dSq > rSq) continue;

          const idx = rowOffset + tx;
          const tile = tiles[idx];
          if (tile.elevation === ELEVATION.WATER) continue;

          if (dSq < bestDistSq[idx]) {
            bestDistSq[idx] = dSq;
            tile.territoryTeam = b.team;
            tile.territorySeat = b.seat;
          }
        }
      }
    }
  }

  /**
   * Computes Fog of War for `team` (1 or 2), sharing vision across all teammates.
   * Returns Uint8Array(width * height): 0 = hidden, 1 = explored, 2 = currently visible.
   */
  computeFogOfWar(buildings = [], robots = [], team = 1) {
    const { width, height } = this;
    const total = width * height;
    const explored = this.exploredByTeam[team] || (this.exploredByTeam[team] = new Uint8Array(total));
    const fog = new Uint8Array(total);

    // Seed with previously explored tiles
    for (let i = 0; i < total; i++) {
      if (explored[i]) fog[i] = 1;
    }

    const revealCircle = (cx, cy, radius) => {
      const rSq = radius * radius;
      const minX = Math.max(0, Math.floor(cx - radius));
      const maxX = Math.min(width - 1, Math.ceil(cx + radius));
      const minY = Math.max(0, Math.floor(cy - radius));
      const maxY = Math.min(height - 1, Math.ceil(cy + radius));

      for (let ty = minY; ty <= maxY; ty++) {
        const dy = (ty + 0.5) - cy;
        const dySq = dy * dy;
        const rowOffset = ty * width;
        for (let tx = minX; tx <= maxX; tx++) {
          const dx = (tx + 0.5) - cx;
          if (dx * dx + dySq <= rSq) {
            const idx = rowOffset + tx;
            fog[idx] = 2;
            explored[idx] = 1;
          }
        }
      }
    };

    // Team & ally buildings
    for (let i = 0; i < buildings.length; i++) {
      const b = buildings[i];
      if (!b || b.team !== team) continue;
      if (b.destroyed || (typeof b.hp === 'number' && b.hp <= 0)) continue;

      const def = BUILDINGS[b.type];
      const radius = b.visionRadius ?? def?.visionRadius ?? 8;
      const { w, h } = def
        ? getRotatedFootprint(def, b.rot || 0)
        : { w: b.w || 3, h: b.h || 3 };

      revealCircle(b.x + w * 0.5, b.y + h * 0.5, radius);
    }

    // Team & ally robots
    for (let i = 0; i < robots.length; i++) {
      const r = robots[i];
      if (!r || r.team !== team) continue;
      if (r.dead || (typeof r.hp === 'number' && r.hp <= 0)) continue;

      const radius = r.visionRadius ?? (r.type === 'battle' ? 6 : 5);
      revealCircle(r.x + 0.5, r.y + 0.5, radius);
    }

    return fog;
  }

  /**
   * Dynamically plants up to 8 CROP tiles in a 3-tile ring around a completed Farm
   * on empty flat land, avoiding the building's door tile.
   */
  plantFarmCrops(farmBuilding) {
    if (!farmBuilding) return 0;

    const def = BUILDINGS[farmBuilding.type] || BUILDINGS.farm;
    const { w, h } = getRotatedFootprint(def, farmBuilding.rot || 0);
    const bx = farmBuilding.x;
    const by = farmBuilding.y;
    const cx = bx + w * 0.5;
    const cy = by + h * 0.5;
    const door = getBuildingDoorTile(farmBuilding);

    const maxCrops = 8;
    const ring = 3;
    let existingCount = 0;
    const candidates = [];

    const minX = Math.max(0, bx - ring);
    const maxX = Math.min(this.width - 1, bx + w - 1 + ring);
    const minY = Math.max(0, by - ring);
    const maxY = Math.min(this.height - 1, by + h - 1 + ring);

    for (let ty = minY; ty <= maxY; ty++) {
      for (let tx = minX; tx <= maxX; tx++) {
        // Skip footprint itself
        if (tx >= bx && tx < bx + w && ty >= by && ty < by + h) continue;

        const tile = this.tiles[ty * this.width + tx];
        if (tile.node === RESOURCE_NODES.CROP && tile.cropFarmId === farmBuilding.id) {
          existingCount++;
          continue;
        }

        // Skip door tile so farm entrance stays clear for roads
        if (door && tx === door.x && ty === door.y) continue;

        if (tile.elevation === ELEVATION.WATER) continue;
        if (tile.isSlope) continue;
        if (tile.buildingId !== null) continue;
        if (tile.roadOwner !== null || tile.roadTeam !== null) continue;
        if (tile.node !== RESOURCE_NODES.NONE) continue;
        if (tile.powderTimer > 0) continue;

        const dx = (tx + 0.5) - cx;
        const dy = (ty + 0.5) - cy;
        const distSq = dx * dx + dy * dy;
        candidates.push({ tile, distSq });
      }
    }

    const needed = maxCrops - existingCount;
    if (needed <= 0 || candidates.length === 0) return 0;

    // Prefer closest ring tiles first with a deterministic tie-break
    candidates.sort((a, b) => {
      if (Math.abs(a.distSq - b.distSq) > 0.001) return a.distSq - b.distSq;
      return (a.tile.y - b.tile.y) || (a.tile.x - b.tile.x);
    });

    let planted = 0;
    for (let i = 0; i < candidates.length && planted < needed; i++) {
      const tile = candidates[i].tile;
      tile.node = RESOURCE_NODES.CROP;
      tile.nodeAmount = NODE_DEFAULTS[RESOURCE_NODES.CROP].max;
      tile.nodeMax = NODE_DEFAULTS[RESOURCE_NODES.CROP].max;
      tile.nodeRespawnTimer = 0;
      tile.cropFarmId = farmBuilding.id;
      planted++;
    }

    return planted;
  }

  /**
   * Clears all crops owned by a given Farm (e.g. when the Farm is destroyed or deconstructed).
   */
  clearFarmCrops(farmId) {
    if (farmId == null) return;
    for (let i = 0; i < this.tiles.length; i++) {
      const tile = this.tiles[i];
      if (tile.node === RESOURCE_NODES.CROP && tile.cropFarmId === farmId) {
        tile.node = RESOURCE_NODES.NONE;
        tile.nodeAmount = 0;
        tile.nodeMax = 0;
        tile.nodeRespawnTimer = 0;
        tile.cropFarmId = null;
      }
    }
  }

  /**
   * Places a road on (x, y). If the tile had a CROP belonging to a Farm, clears the crop
   * and immediately triggers `plantFarmCrops` for that Farm so it replants elsewhere.
   */
  onRoadBuilt(x, y, seat, team, buildings = []) {
    if (!this.isWalkableForRoad(x, y)) return false;
    const tile = this.getTile(x, y);
    if (!tile) return false;

    let displacedFarmId = null;
    if (tile.node === RESOURCE_NODES.CROP) {
      displacedFarmId = tile.cropFarmId;
      tile.node = RESOURCE_NODES.NONE;
      tile.nodeAmount = 0;
      tile.nodeMax = 0;
      tile.nodeRespawnTimer = 0;
      tile.cropFarmId = null;
    }

    tile.roadOwner = seat;
    tile.roadTeam = team;

    if (displacedFarmId != null && Array.isArray(buildings)) {
      const farm = buildings.find(
        (b) => b && b.id === displacedFarmId && !b.destroyed && (b.hp === undefined || b.hp > 0)
      );
      if (farm) {
        this.plantFarmCrops(farm);
      }
    }

    return true;
  }

  /**
   * Deducts a decimal amount from a resource node and shrinks `nodeAmount`.
   * When depleted, sets `nodeRespawnTimer` for Tree/Granite/Iron/Quartz/Crop.
   * Oil pools are strictly finite (15 barrels) and NEVER respawn once depleted.
   */
  harvestNode(x, y, amount) {
    const tile = this.getTile(x, y);
    if (!tile || tile.node === RESOURCE_NODES.NONE || tile.nodeAmount <= 0) return 0;

    const req = Math.max(0, Number(amount) || 0);
    if (req <= 0) return 0;

    const taken = Math.round(Math.min(tile.nodeAmount, req) * 100) / 100;
    tile.nodeAmount = Math.max(0, Math.round((tile.nodeAmount - taken) * 100) / 100);

    if (tile.nodeAmount <= 0) {
      tile.nodeAmount = 0;
      if (tile.node === RESOURCE_NODES.OIL) {
        // Oil is finite and NEVER respawns
        tile.nodeRespawnTimer = 0;
      } else {
        const spec = NODE_DEFAULTS[tile.node];
        tile.nodeRespawnTimer = spec ? spec.respawnSec : 0;
      }
    }

    return taken;
  }

  /**
   * Applies a colored no-build powder zone (e.g. from Instadestroy) over a footprint.
   */
  applyPowderZone(x, y, w, h, color, duration = POWDER_DURATION_SEC) {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const tile = this.getTile(x + dx, y + dy);
        if (tile && tile.elevation !== ELEVATION.WATER) {
          tile.powderTimer = duration;
          tile.powderColor = color;
        }
      }
    }
  }

  /**
   * Ticks down powder timers, regrows Trees, and respawns Granite/Iron/Quartz/Crops.
   * Oil pools never respawn.
   */
  stepNodesAndPowder(dt) {
    const step = Math.max(0, Number(dt) || 0);
    if (step <= 0) return;

    const tiles = this.tiles;
    for (let i = 0; i < tiles.length; i++) {
      const tile = tiles[i];

      if (tile.powderTimer > 0) {
        tile.powderTimer = Math.max(0, tile.powderTimer - step);
        if (tile.powderTimer <= 0) {
          tile.powderTimer = 0;
          tile.powderColor = null;
        }
      }

      if (tile.nodeRespawnTimer > 0) {
        if (tile.node === RESOURCE_NODES.OIL) {
          tile.nodeRespawnTimer = 0;
          continue;
        }
        // Do not regrow under buildings or roads
        if (tile.buildingId !== null || tile.roadOwner !== null) {
          tile.nodeRespawnTimer = 0;
          if (tile.nodeAmount <= 0) {
            tile.node = RESOURCE_NODES.NONE;
            tile.nodeMax = 0;
            tile.cropFarmId = null;
          }
          continue;
        }

        tile.nodeRespawnTimer -= step;
        if (tile.nodeRespawnTimer <= 0) {
          tile.nodeRespawnTimer = 0;
          const spec = NODE_DEFAULTS[tile.node];
          tile.nodeAmount = tile.nodeMax > 0 ? tile.nodeMax : (spec ? spec.max : 0);
        }
      }
    }
  }

  /**
   * Serializes full map state for exact Save/Load round-trip.
   */
  serialize() {
    return {
      width: this.width,
      height: this.height,
      sizeId: this.sizeId,
      mode: this.mode,
      seed: this.seed,
      spawns: this.spawns.map((s) => ({ seat: s.seat, team: s.team, x: s.x, y: s.y })),
      tiles: this.tiles.map((t) => ({
        e: t.elevation,
        sl: t.isSlope ? 1 : 0,
        n: t.node,
        na: t.nodeAmount,
        nm: t.nodeMax,
        nr: t.nodeRespawnTimer,
        cf: t.cropFarmId,
        ro: t.roadOwner,
        rt: t.roadTeam,
        b: t.buildingId,
        pt: t.powderTimer,
        pc: t.powderColor,
        tt: t.territoryTeam,
        ts: t.territorySeat
      })),
      exploredByTeam: {
        1: Array.from(this.exploredByTeam[1]),
        2: Array.from(this.exploredByTeam[2])
      }
    };
  }

  /**
   * Reconstructs a GameMap instance from serialized data.
   */
  static deserialize(data) {
    const { width, height, sizeId, mode, seed, spawns } = data;
    const tiles = new Array(width * height);

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width;
      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x;
        const src = data.tiles[idx];
        tiles[idx] = {
          x,
          y,
          elevation: src.e,
          isSlope: Boolean(src.sl),
          node: src.n,
          nodeAmount: src.na,
          nodeMax: src.nm,
          nodeRespawnTimer: src.nr,
          cropFarmId: src.cf ?? null,
          roadOwner: src.ro ?? null,
          roadTeam: src.rt ?? null,
          buildingId: src.b ?? null,
          powderTimer: src.pt || 0,
          powderColor: src.pc ?? null,
          territoryTeam: src.tt || 0,
          territorySeat: src.ts ?? -1
        };
      }
    }

    const map = new GameMap({
      width,
      height,
      sizeId,
      mode,
      seed,
      spawns: (spawns || []).map((s) => ({ seat: s.seat, team: s.team, x: s.x, y: s.y })),
      tiles
    });

    if (data.exploredByTeam) {
      if (data.exploredByTeam[1]) map.exploredByTeam[1] = Uint8Array.from(data.exploredByTeam[1]);
      if (data.exploredByTeam[2]) map.exploredByTeam[2] = Uint8Array.from(data.exploredByTeam[2]);
    }

    return map;
  }
}

function placeNodeOnTile(tile, nodeType) {
  const spec = NODE_DEFAULTS[nodeType] || NODE_DEFAULTS[RESOURCE_NODES.NONE];
  tile.node = nodeType;
  tile.nodeAmount = spec.max;
  tile.nodeMax = spec.max;
  tile.nodeRespawnTimer = 0;
  tile.cropFarmId = null;
}

/**
 * Ensures no two adjacent cardinal land tiles differ by more than 1 elevation level
 * (so LOW never jumps directly to HIGH without a MID step between them).
 */
function smoothCliffs(map) {
  const { width, height, tiles } = map;
  let changed = true;
  let passes = 0;
  while (changed && passes < 8) {
    changed = false;
    passes++;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const tile = tiles[y * width + x];
        if (tile.elevation !== ELEVATION.HIGH) continue;
        for (let d = 0; d < CARDINAL_DIRS.length; d++) {
          const nx = x + CARDINAL_DIRS[d][0];
          const ny = y + CARDINAL_DIRS[d][1];
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const neighbor = tiles[ny * width + nx];
          if (neighbor.elevation === ELEVATION.LOW) {
            neighbor.elevation = ELEVATION.MID;
            changed = true;
          }
        }
      }
    }
  }
}

/**
 * Generates a balanced, symmetrical circular island map with elevation tiers,
 * auto-detected slopes, flat MID spawn plateaus, guaranteed starter resources,
 * and contested mid-island expansion nodes.
 */
export function generateIslandMap({ sizeId = 'medium', mode = '1v1', seed = 12345 } = {}) {
  const sizeSpec = MAP_SIZES[sizeId] || MAP_SIZES.medium;
  const resolvedMode = mode === '2v2' ? '2v2' : '1v1';
  const { width, height, radius } = sizeSpec;
  const rng = createSeededRng(seed);

  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;

  const coastNoise = createValueNoise2D(rng, 24);
  const elevNoise = createValueNoise2D(rng, 24);
  const detailNoise = createValueNoise2D(rng, 32);

  // Symmetry coordinate folding so terrain is 100% fair for all players
  const foldCoords = (x, y) => {
    const dx = x - cx;
    const dy = y - cy;
    if (resolvedMode === '2v2') {
      // 4-fold reflectional symmetry across X and Y
      return { fx: Math.abs(dx), fy: Math.abs(dy) };
    }
    // 1v1: 180-degree rotational symmetry
    if (dx < 0 || (dx === 0 && dy < 0)) {
      return { fx: -dx, fy: -dy };
    }
    return { fx: dx, fy: dy };
  };

  // 1. Compute symmetrical spawn positions (top-left of 4x4 Main Base)
  const slots = TEAM_SLOTS[resolvedMode];
  const spawnDist = radius * (resolvedMode === '2v2' ? 0.58 : 0.62);
  const spawns = [];

  if (resolvedMode === '1v1') {
    const angles = [Math.PI, 0]; // West (Team 1) vs East (Team 2)
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const bx = Math.round(cx + Math.cos(angles[i]) * spawnDist - 2);
      const by = Math.round(cy + Math.sin(angles[i]) * spawnDist - 2);
      spawns.push({ seat: slot.seat, team: slot.team, x: bx, y: by });
    }
  } else {
    // 2v2: Team 1 on West (NW & SW), Team 2 on East (NE & SE) – teammates cleanly paired!
    const angles = [
      -3 * Math.PI / 4, // Seat 0 (Team 1, NW)
       3 * Math.PI / 4, // Seat 1 (Team 1, SW)
      -1 * Math.PI / 4, // Seat 2 (Team 2, NE)
       1 * Math.PI / 4  // Seat 3 (Team 2, SE)
    ];
    for (let i = 0; i < slots.length; i++) {
      const slot = slots[i];
      const bx = Math.round(cx + Math.cos(angles[i]) * spawnDist - 2);
      const by = Math.round(cy + Math.sin(angles[i]) * spawnDist - 2);
      spawns.push({ seat: slot.seat, team: slot.team, x: bx, y: by });
    }
  }

  const map = new GameMap({
    width,
    height,
    sizeId: sizeSpec.id,
    mode: resolvedMode,
    seed,
    spawns
  });

  // 2. Sculpt circular island terrain with LOW, MID, and HIGH elevation tiers
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tile = map.tiles[y * width + x];
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      const { fx, fy } = foldCoords(x, y);
      const cNoise = coastNoise(fx * 0.12 + 4.1, fy * 0.12 + 7.3);
      const localRadius = radius * (0.91 + cNoise * 0.14);

      if (dist > localRadius) {
        tile.elevation = ELEVATION.WATER;
        continue;
      }

      const normDist = dist / localRadius;
      const eVal =
        elevNoise(fx * 0.085 + 2.5, fy * 0.085 + 9.1) * 0.72 +
        detailNoise(fx * 0.18 + 11.2, fy * 0.18 + 3.7) * 0.28;

      if (normDist > 0.84 || (normDist > 0.74 && eVal < 0.42)) {
        tile.elevation = ELEVATION.LOW;
      } else if (normDist < 0.48 && eVal > 0.56) {
        tile.elevation = ELEVATION.HIGH;
      } else if (normDist < 0.68 && eVal > 0.72) {
        tile.elevation = ELEVATION.HIGH;
      } else {
        tile.elevation = ELEVATION.MID;
      }
    }
  }

  // 3. Flatten generous MID (0) plateaus around every spawn so bases & starter factories fit cleanly
  for (let i = 0; i < spawns.length; i++) {
    const sp = spawns[i];
    const scx = sp.x + 1.5;
    const scy = sp.y + 1.5;
    const flatR = 7.5;
    const coastR = 9.0;

    for (let y = Math.max(1, Math.floor(scy - coastR)); y <= Math.min(height - 2, Math.ceil(scy + coastR)); y++) {
      for (let x = Math.max(1, Math.floor(scx - coastR)); x <= Math.min(width - 2, Math.ceil(scx + coastR)); x++) {
        const d = Math.hypot(x - scx, y - scy);
        const tile = map.tiles[y * width + x];
        if (d <= flatR) {
          tile.elevation = ELEVATION.MID;
        } else if (d <= coastR && tile.elevation === ELEVATION.WATER) {
          tile.elevation = ELEVATION.LOW;
        }
      }
    }
  }

  // 4. Smooth any 2-step cliffs and compute slopes
  smoothCliffs(map);
  map.recomputeSlopes();

  // Helper: check if a tile is too close to any spawn's 4x4 base + door clearing
  const isInsideBaseClearing = (tx, ty) => {
    for (let i = 0; i < spawns.length; i++) {
      const sp = spawns[i];
      if (tx >= sp.x - 2 && tx <= sp.x + 5 && ty >= sp.y - 2 && ty <= sp.y + 5) {
        return true;
      }
    }
    return false;
  };

  // Helper: place a cluster of `count` tiles of `nodeType` near (anchorX, anchorY)
  const placeClusterNear = (anchorX, anchorY, nodeType, count, allowSlope = false) => {
    const placed = [];
    const maxSearchR = 5;
    const candidates = [];

    for (let dy = -maxSearchR; dy <= maxSearchR; dy++) {
      for (let dx = -maxSearchR; dx <= maxSearchR; dx++) {
        const tx = Math.round(anchorX + dx);
        const ty = Math.round(anchorY + dy);
        const tile = map.getTile(tx, ty);
        if (!tile || tile.elevation === ELEVATION.WATER) continue;
        if (!allowSlope && tile.isSlope) continue;
        if (tile.node !== RESOURCE_NODES.NONE) continue;
        if (isInsideBaseClearing(tx, ty)) continue;
        candidates.push({ tile, distSq: dx * dx + dy * dy });
      }
    }

    candidates.sort((a, b) => a.distSq - b.distSq);
    for (let i = 0; i < candidates.length && placed.length < count; i++) {
      const tile = candidates[i].tile;
      placeNodeOnTile(tile, nodeType);
      placed.push(tile);
    }
    return placed.length;
  };

  // 5. Place guaranteed symmetrical starter resources near each spawn
  //    Each spawn gets: Trees, Granite, Iron, Quartz, and a finite 15-barrel Oil Pool!
  for (let i = 0; i < spawns.length; i++) {
    const sp = spawns[i];
    const scx = sp.x + 1.5;
    const scy = sp.y + 1.5;

    // Direction vector pointing from spawn toward island center
    const toCenterAngle = Math.atan2(cy - scy, cx - scx);
    // For 2v2 reflection symmetry, flip perpendicular sign on mirrored quadrants
    const perpSign = (resolvedMode === '2v2' && (i === 1 || i === 2)) ? -1 : 1;

    const placeRelative = (angleOffset, dist, nodeType, count) => {
      const a = toCenterAngle + angleOffset * perpSign;
      const ax = scx + Math.cos(a) * dist;
      const ay = scy + Math.sin(a) * dist;
      placeClusterNear(ax, ay, nodeType, count, false);
    };

    placeRelative(-0.85, 6.8, RESOURCE_NODES.TREE, 6);
    placeRelative( 0.85, 6.8, RESOURCE_NODES.GRANITE, 4);
    placeRelative(-0.35, 8.2, RESOURCE_NODES.IRON, 3);
    placeRelative( 0.35, 8.6, RESOURCE_NODES.QUARTZ, 3);
    placeRelative( 0.00, 9.2, RESOURCE_NODES.OIL, 2);
  }

  // Helper: mirror a coordinate symmetrically across the island
  const getSymmetryPoints = (x, y) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (resolvedMode === '2v2') {
      const mx = Math.round(2 * cx - ix);
      const my = Math.round(2 * cy - iy);
      return [
        [ix, iy],
        [mx, iy],
        [ix, my],
        [mx, my]
      ];
    }
    const mx = Math.round(2 * cx - ix);
    const my = Math.round(2 * cy - iy);
    return [
      [ix, iy],
      [mx, my]
    ];
  };

  const placeMirroredCluster = (baseX, baseY, nodeType, clusterSize) => {
    const pts = getSymmetryPoints(baseX, baseY);
    // Verify at least the primary point is valid land outside base clearing
    const primary = map.getTile(pts[0][0], pts[0][1]);
    if (!primary || primary.elevation === ELEVATION.WATER || primary.isSlope || primary.node !== RESOURCE_NODES.NONE) {
      return false;
    }
    if (isInsideBaseClearing(pts[0][0], pts[0][1])) return false;

    for (let p = 0; p < pts.length; p++) {
      placeClusterNear(pts[p][0], pts[p][1], nodeType, clusterSize, false);
    }
    return true;
  };

  // 6. Contested center & mid-island expansion resources (mirrored symmetrically)
  const sizeScale = sizeSpec.id === 'large' ? 1.6 : (sizeSpec.id === 'small' ? 0.7 : 1.0);

  // Central contested Oil Pool
  placeClusterNear(cx, cy, RESOURCE_NODES.OIL, 2, false);

  const spawnSymmetricClusters = (nodeType, targetGroups, clusterSize, minDistFrac, maxDistFrac, preferHigh = false) => {
    let placedGroups = 0;
    let attempts = 0;
    const maxAttempts = targetGroups * 28;

    while (placedGroups < targetGroups && attempts < maxAttempts) {
      attempts++;
      const angle = resolvedMode === '2v2'
        ? rng.range(0.1, Math.PI * 0.45)
        : rng.range(-Math.PI * 0.48, Math.PI * 0.48);
      const dist = radius * rng.range(minDistFrac, maxDistFrac);
      const px = Math.round(cx + Math.cos(angle) * dist);
      const py = Math.round(cy + Math.sin(angle) * dist);

      const tile = map.getTile(px, py);
      if (!tile || tile.elevation === ELEVATION.WATER || tile.isSlope || tile.node !== RESOURCE_NODES.NONE) continue;
      if (preferHigh && tile.elevation !== ELEVATION.HIGH && rng() < 0.65) continue;

      if (placeMirroredCluster(px, py, nodeType, clusterSize)) {
        placedGroups++;
      }
    }
  };

  // Mid-field & flank Oil Pools (finite 15 barrels each)
  spawnSymmetricClusters(RESOURCE_NODES.OIL, Math.max(1, Math.round(2 * sizeScale)), 1, 0.22, 0.62, false);
  // Rich Quartz & Iron veins (often on HIGH plateaus)
  spawnSymmetricClusters(RESOURCE_NODES.QUARTZ, Math.max(2, Math.round(3 * sizeScale)), 3, 0.16, 0.72, true);
  spawnSymmetricClusters(RESOURCE_NODES.IRON, Math.max(2, Math.round(4 * sizeScale)), 3, 0.18, 0.75, true);
  // Granite outcrops
  spawnSymmetricClusters(RESOURCE_NODES.GRANITE, Math.max(3, Math.round(4 * sizeScale)), 4, 0.20, 0.80, false);
  // Forest groves
  spawnSymmetricClusters(RESOURCE_NODES.TREE, Math.max(5, Math.round(7 * sizeScale)), 5, 0.18, 0.85, false);

  return map;
}
