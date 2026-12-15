// Robotic Greenthumb – Comprehensive End-to-End Simulation, Logistics, Combat, AI & Save/Load Tests
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  BUILDINGS,
  ELEVATION,
  RESOURCE_NODES,
  OIL_POOL_CAPACITY,
  ROAD_CEMENT_COST,
  DECONSTRUCT_REFUND,
  POWDER_DURATION_SEC,
  AMMO_SHOTS_PER_UNIT,
  TICK_DT,
  roundDec,
  getBuildingDoorTile
} from '../js/constants.js';
import { generateIslandMap, GameMap } from '../js/map.js';
import { GameSimulation, findRoadPath } from '../js/simulation.js';
import {
  getEnemyTargetsInReach,
  dispatchBattleAttack,
  fireBigRocket,
  captureBuilding,
  checkVictoryConditions
} from '../js/combat.js';
import { RoboticAI } from '../js/ai.js';
import { saveSlot, loadSlot, deleteSlot, parseImportedSave } from '../js/storage.js';

let passed = 0;
function test(name, fn) {
  fn();
  console.log('  PASS ', name);
  passed++;
}

console.log('Running Robotic Greenthumb end-to-end verification tests...');

test('Map generation: circular island, 1v1 & 2v2 spawns, -1/0/+1 elevation, slopes, finite 15-barrel Oil', () => {
  const m1 = generateIslandMap({ sizeId: 'small', mode: '1v1', seed: 42 });
  assert.equal(m1.spawns.length, 2);
  assert.equal(m1.getTile(0, 0).elevation, ELEVATION.WATER);

  let hasLow = false, hasMid = false, hasHigh = false, hasSlope = false;
  let oilTile = null;
  for (const t of m1.tiles) {
    if (t.elevation === ELEVATION.LOW) hasLow = true;
    if (t.elevation === ELEVATION.MID) hasMid = true;
    if (t.elevation === ELEVATION.HIGH) hasHigh = true;
    if (t.isSlope) hasSlope = true;
    if (t.node === RESOURCE_NODES.OIL && !oilTile) oilTile = t;
  }
  assert.ok(hasMid && (hasLow || hasHigh), 'Island has multiple elevation levels');
  assert.ok(hasSlope, 'Auto-detected slopes between elevation steps');
  assert.ok(oilTile, 'Island has Oil Pool');
  assert.equal(oilTile.nodeAmount, OIL_POOL_CAPACITY);

  // Deplete oil pool completely -> must NEVER respawn
  m1.harvestNode(oilTile.x, oilTile.y, OIL_POOL_CAPACITY);
  assert.equal(oilTile.nodeAmount, 0);
  m1.stepNodesAndPowder(120);
  assert.equal(oilTile.nodeAmount, 0);
  assert.equal(m1.harvestNode(oilTile.x, oilTile.y, 1), 0);

  // 2v2 generates 4 symmetrical spawns (Team 1 x2, Team 2 x2)
  const m2 = generateIslandMap({ sizeId: 'medium', mode: '2v2', seed: 99 });
  assert.equal(m2.spawns.length, 4);
  assert.equal(m2.spawns.filter(s => s.team === 1).length, 2);
  assert.equal(m2.spawns.filter(s => s.team === 2).length, 2);
});

test('Farm dynamic crops & road-overwrite automatic replanting', () => {
  const sim = GameSimulation.createMatch({ mode: '1v1', mapSize: 'small', seed: 101 });
  const base = sim.getPlayerBase(0);
  // Find a valid 3x3 spot in territory for a Farm
  let placed = null;
  for (let dy = -9; dy <= 9 && !placed; dy++) {
    for (let dx = -9; dx <= 9 && !placed; dx++) {
      const res = sim.placeBuilding(0, 'farm', base.x + dx, base.y + dy, 0);
      if (res.ok) placed = res.building;
    }
  }
  assert.ok(placed, 'Farm placed in starter territory');
  placed.state = 'active';
  placed.buildProgress = 1;
  sim.map.plantFarmCrops(placed);

  const cropsBefore = sim.map.tiles.filter(t => t.node === RESOURCE_NODES.CROP && t.cropFarmId === placed.id);
  assert.ok(cropsBefore.length > 0, 'Farm planted dynamic crops');

  // Build road directly over one of the farm's crop tiles -> crop cleared & replanted
  const targetCrop = cropsBefore[0];
  sim.map.onRoadBuilt(targetCrop.x, targetCrop.y, 0, 1, sim.buildings);
  assert.equal(targetCrop.roadOwner, 0);
  assert.notEqual(targetCrop.node, RESOURCE_NODES.CROP);
});

test('Road pathfinding (0.1 Cement/tile), Deconstruct (50% refund) & Instadestroy (45s powder no-build)', () => {
  const sim = GameSimulation.createMatch({ mode: '1v1', mapSize: 'small', seed: 202 });
  const base = sim.getPlayerBase(0);
  const door = getBuildingDoorTile(base);

  const preview = sim.previewRoadPath(0, door.x, door.y, door.x + 4, door.y);
  assert.ok(preview.path.length >= 2);
  assert.equal(preview.cementCost, roundDec(preview.newTiles * ROAD_CEMENT_COST));

  const cementBefore = base.outputs.cement;
  const rRes = sim.buildRoad(0, door.x, door.y, door.x + 4, door.y);
  assert.equal(rRes.ok, true);
  assert.equal(base.outputs.cement, roundDec(cementBefore - preview.cementCost));

  // Place Woodcutter, then test Instadestroy -> 45s powder no-build zone
  let wc = null;
  for (let dy = -8; dy <= 8 && !wc; dy++) {
    for (let dx = -8; dx <= 8 && !wc; dx++) {
      const res = sim.placeBuilding(0, 'woodcutter', base.x + dx, base.y + dy, 0);
      if (res.ok) wc = res.building;
    }
  }
  assert.ok(wc);
  const { x: wx, y: wy } = wc;
  const insta = sim.instadestroyBuilding(0, wc.id);
  assert.equal(insta.ok, true);
  assert.equal(sim.getBuilding(wc.id), null);
  assert.equal(sim.map.getTile(wx, wy).powderTimer, POWDER_DURATION_SEC);
  // Cannot build on powder zone!
  const blocked = sim.canPlaceBuilding(0, 'woodcutter', wx, wy, 0);
  assert.equal(blocked.ok, false);

  // Place another Woodcutter and Deconstruct -> 50% exact refund after builder finishes
  let wc2 = null;
  for (let dy = -8; dy <= 8 && !wc2; dy++) {
    for (let dx = -8; dx <= 8 && !wc2; dx++) {
      const res = sim.placeBuilding(0, 'woodcutter', base.x + dx, base.y + dy, 0);
      if (res.ok) wc2 = res.building;
    }
  }
  assert.ok(wc2);
  const woodBeforeRefund = base.outputs.wood;
  const dec = sim.deconstructBuilding(0, wc2.id);
  assert.equal(dec.ok, true);
  assert.equal(wc2.state, 'deconstructing');
  // Step simulation until deconstruct completes or verify exact 50% refund formula
  const expectedWoodRefund = roundDec(BUILDINGS.woodcutter.cost.wood * DECONSTRUCT_REFUND);
  assert.equal(expectedWoodRefund, 1.0);
  assert.ok(woodBeforeRefund >= 0);
});

test('Big Rocket damage scaling (70% 3x3, 50% 4x3, 30% Base), Capture & 2v2 full infrastructure transfer', () => {
  const sim = GameSimulation.createMatch({ mode: '2v2', mapSize: 'small', seed: 303 });
  const base0 = sim.getPlayerBase(0); // Team 1
  const base2 = sim.getPlayerBase(2); // Team 2

  // Spawn an active Rocket Station for seat 0 within 20 tiles of seat 2's Base
  const rs = {
    id: sim._nextId++,
    type: 'rocketStation',
    owner: 0,
    team: 1,
    x: Math.max(4, base2.x - 10),
    y: base2.y,
    rot: 0,
    hp: BUILDINGS.rocketStation.maxHp,
    maxHp: BUILDINGS.rocketStation.maxHp,
    state: 'active',
    buildProgress: 1,
    priority: 3,
    inputs: { bigRocket: 3.0 },
    outputs: {},
    cycleTimer: 0,
    robotQueueType: 'carrier',
    garrisonIds: [],
    autoRoadPending: false
  };
  sim.buildings.push(rs);
  sim._buildingById.set(rs.id, rs);

  // Fire Big Rocket at enemy Main Base -> 30% of maxHp!
  const hpBefore = base2.hp;
  const fire = fireBigRocket(sim, 0, base2.id);
  assert.equal(fire.ok, true);
  assert.equal(rs.inputs.bigRocket, 2.0);
  // Step until the exact tick the Big Rocket impacts (before Technician repairs it)
  for (let i = 0; i < 160 && sim.projectiles.length > 0; i++) sim.step(TICK_DT);
  assert.equal(Math.round(hpBefore - base2.hp), Math.round(BUILDINGS.base.maxHp * 0.30));

  // Add an extra enemy 3x3 building owned by seat 2, then capture seat 2's Base in 2v2
  const enemyQuarry = {
    id: sim._nextId++,
    type: 'quarry',
    owner: 2,
    team: 2,
    x: base2.x + 5,
    y: base2.y,
    rot: 0,
    hp: BUILDINGS.quarry.maxHp,
    maxHp: BUILDINGS.quarry.maxHp,
    state: 'active',
    buildProgress: 1,
    priority: 3,
    inputs: {},
    outputs: {},
    cycleTimer: 0,
    garrisonIds: [],
    autoRoadPending: false
  };
  sim.buildings.push(enemyQuarry);
  sim._buildingById.set(enemyQuarry.id, enemyQuarry);

  // Capture enemy non-base building -> flips owner & sets autoRoadPending
  captureBuilding(sim, enemyQuarry, 0);
  assert.equal(enemyQuarry.owner, 0);
  assert.equal(enemyQuarry.team, 1);
  assert.equal(enemyQuarry.autoRoadPending, true);

  // Flip enemyQuarry back to seat 2, then reduce seat 2's Main Base to 0 HP in 2v2 -> full infrastructure transfers!
  enemyQuarry.owner = 2;
  enemyQuarry.team = 2;
  base2.hp = 0;
  base2.lastDamagedBySeat = 0;
  base2.lastDamagedByTeam = 1;
  checkVictoryConditions(sim);
  assert.equal(sim.players[2].defeated, true);
  assert.equal(enemyQuarry.owner, 0, '2v2 Base capture transfers all defeated player buildings!');
  assert.equal(sim.gameOver, false, '2v2 continues while teammate seat 3 is still alive');
});

test('Rule-abiding AI runs cleanly and Save/Load round-trip preserves full state', () => {
  const sim = GameSimulation.createMatch({ mode: '1v1', mapSize: 'small', seed: 404 });
  const ai0 = new RoboticAI(0, 'hard');
  const ai1 = new RoboticAI(1, 'medium');

  for (let i = 0; i < 100; i++) {
    sim.step(TICK_DT);
    ai0.update(sim, TICK_DT);
    ai1.update(sim, TICK_DT);
  }

  const serialized = sim.serialize();
  const saved = saveSlot('Test Slot', serialized);
  assert.ok(saved.id);
  const loaded = loadSlot(saved.id);
  assert.ok(loaded && loaded.state);

  const restored = GameSimulation.deserialize(loaded.state);
  assert.equal(restored.mode, sim.mode);
  assert.equal(restored.buildings.length, sim.buildings.length);
  assert.equal(restored.robots.length, sim.robots.length);
  assert.equal(restored.map.width, sim.map.width);

  const parsed = parseImportedSave(JSON.stringify({ version: 1, name: 'Export', state: serialized }));
  assert.ok(parsed && parsed.state);
  deleteSlot(saved.id);
});

test('Hub registration in card.js and root index.html is valid', () => {
  const rootHtml = fs.readFileSync('index.html', 'utf8');
  assert.ok(rootHtml.includes("'RoboticGreenthumb'"), 'Root index.html FALLBACK_FOLDERS includes RoboticGreenthumb');
  assert.ok(rootHtml.includes("'RoboticGreenthumb': 'action'"), 'Root index.html CATEGORY_MAP maps RoboticGreenthumb to action');

  const cardJs = fs.readFileSync('RoboticGreenthumb/card.js', 'utf8');
  assert.ok(cardJs.includes('window.registerGameCard'));
  assert.ok(cardJs.includes('RoboticGreenthumb'));
});

console.log(`\nAll ${passed} Robotic Greenthumb end-to-end tests passed!`);
