import { GROUND_Y } from '../core/constants';
import { PALETTE } from '../core/palette';
import type {
  SimState,
  SpellDefinition,
  TeamId,
  TeamState,
  UnitDefinition,
} from '../core/types';
import { TECH_BY_ID } from '../data/factions';

export function isTechUnlocked(teamState: TeamState, techId: string): boolean {
  return teamState.unlockedTechs.includes(techId);
}

export function canUnlockTech(
  state: SimState,
  team: TeamId,
  techId: string
): { ok: boolean; reason?: string } {
  const tech = TECH_BY_ID[techId];
  if (!tech) {
    return { ok: false, reason: 'Unknown technology' };
  }

  const teamState = state.teams[team];
  if (tech.faction !== teamState.faction) {
    return { ok: false, reason: 'Wrong faction' };
  }

  if (isTechUnlocked(teamState, techId)) {
    return { ok: false, reason: 'Already unlocked' };
  }

  if (tech.requires && !isTechUnlocked(teamState, tech.requires)) {
    return { ok: false, reason: 'Prerequisite required' };
  }

  if (teamState.gold < tech.cost) {
    return { ok: false, reason: 'Insufficient gold' };
  }

  return { ok: true };
}

export function applyTechUnlock(
  state: SimState,
  team: TeamId,
  techId: string,
  free = false
): boolean {
  const tech = TECH_BY_ID[techId];
  if (!tech) {
    return false;
  }

  const teamState = state.teams[team];
  if (tech.faction !== teamState.faction || isTechUnlocked(teamState, techId)) {
    return false;
  }

  if (!free) {
    const check = canUnlockTech(state, team, techId);
    if (!check.ok) {
      return false;
    }
    teamState.gold -= tech.cost;
  }

  teamState.unlockedTechs.push(techId);

  const eff = tech.effect;
  if (eff) {
    if (eff.miningSpeedMult !== undefined) {
      teamState.miningSpeedMult *= eff.miningSpeedMult;
    }
    if (eff.carryCapBonus !== undefined) {
      teamState.carryCapBonus += eff.carryCapBonus;
    }
    if (eff.manaRegenMult !== undefined) {
      teamState.manaRegenMult *= eff.manaRegenMult;
    }
    if (eff.baseTurret) {
      teamState.base.hasTurret = true;
    }
    if (eff.baseMaxHpBonus !== undefined) {
      teamState.base.maxHp += eff.baseMaxHpBonus;
      teamState.base.hp = Math.min(
        teamState.base.maxHp,
        teamState.base.hp + eff.baseMaxHpBonus
      );
    }
    if (eff.turretRateMult !== undefined) {
      teamState.base.turretRateMult *= eff.turretRateMult;
    }
    if (eff.unitStatMult !== undefined) {
      teamState.unitStatMult *= eff.unitStatMult;
    }
  }

  state.stats[team].techsUnlocked += 1;

  state.events.push({
    type: 'tech_unlock',
    x: teamState.base.x,
    y: GROUND_Y - 120,
    team,
    label: tech.name,
    color: PALETTE.sunGold,
    sfx: 'unlock',
  });

  return true;
}

export function isUnitUnlocked(
  teamState: TeamState,
  def: UnitDefinition
): boolean {
  if (!def.requiresTech) {
    return true;
  }
  return isTechUnlocked(teamState, def.requiresTech);
}

export function isSpellUnlocked(
  teamState: TeamState,
  def: SpellDefinition
): boolean {
  if (!def.requiresTech) {
    return true;
  }
  return isTechUnlocked(teamState, def.requiresTech);
}
