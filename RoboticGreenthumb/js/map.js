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

const ISLAND_DIMENSIONS = {
  '1v1': {
    small:  { width: 104, height: 104, radius: 46 },
    medium: { width: 116, height: 116, radius: 52 },
    large:  { width: 132, height: 132, radius: 60 }
  },
  '2v2': {
    small:  { width: 132, height: 132, radius: 60 },
    medium: { width: 148, height: 148, radius: 68 },
    large:  { width: 164, height: 164, radius: 76 }
  }
};

const MIN_CLUSTER_SPACING = 8;
const MIN_SPAWN_CLUSTER_DIST = 9;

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
 * Morphological majority smoothing pass on land elevations to eliminate
 * single-tile bumps, thin crags, and noisy micro-islands, producing clean,
 * wide flat building plateaus (8x8 to 14x14+ tiles).
 */
function smoothPlateaus(map, radius = 1, passes = 2) {
  const { width, height, tiles } = map;
  const nextElev = new Int8Array(width * height);

  for (let pass = 0; pass < passes; pass++) {
    for (let i = 0; i < tiles.length; i++) {
      nextElev[i] = tiles[i].elevation;
    }

    for (let y = 1; y < height - 1; y++) {
      const rowOffset = y * width;
      for (let x = 1; x < width - 1; x++) {
        const idx = rowOffset + x;
        const curr = tiles[idx].elevation;
        if (curr === ELEVATION.WATER) continue;

        let countLow = 0;
        let countMid = 0;
        let countHigh = 0;
        let landCount = 0;

        for (let dy = -radius; dy <= radius; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const nRow = ny * width;
          for (let dx = -radius; dx <= radius; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const e = tiles[nRow + nx].elevation;
            if (e === ELEVATION.WATER) continue;
            landCount++;
            if (e === ELEVATION.LOW) countLow++;
            else if (e === ELEVATION.MID) countMid++;
            else if (e === ELEVATION.HIGH) countHigh++;
          }
        }

        if (landCount === 0) continue;
        const half = landCount * 0.5;
        if (countLow > half) nextElev[idx] = ELEVATION.LOW;
        else if (countMid > half) nextElev[idx] = ELEVATION.MID;
        else if (countHigh > half) nextElev[idx] = ELEVATION.HIGH;
      }
    }

    for (let i = 0; i < tiles.length; i++) {
      if (tiles[i].elevation !== ELEVATION.WATER) {
        tiles[i].elevation = nextElev[i];
      }
    }
  }
}

/**
 * Generates a balanced, symmetrical spacious circular island map with clean
 * flat building plateaus (-1/0/+1), guaranteed 12x12 flat MID spawn pads,
 * auto-detected slopes, and Poisson-disk spaced resource clusters.
 */
export function generateIslandMap({ sizeId = 'medium', mode = '1v1', seed = 12345 } = {}) {
  const sizeSpec = MAP_SIZES[sizeId] || MAP_SIZES.medium;
  const resolvedMode = mode === '2v2' ? '2v2' : '1v1';
  const dim = ISLAND_DIMENSIONS[resolvedMode][sizeSpec.id] || ISLAND_DIMENSIONS[resolvedMode].medium;
  const { width, height, radius } = dim;
  const rng = createSeededRng(seed);

  const cx = (width - 1) * 0.5;
  const cy = (height - 1) * 0.5;

  const coastNoise = createValueNoise2D(rng, 24);
  const elevNoise = createValueNoise2D(rng, 24);
  const detailNoise = createValueNoise2D(rng, 24);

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

  // 1. Compute exact symmetrical spawn positions (top-left of 4x4 Main Base)
  const slots = TEAM_SLOTS[resolvedMode];
  const spawnDist = radius * (resolvedMode === '2v2' ? 0.58 : 0.62);
  const spawns = [];

  if (resolvedMode === '1v1') {
    // West (Team 1) vs East (Team 2) with exact 180-deg symmetry
    const westX = Math.round(cx - spawnDist - 1.5);
    const eastX = width - 4 - westX;
    const midY = Math.round(cy - 1.5);
    const coords = [
      [westX, midY],
      [eastX, height - 4 - midY]
    ];
    for (let i = 0; i < slots.length; i++) {
      spawns.push({ seat: slots[i].seat, team: slots[i].team, x: coords[i][0], y: coords[i][1] });
    }
  } else {
    // 2v2: Team 1 on West (NW & SW), Team 2 on East (NE & SE) – exact 4-fold symmetry
    const diagOffset = spawnDist * Math.SQRT1_2;
    const nwX = Math.round(cx - diagOffset - 1.5);
    const nwY = Math.round(cy - diagOffset - 1.5);
    const eastX = width - 4 - nwX;
    const southY = height - 4 - nwY;
    const coords = [
      [nwX, nwY],       // Seat 0 (Team 1, NW)
      [nwX, southY],    // Seat 1 (Team 1, SW)
      [eastX, nwY],     // Seat 2 (Team 2, NE)
      [eastX, southY]   // Seat 3 (Team 2, SE)
    ];
    for (let i = 0; i < slots.length; i++) {
      spawns.push({ seat: slots[i].seat, team: slots[i].team, x: coords[i][0], y: coords[i][1] });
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

  // 2. Sculpt spacious circular island with broad, clean LOW / MID / HIGH plateaus
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const tile = map.tiles[y * width + x];
      const dx = x - cx;
      const dy = y - cy;
      const dist = Math.hypot(dx, dy);

      const { fx, fy } = foldCoords(x, y);
      // Low-frequency smooth coastline around target radius R
      const cNoise = coastNoise(fx * 0.045 + 4.1, fy * 0.045 + 7.3);
      const localRadius = radius * (0.95 + cNoise * 0.09);

      if (dist > localRadius) {
        tile.elevation = ELEVATION.WATER;
        continue;
      }

      const normDist = dist / localRadius;
      // Low-frequency macro elevation field for wide 8x8 to 14x14+ building plateaus
      const eVal =
        elevNoise(fx * 0.042 + 2.5, fy * 0.042 + 9.1) * 0.82 +
        detailNoise(fx * 0.075 + 11.2, fy * 0.075 + 3.7) * 0.18;

      if (normDist > 0.82 || (normDist > 0.74 && eVal < 0.42)) {
        tile.elevation = ELEVATION.LOW;
      } else if ((normDist < 0.56 && eVal > 0.53) || (normDist < 0.24 && eVal > 0.42)) {
        tile.elevation = ELEVATION.HIGH;
      } else {
        tile.elevation = ELEVATION.MID;
      }
    }
  }

  // Smooth elevation terraces to remove noisy bumps/crags and form wide flat plateaus
  smoothPlateaus(map, 2, 2);
  smoothPlateaus(map, 1, 2);

  // 3. Guarantee a contiguous >= 12x12 flat MID (0) area (isSlope = false) around EVERY Main Base
  //    Setting a 14x14 MID pad [sp.x - 5 .. sp.x + 8] ensures every tile in the inner
  //    12x12 build pad [sp.x - 4 .. sp.x + 7] has all 4 cardinal neighbors at MID (isSlope = false).
  for (let i = 0; i < spawns.length; i++) {
    const sp = spawns[i];
    const scx = sp.x + 1.5;
    const scy = sp.y + 1.5;
    const padMinX = Math.max(1, sp.x - 5);
    const padMaxX = Math.min(width - 2, sp.x + 8);
    const padMinY = Math.max(1, sp.y - 5);
    const padMaxY = Math.min(height - 2, sp.y + 8);
    const coastR = 10.5;

    for (let y = Math.max(1, Math.floor(scy - coastR)); y <= Math.min(height - 2, Math.ceil(scy + coastR)); y++) {
      for (let x = Math.max(1, Math.floor(scx - coastR)); x <= Math.min(width - 2, Math.ceil(scx + coastR)); x++) {
        const tile = map.tiles[y * width + x];
        if (x >= padMinX && x <= padMaxX && y >= padMinY && y <= padMaxY) {
          tile.elevation = ELEVATION.MID;
        } else {
          const d = Math.hypot(x - scx, y - scy);
          if (d <= 8.5) {
            tile.elevation = ELEVATION.MID;
          } else if (d <= coastR && tile.elevation === ELEVATION.WATER) {
            tile.elevation = ELEVATION.LOW;
          }
        }
      }
    }
  }

  // 4. Smooth any 2-step cliffs (only raises LOW -> MID, preserving spawn pads) and compute slopes
  smoothCliffs(map);
  map.recomputeSlopes();

  // Spawn centers & 12x12 guaranteed flat starter build pads (no hard obstacles allowed inside)
  const spawnCenters = spawns.map((sp) => ({
    x: sp.x + 1.5,
    y: sp.y + 1.5,
    minX: sp.x - 4,
    maxX: sp.x + 7,
    minY: sp.y - 4,
    maxY: sp.y + 7
  }));

  const isInsideSpawnPad = (tx, ty) => {
    for (let i = 0; i < spawnCenters.length; i++) {
      const sc = spawnCenters[i];
      if (tx >= sc.minX && tx <= sc.maxX && ty >= sc.minY && ty <= sc.maxY) {
        return true;
      }
    }
    return false;
  };

  // Track every placed resource cluster center for Poisson-disk minimum-distance spacing
  const placedClusterCenters = [];
  const minClusterDistSq = MIN_CLUSTER_SPACING * MIN_CLUSTER_SPACING;
  const minSpawnDistSq = MIN_SPAWN_CLUSTER_DIST * MIN_SPAWN_CLUSTER_DIST;

  const isFarEnoughFromSpawns = (px, py, minDist = MIN_SPAWN_CLUSTER_DIST) => {
    const dSqMin = minDist * minDist;
    for (let i = 0; i < spawnCenters.length; i++) {
      const dx = px - spawnCenters[i].x;
      const dy = py - spawnCenters[i].y;
      if (dx * dx + dy * dy < dSqMin) return false;
    }
    return true;
  };

  const isFarEnoughFromClusters = (px, py, minDist = MIN_CLUSTER_SPACING) => {
    const dSqMin = minDist * minDist;
    for (let i = 0; i < placedClusterCenters.length; i++) {
      const dx = px - placedClusterCenters[i].x;
      const dy = py - placedClusterCenters[i].y;
      if (dx * dx + dy * dy < dSqMin) return false;
    }
    return true;
  };

  // Helper: mirror a coordinate symmetrically across the island (deduplicating center points)
  const getSymmetryPoints = (x, y) => {
    const ix = Math.round(x);
    const iy = Math.round(y);
    const mx = width - 1 - ix;
    const my = height - 1 - iy;
    const raw = resolvedMode === '2v2'
      ? [[ix, iy], [mx, iy], [ix, my], [mx, my]]
      : [[ix, iy], [mx, my]];
    const unique = [];
    for (let i = 0; i < raw.length; i++) {
      const [px, py] = raw[i];
      let dup = false;
      for (let j = 0; j < unique.length; j++) {
        if (unique[j][0] === px && unique[j][1] === py) {
          dup = true;
          break;
        }
      }
      if (!dup) unique.push(raw[i]);
    }
    return unique;
  };

  // Helper: gather compact cluster tiles (within radius 2) around (anchorX, anchorY)
  const gatherCompactClusterTiles = (anchorX, anchorY, count) => {
    const ax = Math.round(anchorX);
    const ay = Math.round(anchorY);
    const anchorTile = map.getTile(ax, ay);
    if (!anchorTile || anchorTile.elevation === ELEVATION.WATER || anchorTile.isSlope) return null;
    if (anchorTile.node !== RESOURCE_NODES.NONE || isInsideSpawnPad(ax, ay)) return null;

    const candidates = [];
    const maxSearchR = 2;
    for (let dy = -maxSearchR; dy <= maxSearchR; dy++) {
      for (let dx = -maxSearchR; dx <= maxSearchR; dx++) {
        const dSq = dx * dx + dy * dy;
        if (dSq > 5) continue; // Keep clusters compact (max ~2.2 tile radius)
        const tx = ax + dx;
        const ty = ay + dy;
        const tile = map.getTile(tx, ty);
        if (!tile || tile.elevation === ELEVATION.WATER || tile.isSlope) continue;
        if (tile.node !== RESOURCE_NODES.NONE) continue;
        if (isInsideSpawnPad(tx, ty)) continue;
        candidates.push({ tile, dSq, dx, dy });
      }
    }

    if (candidates.length < count) return null;
    candidates.sort((a, b) => (a.dSq - b.dSq) || (a.dy - b.dy) || (a.dx - b.dx));
    return candidates.slice(0, count).map((c) => c.tile);
  };

  // Validate and commit a symmetric group of compact clusters with strict Poisson-disk spacing
  const tryPlaceSymmetricClusterGroup = (baseX, baseY, nodeType, clusterSize) => {
    const pts = getSymmetryPoints(baseX, baseY);

    // 1. Check anchor spacing against spawns, existing clusters, and sibling mirrors
    for (let i = 0; i < pts.length; i++) {
      const [px, py] = pts[i];
      if (!isFarEnoughFromSpawns(px, py, MIN_SPAWN_CLUSTER_DIST)) return false;
      if (!isFarEnoughFromClusters(px, py, MIN_CLUSTER_SPACING)) return false;
      for (let j = i + 1; j < pts.length; j++) {
        const dx = px - pts[j][0];
        const dy = py - pts[j][1];
        if (dx * dx + dy * dy < minClusterDistSq) return false;
      }
    }

    // 2. Gather compact tile sets for every symmetry copy before mutating map
    const tileGroups = [];
    const centroids = [];
    const seenTiles = new Set();

    for (let i = 0; i < pts.length; i++) {
      const [px, py] = pts[i];
      const groupTiles = gatherCompactClusterTiles(px, py, clusterSize);
      if (!groupTiles) return false;

      let sumX = 0;
      let sumY = 0;
      for (let k = 0; k < groupTiles.length; k++) {
        const t = groupTiles[k];
        const key = t.y * width + t.x;
        if (seenTiles.has(key)) return false;
        seenTiles.add(key);
        sumX += t.x;
        sumY += t.y;
      }
      const centX = sumX / groupTiles.length;
      const centY = sumY / groupTiles.length;

      // Also enforce exact distance constraints on actual cluster centroids
      if (!isFarEnoughFromSpawns(centX, centY, MIN_SPAWN_CLUSTER_DIST)) return false;
      if (!isFarEnoughFromClusters(centX, centY, MIN_CLUSTER_SPACING)) return false;
      for (let j = 0; j < centroids.length; j++) {
        const dx = centX - centroids[j].x;
        const dy = centY - centroids[j].y;
        if (dx * dx + dy * dy < minClusterDistSq) return false;
      }

      tileGroups.push(groupTiles);
      centroids.push({ x: centX, y: centY, type: nodeType });
    }

    // 3. Commit all symmetry copies atomically
    for (let i = 0; i < tileGroups.length; i++) {
      const groupTiles = tileGroups[i];
      for (let k = 0; k < groupTiles.length; k++) {
        placeNodeOnTile(groupTiles[k], nodeType);
      }
      placedClusterCenters.push(centroids[i]);
    }
    return true;
  };

  // 5. Place guaranteed symmetrical starter resources near each spawn (mirrored from Spawn 0)
  //    Every spawn gets compact Trees (5), Granite (4), Iron (4), Quartz (4), and finite 15-barrel Oil (2),
  //    all >= 9 tiles from spawn center and >= 8 tiles from each other!
  {
    const sp0 = spawnCenters[0];
    const toCenterAngle = Math.atan2(cy - sp0.y, cx - sp0.x);

    const starterSpecs = [
      { angleOffset: -1.65, dist: 11.2, nodeType: RESOURCE_NODES.TREE,    count: 5 },
      { angleOffset:  1.65, dist: 11.2, nodeType: RESOURCE_NODES.GRANITE, count: 4 },
      { angleOffset: -0.82, dist: 11.6, nodeType: RESOURCE_NODES.IRON,    count: 4 },
      { angleOffset:  0.82, dist: 11.6, nodeType: RESOURCE_NODES.QUARTZ,  count: 4 },
      { angleOffset:  0.00, dist: 12.6, nodeType: RESOURCE_NODES.OIL,     count: 2 }
    ];

    for (let s = 0; s < starterSpecs.length; s++) {
      const spec = starterSpecs[s];
      const baseAngle = toCenterAngle + spec.angleOffset;
      const targetX = sp0.x + Math.cos(baseAngle) * spec.dist;
      const targetY = sp0.y + Math.sin(baseAngle) * spec.dist;

      let placed = false;
      // Search outward from ideal starter anchor for clean flat land obeying spacing rules
      for (let searchR = 0; searchR <= 7 && !placed; searchR++) {
        for (let dy = -searchR; dy <= searchR && !placed; dy++) {
          for (let dx = -searchR; dx <= searchR && !placed; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== searchR) continue;
            const cxCand = Math.round(targetX + dx);
            const cyCand = Math.round(targetY + dy);
            if (tryPlaceSymmetricClusterGroup(cxCand, cyCand, spec.nodeType, spec.count)) {
              placed = true;
            }
          }
        }
      }
    }
  }

  // 6. Central contested Oil Pool (finite 15 barrels per tile, 2 tiles)
  {
    const centerCandidates = [
      [Math.floor(cx), Math.floor(cy)],
      [Math.ceil(cx), Math.ceil(cy)],
      [Math.floor(cx), Math.ceil(cy)],
      [Math.ceil(cx), Math.floor(cy)]
    ];
    let placedCenterOil = false;
    for (let r = 0; r <= 4 && !placedCenterOil; r++) {
      for (let i = 0; i < centerCandidates.length && !placedCenterOil; i++) {
        const ax = centerCandidates[i][0] + (r > 0 ? r : 0);
        const ay = centerCandidates[i][1];
        const groupTiles = gatherCompactClusterTiles(ax, ay, 2);
        if (!groupTiles) continue;
        const centX = (groupTiles[0].x + groupTiles[1].x) * 0.5;
        const centY = (groupTiles[0].y + groupTiles[1].y) * 0.5;
        if (!isFarEnoughFromSpawns(centX, centY, MIN_SPAWN_CLUSTER_DIST)) continue;
        if (!isFarEnoughFromClusters(centX, centY, MIN_CLUSTER_SPACING)) continue;
        for (let k = 0; k < groupTiles.length; k++) {
          placeNodeOnTile(groupTiles[k], RESOURCE_NODES.OIL);
        }
        placedClusterCenters.push({ x: centX, y: centY, type: RESOURCE_NODES.OIL });
        placedCenterOil = true;
      }
    }
  }

  // 7. Poisson-disk / minimum-distance symmetric expansion clusters across mid-island & flanks
  const groupScale = (resolvedMode === '2v2' ? 0.5 : 1.0) * ((radius * radius) / (52 * 52));

  const spawnPoissonClusters = (nodeType, targetGroups, minSize, maxSize, minDistFrac, maxDistFrac, preferHigh = false) => {
    let placedGroups = 0;
    let attempts = 0;
    const maxAttempts = targetGroups * 80;

    while (placedGroups < targetGroups && attempts < maxAttempts) {
      attempts++;
      const angle = resolvedMode === '2v2'
        ? rng.range(0.08, Math.PI * 0.46)
        : rng.range(-Math.PI * 0.48, Math.PI * 0.48);
      const dist = radius * rng.range(minDistFrac, maxDistFrac);
      const px = Math.round(cx + Math.cos(angle) * dist);
      const py = Math.round(cy + Math.sin(angle) * dist);

      const tile = map.getTile(px, py);
      if (!tile || tile.elevation === ELEVATION.WATER || tile.isSlope || tile.node !== RESOURCE_NODES.NONE) continue;
      if (preferHigh && tile.elevation !== ELEVATION.HIGH && rng() < 0.6) continue;

      const clusterSize = minSize === maxSize ? minSize : rng.int(minSize, maxSize);
      if (tryPlaceSymmetricClusterGroup(px, py, nodeType, clusterSize)) {
        placedGroups++;
      }
    }
  };

  // Mid-field & flank finite Oil Pools (1-2 tiles, 15 barrels each)
  spawnPoissonClusters(RESOURCE_NODES.OIL, Math.max(1, Math.round(3 * groupScale)), 1, 2, 0.22, 0.72, false);
  // Compact Quartz & Iron veins (3-4 / 3-5 tiles, favoring HIGH plateaus)
  spawnPoissonClusters(RESOURCE_NODES.QUARTZ, Math.max(2, Math.round(4 * groupScale)), 3, 4, 0.16, 0.78, true);
  spawnPoissonClusters(RESOURCE_NODES.IRON, Math.max(2, Math.round(5 * groupScale)), 3, 5, 0.18, 0.80, true);
  // Compact Granite outcrops (3-5 tiles)
  spawnPoissonClusters(RESOURCE_NODES.GRANITE, Math.max(2, Math.round(5 * groupScale)), 3, 5, 0.20, 0.84, false);
  // Compact Forest groves (3-5 tiles)
  spawnPoissonClusters(RESOURCE_NODES.TREE, Math.max(4, Math.round(8 * groupScale)), 3, 5, 0.18, 0.86, false);

  return map;
}
