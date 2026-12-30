// Robotic Greenthumb – Core Simulation Engine, Logistics, Traffic & 6 Robot Classes
// Pure ES6+ Module (zero DOM dependencies, works in browser & Node.js)

import {
  GAME_VERSION,
  TICK_DT,
  MAX_BUFFER,
  BASE_MAX_BUFFER,
  ROAD_CEMENT_COST,
  DECONSTRUCT_REFUND,
  POWDER_DURATION_SEC,
  AMMO_SHOTS_PER_UNIT,
  BATTERY_LOW_THRESHOLD,
  BATTERY_CRAWL_MULT,
  MAP_SIZES,
  ELEVATION,
  RESOURCE_NODES,
  RESOURCE_IDS,
  STARTER_RESOURCES,
  TEAM_SLOTS,
  ROBOT_TYPES,
  BUILDINGS,
  roundDec,
  getRotatedFootprint,
  getBuildingDoorTile
} from './constants.js';

import { GameMap, generateIslandMap } from './map.js';
import {
  stepCombat,
  dispatchBattleAttack,
  fireBigRocket,
  checkVictoryConditions
} from './combat.js';

const MAX_ROBOTS_PER_PLAYER = 40;
const RETURN_DETOUR_RADIUS = 8;
const LANE_OFFSET = 0.22;
const DEADLOCK_WATCHDOG_SEC = 2.0;
const DEADLOCK_PHASE_SEC = 1.2;

const HARVESTER_BUILDINGS = new Set(['woodcutter', 'farm']);
const MINER_BUILDINGS = new Set(['quarry', 'ironMine', 'quartzMine', 'oilPump']);

// ============================================================================
// Map Adapter Helpers (safe compatibility with GameMap internals)
// ============================================================================

function inBounds(map, x, y) {
  if (!map) return false;
  if (typeof map.inBounds === 'function') return map.inBounds(x, y);
  return x >= 0 && y >= 0 && x < map.width && y < map.height;
}

function getTile(map, x, y) {
  if (!inBounds(map, x, y)) return null;
  if (typeof map.getTile === 'function') return map.getTile(x, y);
  return map.tiles ? map.tiles[y * map.width + x] : null;
}

function isWaterTile(tile) {
  if (!tile) return true;
  return tile.elevation <= ELEVATION.WATER;
}

function isSlopeTile(tile) {
  return Boolean(tile && (tile.isSlope || tile.slope));
}

function isRoadTile(tile) {
  return Boolean(tile && (tile.roadTeam != null || tile.roadOwner != null || tile.road || tile.hasRoad));
}

function getRoadTeam(tile) {
  if (!tile || !isRoadTile(tile)) return 0;
  return tile.roadTeam || tile.team || 0;
}

function getTerritoryTeam(tile) {
  if (!tile) return 0;
  return tile.territoryTeam || tile.territory || 0;
}

function isPowderBlocked(tile) {
  return Boolean(tile && tile.powderTimer > 0);
}

function isHardResourceNode(tile) {
  if (!tile || !tile.node || tile.node === RESOURCE_NODES.NONE) return false;
  return (
    tile.node === RESOURCE_NODES.GRANITE ||
    tile.node === RESOURCE_NODES.IRON ||
    tile.node === RESOURCE_NODES.QUARTZ ||
    tile.node === RESOURCE_NODES.OIL
  );
}

function tileKey(x, y) {
  return `${x},${y}`;
}

function distSq(ax, ay, bx, by) {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function dist(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function getBuildingCenter(b) {
  const def = BUILDINGS[b.type];
  const { w, h } = getRotatedFootprint(def, b.rot);
  return { x: b.x + w / 2, y: b.y + h / 2 };
}

/**
 * Returns ALL walkable tiles adjacent to the entire perimeter of any 3x3, 4x3, or 4x4 building,
 * ordered with allied road tiles first (door prioritized), followed by walkable land tiles.
 */
export function getBuildingAccessTiles(map, b) {
  if (!map || !b) return [];
  const def = BUILDINGS[b.type];
  if (!def) return [];
  const { w, h } = getRotatedFootprint(def, b.rot || 0);
  const door = getBuildingDoorTile(b);
  const roadTiles = [];
  const landTiles = [];
  const seen = new Set();

  const tryAdd = (tx, ty) => {
    const k = tileKey(tx, ty);
    if (seen.has(k)) return;
    seen.add(k);
    const t = getTile(map, tx, ty);
    if (!t || isWaterTile(t) || t.buildingId != null) return;
    const isDoor = Boolean(door && tx === door.x && ty === door.y);
    const isAlliedRoad = isRoadTile(t) && (getRoadTeam(t) === 0 || getRoadTeam(t) === b.team);
    const entry = { x: tx, y: ty, isRoad: isAlliedRoad, isDoor };
    if (isAlliedRoad) {
      if (isDoor) roadTiles.unshift(entry);
      else roadTiles.push(entry);
    } else {
      if (isDoor) landTiles.unshift(entry);
      else landTiles.push(entry);
    }
  };

  for (let dx = 0; dx < w; dx++) {
    tryAdd(b.x + dx, b.y - 1);
    tryAdd(b.x + dx, b.y + h);
  }
  for (let dy = 0; dy < h; dy++) {
    tryAdd(b.x - 1, b.y + dy);
    tryAdd(b.x + w, b.y + dy);
  }

  return roadTiles.length > 0 ? [...roadTiles, ...landTiles] : landTiles;
}

function getRequiredInputs(b) {
  const def = BUILDINGS[b.type];
  if (!def) return null;
  if (def.producesRobots) {
    const rDef = ROBOT_TYPES[b.robotQueueType] || ROBOT_TYPES.carrier;
    return rDef.cost || {};
  }
  return def.inputs || null;
}

// ============================================================================
// Binary Min-Heap for fast A* Pathfinding
// ============================================================================

class MinHeap {
  constructor() {
    this.items = [];
  }

  get size() {
    return this.items.length;
  }

  push(node) {
    const arr = this.items;
    arr.push(node);
    let i = arr.length - 1;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (arr[parent].f <= arr[i].f) break;
      const tmp = arr[parent];
      arr[parent] = arr[i];
      arr[i] = tmp;
      i = parent;
    }
  }

  pop() {
    const arr = this.items;
    if (arr.length === 0) return null;
    const top = arr[0];
    const last = arr.pop();
    if (arr.length > 0) {
      arr[0] = last;
      let i = 0;
      const len = arr.length;
      while (true) {
        const left = (i << 1) + 1;
        const right = left + 1;
        let smallest = i;
        if (left < len && arr[left].f < arr[smallest].f) smallest = left;
        if (right < len && arr[right].f < arr[smallest].f) smallest = right;
        if (smallest === i) break;
        const tmp = arr[i];
        arr[i] = arr[smallest];
        arr[smallest] = tmp;
        i = smallest;
      }
    }
    return top;
  }
}

// ============================================================================
// Exported Optimal Road Pathfinder (A*)
// ============================================================================

const CARDINAL_DIRS = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 }
];

/**
 * Optimal A* road pathfinder on walkable land & slopes.
 * - Cannot cross water, buildings, or active powder no-build zones.
 * - Existing own/ally roads cost 0.2.
 * - New land tiles cost 1.0; slopes cost 1.2.
 * - If allowBuildPreview is true, avoids enemy territory, enemy roads, and hard ore/oil nodes.
 * - Returns array of { x, y } tiles from start to goal, or [] if unreachable.
 */
export function findRoadPath(map, start, goal, team, allowBuildPreview = false) {
  if (!map || !start || !goal) return [];
  const sx = Math.floor(start.x);
  const sy = Math.floor(start.y);
  const gx = Math.floor(goal.x);
  const gy = Math.floor(goal.y);

  if (!inBounds(map, sx, sy) || !inBounds(map, gx, gy)) return [];
  if (sx === gx && sy === gy) {
    const t = getTile(map, sx, sy);
    if (!t || isWaterTile(t) || t.buildingId != null || isPowderBlocked(t)) return [];
    return [{ x: sx, y: sy }];
  }

  const startTile = getTile(map, sx, sy);
  const goalTile = getTile(map, gx, gy);
  if (!startTile || !goalTile) return [];
  if (isWaterTile(goalTile) || goalTile.buildingId != null || isPowderBlocked(goalTile)) return [];
  if (allowBuildPreview) {
    if (isWaterTile(startTile) || startTile.buildingId != null || isPowderBlocked(startTile)) return [];
    if (getTerritoryTeam(goalTile) > 0 && getTerritoryTeam(goalTile) !== team) return [];
    if (isRoadTile(goalTile) && getRoadTeam(goalTile) !== 0 && getRoadTeam(goalTile) !== team) return [];
    if (isHardResourceNode(goalTile)) return [];
  }

  const w = map.width;
  const total = w * map.height;
  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = sy * w + sx;
  const goalIdx = gy * w + gx;
  gScore[startIdx] = 0;

  const open = new MinHeap();
  const hScale = allowBuildPreview ? 0.2 : 0.2; // admissible lower bound matching road cost
  open.push({ idx: startIdx, x: sx, y: sy, f: (Math.abs(gx - sx) + Math.abs(gy - sy)) * hScale });

  while (open.size > 0) {
    const curr = open.pop();
    if (curr.idx === goalIdx) {
      const path = [];
      let curIdx = goalIdx;
      while (curIdx !== -1) {
        const px = curIdx % w;
        const py = (curIdx - px) / w;
        path.push({ x: px, y: py });
        if (curIdx === startIdx) break;
        curIdx = cameFrom[curIdx];
      }
      path.reverse();
      return path;
    }

    if (closed[curr.idx]) continue;
    closed[curr.idx] = 1;

    const currTile = getTile(map, curr.x, curr.y);
    const currElev = currTile ? currTile.elevation : ELEVATION.MID;
    const currSlope = isSlopeTile(currTile);

    for (let i = 0; i < 4; i++) {
      const nx = curr.x + CARDINAL_DIRS[i].dx;
      const ny = curr.y + CARDINAL_DIRS[i].dy;
      if (!inBounds(map, nx, ny)) continue;

      const nIdx = ny * w + nx;
      if (closed[nIdx]) continue;

      const nt = getTile(map, nx, ny);
      if (!nt || isWaterTile(nt)) continue;
      if (nt.buildingId != null) continue;
      if (isPowderBlocked(nt)) continue;

      // Elevation transition check: can only change elevation via a slope tile
      const nSlope = isSlopeTile(nt);
      if (nt.elevation !== currElev && !currSlope && !nSlope) continue;

      const road = isRoadTile(nt);
      const rTeam = getRoadTeam(nt);
      const isFriendlyRoad = road && (rTeam === 0 || rTeam === team);

      if (allowBuildPreview) {
        if (getTerritoryTeam(nt) > 0 && getTerritoryTeam(nt) !== team) continue;
        if (road && !isFriendlyRoad) continue;
        if (!road && isHardResourceNode(nt)) continue;
      }

      let stepCost;
      if (isFriendlyRoad) {
        stepCost = 0.2;
      } else if (nSlope) {
        stepCost = 1.2;
      } else {
        stepCost = 1.0;
        if (allowBuildPreview && nt.node === RESOURCE_NODES.TREE) {
          stepCost = 1.25; // Prefer routing around trees when building roads
        }
      }

      const tentativeG = gScore[curr.idx] + stepCost;
      if (tentativeG < gScore[nIdx]) {
        gScore[nIdx] = tentativeG;
        cameFrom[nIdx] = curr.idx;
        const h = (Math.abs(gx - nx) + Math.abs(gy - ny)) * hScale;
        open.push({ idx: nIdx, x: nx, y: ny, f: tentativeG + h });
      }
    }
  }

  return [];
}

/**
 * Robot pathfinder: strongly prefers own/ally roads (0.2), can traverse walkable land (1.4)
 * to reach doors, resource nodes, or nearby targets.
 */
function findRobotPath(map, start, goal, team, allowEnemyTerritory = false) {
  if (!map || !start || !goal) return [];
  const sx = Math.floor(start.x);
  const sy = Math.floor(start.y);
  const gx = Math.floor(goal.x);
  const gy = Math.floor(goal.y);

  if (!inBounds(map, sx, sy) || !inBounds(map, gx, gy)) return [];
  if (sx === gx && sy === gy) return [{ x: sx, y: sy }];

  const w = map.width;
  const total = w * map.height;
  const gScore = new Float32Array(total);
  gScore.fill(Infinity);
  const cameFrom = new Int32Array(total);
  cameFrom.fill(-1);
  const closed = new Uint8Array(total);

  const startIdx = sy * w + sx;
  const goalIdx = gy * w + gx;
  gScore[startIdx] = 0;

  const open = new MinHeap();
  open.push({ idx: startIdx, x: sx, y: sy, f: (Math.abs(gx - sx) + Math.abs(gy - sy)) * 0.2 });

  while (open.size > 0) {
    const curr = open.pop();
    if (curr.idx === goalIdx) {
      const path = [];
      let curIdx = goalIdx;
      while (curIdx !== -1) {
        const px = curIdx % w;
        const py = (curIdx - px) / w;
        path.push({ x: px, y: py });
        if (curIdx === startIdx) break;
        curIdx = cameFrom[curIdx];
      }
      path.reverse();
      return path;
    }

    if (closed[curr.idx]) continue;
    closed[curr.idx] = 1;

    const currTile = getTile(map, curr.x, curr.y);
    const currElev = currTile ? currTile.elevation : ELEVATION.MID;
    const currSlope = isSlopeTile(currTile);

    for (let i = 0; i < 4; i++) {
      const nx = curr.x + CARDINAL_DIRS[i].dx;
      const ny = curr.y + CARDINAL_DIRS[i].dy;
      if (!inBounds(map, nx, ny)) continue;

      const nIdx = ny * w + nx;
      if (closed[nIdx]) continue;

      const nt = getTile(map, nx, ny);
      if (!nt || isWaterTile(nt)) continue;
      if (nt.buildingId != null && nIdx !== goalIdx) continue;

      const nSlope = isSlopeTile(nt);
      if (nt.elevation !== currElev && !currSlope && !nSlope) continue;

      const road = isRoadTile(nt);
      const rTeam = getRoadTeam(nt);
      const isFriendlyRoad = road && (rTeam === 0 || rTeam === team);

      let stepCost;
      if (isFriendlyRoad) {
        stepCost = 0.2;
      } else if (nSlope) {
        stepCost = 1.6;
      } else {
        stepCost = 1.4;
      }

      if (!allowEnemyTerritory && getTerritoryTeam(nt) > 0 && getTerritoryTeam(nt) !== team) {
        stepCost += 4.0;
      }

      const tentativeG = gScore[curr.idx] + stepCost;
      if (tentativeG < gScore[nIdx]) {
        gScore[nIdx] = tentativeG;
        cameFrom[nIdx] = curr.idx;
        const h = (Math.abs(gx - nx) + Math.abs(gy - ny)) * 0.2;
        open.push({ idx: nIdx, x: nx, y: ny, f: tentativeG + h });
      }
    }
  }

  return [];
}

// ============================================================================
// GameSimulation Class
// ============================================================================

export class GameSimulation {
  constructor(opts = {}) {
    this.version = GAME_VERSION;
    this.mode = opts.mode === '2v2' ? '2v2' : '1v1';
    this.mapSize = MAP_SIZES[opts.mapSize] ? opts.mapSize : 'medium';
    this.seed = opts.seed != null ? (opts.seed | 0) : (Math.floor(Math.random() * 0x7fffffff) || 1337);

    this.simTime = 0;
    this.tick = 0;
    this.paused = false;
    this.gameSpeed = 1;
    this.winnerTeam = null;
    this.gameOver = false;

    this.map = null;
    this.players = [];
    this.buildings = [];
    this.robots = [];
    this.projectiles = [];
    this.effects = [];
    this.events = [];
    this.nextEntityId = 1;

    this._buildingById = new Map();
    this._robotById = new Map();
    this._roadOccupancy = new Map();
    this._territoryDirty = true;
    this._fogDirty = true;
    this._fogTimer = 0;
    this.fog = null;

    if (!opts._fromDeserialize) {
      this._initMatch(opts);
    }
  }

  static createMatch({ mode = '1v1', mapSize = 'medium', seed, seats } = {}) {
    return new GameSimulation({ mode, mapSize, seed, seats });
  }

  // --------------------------------------------------------------------------
  // Initialization
  // --------------------------------------------------------------------------

  _initMatch(opts) {
    this.map = generateIslandMap({
      sizeId: this.mapSize,
      size: this.mapSize,
      mapSize: this.mapSize,
      mode: this.mode,
      seed: this.seed
    });

    const totalTiles = this.map.width * this.map.height;
    this.fog = {
      1: new Uint8Array(totalTiles),
      2: new Uint8Array(totalTiles)
    };

    const slotDefs = TEAM_SLOTS[this.mode] || TEAM_SLOTS['1v1'];
    this.players = slotDefs.map((slot, idx) => {
      const seatCfg = (opts.seats && opts.seats[idx]) || {};
      const isAI = Boolean(seatCfg.isAI);
      return {
        seat: slot.seat,
        team: slot.team,
        color: slot.color,
        powder: slot.powder,
        label: slot.label,
        name: seatCfg.name || (isAI ? `AI ${slot.label}` : `Player ${slot.seat + 1}`),
        isAI,
        difficulty: seatCfg.difficulty || 'normal',
        defeated: false,
        baseId: null,
        totalStats: {
          resourcesGathered: 0,
          buildingsBuilt: 0,
          buildingsLost: 0,
          robotsBuilt: 0,
          robotsLost: 0,
          damageDealt: 0
        }
      };
    });

    const spawns = this.map.spawns || this.map.spawnPoints || [];

    for (let i = 0; i < this.players.length; i++) {
      const player = this.players[i];
      const spawn = this._resolveBaseSpawn(spawns[i], i, this.players.length);

      // Build Main Base (4x4, already constructed, stocked with STARTER_RESOURCES)
      const base = this._createBuildingObject({
        type: 'base',
        owner: player.seat,
        team: player.team,
        x: spawn.x,
        y: spawn.y,
        rot: spawn.rot,
        state: 'active',
        buildProgress: 1,
        hp: BUILDINGS.base.maxHp
      });

      for (const resId of RESOURCE_IDS) {
        base.outputs[resId] = roundDec(STARTER_RESOURCES[resId] || 0);
      }

      this._addBuilding(base);
      player.baseId = base.id;

      // Clear any nodes under the base footprint
      this._stampBuildingOnMap(base);

      // Build a short starter road stub (3 tiles out from Base door)
      const door = getBuildingDoorTile(base);
      const dirVec = this._rotToDir(base.rot);
      let spawnTile = door;
      for (let step = 0; step < 3; step++) {
        const rx = door.x + dirVec.dx * step;
        const ry = door.y + dirVec.dy * step;
        const t = getTile(this.map, rx, ry);
        if (t && !isWaterTile(t) && t.buildingId == null) {
          this._stampRoadTile(rx, ry, player.seat, player.team);
          if (step === 0) spawnTile = { x: rx, y: ry };
        }
      }

      // Spawn starter robots: 3 Carrier, 2 Builder, 1 Harvester, 1 Miner, 1 Technician
      // Distribute across open perimeter tiles (never trapped inside the Main Base footprint!)
      const starterRoster = [
        'carrier', 'carrier', 'carrier',
        'builder', 'builder',
        'harvester',
        'miner',
        'charger'
      ];
      const baseAccess = getBuildingAccessTiles(this.map, base);
      const spawnPool = baseAccess.length > 0 ? baseAccess : [spawnTile];
      for (let rIdx = 0; rIdx < starterRoster.length; rIdx++) {
        const st = spawnPool[rIdx % spawnPool.length];
        this.spawnRobot(
          player.seat,
          starterRoster[rIdx],
          st.x + 0.5,
          st.y + 0.5
        );
      }
    }

    this.recomputeTerritory();
    this.recomputeFog();
  }

  _rotToDir(rot) {
    const r = ((rot | 0) % 4 + 4) % 4;
    if (r === 0) return { dx: 0, dy: 1 };  // South
    if (r === 1) return { dx: -1, dy: 0 }; // West
    if (r === 2) return { dx: 0, dy: -1 }; // North
    return { dx: 1, dy: 0 };               // East
  }

  _resolveBaseSpawn(rawSpawn, seatIdx, totalPlayers) {
    const w = this.map.width;
    const h = this.map.height;
    const cx = w / 2;
    const cy = h / 2;

    let bx, by, rot;
    if (rawSpawn && typeof rawSpawn.x === 'number' && typeof rawSpawn.y === 'number') {
      bx = Math.floor(rawSpawn.x);
      by = Math.floor(rawSpawn.y);
      rot = rawSpawn.rot;
    } else {
      // Fallback quadrant placement
      const angles = totalPlayers === 2
        ? [Math.PI * 0.75, -Math.PI * 0.25]
        : [Math.PI * 0.75, Math.PI * 1.25, -Math.PI * 0.25, Math.PI * 0.25];
      const rad = Math.min(w, h) * 0.28;
      bx = Math.floor(cx + Math.cos(angles[seatIdx % angles.length]) * rad) - 2;
      by = Math.floor(cy + Math.sin(angles[seatIdx % angles.length]) * rad) - 2;
    }

    // Ensure 4x4 footprint is on valid land; spiral search if needed
    const isFootprintLand = (fx, fy) => {
      for (let dy = 0; dy < 4; dy++) {
        for (let dx = 0; dx < 4; dx++) {
          const t = getTile(this.map, fx + dx, fy + dy);
          if (!t || isWaterTile(t) || t.buildingId != null) return false;
        }
      }
      return true;
    };

    if (!isFootprintLand(bx, by)) {
      outer: for (let r = 1; r < Math.max(w, h); r++) {
        for (let dy = -r; dy <= r; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.abs(dx) !== r && Math.abs(dy) !== r) continue;
            if (isFootprintLand(bx + dx, by + dy)) {
              bx += dx;
              by += dy;
              break outer;
            }
          }
        }
      }
    }

    // Orient door toward island center
    if (rot == null) {
      const toCenterX = cx - (bx + 2);
      const toCenterY = cy - (by + 2);
      if (Math.abs(toCenterY) >= Math.abs(toCenterX)) {
        rot = toCenterY >= 0 ? 0 : 2;
      } else {
        rot = toCenterX >= 0 ? 3 : 1;
      }
    }

    // Ensure door tile is walkable; try rotations if blocked
    for (let tryRot = 0; tryRot < 4; tryRot++) {
      const candidateRot = (rot + tryRot) % 4;
      const door = getBuildingDoorTile({ type: 'base', x: bx, y: by, rot: candidateRot });
      const dt = getTile(this.map, door.x, door.y);
      if (dt && !isWaterTile(dt) && dt.buildingId == null) {
        rot = candidateRot;
        break;
      }
    }

    return { x: bx, y: by, rot };
  }

  // --------------------------------------------------------------------------
  // Entity Helpers
  // --------------------------------------------------------------------------

  _createBuildingObject({
    id,
    type,
    owner,
    team,
    x,
    y,
    rot = 0,
    state = 'blueprint',
    buildProgress = 0,
    hp,
    priority = 3
  }) {
    const def = BUILDINGS[type];
    const maxHp = def.maxHp;
    const assignedId = id != null ? id : this.nextEntityId++;
    const inputs = {};
    const outputs = {};

    const reqInputs = def.inputs || (def.producesRobots ? ROBOT_TYPES.carrier.cost : null);
    if (reqInputs) {
      for (const k of Object.keys(reqInputs)) inputs[k] = 0.0;
    }
    if (def.output) {
      for (const k of Object.keys(def.output)) outputs[k] = 0.0;
    }

    return {
      id: assignedId,
      type,
      owner,
      team,
      x,
      y,
      rot: ((rot | 0) % 4 + 4) % 4,
      hp: hp != null ? hp : Math.max(10, Math.round(maxHp * 0.1)),
      maxHp,
      state,
      buildProgress,
      priority,
      inputs,
      outputs,
      cycleTimer: 0,
      robotQueueType: 'carrier',
      garrisonIds: [],
      autoRoadPending: false,
      fireCooldown: 0
    };
  }

  _addBuilding(b) {
    this.buildings.push(b);
    this._buildingById.set(b.id, b);
  }

  removeBuilding(buildingId) {
    const b = this._buildingById.get(buildingId);
    if (!b) return false;
    this._clearBuildingFromMap(b);
    if (b.type === 'farm' && typeof this.map.clearFarmCrops === 'function') {
      this.map.clearFarmCrops(b.id);
    }

    // Release any garrisoned robots onto open perimeter tiles
    if (b.garrisonIds && b.garrisonIds.length > 0) {
      const access = getBuildingAccessTiles(this.map, b);
      const fallback = getBuildingDoorTile(b);
      const pool = access.length > 0 ? access : [fallback];
      for (let idxG = 0; idxG < b.garrisonIds.length; idxG++) {
        const rid = b.garrisonIds[idxG];
        const r = this._robotById.get(rid);
        if (r) {
          const st = pool[idxG % pool.length];
          r.state = 'idle';
          r.garrisonBuildingId = null;
          r.x = st.x + 0.5;
          r.y = st.y + 0.5;
          r.laneOffsetX = 0;
          r.laneOffsetY = 0;
          r.stuckTimer = 0;
          r.phaseTimer = 0;
        }
      }
      b.garrisonIds = [];
    }

    this._buildingById.delete(buildingId);
    const idx = this.buildings.indexOf(b);
    if (idx !== -1) this.buildings.splice(idx, 1);

    this._territoryDirty = true;
    this._fogDirty = true;
    return true;
  }

  getBuilding(id) {
    return this._buildingById.get(id) || null;
  }

  getRobot(id) {
    return this._robotById.get(id) || null;
  }

  getPlayer(seat) {
    return this.players[seat] || null;
  }

  getPlayerBase(seat) {
    const p = this.getPlayer(seat);
    if (!p || p.baseId == null) return null;
    return this.getBuilding(p.baseId);
  }

  getPlayerRobots(seat) {
    return this.robots.filter(r => r.owner === seat);
  }

  spawnRobot(seat, type, x, y) {
    const player = this.getPlayer(seat);
    const def = ROBOT_TYPES[type];
    if (!player || !def) return null;

    const robot = {
      id: this.nextEntityId++,
      type,
      owner: seat,
      team: player.team,
      x,
      y,
      vx: 0,
      vy: 0,
      dirX: 0,
      dirY: 0,
      laneOffsetX: 0,
      laneOffsetY: 0,
      facing: 0,
      hp: def.maxHp || 35,
      maxHp: def.maxHp || 35,
      battery: 1.0,
      state: 'idle',
      task: null,
      path: [],
      pathIndex: 0,
      carry: null,
      waitTimer: 0,
      stuckTimer: 0,
      phaseTimer: 0,
      workTimer: 0,
      ammoShots: type === 'battle' ? AMMO_SHOTS_PER_UNIT : 0,
      fireCooldown: 0,
      garrisonBuildingId: null
    };

    this.robots.push(robot);
    this._robotById.set(robot.id, robot);
    return robot;
  }

  removeRobot(robotId) {
    const r = this._robotById.get(robotId);
    if (!r) return false;
    if (r.garrisonBuildingId != null) {
      const b = this.getBuilding(r.garrisonBuildingId);
      if (b && b.garrisonIds) {
        const gi = b.garrisonIds.indexOf(robotId);
        if (gi !== -1) b.garrisonIds.splice(gi, 1);
      }
    }
    this._robotById.delete(robotId);
    const idx = this.robots.indexOf(r);
    if (idx !== -1) this.robots.splice(idx, 1);
    return true;
  }

  pushEvent(seat, type, message, x = null, y = null) {
    const p = this.getPlayer(seat);
    this.events.push({
      time: this.simTime,
      seat,
      team: p ? p.team : 0,
      type,
      message,
      x,
      y
    });
    if (this.events.length > 60) {
      this.events.shift();
    }
  }

  // --------------------------------------------------------------------------
  // Base Inventory & Exact Decimal Resource Operations
  // --------------------------------------------------------------------------

  getBaseResources(seat) {
    const base = this.getPlayerBase(seat);
    return base ? base.outputs : null;
  }

  canAfford(seat, cost) {
    if (!cost) return true;
    const inv = this.getBaseResources(seat);
    if (!inv) return false;
    for (const [res, amt] of Object.entries(cost)) {
      if ((inv[res] || 0) + 1e-6 < amt) return false;
    }
    return true;
  }

  consumeBaseResources(seat, cost) {
    if (!this.canAfford(seat, cost)) return false;
    const inv = this.getBaseResources(seat);
    for (const [res, amt] of Object.entries(cost)) {
      inv[res] = roundDec(Math.max(0, (inv[res] || 0) - amt));
    }
    return true;
  }

  addBaseResource(seat, resId, amount) {
    const inv = this.getBaseResources(seat);
    if (!inv || !resId || amount <= 0) return 0;
    const prev = inv[resId] || 0;
    const next = roundDec(Math.min(BASE_MAX_BUFFER, prev + amount));
    inv[resId] = next;
    return roundDec(next - prev);
  }

  // --------------------------------------------------------------------------
  // Map Footprint & Road Stamping Helpers
  // --------------------------------------------------------------------------

  _stampBuildingOnMap(b) {
    const def = BUILDINGS[b.type];
    const { w, h } = getRotatedFootprint(def, b.rot);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const t = getTile(this.map, b.x + dx, b.y + dy);
        if (t) {
          t.buildingId = b.id;
          if (t.node === RESOURCE_NODES.TREE || t.node === RESOURCE_NODES.CROP) {
            t.node = RESOURCE_NODES.NONE;
          }
        }
      }
    }
  }

  _clearBuildingFromMap(b) {
    const def = BUILDINGS[b.type];
    const { w, h } = getRotatedFootprint(def, b.rot);
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const t = getTile(this.map, b.x + dx, b.y + dy);
        if (t && t.buildingId === b.id) {
          t.buildingId = null;
        }
      }
    }
  }

  _stampRoadTile(x, y, owner, team) {
    const t = getTile(this.map, x, y);
    if (!t) return;
    if (typeof this.map.onRoadBuilt === 'function') {
      this.map.onRoadBuilt(x, y, owner, team, this.buildings);
    }
    t.road = true;
    t.roadOwner = owner;
    t.roadTeam = team;
    if (t.node === RESOURCE_NODES.TREE || t.node === RESOURCE_NODES.CROP) {
      t.node = RESOURCE_NODES.NONE;
    }
    // Clear pending road flags on adjacent allied buildings
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.team !== team) continue;
      const def = BUILDINGS[b.type];
      if (!def) continue;
      const { w, h } = getRotatedFootprint(def, b.rot || 0);
      if (x >= b.x - 1 && x <= b.x + w && y >= b.y - 1 && y <= b.y + h) {
        b.autoRoadPending = false;
        b._disconnectedByRoadRemoval = false;
      }
    }
  }

  _stampPowderZone(x, y, w, h, powderColor, duration = POWDER_DURATION_SEC) {
    if (typeof this.map.applyPowderZone === 'function') {
      this.map.applyPowderZone(x, y, w, h, powderColor, duration);
      return;
    }
    if (typeof this.map.stampPowder === 'function') {
      this.map.stampPowder(x, y, w, h, powderColor, duration);
      return;
    }
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const t = getTile(this.map, x + dx, y + dy);
        if (t) {
          t.powderTimer = duration;
          t.powderColor = powderColor;
        }
      }
    }
  }

  _plantFarmCrops(b) {
    if (typeof this.map.plantFarmCrops === 'function') {
      this.map.plantFarmCrops(b);
      return;
    }
    const center = getBuildingCenter(b);
    const radius = 3.5;
    let planted = 0;
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const tx = Math.floor(center.x) + dx;
        const ty = Math.floor(center.y) + dy;
        if (dist(tx + 0.5, ty + 0.5, center.x, center.y) > radius) continue;
        const t = getTile(this.map, tx, ty);
        if (!t || isWaterTile(t) || isSlopeTile(t) || t.buildingId != null || isRoadTile(t) || isPowderBlocked(t)) {
          continue;
        }
        if (!t.node || t.node === RESOURCE_NODES.NONE) {
          t.node = RESOURCE_NODES.CROP;
          t.farmId = b.id;
          t.regrowTimer = 0;
          planted++;
          if (planted >= 10) return;
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Building Placement, Deconstruct, Instadestroy, Road Preview & Build
  // --------------------------------------------------------------------------

  canPlaceBuilding(seat, type, x, y, rot = 0) {
    const player = this.getPlayer(seat);
    const def = BUILDINGS[type];
    if (!player || player.defeated || !def || type === 'base') {
      return { ok: false, reason: 'Invalid building or player.' };
    }

    const { w, h } = getRotatedFootprint(def, rot);
    let baseElev = null;
    let inFriendlyTerritory = false;

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const tx = x + dx;
        const ty = y + dy;
        const t = getTile(this.map, tx, ty);
        if (!t) return { ok: false, reason: 'Out of map bounds.' };
        if (isWaterTile(t)) return { ok: false, reason: 'Cannot build on water.' };
        if (isSlopeTile(t)) return { ok: false, reason: 'Cannot build on slopes.' };
        if (baseElev === null) baseElev = t.elevation;
        else if (t.elevation !== baseElev) return { ok: false, reason: 'Terrain must be flat.' };
        if (t.buildingId != null) return { ok: false, reason: 'Tile occupied by another building.' };
        if (isRoadTile(t)) return { ok: false, reason: 'Cannot build on top of a road.' };
        if (isPowderBlocked(t)) return { ok: false, reason: 'Powder no-build zone active.' };
        if (isHardResourceNode(t)) return { ok: false, reason: 'Cannot build directly on mineral/oil deposit.' };
        const tTeam = getTerritoryTeam(t);
        if (tTeam > 0 && tTeam !== player.team) {
          return { ok: false, reason: 'Cannot build in enemy territory.' };
        }
        if (tTeam === player.team) inFriendlyTerritory = true;
      }
    }

    if (!inFriendlyTerritory) {
      return { ok: false, reason: 'Must build inside your team territory.' };
    }

    // Door tile must be walkable land
    const door = getBuildingDoorTile({ type, x, y, rot });
    const dt = getTile(this.map, door.x, door.y);
    if (!dt || isWaterTile(dt)) {
      return { ok: false, reason: 'Building entrance cannot face water.' };
    }

    if (!this.canAfford(seat, def.cost)) {
      return { ok: false, reason: 'Insufficient resources in Main Base.' };
    }

    return { ok: true };
  }

  placeBuilding(seat, type, x, y, rot = 0) {
    const check = this.canPlaceBuilding(seat, type, x, y, rot);
    if (!check.ok) return check;

    const player = this.getPlayer(seat);
    const def = BUILDINGS[type];
    this.consumeBaseResources(seat, def.cost);

    const b = this._createBuildingObject({
      type,
      owner: seat,
      team: player.team,
      x,
      y,
      rot,
      state: 'blueprint',
      buildProgress: 0
    });

    const access = getBuildingAccessTiles(this.map, b);
    b.autoRoadPending = !access.some(a => a.isRoad);

    this._addBuilding(b);
    this._stampBuildingOnMap(b);
    this._territoryDirty = true;
    this._fogDirty = true;

    return { ok: true, building: b };
  }

  setBuildingPriority(seat, buildingId, priority) {
    const b = this.getBuilding(buildingId);
    if (!b || b.owner !== seat) return { ok: false, reason: 'Building not owned.' };
    b.priority = Math.max(1, Math.min(5, Math.round(priority)));
    return { ok: true, priority: b.priority };
  }

  setRobotProduction(seat, buildingId, robotType) {
    const b = this.getBuilding(buildingId);
    if (!b || b.owner !== seat || b.type !== 'robotFactory') {
      return { ok: false, reason: 'Invalid Robot Factory.' };
    }
    if (!ROBOT_TYPES[robotType]) {
      return { ok: false, reason: 'Unknown robot class.' };
    }
    b.robotQueueType = robotType;
    // Ensure input keys exist for the chosen robot's cost
    for (const res of Object.keys(ROBOT_TYPES[robotType].cost)) {
      if (b.inputs[res] == null) b.inputs[res] = 0.0;
    }
    return { ok: true, robotQueueType: robotType };
  }

  deconstructBuilding(seat, buildingId) {
    const b = this.getBuilding(buildingId);
    if (!b || b.owner !== seat) return { ok: false, reason: 'Building not owned.' };
    if (b.type === 'base') return { ok: false, reason: 'Cannot deconstruct Main Base.' };
    if (b.state === 'deconstructing') return { ok: false, reason: 'Already deconstructing.' };

    b.state = 'deconstructing';
    if (b.buildProgress <= 0) {
      b.buildProgress = 0.05; // Quick builder tap to finalize
    }
    return { ok: true, building: b };
  }

  instadestroyBuilding(seat, buildingId) {
    const b = this.getBuilding(buildingId);
    const player = this.getPlayer(seat);
    if (!b || !player || b.owner !== seat) return { ok: false, reason: 'Building not owned.' };
    if (b.type === 'base') return { ok: false, reason: 'Cannot instadestroy Main Base.' };

    const def = BUILDINGS[b.type];
    const { w, h } = getRotatedFootprint(def, b.rot);
    const bx = b.x;
    const by = b.y;

    this.removeBuilding(b.id);
    this._stampPowderZone(bx, by, w, h, player.powder, POWDER_DURATION_SEC);

    this.effects.push({
      type: 'powderBurst',
      x: bx + w / 2,
      y: by + h / 2,
      color: player.powder,
      timer: 0.8,
      maxTimer: 0.8
    });

    return { ok: true };
  }

  previewRoadPath(seat, startX, startY, endX, endY) {
    const player = this.getPlayer(seat);
    if (!player || player.defeated) {
      return { path: [], newTiles: 0, cementCost: 0, canAfford: false };
    }

    const path = findRoadPath(
      this.map,
      { x: startX, y: startY },
      { x: endX, y: endY },
      player.team,
      true
    );

    if (path.length === 0) {
      return { path: [], newTiles: 0, cementCost: 0, canAfford: false };
    }

    let newTiles = 0;
    for (const pt of path) {
      const t = getTile(this.map, pt.x, pt.y);
      if (t && !(isRoadTile(t) && getRoadTeam(t) === player.team)) {
        newTiles++;
      }
    }

    const cementCost = roundDec(newTiles * ROAD_CEMENT_COST);
    const canAfford = cementCost <= 0 || this.canAfford(seat, { cement: cementCost });
    return { path, newTiles, cementCost, canAfford };
  }

  buildRoad(seat, startX, startY, endX, endY) {
    const player = this.getPlayer(seat);
    if (!player || player.defeated) return { ok: false, reason: 'Invalid player.' };

    const preview = this.previewRoadPath(seat, startX, startY, endX, endY);
    if (preview.path.length === 0) {
      return { ok: false, reason: 'No valid road path found.' };
    }
    if (!preview.canAfford) {
      return { ok: false, reason: `Need ${preview.cementCost.toFixed(1)} Cement.` };
    }

    if (preview.cementCost > 0) {
      this.consumeBaseResources(seat, { cement: preview.cementCost });
    }

    for (const pt of preview.path) {
      const t = getTile(this.map, pt.x, pt.y);
      if (t && !(isRoadTile(t) && getRoadTeam(t) === player.team)) {
        this._stampRoadTile(pt.x, pt.y, seat, player.team);
      }
    }

    return {
      ok: true,
      path: preview.path,
      newTiles: preview.newTiles,
      cementCost: preview.cementCost
    };
  }

  removeRoadTile(seat, x, y) {
    const player = this.getPlayer(seat);
    if (!player || player.defeated) {
      return { ok: false, reason: 'Invalid player.' };
    }

    const tx = Math.floor(x);
    const ty = Math.floor(y);
    const t = getTile(this.map, tx, ty);
    if (!t) {
      return { ok: false, reason: 'Out of map bounds.' };
    }
    if (!isRoadTile(t) || getRoadTeam(t) !== player.team) {
      return { ok: false, reason: 'No allied road on this tile.' };
    }

    // Clear road tile ownership & flags
    t.road = false;
    t.hasRoad = false;
    t.roadOwner = null;
    t.roadTeam = null;

    // Refund exact 0.05 Cement (50% of road cost) to player's Main Base
    const base = this.getPlayerBase(seat);
    const refund = 0.05;
    if (base && base.outputs) {
      base.outputs.cement = Math.round(
        Math.min(BASE_MAX_BUFFER, (base.outputs.cement || 0) + refund) * 100
      ) / 100;
    }

    // Update road connectivity on adjacent allied buildings
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.team !== player.team) continue;
      const def = BUILDINGS[b.type];
      if (!def) continue;
      const { w, h } = getRotatedFootprint(def, b.rot || 0);
      const isAdjacent =
        (tx >= b.x - 1 && tx <= b.x + w && ty >= b.y - 1 && ty <= b.y + h) &&
        !(tx >= b.x && tx < b.x + w && ty >= b.y && ty < b.y + h);
      if (isAdjacent) {
        const access = getBuildingAccessTiles(this.map, b);
        const hasRoad = access.some(a => a.isRoad);
        b.autoRoadPending = !hasRoad;
        b._disconnectedByRoadRemoval = !hasRoad;
      }
    }

    // Clear invalid paths on active carriers/robots traversing this tile so they repath immediately
    for (let i = 0; i < this.robots.length; i++) {
      const r = this.robots[i];
      if (r.state === 'garrisoned' || !r.path || r.pathIndex >= r.path.length) continue;

      let usesRemovedTile = false;
      for (let p = r.pathIndex; p < r.path.length; p++) {
        if (r.path[p].x === tx && r.path[p].y === ty) {
          usesRemovedTile = true;
          break;
        }
      }
      if (!usesRemovedTile) continue;

      const oldLast = r.path[r.path.length - 1];
      r.path = [];
      r.pathIndex = 0;

      if (r.task) {
        let repathed = false;
        if (r.task.type === 'carrier') {
          const targetId = r.task.stage === 'pickup' ? r.task.sourceId : r.task.destId;
          const targetB = this.getBuilding(targetId);
          repathed = Boolean(targetB && this._routeRobotToBuildingDoor(r, targetB));
        } else if (r.task.type === 'build' || r.task.type === 'garrison' || r.task.type === 'charge') {
          const targetB = this.getBuilding(r.task.buildingId);
          repathed = Boolean(targetB && this._routeRobotToBuildingDoor(r, targetB));
        } else if (r.task.type === 'gather') {
          if (r.task.stage === 'toNode') {
            repathed = this._routeRobotToTile(r, r.task.nodeX, r.task.nodeY);
          } else if (r.task.stage === 'return') {
            const targetB = this.getBuilding(r.task.buildingId);
            repathed = Boolean(targetB && this._routeRobotToBuildingDoor(r, targetB));
          }
        } else if (r.task.type === 'technician') {
          if (r.task.mode === 'repair') {
            const targetB = this.getBuilding(r.task.targetId);
            repathed = Boolean(targetB && this._routeRobotToBuildingDoor(r, targetB));
          } else if (r.task.mode === 'chargeRobot') {
            const targetR = this.getRobot(r.task.targetId);
            repathed = Boolean(targetR && this._routeRobotToTile(r, targetR.x, targetR.y));
          }
        }
        if (!repathed) {
          r.task = null;
          r.state = 'idle';
        }
      } else if (oldLast) {
        this._routeRobotToTile(r, oldLast.x, oldLast.y, r.type === 'battle');
      }
    }

    return { ok: true, x: tx, y: ty, refund };
  }

  // --------------------------------------------------------------------------
  // Unified Command Processor
  // --------------------------------------------------------------------------

  applyCommand(seat, cmd) {
    if (!cmd || typeof cmd.type !== 'string') {
      return { ok: false, reason: 'Malformed command.' };
    }
    const player = this.getPlayer(seat);
    if (!player) return { ok: false, reason: 'Unknown seat.' };
    if (this.gameOver && cmd.type !== 'surrender') {
      return { ok: false, reason: 'Match is already over.' };
    }

    switch (cmd.type) {
      case 'placeBuilding': {
        const bType = cmd.buildingType || cmd.building;
        return this.placeBuilding(seat, bType, cmd.x, cmd.y, cmd.rot || 0);
      }
      case 'buildRoad': {
        const sx = cmd.startX != null ? cmd.startX : cmd.from?.x;
        const sy = cmd.startY != null ? cmd.startY : cmd.from?.y;
        const ex = cmd.endX != null ? cmd.endX : cmd.to?.x;
        const ey = cmd.endY != null ? cmd.endY : cmd.to?.y;
        return this.buildRoad(seat, sx, sy, ex, ey);
      }
      case 'removeRoad': {
        const rx = cmd.x != null ? cmd.x : cmd.tile?.x;
        const ry = cmd.y != null ? cmd.y : cmd.tile?.y;
        return this.removeRoadTile(seat, rx, ry);
      }
      case 'setPriority':
        return this.setBuildingPriority(seat, cmd.buildingId, cmd.priority);
      case 'deconstruct':
        return this.deconstructBuilding(seat, cmd.buildingId);
      case 'instadestroy':
        return this.instadestroyBuilding(seat, cmd.buildingId);
      case 'setRobotProduction':
        return this.setRobotProduction(seat, cmd.buildingId, cmd.robotType);
      case 'battleAttack':
        if (typeof dispatchBattleAttack === 'function') {
          return dispatchBattleAttack(this, seat, cmd.targetBuildingId, cmd.count);
        }
        return { ok: false, reason: 'Combat module unavailable.' };
      case 'fireBigRocket':
        if (typeof fireBigRocket === 'function') {
          return fireBigRocket(this, seat, cmd.targetBuildingId);
        }
        return { ok: false, reason: 'Combat module unavailable.' };
      case 'surrender': {
        player.defeated = true;
        if (player.baseId != null) {
          this.removeBuilding(player.baseId);
          player.baseId = null;
        }
        this.pushEvent(seat, 'surrender', `${player.name} surrendered.`);
        if (typeof checkVictoryConditions === 'function') {
          checkVictoryConditions(this);
        } else {
          this._fallbackVictoryCheck();
        }
        return { ok: true };
      }
      default:
        return { ok: false, reason: `Unknown command type: ${cmd.type}` };
    }
  }

  // --------------------------------------------------------------------------
  // Deterministic Fixed-Timestep Simulation Loop
  // --------------------------------------------------------------------------

  step(dt = TICK_DT) {
    if (this.paused || this.gameOver) return;

    this.simTime += dt;
    this.tick++;

    // 1. Step resource regrow & colored powder timers on map
    if (this.map && typeof this.map.stepNodesAndPowder === 'function') {
      this.map.stepNodesAndPowder(dt);
    } else {
      this._fallbackStepNodesAndPowder(dt);
    }

    // 2. Step buildings (production, passive extraction, robot factory, charging)
    this._stepBuildings(dt);

    // 3. Build single-lane road occupancy snapshot for this tick
    this._buildRoadOccupancy();

    // 4. Step robots (dispatch, movement, single-lane queuing, battery, tasks)
    this._stepRobots(dt);

    // 5. Step combat (Radar auto-defense, Battle Robots, Big Rockets, Victory)
    if (typeof stepCombat === 'function') {
      stepCombat(this, dt);
    } else {
      this._fallbackVictoryCheck();
    }

    // 6. Step transient VFX effects
    for (let i = this.effects.length - 1; i >= 0; i--) {
      this.effects[i].timer -= dt;
      if (this.effects[i].timer <= 0) {
        this.effects.splice(i, 1);
      }
    }

    // 7. Territory & Fog of War updates
    if (this._territoryDirty) {
      this.recomputeTerritory();
      this._territoryDirty = false;
      this._fogDirty = true;
    }
    this._fogTimer += dt;
    if (this._fogDirty || this._fogTimer >= 0.4) {
      this.recomputeFog();
      this._fogDirty = false;
      this._fogTimer = 0;
    }
  }

  _fallbackStepNodesAndPowder(dt) {
    if (!this.map || !this.map.tiles) return;
    const tiles = this.map.tiles;
    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      if (t.powderTimer > 0) {
        t.powderTimer = Math.max(0, t.powderTimer - dt);
        if (t.powderTimer === 0) t.powderColor = null;
      }
      if (t.regrowTimer > 0) {
        t.regrowTimer -= dt;
        if (t.regrowTimer <= 0 && t.regrowNode) {
          t.regrowTimer = 0;
          if (!t.buildingId && !isRoadTile(t)) {
            t.node = t.regrowNode;
          }
          t.regrowNode = null;
        }
      }
    }
  }

  _fallbackVictoryCheck() {
    const aliveTeams = new Set();
    for (const p of this.players) {
      if (!p.defeated && p.baseId != null && this.getBuilding(p.baseId)) {
        aliveTeams.add(p.team);
      } else if (!p.defeated && (p.baseId == null || !this.getBuilding(p.baseId))) {
        p.defeated = true;
      }
    }
    if (aliveTeams.size === 1) {
      this.winnerTeam = [...aliveTeams][0];
      this.gameOver = true;
    } else if (aliveTeams.size === 0) {
      this.winnerTeam = 0;
      this.gameOver = true;
    }
  }

  // --------------------------------------------------------------------------
  // Building Tick Logic
  // --------------------------------------------------------------------------

  _stepBuildings(dt) {
    for (let i = 0; i < this.buildings.length; i++) {
      const b = this.buildings[i];
      if (b.state !== 'active') continue;
      const def = BUILDINGS[b.type];
      if (!def) continue;

      // Charging Station & Main Base recharge nearby robots
      if (b.type === 'chargingStation' || b.type === 'base') {
        const center = getBuildingCenter(b);
        const radius = def.chargeRadius || 5;
        const rate = def.chargeRate || 0.35;
        const rSq = radius * radius;
        for (let j = 0; j < this.robots.length; j++) {
          const r = this.robots[j];
          if (r.team !== b.team || r.battery >= 1.0) continue;
          if (distSq(r.x, r.y, center.x, center.y) <= rSq) {
            r.battery = Math.min(1.0, r.battery + rate * dt);
          }
        }
      }

      // Military Station: reload garrisoned Battle Robots from smallAmmo buffer
      if (b.type === 'militaryStation' && b.garrisonIds.length > 0) {
        for (let gi = b.garrisonIds.length - 1; gi >= 0; gi--) {
          const rid = b.garrisonIds[gi];
          const r = this.getRobot(rid);
          if (!r || r.dead || r.state !== 'garrisoned') {
            b.garrisonIds.splice(gi, 1);
            continue;
          }
          r.battery = Math.min(1.0, r.battery + 0.25 * dt);
          const curAmmo = r.ammo !== undefined ? r.ammo : (r.ammoShots || 0);
          if (curAmmo < AMMO_SHOTS_PER_UNIT && (b.inputs.smallAmmo || 0) >= 1.0) {
            b.inputs.smallAmmo = roundDec(b.inputs.smallAmmo - 1.0);
            r.ammo = AMMO_SHOTS_PER_UNIT;
            r.ammoShots = AMMO_SHOTS_PER_UNIT;
          }
        }
      }

      // Resource Extractors: slow autonomous extraction (30% speed) when no specialist is actively working
      if (def.harvests && def.output) {
        const hasRoom = this._hasOutputRoom(b, def.output);
        if (hasRoom) {
          const nodeTile = this._findNearbyResourceNode(b, def.harvests, 5);
          if (nodeTile) {
            b.cycleTimer += dt * 0.3;
            if (b.cycleTimer >= def.cycleSec) {
              b.cycleTimer -= def.cycleSec;
              this._harvestNodeTile(nodeTile, b, def);
            }
          }
        }
        continue;
      }

      // Robot Factory
      if (def.producesRobots) {
        const rType = b.robotQueueType || 'carrier';
        const rDef = ROBOT_TYPES[rType];
        if (!rDef) continue;
        if (this.getPlayerRobots(b.owner).length >= MAX_ROBOTS_PER_PLAYER) continue;

        if (this._hasInputs(b, rDef.cost)) {
          b.cycleTimer += dt;
          if (b.cycleTimer >= def.cycleSec) {
            b.cycleTimer -= def.cycleSec;
            this._consumeInputs(b, rDef.cost);
            const access = getBuildingAccessTiles(this.map, b);
            const spawnSpot = access[0] || getBuildingDoorTile(b);
            const spawned = this.spawnRobot(b.owner, rType, spawnSpot.x + 0.5, spawnSpot.y + 0.5);
            const p = this.getPlayer(b.owner);
            if (spawned && p) p.totalStats.robotsBuilt++;
          }
        }
        continue;
      }

      // Factories (inputs -> output)
      if (def.inputs && def.output && Object.keys(def.output).length > 0) {
        if (this._hasInputs(b, def.inputs) && this._hasOutputRoom(b, def.output)) {
          b.cycleTimer += dt;
          if (b.cycleTimer >= def.cycleSec) {
            b.cycleTimer -= def.cycleSec;
            this._consumeInputs(b, def.inputs);
            for (const [res, amt] of Object.entries(def.output)) {
              b.outputs[res] = roundDec(Math.min(MAX_BUFFER, (b.outputs[res] || 0) + amt));
            }
          }
        }
      }
    }
  }

  _hasInputs(b, reqs) {
    if (!reqs) return true;
    for (const [res, amt] of Object.entries(reqs)) {
      if ((b.inputs[res] || 0) + 1e-6 < amt) return false;
    }
    return true;
  }

  _consumeInputs(b, reqs) {
    for (const [res, amt] of Object.entries(reqs)) {
      b.inputs[res] = roundDec(Math.max(0, (b.inputs[res] || 0) - amt));
    }
  }

  _hasOutputRoom(b, output) {
    for (const [res, amt] of Object.entries(output)) {
      if ((b.outputs[res] || 0) + amt > MAX_BUFFER + 1e-6) return false;
    }
    return true;
  }

  _findNearbyResourceNode(b, nodeType, radius = 5) {
    const center = getBuildingCenter(b);
    const cx = Math.floor(center.x);
    const cy = Math.floor(center.y);
    let best = null;
    let bestD = Infinity;

    for (let dy = -radius; dy <= radius; dy++) {
      for (let dx = -radius; dx <= radius; dx++) {
        const tx = cx + dx;
        const ty = cy + dy;
        const t = getTile(this.map, tx, ty);
        if (!t || t.node !== nodeType) continue;
        if (nodeType === RESOURCE_NODES.OIL && t.nodeAmount != null && t.nodeAmount <= 0) continue;
        const d = distSq(tx + 0.5, ty + 0.5, center.x, center.y);
        if (d <= radius * radius && d < bestD) {
          bestD = d;
          best = { x: tx, y: ty, tile: t };
        }
      }
    }
    return best;
  }

  _harvestNodeTile(nodeInfo, b, def) {
    const t = nodeInfo.tile;
    if (typeof this.map.harvestNode === 'function') {
      const harvested = this.map.harvestNode(nodeInfo.x, nodeInfo.y, 1.0);
      if (harvested <= 0) return;
    } else if (t.node === RESOURCE_NODES.OIL) {
      if (t.nodeAmount != null) {
        t.nodeAmount = Math.max(0, t.nodeAmount - 1);
        if (t.nodeAmount <= 0) {
          t.node = RESOURCE_NODES.NONE;
        }
      }
    } else if (t.node === RESOURCE_NODES.TREE) {
      t.node = RESOURCE_NODES.NONE;
      t.regrowNode = RESOURCE_NODES.TREE;
      t.regrowTimer = 25;
    } else if (t.node === RESOURCE_NODES.CROP) {
      t.node = RESOURCE_NODES.NONE;
      t.regrowNode = RESOURCE_NODES.CROP;
      t.regrowTimer = 14;
    }

    const p = this.getPlayer(b.owner);
    for (const [res, amt] of Object.entries(def.output)) {
      b.outputs[res] = roundDec(Math.min(MAX_BUFFER, (b.outputs[res] || 0) + amt));
      if (p) p.totalStats.resourcesGathered = roundDec(p.totalStats.resourcesGathered + amt);
    }
  }

  // --------------------------------------------------------------------------
  // Two-Lane Right-Hand Road Occupancy & Robot Tick Logic
  // --------------------------------------------------------------------------

  _buildRoadOccupancy() {
    this._roadOccupancy.clear();
    for (let i = 0; i < this.robots.length; i++) {
      const r = this.robots[i];
      if (r.state === 'garrisoned') continue;
      const tx = Math.floor(r.x);
      const ty = Math.floor(r.y);
      const t = getTile(this.map, tx, ty);
      if (!t || !isRoadTile(t)) continue;

      let dirX = 0;
      let dirY = 0;
      if (r.path && r.pathIndex < r.path.length) {
        const wp = r.path[r.pathIndex];
        if (wp.x !== tx || wp.y !== ty) {
          const len = Math.hypot(wp.x - tx, wp.y - ty) || 1;
          dirX = (wp.x - tx) / len;
          dirY = (wp.y - ty) / len;
        } else if (r.pathIndex + 1 < r.path.length) {
          const nwp = r.path[r.pathIndex + 1];
          const len = Math.hypot(nwp.x - tx, nwp.y - ty) || 1;
          dirX = (nwp.x - tx) / len;
          dirY = (nwp.y - ty) / len;
        } else {
          dirX = r.dirX || 0;
          dirY = r.dirY || 0;
        }
      }

      const key = tileKey(tx, ty);
      let list = this._roadOccupancy.get(key);
      if (!list) {
        list = [];
        this._roadOccupancy.set(key, list);
      }
      list.push({ id: r.id, dirX, dirY });
    }
  }

  _stepRobots(dt) {
    for (let i = 0; i < this.robots.length; i++) {
      const r = this.robots[i];
      if (r.state === 'garrisoned') continue;

      if (r.fireCooldown > 0) {
        r.fireCooldown = Math.max(0, r.fireCooldown - dt);
      }

      // Battle robots in active attack mode are controlled by combat.js
      if (r.type === 'battle' && r.state === 'attacking') {
        if (r.path && r.pathIndex < r.path.length) {
          this._moveRobotAlongPath(r, dt);
        }
        continue;
      }

      // Auto-charging check when battery < 20% and idle
      if (r.state === 'idle' && r.battery < BATTERY_LOW_THRESHOLD) {
        if (this._assignChargeTask(r)) continue;
      }

      // Execute active charging task
      if (r.task && r.task.type === 'charge') {
        this._stepChargeTask(r, dt);
        continue;
      }

      // Dispatch idle robots by class
      if (r.state === 'idle' || !r.task) {
        switch (r.type) {
          case 'carrier':
            this._assignCarrierTask(r);
            break;
          case 'builder':
            this._assignBuilderTask(r);
            break;
          case 'harvester':
            this._assignGathererTask(r, HARVESTER_BUILDINGS);
            break;
          case 'miner':
            this._assignGathererTask(r, MINER_BUILDINGS);
            break;
          case 'charger':
            this._assignTechnicianTask(r);
            break;
          case 'battle':
            this._assignBattleGarrisonTask(r);
            break;
        }
      }

      // Step active task
      if (r.task) {
        switch (r.task.type) {
          case 'carrier':
            this._stepCarrierTask(r, dt);
            break;
          case 'build':
            this._stepBuilderTask(r, dt);
            break;
          case 'gather':
            this._stepGathererTask(r, dt);
            break;
          case 'technician':
            this._stepTechnicianTask(r, dt);
            break;
          case 'garrison':
            this._stepBattleGarrisonTask(r, dt);
            break;
        }
      }
    }
  }

  _moveRobotAlongPath(r, dt) {
    if (r.phaseTimer > 0) {
      r.phaseTimer = Math.max(0, r.phaseTimer - dt);
    }

    if (!r.path || r.pathIndex >= r.path.length) {
      r.vx = 0;
      r.vy = 0;
      r.stuckTimer = 0;
      const decay = Math.min(1, dt * 8);
      r.laneOffsetX = (r.laneOffsetX || 0) * (1 - decay);
      r.laneOffsetY = (r.laneOffsetY || 0) * (1 - decay);
      return true; // arrived
    }

    const wp = r.path[r.pathIndex];
    const targetX = wp.x + 0.5;
    const targetY = wp.y + 0.5;

    const curTx = Math.floor(r.x);
    const curTy = Math.floor(r.y);
    const curTile = getTile(this.map, curTx, curTy);
    const nextTile = getTile(this.map, wp.x, wp.y);

    // Compute normalized heading vector (moveDx, moveDy)
    let moveDx = 0;
    let moveDy = 0;
    if (wp.x !== curTx || wp.y !== curTy) {
      const len = Math.hypot(wp.x - curTx, wp.y - curTy) || 1;
      moveDx = (wp.x - curTx) / len;
      moveDy = (wp.y - curTy) / len;
    } else if (r.pathIndex + 1 < r.path.length) {
      const nwp = r.path[r.pathIndex + 1];
      const len = Math.hypot(nwp.x - curTx, nwp.y - curTy) || 1;
      moveDx = (nwp.x - curTx) / len;
      moveDy = (nwp.y - curTy) / len;
    } else {
      const dx0 = targetX - r.x;
      const dy0 = targetY - r.y;
      const d0 = Math.hypot(dx0, dy0);
      if (d0 > 0.01) {
        moveDx = dx0 / d0;
        moveDy = dy0 / d0;
      } else {
        moveDx = r.dirX || 0;
        moveDy = r.dirY || 0;
      }
    }
    r.dirX = moveDx;
    r.dirY = moveDy;

    // Two-lane right-hand road offset (+0.22 tiles to the right of heading vector)
    const onRoad = Boolean((curTile && isRoadTile(curTile)) || (nextTile && isRoadTile(nextTile)));
    const targetOffX = onRoad ? (-moveDy * LANE_OFFSET) : 0;
    const targetOffY = onRoad ? (moveDx * LANE_OFFSET) : 0;
    const laneLerp = Math.min(1, dt * 10);
    r.laneOffsetX = (r.laneOffsetX || 0) + (targetOffX - (r.laneOffsetX || 0)) * laneLerp;
    r.laneOffsetY = (r.laneOffsetY || 0) + (targetOffY - (r.laneOffsetY || 0)) * laneLerp;

    // Two-lane road traffic queuing check:
    // ONLY queue behind another robot moving in the SAME direction (dot > 0.5) on the same lane tile.
    // Opposite-direction traffic passes smoothly in the opposing lane without blocking!
    if ((r.phaseTimer || 0) <= 0 && (wp.x !== curTx || wp.y !== curTy) && nextTile && isRoadTile(nextTile)) {
      const occupants = this._roadOccupancy.get(tileKey(wp.x, wp.y));
      if (occupants && occupants.length > 0) {
        let blockedSameLane = false;
        for (let k = 0; k < occupants.length; k++) {
          const occ = occupants[k];
          if (occ.id === r.id) continue;
          const dot = occ.dirX * moveDx + occ.dirY * moveDy;
          if (dot > 0.5) {
            blockedSameLane = true;
            break;
          }
        }

        if (blockedSameLane) {
          r.stuckTimer = (r.stuckTimer || 0) + dt;
          if (r.stuckTimer > DEADLOCK_WATCHDOG_SEC) {
            // 2.0-second deadlock watchdog: smoothly sidestep/phase past obstruction for 1.2s
            r.phaseTimer = DEADLOCK_PHASE_SEC;
            r.stuckTimer = 0;
          } else {
            r.vx = 0;
            r.vy = 0;
            return false;
          }
        } else {
          r.stuckTimer = 0;
        }
      } else {
        r.stuckTimer = 0;
      }
    } else {
      r.stuckTimer = 0;
    }

    // Effective speed with road bonus & 0% battery crawl mode
    const def = ROBOT_TYPES[r.type];
    let speed = def.speed;
    if (curTile && isRoadTile(curTile) && (getRoadTeam(curTile) === 0 || getRoadTeam(curTile) === r.team)) {
      speed *= 1.25;
    } else {
      speed *= 0.75;
    }
    if (r.battery <= 0) {
      speed *= BATTERY_CRAWL_MULT;
    }

    const dx = targetX - r.x;
    const dy = targetY - r.y;
    const d = Math.hypot(dx, dy);
    const stepDist = speed * dt;

    // Drain battery while moving
    r.battery = Math.max(0, r.battery - def.batteryDrain * dt);

    if (d <= stepDist || d < 0.02) {
      r.x = targetX;
      r.y = targetY;
      r.pathIndex++;
      if (r.pathIndex >= r.path.length) {
        r.vx = 0;
        r.vy = 0;
        return true;
      }
      return false;
    }

    const nx = dx / d;
    const ny = dy / d;
    r.vx = nx * speed;
    r.vy = ny * speed;
    r.facing = Math.atan2(ny, nx);
    r.x += nx * stepDist;
    r.y += ny * stepDist;
    return false;
  }

  _routeRobotToTile(r, goalX, goalY, allowEnemyTerritory = false) {
    const path = findRobotPath(
      this.map,
      { x: r.x, y: r.y },
      { x: goalX, y: goalY },
      r.team,
      allowEnemyTerritory
    );
    if (path.length === 0) return false;
    r.path = path;
    r.pathIndex = 0;
    r.state = 'moving';
    return true;
  }

  _routeRobotToBuildingDoor(r, b) {
    const accessTiles = getBuildingAccessTiles(this.map, b);
    if (accessTiles.length === 0) {
      const door = getBuildingDoorTile(b);
      return this._routeRobotToTile(r, door.x, door.y);
    }

    const curTx = Math.floor(r.x);
    const curTy = Math.floor(r.y);
    // If robot is already standing on any valid perimeter tile of this building, arrive immediately
    for (let i = 0; i < accessTiles.length; i++) {
      if (accessTiles[i].x === curTx && accessTiles[i].y === curTy) {
        r.path = [{ x: curTx, y: curTy }];
        r.pathIndex = 0;
        r.state = 'moving';
        return true;
      }
    }

    // Prefer nearest allied road tiles on the building perimeter, then nearest walkable land tiles
    const roadCandidates = [];
    const landCandidates = [];
    for (let i = 0; i < accessTiles.length; i++) {
      const a = accessTiles[i];
      const d = distSq(r.x, r.y, a.x + 0.5, a.y + 0.5);
      if (a.isRoad) roadCandidates.push({ x: a.x, y: a.y, d });
      else landCandidates.push({ x: a.x, y: a.y, d });
    }
    roadCandidates.sort((a, b2) => a.d - b2.d);
    landCandidates.sort((a, b2) => a.d - b2.d);

    const ordered = [
      ...roadCandidates.slice(0, 4),
      ...landCandidates.slice(0, 4)
    ];
    for (let i = 0; i < ordered.length; i++) {
      if (this._routeRobotToTile(r, ordered[i].x, ordered[i].y)) {
        return true;
      }
    }
    return false;
  }

  // --------------------------------------------------------------------------
  // Auto-Charging Task
  // --------------------------------------------------------------------------

  _assignChargeTask(r) {
    let best = null;
    let bestD = Infinity;
    for (const b of this.buildings) {
      if (b.state !== 'active' || b.team !== r.team) continue;
      if (b.type !== 'chargingStation' && b.type !== 'base') continue;
      const c = getBuildingCenter(b);
      const d = distSq(r.x, r.y, c.x, c.y);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (!best) return false;
    if (!this._routeRobotToBuildingDoor(r, best)) return false;
    r.task = { type: 'charge', buildingId: best.id };
    r.state = 'charging';
    return true;
  }

  _stepChargeTask(r, dt) {
    const b = this.getBuilding(r.task.buildingId);
    if (!b || b.state !== 'active') {
      r.task = null;
      r.state = 'idle';
      return;
    }
    if (r.battery >= 0.98) {
      r.battery = 1.0;
      r.task = null;
      r.state = 'idle';
      return;
    }
    const arrived = this._moveRobotAlongPath(r, dt);
    if (arrived) {
      r.state = 'charging';
      // Ensure charging even at door tile
      const rate = (BUILDINGS[b.type].chargeRate || 0.35);
      r.battery = Math.min(1.0, r.battery + rate * 0.25 * dt);
    }
  }

  // --------------------------------------------------------------------------
  // Smart Main Base Carrier Dispatch + Return-Trip Detour
  // --------------------------------------------------------------------------

  _getInFlightInput(buildingId, resId) {
    let total = 0;
    for (const r of this.robots) {
      if (r.type === 'carrier' && r.task && r.task.type === 'carrier') {
        if (r.task.destId === buildingId && r.task.resource === resId) {
          total += r.task.amount || 0;
        }
      }
    }
    return total;
  }

  _getInFlightOutput(buildingId, resId) {
    let total = 0;
    for (const r of this.robots) {
      if (r.type === 'carrier' && r.task && r.task.type === 'carrier') {
        if (r.task.stage === 'pickup' && r.task.sourceId === buildingId && r.task.resource === resId) {
          total += r.task.amount || 0;
        }
      }
    }
    return total;
  }

  _assignCarrierTask(r) {
    const base = this.getPlayerBase(r.owner);
    if (!base) return false;

    // If carrier already holds cargo, deliver it to Base
    if (r.carry && r.carry.amount > 0) {
      if (this._routeRobotToBuildingDoor(r, base)) {
        r.task = {
          type: 'carrier',
          stage: 'deliver',
          sourceId: null,
          destId: base.id,
          resource: r.carry.resource,
          amount: r.carry.amount
        };
        return true;
      }
      return false;
    }

    let bestJob = null;
    let bestScore = -Infinity;

    // 1. Check all active consumer buildings needing inputs (governed by 5-level priority!)
    for (const b of this.buildings) {
      if (b.state !== 'active' || b.owner !== r.owner || b.type === 'base') continue;
      const reqInputs = getRequiredInputs(b);
      if (!reqInputs) continue;

      for (const [resId, cycleNeed] of Object.entries(reqInputs)) {
        const current = b.inputs[resId] || 0;
        const inFlight = this._getInFlightInput(b.id, resId);
        const desired = cycleNeed > 0
          ? Math.min(MAX_BUFFER, Math.max(cycleNeed * 2, 2.0))
          : MAX_BUFFER; // MilitaryStation smallAmmo / RocketStation bigRocket
        const deficit = roundDec(desired - (current + inFlight));
        if (deficit < 0.5) continue;

        const wantAmt = roundDec(Math.min(deficit, 1.5, MAX_BUFFER - current));
        if (wantAmt < 0.5) continue;

        // Find best source (friendly producer output or Base)
        const source = this._findBestResourceSource(r, resId, wantAmt);
        if (!source) continue;

        const bc = getBuildingCenter(b);
        const d = dist(r.x, r.y, bc.x, bc.y);
        // Priority (1..5) strictly dominates ordering
        const score = b.priority * 200 + (deficit / MAX_BUFFER) * 30 - d * 0.8;
        if (score > bestScore) {
          bestScore = score;
          bestJob = {
            sourceId: source.building.id,
            destId: b.id,
            resource: resId,
            amount: roundDec(Math.min(wantAmt, source.avail))
          };
        }
      }
    }

    // 2. Check all active producers with ready outputs (>= 1.0) to haul to Base
    for (const b of this.buildings) {
      if (b.state !== 'active' || b.owner !== r.owner || b.type === 'base') continue;
      const def = BUILDINGS[b.type];
      if (!def || !def.output) continue;

      for (const resId of Object.keys(def.output)) {
        const avail = roundDec((b.outputs[resId] || 0) - this._getInFlightOutput(b.id, resId));
        if (avail < 1.0) continue;
        if ((base.outputs[resId] || 0) >= BASE_MAX_BUFFER - 0.1) continue;

        const bc = getBuildingCenter(b);
        const d = dist(r.x, r.y, bc.x, bc.y);
        const score = b.priority * 140 + (avail / MAX_BUFFER) * 45 - d * 0.8;
        if (score > bestScore) {
          bestScore = score;
          bestJob = {
            sourceId: b.id,
            destId: base.id,
            resource: resId,
            amount: roundDec(Math.min(avail, 2.0))
          };
        }
      }
    }

    if (!bestJob) return false;

    const src = this.getBuilding(bestJob.sourceId);
    if (!src || !this._routeRobotToBuildingDoor(r, src)) return false;

    r.task = {
      type: 'carrier',
      stage: 'pickup',
      sourceId: bestJob.sourceId,
      destId: bestJob.destId,
      resource: bestJob.resource,
      amount: bestJob.amount
    };
    return true;
  }

  _findBestResourceSource(r, resId, wantAmt) {
    const base = this.getPlayerBase(r.owner);
    let best = null;
    let bestScore = -Infinity;

    // Check Base
    if (base) {
      const avail = roundDec((base.outputs[resId] || 0) - this._getInFlightOutput(base.id, resId));
      if (avail >= 0.5) {
        const c = getBuildingCenter(base);
        const score = 50 - dist(r.x, r.y, c.x, c.y);
        best = { building: base, avail: Math.min(wantAmt, avail) };
        bestScore = score;
      }
    }

    // Check friendly producers with output >= 1.0
    for (const b of this.buildings) {
      if (b.state !== 'active' || b.owner !== r.owner || b.type === 'base') continue;
      const avail = roundDec((b.outputs[resId] || 0) - this._getInFlightOutput(b.id, resId));
      if (avail < 1.0) continue;
      const c = getBuildingCenter(b);
      const score = 60 - dist(r.x, r.y, c.x, c.y);
      if (score > bestScore) {
        bestScore = score;
        best = { building: b, avail: Math.min(wantAmt, avail) };
      }
    }

    return best;
  }

  _tryReturnTripDetour(r) {
    const base = this.getPlayerBase(r.owner);
    if (!base || r.battery < BATTERY_LOW_THRESHOLD) return false;

    let best = null;
    let bestScore = -Infinity;

    for (const b of this.buildings) {
      if (b.state !== 'active' || b.owner !== r.owner || b.type === 'base') continue;
      const def = BUILDINGS[b.type];
      if (!def || !def.output) continue;

      const bc = getBuildingCenter(b);
      const d = dist(r.x, r.y, bc.x, bc.y);
      if (d > RETURN_DETOUR_RADIUS) continue;

      for (const resId of Object.keys(def.output)) {
        const avail = roundDec((b.outputs[resId] || 0) - this._getInFlightOutput(b.id, resId));
        if (avail < 1.0) continue;
        if ((base.outputs[resId] || 0) >= BASE_MAX_BUFFER - 0.1) continue;

        const score = b.priority * 100 + avail * 10 - d * 2;
        if (score > bestScore) {
          bestScore = score;
          best = { building: b, resource: resId, amount: roundDec(Math.min(avail, 2.0)) };
        }
      }
    }

    if (!best) return false;
    if (!this._routeRobotToBuildingDoor(r, best.building)) return false;

    r.task = {
      type: 'carrier',
      stage: 'pickup',
      sourceId: best.building.id,
      destId: base.id,
      resource: best.resource,
      amount: best.amount,
      isDetour: true
    };
    return true;
  }

  _stepCarrierTask(r, dt) {
    const task = r.task;
    const arrived = this._moveRobotAlongPath(r, dt);
    if (!arrived) return;

    if (task.stage === 'pickup') {
      const src = this.getBuilding(task.sourceId);
      const dest = this.getBuilding(task.destId);
      if (!src || !dest || src.state !== 'active' || dest.state !== 'active') {
        r.task = null;
        r.state = 'idle';
        return;
      }

      const avail = src.outputs[task.resource] || 0;
      const take = roundDec(Math.min(avail, task.amount));
      if (take < 0.1) {
        r.task = null;
        r.state = 'idle';
        return;
      }

      src.outputs[task.resource] = roundDec(Math.max(0, avail - take));
      r.carry = { resource: task.resource, amount: take };
      task.amount = take;
      task.stage = 'deliver';

      if (!this._routeRobotToBuildingDoor(r, dest)) {
        // Fallback: return to base
        const base = this.getPlayerBase(r.owner);
        if (base && this._routeRobotToBuildingDoor(r, base)) {
          task.destId = base.id;
        } else {
          r.task = null;
          r.state = 'idle';
        }
      }
      return;
    }

    if (task.stage === 'deliver') {
      const dest = this.getBuilding(task.destId);
      if (dest && dest.state === 'active' && r.carry) {
        if (dest.type === 'base') {
          this.addBaseResource(dest.owner, r.carry.resource, r.carry.amount);
        } else {
          const cur = dest.inputs[r.carry.resource] || 0;
          dest.inputs[r.carry.resource] = roundDec(Math.min(MAX_BUFFER, cur + r.carry.amount));
        }
        r.carry = null;
      }

      const wasDeliveredToNonBase = dest && dest.type !== 'base';
      r.task = null;
      r.state = 'idle';

      // Smart Return-Trip Detour!
      if (wasDeliveredToNonBase && r.battery >= BATTERY_LOW_THRESHOLD) {
        this._tryReturnTripDetour(r);
      }
    }
  }

  // --------------------------------------------------------------------------
  // Builder Robot Dispatch (5-Level Priority, Construct & 50% Refund Deconstruct)
  // --------------------------------------------------------------------------

  _assignBuilderTask(r) {
    let best = null;
    let bestScore = -Infinity;

    for (const b of this.buildings) {
      if (b.owner !== r.owner) continue;
      if (b.state !== 'blueprint' && b.state !== 'deconstructing') continue;

      let assignedCount = 0;
      for (const other of this.robots) {
        if (other.type === 'builder' && other.task && other.task.buildingId === b.id) {
          assignedCount++;
        }
      }

      const bc = getBuildingCenter(b);
      const d = dist(r.x, r.y, bc.x, bc.y);
      const score = b.priority * 200 - assignedCount * 45 - d;
      if (score > bestScore) {
        bestScore = score;
        best = b;
      }
    }

    if (!best) return false;
    if (!this._routeRobotToBuildingDoor(r, best)) return false;

    r.task = { type: 'build', buildingId: best.id };
    return true;
  }

  _stepBuilderTask(r, dt) {
    const b = this.getBuilding(r.task.buildingId);
    if (!b || (b.state !== 'blueprint' && b.state !== 'deconstructing')) {
      r.task = null;
      r.state = 'idle';
      return;
    }

    const arrived = this._moveRobotAlongPath(r, dt);
    if (!arrived) return;

    r.state = 'working';
    const def = BUILDINGS[b.type];
    const rDef = ROBOT_TYPES.builder;
    r.battery = Math.max(0, r.battery - rDef.batteryDrain * dt);
    const workMult = r.battery <= 0 ? BATTERY_CRAWL_MULT : 1.0;

    if (b.state === 'blueprint') {
      b.buildProgress = Math.min(1, b.buildProgress + (dt * workMult) / Math.max(1, def.buildTime));
      b.hp = Math.min(b.maxHp, Math.max(b.hp, Math.round(b.maxHp * b.buildProgress)));
      if (b.buildProgress >= 1) {
        b.state = 'active';
        b.buildProgress = 1;
        b.hp = b.maxHp;
        if (b.type === 'farm') {
          this._plantFarmCrops(b);
        }
        const p = this.getPlayer(b.owner);
        if (p) p.totalStats.buildingsBuilt++;
        this._territoryDirty = true;
        this._fogDirty = true;
        r.task = null;
        r.state = 'idle';
      }
    } else if (b.state === 'deconstructing') {
      const deconTime = Math.max(1.5, def.buildTime * 0.5);
      b.buildProgress = Math.max(0, b.buildProgress - (dt * workMult) / deconTime);
      if (b.buildProgress <= 0) {
        // Refund exact 50% (DECONSTRUCT_REFUND) of building cost to owner's Base
        if (def.cost) {
          for (const [res, amt] of Object.entries(def.cost)) {
            const refund = roundDec(amt * DECONSTRUCT_REFUND);
            if (refund > 0) this.addBaseResource(b.owner, res, refund);
          }
        }
        this.removeBuilding(b.id);
        r.task = null;
        r.state = 'idle';
      }
    }
  }

  // --------------------------------------------------------------------------
  // Harvester & Miner Robot Tasks
  // --------------------------------------------------------------------------

  _assignGathererTask(r, allowedTypes) {
    let best = null;
    let bestScore = -Infinity;

    for (const b of this.buildings) {
      if (b.state !== 'active' || b.owner !== r.owner || !allowedTypes.has(b.type)) continue;
      const def = BUILDINGS[b.type];
      if (!this._hasOutputRoom(b, def.output)) continue;
      const node = this._findNearbyResourceNode(b, def.harvests, 5);
      if (!node) continue;

      let assigned = 0;
      for (const other of this.robots) {
        if (other.type === r.type && other.task && other.task.buildingId === b.id) {
          assigned++;
        }
      }

      const bc = getBuildingCenter(b);
      const score = b.priority * 150 - assigned * 80 - dist(r.x, r.y, bc.x, bc.y);
      if (score > bestScore) {
        bestScore = score;
        best = { building: b, node };
      }
    }

    if (!best) return false;
    if (!this._routeRobotToTile(r, best.node.x, best.node.y)) return false;

    r.task = {
      type: 'gather',
      stage: 'toNode',
      buildingId: best.building.id,
      nodeX: best.node.x,
      nodeY: best.node.y,
      workTime: 0
    };
    return true;
  }

  _stepGathererTask(r, dt) {
    const task = r.task;
    const b = this.getBuilding(task.buildingId);
    if (!b || b.state !== 'active') {
      r.task = null;
      r.state = 'idle';
      return;
    }

    const def = BUILDINGS[b.type];
    const rDef = ROBOT_TYPES[r.type];

    if (task.stage === 'toNode') {
      const arrived = this._moveRobotAlongPath(r, dt);
      if (!arrived) return;
      task.stage = 'harvesting';
      task.workTime = 0;
      r.state = 'working';
      return;
    }

    if (task.stage === 'harvesting') {
      const t = getTile(this.map, task.nodeX, task.nodeY);
      if (!t || t.node !== def.harvests) {
        r.task = null;
        r.state = 'idle';
        return;
      }
      r.battery = Math.max(0, r.battery - rDef.batteryDrain * dt);
      const workMult = r.battery <= 0 ? BATTERY_CRAWL_MULT : 1.0;
      task.workTime += dt * workMult;

      if (task.workTime >= def.cycleSec * 0.65) {
        const outKey = Object.keys(def.output)[0];
        const outAmt = def.output[outKey];
        // Consume/regrow node
        if (typeof this.map.harvestNode === 'function') {
          this.map.harvestNode(task.nodeX, task.nodeY, 1.0);
        } else if (t.node === RESOURCE_NODES.OIL && t.nodeAmount != null) {
          t.nodeAmount = Math.max(0, t.nodeAmount - 1);
          if (t.nodeAmount <= 0) t.node = RESOURCE_NODES.NONE;
        } else if (t.node === RESOURCE_NODES.TREE) {
          t.node = RESOURCE_NODES.NONE;
          t.regrowNode = RESOURCE_NODES.TREE;
          t.regrowTimer = 25;
        } else if (t.node === RESOURCE_NODES.CROP) {
          t.node = RESOURCE_NODES.NONE;
          t.regrowNode = RESOURCE_NODES.CROP;
          t.regrowTimer = 14;
        }
        r.carry = { resource: outKey, amount: outAmt };
        task.stage = 'return';
        if (!this._routeRobotToBuildingDoor(r, b)) {
          r.task = null;
          r.state = 'idle';
        }
      }
      return;
    }

    if (task.stage === 'return') {
      const arrived = this._moveRobotAlongPath(r, dt);
      if (!arrived) return;
      if (r.carry) {
        b.outputs[r.carry.resource] = roundDec(
          Math.min(MAX_BUFFER, (b.outputs[r.carry.resource] || 0) + r.carry.amount)
        );
        const p = this.getPlayer(b.owner);
        if (p) p.totalStats.resourcesGathered = roundDec(p.totalStats.resourcesGathered + r.carry.amount);
        r.carry = null;
      }
      r.task = null;
      r.state = 'idle';
    }
  }

  // --------------------------------------------------------------------------
  // Technician (charger) Robot: Field Recharging & Building Repair
  // --------------------------------------------------------------------------

  _assignTechnicianTask(r) {
    // 1. Prioritize low-battery friendly robots (especially 0% crawl mode)
    let bestRobot = null;
    let bestScore = -Infinity;
    for (const other of this.robots) {
      if (other.id === r.id || other.team !== r.team || other.state === 'garrisoned') continue;
      if (other.battery >= 0.45) continue;
      const d = dist(r.x, r.y, other.x, other.y);
      const score = (1.0 - other.battery) * 200 - d;
      if (score > bestScore) {
        bestScore = score;
        bestRobot = other;
      }
    }
    if (bestRobot && this._routeRobotToTile(r, bestRobot.x, bestRobot.y)) {
      r.task = { type: 'technician', mode: 'chargeRobot', targetId: bestRobot.id };
      return true;
    }

    // 2. Otherwise repair damaged friendly buildings
    let bestB = null;
    let bestBScore = -Infinity;
    for (const b of this.buildings) {
      if (b.state !== 'active' || b.team !== r.team || b.hp >= b.maxHp) continue;
      const bc = getBuildingCenter(b);
      const score = (1 - b.hp / b.maxHp) * 150 + b.priority * 20 - dist(r.x, r.y, bc.x, bc.y);
      if (score > bestBScore) {
        bestBScore = score;
        bestB = b;
      }
    }
    if (bestB && this._routeRobotToBuildingDoor(r, bestB)) {
      r.task = { type: 'technician', mode: 'repair', targetId: bestB.id };
      return true;
    }

    return false;
  }

  _stepTechnicianTask(r, dt) {
    const task = r.task;
    if (task.mode === 'chargeRobot') {
      const target = this.getRobot(task.targetId);
      if (!target || target.state === 'garrisoned' || target.battery >= 0.85 || r.battery < 0.25) {
        r.task = null;
        r.state = 'idle';
        return;
      }
      if (dist(r.x, r.y, target.x, target.y) <= 1.8) {
        r.state = 'working';
        target.battery = Math.min(1.0, target.battery + 0.35 * dt);
        r.battery = Math.max(0, r.battery - 0.08 * dt);
        return;
      }
      const arrived = this._moveRobotAlongPath(r, dt);
      if (arrived) {
        // Re-path toward moving target
        if (!this._routeRobotToTile(r, target.x, target.y)) {
          r.task = null;
          r.state = 'idle';
        }
      }
      return;
    }

    if (task.mode === 'repair') {
      const b = this.getBuilding(task.targetId);
      if (!b || b.state !== 'active' || b.hp >= b.maxHp) {
        r.task = null;
        r.state = 'idle';
        return;
      }
      const arrived = this._moveRobotAlongPath(r, dt);
      if (!arrived) return;
      r.state = 'working';
      b.hp = Math.min(b.maxHp, b.hp + 18 * dt);
      r.battery = Math.max(0, r.battery - ROBOT_TYPES.charger.batteryDrain * dt);
    }
  }

  // --------------------------------------------------------------------------
  // Battle Robot Garrison Routing
  // --------------------------------------------------------------------------

  _assignBattleGarrisonTask(r) {
    let best = null;
    let bestD = Infinity;
    for (const b of this.buildings) {
      if (b.state !== 'active' || b.owner !== r.owner || b.type !== 'militaryStation') continue;
      const maxG = BUILDINGS.militaryStation.maxGarrison || 6;
      if (b.garrisonIds.length >= maxG) continue;
      const bc = getBuildingCenter(b);
      const d = distSq(r.x, r.y, bc.x, bc.y);
      if (d < bestD) {
        bestD = d;
        best = b;
      }
    }
    if (!best) return false;
    if (!this._routeRobotToBuildingDoor(r, best)) return false;
    r.task = { type: 'garrison', buildingId: best.id };
    return true;
  }

  _stepBattleGarrisonTask(r, dt) {
    const b = this.getBuilding(r.task.buildingId);
    const maxG = BUILDINGS.militaryStation.maxGarrison || 6;
    if (!b || b.state !== 'active' || b.garrisonIds.length >= maxG) {
      r.task = null;
      r.state = 'idle';
      return;
    }
    const arrived = this._moveRobotAlongPath(r, dt);
    if (!arrived) return;

    if (!b.garrisonIds.includes(r.id)) {
      b.garrisonIds.push(r.id);
    }
    r.garrisonBuildingId = b.id;
    r.state = 'garrisoned';
    r.task = null;
    r.path = [];
  }

  // --------------------------------------------------------------------------
  // Territory & Fog of War
  // --------------------------------------------------------------------------

  recomputeTerritory() {
    if (!this.map) return;
    if (typeof this.map.recomputeTerritory === 'function') {
      this.map.recomputeTerritory(this.buildings);
      return;
    }

    const w = this.map.width;
    const h = this.map.height;
    const tiles = this.map.tiles;
    if (!tiles) return;

    const bestDist = new Float32Array(w * h);
    bestDist.fill(Infinity);
    for (let i = 0; i < tiles.length; i++) {
      tiles[i].territory = 0;
    }

    for (const b of this.buildings) {
      if (b.state !== 'active') continue;
      const def = BUILDINGS[b.type];
      if (!def || !def.territoryRadius) continue;
      const rad = def.territoryRadius;
      const radSq = rad * rad;
      const c = getBuildingCenter(b);
      const minX = Math.max(0, Math.floor(c.x - rad));
      const maxX = Math.min(w - 1, Math.ceil(c.x + rad));
      const minY = Math.max(0, Math.floor(c.y - rad));
      const maxY = Math.min(h - 1, Math.ceil(c.y + rad));

      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          const dSq = distSq(tx + 0.5, ty + 0.5, c.x, c.y);
          if (dSq > radSq) continue;
          const idx = ty * w + tx;
          const weight = b.type === 'base' ? dSq * 0.5 : dSq;
          if (weight < bestDist[idx]) {
            bestDist[idx] = weight;
            tiles[idx].territory = b.team;
          }
        }
      }
    }
  }

  recomputeFog() {
    if (!this.map) return;
    if (typeof this.map.computeFogOfWar === 'function') {
      const w = this.map.width;
      const h = this.map.height;
      if (!this.fog) {
        this.fog = { 1: new Uint8Array(w * h), 2: new Uint8Array(w * h) };
      }
      for (const team of [1, 2]) {
        const res = this.map.computeFogOfWar(this.buildings, this.robots, team);
        if (res && res.length === w * h) {
          this.fog[team] = res;
        }
      }
      return;
    }
    if (typeof this.map.recomputeFog === 'function') {
      this.map.recomputeFog(this.buildings, this.robots, this.players);
      return;
    }

    const w = this.map.width;
    const h = this.map.height;
    if (!this.fog) {
      this.fog = { 1: new Uint8Array(w * h), 2: new Uint8Array(w * h) };
    }

    // Downgrade currently visible (2) to explored shroud (1)
    for (const team of [1, 2]) {
      const arr = this.fog[team];
      for (let i = 0; i < arr.length; i++) {
        if (arr[i] === 2) arr[i] = 1;
      }
    }

    const revealCircle = (team, cx, cy, rad) => {
      const arr = this.fog[team];
      if (!arr) return;
      const rSq = rad * rad;
      const minX = Math.max(0, Math.floor(cx - rad));
      const maxX = Math.min(w - 1, Math.ceil(cx + rad));
      const minY = Math.max(0, Math.floor(cy - rad));
      const maxY = Math.min(h - 1, Math.ceil(cy + rad));
      for (let ty = minY; ty <= maxY; ty++) {
        for (let tx = minX; tx <= maxX; tx++) {
          if (distSq(tx + 0.5, ty + 0.5, cx, cy) <= rSq) {
            arr[ty * w + tx] = 2;
          }
        }
      }
    };

    for (const b of this.buildings) {
      const def = BUILDINGS[b.type];
      if (!def) continue;
      const rad = b.state === 'active' ? (def.visionRadius || 8) : 5;
      const c = getBuildingCenter(b);
      revealCircle(b.team, c.x, c.y, rad);
    }

    for (const r of this.robots) {
      if (r.state === 'garrisoned') continue;
      revealCircle(r.team, r.x, r.y, r.type === 'battle' ? 6 : 4);
    }
  }

  getTileVisibility(team, x, y) {
    if (!inBounds(this.map, x, y)) return 0;
    if (typeof this.map.getTileVisibility === 'function') {
      return this.map.getTileVisibility(team, x, y);
    }
    const arr = this.fog && this.fog[team];
    return arr ? arr[y * this.map.width + x] : 2;
  }

  isTileVisible(team, x, y) {
    return this.getTileVisibility(team, x, y) === 2;
  }

  // --------------------------------------------------------------------------
  // Serialization (Save/Load & MQTT Multiplayer Snapshot)
  // --------------------------------------------------------------------------

  serialize() {
    const mapData = typeof this.map.serialize === 'function'
      ? this.map.serialize()
      : {
          width: this.map.width,
          height: this.map.height,
          tiles: this.map.tiles,
          spawns: this.map.spawns || this.map.spawnPoints || []
        };

    return {
      version: this.version,
      mode: this.mode,
      mapSize: this.mapSize,
      seed: this.seed,
      simTime: this.simTime,
      tick: this.tick,
      winnerTeam: this.winnerTeam,
      gameOver: this.gameOver,
      nextEntityId: this.nextEntityId,
      map: mapData,
      players: JSON.parse(JSON.stringify(this.players)),
      buildings: JSON.parse(JSON.stringify(this.buildings)),
      robots: JSON.parse(JSON.stringify(this.robots)),
      projectiles: JSON.parse(JSON.stringify(this.projectiles)),
      fog: this.fog
        ? {
            1: Array.from(this.fog[1]),
            2: Array.from(this.fog[2])
          }
        : null
    };
  }

  static deserialize(data) {
    const sim = new GameSimulation({
      mode: data.mode,
      mapSize: data.mapSize,
      seed: data.seed,
      _fromDeserialize: true
    });

    sim.version = data.version || GAME_VERSION;
    sim.simTime = data.simTime || 0;
    sim.tick = data.tick || 0;
    sim.winnerTeam = data.winnerTeam ?? null;
    sim.gameOver = Boolean(data.gameOver);
    sim.nextEntityId = data.nextEntityId || 1;

    if (typeof GameMap?.deserialize === 'function') {
      sim.map = GameMap.deserialize(data.map);
    } else {
      sim.map = Object.assign(new GameMap(data.map.width, data.map.height), data.map);
    }

    sim.players = JSON.parse(JSON.stringify(data.players || []));
    sim.buildings = JSON.parse(JSON.stringify(data.buildings || []));
    sim.robots = JSON.parse(JSON.stringify(data.robots || []));
    sim.projectiles = JSON.parse(JSON.stringify(data.projectiles || []));

    sim._buildingById.clear();
    for (const b of sim.buildings) sim._buildingById.set(b.id, b);
    sim._robotById.clear();
    for (const r of sim.robots) sim._robotById.set(r.id, r);

    if (data.fog && data.fog[1] && data.fog[2]) {
      sim.fog = {
        1: new Uint8Array(data.fog[1]),
        2: new Uint8Array(data.fog[2])
      };
    } else {
      const total = sim.map.width * sim.map.height;
      sim.fog = { 1: new Uint8Array(total), 2: new Uint8Array(total) };
      sim.recomputeFog();
    }

    sim._territoryDirty = false;
    sim._fogDirty = false;
    return sim;
  }

  /**
   * Compact snapshot for MQTT multiplayer state synchronization.
   */
  getNetSnapshot() {
    const roads = [];
    const powders = [];
    if (this.map && this.map.tiles) {
      const w = this.map.width;
      const tiles = this.map.tiles;
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        if (isRoadTile(t)) {
          roads.push([i % w, (i - (i % w)) / w, t.roadOwner || 0, t.roadTeam || 0]);
        }
        if (t.powderTimer > 0) {
          powders.push([i % w, (i - (i % w)) / w, roundDec(t.powderTimer), t.powderColor]);
        }
      }
    }

    return {
      v: this.version,
      tick: this.tick,
      simTime: roundDec(this.simTime),
      winnerTeam: this.winnerTeam,
      gameOver: this.gameOver,
      players: this.players.map(p => ({
        seat: p.seat,
        team: p.team,
        defeated: p.defeated,
        baseId: p.baseId
      })),
      buildings: this.buildings.map(b => ({
        id: b.id,
        type: b.type,
        owner: b.owner,
        team: b.team,
        x: b.x,
        y: b.y,
        rot: b.rot,
        hp: Math.round(b.hp),
        state: b.state,
        buildProgress: Math.round(b.buildProgress * 100) / 100,
        priority: b.priority,
        inputs: b.inputs,
        outputs: b.outputs,
        robotQueueType: b.robotQueueType,
        garrisonIds: b.garrisonIds
      })),
      robots: this.robots.map(r => ({
        id: r.id,
        type: r.type,
        owner: r.owner,
        team: r.team,
        x: Math.round(r.x * 100) / 100,
        y: Math.round(r.y * 100) / 100,
        facing: Math.round((r.facing || 0) * 100) / 100,
        laneOffsetX: Math.round((r.laneOffsetX || 0) * 100) / 100,
        laneOffsetY: Math.round((r.laneOffsetY || 0) * 100) / 100,
        hp: Math.round(r.hp),
        battery: Math.round(r.battery * 100) / 100,
        state: r.state,
        carry: r.carry,
        ammoShots: r.ammoShots,
        garrisonBuildingId: r.garrisonBuildingId
      })),
      projectiles: this.projectiles,
      roads,
      powders
    };
  }
}
