// Robotic Greenthumb – Combat, Battle Tool, Radar Auto-Defense, Rocket Stations & Victory Rules
// Pure ES Module (zero DOM dependencies)

import {
  AMMO_SHOTS_PER_UNIT,
  BATTERY_CRAWL_MULT,
  BATTLE_RANGE_TILES,
  BATTLE_TOOL_REACH_TILES,
  BUILDINGS,
  RADAR_RANGE_TILES,
  ROAD_DISMANTLE_SEC,
  ROBOT_TYPES,
  ROCKET_RANGE_TILES,
  getBuildingDoorTile,
  getRotatedFootprint,
  roundDec
} from './constants.js';

const SWARM_DEFENSE_RANGE_TILES = 6;
const AGGRO_RANGE_TILES = 6;
const BIG_ROCKET_SPEED = 9.5;   // tiles/sec
const SMALL_ROCKET_SPEED = 14.0; // tiles/sec
const RADAR_LASER_SPEED = 22.0;  // tiles/sec

let _nextProjId = 1;
let _nextEffectId = 1;

function nextProjectileId(sim) {
  if (typeof sim.nextId === 'function') return sim.nextId('proj');
  return `proj_${_nextProjId++}`;
}

function nextEffectId(sim) {
  if (typeof sim.nextId === 'function') return sim.nextId('fx');
  return `fx_${_nextEffectId++}`;
}

function ensureCombatArrays(sim) {
  if (!Array.isArray(sim.projectiles)) sim.projectiles = [];
  if (!Array.isArray(sim.effects)) sim.effects = [];
  if (!Array.isArray(sim.events)) sim.events = [];
}

function getTeam(sim, seat) {
  if (sim.players && sim.players[seat] && sim.players[seat].team !== undefined) {
    return sim.players[seat].team;
  }
  return seat;
}

function getBuildingFootprint(b) {
  const def = BUILDINGS[b.type];
  if (b.w && b.h) return { w: b.w, h: b.h };
  if (def) return getRotatedFootprint(def, b.rot || 0);
  return { w: 3, h: 3 };
}

function getBuildingCenter(b) {
  const { w, h } = getBuildingFootprint(b);
  return { x: b.x + w * 0.5, y: b.y + h * 0.5 };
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

function distToBuilding(px, py, b) {
  const { w, h } = getBuildingFootprint(b);
  const cx = Math.max(b.x, Math.min(px, b.x + w));
  const cy = Math.max(b.y, Math.min(py, b.y + h));
  return Math.hypot(px - cx, py - cy);
}

function distBetween(ax, ay, bx, by) {
  return Math.hypot(ax - bx, ay - by);
}

function getMapDims(sim) {
  const w = sim.width ?? sim.map?.width ?? 72;
  const h = sim.height ?? sim.map?.height ?? 72;
  return { w, h };
}

// --- Road helpers supporting Map, 2D array, flat array, or tile-embedded road storage ---

function getRoadOwnerAt(sim, tx, ty) {
  const x = Math.floor(tx);
  const y = Math.floor(ty);
  const { w, h } = getMapDims(sim);
  if (x < 0 || y < 0 || x >= w || y >= h) return -1;

  if (typeof sim.getRoadOwner === 'function') {
    const owner = sim.getRoadOwner(x, y);
    return owner === undefined || owner === null ? -1 : owner;
  }
  if (sim.roads instanceof Map) {
    const entry = sim.roads.get(`${x},${y}`);
    if (entry === undefined || entry === null) return -1;
    return typeof entry === 'object' ? (entry.owner ?? -1) : entry;
  }
  if (Array.isArray(sim.roads)) {
    if (Array.isArray(sim.roads[y])) {
      const cell = sim.roads[y][x];
      if (cell === undefined || cell === null || cell === false || cell === -1) return -1;
      return typeof cell === 'object' ? (cell.owner ?? -1) : cell;
    }
    const cell = sim.roads[y * w + x];
    if (cell === undefined || cell === null || cell === false || cell === -1) return -1;
    return typeof cell === 'object' ? (cell.owner ?? -1) : cell;
  }
  const tiles = sim.tiles || sim.map?.tiles;
  if (tiles) {
    const tile = Array.isArray(tiles[y]) ? tiles[y][x] : tiles[y * w + x];
    if (tile && tile.roadOwner !== undefined && tile.roadOwner !== null && tile.roadOwner >= 0) {
      return tile.roadOwner;
    }
    if (tile && tile.road && tile.owner !== undefined && tile.owner >= 0) {
      return tile.owner;
    }
  }
  return -1;
}

function removeRoadAt(sim, tx, ty) {
  const x = Math.floor(tx);
  const y = Math.floor(ty);
  const { w, h } = getMapDims(sim);
  if (x < 0 || y < 0 || x >= w || y >= h) return false;

  if (typeof sim.removeRoad === 'function') {
    return Boolean(sim.removeRoad(x, y));
  }
  if (sim.roads instanceof Map) {
    return sim.roads.delete(`${x},${y}`);
  }
  if (Array.isArray(sim.roads)) {
    if (Array.isArray(sim.roads[y])) {
      if (sim.roads[y][x] === -1 || sim.roads[y][x] === null || sim.roads[y][x] === undefined) return false;
      sim.roads[y][x] = -1;
      return true;
    }
    const idx = y * w + x;
    if (sim.roads[idx] === -1 || sim.roads[idx] === null || sim.roads[idx] === undefined) return false;
    sim.roads[idx] = -1;
    return true;
  }
  const tiles = sim.tiles || sim.map?.tiles;
  if (tiles) {
    const tile = Array.isArray(tiles[y]) ? tiles[y][x] : tiles[y * w + x];
    if (tile) {
      const had = Boolean(tile.road || (tile.roadOwner !== undefined && tile.roadOwner >= 0));
      tile.road = false;
      tile.roadOwner = -1;
      return had;
    }
  }
  return false;
}

function transferRoads(sim, fromSeat, toSeat, toTeam) {
  const { w, h } = getMapDims(sim);
  if (typeof sim.transferRoads === 'function') {
    sim.transferRoads(fromSeat, toSeat, toTeam);
    return;
  }
  if (sim.roads instanceof Map) {
    for (const [key, val] of sim.roads.entries()) {
      if (typeof val === 'object' && val !== null) {
        if (val.owner === fromSeat) {
          val.owner = toSeat;
          if (val.team !== undefined) val.team = toTeam;
        }
      } else if (val === fromSeat) {
        sim.roads.set(key, toSeat);
      }
    }
    return;
  }
  if (Array.isArray(sim.roads)) {
    if (Array.isArray(sim.roads[0])) {
      for (let y = 0; y < sim.roads.length; y++) {
        for (let x = 0; x < sim.roads[y].length; x++) {
          const cell = sim.roads[y][x];
          if (typeof cell === 'object' && cell !== null && cell.owner === fromSeat) {
            cell.owner = toSeat;
            if (cell.team !== undefined) cell.team = toTeam;
          } else if (cell === fromSeat) {
            sim.roads[y][x] = toSeat;
          }
        }
      }
    } else {
      for (let i = 0; i < sim.roads.length; i++) {
        const cell = sim.roads[i];
        if (typeof cell === 'object' && cell !== null && cell.owner === fromSeat) {
          cell.owner = toSeat;
          if (cell.team !== undefined) cell.team = toTeam;
        } else if (cell === fromSeat) {
          sim.roads[i] = toSeat;
        }
      }
    }
    return;
  }
  const tiles = sim.tiles || sim.map?.tiles;
  if (tiles) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const tile = Array.isArray(tiles[y]) ? tiles[y][x] : tiles[y * w + x];
        if (tile && tile.roadOwner === fromSeat) {
          tile.roadOwner = toSeat;
        }
      }
    }
  }
}

function getBattleRobotStats(robot) {
  const def = ROBOT_TYPES.battle;
  if (robot.maxHp === undefined) robot.maxHp = def.maxHp;
  if (robot.hp === undefined) robot.hp = robot.maxHp;
  if (robot.ammo === undefined) robot.ammo = AMMO_SHOTS_PER_UNIT;
  if (robot.battery === undefined) robot.battery = 1.0;
  if (robot.fireCooldown === undefined) robot.fireCooldown = 0;
  if (robot.dismantleProgress === undefined) robot.dismantleProgress = 0;
  return def;
}

function getBuildingById(sim, id) {
  if (id === null || id === undefined) return null;
  return (sim.buildings || []).find(b => b.id === id) || null;
}

function getRobotById(sim, id) {
  if (id === null || id === undefined) return null;
  return (sim.robots || []).find(r => r.id === id) || null;
}

function findNearestFriendlySafeBuilding(sim, seat, x, y, preferMilitary = true) {
  const buildings = (sim.buildings || []).filter(b => b.owner === seat && isBuildingActive(b));
  let best = null;
  let bestDist = Infinity;

  if (preferMilitary) {
    for (const b of buildings) {
      if (b.type !== 'militaryStation') continue;
      const c = getBuildingCenter(b);
      const d = distBetween(x, y, c.x, c.y);
      if (d < bestDist) {
        bestDist = d;
        best = b;
      }
    }
    if (best) return best;
  }

  for (const b of buildings) {
    if (b.type !== 'base') continue;
    const c = getBuildingCenter(b);
    const d = distBetween(x, y, c.x, c.y);
    if (d < bestDist) {
      bestDist = d;
      best = b;
    }
  }
  return best;
}

function tryReloadFromStation(robot, station) {
  if (!station || !isBuildingActive(station) || station.type !== 'militaryStation') return false;
  if (!station.inputs) station.inputs = {};
  const available = Number(station.inputs.smallAmmo || 0);
  if (available >= 1.0) {
    station.inputs.smallAmmo = roundDec(available - 1.0);
    robot.ammo = AMMO_SHOTS_PER_UNIT;
    robot.ammoShots = AMMO_SHOTS_PER_UNIT;
    return true;
  }
  return false;
}

function detachFromGarrison(sim, robot) {
  const gid = robot.garrisonBuildingId;
  if (gid != null) {
    const gb = getBuildingById(sim, gid);
    if (gb && Array.isArray(gb.garrisonIds)) {
      const idx = gb.garrisonIds.indexOf(robot.id);
      if (idx !== -1) gb.garrisonIds.splice(idx, 1);
    }
    robot.garrisonBuildingId = null;
  }
  robot.garrisoned = false;
}

function isRobotReadyForDispatch(sim, robot, stationIdsSet) {
  if (!robot || robot.type !== 'battle') return false;
  if (robot.hp !== undefined && robot.hp <= 0) return false;
  if (robot.dead) return false;

  const isIdleOrGarrisoned =
    robot.garrisoned ||
    robot.state === 'garrisoned' ||
    robot.state === 'idle' ||
    !robot.state;

  if (!isIdleOrGarrisoned) return false;

  // Check if assigned to one of the stations in reach, or standing within reach of one
  if (stationIdsSet) {
    if (robot.garrisonBuildingId && stationIdsSet.has(robot.garrisonBuildingId)) return true;
    if (robot.homeBuildingId && stationIdsSet.has(robot.homeBuildingId)) return true;
    for (const sid of stationIdsSet) {
      const st = getBuildingById(sim, sid);
      if (!st) continue;
      const c = getBuildingCenter(st);
      if (distBetween(robot.x, robot.y, c.x, c.y) <= 3.5) return true;
    }
    return false;
  }
  return true;
}

// ============================================================================
// Exported API
// ============================================================================

/**
 * Returns all active Military Stations owned by `seat`, their 10-tile reach circles,
 * and total available Battle Robots ready for dispatch.
 */
export function getMilitaryReach(sim, seat) {
  const stations = [];
  let totalAvailableRobots = 0;

  const myStations = (sim.buildings || []).filter(
    b => b.owner === seat && b.type === 'militaryStation' && isBuildingActive(b)
  );

  for (const st of myStations) {
    const center = getBuildingCenter(st);
    const sidSet = new Set([st.id]);
    const readyRobots = (sim.robots || []).filter(
      r => r.owner === seat && isRobotReadyForDispatch(sim, r, sidSet)
    );
    totalAvailableRobots += readyRobots.length;
    stations.push({
      id: st.id,
      building: st,
      x: center.x,
      y: center.y,
      reach: BATTLE_TOOL_REACH_TILES,
      availableRobots: readyRobots.length,
      smallAmmo: Number(st.inputs?.smallAmmo || 0)
    });
  }

  return {
    seat,
    reach: BATTLE_TOOL_REACH_TILES,
    stations,
    totalAvailableRobots
  };
}

/**
 * Returns all enemy buildings within BATTLE_TOOL_REACH_TILES (10) of any active
 * Military Station owned by `seat`, plus available Battle Robot count in those stations.
 */
export function getEnemyTargetsInReach(sim, seat) {
  const myTeam = getTeam(sim, seat);
  const reachInfo = getMilitaryReach(sim, seat);
  const targets = [];
  const inReachStationIds = new Set();

  if (reachInfo.stations.length === 0) {
    return {
      targets: [],
      buildings: [],
      availableRobots: 0,
      stations: []
    };
  }

  for (const b of sim.buildings || []) {
    if (!isBuildingAlive(b)) continue;
    const bTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
    if (bTeam === myTeam) continue;

    let minDist = Infinity;
    const matchingStationIds = [];
    for (const st of reachInfo.stations) {
      const d = distToBuilding(st.x, st.y, b);
      if (d <= BATTLE_TOOL_REACH_TILES) {
        matchingStationIds.push(st.id);
        inReachStationIds.add(st.id);
        if (d < minDist) minDist = d;
      }
    }

    if (matchingStationIds.length > 0) {
      const stationRobots = reachInfo.stations
        .filter(st => matchingStationIds.includes(st.id))
        .reduce((sum, st) => sum + st.availableRobots, 0);

      targets.push({
        buildingId: b.id,
        building: b,
        distance: minDist,
        stationIds: matchingStationIds,
        availableRobots: stationRobots
      });
    }
  }

  targets.sort((a, b) => a.distance - b.distance);

  const availableRobots = reachInfo.stations
    .filter(st => inReachStationIds.has(st.id))
    .reduce((sum, st) => sum + st.availableRobots, 0);

  return {
    targets,
    buildings: targets.map(t => t.building),
    availableRobots,
    stations: reachInfo.stations
  };
}

/**
 * Dispatches up to `count` Battle Robots from Military Stations within 10-tile reach
 * of `targetBuildingId` to attack the target enemy building.
 */
export function dispatchBattleAttack(sim, seat, targetBuildingId, count) {
  ensureCombatArrays(sim);
  const myTeam = getTeam(sim, seat);
  const target = getBuildingById(sim, targetBuildingId);

  if (!target || !isBuildingAlive(target)) {
    return { ok: false, reason: 'invalid_target', dispatchedCount: 0, robotIds: [] };
  }
  const targetTeam = target.team !== undefined ? target.team : getTeam(sim, target.owner);
  if (targetTeam === myTeam) {
    return { ok: false, reason: 'friendly_target', dispatchedCount: 0, robotIds: [] };
  }

  const reachInfo = getMilitaryReach(sim, seat);
  const stationsInReach = reachInfo.stations.filter(
    st => distToBuilding(st.x, st.y, target) <= BATTLE_TOOL_REACH_TILES
  );
  if (stationsInReach.length === 0) {
    return { ok: false, reason: 'out_of_reach', dispatchedCount: 0, robotIds: [] };
  }

  const stationIds = new Set(stationsInReach.map(st => st.id));
  const candidates = (sim.robots || []).filter(
    r => r.owner === seat && isRobotReadyForDispatch(sim, r, stationIds)
  );

  // Prefer robots that already have ammo or whose home station can reload them immediately
  candidates.sort((a, b) => {
    const ammoA = a.ammo ?? AMMO_SHOTS_PER_UNIT;
    const ammoB = b.ammo ?? AMMO_SHOTS_PER_UNIT;
    return ammoB - ammoA;
  });

  const desired = count && count > 0 ? Math.min(count, candidates.length) : candidates.length;
  const dispatched = [];

  for (let i = 0; i < desired; i++) {
    const robot = candidates[i];
    getBattleRobotStats(robot);

    let home = getBuildingById(sim, robot.garrisonBuildingId ?? robot.homeBuildingId);
    if (!home || !stationIds.has(home.id)) {
      home = stationsInReach[0].building;
      robot.homeBuildingId = home.id;
    } else {
      robot.homeBuildingId = home.id;
    }

    if (robot.ammo <= 0) {
      const reloaded = tryReloadFromStation(robot, home);
      if (!reloaded) continue; // Cannot fight with 0 ammo and empty station
    }

    if (robot.garrisoned || robot.state === 'garrisoned') {
      const door = getBuildingDoorTile(home);
      robot.x = door.x + 0.5;
      robot.y = door.y + 0.5;
    }

    detachFromGarrison(sim, robot);
    robot.task = null;
    robot.path = [];
    robot.state = 'attacking';
    robot.targetBuildingId = target.id;
    robot.targetRobotId = null;
    robot.targetRoad = null;
    dispatched.push(robot);
  }

  if (dispatched.length === 0) {
    return { ok: false, reason: 'no_ready_robots', dispatchedCount: 0, robotIds: [] };
  }

  return {
    ok: true,
    dispatchedCount: dispatched.length,
    robotIds: dispatched.map(r => r.id)
  };
}

/**
 * Fires a Big Rocket from an active Rocket Station owned by `seat` within 20 tiles
 * of `targetBuildingId`, consuming 1.0 bigRocket from that station's inputs.
 */
export function fireBigRocket(sim, seat, targetBuildingId) {
  ensureCombatArrays(sim);
  const myTeam = getTeam(sim, seat);
  const target = getBuildingById(sim, targetBuildingId);

  if (!target || !isBuildingAlive(target)) {
    return { ok: false, reason: 'invalid_target' };
  }
  const targetTeam = target.team !== undefined ? target.team : getTeam(sim, target.owner);
  if (targetTeam === myTeam) {
    return { ok: false, reason: 'friendly_target' };
  }

  // Find closest active Rocket Station with >= 1.0 bigRocket within ROCKET_RANGE_TILES (20)
  let bestStation = null;
  let bestDist = Infinity;

  for (const b of sim.buildings || []) {
    if (b.owner !== seat || b.type !== 'rocketStation' || !isBuildingActive(b)) continue;
    const rockets = Number(b.inputs?.bigRocket || 0);
    if (rockets < 1.0) continue;
    const sc = getBuildingCenter(b);
    const d = distToBuilding(sc.x, sc.y, target);
    if (d <= ROCKET_RANGE_TILES && d < bestDist) {
      bestDist = d;
      bestStation = b;
    }
  }

  if (!bestStation) {
    return { ok: false, reason: 'no_rocket_station_ready' };
  }

  bestStation.inputs.bigRocket = roundDec((bestStation.inputs.bigRocket || 0) - 1.0);

  const start = getBuildingCenter(bestStation);
  const end = getBuildingCenter(target);
  const dist = Math.max(0.5, distBetween(start.x, start.y, end.x, end.y));
  const duration = dist / BIG_ROCKET_SPEED;

  const proj = {
    id: nextProjectileId(sim),
    kind: 'bigRocket',
    owner: seat,
    team: myTeam,
    x: start.x,
    y: start.y,
    startX: start.x,
    startY: start.y,
    targetX: end.x,
    targetY: end.y,
    targetBuildingId: target.id,
    targetRobotId: null,
    speed: BIG_ROCKET_SPEED,
    progress: 0,
    duration,
    arcHeight: Math.min(5.5, 1.5 + dist * 0.18),
    color: sim.players?.[seat]?.color || '#ef4444'
  };

  sim.projectiles.push(proj);
  sim.effects.push({
    id: nextEffectId(sim),
    type: 'smoke',
    x: start.x,
    y: start.y,
    radius: 1.2,
    age: 0,
    duration: 0.9,
    color: '#cbd5e1'
  });

  sim.events.push({
    type: 'bigRocketLaunched',
    projectileId: proj.id,
    owner: seat,
    stationId: bestStation.id,
    targetBuildingId: target.id
  });

  return {
    ok: true,
    projectileId: proj.id,
    stationId: bestStation.id
  };
}

/**
 * Computes exact Big Rocket percentage damage based on target footprint / type:
 * - Main Base: 30% of maxHp
 * - 4x3 / 3x4 buildings: 50% of maxHp
 * - 3x3 buildings: 70% of maxHp
 */
function computeBigRocketDamage(target) {
  const maxHp = target.maxHp || BUILDINGS[target.type]?.maxHp || 300;
  if (target.type === 'base') {
    return Math.round(maxHp * 0.30);
  }
  const { w, h } = getBuildingFootprint(target);
  if ((w === 4 && h === 3) || (w === 3 && h === 4)) {
    return Math.round(maxHp * 0.50);
  }
  if (w === 3 && h === 3) {
    return Math.round(maxHp * 0.70);
  }
  return Math.round(maxHp * 0.50);
}

/**
 * Captures a non-Base building for `newOwnerSeat`:
 * flips ownership & team, resets HP to 40% of maxHp, sets `autoRoadPending = true`,
 * recomputes territory/fog, and pushes a `captured` event.
 */
export function captureBuilding(sim, building, newOwnerSeat) {
  ensureCombatArrays(sim);
  if (!building || building.type === 'base') return false;

  const oldOwner = building.owner;
  const newTeam = getTeam(sim, newOwnerSeat);
  const maxHp = building.maxHp || BUILDINGS[building.type]?.maxHp || 250;

  building.owner = newOwnerSeat;
  building.team = newTeam;
  building.hp = Math.max(1, Math.round(maxHp * 0.40));
  building.autoRoadPending = true;
  if (building.built === false) {
    building.built = true;
    building.constructionProgress = 1;
  }

  // Re-home any enemy robots that used to live in this building
  for (const r of sim.robots || []) {
    if (r.homeBuildingId === building.id && r.owner !== newOwnerSeat) {
      r.garrisoned = false;
      const fallback = findNearestFriendlySafeBuilding(sim, r.owner, r.x, r.y, true);
      r.homeBuildingId = fallback ? fallback.id : null;
      if (r.type === 'battle') {
        r.state = 'retreating';
        r.targetBuildingId = null;
      }
    }
  }

  if (typeof sim.recomputeTerritory === 'function') sim.recomputeTerritory();
  if (typeof sim.recomputeFog === 'function') sim.recomputeFog();
  if (typeof sim.recomputeVisibility === 'function') sim.recomputeVisibility();

  const center = getBuildingCenter(building);
  sim.effects.push({
    id: nextEffectId(sim),
    type: 'capture',
    x: center.x,
    y: center.y,
    radius: 2.2,
    age: 0,
    duration: 1.0,
    color: sim.players?.[newOwnerSeat]?.color || '#22c55e'
  });

  sim.events.push({
    type: 'captured',
    buildingId: building.id,
    buildingType: building.type,
    oldOwner,
    newOwner: newOwnerSeat,
    team: newTeam,
    x: building.x,
    y: building.y,
    autoRoadPending: true
  });

  return true;
}

function applyBuildingDamage(sim, building, damage, attackerSeat, attackerTeam) {
  if (!building || !isBuildingAlive(building)) return;

  building.hp = Math.max(0, (building.hp ?? building.maxHp ?? 200) - damage);
  building.lastDamagedBySeat = attackerSeat;
  building.lastDamagedByTeam = attackerTeam;

  if (building.hp <= 0) {
    if (building.type === 'base') {
      checkVictoryConditions(sim);
    } else {
      captureBuilding(sim, building, attackerSeat);
    }
  }
}

function applyRobotDamage(sim, robot, damage) {
  if (!robot || robot.dead || (robot.hp !== undefined && robot.hp <= 0)) return;
  getBattleRobotStats(robot);
  robot.hp = Math.max(0, robot.hp - damage);
  if (robot.hp <= 0) {
    robot.dead = true;
    robot.state = 'dead';
    sim.effects.push({
      id: nextEffectId(sim),
      type: 'explosion',
      x: robot.x,
      y: robot.y,
      radius: 0.9,
      age: 0,
      duration: 0.55,
      color: '#f97316'
    });
  }
}

/**
 * Evaluates 1v1 vs. 2v2 Base victory / infrastructure capture rules.
 * - 1v1: Reducing enemy Main Base to <= 0 HP destroys it and wins immediately.
 * - 2v2: Reducing an enemy Main Base to <= 0 HP captures that player's entire
 *        remaining infrastructure (buildings, roads, robots) and marks them defeated.
 *        Match ends when all players on one team are defeated.
 */
export function checkVictoryConditions(sim) {
  ensureCombatArrays(sim);
  if (sim.gameOver) {
    return { gameOver: true, winnerTeam: sim.winnerTeam ?? null };
  }

  const players = sim.players || [];
  const is2v2 = sim.mode === '2v2' || players.length > 2;

  for (const b of sim.buildings || []) {
    if (b.type !== 'base') continue;
    if (b.hp > 0) continue;

    const defeatedSeat = b.owner;
    const defeatedPlayer = players[defeatedSeat];
    if (defeatedPlayer && defeatedPlayer.defeated) continue;

    const defeatedTeam = defeatedPlayer ? defeatedPlayer.team : (b.team ?? defeatedSeat);

    // Determine attacker seat & team
    let attackerSeat = b.lastDamagedBySeat;
    let attackerTeam = b.lastDamagedByTeam;
    if (attackerSeat === undefined || attackerSeat === null || attackerSeat === defeatedSeat) {
      const enemyPlayer = players.find(p => p && !p.defeated && p.team !== defeatedTeam);
      attackerSeat = enemyPlayer ? enemyPlayer.seat : (defeatedSeat === 0 ? 1 : 0);
      attackerTeam = enemyPlayer ? enemyPlayer.team : (defeatedTeam === 1 ? 2 : 1);
    }

    if (defeatedPlayer) defeatedPlayer.defeated = true;

    const baseCenter = getBuildingCenter(b);
    sim.effects.push({
      id: nextEffectId(sim),
      type: 'bigExplosion',
      x: baseCenter.x,
      y: baseCenter.y,
      radius: 4.0,
      age: 0,
      duration: 1.4,
      color: '#ef4444'
    });

    if (!is2v2) {
      // 1v1: Destroy Main Base and immediately win
      b.destroyed = true;
      b.hp = 0;
      sim.winnerTeam = attackerTeam;
      sim.gameOver = true;
      sim.events.push({
        type: 'victory',
        winnerTeam: attackerTeam,
        defeatedSeat,
        reason: 'base_destroyed'
      });
      return { gameOver: true, winnerTeam: attackerTeam };
    }

    // 2v2: Capture defeated player's entire remaining infrastructure
    for (const ob of sim.buildings || []) {
      if (ob.owner !== defeatedSeat || ob.destroyed) continue;
      ob.owner = attackerSeat;
      ob.team = attackerTeam;
      if (ob.hp <= 0) {
        const maxHp = ob.maxHp || BUILDINGS[ob.type]?.maxHp || 300;
        ob.hp = Math.max(1, Math.round(maxHp * 0.40));
      }
      if (ob.type !== 'base') {
        ob.autoRoadPending = true;
      }
    }

    transferRoads(sim, defeatedSeat, attackerSeat, attackerTeam);

    for (const r of sim.robots || []) {
      if (r.owner !== defeatedSeat || r.dead) continue;
      r.owner = attackerSeat;
      r.team = attackerTeam;
      // Clear targets that are now friendly
      if (r.targetBuildingId) {
        const tb = getBuildingById(sim, r.targetBuildingId);
        if (!tb || tb.team === attackerTeam) {
          r.targetBuildingId = null;
          r.state = 'idle';
        }
      }
      if (r.targetRobotId) {
        const tr = getRobotById(sim, r.targetRobotId);
        if (!tr || tr.team === attackerTeam) {
          r.targetRobotId = null;
        }
      }
    }

    if (typeof sim.recomputeTerritory === 'function') sim.recomputeTerritory();
    if (typeof sim.recomputeFog === 'function') sim.recomputeFog();
    if (typeof sim.recomputeVisibility === 'function') sim.recomputeVisibility();

    sim.events.push({
      type: 'playerDefeated',
      defeatedSeat,
      capturedBySeat: attackerSeat,
      capturedByTeam: attackerTeam
    });
  }

  // Check if all players on any team are defeated
  const teams = new Map();
  for (const p of players) {
    if (!p) continue;
    if (!teams.has(p.team)) teams.set(p.team, { alive: 0, total: 0 });
    const entry = teams.get(p.team);
    entry.total++;
    if (!p.defeated) entry.alive++;
  }

  const aliveTeams = [];
  for (const [teamId, stats] of teams.entries()) {
    if (stats.alive > 0) aliveTeams.push(teamId);
  }

  if (teams.size >= 2 && aliveTeams.length <= 1) {
    sim.winnerTeam = aliveTeams.length === 1 ? aliveTeams[0] : null;
    sim.gameOver = true;
    sim.events.push({
      type: 'victory',
      winnerTeam: sim.winnerTeam,
      reason: 'team_eliminated'
    });
    return { gameOver: true, winnerTeam: sim.winnerTeam };
  }

  return { gameOver: false, winnerTeam: null };
}

// ============================================================================
// Per-Tick Combat Simulation
// ============================================================================

function moveRobotToward(robot, tx, ty, speed, dt) {
  const dx = tx - robot.x;
  const dy = ty - robot.y;
  const dist = Math.hypot(dx, dy);
  if (dist <= 0.05) {
    robot.x = tx;
    robot.y = ty;
    return true;
  }
  const step = Math.min(dist, speed * dt);
  robot.x += (dx / dist) * step;
  robot.y += (dy / dist) * step;
  robot.facing = Math.atan2(dy, dx);
  return step >= dist - 0.05;
}

function findClosestEnemyBattleRobot(sim, myTeam, x, y, maxRange) {
  let best = null;
  let bestDist = maxRange;
  for (const r of sim.robots || []) {
    if (r.type !== 'battle' || r.dead || r.garrisoned) continue;
    if (r.hp !== undefined && r.hp <= 0) continue;
    const rTeam = r.team !== undefined ? r.team : getTeam(sim, r.owner);
    if (rTeam === myTeam) continue;
    const d = distBetween(x, y, r.x, r.y);
    if (d <= bestDist) {
      bestDist = d;
      best = r;
    }
  }
  return best;
}

function spawnSmallRocket(sim, robot, targetX, targetY, targetBuildingId, targetRobotId) {
  const def = ROBOT_TYPES.battle;
  const dist = Math.max(0.25, distBetween(robot.x, robot.y, targetX, targetY));
  const myTeam = robot.team !== undefined ? robot.team : getTeam(sim, robot.owner);

  sim.projectiles.push({
    id: nextProjectileId(sim),
    kind: 'smallRocket',
    owner: robot.owner,
    team: myTeam,
    x: robot.x,
    y: robot.y,
    startX: robot.x,
    startY: robot.y,
    targetX,
    targetY,
    targetBuildingId: targetBuildingId ?? null,
    targetRobotId: targetRobotId ?? null,
    speed: SMALL_ROCKET_SPEED,
    progress: 0,
    duration: dist / SMALL_ROCKET_SPEED,
    damage: def.shotDamage,
    arcHeight: 0.4,
    color: '#f97316'
  });
}

function stepMilitarySwarmDefense(sim) {
  for (const st of sim.buildings || []) {
    if (st.type !== 'militaryStation' || !isBuildingActive(st)) continue;
    const myTeam = st.team !== undefined ? st.team : getTeam(sim, st.owner);
    const sc = getBuildingCenter(st);

    const intruder = findClosestEnemyBattleRobot(sim, myTeam, sc.x, sc.y, SWARM_DEFENSE_RANGE_TILES);
    if (!intruder) continue;

    // Scramble garrisoned / idle defenders at this station
    for (const r of sim.robots || []) {
      if (r.type !== 'battle' || r.owner !== st.owner || r.dead) continue;
      const isAtThisStation =
        r.garrisonBuildingId === st.id ||
        r.homeBuildingId === st.id ||
        distBetween(r.x, r.y, sc.x, sc.y) <= 3.5;
      if (!isAtThisStation) continue;
      if (!(r.garrisoned || r.state === 'garrisoned' || r.state === 'idle')) continue;

      getBattleRobotStats(r);
      if (r.ammo <= 0) {
        if (!tryReloadFromStation(r, st)) continue;
      }

      if (r.garrisoned || r.state === 'garrisoned') {
        const door = getBuildingDoorTile(st);
        r.x = door.x + 0.5;
        r.y = door.y + 0.5;
      }
      detachFromGarrison(sim, r);
      r.homeBuildingId = st.id;
      r.task = null;
      r.path = [];
      r.state = 'attacking';
      r.targetRobotId = intruder.id;
    }
  }
}

function stepRadarTowers(sim, dt) {
  const def = BUILDINGS.radarTower;
  for (const b of sim.buildings || []) {
    if (b.type !== 'radarTower' || !isBuildingActive(b)) continue;
    if (b.fireCooldown === undefined) b.fireCooldown = 0;
    if (b.fireCooldown > 0) {
      b.fireCooldown = Math.max(0, b.fireCooldown - dt);
      continue;
    }

    const myTeam = b.team !== undefined ? b.team : getTeam(sim, b.owner);
    const bc = getBuildingCenter(b);
    const enemy = findClosestEnemyBattleRobot(sim, myTeam, bc.x, bc.y, RADAR_RANGE_TILES);
    if (!enemy) continue;

    const dist = Math.max(0.25, distBetween(bc.x, bc.y, enemy.x, enemy.y));
    sim.projectiles.push({
      id: nextProjectileId(sim),
      kind: 'radarLaser',
      owner: b.owner,
      team: myTeam,
      x: bc.x,
      y: bc.y,
      startX: bc.x,
      startY: bc.y,
      targetX: enemy.x,
      targetY: enemy.y,
      targetBuildingId: null,
      targetRobotId: enemy.id,
      speed: RADAR_LASER_SPEED,
      progress: 0,
      duration: dist / RADAR_LASER_SPEED,
      damage: def.defenseDamage,
      arcHeight: 0,
      color: '#38bdf8'
    });

    b.fireCooldown = def.fireCooldown; // 1.3s
  }
}

function stepBattleRobots(sim, dt) {
  const def = ROBOT_TYPES.battle;

  for (const robot of sim.robots || []) {
    if (robot.type !== 'battle' || robot.dead) continue;
    getBattleRobotStats(robot);
    if (robot.hp <= 0) {
      robot.dead = true;
      continue;
    }

    const myTeam = robot.team !== undefined ? robot.team : getTeam(sim, robot.owner);
    if (robot.fireCooldown > 0) {
      robot.fireCooldown = Math.max(0, robot.fireCooldown - dt);
    }

    // Validate home Military Station (retreat-on-loss handling)
    let home = getBuildingById(sim, robot.homeBuildingId);
    if (!home || !isBuildingActive(home) || home.owner !== robot.owner) {
      home = findNearestFriendlySafeBuilding(sim, robot.owner, robot.x, robot.y, true);
      robot.homeBuildingId = home ? home.id : null;
      if (robot.garrisoned) {
        robot.garrisoned = false;
        robot.state = 'retreating';
      }
    }

    // Garrisoned robots stay safe inside their Military Station and auto-reload if ammo arrives
    if (robot.garrisoned || robot.state === 'garrisoned') {
      robot.garrisoned = true;
      robot.state = 'garrisoned';
      if (robot.ammo < AMMO_SHOTS_PER_UNIT && home) {
        tryReloadFromStation(robot, home);
      }
      continue;
    }

    // Effective speed (battery crawl mode if battery <= 0)
    const speed = robot.battery <= 0 ? def.speed * BATTERY_CRAWL_MULT : def.speed;
    robot.battery = Math.max(0, robot.battery - def.batteryDrain * dt);

    // 1. Ammo-free enemy road dismantling
    if (robot.state === 'dismantling' || robot.targetRoad) {
      const tr = robot.targetRoad;
      if (!tr) {
        robot.state = 'idle';
        continue;
      }
      const roadOwner = getRoadOwnerAt(sim, tr.x, tr.y);
      if (roadOwner < 0 || getTeam(sim, roadOwner) === myTeam) {
        robot.targetRoad = null;
        robot.dismantleProgress = 0;
        robot.state = robot.ammo <= 0 ? 'reloading' : 'idle';
        continue;
      }

      const d = distBetween(robot.x, robot.y, tr.x + 0.5, tr.y + 0.5);
      if (d > 1.35) {
        moveRobotToward(robot, tr.x + 0.5, tr.y + 0.5, speed, dt);
      } else {
        robot.dismantleProgress += dt;
        if (robot.dismantleProgress >= ROAD_DISMANTLE_SEC) {
          removeRoadAt(sim, tr.x, tr.y);
          robot.dismantleProgress = 0;
          robot.targetRoad = null;
          sim.effects.push({
            id: nextEffectId(sim),
            type: 'dismantle',
            x: tr.x + 0.5,
            y: tr.y + 0.5,
            radius: 0.7,
            age: 0,
            duration: 0.45,
            color: '#94a3b8'
          });
          if (typeof sim.recomputeTerritory === 'function') sim.recomputeTerritory();
          robot.state = robot.ammo <= 0 ? 'reloading' : 'idle';
        }
      }
      continue;
    }

    // 2. Auto-reload retreat when ammo <= 0 (unless dismantling enemy road, handled above)
    if (robot.ammo <= 0 && robot.state !== 'reloading') {
      robot.state = 'reloading';
      robot.targetRobotId = null;
    }

    // 3. Reloading / Retreating back to home Military Station or nearest safe Base
    if (robot.state === 'reloading' || robot.state === 'retreating') {
      if (!home) {
        robot.state = 'idle';
        continue;
      }
      const door = getBuildingDoorTile(home);
      const arrived = moveRobotToward(robot, door.x + 0.5, door.y + 0.5, speed, dt);
      if (arrived || distToBuilding(robot.x, robot.y, home) <= 1.2) {
        if (robot.state === 'reloading' && home.type === 'militaryStation') {
          const reloaded = tryReloadFromStation(robot, home);
          const tb = getBuildingById(sim, robot.targetBuildingId);
          if (reloaded && tb && isBuildingAlive(tb) && getTeam(sim, tb.owner) !== myTeam) {
            robot.state = 'attacking';
            continue;
          }
        }
        // Garrison safely at Military Station or idle at Base
        if (home.type === 'militaryStation') {
          robot.garrisoned = true;
          robot.state = 'garrisoned';
        } else {
          robot.state = 'idle';
        }
        robot.targetRobotId = null;
      }
      continue;
    }

    // 4. Priority Targeting: Always prioritize nearby enemy Battle Robots in range!
    const nearbyEnemyRobot = findClosestEnemyBattleRobot(sim, myTeam, robot.x, robot.y, BATTLE_RANGE_TILES);
    if (nearbyEnemyRobot) {
      robot.targetRobotId = nearbyEnemyRobot.id;
      if (robot.fireCooldown <= 0 && robot.ammo > 0) {
        spawnSmallRocket(sim, robot, nearbyEnemyRobot.x, nearbyEnemyRobot.y, null, nearbyEnemyRobot.id);
        robot.ammo -= 1;
        robot.fireCooldown = def.fireCooldown;
        if (robot.ammo <= 0) {
          robot.state = 'reloading';
          robot.targetRobotId = null;
        }
      }
      continue;
    }

    // 5. Chase assigned enemy robot if still alive and within aggro range
    if (robot.targetRobotId) {
      const targetR = getRobotById(sim, robot.targetRobotId);
      if (
        targetR &&
        !targetR.dead &&
        !targetR.garrisoned &&
        targetR.hp > 0 &&
        getTeam(sim, targetR.owner) !== myTeam &&
        distBetween(robot.x, robot.y, targetR.x, targetR.y) <= AGGRO_RANGE_TILES + 2
      ) {
        moveRobotToward(robot, targetR.x, targetR.y, speed, dt);
        continue;
      } else {
        robot.targetRobotId = null;
      }
    }

    // 6. Engage target enemy building
    if (robot.targetBuildingId) {
      const targetB = getBuildingById(sim, robot.targetBuildingId);
      const targetTeam = targetB ? (targetB.team !== undefined ? targetB.team : getTeam(sim, targetB.owner)) : myTeam;

      // Retreat on building loss (captured or destroyed)
      if (!targetB || !isBuildingAlive(targetB) || targetTeam === myTeam) {
        robot.targetBuildingId = null;
        robot.state = 'retreating';
        continue;
      }

      const d = distToBuilding(robot.x, robot.y, targetB);
      if (d <= BATTLE_RANGE_TILES) {
        if (robot.fireCooldown <= 0 && robot.ammo > 0) {
          const tc = getBuildingCenter(targetB);
          spawnSmallRocket(sim, robot, tc.x, tc.y, targetB.id, null);
          robot.ammo -= 1;
          robot.fireCooldown = def.fireCooldown;
          if (robot.ammo <= 0) {
            robot.state = 'reloading';
          }
        }
      } else {
        const tc = getBuildingCenter(targetB);
        moveRobotToward(robot, tc.x, tc.y, speed, dt);
      }
      continue;
    }

    // 7. Idle robot with no targets: return to home Military Station to garrison
    if (robot.state === 'attacking' || robot.state === 'idle') {
      const aggroEnemy = findClosestEnemyBattleRobot(sim, myTeam, robot.x, robot.y, AGGRO_RANGE_TILES);
      if (aggroEnemy) {
        robot.targetRobotId = aggroEnemy.id;
        robot.state = 'attacking';
      } else if (home && home.type === 'militaryStation') {
        robot.state = 'retreating';
      }
    }
  }

  // Prune dead battle robots (and clean up garrisonIds / _robotById)
  if (Array.isArray(sim.robots)) {
    const deadRobots = sim.robots.filter(r => r.dead);
    if (deadRobots.length > 0) {
      for (const dr of deadRobots) {
        detachFromGarrison(sim, dr);
        if (typeof sim.removeRobot === 'function') {
          sim.removeRobot(dr.id);
        }
      }
      sim.robots = sim.robots.filter(r => !r.dead);
    }
  }
}

function stepProjectiles(sim, dt) {
  const remaining = [];

  for (const p of sim.projectiles) {
    const dur = Math.max(0.05, p.duration || 0.25);
    p.progress = Math.min(1, (p.progress || 0) + dt / dur);

    // Track moving robot targets for small rockets / radar lasers
    if (p.targetRobotId) {
      const tr = getRobotById(sim, p.targetRobotId);
      if (tr && !tr.dead) {
        p.targetX = tr.x;
        p.targetY = tr.y;
      }
    }

    p.x = p.startX + (p.targetX - p.startX) * p.progress;
    p.y = p.startY + (p.targetY - p.startY) * p.progress;

    if (p.progress < 1) {
      remaining.push(p);
      continue;
    }

    // Impact!
    if (p.kind === 'bigRocket') {
      const targetB = getBuildingById(sim, p.targetBuildingId);
      sim.effects.push({
        id: nextEffectId(sim),
        type: 'bigExplosion',
        x: p.targetX,
        y: p.targetY,
        radius: 3.2,
        age: 0,
        duration: 1.1,
        color: '#ef4444'
      });
      sim.effects.push({
        id: nextEffectId(sim),
        type: 'smoke',
        x: p.targetX,
        y: p.targetY,
        radius: 2.6,
        age: 0,
        duration: 1.8,
        color: '#64748b'
      });

      if (targetB && isBuildingAlive(targetB)) {
        const dmg = computeBigRocketDamage(targetB);
        sim.events.push({
          type: 'bigRocketImpact',
          owner: p.owner,
          targetBuildingId: targetB.id,
          damage: dmg,
          x: p.targetX,
          y: p.targetY
        });
        applyBuildingDamage(sim, targetB, dmg, p.owner, p.team);
      }
    } else if (p.kind === 'radarLaser') {
      sim.effects.push({
        id: nextEffectId(sim),
        type: 'laserHit',
        x: p.targetX,
        y: p.targetY,
        radius: 0.65,
        age: 0,
        duration: 0.3,
        color: '#38bdf8'
      });
      if (p.targetRobotId) {
        const tr = getRobotById(sim, p.targetRobotId);
        if (tr) applyRobotDamage(sim, tr, p.damage);
      }
    } else {
      // smallRocket
      sim.effects.push({
        id: nextEffectId(sim),
        type: 'explosion',
        x: p.targetX,
        y: p.targetY,
        radius: 0.75,
        age: 0,
        duration: 0.4,
        color: '#f97316'
      });
      if (p.targetRobotId) {
        const tr = getRobotById(sim, p.targetRobotId);
        if (tr) applyRobotDamage(sim, tr, p.damage);
      } else if (p.targetBuildingId) {
        const tb = getBuildingById(sim, p.targetBuildingId);
        if (tb) applyBuildingDamage(sim, tb, p.damage, p.owner, p.team);
      }
    }
  }

  sim.projectiles = remaining;
}

function stepEffects(sim, dt) {
  const remaining = [];
  for (const fx of sim.effects) {
    fx.age = (fx.age || 0) + dt;
    if (fx.age < (fx.duration || 0.5)) {
      remaining.push(fx);
    }
  }
  sim.effects = remaining;
}

/**
 * Advances all combat systems by `dt` seconds:
 * Military Station swarm defense, Radar Tower auto-defense, Battle Robot AI/ammo/dismantling,
 * projectile flight/impacts, visual effects, and victory condition checks.
 */
export function stepCombat(sim, dt) {
  ensureCombatArrays(sim);
  if (sim.gameOver) return;

  stepMilitarySwarmDefense(sim);
  stepRadarTowers(sim, dt);
  stepBattleRobots(sim, dt);
  stepProjectiles(sim, dt);
  stepEffects(sim, dt);
  checkVictoryConditions(sim);
}
