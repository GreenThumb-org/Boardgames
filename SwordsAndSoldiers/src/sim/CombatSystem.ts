import {
  BASE_HIT_RADIUS,
  BLEED_DURATION,
  BLEED_TICK_DPS,
  GRAVITY,
  GROUND_Y,
  HEAVY_HITSTOP_FRAMES,
  HIT_FLASH_SEC,
  LEFT_BASE_X,
  LEFT_SPAWN_X,
  LOTUS_HEAL_AMOUNT,
  LOTUS_HEAL_INTERVAL,
  LOTUS_HEAL_RADIUS,
  MAX_UNITS_PER_TEAM,
  MAX_WORKERS_PER_TEAM,
  NECRO_RAISE_COOLDOWN,
  NECRO_RAISE_RADIUS,
  SHIELD_WALL_RADIUS,
  STACK_REPULSION_FORCE,
  TURRET_BASE_COOLDOWN,
  TURRET_BASE_DAMAGE,
  TURRET_RANGE,
  UNIT_DEATH_FADE_SEC,
  WAR_HORN_RADIUS,
} from '../core/constants';
import { PALETTE } from '../core/palette';
import type { SeededRng } from '../core/rng';
import type {
  DamageType,
  SimState,
  TeamId,
  TowerPadState,
  UnitEntity,
} from '../core/types';
import { getUnitDef, UNITS_BY_ID } from '../data/factions';
import {
  areBranchesCompatible,
  findSplitAtX,
  getBranchOffsetY,
} from '../data/maps';
import { spawnProjectile } from './ProjectileSystem';
import { applyDamageToTower } from './TowerSystem';

const ATTACK_CLIP_FPS = 12;
const ATTACK_CLIP_FRAMES = 4;
const ATTACK_CLIP_DURATION = ATTACK_CLIP_FRAMES / ATTACK_CLIP_FPS; // ~0.3333s

export interface SpawnUnitOptions {
  isClone?: boolean;
  isSummon?: boolean;
  hpScale?: number;
}

export function spawnUnit(
  state: SimState,
  team: TeamId,
  defId: string,
  overrideX?: number,
  opts?: SpawnUnitOptions
): UnitEntity | null {
  const def = UNITS_BY_ID[defId];
  if (!def) {
    return null;
  }

  let livingCount = 0;
  let workerCount = 0;
  for (const u of state.units) {
    if (u.alive && u.team === team) {
      livingCount += 1;
      if (u.worker !== undefined) {
        workerCount += 1;
      }
    }
  }

  if (livingCount >= MAX_UNITS_PER_TEAM) {
    return null;
  }
  if (def.role === 'worker' && workerCount >= MAX_WORKERS_PER_TEAM) {
    return null;
  }

  const teamState = state.teams[team];
  const hpScale = opts?.hpScale ?? 1.0;
  const statMult = def.role === 'worker' ? 1.0 : teamState.unitStatMult;
  const maxHp = Math.max(1, Math.round(def.maxHp * statMult * hpScale));

  const rightBaseX = state.teams[1].base.x;
  const defaultX = team === 0 ? LEFT_SPAWN_X : rightBaseX - 78;
  const rawX = overrideX !== undefined ? overrideX : defaultX;
  const spawnX = Math.max(LEFT_BASE_X + 20, Math.min(rightBaseX - 20, rawX));

  const homeMine =
    state.mines.find((m) => m.ownerHint === team) ?? state.mines[0];

  const unit: UnitEntity = {
    uid: state.nextUid++,
    defId: def.id,
    team,
    branch: 'main',
    x: spawnX,
    y: 0,
    vx: 0,
    vy: 0,
    facing: team === 0 ? 1 : -1,
    hp: maxHp,
    maxHp,
    state: 'idle',
    stateTime: 0,
    animFrame: 0,
    strikeTriggered: false,
    attackCooldownTimer: 0,
    hitFlashTimer: 0,
    passiveTimer: 0,
    status: {
      rageTimer: 0,
      slowTimer: 0,
      poisonTimer: 0,
      poisonDps: 0,
      brittleTimer: 0,
      stunTimer: 0,
    },
    worker:
      def.role === 'worker'
        ? {
            phase: 'to_mine',
            mineId: homeMine ? homeMine.id : team,
            mineProgress: 0,
            carriedGold: 0,
          }
        : undefined,
    isClone: Boolean(opts?.isClone),
    isSummon: Boolean(opts?.isSummon),
    alive: true,
    deathTimer: 0,
  };

  state.units.push(unit);
  return unit;
}

function hasNearbyPassive(
  state: SimState,
  unit: UnitEntity,
  passive: 'shield_wall' | 'war_horn',
  radius: number
): boolean {
  for (const ally of state.units) {
    if (
      !ally.alive ||
      ally.team !== unit.team ||
      ally.uid === unit.uid ||
      Math.abs(ally.x - unit.x) > radius
    ) {
      continue;
    }
    if (getUnitDef(ally.defId).passive === passive) {
      return true;
    }
  }
  return false;
}

function getEffectiveArmor(baseArmor: number, damageType: DamageType): number {
  switch (damageType) {
    case 'pierce':
      return baseArmor * 0.7; // ignores 30% armor
    case 'siege':
      return baseArmor * 0.6; // ignores 40% armor
    case 'magic':
    case 'poison':
      return baseArmor * 0.3; // ignores 70% armor
    case 'slash':
    default:
      return baseArmor;
  }
}

export function applyDamageToUnit(
  state: SimState,
  rng: SeededRng,
  target: UnitEntity,
  rawDamage: number,
  damageType: DamageType,
  knockbackDir: 1 | -1,
  knockbackForce: number,
  attackerTeam: TeamId
): number {
  if (!target.alive || rawDamage <= 0) {
    return 0;
  }

  const def = getUnitDef(target.defId);

  // Shadow Ninja smoke_evade passive: 25% dodge vs non-magic/non-siege
  if (
    def.passive === 'smoke_evade' &&
    damageType !== 'magic' &&
    damageType !== 'siege' &&
    rng.chance(0.25)
  ) {
    state.events.push({
      type: 'damage',
      x: target.x,
      y: GROUND_Y + target.y - def.spriteHeight * 0.78,
      value: 0,
      team: attackerTeam,
      label: 'DODGE',
      color: PALETTE.frostIce,
    });
    state.events.push({
      type: 'dust',
      x: target.x,
      y: GROUND_Y + target.y - 16,
      team: target.team,
    });
    return 0;
  }

  const effectiveArmor = getEffectiveArmor(def.armor, damageType);
  let mitigated = rawDamage * (1 - effectiveArmor);

  // Nearby Shieldbearer shield_wall aura (-20% damage)
  if (hasNearbyPassive(state, target, 'shield_wall', SHIELD_WALL_RADIUS)) {
    mitigated *= 0.8;
  }

  // Brittle debuff (+25% damage taken)
  if (target.status.brittleTimer > 0) {
    mitigated *= 1.25;
  }

  const finalDmg = Math.max(1, Math.round(mitigated));
  target.hp = Math.max(0, target.hp - finalDmg);
  target.hitFlashTimer = HIT_FLASH_SEC;

  // Heavy strikes emit hitstop and camera shake
  if (rawDamage >= 36 || knockbackForce >= 160) {
    state.events.push({
      type: 'hitstop',
      x: target.x,
      y: GROUND_Y + target.y - def.spriteHeight * 0.5,
      intensity: HEAVY_HITSTOP_FRAMES,
    });
    state.events.push({
      type: 'shake',
      x: target.x,
      y: GROUND_Y + target.y - def.spriteHeight * 0.5,
      intensity: Math.min(12, Math.max(4, Math.round(rawDamage / 10))),
    });
  }

  // Directional knockback arc
  const effectiveKb = knockbackForce * (1 - def.knockbackResist);
  if (effectiveKb >= 55 && target.hp > 0) {
    target.vx = knockbackDir * effectiveKb * 1.45;
    target.vy = -Math.min(260, effectiveKb * 1.2);
    target.state = 'knockback';
    target.stateTime = 0;
    target.animFrame = 0;
    target.strikeTriggered = false;
  }

  state.events.push({
    type: 'damage',
    x: target.x,
    y: GROUND_Y + target.y - def.spriteHeight * 0.75,
    value: finalDmg,
    team: attackerTeam,
    color:
      damageType === 'poison'
        ? PALETTE.jadeBright
        : damageType === 'magic'
          ? PALETTE.frostIce
          : PALETTE.parchment,
    sfx:
      damageType === 'poison'
        ? undefined
        : rawDamage >= 36
          ? 'heavy_hit'
          : 'hit',
  });

  if (target.hp <= 0) {
    target.alive = false;
    target.state = 'die';
    target.stateTime = 0;
    target.animFrame = 0;
    target.deathTimer = UNIT_DEATH_FADE_SEC;
    target.vx = 0;
    target.vy = 0;

    let bounty = 0;
    if (attackerTeam !== target.team) {
      bounty = Math.max(8, Math.round(def.cost * 0.22));
      state.teams[attackerTeam].gold += bounty;
      state.stats[attackerTeam].goldEarned += bounty;
      state.stats[attackerTeam].enemiesSlain += 1;
    }
    state.stats[target.team].unitsLost += 1;

    if (!target.isSummon) {
      state.corpses.push({ x: target.x, timer: 16 });
    }

    state.events.push({
      type: 'unit_die',
      x: target.x,
      y: GROUND_Y + target.y - def.spriteHeight * 0.4,
      value: bounty,
      team: target.team,
      label: target.defId,
      color: PALETTE.sunGold,
      sfx: 'die',
    });
  }

  return finalDmg;
}

export function applyDamageToBase(
  state: SimState,
  targetTeam: TeamId,
  rawDamage: number,
  structureMultiplier: number
): number {
  if (state.winner !== null || rawDamage <= 0) {
    return 0;
  }

  const base = state.teams[targetTeam].base;
  const finalDmg = Math.max(1, Math.round(rawDamage * structureMultiplier));
  base.hp = Math.max(0, base.hp - finalDmg);
  base.hitFlashTimer = HIT_FLASH_SEC;

  const attackerTeam: TeamId = targetTeam === 0 ? 1 : 0;

  state.events.push({
    type: 'base_hit',
    x: base.x,
    y: GROUND_Y - 90,
    value: finalDmg,
    team: targetTeam,
    sfx: 'base_hit',
  });
  state.events.push({
    type: 'damage',
    x: base.x,
    y: GROUND_Y - 125,
    value: finalDmg,
    team: attackerTeam,
    color: PALETTE.amberForge,
  });
  state.events.push({
    type: 'shake',
    x: base.x,
    y: GROUND_Y - 90,
    intensity: Math.min(14, Math.max(4, Math.round(finalDmg / 12))),
  });

  if (base.hp <= 0) {
    state.winner = targetTeam === 0 ? 1 : 0;
  }

  return finalDmg;
}

interface AcquiredTarget {
  unit: UnitEntity | null;
  tower: TowerPadState | null;
  hitBase: boolean;
  targetX: number;
}

function acquireTarget(
  state: SimState,
  unit: UnitEntity,
  rangeGrace = 0
): AcquiredTarget | null {
  const def = getUnitDef(unit.defId);
  const forwardDir: 1 | -1 = unit.team === 0 ? 1 : -1;
  const effectiveRange = def.attackRange + rangeGrace;

  let bestUnit: UnitEntity | null = null;
  let bestDist = Infinity;

  for (const enemy of state.units) {
    if (!enemy.alive || enemy.team === unit.team) {
      continue;
    }
    if (!areBranchesCompatible(unit.branch, enemy.branch)) {
      continue;
    }

    const enemyDef = getUnitDef(enemy.defId);
    const signedDist = (enemy.x - unit.x) * forwardDir;
    const minBehind = -(def.radius + enemyDef.radius);
    const maxAhead = effectiveRange + enemyDef.radius;

    if (signedDist >= minBehind && signedDist <= maxAhead) {
      const absDist = Math.abs(enemy.x - unit.x);
      if (absDist < bestDist) {
        bestDist = absDist;
        bestUnit = enemy;
      }
    }
  }

  let bestTower: TowerPadState | null = null;
  let bestTowerDist = Infinity;
  for (const pad of state.towerPads) {
    if (pad.owner === null || pad.owner === unit.team) {
      continue;
    }
    if (!areBranchesCompatible(unit.branch, pad.branch)) {
      continue;
    }
    const signedDist = (pad.x - unit.x) * forwardDir;
    if (signedDist >= -36 && signedDist <= effectiveRange + 36) {
      const absDist = Math.abs(pad.x - unit.x);
      if (absDist < bestTowerDist) {
        bestTowerDist = absDist;
        bestTower = pad;
      }
    }
  }

  const enemyTeam: TeamId = unit.team === 0 ? 1 : 0;
  const enemyBase = state.teams[enemyTeam].base;
  const baseSignedDist = (enemyBase.x - unit.x) * forwardDir;
  const baseInRange =
    baseSignedDist <= effectiveRange + BASE_HIT_RADIUS &&
    baseSignedDist >= -BASE_HIT_RADIUS;

  if (bestUnit && (!bestTower || bestDist <= bestTowerDist)) {
    return { unit: bestUnit, tower: null, hitBase: false, targetX: bestUnit.x };
  }
  if (bestTower) {
    return { unit: null, tower: bestTower, hitBase: false, targetX: bestTower.x };
  }
  if (baseInRange) {
    return { unit: null, tower: null, hitBase: true, targetX: enemyBase.x };
  }
  return null;
}

export function stepCombat(state: SimState, rng: SeededRng, dt: number): void {
  const rightBaseX = state.teams[1].base.x;
  // 1. Decay base hit flashes
  for (let t = 0; t < 2; t++) {
    const base = state.teams[t as TeamId].base;
    if (base.hitFlashTimer > 0) {
      base.hitFlashTimer = Math.max(0, base.hitFlashTimer - dt);
    }
  }

  // 2. Decay corpses
  for (const corpse of state.corpses) {
    corpse.timer -= dt;
  }
  if (state.corpses.length > 0) {
    state.corpses = state.corpses.filter((c) => c.timer > 0);
  }

  // 3. Status timers, DoT ticks, hit flashes, dying fade, and knockback physics
  for (const unit of state.units) {
    if (unit.hitFlashTimer > 0) {
      unit.hitFlashTimer = Math.max(0, unit.hitFlashTimer - dt);
    }

    if (!unit.alive) {
      unit.deathTimer -= dt;
      unit.stateTime += dt;
      unit.animFrame = Math.min(3, Math.floor(unit.stateTime * 8));
      if (unit.y < 0) {
        unit.vy += GRAVITY * dt;
        unit.y = Math.min(0, unit.y + unit.vy * dt);
      }
      continue;
    }

    // Status timer decay
    if (unit.status.rageTimer > 0) {
      unit.status.rageTimer = Math.max(0, unit.status.rageTimer - dt);
    }
    if (unit.status.slowTimer > 0) {
      unit.status.slowTimer = Math.max(0, unit.status.slowTimer - dt);
    }
    if (unit.status.brittleTimer > 0) {
      unit.status.brittleTimer = Math.max(0, unit.status.brittleTimer - dt);
    }
    if (unit.status.stunTimer > 0) {
      unit.status.stunTimer = Math.max(0, unit.status.stunTimer - dt);
    }

    // Poison / Bleed DoT pulses every 1.0 second on monotonic match clock (exact DPS, no rounding inflation)
    if (unit.status.poisonTimer > 0 && unit.status.poisonDps > 0) {
      unit.status.poisonTimer = Math.max(0, unit.status.poisonTimer - dt);

      const prevBucket = Math.floor(Math.max(0, state.elapsed - dt));
      const currBucket = Math.floor(state.elapsed);
      const pulseCount = currBucket - prevBucket;

      if (pulseCount > 0) {
        const enemyTeam: TeamId = unit.team === 0 ? 1 : 0;
        const tickDmg = Math.max(
          1,
          Math.round(unit.status.poisonDps * pulseCount)
        );
        applyDamageToUnit(
          state,
          rng,
          unit,
          tickDmg,
          'poison',
          unit.facing === 1 ? -1 : 1,
          0,
          enemyTeam
        );
      }

      if (unit.status.poisonTimer <= 0) {
        unit.status.poisonDps = 0;
      }

      if (!unit.alive) {
        continue;
      }
    }

    // Knockback arc physics
    if (unit.state === 'knockback') {
      unit.x += unit.vx * dt;
      unit.y += unit.vy * dt;
      unit.vy += GRAVITY * dt;
      unit.stateTime += dt;
      unit.animFrame = Math.min(3, Math.floor(unit.stateTime * 10));
      unit.x = Math.max(LEFT_BASE_X, Math.min(rightBaseX, unit.x));

      if (unit.y >= 0) {
        unit.y = 0;
        unit.vx = 0;
        unit.vy = 0;
        unit.state = 'idle';
        unit.stateTime = 0;
        unit.animFrame = 0;
        state.events.push({
          type: 'dust',
          x: unit.x,
          y: GROUND_Y,
          team: unit.team,
        });
      }
    }
  }

  // 4. Soft stacking repulsion between same-team living combat units
  const teamCombatUnits: [UnitEntity[], UnitEntity[]] = [[], []];
  for (const unit of state.units) {
    if (unit.alive && unit.worker === undefined && unit.state !== 'knockback') {
      teamCombatUnits[unit.team].push(unit);
    }
  }

  for (let t = 0; t < 2; t++) {
    const group = teamCombatUnits[t as TeamId];
    for (let i = 0; i < group.length; i++) {
      const a = group[i];
      const defA = getUnitDef(a.defId);
      for (let j = i + 1; j < group.length; j++) {
        const b = group[j];
        if (!areBranchesCompatible(a.branch, b.branch)) {
          continue;
        }
        const defB = getUnitDef(b.defId);
        const minDist = (defA.radius + defB.radius) * 0.65;
        const dx = b.x - a.x;
        const absDx = Math.abs(dx);
        if (absDx < minDist) {
          const dir = absDx < 0.01 ? (a.uid < b.uid ? 1 : -1) : dx > 0 ? 1 : -1;
          const overlap = (minDist - absDx) / minDist;
          const push = STACK_REPULSION_FORCE * overlap * dt * 0.5;
          a.x -= dir * push;
          b.x += dir * push;
        }
      }
    }
    for (const u of group) {
      u.x = Math.max(LEFT_BASE_X, Math.min(rightBaseX, u.x));
    }
  }

  // 5. Combat state machine for every non-worker living unit
  // Snapshot initial length so newly raised skeletons start cleanly on next tick
  const unitCount = state.units.length;
  for (let i = 0; i < unitCount; i++) {
    const unit = state.units[i];
    if (!unit.alive || unit.worker !== undefined) {
      continue;
    }

    if (unit.attackCooldownTimer > 0) {
      unit.attackCooldownTimer = Math.max(0, unit.attackCooldownTimer - dt);
    }

    if (unit.state === 'knockback') {
      continue;
    }

    if (unit.status.stunTimer > 0) {
      unit.state = 'hit';
      unit.stateTime += dt;
      unit.animFrame = Math.min(3, Math.floor(unit.stateTime * 8));
      unit.strikeTriggered = false;
      continue;
    }

    const def = getUnitDef(unit.defId);
    const teamState = state.teams[unit.team];

    // Periodic support passives
    if (def.passive === 'lotus_heal') {
      unit.passiveTimer += dt;
      if (unit.passiveTimer >= LOTUS_HEAL_INTERVAL) {
        unit.passiveTimer -= LOTUS_HEAL_INTERVAL;
        let healedAny = false;
        for (const ally of state.units) {
          if (
            !ally.alive ||
            ally.team !== unit.team ||
            ally.hp >= ally.maxHp ||
            Math.abs(ally.x - unit.x) > LOTUS_HEAL_RADIUS
          ) {
            continue;
          }
          const actual = Math.min(ally.maxHp - ally.hp, LOTUS_HEAL_AMOUNT);
          ally.hp += actual;
          healedAny = true;
          state.events.push({
            type: 'heal',
            x: ally.x,
            y: GROUND_Y + ally.y - 54,
            value: actual,
            team: unit.team,
            color: PALETTE.jadeBright,
          });
        }
        if (healedAny) {
          state.events.push({
            type: 'sfx',
            x: unit.x,
            y: GROUND_Y - 50,
            team: unit.team,
            sfx: 'heal',
          });
        }
      }
    } else if (def.passive === 'necro_raise') {
      unit.passiveTimer = Math.min(NECRO_RAISE_COOLDOWN, unit.passiveTimer + dt);
      if (unit.passiveTimer >= NECRO_RAISE_COOLDOWN && state.corpses.length > 0) {
        let bestIdx = -1;
        let bestDist = Infinity;
        for (let c = 0; c < state.corpses.length; c++) {
          const d = Math.abs(state.corpses[c].x - unit.x);
          if (d <= NECRO_RAISE_RADIUS && d < bestDist) {
            bestDist = d;
            bestIdx = c;
          }
        }
        if (bestIdx >= 0) {
          const corpse = state.corpses[bestIdx];
          const raised = spawnUnit(state, unit.team, 'aztec_skeleton', corpse.x, {
            isSummon: true,
          });
          if (raised) {
            state.corpses.splice(bestIdx, 1);
            unit.passiveTimer = 0;
            state.events.push({
              type: 'spell_impact',
              x: corpse.x,
              y: GROUND_Y - 24,
              team: unit.team,
              label: 'raise',
              color: PALETTE.arcanePlum,
              sfx: 'summon',
            });
          }
        }
      }
    }

    // Attack speed & damage multipliers
    let attackSpeedMult = 1.0;
    if (def.passive === 'berserk' && unit.hp < unit.maxHp * 0.5) {
      attackSpeedMult *= 1.35;
    }
    if (unit.status.rageTimer > 0) {
      attackSpeedMult *= 1.35;
    }
    if (unit.status.slowTimer > 0) {
      attackSpeedMult *= 0.65;
    }

    let damageMult = teamState.unitStatMult;
    if (unit.status.rageTimer > 0) {
      damageMult *= 1.4;
    }
    if (hasNearbyPassive(state, unit, 'war_horn', WAR_HORN_RADIUS)) {
      damageMult *= 1.25;
    }

    // Active attack animation state
    if (unit.state === 'attack') {
      unit.stateTime += dt * attackSpeedMult;
      unit.animFrame = Math.min(
        ATTACK_CLIP_FRAMES - 1,
        Math.floor(unit.stateTime * ATTACK_CLIP_FPS)
      );

      // CRITICAL: Damage/projectile triggers ONLY at strikeFrame (never frame 0!)
      if (unit.animFrame >= def.strikeFrame && !unit.strikeTriggered) {
        unit.strikeTriggered = true;

        const target = acquireTarget(state, unit, 28);
        const strikeDamage = Math.max(1, Math.round(def.damage * damageMult));
        const enemyTeam: TeamId = unit.team === 0 ? 1 : 0;

        if (def.projectileId) {
          const targetX = target
            ? target.targetX
            : unit.x + unit.facing * def.attackRange;
          const unitOffsetY = getBranchOffsetY(unit.x, unit.branch, state.splits);
          spawnProjectile(state, {
            projectileId: def.projectileId,
            team: unit.team,
            branch: unit.branch,
            x: unit.x + unit.facing * (def.radius + 6),
            y: GROUND_Y + unitOffsetY - def.spriteHeight * 0.52,
            targetX,
            damage: strikeDamage,
            damageType: def.damageType,
            splashRadius: def.splashRadius,
            knockbackForce: def.knockbackForce,
            structureMultiplier: def.structureMultiplier,
            appliesPoison: def.passive === 'poison_dart',
            pierce: def.passive === 'pierce_cannon' ? 3 : 1,
            arcing: def.projectileId === 'catapult_boulder',
          });
        } else if (target) {
          if (def.splashRadius > 0) {
            const centerX = target.targetX;
            let hitUnitCount = 0;
            for (const enemy of state.units) {
              if (!enemy.alive || enemy.team === unit.team) {
                continue;
              }
              if (!areBranchesCompatible(unit.branch, enemy.branch)) {
                continue;
              }
              if (Math.abs(enemy.x - centerX) <= def.splashRadius) {
                applyDamageToUnit(
                  state,
                  rng,
                  enemy,
                  strikeDamage,
                  def.damageType,
                  unit.facing,
                  def.knockbackForce,
                  unit.team
                );
                hitUnitCount += 1;
              }
            }

            if (target.tower) {
              applyDamageToTower(
                state,
                target.tower,
                strikeDamage,
                def.structureMultiplier,
                unit.team
              );
            }

            const enemyBase = state.teams[enemyTeam].base;
            if (
              target.hitBase ||
              Math.abs(enemyBase.x - unit.x) <=
                def.attackRange + BASE_HIT_RADIUS + 20
            ) {
              applyDamageToBase(
                state,
                enemyTeam,
                strikeDamage,
                def.structureMultiplier
              );
            }

            if (hitUnitCount > 0) {
              state.events.push({
                type: 'dust',
                x: centerX,
                y: GROUND_Y + getBranchOffsetY(centerX, unit.branch, state.splits) - 4,
                team: unit.team,
              });
            }
          } else if (target.unit) {
            applyDamageToUnit(
              state,
              rng,
              target.unit,
              strikeDamage,
              def.damageType,
              unit.facing,
              def.knockbackForce,
              unit.team
            );
            if (def.passive === 'bleed_leap' && target.unit.alive) {
              target.unit.status.poisonTimer = Math.max(
                target.unit.status.poisonTimer,
                BLEED_DURATION
              );
              target.unit.status.poisonDps = Math.max(
                target.unit.status.poisonDps,
                BLEED_TICK_DPS
              );
            }
          } else if (target.tower) {
            applyDamageToTower(
              state,
              target.tower,
              strikeDamage,
              def.structureMultiplier,
              unit.team
            );
          } else if (target.hitBase) {
            applyDamageToBase(
              state,
              enemyTeam,
              strikeDamage,
              def.structureMultiplier
            );
          }
        }
      }

      if (unit.stateTime >= ATTACK_CLIP_DURATION) {
        unit.state = 'idle';
        unit.stateTime = 0;
        unit.animFrame = 0;
        unit.strikeTriggered = false;
        unit.attackCooldownTimer = Math.max(
          0.15,
          def.attackCooldown / attackSpeedMult - ATTACK_CLIP_DURATION
        );
      }
      continue;
    }

    // Acquire target when idle/walking
    const target = acquireTarget(state, unit, 0);
    if (target) {
      unit.facing = target.targetX >= unit.x ? 1 : -1;
      if (unit.attackCooldownTimer <= 0) {
        unit.state = 'attack';
        unit.stateTime = 0;
        unit.animFrame = 0;
        unit.strikeTriggered = false;
      } else {
        unit.state = 'idle';
        unit.stateTime += dt;
        unit.animFrame = Math.floor(unit.stateTime * 6) % 4;
      }
    } else {
      const forwardDir: 1 | -1 = unit.team === 0 ? 1 : -1;
      unit.facing = forwardDir;
      const slowMult = unit.status.slowTimer > 0 ? 0.45 : 1.0;
      const rageSpeedMult = unit.status.rageTimer > 0 ? 1.45 : 1.0;
      unit.x += unit.facing * def.moveSpeed * slowMult * rageSpeedMult * dt;
      unit.x = Math.max(LEFT_BASE_X, Math.min(rightBaseX, unit.x));
      // Split-path routing: assign chosen branch when entering a split segment
      const splitSeg = findSplitAtX(unit.x, state.splits);
      if (splitSeg) {
        if (unit.branch === 'main') {
          unit.branch = unit.team === 0 ? splitSeg.leftChoice : splitSeg.rightChoice;
        }
      } else {
        unit.branch = 'main';
      }
      unit.state = 'walk';
      unit.stateTime += dt * slowMult * rageSpeedMult;
      unit.animFrame = Math.floor(unit.stateTime * 8) % 4;

      if ((state.tick + unit.uid) % 24 === 0 && rng.chance(0.45)) {
        state.events.push({
          type: 'dust',
          x: unit.x - unit.facing * 8,
          y: GROUND_Y,
          team: unit.team,
        });
      }
    }
  }

  // 6. Base Defense Turrets
  for (let t = 0; t < 2; t++) {
    const teamId = t as TeamId;
    const base = state.teams[teamId].base;
    if (!base.hasTurret || base.hp <= 0) {
      continue;
    }

    if (base.turretCooldown > 0) {
      base.turretCooldown = Math.max(0, base.turretCooldown - dt);
    }

    if (base.turretCooldown <= 0) {
      let nearestEnemy: UnitEntity | null = null;
      let nearestDist = Infinity;
      for (const u of state.units) {
        if (!u.alive || u.team === teamId) {
          continue;
        }
        const d = Math.abs(u.x - base.x);
        if (d <= TURRET_RANGE && d < nearestDist) {
          nearestDist = d;
          nearestEnemy = u;
        }
      }

      if (nearestEnemy) {
        spawnProjectile(state, {
          projectileId: 'proj_turret_bolt',
          team: teamId,
          x: base.x + (teamId === 0 ? 28 : -28),
          y: GROUND_Y - 128,
          targetX: nearestEnemy.x,
          damage: TURRET_BASE_DAMAGE,
          damageType: 'pierce',
          splashRadius: 0,
          knockbackForce: 45,
          structureMultiplier: 1.0,
        });
        base.turretCooldown = TURRET_BASE_COOLDOWN / base.turretRateMult;
      }
    }
  }

  // 7. Prune fully faded dead units
  state.units = state.units.filter((u) => u.alive || u.deathTimer > 0);
}
