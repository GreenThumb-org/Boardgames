namespace PlanetForge.Core.World;

public sealed class OreMine
{
    public string Id { get; }
    public int X { get; }
    public int Y { get; }
    public string OreId { get; }
    public int MaxOre { get; }
    public int RemainingOre { get; private set; }

    public OreMine(string id, int x, int y, string oreId, int maxOre, int? remainingOre = null)
    {
        if (string.IsNullOrWhiteSpace(id)) throw new ArgumentException("Mine id cannot be empty.", nameof(id));
        if (string.IsNullOrWhiteSpace(oreId)) throw new ArgumentException("Ore id cannot be empty.", nameof(oreId));
        if (maxOre <= 0) throw new ArgumentOutOfRangeException(nameof(maxOre), "MaxOre must be positive.");

        Id = id;
        X = x;
        Y = y;
        OreId = oreId;
        MaxOre = maxOre;
        RemainingOre = Math.Clamp(remainingOre ?? maxOre, 0, maxOre);
    }

    public int Extract(int requestedAmount)
    {
        if (requestedAmount <= 0 || RemainingOre <= 0)
            return 0;

        int extracted = Math.Min(requestedAmount, RemainingOre);
        RemainingOre -= extracted;
        return extracted;
    }
}

public sealed class WorldMap
{
    private readonly Dictionary<int, OreMine> _minesByTile;

    public int Width { get; }
    public int Height { get; }
    public int HubX { get; }
    public int HubY { get; }
    public int Seed { get; }
    public byte[] Biomes { get; }
    public bool[] Explored { get; }
    public IReadOnlyList<OreMine> Mines { get; }
    public int ExploredCount { get; private set; }

    public WorldMap(
        int width,
        int height,
        int hubX,
        int hubY,
        int seed,
        byte[] biomes,
        bool[] explored,
        IEnumerable<OreMine> mines)
    {
        if (width <= 0) throw new ArgumentOutOfRangeException(nameof(width));
        if (height <= 0) throw new ArgumentOutOfRangeException(nameof(height));
        ArgumentNullException.ThrowIfNull(biomes);
        ArgumentNullException.ThrowIfNull(explored);
        ArgumentNullException.ThrowIfNull(mines);

        int expectedLen = width * height;
        if (biomes.Length != expectedLen)
            throw new ArgumentException($"Biomes length {biomes.Length} does not match {expectedLen}.", nameof(biomes));
        if (explored.Length != expectedLen)
            throw new ArgumentException($"Explored length {explored.Length} does not match {expectedLen}.", nameof(explored));

        Width = width;
        Height = height;
        HubX = hubX;
        HubY = hubY;
        Seed = seed;
        Biomes = biomes;
        Explored = explored;

        var mineList = mines.ToArray();
        Mines = Array.AsReadOnly(mineList);
        _minesByTile = new Dictionary<int, OreMine>(mineList.Length);
        foreach (var mine in mineList)
        {
            _minesByTile[GetIndex(mine.X, mine.Y)] = mine;
        }

        int count = 0;
        for (int i = 0; i < explored.Length; i++)
        {
            if (explored[i]) count++;
        }
        ExploredCount = count;
    }

    public bool InBounds(int x, int y) => x >= 0 && x < Width && y >= 0 && y < Height;

    public int GetIndex(int x, int y) => y * Width + x;

    public bool IsHubPad(int x, int y) => Math.Abs(x - HubX) <= 1 && Math.Abs(y - HubY) <= 1;

    public byte GetBiomeIndex(int x, int y)
    {
        if (!InBounds(x, y)) throw new ArgumentOutOfRangeException(nameof(x));
        return Biomes[GetIndex(x, y)];
    }

    public bool IsExplored(int x, int y)
    {
        if (!InBounds(x, y)) return false;
        return Explored[GetIndex(x, y)];
    }

    public OreMine? GetMineAt(int x, int y)
    {
        if (!InBounds(x, y)) return null;
        return _minesByTile.TryGetValue(GetIndex(x, y), out var mine) ? mine : null;
    }

    public double GetExploredPercent()
    {
        int total = Width * Height;
        return total == 0 ? 0.0 : (double)ExploredCount * 100.0 / total;
    }

    public byte[] GetExploredBytes()
    {
        var bytes = new byte[Explored.Length];
        for (int i = 0; i < Explored.Length; i++)
        {
            bytes[i] = Explored[i] ? (byte)1 : (byte)0;
        }
        return bytes;
    }

    public bool RevealAround(int tileX, int tileY, int radius = 5)
    {
        if (radius < 0) return false;

        int minX = Math.Max(0, tileX - radius);
        int maxX = Math.Min(Width - 1, tileX + radius);
        int minY = Math.Max(0, tileY - radius);
        int maxY = Math.Min(Height - 1, tileY + radius);
        int radiusSq = radius * radius;

        bool revealedAny = false;
        for (int y = minY; y <= maxY; y++)
        {
            int dy = y - tileY;
            int dySq = dy * dy;
            int rowOffset = y * Width;

            for (int x = minX; x <= maxX; x++)
            {
                int dx = x - tileX;
                if (dx * dx + dySq <= radiusSq)
                {
                    int idx = rowOffset + x;
                    if (!Explored[idx])
                    {
                        Explored[idx] = true;
                        ExploredCount++;
                        revealedAny = true;
                    }
                }
            }
        }

        return revealedAny;
    }
}
