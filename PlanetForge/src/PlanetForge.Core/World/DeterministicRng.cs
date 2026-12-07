namespace PlanetForge.Core.World;

/// <summary>
/// Deterministic SplitMix64 PRNG supporting any 32-bit signed integer seed (including 0 and negative values).
/// </summary>
public sealed class DeterministicRng
{
    private ulong _state;

    public DeterministicRng(int seed)
    {
        _state = Mix64(unchecked((ulong)(long)seed) ^ 0x9E3779B97F4A7C15UL);
    }

    public ulong NextULong()
    {
        _state += 0x9E3779B97F4A7C15UL;
        return Mix64(_state);
    }

    public int NextInt(int maxExclusive)
    {
        if (maxExclusive <= 0)
            throw new ArgumentOutOfRangeException(nameof(maxExclusive), "maxExclusive must be positive.");

        return NextInt(0, maxExclusive);
    }

    public int NextInt(int minInclusive, int maxExclusive)
    {
        if (minInclusive > maxExclusive)
            throw new ArgumentOutOfRangeException(nameof(minInclusive), "minInclusive cannot exceed maxExclusive.");
        if (minInclusive == maxExclusive)
            return minInclusive;

        ulong range = (ulong)((long)maxExclusive - minInclusive);
        ulong threshold = ulong.MaxValue - (ulong.MaxValue % range);

        ulong value;
        do
        {
            value = NextULong();
        }
        while (value >= threshold);

        return (int)(minInclusive + (long)(value % range));
    }

    public double NextDouble()
    {
        return (NextULong() >> 11) * (1.0 / (1UL << 53));
    }

    private static ulong Mix64(ulong z)
    {
        z = (z ^ (z >> 30)) * 0xBF58476D1CE4E5B9UL;
        z = (z ^ (z >> 27)) * 0x94D049BB133111EBUL;
        return z ^ (z >> 31);
    }
}
