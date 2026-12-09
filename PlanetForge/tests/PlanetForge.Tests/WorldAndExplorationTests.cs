using System.Diagnostics;
using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

/// <summary>Shared builders for V3 tests.</summary>
public static class Kit
{
    public static GameState Flat(int w = 48, int h = 48, int seed = 1, IEnumerable<OreMine>? mines = null, bool unlockAll = true, bool placeHub = true)
    {
        var world = new WorldMap(
            w, h, null, null, seed, "custom",
            WorldGenerator.CreateBiomeParams(seed),
            new byte[(w * h + 7) / 8],
            mines ?? Array.Empty<OreMine>(),
            exploredRev: 0,
            spawnX: w / 2,
            spawnY: h / 2);
        var state = new GameState(world);
        state.AddOrReconnectPlayer("p1", "Builder", 0);
        var p = state.Players["p1"];
        p.X = w / 2 + 0.5;
        p.Y = h / 2 + 0.5;
        if (placeHub)
        {
            var hubOutcome = SimulationEngine.PlaceHub(state, "p1", w / 2 - 1, h / 2 - 1);
            if (!hubOutcome.Ok)
                throw new InvalidOperationException($"Kit.Flat failed to place Hub: {hubOutcome.ErrorCode} {hubOutcome.Message}");
        }
        if (unlockAll) UnlockAll(state);
        return state;
    }

    public static void UnlockAll(GameState state)
    {
        state.CurrentTier = GameRegistry.MaxTier;
        foreach (var m in state.Registry.Milestones) state.UnlockedIds.Add(m.Id);
    }

    public static void Stock(GameState state, int amount = 500, string playerId = "p1")
    {
        var player = state.Players[playerId];
        foreach (var item in state.Registry.Items) player.AddInventory(item.Id, amount);
    }
}

public static class WorldAndExplorationTests
{
    private const string Suite = "WorldAndExplorationTests";

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "Map size presets small/medium/large are 200x200, 500x500, 2000x2000", () =>
        {
            var reg = GameRegistry.Default;
            Assert.Equal(3, reg.MapSizes.Count);
            foreach (var (id, size) in new[] { ("small", 200), ("medium", 500), ("large", 2000) })
            {
                var preset = reg.GetMapSize(id);
                Assert.Equal(size, preset.Width, id);
                Assert.Equal(size, preset.Height, id);
                var map = WorldGenerator.Generate(7, id);
                Assert.Equal(size, map.Width);
                Assert.Equal(size, map.Height);
                Assert.Equal(id, map.MapSizeId);
                Assert.False(map.HubPlaced);
                Assert.Null(map.HubX);
                Assert.Null(map.HubY);
                int margin = Math.Min(12, Math.Max(4, size / 6));
                Assert.InRange(map.SpawnX, margin, size - margin - 1);
                Assert.InRange(map.SpawnY, margin, size - margin - 1);
            }
        });

        runner.Add(Suite, "2000x2000 generation completes in < 250ms (best of 5, after warm-up)", () =>
        {
            WorldGenerator.Generate(1, "small");
            long best = long.MaxValue;
            for (int i = 0; i < 5; i++)
            {
                var sw = Stopwatch.StartNew();
                var map = WorldGenerator.Generate(1000 + i, "large");
                sw.Stop();
                Assert.Equal(2000, map.Width);
                best = Math.Min(best, sw.ElapsedMilliseconds);
            }
            Console.WriteLine($"         large generation best = {best} ms");
            Assert.True(best < 250, $"2000x2000 generation took {best} ms (>= 250).");
        });

        runner.Add(Suite, "Scarce infinite mines cover all 6 ores and all 3 purities (Impure 0.5x / Normal 1.0x / Pure 2.0x)", () =>
        {
            var ores = new HashSet<string>(StringComparer.Ordinal);
            var purities = new HashSet<MinePurity>();
            foreach (string sizeId in new[] { "small", "medium", "large" })
            {
                var preset = GameRegistry.Default.GetMapSize(sizeId);
                for (int seed = 1; seed <= 24; seed++)
                {
                    var map = WorldGenerator.Generate(seed * 7919, sizeId);
                    Assert.True(map.Mines.Count >= 3, $"{sizeId}/{seed}: too few mines.");
                    Assert.True(map.Mines.Count <= preset.MineCount + 3, $"{sizeId}/{seed}: not scarce ({map.Mines.Count}).");
                    foreach (var oreId in new[] { "iron_ore", "copper_ore", "limestone" })
                    {
                        var m = map.Mines.FirstOrDefault(x =>
                            x.OreId == oreId &&
                            (Math.Abs(x.X - map.SpawnX) > 1 || Math.Abs(x.Y - map.SpawnY) > 1) &&
                            Math.Sqrt(Math.Pow(x.X - map.SpawnX, 2) + Math.Pow(x.Y - map.SpawnY, 2)) <= 40);
                        Assert.NotNull(m, $"{sizeId}/{seed}: no starter {oreId} near Spawn.");
                    }
                    foreach (var mine in map.Mines)
                    {
                        Assert.True(mine.Infinite, "mine must be infinite");
                        Assert.False(Math.Abs(mine.X - map.SpawnX) <= 1 && Math.Abs(mine.Y - map.SpawnY) <= 1, "3x3 spawn pad must be mine-free");
                        Assert.False(map.IsHubPad(mine.X, mine.Y));
                        Assert.True(map.InBounds(mine.X, mine.Y));
                        double expected = mine.Purity switch { MinePurity.Impure => 0.5, MinePurity.Pure => 2.0, _ => 1.0 };
                        Assert.Equal(expected, mine.PurityMul);
                        ores.Add(mine.OreId);
                        purities.Add(mine.Purity);
                    }
                    var tiles = new HashSet<(int, int)>(map.Mines.Select(x => (x.X, x.Y)));
                    Assert.Equal(map.Mines.Count, tiles.Count, "mine tiles must be unique");
                }
            }
            foreach (var oreId in new[] { "iron_ore", "copper_ore", "limestone", "coal", "quartz_ore", "titanium_ore" })
                Assert.True(ores.Contains(oreId), $"ore {oreId} never generated.");
            Assert.Equal(3, purities.Count);
        });

        runner.Add(Suite, "Generation is deterministic per seed and differs across seeds", () =>
        {
            string Sig(WorldMap m) => string.Join(";", m.Mines.Select(x => $"{x.X},{x.Y},{x.OreId},{x.Purity}"));
            Assert.Equal(Sig(WorldGenerator.Generate(5, "medium")), Sig(WorldGenerator.Generate(5, "medium")));
            Assert.NotEqual(Sig(WorldGenerator.Generate(5, "medium")), Sig(WorldGenerator.Generate(6, "medium")));
            int[] extreme = [0, int.MinValue, int.MaxValue, -1, 1];
            var sigs = new HashSet<string>();
            foreach (int s in extreme)
                Assert.True(sigs.Add(Sig(WorldGenerator.Generate(s, "small"))), $"seed {s} collided");
        });

        runner.Add(Suite, "Custom sizes >= 24 work, < 24 throw", () =>
        {
            foreach (var (w, h) in new[] { (24, 24), (26, 26), (24, 64), (64, 24), (96, 96) })
            {
                var map = WorldGenerator.Generate(3, null, w, h);
                Assert.Equal(w, map.Width);
                Assert.Equal(h, map.Height);
                Assert.True(map.Mines.Count >= 1);
                foreach (var mine in map.Mines) Assert.True(map.InBounds(mine.X, mine.Y));
            }
            Assert.Throws<ArgumentOutOfRangeException>(() => WorldGenerator.Generate(1, null, 23, 24));
            Assert.Throws<ArgumentOutOfRangeException>(() => WorldGenerator.Generate(1, null, 24, 23));
        });

        runner.Add(Suite, "Biomes are computed on demand (4 biomes, Hub core is meadow) and deterministic", () =>
        {
            var a = WorldGenerator.Generate(77, "small");
            var b = WorldGenerator.Generate(77, "small");
            var seen = new HashSet<byte>();
            for (int y = 0; y < a.Height; y += 3)
                for (int x = 0; x < a.Width; x += 3)
                {
                    byte bi = a.GetBiomeIndex(x, y);
                    Assert.Equal(bi, b.GetBiomeIndex(x, y));
                    seen.Add(bi);
                }
            Assert.Equal(4, seen.Count);
            for (int dy = -2; dy <= 2; dy++)
                for (int dx = -2; dx <= 2; dx++)
                    Assert.Equal((byte)0, a.GetBiomeIndex(a.Width / 2 + dx, a.Height / 2 + dy));
            var large = WorldGenerator.Generate(77, "large");
            Assert.Equal(4, Enumerable.Range(0, 40).SelectMany(i => Enumerable.Range(0, 40).Select(j => large.GetBiomeIndex(i * 50, j * 50))).Distinct().Count());
        });

        runner.Add(Suite, "Initial reveal radius 8 around Spawn; MovePlayer reveals radius 7 and bumps ExploredRev", () =>
        {
            var state = GameState.Create(11, "small");
            state.AddOrReconnectPlayer("p1", "Scout", 0);
            var w = state.World;
            Assert.True(w.IsExplored(w.SpawnX, w.SpawnY));
            Assert.True(w.IsExplored(w.SpawnX + 8, w.SpawnY));
            Assert.False(w.IsExplored(w.SpawnX + 9, w.SpawnY));
            int farX = w.SpawnX >= w.Width / 2 ? w.SpawnX - 30 : w.SpawnX + 30;
            Assert.False(w.IsExplored(farX, w.SpawnY));

            var p = state.Players["p1"];
            long rev = w.ExploredRev;
            int count = w.ExploredCount;
            for (int i = 0; i < 10; i++)
            {
                var r = SimulationEngine.MovePlayer(state, "p1", 1.2, 0);
                Assert.True(r.Ok);
            }
            Assert.True(w.ExploredRev > rev);
            Assert.True(w.ExploredCount > count);
            Assert.True(w.IsExplored(Math.Min(w.Width - 1, (int)p.X + 7), (int)p.Y));
            Assert.Equal(SimulationEngine.MaxMoveStep, 1.35);
            // Move clamps to MaxMoveStep
            double before = p.X;
            SimulationEngine.MovePlayer(state, "p1", 50, 0);
            Assert.True(p.X - before <= 1.35 * 1.5 + 1e-9);
            Assert.False(SimulationEngine.MovePlayer(state, "p1", double.NaN, 0).Ok);
        });

        runner.Add(Suite, "RLE explored bitset round-trips losslessly (empty, full, random, and 2000x2000 world)", () =>
        {
            int total = 2000 * 2000;
            var empty = new byte[(total + 7) / 8];
            Assert.True(empty.AsSpan().SequenceEqual(WorldMap.DecodeExploredRleB64(WorldMap.EncodeExploredRleB64(empty, total), total)));

            var full = new byte[(total + 7) / 8];
            Array.Fill(full, (byte)0xFF);
            for (int i = total; i < full.Length * 8; i++) full[i >> 3] &= (byte)~(1 << (i & 7));
            var fullRt = WorldMap.DecodeExploredRleB64(WorldMap.EncodeExploredRleB64(full, total), total);
            Assert.True(full.AsSpan().SequenceEqual(fullRt), "full bitset mismatch");

            var rnd = new Random(1234);
            var random = new byte[(total + 7) / 8];
            rnd.NextBytes(random);
            for (int i = total; i < random.Length * 8; i++) random[i >> 3] &= (byte)~(1 << (i & 7));
            var randRt = WorldMap.DecodeExploredRleB64(WorldMap.EncodeExploredRleB64(random, total), total);
            Assert.True(random.AsSpan().SequenceEqual(randRt), "random bitset mismatch");

            var map = WorldGenerator.Generate(42, "large");
            map.RevealAround(map.SpawnX, map.SpawnY, 30);
            map.RevealAround(100, 100, 20);
            map.RevealAround(1999, 1999, 15);
            map.RevealAround(0, 1999, 9);
            string b64 = map.EncodeExploredRleB64();
            Console.WriteLine($"         2000x2000 explored RLE = {b64.Length} chars, {map.ExploredCount} tiles");
            Assert.True(b64.Length < 40_000, $"RLE too large: {b64.Length}");
            var decoded = WorldMap.DecodeExploredRleB64(b64, total);
            Assert.True(map.ExploredBitset.AsSpan().SequenceEqual(decoded), "2000x2000 round-trip mismatch");
        });

        runner.Add(Suite, "Infinite mines never deplete: 1000 hand extractions and 1000 drill cycles", () =>
        {
            var mine = new OreMine("m1", 20, 20, "iron_ore", MinePurity.Pure);
            for (int i = 0; i < 1000; i++) Assert.Equal(1, mine.Extract(1));
            Assert.True(mine.Infinite);

            var state = Kit.Flat(48, 48, 5, [mine, new OreMine("m2", 30, 30, "iron_ore", MinePurity.Normal)]);
            var p = state.Players["p1"];
            p.X = 20.5; p.Y = 21.5;
            int start = p.GetInventoryCount("iron_ore");
            long now = 0;
            for (int i = 0; i < 1000; i++)
            {
                var r = SimulationEngine.Mine(state, "p1", 20, 20, now);
                Assert.True(r.Ok, $"mine #{i}: {r.Message}");
                now += SimulationEngine.HandMineCooldownMs;
            }
            Assert.Equal(start + 1000, p.GetInventoryCount("iron_ore"));
            Assert.False(SimulationEngine.Mine(state, "p1", 20, 20, now - 10).Ok, "cooldown must apply");

            Kit.Stock(state);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "drill_mk1", 30, 30, 1).Ok);
            int drilled = 0;
            for (int i = 0; i < 4000; i++)
            {
                SimulationEngine.Tick(state, 100);
                var d = state.Machines[(30, 30)];
                drilled += d.GetOutputCount("iron_ore");
                d.OutputBuffer.Clear();
            }
            Assert.True(drilled >= 390, $"drill produced only {drilled}.");
            Assert.NotNull(state.World.GetMineAt(30, 30));
        });
    }
}
