using System.Text.Json.Serialization;

namespace PlanetForge.Core.World;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MinePurity
{
    Impure,
    Normal,
    Pure
}

public readonly record struct BiomeParams(
    double P1,
    double P2,
    double P3,
    double Freq1,
    double Freq2,
    int BiomeCount = 4);

public sealed class OreMine
{
    public string Id { get; }
    public int X { get; }
    public int Y { get; }
    public string OreId { get; }
    public MinePurity Purity { get; }
    public double PurityMul { get; }
    public bool Infinite { get; }

    public OreMine(
        string id,
        int x,
        int y,
        string oreId,
        MinePurity purity = MinePurity.Normal,
        bool infinite = true)
    {
        if (string.IsNullOrWhiteSpace(id)) throw new ArgumentException("Mine id cannot be empty.", nameof(id));
        if (string.IsNullOrWhiteSpace(oreId)) throw new ArgumentException("Ore id cannot be empty.", nameof(oreId));

        Id = id;
        X = x;
        Y = y;
        OreId = oreId;
        Purity = purity;
        PurityMul = GetPurityMultiplier(purity);
        Infinite = infinite;
    }

    public static double GetPurityMultiplier(MinePurity purity) => purity switch
    {
        MinePurity.Impure => 0.5,
        MinePurity.Pure => 2.0,
        _ => 1.0
    };

    public int Extract(int requestedAmount)
    {
        return requestedAmount > 0 ? requestedAmount : 0;
    }
}

public sealed class WorldMap
{
    private readonly Dictionary<int, OreMine> _minesByTile;
    private readonly double _maxDist;

    public int Width { get; }
    public int Height { get; }
    public int? HubX { get; private set; }
    public int? HubY { get; private set; }
    public bool HubPlaced => HubX.HasValue && HubY.HasValue;
    public int SpawnX { get; }
    public int SpawnY { get; }
    public int Seed { get; }
    public string MapSizeId { get; }
    public BiomeParams BiomeParams { get; }
    public byte[] ExploredBitset { get; }
    public byte[] MountainBitset { get; }
    public IReadOnlyList<OreMine> Mines { get; }
    public int ExploredCount { get; private set; }
    public long ExploredRev { get; private set; }
    public long MountainRev { get; private set; }

    public WorldMap(
        int width,
        int height,
        int? hubX,
        int? hubY,
        int seed,
        string mapSizeId,
        BiomeParams biomeParams,
        byte[] exploredBitset,
        IEnumerable<OreMine> mines,
        long exploredRev = 0,
        int? spawnX = null,
        int? spawnY = null,
        byte[]? mountainBitset = null,
        long mountainRev = 0)
    {
        if (width <= 0) throw new ArgumentOutOfRangeException(nameof(width));
        if (height <= 0) throw new ArgumentOutOfRangeException(nameof(height));
        if (hubX.HasValue != hubY.HasValue)
            throw new ArgumentException("HubX and HubY must either both be set or both be null.");
        if (hubX.HasValue && (hubX.Value < 0 || hubX.Value >= width || hubY!.Value < 0 || hubY.Value >= height))
            throw new ArgumentOutOfRangeException(nameof(hubX), "Hub coordinates out of bounds.");

        int resolvedSpawnX = spawnX ?? (width / 2);
        int resolvedSpawnY = spawnY ?? (height / 2);
        if (resolvedSpawnX < 0 || resolvedSpawnX >= width)
            throw new ArgumentOutOfRangeException(nameof(spawnX), "SpawnX out of bounds.");
        if (resolvedSpawnY < 0 || resolvedSpawnY >= height)
            throw new ArgumentOutOfRangeException(nameof(spawnY), "SpawnY out of bounds.");

        ArgumentNullException.ThrowIfNull(exploredBitset);
        ArgumentNullException.ThrowIfNull(mines);

        int expectedBytes = (width * height + 7) / 8;
        if (exploredBitset.Length != expectedBytes)
            throw new ArgumentException($"ExploredBitset length {exploredBitset.Length} does not match {expectedBytes}.", nameof(exploredBitset));
        if (mountainBitset is not null && mountainBitset.Length != expectedBytes)
            throw new ArgumentException($"MountainBitset length {mountainBitset.Length} does not match {expectedBytes}.", nameof(mountainBitset));

        Width = width;
        Height = height;
        HubX = hubX;
        HubY = hubY;
        SpawnX = resolvedSpawnX;
        SpawnY = resolvedSpawnY;
        Seed = seed;
        MapSizeId = string.IsNullOrWhiteSpace(mapSizeId) ? "custom" : mapSizeId;
        BiomeParams = biomeParams;
        ExploredBitset = exploredBitset;
        MountainBitset = mountainBitset ?? new byte[expectedBytes];
        ExploredRev = exploredRev;
        MountainRev = mountainRev;

        int centerX = width / 2;
        int centerY = height / 2;
        double maxDx = Math.Max(centerX, width - 1 - centerX);
        double maxDy = Math.Max(centerY, height - 1 - centerY);
        _maxDist = Math.Max(1.0, Math.Sqrt(maxDx * maxDx + maxDy * maxDy));

        var mineList = mines.ToArray();
        Mines = Array.AsReadOnly(mineList);
        _minesByTile = new Dictionary<int, OreMine>(mineList.Length);
        foreach (var mine in mineList)
        {
            _minesByTile[GetIndex(mine.X, mine.Y)] = mine;
        }

        ExploredCount = CountSetBits(exploredBitset, width * height);
    }

    public bool InBounds(int x, int y) => x >= 0 && x < Width && y >= 0 && y < Height;

    public int GetIndex(int x, int y) => y * Width + x;

    public bool IsHubPad(int x, int y) =>
        HubX.HasValue && HubY.HasValue && Math.Abs(x - HubX.Value) <= 1 && Math.Abs(y - HubY.Value) <= 1;

    public void SetHubPosition(int? hubX, int? hubY)
    {
        if (hubX.HasValue != hubY.HasValue)
            throw new ArgumentException("HubX and HubY must either both be set or both be null.");
        if (hubX.HasValue && !InBounds(hubX.Value, hubY!.Value))
            throw new ArgumentOutOfRangeException(nameof(hubX), "Hub coordinates out of bounds.");

        HubX = hubX;
        HubY = hubY;
    }

    public byte GetBiomeIndex(int x, int y)
    {
        if (!InBounds(x, y)) throw new ArgumentOutOfRangeException(nameof(x));

        int centerX = Width / 2;
        int centerY = Height / 2;
        if (Math.Abs(x - centerX) <= 2 && Math.Abs(y - centerY) <= 2)
            return 0;

        double dx = x - centerX;
        double dy = y - centerY;
        double normDist = Math.Sqrt(dx * dx + dy * dy) / _maxDist;
        double angle = Math.Atan2(dy, dx);

        double wave =
            0.06 * Math.Sin(angle * BiomeParams.Freq1 + BiomeParams.P1) +
            0.04 * Math.Cos(normDist * BiomeParams.Freq2 + BiomeParams.P2) +
            0.025 * Math.Sin(x * 0.08 + y * 0.07 + BiomeParams.P3);

        double d = Math.Clamp(normDist + wave, 0.0, 0.9999);

        if (BiomeParams.BiomeCount == 4)
        {
            return d switch
            {
                < 0.28 => 0,
                < 0.54 => 1,
                < 0.78 => 2,
                _ => 3
            };
        }

        return (byte)Math.Clamp((int)(d * BiomeParams.BiomeCount), 0, BiomeParams.BiomeCount - 1);
    }

    public bool IsExplored(int x, int y)
    {
        if (!InBounds(x, y)) return false;
        int idx = GetIndex(x, y);
        return (ExploredBitset[idx >> 3] & (1 << (idx & 7))) != 0;
    }

    public bool SetExplored(int x, int y)
    {
        if (!InBounds(x, y)) return false;
        int idx = GetIndex(x, y);
        int byteIdx = idx >> 3;
        byte mask = (byte)(1 << (idx & 7));
        if ((ExploredBitset[byteIdx] & mask) != 0)
            return false;

        ExploredBitset[byteIdx] |= mask;
        ExploredCount++;
        ExploredRev++;
        return true;
    }

    public bool IsMountain(int x, int y)
    {
        if (!InBounds(x, y)) return false;
        int idx = GetIndex(x, y);
        return (MountainBitset[idx >> 3] & (1 << (idx & 7))) != 0;
    }

    public bool SetMountain(int x, int y, bool value)
    {
        if (!InBounds(x, y)) return false;
        int idx = GetIndex(x, y);
        int byteIdx = idx >> 3;
        byte mask = (byte)(1 << (idx & 7));
        bool has = (MountainBitset[byteIdx] & mask) != 0;
        if (has == value) return false;
        if (value)
            MountainBitset[byteIdx] |= mask;
        else
            MountainBitset[byteIdx] &= (byte)~mask;
        MountainRev++;
        return true;
    }

    public int ClearMountainBox(int cx, int cy, int halfExtent = 2)
    {
        if (halfExtent < 0) return 0;
        int minX = Math.Max(0, cx - halfExtent);
        int maxX = Math.Min(Width - 1, cx + halfExtent);
        int minY = Math.Max(0, cy - halfExtent);
        int maxY = Math.Min(Height - 1, cy + halfExtent);

        int cleared = 0;
        for (int y = minY; y <= maxY; y++)
        {
            int rowOffset = y * Width;
            for (int x = minX; x <= maxX; x++)
            {
                int idx = rowOffset + x;
                int byteIdx = idx >> 3;
                byte mask = (byte)(1 << (idx & 7));
                if ((MountainBitset[byteIdx] & mask) != 0)
                {
                    MountainBitset[byteIdx] &= (byte)~mask;
                    cleared++;
                }
            }
        }

        if (cleared > 0)
            MountainRev++;

        return cleared;
    }

    public string EncodeMountainsRleB64() => EncodeExploredRleB64(MountainBitset, Width * Height);

    public static byte[] DecodeMountainsRleB64(string b64, int totalTiles) => DecodeExploredRleB64(b64, totalTiles);

    public OreMine? GetMineAt(int x, int y)
    {
        if (!InBounds(x, y)) return null;
        return _minesByTile.TryGetValue(GetIndex(x, y), out var mine) ? mine : null;
    }

    public double GetExploredPercent()
    {
        long total = (long)Width * Height;
        return total == 0 ? 0.0 : (double)ExploredCount * 100.0 / total;
    }

    public bool RevealAround(int tileX, int tileY, int radius = 7)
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
                    int byteIdx = idx >> 3;
                    byte mask = (byte)(1 << (idx & 7));
                    if ((ExploredBitset[byteIdx] & mask) == 0)
                    {
                        ExploredBitset[byteIdx] |= mask;
                        ExploredCount++;
                        revealedAny = true;
                    }
                }
            }
        }

        if (revealedAny)
            ExploredRev++;

        return revealedAny;
    }

    public string EncodeExploredRleB64() => EncodeExploredRleB64(ExploredBitset, Width * Height);

    public static string EncodeExploredRleB64(byte[] bitset, int totalTiles)
    {
        ArgumentNullException.ThrowIfNull(bitset);
        if (totalTiles < 0) throw new ArgumentOutOfRangeException(nameof(totalTiles));

        using var ms = new MemoryStream(256);
        int expectedBit = 0;
        int runLen = 0;

        for (int i = 0; i < totalTiles; i++)
        {
            int bit = (bitset[i >> 3] >> (i & 7)) & 1;
            if (bit == expectedBit)
            {
                runLen++;
            }
            else
            {
                WriteVarint(ms, (uint)runLen);
                expectedBit ^= 1;
                runLen = 1;
            }
        }

        if (runLen > 0)
            WriteVarint(ms, (uint)runLen);

        return Convert.ToBase64String(ms.ToArray());
    }

    public static byte[] DecodeExploredRleB64(string b64, int totalTiles)
    {
        ArgumentNullException.ThrowIfNull(b64);
        if (totalTiles < 0) throw new ArgumentOutOfRangeException(nameof(totalTiles));

        byte[] bitset = new byte[(totalTiles + 7) / 8];
        if (string.IsNullOrEmpty(b64) || totalTiles == 0)
            return bitset;

        byte[] raw = Convert.FromBase64String(b64);
        int offset = 0;
        int pos = 0;
        int bit = 0;

        while (offset < raw.Length && pos < totalTiles)
        {
            uint runLen = ReadVarint(raw, ref offset);
            int clamped = (int)Math.Min(runLen, (uint)(totalTiles - pos));

            if (bit == 1 && clamped > 0)
            {
                SetBitRange(bitset, pos, clamped);
            }

            pos += clamped;
            bit ^= 1;
        }

        return bitset;
    }

    private static void SetBitRange(byte[] bitset, int start, int count)
    {
        int end = start + count;
        int i = start;

        while (i < end && (i & 7) != 0)
        {
            bitset[i >> 3] |= (byte)(1 << (i & 7));
            i++;
        }

        while (i + 8 <= end)
        {
            bitset[i >> 3] = 0xFF;
            i += 8;
        }

        while (i < end)
        {
            bitset[i >> 3] |= (byte)(1 << (i & 7));
            i++;
        }
    }

    private static void WriteVarint(Stream stream, uint value)
    {
        while (value >= 0x80)
        {
            stream.WriteByte((byte)((value & 0x7F) | 0x80));
            value >>= 7;
        }
        stream.WriteByte((byte)value);
    }

    private static uint ReadVarint(byte[] buffer, ref int offset)
    {
        uint result = 0;
        int shift = 0;
        while (offset < buffer.Length)
        {
            byte b = buffer[offset++];
            result |= (uint)(b & 0x7F) << shift;
            if ((b & 0x80) == 0)
                return result;
            shift += 7;
            if (shift >= 35)
                throw new FormatException("Malformed varint in RLE bitset.");
        }
        throw new FormatException("Truncated varint in RLE bitset.");
    }

    private static int CountSetBits(byte[] bitset, int totalTiles)
    {
        int fullBytes = totalTiles >> 3;
        int count = 0;
        for (int i = 0; i < fullBytes; i++)
        {
            count += System.Numerics.BitOperations.PopCount(bitset[i]);
        }

        int rem = totalTiles & 7;
        if (rem > 0 && fullBytes < bitset.Length)
        {
            byte masked = (byte)(bitset[fullBytes] & ((1 << rem) - 1));
            count += System.Numerics.BitOperations.PopCount(masked);
        }

        return count;
    }
}
