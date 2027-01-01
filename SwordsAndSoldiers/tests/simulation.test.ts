import { describe, expect, it } from 'vitest';
import {
  BASE_MAX_HP,
  LEFT_BASE_X,
  PASSIVE_GOLD_PER_SEC,
  SIM_DT,
  TURRET_RANGE,
  WORKER_BASE_CARRY,
  WORKER_MINE_TIME,
} from '../src/core/constants';
import type { FactionId, MatchConfig, UnitEntity } from '../src/core/types';
import { getUnitDef, SPELLS } from '../src/data/factions';
import { applyDamageToUnit } from '../src/sim/CombatSystem';
import { Simulation } from '../src/sim/Simulation';

function createConfig(overrides: Partial<MatchConfig> = {}): MatchConfig {
  return {
    mode: 'skirmish',
    playerFaction: 'vikings',
    enemyFaction: 'aztecs',
    biome: 'fjord',
    difficulty: 'normal',
    seed: 1337,
    hasCenterMine: true,
    playerIsAI: false,
    ...overrides,
  };
}

function stepTicks(sim: Simulation, ticks: number, aiDisabled = true): void {
  for (let i = 0; i < ticks; i++) {
    sim.step(SIM_DT, aiDisabled);
  }
}

function resetUnitState(u: UnitEntity, cooldown: number, x?: number): void {
  if (x !== undefined) {
    u.x = x;
  }
  u.state = 'idle';
  u.stateTime = 0;
  u.animFrame = 0;
  u.strikeTriggered = false;
  u.attackCooldownTimer = cooldown;
}

describe('Core Simulation Integrity, Combat, Economy, Tech, Spells & Performance', () => {
  it('guarantees bit-for-bit determinism across 3,600 ticks of AI-vs-AI combat', () => {
    const cfg = createConfig({
      playerFaction: 'vikings',
      enemyFaction: 'chinese',
      biome: 'dynasty',
      difficulty: 'normal',
      seed: 424242,
      playerIsAI: true,
    });

    const simA = new Simulation(cfg);
    const simB = new Simulation(cfg);

    for (let tick = 0; tick < 3600; tick++) {
      simA.step(SIM_DT, false);
      simB.step(SIM_DT, false);
    }

    expect(simA.getStateHash()).toBe(simB.getStateHash());
    expect(simA.state.teams[0].gold).toBe(simB.state.teams[0].gold);
    expect(simA.state.teams[1].gold).toBe(simB.state.teams[1].gold);
    expect(simA.state.teams[0].mana).toBe(simB.state.teams[0].mana);
    expect(simA.state.teams[1].mana).toBe(simB.state.teams[1].mana);
    expect(simA.state.teams[0].base.hp).toBe(simB.state.teams[0].base.hp);
    expect(simA.state.teams[1].base.hp).toBe(simB.state.teams[1].base.hp);
    expect(simA.state.units.length).toBe(simB.state.units.length);

    // Different seed must diverge
    const simC = new Simulation({ ...cfg, seed: 999999 });
    for (let tick = 0; tick < 1200; tick++) {
      simC.step(SIM_DT, false);
    }
    const simA1200 = new Simulation(cfg);
    for (let tick = 0; tick < 1200; tick++) {
      simA1200.step(SIM_DT, false);
    }
    expect(simC.getStateHash()).not.toBe(simA1200.getStateHash());
  });

  it('enforces exact strike-frame accuracy for melee attacks (zero damage on frames 0-1, exact damage once on frame 2)', () => {
    const sim = new Simulation(createConfig());
    sim.state.units.length = 0;

    // Place Viking Berserker in melee reach of an Aztec Sun Giant (high knockback resist)
    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 0,
      unitId: 'viking_berserker',
      x: 1400,
    });
    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 1,
      unitId: 'aztec_sun_giant',
      x: 1600,
    });
    sim.step(SIM_DT, true);

    const attacker = sim.state.units.find((u) => u.defId === 'viking_berserker');
    const target = sim.state.units.find((u) => u.defId === 'aztec_sun_giant');
    expect(attacker).toBeDefined();
    expect(target).toBeDefined();
    if (!attacker || !target) return;

    // Position target directly in melee reach and suppress its counter-swing for single-swing isolation
    resetUnitState(target, 10, 1450);
    resetUnitState(attacker, 0, 1400);
    const initialTargetHp = target.hp;
    const attackerDef = getUnitDef(attacker.defId);
    const targetDef = getUnitDef(target.defId);
    expect(attackerDef.strikeFrame).toBe(2);

    const expectedDamage = Math.max(
      1,
      Math.round(attackerDef.damage * (1 - targetDef.armor))
    );

    // Ensure attacker enters 'attack' state
    let guard = 0;
    while (attacker.state !== 'attack' && guard < 30) {
      sim.step(SIM_DT, true);
      guard += 1;
    }
    expect(attacker.state).toBe('attack');
    expect(attacker.animFrame).toBe(0);
    expect(attacker.strikeTriggered).toBe(false);
    expect(target.hp).toBe(initialTargetHp);

    const seenFrames = new Set<number>([attacker.animFrame]);
    let damageTriggers = 0;
    let prevHp = target.hp;

    // Step frame-by-frame until the swing completes
    for (let i = 0; i < 40 && attacker.state === 'attack'; i++) {
      sim.step(SIM_DT, true);
      if (attacker.state === 'attack') {
        seenFrames.add(attacker.animFrame);
      }

      if (target.hp < prevHp) {
        damageTriggers += 1;
        expect(attacker.animFrame).toBe(attackerDef.strikeFrame);
        expect(attacker.strikeTriggered).toBe(true);
        expect(prevHp - target.hp).toBe(expectedDamage);
        prevHp = target.hp;
      }

      if (attacker.state === 'attack' && attacker.animFrame < attackerDef.strikeFrame) {
        expect(attacker.strikeTriggered).toBe(false);
        expect(target.hp).toBe(initialTargetHp);
      } else if (attacker.state === 'attack') {
        expect(attacker.strikeTriggered).toBe(true);
        expect(target.hp).toBe(initialTargetHp - expectedDamage);
      }
    }

    expect(seenFrames.has(0)).toBe(true);
    expect(seenFrames.has(1)).toBe(true);
    expect(seenFrames.has(2)).toBe(true);
    expect(seenFrames.has(3)).toBe(true);
    expect(damageTriggers).toBe(1);
    expect(target.hp).toBe(initialTargetHp - expectedDamage);
  });

  it('enforces exact strike-frame accuracy for ranged projectile spawns (frame 2 only, never twice)', () => {
    const sim = new Simulation(createConfig());
    sim.state.units.length = 0;

    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 0,
      unitId: 'viking_axe_thrower',
      x: 1300,
    });
    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 1,
      unitId: 'aztec_sun_giant',
      x: 1500,
    });
    sim.step(SIM_DT, true);

    const thrower = sim.state.units.find((u) => u.defId === 'viking_axe_thrower');
    const target = sim.state.units.find((u) => u.defId === 'aztec_sun_giant');
    expect(thrower).toBeDefined();
    expect(target).toBeDefined();
    if (!thrower || !target) return;

    resetUnitState(target, 10);
    resetUnitState(thrower, 0);
    const def = getUnitDef(thrower.defId);
    expect(def.strikeFrame).toBe(2);

    let guard = 0;
    while (thrower.state !== 'attack' && guard < 30) {
      sim.step(SIM_DT, true);
      guard += 1;
    }
    expect(thrower.state).toBe('attack');

    let projectileSpawns = 0;
    const seenFrames = new Set<number>([thrower.animFrame]);

    for (let i = 0; i < 40 && thrower.state === 'attack'; i++) {
      sim.drainEvents();
      sim.step(SIM_DT, true);
      if (thrower.state === 'attack') {
        seenFrames.add(thrower.animFrame);
      }

      const events = sim.drainEvents();
      const spawnedNow = events.filter((e) => e.type === 'projectile_spawn').length;
      if (spawnedNow > 0) {
        projectileSpawns += spawnedNow;
        expect(thrower.animFrame).toBe(2);
        expect(thrower.strikeTriggered).toBe(true);
      }

      if (thrower.state === 'attack' && thrower.animFrame < 2) {
        expect(projectileSpawns).toBe(0);
        expect(thrower.strikeTriggered).toBe(false);
      }
    }

    expect(seenFrames.has(0)).toBe(true);
    expect(seenFrames.has(1)).toBe(true);
    expect(seenFrames.has(2)).toBe(true);
    expect(seenFrames.has(3)).toBe(true);
    expect(projectileSpawns).toBe(1);
  });

  it('runs the full worker economy loop and applies eco_pickaxe & eco_cart upgrades accurately', () => {
    const sim = new Simulation(createConfig({ hasCenterMine: false }));

    // Team 0 starts with 1 worker; train a 2nd worker
    sim.enqueueCommand({ type: 'train_unit', team: 0, unitId: 'viking_worker' });
    sim.step(SIM_DT, true);

    const workers = sim.state.units.filter(
      (u) => u.alive && u.team === 0 && u.worker !== undefined
    );
    expect(workers.length).toBe(2);

    const phaseTransitions: Map<number, string[]> = new Map();
    for (const w of workers) {
      phaseTransitions.set(w.uid, [w.worker!.phase]);
    }

    const baseDeposits: number[] = [];
    let baseMiningTicks = 0;
    const trackedWorkerUid = workers[0].uid;
    let countingBaseMining = false;
    let baseMiningDone = false;

    // Run 18 seconds (1,080 ticks) so workers complete full loops
    for (let tick = 0; tick < 1080; tick++) {
      sim.step(SIM_DT, true);
      const events = sim.drainEvents();
      for (const ev of events) {
        if (ev.type === 'gold' && ev.team === 0 && ev.value !== undefined) {
          baseDeposits.push(ev.value);
        }
      }

      for (const w of workers) {
        const history = phaseTransitions.get(w.uid)!;
        const currentPhase = w.worker!.phase;
        if (history[history.length - 1] !== currentPhase) {
          history.push(currentPhase);
        }
      }

      const tracked = workers.find((w) => w.uid === trackedWorkerUid)!;
      if (!baseMiningDone) {
        if (tracked.worker!.phase === 'mining') {
          countingBaseMining = true;
          baseMiningTicks += 1;
        } else if (countingBaseMining) {
          baseMiningDone = true;
        }
      }
    }

    // Both workers must traverse to_mine -> mining -> to_base -> to_mine
    for (const w of workers) {
      const history = phaseTransitions.get(w.uid)!;
      const joined = history.join('->');
      expect(joined).toContain('to_mine->mining->to_base->to_mine');
    }

    // Gold earned must strictly exceed passive gold income
    const passiveExpected = PASSIVE_GOLD_PER_SEC * sim.state.elapsed;
    expect(sim.state.stats[0].goldEarned).toBeGreaterThan(passiveExpected + 100);
    expect(baseDeposits.length).toBeGreaterThanOrEqual(4);
    for (const dep of baseDeposits) {
      expect(dep).toBe(WORKER_BASE_CARRY);
    }

    // Now unlock eco_pickaxe (1.35x mining speed) and eco_cart (+18 carry cap)
    sim.enqueueCommand({ type: 'debug_resources', team: 0, gold: 500 });
    sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId: 'vik_eco_pickaxe' });
    sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId: 'vik_eco_cart' });
    sim.step(SIM_DT, true);

    expect(sim.state.teams[0].miningSpeedMult).toBeCloseTo(1.35, 5);
    expect(sim.state.teams[0].carryCapBonus).toBe(18);

    // Measure upgraded mining duration and yield on a fresh worker trip
    const w0 = workers[0];
    w0.worker!.phase = 'to_mine';
    w0.worker!.mineProgress = 0;
    w0.worker!.carriedGold = 0;

    let upgradedMiningTicks = 0;
    let inUpgradedMining = false;
    let upgradedMiningDone = false;
    const upgradedDeposits: number[] = [];

    for (let tick = 0; tick < 720; tick++) {
      sim.step(SIM_DT, true);
      const events = sim.drainEvents();
      for (const ev of events) {
        if (ev.type === 'gold' && ev.team === 0 && ev.value !== undefined) {
          upgradedDeposits.push(ev.value);
        }
      }
      if (!upgradedMiningDone) {
        const currentPhase: string = w0.worker!.phase;
        if (currentPhase === 'mining') {
          inUpgradedMining = true;
          upgradedMiningTicks += 1;
        } else if (inUpgradedMining) {
          upgradedMiningDone = true;
        }
      }
    }

    expect(baseMiningTicks).toBeGreaterThanOrEqual(Math.floor(WORKER_MINE_TIME * 60));
    expect(upgradedMiningTicks).toBeGreaterThan(0);
    expect(upgradedMiningTicks).toBeLessThan(baseMiningTicks);
    expect(upgradedMiningTicks).toBeLessThanOrEqual(
      Math.ceil((WORKER_MINE_TIME / 1.35) * 60) + 1
    );
    expect(upgradedDeposits).toContain(WORKER_BASE_CARRY + 18);
  });

  it('enforces tech tree gating and verifies base_turret & base_fortify effects', () => {
    const sim = new Simulation(createConfig());
    sim.enqueueCommand({ type: 'debug_resources', team: 0, gold: 1000, mana: 150 });
    sim.step(SIM_DT, true);

    // Locked units and spells cannot be trained or cast
    expect(sim.canTrainUnit(0, 'viking_axe_thrower').ok).toBe(false);
    expect(sim.canTrainUnit(0, 'viking_catapult').ok).toBe(false);
    expect(sim.canCastSpell(0, 'vik_rage').ok).toBe(false);
    expect(sim.canCastSpell(0, 'vik_lightning').ok).toBe(false);

    // Prerequisite gating on tier-2/3 techs
    expect(sim.canUnlockTech(0, 'vik_tech_catapult').ok).toBe(false);
    expect(sim.canUnlockTech(0, 'vik_base_fortify').ok).toBe(false);

    const unitsBefore = sim.state.units.length;
    sim.enqueueCommand({ type: 'train_unit', team: 0, unitId: 'viking_axe_thrower' });
    sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'vik_rage', targetX: 600 });
    sim.step(SIM_DT, true);
    expect(sim.state.units.length).toBe(unitsBefore);
    expect(sim.state.stats[0].spellsCast).toBe(0);

    // Unlock throwing axes & rage -> now allowed
    sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId: 'vik_tech_ranged' });
    sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId: 'vik_spell_rage' });
    sim.step(SIM_DT, true);

    expect(sim.canTrainUnit(0, 'viking_axe_thrower').ok).toBe(true);
    expect(sim.canCastSpell(0, 'vik_rage').ok).toBe(true);

    // Unlock base_turret -> arms turret and fires at approaching enemy
    expect(sim.state.teams[0].base.hasTurret).toBe(false);
    sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId: 'vik_base_turret' });
    sim.step(SIM_DT, true);
    expect(sim.state.teams[0].base.hasTurret).toBe(true);

    // Spawn approaching enemy inside TURRET_RANGE
    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 1,
      unitId: 'aztec_sun_giant',
      x: LEFT_BASE_X + TURRET_RANGE - 80,
    });
    sim.step(SIM_DT, true);

    const giant = sim.state.units.find((u) => u.defId === 'aztec_sun_giant');
    expect(giant).toBeDefined();
    if (!giant) return;
    const giantStartHp = giant.hp;

    let turretFired = false;
    for (let tick = 0; tick < 90; tick++) {
      sim.step(SIM_DT, true);
      const events = sim.drainEvents();
      if (
        events.some(
          (e) => e.type === 'projectile_spawn' && e.label === 'proj_turret_bolt'
        )
      ) {
        turretFired = true;
      }
    }

    expect(turretFired).toBe(true);
    expect(giant.hp).toBeLessThan(giantStartHp);

    // Damage base first, then unlock base_fortify -> raises maxHp by 500 & heals by 500
    sim.state.teams[0].base.hp = BASE_MAX_HP - 300;
    expect(sim.canUnlockTech(0, 'vik_base_fortify').ok).toBe(true);
    sim.enqueueCommand({ type: 'unlock_tech', team: 0, techId: 'vik_base_fortify' });
    sim.step(SIM_DT, true);

    expect(sim.state.teams[0].base.maxHp).toBe(BASE_MAX_HP + 500);
    expect(sim.state.teams[0].base.hp).toBe(BASE_MAX_HP - 300 + 500);
    expect(sim.state.teams[0].base.turretRateMult).toBeCloseTo(1.4, 5);
  });

  it('launches low-resist units airborne under knockback, lands them cleanly at y=0, and separates stacked units', () => {
    const sim = new Simulation(createConfig());
    sim.state.units.length = 0;

    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 1,
      unitId: 'aztec_jaguar',
      x: 1500,
    });
    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 0,
      unitId: 'viking_berserker',
      x: 900,
    });
    sim.enqueueCommand({
      type: 'debug_spawn',
      team: 0,
      unitId: 'viking_berserker',
      x: 900,
    });
    sim.step(SIM_DT, true);

    const jaguar = sim.state.units.find((u) => u.defId === 'aztec_jaguar');
    const berserkers = sim.state.units.filter((u) => u.defId === 'viking_berserker');
    expect(jaguar).toBeDefined();
    expect(berserkers.length).toBe(2);
    if (!jaguar) return;

    const startX = jaguar.x;
    applyDamageToUnit(sim.state, sim.rng, jaguar, 10, 'siege', 1, 220, 0);

    expect(jaguar.state).toBe('knockback');
    expect(jaguar.vy).toBeLessThan(0);

    let wentAirborne = false;
    let minY = 0;
    let landed = false;

    for (let tick = 0; tick < 120; tick++) {
      sim.step(SIM_DT, true);
      if (jaguar.y < 0) {
        wentAirborne = true;
        minY = Math.min(minY, jaguar.y);
      }
      if (wentAirborne && jaguar.state !== 'knockback') {
        landed = true;
        break;
      }
    }

    expect(wentAirborne).toBe(true);
    expect(minY).toBeLessThan(-10);
    expect(landed).toBe(true);
    expect(jaguar.y).toBe(0);
    expect(jaguar.vy).toBe(0);
    expect(jaguar.vx).toBe(0);
    expect(jaguar.x).toBeGreaterThan(startX + 20);

    // Same-team units spawned at identical X must separate via soft stacking repulsion
    const separation = Math.abs(berserkers[0].x - berserkers[1].x);
    expect(separation).toBeGreaterThan(5);
  });

  it('resolves all 15 faction spells cleanly with expected gameplay state changes', () => {
    expect(SPELLS.length).toBe(15);
    const testedSpellIds = new Set<string>();

    function setupSpellArena(playerFaction: FactionId, enemyFaction: FactionId): Simulation {
      const sim = new Simulation(
        createConfig({ playerFaction, enemyFaction, seed: 777 })
      );
      sim.state.units.length = 0;
      sim.enqueueCommand({ type: 'debug_unlock_all', team: 0 });
      sim.enqueueCommand({ type: 'debug_resources', team: 0, gold: 500, mana: 150 });
      sim.step(SIM_DT, true);
      return sim;
    }

    function freezeUnitCombat(u: UnitEntity): void {
      u.attackCooldownTimer = 30;
    }

    // ---- VIKINGS (5 spells) ----
    // 1. vik_heal
    {
      const sim = setupSpellArena('vikings', 'aztecs');
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'viking_shieldbearer', x: 1000 });
      sim.step(SIM_DT, true);
      const ally = sim.state.units[0];
      ally.hp = 100;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'vik_heal', targetX: ally.x });
      stepTicks(sim, 35, true);
      expect(ally.hp).toBeGreaterThan(100);
      expect(sim.state.zones.some((z) => z.spellId === 'vik_heal')).toBe(true);
      testedSpellIds.add('vik_heal');
    }

    // 2. vik_rage
    {
      const sim = setupSpellArena('vikings', 'aztecs');
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'viking_berserker', x: 1000 });
      sim.step(SIM_DT, true);
      const ally = sim.state.units[0];
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'vik_rage', targetX: ally.x });
      stepTicks(sim, 5, true);
      expect(ally.status.rageTimer).toBeGreaterThan(0);
      expect(sim.state.zones.some((z) => z.spellId === 'vik_rage')).toBe(true);
      testedSpellIds.add('vik_rage');
    }

    // 3. vik_frost
    {
      const sim = setupSpellArena('vikings', 'aztecs');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'aztec_sun_giant', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'vik_frost', targetX: enemy.x - 20 });
      stepTicks(sim, 40, true);
      expect(enemy.hp).toBeLessThan(hpBefore);
      expect(enemy.status.slowTimer).toBeGreaterThan(0);
      expect(enemy.status.brittleTimer).toBeGreaterThan(0);
      expect(sim.state.zones.some((z) => z.spellId === 'vik_frost')).toBe(true);
      testedSpellIds.add('vik_frost');
    }

    // 4. vik_lightning
    {
      const sim = setupSpellArena('vikings', 'aztecs');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'aztec_sun_giant', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'vik_lightning', targetX: enemy.x - 40 });
      stepTicks(sim, 55, true);
      expect(enemy.hp).toBeLessThan(hpBefore - 80);
      expect(enemy.status.stunTimer).toBeGreaterThan(0);
      testedSpellIds.add('vik_lightning');
    }

    // 5. vik_boulder
    {
      const sim = setupSpellArena('vikings', 'aztecs');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'aztec_sun_giant', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'vik_boulder', targetX: enemy.x });
      sim.step(SIM_DT, true);
      expect(sim.state.boulders.some((b) => b.spellId === 'vik_boulder')).toBe(true);
      stepTicks(sim, 60, true);
      expect(enemy.hp).toBeLessThan(hpBefore);
      testedSpellIds.add('vik_boulder');
    }

    // ---- AZTECS (5 spells) ----
    // 6. azt_heal (heals + cleanses poison & slow)
    {
      const sim = setupSpellArena('aztecs', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'aztec_sun_giant', x: 1000 });
      sim.step(SIM_DT, true);
      const ally = sim.state.units[0];
      ally.hp = 200;
      ally.status.poisonTimer = 4;
      ally.status.poisonDps = 9;
      ally.status.slowTimer = 4;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'azt_heal', targetX: ally.x });
      stepTicks(sim, 5, true);
      expect(ally.hp).toBeGreaterThan(200);
      expect(ally.status.poisonTimer).toBe(0);
      expect(ally.status.slowTimer).toBe(0);
      testedSpellIds.add('azt_heal');
    }

    // 7. azt_poison
    {
      const sim = setupSpellArena('aztecs', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'viking_shieldbearer', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'azt_poison', targetX: enemy.x - 20 });
      stepTicks(sim, 120, true);
      expect(enemy.status.poisonTimer).toBeGreaterThan(0);
      expect(enemy.status.slowTimer).toBeGreaterThan(0);
      expect(enemy.hp).toBeLessThan(hpBefore);
      testedSpellIds.add('azt_poison');
    }

    // 8. azt_sacrifice
    {
      const sim = setupSpellArena('aztecs', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'aztec_jaguar', x: 1000 });
      sim.step(SIM_DT, true);
      const ally = sim.state.units[0];
      sim.state.teams[0].mana = 50;
      const goldBefore = sim.state.teams[0].gold;
      const manaBefore = sim.state.teams[0].mana;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'azt_sacrifice', targetX: ally.x });
      sim.step(SIM_DT, true);
      expect(ally.alive).toBe(false);
      expect(sim.state.teams[0].gold).toBeGreaterThanOrEqual(goldBefore + 110);
      expect(sim.state.teams[0].mana).toBeGreaterThan(manaBefore + 25);
      testedSpellIds.add('azt_sacrifice');
    }

    // 9. azt_skeletons
    {
      const sim = setupSpellArena('aztecs', 'vikings');
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'azt_skeletons', targetX: 1400 });
      stepTicks(sim, 45, true);
      const skeletons = sim.state.units.filter(
        (u) => u.alive && u.team === 0 && u.defId === 'aztec_skeleton' && u.isSummon
      );
      expect(skeletons.length).toBe(3);
      testedSpellIds.add('azt_skeletons');
    }

    // 10. azt_boulder
    {
      const sim = setupSpellArena('aztecs', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'viking_berserker', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'azt_boulder', targetX: enemy.x });
      sim.step(SIM_DT, true);
      expect(sim.state.boulders.some((b) => b.spellId === 'azt_boulder')).toBe(true);
      let sawKnockbackOrKill = false;
      for (let t = 0; t < 60; t++) {
        sim.step(SIM_DT, true);
        if (enemy.state === 'knockback' || !enemy.alive) {
          sawKnockbackOrKill = true;
        }
      }
      expect(enemy.hp).toBeLessThan(hpBefore);
      expect(sawKnockbackOrKill).toBe(true);
      testedSpellIds.add('azt_boulder');
    }

    // ---- CHINESE (5 spells) ----
    // 11. chi_heal
    {
      const sim = setupSpellArena('chinese', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'chinese_monk', x: 1000 });
      sim.step(SIM_DT, true);
      const ally = sim.state.units[0];
      ally.hp = 40;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'chi_heal', targetX: ally.x });
      stepTicks(sim, 90, true);
      expect(ally.hp).toBeGreaterThan(75);
      testedSpellIds.add('chi_heal');
    }

    // 12. chi_slow
    {
      const sim = setupSpellArena('chinese', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'viking_shieldbearer', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'chi_slow', targetX: enemy.x - 20 });
      stepTicks(sim, 35, true);
      expect(enemy.hp).toBeLessThan(hpBefore);
      expect(enemy.status.slowTimer).toBeGreaterThan(0);
      testedSpellIds.add('chi_slow');
    }

    // 13. chi_clone
    {
      const sim = setupSpellArena('chinese', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'chinese_ninja', x: 1000 });
      sim.enqueueCommand({ type: 'debug_spawn', team: 0, unitId: 'chinese_monk', x: 1040 });
      sim.step(SIM_DT, true);
      for (const u of sim.state.units) freezeUnitCombat(u);
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'chi_clone', targetX: 1020 });
      sim.step(SIM_DT, true);
      const clones = sim.state.units.filter((u) => u.alive && u.team === 0 && u.isClone);
      expect(clones.length).toBe(2);
      const ninjaClone = clones.find((c) => c.defId === 'chinese_ninja');
      expect(ninjaClone).toBeDefined();
      expect(ninjaClone!.maxHp).toBeLessThan(getUnitDef('chinese_ninja').maxHp);
      testedSpellIds.add('chi_clone');
    }

    // 14. chi_fireworks (4-wave barrage)
    {
      const sim = setupSpellArena('chinese', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'viking_shieldbearer', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'chi_fireworks', targetX: enemy.x - 50 });
      sim.step(SIM_DT, true);
      const pending = sim.state.pendingStrikes.find((p) => p.spellId === 'chi_fireworks');
      expect(pending?.waveCount).toBe(4);

      let impacts = 0;
      for (let t = 0; t < 130; t++) {
        sim.step(SIM_DT, true);
        const events = sim.drainEvents();
        impacts += events.filter(
          (e) => e.type === 'spell_impact' && e.spellId === 'chi_fireworks'
        ).length;
      }
      expect(impacts).toBe(4);
      expect(enemy.hp).toBeLessThan(hpBefore);
      testedSpellIds.add('chi_fireworks');
    }

    // 15. chi_dragon
    {
      const sim = setupSpellArena('chinese', 'vikings');
      sim.enqueueCommand({ type: 'debug_spawn', team: 1, unitId: 'viking_berserker', x: 1600 });
      sim.step(SIM_DT, true);
      const enemy = sim.state.units[0];
      const hpBefore = enemy.hp;
      sim.enqueueCommand({ type: 'cast_spell', team: 0, spellId: 'chi_dragon', targetX: enemy.x });
      sim.step(SIM_DT, true);
      expect(sim.state.boulders.some((b) => b.spellId === 'chi_dragon')).toBe(true);
      let sawKnockbackOrKill = false;
      for (let t = 0; t < 60; t++) {
        sim.step(SIM_DT, true);
        if (enemy.state === 'knockback' || !enemy.alive) {
          sawKnockbackOrKill = true;
        }
      }
      expect(enemy.hp).toBeLessThan(hpBefore);
      expect(sawKnockbackOrKill).toBe(true);
      testedSpellIds.add('chi_dragon');
    }

    // Confirm 100% coverage of all 15 spells in SPELLS
    for (const spell of SPELLS) {
      expect(testedSpellIds.has(spell.id), `Spell not tested: ${spell.id}`).toBe(true);
    }
  });

  it('stays well under the 2.0 ms/tick performance budget during dense 30+ unit combat', () => {
    const sim = new Simulation(
      createConfig({
        playerFaction: 'vikings',
        enemyFaction: 'chinese',
        seed: 2027,
        playerIsAI: true,
      })
    );

    sim.enqueueCommand({ type: 'debug_unlock_all', team: 0 });
    sim.enqueueCommand({ type: 'debug_unlock_all', team: 1 });
    sim.enqueueCommand({ type: 'debug_resources', team: 0, gold: 5000, mana: 150 });
    sim.enqueueCommand({ type: 'debug_resources', team: 1, gold: 5000, mana: 150 });

    const team0Roster = [
      'viking_berserker',
      'viking_axe_thrower',
      'viking_shieldbearer',
      'viking_valkyrie',
      'viking_catapult',
    ];
    const team1Roster = [
      'chinese_monk',
      'chinese_rocketeer',
      'chinese_ninja',
      'chinese_sage',
      'chinese_cannon',
    ];

    for (let i = 0; i < 18; i++) {
      sim.enqueueCommand({
        type: 'debug_spawn',
        team: 0,
        unitId: team0Roster[i % team0Roster.length],
        x: 1350 + (i % 6) * 45,
      });
      sim.enqueueCommand({
        type: 'debug_spawn',
        team: 1,
        unitId: team1Roster[i % team1Roster.length],
        x: 1750 + (i % 6) * 45,
      });
    }

    sim.step(SIM_DT, false);
    const initialUnits = sim.state.units.filter((u) => u.alive).length;
    expect(initialUnits).toBeGreaterThanOrEqual(36);

    const ticks = 600;
    const t0 = performance.now();
    for (let i = 0; i < ticks; i++) {
      sim.step(SIM_DT, false);
      sim.drainEvents();
    }
    const elapsedMs = performance.now() - t0;
    const avgTickMs = elapsedMs / ticks;

    console.info(
      `[PERF] Dense ${initialUnits}-unit battle: ${ticks} ticks in ${elapsedMs.toFixed(2)} ms (avg ${avgTickMs.toFixed(4)} ms/tick)`
    );

    expect(avgTickMs).toBeLessThan(2.0);
  });
});
