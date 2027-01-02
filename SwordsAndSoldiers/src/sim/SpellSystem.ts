import {
  BASE_HIT_RADIUS,
  GROUND_Y,
  HEAVY_HITSTOP_FRAMES,
  LEFT_BASE_X,
  POISON_TICK_DPS,
  UNIT_DEATH_FADE_SEC,
} from '../core/constants';
import { PALETTE } from '../core/palette';
import type { SeededRng } from '../core/rng';
import type { SimState, TeamId, UnitEntity } from '../core/types';
import { getSpellDef, getUnitDef, SPELLS_BY_ID } from '../data/factions';
import { areBranchesCompatible, findSplitAtX } from '../data/maps';
import { applyDamageToBase, applyDamageToUnit, spawnUnit } from './CombatSystem';
import { isSpellUnlocked } from './TechSystem';
import { applyDamageToTower } from './TowerSystem';

const SACRIFICE_MANA_GAIN = 45;
const BOULDER_SPEED = 420;
const BOULDER_DISTANCE = 1100;
const BOULDER_KNOCKBACK = 250;

function hasLivingCombatAlly(state: SimState, team: TeamId): boolean {
  for (const u of state.units) {
    if (u.alive && u.team === team && u.worker === undefined) {
      return true;
    }
  }
  return false;
}

export function canCastSpell(
  state: SimState,
  team: TeamId,
  spellId: string
): { ok: boolean; reason?: string } {
  const spell = SPELLS_BY_ID[spellId];
  if (!spell) {
    return { ok: false, reason: 'Unknown spell' };
  }

  const teamState = state.teams[team];
  if (spell.faction !== teamState.faction) {
    return { ok: false, reason: 'Wrong faction' };
  }

  if (!isSpellUnlocked(teamState, spell)) {
    return { ok: false, reason: 'Spell locked' };
  }

  if ((teamState.spellCooldowns[spellId] ?? 0) > 0) {
    return { ok: false, reason: 'On cooldown' };
  }

  if (teamState.mana < spell.manaCost) {
    return { ok: false, reason: 'Insufficient mana' };
  }

  if (spell.kind === 'sacrifice' && !hasLivingCombatAlly(state, team)) {
    return { ok: false, reason: 'No ally to sacrifice' };
  }

  if (spell.kind === 'clone' && !hasLivingCombatAlly(state, team)) {
    return { ok: false, reason: 'No ally to clone' };
  }

  return { ok: true };
}

export function castSpell(
  state: SimState,
  _rng: SeededRng,
  team: TeamId,
  spellId: string,
  targetX: number
): boolean {
  const check = canCastSpell(state, team, spellId);
  if (!check.ok) {
    return false;
  }

  const spell = getSpellDef(spellId);
  const teamState = state.teams[team];
  const rightBaseX = state.teams[1].base.x;
  const clampedX = Math.max(
    LEFT_BASE_X + 30,
    Math.min(rightBaseX - 30, targetX)
  );

  teamState.mana -= spell.manaCost;
  teamState.spellCooldowns[spellId] = spell.cooldown;
  state.stats[team].spellsCast += 1;

  state.events.push({
    type: 'spell_cast',
    x: clampedX,
    y: GROUND_Y - 60,
    team,
    spellId,
    label: spell.name,
    sfx: 'spell_cast',
  });

  switch (spell.kind) {
    case 'heal': {
      const instantRatio =
        spellId === 'chi_heal' ? 0.25 : spellId === 'azt_heal' ? 0.6 : 0.55;
      const instantAmt = Math.round(spell.power * instantRatio);
      const hotTotal = Math.max(0, spell.power - instantAmt);
      let healedAny = false;

      for (const u of state.units) {
        if (!u.alive || u.team !== team) {
          continue;
        }
        if (Math.abs(u.x - clampedX) <= spell.radius) {
          if (spellId === 'azt_heal') {
            u.status.poisonTimer = 0;
            u.status.poisonDps = 0;
            u.status.slowTimer = 0;
          }
          if (u.hp < u.maxHp) {
            const actual = Math.min(u.maxHp - u.hp, instantAmt);
            u.hp += actual;
            healedAny = true;
            state.events.push({
              type: 'heal',
              x: u.x,
              y: GROUND_Y + u.y - 56,
              value: actual,
              team,
              color: PALETTE.jadeBright,
            });
          }
        }
      }

      if (healedAny) {
        state.events.push({
          type: 'sfx',
          x: clampedX,
          y: GROUND_Y - 40,
          team,
          sfx: 'heal',
        });
      }

      state.zones.push({
        uid: state.nextUid++,
        spellId,
        kind: 'heal',
        team,
        x: clampedX,
        radius: spell.radius,
        remaining: spell.duration,
        duration: spell.duration,
        power: hotTotal,
        tickTimer: 0.5,
      });

      state.events.push({
        type: 'spell_impact',
        x: clampedX,
        y: GROUND_Y - 24,
        team,
        spellId,
        color: PALETTE.jadeBright,
      });
      break;
    }

    case 'buff_aura': {
      for (const u of state.units) {
        if (!u.alive || u.team !== team) {
          continue;
        }
        if (Math.abs(u.x - clampedX) <= spell.radius) {
          u.status.rageTimer = Math.max(u.status.rageTimer, spell.duration);
        }
      }

      state.zones.push({
        uid: state.nextUid++,
        spellId,
        kind: 'buff_aura',
        team,
        x: clampedX,
        radius: spell.radius,
        remaining: spell.duration,
        duration: spell.duration,
        power: spell.power,
        tickTimer: 0.35,
      });

      state.events.push({
        type: 'spell_impact',
        x: clampedX,
        y: GROUND_Y - 30,
        team,
        spellId,
        color: PALETTE.amberForge,
        sfx: 'rage',
      });
      break;
    }

    case 'debuff_zone': {
      state.pendingStrikes.push({
        uid: state.nextUid++,
        spellId,
        team,
        x: clampedX,
        radius: spell.radius,
        delayRemaining: spell.telegraphSec,
        totalDelay: spell.telegraphSec,
        waveCount: 1,
        wavesRemaining: 1,
        waveInterval: 0,
      });
      break;
    }

    case 'strike': {
      const isBarrage = spellId === 'chi_fireworks';
      state.pendingStrikes.push({
        uid: state.nextUid++,
        spellId,
        team,
        x: clampedX,
        radius: spell.radius,
        delayRemaining: spell.telegraphSec,
        totalDelay: spell.telegraphSec,
        waveCount: isBarrage ? 4 : 1,
        wavesRemaining: isBarrage ? 4 : 1,
        waveInterval: isBarrage ? 0.28 : 0,
      });
      break;
    }

    case 'summon': {
      state.pendingStrikes.push({
        uid: state.nextUid++,
        spellId,
        team,
        x: clampedX,
        radius: spell.radius,
        delayRemaining: spell.telegraphSec,
        totalDelay: spell.telegraphSec,
        waveCount: 1,
        wavesRemaining: 1,
        waveInterval: 0,
      });
      break;
    }

    case 'sacrifice': {
      const nearCandidates: UnitEntity[] = [];
      const allCandidates: UnitEntity[] = [];
      for (const u of state.units) {
        if (!u.alive || u.team !== team || u.worker !== undefined) {
          continue;
        }
        allCandidates.push(u);
        if (Math.abs(u.x - clampedX) <= spell.radius) {
          nearCandidates.push(u);
        }
      }

      const pool = nearCandidates.length > 0 ? nearCandidates : allCandidates;
      if (pool.length > 0) {
        pool.sort((a, b) => a.hp - b.hp || a.uid - b.uid);
        const victim = pool[0];
        victim.hp = 0;
        victim.alive = false;
        victim.state = 'die';
        victim.stateTime = 0;
        victim.animFrame = 0;
        victim.deathTimer = UNIT_DEATH_FADE_SEC;
        state.stats[team].unitsLost += 1;

        teamState.gold += spell.power;
        state.stats[team].goldEarned += spell.power;
        teamState.mana = Math.min(
          teamState.maxMana,
          teamState.mana + SACRIFICE_MANA_GAIN
        );

        state.events.push({
          type: 'unit_die',
          x: victim.x,
          y: GROUND_Y - 32,
          team,
          label: victim.defId,
          color: PALETTE.crimsonBanner,
          sfx: 'sacrifice',
        });
        state.events.push({
          type: 'gold',
          x: victim.x,
          y: GROUND_Y - 64,
          value: spell.power,
          team,
          color: PALETTE.sunGold,
        });
        state.events.push({
          type: 'spell_impact',
          x: victim.x,
          y: GROUND_Y - 40,
          team,
          spellId,
          color: PALETTE.crimsonBanner,
        });
      }
      break;
    }

    case 'clone': {
      const inRadius: UnitEntity[] = [];
      const fallback: UnitEntity[] = [];
      for (const u of state.units) {
        if (!u.alive || u.team !== team || u.worker !== undefined || u.isClone) {
          continue;
        }
        fallback.push(u);
        if (Math.abs(u.x - clampedX) <= spell.radius) {
          inRadius.push(u);
        }
      }

      const pool = inRadius.length > 0 ? inRadius : fallback;
      // Prefer highest-value units closest to targetX
      pool.sort((a, b) => {
        const costDiff = getUnitDef(b.defId).cost - getUnitDef(a.defId).cost;
        if (costDiff !== 0) return costDiff;
        return Math.abs(a.x - clampedX) - Math.abs(b.x - clampedX);
      });

      const maxClones = Math.max(1, spell.power);
      const count = Math.min(maxClones, pool.length);
      for (let i = 0; i < count; i++) {
        const src = pool[i];
        const offset = i === 0 ? -24 : 24;
        spawnUnit(state, team, src.defId, src.x + offset, {
          isClone: true,
          hpScale: 0.55,
        });
      }

      state.events.push({
        type: 'spell_impact',
        x: clampedX,
        y: GROUND_Y - 42,
        team,
        spellId,
        color: PALETTE.frostIce,
        sfx: 'clone',
      });
      break;
    }

    case 'boulder': {
      const dir: 1 | -1 = team === 0 ? 1 : -1;
      const rightBaseX = state.teams[1].base.x;
      const startX = Math.max(
        LEFT_BASE_X + 24,
        Math.min(rightBaseX - 24, clampedX - dir * 140)
      );
      const startSeg = findSplitAtX(startX, state.splits);
      const boulderBranch = startSeg
        ? team === 0
          ? startSeg.leftChoice
          : startSeg.rightChoice
        : 'main';

      state.boulders.push({
        uid: state.nextUid++,
        spellId,
        team,
        branch: boulderBranch,
        x: startX,
        vx: dir * BOULDER_SPEED,
        radius: spell.radius,
        damage: spell.power,
        knockbackForce: BOULDER_KNOCKBACK,
        remainingDist: BOULDER_DISTANCE,
        hitUids: [],
        rotation: 0,
        alive: true,
      });

      state.events.push({
        type: 'shake',
        x: startX,
        y: GROUND_Y - 40,
        intensity: 7,
      });
      state.events.push({
        type: 'spell_impact',
        x: startX,
        y: GROUND_Y - 40,
        team,
        spellId,
        color:
          spellId === 'vik_boulder'
            ? PALETTE.frostIce
            : spellId === 'chi_dragon'
              ? PALETTE.amberForge
              : PALETTE.sunGold,
        sfx: 'boulder',
      });
      break;
    }
  }

  return true;
}

export function stepSpells(state: SimState, rng: SeededRng, dt: number): void {
  // 1. Telegraphed pending strikes, debuff zones, and summons
  for (const strike of state.pendingStrikes) {
    strike.delayRemaining -= dt;
    if (strike.delayRemaining > 0) {
      continue;
    }

    const spell = getSpellDef(strike.spellId);
    const enemyTeam: TeamId = strike.team === 0 ? 1 : 0;
    const enemyBase = state.teams[enemyTeam].base;

    if (spell.kind === 'strike') {
      if (strike.spellId === 'vik_lightning') {
        for (const u of state.units) {
          if (!u.alive || u.team === strike.team) {
            continue;
          }
          if (Math.abs(u.x - strike.x) <= strike.radius) {
            const kbDir: 1 | -1 = u.x >= strike.x ? 1 : -1;
            applyDamageToUnit(
              state,
              rng,
              u,
              spell.power,
              'magic',
              kbDir,
              165,
              strike.team
            );
            if (u.alive) {
              u.status.stunTimer = Math.max(u.status.stunTimer, 1.1);
            }
          }
        }

        if (Math.abs(enemyBase.x - strike.x) <= strike.radius + BASE_HIT_RADIUS) {
          applyDamageToBase(state, enemyTeam, spell.power, 0.5);
        }

        state.events.push({
          type: 'hitstop',
          x: strike.x,
          y: GROUND_Y - 80,
          intensity: HEAVY_HITSTOP_FRAMES,
        });
        state.events.push({
          type: 'shake',
          x: strike.x,
          y: GROUND_Y - 80,
          intensity: 10,
        });
        state.events.push({
          type: 'spell_impact',
          x: strike.x,
          y: GROUND_Y - 40,
          team: strike.team,
          spellId: strike.spellId,
          color: PALETTE.frostIce,
          sfx: 'lightning',
        });
      } else {
        // chi_fireworks: scattered rapid firework explosions
        const impactX = Math.max(
          LEFT_BASE_X + 20,
          Math.min(
            state.teams[1].base.x - 20,
            strike.x + rng.range(-strike.radius * 0.35, strike.radius * 0.35)
          )
        );
        const blastRadius = strike.radius * 0.72;

        for (const u of state.units) {
          if (!u.alive || u.team === strike.team) {
            continue;
          }
          if (Math.abs(u.x - impactX) <= blastRadius) {
            const kbDir: 1 | -1 = u.x >= impactX ? 1 : -1;
            applyDamageToUnit(
              state,
              rng,
              u,
              spell.power,
              'magic',
              kbDir,
              120,
              strike.team
            );
          }
        }

        if (Math.abs(enemyBase.x - impactX) <= blastRadius + BASE_HIT_RADIUS) {
          applyDamageToBase(state, enemyTeam, spell.power, 0.45);
        }

        state.events.push({
          type: 'shake',
          x: impactX,
          y: GROUND_Y - 45,
          intensity: 6,
        });
        state.events.push({
          type: 'spell_impact',
          x: impactX,
          y: GROUND_Y - 45,
          team: strike.team,
          spellId: strike.spellId,
          color: PALETTE.amberForge,
          sfx: 'explosion',
        });
      }
    } else if (spell.kind === 'debuff_zone') {
      state.zones.push({
        uid: state.nextUid++,
        spellId: strike.spellId,
        kind: 'debuff_zone',
        team: strike.team,
        x: strike.x,
        radius: spell.radius,
        remaining: spell.duration,
        duration: spell.duration,
        power: spell.power,
        tickTimer: 0.5,
      });

      for (const u of state.units) {
        if (!u.alive || u.team === strike.team) {
          continue;
        }
        if (Math.abs(u.x - strike.x) > spell.radius) {
          continue;
        }
        const kbDir: 1 | -1 = u.x >= strike.x ? 1 : -1;
        if (strike.spellId === 'vik_frost') {
          applyDamageToUnit(
            state,
            rng,
            u,
            spell.power,
            'magic',
            kbDir,
            60,
            strike.team
          );
          if (u.alive) {
            u.status.slowTimer = Math.max(u.status.slowTimer, spell.duration);
            u.status.brittleTimer = Math.max(
              u.status.brittleTimer,
              spell.duration
            );
          }
        } else if (strike.spellId === 'azt_poison') {
          u.status.poisonTimer = Math.max(u.status.poisonTimer, 2.5);
          u.status.poisonDps = Math.max(u.status.poisonDps, POISON_TICK_DPS);
          u.status.slowTimer = Math.max(u.status.slowTimer, 2.0);
        } else if (strike.spellId === 'chi_slow') {
          applyDamageToUnit(
            state,
            rng,
            u,
            spell.power,
            'magic',
            kbDir,
            35,
            strike.team
          );
          if (u.alive) {
            u.status.slowTimer = Math.max(u.status.slowTimer, spell.duration);
          }
        }
      }

      const color =
        strike.spellId === 'vik_frost'
          ? PALETTE.frostIce
          : strike.spellId === 'azt_poison'
            ? PALETTE.jadeBright
            : PALETTE.parchment;
      const sfx =
        strike.spellId === 'vik_frost'
          ? 'frost'
          : strike.spellId === 'azt_poison'
            ? 'poison'
            : 'splat';

      state.events.push({
        type: 'spell_impact',
        x: strike.x,
        y: GROUND_Y - 24,
        team: strike.team,
        spellId: strike.spellId,
        color,
        sfx,
      });
    } else if (spell.kind === 'summon') {
      const count = Math.max(1, spell.power);
      for (let i = 0; i < count; i++) {
        const offset = (i - (count - 1) / 2) * 32;
        spawnUnit(state, strike.team, 'aztec_skeleton', strike.x + offset, {
          isSummon: true,
        });
      }

      state.events.push({
        type: 'spell_impact',
        x: strike.x,
        y: GROUND_Y - 26,
        team: strike.team,
        spellId: strike.spellId,
        color: PALETTE.arcanePlum,
        sfx: 'summon',
      });
    }

    strike.wavesRemaining -= 1;
    if (strike.wavesRemaining > 0) {
      strike.delayRemaining = strike.waveInterval;
    }
  }

  state.pendingStrikes = state.pendingStrikes.filter(
    (s) => s.wavesRemaining > 0
  );

  // 2. Ground zone effects (heal, buff_aura, debuff_zone)
  for (const zone of state.zones) {
    zone.remaining -= dt;
    zone.tickTimer -= dt;

    if (zone.tickTimer <= 0) {
      const tickInterval = 0.5;
      zone.tickTimer += tickInterval;

      if (zone.kind === 'heal') {
        const healPerTick = Math.max(
          4,
          Math.round(zone.power * (tickInterval / Math.max(0.5, zone.duration)))
        );
        for (const u of state.units) {
          if (!u.alive || u.team !== zone.team) {
            continue;
          }
          if (Math.abs(u.x - zone.x) > zone.radius) {
            continue;
          }
          if (zone.spellId === 'azt_heal') {
            u.status.poisonTimer = 0;
            u.status.poisonDps = 0;
            u.status.slowTimer = 0;
          }
          if (u.hp < u.maxHp) {
            const actual = Math.min(u.maxHp - u.hp, healPerTick);
            u.hp += actual;
            state.events.push({
              type: 'heal',
              x: u.x,
              y: GROUND_Y + u.y - 54,
              value: actual,
              team: zone.team,
              color: PALETTE.jadeBright,
            });
          }
        }
      } else if (zone.kind === 'buff_aura') {
        for (const u of state.units) {
          if (!u.alive || u.team !== zone.team) {
            continue;
          }
          if (Math.abs(u.x - zone.x) <= zone.radius) {
            u.status.rageTimer = Math.max(
              u.status.rageTimer,
              Math.max(1.5, zone.remaining)
            );
          }
        }
      } else if (zone.kind === 'debuff_zone') {
        for (const u of state.units) {
          if (!u.alive || u.team === zone.team) {
            continue;
          }
          if (Math.abs(u.x - zone.x) > zone.radius) {
            continue;
          }
          if (zone.spellId === 'vik_frost') {
            u.status.slowTimer = Math.max(u.status.slowTimer, 1.5);
            u.status.brittleTimer = Math.max(u.status.brittleTimer, 1.5);
          } else if (zone.spellId === 'azt_poison') {
            u.status.poisonTimer = Math.max(u.status.poisonTimer, 2.0);
            u.status.poisonDps = Math.max(u.status.poisonDps, POISON_TICK_DPS);
            u.status.slowTimer = Math.max(u.status.slowTimer, 1.2);
          } else if (zone.spellId === 'chi_slow') {
            u.status.slowTimer = Math.max(u.status.slowTimer, 2.0);
          }
        }
      }
    }
  }

  state.zones = state.zones.filter((z) => z.remaining > 0);

  // 3. Rolling boulders & Celestial Dragon lane-sweepers
  const rightBaseX = state.teams[1].base.x;
  for (const boulder of state.boulders) {
    if (!boulder.alive) {
      continue;
    }

    const stepX = boulder.vx * dt;
    boulder.x += stepX;
    boulder.remainingDist -= Math.abs(stepX);
    boulder.rotation += (boulder.vx >= 0 ? 1 : -1) * 7.5 * dt;

    const splitSeg = findSplitAtX(boulder.x, state.splits);
    if (splitSeg) {
      if (boulder.branch === 'main') {
        boulder.branch = boulder.team === 0 ? splitSeg.leftChoice : splitSeg.rightChoice;
      }
    } else {
      boulder.branch = 'main';
    }

    if (state.tick % 8 === 0) {
      state.events.push({
        type: 'dust',
        x: boulder.x,
        y: GROUND_Y,
        team: boulder.team,
      });
    }

    const dir: 1 | -1 = boulder.vx >= 0 ? 1 : -1;

    for (const u of state.units) {
      if (!u.alive || u.team === boulder.team) {
        continue;
      }
      if (!areBranchesCompatible(boulder.branch, u.branch)) {
        continue;
      }
      if (boulder.hitUids.includes(u.uid)) {
        continue;
      }
      const def = getUnitDef(u.defId);
      if (Math.abs(u.x - boulder.x) <= boulder.radius + def.radius * 0.6) {
        boulder.hitUids.push(u.uid);
        applyDamageToUnit(
          state,
          rng,
          u,
          boulder.damage,
          'siege',
          dir,
          boulder.knockbackForce,
          boulder.team
        );
        state.events.push({
          type: 'shake',
          x: boulder.x,
          y: GROUND_Y - 30,
          intensity: 7,
        });
      }
    }

    for (const pad of state.towerPads) {
      if (pad.owner === null || pad.owner === boulder.team) {
        continue;
      }
      if (!areBranchesCompatible(boulder.branch, pad.branch)) {
        continue;
      }
      const hitKey = -1000 - pad.id;
      if (boulder.hitUids.includes(hitKey)) {
        continue;
      }
      if (Math.abs(pad.x - boulder.x) <= boulder.radius + 32) {
        boulder.hitUids.push(hitKey);
        applyDamageToTower(state, pad, boulder.damage, 1.2, boulder.team);
      }
    }

    const enemyTeam: TeamId = boulder.team === 0 ? 1 : 0;
    const enemyBase = state.teams[enemyTeam].base;
    if (
      Math.abs(boulder.x - enemyBase.x) <=
      boulder.radius + BASE_HIT_RADIUS * 0.6
    ) {
      applyDamageToBase(state, enemyTeam, boulder.damage, 1.25);
      state.events.push({
        type: 'shake',
        x: boulder.x,
        y: GROUND_Y - 50,
        intensity: 11,
      });
      state.events.push({
        type: 'spell_impact',
        x: boulder.x,
        y: GROUND_Y - 50,
        team: boulder.team,
        spellId: boulder.spellId,
        sfx: 'explosion',
      });
      boulder.alive = false;
      continue;
    }

    if (
      boulder.remainingDist <= 0 ||
      boulder.x <= LEFT_BASE_X ||
      boulder.x >= rightBaseX
    ) {
      state.events.push({
        type: 'dust',
        x: boulder.x,
        y: GROUND_Y - 12,
        team: boulder.team,
      });
      boulder.alive = false;
    }
  }

  state.boulders = state.boulders.filter((b) => b.alive);
}
