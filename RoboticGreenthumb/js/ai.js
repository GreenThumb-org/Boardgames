// Robotic Greenthumb – Rule-Abiding AI Controller
// Pure ES Module (zero DOM dependencies)
// Strictly uses sim.applyCommand(this.seat, cmd) and respects resources, territory, roads & Fog of War.

import {
  BUILDINGS,
  ELEVATION,
  RESOURCE_NODES,
  ROAD_CEMENT_COST,
  ROCKET_RANGE_TILES,
  getBuildingDoorTile,
  getRotatedFootprint
} from './constants.js';
import { getEnemyTargetsInReach, getMilitaryReach } from './combat.js';

const DIFFICULTY_PROFILES = {
  easy: {
    cadenceSec: 5.5,
    roadsPerTick: 2,
    attackThreshold: 2,
    maxBattleRobots: 4,
    maxCarriers: 3,
    maxBuilders: 1,
    maxMilitaryStations: 1,
    useChargingStations: false,
    useRadarTowers: false,
    useRocketStations: false,
    aggressiveExpansion: false,
    buildOrder: [
      'woodcutter',
      'quarry',
      'cementPlant',
      'ironMine',
      'steelFoundry',
      'oilPump',
      'quartzMine',
      'siliconRefinery',
      'electronicsFab',
      'robotFactory',
      'munitionsFactory',
      'militaryStation'
    ]
  },
  medium: {
    cadenceSec: 3.0,
    roadsPerTick: 4,
    attackThreshold: 3,
    maxBattleRobots: 8,
    maxCarriers: 5,
    maxBuilders: 2,
    maxMilitaryStations: 2,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: false,
    aggressiveExpansion: true,
    buildOrder: [
      'woodcutter',
      'quarry',
      'cementPlant',
      'ironMine',
      'steelFoundry',
      'quartzMine',
      'siliconRefinery',
      'electronicsFab',
      'oilPump',
      'robotFactory',
      'munitionsFactory',
      'militaryStation',
      'chargingStation',
      'storageDepot',
      'radarTower',
      'farm',
      'biofuelPlant'
    ]
  },
  hard: {
    cadenceSec: 1.4,
    roadsPerTick: 8,
    attackThreshold: 3,
    maxBattleRobots: 14,
    maxCarriers: 7,
    maxBuilders: 3,
    maxMilitaryStations: 4,
    useChargingStations: true,
    useRadarTowers: true,
    useRocketStations: true,
    aggressiveExpansion: true,
    buildOrder: [
      'woodcutter',
      'quarry',
      'cementPlant',
      'ironMine',
      'steelFoundry',
      'quartzMine',
      'siliconRefinery',
      'electronicsFab',
      'oilPump',
      'robotFactory',
      'munitionsFactory',
      'militaryStation',
      'chargingStation',
      'radarTower',
      'storageDepot',
      'rocketFactory',
      'rocketStation',
      'militaryStation',
      'farm',
      'biofuelPlant',
      'radarTower'
    ]
  }
};

function getMapDims(sim) {
  return {
    w: sim.width ?? sim.map?.width ?? 72,
    h: sim.height ?? sim.map?.height ?? 72
  };
}

function getTeam(sim, seat) {
  return sim.players?.[seat]?.team ?? seat;
}

function isBuildingAlive(b) {
  return Boolean(b && !b.destroyed && (b.hp === undefined || b.hp > 0));
}

function isBuildingActive(b) {
  if (!isBuildingAlive(b)) return false;
  if (b.built !== undefined) return Boolean(b.built);
  if (b.state !== undefined) return b.state === 'active';
  return true;
}

function getBuildingCenter(b) {
  const def = BUILDINGS[b.type];
  const { w, h } = b.w && b.h ? { w: b.w, h: b.h } : getRotatedFootprint(def, b.rot || 0);
  return { x: b.x + w * 0.5, y: b.y + h * 0.5 };
}

function getTileAt(sim, x, y) {
  const { w, h } = getMapDims(sim);
  if (x < 0 || y < 0 || x >= w || y >= h) return null;
  const tiles = sim.tiles || sim.map?.tiles;
  if (!tiles) return null;
  return Array.isArray(tiles[y]) ? tiles[y][x] : tiles[y * w + x];
}

function isWaterTile(sim, x, y) {
  const t = getTileAt(sim, x, y);
  if (!t) return false;
  if (t.elevation !== undefined) return t.elevation <= ELEVATION.WATER;
  if (t.isWater !== undefined) return Boolean(t.isWater);
  return false;
}

function hasRoadAt(sim, x, y) {
  const { w, h } = getMapDims(sim);
  if (x < 0 || y < 0 || x >= w || y >= h) return false;
  if (typeof sim.getRoadOwner === 'function') {
    return sim.getRoadOwner(x, y) >= 0;
  }
  if (sim.roads instanceof Map) {
    return sim.roads.has(`${x},${y}`);
  }
  if (Array.isArray(sim.roads)) {
    const cell = Array.isArray(sim.roads[y]) ? sim.roads[y][x] : sim.roads[y * w + x];
    return cell !== undefined && cell !== null && cell !== false && cell !== -1;
  }
  const t = getTileAt(sim, x, y);
  return Boolean(t && (t.road || (t.roadOwner !== undefined && t.roadOwner >= 0)));
}

function isTileVisibleToSeat(sim, seat, x, y) {
  if (typeof sim.isTileVisible === 'function') {
    return Boolean(sim.isTileVisible(seat, Math.floor(x), Math.floor(y)));
  }
  if (sim.fog && sim.fog[seat]) {
    const { w } = getMapDims(sim);
    const fogLayer = sim.fog[seat];
    const tx = Math.floor(x);
    const ty = Math.floor(y);
    const val = Array.isArray(fogLayer[ty]) ? fogLayer[ty][tx] : fogLayer[ty * w + tx];
    return Boolean(val);
  }
  // Fallback: check vision radius of friendly buildings
  const myTeam = getTeam(sim, seat);
  for (const b of sim.buildings || []) {
    if (!isBuildingAlive(b)) continue;
    const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
    if (bTeam !== myTeam) continue;
    const def = BUILDINGS[b.type];
    const vr = def?.visionRadius || 10;
    const c = getBuildingCenter(b);
    if (Math.hypot(c.x - x, c.y - y) <= vr) return true;
  }
  return false;
}

function isTileInTerritory(sim, seat, x, y) {
  if (typeof sim.getTerritoryOwner === 'function') {
    return sim.getTerritoryOwner(x, y) === seat;
  }
  if (typeof sim.isInTerritory === 'function') {
    return Boolean(sim.isInTerritory(seat, x, y));
  }
  for (const b of sim.buildings || []) {
    if (b.owner !== seat || !isBuildingActive(b)) continue;
    const def = BUILDINGS[b.type];
    const r = def?.territoryRadius || 6;
    const c = getBuildingCenter(b);
    if (Math.hypot(c.x - (x + 0.5), c.y - (y + 0.5)) <= r) return true;
  }
  return false;
}

function getSeatResources(sim, seat) {
  if (sim.players?.[seat]?.resources) return sim.players[seat].resources;
  const base = (sim.buildings || []).find(b => b.owner === seat && b.type === 'base' && isBuildingAlive(b));
  if (base?.storage) return base.storage;
  if (base?.outputs) return base.outputs;
  return null;
}

function canAffordCost(sim, seat, cost) {
  if (!cost) return true;
  if (typeof sim.canAfford === 'function') {
    return Boolean(sim.canAfford(seat, cost));
  }
  const res = getSeatResources(sim, seat);
  if (!res) return true; // Let sim.applyCommand validate
  for (const [k, amt] of Object.entries(cost)) {
    if ((res[k] || 0) < amt) return false;
  }
  return true;
}

function footprintOverlapsBuilding(sim, x, y, w, h) {
  for (const b of sim.buildings || []) {
    if (!isBuildingAlive(b)) continue;
    const def = BUILDINGS[b.type];
    const fp = b.w && b.h ? { w: b.w, h: b.h } : getRotatedFootprint(def, b.rot || 0);
    // Keep 1-tile breathing room around buildings for roads
    if (x < b.x + fp.w + 1 && x + w + 1 > b.x && y < b.y + fp.h + 1 && y + h + 1 > b.y) {
      return true;
    }
  }
  return false;
}

function canPlaceBuildingLocally(sim, seat, buildingType, x, y, rot) {
  const def = BUILDINGS[buildingType];
  if (!def) return false;
  if (typeof sim.canPlaceBuilding === 'function') {
    return Boolean(sim.canPlaceBuilding(seat, buildingType, x, y, rot));
  }
  const { w: mapW, h: mapH } = getMapDims(sim);
  const { w, h } = getRotatedFootprint(def, rot);
  if (x < 1 || y < 1 || x + w >= mapW - 1 || y + h >= mapH - 1) return false;

  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      if (isWaterTile(sim, x + dx, y + dy)) return false;
      if (!isTileInTerritory(sim, seat, x + dx, y + dy)) return false;
    }
  }
  if (footprintOverlapsBuilding(sim, x, y, w, h)) return false;

  // Ensure door tile is valid and non-water
  const door = getBuildingDoorTile({ type: buildingType, x, y, rot });
  if (door.x < 0 || door.y < 0 || door.x >= mapW || door.y >= mapH) return false;
  if (isWaterTile(sim, door.x, door.y)) return false;

  return true;
}

export class RoboticAI {
  constructor(seat, difficulty = 'medium') {
    this.seat = seat;
    this.difficulty = DIFFICULTY_PROFILES[difficulty] ? difficulty : 'medium';
    this.profile = DIFFICULTY_PROFILES[this.difficulty];
    this.timer = 0.8 + (seat % 4) * 0.35; // Stagger initial decisions across AI seats
    this.pendingRoadTiles = [];
    this.expansionStep = 0;
  }

  update(sim, dt) {
    if (!sim || sim.gameOver) return;
    const player = sim.players?.[this.seat];
    if (player && player.defeated) return;
    if (typeof sim.applyCommand !== 'function') return;

    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = this.profile.cadenceSec;

    const myBuildings = (sim.buildings || []).filter(b => b.owner === this.seat && isBuildingAlive(b));
    const myBase = myBuildings.find(b => b.type === 'base');
    if (!myBase) return;

    // 1. Lay queued road tiles (including connecting newly captured buildings)
    this._stepRoadNetwork(sim, myBuildings, myBase);

    // 2. Manage robot production at Robot Factories
    this._stepRobotProduction(sim, myBuildings);

    // 3. Fire Big Rockets at high-value visible enemy targets (Hard difficulty)
    if (this.profile.useRocketStations) {
      this._stepBigRocketStrikes(sim, myBuildings);
    }

    // 4. Coordinate Battle Robot attacks against enemy targets in Military Station reach
    this._stepBattleAttacks(sim);

    // 5. Construct next building in production chain or forward expansion
    this._stepConstruction(sim, myBuildings, myBase);
  }

  _stepRoadNetwork(sim, myBuildings, myBase) {
    // Queue roads for any unconnected building (prioritize captured buildings with autoRoadPending)
    if (this.pendingRoadTiles.length === 0) {
      const baseDoor = getBuildingDoorTile(myBase);
      if (!hasRoadAt(sim, baseDoor.x, baseDoor.y)) {
        this.pendingRoadTiles.push(baseDoor);
      }

      const sorted = [...myBuildings].sort((a, b) => {
        const pa = a.autoRoadPending ? 1 : 0;
        const pb = b.autoRoadPending ? 1 : 0;
        return pb - pa;
      });

      for (const b of sorted) {
        if (b.type === 'base') continue;
        const door = getBuildingDoorTile(b);
        if (hasRoadAt(sim, door.x, door.y)) continue;

        const path = this._planRoadPath(sim, door, baseDoor);
        if (path.length > 0) {
          this.pendingRoadTiles.push(...path);
          break; // Connect one building at a time to conserve Cement
        }
      }
    }

    // Place up to roadsPerTick tiles per cadence using applyCommand
    let placed = 0;
    while (this.pendingRoadTiles.length > 0 && placed < this.profile.roadsPerTick) {
      if (!canAffordCost(sim, this.seat, { cement: ROAD_CEMENT_COST })) break;
      const tile = this.pendingRoadTiles.shift();
      if (!tile || hasRoadAt(sim, tile.x, tile.y)) continue;
      if (isWaterTile(sim, tile.x, tile.y)) continue;
      sim.applyCommand(this.seat, { type: 'placeRoad', x: tile.x, y: tile.y });
      placed++;
    }
  }

  _planRoadPath(sim, fromTile, fallbackTarget) {
    const { w, h } = getMapDims(sim);
    const maxNodes = 420;
    const startKey = `${fromTile.x},${fromTile.y}`;
    const queue = [fromTile];
    const parent = new Map([[startKey, null]]);
    const dirs = [
      { dx: 1, dy: 0 },
      { dx: -1, dy: 0 },
      { dx: 0, dy: 1 },
      { dx: 0, dy: -1 }
    ];

    let goal = null;
    let visited = 0;

    while (queue.length > 0 && visited < maxNodes) {
      const cur = queue.shift();
      visited++;

      if (
        (cur.x === fallbackTarget.x && cur.y === fallbackTarget.y) ||
        (hasRoadAt(sim, cur.x, cur.y) && (cur.x !== fromTile.x || cur.y !== fromTile.y))
      ) {
        goal = cur;
        break;
      }

      // Sort neighbors toward fallbackTarget for fast greedy-BFS
      dirs.sort((a, b) => {
        const da = Math.abs(cur.x + a.dx - fallbackTarget.x) + Math.abs(cur.y + a.dy - fallbackTarget.y);
        const db = Math.abs(cur.x + b.dx - fallbackTarget.x) + Math.abs(cur.y + b.dy - fallbackTarget.y);
        return da - db;
      });

      for (const d of dirs) {
        const nx = cur.x + d.dx;
        const ny = cur.y + d.dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const key = `${nx},${ny}`;
        if (parent.has(key)) continue;
        if (isWaterTile(sim, nx, ny)) continue;
        if (!isTileInTerritory(sim, this.seat, nx, ny)) continue;

        // Avoid stepping inside building footprints
        let insideBuilding = false;
        for (const b of sim.buildings || []) {
          if (!isBuildingAlive(b)) continue;
          const def = BUILDINGS[b.type];
          const fp = b.w && b.h ? { w: b.w, h: b.h } : getRotatedFootprint(def, b.rot || 0);
          if (nx >= b.x && nx < b.x + fp.w && ny >= b.y && ny < b.y + fp.h) {
            insideBuilding = true;
            break;
          }
        }
        if (insideBuilding) continue;

        parent.set(key, cur);
        queue.push({ x: nx, y: ny });
      }
    }

    if (!goal) return [];
    const path = [];
    let node = goal;
    while (node) {
      if (!hasRoadAt(sim, node.x, node.y)) path.push(node);
      node = parent.get(`${node.x},${node.y}`);
    }
    return path.reverse();
  }

  _stepRobotProduction(sim, myBuildings) {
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

    const hasMilitaryStation = myBuildings.some(b => b.type === 'militaryStation' && isBuildingActive(b));
    let desiredType = 'battle';
    if (counts.carrier < this.profile.maxCarriers) {
      desiredType = 'carrier';
    } else if (counts.builder < this.profile.maxBuilders) {
      desiredType = 'builder';
    } else if (hasMilitaryStation && counts.battle < this.profile.maxBattleRobots) {
      desiredType = 'battle';
    } else if (counts.harvester < 2) {
      desiredType = 'harvester';
    } else if (counts.miner < 2) {
      desiredType = 'miner';
    } else if (this.profile.useChargingStations && counts.charger < 1) {
      desiredType = 'charger';
    } else if (counts.battle < this.profile.maxBattleRobots) {
      desiredType = 'battle';
    } else {
      return;
    }

    for (const fac of factories) {
      const res = sim.applyCommand(this.seat, {
        type: 'trainRobot',
        buildingId: fac.id,
        robotType: desiredType
      });
      if (res && res.ok === false && res.reason === 'unknown_command') {
        sim.applyCommand(this.seat, {
          type: 'setRobotType',
          buildingId: fac.id,
          robotType: desiredType
        });
      }
    }
  }

  _stepBigRocketStrikes(sim, myBuildings) {
    const readyRocketStations = myBuildings.filter(
      b => b.type === 'rocketStation' && isBuildingActive(b) && Number(b.inputs?.bigRocket || 0) >= 1.0
    );
    if (readyRocketStations.length === 0) return;

    const myTeam = getTeam(sim, this.seat);
    const priorityMap = {
      rocketStation: 100,
      militaryStation: 85,
      radarTower: 75,
      robotFactory: 70,
      munitionsFactory: 65,
      base: 60
    };

    let bestTarget = null;
    let bestScore = -1;

    for (const b of sim.buildings || []) {
      if (!isBuildingAlive(b)) continue;
      const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
      if (bTeam === myTeam) continue;

      const c = getBuildingCenter(b);
      if (!isTileVisibleToSeat(sim, this.seat, c.x, c.y)) continue;

      const inRange = readyRocketStations.some(st => {
        const sc = getBuildingCenter(st);
        return Math.hypot(sc.x - c.x, sc.y - c.y) <= ROCKET_RANGE_TILES;
      });
      if (!inRange) continue;

      const basePriority = priorityMap[b.type] || 40;
      const hpRatio = (b.hp || 1) / (b.maxHp || 1);
      // Prefer targets that a Big Rocket can capture/finish or high-value military structures
      const score = basePriority + (hpRatio <= 0.7 ? 25 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestTarget = b;
      }
    }

    if (bestTarget) {
      sim.applyCommand(this.seat, {
        type: 'fireBigRocket',
        targetBuildingId: bestTarget.id
      });
    }
  }

  _stepBattleAttacks(sim) {
    const reach = getEnemyTargetsInReach(sim, this.seat);
    if (reach.targets.length === 0) return;
    if (reach.availableRobots < this.profile.attackThreshold) return;

    // Filter to Fog-of-War visible targets and prioritize military / damaged buildings
    const visibleTargets = reach.targets.filter(t => {
      const c = getBuildingCenter(t.building);
      return isTileVisibleToSeat(sim, this.seat, c.x, c.y);
    });
    if (visibleTargets.length === 0) return;

    visibleTargets.sort((a, b) => {
      const score = t => {
        let s = 50 - t.distance;
        if (t.building.type === 'militaryStation') s += 30;
        if (t.building.type === 'radarTower') s += 25;
        if (t.building.type === 'rocketStation') s += 35;
        if (t.building.type === 'base') s += 20;
        if ((t.building.hp || 1) < (t.building.maxHp || 1) * 0.5) s += 25;
        return s;
      };
      return score(b) - score(a);
    });

    const chosen = visibleTargets[0];
    const sendCount = Math.min(chosen.availableRobots, this.difficulty === 'hard' ? 6 : 4);
    if (sendCount >= this.profile.attackThreshold) {
      sim.applyCommand(this.seat, {
        type: 'battleAttack',
        targetBuildingId: chosen.buildingId,
        count: sendCount
      });
    }
  }

  _stepConstruction(sim, myBuildings, myBase) {
    // Don't queue too many simultaneous under-construction buildings
    const underConstruction = myBuildings.filter(b => !isBuildingActive(b)).length;
    if (underConstruction >= (this.difficulty === 'hard' ? 2 : 1)) return;

    const counts = {};
    for (const b of myBuildings) {
      counts[b.type] = (counts[b.type] || 0) + 1;
    }

    // Pick next needed building from buildOrder
    let nextType = null;
    const seen = {};
    for (const bType of this.profile.buildOrder) {
      seen[bType] = (seen[bType] || 0) + 1;
      if ((counts[bType] || 0) < seen[bType]) {
        nextType = bType;
        break;
      }
    }

    // If build order complete & aggressive expansion enabled, push forward toward map center / enemy
    if (!nextType && this.profile.aggressiveExpansion) {
      const reach = getEnemyTargetsInReach(sim, this.seat);
      const milCount = counts.militaryStation || 0;
      if (reach.targets.length === 0) {
        if (milCount < this.profile.maxMilitaryStations && this.expansionStep % 2 === 1) {
          nextType = 'militaryStation';
        } else {
          nextType = 'storageDepot';
        }
      } else if (this.profile.useRadarTowers && (counts.radarTower || 0) < 3) {
        nextType = 'radarTower';
      } else if (this.profile.useChargingStations && (counts.chargingStation || 0) < 2) {
        nextType = 'chargingStation';
      }
    }

    if (!nextType) return;
    const def = BUILDINGS[nextType];
    if (!def || !canAffordCost(sim, this.seat, def.cost)) return;

    const spot = this._findBestPlacement(sim, nextType, myBuildings, myBase);
    if (!spot) return;

    const res = sim.applyCommand(this.seat, {
      type: 'placeBuilding',
      buildingType: nextType,
      x: spot.x,
      y: spot.y,
      rot: spot.rot
    });
    if (res && res.ok !== false) {
      this.expansionStep++;
    }
  }

  _findBestPlacement(sim, buildingType, myBuildings, myBase) {
    const def = BUILDINGS[buildingType];
    const { w: mapW, h: mapH } = getMapDims(sim);
    const baseCenter = getBuildingCenter(myBase);
    const mapCenter = { x: mapW * 0.5, y: mapH * 0.5 };

    // Determine desired anchor point
    let anchor = baseCenter;
    const isForwardBuilding =
      buildingType === 'militaryStation' ||
      buildingType === 'storageDepot' ||
      buildingType === 'radarTower' ||
      buildingType === 'rocketStation';

    if (isForwardBuilding && this.profile.aggressiveExpansion) {
      // Bias placement toward map center (or toward nearest known enemy building)
      anchor = mapCenter;
      const myTeam = getTeam(sim, this.seat);
      let bestEnemyDist = Infinity;
      for (const b of sim.buildings || []) {
        if (!isBuildingAlive(b)) continue;
        const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
        if (bTeam === myTeam) continue;
        const c = getBuildingCenter(b);
        if (!isTileVisibleToSeat(sim, this.seat, c.x, c.y)) continue;
        const d = Math.hypot(c.x - baseCenter.x, c.y - baseCenter.y);
        if (d < bestEnemyDist) {
          bestEnemyDist = d;
          anchor = c;
        }
      }
    }

    // Collect candidate search centers from our active buildings
    const searchCenters = myBuildings
      .filter(b => isBuildingActive(b))
      .map(b => getBuildingCenter(b));

    let bestSpot = null;
    let bestScore = -Infinity;

    for (const sc of searchCenters) {
      const radius = 8;
      for (let dy = -radius; dy <= radius; dy += 2) {
        for (let dx = -radius; dx <= radius; dx += 2) {
          const tx = Math.floor(sc.x + dx);
          const ty = Math.floor(sc.y + dy);
          const rot = (Math.abs(tx + ty) % 4);
          if (!canPlaceBuildingLocally(sim, this.seat, buildingType, tx, ty, rot)) continue;

          let score = 0;

          if (def.harvests && def.harvests !== RESOURCE_NODES.CROP) {
            // Score by nearby matching resource nodes
            let nodeCount = 0;
            for (let ny = ty - 3; ny <= ty + 5; ny++) {
              for (let nx = tx - 3; nx <= tx + 5; nx++) {
                const tile = getTileAt(sim, nx, ny);
                const node = tile?.resource ?? tile?.resourceNode ?? tile?.node;
                if (node === def.harvests) nodeCount++;
              }
            }
            if (nodeCount === 0) continue; // Don't place mines/woodcutters with zero nearby nodes
            score += nodeCount * 15;
          }

          const distToAnchor = Math.hypot(tx - anchor.x, ty - anchor.y);
          score -= distToAnchor * (isForwardBuilding ? 2.2 : 0.8);

          // Slightly prefer spots closer to existing roads for cheaper connection
          const door = getBuildingDoorTile({ type: buildingType, x: tx, y: ty, rot });
          if (hasRoadAt(sim, door.x, door.y)) score += 10;

          if (score > bestScore) {
            bestScore = score;
            bestSpot = { x: tx, y: ty, rot };
          }
        }
      }
    }

    return bestSpot;
  }
}
