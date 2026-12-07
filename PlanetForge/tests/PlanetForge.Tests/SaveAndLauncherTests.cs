using System.Security.Cryptography;
using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class SaveAndLauncherTests
{
    private const string Suite = "SaveAndLauncherTests";

    private static string FindPlanetForgeRoot()
    {
        string[] startDirs = [Directory.GetCurrentDirectory(), AppContext.BaseDirectory];
        foreach (string start in startDirs)
        {
            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                if (File.Exists(Path.Combine(dir.FullName, "PlanetForge.sln")))
                    return dir.FullName;

                string nested = Path.Combine(dir.FullName, "PlanetForge");
                if (File.Exists(Path.Combine(nested, "PlanetForge.sln")))
                    return nested;

                dir = dir.Parent;
            }
        }

        throw new DirectoryNotFoundException("Could not locate PlanetForge root directory containing PlanetForge.sln.");
    }

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "SaveSnapshot round-trip serialization and GameState restoration preserves all world, factory, and progression state", () =>
        {
            var world = WorldGenerator.Generate(98765);
            var state = new GameState(world);
            state.AddOrReconnectPlayer("p1", "Alice", 0);
            state.AddOrReconnectPlayer("p2", "Bob", 1);

            long nowMs = 1000;
            Assert.True(SimulationEngine.MovePlayer(state, "p1", 1.0, 0.0).Ok, "move p1");
            Assert.True(SimulationEngine.MovePlayer(state, "p2", -1.0, 0.0).Ok, "move p2");

            // Upgrade drill & machine tiers using seeded resources
            foreach (var item in state.Registry.Items)
            {
                state.AddInventory(item.Id, 100);
            }

            Assert.True(SimulationEngine.UpgradeDrill(state, "p1").Ok, "upgrade drill");
            Assert.True(SimulationEngine.UpgradeMachineTier(state, "p1").Ok, "upgrade machine");

            // Partially deplete a tier-1 mine
            var targetMine = world.Mines.First(m => m.OreId == "iron_ore" || m.OreId == "copper_ore");
            double mineTargetX = Math.Clamp(targetMine.X + 0.5, 0.1, world.Width - 0.1);
            double mineTargetY = Math.Clamp(targetMine.Y + 0.5, 0.1, world.Height - 0.1);
            var p1 = state.Players["p1"];
            // Step p1 close to mine (within MaxMoveStep = 1.0 per step)
            while (Math.Abs(p1.X - mineTargetX) > 1.0 || Math.Abs(p1.Y - mineTargetY) > 1.0)
            {
                double dx = Math.Clamp(mineTargetX - p1.X, -0.8, 0.8);
                double dy = Math.Clamp(mineTargetY - p1.Y, -0.8, 0.8);
                var mv = SimulationEngine.MovePlayer(state, "p1", dx, dy);
                Assert.True(mv.Ok, $"step move p1 failed: {mv.Message}");
            }
            var mineRes = SimulationEngine.Mine(state, "p1", targetMine.X, targetMine.Y, nowMs);
            Assert.True(mineRes.Ok, $"mine failed: {mineRes.Message}");
            Assert.True(targetMine.RemainingOre < targetMine.MaxOre, "mine remaining ore did not decrease");

            // Place a smelter adjacent to hub on a non-mine tile, configure recipe, deposit inputs, and tick mid-craft
            int smelterX = world.HubX - 2;
            int smelterY = world.HubY;
            if (world.GetMineAt(smelterX, smelterY) is not null)
            {
                smelterX = world.HubX;
                smelterY = world.HubY - 2;
                var p2 = state.Players["p2"];
                Assert.True(SimulationEngine.MovePlayer(state, "p2", (smelterX + 0.5) - p2.X, (smelterY + 0.5) - p2.Y).Ok, "move p2 to smelter");
            }
            var placeRes = SimulationEngine.PlaceMachine(state, "p2", "smelter", smelterX, smelterY, 0);
            Assert.True(placeRes.Ok, $"PlaceMachine failed: {placeRes.Message}");
            var recipeRes = SimulationEngine.SetRecipe(state, "p2", smelterX, smelterY, "smelt_iron");
            Assert.True(recipeRes.Ok, $"SetRecipe failed: {recipeRes.Message}");
            var depRes = SimulationEngine.DepositMachine(state, "p2", smelterX, smelterY, "iron_ore", 6);
            Assert.True(depRes.Ok, $"DepositMachine failed: {depRes.Message}");

            // Tick a few times so active craft is in progress
            SimulationEngine.Tick(state, 100);
            SimulationEngine.Tick(state, 100);
            SimulationEngine.Tick(state, 100);

            // Also deliver partial goal
            var firstGoal = state.Registry.Goal.Required.First();
            int partialGoalAmount = Math.Max(1, firstGoal.Value / 2);
            var goalRes = SimulationEngine.DeliverGoal(state, "p2", firstGoal.Key, partialGoalAmount);
            Assert.True(goalRes.Ok, $"DeliverGoal failed: {goalRes.Message}");
            Assert.False(state.GoalCompleted);

            var snapshot = SaveSerializer.CreateSnapshot(state, "Mid-Game Save", "slot_test", "FORGE");
            string json = SaveSerializer.Serialize(snapshot);
            var roundTripped = SaveSerializer.Deserialize(json);

            Assert.Equal(SaveSerializer.SaveFormat, roundTripped.Format);
            Assert.Equal(SaveSerializer.SaveVersion, roundTripped.Version);
            Assert.Equal("Mid-Game Save", roundTripped.Title);
            Assert.Equal("slot_test", roundTripped.SlotId);
            Assert.Equal("FORGE", roundTripped.RoomCode);
            Assert.Equal(world.Seed, roundTripped.Seed);
            Assert.Equal(state.TickCount, roundTripped.Tick);
            Assert.Equal(state.Revision, roundTripped.Rev);
            Assert.Equal(2, roundTripped.DrillTier);
            Assert.Equal(2, roundTripped.MachineTier);
            Assert.Equal(2, roundTripped.SavedPlayers.Count);

            var restored = SaveSerializer.RestoreGameState(roundTripped);

            Assert.Equal(state.TickCount, restored.TickCount);
            Assert.Equal(state.Revision, restored.Revision);
            Assert.Equal(state.DrillTier, restored.DrillTier);
            Assert.Equal(state.MachineTier, restored.MachineTier);
            Assert.Equal(state.GoalCompleted, restored.GoalCompleted);
            Assert.Equal(world.ExploredCount, restored.World.ExploredCount);
            Assert.SequenceEqual(world.Biomes, restored.World.Biomes);
            Assert.SequenceEqual(world.GetExploredBytes(), restored.World.GetExploredBytes());

            Assert.Equal(world.Mines.Count, restored.World.Mines.Count);
            for (int i = 0; i < world.Mines.Count; i++)
            {
                Assert.Equal(world.Mines[i].Id, restored.World.Mines[i].Id);
                Assert.Equal(world.Mines[i].RemainingOre, restored.World.Mines[i].RemainingOre);
                Assert.Equal(world.Mines[i].MaxOre, restored.World.Mines[i].MaxOre);
            }

            Assert.Equal(state.Machines.Count, restored.Machines.Count);
            var origSmelter = state.Machines[(smelterX, smelterY)];
            var restSmelter = restored.Machines[(smelterX, smelterY)];
            Assert.Equal(origSmelter.MachineId, restSmelter.MachineId);
            Assert.Equal(origSmelter.RecipeId, restSmelter.RecipeId);
            Assert.Equal(origSmelter.ActiveCraftRecipeId, restSmelter.ActiveCraftRecipeId);
            Assert.Equal(origSmelter.ActiveCraftRemainingMs, restSmelter.ActiveCraftRemainingMs);
            Assert.Equal(origSmelter.GetInputCount("iron_ore"), restSmelter.GetInputCount("iron_ore"));
            Assert.Equal(origSmelter.GetOutputCount("iron_plate"), restSmelter.GetOutputCount("iron_plate"));

            Assert.Equal(state.GetInventoryCount("iron_ore"), restored.GetInventoryCount("iron_ore"));
            Assert.Equal(state.GoalProgress[firstGoal.Key], restored.GoalProgress[firstGoal.Key]);
        });

        runner.Add(Suite, "SaveSerializer rejects invalid format, version, or empty JSON", () =>
        {
            Assert.Throws<ArgumentException>(() => SaveSerializer.Deserialize(""));

            var world = WorldGenerator.Generate(1234);
            var state = new GameState(world);
            var valid = SaveSerializer.CreateSnapshot(state);

            var badFormat = valid with { Format = "wrong-format" };
            Assert.Throws<InvalidOperationException>(() => SaveSerializer.RestoreGameState(badFormat));

            var badVersion = valid with { Version = 99 };
            Assert.Throws<InvalidOperationException>(() => SaveSerializer.RestoreGameState(badVersion));

            var badDims = valid with { MapWidth = 2, MapHeight = 2 };
            Assert.Throws<InvalidOperationException>(() => SaveSerializer.RestoreGameState(badDims));
        });

        runner.Add(Suite, "Static launcher registration and byte-for-byte parity between PlanetForge/ and wwwroot/", () =>
        {
            string pfRoot = FindPlanetForgeRoot();
            string boardgamesRoot = Directory.GetParent(pfRoot)!.FullName;

            string rootIndex = Path.Combine(boardgamesRoot, "index.html");
            Assert.True(File.Exists(rootIndex), $"Missing root launcher index.html at {rootIndex}");
            string rootHtml = File.ReadAllText(rootIndex);
            Assert.Contains("'PlanetForge'", rootHtml, "Root index.html must include 'PlanetForge' in GAME_FOLDERS");

            string cardJsPath = Path.Combine(pfRoot, "card.js");
            Assert.True(File.Exists(cardJsPath), $"Missing PlanetForge/card.js at {cardJsPath}");
            string cardJs = File.ReadAllText(cardJsPath);
            Assert.Contains("window.registerGameCard", cardJs);
            Assert.Contains("\"PlanetForge\"", cardJs);
            Assert.Contains("PlanetForge/index.html", cardJs);
            Assert.Contains("<svg", cardJs);

            string wwwroot = Path.Combine(pfRoot, "src", "PlanetForge.Server", "wwwroot");
            Assert.True(Directory.Exists(wwwroot), "Missing wwwroot directory");

            var filesToCompare = new List<string> { "index.html", "css/style.css" };
            string wwwrootJsDir = Path.Combine(wwwroot, "js");
            foreach (string jsFile in Directory.GetFiles(wwwrootJsDir, "*.js", SearchOption.TopDirectoryOnly))
            {
                filesToCompare.Add("js/" + Path.GetFileName(jsFile));
            }

            foreach (string rel in filesToCompare)
            {
                string srcPath = Path.Combine(wwwroot, rel.Replace('/', Path.DirectorySeparatorChar));
                string dstPath = Path.Combine(pfRoot, rel.Replace('/', Path.DirectorySeparatorChar));

                Assert.True(File.Exists(srcPath), $"Missing wwwroot file: {srcPath}");
                Assert.True(File.Exists(dstPath), $"Missing mirrored static file: {dstPath}");

                byte[] srcBytes = File.ReadAllBytes(srcPath);
                byte[] dstBytes = File.ReadAllBytes(dstPath);
                Assert.Equal(srcBytes.Length, dstBytes.Length, $"Byte length mismatch for {rel}");
                Assert.True(srcBytes.AsSpan().SequenceEqual(dstBytes), $"Byte content mismatch between wwwroot/{rel} and PlanetForge/{rel}");
            }
        });
    }
}
