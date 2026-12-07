using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class WorldAndExplorationTests
{
    private const string Suite = "WorldAndExplorationTests";

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "Initial map starts unexplored except small Hub pad (< 2%)", () =>
        {
            var map = WorldGenerator.Generate(12345);
            int totalTiles = map.Width * map.Height;

            Assert.Equal(48, map.Width);
            Assert.Equal(48, map.Height);
            Assert.True(map.ExploredCount > 0, "Hub pad should be initially explored.");
            Assert.True(map.ExploredCount <= 13, $"Expected <= 13 initial explored tiles, got {map.ExploredCount}.");
            Assert.True(map.GetExploredPercent() < 2.0, $"Expected < 2% initial explored, got {map.GetExploredPercent():F2}%.");

            // Corners must start unexplored
            Assert.False(map.IsExplored(0, 0), "Top-left corner should start unexplored.");
            Assert.False(map.IsExplored(map.Width - 1, map.Height - 1), "Bottom-right corner should start unexplored.");
            Assert.True(map.IsExplored(map.HubX, map.HubY), "Hub center must be explored.");
            Assert.Equal(totalTiles, map.Explored.Length);
        });

        runner.Add(Suite, "Moving player reveals new tiles monotonically across directions", () =>
        {
            var state = GameState.Create(4242);
            state.AddOrReconnectPlayer("p1", "Explorer", 0);

            int afterSpawn = state.World.ExploredCount;
            Assert.True(afterSpawn > 13, "Spawning player with VisionRadius=5 should reveal beyond initial Hub pad.");

            // Walk East, North, West, South in steps and verify monotonic growth
            int prev = afterSpawn;
            (double dx, double dy)[] route =
            [
                (1.5, 0), (1.5, 0), (1.5, 0), (1.5, 0), (1.5, 0),
                (0, -1.5), (0, -1.5), (0, -1.5), (0, -1.5),
                (-1.5, 0), (-1.5, 0), (-1.5, 0), (-1.5, 0), (-1.5, 0), (-1.5, 0),
                (0, 1.5), (0, 1.5), (0, 1.5), (0, 1.5), (0, 1.5),
            ];

            foreach (var (dx, dy) in route)
            {
                var outcome = SimulationEngine.MovePlayer(state, "p1", dx, dy);
                Assert.True(outcome.Ok, outcome.Message);
                int current = state.World.ExploredCount;
                Assert.True(current >= prev, $"ExploredCount decreased from {prev} to {current}.");
                prev = current;
            }

            Assert.True(prev > afterSpawn, $"Expected exploration coverage to grow beyond {afterSpawn}, got {prev}.");

            // Non-finite movement is rejected cleanly
            var badMove = SimulationEngine.MovePlayer(state, "p1", double.NaN, 0);
            Assert.False(badMove.Ok);
            Assert.Equal(SimulationEngine.ErrorInvalidAction, badMove.ErrorCode);
        });

        runner.Add(Suite, "Generated 48x48 maps contain all 4 distinct biome tiers", () =>
        {
            var registry = GameRegistry.Default;
            int[] seeds = [0, -1, -987654, 1, 12345, 777777];

            foreach (int seed in seeds)
            {
                var map = WorldGenerator.Generate(seed, registry);
                var seenBiomes = new HashSet<string>(StringComparer.Ordinal);

                for (int y = 0; y < map.Height; y++)
                {
                    for (int x = 0; x < map.Width; x++)
                    {
                        byte idx = map.GetBiomeIndex(x, y);
                        var biome = registry.GetBiomeByIndex(idx);
                        seenBiomes.Add(biome.Id);
                    }
                }

                Assert.Equal(4, seenBiomes.Count, $"Seed {seed} missing biomes.");
                Assert.True(seenBiomes.Contains("meadow_flats"), $"Seed {seed} missing meadow_flats.");
                Assert.True(seenBiomes.Contains("crimson_dunes"), $"Seed {seed} missing crimson_dunes.");
                Assert.True(seenBiomes.Contains("basalt_crags"), $"Seed {seed} missing basalt_crags.");
                Assert.True(seenBiomes.Contains("crystal_tundra"), $"Seed {seed} missing crystal_tundra.");
            }
        });

        runner.Add(Suite, "Generated map has bounded finite mines, excludes 3x3 Hub pad, and is deterministic", () =>
        {
            int[] seeds = [0, -42, -2147483648, 1337, 99999];

            foreach (int seed in seeds)
            {
                var mapA = WorldGenerator.Generate(seed);
                var mapB = WorldGenerator.Generate(seed);

                Assert.InRange(mapA.Mines.Count, 14, 24, $"Seed {seed} mine count out of bounds.");
                Assert.SequenceEqual(mapA.Biomes, mapB.Biomes, $"Seed {seed} biomes not deterministic.");
                Assert.Equal(mapA.Mines.Count, mapB.Mines.Count);

                var occupied = new HashSet<(int X, int Y)>();
                for (int i = 0; i < mapA.Mines.Count; i++)
                {
                    var mA = mapA.Mines[i];
                    var mB = mapB.Mines[i];

                    Assert.Equal(mA.Id, mB.Id);
                    Assert.Equal(mA.X, mB.X);
                    Assert.Equal(mA.Y, mB.Y);
                    Assert.Equal(mA.OreId, mB.OreId);
                    Assert.Equal(mA.MaxOre, mB.MaxOre);
                    Assert.Equal(mA.MaxOre, mA.RemainingOre);
                    Assert.True(mA.MaxOre > 0, "Mine MaxOre must be positive.");
                    Assert.True(mapA.InBounds(mA.X, mA.Y), "Mine must be in bounds.");
                    Assert.False(mapA.IsHubPad(mA.X, mA.Y), $"Mine {mA.Id} overlaps 3x3 Hub pad at ({mA.X},{mA.Y}).");
                    Assert.True(occupied.Add((mA.X, mA.Y)), $"Duplicate mine at ({mA.X},{mA.Y}).");
                }
            }

            // Different seeds produce distinct layouts
            var mapZero = WorldGenerator.Generate(0);
            var mapNeg = WorldGenerator.Generate(-1);
            bool anyDiff = false;
            for (int i = 0; i < Math.Min(mapZero.Mines.Count, mapNeg.Mines.Count); i++)
            {
                if (mapZero.Mines[i].X != mapNeg.Mines[i].X || mapZero.Mines[i].Y != mapNeg.Mines[i].Y)
                {
                    anyDiff = true;
                    break;
                }
            }
            Assert.True(anyDiff, "Seed 0 and Seed -1 should not produce identical mine coordinates.");

            // Custom map size scales within upper bound
            var custom = WorldGenerator.Generate(555, width: 32, height: 32);
            Assert.InRange(custom.Mines.Count, 10, (32 * 32) / 64);
        });

        runner.Add(Suite, "Mining decrements RemainingOre to 0 and refuses over-extraction past 0", () =>
        {
            var biomes = new byte[16 * 16];
            var explored = new bool[16 * 16];
            var mine = new OreMine("mine_test", 9, 8, "iron_ore", 5);
            var world = new WorldMap(16, 16, 8, 8, 1, biomes, explored, [mine]);
            var state = new GameState(world);
            state.AddOrReconnectPlayer("p1", "Miner", 0);

            int initialIron = state.GetInventoryCount("iron_ore");
            long nowMs = 1000;

            for (int swing = 0; swing < 5; swing++)
            {
                var res = SimulationEngine.Mine(state, "p1", 9, 8, nowMs);
                Assert.True(res.Ok, $"Expected swing {swing + 1} to succeed: {res.Message}");
                Assert.Equal(5 - (swing + 1), mine.RemainingOre);
                nowMs += 600;
            }

            Assert.Equal(0, mine.RemainingOre);
            Assert.Equal(initialIron + 5, state.GetInventoryCount("iron_ore"));

            // Over-extraction past 0 must fail and not alter inventory or go negative
            var overExtract = SimulationEngine.Mine(state, "p1", 9, 8, nowMs + 600);
            Assert.False(overExtract.Ok);
            Assert.Equal(SimulationEngine.ErrorInvalidAction, overExtract.ErrorCode);
            Assert.Equal(0, mine.RemainingOre);
            Assert.Equal(initialIron + 5, state.GetInventoryCount("iron_ore"));

            // Direct OreMine.Extract also refuses extraction past 0
            Assert.Equal(0, mine.Extract(10));
            Assert.Equal(0, mine.RemainingOre);
        });
    }
}
