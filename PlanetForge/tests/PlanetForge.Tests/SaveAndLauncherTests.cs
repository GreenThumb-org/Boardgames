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
        runner.Add(Suite, "SaveSnapshot V3 round-trip serialization and GameState restoration preserves all world, factory, Hub, storage, scanner, and per-player state", () =>
        {
            foreach (string sizeId in new[] { "small", "medium", "large" })
            {
                var world = WorldGenerator.Generate(98765, sizeId);
                var state = new GameState(world);
                state.AddOrReconnectPlayer("p1", "Alice", 0);
                state.AddOrReconnectPlayer("p2", "Bob", 1);

                var p1 = state.Players["p1"];
                var p2 = state.Players["p2"];

                long nowMs = 1000;
                Assert.True(SimulationEngine.MovePlayer(state, "p1", 1.0, 0.0).Ok, "move p1");
                Assert.True(SimulationEngine.MovePlayer(state, "p2", -1.0, 0.0).Ok, "move p2");
                Assert.True(SimulationEngine.SetScanner(state, "p1", "copper_ore").Ok, "set_scanner p1");
                Assert.True(SimulationEngine.SetScanner(state, "p2", "titanium_ore").Ok, "set_scanner p2");

                // Place Hub on mine-free spawn pad
                Assert.True(SimulationEngine.PlaceHub(state, "p1", world.SpawnX - 1, world.SpawnY - 1).Ok, "place_hub");
                Assert.True(state.HubPlaced);
                int hx = world.HubX!.Value;
                int hy = world.HubY!.Value;

                foreach (var item in state.Registry.Items)
                {
                    p1.AddInventory(item.Id, 200);
                    p2.AddInventory(item.Id, 150);
                }

                // Complete milestone 1.1 to advance stage and unlock ids
                var m0 = state.Registry.Milestones[0];
                foreach (var (itemId, reqQty) in m0.Required)
                {
                    Assert.True(SimulationEngine.DeliverGoal(state, "p1", itemId, reqQty).Ok, $"deliver {itemId}");
                }
                Assert.Equal(1, state.CurrentStageIndex);

                // Mine a tier-1 infinite mine and verify it stays infinite and updates only p1
                var targetMine = world.Mines.First(m => m.OreId == "iron_ore" || m.OreId == "copper_ore");
                double mineTargetX = Math.Clamp(targetMine.X + 0.5, 0.5, world.Width - 0.5);
                double mineTargetY = Math.Clamp(targetMine.Y + 0.5, 0.5, world.Height - 0.5);
                int safety = 0;
                while ((Math.Abs(p1.X - mineTargetX) > 1.0 || Math.Abs(p1.Y - mineTargetY) > 1.0) && safety++ < 200)
                {
                    double dx = Math.Clamp(mineTargetX - p1.X, -1.0, 1.0);
                    double dy = Math.Clamp(mineTargetY - p1.Y, -1.0, 1.0);
                    var mv = SimulationEngine.MovePlayer(state, "p1", dx, dy);
                    Assert.True(mv.Ok, $"step move p1 failed: {mv.Message}");
                }
                var mineRes = SimulationEngine.Mine(state, "p1", targetMine.X, targetMine.Y, nowMs);
                Assert.True(mineRes.Ok, $"mine failed: {mineRes.Message}");
                Assert.True(targetMine.Infinite);

                // Place a 2x2 smelter adjacent to hub on a non-mine tile, configure recipe, deposit inputs, and tick mid-craft
                int smelterX = hx - 4;
                int smelterY = hy - 1;
                if (world.GetMineAt(smelterX, smelterY) is not null || world.GetMineAt(smelterX + 1, smelterY) is not null ||
                    world.GetMineAt(smelterX, smelterY + 1) is not null || world.GetMineAt(smelterX + 1, smelterY + 1) is not null)
                {
                    smelterX = hx + 3;
                    smelterY = hy - 1;
                }
                var placeRes = SimulationEngine.PlaceMachine(state, "p2", "smelter", smelterX, smelterY, 0);
                Assert.True(placeRes.Ok, $"PlaceMachine failed: {placeRes.Message}");
                var recipeRes = SimulationEngine.SetRecipe(state, "p2", smelterX, smelterY, "smelt_iron");
                Assert.True(recipeRes.Ok, $"SetRecipe failed: {recipeRes.Message}");
                var depRes = SimulationEngine.DepositMachine(state, "p2", smelterX, smelterY, "iron_ore", 6);
                Assert.True(depRes.Ok, $"DepositMachine failed: {depRes.Message}");

                // Place a Storage Container Mk1 and deposit items into it
                int storX = hx + 2;
                int storY = hy + 2;
                while (world.GetMineAt(storX, storY) is not null || state.OccupiedMap.ContainsKey((storX, storY)))
                    storX++;
                Assert.True(SimulationEngine.PlaceMachine(state, "p2", "storage_mk1", storX, storY, 0).Ok, "place storage_mk1");
                Assert.True(SimulationEngine.DepositMachine(state, "p2", storX, storY, "copper_wire", 17).Ok, "deposit storage_mk1");

                SimulationEngine.Tick(state, 100);
                SimulationEngine.Tick(state, 100);
                SimulationEngine.Tick(state, 100);

                // Partial goal delivery on current stage (p2 is still within 4.5 tiles of Hub)
                var nextStage = state.CurrentStageRequired.First();
                int partialAmount = Math.Max(1, nextStage.Value / 2);
                var goalRes = SimulationEngine.DeliverGoal(state, "p2", nextStage.Key, partialAmount);
                Assert.True(goalRes.Ok, $"DeliverGoal failed: {goalRes.Message}");
                Assert.False(state.GoalCompleted);

                var snapshot = SaveSerializer.CreateSnapshot(state, $"Save {sizeId}", $"slot_{sizeId}", "FORGE");
                string json = SaveSerializer.Serialize(snapshot);
                Assert.False(json.Contains("sharedInventory", StringComparison.OrdinalIgnoreCase), "V3 save JSON must not contain sharedInventory.");
                var roundTripped = SaveSerializer.Deserialize(json);

                Assert.Equal(SaveSerializer.SaveFormat, roundTripped.Format);
                Assert.Equal(3, SaveSerializer.SaveVersion);
                Assert.Equal(SaveSerializer.SaveVersion, roundTripped.Version);
                Assert.Equal(sizeId, roundTripped.MapSizeId);
                Assert.Equal(world.Width, roundTripped.MapWidth);
                Assert.Equal(world.Height, roundTripped.MapHeight);
                Assert.Equal(world.SpawnX, roundTripped.SpawnX);
                Assert.Equal(world.SpawnY, roundTripped.SpawnY);
                Assert.True(roundTripped.HubPlaced);
                Assert.Equal(hx, roundTripped.HubX);
                Assert.Equal(hy, roundTripped.HubY);
                Assert.Equal(world.Seed, roundTripped.Seed);
                Assert.Equal(state.TickCount, roundTripped.Tick);
                Assert.Equal(state.Revision, roundTripped.Rev);
                Assert.Equal(state.CurrentTier, roundTripped.CurrentTier);
                Assert.Equal(state.CurrentStageIndex, roundTripped.CurrentStageIndex);
                Assert.Equal(state.EndlessWave, roundTripped.EndlessWave);
                Assert.Equal(2, roundTripped.SavedPlayers.Count);

                var restored = SaveSerializer.RestoreGameState(roundTripped);

                Assert.Equal(state.TickCount, restored.TickCount);
                Assert.Equal(state.Revision, restored.Revision);
                Assert.Equal(state.CurrentTier, restored.CurrentTier);
                Assert.Equal(state.CurrentStageIndex, restored.CurrentStageIndex);
                Assert.Equal(state.EndlessWave, restored.EndlessWave);
                Assert.Equal(state.GoalCompleted, restored.GoalCompleted);
                Assert.Equal(world.SpawnX, restored.World.SpawnX);
                Assert.Equal(world.SpawnY, restored.World.SpawnY);
                Assert.True(restored.HubPlaced);
                Assert.Equal(hx, restored.World.HubX);
                Assert.Equal(hy, restored.World.HubY);
                Assert.Equal(world.ExploredCount, restored.World.ExploredCount);
                Assert.Equal(world.MapSizeId, restored.World.MapSizeId);
                Assert.True(world.ExploredBitset.AsSpan().SequenceEqual(restored.World.ExploredBitset), "ExploredBitset mismatch");

                Assert.Equal(world.Mines.Count, restored.World.Mines.Count);
                for (int i = 0; i < world.Mines.Count; i++)
                {
                    Assert.Equal(world.Mines[i].Id, restored.World.Mines[i].Id);
                    Assert.Equal(world.Mines[i].Purity, restored.World.Mines[i].Purity);
                    Assert.Equal(world.Mines[i].PurityMul, restored.World.Mines[i].PurityMul);
                    Assert.Equal(world.Mines[i].Infinite, restored.World.Mines[i].Infinite);
                }

                Assert.Equal(state.Machines.Count, restored.Machines.Count);
                var origSmelter = state.Machines[(smelterX, smelterY)];
                var restSmelter = restored.Machines[(smelterX, smelterY)];
                Assert.Equal(origSmelter.MachineId, restSmelter.MachineId);
                Assert.Equal(2, restSmelter.W);
                Assert.Equal(2, restSmelter.H);
                Assert.Equal(origSmelter.RecipeId, restSmelter.RecipeId);
                Assert.Equal(origSmelter.ActiveCraftRecipeId, restSmelter.ActiveCraftRecipeId);
                Assert.Equal(origSmelter.ActiveCraftRemainingMs, restSmelter.ActiveCraftRemainingMs);
                Assert.Equal(origSmelter.GetInputCount("iron_ore"), restSmelter.GetInputCount("iron_ore"));
                Assert.Equal(17, restored.Machines[(storX, storY)].GetOutputCount("copper_wire"));

                // Rejoin players into restored state -> per-player inventory, coordinates, and scannerOreId preserved
                var rP1 = restored.AddOrReconnectPlayer("p1", "Alice", 0);
                var rP2 = restored.AddOrReconnectPlayer("p2", "Bob", 1);
                Assert.Equal(p1.GetInventoryCount("iron_ore"), rP1.GetInventoryCount("iron_ore"));
                Assert.Equal(p2.GetInventoryCount("iron_ore"), rP2.GetInventoryCount("iron_ore"));
                Assert.Equal("copper_ore", rP1.ScannerOreId);
                Assert.Equal("titanium_ore", rP2.ScannerOreId);
                Assert.True(Math.Abs(p1.X - rP1.X) < 1e-6 && Math.Abs(p1.Y - rP1.Y) < 1e-6);
                Assert.True(Math.Abs(p2.X - rP2.X) < 1e-6 && Math.Abs(p2.Y - rP2.Y) < 1e-6);

                Assert.Equal(state.GoalProgress[nextStage.Key], restored.GoalProgress[nextStage.Key]);
                Assert.True(restored.TryGetMachineAtTile(smelterX + 1, smelterY + 1, out _), "OccupiedMap must be restored for 2x2 machine");
                Assert.True(restored.TryGetMachineAtTile(hx, hy, out var restHub) && restHub!.MachineId == "hub", "Hub OccupiedMap must be restored");
            }
        });

        runner.Add(Suite, "SaveSerializer rejects invalid format, version, or empty JSON", () =>
        {
            Assert.Throws<ArgumentException>(() => SaveSerializer.Deserialize(""));

            var world = WorldGenerator.Generate(1234, "small");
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
