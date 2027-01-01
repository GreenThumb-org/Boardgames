/** Fixed deterministic simulation frequency (60 Hz). */
export const SIM_HZ = 60;
export const SIM_DT = 1 / SIM_HZ;
export const MAX_ACCUM_SEC = 0.25;

/** World coordinate space (single horizontal side-scrolling lane). */
export const LANE_WIDTH = 3400;
export const WORLD_HEIGHT = 720;
export const GROUND_Y = 560;

/** Key landmark X positions along the lane. */
export const LEFT_BASE_X = 165;
export const RIGHT_BASE_X = LANE_WIDTH - 165;
export const LEFT_SPAWN_X = LEFT_BASE_X + 78;
export const RIGHT_SPAWN_X = RIGHT_BASE_X - 78;

export const LEFT_MINE_X = 500;
export const CENTER_MINE_X = LANE_WIDTH / 2;
export const RIGHT_MINE_X = LANE_WIDTH - 500;

/** Base & Turret combat constants. */
export const BASE_MAX_HP = 1500;
export const BASE_HIT_RADIUS = 74;
export const TURRET_RANGE = 430;
export const TURRET_BASE_DAMAGE = 24;
export const TURRET_BASE_COOLDOWN = 1.35;

/** Economy & Mana constants. */
export const STARTING_GOLD = 250;
export const STARTING_MANA = 45;
export const MAX_MANA = 150;
export const BASE_MANA_REGEN = 4.5;
export const PASSIVE_GOLD_PER_SEC = 2.5;
export const WORKER_MINE_TIME = 2.3;
export const WORKER_BASE_CARRY = 32;
export const CENTER_MINE_BONUS = 1.55;
export const MAX_WORKERS_PER_TEAM = 7;
export const MAX_UNITS_PER_TEAM = 42;

/** Combat physics & Game Feel ("Juice") timings. */
export const GRAVITY = 1350;
export const HIT_FLASH_SEC = 0.07; // 70 ms white hit-flash
export const HEAVY_HITSTOP_FRAMES = 2; // 2-frame hitstop on heavy strikes
export const UNIT_DEATH_FADE_SEC = 0.7;
export const STACK_REPULSION_FORCE = 75;
export const NECRO_RAISE_RADIUS = 230;
export const NECRO_RAISE_COOLDOWN = 7.5;
export const LOTUS_HEAL_RADIUS = 165;
export const LOTUS_HEAL_INTERVAL = 2.2;
export const LOTUS_HEAL_AMOUNT = 14;
export const WAR_HORN_RADIUS = 190;
export const SHIELD_WALL_RADIUS = 95;
export const POISON_TICK_DPS = 9;
export const POISON_DURATION = 4.0;
export const BLEED_TICK_DPS = 7;
export const BLEED_DURATION = 3.0;
