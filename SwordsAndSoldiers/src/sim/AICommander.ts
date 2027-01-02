import type {
  Difficulty,
  FactionId,
  SpellDefinition,
  TeamId,
  UnitEntity,
} from '../core/types';
import {
  FACTIONS,
  getFactionSpells,
  getFactionTowers,
  getUnitDef,
  TECH_BY_ID,
} from '../data/factions';
import type { Simulation } from './Simulation';
import { isTechUnlocked } from './TechSystem';

interface DifficultyProfile {
  cadenceSec: number;
  baseWorkers: number;
  centerMineBonusWorkers: number;
  siegeMinElapsed: number;
  boulderMinElapsed: number;
  spellCastChance: number;
  counterWeight: number;
  saveForHighTierChance: number;
}

const PROFILES: Record<Difficulty, DifficultyProfile> = {
  easy: {
    cadenceSec: 1.55,
    baseWorkers: 3,
    centerMineBonusWorkers: 0,
    siegeMinElapsed: 95,
    boulderMinElapsed: 120,
    spellCastChance: 0.5,
    counterWeight: 0.35,
    saveForHighTierChance: 0.0,
  },
  normal: {
    cadenceSec: 0.9,
    baseWorkers: 4,
    centerMineBonusWorkers: 1,
    siegeMinElapsed: 40,
    boulderMinElapsed: 55,
    spellCastChance: 0.85,
    counterWeight: 0.8,
    saveForHighTierChance: 0.2,
  },
  hard: {
    cadenceSec: 0.48,
    baseWorkers: 5,
    centerMineBonusWorkers: 1,
    siegeMinElapsed: 0,
    boulderMinElapsed: 0,
    spellCastChance: 1.0,
    counterWeight: 1.3,
    saveForHighTierChance: 0.35,
  },
};

const FACTION_TECH_ROADMAP: Record<FactionId, readonly string[]> = {
  vikings: [
    'vik_eco_pickaxe',
    'vik_tech_ranged',
    'vik_tech_shield',
    'vik_spell_rage',
    'vik_base_turret',
    'vik_eco_cart',
    'vik_spell_frost',
    'vik_mana_shrine',
    'vik_tech_valkyrie',
    'vik_spell_lightning',
    'vik_tech_catapult',
    'vik_tech_veterans',
    'vik_spell_boulder',
    'vik_base_fortify',
  ],
  aztecs: [
    'azt_eco_pickaxe',
    'azt_tech_ranged',
    'azt_tech_necro',
    'azt_spell_poison',
    'azt_base_turret',
    'azt_eco_cart',
    'azt_spell_sacrifice',
    'azt_mana_shrine',
    'azt_tech_giant',
    'azt_spell_skeletons',
    'azt_tech_siege',
    'azt_tech_veterans',
    'azt_spell_boulder',
    'azt_base_fortify',
  ],
  chinese: [
    'chi_eco_pickaxe',
    'chi_tech_ranged',
    'chi_tech_ninja',
    'chi_spell_slow',
    'chi_base_turret',
    'chi_eco_cart',
    'chi_spell_clone',
    'chi_mana_shrine',
    'chi_tech_sage',
    'chi_spell_fireworks',
    'chi_tech_cannon',
    'chi_tech_veterans',
    'chi_spell_dragon',
    'chi_base_fortify',
  ],
};

function getTurretTechId(faction: FactionId): string {
  switch (faction) {
    case 'vikings':
      return 'vik_base_turret';
    case 'aztecs':
      return 'azt_base_turret';
    case 'chinese':
      return 'chi_base_turret';
  }
}

interface ClusterPick {
  x: number;
  score: number;
  count: number;
}

function findBestCluster(
  units: readonly UnitEntity[],
  radius: number,
  weightFn: (u: UnitEntity) => number
): ClusterPick | null {
  let best: ClusterPick | null = null;
  for (const anchor of units) {
    let score = 0;
    let count = 0;
    let weightedSumX = 0;
    for (const u of units) {
      if (Math.abs(u.x - anchor.x) <= radius) {
        const w = weightFn(u);
        if (w > 0) {
          score += w;
          count += 1;
          weightedSumX += u.x * w;
        }
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = {
        x: weightedSumX / score,
        score,
        count,
      };
    }
  }
  return best;
}

export class AICommander {
  private readonly difficulty: Difficulty;
  private readonly profile: DifficultyProfile;
  private decisionTimer: number;

  constructor(difficulty: Difficulty = 'normal') {
    this.difficulty = difficulty;
    this.profile = PROFILES[difficulty];
    // Slight initial offset so tick 1 immediately evaluates worker opening
    this.decisionTimer = 0.25;
  }

  step(sim: Simulation, team: TeamId, dt: number): void {
    const state = sim.state;
    if (state.winner !== null) {
      return;
    }

    this.decisionTimer -= dt;
    if (this.decisionTimer > 0) {
      return;
    }

    this.decisionTimer =
      this.profile.cadenceSec * sim.rng.range(0.85, 1.15);

    const teamState = state.teams[team];
    const factionDef = FACTIONS[teamState.faction];

    const myWorkers: UnitEntity[] = [];
    const myCombat: UnitEntity[] = [];
    const enemyCombat: UnitEntity[] = [];

    for (const u of state.units) {
      if (!u.alive) continue;
      if (u.team === team) {
        if (u.worker !== undefined) {
          myWorkers.push(u);
        } else {
          myCombat.push(u);
        }
      } else if (u.worker === undefined) {
        enemyCombat.push(u);
      }
    }

    let baseUnderThreat = false;
    for (const e of enemyCombat) {
      if (Math.abs(e.x - teamState.base.x) <= 720) {
        baseUnderThreat = true;
        break;
      }
    }

    // 1. Evaluate clutch spells (uses mana, independent of gold decisions)
    this.tryCastBestSpell(sim, team, myCombat, enemyCombat);

    // 1b. Occasionally toggle split fork signposts & build faction towers on open pads
    if (state.splits.length > 0 && sim.rng.chance(0.06)) {
      const seg = state.splits[sim.rng.int(0, state.splits.length - 1)];
      sim.enqueueCommand({ type: 'toggle_fork', team, splitId: seg.id });
    }
    if (
      state.towerPads.length > 0 &&
      state.elapsed >= 22 &&
      teamState.gold >= 165 &&
      sim.rng.chance(this.difficulty === 'easy' ? 0.14 : this.difficulty === 'hard' ? 0.32 : 0.22)
    ) {
      const factionTowers = getFactionTowers(teamState.faction);
      const chosenTower = factionTowers[sim.rng.int(0, factionTowers.length - 1)];
      if (chosenTower && teamState.gold >= chosenTower.cost + 20) {
        const myBaseX = teamState.base.x;
        const emptyPads = state.towerPads
          .filter((p) => p.owner === null)
          .sort((a, b) => Math.abs(a.x - myBaseX) - Math.abs(b.x - myBaseX));
        for (const pad of emptyPads) {
          if (sim.canBuildTower(team, pad.id, chosenTower.id).ok) {
            sim.enqueueCommand({
              type: 'build_tower',
              team,
              padId: pad.id,
              towerDefId: chosenTower.id,
            });
            return;
          }
        }
      }
    }

    // 2. Worker economy ramp
    const targetWorkers =
      this.profile.baseWorkers +
      (state.config.hasCenterMine ? this.profile.centerMineBonusWorkers : 0);

    if (
      myWorkers.length < targetWorkers &&
      (!baseUnderThreat || myCombat.length >= 2)
    ) {
      const shouldTrainWorker =
        myWorkers.length < 2 ||
        (myWorkers.length < 4 && myCombat.length >= 1 && !baseUnderThreat) ||
        (myCombat.length >= 2 && !baseUnderThreat);
      if (
        shouldTrainWorker &&
        sim.canTrainUnit(team, factionDef.workerUnitId).ok
      ) {
        sim.enqueueCommand({
          type: 'train_unit',
          team,
          unitId: factionDef.workerUnitId,
        });
        return;
      }
    }

    // 3. Tech progression (defensive turret first if under threat)
    if (baseUnderThreat) {
      const turretTech = getTurretTechId(teamState.faction);
      if (
        !isTechUnlocked(teamState, turretTech) &&
        sim.canUnlockTech(team, turretTech).ok &&
        myCombat.length >= 2
      ) {
        sim.enqueueCommand({
          type: 'unlock_tech',
          team,
          techId: turretTech,
        });
        return;
      }
    }

    if (!baseUnderThreat || myCombat.length >= 3) {
      const nextTech = this.pickNextTech(sim, team, myWorkers.length, myCombat.length);
      if (nextTech) {
        sim.enqueueCommand({
          type: 'unlock_tech',
          team,
          techId: nextTech,
        });
        return;
      }
    }

    // 4. Train army with role balance & counter-composition awareness
    this.tryTrainCombatUnit(sim, team, myCombat, enemyCombat, baseUnderThreat);
  }

  private tryCastBestSpell(
    sim: Simulation,
    team: TeamId,
    myCombat: readonly UnitEntity[],
    enemyCombat: readonly UnitEntity[]
  ): void {
    const state = sim.state;
    const teamState = state.teams[team];
    if (teamState.mana < 15) {
      return;
    }
    if (
      this.profile.spellCastChance < 1.0 &&
      !sim.rng.chance(this.profile.spellCastChance)
    ) {
      return;
    }

    const spells = getFactionSpells(teamState.faction);
    let chosenSpell: SpellDefinition | null = null;
    let chosenX = sim.getFrontlineX();
    let bestPriority = 0;

    const enemyTeam: TeamId = team === 0 ? 1 : 0;
    const enemyBaseX = state.teams[enemyTeam].base.x;

    for (const spell of spells) {
      if (!sim.canCastSpell(team, spell.id).ok) {
        continue;
      }

      if (
        spell.kind === 'boulder' &&
        state.elapsed < this.profile.boulderMinElapsed
      ) {
        continue;
      }

      let priority = 0;
      let targetX = sim.getFrontlineX();

      switch (spell.kind) {
        case 'heal': {
          const cluster = findBestCluster(myCombat, spell.radius, (u) => {
            const missing = u.maxHp - u.hp;
            if (missing < 20) return 0;
            return missing * (u.hp < u.maxHp * 0.55 ? 1.4 : 1.0);
          });
          const threshold = this.difficulty === 'hard' ? 85 : 120;
          if (cluster && cluster.score >= threshold) {
            priority = 75 + Math.min(45, cluster.score / 8);
            targetX = cluster.x;
          }
          break;
        }

        case 'buff_aura': {
          const engaged = myCombat.filter((u) => {
            if (Math.abs(u.x - enemyBaseX) <= 220) return true;
            return enemyCombat.some((e) => Math.abs(e.x - u.x) <= 220);
          });
          const cluster = findBestCluster(engaged, spell.radius, (u) =>
            getUnitDef(u.defId).cost
          );
          if (cluster && cluster.count >= 2) {
            priority = 68 + cluster.count * 10;
            targetX = cluster.x;
          }
          break;
        }

        case 'debuff_zone': {
          const cluster = findBestCluster(enemyCombat, spell.radius, (e) => {
            const def = getUnitDef(e.defId);
            return def.cost * (def.role === 'melee' || def.role === 'tank' ? 1.25 : 1.0);
          });
          if (cluster && cluster.count >= 2) {
            priority = 66 + cluster.count * 11;
            targetX = cluster.x;
          }
          break;
        }

        case 'strike': {
          const cluster = findBestCluster(enemyCombat, spell.radius, (e) => {
            const def = getUnitDef(e.defId);
            const roleBonus =
              def.role === 'siege'
                ? 1.7
                : def.role === 'ranged' || def.role === 'support'
                  ? 1.45
                  : 1.0;
            return def.cost * roleBonus;
          });
          const minScore = this.difficulty === 'hard' ? 160 : 210;
          if (cluster && cluster.score >= minScore) {
            priority = 84 + Math.min(40, cluster.score / 12);
            targetX = cluster.x;
          }
          break;
        }

        case 'summon': {
          if (enemyCombat.length >= 1 || myCombat.length >= 2) {
            const frontX = sim.getFrontlineX();
            priority = 72;
            targetX = frontX;
          }
          break;
        }

        case 'sacrifice': {
          if (myCombat.length >= 3 && teamState.gold < 175) {
            let woundedCheap: UnitEntity | null = null;
            for (const u of myCombat) {
              const def = getUnitDef(u.defId);
              if (def.cost <= 70 && u.hp < u.maxHp * 0.48) {
                if (!woundedCheap || u.hp < woundedCheap.hp) {
                  woundedCheap = u;
                }
              }
            }
            if (woundedCheap) {
              priority = 78;
              targetX = woundedCheap.x;
            }
          }
          break;
        }

        case 'clone': {
          const highValue = myCombat.filter(
            (u) => !u.isClone && getUnitDef(u.defId).cost >= 105
          );
          const cluster = findBestCluster(highValue, spell.radius, (u) =>
            getUnitDef(u.defId).cost
          );
          if (cluster && cluster.score >= 130) {
            priority = 80 + Math.min(25, cluster.score / 15);
            targetX = cluster.x;
          }
          break;
        }

        case 'boulder': {
          if (enemyCombat.length >= 3) {
            const dir = team === 0 ? 1 : -1;
            // Pick an enemy with the most enemies lined up ahead of it
            let bestStart = 0;
            let bestCount = 0;
            for (const e of enemyCombat) {
              let hits = 0;
              for (const other of enemyCombat) {
                const ahead = (other.x - e.x) * dir;
                if (ahead >= -40 && ahead <= 900) {
                  hits += 1;
                }
              }
              if (hits > bestCount) {
                bestCount = hits;
                bestStart = e.x;
              }
            }
            if (bestCount >= 3) {
              priority = 95 + bestCount * 8;
              targetX = bestStart;
            }
          }
          break;
        }
      }

      if (priority > bestPriority) {
        bestPriority = priority;
        chosenSpell = spell;
        chosenX = targetX;
      }
    }

    if (chosenSpell) {
      sim.enqueueCommand({
        type: 'cast_spell',
        team,
        spellId: chosenSpell.id,
        targetX: chosenX,
      });
    }
  }

  private pickNextTech(
    sim: Simulation,
    team: TeamId,
    workerCount: number,
    combatCount: number
  ): string | null {
    const state = sim.state;
    const teamState = state.teams[team];
    const roadmap = FACTION_TECH_ROADMAP[teamState.faction];

    for (const techId of roadmap) {
      if (isTechUnlocked(teamState, techId)) {
        continue;
      }

      const tech = TECH_BY_ID[techId];
      if (!tech) continue;

      // Easy delays siege & tier-3 spells
      if (
        this.difficulty === 'easy' &&
        tech.tier === 3 &&
        state.elapsed < this.profile.siegeMinElapsed
      ) {
        continue;
      }

      // Wait until at least 2 workers before investing in economy upgrades
      if (tech.track === 'economy' && workerCount < 2) {
        continue;
      }

      // Skip if prerequisite not unlocked yet
      if (tech.requires && !isTechUnlocked(teamState, tech.requires)) {
        continue;
      }

      if (sim.canUnlockTech(team, techId).ok) {
        // Ensure we keep enough defense presence before spending big on tech
        const safeToSpend =
          combatCount >= 2 ||
          tech.cost <= 95 ||
          teamState.gold >= tech.cost + 65;
        if (safeToSpend) {
          return techId;
        }
      }

      // Only look ahead 2 locked nodes so roadmap order stays cohesive
      if (this.difficulty !== 'hard') {
        break;
      }
    }

    return null;
  }

  private tryTrainCombatUnit(
    sim: Simulation,
    team: TeamId,
    myCombat: readonly UnitEntity[],
    enemyCombat: readonly UnitEntity[],
    baseUnderThreat: boolean
  ): void {
    const state = sim.state;
    const teamState = state.teams[team];
    const factionDef = FACTIONS[teamState.faction];

    // Count army role distributions
    let myMelee = 0;
    let myRanged = 0;
    let myTank = 0;
    let mySupport = 0;
    let mySiege = 0;

    for (const u of myCombat) {
      switch (getUnitDef(u.defId).role) {
        case 'melee':
          myMelee += 1;
          break;
        case 'ranged':
          myRanged += 1;
          break;
        case 'tank':
          myTank += 1;
          break;
        case 'support':
          mySupport += 1;
          break;
        case 'siege':
          mySiege += 1;
          break;
      }
    }

    let enemyMelee = 0;
    let enemyRanged = 0;
    let enemyTank = 0;
    let enemySiege = 0;

    for (const e of enemyCombat) {
      switch (getUnitDef(e.defId).role) {
        case 'melee':
          enemyMelee += 1;
          break;
        case 'ranged':
          enemyRanged += 1;
          break;
        case 'tank':
          enemyTank += 1;
          break;
        case 'siege':
          enemySiege += 1;
          break;
      }
    }

    const frontlineCount = myMelee + myTank;
    const cw = this.profile.counterWeight;

    // Optionally save gold briefly for a strong unlocked unit when frontline is holding
    if (
      !baseUnderThreat &&
      frontlineCount >= 3 &&
      this.profile.saveForHighTierChance > 0 &&
      sim.rng.chance(this.profile.saveForHighTierChance)
    ) {
      for (const uid of factionDef.unitIds) {
        if (uid === factionDef.workerUnitId) continue;
        const def = getUnitDef(uid);
        if (def.role !== 'siege' && def.role !== 'tank') continue;
        if (def.role === 'siege' && (mySiege >= 2 || state.elapsed < this.profile.siegeMinElapsed)) {
          continue;
        }
        if (
          def.requiresTech &&
          !isTechUnlocked(teamState, def.requiresTech)
        ) {
          continue;
        }
        if (
          teamState.gold < def.cost &&
          teamState.gold >= def.cost * 0.65 &&
          (teamState.unitCooldowns[uid] ?? 0) <= 0
        ) {
          return; // Save briefly for high-impact tank/siege unit
        }
      }
    }

    let bestUnitId: string | null = null;
    let bestScore = -Infinity;

    for (const uid of factionDef.unitIds) {
      if (uid === factionDef.workerUnitId) {
        continue;
      }
      if (!sim.canTrainUnit(team, uid).ok) {
        continue;
      }

      const def = getUnitDef(uid);
      if (def.role === 'siege' && state.elapsed < this.profile.siegeMinElapsed) {
        continue;
      }

      let score = 50;

      switch (def.role) {
        case 'melee':
          score = frontlineCount < 2 ? 95 : 58;
          if (baseUnderThreat && frontlineCount < 3) score += 28;
          if (enemyRanged + enemySiege > enemyMelee) score += 16 * cw;
          if (myMelee > 5) score -= 18;
          break;

        case 'tank':
          score = frontlineCount < 3 ? 90 : 72;
          if (baseUnderThreat) score += 22;
          if (enemyRanged + enemySiege >= 2) score += 22 * cw;
          if (myTank >= 3) score -= 24;
          break;

        case 'ranged':
          score = frontlineCount >= 1 ? 76 : 38;
          if (enemyMelee + enemyTank >= 2) score += 24 * cw;
          if (myRanged >= frontlineCount + 2) score -= 28;
          break;

        case 'support':
          score = myCombat.length >= 3 && mySupport < 2 ? 82 : 34;
          if (mySupport >= 3) score -= 45;
          if (enemyTank >= 2) score += 14 * cw;
          break;

        case 'siege':
          score = frontlineCount >= 2 && mySiege < 2 ? 92 : 35;
          if (baseUnderThreat && frontlineCount < 3) score -= 40;
          if (mySiege >= 2) score -= 40;
          if (state.elapsed > 75 && mySiege === 0) score += 20;
          break;
      }

      score *= sim.rng.range(0.88, 1.12);

      if (score > bestScore) {
        bestScore = score;
        bestUnitId = uid;
      }
    }

    if (bestUnitId) {
      sim.enqueueCommand({
        type: 'train_unit',
        team,
        unitId: bestUnitId,
      });
    }
  }
}
