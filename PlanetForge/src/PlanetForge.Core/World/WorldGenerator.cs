using PlanetForge.Core.Content;

namespace PlanetForge.Core.World;

public static class WorldGenerator
{
    public const int DefaultWidth = 48;
    public const int DefaultHeight = 48;
    public const int InitialHubRevealRadius = 2;

    public static WorldMap Generate(
        int seed,
        GameRegistry? registry = null,
        int width = DefaultWidth,
        int height = DefaultHeight)
    {
        if (width < 8) throw new ArgumentOutOfRangeException(nameof(width), "Width must be at least 8.");
        if (height < 8) throw new ArgumentOutOfRangeException(nameof(height), "Height must be at least 8.");

        registry ??= GameRegistry.Default;
        var rng = new DeterministicRng(seed);

        int hubX = width / 2;
        int hubY = height / 2;

        byte[] biomes = GenerateBiomes(width, height, hubX, hubY, registry, rng);
        List<OreMine> mines = GenerateMines(width, height, hubX, hubY, biomes, registry, rng);
        bool[] explored = new bool[width * height];

        var map = new WorldMap(width, height, hubX, hubY, seed, biomes, explored, mines);
        map.RevealAround(hubX, hubY, InitialHubRevealRadius);
        return map;
    }

    private static byte[] GenerateBiomes(
        int width,
        int height,
        int hubX,
        int hubY,
        GameRegistry registry,
        DeterministicRng rng)
    {
        int biomeCount = registry.Biomes.Count;
        byte[] biomes = new byte[width * height];

        double maxDx = Math.Max(hubX, width - 1 - hubX);
        double maxDy = Math.Max(hubY, height - 1 - hubY);
        double maxDist = Math.Max(1.0, Math.Sqrt(maxDx * maxDx + maxDy * maxDy));

        double p1 = rng.NextDouble() * Math.PI * 2.0;
        double p2 = rng.NextDouble() * Math.PI * 2.0;
        double p3 = rng.NextDouble() * Math.PI * 2.0;
        double freq1 = 2.0 + rng.NextInt(0, 3);
        double freq2 = 7.0 + rng.NextDouble() * 4.0;

        for (int y = 0; y < height; y++)
        {
            double dy = y - hubY;
            int rowOffset = y * width;

            for (int x = 0; x < width; x++)
            {
                if (Math.Abs(x - hubX) <= 1 && Math.Abs(y - hubY) <= 1)
                {
                    biomes[rowOffset + x] = 0;
                    continue;
                }

                double dx = x - hubX;
                double normDist = Math.Sqrt(dx * dx + dy * dy) / maxDist;
                double angle = Math.Atan2(dy, dx);

                double wave =
                    0.06 * Math.Sin(angle * freq1 + p1) +
                    0.04 * Math.Cos(normDist * freq2 + p2) +
                    0.025 * Math.Sin(x * 0.25 + y * 0.21 + p3);

                double d = Math.Clamp(normDist + wave, 0.0, 0.9999);

                byte biomeIdx;
                if (biomeCount == 4)
                {
                    biomeIdx = d switch
                    {
                        < 0.28 => 0,
                        < 0.52 => 1,
                        < 0.76 => 2,
                        _ => 3
                    };
                }
                else
                {
                    biomeIdx = (byte)Math.Clamp((int)(d * biomeCount), 0, biomeCount - 1);
                }

                biomes[rowOffset + x] = biomeIdx;
            }
        }

        EnsureAllBiomesRepresented(width, height, hubX, hubY, biomes, biomeCount);
        return biomes;
    }

    private static void EnsureAllBiomesRepresented(
        int width,
        int height,
        int hubX,
        int hubY,
        byte[] biomes,
        int biomeCount)
    {
        if (width * height < biomeCount + 9) return;

        bool[] seen = new bool[biomeCount];
        for (int i = 0; i < biomes.Length; i++)
        {
            if (biomes[i] < biomeCount)
                seen[biomes[i]] = true;
        }

        for (int b = 0; b < biomeCount; b++)
        {
            if (seen[b]) continue;

            // Place missing biome in a small deterministic patch at proportional distance from hub
            double ratio = (b + 0.5) / biomeCount;
            int targetX = Math.Clamp((int)Math.Round(hubX + ratio * (width - 1 - hubX)), 0, width - 1);
            int targetY = Math.Clamp((int)Math.Round(hubY + ratio * (height - 1 - hubY)), 0, height - 1);
            if (Math.Abs(targetX - hubX) <= 1 && Math.Abs(targetY - hubY) <= 1)
            {
                targetX = Math.Min(width - 1, hubX + 2);
            }
            biomes[targetY * width + targetX] = (byte)b;
        }
    }

    private static List<OreMine> GenerateMines(
        int width,
        int height,
        int hubX,
        int hubY,
        byte[] biomes,
        GameRegistry registry,
        DeterministicRng rng)
    {
        var mines = new List<OreMine>();
        if (registry.Ores.Count == 0) return mines;

        var oreCounts = ComputeMineCounts(width, height, registry);
        var occupied = new HashSet<int>();
        int mineIdCounter = 0;

        for (int i = 0; i < registry.Ores.Count; i++)
        {
            var ore = registry.Ores[i];
            int countToPlace = oreCounts[i];
            if (countToPlace <= 0) continue;

            int primaryBiomeIdx = registry.TryGetBiomeIndex(ore.BiomeId, out int idx) ? idx : 0;
            var secondaryBiomeIndices = new HashSet<int>();
            if (ore.SecondaryBiomeIds is not null)
            {
                foreach (var secId in ore.SecondaryBiomeIds)
                {
                    if (registry.TryGetBiomeIndex(secId, out int secIdx))
                        secondaryBiomeIndices.Add(secIdx);
                }
            }

            for (int m = 0; m < countToPlace; m++)
            {
                if (!TryPickMineTile(
                    width, height, hubX, hubY, biomes,
                    primaryBiomeIdx, secondaryBiomeIndices,
                    occupied, mines, rng, out int tx, out int ty))
                {
                    break;
                }

                occupied.Add(ty * width + tx);
                int maxOre = rng.NextInt(ore.MineReserveRange.Min, ore.MineReserveRange.Max + 1);
                mines.Add(new OreMine($"mine_{mineIdCounter++}", tx, ty, ore.Id, maxOre));
            }
        }

        return mines;
    }

    private static int[] ComputeMineCounts(int width, int height, GameRegistry registry)
    {
        int oreCount = registry.Ores.Count;
        int[] counts = new int[oreCount];

        int totalDefault = 0;
        for (int i = 0; i < oreCount; i++)
        {
            totalDefault += Math.Max(0, registry.Ores[i].TargetCount);
        }

        if (width == DefaultWidth && height == DefaultHeight && totalDefault >= 14 && totalDefault <= 24)
        {
            for (int i = 0; i < oreCount; i++)
            {
                counts[i] = Math.Max(0, registry.Ores[i].TargetCount);
            }
            return counts;
        }

        int upperBound = Math.Max(1, (width * height) / 64);
        double scale = (width * (double)height) / (DefaultWidth * (double)DefaultHeight);
        int desiredTotal = (int)Math.Round(totalDefault * scale);

        if (width >= 24 && height >= 24 && upperBound >= 10)
        {
            desiredTotal = Math.Clamp(desiredTotal, 10, upperBound);
        }
        else
        {
            desiredTotal = Math.Clamp(desiredTotal, Math.Min(upperBound, oreCount), upperBound);
        }

        if (totalDefault <= 0)
        {
            for (int i = 0; i < desiredTotal; i++)
                counts[i % oreCount]++;
            return counts;
        }

        int assigned = 0;
        var remainders = new (int Index, double Rem)[oreCount];
        for (int i = 0; i < oreCount; i++)
        {
            double exact = desiredTotal * (registry.Ores[i].TargetCount / (double)totalDefault);
            int baseCount = (int)Math.Floor(exact);
            if (desiredTotal >= oreCount && baseCount == 0 && registry.Ores[i].TargetCount > 0)
            {
                baseCount = 1;
            }
            counts[i] = baseCount;
            assigned += baseCount;
            remainders[i] = (i, exact - baseCount);
        }

        // Trim if minimum-1 guarantee exceeded desiredTotal
        if (assigned > desiredTotal)
        {
            foreach (var item in remainders.OrderBy(r => r.Rem))
            {
                if (assigned <= desiredTotal) break;
                if (counts[item.Index] > 1)
                {
                    counts[item.Index]--;
                    assigned--;
                }
            }
            foreach (var item in remainders.OrderBy(r => r.Rem))
            {
                if (assigned <= desiredTotal) break;
                if (counts[item.Index] > 0)
                {
                    counts[item.Index]--;
                    assigned--;
                }
            }
        }
        else if (assigned < desiredTotal)
        {
            foreach (var item in remainders.OrderByDescending(r => r.Rem))
            {
                if (assigned >= desiredTotal) break;
                counts[item.Index]++;
                assigned++;
            }
        }

        return counts;
    }

    private static bool TryPickMineTile(
        int width,
        int height,
        int hubX,
        int hubY,
        byte[] biomes,
        int primaryBiomeIdx,
        HashSet<int> secondaryBiomeIndices,
        HashSet<int> occupied,
        List<OreMine> existingMines,
        DeterministicRng rng,
        out int outX,
        out int outY)
    {
        // Try progressively relaxed tiers:
        // 1: primary biome, spacing >= 3
        // 2: primary biome, spacing >= 2
        // 3: primary or secondary biome, spacing >= 2
        // 4: primary or secondary biome, spacing >= 1
        // 5: any biome, spacing >= 2
        // 6: any biome, spacing >= 1
        (bool PrimaryOnly, bool AllowSecondary, int MinChebyshevDist)[] passes =
        [
            (true, false, 3),
            (true, false, 2),
            (false, true, 2),
            (false, true, 1),
            (false, false, 2),
            (false, false, 1),
        ];

        var candidates = new List<(int X, int Y)>();

        foreach (var (primaryOnly, allowSecondary, minSpacing) in passes)
        {
            candidates.Clear();

            for (int y = 0; y < height; y++)
            {
                int rowOffset = y * width;
                for (int x = 0; x < width; x++)
                {
                    if (Math.Abs(x - hubX) <= 1 && Math.Abs(y - hubY) <= 1)
                        continue;

                    int idx = rowOffset + x;
                    if (occupied.Contains(idx))
                        continue;

                    byte b = biomes[idx];
                    if (primaryOnly)
                    {
                        if (b != primaryBiomeIdx) continue;
                    }
                    else if (allowSecondary)
                    {
                        if (b != primaryBiomeIdx && !secondaryBiomeIndices.Contains(b)) continue;
                    }

                    if (minSpacing > 1 && IsTooClose(x, y, existingMines, minSpacing))
                        continue;

                    candidates.Add((x, y));
                }
            }

            if (candidates.Count > 0)
            {
                var chosen = candidates[rng.NextInt(candidates.Count)];
                outX = chosen.X;
                outY = chosen.Y;
                return true;
            }
        }

        outX = 0;
        outY = 0;
        return false;
    }

    private static bool IsTooClose(int x, int y, List<OreMine> existingMines, int minChebyshevDist)
    {
        for (int i = 0; i < existingMines.Count; i++)
        {
            var m = existingMines[i];
            if (Math.Max(Math.Abs(x - m.X), Math.Abs(y - m.Y)) < minChebyshevDist)
                return true;
        }
        return false;
    }
}
