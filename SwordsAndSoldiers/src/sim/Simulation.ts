import {
  BASE_MAX_HP,
  GROUND_Y,
  LEFT_BASE_X,
  MAX_MANA,
  MAX_UNITS_PER_TEAM,
  MAX_WORKERS_PER_TEAM,
  SIM_DT,
  STARTING_GOLD,
  STARTING_MANA,
} from '../core/constants';
import { SeededRng } from '../core/rng';
import type {
  FactionId,
  MatchConfig,
  MatchTeamStats,
  SimCommand,
  SimEvent,
  SimState,
  TeamId,
  TeamState,
} from '../core/types';
import { FACTIONS, getUnitDef, UNITS_BY_ID } from '../data/factions';
import { buildMapGeometry } from '../data/maps';
import { AICommander } from './AICommander';
import {
  applyDamageToBase,
  applyDamageToUnit,
  spawnUnit,
  stepCombat,
} from './CombatSystem';
import { stepEconomy } from './EconomySystem';
import { stepProjectiles } from './ProjectileSystem';
import {
  canCastSpell as canCastSpellSystem,
  castSpell,
  stepSpells,
} from './SpellSystem';
import {
  applyTechUnlock,
  canUnlockTech as canUnlockTechSystem,
  isUnitUnlocked,
} from './TechSystem';
import {
  applyDamageToTower,
  buildTower,
  canBuildTower as canBuildTowerSystem,
  stepTowers,
} from './TowerSystem';

export { spawnUnit };

function createEmptyStats(): MatchTeamStats {
  return {
    unitsTrained: 0,
    unitsLost: 0,
    enemiesSlain: 0,
    goldEarned: 0,
    spellsCast: 0,
    techsUnlocked: 0,
  };
}

function createTeamState(
  team: TeamId,
  faction: FactionId,
  gold: number,
  baseMaxHp: number,
  baseX: number
): TeamState {
  const safeMaxHp = Math.max(250, Math.round(baseMaxHp));
  return {
    team,
    faction,
    gold,
    mana: STARTING_MANA,
    maxMana: MAX_MANA,
    manaRegenMult: 1.0,
    miningSpeedMult: 1.0,
    carryCapBonus: 0,
    unitStatMult: 1.0,
    unlockedTechs: [],
    unitCooldowns: {},
    spellCooldowns: {},
    base: {
      team,
      faction,
      x: baseX,
      hp: safeMaxHp,
      maxHp: safeMaxHp,
      hasTurret: false,
      turretCooldown: 0,
      turretRateMult: 1.0,
      hitFlashTimer: 0,
    },
  };
}

function fnv1aUpdateInt(hash: number, value: number): number {
  let h = hash;
  const v = value | 0;
  h ^= v & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 8) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 16) & 0xff;
  h = Math.imul(h, 0x01000193);
  h ^= (v >>> 24) & 0xff;
  h = Math.imul(h, 0x01000193);
  return h;
}

function fnv1aUpdateString(hash: number, text: string): number {
  let h = hash;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h;
}

export class Simulation {
  readonly state: SimState;
  readonly rng: SeededRng;

  private commandQueue: SimCommand[] = [];
  private aiTeam1: AICommander;
  private aiTeam0: AICommander | null;

  constructor(config: MatchConfig) {
    this.rng = new SeededRng(config.seed);

    const layout = config.mapLayout ?? 'kingsroad';
    const size = config.mapSize ?? 'medium';
    const mapGeo = buildMapGeometry(layout, size, config.hasCenterMine);

    const team0 = createTeamState(
      0,
      config.playerFaction,
      STARTING_GOLD,
      BASE_MAX_HP,
      LEFT_BASE_X
    );
    const team1 = createTeamState(
      1,
      config.enemyFaction,
      STARTING_GOLD + (config.enemyGoldBonus ?? 0),
      BASE_MAX_HP + (config.enemyBaseHpBonus ?? 0),
      mapGeo.rightBaseX
    );

    this.state = {
      tick: 0,
      elapsed: 0,
      seed: config.seed,
      config,
      laneWidth: mapGeo.laneWidth,
      splits: mapGeo.splits,
      towerPads: mapGeo.towerPads,
      winner: null,
      teams: [team0, team1],
      units: [],
      mines: mapGeo.mines,
      projectiles: [],
      zones: [],
      boulders: [],
      pendingStrikes: [],
      events: [],
      nextUid: 1,
      stats: [createEmptyStats(), createEmptyStats()],
      corpses: [],
    };

    if (config.enemyPreUnlockedTechs && config.enemyPreUnlockedTechs.length > 0) {
      for (const techId of config.enemyPreUnlockedTechs) {
        applyTechUnlock(this.state, 1, techId, true);
      }
      // Clear pre-match setup events so match starts silently
      this.state.events.length = 0;
    }

    // Spawn 1 starting worker per team
    spawnUnit(this.state, 0, FACTIONS[config.playerFaction].workerUnitId);
    spawnUnit(this.state, 1, FACTIONS[config.enemyFaction].workerUnitId);

    this.aiTeam1 = new AICommander(config.difficulty);
    this.aiTeam0 = config.playerIsAI
      ? new AICommander(config.difficulty)
      : null;
  }

  enqueueCommand(cmd: SimCommand): void {
    this.commandQueue.push(cmd);
  }

  canTrainUnit(team: TeamId, unitId: string): { ok: boolean; reason?: string } {
    const def = UNITS_BY_ID[unitId];
    if (!def) {
      return { ok: false, reason: 'Unknown unit' };
    }
    if (def.isSummonOnly) {
      return { ok: false, reason: 'Summon only' };
    }

    const teamState = this.state.teams[team];
    if (def.faction !== teamState.faction) {
      return { ok: false, reason: 'Wrong faction' };
    }
    if (!isUnitUnlocked(teamState, def)) {
      return { ok: false, reason: 'Unit locked' };
    }
    if ((teamState.unitCooldowns[unitId] ?? 0) > 0) {
      return { ok: false, reason: 'Training cooldown' };
    }
    if (teamState.gold < def.cost) {
      return { ok: false, reason: 'Insufficient gold' };
    }

    let livingCount = 0;
    let workerCount = 0;
    for (const u of this.state.units) {
      if (u.alive && u.team === team) {
        livingCount += 1;
        if (u.worker !== undefined) {
          workerCount += 1;
        }
      }
    }

    if (livingCount >= MAX_UNITS_PER_TEAM) {
      return { ok: false, reason: 'Population cap reached' };
    }
    if (def.role === 'worker' && workerCount >= MAX_WORKERS_PER_TEAM) {
      return { ok: false, reason: 'Max workers reached' };
    }

    return { ok: true };
  }

  canUnlockTech(team: TeamId, techId: string): { ok: boolean; reason?: string } {
    return canUnlockTechSystem(this.state, team, techId);
  }

  canCastSpell(team: TeamId, spellId: string): { ok: boolean; reason?: string } {
    return canCastSpellSystem(this.state, team, spellId);
  }

  canBuildTower(
    team: TeamId,
    padId: number,
    towerDefId: string
  ): { ok: boolean; reason?: string } {
    return canBuildTowerSystem(this.state, team, padId, towerDefId);
  }

  private processCommands(): void {
    if (this.commandQueue.length === 0) {
      return;
    }

    const pending = this.commandQueue;
    this.commandQueue = [];

    for (const cmd of pending) {
      switch (cmd.type) {
        case 'train_unit': {
          if (this.canTrainUnit(cmd.team, cmd.unitId).ok) {
            const def = getUnitDef(cmd.unitId);
            const spawned = spawnUnit(this.state, cmd.team, cmd.unitId);
            if (spawned) {
              const teamState = this.state.teams[cmd.team];
              teamState.gold -= def.cost;
              teamState.unitCooldowns[cmd.unitId] = def.trainTime;
              this.state.stats[cmd.team].unitsTrained += 1;
              this.state.events.push({
                type: 'sfx',
                x: spawned.x,
                y: GROUND_Y - 40,
                team: cmd.team,
                sfx: 'train',
              });
            }
          }
          break;
        }

        case 'unlock_tech': {
          applyTechUnlock(this.state, cmd.team, cmd.techId, false);
          break;
        }

        case 'cast_spell': {
          castSpell(this.state, this.rng, cmd.team, cmd.spellId, cmd.targetX);
          break;
        }

        case 'toggle_fork': {
          const seg = this.state.splits.find((s) => s.id === cmd.splitId);
          if (seg) {
            if (cmd.team === 0) {
              seg.leftChoice = seg.leftChoice === 'upper' ? 'lower' : 'upper';
            } else {
              seg.rightChoice = seg.rightChoice === 'upper' ? 'lower' : 'upper';
            }
            const signX = cmd.team === 0 ? seg.startX : seg.endX;
            this.state.events.push({
              type: 'fork_toggled',
              x: signX,
              y: GROUND_Y - 56,
              team: cmd.team,
              label: cmd.team === 0 ? seg.leftChoice : seg.rightChoice,
              sfx: 'click',
            });
          }
          break;
        }

        case 'build_tower': {
          buildTower(this.state, cmd.team, cmd.padId, cmd.towerDefId);
          break;
        }

        case 'debug_spawn': {
          spawnUnit(this.state, cmd.team, cmd.unitId, cmd.x);
          break;
        }

        case 'debug_resources': {
          const teamState = this.state.teams[cmd.team];
          if (cmd.gold !== undefined) {
            teamState.gold = Math.max(0, teamState.gold + cmd.gold);
          }
          if (cmd.mana !== undefined) {
            teamState.mana = Math.max(
              0,
              Math.min(teamState.maxMana, teamState.mana + cmd.mana)
            );
          }
          break;
        }

        case 'debug_unlock_all': {
          const faction = this.state.teams[cmd.team].faction;
          for (const techId of FACTIONS[faction].techIds) {
            applyTechUnlock(this.state, cmd.team, techId, true);
          }
          break;
        }
      }
    }
  }

  step(dt: number = SIM_DT, aiDisabled = false): void {
    if (this.state.winner !== null) {
      return;
    }

    this.state.tick += 1;
    this.state.elapsed += dt;

    if (!aiDisabled) {
      this.aiTeam1.step(this, 1, dt);
      if (this.aiTeam0) {
        this.aiTeam0.step(this, 0, dt);
      }
    }

    this.processCommands();
    stepEconomy(this.state, dt);
    stepSpells(this.state, this.rng, dt);
    stepCombat(this.state, this.rng, dt);
    stepTowers(this.state, dt);
    stepProjectiles(
      this.state,
      dt,
      (target, rawDamage, damageType, kbDir, kbForce, attackerTeam) =>
        applyDamageToUnit(
          this.state,
          this.rng,
          target,
          rawDamage,
          damageType,
          kbDir,
          kbForce,
          attackerTeam
        ),
      (targetTeam, rawDamage, structureMultiplier) =>
        applyDamageToBase(
          this.state,
          targetTeam,
          rawDamage,
          structureMultiplier
        ),
      (pad, rawDamage, structureMultiplier, attackerTeam) =>
        applyDamageToTower(
          this.state,
          pad,
          rawDamage,
          structureMultiplier,
          attackerTeam
        )
    );
  }

  drainEvents(): SimEvent[] {
    if (this.state.events.length === 0) {
      return [];
    }
    const out = this.state.events.slice();
    this.state.events.length = 0;
    return out;
  }

  getFrontlineX(): number {
    let maxTeam0 = -Infinity;
    let minTeam1 = Infinity;

    for (const u of this.state.units) {
      if (!u.alive || u.worker !== undefined) {
        continue;
      }
      if (u.team === 0 && u.x > maxTeam0) {
        maxTeam0 = u.x;
      } else if (u.team === 1 && u.x < minTeam1) {
        minTeam1 = u.x;
      }
    }

    const has0 = maxTeam0 > -Infinity;
    const has1 = minTeam1 < Infinity;

    if (has0 && has1) {
      return Math.round((maxTeam0 + minTeam1) * 0.5);
    }
    if (has0) {
      return Math.round(maxTeam0);
    }
    if (has1) {
      return Math.round(minTeam1);
    }
    return Math.round(this.state.laneWidth * 0.5);
  }

  getStateHash(): string {
    let hash = 0x811c9dc5;
    hash = fnv1aUpdateInt(hash, this.state.tick);
    hash = fnv1aUpdateInt(hash, this.state.winner ?? -1);
    hash = fnv1aUpdateInt(hash, this.state.laneWidth);

    for (const seg of this.state.splits) {
      hash = fnv1aUpdateString(hash, seg.leftChoice);
      hash = fnv1aUpdateString(hash, seg.rightChoice);
    }
    for (const pad of this.state.towerPads) {
      hash = fnv1aUpdateInt(hash, pad.owner ?? -1);
      hash = fnv1aUpdateInt(hash, pad.hp);
      if (pad.towerDefId) {
        hash = fnv1aUpdateString(hash, pad.towerDefId);
      }
    }

    for (let t = 0; t < 2; t++) {
      const ts = this.state.teams[t as TeamId];
      hash = fnv1aUpdateInt(hash, Math.round(ts.gold * 100));
      hash = fnv1aUpdateInt(hash, Math.round(ts.mana * 100));
      hash = fnv1aUpdateInt(hash, ts.base.hp);
      hash = fnv1aUpdateInt(hash, ts.base.maxHp);
      hash = fnv1aUpdateInt(hash, ts.unlockedTechs.length);
    }

    const sortedUnits = this.state.units
      .slice()
      .sort((a, b) => a.uid - b.uid);
    hash = fnv1aUpdateInt(hash, sortedUnits.length);

    for (const u of sortedUnits) {
      hash = fnv1aUpdateInt(hash, u.uid);
      hash = fnv1aUpdateInt(hash, u.team);
      hash = fnv1aUpdateString(hash, u.defId);
      hash = fnv1aUpdateInt(hash, Math.round(u.x * 10));
      hash = fnv1aUpdateInt(hash, Math.round(u.y * 10));
      hash = fnv1aUpdateInt(hash, u.hp);
      hash = fnv1aUpdateString(hash, u.state);
      hash = fnv1aUpdateInt(hash, u.alive ? 1 : 0);
    }

    hash = fnv1aUpdateInt(hash, this.state.projectiles.length);
    hash = fnv1aUpdateInt(hash, this.state.zones.length);
    hash = fnv1aUpdateInt(hash, this.state.boulders.length);
    hash = fnv1aUpdateInt(hash, this.state.pendingStrikes.length);
    hash = fnv1aUpdateInt(hash, this.rng.getState());

    return (hash >>> 0).toString(16).padStart(8, '0');
  }
}
