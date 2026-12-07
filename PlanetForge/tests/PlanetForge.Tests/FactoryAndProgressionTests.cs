using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class FactoryAndProgressionTests
{
    private const string Suite = "FactoryAndProgressionTests";

    private static GameState CreateTestArena(params OreMine[] mines)
    {
        var biomes = new byte[24 * 24];
        var explored = new bool[24 * 24];
        var world = new WorldMap(24, 24, 12, 12, 777, biomes, explored, mines);
        world.RevealAround(12, 12, 2);
        var state = new GameState(world);
        state.AddOrReconnectPlayer("p1", "Engineer", 0);
        return state;
    }

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "Manual extraction respects DrillTier.MaxOreTier and scales yield Mk1..Mk4", () =>
        {
            var ironMine = new OreMine("m_iron", 13, 12, "iron_ore", 100);
            var siliconMine = new OreMine("m_silicon", 11, 12, "silicon_ore", 100);
            var titaniumMine = new OreMine("m_titanium", 12, 13, "titanium_ore", 100);
            var quantumMine = new OreMine("m_quantum", 12, 11, "quantum_crystal", 100);

            var state = CreateTestArena(ironMine, siliconMine, titaniumMine, quantumMine);
            long nowMs = 10_000;

            // Mk1: can mine iron_ore (yield 1), cannot mine silicon_ore
            var mk1Silicon = SimulationEngine.Mine(state, "p1", 11, 12, nowMs);
            Assert.False(mk1Silicon.Ok);
            Assert.Equal(SimulationEngine.ErrorDrillTierTooLow, mk1Silicon.ErrorCode);

            var mk1Iron = SimulationEngine.Mine(state, "p1", 13, 12, nowMs);
            Assert.True(mk1Iron.Ok);
            Assert.Equal(1, state.GetInventoryCount("iron_ore"));
            Assert.Equal(99, ironMine.RemainingOre);

            // Cooldown enforced before 500ms
            var tooFast = SimulationEngine.Mine(state, "p1", 13, 12, nowMs + 200);
            Assert.False(tooFast.Ok);
            Assert.Equal(SimulationEngine.ErrorCooldownActive, tooFast.ErrorCode);

            // Upgrade to Mk2 (cost: 8 iron_plate, 8 copper_wire; starter has 16 iron_plate, 10 copper_wire)
            var upg2 = SimulationEngine.UpgradeDrill(state, "p1");
            Assert.True(upg2.Ok, upg2.Message);
            Assert.Equal(2, state.DrillTier);

            nowMs += 600;
            var mk2Silicon = SimulationEngine.Mine(state, "p1", 11, 12, nowMs);
            Assert.True(mk2Silicon.Ok, mk2Silicon.Message);
            Assert.Equal(2, state.GetInventoryCount("silicon_ore"));
            Assert.Equal(98, siliconMine.RemainingOre);

            // Mk2 still cannot mine titanium_ore (tier 3)
            nowMs += 600;
            var mk2Titanium = SimulationEngine.Mine(state, "p1", 12, 13, nowMs);
            Assert.False(mk2Titanium.Ok);
            Assert.Equal(SimulationEngine.ErrorDrillTierTooLow, mk2Titanium.ErrorCode);

            // Upgrade to Mk3 (cost: 8 reinforced_frame, 4 circuit_board)
            state.AddInventory("reinforced_frame", 8);
            state.AddInventory("circuit_board", 4);
            var upg3 = SimulationEngine.UpgradeDrill(state, "p1");
            Assert.True(upg3.Ok, upg3.Message);
            Assert.Equal(3, state.DrillTier);

            nowMs += 600;
            var mk3Titanium = SimulationEngine.Mine(state, "p1", 12, 13, nowMs);
            Assert.True(mk3Titanium.Ok, mk3Titanium.Message);
            Assert.Equal(3, state.GetInventoryCount("titanium_ore"));
            Assert.Equal(97, titaniumMine.RemainingOre);

            // Upgrade to Mk4 (cost: 4 servo_motor, 6 circuit_board)
            state.AddInventory("servo_motor", 4);
            state.AddInventory("circuit_board", 6);
            var upg4 = SimulationEngine.UpgradeDrill(state, "p1");
            Assert.True(upg4.Ok, upg4.Message);
            Assert.Equal(4, state.DrillTier);

            nowMs += 600;
            var mk4Quantum = SimulationEngine.Mine(state, "p1", 12, 11, nowMs);
            Assert.True(mk4Quantum.Ok, mk4Quantum.Message);
            Assert.Equal(4, state.GetInventoryCount("quantum_crystal"));
            Assert.Equal(96, quantumMine.RemainingOre);
        });

        runner.Add(Suite, "Machine tier upgrades unlock higher machines and speed up recipe cycles across tiers 1..4", () =>
        {
            var siliconMine = new OreMine("m_sil", 4, 4, "silicon_ore", 50);
            var state = CreateTestArena(siliconMine);
            state.AddInventory("iron_plate", 100);
            state.AddInventory("copper_wire", 100);
            state.AddInventory("reinforced_frame", 100);
            state.AddInventory("circuit_board", 100);
            state.AddInventory("titanium_ingot", 100);
            state.AddInventory("servo_motor", 100);
            state.AddInventory("quantum_crystal", 100);

            // Mk1: assembler and quantum_fabricator are locked
            var placeAsmMk1 = SimulationEngine.PlaceMachine(state, "p1", "assembler", 6, 6, 1);
            Assert.False(placeAsmMk1.Ok);
            Assert.Equal(SimulationEngine.ErrorMachineTierTooLow, placeAsmMk1.ErrorCode);

            var placeQntMk1 = SimulationEngine.PlaceMachine(state, "p1", "quantum_fabricator", 6, 7, 1);
            Assert.False(placeQntMk1.Ok);
            Assert.Equal(SimulationEngine.ErrorMachineTierTooLow, placeQntMk1.ErrorCode);

            // Extractor on silicon_ore at Mk1 places and stalls with MACHINE_TIER_TOO_LOW
            var placeExt = SimulationEngine.PlaceMachine(state, "p1", "extractor", 4, 4, 1);
            Assert.True(placeExt.Ok, placeExt.Message);
            Assert.Equal(SimulationEngine.ErrorMachineTierTooLow, state.Machines[(4, 4)].StalledReason);

            // Measure ticks to finish smelt_iron (1500ms) at each machine tier 1..4
            int[] ticksPerTier = new int[4];
            for (int tier = 1; tier <= 4; tier++)
            {
                if (tier > 1)
                {
                    var upg = SimulationEngine.UpgradeMachineTier(state, "p1");
                    Assert.True(upg.Ok, upg.Message);
                    Assert.Equal(tier, state.MachineTier);
                }

                // After Mk2 upgrade, silicon extractor stall should clear
                if (tier == 2)
                {
                    Assert.Null(state.Machines[(4, 4)].StalledReason);
                    Assert.True(SimulationEngine.PlaceMachine(state, "p1", "assembler", 6, 6, 1, "assemble_circuit").Ok);
                    Assert.False(SimulationEngine.PlaceMachine(state, "p1", "quantum_fabricator", 6, 7, 1).Ok);
                }
                if (tier == 3)
                {
                    Assert.True(SimulationEngine.PlaceMachine(state, "p1", "quantum_fabricator", 6, 7, 1, "synthesize_relay").Ok);
                }

                int smelterX = 15 + tier;
                Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", smelterX, 10, 1, "smelt_iron").Ok);
                state.AddInventory("iron_ore", 2);
                Assert.True(SimulationEngine.DepositMachine(state, "p1", smelterX, 10, "iron_ore", 2).Ok);

                int ticks = 0;
                while (state.Machines[(smelterX, 10)].GetOutputCount("iron_ingot") < 2 && ticks < 100)
                {
                    SimulationEngine.Tick(state, 100);
                    ticks++;
                }

                Assert.Equal(2, state.Machines[(smelterX, 10)].GetOutputCount("iron_ingot"));
                ticksPerTier[tier - 1] = ticks;
            }

            Assert.True(ticksPerTier[0] > ticksPerTier[1], $"Expected Mk2 ({ticksPerTier[1]}) < Mk1 ({ticksPerTier[0]}).");
            Assert.True(ticksPerTier[1] > ticksPerTier[2], $"Expected Mk3 ({ticksPerTier[2]}) < Mk2 ({ticksPerTier[1]}).");
            Assert.True(ticksPerTier[2] > ticksPerTier[3], $"Expected Mk4 ({ticksPerTier[3]}) < Mk3 ({ticksPerTier[2]}).");
        });

        runner.Add(Suite, "Two-phase single-hop conveyor advancement, set_recipe refund, remove_machine refund, and Hub delivery", () =>
        {
            var ironMine = new OreMine("m_iron", 5, 12, "iron_ore", 50);
            var state = CreateTestArena(ironMine);
            state.AddInventory("iron_plate", 30);
            state.AddInventory("iron_ore", 10);

            // Build 3-tile conveyor chain ending at Hub (12,12): (9,12) -> (10,12) -> (11,12) -> Hub(12,12)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 9, 12, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 10, 12, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 11, 12, 1).Ok);

            // Smelter at (8,12) facing East into conveyor (9,12)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", 8, 12, 1, "smelt_iron").Ok);
            // Seed output directly on smelter output buffer by completing 1 smelt or testing push
            state.Machines[(8, 12)].AddOutput("iron_ingot", 1);

            int hubIngotsBefore = state.GetInventoryCount("iron_ingot");

            // Tick 1: Phase 3a pushes 1 iron_ingot from (8,12) onto conveyor (9,12) with ProgressMs=0.
            // Phase 3b MUST NOT advance (9,12) on the same tick!
            SimulationEngine.Tick(state, 400);
            Assert.Equal(0, state.Machines[(8, 12)].GetTotalOutputCount());
            Assert.Equal(1, state.Machines[(9, 12)].GetOutputCount("iron_ingot"));
            Assert.Equal(0, state.Machines[(10, 12)].GetTotalOutputCount());

            // Tick 2: (9,12) advances by 400ms >= 400ms and pushes onto (10,12).
            // (10,12) MUST NOT advance onto (11,12) in the same tick!
            SimulationEngine.Tick(state, 400);
            Assert.Equal(0, state.Machines[(9, 12)].GetTotalOutputCount());
            Assert.Equal(1, state.Machines[(10, 12)].GetOutputCount("iron_ingot"));
            Assert.Equal(0, state.Machines[(11, 12)].GetTotalOutputCount());

            // Tick 3: (10,12) pushes onto (11,12)
            SimulationEngine.Tick(state, 400);
            Assert.Equal(0, state.Machines[(10, 12)].GetTotalOutputCount());
            Assert.Equal(1, state.Machines[(11, 12)].GetOutputCount("iron_ingot"));

            // Tick 4: (11,12) pushes into Hub (12,12) -> SharedInventory
            SimulationEngine.Tick(state, 400);
            Assert.Equal(0, state.Machines[(11, 12)].GetTotalOutputCount());
            Assert.Equal(hubIngotsBefore + 1, state.GetInventoryCount("iron_ingot"));

            // Test set_recipe refund (active craft inputs + InputBuffer)
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 12, "iron_ore", 5).Ok);
            SimulationEngine.Tick(state, 100); // consumes 2 iron_ore into active craft, 3 left in InputBuffer
            Assert.True(state.Machines[(8, 12)].ActiveCraftRemainingMs > 0);
            Assert.Equal(3, state.Machines[(8, 12)].GetInputCount("iron_ore"));
            int invOreBeforeSwitch = state.GetInventoryCount("iron_ore");

            var switchRes = SimulationEngine.SetRecipe(state, "p1", 8, 12, "smelt_copper");
            Assert.True(switchRes.Ok, switchRes.Message);
            Assert.Equal("smelt_copper", state.Machines[(8, 12)].RecipeId);
            Assert.Equal(0.0, state.Machines[(8, 12)].ActiveCraftRemainingMs);
            Assert.Equal(0, state.Machines[(8, 12)].GetTotalInputCount());
            Assert.Equal(invOreBeforeSwitch + 5, state.GetInventoryCount("iron_ore"));

            // Test remove_machine refund (BuildCost + InputBuffer + OutputBuffer + active craft inputs)
            state.AddInventory("copper_ore", 4);
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 12, "copper_ore", 4).Ok);
            SimulationEngine.Tick(state, 100); // 2 copper_ore active craft, 2 in InputBuffer
            state.Machines[(8, 12)].AddOutput("copper_ingot", 2);

            int platesBeforeRemove = state.GetInventoryCount("iron_plate");
            int copperOreBeforeRemove = state.GetInventoryCount("copper_ore");
            int copperIngotBeforeRemove = state.GetInventoryCount("copper_ingot");

            var removeRes = SimulationEngine.RemoveMachine(state, "p1", 8, 12);
            Assert.True(removeRes.Ok, removeRes.Message);
            Assert.False(state.Machines.ContainsKey((8, 12)));
            Assert.Equal(platesBeforeRemove + 6, state.GetInventoryCount("iron_plate")); // Smelter buildCost = 6 iron_plate
            Assert.Equal(copperOreBeforeRemove + 4, state.GetInventoryCount("copper_ore"));
            Assert.Equal(copperIngotBeforeRemove + 2, state.GetInventoryCount("copper_ingot"));
        });

        runner.Add(Suite, "End-to-end multi-step crafting chain to orbital_relay and Hub Goal completion", () =>
        {
            // Place mines for all 5 ores near Hub (12,12)
            var mIron = new OreMine("m_iron", 2, 2, "iron_ore", 300);
            var mCopper = new OreMine("m_copper", 2, 4, "copper_ore", 300);
            var mSilicon = new OreMine("m_silicon", 2, 6, "silicon_ore", 300);
            var mTitanium = new OreMine("m_titanium", 2, 8, "titanium_ore", 300);
            var mQuantum = new OreMine("m_quantum", 2, 10, "quantum_crystal", 300);

            var state = CreateTestArena(mIron, mCopper, mSilicon, mTitanium, mQuantum);

            // Seed sufficient building/upgrade materials to construct the automated multi-step chain & unlock Mk3/Mk4
            state.AddInventory("iron_plate", 150);
            state.AddInventory("copper_wire", 150);
            state.AddInventory("reinforced_frame", 80);
            state.AddInventory("circuit_board", 60);
            state.AddInventory("titanium_ingot", 40);
            state.AddInventory("servo_motor", 20);
            state.AddInventory("quantum_crystal", 20);

            Assert.True(SimulationEngine.UpgradeMachineTier(state, "p1").Ok); // Mk2
            Assert.True(SimulationEngine.UpgradeMachineTier(state, "p1").Ok); // Mk3
            Assert.True(SimulationEngine.UpgradeMachineTier(state, "p1").Ok); // Mk4 (all ore tiers + 2.5x speed)
            Assert.Equal(4, state.MachineTier);

            // Build automated line 1: Iron Ore -> Extractor(2,2) -> Conveyor(3,2) -> Smelter(4,2) -> Conveyor(5,2) -> Constructor(6,2: make_iron_plate)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "extractor", 2, 2, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 3, 2, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", 4, 2, 1, "smelt_iron").Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 5, 2, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "constructor", 6, 2, 1, "make_iron_plate").Ok);

            // Build automated line 2: Copper Ore -> Extractor(2,4) -> Conveyor(3,4) -> Smelter(4,4) -> Conveyor(5,4) -> Constructor(6,4: make_copper_wire)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "extractor", 2, 4, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 3, 4, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", 4, 4, 1, "smelt_copper").Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 5, 4, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "constructor", 6, 4, 1, "make_copper_wire").Ok);

            // Build automated line 3: Silicon Ore -> Extractor(2,6) -> Conveyor(3,6) -> Smelter(4,6: refine_silicon) -> Conveyor(5,6) -> Assembler(6,6: assemble_circuit)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "extractor", 2, 6, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 3, 6, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", 4, 6, 1, "refine_silicon").Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 5, 6, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "assembler", 6, 6, 1, "assemble_circuit").Ok);

            // Build automated line 4: Titanium Ore -> Extractor(2,8) -> Conveyor(3,8) -> Smelter(4,8: smelt_titanium) -> Conveyor(5,8) -> Assembler(6,8: assemble_servo)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "extractor", 2, 8, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 3, 8, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", 4, 8, 1, "smelt_titanium").Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 5, 8, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "assembler", 6, 8, 1, "assemble_servo").Ok);

            // Build line 5: Quantum Crystal -> Extractor(2,10) -> Conveyor(3,10) -> Quantum Fabricator(4,10: synthesize_relay) -> Conveyor(5,10) -> ... -> Hub(12,12)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "extractor", 2, 10, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 3, 10, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "quantum_fabricator", 4, 10, 1, "synthesize_relay").Ok);
            // Conveyor chain from (5,10) East to (12,10), then South to Hub (12,12)
            for (int x = 5; x <= 11; x++)
                Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", x, 10, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 12, 10, 2).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 12, 11, 2).Ok);

            // Also build a Constructor for reinforced_frame at (8,4)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "constructor", 8, 4, 1, "make_reinforced_frame").Ok);

            // Run ticks so extractors -> conveyors -> smelters/constructors produce iron_plate, copper_wire, silicon_wafer, titanium_ingot, quantum_crystal
            for (int t = 0; t < 120; t++)
                SimulationEngine.Tick(state, 100);

            // Verify upstream machines actually produced outputs
            Assert.True(state.Machines[(6, 2)].GetOutputCount("iron_plate") > 0, "Iron plate constructor should have produced plates.");
            Assert.True(state.Machines[(6, 4)].GetOutputCount("copper_wire") > 0, "Copper wire constructor should have produced wire.");
            Assert.True(state.Machines[(4, 6)].GetOutputCount("silicon_wafer") > 0 || state.Machines[(6, 6)].GetInputCount("silicon_wafer") > 0,
                "Silicon smelter should have refined silicon_wafer.");
            Assert.True(state.Machines[(4, 8)].GetOutputCount("titanium_ingot") > 0 || state.Machines[(6, 8)].GetInputCount("titanium_ingot") > 0,
                "Titanium smelter should have smelted titanium_ingot.");

            // Collect intermediate products into SharedInventory & feed downstream multi-input assemblers/fabricators
            Assert.True(SimulationEngine.CollectMachine(state, "p1", 6, 2).Ok);
            Assert.True(SimulationEngine.CollectMachine(state, "p1", 6, 4).Ok);

            // Deposit into reinforced_frame constructor (8,4) and run ticks
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 4, "iron_plate", 4).Ok);
            state.AddInventory("iron_ingot", 4);
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 4, "iron_ingot", 4).Ok);

            // Feed copper_wire into circuit assembler (6,6) and reinforced_frame + copper_wire into servo assembler (6,8)
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 6, 6, "copper_wire", 6).Ok);
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 6, 8, "reinforced_frame", 2).Ok);
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 6, 8, "copper_wire", 4).Ok);

            for (int t = 0; t < 80; t++)
                SimulationEngine.Tick(state, 100);

            Assert.True(state.Machines[(8, 4)].GetOutputCount("reinforced_frame") > 0, "Constructor should have crafted reinforced_frame.");
            Assert.True(state.Machines[(6, 6)].GetOutputCount("circuit_board") > 0, "Assembler should have crafted circuit_board.");
            Assert.True(state.Machines[(6, 8)].GetOutputCount("servo_motor") > 0, "Assembler should have crafted servo_motor.");

            Assert.True(SimulationEngine.CollectMachine(state, "p1", 6, 6).Ok);
            Assert.True(SimulationEngine.CollectMachine(state, "p1", 6, 8).Ok);

            // Feed circuit_board + servo_motor into quantum_fabricator (4,10) (quantum_crystal arrives via extractor+conveyor!)
            int relaysBefore = state.GetInventoryCount("orbital_relay");
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 4, 10, "circuit_board", 2).Ok);
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 4, 10, "servo_motor", 1).Ok);

            // Run ticks until synthesized orbital_relay rides conveyor chain into Hub SharedInventory
            for (int t = 0; t < 120; t++)
                SimulationEngine.Tick(state, 100);

            Assert.True(state.GetInventoryCount("orbital_relay") >= relaysBefore + 1,
                "Expected orbital_relay crafted by quantum_fabricator to reach Hub SharedInventory via conveyors.");

            // Deliver all GoalSpec items to Hub and verify GoalCompleted transitions to true
            Assert.False(state.GoalCompleted);
            foreach (var (itemId, required) in state.Registry.Goal.Required)
            {
                int have = state.GetInventoryCount(itemId);
                if (have < required)
                    state.AddInventory(itemId, required - have);

                // Deliberately request excess (required + 50) to verify clamping does not waste items
                int beforeInv = state.GetInventoryCount(itemId);
                var deliv = SimulationEngine.DeliverGoal(state, "p1", itemId, required + 50);
                Assert.True(deliv.Ok, $"DeliverGoal failed for {itemId}: {deliv.Message}");
                Assert.Equal(required, state.GoalProgress[itemId]);
                Assert.Equal(beforeInv - required, state.GetInventoryCount(itemId));
            }

            Assert.True(state.GoalCompleted, "GoalCompleted must transition to true when all requirements are met.");

            // Re-delivering already-satisfied goal item must fail cleanly
            var extraDeliver = SimulationEngine.DeliverGoal(state, "p1", "iron_plate", 1);
            Assert.False(extraDeliver.Ok);
            Assert.Equal(SimulationEngine.ErrorInvalidAction, extraDeliver.ErrorCode);
        });
    }
}
