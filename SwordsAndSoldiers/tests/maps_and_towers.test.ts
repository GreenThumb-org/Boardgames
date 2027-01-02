import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/core/constants';
import type { MapLayoutId, MapSizeId } from '../src/core/types';
import { getFactionTowers, TOWERS } from '../src/data/factions';
import { buildMapGeometry, MAP_SIZE_WIDTHS } from '../src/data/maps';
import { Simulation, spawnUnit } from '../src/sim/Simulation';

const LAYOUTS: readonly MapLayoutId[] = ['kingsroad', 'twin_pass', 'crossroads'];
const SIZES: readonly MapSizeId[] = ['small', 'medium', 'large'];

describe('Maps (3 layouts x 3 sizes), Split Paths & Placeable Faction Towers', () => {
  it('initializes valid geometry for all 9 map layout x size combinations', () => {
    for (const layout of LAYOUTS) {
      for (const size of SIZES) {
        const geo = buildMapGeometry(layout, size, true);
        expect(geo.laneWidth).toBe(MAP_SIZE_WIDTHS[size]);
        expect(geo.mines.length).toBeGreaterThanOrEqual(2);
        expect(geo.towerPads.length).toBeGreaterThanOrEqual(2);
        for (const mine of geo.mines) {
          expect(mine.x).toBeGreaterThan(165);
          expect(mine.x).toBeLessThan(geo.rightBaseX);
        }
        for (const pad of geo.towerPads) {
          expect(pad.x).toBeGreaterThan(165);
          expect(pad.x).toBeLessThan(geo.rightBaseX);
        }
        if (layout === 'kingsroad') {
          expect(geo.splits.length).toBe(0);
        } else if (layout === 'twin_pass') {
          expect(geo.splits.length).toBe(1);
        } else {
          expect(geo.splits.length).toBe(2);
        }
      }
    }
  });

  it('lets upper-branch and lower-branch units march past each other without colliding or dealing damage', () => {
    const sim = new Simulation({
      mode: 'skirmish',
      playerFaction: 'vikings',
      enemyFaction: 'aztecs',
      biome: 'fjord',
      mapLayout: 'twin_pass',
      mapSize: 'medium',
      difficulty: 'normal',
      seed: 42,
      hasCenterMine: true,
    });

    const seg = sim.state.splits[0];
    const pUnit = spawnUnit(sim.state, 0, 'viking_berserker', seg.startX + 120)!;
    const eUnit = spawnUnit(sim.state, 1, 'aztec_jaguar', seg.startX + 150)!;
    pUnit.branch = 'upper';
    eUnit.branch = 'lower';

    const pHpBefore = pUnit.hp;
    const eHpBefore = eUnit.hp;

    for (let i = 0; i < 60; i++) {
      sim.step(SIM_DT, true);
    }

    expect(pUnit.hp).toBe(pHpBefore);
    expect(eUnit.hp).toBe(eHpBefore);
    // They walked cleanly past each other on opposite branches
    expect(pUnit.x).toBeGreaterThan(eUnit.x);
  });

  it('toggles split fork signposts deterministically and routes new units accordingly', () => {
    const sim = new Simulation({
      mode: 'skirmish',
      playerFaction: 'vikings',
      enemyFaction: 'chinese',
      biome: 'dynasty',
      mapLayout: 'twin_pass',
      mapSize: 'small',
      difficulty: 'normal',
      seed: 99,
      hasCenterMine: false,
    });

    const seg = sim.state.splits[0];
    const initial = seg.leftChoice;
    sim.enqueueCommand({ type: 'toggle_fork', team: 0, splitId: seg.id });
    sim.step(SIM_DT, true);
    expect(seg.leftChoice).toBe(initial === 'upper' ? 'lower' : 'upper');

    const runner = spawnUnit(sim.state, 0, 'viking_berserker', seg.startX - 4)!;
    for (let i = 0; i < 30; i++) {
      sim.step(SIM_DT, true);
    }
    expect(runner.branch).toBe(seg.leftChoice);
  });

  it('supports building all 6 unique faction towers, attacking enemies, healing allies (Lotus Bell), and freeing destroyed pads', () => {
    expect(TOWERS.length).toBe(6);

    for (const faction of ['vikings', 'aztecs', 'chinese'] as const) {
      const towers = getFactionTowers(faction);
      expect(towers.length).toBe(2);

      for (const towerDef of towers) {
        const sim = new Simulation({
          mode: 'skirmish',
          playerFaction: faction,
          enemyFaction: faction === 'vikings' ? 'aztecs' : 'vikings',
          biome: 'fjord',
          mapLayout: 'kingsroad',
          mapSize: 'medium',
          difficulty: 'normal',
          seed: 7,
          hasCenterMine: true,
        });

        sim.state.teams[0].gold = 500;
        const pad = sim.state.towerPads[0];
        expect(sim.canBuildTower(0, pad.id, towerDef.id).ok).toBe(true);

        sim.enqueueCommand({
          type: 'build_tower',
          team: 0,
          padId: pad.id,
          towerDefId: towerDef.id,
        });
        sim.step(SIM_DT, true);

        expect(pad.owner).toBe(0);
        expect(pad.towerDefId).toBe(towerDef.id);
        expect(pad.hp).toBe(towerDef.maxHp);

        // Enemy approaches -> tower fires projectile and damages enemy
        const enemy = spawnUnit(sim.state, 1, faction === 'vikings' ? 'aztec_jaguar' : 'viking_berserker', pad.x + 180)!;
        const startHp = enemy.hp;
        for (let i = 0; i < 180; i++) {
          sim.step(SIM_DT, true);
        }
        expect(enemy.hp).toBeLessThan(startHp);

        // Chinese Lotus Bell Tower heals injured nearby allies
        if (towerDef.id === 'chi_tower_lotus') {
          sim.state.units = [];
          const ally = spawnUnit(sim.state, 0, 'chinese_worker', pad.x - 10)!;
          ally.worker = undefined; // keep stationary at tower
          ally.hp = Math.floor(ally.maxHp * 0.4);
          const beforeHeal = ally.hp;
          for (let i = 0; i < 180; i++) {
            sim.step(SIM_DT, true);
          }
          expect(ally.hp).toBeGreaterThan(beforeHeal);
        }

        // Destroy tower -> pad becomes empty and buildable again
        pad.hp = 1;
        const siege = spawnUnit(sim.state, 1, faction === 'vikings' ? 'aztec_totem_ram' : 'viking_catapult', pad.x + 60)!;
        void siege;
        for (let i = 0; i < 120 && pad.owner !== null; i++) {
          sim.step(SIM_DT, true);
        }
        expect(pad.owner).toBeNull();
        expect(pad.towerDefId).toBeNull();
      }
    }
  });
});
