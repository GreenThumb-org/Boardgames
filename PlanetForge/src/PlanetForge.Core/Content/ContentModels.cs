using System.Text.Json.Serialization;

namespace PlanetForge.Core.Content;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MachineCategory
{
    Extractor,
    Transport,
    Processor
}

public sealed record BiomeDef(
    string Id,
    string Name,
    int Tier,
    string ColorHex,
    double MoveSpeedMul);

public sealed record ReserveRange(int Min, int Max);

public sealed record OreDef(
    string Id,
    string Name,
    int Tier,
    int RequiredDrillTier,
    string BiomeId,
    string ColorHex,
    [property: JsonIgnore] ReserveRange MineReserveRange,
    [property: JsonIgnore] int TargetCount = 2,
    [property: JsonIgnore] IReadOnlyList<string>? SecondaryBiomeIds = null);

public sealed record ItemDef(
    string Id,
    string Name,
    int Tier,
    bool IsRawOre,
    string ColorHex);

public sealed record MachineDef(
    string Id,
    string Name,
    MachineCategory Category,
    int RequiredMachineTier,
    int BaseCycleMs,
    IReadOnlyDictionary<string, int> BuildCost,
    string ColorHex);

public sealed record RecipeDef(
    string Id,
    string MachineId,
    int RequiredMachineTier,
    int DurationMs,
    IReadOnlyDictionary<string, int> Inputs,
    IReadOnlyDictionary<string, int> Outputs);

public sealed record DrillTierDef(
    int Tier,
    string Id,
    string Name,
    int MaxOreTier,
    int ExtractYield,
    int CooldownMs,
    IReadOnlyDictionary<string, int> Cost);

public sealed record MachineTierDef(
    int Tier,
    string Id,
    string Name,
    double SpeedMultiplier,
    int MaxExtractorOreTier,
    IReadOnlyList<string> Unlocks,
    IReadOnlyDictionary<string, int> Cost);

public sealed record GoalSpec(IReadOnlyDictionary<string, int> Required);

public sealed record CatalogSnapshot(
    int CatalogVersion,
    IReadOnlyList<BiomeDef> Biomes,
    IReadOnlyList<OreDef> Ores,
    IReadOnlyList<ItemDef> Items,
    IReadOnlyList<MachineDef> Machines,
    IReadOnlyList<RecipeDef> Recipes,
    IReadOnlyList<DrillTierDef> DrillTiers,
    IReadOnlyList<MachineTierDef> MachineTiers,
    IReadOnlyDictionary<string, int> GoalRequired);
