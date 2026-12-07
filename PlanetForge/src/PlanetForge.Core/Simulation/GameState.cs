using PlanetForge.Core.Content;
using PlanetForge.Core.World;

namespace PlanetForge.Core.Simulation;

public sealed class PlayerEntity
{
    public int Seat { get; set; }
    public string PlayerId { get; }
    public string Name { get; set; }
    public bool Connected { get; set; }
    public double X { get; set; }
    public double Y { get; set; }
    public long LastMineMs { get; set; }
    public Dictionary<string, int> Inventory { get; }
    public string? ScannerOreId { get; set; }

    public PlayerEntity(
        int seat,
        string playerId,
        string name,
        double x,
        double y,
        bool connected = true,
        long lastMineMs = long.MinValue,
        IReadOnlyDictionary<string, int>? inventory = null,
        string? scannerOreId = null)
    {
        if (string.IsNullOrWhiteSpace(playerId))
            throw new ArgumentException("PlayerId cannot be empty.", nameof(playerId));

        Seat = seat;
        PlayerId = playerId;
        Name = string.IsNullOrWhiteSpace(name) ? $"Player {seat + 1}" : name;
        Connected = connected;
        X = x;
        Y = y;
        LastMineMs = lastMineMs;
        Inventory = new Dictionary<string, int>(StringComparer.Ordinal);
        if (inventory is not null)
        {
            foreach (var (itemId, amount) in inventory)
            {
                if (amount > 0)
                    Inventory[itemId] = amount;
            }
        }
        ScannerOreId = string.IsNullOrWhiteSpace(scannerOreId) ? null : scannerOreId;
    }

    public int GetInventoryCount(string itemId) =>
        Inventory.TryGetValue(itemId, out int count) ? count : 0;

    public void AddInventory(string itemId, int amount)
    {
        if (amount <= 0) return;
        long sum = (long)GetInventoryCount(itemId) + amount;
        if (sum > int.MaxValue)
            throw new OverflowException($"Inventory count for '{itemId}' would exceed Int32.MaxValue.");
        Inventory[itemId] = (int)sum;
    }

    public bool ConsumeInventory(string itemId, int amount)
    {
        if (amount <= 0) return true;
        int current = GetInventoryCount(itemId);
        if (current < amount) return false;
        int remaining = current - amount;
        if (remaining == 0)
            Inventory.Remove(itemId);
        else
            Inventory[itemId] = remaining;
        return true;
    }

    public bool HasItems(IReadOnlyDictionary<string, int> required, int multiplier = 1)
    {
        if (multiplier <= 0)
            return false;

        foreach (var (itemId, amount) in required)
        {
            if (amount <= 0) continue;
            long needed = (long)amount * multiplier;
            if (needed > int.MaxValue || GetInventoryCount(itemId) < needed)
                return false;
        }
        return true;
    }

    public bool TryConsumeItems(IReadOnlyDictionary<string, int> required, int multiplier = 1)
    {
        if (!HasItems(required, multiplier))
            return false;

        foreach (var (itemId, amount) in required)
        {
            if (amount > 0)
            {
                long needed = (long)amount * multiplier;
                ConsumeInventory(itemId, (int)needed);
            }
        }
        return true;
    }
}

public sealed record SavedPlayerState(
    string PlayerId,
    string Name,
    int Seat,
    double X,
    double Y,
    Dictionary<string, int> Inventory,
    string? ScannerOreId);

public sealed class MachineInstance
{
    public int X { get; }
    public int Y { get; }
    public int W { get; }
    public int H { get; }
    public string MachineId { get; }
    public int Dir { get; set; }
    public string? RecipeId { get; set; }
    public Dictionary<string, int> InputBuffer { get; }
    public Dictionary<string, int> OutputBuffer { get; }
    public double ProgressMs { get; set; }
    public double ActiveCraftRemainingMs { get; set; }
    public string? ActiveCraftRecipeId { get; set; }
    public Dictionary<string, int> ActiveCraftConsumedInputs { get; }
    public string? StalledReason { get; set; }

    public MachineInstance(
        int x,
        int y,
        string machineId,
        int dir,
        string? recipeId = null,
        string? stalledReason = null,
        int w = 1,
        int h = 1)
    {
        if (string.IsNullOrWhiteSpace(machineId))
            throw new ArgumentException("MachineId cannot be empty.", nameof(machineId));

        X = x;
        Y = y;
        W = Math.Max(1, w);
        H = Math.Max(1, h);
        MachineId = machineId;
        Dir = ((dir % 4) + 4) % 4;
        RecipeId = recipeId;
        InputBuffer = new Dictionary<string, int>(StringComparer.Ordinal);
        OutputBuffer = new Dictionary<string, int>(StringComparer.Ordinal);
        ActiveCraftConsumedInputs = new Dictionary<string, int>(StringComparer.Ordinal);
        StalledReason = stalledReason;
    }

    public int GetInputCount(string itemId) =>
        InputBuffer.TryGetValue(itemId, out int count) ? count : 0;

    public int GetOutputCount(string itemId) =>
        OutputBuffer.TryGetValue(itemId, out int count) ? count : 0;

    public int GetTotalInputCount()
    {
        long total = 0;
        foreach (int count in InputBuffer.Values)
        {
            if (count > 0) total += count;
        }
        return (int)Math.Min(int.MaxValue, total);
    }

    public int GetTotalOutputCount()
    {
        long total = 0;
        foreach (int count in OutputBuffer.Values)
        {
            if (count > 0) total += count;
        }
        return (int)Math.Min(int.MaxValue, total);
    }

    public void AddInput(string itemId, int amount)
    {
        if (amount <= 0) return;
        long sum = (long)GetInputCount(itemId) + amount;
        if (sum > int.MaxValue)
            throw new OverflowException($"Machine input buffer for '{itemId}' would exceed Int32.MaxValue.");
        InputBuffer[itemId] = (int)sum;
    }

    public bool RemoveInput(string itemId, int amount)
    {
        if (amount <= 0) return true;
        int current = GetInputCount(itemId);
        if (current < amount) return false;
        int remaining = current - amount;
        if (remaining == 0)
            InputBuffer.Remove(itemId);
        else
            InputBuffer[itemId] = remaining;
        return true;
    }

    public void AddOutput(string itemId, int amount)
    {
        if (amount <= 0) return;
        long sum = (long)GetOutputCount(itemId) + amount;
        if (sum > int.MaxValue)
            throw new OverflowException($"Machine output buffer for '{itemId}' would exceed Int32.MaxValue.");
        OutputBuffer[itemId] = (int)sum;
    }

    public bool RemoveOutput(string itemId, int amount)
    {
        if (amount <= 0) return true;
        int current = GetOutputCount(itemId);
        if (current < amount) return false;
        int remaining = current - amount;
        if (remaining == 0)
            OutputBuffer.Remove(itemId);
        else
            OutputBuffer[itemId] = remaining;
        return true;
    }

    public bool HasAllInputs(IReadOnlyDictionary<string, int> required)
    {
        foreach (var (itemId, amount) in required)
        {
            if (amount > 0 && GetInputCount(itemId) < amount)
                return false;
        }
        return true;
    }
}

public sealed class GameState
{
    public WorldMap World { get; }
    public GameRegistry Registry { get; }
    public long TickCount { get; set; }
    public long Revision { get; set; }
    public int CurrentTier { get; set; }
    public int CurrentStageIndex { get; set; }
    public int EndlessWave { get; set; }
    public bool GoalCompleted { get; set; }
    public bool HubPlaced { get; set; }
    public HashSet<string> UnlockedIds { get; }
    public Dictionary<string, int> GoalProgress { get; }
    public Dictionary<(int X, int Y), MachineInstance> Machines { get; }
    public Dictionary<(int X, int Y), (int AnchorX, int AnchorY)> OccupiedMap { get; }
    public Dictionary<string, PlayerEntity> Players { get; }
    public Dictionary<string, SavedPlayerState> SavedPlayerStates { get; }
    public SavedPlayerState? SinglePlayerFallback { get; set; }

    public string CurrentStageId => Registry.GetStageId(CurrentStageIndex);
    public IReadOnlyDictionary<string, int> CurrentStageRequired => Registry.GetStageRequired(CurrentStageIndex);

    public GameState(WorldMap world, GameRegistry? registry = null)
    {
        ArgumentNullException.ThrowIfNull(world);

        World = world;
        Registry = registry ?? GameRegistry.Default;
        TickCount = 0;
        Revision = 0;
        CurrentTier = 1;
        CurrentStageIndex = 0;
        EndlessWave = 0;
        GoalCompleted = false;
        HubPlaced = world.HubPlaced;
        UnlockedIds = new HashSet<string>(StringComparer.Ordinal);

        GoalProgress = new Dictionary<string, int>(StringComparer.Ordinal);
        ResetGoalProgressForCurrentStage();

        Machines = new Dictionary<(int X, int Y), MachineInstance>();
        OccupiedMap = new Dictionary<(int X, int Y), (int AnchorX, int AnchorY)>();
        Players = new Dictionary<string, PlayerEntity>(StringComparer.Ordinal);
        SavedPlayerStates = new Dictionary<string, SavedPlayerState>(StringComparer.Ordinal);
    }

    public static GameState Create(
        int seed,
        GameRegistry? registry = null,
        int width = WorldGenerator.DefaultWidth,
        int height = WorldGenerator.DefaultHeight,
        string? mapSizeId = null)
    {
        var reg = registry ?? GameRegistry.Default;
        var world = WorldGenerator.Generate(seed, reg, width, height, mapSizeId);
        return new GameState(world, reg);
    }

    public static GameState Create(int seed, string mapSizeId, GameRegistry? registry = null)
    {
        var reg = registry ?? GameRegistry.Default;
        var world = WorldGenerator.Generate(seed, mapSizeId, reg);
        return new GameState(world, reg);
    }

    public void ResetGoalProgressForCurrentStage()
    {
        GoalProgress.Clear();
        foreach (string itemId in CurrentStageRequired.Keys)
        {
            GoalProgress[itemId] = 0;
        }
    }

    public bool IsMachineUnlocked(MachineDef def)
    {
        if (def.Tier > CurrentTier) return false;
        if (string.IsNullOrEmpty(def.RequiredMilestoneId)) return true;
        return UnlockedIds.Contains(def.RequiredMilestoneId) || UnlockedIds.Contains(def.Id);
    }

    public bool IsRecipeUnlocked(RecipeDef def)
    {
        if (def.Tier > CurrentTier) return false;
        if (string.IsNullOrEmpty(def.RequiredMilestoneId)) return true;
        return UnlockedIds.Contains(def.RequiredMilestoneId) || UnlockedIds.Contains(def.Id);
    }

    public bool IsManualRecipeUnlocked(ManualRecipeDef def)
    {
        if (def.Tier > CurrentTier) return false;
        if (string.IsNullOrEmpty(def.RequiredMilestoneId)) return true;
        return UnlockedIds.Contains(def.RequiredMilestoneId) || UnlockedIds.Contains(def.Id);
    }

    public void RegisterMachine(MachineInstance machine)
    {
        Machines[(machine.X, machine.Y)] = machine;
        for (int dy = 0; dy < machine.H; dy++)
        {
            for (int dx = 0; dx < machine.W; dx++)
            {
                OccupiedMap[(machine.X + dx, machine.Y + dy)] = (machine.X, machine.Y);
            }
        }
    }

    public void UnregisterMachine(MachineInstance machine)
    {
        Machines.Remove((machine.X, machine.Y));
        for (int dy = 0; dy < machine.H; dy++)
        {
            for (int dx = 0; dx < machine.W; dx++)
            {
                OccupiedMap.Remove((machine.X + dx, machine.Y + dy));
            }
        }
    }

    public bool TryGetMachineAtTile(int x, int y, out MachineInstance? machine)
    {
        if (OccupiedMap.TryGetValue((x, y), out var anchor))
        {
            return Machines.TryGetValue(anchor, out machine);
        }
        return Machines.TryGetValue((x, y), out machine);
    }

    public PlayerEntity AddOrReconnectPlayer(string playerId, string name, int seat, bool connected = true)
    {
        if (string.IsNullOrWhiteSpace(playerId))
            throw new ArgumentException("PlayerId cannot be empty.", nameof(playerId));

        if (Players.TryGetValue(playerId, out var existing))
        {
            existing.Seat = seat;
            if (!string.IsNullOrWhiteSpace(name))
                existing.Name = name;
            existing.Connected = connected;
            World.RevealAround((int)Math.Floor(existing.X), (int)Math.Floor(existing.Y), SimulationEngine.VisionRadius);
            Revision++;
            return existing;
        }

        SavedPlayerState? matchedSaved = null;
        if (SavedPlayerStates.TryGetValue(playerId, out var byId))
        {
            matchedSaved = byId;
        }
        else if (!string.IsNullOrWhiteSpace(name) &&
                 SavedPlayerStates.TryGetValue("name:" + name.Trim().ToLowerInvariant(), out var byName))
        {
            matchedSaved = byName;
        }
        else if (seat == 0 && SinglePlayerFallback is not null)
        {
            matchedSaved = SinglePlayerFallback;
        }

        PlayerEntity player;
        if (matchedSaved is not null)
        {
            ConsumeSavedPlayerState(matchedSaved);
            string resolvedName = string.IsNullOrWhiteSpace(name) ? matchedSaved.Name : name;
            double px = Math.Clamp(matchedSaved.X, 0.5, World.Width - 0.5);
            double py = Math.Clamp(matchedSaved.Y, 0.5, World.Height - 0.5);
            player = new PlayerEntity(
                seat,
                playerId,
                resolvedName,
                px,
                py,
                connected,
                inventory: matchedSaved.Inventory,
                scannerOreId: matchedSaved.ScannerOreId);
        }
        else
        {
            double spawnX = World.SpawnX + 0.5;
            double spawnY = World.SpawnY + 0.5;
            player = new PlayerEntity(
                seat,
                playerId,
                name,
                spawnX,
                spawnY,
                connected,
                inventory: Registry.StarterInventory);
        }

        Players[playerId] = player;
        World.RevealAround((int)Math.Floor(player.X), (int)Math.Floor(player.Y), SimulationEngine.VisionRadius);
        Revision++;
        return player;
    }

    private void ConsumeSavedPlayerState(SavedPlayerState saved)
    {
        SavedPlayerStates.Remove(saved.PlayerId);
        if (!string.IsNullOrWhiteSpace(saved.Name))
        {
            string nameKey = "name:" + saved.Name.Trim().ToLowerInvariant();
            if (SavedPlayerStates.TryGetValue(nameKey, out var current) && ReferenceEquals(current, saved))
                SavedPlayerStates.Remove(nameKey);
        }
        if (ReferenceEquals(SinglePlayerFallback, saved))
        {
            SinglePlayerFallback = null;
        }
    }

    public bool RemovePlayer(string playerId)
    {
        if (string.IsNullOrWhiteSpace(playerId))
            return false;

        if (!Players.Remove(playerId, out var removed))
            return false;

        var saved = new SavedPlayerState(
            removed.PlayerId,
            removed.Name,
            removed.Seat,
            removed.X,
            removed.Y,
            new Dictionary<string, int>(removed.Inventory, StringComparer.Ordinal),
            removed.ScannerOreId);
        SavedPlayerStates[removed.PlayerId] = saved;
        if (!string.IsNullOrWhiteSpace(removed.Name))
            SavedPlayerStates["name:" + removed.Name.Trim().ToLowerInvariant()] = saved;

        Revision++;
        return true;
    }

    public bool TryGetPlayer(string playerId, out PlayerEntity? player) =>
        Players.TryGetValue(playerId, out player);

    public IReadOnlyList<PlayerEntity> GetOrderedPlayers() =>
        Players.Values.OrderBy(p => p.Seat).ToArray();
}
