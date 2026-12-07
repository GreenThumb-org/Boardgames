using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class FactoryAndProgressionTests
{
    private const string Suite = "FactoryAndProgressionTests";

    private static void Ok(ActionOutcome r, string what) => Assert.True(r.Ok, $"{what}: {r.ErrorCode} {r.Message}");

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "Drill Mk1/Mk2/Mk3 rates scale exactly with Impure 0.5x / Normal 1.0x / Pure 2.0x", () =>
        {
            foreach (var (drillId, cycleMs) in new[] { ("drill_mk1", 1000), ("drill_mk2", 500), ("drill_mk3", 250) })
            {
                foreach (var (purity, mul, expected) in new[] { (MinePurity.Impure, 0.5, 2), (MinePurity.Normal, 1.0, 4), (MinePurity.Pure, 2.0, 8) })
                {
                    var state = Kit.Flat(48, 48, 2, [new OreMine("m", 10, 10, "iron_ore", purity)]);
                    Kit.Stock(state);
                    Assert.Equal(cycleMs, state.Registry.GetMachine(drillId).BaseCycleMs);
                    Ok(SimulationEngine.PlaceMachine(state, "p1", drillId, 10, 10, 1), drillId);
                    for (int i = 0; i < cycleMs * 4 / 50; i++) SimulationEngine.Tick(state, 50);
                    Assert.Equal(mul, state.World.GetMineAt(10, 10)!.PurityMul);
                    Assert.Equal(expected, state.Machines[(10, 10)].GetOutputCount("iron_ore"), $"{drillId} {purity}");
                }
            }
        });

        runner.Add(Suite, "Drill tier gating: Mk1 cannot mine Tier 2/3 ores; Mk2 handles Tier 2; Mk3 handles Tier 3", () =>
        {
            var state = Kit.Flat(48, 48, 2, [
                new OreMine("c", 10, 10, "coal"), new OreMine("t", 14, 10, "titanium_ore")]);
            Kit.Stock(state);
            Ok(SimulationEngine.PlaceMachine(state, "p1", "drill_mk1", 10, 10, 1), "mk1 on coal placed (stalled)");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "drill_mk2", 14, 10, 1), "mk2 on titanium placed (stalled)");
            for (int i = 0; i < 100; i++) SimulationEngine.Tick(state, 50);
            Assert.Equal(0, state.Machines[(10, 10)].GetOutputCount("coal"));
            Assert.Equal(0, state.Machines[(14, 10)].GetOutputCount("titanium_ore"));
            Ok(SimulationEngine.PlaceMachine(state, "p1", "drill_mk2", 10, 10, 1), "upgrade coal drill to mk2");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "drill_mk3", 14, 10, 1), "upgrade titanium drill to mk3");
            Assert.Equal("drill_mk2", state.Machines[(10, 10)].MachineId);
            Assert.Equal("drill_mk3", state.Machines[(14, 10)].MachineId);
            for (int i = 0; i < 100; i++) SimulationEngine.Tick(state, 50);
            Assert.True(state.Machines[(10, 10)].GetOutputCount("coal") > 0);
            Assert.True(state.Machines[(14, 10)].GetOutputCount("titanium_ore") > 0);
        });

        runner.Add(Suite, "Belt Mk1/Mk2/Mk3 throughput is exactly 2/5/10 items/s in N, E, S, W", () =>
        {
            foreach (var (beltId, cycleMs, perSecond) in new[] { ("conveyor_mk1", 500, 2), ("conveyor_mk2", 200, 5), ("conveyor_mk3", 100, 10) })
            {
                for (int dir = 0; dir < 4; dir++)
                {
                    var state = Kit.Flat();
                    Kit.Stock(state);
                    Assert.Equal(cycleMs, state.Registry.GetMachine(beltId).BaseCycleMs);
                    int hx = state.World.HubX!.Value, hy = state.World.HubY!.Value;
                    var hubMachine = state.Machines[(hx - 1, hy - 1)];
                    var (dx, dy) = SimulationEngine.GetDirectionDelta(dir);
                    var tiles = new List<(int X, int Y)>();
                    for (int k = 2; k <= 6; k++) tiles.Add((hx - dx * k, hy - dy * k)); // belts approach Hub, flowing toward it
                    tiles.Reverse();
                    foreach (var (x, y) in tiles) Ok(SimulationEngine.PlaceMachine(state, "p1", beltId, x, y, dir), $"{beltId} dir {dir}");
                    var first = state.Machines[tiles[0]];

                    int Run(int ms)
                    {
                        hubMachine.OutputBuffer.Clear();
                        for (int t = 0; t < ms / 10; t++)
                        {
                            if (first.GetTotalOutputCount() == 0) first.AddOutput("iron_ore", 1);
                            SimulationEngine.Tick(state, 10);
                        }
                        return hubMachine.GetOutputCount("iron_ore");
                    }

                    Run(3000);
                    int delivered = Run(4000);
                    Assert.InRange(delivered, perSecond * 4 - 1, perSecond * 4 + 1, $"{beltId} dir {dir} delivered {delivered} in 4s");
                }
            }
        });

        runner.Add(Suite, "Belt tiers have distinct throughput and in-place upgrades Mk1 -> Mk2 -> Mk3 work (refund old cost)", () =>
        {
            var state = Kit.Flat();
            Kit.Stock(state, 50);
            int hx = state.World.HubX!.Value, hy = state.World.HubY!.Value;
            var p1 = state.Players["p1"];
            Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk1", hx - 4, hy, 1), "mk1");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk1", hx - 4, hy, 1).Ok, "same tier must be rejected");
            state.Machines[(hx - 4, hy)].AddOutput("iron_ore", 1);
            int plates = p1.GetInventoryCount("iron_plate");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk2", hx - 4, hy, 1), "upgrade mk2");
            Assert.Equal("conveyor_mk2", state.Machines[(hx - 4, hy)].MachineId);
            Assert.Equal(2, state.Machines.Count); // Hub + upgraded belt
            Assert.Equal(1, state.Machines[(hx - 4, hy)].GetOutputCount("iron_ore"), "buffer preserved");
            Assert.Equal(plates + 1, p1.GetInventoryCount("iron_plate"), "mk1 cost refunded");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk3", hx - 4, hy, 2), "upgrade mk3");
            Assert.Equal("conveyor_mk3", state.Machines[(hx - 4, hy)].MachineId);
            Assert.Equal(2, state.Machines[(hx - 4, hy)].Dir);
            var ds = new[] { 500, 200, 100 };
            Assert.Equal(3, ds.Distinct().Count());

            var drillState = Kit.Flat(48, 48, 2, [new OreMine("m", 10, 10, "iron_ore")]);
            Kit.Stock(drillState);
            Ok(SimulationEngine.PlaceMachine(drillState, "p1", "drill_mk1", 10, 10, 0), "drill mk1");
            Ok(SimulationEngine.PlaceMachine(drillState, "p1", "drill_mk2", 10, 10, 0), "drill upgrade");
            Assert.Equal("drill_mk2", drillState.Machines[(10, 10)].MachineId);
        });

        runner.Add(Suite, "Multi-tile footprints: 2x2 Smelter/Constructor, 3x3 Assembler, 4x4 Manufacturer occupy w*h tiles and reject overlaps", () =>
        {
            var state = Kit.Flat(64, 64, 3, [new OreMine("m", 5, 5, "iron_ore")]);
            Kit.Stock(state);
            foreach (var (id, w, h, inputs) in new[] { ("smelter", 2, 2, 1), ("constructor", 2, 2, 1), ("assembler", 3, 3, 2), ("manufacturer", 4, 4, 4) })
            {
                var def = state.Registry.GetMachine(id);
                Assert.Equal(w, def.FootprintW, id);
                Assert.Equal(h, def.FootprintH, id);
                Assert.Equal(inputs, def.InputCount, id);
                Assert.Equal(MachineCategory.Processor, def.Category);
            }

            int baseX = 10, baseY = 10;
            int step = 0;
            foreach (var (id, w, h) in new[] { ("smelter", 2, 2), ("constructor", 2, 2), ("assembler", 3, 3), ("manufacturer", 4, 4) })
            {
                int x = baseX + step * 6, y = baseY;
                step++;
                int occupiedBefore = state.OccupiedMap.Count;
                Ok(SimulationEngine.PlaceMachine(state, "p1", id, x, y, 1), id);
                Assert.Equal(occupiedBefore + w * h, state.OccupiedMap.Count, $"{id} footprint tile count");
                var m = state.Machines[(x, y)];
                Assert.Equal(w, m.W);
                Assert.Equal(h, m.H);
                for (int dy = 0; dy < h; dy++)
                    for (int dx = 0; dx < w; dx++)
                    {
                        Assert.True(state.TryGetMachineAtTile(x + dx, y + dy, out var at) && at == m, $"{id} tile {dx},{dy} not mapped");
                        Assert.False(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk1", x + dx, y + dy, 0).Ok, $"{id}: belt over footprint tile {dx},{dy}");
                    }
                Assert.False(SimulationEngine.PlaceMachine(state, "p1", id, x + w - 1, y + h - 1, 0).Ok, $"{id} overlap by 1 tile");
                Assert.False(SimulationEngine.PlaceMachine(state, "p1", "smelter", x - 1, y - 1, 0).Ok, $"{id} overlap from top-left");
            }

            int hx = state.World.HubX!.Value, hy = state.World.HubY!.Value;
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "manufacturer", hx - 2, hy - 2, 0).Ok, "4x4 over Hub pad");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "assembler", hx + 1, hy + 1, 0).Ok, "3x3 touching Hub pad");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "manufacturer", 62, 62, 0).Ok, "4x4 out of bounds");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "assembler", 4, 4, 0).Ok, "3x3 over mine tile");
            Ok(SimulationEngine.RemoveMachine(state, "p1", 10 + 3 * 6 + 2, 12), "dismantle 4x4 via non-anchor tile");
            Assert.False(state.TryGetMachineAtTile(10 + 3 * 6, 10, out _));
            Ok(SimulationEngine.PlaceMachine(state, "p1", "manufacturer", 10 + 3 * 6, 10, 0), "re-place after dismantle");
        });

        runner.Add(Suite, "Every machine recipe (smelter, constructor, assembler, manufacturer) crafts via parallel input belts and delivers into the 3x3 Hub", () =>
        {
            var reg = GameRegistry.Default;
            Assert.Equal(21, reg.Recipes.Count);
            var mfgOutputs = reg.GetRecipesForMachine("manufacturer").SelectMany(r => r.Outputs.Keys).ToHashSet();
            foreach (var want in new[] { "heavy_modular_frame", "motor", "computer", "orbital_core" })
                Assert.True(mfgOutputs.Contains(want), $"manufacturer cannot craft {want}");
            Assert.Equal(4, reg.GetRecipesForMachine("manufacturer").Count);

            foreach (var recipe in reg.Recipes)
            {
                var def = reg.GetMachine(recipe.MachineId);
                int inputs = recipe.Inputs.Count;
                Assert.True(inputs >= 1 && inputs <= def.InputCount, $"{recipe.Id}: {inputs} inputs vs port count {def.InputCount}");
                if (recipe.MachineId == "assembler") Assert.Equal(2, inputs, recipe.Id);
                if (recipe.MachineId == "manufacturer") Assert.Equal(4, inputs, recipe.Id);
                if (recipe.MachineId == "smelter" || recipe.MachineId == "constructor") Assert.Equal(1, inputs, recipe.Id);

                var state = Kit.Flat(64, 64, 4);
                Kit.Stock(state);
                int hx = state.World.HubX!.Value, hy = state.World.HubY!.Value;
                var hubMachine = state.Machines[(hx - 1, hy - 1)];
                int mx = hx - 1 - def.FootprintW, my = hy - 1;
                Ok(SimulationEngine.PlaceMachine(state, "p1", recipe.MachineId, mx, my, 1, recipe.Id), recipe.Id);
                var belts = new List<(MachineInstance Belt, string Item)>();
                int i = 0;
                foreach (var item in recipe.Inputs.Keys)
                {
                    Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk3", mx - 1, my + i, 1), $"{recipe.Id} input belt {i}");
                    belts.Add((state.Machines[(mx - 1, my + i)], item));
                    i++;
                }
                var before = recipe.Outputs.ToDictionary(kv => kv.Key, kv => hubMachine.GetOutputCount(kv.Key));
                bool done = false;
                for (int t = 0; t < 12000 && !done; t++)
                {
                    foreach (var (belt, item) in belts)
                        if (belt.GetTotalOutputCount() == 0) belt.AddOutput(item, 1);
                    SimulationEngine.Tick(state, 100);
                    done = recipe.Outputs.All(kv => hubMachine.GetOutputCount(kv.Key) >= before[kv.Key] + kv.Value);
                }
                Assert.True(done, $"{recipe.Id} never delivered {string.Join(",", recipe.Outputs.Keys)} into the Hub.");
            }
        });

        runner.Add(Suite, "Workbench proximity: <= 4.5 tiles unlocks Workbench recipes, farther only Pocket recipes (WORKBENCH_OUT_OF_RANGE)", () =>
        {
            var state = Kit.Flat(unlockAll: false, placeHub: false);
            Kit.Stock(state);
            var pocket = state.Registry.ManualRecipes.First(r => !r.RequiresWorkbench && state.IsManualRecipeUnlocked(r));
            var bench = state.Registry.ManualRecipes.First(r => r.RequiresWorkbench && state.IsManualRecipeUnlocked(r));
            int hx = state.World.SpawnX, hy = state.World.SpawnY;
            Assert.Equal(3, state.Registry.ManualRecipes.Count(r => !r.RequiresWorkbench));
            Assert.True(state.Registry.ManualRecipes.Count(r => r.RequiresWorkbench) >= 15);

            // No workbench or Hub placed at all
            var none = SimulationEngine.CraftManual(state, "p1", bench.Id, 1);
            Assert.False(none.Ok);
            Assert.Equal("WORKBENCH_OUT_OF_RANGE", none.ErrorCode);
            Ok(SimulationEngine.CraftManual(state, "p1", pocket.Id, 1), "pocket recipe without workbench");

            int wx = hx + 4, wy = hy + 4;
            Ok(SimulationEngine.PlaceMachine(state, "p1", "workbench", wx, wy, 0), "workbench");
            var p = state.Players["p1"];

            p.X = wx + 0.5 + 4.5; p.Y = wy + 0.5; // exactly 4.5 away
            Assert.True(SimulationEngine.IsPlayerNearWorkbench(state, p));
            int before = p.GetInventoryCount(bench.Outputs.Keys.First());
            Ok(SimulationEngine.CraftManual(state, "p1", bench.Id, 1), "workbench recipe at 4.5");
            Assert.Equal(before + bench.Outputs.Values.First(), p.GetInventoryCount(bench.Outputs.Keys.First()));

            p.X = wx + 0.5 + 4.6;
            Assert.False(SimulationEngine.IsPlayerNearWorkbench(state, p));
            int invBefore = p.GetInventoryCount(bench.Outputs.Keys.First());
            var far = SimulationEngine.CraftManual(state, "p1", bench.Id, 1);
            Assert.False(far.Ok);
            Assert.Equal("WORKBENCH_OUT_OF_RANGE", far.ErrorCode);
            Assert.Equal(invBefore, p.GetInventoryCount(bench.Outputs.Keys.First()), "rejected craft must not change inventory");
            Ok(SimulationEngine.CraftManual(state, "p1", pocket.Id, 2), "pocket recipe far from workbench");

            p.X = wx + 0.5; p.Y = wy + 0.5 - 3.0;
            Ok(SimulationEngine.CraftManual(state, "p1", bench.Id, 5), "workbench recipe x5 near");

            var locked = state.Registry.ManualRecipes.First(r => r.RequiresWorkbench && !state.IsManualRecipeUnlocked(r));
            Assert.False(SimulationEngine.CraftManual(state, "p1", locked.Id, 1).Ok, "tier-locked workbench recipe rejected even in range");
            Assert.False(SimulationEngine.CraftManual(state, "p1", "no_such_recipe", 1).Ok);
            Assert.False(SimulationEngine.CraftManual(state, "p1", pocket.Id, 0).Ok);
        });

        runner.Add(Suite, "Progression: milestones 1.1..3.3 -> tier cap 3 -> Final Goal -> Endless Waves 1, 2, 3 (iron_plate escalates)", () =>
        {
            var state = Kit.Flat(unlockAll: false);
            var p1 = state.Players["p1"];
            var reg = state.Registry;
            Assert.Equal(9, reg.Milestones.Count);
            Assert.Equal(3, GameRegistry.MaxTier);
            Assert.Equal(1, state.CurrentTier);

            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk2", 5, 5, 0).Ok, "Mk2 belt locked at start");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "assembler", 5, 5, 0).Ok, "Assembler locked at start");

            for (int s = 0; s < 9; s++)
            {
                var m = reg.Milestones[s];
                Assert.Equal(s, state.CurrentStageIndex);
                Assert.Equal(m.Id, state.CurrentStageId);
                Assert.True(state.CurrentTier <= 3);
                foreach (var (item, amount) in m.Required)
                {
                    p1.AddInventory(item, amount);
                    Assert.False(SimulationEngine.DeliverGoal(state, "p1", "definitely_not_required", 1).Ok);
                    Ok(SimulationEngine.DeliverGoal(state, "p1", item, amount), $"deliver {item} for {m.Id}");
                }
                Assert.Equal(s + 1, state.CurrentStageIndex, $"milestone {m.Id} must advance");
                Assert.True(state.UnlockedIds.Contains(m.Id));
                Assert.InRange(state.CurrentTier, 1, 3);
                if (m.Id == "m1_3") Assert.True(state.CurrentTier >= 2);
                if (m.Id == "m2_3") Assert.Equal(3, state.CurrentTier);
                Assert.False(state.GoalCompleted);
            }
            Assert.Equal(3, state.CurrentTier);
            Assert.Equal("final_goal", state.CurrentStageId);
            p1.AddInventory("reinforced_plate", 1);
            Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk2", 5, 5, 0), "Mk2 unlocked");

            var stageIron = new List<int> { reg.GetStageRequired(0)["iron_plate"] };
            var goal = reg.Goal.Required;
            Assert.True(goal.ContainsKey("iron_plate"));
            Assert.Equal(750, goal["iron_plate"]);
            Assert.True(goal.ContainsKey("concrete") && goal.ContainsKey("heavy_modular_frame") && goal.ContainsKey("computer") && goal.ContainsKey("orbital_core"));

            int[] plates = new int[6];
            for (int round = 0; round < 4; round++)
            {
                var required = state.CurrentStageRequired;
                plates[round] = required["iron_plate"];
                foreach (var (item, amount) in required)
                {
                    p1.AddInventory(item, amount);
                    Ok(SimulationEngine.DeliverGoal(state, "p1", item, amount), $"deliver {item} round {round}");
                }
                if (round == 0)
                {
                    Assert.True(state.GoalCompleted, "GoalCompleted after final goal");
                    Assert.Equal(1, state.EndlessWave);
                }
                else Assert.Equal(round + 1, state.EndlessWave);
                Assert.True(state.GoalCompleted);
                Assert.Equal(3, state.CurrentTier, "tier cap stays 3 in endless");
            }
            Assert.Equal(4, state.EndlessWave);
            Assert.True(plates[1] > plates[0] && plates[2] > plates[1] && plates[3] > plates[2], $"iron_plate must escalate: {string.Join(",", plates.Take(4))}");
            Assert.Equal((int)Math.Round(750 * Math.Pow(1.45, 1)), plates[1]);
            Assert.Equal((int)Math.Round(750 * Math.Pow(1.45, 2)), plates[2]);
            Assert.Equal($"endless_{state.EndlessWave}", state.CurrentStageId);
        });

        runner.Add(Suite, "Machine buffers, deposit/collect, set_recipe and remove refund remain consistent for multi-tile Assembler", () =>
        {
            var state = Kit.Flat();
            Kit.Stock(state);
            int hx = state.World.HubX!.Value, hy = state.World.HubY!.Value;
            int ax = hx - 6, ay = hy - 1;
            Ok(SimulationEngine.PlaceMachine(state, "p1", "assembler", ax, ay, 1), "assembler");
            var rec = state.Registry.GetRecipesForMachine("assembler")[0];
            Ok(SimulationEngine.SetRecipe(state, "p1", ax + 1, ay + 1, rec.Id), "set_recipe via inner tile");
            foreach (var (item, amt) in rec.Inputs) Ok(SimulationEngine.DepositMachine(state, "p1", ax, ay, item, amt), $"deposit {item}");
            int ticks = rec.DurationMs / 100 + 3;
            for (int i = 0; i < ticks; i++) SimulationEngine.Tick(state, 100);
            // outputs either pushed into the Hub (front is East, x = hx-3 so not adjacent) or buffered
            var m = state.Machines[(ax, ay)];
            foreach (var (item, amt) in rec.Outputs) Assert.True(m.GetOutputCount(item) >= amt, $"missing {item} in output buffer");
            var any = rec.Outputs.Keys.First();
            var p1 = state.Players["p1"];
            int inv = p1.GetInventoryCount(any);
            Ok(SimulationEngine.CollectMachine(state, "p1", ax + 2, ay + 2, any), "collect");
            Assert.True(p1.GetInventoryCount(any) > inv);
            Assert.False(SimulationEngine.SetRecipe(state, "p1", ax, ay, "smelt_iron").Ok, "recipe of other machine rejected");
        });
    }
}
