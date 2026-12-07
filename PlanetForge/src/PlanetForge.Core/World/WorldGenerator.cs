using PlanetForge.Core.Content;

namespace PlanetForge.Core.World;

public sealed record PlanetSpec(
    string Id,
    string Name,
    int Seed,
    int Width,
    int Height,
    bool IsHome);

public static class WorldGenerator
{
    public const int DefaultWidth = 200;
    public const int DefaultHeight = 200;
    public const string DefaultMapSizeId = "small";
    public const int InitialHubRevealRadius = 8;
    public const int InitialSpawnRevealRadius = 8;

    private const int MaxSamplingAttempts = 500;

    public static BiomeParams CreateBiomeParams(int seed, int biomeCount = 4)
    {
        var rng = new DeterministicRng(seed);
        return CreateBiomeParamsFromRng(rng, biomeCount);
    }

    private static BiomeParams CreateBiomeParamsFromRng(DeterministicRng rng, int biomeCount)
    {
        double p1 = rng.NextDouble() * Math.PI * 2.0;
        double p2 = rng.NextDouble() * Math.PI * 2.0;
        double p3 = rng.NextDouble() * Math.PI * 2.0;
        double freq1 = 2.0 + rng.NextInt(0, 3);
        double freq2 = 7.0 + rng.NextDouble() * 4.0;
        return new BiomeParams(p1, p2, p3, freq1, freq2, biomeCount);
    }

    public static WorldMap Generate(
        int seed,
        string mapSizeId,
        GameRegistry? registry = null)
    {
        registry ??= GameRegistry.Default;
        var preset = registry.TryGetMapSize(mapSizeId, out var found)
            ? found
            : registry.GetMapSize(DefaultMapSizeId);

        return Generate(seed, registry, preset.Width, preset.Height, preset.Id);
    }

    public static WorldMap Generate(
        int seed,
        GameRegistry? registry = null,
        int width = DefaultWidth,
        int height = DefaultHeight,
        string? mapSizeId = null)
    {
        if (width < 24) throw new ArgumentOutOfRangeException(nameof(width), "Width must be at least 24.");
        if (height < 24) throw new ArgumentOutOfRangeException(nameof(height), "Height must be at least 24.");

        registry ??= GameRegistry.Default;
        var rng = new DeterministicRng(seed);

        var biomeParams = CreateBiomeParamsFromRng(rng, registry.Biomes.Count);

        int margin = Math.Min(12, Math.Max(4, Math.Min(width, height) / 6));
        int spawnX = rng.NextInt(margin, width - margin);
        int spawnY = rng.NextInt(margin, height - margin);

        string resolvedSizeId = ResolveMapSizeId(registry, width, height, mapSizeId, out int targetMines, out int minSpacing);

        byte[] exploredBitset = new byte[(width * height + 7) / 8];
        var map = new WorldMap(width, height, null, null, seed, resolvedSizeId, biomeParams, exploredBitset, Array.Empty<OreMine>(), 0, spawnX, spawnY);
        var mines = GenerateMines(map, targetMines, minSpacing, registry, rng);

        var finalMap = new WorldMap(width, height, null, null, seed, resolvedSizeId, biomeParams, exploredBitset, mines, 0, spawnX, spawnY);
        GenerateMountains(finalMap, rng);
        finalMap.RevealAround(spawnX, spawnY, InitialSpawnRevealRadius);
        return finalMap;
    }

    public static IReadOnlyList<PlanetSpec> CreateDestinationPlanetSpecs(int homeSeed)
    {
        var rng = new DeterministicRng(unchecked(homeSeed ^ 0x51F7A39B));
        string[] ids = ["planet_1", "planet_2", "planet_3"];
        string[] names = ["Aurelia-IV", "Vespera-IX", "Kalypso-II"];
        var list = new List<PlanetSpec>(ids.Length);
        for (int i = 0; i < ids.Length; i++)
        {
            int pSeed = rng.NextInt(1, int.MaxValue);
            int w = rng.NextInt(150, 601);
            int h = rng.NextInt(150, 601);
            list.Add(new PlanetSpec(ids[i], names[i], pSeed, w, h, false));
        }
        return list;
    }

    private static void GenerateMountains(WorldMap map, DeterministicRng rng)
    {
        int width = map.Width;
        int height = map.Height;
        int totalTiles = width * height;
        int targetClusters = Math.Clamp(totalTiles / 180, 12, 160);

        var mineBuffer = new HashSet<long>();
        foreach (var mine in map.Mines)
        {
            for (int dy = -2; dy <= 2; dy++)
            {
                for (int dx = -2; dx <= 2; dx++)
                {
                    int nx = mine.X + dx;
                    int ny = mine.Y + dy;
                    if (map.InBounds(nx, ny))
                        mineBuffer.Add((long)ny * width + nx);
                }
            }
        }

        const int spawnSafeRadiusSq = 10 * 10;
        for (int c = 0; c < targetClusters; c++)
        {
            int cx = rng.NextInt(2, Math.Max(3, width - 2));
            int cy = rng.NextInt(2, Math.Max(3, height - 2));
            int rx = rng.NextInt(2, 6);
            int ry = rng.NextInt(2, 6);
            double rot = rng.NextDouble() * Math.PI;
            double cosR = Math.Cos(rot);
            double sinR = Math.Sin(rot);

            int bound = Math.Max(rx, ry) + 1;
            int minX = Math.Max(0, cx - bound);
            int maxX = Math.Min(width - 1, cx + bound);
            int minY = Math.Max(0, cy - bound);
            int maxY = Math.Min(height - 1, cy + bound);

            for (int y = minY; y <= maxY; y++)
            {
                for (int x = minX; x <= maxX; x++)
                {
                    int sdx = x - map.SpawnX;
                    int sdy = y - map.SpawnY;
                    if (sdx * sdx + sdy * sdy <= spawnSafeRadiusSq)
                        continue;

                    if (mineBuffer.Contains((long)y * width + x))
                        continue;

                    double ox = x - cx;
                    double oy = y - cy;
                    double lx = ox * cosR + oy * sinR;
                    double ly = -ox * sinR + oy * cosR;
                    double norm = (lx * lx) / (rx * rx) + (ly * ly) / (ry * ry);
                    double jitter = 0.15 * Math.Sin(x * 0.7 + y * 0.5 + c);
                    if (norm + jitter <= 1.0)
                    {
                        map.SetMountain(x, y, true);
                    }
                }
            }
        }
    }

    private static string ResolveMapSizeId(
        GameRegistry registry,
        int width,
        int height,
        string? mapSizeId,
        out int mineCount,
        out int minSpacing)
    {
        if (!string.IsNullOrWhiteSpace(mapSizeId) &&
            registry.TryGetMapSize(mapSizeId, out var namedPreset) &&
            namedPreset.Width == width &&
            namedPreset.Height == height)
        {
            mineCount = namedPreset.MineCount;
            minSpacing = namedPreset.MinSpacing;
            return namedPreset.Id;
        }

        foreach (var preset in registry.MapSizes)
        {
            if (preset.Width == width && preset.Height == height)
            {
                mineCount = preset.MineCount;
                minSpacing = preset.MinSpacing;
                return preset.Id;
            }
        }

        double areaScale = (width * (double)height) / (200.0 * 200.0);
        mineCount = Math.Clamp((int)Math.Round(18.0 * areaScale), 6, 60);
        minSpacing = Math.Clamp((int)Math.Round(Math.Min(width, height) * 0.08), 3, 110);
        return "custom";
    }

    private static List<OreMine> GenerateMines(
        WorldMap map,
        int targetTotalMines,
        int minSpacing,
        GameRegistry registry,
        DeterministicRng rng)
    {
        var mines = new List<OreMine>(targetTotalMines);
        if (registry.Ores.Count == 0) return mines;

        var occupied = new HashSet<long>();
        int width = map.Width;
        int height = map.Height;
        int spawnX = map.SpawnX;
        int spawnY = map.SpawnY;
        int centerX = width / 2;
        int centerY = height / 2;

        double maxDx = Math.Max(centerX, width - 1 - centerX);
        double maxDy = Math.Max(centerY, height - 1 - centerY);
        double maxDist = Math.Max(1.0, Math.Sqrt(maxDx * maxDx + maxDy * maxDy));

        int mineCounter = 0;

        // 1. Guarantee 1 iron_ore, 1 copper_ore, 1 limestone, 1 sulfur_ore within 8..34 tiles of Spawn (outside 3x3 spawn pad)
        string[] starterOres = ["iron_ore", "copper_ore", "limestone", "sulfur_ore"];
        int maxNearR = Math.Min(34, Math.Max(8, Math.Min(width, height) / 2 - 2));
        int minNearR = Math.Min(8, Math.Max(3, maxNearR - 3));
        int starterSpacing = Math.Min(minSpacing, Math.Max(3, maxNearR / 4));

        var placedCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (string oreId in starterOres)
        {
            if (!registry.TryGetOre(oreId, out _))
                continue;

            if (TrySampleNearSpawn(map, spawnX, spawnY, minNearR, maxNearR, starterSpacing, occupied, mines, rng, out int sx, out int sy))
            {
                occupied.Add((long)sy * width + sx);
                var purity = RollPurity(sx, sy, centerX, centerY, maxDist, rng);
                mines.Add(new OreMine($"mine_{mineCounter++}", sx, sy, oreId, purity, infinite: true));
                placedCounts[oreId] = placedCounts.GetValueOrDefault(oreId) + 1;
            }
        }

        // 2. Allocate remaining scarce mines across all ores proportionally
        int remaining = Math.Max(0, targetTotalMines - mines.Count);
        var countsByOre = AllocateRemainingMineCounts(remaining, placedCounts, registry);

        for (int i = 0; i < registry.Ores.Count; i++)
        {
            var ore = registry.Ores[i];
            int countToPlace = countsByOre[i];
            if (countToPlace <= 0) continue;

            int primaryBiomeIdx = registry.TryGetBiomeIndex(ore.BiomeId, out int pIdx) ? pIdx : 0;
            var secondaryBiomeIndices = new HashSet<int>();
            if (ore.SecondaryBiomeIds is not null)
            {
                foreach (string secId in ore.SecondaryBiomeIds)
                {
                    if (registry.TryGetBiomeIndex(secId, out int sIdx))
                        secondaryBiomeIndices.Add(sIdx);
                }
            }

            for (int m = 0; m < countToPlace; m++)
            {
                if (!TrySampleScarceMine(
                    map, spawnX, spawnY, minSpacing,
                    primaryBiomeIdx, secondaryBiomeIndices,
                    occupied, mines, rng, out int tx, out int ty))
                {
                    break;
                }

                occupied.Add((long)ty * width + tx);
                var purity = RollPurity(tx, ty, centerX, centerY, maxDist, rng);
                mines.Add(new OreMine($"mine_{mineCounter++}", tx, ty, ore.Id, purity, infinite: true));
            }
        }

        return mines;
    }

    private static int[] AllocateRemainingMineCounts(
        int remaining,
        Dictionary<string, int> placedCounts,
        GameRegistry registry)
    {
        int oreCount = registry.Ores.Count;
        int[] counts = new int[oreCount];
        if (remaining <= 0) return counts;

        // Guarantee at least 1 of every ore that hasn't been placed yet if budget allows
        for (int i = 0; i < oreCount && remaining > 0; i++)
        {
            if (placedCounts.GetValueOrDefault(registry.Ores[i].Id) == 0)
            {
                counts[i]++;
                remaining--;
            }
        }

        if (remaining <= 0) return counts;

        int totalWeight = 0;
        for (int i = 0; i < oreCount; i++)
            totalWeight += Math.Max(1, registry.Ores[i].TargetCount);

        var rems = new (int Index, double Rem)[oreCount];
        int assigned = 0;
        for (int i = 0; i < oreCount; i++)
        {
            double exact = remaining * (Math.Max(1, registry.Ores[i].TargetCount) / (double)totalWeight);
            int baseVal = (int)Math.Floor(exact);
            counts[i] += baseVal;
            assigned += baseVal;
            rems[i] = (i, exact - baseVal);
        }

        int leftover = remaining - assigned;
        foreach (var item in rems.OrderByDescending(r => r.Rem))
        {
            if (leftover <= 0) break;
            counts[item.Index]++;
            leftover--;
        }

        return counts;
    }

    private static bool TrySampleNearSpawn(
        WorldMap map,
        int spawnX,
        int spawnY,
        int minR,
        int maxR,
        int spacing,
        HashSet<long> occupied,
        List<OreMine> existingMines,
        DeterministicRng rng,
        out int pickedX,
        out int pickedY)
    {
        int minSpacingSq = spacing * spacing;
        for (int attempt = 0; attempt < MaxSamplingAttempts; attempt++)
        {
            double angle = rng.NextDouble() * Math.PI * 2.0;
            double dist = minR + rng.NextDouble() * Math.Max(1, maxR - minR);
            int x = Math.Clamp((int)Math.Round(spawnX + Math.Cos(angle) * dist), 1, map.Width - 2);
            int y = Math.Clamp((int)Math.Round(spawnY + Math.Sin(angle) * dist), 1, map.Height - 2);

            if (Math.Abs(x - spawnX) <= 1 && Math.Abs(y - spawnY) <= 1)
                continue;

            long key = (long)y * map.Width + x;
            if (occupied.Contains(key))
                continue;

            int activeSpacingSq = attempt < 350 ? minSpacingSq : Math.Max(4, minSpacingSq / 4);
            if (IsTooCloseToExisting(x, y, existingMines, activeSpacingSq))
                continue;

            pickedX = x;
            pickedY = y;
            return true;
        }

        pickedX = 0;
        pickedY = 0;
        return false;
    }

    private static bool TrySampleScarceMine(
        WorldMap map,
        int spawnX,
        int spawnY,
        int minSpacing,
        int primaryBiomeIdx,
        HashSet<int> secondaryBiomeIndices,
        HashSet<long> occupied,
        List<OreMine> existingMines,
        DeterministicRng rng,
        out int pickedX,
        out int pickedY)
    {
        int minSpacingSq = minSpacing * minSpacing;
        int minX = 1;
        int maxX = Math.Max(2, map.Width - 1);
        int minY = 1;
        int maxY = Math.Max(2, map.Height - 1);

        for (int attempt = 0; attempt < MaxSamplingAttempts; attempt++)
        {
            int x = rng.NextInt(minX, maxX);
            int y = rng.NextInt(minY, maxY);

            if (Math.Abs(x - spawnX) <= 1 && Math.Abs(y - spawnY) <= 1)
                continue;

            long key = (long)y * map.Width + x;
            if (occupied.Contains(key))
                continue;

            byte biomeIdx = map.GetBiomeIndex(x, y);
            if (attempt < 200)
            {
                if (biomeIdx != primaryBiomeIdx)
                    continue;
            }
            else if (attempt < 350)
            {
                if (biomeIdx != primaryBiomeIdx && !secondaryBiomeIndices.Contains(biomeIdx))
                    continue;
            }

            int activeSpacingSq = attempt < 420 ? minSpacingSq : Math.Max(4, minSpacingSq / 4);
            if (IsTooCloseToExisting(x, y, existingMines, activeSpacingSq))
                continue;

            pickedX = x;
            pickedY = y;
            return true;
        }

        pickedX = 0;
        pickedY = 0;
        return false;
    }

    private static bool IsTooCloseToExisting(int x, int y, List<OreMine> mines, int minDistSq)
    {
        for (int i = 0; i < mines.Count; i++)
        {
            int dx = x - mines[i].X;
            int dy = y - mines[i].Y;
            if (dx * dx + dy * dy < minDistSq)
                return true;
        }
        return false;
    }

    private static MinePurity RollPurity(int x, int y, int hubX, int hubY, double maxDist, DeterministicRng rng)
    {
        double dx = x - hubX;
        double dy = y - hubY;
        double normDist = Math.Sqrt(dx * dx + dy * dy) / maxDist;
        double roll = rng.NextDouble();

        if (normDist < 0.22)
        {
            if (roll < 0.45) return MinePurity.Impure;
            if (roll < 0.90) return MinePurity.Normal;
            return MinePurity.Pure;
        }

        if (normDist < 0.58)
        {
            if (roll < 0.25) return MinePurity.Impure;
            if (roll < 0.75) return MinePurity.Normal;
            return MinePurity.Pure;
        }

        if (roll < 0.10) return MinePurity.Impure;
        if (roll < 0.45) return MinePurity.Normal;
        return MinePurity.Pure;
    }
}
