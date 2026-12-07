using System.Collections.ObjectModel;
using System.Diagnostics.CodeAnalysis;

namespace PlanetForge.Core.Content;

public sealed class GameRegistry
{
    private readonly Dictionary<string, BiomeDef> _biomesById;
    private readonly Dictionary<string, int> _biomeIndexById;
    private readonly Dictionary<string, OreDef> _oresById;
    private readonly Dictionary<string, ItemDef> _itemsById;
    private readonly Dictionary<string, MachineDef> _machinesById;
    private readonly Dictionary<string, RecipeDef> _recipesById;
    private readonly Dictionary<string, IReadOnlyList<RecipeDef>> _recipesByMachineId;
    private readonly Dictionary<int, DrillTierDef> _drillTiersByTier;
    private readonly Dictionary<int, MachineTierDef> _machineTiersByTier;

    public static GameRegistry Default { get; } = CreateDefault();

    public int CatalogVersion { get; }
    public IReadOnlyList<BiomeDef> Biomes { get; }
    public IReadOnlyList<OreDef> Ores { get; }
    public IReadOnlyList<ItemDef> Items { get; }
    public IReadOnlyList<MachineDef> Machines { get; }
    public IReadOnlyList<RecipeDef> Recipes { get; }
    public IReadOnlyList<DrillTierDef> DrillTiers { get; }
    public IReadOnlyList<MachineTierDef> MachineTiers { get; }
    public IReadOnlyDictionary<string, int> StarterInventory { get; }
    public GoalSpec Goal { get; }

    public int MaxDrillTier { get; }
    public int MaxMachineTier { get; }

    public GameRegistry(
        int catalogVersion,
        IEnumerable<BiomeDef> biomes,
        IEnumerable<OreDef> ores,
        IEnumerable<ItemDef> items,
        IEnumerable<MachineDef> machines,
        IEnumerable<RecipeDef> recipes,
        IEnumerable<DrillTierDef> drillTiers,
        IEnumerable<MachineTierDef> machineTiers,
        IReadOnlyDictionary<string, int> starterInventory,
        GoalSpec goal)
    {
        ArgumentNullException.ThrowIfNull(biomes);
        ArgumentNullException.ThrowIfNull(ores);
        ArgumentNullException.ThrowIfNull(items);
        ArgumentNullException.ThrowIfNull(machines);
        ArgumentNullException.ThrowIfNull(recipes);
        ArgumentNullException.ThrowIfNull(drillTiers);
        ArgumentNullException.ThrowIfNull(machineTiers);
        ArgumentNullException.ThrowIfNull(starterInventory);
        ArgumentNullException.ThrowIfNull(goal);

        CatalogVersion = catalogVersion;

        var biomeList = biomes.ToArray();
        var oreList = ores.ToArray();
        var itemList = items.ToArray();
        var machineList = machines.ToArray();
        var recipeList = recipes.ToArray();
        var drillList = drillTiers.OrderBy(t => t.Tier).ToArray();
        var machineTierList = machineTiers.OrderBy(t => t.Tier).ToArray();

        if (biomeList.Length == 0) throw new ArgumentException("At least one biome is required.", nameof(biomes));
        if (drillList.Length == 0) throw new ArgumentException("At least one drill tier is required.", nameof(drillTiers));
        if (machineTierList.Length == 0) throw new ArgumentException("At least one machine tier is required.", nameof(machineTiers));

        Biomes = Array.AsReadOnly(biomeList);
        Ores = Array.AsReadOnly(oreList);
        Items = Array.AsReadOnly(itemList);
        Machines = Array.AsReadOnly(machineList);
        Recipes = Array.AsReadOnly(recipeList);
        DrillTiers = Array.AsReadOnly(drillList);
        MachineTiers = Array.AsReadOnly(machineTierList);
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

        _oresById = oreList.ToDictionary(o => o.Id, StringComparer.Ordinal);
        _itemsById = itemList.ToDictionary(i => i.Id, StringComparer.Ordinal);
        _machinesById = machineList.ToDictionary(m => m.Id, StringComparer.Ordinal);
        _recipesById = recipeList.ToDictionary(r => r.Id, StringComparer.Ordinal);
        _recipesByMachineId = recipeList
            .GroupBy(r => r.MachineId, StringComparer.Ordinal)
            .ToDictionary(g => g.Key, g => (IReadOnlyList<RecipeDef>)Array.AsReadOnly(g.ToArray()), StringComparer.Ordinal);

        _drillTiersByTier = drillList.ToDictionary(d => d.Tier);
        _machineTiersByTier = machineTierList.ToDictionary(m => m.Tier);

        MaxDrillTier = drillList[^1].Tier;
        MaxMachineTier = machineTierList[^1].Tier;
    }

    public BiomeDef GetBiome(string id) => _biomesById[id];
    public bool TryGetBiome(string id, [NotNullWhen(true)] out BiomeDef? biome) => _biomesById.TryGetValue(id, out biome);
    public BiomeDef GetBiomeByIndex(int index) => Biomes[index];
    public int GetBiomeIndex(string id) => _biomeIndexById[id];
    public bool TryGetBiomeIndex(string id, out int index) => _biomeIndexById.TryGetValue(id, out index);

    public OreDef GetOre(string id) => _oresById[id];
    public bool TryGetOre(string id, [NotNullWhen(true)] out OreDef? ore) => _oresById.TryGetValue(id, out ore);

    public ItemDef GetItem(string id) => _itemsById[id];
    public bool TryGetItem(string id, [NotNullWhen(true)] out ItemDef? item) => _itemsById.TryGetValue(id, out item);

    public MachineDef GetMachine(string id) => _machinesById[id];
    public bool TryGetMachine(string id, [NotNullWhen(true)] out MachineDef? machine) => _machinesById.TryGetValue(id, out machine);

    public RecipeDef GetRecipe(string id) => _recipesById[id];
    public bool TryGetRecipe(string id, [NotNullWhen(true)] out RecipeDef? recipe) => _recipesById.TryGetValue(id, out recipe);

    public IReadOnlyList<RecipeDef> GetRecipesForMachine(string machineId) =>
        _recipesByMachineId.TryGetValue(machineId, out var list) ? list : Array.Empty<RecipeDef>();

    public DrillTierDef GetDrillTier(int tier) => _drillTiersByTier[tier];
    public bool TryGetDrillTier(int tier, [NotNullWhen(true)] out DrillTierDef? def) => _drillTiersByTier.TryGetValue(tier, out def);

    public MachineTierDef GetMachineTier(int tier) => _machineTiersByTier[tier];
    public bool TryGetMachineTier(int tier, [NotNullWhen(true)] out MachineTierDef? def) => _machineTiersByTier.TryGetValue(tier, out def);

    public CatalogSnapshot ToCatalog() => new(
        CatalogVersion,
        Biomes,
        Ores,
        Items,
        Machines,
        Recipes,
        DrillTiers,
        MachineTiers,
        Goal.Required);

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

        var ores = new OreDef[]
        {
            new("iron_ore", "Iron Ore", 1, 1, "meadow_flats", "#8ca0b3", new(180, 240), 6, ["crimson_dunes"]),
            new("copper_ore", "Copper Ore", 1, 1, "meadow_flats", "#d97745", new(160, 220), 5, ["crimson_dunes"]),
            new("silicon_ore", "Silicon Quartz", 2, 2, "crimson_dunes", "#cbd5e1", new(140, 190), 4),
            new("titanium_ore", "Titanium Vein", 3, 3, "basalt_crags", "#7dd3fc", new(110, 150), 3),
            new("quantum_crystal", "Quantum Crystal", 4, 4, "crystal_tundra", "#c084fc", new(80, 120), 2),
        };

        var items = new ItemDef[]
        {
            new("iron_ore", "Iron Ore", 1, true, "#8ca0b3"),
            new("copper_ore", "Copper Ore", 1, true, "#d97745"),
            new("silicon_ore", "Silicon Quartz", 2, true, "#cbd5e1"),
            new("titanium_ore", "Titanium Vein", 3, true, "#7dd3fc"),
            new("quantum_crystal", "Quantum Crystal", 4, true, "#c084fc"),

            new("iron_ingot", "Iron Ingot", 1, false, "#b8c7d9"),
            new("copper_ingot", "Copper Ingot", 1, false, "#e88c5d"),
            new("iron_plate", "Iron Plate", 1, false, "#94a3b8"),
            new("copper_wire", "Copper Wire", 1, false, "#f59e0b"),
            new("reinforced_frame", "Reinforced Frame", 1, false, "#64748b"),

            new("silicon_wafer", "Silicon Wafer", 2, false, "#e2e8f0"),
            new("circuit_board", "Circuit Board", 2, false, "#34d399"),
            new("titanium_ingot", "Titanium Ingot", 2, false, "#38bdf8"),

            new("servo_motor", "Servo Motor", 3, false, "#fbbf24"),
            new("orbital_relay", "Orbital Relay", 4, false, "#a855f7"),
        };

        var machines = new MachineDef[]
        {
            new("extractor", "Auto-Extractor", MachineCategory.Extractor, 1, 1200, Cost(("iron_plate", 4)), "#eab308"),
            new("conveyor", "Conveyor Belt", MachineCategory.Transport, 1, 400, Cost(("iron_plate", 1)), "#64748b"),
            new("smelter", "Smelter", MachineCategory.Processor, 1, 1500, Cost(("iron_plate", 6)), "#ef4444"),
            new("constructor", "Constructor", MachineCategory.Processor, 1, 1600, Cost(("iron_plate", 6), ("copper_wire", 4)), "#3b82f6"),
            new("assembler", "Assembler", MachineCategory.Processor, 2, 2400, Cost(("reinforced_frame", 6), ("copper_wire", 6)), "#10b981"),
            new("quantum_fabricator", "Quantum Fabricator", MachineCategory.Processor, 3, 3200, Cost(("circuit_board", 4), ("titanium_ingot", 4)), "#a855f7"),
        };

        var recipes = new RecipeDef[]
        {
            new("smelt_iron", "smelter", 1, 1500, Cost(("iron_ore", 2)), Cost(("iron_ingot", 2))),
            new("smelt_copper", "smelter", 1, 1500, Cost(("copper_ore", 2)), Cost(("copper_ingot", 2))),
            new("refine_silicon", "smelter", 2, 2000, Cost(("silicon_ore", 2)), Cost(("silicon_wafer", 1))),
            new("smelt_titanium", "smelter", 2, 2400, Cost(("titanium_ore", 2)), Cost(("titanium_ingot", 1))),

            new("make_iron_plate", "constructor", 1, 1500, Cost(("iron_ingot", 2)), Cost(("iron_plate", 2))),
            new("make_copper_wire", "constructor", 1, 1500, Cost(("copper_ingot", 2)), Cost(("copper_wire", 3))),
            new("make_reinforced_frame", "constructor", 1, 2200, Cost(("iron_plate", 2), ("iron_ingot", 2)), Cost(("reinforced_frame", 1))),

            new("assemble_circuit", "assembler", 2, 2800, Cost(("copper_wire", 3), ("silicon_wafer", 1)), Cost(("circuit_board", 1))),
            new("assemble_servo", "assembler", 3, 3200, Cost(("reinforced_frame", 1), ("copper_wire", 2), ("titanium_ingot", 1)), Cost(("servo_motor", 1))),
            new("synthesize_relay", "quantum_fabricator", 3, 4000, Cost(("circuit_board", 2), ("servo_motor", 1), ("quantum_crystal", 2)), Cost(("orbital_relay", 1))),
        };

        var drillTiers = new DrillTierDef[]
        {
            new(1, "drill_mk1", "Mk1 Hand Drill", 1, 1, 500, Cost()),
            new(2, "drill_mk2", "Mk2 Rotary Bore", 2, 2, 400, Cost(("iron_plate", 8), ("copper_wire", 8))),
            new(3, "drill_mk3", "Mk3 Plasma Cutter", 3, 3, 320, Cost(("reinforced_frame", 8), ("circuit_board", 4))),
            new(4, "drill_mk4", "Mk4 Quantum Extractor", 4, 4, 250, Cost(("servo_motor", 4), ("circuit_board", 6))),
        };

        var machineTiers = new MachineTierDef[]
        {
            new(1, "mach_mk1", "Mk1 Basic Grid", 1.00, 1, ["extractor", "conveyor", "smelter", "constructor"], Cost()),
            new(2, "mach_mk2", "Mk2 Industrial Grid", 1.35, 2, ["assembler", "refine_silicon", "smelt_titanium"], Cost(("iron_plate", 10), ("reinforced_frame", 8), ("copper_wire", 10))),
            new(3, "mach_mk3", "Mk3 Hyper-Automation", 1.75, 3, ["quantum_fabricator", "assemble_servo", "synthesize_relay"], Cost(("circuit_board", 6), ("titanium_ingot", 6), ("reinforced_frame", 6))),
            new(4, "mach_mk4", "Mk4 Singularity Overdrive", 2.50, 4, ["Automated Tier-4 extraction + 2.5x processing"], Cost(("servo_motor", 4), ("quantum_crystal", 4))),
        };

        var starterInventory = Cost(("iron_plate", 16), ("copper_wire", 10));
        var goal = new GoalSpec(Cost(
            ("iron_plate", 20),
            ("circuit_board", 10),
            ("servo_motor", 6),
            ("orbital_relay", 4)));

        return new GameRegistry(
            catalogVersion: 1,
            biomes,
            ores,
            items,
            machines,
            recipes,
            drillTiers,
            machineTiers,
            starterInventory,
            goal);
    }
}
