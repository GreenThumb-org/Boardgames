using System.Collections.ObjectModel;
using System.Diagnostics.CodeAnalysis;

namespace PlanetForge.Core.Content;

public sealed class GameRegistry
{
    public const int MaxTier = 3;

    private readonly Dictionary<string, BiomeDef> _biomesById;
    private readonly Dictionary<string, int> _biomeIndexById;
    private readonly Dictionary<string, MapSizePreset> _mapSizesById;
    private readonly Dictionary<string, OreDef> _oresById;
    private readonly Dictionary<string, ItemDef> _itemsById;
    private readonly Dictionary<string, MachineDef> _machinesById;
    private readonly Dictionary<string, RecipeDef> _recipesById;
    private readonly Dictionary<string, ManualRecipeDef> _manualRecipesById;
    private readonly Dictionary<string, MilestoneDef> _milestonesById;
    private readonly Dictionary<string, IReadOnlyList<RecipeDef>> _recipesByMachineId;

    public static GameRegistry Default { get; } = CreateDefault();

    public int CatalogVersion { get; }
    public IReadOnlyList<BiomeDef> Biomes { get; }
    public IReadOnlyList<MapSizePreset> MapSizes { get; }
    public IReadOnlyList<OreDef> Ores { get; }
    public IReadOnlyList<ItemDef> Items { get; }
    public IReadOnlyList<MachineDef> Machines { get; }
    public IReadOnlyList<RecipeDef> Recipes { get; }
    public IReadOnlyList<ManualRecipeDef> ManualRecipes { get; }
    public IReadOnlyList<MilestoneDef> Milestones { get; }
    public IReadOnlyDictionary<string, int> StarterInventory { get; }
    public GoalSpec Goal { get; }

    public GameRegistry(
        int catalogVersion,
        IEnumerable<BiomeDef> biomes,
        IEnumerable<MapSizePreset> mapSizes,
        IEnumerable<OreDef> ores,
        IEnumerable<ItemDef> items,
        IEnumerable<MachineDef> machines,
        IEnumerable<RecipeDef> recipes,
        IEnumerable<ManualRecipeDef> manualRecipes,
        IEnumerable<MilestoneDef> milestones,
        IReadOnlyDictionary<string, int> starterInventory,
        GoalSpec goal)
    {
        ArgumentNullException.ThrowIfNull(biomes);
        ArgumentNullException.ThrowIfNull(mapSizes);
        ArgumentNullException.ThrowIfNull(ores);
        ArgumentNullException.ThrowIfNull(items);
        ArgumentNullException.ThrowIfNull(machines);
        ArgumentNullException.ThrowIfNull(recipes);
        ArgumentNullException.ThrowIfNull(manualRecipes);
        ArgumentNullException.ThrowIfNull(milestones);
        ArgumentNullException.ThrowIfNull(starterInventory);
        ArgumentNullException.ThrowIfNull(goal);

        CatalogVersion = catalogVersion;

        var biomeList = biomes.ToArray();
        var mapSizeList = mapSizes.ToArray();
        var oreList = ores.ToArray();
        var itemList = items.ToArray();
        var machineList = machines.ToArray();
        var recipeList = recipes.ToArray();
        var manualList = manualRecipes.ToArray();
        var milestoneList = milestones.OrderBy(m => m.Index).ToArray();

        if (biomeList.Length == 0) throw new ArgumentException("At least one biome is required.", nameof(biomes));
        if (mapSizeList.Length == 0) throw new ArgumentException("At least one map size is required.", nameof(mapSizes));

        Biomes = Array.AsReadOnly(biomeList);
        MapSizes = Array.AsReadOnly(mapSizeList);
        Ores = Array.AsReadOnly(oreList);
        Items = Array.AsReadOnly(itemList);
        Machines = Array.AsReadOnly(machineList);
        Recipes = Array.AsReadOnly(recipeList);
        ManualRecipes = Array.AsReadOnly(manualList);
        Milestones = Array.AsReadOnly(milestoneList);
        StarterInventory = FreezeDict(starterInventory);
        Goal = new GoalSpec(FreezeDict(goal.Required));

        _biomesById = new Dictionary<string, BiomeDef>(StringComparer.Ordinal);
        _biomeIndexById = new Dictionary<string, int>(StringComparer.Ordinal);
        for (int i = 0; i < biomeList.Length; i++)
        {
            var b = biomeList[i];
            _biomesById.Add(b.Id, b);
            _biomeIndexById.Add(b.Id, i);
        }

        _mapSizesById = mapSizeList.ToDictionary(m => m.Id, StringComparer.OrdinalIgnoreCase);
        _oresById = oreList.ToDictionary(o => o.Id, StringComparer.Ordinal);
        _itemsById = itemList.ToDictionary(i => i.Id, StringComparer.Ordinal);
        _machinesById = machineList.ToDictionary(m => m.Id, StringComparer.Ordinal);
        _recipesById = recipeList.ToDictionary(r => r.Id, StringComparer.Ordinal);
        _manualRecipesById = manualList.ToDictionary(r => r.Id, StringComparer.Ordinal);
        _milestonesById = milestoneList.ToDictionary(m => m.Id, StringComparer.Ordinal);
        _recipesByMachineId = recipeList
            .GroupBy(r => r.MachineId, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<RecipeDef>)Array.AsReadOnly(g.ToArray()), StringComparer.Ordinal);
    }

    public BiomeDef GetBiome(string id) => _biomesById[id];
    public bool TryGetBiome(string id, [NotNullWhen(true)] out BiomeDef? biome) => _biomesById.TryGetValue(id, out biome);
    public BiomeDef GetBiomeByIndex(int index) => Biomes[index];
    public int GetBiomeIndex(string id) => _biomeIndexById[id];
    public bool TryGetBiomeIndex(string id, out int index) => _biomeIndexById.TryGetValue(id, out index);

    public MapSizePreset GetMapSize(string id) => _mapSizesById[id];
    public bool TryGetMapSize(string? id, [NotNullWhen(true)] out MapSizePreset? preset)
    {
        if (string.IsNullOrWhiteSpace(id))
        {
            preset = null;
            return false;
        }
        return _mapSizesById.TryGetValue(id.Trim(), out preset);
    }

    public OreDef GetOre(string id) => _oresById[id];
    public bool TryGetOre(string id, [NotNullWhen(true)] out OreDef? ore) => _oresById.TryGetValue(id, out ore);

    public ItemDef GetItem(string id) => _itemsById[id];
    public bool TryGetItem(string id, [NotNullWhen(true)] out ItemDef? item) => _itemsById.TryGetValue(id, out item);

    public MachineDef GetMachine(string id) => _machinesById[id];
    public bool TryGetMachine(string id, [NotNullWhen(true)] out MachineDef? machine) => _machinesById.TryGetValue(id, out machine);

    public RecipeDef GetRecipe(string id) => _recipesById[id];
    public bool TryGetRecipe(string id, [NotNullWhen(true)] out RecipeDef? recipe) => _recipesById.TryGetValue(id, out recipe);

    public ManualRecipeDef GetManualRecipe(string id) => _manualRecipesById[id];
    public bool TryGetManualRecipe(string id, [NotNullWhen(true)] out ManualRecipeDef? recipe) => _manualRecipesById.TryGetValue(id, out recipe);

    public MilestoneDef GetMilestone(string id) => _milestonesById[id];
    public bool TryGetMilestone(string id, [NotNullWhen(true)] out MilestoneDef? milestone) => _milestonesById.TryGetValue(id, out milestone);

    public IReadOnlyList<RecipeDef> GetRecipesForMachine(string machineId) =>
        _recipesByMachineId.TryGetValue(machineId, out var list) ? list : Array.Empty<RecipeDef>();

    public IReadOnlyDictionary<string, int> GetStageRequired(int stageIndex)
    {
        if (stageIndex < 0)
            stageIndex = 0;

        if (stageIndex < Milestones.Count)
            return Milestones[stageIndex].Required;

        if (stageIndex == Milestones.Count)
            return Goal.Required;

        int wave = stageIndex - Milestones.Count;
        return GetEndlessWaveGoal(wave);
    }

    public string GetStageId(int stageIndex)
    {
        if (stageIndex < 0)
            stageIndex = 0;
        if (stageIndex < Milestones.Count)
            return Milestones[stageIndex].Id;
        if (stageIndex == Milestones.Count)
            return "final_goal";
        return $"endless_{stageIndex - Milestones.Count}";
    }

    public IReadOnlyDictionary<string, int> GetEndlessWaveGoal(int wave)
    {
        int w = Math.Max(1, wave);
        double scale = Math.Pow(1.45, w);
        var dict = new Dictionary<string, int>(Goal.Required.Count, StringComparer.Ordinal);
        foreach (var (itemId, baseAmount) in Goal.Required)
        {
            dict[itemId] = Math.Max(1, (int)Math.Round(baseAmount * scale));
        }
        return new ReadOnlyDictionary<string, int>(dict);
    }

    public CatalogSnapshot ToCatalog() => new(
        CatalogVersion,
        Biomes,
        MapSizes,
        Ores,
        Items,
        Machines,
        Recipes,
        ManualRecipes,
        Milestones,
        Goal.Required,
        StarterInventory);

    private static IReadOnlyDictionary<string, int> FreezeDict(IReadOnlyDictionary<string, int> source) =>
        new ReadOnlyDictionary<string, int>(new Dictionary<string, int>(source, StringComparer.Ordinal));

    private static IReadOnlyDictionary<string, int> Cost(params (string ItemId, int Amount)[] entries)
    {
        var dict = new Dictionary<string, int>(entries.Length, StringComparer.Ordinal);
        foreach (var (itemId, amount) in entries)
        {
            dict[itemId] = amount;
        }
        return new ReadOnlyDictionary<string, int>(dict);
    }

    private static GameRegistry CreateDefault()
    {
        var biomes = new BiomeDef[]
        {
            new("meadow_flats", "Verdant Landing Flats", 1, "#1f3b2c", 1.00),
            new("crimson_dunes", "Rust & Silica Dunes", 2, "#5c2b23", 0.95),
            new("basalt_crags", "Basalt Crags", 3, "#2d333d", 0.90),
            new("crystal_tundra", "Luminescent Crystal Ridge", 4, "#1e2d4a", 0.88),
        };

        var mapSizes = new MapSizePreset[]
        {
            new("small", "Small (200x200)", 200, 200, 18, 18),
            new("medium", "Medium (500x500)", 500, 500, 30, 36),
            new("large", "Large (2000x2000)", 2000, 2000, 54, 110),
        };

        var ores = new OreDef[]
        {
            new("iron_ore", "Iron Ore", 1, 1, "meadow_flats", "#8ca0b3", 5, ["crimson_dunes"]),
            new("copper_ore", "Copper Ore", 1, 1, "meadow_flats", "#d97745", 4, ["crimson_dunes"]),
            new("limestone", "Limestone", 1, 1, "meadow_flats", "#d6d3c9", 3, ["crimson_dunes"]),
            new("coal", "Coal", 2, 2, "crimson_dunes", "#3f3f46", 3, ["basalt_crags"]),
            new("quartz_ore", "Raw Quartz", 2, 2, "basalt_crags", "#f1f5f9", 2, ["crimson_dunes"]),
            new("titanium_ore", "Caterium-Titanium", 3, 3, "crystal_tundra", "#7dd3fc", 2, ["basalt_crags"]),
            new("sulfur_ore", "Sulfur Ore", 1, 1, "crimson_dunes", "#eab308", 3, ["meadow_flats", "basalt_crags"]),
        };

        var items = new ItemDef[]
        {
            new("iron_ore", "Iron Ore", 1, true, "#8ca0b3"),
            new("copper_ore", "Copper Ore", 1, true, "#d97745"),
            new("limestone", "Limestone", 1, true, "#d6d3c9"),
            new("coal", "Coal", 2, true, "#3f3f46"),
            new("quartz_ore", "Raw Quartz", 2, true, "#f1f5f9"),
            new("titanium_ore", "Caterium-Titanium", 3, true, "#7dd3fc"),
            new("sulfur_ore", "Sulfur Ore", 1, true, "#eab308"),
            new("gunpowder", "Schwarzpulver", 1, false, "#52525b"),
            new("tnt", "TNT", 1, false, "#ef4444"),

            new("iron_ingot", "Iron Ingot", 1, false, "#b8c7d9"),
            new("copper_ingot", "Copper Ingot", 1, false, "#e88c5d"),
            new("iron_plate", "Iron Plate", 1, false, "#94a3b8"),
            new("iron_rod", "Iron Rod", 1, false, "#cbd5e1"),
            new("screws", "Screws", 1, false, "#64748b"),
            new("copper_wire", "Copper Wire", 1, false, "#f59e0b"),
            new("cable", "Cable", 1, false, "#d97706"),
            new("concrete", "Concrete", 1, false, "#a8a29e"),
            new("reinforced_plate", "Reinforced Iron Plate", 1, false, "#475569"),
            new("rotor", "Rotor", 1, false, "#fbbf24"),

            new("steel_ingot", "Steel Ingot", 2, false, "#52525b"),
            new("quartz_crystal", "Quartz Crystal", 2, false, "#e2e8f0"),
            new("modular_frame", "Modular Frame", 2, false, "#38bdf8"),
            new("stator", "Stator", 2, false, "#fb923c"),
            new("circuit_board", "Circuit Board", 2, false, "#34d399"),

            new("titanium_ingot", "Titanium Ingot", 3, false, "#7dd3fc"),
            new("quickwire", "Quickwire", 3, false, "#facc15"),
            new("heavy_modular_frame", "Heavy Modular Frame", 3, false, "#0284c7"),
            new("motor", "Motor", 3, false, "#f97316"),
            new("computer", "Computer", 3, false, "#10b981"),
            new("orbital_core", "Orbital Project Core", 3, false, "#a855f7"),
        };

        var machines = new MachineDef[]
        {
            new("conveyor_mk1", "Conveyor Belt Mk1", MachineCategory.Transport, 1, null, 500, Cost(("iron_plate", 1)), "#64748b", 1, 1, 0, 0),
            new("conveyor_mk2", "Conveyor Belt Mk2", MachineCategory.Transport, 2, "m1_3", 200, Cost(("reinforced_plate", 1)), "#38bdf8", 1, 1, 0, 0),
            new("conveyor_mk3", "Conveyor Belt Mk3", MachineCategory.Transport, 3, "m2_3", 100, Cost(("steel_ingot", 1), ("circuit_board", 1)), "#a855f7", 1, 1, 0, 0),
            new("splitter", "Splitter", MachineCategory.Transport, 1, null, 250, Cost(("iron_plate", 4), ("iron_rod", 2)), "#38bdf8", 1, 1, 0, 0, 2),
            new("merger", "Merger", MachineCategory.Transport, 1, null, 250, Cost(("iron_plate", 4), ("iron_rod", 2)), "#0ea5e9", 1, 1, 0, 0, 3),

            new("drill_mk1", "Mining Drill Mk1", MachineCategory.Extractor, 1, null, 1000, Cost(("iron_plate", 4), ("iron_rod", 2)), "#eab308", 1, 1, 0, 1),
            new("drill_mk2", "Mining Drill Mk2", MachineCategory.Extractor, 2, "m1_3", 500, Cost(("reinforced_plate", 4), ("rotor", 2), ("cable", 4)), "#0ea5e9", 1, 1, 0, 2),
            new("drill_mk3", "Mining Drill Mk3", MachineCategory.Extractor, 3, "m2_3", 250, Cost(("modular_frame", 4), ("circuit_board", 4), ("stator", 4)), "#c084fc", 1, 1, 0, 3),

            new("workbench", "Workbench", MachineCategory.Workbench, 1, null, 1000, Cost(("iron_ore", 4)), "#d97706", 1, 1, 0, 0),
            new("hub", "Expedition Hub", MachineCategory.Hub, 1, null, 1000, Cost(), "#f59e0b", 3, 3, 0, 0, 200),
            new("storage_mk1", "Storage Container Mk1", MachineCategory.Storage, 1, null, 500, Cost(("iron_plate", 6), ("iron_rod", 4)), "#ca8a04", 1, 1, 0, 0, 40),
            new("storage_mk2", "Storage Container Mk2", MachineCategory.Storage, 2, "m1_3", 250, Cost(("reinforced_plate", 6), ("steel_ingot", 6), ("iron_plate", 12)), "#0284c7", 2, 2, 0, 0, 160),
            new("storage_mk3", "Storage Container Mk3", MachineCategory.Storage, 3, "m2_3", 125, Cost(("modular_frame", 6), ("steel_ingot", 12), ("circuit_board", 4)), "#9333ea", 3, 3, 0, 0, 500),
            new("smelter", "Smelter", MachineCategory.Processor, 1, null, 1000, Cost(("iron_rod", 5), ("copper_wire", 6)), "#ef4444", 2, 2, 1, 0),
            new("constructor", "Constructor", MachineCategory.Processor, 1, "m1_1", 1200, Cost(("iron_plate", 6), ("copper_wire", 6)), "#3b82f6", 2, 2, 1, 0),
            new("assembler", "Assembler", MachineCategory.Processor, 2, "m2_1", 2000, Cost(("iron_plate", 10), ("iron_rod", 8), ("cable", 8)), "#10b981", 3, 3, 2, 0),
            new("manufacturer", "Manufacturer", MachineCategory.Processor, 3, "m3_2", 3000, Cost(("modular_frame", 8), ("circuit_board", 6), ("stator", 6), ("cable", 12)), "#a855f7", 4, 4, 4, 0),
            new("rocket_pad", "Rocket Launchpad", MachineCategory.Rocket, 3, "final_goal", 1000, Cost(("iron_plate", 80), ("concrete", 50), ("heavy_modular_frame", 10), ("computer", 10), ("motor", 10)), "#f97316", 3, 3, 0, 0, 0),
        };

        var recipes = new RecipeDef[]
        {
            // Smelter (3)
            new("smelt_iron", "smelter", 1, null, 1000, Cost(("iron_ore", 1)), Cost(("iron_ingot", 1)), "Smelt Iron Ingot"),
            new("smelt_copper", "smelter", 1, null, 1000, Cost(("copper_ore", 1)), Cost(("copper_ingot", 1)), "Smelt Copper Ingot"),
            new("smelt_titanium", "smelter", 3, "m2_3", 1800, Cost(("titanium_ore", 2)), Cost(("titanium_ingot", 1)), "Smelt Titanium Ingot"),

            // Constructor (8)
            new("make_iron_plate", "constructor", 1, "m1_1", 1200, Cost(("iron_ingot", 2)), Cost(("iron_plate", 2)), "Iron Plate"),
            new("make_iron_rod", "constructor", 1, "m1_1", 1000, Cost(("iron_ingot", 1)), Cost(("iron_rod", 1)), "Iron Rod"),
            new("make_screws", "constructor", 1, "m1_1", 1000, Cost(("iron_rod", 1)), Cost(("screws", 4)), "Screws"),
            new("make_copper_wire", "constructor", 1, "m1_1", 1000, Cost(("copper_ingot", 1)), Cost(("copper_wire", 2)), "Copper Wire"),
            new("make_cable", "constructor", 1, "m1_2", 1200, Cost(("copper_wire", 2)), Cost(("cable", 1)), "Cable"),
            new("make_concrete", "constructor", 1, "m1_2", 1500, Cost(("limestone", 3)), Cost(("concrete", 1)), "Concrete"),
            new("make_quartz_crystal", "constructor", 2, "m2_2", 1500, Cost(("quartz_ore", 2)), Cost(("quartz_crystal", 1)), "Quartz Crystal"),
            new("make_quickwire", "constructor", 3, "m2_3", 1200, Cost(("titanium_ingot", 1)), Cost(("quickwire", 5)), "Quickwire"),
            new("make_gunpowder", "constructor", 1, null, 1500, Cost(("sulfur_ore", 2)), Cost(("gunpowder", 1)), "Schwarzpulver"),
            new("make_tnt", "assembler", 2, "m2_1", 2000, Cost(("gunpowder", 2), ("iron_plate", 2)), Cost(("tnt", 1)), "TNT"),

            // Assembler (6)
            new("assemble_reinforced_plate", "assembler", 2, "m2_1", 2000, Cost(("iron_plate", 3), ("screws", 6)), Cost(("reinforced_plate", 1)), "Reinforced Iron Plate"),
            new("assemble_rotor", "assembler", 2, "m2_1", 2000, Cost(("iron_rod", 2), ("screws", 5)), Cost(("rotor", 1)), "Rotor"),
            new("assemble_steel", "assembler", 2, "m2_1", 2000, Cost(("iron_ore", 2), ("coal", 2)), Cost(("steel_ingot", 2)), "Steel Ingot"),
            new("assemble_modular_frame", "assembler", 2, "m2_2", 2400, Cost(("reinforced_plate", 2), ("iron_rod", 4)), Cost(("modular_frame", 1)), "Modular Frame"),
            new("assemble_stator", "assembler", 2, "m2_2", 2200, Cost(("steel_ingot", 2), ("copper_wire", 4)), Cost(("stator", 1)), "Stator"),
            new("assemble_circuit_board", "assembler", 2, "m2_2", 2500, Cost(("copper_wire", 4), ("quartz_crystal", 2)), Cost(("circuit_board", 1)), "Circuit Board"),

            // Manufacturer (4)
            new("mfg_heavy_modular_frame", "manufacturer", 3, "m3_2", 3500, Cost(("modular_frame", 2), ("steel_ingot", 4), ("iron_plate", 4), ("screws", 12)), Cost(("heavy_modular_frame", 1)), "Heavy Modular Frame"),
            new("mfg_motor", "manufacturer", 3, "m3_2", 3000, Cost(("rotor", 2), ("stator", 2), ("cable", 2), ("quickwire", 4)), Cost(("motor", 1)), "Motor"),
            new("mfg_computer", "manufacturer", 3, "m3_2", 3500, Cost(("circuit_board", 2), ("cable", 4), ("screws", 8), ("quartz_crystal", 2)), Cost(("computer", 1)), "Computer"),
            new("mfg_orbital_core", "manufacturer", 3, "m3_3", 4500, Cost(("heavy_modular_frame", 1), ("motor", 1), ("computer", 1), ("concrete", 4)), Cost(("orbital_core", 1)), "Orbital Project Core"),
        };

        var manualRecipes = new ManualRecipeDef[]
        {
            // Pocket (3)
            new("manual_smelt_iron", "Pocket Iron Smelt", 1, null, false, Cost(("iron_ore", 1)), Cost(("iron_ingot", 1))),
            new("manual_smelt_copper", "Pocket Copper Smelt", 1, null, false, Cost(("copper_ore", 1)), Cost(("copper_ingot", 1))),
            new("manual_iron_plate", "Pocket Iron Plate", 1, null, false, Cost(("iron_ingot", 2)), Cost(("iron_plate", 1))),

            // Workbench (17)
            new("wb_iron_rod", "Iron Rod", 1, null, true, Cost(("iron_ingot", 1)), Cost(("iron_rod", 1))),
            new("wb_screws", "Screws", 1, null, true, Cost(("iron_rod", 1)), Cost(("screws", 4))),
            new("wb_copper_wire", "Copper Wire", 1, null, true, Cost(("copper_ingot", 1)), Cost(("copper_wire", 2))),
            new("wb_cable", "Cable", 1, null, true, Cost(("copper_wire", 2)), Cost(("cable", 1))),
            new("wb_concrete", "Concrete", 1, null, true, Cost(("limestone", 3)), Cost(("concrete", 1))),
            new("wb_reinforced_plate", "Reinforced Iron Plate", 1, "m1_2", true, Cost(("iron_plate", 4), ("screws", 8)), Cost(("reinforced_plate", 1))),
            new("wb_rotor", "Rotor", 1, "m1_2", true, Cost(("iron_rod", 3), ("screws", 6)), Cost(("rotor", 1))),
            new("wb_steel_ingot", "Steel Ingot", 2, "m1_3", true, Cost(("iron_ore", 2), ("coal", 2)), Cost(("steel_ingot", 1))),
            new("wb_quartz_crystal", "Quartz Crystal", 2, "m1_3", true, Cost(("quartz_ore", 2)), Cost(("quartz_crystal", 1))),
            new("wb_modular_frame", "Modular Frame", 2, "m2_1", true, Cost(("reinforced_plate", 2), ("iron_rod", 4)), Cost(("modular_frame", 1))),
            new("wb_stator", "Stator", 2, "m2_1", true, Cost(("steel_ingot", 2), ("copper_wire", 4)), Cost(("stator", 1))),
            new("wb_circuit_board", "Circuit Board", 2, "m2_2", true, Cost(("copper_wire", 4), ("quartz_crystal", 2)), Cost(("circuit_board", 1))),
            new("wb_titanium_ingot", "Titanium Ingot", 3, "m2_3", true, Cost(("titanium_ore", 2)), Cost(("titanium_ingot", 1))),
            new("wb_quickwire", "Quickwire", 3, "m2_3", true, Cost(("titanium_ingot", 1)), Cost(("quickwire", 4))),
            new("wb_heavy_modular_frame", "Heavy Modular Frame", 3, "m3_1", true, Cost(("modular_frame", 2), ("steel_ingot", 4), ("iron_plate", 4), ("screws", 12)), Cost(("heavy_modular_frame", 1))),
            new("wb_motor", "Motor", 3, "m3_1", true, Cost(("rotor", 2), ("stator", 2), ("cable", 2), ("quickwire", 4)), Cost(("motor", 1))),
            new("wb_computer", "Computer", 3, "m3_1", true, Cost(("circuit_board", 2), ("cable", 4), ("screws", 8), ("quartz_crystal", 2)), Cost(("computer", 1))),
            new("wb_gunpowder", "Schwarzpulver", 1, null, true, Cost(("sulfur_ore", 2)), Cost(("gunpowder", 1))),
            new("wb_tnt", "TNT", 1, null, true, Cost(("gunpowder", 2), ("iron_plate", 2)), Cost(("tnt", 1))),
        };

        var milestones = new MilestoneDef[]
        {
            new("m1_1", 1, 0, "1.1 Base Automation", "Unlock Constructor and basic 1-input automated fabrication.",
                Cost(("iron_plate", 15), ("iron_rod", 10)),
                ["constructor", "make_iron_plate", "make_iron_rod", "make_screws", "make_copper_wire"]),

            new("m1_2", 1, 1, "1.2 Field Logistics", "Unlock Cable, Concrete, and Workbench complex components.",
                Cost(("iron_plate", 30), ("copper_wire", 25), ("iron_rod", 15)),
                ["make_cable", "make_concrete", "wb_reinforced_plate", "wb_rotor"]),

            new("m1_3", 1, 2, "1.3 Tier 2 Expansion", "Unlock Tier 2, Drill Mk2, Conveyor Mk2 (5/s), Storage Mk2, and Steel/Quartz.",
                Cost(("iron_plate", 50), ("concrete", 20), ("cable", 20)),
                ["conveyor_mk2", "drill_mk2", "storage_mk2", "wb_steel_ingot", "wb_quartz_crystal"]),

            new("m2_1", 2, 3, "2.1 Heavy Assembly", "Unlock 3x3 Assembler (2-input) and Steel/Rotor/Reinforced Plate automation.",
                Cost(("iron_plate", 80), ("reinforced_plate", 15), ("rotor", 12)),
                ["assembler", "assemble_reinforced_plate", "assemble_rotor", "assemble_steel", "wb_modular_frame", "wb_stator"]),

            new("m2_2", 2, 4, "2.2 Solid-State Electronics", "Unlock Quartz Crystal, Modular Frame, Stator, and Circuit Board recipes.",
                Cost(("iron_plate", 120), ("steel_ingot", 25), ("modular_frame", 10)),
                ["make_quartz_crystal", "assemble_modular_frame", "assemble_stator", "assemble_circuit_board", "wb_circuit_board"]),

            new("m2_3", 2, 5, "2.3 Tier 3 Expansion", "Unlock Tier 3, Drill Mk3, Conveyor Mk3 (10/s), Storage Mk3, and Titanium/Quickwire.",
                Cost(("iron_plate", 180), ("circuit_board", 20), ("stator", 16)),
                ["conveyor_mk3", "drill_mk3", "storage_mk3", "smelt_titanium", "make_quickwire", "wb_titanium_ingot", "wb_quickwire"]),

            new("m3_1", 3, 6, "3.1 High-Tech Prototyping", "Unlock Workbench Heavy Modular Frames, Motors, and Computers.",
                Cost(("iron_plate", 260), ("quickwire", 40), ("circuit_board", 25)),
                ["wb_heavy_modular_frame", "wb_motor", "wb_computer"]),

            new("m3_2", 3, 7, "3.2 4-Input Manufacturing", "Unlock 4x4 Manufacturer (4-input) and automated Tier 3 components.",
                Cost(("iron_plate", 380), ("modular_frame", 25), ("stator", 25), ("cable", 40)),
                ["manufacturer", "mfg_heavy_modular_frame", "mfg_motor", "mfg_computer"]),

            new("m3_3", 3, 8, "3.3 Orbital Core Preparation", "Unlock Orbital Project Core manufacturing for the Final Project Goal.",
                Cost(("iron_plate", 520), ("heavy_modular_frame", 15), ("motor", 15), ("computer", 15)),
                ["mfg_orbital_core"]),
        };

        var starterInventory = Cost(("iron_plate", 24), ("iron_rod", 16), ("copper_wire", 16));
        var goal = new GoalSpec(Cost(
            ("iron_plate", 750),
            ("concrete", 250),
            ("heavy_modular_frame", 45),
            ("computer", 45),
            ("orbital_core", 15)));

        return new GameRegistry(
            catalogVersion: 2,
            biomes,
            mapSizes,
            ores,
            items,
            machines,
            recipes,
            manualRecipes,
            milestones,
            starterInventory,
            goal);
    }
}
