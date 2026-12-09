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
    string? StalledReason,
    int RoundRobinIndex = 0);

public sealed record SavedPlayerDto(
    string PlayerId,
    string Name,
    int Seat,
    double X,
    double Y,
    Dictionary<string, int> Inventory,
    string? ScannerOreId = null,
    string PlanetId = "home");

public sealed record SavedTntDto(
    string Id,
    int X,
    int Y,
    string OwnerPlayerId);

public sealed record SavedPlanetDto(
    string Id,
    string Name,
    int Seed,
    int Width,
    int Height,
    bool IsHome,
    bool Visited,
    int SpawnX,
    int SpawnY,
    bool HubPlaced,
    int? HubX,
    int? HubY,
    long ExploredRev,
    string ExploredRleB64,
    long MountainRev,
    string MountainRleB64,
    IReadOnlyList<SavedMineDto> Mines,
    IReadOnlyList<SavedMachineDto> Machines,
    IReadOnlyList<SavedTntDto> TntCharges);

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
    int SpawnX,
    int SpawnY,
    bool HubPlaced,
    int? HubX,
    int? HubY,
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
    IReadOnlyDictionary<string, int> GoalProgress,
    IReadOnlyList<SavedPlayerDto> SavedPlayers,
    string? MountainRleB64 = null,
    IReadOnlyList<SavedTntDto>? TntCharges = null,
    IReadOnlyList<SavedPlanetDto>? Planets = null);

public static class SaveSerializer
{
    public const string SaveFormat = "planetforge-save";
    public const int SaveVersion = 4;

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
        string mountainRleB64 = world.EncodeMountainsRleB64();

        var mines = BuildSavedMines(world);
        var machines = BuildSavedMachines(state.Machines);
        var homeTnt = state.HomePlanet.TntCharges.Select(t => new SavedTntDto(t.Id, t.X, t.Y, t.OwnerPlayerId)).ToArray();

        var savedPlanets = new List<SavedPlanetDto>(state.Planets.Count);
        foreach (var p in state.Planets.Values)
        {
            if (p.World is not null)
            {
                savedPlanets.Add(new SavedPlanetDto(
                    p.Id,
                    p.Name,
                    p.Seed,
                    p.Width,
                    p.Height,
                    p.IsHome,
                    p.Visited,
                    p.World.SpawnX,
                    p.World.SpawnY,
                    p.HubPlaced,
                    p.World.HubX,
                    p.World.HubY,
                    p.World.ExploredRev,
                    p.World.EncodeExploredRleB64(),
                    p.World.MountainRev,
                    p.World.EncodeMountainsRleB64(),
                    BuildSavedMines(p.World),
                    BuildSavedMachines(p.Machines),
                    p.TntCharges.Select(t => new SavedTntDto(t.Id, t.X, t.Y, t.OwnerPlayerId)).ToArray()));
            }
            else
            {
                savedPlanets.Add(new SavedPlanetDto(
                    p.Id,
                    p.Name,
                    p.Seed,
                    p.Width,
                    p.Height,
                    p.IsHome,
                    false,
                    p.Width / 2,
                    p.Height / 2,
                    false,
                    null,
                    null,
                    0,
                    string.Empty,
                    0,
                    string.Empty,
                    Array.Empty<SavedMineDto>(),
                    Array.Empty<SavedMachineDto>(),
                    Array.Empty<SavedTntDto>()));
            }
        }

        var goalProgress = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (string itemId in state.CurrentStageRequired.Keys)
        {
            goalProgress[itemId] = state.GoalProgress.GetValueOrDefault(itemId);
        }

        var savedPlayersById = new Dictionary<string, SavedPlayerDto>(StringComparer.Ordinal);
        foreach (var p in state.GetOrderedPlayers())
        {
            var inv = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var (k, v) in p.Inventory)
            {
                if (v > 0)
                    inv[k] = v;
            }
            savedPlayersById[p.PlayerId] = new SavedPlayerDto(p.PlayerId, p.Name, p.Seat, p.X, p.Y, inv, p.ScannerOreId, p.PlanetId);
        }
        foreach (var saved in state.SavedPlayerStates.Values)
        {
            if (savedPlayersById.ContainsKey(saved.PlayerId))
                continue;
            var inv = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var (k, v) in saved.Inventory)
            {
                if (v > 0)
                    inv[k] = v;
            }
            savedPlayersById[saved.PlayerId] = new SavedPlayerDto(saved.PlayerId, saved.Name, saved.Seat, saved.X, saved.Y, inv, saved.ScannerOreId, saved.PlanetId);
        }
        var savedPlayers = savedPlayersById.Values
            .OrderBy(p => p.Seat)
            .ThenBy(p => p.PlayerId, StringComparer.Ordinal)
            .ToArray();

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
            world.SpawnX,
            world.SpawnY,
            state.HubPlaced,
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
            goalProgress,
            savedPlayers,
            mountainRleB64,
            homeTnt,
            savedPlanets);
    }

    private static SavedMineDto[] BuildSavedMines(WorldMap world)
    {
        var mines = new SavedMineDto[world.Mines.Count];
        for (int i = 0; i < world.Mines.Count; i++)
        {
            var m = world.Mines[i];
            mines[i] = new SavedMineDto(m.Id, m.X, m.Y, m.OreId, m.Purity, m.PurityMul, m.Infinite);
        }
        return mines;
    }

    private static SavedMachineDto[] BuildSavedMachines(Dictionary<(int X, int Y), MachineInstance> machineMap)
    {
        var orderedMachines = machineMap.Values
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
                m.StalledReason,
                m.RoundRobinIndex);
        }
        return machines;
    }

    public static GameState RestoreGameState(SaveSnapshot snapshot, GameRegistry? registry = null)
    {
        ArgumentNullException.ThrowIfNull(snapshot);
        var reg = registry ?? GameRegistry.Default;

        if (!string.Equals(snapshot.Format, SaveFormat, StringComparison.Ordinal))
            throw new InvalidOperationException($"Invalid save format '{snapshot.Format}'.");
        if (snapshot.Version != SaveVersion && snapshot.Version != 3)
            throw new InvalidOperationException($"Unsupported save version '{snapshot.Version}'.");
        if (snapshot.MapWidth < 24 || snapshot.MapHeight < 24)
            throw new InvalidOperationException("Invalid map dimensions in save snapshot.");
        if (snapshot.SpawnX < 0 || snapshot.SpawnX >= snapshot.MapWidth || snapshot.SpawnY < 0 || snapshot.SpawnY >= snapshot.MapHeight)
            throw new InvalidOperationException("Spawn coordinates out of bounds in save snapshot.");

        if (snapshot.HubPlaced)
        {
            if (!snapshot.HubX.HasValue || !snapshot.HubY.HasValue)
                throw new InvalidOperationException("Hub coordinates must be present when HubPlaced is true.");
            if (snapshot.HubX.Value < 1 || snapshot.HubX.Value >= snapshot.MapWidth - 1 ||
                snapshot.HubY.Value < 1 || snapshot.HubY.Value >= snapshot.MapHeight - 1)
            {
                throw new InvalidOperationException("Hub coordinates out of bounds in save snapshot.");
            }
        }
        else if (snapshot.HubX.HasValue || snapshot.HubY.HasValue)
        {
            throw new InvalidOperationException("Hub coordinates must be null when HubPlaced is false.");
        }

        if (snapshot.CurrentTier < 1 || snapshot.CurrentTier > GameRegistry.MaxTier)
            throw new InvalidOperationException($"Invalid tier {snapshot.CurrentTier}.");

        var biomeParams = WorldGenerator.CreateBiomeParams(snapshot.Seed, reg.Biomes.Count);
        int totalTiles = snapshot.MapWidth * snapshot.MapHeight;
        byte[] exploredBitset = WorldMap.DecodeExploredRleB64(snapshot.ExploredRleB64, totalTiles);
        byte[] mountainBitset = !string.IsNullOrEmpty(snapshot.MountainRleB64)
            ? WorldMap.DecodeMountainsRleB64(snapshot.MountainRleB64, totalTiles)
            : new byte[(totalTiles + 7) / 8];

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
            snapshot.HubPlaced ? snapshot.HubX : null,
            snapshot.HubPlaced ? snapshot.HubY : null,
            snapshot.Seed,
            snapshot.MapSizeId,
            biomeParams,
            exploredBitset,
            mines,
            snapshot.ExploredRev,
            snapshot.SpawnX,
            snapshot.SpawnY,
            mountainBitset);

        var state = new GameState(world, reg)
        {
            TickCount = Math.Max(0, snapshot.Tick),
            Revision = Math.Max(0, snapshot.Rev),
            CurrentTier = snapshot.CurrentTier,
            CurrentStageIndex = Math.Max(0, snapshot.CurrentStageIndex),
            EndlessWave = Math.Max(0, snapshot.EndlessWave),
            GoalCompleted = snapshot.GoalCompleted,
            HubPlaced = snapshot.HubPlaced
        };

        if (snapshot.UnlockedIds is not null)
        {
            foreach (string id in snapshot.UnlockedIds)
            {
                if (!string.IsNullOrWhiteSpace(id))
                    state.UnlockedIds.Add(id);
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

        MachineInstance? restoredHub = null;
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
                    ActiveCraftRecipeId = m.ActiveCraftRecipeId,
                    RoundRobinIndex = m.RoundRobinIndex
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

                if (string.Equals(m.MachineId, "hub", StringComparison.Ordinal))
                {
                    if (!snapshot.HubPlaced)
                        throw new InvalidOperationException("Hub machine present in save snapshot when HubPlaced is false.");
                    if (restoredHub is not null)
                        throw new InvalidOperationException("Multiple Hub machines in save snapshot.");
                    if (m.X + 1 != snapshot.HubX!.Value || m.Y + 1 != snapshot.HubY!.Value)
                        throw new InvalidOperationException("Hub machine coordinates do not match HubX/HubY in save snapshot.");
                    restoredHub = instance;
                }

                state.RegisterMachine(instance);
            }
        }

        if (snapshot.HubPlaced && restoredHub is null)
        {
            int ax = snapshot.HubX!.Value - 1;
            int ay = snapshot.HubY!.Value - 1;
            for (int dy = 0; dy < 3; dy++)
            {
                for (int dx = 0; dx < 3; dx++)
                {
                    if (state.OccupiedMap.ContainsKey((ax + dx, ay + dy)))
                        throw new InvalidOperationException("Cannot restore Hub machine at HubX/HubY because tiles are occupied.");
                }
            }
            state.RegisterMachine(new MachineInstance(ax, ay, "hub", 0, null, null, 3, 3));
        }

        if (snapshot.TntCharges is not null)
        {
            foreach (var tc in snapshot.TntCharges)
            {
                state.HomePlanet.TntCharges.Add(new TntCharge(tc.Id, tc.X, tc.Y, tc.OwnerPlayerId));
            }
        }

        if (snapshot.Planets is not null)
        {
            foreach (var spPlanet in snapshot.Planets)
            {
                if (string.IsNullOrWhiteSpace(spPlanet.Id) || string.Equals(spPlanet.Id, "home", StringComparison.Ordinal))
                    continue;

                var pRuntime = new PlanetRuntime(
                    spPlanet.Id,
                    spPlanet.Name,
                    spPlanet.Seed,
                    spPlanet.Width,
                    spPlanet.Height,
                    isHome: false,
                    world: null,
                    visited: spPlanet.Visited);

                if (spPlanet.Visited)
                {
                    int pTotal = spPlanet.Width * spPlanet.Height;
                    var pBiome = WorldGenerator.CreateBiomeParams(spPlanet.Seed, reg.Biomes.Count);
                    var pExp = WorldMap.DecodeExploredRleB64(spPlanet.ExploredRleB64 ?? string.Empty, pTotal);
                    var pMtn = !string.IsNullOrEmpty(spPlanet.MountainRleB64)
                        ? WorldMap.DecodeMountainsRleB64(spPlanet.MountainRleB64, pTotal)
                        : new byte[(pTotal + 7) / 8];
                    var pMines = spPlanet.Mines.Select(m => new OreMine(m.Id, m.X, m.Y, m.OreId, m.Purity, m.Infinite)).ToList();
                    pRuntime.World = new WorldMap(
                        spPlanet.Width,
                        spPlanet.Height,
                        spPlanet.HubPlaced ? spPlanet.HubX : null,
                        spPlanet.HubPlaced ? spPlanet.HubY : null,
                        spPlanet.Seed,
                        "custom",
                        pBiome,
                        pExp,
                        pMines,
                        spPlanet.ExploredRev,
                        spPlanet.SpawnX,
                        spPlanet.SpawnY,
                        pMtn,
                        spPlanet.MountainRev);
                    pRuntime.HubPlaced = spPlanet.HubPlaced;

                    if (spPlanet.Machines is not null)
                    {
                        foreach (var m in spPlanet.Machines)
                        {
                            if (!reg.TryGetMachine(m.MachineId, out var mDef)) continue;
                            int w = m.W > 0 ? m.W : mDef.FootprintW;
                            int h = m.H > 0 ? m.H : mDef.FootprintH;
                            var inst = new MachineInstance(m.X, m.Y, m.MachineId, m.Dir, m.RecipeId, m.StalledReason, w, h)
                            {
                                ProgressMs = m.ProgressMs,
                                ActiveCraftRemainingMs = m.ActiveCraftRemainingMs,
                                ActiveCraftRecipeId = m.ActiveCraftRecipeId,
                                RoundRobinIndex = m.RoundRobinIndex
                            };
                            if (m.InputBuffer is not null)
                                foreach (var (k, v) in m.InputBuffer) if (v > 0) inst.InputBuffer[k] = v;
                            if (m.OutputBuffer is not null)
                                foreach (var (k, v) in m.OutputBuffer) if (v > 0) inst.OutputBuffer[k] = v;
                            if (m.ActiveCraftConsumedInputs is not null)
                                foreach (var (k, v) in m.ActiveCraftConsumedInputs) if (v > 0) inst.ActiveCraftConsumedInputs[k] = v;
                            pRuntime.RegisterMachine(inst);
                        }
                    }

                    if (spPlanet.TntCharges is not null)
                    {
                        foreach (var tc in spPlanet.TntCharges)
                            pRuntime.TntCharges.Add(new TntCharge(tc.Id, tc.X, tc.Y, tc.OwnerPlayerId));
                    }
                }

                state.Planets[spPlanet.Id] = pRuntime;
            }
        }

        if (snapshot.SavedPlayers is not null)
        {
            var validEntries = new List<SavedPlayerState>();
            foreach (var sp in snapshot.SavedPlayers)
            {
                if (string.IsNullOrWhiteSpace(sp.PlayerId))
                    continue;

                var inv = new Dictionary<string, int>(StringComparer.Ordinal);
                if (sp.Inventory is not null)
                {
                    foreach (var (k, v) in sp.Inventory)
                    {
                        if (v > 0)
                            inv[k] = v;
                    }
                }

                double px = double.IsFinite(sp.X) ? Math.Clamp(sp.X, 0.5, world.Width - 0.5) : world.SpawnX + 0.5;
                double py = double.IsFinite(sp.Y) ? Math.Clamp(sp.Y, 0.5, world.Height - 0.5) : world.SpawnY + 0.5;
                string cleanName = string.IsNullOrWhiteSpace(sp.Name) ? $"Player {sp.Seat + 1}" : sp.Name;
                string? scannerOreId = string.IsNullOrWhiteSpace(sp.ScannerOreId) ? null : sp.ScannerOreId;
                string pId = string.IsNullOrWhiteSpace(sp.PlanetId) ? "home" : sp.PlanetId;

                var savedState = new SavedPlayerState(sp.PlayerId, cleanName, sp.Seat, px, py, inv, scannerOreId, pId);
                state.SavedPlayerStates[sp.PlayerId] = savedState;
                state.SavedPlayerStates["name:" + cleanName.Trim().ToLowerInvariant()] = savedState;
                validEntries.Add(savedState);
            }

            if (validEntries.Count == 1)
            {
                state.SinglePlayerFallback = validEntries[0];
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
