import { GROUND_Y, HIT_FLASH_SEC } from '../core/constants';
import { PALETTE } from '../core/palette';
import type {
  SimState,
  TeamId,
  TowerPadState,
  UnitEntity,
} from '../core/types';
import { getTowerDef, TOWERS_BY_ID } from '../data/factions';
import {
  areBranchesCompatible,
  findSplitAtX,
  getBranchOffsetY,
} from '../data/maps';
import { spawnProjectile } from './ProjectileSystem';

const TOWER_BUILD_ENEMY_CLEAR_RADIUS = 90;
const TOWER_DESTROY_BOUNTY = 35;

export function findTowerPad(
  state: SimState,
  padId: number
): TowerPadState | undefined {
  for (let i = 0; i < state.towerPads.length; i++) {
    if (state.towerPads[i].id === padId) {
      return state.towerPads[i];
    }
  }
  return undefined;
}

export function canBuildTower(
  state: SimState,
  team: TeamId,
  padId: number,
  towerDefId: string
): { ok: boolean; reason?: string } {
  const pad = findTowerPad(state, padId);
  if (!pad) {
    return { ok: false, reason: 'Unknown tower pad' };
  }
  if (pad.owner !== null) {
    return { ok: false, reason: 'Pad already occupied' };
  }

  const def = TOWERS_BY_ID[towerDefId];
  if (!def) {
    return { ok: false, reason: 'Unknown tower' };
  }

  const teamState = state.teams[team];
  if (def.faction !== teamState.faction) {
    return { ok: false, reason: 'Wrong faction tower' };
  }

  if (teamState.gold < def.cost) {
    return { ok: false, reason: 'Insufficient gold' };
  }

  // Cannot build right on top of enemies standing on the pad
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (
      u.alive &&
      u.team !== team &&
      areBranchesCompatible(u.branch, pad.branch) &&
      Math.abs(u.x - pad.x) <= TOWER_BUILD_ENEMY_CLEAR_RADIUS
    ) {
      return { ok: false, reason: 'Enemies nearby' };
    }
  }

  return { ok: true };
}

export function buildTower(
  state: SimState,
  team: TeamId,
  padId: number,
  towerDefId: string
): boolean {
  const check = canBuildTower(state, team, padId, towerDefId);
  if (!check.ok) {
    return false;
  }

  const pad = findTowerPad(state, padId)!;
  const def = getTowerDef(towerDefId);
  const teamState = state.teams[team];

  teamState.gold -= def.cost;
  pad.owner = team;
  pad.towerDefId = def.id;
  pad.maxHp = def.maxHp;
  pad.hp = def.maxHp;
  pad.cooldown = 0.25;
  pad.healTimer = def.healInterval ?? 0;
  pad.hitFlashTimer = 0;

  const yOffset = getBranchOffsetY(pad.x, pad.branch, state.splits);
  state.events.push({
    type: 'tower_built',
    x: pad.x,
    y: GROUND_Y + yOffset - 40,
    team,
    label: def.name,
    color: PALETTE.sunGold,
    sfx: 'unlock',
  });
  state.events.push({
    type: 'dust',
    x: pad.x,
    y: GROUND_Y + yOffset,
    team,
  });

  return true;
}

export function applyDamageToTower(
  state: SimState,
  pad: TowerPadState,
  rawDamage: number,
  structureMultiplier: number,
  attackerTeam: TeamId
): number {
  if (pad.owner === null || pad.owner === attackerTeam || rawDamage <= 0) {
    return 0;
  }

  const finalDmg = Math.max(1, Math.round(rawDamage * structureMultiplier));
  pad.hp = Math.max(0, pad.hp - finalDmg);
  pad.hitFlashTimer = HIT_FLASH_SEC;

  const yOffset = getBranchOffsetY(pad.x, pad.branch, state.splits);
  state.events.push({
    type: 'damage',
    x: pad.x,
    y: GROUND_Y + yOffset - 78,
    value: finalDmg,
    team: attackerTeam,
    color: PALETTE.amberForge,
  });

  if (pad.hp <= 0) {
    const destroyedName = pad.towerDefId ?? 'tower';
    pad.owner = null;
    pad.towerDefId = null;
    pad.hp = 0;
    pad.maxHp = 0;
    pad.cooldown = 0;
    pad.healTimer = 0;

    state.teams[attackerTeam].gold += TOWER_DESTROY_BOUNTY;
    state.stats[attackerTeam].goldEarned += TOWER_DESTROY_BOUNTY;

    state.events.push({
      type: 'tower_destroyed',
      x: pad.x,
      y: GROUND_Y + yOffset - 36,
      team: attackerTeam,
      label: destroyedName,
      color: PALETTE.amberForge,
      sfx: 'explosion',
    });
    state.events.push({
      type: 'gold',
      x: pad.x,
      y: GROUND_Y + yOffset - 68,
      value: TOWER_DESTROY_BOUNTY,
      team: attackerTeam,
      color: PALETTE.sunGold,
    });
    state.events.push({
      type: 'shake',
      x: pad.x,
      y: GROUND_Y + yOffset - 36,
      intensity: 8,
    });
  }

  return finalDmg;
}

export function stepTowers(state: SimState, dt: number): void {
  for (let i = 0; i < state.towerPads.length; i++) {
    const pad = state.towerPads[i];
    if (pad.hitFlashTimer > 0) {
      pad.hitFlashTimer = Math.max(0, pad.hitFlashTimer - dt);
    }
    if (pad.owner === null || !pad.towerDefId) {
      continue;
    }

    const def = TOWERS_BY_ID[pad.towerDefId];
    if (!def) {
      continue;
    }

    const owner = pad.owner;
    const padYOffset = getBranchOffsetY(pad.x, pad.branch, state.splits);

    // Optional Lotus Bell Tower healing pulse
    if (def.healAmount && def.healRadius && def.healInterval) {
      pad.healTimer -= dt;
      if (pad.healTimer <= 0) {
        pad.healTimer = def.healInterval;
        let healedAny = false;
        for (let uIdx = 0; uIdx < state.units.length; uIdx++) {
          const ally = state.units[uIdx];
          if (
            !ally.alive ||
            ally.team !== owner ||
            ally.hp >= ally.maxHp ||
            !areBranchesCompatible(ally.branch, pad.branch) ||
            Math.abs(ally.x - pad.x) > def.healRadius
          ) {
            continue;
          }
          const actual = Math.min(ally.maxHp - ally.hp, def.healAmount);
          ally.hp += actual;
          healedAny = true;
          const ayOffset = getBranchOffsetY(ally.x, ally.branch, state.splits);
          state.events.push({
            type: 'heal',
            x: ally.x,
            y: GROUND_Y + ayOffset + ally.y - 54,
            value: actual,
            team: owner,
            color: PALETTE.jadeBright,
          });
        }
        if (healedAny) {
          state.events.push({
            type: 'sfx',
            x: pad.x,
            y: GROUND_Y + padYOffset - 60,
            team: owner,
            sfx: 'heal',
          });
        }
      }
    }

    // Combat attack cooldown
    if (pad.cooldown > 0) {
      pad.cooldown = Math.max(0, pad.cooldown - dt);
    }
    if (pad.cooldown > 0) {
      continue;
    }

    // Find nearest enemy unit within range (elevated towers on split ridges can fire down onto main lane & compatible branch)
    const padOnUpperSplit = pad.branch === 'upper' && Boolean(findSplitAtX(pad.x, state.splits));
    let target: UnitEntity | null = null;
    let bestDist = Infinity;

    for (let uIdx = 0; uIdx < state.units.length; uIdx++) {
      const enemy = state.units[uIdx];
      if (!enemy.alive || enemy.team === owner) {
        continue;
      }
      // Elevated ridge towers overlook the whole pass below them too
      if (!padOnUpperSplit && !areBranchesCompatible(enemy.branch, pad.branch)) {
        continue;
      }
      const d = Math.abs(enemy.x - pad.x);
      if (d <= def.range && d < bestDist) {
        bestDist = d;
        target = enemy;
      }
    }

    if (target) {
      const projBranch = padOnUpperSplit ? target.branch : pad.branch;
      spawnProjectile(state, {
        projectileId: def.projectileId,
        team: owner,
        branch: projBranch,
        x: pad.x + (target.x >= pad.x ? 18 : -18),
        y: GROUND_Y + padYOffset - 78,
        targetX: target.x,
        damage: def.damage,
        damageType: def.damageType,
        splashRadius: def.splashRadius,
        knockbackForce: def.knockbackForce,
        structureMultiplier: 1.0,
        appliesPoison: def.appliesPoison,
        appliesSlow: def.appliesSlow,
        arcing: def.projectileId === 'catapult_boulder',
      });
      pad.cooldown = def.cooldown;
    }
  }
}
