// Robotic Greenthumb – Shared Game Constants, Catalogs & Data Contracts
// Pure ES Module (zero DOM dependencies, works in browser & Node.js)

export const GAME_VERSION = 1;
export const TICK_RATE = 20;
export const TICK_DT = 1 / TICK_RATE;
export const TILE_SIZE = 32;

export const MAX_BUFFER = 5.0;
export const BASE_MAX_BUFFER = 50.0;
export const ROAD_CEMENT_COST = 0.1;
export const DECONSTRUCT_REFUND = 0.5;
export const POWDER_DURATION_SEC = 45;
export const ROAD_DISMANTLE_SEC = 0.8;
export const AMMO_SHOTS_PER_UNIT = 5;
export const BATTLE_RANGE_TILES = 4;
export const BATTLE_TOOL_REACH_TILES = 10;
export const RADAR_RANGE_TILES = 10;
export const ROCKET_RANGE_TILES = 20;
export const BATTERY_LOW_THRESHOLD = 0.2;
export const BATTERY_CRAWL_MULT = 0.3;

export const MAP_SIZES = {
  small:  { id: 'small',  label: 'Small (56×56)',  width: 56, height: 56, radius: 25 },
  medium: { id: 'medium', label: 'Medium (72×72)', width: 72, height: 72, radius: 33 },
  large:  { id: 'large',  label: 'Large (92×92)',  width: 92, height: 92, radius: 43 }
};

export const ELEVATION = {
  WATER: -2,
  LOW: -1,
  MID: 0,
  HIGH: 1
};

export const RESOURCE_NODES = {
  NONE: 'none',
  TREE: 'tree',
  GRANITE: 'granite',
  IRON: 'iron',
  QUARTZ: 'quartz',
  OIL: 'oil',
  CROP: 'crop'
};

export const OIL_POOL_CAPACITY = 15; // Finite 15-barrel pools

export const RESOURCES = {
  wood:        { id: 'wood',        name: 'Wood',         color: '#a16207', raw: true },
  stone:       { id: 'stone',       name: 'Granite',      color: '#94a3b8', raw: true },
  ironOre:     { id: 'ironOre',     name: 'Iron Ore',     color: '#c2410c', raw: true },
  quartz:      { id: 'quartz',      name: 'Quartz',       color: '#e0f2fe', raw: true },
  oil:         { id: 'oil',         name: 'Oil',          color: '#1e293b', raw: true },
  crop:        { id: 'crop',        name: 'Crops',        color: '#eab308', raw: true },
  cement:      { id: 'cement',      name: 'Cement',       color: '#cbd5e1', raw: false },
  steel:       { id: 'steel',       name: 'Steel',        color: '#64748b', raw: false },
  silicon:     { id: 'silicon',     name: 'Silicon',      color: '#38bdf8', raw: false },
  electronics: { id: 'electronics', name: 'Electronics',  color: '#22c55e', raw: false },
  biofuel:     { id: 'biofuel',     name: 'Biofuel',      color: '#84cc16', raw: false },
  smallAmmo:   { id: 'smallAmmo',   name: 'Small Rockets',color: '#f97316', raw: false },
  bigRocket:   { id: 'bigRocket',   name: 'Big Rocket',   color: '#ef4444', raw: false }
};

export const RESOURCE_IDS = Object.keys(RESOURCES);

export const STARTER_RESOURCES = {
  wood: 12.0,
  stone: 10.0,
  ironOre: 6.0,
  quartz: 4.0,
  oil: 4.0,
  crop: 4.0,
  cement: 16.0,
  steel: 10.0,
  silicon: 4.0,
  electronics: 4.0,
  biofuel: 4.0,
  smallAmmo: 3.0,
  bigRocket: 0.0
};

export const TEAM_SLOTS = {
  '1v1': [
    { seat: 0, team: 1, color: '#3b82f6', powder: 'rgba(59, 130, 246, 0.42)', label: 'Blue' },
    { seat: 1, team: 2, color: '#ef4444', powder: 'rgba(239, 68, 68, 0.42)',  label: 'Red' }
  ],
  '2v2': [
    { seat: 0, team: 1, color: '#3b82f6', powder: 'rgba(59, 130, 246, 0.42)', label: 'Blue' },
    { seat: 1, team: 1, color: '#06b6d4', powder: 'rgba(6, 182, 212, 0.42)',  label: 'Cyan' },
    { seat: 2, team: 2, color: '#ef4444', powder: 'rgba(239, 68, 68, 0.42)',  label: 'Red' },
    { seat: 3, team: 2, color: '#f97316', powder: 'rgba(249, 115, 22, 0.42)', label: 'Orange' }
  ]
};

export const ROBOT_TYPES = {
  carrier:   { id: 'carrier',   name: 'Carrier',       speed: 3.4, batteryDrain: 0.012, cost: { steel: 1.0, electronics: 0.5 }, color: '#e2e8f0' },
  builder:   { id: 'builder',   name: 'Builder',       speed: 3.0, batteryDrain: 0.014, cost: { steel: 1.5, electronics: 0.5 }, color: '#facc15' },
  harvester: { id: 'harvester', name: 'Harvester',     speed: 2.8, batteryDrain: 0.014, cost: { steel: 1.0, wood: 1.0 },        color: '#4ade80' },
  miner:     { id: 'miner',     name: 'Miner',         speed: 2.6, batteryDrain: 0.016, cost: { steel: 1.5, cement: 0.5 },      color: '#fb923c' },
  charger:   { id: 'charger',   name: 'Technician',    speed: 3.2, batteryDrain: 0.010, cost: { steel: 1.0, electronics: 1.0 }, color: '#38bdf8' },
  battle:    { id: 'battle',    name: 'Battle Robot',  speed: 2.9, batteryDrain: 0.018, cost: { steel: 2.0, electronics: 1.0 }, color: '#f43f5e', maxHp: 60, shotDamage: 18, fireCooldown: 0.9 }
};

export const ROBOT_TYPE_IDS = Object.keys(ROBOT_TYPES);

export const BUILDING_CATEGORIES = ['Resources', 'Factories', 'Utility', 'Military'];

// Footprints: Base is 4x4, Resources/Utility/MilitaryStation are 3x3, Factories/RocketStation are 4x3
export const BUILDINGS = {
  base: {
    id: 'base', name: 'Main Base', category: 'Base',
    w: 4, h: 4, maxHp: 1200, territoryRadius: 11, visionRadius: 14,
    cost: {}, buildTime: 1,
    description: 'Central command, carrier hub, storage & power anchor.'
  },
  // --- Resources (3x3) ---
  woodcutter: {
    id: 'woodcutter', name: 'Woodcutter', category: 'Resources',
    w: 3, h: 3, maxHp: 220, territoryRadius: 6, visionRadius: 8,
    cost: { wood: 2.0, cement: 1.0 }, buildTime: 5,
    harvests: RESOURCE_NODES.TREE, output: { wood: 1.0 }, cycleSec: 4.5,
    description: 'Harvests nearby regrowing Trees for Wood.'
  },
  quarry: {
    id: 'quarry', name: 'Granite Quarry', category: 'Resources',
    w: 3, h: 3, maxHp: 260, territoryRadius: 6, visionRadius: 8,
    cost: { wood: 2.0, cement: 1.5 }, buildTime: 6,
    harvests: RESOURCE_NODES.GRANITE, output: { stone: 1.0 }, cycleSec: 5.0,
    description: 'Extracts Granite from nearby deposits.'
  },
  ironMine: {
    id: 'ironMine', name: 'Iron Mine', category: 'Resources',
    w: 3, h: 3, maxHp: 280, territoryRadius: 6, visionRadius: 8,
    cost: { wood: 2.0, cement: 2.0 }, buildTime: 6.5,
    harvests: RESOURCE_NODES.IRON, output: { ironOre: 1.0 }, cycleSec: 5.5,
    description: 'Mines Iron Ore from nearby iron veins.'
  },
  quartzMine: {
    id: 'quartzMine', name: 'Quartz Mine', category: 'Resources',
    w: 3, h: 3, maxHp: 260, territoryRadius: 6, visionRadius: 8,
    cost: { wood: 1.5, cement: 2.0, steel: 1.0 }, buildTime: 6.5,
    harvests: RESOURCE_NODES.QUARTZ, output: { quartz: 1.0 }, cycleSec: 5.5,
    description: 'Mines Quartz crystals for Silicon refining.'
  },
  oilPump: {
    id: 'oilPump', name: 'Oil Pumpjack', category: 'Resources',
    w: 3, h: 3, maxHp: 260, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 2.0, steel: 2.0 }, buildTime: 7,
    harvests: RESOURCE_NODES.OIL, output: { oil: 1.0 }, cycleSec: 6.0,
    description: 'Drains finite 15-barrel Oil Pools.'
  },
  farm: {
    id: 'farm', name: 'Bio-Farm', category: 'Resources',
    w: 3, h: 3, maxHp: 200, territoryRadius: 6, visionRadius: 8,
    cost: { wood: 2.5, cement: 1.0 }, buildTime: 5,
    harvests: RESOURCE_NODES.CROP, output: { crop: 1.0 }, cycleSec: 5.0,
    description: 'Plants dynamic crop fields around itself; replants if roads overwrite crops.'
  },
  // --- Factories (4x3) ---
  cementPlant: {
    id: 'cementPlant', name: 'Cement Plant', category: 'Factories',
    w: 4, h: 3, maxHp: 340, territoryRadius: 6, visionRadius: 8,
    cost: { wood: 2.0, stone: 2.0 }, buildTime: 6.5,
    inputs: { stone: 1.0 }, output: { cement: 1.5 }, cycleSec: 4.5,
    description: 'Refines Granite into Cement for roads and buildings.'
  },
  steelFoundry: {
    id: 'steelFoundry', name: 'Steel Foundry', category: 'Factories',
    w: 4, h: 3, maxHp: 380, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 2.5, wood: 2.0 }, buildTime: 7.5,
    inputs: { ironOre: 1.0, wood: 0.5 }, output: { steel: 1.0 }, cycleSec: 5.5,
    description: 'Smelts Iron Ore and Wood into Steel.'
  },
  siliconRefinery: {
    id: 'siliconRefinery', name: 'Silicon Refinery', category: 'Factories',
    w: 4, h: 3, maxHp: 360, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 2.5, steel: 1.5 }, buildTime: 7.5,
    inputs: { quartz: 1.0 }, output: { silicon: 1.0 }, cycleSec: 5.5,
    description: 'Refines Quartz into high-purity Silicon.'
  },
  electronicsFab: {
    id: 'electronicsFab', name: 'Electronics Fab', category: 'Factories',
    w: 4, h: 3, maxHp: 360, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 3.0, steel: 2.0 }, buildTime: 8,
    inputs: { silicon: 1.0, steel: 0.5 }, output: { electronics: 1.0 }, cycleSec: 6.0,
    description: 'Assembles Silicon and Steel into Electronics.'
  },
  biofuelPlant: {
    id: 'biofuelPlant', name: 'Biofuel Plant', category: 'Factories',
    w: 4, h: 3, maxHp: 320, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 2.0, steel: 1.5 }, buildTime: 7,
    inputs: { crop: 1.0 }, output: { biofuel: 1.0 }, cycleSec: 5.0,
    description: 'Converts Farm Crops into clean Biofuel.'
  },
  munitionsFactory: {
    id: 'munitionsFactory', name: 'Munitions Factory', category: 'Factories',
    w: 4, h: 3, maxHp: 380, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 3.0, steel: 2.5 }, buildTime: 8,
    inputs: { steel: 1.0, oil: 0.5 }, output: { smallAmmo: 1.0 }, cycleSec: 6.0,
    description: 'Produces Small Rocket Ammo (1 unit = 5 Battle Robot shots).'
  },
  rocketFactory: {
    id: 'rocketFactory', name: 'Rocket Factory', category: 'Factories',
    w: 4, h: 3, maxHp: 400, territoryRadius: 6, visionRadius: 8,
    cost: { cement: 3.5, steel: 3.0, electronics: 2.0 }, buildTime: 9.5,
    inputs: { steel: 1.5, electronics: 1.0, oil: 1.0 }, output: { bigRocket: 1.0 }, cycleSec: 9.0,
    description: 'Manufactures heavy Big Rockets for Rocket Stations.'
  },
  robotFactory: {
    id: 'robotFactory', name: 'Robot Factory', category: 'Factories',
    w: 4, h: 3, maxHp: 420, territoryRadius: 7, visionRadius: 9,
    cost: { cement: 3.0, steel: 3.0, electronics: 1.5 }, buildTime: 9,
    inputs: { steel: 1.0, electronics: 0.5 }, output: {}, cycleSec: 7.5,
    producesRobots: true,
    description: 'Builds specialist robots (Carrier, Builder, Harvester, Miner, Technician, Battle).'
  },
  // --- Utility (3x3) ---
  chargingStation: {
    id: 'chargingStation', name: 'Charging Station', category: 'Utility',
    w: 3, h: 3, maxHp: 260, territoryRadius: 7, visionRadius: 9,
    cost: { cement: 2.0, steel: 1.5, electronics: 1.0 }, buildTime: 6,
    chargeRadius: 4, chargeRate: 0.45,
    description: 'Recharges nearby robots and prevents 0% battery crawl mode.'
  },
  storageDepot: {
    id: 'storageDepot', name: 'Storage Depot', category: 'Utility',
    w: 3, h: 3, maxHp: 300, territoryRadius: 8, visionRadius: 9,
    cost: { wood: 2.0, cement: 2.5 }, buildTime: 5.5,
    isDepot: true,
    description: 'Expands territory and buffers resources along long road networks.'
  },
  radarTower: {
    id: 'radarTower', name: 'Radar Tower', category: 'Utility',
    w: 3, h: 3, maxHp: 320, territoryRadius: 8, visionRadius: 14,
    cost: { cement: 2.5, steel: 2.0, electronics: 2.0 }, buildTime: 7.5,
    radarRange: RADAR_RANGE_TILES, defenseDamage: 22, fireCooldown: 1.3,
    description: 'Reveals Fog of War and auto-defends within 10 tiles.'
  },
  // --- Military (3x3 / 4x3) ---
  militaryStation: {
    id: 'militaryStation', name: 'Military Station', category: 'Military',
    w: 3, h: 3, maxHp: 440, territoryRadius: 9, visionRadius: 11,
    cost: { cement: 3.0, steel: 3.0, electronics: 1.0 }, buildTime: 8,
    inputs: { smallAmmo: 0 }, // Accepts smallAmmo up to MAX_BUFFER
    battleReach: BATTLE_TOOL_REACH_TILES, maxGarrison: 6,
    description: 'Houses up to 6 Battle Robots, provides 10-tile Battle Tool reach & swarm defense.'
  },
  rocketStation: {
    id: 'rocketStation', name: 'Rocket Station', category: 'Military',
    w: 4, h: 3, maxHp: 460, territoryRadius: 8, visionRadius: 12,
    cost: { cement: 4.0, steel: 4.0, electronics: 2.5 }, buildTime: 10,
    inputs: { bigRocket: 0 }, // Accepts bigRocket up to MAX_BUFFER
    rocketRange: ROCKET_RANGE_TILES,
    description: 'Launches Big Rockets up to 20 tiles (70% HP to 3×3, 50% to 4×3, 30% to Base).'
  }
};

export const BUILDING_IDS = Object.keys(BUILDINGS);

export function roundDec(v) {
  return Math.round((Number(v) || 0) * 10) / 10;
}

export function getRotatedFootprint(def, rot = 0) {
  const r = ((rot | 0) % 4 + 4) % 4;
  return (r % 2 === 1) ? { w: def.h, h: def.w } : { w: def.w, h: def.h };
}

/**
 * Returns the road-door tile right outside the building facing `rot` (0=South, 1=West, 2=North, 3=East).
 */
export function getBuildingDoorTile(b) {
  const def = BUILDINGS[b.type];
  const { w, h } = getRotatedFootprint(def, b.rot);
  const r = ((b.rot | 0) % 4 + 4) % 4;
  if (r === 0) return { x: b.x + Math.floor(w / 2), y: b.y + h };
  if (r === 1) return { x: b.x - 1, y: b.y + Math.floor(h / 2) };
  if (r === 2) return { x: b.x + Math.floor(w / 2), y: b.y - 1 };
  return { x: b.x + w, y: b.y + Math.floor(h / 2) };
}
