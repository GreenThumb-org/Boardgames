import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/core/constants';
import type { BiomeId, Difficulty, FactionId, MatchConfig } from '../src/core/types';
import { CAMPAIGN_STAGES } from '../src/data/stages';
import { Simulation } from '../src/sim/Simulation';

const MAX_MATCH_TICKS = 36_000; // 10 simulated minutes at 60 Hz

interface MatchupSpec {
  label: string;
  playerFaction: FactionId;
  enemyFaction: FactionId;
  biome: BiomeId;
  difficulty: Difficulty;
  seed: number;
}

const MATCHUPS: readonly MatchupSpec[] = [
  {
    label: 'Vikings vs Aztecs (Normal)',
    playerFaction: 'vikings',
    enemyFaction: 'aztecs',
    biome: 'fjord',
    difficulty: 'normal',
    seed: 1001,
  },
  {
    label: 'Aztecs vs Chinese (Normal)',
    playerFaction: 'aztecs',
    enemyFaction: 'chinese',
    biome: 'jungle',
    difficulty: 'normal',
    seed: 2002,
  },
  {
    label: 'Chinese vs Vikings (Normal)',
    playerFaction: 'chinese',
    enemyFaction: 'vikings',
    biome: 'dynasty',
    difficulty: 'normal',
    seed: 3003,
  },
  {
    label: 'Vikings vs Chinese (Hard)',
    playerFaction: 'vikings',
    enemyFaction: 'chinese',
    biome: 'fjord',
    difficulty: 'hard',
    seed: 4004,
  },
];

describe('Headless AI-vs-AI Match Balance & Campaign Stage Smoke Suite', () => {
  for (const matchup of MATCHUPS) {
    it(`concludes decisively with healthy economy and pacing: ${matchup.label}`, () => {
      const config: MatchConfig = {
        mode: 'skirmish',
        playerFaction: matchup.playerFaction,
        enemyFaction: matchup.enemyFaction,
        biome: matchup.biome,
        difficulty: matchup.difficulty,
        seed: matchup.seed,
        hasCenterMine: true,
        playerIsAI: true,
      };

      const sim = new Simulation(config);
      for (let tick = 0; tick < MAX_MATCH_TICKS; tick++) {
        if (sim.state.winner !== null) {
          break;
        }
        sim.step(SIM_DT, false);
        sim.drainEvents();
      }

      const { state } = sim;
      const winnerLabel =
        state.winner === 0
          ? `${matchup.playerFaction} (T0)`
          : state.winner === 1
            ? `${matchup.enemyFaction} (T1)`
            : 'NONE (STALEMATE)';

      console.info(
        `[BALANCE] ${matchup.label} | winner=${winnerLabel} | duration=${state.elapsed.toFixed(1)}s (${state.tick} ticks) | ` +
          `T0(gold=${Math.round(state.stats[0].goldEarned)}, units=${state.stats[0].unitsTrained}, techs=${state.stats[0].techsUnlocked}, spells=${state.stats[0].spellsCast}, baseHp=${state.teams[0].base.hp}) | ` +
          `T1(gold=${Math.round(state.stats[1].goldEarned)}, units=${state.stats[1].unitsTrained}, techs=${state.stats[1].techsUnlocked}, spells=${state.stats[1].spellsCast}, baseHp=${state.teams[1].base.hp})`
      );

      // Must conclude decisively — zero infinite stalemates or soft-locks
      expect(state.winner, `${matchup.label} stalemated past 10 minutes`).not.toBeNull();

      // Reasonable pacing: neither instant <30s collapse nor >10m stalemate
      expect(state.elapsed).toBeGreaterThanOrEqual(30);
      expect(state.elapsed).toBeLessThan(600);

      // Healthy gold mined, units trained, and tech progression on both sides
      expect(state.stats[0].goldEarned).toBeGreaterThan(800);
      expect(state.stats[1].goldEarned).toBeGreaterThan(800);
      expect(state.stats[0].unitsTrained).toBeGreaterThan(10);
      expect(state.stats[1].unitsTrained).toBeGreaterThan(10);
      expect(state.stats[0].techsUnlocked).toBeGreaterThan(1);
      expect(state.stats[1].techsUnlocked).toBeGreaterThan(1);
    });
  }

  it('instantiates all 6 campaign stages cleanly and runs 600 ticks without throwing or NaN corruption', () => {
    expect(CAMPAIGN_STAGES.length).toBe(6);

    for (const stage of CAMPAIGN_STAGES) {
      const config: MatchConfig = {
        mode: 'campaign',
        stageId: stage.id,
        playerFaction: stage.playerFaction,
        enemyFaction: stage.enemyFaction,
        biome: stage.biome,
        difficulty: stage.difficulty,
        seed: 5000 + stage.number,
        hasCenterMine: stage.hasCenterMine,
        enemyGoldBonus: stage.enemyGoldBonus,
        enemyBaseHpBonus: stage.enemyBaseHpBonus,
        enemyManaMult: stage.enemyManaMult,
        enemyPreUnlockedTechs: stage.enemyPreUnlockedTechs,
        playerIsAI: true,
      };

      const sim = new Simulation(config);

      // Verify pre-unlocked enemy techs took effect
      for (const techId of stage.enemyPreUnlockedTechs) {
        expect(sim.state.teams[1].unlockedTechs).toContain(techId);
      }

      // Run 600 ticks (10 simulated seconds) cleanly
      expect(() => {
        for (let tick = 0; tick < 600; tick++) {
          sim.step(SIM_DT, false);
          sim.drainEvents();
        }
      }).not.toThrow();

      expect(sim.state.tick).toBe(600);
      expect(Number.isFinite(sim.state.teams[0].gold)).toBe(true);
      expect(Number.isFinite(sim.state.teams[1].gold)).toBe(true);
      expect(Number.isFinite(sim.state.teams[0].mana)).toBe(true);
      expect(Number.isFinite(sim.state.teams[1].mana)).toBe(true);
      expect(Number.isFinite(sim.state.teams[0].base.hp)).toBe(true);
      expect(Number.isFinite(sim.state.teams[1].base.hp)).toBe(true);

      for (const u of sim.state.units) {
        expect(Number.isFinite(u.x)).toBe(true);
        expect(Number.isFinite(u.y)).toBe(true);
        expect(Number.isFinite(u.hp)).toBe(true);
      }
    }
  });
});
