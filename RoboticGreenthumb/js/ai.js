// Robotic Greenthumb – Unbeatable Tactical & Macro AI Controller
// Pure ES Module (zero DOM dependencies)
// Easy: Relentless, hyper-aggressive rush + light economy/logistics cheats (already unbeatable for normal players).
// Medium: Extreme tempo, multi-front swarms, faster build/production overdrive & nonstop rockets.
// Hard: Instant long-range Big Rocket bombardment the second the player places their first building + full overdrive.

import {
  BASE_MAX_BUFFER,
  BUILDINGS,
  ELEVATION,
  MAX_BUFFER,
  RESOURCE_NODES,
  ROAD_CEMENT_COST,
  ROCKET_RANGE_TILES,
  getBuildingDoorTile,
  getRotatedFootprint,
  roundDec
} from './constants.js';
import { getEnemyTargetsInReach } from './combat.js';

const BIG_ROCKET_SPEED = 9.5; // matches combat.js

// Aggressive rush-first build order: Robot Factory + Forward Military & Radar ASAP, then double eco & rockets
const RUSH_BUILD_ORDER = [
  'robotFactory',
  'militaryStation',
  'ironMine',
  'steelFoundry',
  'quarry',
  'cementPlant',
  'radarTower',
  'woodcutter',
  'quartzMine',
  'siliconRefinery',
  'electronicsFab',
  'oilPump',
  'munitionsFactory',
  'robotFactory',
  'militaryStation',
  'rocketFactory',
  'rocketStation',
  'chargingStation',
  'radarTower',
  'ironMine',
  'steelFoundry',
  'munitionsFactory',
  'militaryStation',
  'rocketStation'
];

const DIFFICULTY_PROFILES = {
  easy: {
    cadenceSec: 0.55,
    maxSimultaneousBuilds: 4,
    maxBuildsPerTick: 2,
    roadsPerTick: 3,
    attackThreshold: 2,
    finisherThreshold: 1,
    maxSendPerWave: 8,
    maxWavesPerTick: 2,
    maxBattleRobots: 24,
    targetCarriers: 5,
    targetBuilders: 4,
    targetHarvesters: 1,
    targetMiners: 2,
    targetChargers: 2,
    maxMilitaryStations: 6,
    maxRadarTowers: 6,
    maxRocketStations: 3,
    maxRobotFactories: 3,
    maxSteelFoundries: 2,
    maxCementPlants: 2,
    maxElectronicsFabs: 2,
    maxMunitionsFactories: 2,
    maxStorageDepots: 10,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    // Light cheats so Easy is genuinely unbeatable for human players
    cheatIntervalSec: 2.5,
    cheatBuildBoost: 0.45,
    cheatCycleBoost: 0.45,
    cheatTrickle: { wood: 0.5, cement: 0.8, steel: 0.8, electronics: 0.5, oil: 0.4, smallAmmo: 0.4 },
    cheatFactoryFeed: { steel: 0.6, electronics: 0.35 },
    cheatStationAmmoFeed: 0.6,
    cheatRocketFeed: 0.25,
    cheatMinBattery: 0.35,
    cheatBuildingRegen: 0,
    mapSense: true,
    instantMissileBombardment: false,
    buildOrder: RUSH_BUILD_ORDER
  },
  medium: {
    cadenceSec: 0.35,
    maxSimultaneousBuilds: 5,
    maxBuildsPerTick: 2,
    roadsPerTick: 4,
    attackThreshold: 2,
    finisherThreshold: 1,
    maxSendPerWave: 10,
    maxWavesPerTick: 3,
    maxBattleRobots: 28,
    targetCarriers: 5,
    targetBuilders: 4,
    targetHarvesters: 1,
    targetMiners: 2,
    targetChargers: 2,
    maxMilitaryStations: 7,
    maxRadarTowers: 7,
    maxRocketStations: 4,
    maxRobotFactories: 3,
    maxSteelFoundries: 3,
    maxCementPlants: 2,
    maxElectronicsFabs: 2,
    maxMunitionsFactories: 3,
    maxStorageDepots: 12,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    cheatIntervalSec: 2.0,
    cheatBuildBoost: 0.85,
    cheatCycleBoost: 0.85,
    cheatTrickle: { wood: 0.8, cement: 1.4, steel: 1.4, electronics: 0.9, oil: 0.7, smallAmmo: 0.8 },
    cheatFactoryFeed: { steel: 1.0, electronics: 0.55 },
    cheatStationAmmoFeed: 1.0,
    cheatRocketFeed: 0.5,
    cheatMinBattery: 0.55,
    cheatBuildingRegen: 2.0,
    mapSense: true,
    instantMissileBombardment: false,
    buildOrder: [
      ...RUSH_BUILD_ORDER,
      'militaryStation',
      'radarTower',
      'rocketStation',
      'robotFactory'
    ]
  },
  hard: {
    cadenceSec: 0.25,
    maxSimultaneousBuilds: 6,
    maxBuildsPerTick: 3,
    roadsPerTick: 5,
    attackThreshold: 2,
    finisherThreshold: 1,
    maxSendPerWave: 12,
    maxWavesPerTick: 4,
    maxBattleRobots: 30,
    targetCarriers: 4,
    targetBuilders: 4,
    targetHarvesters: 1,
    targetMiners: 1,
    targetChargers: 2,
    maxMilitaryStations: 8,
    maxRadarTowers: 8,
    maxRocketStations: 5,
    maxRobotFactories: 4,
    maxSteelFoundries: 3,
    maxCementPlants: 2,
    maxElectronicsFabs: 2,
    maxMunitionsFactories: 3,
    maxStorageDepots: 14,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    cheatIntervalSec: 1.5,
    cheatBuildBoost: 1.4,
    cheatCycleBoost: 1.4,
    cheatTrickle: { wood: 1.2, cement: 2.0, steel: 2.2, electronics: 1.5, oil: 1.2, smallAmmo: 1.2 },
    cheatFactoryFeed: { steel: 1.5, electronics: 0.85 },
    cheatStationAmmoFeed: 1.5,
    cheatRocketFeed: 0.85,
    cheatMinBattery: 0.85,
    cheatBuildingRegen: 6.0,
    mapSense: true,
    // HARD EXCLUSIVE: Immediately bombards the player with Big Rockets the second they place their first building!
    instantMissileBombardment: true,
    bombardmentIntervalSec: 4.0,
    newBuildingReactionCooldownSec: 1.5,
    buildOrder: [
      ...RUSH_BUILD_ORDER,
      'militaryStation',
      'radarTower',
      'rocketStation',
      'robotFactory',
      'militaryStation',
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
    this.timer = 0.15 + (seat % 4) * 0.08;
    this.cheatTimer = 0;
    this.bombardmentActive = false;
    this.bombardmentTimer = 0;
    this.newBuildingReactionCooldown = 0;
    this.seenEnemyBuildingIds = new Set();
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

    const myTeam = getTeam(sim, this.seat);

    // 1. Per-tick AI economy/build overdrive & Hard instant missile bombardment trigger
    this._stepDifficultyAssists(sim, dt);
    if (this.profile.instantMissileBombardment) {
      this._stepHardInstantBombardment(sim, myTeam, dt);
    }

    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.profile.cadenceSec;

    const myBuildings = (sim.buildings || []).filter(b => b.owner === this.seat && isBuildingAlive(b));
    const myBase = myBuildings.find(b => b.type === 'base');
    if (!myBase) return;

    this._updateScoutingMemory(sim, myTeam, myBase);
    const threat = this._detectThreat(sim, myTeam, myBuildings, myBase);

    // 2. Dynamic 5-level building priorities
    this._stepBuildingPriorities(sim, myBuildings, threat);

    // 3. Connect buildings to road network
    this._stepRoadNetwork(sim, myTeam, myBuildings, myBase);

    // 4. Multi-factory robot production
    this._stepRobotProduction(sim, myBuildings, threat);

    // 5. Big Rocket strikes from Rocket Stations
    if (this.profile.useRocketStations) {
      this._stepBigRocketStrikes(sim, myTeam, myBuildings);
    }

    // 6. Coordinated multi-wave Battle Robot attacks
    this._stepBattleAttacks(sim, myTeam);

    // 7. Reclaim depleted Oil Pumpjacks
    this._stepDepletedOilCleanup(sim, myBuildings);

    // 8. Relentless parallel construction & forward territory creep
    this._stepConstruction(sim, myTeam, myBuildings, myBase, threat);
  }

  // --------------------------------------------------------------------------
  // Difficulty Assists (Economy, Build/Cycle Overdrive, Logistics Feed)
  // --------------------------------------------------------------------------
  _stepDifficultyAssists(sim, dt) {
    const p = this.profile;
    const base = typeof sim.getPlayerBase === 'function'
      ? sim.getPlayerBase(this.seat)
      : (sim.buildings || []).find(b => b.owner === this.seat && b.type === 'base' && isBuildingAlive(b));
    if (!base) return;

    const buildBoost = p.cheatBuildBoost || 0;
    const cycleBoost = p.cheatCycleBoost || 0;
    const regen = p.cheatBuildingRegen || 0;

    if (buildBoost > 0 || cycleBoost > 0 || regen > 0) {
      for (const b of sim.buildings || []) {
        if (b.owner !== this.seat || b.destroyed) continue;
        const def = BUILDINGS[b.type];
        if (!def) continue;

        if (b.state === 'blueprint' && buildBoost > 0 && b.buildProgress < 1) {
          // Accelerate even before builders arrive so forward creep is unstoppable
          b.buildProgress = Math.min(0.99, b.buildProgress + (dt * buildBoost) / Math.max(1, def.buildTime));
          b.hp = Math.min(b.maxHp, Math.max(b.hp, Math.round(b.maxHp * b.buildProgress)));
        } else if (b.state === 'active') {
          if (cycleBoost > 0 && b.cycleTimer > 0 && def.cycleSec) {
            b.cycleTimer = Math.min(def.cycleSec - 0.01, b.cycleTimer + dt * cycleBoost);
          }
          if (regen > 0 && b.hp < b.maxHp) {
            b.hp = Math.min(b.maxHp, b.hp + regen * dt);
          }
        }
      }
    }

    // Periodic resource trickle & direct logistics feed so factories/stations never starve
    this.cheatTimer += dt;
    const interval = p.cheatIntervalSec || 3.0;
    if (this.cheatTimer >= interval) {
      this.cheatTimer -= interval;

      // Base resource trickle
      const inv = base.outputs;
      if (inv && p.cheatTrickle) {
        for (const [res, amt] of Object.entries(p.cheatTrickle)) {
          const cur = inv[res] || 0;
          if (cur < BASE_MAX_BUFFER * 0.75) {
            inv[res] = roundDec(Math.min(BASE_MAX_BUFFER, cur + amt));
          }
        }
      }

      // Direct logistics top-up for Robot Factories, Military Stations & Rocket Stations
      for (const b of sim.buildings || []) {
        if (b.owner !== this.seat || !isBuildingActive(b)) continue;
        if (!b.inputs) b.inputs = {};

        if (b.type === 'robotFactory' && p.cheatFactoryFeed) {
          for (const [res, amt] of Object.entries(p.cheatFactoryFeed)) {
            const cur = b.inputs[res] || 0;
            if (cur < MAX_BUFFER) {
              b.inputs[res] = roundDec(Math.min(MAX_BUFFER, cur + amt));
            }
          }
        } else if (b.type === 'militaryStation' && p.cheatStationAmmoFeed > 0) {
          const cur = b.inputs.smallAmmo || 0;
          if (cur < MAX_BUFFER) {
            b.inputs.smallAmmo = roundDec(Math.min(MAX_BUFFER, cur + p.cheatStationAmmoFeed));
          }
        } else if (b.type === 'rocketStation' && p.cheatRocketFeed > 0) {
          const cur = b.inputs.bigRocket || 0;
          if (cur < MAX_BUFFER) {
            b.inputs.bigRocket = roundDec(Math.min(MAX_BUFFER, cur + p.cheatRocketFeed));
          }
        }
      }

      // Prevent AI robots from falling into battery crawl mode
      if (p.cheatMinBattery > 0) {
        for (const r of sim.robots || []) {
          if (r.owner === this.seat && !r.dead && r.battery < p.cheatMinBattery) {
            r.battery = Math.min(1.0, p.cheatMinBattery + 0.15);
          }
        }
      }
    }
  }

  // --------------------------------------------------------------------------
  // HARD EXCLUSIVE: Immediate Long-Range Missile Bombardment on First Building
  // --------------------------------------------------------------------------
  _stepHardInstantBombardment(sim, myTeam, dt) {
    if (this.newBuildingReactionCooldown > 0) {
      this.newBuildingReactionCooldown = Math.max(0, this.newBuildingReactionCooldown - dt);
    }

    // Scan all living enemy buildings (including fresh blueprints!)
    const enemyBuildings = [];
    const newlyPlaced = [];
    for (const b of sim.buildings || []) {
      if (!isBuildingAlive(b)) continue;
      const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
      if (bTeam === myTeam) continue;
      enemyBuildings.push(b);

      if (b.type !== 'base') {
        if (!this.seenEnemyBuildingIds.has(b.id)) {
          this.seenEnemyBuildingIds.add(b.id);
          newlyPlaced.push(b);
        }
      }
    }

    // Trigger bombardment the VERY SECOND an enemy places their first non-base building!
    if (newlyPlaced.length > 0) {
      this.bombardmentActive = true;
      if (this.newBuildingReactionCooldown <= 0) {
        this._launchLongRangeBigRocket(sim, myTeam, newlyPlaced[0]);
        this.newBuildingReactionCooldown = this.profile.newBuildingReactionCooldownSec || 1.5;
        this.bombardmentTimer = this.profile.bombardmentIntervalSec || 4.0;
        return;
      }
    }

    if (!this.bombardmentActive || enemyBuildings.length === 0) return;

    this.bombardmentTimer -= dt;
    if (this.bombardmentTimer > 0) return;
    this.bombardmentTimer = this.profile.bombardmentIntervalSec || 4.0;

    // Pick highest-value enemy building to bombard relentlessly
    const priorityMap = {
      rocketStation: 115,
      militaryStation: 105,
      radarTower: 100,
      robotFactory: 95,
      munitionsFactory: 85,
      steelFoundry: 80,
      cementPlant: 78,
      base: 75,
      electronicsFab: 72
    };

    let bestTarget = null;
    let bestScore = -1;
    for (const b of enemyBuildings) {
      const dmg = computeBigRocketDamage(b);
      const hp = b.hp ?? b.maxHp ?? 200;
      let score = priorityMap[b.type] || 65;
      // Strongly prefer newly built / finishable non-base structures to cripple the player immediately
      if (b.state === 'blueprint') score += 45;
      if (hp <= dmg) score += b.type === 'base' ? 500 : 55;
      if (score > bestScore) {
        bestScore = score;
        bestTarget = b;
      }
    }

    if (bestTarget) {
      this._launchLongRangeBigRocket(sim, myTeam, bestTarget);
    }
  }

  _launchLongRangeBigRocket(sim, myTeam, target) {
    if (!target || !isBuildingAlive(target)) return false;

    // Launch from closest active Rocket Station if available, otherwise straight from Main Base
    let launcher = null;
    let bestDist = Infinity;
    const tc = getBuildingCenter(target);
    for (const b of sim.buildings || []) {
      if (b.owner !== this.seat || !isBuildingActive(b)) continue;
      if (b.type !== 'rocketStation' && b.type !== 'base') continue;
      const bc = getBuildingCenter(b);
      const d = Math.hypot(bc.x - tc.x, bc.y - tc.y);
      const prefer = b.type === 'rocketStation' ? d - 20 : d;
      if (prefer < bestDist) {
        bestDist = prefer;
        launcher = b;
      }
    }
    if (!launcher) return false;

    if (!Array.isArray(sim.projectiles)) sim.projectiles = [];
    if (!Array.isArray(sim.effects)) sim.effects = [];
    if (!Array.isArray(sim.events)) sim.events = [];

    const start = getBuildingCenter(launcher);
    const dist = Math.max(0.5, Math.hypot(tc.x - start.x, tc.y - start.y));
    const speed = BIG_ROCKET_SPEED * 1.25;
    const duration = dist / speed;
    const projId = `proj_${sim.nextEntityId ? sim.nextEntityId++ : Math.floor(Math.random() * 1e9)}`;

    sim.projectiles.push({
      id: projId,
      kind: 'bigRocket',
      owner: this.seat,
      team: myTeam,
      x: start.x,
      y: start.y,
      startX: start.x,
      startY: start.y,
      targetX: tc.x,
      targetY: tc.y,
      targetBuildingId: target.id,
      targetRobotId: null,
      speed,
      progress: 0,
      duration,
      arcHeight: Math.min(7.5, 2.0 + dist * 0.16),
      color: sim.players?.[this.seat]?.color || '#ef4444'
    });

    sim.effects.push({
      id: `fx_${sim.nextEntityId ? sim.nextEntityId++ : Math.floor(Math.random() * 1e9)}`,
      type: 'smoke',
      x: start.x,
      y: start.y,
      radius: 1.4,
      age: 0,
      duration: 0.9,
      color: '#cbd5e1'
    });

    sim.events.push({
      type: 'bigRocketLaunched',
      projectileId: projId,
      owner: this.seat,
      stationId: launcher.id,
      targetBuildingId: target.id
    });

    return true;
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
      const canSee = this.profile.mapSense
        ? true
        : isTileVisibleToTeam(sim, myTeam, c.x, c.y, true);
      if (!canSee) continue;

      const d = Math.hypot(c.x - baseCenter.x, c.y - baseCenter.y);
      let s = 120 - d;
      if (b.type === 'base') s += 20;
      if (b.type === 'militaryStation' || b.type === 'rocketStation') s += 14;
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
    return {
      x: Math.max(4, Math.min(w - 5, w - bc.x)),
      y: Math.max(4, Math.min(h - 5, h - bc.y))
    };
  }

  _detectThreat(sim, myTeam, myBuildings, myBase) {
    let threatenedBuilding = null;
    let maxUrgency = 0;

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

    for (const r of sim.robots || []) {
      if (r.type !== 'battle' || r.dead || r.garrisoned) continue;
      const rTeam = r.team !== undefined ? r.team : getTeam(sim, r.owner);
      if (rTeam === myTeam) continue;
      if (!this.profile.mapSense && !isTileVisibleToTeam(sim, myTeam, r.x, r.y, false)) continue;

      for (const b of myBuildings) {
        const d = distToBuilding(r.x, r.y, b);
        if (d <= 15) {
          const urgency = (17 - d) * (b.type === 'base' ? 10 : 5);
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
  // 2. Dynamic 5-Level Priority Management
  // --------------------------------------------------------------------------
  _stepBuildingPriorities(sim, myBuildings, threat) {
    for (const b of myBuildings) {
      if (b.type === 'base') continue;
      let desired = 3;

      if (!isBuildingActive(b)) {
        if (
          b.type === 'radarTower' ||
          b.type === 'militaryStation' ||
          b.type === 'robotFactory' ||
          b.type === 'rocketStation' ||
          b.type === 'storageDepot'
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
        }
      } else {
        const hpRatio = (b.hp ?? b.maxHp ?? 1) / (b.maxHp || 1);
        if (b.type === 'militaryStation') {
          desired = (b.inputs?.smallAmmo || 0) < 4.0 || threat.underAttack ? 5 : 4;
        } else if (b.type === 'rocketStation') {
          desired = (b.inputs?.bigRocket || 0) < 3.0 ? 5 : 4;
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
        }
        if (hpRatio < 0.75) desired = Math.max(desired, 4);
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
  // 3. Optimal Road Network
  // --------------------------------------------------------------------------
  _stepRoadNetwork(sim, myTeam, myBuildings, myBase) {
    const now = sim.simTime || 0;
    const baseDoor = getBuildingDoorTile(myBase);

    const alliedRoadTiles = [];
    const tiles = sim.map?.tiles || sim.tiles;
    const { w } = getMapDims(sim);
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

    const unconnected = myBuildings.filter(b => {
      if (b.type === 'base') return false;
      const cd = this._roadRetryCooldown.get(b.id) || 0;
      if (now < cd) return false;
      return b.autoRoadPending || !hasAdjacentAlliedRoad(sim, b, myTeam);
    });
    if (unconnected.length === 0) return;

    const roadPriority = (b) => {
      if (b.autoRoadPending) return 100;
      if (b.type === 'militaryStation' || b.type === 'robotFactory' || b.type === 'rocketStation') return 95;
      if (b.type === 'radarTower' || b.type === 'storageDepot') return 85;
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

      let okToBuild = true;
      if (typeof sim.previewRoadPath === 'function') {
        const preview = sim.previewRoadPath(this.seat, startTile.x, startTile.y, nearestRoad.x, nearestRoad.y);
        if (!preview || preview.path.length === 0 || !preview.canAfford) {
          const previewBase = sim.previewRoadPath(this.seat, startTile.x, startTile.y, baseDoor.x, baseDoor.y);
          if (previewBase && previewBase.path.length > 0 && previewBase.canAfford) {
            nearestRoad = baseDoor;
          } else {
            okToBuild = false;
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
          this._roadRetryCooldown.set(b.id, now + 4);
        }
      } else {
        this._roadRetryCooldown.set(b.id, now + 3);
      }
    }
  }

  // --------------------------------------------------------------------------
  // 4. Multi-Factory Robot Production (Battle-First Overwhelming Swarms)
  // --------------------------------------------------------------------------
  _stepRobotProduction(sim, myBuildings, threat) {
    const factories = myBuildings.filter(b => b.type === 'robotFactory' && isBuildingActive(b));
    if (factories.length === 0) return;

    const myRobots = (sim.robots || []).filter(r => r.owner === this.seat && !r.dead);
    const counts = { carrier: 0, builder: 0, harvester: 0, miner: 0, charger: 0, battle: 0 };
    for (const r of myRobots) {
      if (counts[r.type] !== undefined) counts[r.type]++;
    }

    let ecoNeed = null;
    if (counts.builder < this.profile.targetBuilders) {
      ecoNeed = 'builder';
    } else if (counts.carrier < this.profile.targetCarriers) {
      ecoNeed = 'carrier';
    } else if (counts.charger < this.profile.targetChargers && counts.battle >= 4) {
      ecoNeed = 'charger';
    } else if (counts.miner < this.profile.targetMiners && counts.battle >= 6) {
      ecoNeed = 'miner';
    } else if (counts.harvester < this.profile.targetHarvesters && counts.battle >= 6) {
      ecoNeed = 'harvester';
    }

    for (let i = 0; i < factories.length; i++) {
      const fac = factories[i];
      let desired = 'battle';

      if (threat.underAttack) {
        desired = 'battle';
      } else if (factories.length >= 2) {
        // Dedicate factories 0..N-2 permanently to Battle Robots; only last factory fills eco gaps
        if (i < factories.length - 1 && counts.battle < this.profile.maxBattleRobots) {
          desired = 'battle';
        } else if (ecoNeed && counts.battle >= 3) {
          desired = ecoNeed;
        } else {
          desired = 'battle';
        }
      } else {
        // Single factory: pump 4 Battle Robots first, then top up Builders/Carriers, then endless Battle Robots!
        if (counts.battle < 4) {
          desired = 'battle';
        } else if (ecoNeed) {
          desired = ecoNeed;
        } else {
          desired = 'battle';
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
  // 5. Big Rocket Strikes from Rocket Stations
  // --------------------------------------------------------------------------
  _stepBigRocketStrikes(sim, myTeam, myBuildings) {
    const readyStations = myBuildings.filter(
      b => b.type === 'rocketStation' && isBuildingActive(b) && Number(b.inputs?.bigRocket || 0) >= 1.0
    );
    if (readyStations.length === 0) return;

    const priorityMap = {
      base: 110,
      rocketStation: 105,
      militaryStation: 95,
      radarTower: 90,
      robotFactory: 85,
      munitionsFactory: 75,
      rocketFactory: 72,
      steelFoundry: 65,
      electronicsFab: 62
    };

    const projectedHp = new Map();

    for (let s = 0; s < readyStations.length; s++) {
      let bestTarget = null;
      let bestScore = -1;

      for (const b of sim.buildings || []) {
        if (!isBuildingAlive(b)) continue;
        const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
        if (bTeam === myTeam) continue;

        const c = getBuildingCenter(b);
        if (!this.profile.mapSense && !isTileVisibleToTeam(sim, myTeam, c.x, c.y, true)) continue;

        const curHp = projectedHp.has(b.id) ? projectedHp.get(b.id) : (b.hp ?? b.maxHp ?? 200);
        if (curHp <= 0) continue;

        const inRange = readyStations.some(st => {
          if (Number(st.inputs?.bigRocket || 0) < 1.0) return false;
          const sc = getBuildingCenter(st);
          return distToBuilding(sc.x, sc.y, b) <= ROCKET_RANGE_TILES;
        });
        if (!inRange) continue;

        const dmg = computeBigRocketDamage(b);
        let score = priorityMap[b.type] || 50;
        if (curHp <= dmg) {
          score += b.type === 'base' ? 500 : 85;
        } else if (curHp <= dmg * 2 && b.type === 'base') {
          score += 55;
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
  // 6. Coordinated Multi-Wave Battle Robot Attacks
  // --------------------------------------------------------------------------
  _stepBattleAttacks(sim, myTeam) {
    const maxWaves = this.profile.maxWavesPerTick || 2;

    for (let wave = 0; wave < maxWaves; wave++) {
      const reach = getEnemyTargetsInReach(sim, this.seat);
      if (reach.targets.length === 0 || reach.availableRobots < this.profile.finisherThreshold) break;

      const validTargets = reach.targets.filter(t => {
        if (this.profile.mapSense) return true;
        const c = getBuildingCenter(t.building);
        return isTileVisibleToTeam(sim, myTeam, c.x, c.y, true);
      });
      if (validTargets.length === 0) break;

      validTargets.sort((a, b) => {
        const scoreTarget = (t) => {
          const bld = t.building;
          const hpRatio = (bld.hp || 1) / (bld.maxHp || 1);
          let s = 70 - t.distance * 2.5;
          if (bld.type === 'base') s += hpRatio <= 0.6 ? 150 : 75;
          if (bld.type === 'rocketStation') s += 70;
          if (bld.type === 'radarTower') s += 65;
          if (bld.type === 'militaryStation') s += 60;
          if (bld.type === 'robotFactory') s += 50;
          if (bld.type === 'munitionsFactory') s += 40;
          if (hpRatio <= 0.5) s += 45;
          return s;
        };
        return scoreTarget(b) - scoreTarget(a);
      });

      let dispatchedThisWave = false;
      for (const target of validTargets) {
        const hpRatio = (target.building.hp || 1) / (target.building.maxHp || 1);
        const minNeeded = hpRatio <= 0.5 ? this.profile.finisherThreshold : this.profile.attackThreshold;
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
  // 7. Reclaim Depleted Oil Pumpjacks
  // --------------------------------------------------------------------------
  _stepDepletedOilCleanup(sim, myBuildings) {
    for (const b of myBuildings) {
      if (b.type !== 'oilPump' || !isBuildingActive(b)) continue;
      const c = getBuildingCenter(b);
      if (countNearbyNodes(sim, c.x, c.y, RESOURCE_NODES.OIL, 5) === 0) {
        sim.applyCommand(this.seat, { type: 'deconstruct', buildingId: b.id });
        break;
      }
    }
  }

  // --------------------------------------------------------------------------
  // 8. Relentless Interleaved Construction & Forward Territory Creep
  // --------------------------------------------------------------------------
  _stepConstruction(sim, myTeam, myBuildings, myBase, threat) {
    const now = sim.simTime || 0;
    let underConstruction = myBuildings.filter(b => !isBuildingActive(b)).length;
    if (underConstruction >= this.profile.maxSimultaneousBuilds) return;

    const counts = {};
    for (const b of myBuildings) {
      counts[b.type] = (counts[b.type] || 0) + 1;
    }

    const reach = getEnemyTargetsInReach(sim, this.seat);
    const hasTargetsInReach = reach.targets.length > 0;
    const candidates = [];

    // A. Immediate emergency defense if under attack
    if (threat.underAttack) {
      if (this.profile.useRadarTowers && (counts.radarTower || 0) < this.profile.maxRadarTowers) {
        candidates.push({ type: 'radarTower', mode: 'defend', anchor: getBuildingCenter(threat.building) });
      }
      if ((counts.militaryStation || 0) < this.profile.maxMilitaryStations) {
        candidates.push({ type: 'militaryStation', mode: 'defend', anchor: getBuildingCenter(threat.building) });
      }
    }

    // B. INTERLEAVED FORWARD CREEP: Never wait for 20 eco buildings before marching on the enemy!
    // Once we have a Robot Factory + 1 Military Station, actively push territory every other step until in reach!
    const readyToCreep = (counts.robotFactory || 0) >= 1 && (counts.militaryStation || 0) >= 1;
    if (this.profile.aggressiveExpansion && readyToCreep && !hasTargetsInReach && this.expansionStep % 2 === 0) {
      if ((counts.militaryStation || 0) < this.profile.maxMilitaryStations && this.expansionStep % 4 === 2) {
        candidates.push({ type: 'militaryStation', mode: 'forward' });
      }
      if (this.profile.useRadarTowers && (counts.radarTower || 0) < this.profile.maxRadarTowers && this.expansionStep % 6 === 4) {
        candidates.push({ type: 'radarTower', mode: 'forward' });
      }
      if ((counts.storageDepot || 0) < this.profile.maxStorageDepots) {
        candidates.push({ type: 'storageDepot', mode: 'forward' });
      }
    }

    // C. Core rush build order (check up to 4 missing steps so nothing ever stalls)
    const seen = {};
    let orderAdded = 0;
    for (const bType of this.profile.buildOrder) {
      seen[bType] = (seen[bType] || 0) + 1;
      if ((counts[bType] || 0) < seen[bType]) {
        const failUntil = this._placeFailCooldown.get(bType) || 0;
        if (now >= failUntil) {
          candidates.push({ type: bType, mode: 'normal' });
          orderAdded++;
          if (orderAdded >= 4) break;
        }
      }
    }

    // D. Continuous frontline & military saturation
    if (this.profile.aggressiveExpansion) {
      if (!hasTargetsInReach && (counts.storageDepot || 0) < this.profile.maxStorageDepots) {
        candidates.push({ type: 'storageDepot', mode: 'forward' });
      }
      if ((counts.militaryStation || 0) < this.profile.maxMilitaryStations) {
        candidates.push({ type: 'militaryStation', mode: 'forward' });
      }
      if (this.profile.useRadarTowers && (counts.radarTower || 0) < this.profile.maxRadarTowers) {
        candidates.push({ type: 'radarTower', mode: 'forward' });
      }
      if (this.profile.useRocketStations && (counts.rocketStation || 0) < this.profile.maxRocketStations) {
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

    let placedThisTick = 0;
    const maxBuildsPerTick = this.profile.maxBuildsPerTick || 1;
    const triedTypes = new Set();

    for (const cand of candidates) {
      if (placedThisTick >= maxBuildsPerTick) break;
      if (underConstruction >= this.profile.maxSimultaneousBuilds) break;
      if (triedTypes.has(cand.type)) continue;
      triedTypes.add(cand.type);

      const failUntil = this._placeFailCooldown.get(cand.type) || 0;
      if (now < failUntil) continue;

      const def = BUILDINGS[cand.type];
      if (!def || !canAffordCost(sim, this.seat, def.cost)) continue;

      const spot = this._findBestPlacement(sim, myTeam, cand.type, myBuildings, myBase, cand.mode, cand.anchor);
      if (!spot) {
        this._placeFailCooldown.set(cand.type, now + 5);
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
        placedThisTick++;
        underConstruction++;
        if (placed.building) myBuildings.push(placed.building);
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

    // Note: map.recomputeTerritory expands territory from placed buildings too, so include all living buildings for forward creep!
    const anchorPool = isForwardType ? myBuildings : myBuildings.filter(b => isBuildingActive(b));
    const pool = anchorPool.length > 0 ? anchorPool : [myBase];
    let searchAnchors;

    if (mode === 'defend' && customAnchor) {
      searchAnchors = [...pool]
        .sort((a, b) => {
          const ca = getBuildingCenter(a);
          const cb = getBuildingCenter(b);
          return Math.hypot(ca.x - customAnchor.x, ca.y - customAnchor.y) -
            Math.hypot(cb.x - customAnchor.x, cb.y - customAnchor.y);
        })
        .slice(0, 3);
    } else if (isForwardType) {
      searchAnchors = [...pool]
        .sort((a, b) => {
          const ca = getBuildingCenter(a);
          const cb = getBuildingCenter(b);
          return Math.hypot(ca.x - pushTarget.x, ca.y - pushTarget.y) -
            Math.hypot(cb.x - pushTarget.x, cb.y - pushTarget.y);
        })
        .slice(0, 4);
    } else if (isExtractor) {
      searchAnchors = pool.slice(0, 8);
    } else {
      searchAnchors = [...pool]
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
      const rad = Math.min(11, (BUILDINGS[ab.type]?.territoryRadius || 7) + 2);

      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const tx = Math.floor(sc.x + dx);
          const ty = Math.floor(sc.y + dy);
          const key = `${tx},${ty}`;
          if (tested.has(key)) continue;
          tested.add(key);

          let nodeCount = 0;
          if (isExtractor) {
            nodeCount = countNearbyNodes(sim, tx + def.w * 0.5, ty + def.h * 0.5, def.harvests, 5);
            if (nodeCount === 0) continue;
          }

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
            score -= Math.hypot(cx - baseCenter.x, cy - baseCenter.y) * 0.7;
          } else if (isForwardType) {
            const dPush = Math.hypot(cx - desiredAnchor.x, cy - desiredAnchor.y);
            score -= dPush * 4.0;
            if (buildingType === 'rocketStation' && dPush <= ROCKET_RANGE_TILES - 1) {
              score += 65;
            }
            // Don't stack identical forward buildings on top of each other
            for (const other of myBuildings) {
              if (other.type === buildingType) {
                const oc = getBuildingCenter(other);
                const dOther = Math.hypot(cx - oc.x, cy - oc.y);
                if (dOther < 5.5) score -= (5.5 - dOther) * 5;
              }
            }
          } else {
            score -= Math.hypot(cx - baseCenter.x, cy - baseCenter.y) * 1.4;
          }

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
          score -= tightNeighbors * 3.0;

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
