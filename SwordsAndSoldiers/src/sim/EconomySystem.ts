import {
  BASE_MANA_REGEN,
  CENTER_MINE_BONUS,
  CENTER_MINE_X,
  GROUND_Y,
  LEFT_BASE_X,
  LEFT_MINE_X,
  PASSIVE_GOLD_PER_SEC,
  RIGHT_MINE_X,
  WORKER_BASE_CARRY,
  WORKER_MINE_TIME,
} from '../core/constants';
import { PALETTE } from '../core/palette';
import type { GoldMineState, SimState, TeamId } from '../core/types';
import { getUnitDef } from '../data/factions';
import { findSplitAtX } from '../data/maps';

const CENTER_MINE_DANGER_RADIUS = 180;

export function initMines(hasCenterMine: boolean): GoldMineState[] {
  const mines: GoldMineState[] = [
    {
      id: 0,
      x: LEFT_MINE_X,
      branch: 'main',
      ownerHint: 0,
      yieldMultiplier: 1.0,
      remainingGold: -1,
      sparkleTimer: 0,
    },
    {
      id: 1,
      x: RIGHT_MINE_X,
      branch: 'main',
      ownerHint: 1,
      yieldMultiplier: 1.0,
      remainingGold: -1,
      sparkleTimer: 0.4,
    },
  ];

  if (hasCenterMine) {
    mines.push({
      id: 2,
      x: CENTER_MINE_X,
      branch: 'main',
      ownerHint: 'contested',
      yieldMultiplier: CENTER_MINE_BONUS,
      remainingGold: -1,
      sparkleTimer: 0.8,
    });
  }

  return mines;
}

function isEnemyNearX(state: SimState, team: TeamId, x: number, radius: number): boolean {
  for (const unit of state.units) {
    if (unit.alive && unit.team !== team && Math.abs(unit.x - x) <= radius) {
      return true;
    }
  }
  return false;
}

function findMineById(mines: GoldMineState[], mineId: number): GoldMineState | undefined {
  for (const m of mines) {
    if (m.id === mineId) {
      return m;
    }
  }
  return undefined;
}

function chooseMineForWorker(
  state: SimState,
  team: TeamId,
  workerOrdinal: number,
  homeMine: GoldMineState,
  bonusTeamMines: readonly GoldMineState[],
  centerMine: GoldMineState | undefined
): GoldMineState {
  // Send every 3rd worker to the safe bonus mine (e.g. crossroads upper mine) or contested center mine
  if (workerOrdinal % 3 === 2) {
    if (
      bonusTeamMines.length > 0 &&
      !isEnemyNearX(state, team, bonusTeamMines[0].x, CENTER_MINE_DANGER_RADIUS)
    ) {
      return bonusTeamMines[0];
    }
    if (
      centerMine !== undefined &&
      !isEnemyNearX(state, team, centerMine.x, CENTER_MINE_DANGER_RADIUS)
    ) {
      return centerMine;
    }
  }
  return homeMine;
}

export function stepEconomy(state: SimState, dt: number): void {
  // Cosmetic sparkle cycle for gold veins
  for (const mine of state.mines) {
    mine.sparkleTimer = (mine.sparkleTimer + dt) % 1000;
  }

  // Passive gold, mana regeneration, and cooldown decay for both teams
  for (let t = 0; t < 2; t++) {
    const teamId = t as TeamId;
    const teamState = state.teams[teamId];

    const passiveGold = PASSIVE_GOLD_PER_SEC * dt;
    teamState.gold += passiveGold;
    state.stats[teamId].goldEarned += passiveGold;

    const enemyManaMult =
      teamId === 1 ? (state.config.enemyManaMult ?? 1.0) : 1.0;
    teamState.mana = Math.min(
      teamState.maxMana,
      teamState.mana + BASE_MANA_REGEN * teamState.manaRegenMult * enemyManaMult * dt
    );

    for (const unitId of Object.keys(teamState.unitCooldowns)) {
      const cd = teamState.unitCooldowns[unitId];
      if (cd > 0) {
        teamState.unitCooldowns[unitId] = Math.max(0, cd - dt);
      }
    }

    for (const spellId of Object.keys(teamState.spellCooldowns)) {
      const cd = teamState.spellCooldowns[spellId];
      if (cd > 0) {
        teamState.spellCooldowns[spellId] = Math.max(0, cd - dt);
      }
    }
  }

  const centerMine = state.mines.find((m) => m.ownerHint === 'contested');
  const team0Mines = state.mines
    .filter((m) => m.ownerHint === 0)
    .sort((a, b) => a.x - b.x);
  const team1Mines = state.mines
    .filter((m) => m.ownerHint === 1)
    .sort((a, b) => b.x - a.x);
  const homeMines: [GoldMineState | undefined, GoldMineState | undefined] = [
    team0Mines[0] ?? state.mines[0],
    team1Mines[0] ?? state.mines[1] ?? state.mines[0],
  ];
  const bonusMines: [GoldMineState[], GoldMineState[]] = [
    team0Mines.slice(1),
    team1Mines.slice(1),
  ];
  const rightBaseX = state.teams[1].base.x;

  // Track worker ordinal per team for deterministic center-mine assignment (every 3rd worker)
  const workerOrdinalByTeam: [number, number] = [0, 0];

  for (const unit of state.units) {
    if (!unit.alive || !unit.worker) {
      continue;
    }

    const ordinal = workerOrdinalByTeam[unit.team];
    workerOrdinalByTeam[unit.team] = ordinal + 1;

    if (unit.state === 'knockback' || unit.status.stunTimer > 0) {
      continue;
    }

    const teamState = state.teams[unit.team];
    const homeMine = homeMines[unit.team];
    if (!homeMine) {
      continue;
    }

    const def = getUnitDef(unit.defId);
    const worker = unit.worker;
    const slowMult = unit.status.slowTimer > 0 ? 0.45 : 1.0;
    const rageSpeedMult = unit.status.rageTimer > 0 ? 1.45 : 1.0;
    const moveSpeed = def.moveSpeed * slowMult * rageSpeedMult;

    if (worker.phase === 'to_mine') {
      const targetMine = chooseMineForWorker(
        state,
        unit.team,
        ordinal,
        homeMine,
        bonusMines[unit.team],
        centerMine
      );
      worker.mineId = targetMine.id;

      const dx = targetMine.x - unit.x;
      if (Math.abs(dx) <= 24) {
        worker.phase = 'mining';
        worker.mineProgress = 0;
        unit.branch = targetMine.branch;
        unit.facing = dx >= 0 ? 1 : -1;
        unit.state = 'attack';
        unit.stateTime = 0;
        unit.animFrame = 0;
      } else {
        const dir: 1 | -1 = dx > 0 ? 1 : -1;
        unit.facing = dir;
        unit.x += dir * Math.min(Math.abs(dx), moveSpeed * dt);
        const seg = findSplitAtX(unit.x, state.splits);
        if (seg) {
          const mineInSeg = findSplitAtX(targetMine.x, state.splits);
          if (mineInSeg && mineInSeg.id === seg.id && targetMine.branch !== 'main') {
            unit.branch = targetMine.branch;
          } else if (unit.branch === 'main') {
            unit.branch = unit.team === 0 ? seg.leftChoice : seg.rightChoice;
          }
        } else {
          unit.branch = 'main';
        }
        unit.state = 'walk';
        unit.stateTime += dt * slowMult * rageSpeedMult;
        unit.animFrame = Math.floor(unit.stateTime * 8) % 4;
      }
    } else if (worker.phase === 'mining') {
      const assignedMine = findMineById(state.mines, worker.mineId) ?? homeMine;
      unit.branch = assignedMine.branch;

      unit.state = 'attack';
      unit.facing = assignedMine.x >= unit.x ? 1 : -1;
      unit.stateTime += dt * teamState.miningSpeedMult;
      unit.animFrame = Math.floor(unit.stateTime * 8) % 4;

      worker.mineProgress += dt * teamState.miningSpeedMult;
      if (worker.mineProgress >= WORKER_MINE_TIME) {
        worker.carriedGold = Math.round(
          (WORKER_BASE_CARRY + teamState.carryCapBonus) * assignedMine.yieldMultiplier
        );
        worker.mineProgress = 0;
        worker.phase = 'to_base';
        unit.state = 'walk';
        unit.stateTime = 0;
        unit.animFrame = 0;
      }
    } else {
      // 'to_base'
      const dropX = teamState.base.x + (unit.team === 0 ? 52 : -52);
      const dx = dropX - unit.x;
      if (Math.abs(dx) <= 16) {
        const deposited = worker.carriedGold;
        worker.carriedGold = 0;
        teamState.gold += deposited;
        state.stats[unit.team].goldEarned += deposited;

        state.events.push({
          type: 'gold',
          x: unit.x,
          y: GROUND_Y - 56,
          value: deposited,
          team: unit.team,
          color: PALETTE.sunGold,
          sfx: 'coin',
        });

        const nextMine = chooseMineForWorker(
          state,
          unit.team,
          ordinal,
          homeMine,
          bonusMines[unit.team],
          centerMine
        );
        worker.mineId = nextMine.id;
        worker.phase = 'to_mine';
        worker.mineProgress = 0;
        unit.branch = 'main';
        unit.state = 'walk';
        unit.stateTime = 0;
        unit.animFrame = 0;
      } else {
        const dir: 1 | -1 = dx > 0 ? 1 : -1;
        unit.facing = dir;
        unit.x += dir * Math.min(Math.abs(dx), moveSpeed * dt);
        const seg = findSplitAtX(unit.x, state.splits);
        if (!seg) {
          unit.branch = 'main';
        }
        unit.state = 'walk';
        unit.stateTime += dt * slowMult * rageSpeedMult;
        unit.animFrame = Math.floor(unit.stateTime * 8) % 4;
      }
    }

    unit.x = Math.max(LEFT_BASE_X, Math.min(rightBaseX, unit.x));
  }
}
