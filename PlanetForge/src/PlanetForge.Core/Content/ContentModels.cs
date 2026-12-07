using System.Text.Json.Serialization;

namespace PlanetForge.Core.Content;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum MachineCategory
{
    Extractor,
    Transport,
    Processor,
    Workbench,
    Storage,
    Hub,
    Rocket
}

public sealed record BiomeDef(
    string Id,
    string Name,
    int Tier,
    string ColorHex,
    double MoveSpeedMul);

public sealed record MapSizePreset(
    string Id,
    string Label,
    int Width,
    int Height,
    int MineCount,
    int MinSpacing);

public sealed record OreDef(
    string Id,
    string Name,
    int Tier,
    int RequiredDrillTier,
    string BiomeId,
    string ColorHex,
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
    int Tier,
    string? RequiredMilestoneId,
    int BaseCycleMs,
    IReadOnlyDictionary<string, int> BuildCost,
    string ColorHex,
    int FootprintW = 1,
    int FootprintH = 1,
    int InputCount = 0,
    int MaxOreTier = 0,
    int StorageCapacity = 0);

public sealed record RecipeDef(
    string Id,
    string MachineId,
    int Tier,
    string? RequiredMilestoneId,
    int DurationMs,
    IReadOnlyDictionary<string, int> Inputs,
    IReadOnlyDictionary<string, int> Outputs,
    string? Name = null);

public sealed record ManualRecipeDef(
    string Id,
    string Name,
    int Tier,
    string? RequiredMilestoneId,
    bool RequiresWorkbench,
    IReadOnlyDictionary<string, int> Inputs,
    IReadOnlyDictionary<string, int> Outputs);

public sealed record MilestoneDef(
    string Id,
    int Tier,
    int Index,
    string Name,
    string Description,
    IReadOnlyDictionary<string, int> Required,
    IReadOnlyList<string> Unlocks);

public sealed record GoalSpec(IReadOnlyDictionary<string, int> Required);

public sealed record CatalogSnapshot(
    int CatalogVersion,
    IReadOnlyList<BiomeDef> Biomes,
    IReadOnlyList<MapSizePreset> MapSizes,
    IReadOnlyList<OreDef> Ores,
    IReadOnlyList<ItemDef> Items,
    IReadOnlyList<MachineDef> Machines,
    IReadOnlyList<RecipeDef> Recipes,
    IReadOnlyList<ManualRecipeDef> ManualRecipes,
    IReadOnlyList<MilestoneDef> Milestones,
    IReadOnlyDictionary<string, int> FinalGoal,
    IReadOnlyDictionary<string, int> StarterInventory);
