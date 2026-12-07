using System.Text.Json;
using System.Text.Json.Serialization;
using PlanetForge.Core.Content;
using PlanetForge.Core.World;

namespace PlanetForge.Core.Simulation;

public sealed record SavedMineDto(
    string Id,
    int X,
    int Y,
    string OreId,
    int RemainingOre,
    int MaxOre);

public sealed record SavedMachineDto(
    int X,
    int Y,
    string MachineId,
    int Dir,
    string? RecipeId,
    Dictionary<string, int> InputBuffer,
    Dictionary<string, int> OutputBuffer,
    double ProgressMs,
    double ActiveCraftRemainingMs,
    string? ActiveCraftRecipeId,
    Dictionary<string, int> ActiveCraftConsumedInputs,
    string? StalledReason);

public sealed record SavedPlayerDto(
    string PlayerId,
    string Name,
    int Seat,
    double X,
    double Y);

public sealed record SaveSnapshot(
    string Format,
    int Version,
    string SlotId,
    string Title,
    string SavedAt,
    string RoomCode,
    int Seed,
    int MapWidth,
    int MapHeight,
    int HubX,
    int HubY,
    long Tick,
    long Rev,
    int DrillTier,
    int MachineTier,
    bool GoalCompleted,
    double ExploredPct,
    double GoalPct,
    string BiomesB64,
    string ExploredB64,
    IReadOnlyList<SavedMineDto> Mines,
    IReadOnlyList<SavedMachineDto> Machines,
    IReadOnlyDictionary<string, int> SharedInventory,
    IReadOnlyDictionary<string, int> GoalProgress,
    IReadOnlyList<SavedPlayerDto> SavedPlayers);

public static class SaveSerializer
{
    public const string SaveFormat = "planetforge-save";
    public const int SaveVersion = 1;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DictionaryKeyPolicy = null,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.Never,
        WriteIndented = false
    };

    public static SaveSnapshot CreateSnapshot(
        GameState state,
        string? title = null,
        string? slotId = null,
        string? roomCode = null)
    {
        ArgumentNullException.ThrowIfNull(state);

        var world = state.World;
        string biomesB64 = Convert.ToBase64String(world.Biomes);
        string exploredB64 = Convert.ToBase64String(world.GetExploredBytes());

        var mines = new SavedMineDto[world.Mines.Count];
        for (int i = 0; i < world.Mines.Count; i++)
        {
            var m = world.Mines[i];
            mines[i] = new SavedMineDto(m.Id, m.X, m.Y, m.OreId, m.RemainingOre, m.MaxOre);
        }

        var orderedMachines = state.Machines.Values
            .OrderBy(m => m.Y)
            .ThenBy(m => m.X)
            .ToArray();
        var machines = new SavedMachineDto[orderedMachines.Length];
        for (int i = 0; i < orderedMachines.Length; i++)
        {
            var m = orderedMachines[i];
            machines[i] = new SavedMachineDto(
                m.X,
                m.Y,
                m.MachineId,
                m.Dir,
                m.RecipeId,
                new Dictionary<string, int>(m.InputBuffer, StringComparer.Ordinal),
                new Dictionary<string, int>(m.OutputBuffer, StringComparer.Ordinal),
                m.ProgressMs,
                m.ActiveCraftRemainingMs,
                m.ActiveCraftRecipeId,
                new Dictionary<string, int>(m.ActiveCraftConsumedInputs, StringComparer.Ordinal),
                m.StalledReason);
        }

        var sharedInventory = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (k, v) in state.SharedInventory)
        {
            if (v > 0)
                sharedInventory[k] = v;
        }

        var goalProgress = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var itemId in state.Registry.Goal.Required.Keys)
        {
            goalProgress[itemId] = state.GoalProgress.GetValueOrDefault(itemId);
        }

        var orderedPlayers = state.GetOrderedPlayers();
        var savedPlayers = new SavedPlayerDto[orderedPlayers.Count];
        for (int i = 0; i < orderedPlayers.Count; i++)
        {
            var p = orderedPlayers[i];
            savedPlayers[i] = new SavedPlayerDto(p.PlayerId, p.Name, p.Seat, p.X, p.Y);
        }

        double exploredPct = Math.Round(world.GetExploredPercent() * 10.0) / 10.0;
        double goalPct = ComputeGoalPercent(state);

        string cleanRoom = roomCode ?? string.Empty;
        string cleanSlotId = !string.IsNullOrWhiteSpace(slotId)
            ? slotId.Trim()
            : $"manual_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        string cleanTitle = !string.IsNullOrWhiteSpace(title)
            ? title.Trim()
            : (string.IsNullOrEmpty(cleanRoom) ? "PlanetForge Save" : $"PlanetForge {cleanRoom}");

        return new SaveSnapshot(
            SaveFormat,
            SaveVersion,
            cleanSlotId,
            cleanTitle,
            DateTimeOffset.UtcNow.ToString("O"),
            cleanRoom,
            world.Seed,
            world.Width,
            world.Height,
            world.HubX,
            world.HubY,
            state.TickCount,
            state.Revision,
            state.DrillTier,
            state.MachineTier,
            state.GoalCompleted,
            exploredPct,
            goalPct,
            biomesB64,
            exploredB64,
            mines,
            machines,
            sharedInventory,
            goalProgress,
            savedPlayers);
    }

    public static GameState RestoreGameState(SaveSnapshot snapshot, GameRegistry? registry = null)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        var reg = registry ?? GameRegistry.Default;

        if (!string.Equals(snapshot.Format, SaveFormat, StringComparison.Ordinal))
            throw new InvalidOperationException($"Invalid save format '{snapshot.Format}'.");
        if (snapshot.Version != SaveVersion)
            throw new InvalidOperationException($"Unsupported save version '{snapshot.Version}'.");
        if (snapshot.MapWidth < 8 || snapshot.MapHeight < 8)
            throw new InvalidOperationException("Invalid map dimensions in save snapshot.");
        if (snapshot.HubX < 0 || snapshot.HubX >= snapshot.MapWidth || snapshot.HubY < 0 || snapshot.HubY >= snapshot.MapHeight)
            throw new InvalidOperationException("Hub coordinates out of bounds in save snapshot.");
        if (!reg.TryGetDrillTier(snapshot.DrillTier, out _))
            throw new InvalidOperationException($"Invalid drill tier {snapshot.DrillTier}.");
        if (!reg.TryGetMachineTier(snapshot.MachineTier, out _))
            throw new InvalidOperationException($"Invalid machine tier {snapshot.MachineTier}.");

        byte[] biomes = Convert.FromBase64String(snapshot.BiomesB64);
        byte[] exploredBytes = Convert.FromBase64String(snapshot.ExploredB64);
        int expectedLen = snapshot.MapWidth * snapshot.MapHeight;
        if (biomes.Length != expectedLen || exploredBytes.Length != expectedLen)
            throw new InvalidOperationException("Map array lengths do not match map dimensions.");

        bool[] explored = new bool[expectedLen];
        for (int i = 0; i < expectedLen; i++)
        {
            explored[i] = exploredBytes[i] != 0;
        }

        var mines = new List<OreMine>(snapshot.Mines.Count);
        foreach (var m in snapshot.Mines)
        {
            if (!reg.TryGetOre(m.OreId, out _))
                throw new InvalidOperationException($"Unknown ore '{m.OreId}' in save snapshot.");
            mines.Add(new OreMine(m.Id, m.X, m.Y, m.OreId, m.MaxOre, m.RemainingOre));
        }

        var world = new WorldMap(
            snapshot.MapWidth,
            snapshot.MapHeight,
            snapshot.HubX,
            snapshot.HubY,
            snapshot.Seed,
            biomes,
            explored,
            mines);

        var state = new GameState(world, reg)
        {
            TickCount = Math.Max(0, snapshot.Tick),
            Revision = Math.Max(0, snapshot.Rev),
            DrillTier = snapshot.DrillTier,
            MachineTier = snapshot.MachineTier,
            GoalCompleted = snapshot.GoalCompleted
        };

        state.SharedInventory.Clear();
        foreach (var (itemId, amount) in snapshot.SharedInventory)
        {
            if (amount > 0)
                state.SharedInventory[itemId] = amount;
        }

        foreach (var itemId in reg.Goal.Required.Keys)
        {
            state.GoalProgress[itemId] = snapshot.GoalProgress.TryGetValue(itemId, out int val) && val > 0 ? val : 0;
        }

        foreach (var m in snapshot.Machines)
        {
            if (!reg.TryGetMachine(m.MachineId, out _))
                throw new InvalidOperationException($"Unknown machine '{m.MachineId}' in save snapshot.");
            if (!string.IsNullOrWhiteSpace(m.RecipeId) && !reg.TryGetRecipe(m.RecipeId, out _))
                throw new InvalidOperationException($"Unknown recipe '{m.RecipeId}' in save snapshot.");

            var instance = new MachineInstance(m.X, m.Y, m.MachineId, m.Dir, m.RecipeId, m.StalledReason)
            {
                ProgressMs = m.ProgressMs,
                ActiveCraftRemainingMs = m.ActiveCraftRemainingMs,
                ActiveCraftRecipeId = m.ActiveCraftRecipeId
            };

            if (m.InputBuffer is not null)
            {
                foreach (var (k, v) in m.InputBuffer)
                {
                    if (v > 0)
                        instance.InputBuffer[k] = v;
                }
            }

            if (m.OutputBuffer is not null)
            {
                foreach (var (k, v) in m.OutputBuffer)
                {
                    if (v > 0)
                        instance.OutputBuffer[k] = v;
                }
            }

            if (m.ActiveCraftConsumedInputs is not null)
            {
                foreach (var (k, v) in m.ActiveCraftConsumedInputs)
                {
                    if (v > 0)
                        instance.ActiveCraftConsumedInputs[k] = v;
                }
            }

            state.Machines[(m.X, m.Y)] = instance;
        }

        return state;
    }

    public static string Serialize(SaveSnapshot snapshot)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        return JsonSerializer.Serialize(snapshot, JsonOptions);
    }

    public static SaveSnapshot Deserialize(string json)
    {
        if (string.IsNullOrWhiteSpace(json))
            throw new ArgumentException("Save JSON cannot be empty.", nameof(json));

        var snapshot = JsonSerializer.Deserialize<SaveSnapshot>(json, JsonOptions);
        return snapshot ?? throw new InvalidOperationException("Failed to deserialize SaveSnapshot.");
    }

    private static double ComputeGoalPercent(GameState state)
    {
        if (state.GoalCompleted)
            return 100.0;

        int totalReq = 0;
        int totalHave = 0;
        foreach (var (itemId, req) in state.Registry.Goal.Required)
        {
            if (req > 0)
            {
                totalReq += req;
                int have = state.GoalProgress.GetValueOrDefault(itemId);
                totalHave += Math.Min(have, req);
            }
        }

        if (totalReq <= 0)
            return 0.0;

        return Math.Round((double)totalHave * 1000.0 / totalReq) / 10.0;
    }
}
