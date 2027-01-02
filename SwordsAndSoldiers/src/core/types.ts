export type FactionId = 'vikings' | 'aztecs' | 'chinese';
export type TeamId = 0 | 1; // 0 = Player (Left -> Right), 1 = AI (Right -> Left)
export type Difficulty = 'easy' | 'normal' | 'hard';
export type BiomeId = 'fjord' | 'jungle' | 'dynasty';
export type MapLayoutId = 'kingsroad' | 'twin_pass' | 'crossroads';
export type MapSizeId = 'small' | 'medium' | 'large';
export type LaneBranch = 'main' | 'upper' | 'lower';
export type UnitRole = 'worker' | 'melee' | 'ranged' | 'tank' | 'support' | 'siege';
export type DamageType = 'slash' | 'pierce' | 'siege' | 'magic' | 'poison';
export type UnitAnimState = 'idle' | 'walk' | 'attack' | 'hit' | 'knockback' | 'die';
export type AppScreen = 'title' | 'skirmish' | 'campaign' | 'playing' | 'paused' | 'victory' | 'defeat';

export type UnitPassive =
  | 'berserk'
  | 'shield_wall'
  | 'war_horn'
  | 'bleed_leap'
  | 'poison_dart'
  | 'necro_raise'
  | 'cleave_heavy'
  | 'smoke_evade'
  | 'lotus_heal'
  | 'pierce_cannon';

export interface UnitDefinition {
  id: string;
  faction: FactionId;
  name: string;
  shortDesc: string;
  role: UnitRole;
  cost: number;
  trainTime: number;
  maxHp: number;
  armor: number; // 0 .. 0.55 damage reduction
  damage: number;
  damageType: DamageType;
  attackRange: number;
  attackCooldown: number;
  strikeFrame: number; // Exact frame index (0..3) when damage/projectile triggers
  moveSpeed: number;
  radius: number;
  knockbackForce: number;
  knockbackResist: number; // 0..1
  splashRadius: number;
  structureMultiplier: number;
  projectileId?: string;
  passive?: UnitPassive;
  requiresTech?: string;
  hotkey: string;
  spriteWidth: number;
  spriteHeight: number;
  isSummonOnly?: boolean;
}

export type SpellKind =
  | 'strike'
  | 'buff_aura'
  | 'heal'
  | 'debuff_zone'
  | 'summon'
  | 'boulder'
  | 'sacrifice'
  | 'clone';

export interface SpellDefinition {
  id: string;
  faction: FactionId;
  name: string;
  description: string;
  manaCost: number;
  cooldown: number;
  telegraphSec: number;
  kind: SpellKind;
  radius: number;
  duration: number;
  power: number;
  requiresTech?: string;
  hotkey: string;
  targetHint: 'any' | 'allies' | 'enemies' | 'lane';
}

export interface TechEffect {
  miningSpeedMult?: number;
  carryCapBonus?: number;
  manaRegenMult?: number;
  baseTurret?: boolean;
  baseMaxHpBonus?: number;
  turretRateMult?: number;
  unitStatMult?: number;
}

export interface TechNodeDefinition {
  id: string;
  faction: FactionId;
  track: 'economy' | 'units' | 'spells';
  tier: 0 | 1 | 2 | 3;
  name: string;
  description: string;
  cost: number;
  requires?: string;
  unlocksUnit?: string;
  unlocksSpell?: string;
  effect?: TechEffect;
}

export interface FactionDefinition {
  id: FactionId;
  name: string;
  tagline: string;
  description: string;
  workerUnitId: string;
  unitIds: string[];
  spellIds: string[];
  techIds: string[];
}

export interface TowerDefinition {
  id: string;
  faction: FactionId;
  name: string;
  shortDesc: string;
  cost: number;
  maxHp: number;
  range: number;
  damage: number;
  damageType: DamageType;
  cooldown: number;
  splashRadius: number;
  knockbackForce: number;
  projectileId: string;
  appliesPoison?: boolean;
  appliesSlow?: boolean;
  healAmount?: number;
  healRadius?: number;
  healInterval?: number;
}

export interface SplitSegmentState {
  id: number;
  startX: number;
  endX: number;
  upperOffsetY: number;
  lowerOffsetY: number;
  leftChoice: 'upper' | 'lower';
  rightChoice: 'upper' | 'lower';
}

export interface TowerPadState {
  id: number;
  x: number;
  branch: LaneBranch;
  owner: TeamId | null;
  towerDefId: string | null;
  hp: number;
  maxHp: number;
  cooldown: number;
  healTimer: number;
  hitFlashTimer: number;
}

export interface StageDefinition {
  id: string;
  number: number;
  title: string;
  subtitle: string;
  playerFaction: FactionId;
  enemyFaction: FactionId;
  biome: BiomeId;
  mapLayout: MapLayoutId;
  mapSize: MapSizeId;
  difficulty: Difficulty;
  enemyGoldBonus: number;
  enemyBaseHpBonus: number;
  enemyManaMult: number;
  enemyPreUnlockedTechs: string[];
  hasCenterMine: boolean;
}

export interface MatchConfig {
  mode: 'skirmish' | 'campaign';
  stageId?: string;
  playerFaction: FactionId;
  enemyFaction: FactionId;
  biome: BiomeId;
  mapLayout?: MapLayoutId;
  mapSize?: MapSizeId;
  difficulty: Difficulty;
  seed: number;
  hasCenterMine: boolean;
  enemyGoldBonus?: number;
  enemyBaseHpBonus?: number;
  enemyManaMult?: number;
  enemyPreUnlockedTechs?: string[];
  playerIsAI?: boolean; // For headless AI-vs-AI balance testing
}

export interface UnitStatusEffects {
  rageTimer: number;
  slowTimer: number;
  poisonTimer: number;
  poisonDps: number;
  brittleTimer: number;
  stunTimer: number;
}

export interface WorkerBehavior {
  phase: 'to_mine' | 'mining' | 'to_base';
  mineId: number;
  mineProgress: number;
  carriedGold: number;
}

export interface UnitEntity {
  uid: number;
  defId: string;
  team: TeamId;
  branch: LaneBranch;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: 1 | -1;
  hp: number;
  maxHp: number;
  state: UnitAnimState;
  stateTime: number;
  animFrame: number;
  strikeTriggered: boolean;
  attackCooldownTimer: number;
  hitFlashTimer: number;
  passiveTimer: number;
  status: UnitStatusEffects;
  worker?: WorkerBehavior;
  isClone: boolean;
  isSummon: boolean;
  alive: boolean;
  deathTimer: number;
}

export interface BaseState {
  team: TeamId;
  faction: FactionId;
  x: number;
  hp: number;
  maxHp: number;
  hasTurret: boolean;
  turretCooldown: number;
  turretRateMult: number;
  hitFlashTimer: number;
}

export interface GoldMineState {
  id: number;
  x: number;
  branch: LaneBranch;
  ownerHint: TeamId | 'contested';
  yieldMultiplier: number;
  remainingGold: number; // Infinite (-1) or large reserve
  sparkleTimer: number;
}

export interface ProjectileEntity {
  uid: number;
  projectileId: string;
  team: TeamId;
  branch: LaneBranch;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  damage: number;
  damageType: DamageType;
  splashRadius: number;
  knockbackForce: number;
  structureMultiplier: number;
  pierceLeft: number;
  hitUids: number[];
  appliesPoison: boolean;
  appliesSlow?: boolean;
  rotation: number;
  age: number;
  maxAge: number;
  alive: boolean;
}

export interface ZoneEffectEntity {
  uid: number;
  spellId: string;
  kind: 'buff_aura' | 'heal' | 'debuff_zone';
  team: TeamId;
  x: number;
  radius: number;
  remaining: number;
  duration: number;
  power: number;
  tickTimer: number;
}

export interface RollingBoulderEntity {
  uid: number;
  spellId: string;
  team: TeamId;
  branch: LaneBranch;
  x: number;
  vx: number;
  radius: number;
  damage: number;
  knockbackForce: number;
  remainingDist: number;
  hitUids: number[];
  rotation: number;
  alive: boolean;
}

export interface PendingSpellStrike {
  uid: number;
  spellId: string;
  team: TeamId;
  x: number;
  radius: number;
  delayRemaining: number;
  totalDelay: number;
  waveCount: number;
  wavesRemaining: number;
  waveInterval: number;
}

export interface TeamState {
  team: TeamId;
  faction: FactionId;
  gold: number;
  mana: number;
  maxMana: number;
  manaRegenMult: number;
  miningSpeedMult: number;
  carryCapBonus: number;
  unitStatMult: number;
  unlockedTechs: string[];
  unitCooldowns: Record<string, number>;
  spellCooldowns: Record<string, number>;
  base: BaseState;
}

export interface MatchTeamStats {
  unitsTrained: number;
  unitsLost: number;
  enemiesSlain: number;
  goldEarned: number;
  spellsCast: number;
  techsUnlocked: number;
}

export type SimEventType =
  | 'damage'
  | 'heal'
  | 'gold'
  | 'hitstop'
  | 'shake'
  | 'dust'
  | 'spell_cast'
  | 'spell_impact'
  | 'unit_die'
  | 'base_hit'
  | 'tech_unlock'
  | 'projectile_spawn'
  | 'tower_built'
  | 'tower_destroyed'
  | 'fork_toggled'
  | 'sfx';

export interface SimEvent {
  type: SimEventType;
  x: number;
  y: number;
  value?: number;
  team?: TeamId;
  color?: string;
  label?: string;
  sfx?: string;
  intensity?: number;
  spellId?: string;
}

export type SimCommand =
  | { type: 'train_unit'; team: TeamId; unitId: string }
  | { type: 'unlock_tech'; team: TeamId; techId: string }
  | { type: 'cast_spell'; team: TeamId; spellId: string; targetX: number }
  | { type: 'toggle_fork'; team: TeamId; splitId: number }
  | { type: 'build_tower'; team: TeamId; padId: number; towerDefId: string }
  | { type: 'debug_spawn'; team: TeamId; unitId: string; x?: number }
  | { type: 'debug_resources'; team: TeamId; gold?: number; mana?: number }
  | { type: 'debug_unlock_all'; team: TeamId };

export interface SimState {
  tick: number;
  elapsed: number;
  seed: number;
  config: MatchConfig;
  laneWidth: number;
  splits: SplitSegmentState[];
  towerPads: TowerPadState[];
  winner: TeamId | null;
  teams: [TeamState, TeamState];
  units: UnitEntity[];
  mines: GoldMineState[];
  projectiles: ProjectileEntity[];
  zones: ZoneEffectEntity[];
  boulders: RollingBoulderEntity[];
  pendingStrikes: PendingSpellStrike[];
  events: SimEvent[];
  nextUid: number;
  stats: [MatchTeamStats, MatchTeamStats];
  corpses: { x: number; timer: number }[];
}

export interface DebugOptions {
  open: boolean;
  showHitboxes: boolean;
  showAtlasBounds: boolean;
  showGroundPlane: boolean;
  simSpeed: number; // 0.25 | 0.5 | 1 | 2 | 4
  aiDisabled: boolean;
}
