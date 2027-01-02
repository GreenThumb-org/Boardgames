import {
  BASE_HIT_RADIUS,
  GRAVITY,
  GROUND_Y,
  POISON_DURATION,
  POISON_TICK_DPS,
} from '../core/constants';
import type {
  DamageType,
  LaneBranch,
  ProjectileEntity,
  SimState,
  TeamId,
  TowerPadState,
  UnitEntity,
} from '../core/types';
import { getUnitDef } from '../data/factions';
import { areBranchesCompatible, findSplitAtX, getBranchOffsetY } from '../data/maps';

export interface SpawnProjectileParams {
  projectileId: string;
  team: TeamId;
  branch?: LaneBranch;
  x: number;
  y: number;
  targetX: number;
  damage: number;
  damageType: DamageType;
  splashRadius: number;
  knockbackForce: number;
  structureMultiplier: number;
  appliesPoison?: boolean;
  appliesSlow?: boolean;
  pierce?: number;
  arcing?: boolean;
}

export type ApplyDamageToUnitCallback = (
  target: UnitEntity,
  rawDamage: number,
  damageType: DamageType,
  knockbackDir: 1 | -1,
  knockbackForce: number,
  attackerTeam: TeamId
) => number;

export type ApplyDamageToBaseCallback = (
  targetTeam: TeamId,
  rawDamage: number,
  structureMultiplier: number
) => number;

export type ApplyDamageToTowerCallback = (
  pad: TowerPadState,
  rawDamage: number,
  structureMultiplier: number,
  attackerTeam: TeamId
) => number;

function getLinearSpeed(projectileId: string): number {
  switch (projectileId) {
    case 'poison_dart':
      return 640;
    case 'proj_turret_bolt':
      return 660;
    case 'dragon_shell':
      return 580;
    case 'firework_rocket':
      return 520;
    case 'throwing_axe':
      return 460;
    case 'lotus_orb':
      return 410;
    case 'spirit_orb':
      return 400;
    default:
      return 480;
  }
}

function getSpawnSfx(projectileId: string): string {
  switch (projectileId) {
    case 'catapult_boulder':
      return 'catapult';
    case 'dragon_shell':
      return 'cannon';
    case 'firework_rocket':
      return 'rocket';
    case 'poison_dart':
      return 'dart';
    case 'throwing_axe':
      return 'throw';
    case 'proj_turret_bolt':
      return 'arrow';
    default:
      return 'magic';
  }
}

export function spawnProjectile(
  state: SimState,
  params: SpawnProjectileParams
): ProjectileEntity {
  const isArcing =
    params.arcing === true || params.projectileId === 'catapult_boulder';
  const defaultDir = params.team === 0 ? 1 : -1;
  const rawDx = params.targetX - params.x;
  const dx = Math.abs(rawDx) < 4 ? defaultDir * 120 : rawDx;

  let vx: number;
  let vy: number;
  let gravity: number;
  let maxAge: number;

  const projBranch: LaneBranch = params.branch ?? 'main';
  if (isArcing) {
    gravity = GRAVITY * 0.85;
    const flightTime = Math.max(0.42, Math.min(0.85, Math.abs(dx) / 520));
    const impactY = GROUND_Y + getBranchOffsetY(params.targetX, projBranch, state.splits) - 10;
    vx = dx / flightTime;
    vy = (impactY - params.y - 0.5 * gravity * flightTime * flightTime) / flightTime;
    maxAge = flightTime + 1.0;
  } else {
    gravity = 0;
    const speed = getLinearSpeed(params.projectileId);
    const dy =
      params.projectileId === 'proj_turret_bolt'
        ? GROUND_Y + getBranchOffsetY(params.targetX, projBranch, state.splits) - 40 - params.y
        : 0;
    const len = Math.hypot(dx, dy) || 1;
    vx = (dx / len) * speed;
    vy = (dy / len) * speed;
    maxAge = 2.4;
  }

  const pierce =
    params.pierce ?? (params.projectileId === 'dragon_shell' ? 3 : 1);

  const proj: ProjectileEntity = {
    uid: state.nextUid++,
    projectileId: params.projectileId,
    team: params.team,
    branch: projBranch,
    x: params.x,
    y: params.y,
    vx,
    vy,
    gravity,
    damage: params.damage,
    damageType: params.damageType,
    splashRadius: params.splashRadius,
    knockbackForce: params.knockbackForce,
    structureMultiplier: params.structureMultiplier,
    pierceLeft: Math.max(1, pierce),
    hitUids: [],
    appliesPoison: Boolean(params.appliesPoison),
    appliesSlow: Boolean(params.appliesSlow),
    rotation: Math.atan2(vy, vx),
    age: 0,
    maxAge,
    alive: true,
  };

  state.projectiles.push(proj);
  state.events.push({
    type: 'projectile_spawn',
    x: proj.x,
    y: proj.y,
    team: proj.team,
    label: proj.projectileId,
    sfx: getSpawnSfx(proj.projectileId),
  });

  return proj;
}

function applyStatusIfNeeded(proj: ProjectileEntity, target: UnitEntity): void {
  if (!target.alive) {
    return;
  }
  if (proj.appliesPoison) {
    target.status.poisonTimer = Math.max(target.status.poisonTimer, POISON_DURATION);
    target.status.poisonDps = Math.max(target.status.poisonDps, POISON_TICK_DPS);
  }
  if (proj.appliesSlow) {
    target.status.slowTimer = Math.max(target.status.slowTimer, 2.5);
  }
}

function detonateSplash(
  state: SimState,
  proj: ProjectileEntity,
  centerX: number,
  directTarget: UnitEntity | null,
  applyDamageToUnit: ApplyDamageToUnitCallback,
  applyDamageToBase: ApplyDamageToBaseCallback,
  applyDamageToTower: ApplyDamageToTowerCallback | undefined,
  skipBase = false
): void {
  const radius = Math.max(proj.splashRadius, 44);
  const kbDir: 1 | -1 = proj.vx >= 0 ? 1 : -1;

  for (const u of state.units) {
    if (!u.alive || u.team === proj.team) {
      continue;
    }
    if (!areBranchesCompatible(proj.branch, u.branch)) {
      continue;
    }
    if (directTarget && u.uid === directTarget.uid) {
      continue;
    }
    if (proj.hitUids.includes(u.uid)) {
      continue;
    }

    const dist = Math.abs(u.x - centerX);
    if (dist <= radius) {
      const falloff = 1 - 0.35 * (dist / radius);
      const splashDmg = Math.max(1, Math.round(proj.damage * falloff));
      const dir: 1 | -1 = u.x === centerX ? kbDir : u.x > centerX ? 1 : -1;
      applyDamageToUnit(
        u,
        splashDmg,
        proj.damageType,
        dir,
        proj.knockbackForce * 0.78,
        proj.team
      );
      applyStatusIfNeeded(proj, u);
      proj.hitUids.push(u.uid);
    }
  }

  if (applyDamageToTower) {
    for (const pad of state.towerPads) {
      if (pad.owner === null || pad.owner === proj.team) {
        continue;
      }
      if (!areBranchesCompatible(proj.branch, pad.branch)) {
        continue;
      }
      if (Math.abs(pad.x - centerX) <= radius + 34) {
        applyDamageToTower(pad, Math.round(proj.damage * 0.8), proj.structureMultiplier, proj.team);
      }
    }
  }

  if (!skipBase) {
    const enemyTeam: TeamId = proj.team === 0 ? 1 : 0;
    const enemyBase = state.teams[enemyTeam].base;
    if (Math.abs(enemyBase.x - centerX) <= radius + BASE_HIT_RADIUS) {
      const baseDmg = directTarget ? Math.round(proj.damage * 0.75) : proj.damage;
      applyDamageToBase(enemyTeam, baseDmg, proj.structureMultiplier);
    }
  }

  const impactGroundY = GROUND_Y + getBranchOffsetY(centerX, proj.branch, state.splits);
  state.events.push({
    type: 'dust',
    x: centerX,
    y: impactGroundY - 6,
    team: proj.team,
    label: proj.projectileId,
    sfx: proj.splashRadius >= 65 ? 'explosion' : 'hit',
  });

  if (proj.splashRadius >= 60 || proj.damage >= 40) {
    state.events.push({
      type: 'shake',
      x: centerX,
      y: impactGroundY - 12,
      intensity: Math.min(10, Math.max(4, Math.round(proj.damage / 9))),
    });
  }
}

export function stepProjectiles(
  state: SimState,
  dt: number,
  applyDamageToUnit: ApplyDamageToUnitCallback,
  applyDamageToBase: ApplyDamageToBaseCallback,
  applyDamageToTower?: ApplyDamageToTowerCallback
): void {
  for (const proj of state.projectiles) {
    if (!proj.alive) {
      continue;
    }

    proj.age += dt;
    proj.x += proj.vx * dt;
    proj.vy += proj.gravity * dt;
    proj.y += proj.vy * dt;

    if (!findSplitAtX(proj.x, state.splits)) {
      proj.branch = 'main';
    }

    if (proj.projectileId === 'throwing_axe') {
      proj.rotation += (proj.vx >= 0 ? 1 : -1) * 14 * dt;
    } else if (proj.projectileId === 'catapult_boulder') {
      proj.rotation += (proj.vx >= 0 ? 1 : -1) * 7 * dt;
    } else {
      proj.rotation = Math.atan2(proj.vy, proj.vx);
    }

    if (proj.age >= proj.maxAge || proj.x < -60 || proj.x > state.laneWidth + 60) {
      proj.alive = false;
      continue;
    }

    const kbDir: 1 | -1 = proj.vx >= 0 ? 1 : -1;
    const localGroundY = GROUND_Y + getBranchOffsetY(proj.x, proj.branch, state.splits);

    // Ground impact for arcing boulders or descending bolts
    if (proj.y >= localGroundY - 8) {
      if (proj.gravity > 0 || proj.splashRadius > 0) {
        detonateSplash(
          state,
          proj,
          proj.x,
          null,
          applyDamageToUnit,
          applyDamageToBase,
          applyDamageToTower,
          true
        );
      } else {
        state.events.push({
          type: 'dust',
          x: proj.x,
          y: localGroundY - 2,
          team: proj.team,
        });
      }
      proj.alive = false;
      continue;
    }

    // Check collisions with living enemy units
    const canHitUnits = proj.gravity === 0 || (proj.vy > 0 && proj.y >= localGroundY - 92);
    if (canHitUnits) {
      for (const u of state.units) {
        if (!u.alive || u.team === proj.team || proj.hitUids.includes(u.uid)) {
          continue;
        }
        if (!areBranchesCompatible(proj.branch, u.branch)) {
          continue;
        }

        const def = getUnitDef(u.defId);
        const hitHalfW = def.radius + 14;
        if (Math.abs(u.x - proj.x) > hitHalfW) {
          continue;
        }

        const uGroundY = GROUND_Y + getBranchOffsetY(u.x, u.branch, state.splits);
        const unitBottom = uGroundY + u.y + 8;
        const unitTop = uGroundY + u.y - def.spriteHeight * 0.9;
        if (proj.y < unitTop || proj.y > unitBottom) {
          continue;
        }

        proj.hitUids.push(u.uid);
        applyDamageToUnit(
          u,
          proj.damage,
          proj.damageType,
          kbDir,
          proj.knockbackForce,
          proj.team
        );
        applyStatusIfNeeded(proj, u);

        proj.pierceLeft -= 1;

        if (proj.pierceLeft <= 0) {
          if (proj.splashRadius > 0) {
            detonateSplash(
              state,
              proj,
              proj.x,
              u,
              applyDamageToUnit,
              applyDamageToBase,
              applyDamageToTower
            );
          } else {
            state.events.push({
              type: 'dust',
              x: proj.x,
              y: proj.y,
              team: proj.team,
            });
          }
          proj.alive = false;
          break;
        } else {
          state.events.push({
            type: 'dust',
            x: proj.x,
            y: proj.y,
            team: proj.team,
            sfx: 'hit',
          });
        }
      }
    }

    if (!proj.alive) {
      continue;
    }

    // Check collisions against enemy towers
    if (applyDamageToTower) {
      for (const pad of state.towerPads) {
        if (pad.owner === null || pad.owner === proj.team) {
          continue;
        }
        if (!areBranchesCompatible(proj.branch, pad.branch)) {
          continue;
        }
        const padGroundY = GROUND_Y + getBranchOffsetY(pad.x, pad.branch, state.splits);
        if (Math.abs(proj.x - pad.x) <= 36 && proj.y >= padGroundY - 110 && proj.y <= padGroundY + 8) {
          applyDamageToTower(pad, proj.damage, proj.structureMultiplier, proj.team);
          if (proj.splashRadius > 0) {
            detonateSplash(
              state,
              proj,
              proj.x,
              null,
              applyDamageToUnit,
              applyDamageToBase,
              applyDamageToTower,
              true
            );
          } else {
            state.events.push({
              type: 'dust',
              x: proj.x,
              y: proj.y,
              team: proj.team,
            });
          }
          proj.alive = false;
          break;
        }
      }
    }

    if (!proj.alive) {
      continue;
    }

    // Check collision against enemy base
    const enemyTeam: TeamId = proj.team === 0 ? 1 : 0;
    const enemyBase = state.teams[enemyTeam].base;
    if (
      Math.abs(proj.x - enemyBase.x) <= BASE_HIT_RADIUS + 10 &&
      proj.y >= GROUND_Y - 175
    ) {
      applyDamageToBase(enemyTeam, proj.damage, proj.structureMultiplier);
      if (proj.splashRadius > 0) {
        detonateSplash(
          state,
          proj,
          proj.x,
          null,
          applyDamageToUnit,
          applyDamageToBase,
          applyDamageToTower,
          true
        );
      } else {
        state.events.push({
          type: 'dust',
          x: proj.x,
          y: proj.y,
          team: proj.team,
        });
      }
      proj.alive = false;
    }
  }

  state.projectiles = state.projectiles.filter((p) => p.alive);
}
