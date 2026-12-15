// Robotic Greenthumb – Unbeatable Tactical & Macro AI Controller
// Pure ES Module (zero DOM dependencies)
// Easy & Medium: 100% rule-abiding (strictly uses sim.applyCommand, respects Fog of War, resources, territory & roads).
// Hard (highest difficulty): adds subtle, light cheating on top of maximum tactical/macro play.

import {
  BASE_MAX_BUFFER,
  BUILDINGS,
  ELEVATION,
  RESOURCE_NODES,
  ROAD_CEMENT_COST,
  ROCKET_RANGE_TILES,
  getBuildingDoorTile,
  getRotatedFootprint,
  roundDec
} from './constants.js';
import { getEnemyTargetsInReach } from './combat.js';

const CORE_BUILD_ORDER = [
  'ironMine',
  'steelFoundry',
  'quarry',
  'cementPlant',
  'robotFactory',
  'militaryStation',
  'woodcutter',
  'quartzMine',
  'siliconRefinery',
  'electronicsFab',
  'oilPump',
  'munitionsFactory',
  'radarTower',
  'chargingStation',
  'ironMine',
  'steelFoundry',
  'robotFactory',
  'militaryStation',
  'rocketFactory',
  'rocketStation',
  'radarTower',
  'munitionsFactory'
];

const DIFFICULTY_PROFILES = {
  easy: {
    cadenceSec: 1.05,
    maxSimultaneousBuilds: 2,
    roadsPerTick: 2,
    attackThreshold: 3,
    finisherThreshold: 2,
    maxSendPerWave: 6,
    maxWavesPerTick: 1,
    maxBattleRobots: 16,
    targetCarriers: 6,
    targetBuilders: 3,
    targetHarvesters: 2,
    targetMiners: 3,
    targetChargers: 2,
    maxMilitaryStations: 4,
    maxRadarTowers: 4,
    maxRocketStations: 2,
    maxRobotFactories: 2,
    maxSteelFoundries: 2,
    maxCementPlants: 2,
    maxElectronicsFabs: 2,
    maxMunitionsFactories: 2,
    maxStorageDepots: 5,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    allowLightCheat: false,
    buildOrder: CORE_BUILD_ORDER
  },
  medium: {
    cadenceSec: 0.65,
    maxSimultaneousBuilds: 3,
    roadsPerTick: 3,
    attackThreshold: 3,
    finisherThreshold: 2,
    maxSendPerWave: 8,
    maxWavesPerTick: 2,
    maxBattleRobots: 20,
    targetCarriers: 7,
    targetBuilders: 3,
    targetHarvesters: 2,
    targetMiners: 3,
    targetChargers: 2,
    maxMilitaryStations: 5,
    maxRadarTowers: 5,
    maxRocketStations: 2,
    maxRobotFactories: 2,
    maxSteelFoundries: 2,
    maxCementPlants: 2,
    maxElectronicsFabs: 2,
    maxMunitionsFactories: 2,
    maxStorageDepots: 7,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    allowLightCheat: false,
    buildOrder: [
      ...CORE_BUILD_ORDER,
      'militaryStation',
      'radarTower',
      'rocketStation'
    ]
  },
  hard: {
    cadenceSec: 0.45,
    maxSimultaneousBuilds: 4,
    roadsPerTick: 4,
    attackThreshold: 2,
    finisherThreshold: 2,
    maxSendPerWave: 10,
    maxWavesPerTick: 3,
    maxBattleRobots: 22,
    targetCarriers: 7,
    targetBuilders: 4,
    targetHarvesters: 2,
    targetMiners: 3,
    targetChargers: 2,
    maxMilitaryStations: 6,
    maxRadarTowers: 6,
    maxRocketStations: 3,
    maxRobotFactories: 3,
    maxSteelFoundries: 3,
    maxCementPlants: 2,
    maxElectronicsFabs: 2,
    maxMunitionsFactories: 3,
    maxStorageDepots: 8,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    allowLightCheat: true, // Subtle light cheating ONLY on highest difficulty
    cheatTrickleIntervalSec: 4.0,
    cheatBuildBoostFactor: 0.12,
    cheatCycleBoostFactor: 0.12,
    buildOrder: [
      ...CORE_BUILD_ORDER,
      'militaryStation',
      'radarTower',
      'steelFoundry',
      'robotFactory',
      'rocketStation'
    ]
  }
};

function getMapDims(sim) {
  return {
    w: sim.map?.width ?? sim.width ?? 72,
    h: sim.map?.height ?? sim.height ?? 72
  };
}

function getTeam(sim, seat) {
  return sim.players?.[seat]?.team ?? (seat === 0 ? 1 : 2);
}

function isBuildingAlive(b) {
  return Boolean(b && !b.destroyed && b.state !== 'deconstructing' && (b.hp === undefined || b.hp > 0));
}

function isBuildingActive(b) {
  if (!isBuildingAlive(b)) return false;
  if (b.state !== undefined) return b.state === 'active';
  if (b.built !== undefined) return Boolean(b.built);
  return true;
}

function getFootprint(b) {
  const def = BUILDINGS[b.type];
  if (b.w && b.h) return { w: b.w, h: b.h };
  if (def) return getRotatedFootprint(def, b.rot || 0);
  return { w: 3, h: 3 };
}

function getBuildingCenter(b) {
  const { w, h } = getFootprint(b);
  return { x: b.x + w * 0.5, y: b.y + h * 0.5 };
}

function distToBuilding(px, py, b) {
  const { w, h } = getFootprint(b);
  const cx = Math.max(b.x, Math.min(px, b.x + w));
  const cy = Math.max(b.y, Math.min(py, b.y + h));
  return Math.hypot(px - cx, py - cy);
}

function getTileAt(sim, x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const { w, h } = getMapDims(sim);
  if (ix < 0 || iy < 0 || ix >= w || iy >= h) return null;
  if (sim.map && typeof sim.map.getTile === 'function') {
    return sim.map.getTile(ix, iy);
  }
  const tiles = sim.tiles || sim.map?.tiles;
  if (!tiles) return null;
  return Array.isArray(tiles[iy]) ? tiles[iy][ix] : tiles[iy * w + ix];
}

function isWaterTile(sim, x, y) {
  const t = getTileAt(sim, x, y);
  if (!t) return true;
  if (t.elevation !== undefined) return t.elevation <= ELEVATION.WATER;
  if (t.isWater !== undefined) return Boolean(t.isWater);
  return false;
}

function isAlliedRoadAt(sim, team, x, y) {
  const t = getTileAt(sim, x, y);
  if (!t) return false;
  const hasRoad = Boolean(t.road || t.hasRoad || t.roadTeam != null || t.roadOwner != null);
  if (!hasRoad) return false;
  const rTeam = t.roadTeam || t.team || 0;
  return rTeam === 0 || rTeam === team;
}

function getTileVisibilityForTeam(sim, team, x, y) {
  const tx = Math.floor(x);
  const ty = Math.floor(y);
  if (typeof sim.getTileVisibility === 'function') {
    return sim.getTileVisibility(team, tx, ty);
  }
  if (sim.fog && sim.fog[team]) {
    const { w, h } = getMapDims(sim);
    if (tx < 0 || ty < 0 || tx >= w || ty >= h) return 0;
    const layer = sim.fog[team];
    return Array.isArray(layer[ty]) ? layer[ty][tx] : layer[ty * w + tx];
  }
  return 2;
}

function isTileVisibleToTeam(sim, team, x, y, allowExplored = false) {
  const vis = getTileVisibilityForTeam(sim, team, x, y);
  return allowExplored ? vis >= 1 : vis === 2;
}

function getSeatResources(sim, seat) {
  if (typeof sim.getBaseResources === 'function') {
    return sim.getBaseResources(seat);
  }
  if (sim.players?.[seat]?.resources) return sim.players[seat].resources;
  const base = (sim.buildings || []).find(b => b.owner === seat && b.type === 'base' && isBuildingAlive(b));
  return base?.outputs || base?.storage || null;
}

function canAffordCost(sim, seat, cost) {
  if (!cost) return true;
  if (typeof sim.canAfford === 'function') {
    return Boolean(sim.canAfford(seat, cost));
  }
  const res = getSeatResources(sim, seat);
  if (!res) return true;
  for (const [k, amt] of Object.entries(cost)) {
    if ((res[k] || 0) + 1e-6 < amt) return false;
  }
  return true;
}

function canPlaceBuildingAt(sim, seat, buildingType, x, y, rot) {
  const def = BUILDINGS[buildingType];
  if (!def) return false;
  if (typeof sim.canPlaceBuilding === 'function') {
    const res = sim.canPlaceBuilding(seat, buildingType, x, y, rot);
    return typeof res === 'object' ? Boolean(res && res.ok) : Boolean(res);
  }
  return false;
}

function getPerimeterWalkableTiles(sim, b, team) {
  const { w, h } = getFootprint(b);
  const door = getBuildingDoorTile(b);
  const tiles = [];
  const seen = new Set();

  const tryAdd = (tx, ty) => {
    const k = `${tx},${ty}`;
    if (seen.has(k)) return;
    seen.add(k);
    const t = getTileAt(sim, tx, ty);
    if (!t || isWaterTile(sim, tx, ty) || t.buildingId != null || t.powderTimer > 0) return;
    const isHardNode =
      t.node === RESOURCE_NODES.GRANITE ||
      t.node === RESOURCE_NODES.IRON ||
      t.node === RESOURCE_NODES.QUARTZ ||
      t.node === RESOURCE_NODES.OIL;
    const isRoad = isAlliedRoadAt(sim, team, tx, ty);
    if (!isRoad && isHardNode) return;
    const isDoor = door && tx === door.x && ty === door.y;
    tiles.push({ x: tx, y: ty, isRoad, isDoor });
  };

  for (let dx = 0; dx < w; dx++) {
    tryAdd(b.x + dx, b.y - 1);
    tryAdd(b.x + dx, b.y + h);
  }
  for (let dy = 0; dy < h; dy++) {
    tryAdd(b.x - 1, b.y + dy);
    tryAdd(b.x + w, b.y + dy);
  }

  tiles.sort((a, b2) => {
    if (a.isRoad !== b2.isRoad) return a.isRoad ? -1 : 1;
    if (a.isDoor !== b2.isDoor) return a.isDoor ? -1 : 1;
    return 0;
  });
  return tiles;
}

function hasAdjacentAlliedRoad(sim, b, team) {
  const { w, h } = getFootprint(b);
  for (let dx = 0; dx < w; dx++) {
    if (isAlliedRoadAt(sim, team, b.x + dx, b.y - 1)) return true;
    if (isAlliedRoadAt(sim, team, b.x + dx, b.y + h)) return true;
  }
  for (let dy = 0; dy < h; dy++) {
    if (isAlliedRoadAt(sim, team, b.x - 1, b.y + dy)) return true;
    if (isAlliedRoadAt(sim, team, b.x + w, b.y + dy)) return true;
  }
  return false;
}

function countNearbyNodes(sim, cx, cy, nodeType, radius = 5) {
  const icx = Math.floor(cx);
  const icy = Math.floor(cy);
  const rSq = radius * radius;
  let count = 0;
  for (let dy = -radius; dy <= radius; dy++) {
    for (let dx = -radius; dx <= radius; dx++) {
      const tx = icx + dx;
      const ty = icy + dy;
      if ((tx + 0.5 - cx) ** 2 + (ty + 0.5 - cy) ** 2 > rSq) continue;
      const t = getTileAt(sim, tx, ty);
      if (!t || t.node !== nodeType) continue;
      if (nodeType === RESOURCE_NODES.OIL && t.nodeAmount != null && t.nodeAmount <= 0) continue;
      count++;
    }
  }
  return count;
}

function computeBigRocketDamage(target) {
  const maxHp = target.maxHp || BUILDINGS[target.type]?.maxHp || 300;
  if (target.type === 'base') return Math.round(maxHp * 0.30);
  const { w, h } = getFootprint(target);
  if ((w === 4 && h === 3) || (w === 3 && h === 4)) return Math.round(maxHp * 0.50);
  if (w === 3 && h === 3) return Math.round(maxHp * 0.70);
  return Math.round(maxHp * 0.50);
}

export class RoboticAI {
  constructor(seat, difficulty = 'medium') {
    this.seat = seat;
    this.difficulty = DIFFICULTY_PROFILES[difficulty] ? difficulty : 'medium';
    this.profile = DIFFICULTY_PROFILES[this.difficulty];
    this.timer = 0.25 + (seat % 4) * 0.12; // Fast initial reaction, slight stagger per seat
    this.cheatTimer = 0;
    this.expansionStep = 0;
    this.lastKnownEnemyPos = null;
    this._roadRetryCooldown = new Map();
    this._placeFailCooldown = new Map();
  }

  update(sim, dt) {
    if (!sim || sim.gameOver) return;
    const player = sim.players?.[this.seat];
    if (player && player.defeated) return;
    if (typeof sim.applyCommand !== 'function') return;

    // Subtle light cheats ONLY on highest difficulty ('hard')
    if (this.profile.allowLightCheat) {
      this._stepHardLightCheats(sim, dt);
    }

    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.profile.cadenceSec;

    const myTeam = getTeam(sim, this.seat);
    const myBuildings = (sim.buildings || []).filter(b => b.owner === this.seat && isBuildingAlive(b));
    const myBase = myBuildings.find(b => b.type === 'base');
    if (!myBase) return;

    // Update remembered enemy positions from legitimate Fog of War
    this._updateScoutingMemory(sim, myTeam, myBase);

    // Assess whether we are currently under attack
    const threat = this._detectThreat(sim, myTeam, myBuildings, myBase);

    // 1. Dynamically tune building priorities for optimal Carrier / Builder / Technician dispatch
    this._stepBuildingPriorities(sim, myBuildings, threat);

    // 2. Connect unconnected buildings to the allied road network using buildRoad
    this._stepRoadNetwork(sim, myTeam, myBuildings, myBase);

    // 3. Manage Robot Factory production across all factories
    this._stepRobotProduction(sim, myBuildings, threat);

    // 4. Fire Big Rockets at high-value targets from all ready Rocket Stations
    if (this.profile.useRocketStations) {
      this._stepBigRocketStrikes(sim, myTeam, myBuildings);
    }

    // 5. Coordinate Battle Robot attack waves
    this._stepBattleAttacks(sim, myTeam);

    // 6. Reclaim depleted Oil Pumpjacks
    this._stepDepletedOilCleanup(sim, myBuildings);

    // 7. Construct next optimal building (defense, core build order, bottlenecks, or forward creep)
    this._stepConstruction(sim, myTeam, myBuildings, myBase, threat);
  }

  // --------------------------------------------------------------------------
  // Subtle Light Cheating (STRICTLY 'hard' difficulty ONLY)
  // --------------------------------------------------------------------------
  _stepHardLightCheats(sim, dt) {
    const base = typeof sim.getPlayerBase === 'function'
      ? sim.getPlayerBase(this.seat)
      : (sim.buildings || []).find(b => b.owner === this.seat && b.type === 'base' && isBuildingAlive(b));
    if (!base) return;

    // 1. Slight production & construction acceleration (+12%)
    const buildBoost = this.profile.cheatBuildBoostFactor || 0.12;
    const cycleBoost = this.profile.cheatCycleBoostFactor || 0.12;
    for (const b of sim.buildings || []) {
      if (b.owner !== this.seat || b.destroyed) continue;
      const def = BUILDINGS[b.type];
      if (!def) continue;
      if (b.state === 'blueprint' && b.buildProgress > 0 && b.buildProgress < 1) {
        b.buildProgress = Math.min(0.99, b.buildProgress + (dt * buildBoost) / Math.max(1, def.buildTime));
      } else if (b.state === 'active' && b.cycleTimer > 0 && def.cycleSec) {
        b.cycleTimer = Math.min(def.cycleSec - 0.01, b.cycleTimer + dt * cycleBoost);
      }
    }

    // 2. Gentle periodic resource trickle & battery maintenance every ~4s
    this.cheatTimer += dt;
    const interval = this.profile.cheatTrickleIntervalSec || 4.0;
    if (this.cheatTimer >= interval) {
      this.cheatTimer -= interval;
      const trickle = {
        wood: 0.2,
        cement: 0.3,
        steel: 0.35,
        electronics: 0.2,
        oil: 0.15,
        smallAmmo: 0.15
      };
      const inv = base.outputs;
      if (inv) {
        for (const [res, amt] of Object.entries(trickle)) {
          const cur = inv[res] || 0;
          if (cur < BASE_MAX_BUFFER * 0.6) {
            inv[res] = roundDec(Math.min(BASE_MAX_BUFFER, cur + amt));
          }
        }
      }

      // Gently prevent hard-AI robots from falling into 0% battery crawl
      for (const r of sim.robots || []) {
        if (r.owner === this.seat && !r.dead && r.battery < 0.35) {
          r.battery = Math.min(1.0, r.battery + 0.04);
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // Scouting Memory & Threat Detection
  // --------------------------------------------------------------------------
  _updateScoutingMemory(sim, myTeam, myBase) {
    const baseCenter = getBuildingCenter(myBase);
    let bestEnemy = null;
    let bestScore = -Infinity;

    for (const b of sim.buildings || []) {
      if (!isBuildingAlive(b)) continue;
      const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
      if (bTeam === myTeam) continue;

      const c = getBuildingCenter(b);
      const canSee = this.profile.allowLightCheat
        ? true // Hard has subtle directional awareness
        : isTileVisibleToTeam(sim, myTeam, c.x, c.y, true);
      if (!canSee) continue;

      const d = Math.hypot(c.x - baseCenter.x, c.y - baseCenter.y);
      let s = 100 - d;
      if (b.type === 'base') s += 18;
      if (b.type === 'militaryStation' || b.type === 'rocketStation') s += 12;
      if (s > bestScore) {
        bestScore = s;
        bestEnemy = c;
      }
    }

    if (bestEnemy) {
      this.lastKnownEnemyPos = bestEnemy;
    }
  }

  _getPushTarget(sim, myBase) {
    if (this.lastKnownEnemyPos) return this.lastKnownEnemyPos;
    const { w, h } = getMapDims(sim);
    const bc = getBuildingCenter(myBase);
    // Symmetrical island deduction: mirror base across map center
    const mirror = {
      x: Math.max(4, Math.min(w - 5, w - bc.x)),
      y: Math.max(4, Math.min(h - 5, h - bc.y))
    };
    return mirror;
  }

  _detectThreat(sim, myTeam, myBuildings, myBase) {
    let threatenedBuilding = null;
    let maxUrgency = 0;

    // Check damaged buildings
    for (const b of myBuildings) {
      if (!isBuildingActive(b)) continue;
      const ratio = (b.hp ?? b.maxHp ?? 1) / (b.maxHp || 1);
      if (ratio < 0.85) {
        const urgency = (1 - ratio) * (b.type === 'base' ? 120 : 60);
        if (urgency > maxUrgency) {
          maxUrgency = urgency;
          threatenedBuilding = b;
        }
      }
    }

    // Check visible enemy battle robots near our buildings
    for (const r of sim.robots || []) {
      if (r.type !== 'battle' || r.dead || r.garrisoned) continue;
      const rTeam = r.team !== undefined ? r.team : getTeam(sim, r.owner);
      if (rTeam === myTeam) continue;
      if (!isTileVisibleToTeam(sim, myTeam, r.x, r.y, false)) continue;

      for (const b of myBuildings) {
        const d = distToBuilding(r.x, r.y, b);
        if (d <= 14) {
          const urgency = (16 - d) * (b.type === 'base' ? 10 : 5);
          if (urgency > maxUrgency) {
            maxUrgency = urgency;
            threatenedBuilding = b;
          }
        }
      }
    }

    return {
      underAttack: maxUrgency > 0,
      urgency: maxUrgency,
      building: threatenedBuilding || myBase
    };
  }

  // --------------------------------------------------------------------------
  // 1. Dynamic 5-Level Priority Management
  // --------------------------------------------------------------------------
  _stepBuildingPriorities(sim, myBuildings, threat) {
    for (const b of myBuildings) {
      if (b.type === 'base') continue;
      let desired = 3;

      if (!isBuildingActive(b)) {
        // Blueprints: prioritize military, radar, robot factories, and core steel/cement
        if (
          b.type === 'radarTower' ||
          b.type === 'militaryStation' ||
          b.type === 'robotFactory' ||
          b.type === 'rocketStation'
        ) {
          desired = 5;
        } else if (
          b.type === 'steelFoundry' ||
          b.type === 'ironMine' ||
          b.type === 'cementPlant' ||
          b.type === 'electronicsFab' ||
          b.type === 'munitionsFactory'
        ) {
          desired = 4;
        } else {
          desired = 3;
        }
      } else {
        // Active buildings
        const hpRatio = (b.hp ?? b.maxHp ?? 1) / (b.maxHp || 1);
        if (b.type === 'militaryStation') {
          desired = (b.inputs?.smallAmmo || 0) < 3.5 || threat.underAttack ? 5 : 4;
        } else if (b.type === 'rocketStation') {
          desired = (b.inputs?.bigRocket || 0) < 2.5 ? 5 : 4;
        } else if (b.type === 'robotFactory') {
          desired = 5;
        } else if (
          b.type === 'steelFoundry' ||
          b.type === 'electronicsFab' ||
          b.type === 'munitionsFactory' ||
          b.type === 'rocketFactory' ||
          b.type === 'cementPlant' ||
          b.type === 'siliconRefinery' ||
          b.type === 'ironMine' ||
          b.type === 'oilPump'
        ) {
          desired = 4;
        } else if (b.type === 'farm' || b.type === 'biofuelPlant') {
          desired = 2;
        } else {
          desired = 3;
        }

        // Damaged buildings get boosted priority so Technicians repair them fast
        if (hpRatio < 0.75) {
          desired = Math.max(desired, 4);
        }
      }

      if (b.priority !== desired) {
        sim.applyCommand(this.seat, {
          type: 'setPriority',
          buildingId: b.id,
          priority: desired
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 2. Optimal Road Network (uses actual 'buildRoad' command!)
  // --------------------------------------------------------------------------
  _stepRoadNetwork(sim, myTeam, myBuildings, myBase) {
    const now = sim.simTime || 0;
    const baseDoor = getBuildingDoorTile(myBase);

    // Collect existing allied road tiles to snap new roads onto the closest road tile
    const alliedRoadTiles = [];
    const tiles = sim.map?.tiles || sim.tiles;
    const { w, h } = getMapDims(sim);
    if (tiles) {
      for (let i = 0; i < tiles.length; i++) {
        const t = tiles[i];
        if (!t) continue;
        const hasRoad = Boolean(t.road || t.hasRoad || t.roadTeam != null || t.roadOwner != null);
        if (!hasRoad) continue;
        const rTeam = t.roadTeam || t.team || 0;
        if (rTeam === 0 || rTeam === myTeam) {
          alliedRoadTiles.push({ x: t.x ?? (i % w), y: t.y ?? Math.floor(i / w) });
        }
      }
    }
    if (alliedRoadTiles.length === 0) {
      alliedRoadTiles.push(baseDoor);
    }

    // Find all buildings lacking an adjacent allied road
    const unconnected = myBuildings.filter(b => {
      if (b.type === 'base') return false;
      const cd = this._roadRetryCooldown.get(b.id) || 0;
      if (now < cd) return false;
      return b.autoRoadPending || !hasAdjacentAlliedRoad(sim, b, myTeam);
    });

    if (unconnected.length === 0) return;

    const roadPriority = (b) => {
      if (b.autoRoadPending) return 100;
      if (b.type === 'militaryStation' || b.type === 'robotFactory' || b.type === 'rocketStation') return 90;
      if (b.type === 'steelFoundry' || b.type === 'cementPlant' || b.type === 'electronicsFab' || b.type === 'munitionsFactory') return 80;
      return 60;
    };
    unconnected.sort((a, b) => roadPriority(b) - roadPriority(a));

    let connectedCount = 0;
    for (const b of unconnected) {
      if (connectedCount >= this.profile.roadsPerTick) break;
      if (!canAffordCost(sim, this.seat, { cement: ROAD_CEMENT_COST })) break;

      const accessTiles = getPerimeterWalkableTiles(sim, b, myTeam);
      if (accessTiles.length === 0) {
        this._roadRetryCooldown.set(b.id, now + 8);
        continue;
      }

      const startTile = accessTiles[0];
      // Find nearest existing allied road tile
      let nearestRoad = alliedRoadTiles[0];
      let bestDistSq = Infinity;
      for (let i = 0; i < alliedRoadTiles.length; i++) {
        const rt = alliedRoadTiles[i];
        const dSq = (rt.x - startTile.x) ** 2 + (rt.y - startTile.y) ** 2;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          nearestRoad = rt;
        }
      }

      // Preview to make sure it's valid & affordable
      let okToBuild = true;
      if (typeof sim.previewRoadPath === 'function') {
        const preview = sim.previewRoadPath(this.seat, startTile.x, startTile.y, nearestRoad.x, nearestRoad.y);
        if (!preview || preview.path.length === 0 || !preview.canAfford) {
          okToBuild = false;
        }
      }

      if (!okToBuild) {
        // Fallback: try connecting to Base door directly
        if (typeof sim.previewRoadPath === 'function') {
          const previewBase = sim.previewRoadPath(this.seat, startTile.x, startTile.y, baseDoor.x, baseDoor.y);
          if (previewBase && previewBase.path.length > 0 && previewBase.canAfford) {
            nearestRoad = baseDoor;
            okToBuild = true;
          }
        }
      }

      if (okToBuild) {
        const res = sim.applyCommand(this.seat, {
          type: 'buildRoad',
          startX: startTile.x,
          startY: startTile.y,
          endX: nearestRoad.x,
          endY: nearestRoad.y
        });
        if (res && res.ok) {
          connectedCount++;
          if (Array.isArray(res.path)) {
            for (const pt of res.path) alliedRoadTiles.push(pt);
          }
        } else {
          this._roadRetryCooldown.set(b.id, now + 5);
        }
      } else {
        this._roadRetryCooldown.set(b.id, now + 4);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 3. Multi-Factory Robot Production (uses actual 'setRobotProduction'!)
  // --------------------------------------------------------------------------
  _stepRobotProduction(sim, myBuildings, threat) {
    const factories = myBuildings.filter(b => b.type === 'robotFactory' && isBuildingActive(b));
    if (factories.length === 0) return;

    const myRobots = (sim.robots || []).filter(r => r.owner === this.seat && !r.dead);
    const counts = {
      carrier: 0,
      builder: 0,
      harvester: 0,
      miner: 0,
      charger: 0,
      battle: 0
    };
    for (const r of myRobots) {
      if (counts[r.type] !== undefined) counts[r.type]++;
    }

    const hasMilitary = myBuildings.some(b => b.type === 'militaryStation' && isBuildingActive(b));
    const hasExtractor = myBuildings.some(b =>
      (b.type === 'quarry' || b.type === 'ironMine' || b.type === 'quartzMine' || b.type === 'oilPump') &&
      isBuildingActive(b)
    );
    const hasWoodOrFarm = myBuildings.some(b =>
      (b.type === 'woodcutter' || b.type === 'farm') && isBuildingActive(b)
    );

    // Determine economy need (if any)
    let ecoNeed = null;
    if (counts.carrier < Math.min(4, this.profile.targetCarriers)) {
      ecoNeed = 'carrier';
    } else if (counts.builder < Math.min(3, this.profile.targetBuilders)) {
      ecoNeed = 'builder';
    } else if (hasExtractor && counts.miner < 2) {
      ecoNeed = 'miner';
    } else if (counts.carrier < this.profile.targetCarriers && counts.battle >= 3) {
      ecoNeed = 'carrier';
    } else if (hasExtractor && counts.miner < this.profile.targetMiners && counts.battle >= 4) {
      ecoNeed = 'miner';
    } else if (hasWoodOrFarm && counts.harvester < this.profile.targetHarvesters && counts.battle >= 4) {
      ecoNeed = 'harvester';
    } else if (counts.charger < this.profile.targetChargers && counts.battle >= 3) {
      ecoNeed = 'charger';
    } else if (counts.builder < this.profile.targetBuilders && counts.battle >= 6) {
      ecoNeed = 'builder';
    }

    for (let i = 0; i < factories.length; i++) {
      const fac = factories[i];
      let desired = 'battle';

      if (threat.underAttack && hasMilitary) {
        // Under attack: all factories pump Battle Robots!
        desired = 'battle';
      } else if (factories.length >= 2) {
        // With 2+ factories: Factory 0 always pumps Battle Robots, Factory 1+ fills eco gaps then switches to Battle
        if (i === 0 && hasMilitary && counts.battle < this.profile.maxBattleRobots) {
          desired = 'battle';
        } else if (ecoNeed) {
          desired = ecoNeed;
        } else {
          desired = 'battle';
        }
      } else {
        // Single factory: get initial Battle Robots ASAP once Military Station is up, interwoven with critical Carriers/Builders
        if (hasMilitary && counts.battle < 3) {
          desired = 'battle';
        } else if (ecoNeed) {
          desired = ecoNeed;
        } else if (counts.battle < this.profile.maxBattleRobots) {
          desired = 'battle';
        } else {
          desired = 'carrier';
        }
      }

      if (fac.robotQueueType !== desired) {
        sim.applyCommand(this.seat, {
          type: 'setRobotProduction',
          buildingId: fac.id,
          robotType: desired
        });
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Big Rocket Strikes (all ready stations, lethal-capture prioritization)
  // --------------------------------------------------------------------------
  _stepBigRocketStrikes(sim, myTeam, myBuildings) {
    const readyStations = myBuildings.filter(
      b => b.type === 'rocketStation' && isBuildingActive(b) && Number(b.inputs?.bigRocket || 0) >= 1.0
    );
    if (readyStations.length === 0) return;

    const allowExplored = Boolean(this.profile.allowLightCheat);
    const priorityMap = {
      base: 105,
      rocketStation: 100,
      militaryStation: 90,
      radarTower: 85,
      robotFactory: 80,
      munitionsFactory: 72,
      rocketFactory: 70,
      steelFoundry: 62,
      electronicsFab: 60
    };

    // Track projected remaining HP so multiple rockets in one tick don't overkill a 3x3 building
    const projectedHp = new Map();

    for (let s = 0; s < readyStations.length; s++) {
      let bestTarget = null;
      let bestScore = -1;

      for (const b of sim.buildings || []) {
        if (!isBuildingAlive(b)) continue;
        const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
        if (bTeam === myTeam) continue;

        const c = getBuildingCenter(b);
        if (!isTileVisibleToTeam(sim, myTeam, c.x, c.y, allowExplored)) continue;

        const curHp = projectedHp.has(b.id) ? projectedHp.get(b.id) : (b.hp ?? b.maxHp ?? 200);
        if (curHp <= 0) continue;

        const inRange = readyStations.some(st => {
          if (Number(st.inputs?.bigRocket || 0) < 1.0) return false;
          const sc = getBuildingCenter(st);
          return distToBuilding(sc.x, sc.y, b) <= ROCKET_RANGE_TILES;
        });
        if (!inRange) continue;

        const dmg = computeBigRocketDamage(b);
        let score = priorityMap[b.type] || 45;
        if (curHp <= dmg) {
          // Instant destroy (Base) or instant capture (building)!
          score += b.type === 'base' ? 500 : 80;
        } else if (curHp <= dmg * 2 && b.type === 'base') {
          score += 45;
        }

        if (score > bestScore) {
          bestScore = score;
          bestTarget = b;
        }
      }

      if (!bestTarget) break;

      const res = sim.applyCommand(this.seat, {
        type: 'fireBigRocket',
        targetBuildingId: bestTarget.id
      });
      if (res && res.ok) {
        const prevHp = projectedHp.has(bestTarget.id)
          ? projectedHp.get(bestTarget.id)
          : (bestTarget.hp ?? bestTarget.maxHp ?? 200);
        projectedHp.set(bestTarget.id, prevHp - computeBigRocketDamage(bestTarget));
      } else {
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 5. Coordinated Battle Robot Attacks (multi-wave, priority targeting)
  // --------------------------------------------------------------------------
  _stepBattleAttacks(sim, myTeam) {
    const allowExplored = Boolean(this.profile.allowLightCheat);
    const maxWaves = this.profile.maxWavesPerTick || 1;

    for (let wave = 0; wave < maxWaves; wave++) {
      const reach = getEnemyTargetsInReach(sim, this.seat);
      if (reach.targets.length === 0 || reach.availableRobots < this.profile.finisherThreshold) break;

      const visibleTargets = reach.targets.filter(t => {
        const c = getBuildingCenter(t.building);
        return isTileVisibleToTeam(sim, myTeam, c.x, c.y, allowExplored);
      });
      if (visibleTargets.length === 0) break;

      visibleTargets.sort((a, b) => {
        const scoreTarget = (t) => {
          const bld = t.building;
          const hpRatio = (bld.hp || 1) / (bld.maxHp || 1);
          let s = 60 - t.distance * 2.5;
          if (bld.type === 'base') s += hpRatio <= 0.5 ? 120 : 55;
          if (bld.type === 'rocketStation') s += 65;
          if (bld.type === 'radarTower') s += 55;
          if (bld.type === 'militaryStation') s += 50;
          if (bld.type === 'robotFactory') s += 45;
          if (bld.type === 'munitionsFactory') s += 35;
          if (hpRatio <= 0.45) s += 40;
          else if (hpRatio <= 0.7) s += 20;
          return s;
        };
        return scoreTarget(b) - scoreTarget(a);
      });

      let dispatchedThisWave = false;
      for (const target of visibleTargets) {
        const hpRatio = (target.building.hp || 1) / (target.building.maxHp || 1);
        const minNeeded = hpRatio <= 0.45 ? this.profile.finisherThreshold : this.profile.attackThreshold;
        if (target.availableRobots < minNeeded) continue;

        const sendCount = Math.min(target.availableRobots, this.profile.maxSendPerWave);
        const res = sim.applyCommand(this.seat, {
          type: 'battleAttack',
          targetBuildingId: target.buildingId,
          count: sendCount
        });
        if (res && res.ok && res.dispatchedCount > 0) {
          dispatchedThisWave = true;
          break;
        }
      }
      if (!dispatchedThisWave) break;
    }
  }

  // --------------------------------------------------------------------------
  // 6. Reclaim Depleted Oil Pumpjacks
  // --------------------------------------------------------------------------
  _stepDepletedOilCleanup(sim, myBuildings) {
    for (const b of myBuildings) {
      if (b.type !== 'oilPump' || !isBuildingActive(b)) continue;
      const c = getBuildingCenter(b);
      const remaining = countNearbyNodes(sim, c.x, c.y, RESOURCE_NODES.OIL, 5);
      if (remaining === 0) {
        sim.applyCommand(this.seat, { type: 'deconstruct', buildingId: b.id });
        break; // One at a time
      }
    }
  }

  // --------------------------------------------------------------------------
  // 7. Adaptive Construction & Relentless Forward Territory Creep
  // --------------------------------------------------------------------------
  _stepConstruction(sim, myTeam, myBuildings, myBase, threat) {
    const now = sim.simTime || 0;
    const underConstruction = myBuildings.filter(b => !isBuildingActive(b)).length;
    if (underConstruction >= this.profile.maxSimultaneousBuilds) return;

    const counts = {};
    for (const b of myBuildings) {
      counts[b.type] = (counts[b.type] || 0) + 1;
    }

    const res = getSeatResources(sim, this.seat) || {};
    const candidates = [];

    // A. Emergency defense if under attack
    if (threat.underAttack) {
      if (this.profile.useRadarTowers && (counts.radarTower || 0) < this.profile.maxRadarTowers) {
        candidates.push({ type: 'radarTower', mode: 'defend', anchor: getBuildingCenter(threat.building) });
      }
      if ((counts.militaryStation || 0) < this.profile.maxMilitaryStations) {
        candidates.push({ type: 'militaryStation', mode: 'defend', anchor: getBuildingCenter(threat.building) });
      }
    }

    // B. Core build order (check first 3 missing steps so one unplaceable extractor never stalls the whole AI!)
    const seen = {};
    let orderAdded = 0;
    for (const bType of this.profile.buildOrder) {
      seen[bType] = (seen[bType] || 0) + 1;
      if ((counts[bType] || 0) < seen[bType]) {
        const failUntil = this._placeFailCooldown.get(bType) || 0;
        if (now >= failUntil) {
          candidates.push({ type: bType, mode: 'normal' });
          orderAdded++;
          if (orderAdded >= 3) break;
        }
      }
    }

    // C. Dynamic economy bottleneck scaling
    if ((res.steel || 0) < 4.0) {
      if ((counts.ironMine || 0) < this.profile.maxSteelFoundries) candidates.push({ type: 'ironMine', mode: 'normal' });
      if ((counts.steelFoundry || 0) < this.profile.maxSteelFoundries) candidates.push({ type: 'steelFoundry', mode: 'normal' });
    }
    if ((res.cement || 0) < 4.0) {
      if ((counts.quarry || 0) < this.profile.maxCementPlants) candidates.push({ type: 'quarry', mode: 'normal' });
      if ((counts.cementPlant || 0) < this.profile.maxCementPlants) candidates.push({ type: 'cementPlant', mode: 'normal' });
    }
    if ((res.electronics || 0) < 3.0 && (counts.electronicsFab || 0) < this.profile.maxElectronicsFabs) {
      if ((counts.quartzMine || 0) < this.profile.maxElectronicsFabs) candidates.push({ type: 'quartzMine', mode: 'normal' });
      if ((counts.siliconRefinery || 0) < this.profile.maxElectronicsFabs) candidates.push({ type: 'siliconRefinery', mode: 'normal' });
      candidates.push({ type: 'electronicsFab', mode: 'normal' });
    }
    if ((counts.oilPump || 0) === 0) {
      candidates.push({ type: 'oilPump', mode: 'normal' });
    }

    // D. Forward Territory Creep & Military Saturation
    if (this.profile.aggressiveExpansion) {
      const reach = getEnemyTargetsInReach(sim, this.seat);
      const hasTargetsInReach = reach.targets.length > 0;

      if (!hasTargetsInReach) {
        // Push territory relentlessly toward the enemy!
        if ((counts.militaryStation || 0) < this.profile.maxMilitaryStations && this.expansionStep % 3 === 1) {
          candidates.push({ type: 'militaryStation', mode: 'forward' });
        }
        if (this.profile.useRadarTowers && (counts.radarTower || 0) < this.profile.maxRadarTowers && this.expansionStep % 3 === 2) {
          candidates.push({ type: 'radarTower', mode: 'forward' });
        }
        if ((counts.storageDepot || 0) < this.profile.maxStorageDepots) {
          candidates.push({ type: 'storageDepot', mode: 'forward' });
        }
      }

      // Build up full military & artillery presence at the front
      if ((counts.militaryStation || 0) < this.profile.maxMilitaryStations) {
        candidates.push({ type: 'militaryStation', mode: 'forward' });
      }
      if (this.profile.useRadarTowers && (counts.radarTower || 0) < this.profile.maxRadarTowers) {
        candidates.push({ type: 'radarTower', mode: 'forward' });
      }
      if (this.profile.useRocketStations && (counts.rocketFactory || 0) >= 1 && (counts.rocketStation || 0) < this.profile.maxRocketStations) {
        candidates.push({ type: 'rocketStation', mode: 'forward' });
      }
      if ((counts.robotFactory || 0) < this.profile.maxRobotFactories) {
        candidates.push({ type: 'robotFactory', mode: 'normal' });
      }
      if ((counts.munitionsFactory || 0) < this.profile.maxMunitionsFactories) {
        candidates.push({ type: 'munitionsFactory', mode: 'normal' });
      }
      if (this.profile.useChargingStations && (counts.chargingStation || 0) < 2) {
        candidates.push({ type: 'chargingStation', mode: 'forward' });
      }
    }

    // Try candidates in priority order
    const triedTypes = new Set();
    for (const cand of candidates) {
      if (triedTypes.has(cand.type)) continue;
      triedTypes.add(cand.type);

      const failUntil = this._placeFailCooldown.get(cand.type) || 0;
      if (now < failUntil) continue;

      const def = BUILDINGS[cand.type];
      if (!def || !canAffordCost(sim, this.seat, def.cost)) continue;

      const spot = this._findBestPlacement(sim, myTeam, cand.type, myBuildings, myBase, cand.mode, cand.anchor);
      if (!spot) {
        // Cooldown briefly so we don't spin on an unplaceable resource extractor (e.g. no nearby oil)
        this._placeFailCooldown.set(cand.type, now + 6);
        continue;
      }

      const placed = sim.applyCommand(this.seat, {
        type: 'placeBuilding',
        buildingType: cand.type,
        x: spot.x,
        y: spot.y,
        rot: spot.rot
      });
      if (placed && placed.ok) {
        this.expansionStep++;
        return; // Place one per tick cleanly
      }
    }
  }

  _findBestPlacement(sim, myTeam, buildingType, myBuildings, myBase, mode = 'normal', customAnchor = null) {
    const def = BUILDINGS[buildingType];
    if (!def) return null;

    const baseCenter = getBuildingCenter(myBase);
    const pushTarget = customAnchor || this._getPushTarget(sim, myBase);

    const isForwardType =
      mode === 'forward' ||
      buildingType === 'militaryStation' ||
      buildingType === 'radarTower' ||
      buildingType === 'rocketStation' ||
      buildingType === 'storageDepot';

    const isExtractor = Boolean(def.harvests && def.harvests !== RESOURCE_NODES.CROP);

    // Choose which friendly buildings to search around (keeps search fast & focused)
    const activeBuildings = myBuildings.filter(b => isBuildingActive(b));
    let searchAnchors;

    if (mode === 'defend' && customAnchor) {
      searchAnchors = [...activeBuildings]
        .sort((a, b) => {
          const ca = getBuildingCenter(a);
          const cb = getBuildingCenter(b);
          return Math.hypot(ca.x - customAnchor.x, ca.y - customAnchor.y) -
            Math.hypot(cb.x - customAnchor.x, cb.y - customAnchor.y);
        })
        .slice(0, 3);
    } else if (isForwardType) {
      searchAnchors = [...activeBuildings]
        .sort((a, b) => {
          const ca = getBuildingCenter(a);
          const cb = getBuildingCenter(b);
          return Math.hypot(ca.x - pushTarget.x, ca.y - pushTarget.y) -
            Math.hypot(cb.x - pushTarget.x, cb.y - pushTarget.y);
        })
        .slice(0, 4);
    } else if (isExtractor) {
      searchAnchors = activeBuildings.slice(0, 8);
    } else {
      // Factories & utility: stay close to Base for ultra-fast Carrier turnaround!
      searchAnchors = [...activeBuildings]
        .sort((a, b) => {
          const ca = getBuildingCenter(a);
          const cb = getBuildingCenter(b);
          return Math.hypot(ca.x - baseCenter.x, ca.y - baseCenter.y) -
            Math.hypot(cb.x - baseCenter.x, cb.y - baseCenter.y);
        })
        .slice(0, 3);
    }

    const desiredAnchor = mode === 'defend' && customAnchor
      ? customAnchor
      : (isForwardType ? pushTarget : baseCenter);

    let bestSpot = null;
    let bestScore = -Infinity;
    const tested = new Set();

    for (const ab of searchAnchors) {
      const sc = getBuildingCenter(ab);
      const rad = Math.min(11, (BUILDINGS[ab.type]?.territoryRadius || 7) + 1);
      const step = isExtractor ? 1 : 1;

      for (let dy = -rad; dy <= rad; dy += step) {
        for (let dx = -rad; dx <= rad; dx += step) {
          const tx = Math.floor(sc.x + dx);
          const ty = Math.floor(sc.y + dy);
          const key = `${tx},${ty}`;
          if (tested.has(key)) continue;
          tested.add(key);

          // Quick pre-check: for extractors, ensure there's at least 1 matching node nearby before full validation
          let nodeCount = 0;
          if (isExtractor) {
            nodeCount = countNearbyNodes(sim, tx + def.w * 0.5, ty + def.h * 0.5, def.harvests, 5);
            if (nodeCount === 0) continue;
          }

          // Try best rotation (prefer door adjacent to existing road)
          let chosenRot = -1;
          let doorBonus = 0;
          for (let rot = 0; rot < 4; rot++) {
            if (!canPlaceBuildingAt(sim, this.seat, buildingType, tx, ty, rot)) continue;
            const door = getBuildingDoorTile({ type: buildingType, x: tx, y: ty, rot });
            const dt = getTileAt(sim, door.x, door.y);
            if (!dt || dt.buildingId != null) continue;
            const onRoad = isAlliedRoadAt(sim, myTeam, door.x, door.y);
            const bonus = onRoad ? 14 : 0;
            if (chosenRot === -1 || bonus > doorBonus) {
              chosenRot = rot;
              doorBonus = bonus;
              if (onRoad) break;
            }
          }
          if (chosenRot === -1) continue;

          const fp = getRotatedFootprint(def, chosenRot);
          const cx = tx + fp.w * 0.5;
          const cy = ty + fp.h * 0.5;

          let score = doorBonus;

          if (isExtractor) {
            score += nodeCount * 18;
            // Slightly prefer extractors closer to base for faster hauling
            score -= Math.hypot(cx - baseCenter.x, cy - baseCenter.y) * 0.7;
          } else if (isForwardType) {
            const dPush = Math.hypot(cx - desiredAnchor.x, cy - desiredAnchor.y);
            score -= dPush * 3.2;
            // Rocket Stations get huge bonus when within 20 tiles of known enemy target!
            if (buildingType === 'rocketStation' && dPush <= ROCKET_RANGE_TILES - 1) {
              score += 50;
            }
            // Slight spacing bonus so forward towers/stations don't stack uselessly on top of each other
            for (const other of myBuildings) {
              if (other.type === buildingType) {
                const oc = getBuildingCenter(other);
                const dOther = Math.hypot(cx - oc.x, cy - oc.y);
                if (dOther < 6) score -= (6 - dOther) * 4;
              }
            }
          } else {
            // Eco / Factory: compact cluster around Base for instant Carrier delivery
            score -= Math.hypot(cx - baseCenter.x, cy - baseCenter.y) * 1.4;
          }

          // Small breathing room bonus so roads can weave between buildings cleanly
          let tightNeighbors = 0;
          for (const other of myBuildings) {
            const ofp = getFootprint(other);
            if (
              tx < other.x + ofp.w + 1 &&
              tx + fp.w + 1 > other.x &&
              ty < other.y + ofp.h + 1 &&
              ty + fp.h + 1 > other.y
            ) {
              tightNeighbors++;
            }
          }
          score -= tightNeighbors * 3.5;

          if (score > bestScore) {
            bestScore = score;
            bestSpot = { x: tx, y: ty, rot: chosenRot };
          }
        }
      }
    }

    return bestSpot;
  }
}
