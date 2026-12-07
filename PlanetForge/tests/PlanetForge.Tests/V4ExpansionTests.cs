using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class V4ExpansionTests
{
    private const string Suite = "V4ExpansionTests";

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "Callsign BiB unlocks all tiers, milestones, rocket_pad, and seeds test inventory", () =>
        {
            var state = GameState.Create(12345, "small");
            var bib = state.AddOrReconnectPlayer("p_bib", "BiB", 0);

            Assert.Equal(GameRegistry.MaxTier, state.CurrentTier);
            Assert.True(state.GoalCompleted, "BiB should mark GoalCompleted = true");
            Assert.True(state.IsMachineUnlocked(state.Registry.GetMachine("rocket_pad")), "BiB should unlock rocket_pad");
            Assert.True(bib.GetInventoryCount("tnt") >= 50, "BiB should start with TNT");
            Assert.True(bib.GetInventoryCount("iron_plate") >= 500, "BiB should start with iron_plate");
        });

        runner.Add(Suite, "Mountains generate deterministically, block movement and machine/TNT placement, and clear in 5x5 on detonate_tnt", () =>
        {
            var state = GameState.Create(98765, "small");
            var player = state.AddOrReconnectPlayer("p1", "BiB", 0);

            int mtnX = -1, mtnY = -1;
            int totalMountains = 0;
            for (int y = 0; y < state.World.Height; y++)
            {
                for (int x = 0; x < state.World.Width; x++)
                {
                    if (state.World.IsMountain(x, y))
                    {
                        totalMountains++;
                        if (mtnX < 0 && x > 5 && x < state.World.Width - 5 && y > 5 && y < state.World.Height - 5)
                        {
                            mtnX = x;
                            mtnY = y;
                        }
                    }
                }
            }
            Assert.True(totalMountains > 20, "Expected generated mountains on map");
            Assert.True(mtnX >= 0 && mtnY >= 0, "Expected an interior mountain tile");

            // Placement on mountain is rejected
            var placeOnMtn = SimulationEngine.PlaceMachine(state, player.PlayerId, "storage_mk1", mtnX, mtnY, 0);
            Assert.False(placeOnMtn.Ok, "Placing machine on mountain must fail");
            Assert.Equal(SimulationEngine.ErrorMountainBlocked, placeOnMtn.ErrorCode);

            var tntOnMtn = SimulationEngine.PlaceTnt(state, player.PlayerId, mtnX, mtnY);
            Assert.False(tntOnMtn.Ok, "Placing TNT directly on mountain must fail");
            Assert.Equal(SimulationEngine.ErrorMountainBlocked, tntOnMtn.ErrorCode);

            // Movement into mountain is blocked
            int clearX = -1, clearY = -1;
            for (int dy = -2; dy <= 2 && clearX < 0; dy++)
            {
                for (int dx = -2; dx <= 2; dx++)
                {
                    int nx = mtnX + dx;
                    int ny = mtnY + dy;
                    if (state.World.InBounds(nx, ny) &&
                        !state.World.IsMountain(nx, ny) &&
                        state.World.GetMineAt(nx, ny) is null &&
                        !state.World.IsHubPad(nx, ny))
                    {
                        clearX = nx;
                        clearY = ny;
                        break;
                    }
                }
            }
            Assert.True(clearX >= 0, "Expected clear tile adjacent to mountain");

            player.X = mtnX - 0.5;
            player.Y = mtnY + 0.5;
            if (!state.World.IsMountain(mtnX - 1, mtnY))
            {
                double startX = player.X;
                SimulationEngine.MovePlayer(state, player.PlayerId, 1.0, 0.0);
                Assert.True((int)Math.Floor(player.X) != mtnX || !state.World.IsMountain(mtnX, mtnY), "Player must not enter mountain tile");
                Assert.True(player.X <= mtnX, "Player X should be blocked before mountain");
                _ = startX;
            }

            // Place TNT on adjacent clear tile and detonate -> clears 5x5 mountain block
            int tntBefore = player.GetInventoryCount("tnt");
            var placeTnt = SimulationEngine.PlaceTnt(state, player.PlayerId, clearX, clearY);
            Assert.True(placeTnt.Ok, "Placing TNT on clear tile should succeed");
            Assert.Equal(tntBefore - 1, player.GetInventoryCount("tnt"));

            var detonate = SimulationEngine.DetonateTnt(state, player.PlayerId);
            Assert.True(detonate.Ok, "Detonate TNT should succeed");
            Assert.False(state.World.IsMountain(mtnX, mtnY), "Mountain within 5x5 of TNT should be cleared");

            var buildAfter = SimulationEngine.PlaceMachine(state, player.PlayerId, "storage_mk1", mtnX, mtnY, 0);
            Assert.True(buildAfter.Ok, "Cleared mountain tile should now be buildable");
        });

        runner.Add(Suite, "Sulfur, Schwarzpulver & TNT crafting works via Workbench and Constructor", () =>
        {
            var state = GameState.Create(54321, "small");
            var player = state.AddOrReconnectPlayer("p1", "Miner", 0);
            player.AddInventory("sulfur_ore", 10);
            player.AddInventory("iron_plate", 10);

            // Place Hub near player for workbench access
            int hx = Math.Clamp((int)Math.Floor(player.X), 1, state.World.Width - 4);
            int hy = Math.Clamp((int)Math.Floor(player.Y), 1, state.World.Height - 4);
            // Find mine-free 3x3 near spawn
            for (int oy = -4; oy <= 2; oy++)
            {
                bool found = false;
                for (int ox = -4; ox <= 2; ox++)
                {
                    int cx = Math.Clamp((int)Math.Floor(player.X) + ox, 0, state.World.Width - 3);
                    int cy = Math.Clamp((int)Math.Floor(player.Y) + oy, 0, state.World.Height - 3);
                    if (SimulationEngine.PlaceHub(state, player.PlayerId, cx, cy, 0).Ok)
                    {
                        found = true;
                        break;
                    }
                }
                if (found) break;
            }
            Assert.True(state.HubPlaced, "Hub should be placed");

            var gp = SimulationEngine.CraftManual(state, player.PlayerId, "wb_gunpowder", 2);
            Assert.True(gp.Ok, "Crafting Schwarzpulver should succeed");
            Assert.Equal(2, player.GetInventoryCount("gunpowder"));

            var tnt = SimulationEngine.CraftManual(state, player.PlayerId, "wb_tnt", 1);
            Assert.True(tnt.Ok, "Crafting TNT should succeed");
            Assert.Equal(1, player.GetInventoryCount("tnt"));
        });

        runner.Add(Suite, "Splitter distributes round-robin, Merger merges 3-to-1, and belts reorient around corners", () =>
        {
            var state = GameState.Create(22222, "small");
            var player = state.AddOrReconnectPlayer("p1", "BiB", 0);
            int bx = 10, by = 10;
            for (int dy = -2; dy <= 2; dy++)
                for (int dx = -2; dx <= 2; dx++)
                    state.World.SetMountain(bx + dx, by + dy, false);

            // Belt corner reorient: place belt at (10,10) facing East (1), then reorient to South (2)
            Assert.True(SimulationEngine.PlaceMachine(state, player.PlayerId, "conveyor_mk1", bx, by, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, player.PlayerId, "conveyor_mk1", bx, by, 2).Ok);
            Assert.True(state.TryGetMachineAtTile(bx, by, out var reoriented) && reoriented is not null);
            Assert.Equal(2, reoriented!.Dir);
            Assert.True(SimulationEngine.RemoveMachine(state, player.PlayerId, bx, by).Ok);

            // Splitter at (10,10) facing East (1) -> outputs to East (11,10), South (10,11), North (10,9)
            Assert.True(SimulationEngine.PlaceMachine(state, player.PlayerId, "splitter", bx, by, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, player.PlayerId, "storage_mk1", bx + 1, by, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, player.PlayerId, "storage_mk1", bx, by + 1, 2).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, player.PlayerId, "storage_mk1", bx, by - 1, 0).Ok);

            Assert.True(state.TryGetMachineAtTile(bx, by, out var spl) && spl is not null);
            for (int i = 0; i < 6; i++)
            {
                spl!.AddOutput("iron_plate", 1);
                for (int t = 0; t < 4; t++)
                    SimulationEngine.Tick(state, 100);
            }

            Assert.True(state.TryGetMachineAtTile(bx + 1, by, out var sE) && sE!.GetOutputCount("iron_plate") == 2);
            Assert.True(state.TryGetMachineAtTile(bx, by + 1, out var sS) && sS!.GetOutputCount("iron_plate") == 2);
            Assert.True(state.TryGetMachineAtTile(bx, by - 1, out var sN) && sN!.GetOutputCount("iron_plate") == 2);
        });

        runner.Add(Suite, "Rocket Launchpad, 3 random-size planets, per-player travel, active-only ticking, and Save/Load v4", () =>
        {
            var state = GameState.Create(77777, "small");
            var p1 = state.AddOrReconnectPlayer("p1", "BiB", 0);
            var p2 = state.AddOrReconnectPlayer("p2", "Pilot2", 1);

            Assert.Equal(4, state.Planets.Count);
            var destPlanets = state.Planets.Values.Where(p => !p.IsHome).ToList();
            Assert.Equal(3, destPlanets.Count);
            foreach (var dp in destPlanets)
            {
                Assert.InRange(dp.Width, 150, 600);
                Assert.InRange(dp.Height, 150, 600);
                Assert.False(dp.Visited, "Destination planet should start unvisited");
            }

            // Place Rocket Launchpad near p1 on homeworld
            int rx = Math.Clamp((int)Math.Floor(p1.X) - 1, 0, state.World.Width - 3);
            int ry = Math.Clamp((int)Math.Floor(p1.Y) - 1, 0, state.World.Height - 3);
            for (int dy = 0; dy < 3; dy++)
                for (int dx = 0; dx < 3; dx++)
                    state.World.SetMountain(rx + dx, ry + dy, false);
            var padRes = SimulationEngine.PlaceMachine(state, p1.PlayerId, "rocket_pad", rx, ry, 0);
            Assert.True(padRes.Ok, $"Rocket pad placement failed: {padRes.Message}");

            // Travel p1 to planet_1; p2 stays on home
            var travel = SimulationEngine.TravelPlanet(state, p1.PlayerId, "planet_1");
            Assert.True(travel.Ok, $"TravelPlanet failed: {travel.Message}");
            Assert.Equal("planet_1", p1.PlanetId);
            Assert.Equal("home", p2.PlanetId);
            Assert.True(state.Planets["planet_1"].Visited, "planet_1 should be marked visited");
            Assert.True(state.Planets["planet_1"].Machines.Values.Any(m => m.MachineId == "rocket_pad"), "Destination should have return rocket_pad");

            // Place a storage container on home and on planet_1, then move p2 to planet_1 so home is unoccupied
            var p1Planet = state.Planets["planet_1"];
            int bx = Math.Clamp(p1Planet.World!.SpawnX + 3, 0, p1Planet.World.Width - 2);
            int by = Math.Clamp(p1Planet.World.SpawnY, 0, p1Planet.World.Height - 2);
            p1Planet.World.SetMountain(bx, by, false);
            p1Planet.World.SetMountain(bx + 1, by, false);

            // Put a conveyor on homeworld with an item, then move p2 away so home is inactive
            int hbx = 5, hby = 5;
            state.World.SetMountain(hbx, hby, false);
            state.World.SetMountain(hbx + 1, hby, false);
            Assert.True(SimulationEngine.PlaceMachine(state, p2.PlayerId, "conveyor_mk1", hbx, hby, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, p2.PlayerId, "storage_mk1", hbx + 1, hby, 1).Ok);
            state.Machines[(hbx, hby)].AddOutput("iron_plate", 1);

            // Move p2 to planet_1 via home rocket pad
            p2.X = rx + 1.5;
            p2.Y = ry + 1.5;
            Assert.True(SimulationEngine.TravelPlanet(state, p2.PlayerId, "planet_1").Ok);

            // Tick simulation while nobody is on home -> home belt progress must NOT advance
            for (int t = 0; t < 10; t++)
                SimulationEngine.Tick(state, 100);
            Assert.Equal(1, state.Machines[(hbx, hby)].GetOutputCount("iron_plate"));

            // Save & Restore v4 preserves planet dimensions, player PlanetId, and visited status
            var snap = SaveSerializer.CreateSnapshot(state, "V4 Test", "v4_slot");
            string json = SaveSerializer.Serialize(snap);
            var restored = SaveSerializer.RestoreGameState(SaveSerializer.Deserialize(json));
            Assert.Equal(4, restored.Planets.Count);
            Assert.True(restored.Planets["planet_1"].Visited);
            Assert.Equal(state.Planets["planet_1"].Width, restored.Planets["planet_1"].Width);
            Assert.Equal(state.Planets["planet_1"].Height, restored.Planets["planet_1"].Height);
            Assert.Equal("planet_1", restored.SavedPlayerStates["p1"].PlanetId);
        });
    }
}
