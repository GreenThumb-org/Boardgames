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
    MinePurity Purity,
    double PurityMul,
    bool Infinite);

public sealed record SavedMachineDto(
    int X,
    int Y,
    int W,
    int H,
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
    string MapSizeId,
    int MapWidth,
    int MapHeight,
    int HubX,
    int HubY,
    long Tick,
    long Rev,
    long ExploredRev,
    int CurrentTier,
    int CurrentStageIndex,
    int EndlessWave,
    bool GoalCompleted,
    IReadOnlyList<string> UnlockedIds,
    double ExploredPct,
    double GoalPct,
    string ExploredRleB64,
    IReadOnlyList<SavedMineDto> Mines,
    IReadOnlyList<SavedMachineDto> Machines,
    IReadOnlyDictionary<string, int> SharedInventory,
    IReadOnlyDictionary<string, int> GoalProgress,
    IReadOnlyList<SavedPlayerDto> SavedPlayers);

public static class SaveSerializer
{
    public const string SaveFormat = "planetforge-save";
    public const int SaveVersion = 2;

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
        string exploredRleB64 = world.EncodeExploredRleB64();

        var mines = new SavedMineDto[world.Mines.Count];
        for (int i = 0; i < world.Mines.Count; i++)
        {
            var m = world.Mines[i];
            mines[i] = new SavedMineDto(m.Id, m.X, m.Y, m.OreId, m.Purity, m.PurityMul, m.Infinite);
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
                m.W,
                m.H,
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
        foreach (string itemId in state.CurrentStageRequired.Keys)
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
            world.MapSizeId,
            world.Width,
            world.Height,
            world.HubX,
            world.HubY,
            state.TickCount,
            state.Revision,
            world.ExploredRev,
            state.CurrentTier,
            state.CurrentStageIndex,
            state.EndlessWave,
            state.GoalCompleted,
            state.UnlockedIds.OrderBy(id => id, StringComparer.Ordinal).ToArray(),
            exploredPct,
            goalPct,
            exploredRleB64,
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
        if (snapshot.MapWidth < 24 || snapshot.MapHeight < 24)
            throw new InvalidOperationException("Invalid map dimensions in save snapshot.");
        if (snapshot.HubX < 0 || snapshot.HubX >= snapshot.MapWidth || snapshot.HubY < 0 || snapshot.HubY >= snapshot.MapHeight)
            throw new InvalidOperationException("Hub coordinates out of bounds in save snapshot.");
        if (snapshot.CurrentTier < 1 || snapshot.CurrentTier > GameRegistry.MaxTier)
            throw new InvalidOperationException($"Invalid tier {snapshot.CurrentTier}.");

        var biomeParams = WorldGenerator.CreateBiomeParams(snapshot.Seed, reg.Biomes.Count);
        int totalTiles = snapshot.MapWidth * snapshot.MapHeight;
        byte[] exploredBitset = WorldMap.DecodeExploredRleB64(snapshot.ExploredRleB64, totalTiles);

        var mines = new List<OreMine>(snapshot.Mines.Count);
        foreach (var m in snapshot.Mines)
        {
            if (!reg.TryGetOre(m.OreId, out _))
                throw new InvalidOperationException($"Unknown ore '{m.OreId}' in save snapshot.");
            mines.Add(new OreMine(m.Id, m.X, m.Y, m.OreId, m.Purity, m.Infinite));
        }

        var world = new WorldMap(
            snapshot.MapWidth,
            snapshot.MapHeight,
            snapshot.HubX,
            snapshot.HubY,
            snapshot.Seed,
            snapshot.MapSizeId,
            biomeParams,
            exploredBitset,
            mines,
            snapshot.ExploredRev);

        var state = new GameState(world, reg)
        {
            TickCount = Math.Max(0, snapshot.Tick),
            Revision = Math.Max(0, snapshot.Rev),
            CurrentTier = snapshot.CurrentTier,
            CurrentStageIndex = Math.Max(0, snapshot.CurrentStageIndex),
            EndlessWave = Math.Max(0, snapshot.EndlessWave),
            GoalCompleted = snapshot.GoalCompleted
        };

        if (snapshot.UnlockedIds is not null)
        {
            foreach (string id in snapshot.UnlockedIds)
            {
                if (!string.IsNullOrWhiteSpace(id))
                    state.UnlockedIds.Add(id);
            }
        }

        state.SharedInventory.Clear();
        if (snapshot.SharedInventory is not null)
        {
            foreach (var (itemId, amount) in snapshot.SharedInventory)
            {
                if (amount > 0)
                    state.SharedInventory[itemId] = amount;
            }
        }

        state.ResetGoalProgressForCurrentStage();
        if (snapshot.GoalProgress is not null)
        {
            foreach (string itemId in state.CurrentStageRequired.Keys)
            {
                if (snapshot.GoalProgress.TryGetValue(itemId, out int val) && val > 0)
                    state.GoalProgress[itemId] = val;
            }
        }

        if (snapshot.Machines is not null)
        {
            foreach (var m in snapshot.Machines)
            {
                if (!reg.TryGetMachine(m.MachineId, out var mDef))
                    throw new InvalidOperationException($"Unknown machine '{m.MachineId}' in save snapshot.");
                if (!string.IsNullOrWhiteSpace(m.RecipeId) && !reg.TryGetRecipe(m.RecipeId, out _))
                    throw new InvalidOperationException($"Unknown recipe '{m.RecipeId}' in save snapshot.");

                int w = m.W > 0 ? m.W : mDef.FootprintW;
                int h = m.H > 0 ? m.H : mDef.FootprintH;
                var instance = new MachineInstance(m.X, m.Y, m.MachineId, m.Dir, m.RecipeId, m.StalledReason, w, h)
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

                state.RegisterMachine(instance);
            }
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
        int totalReq = 0;
        int totalHave = 0;
        foreach (var (itemId, req) in state.CurrentStageRequired)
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
