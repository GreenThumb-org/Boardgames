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

    public PlayerEntity(
        int seat,
        string playerId,
        string name,
        double x,
        double y,
        bool connected = true,
        long lastMineMs = long.MinValue)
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
    }
}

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
        int total = 0;
        foreach (int count in InputBuffer.Values)
            total += count;
        return total;
    }

    public int GetTotalOutputCount()
    {
        int total = 0;
        foreach (int count in OutputBuffer.Values)
            total += count;
        return total;
    }

    public void AddInput(string itemId, int amount)
    {
        if (amount <= 0) return;
        InputBuffer[itemId] = GetInputCount(itemId) + amount;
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
        OutputBuffer[itemId] = GetOutputCount(itemId) + amount;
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
    public HashSet<string> UnlockedIds { get; }
    public Dictionary<string, int> SharedInventory { get; }
    public Dictionary<string, int> GoalProgress { get; }
    public Dictionary<(int X, int Y), MachineInstance> Machines { get; }
    public Dictionary<(int X, int Y), (int AnchorX, int AnchorY)> OccupiedMap { get; }
    public Dictionary<string, PlayerEntity> Players { get; }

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
        UnlockedIds = new HashSet<string>(StringComparer.Ordinal);

        SharedInventory = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (itemId, amount) in Registry.StarterInventory)
        {
            if (amount > 0)
                SharedInventory[itemId] = amount;
        }

        GoalProgress = new Dictionary<string, int>(StringComparer.Ordinal);
        ResetGoalProgressForCurrentStage();

        Machines = new Dictionary<(int X, int Y), MachineInstance>();
        OccupiedMap = new Dictionary<(int X, int Y), (int AnchorX, int AnchorY)>();
        Players = new Dictionary<string, PlayerEntity>(StringComparer.Ordinal);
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

        double spawnX = World.HubX + 0.5;
        double spawnY = World.HubY + 0.5;
        var player = new PlayerEntity(seat, playerId, name, spawnX, spawnY, connected);
        Players[playerId] = player;
        World.RevealAround((int)Math.Floor(spawnX), (int)Math.Floor(spawnY), SimulationEngine.VisionRadius);
        Revision++;
        return player;
    }

    public bool RemovePlayer(string playerId)
    {
        if (string.IsNullOrWhiteSpace(playerId))
            return false;

        if (!Players.Remove(playerId))
            return false;

        Revision++;
        return true;
    }

    public bool TryGetPlayer(string playerId, out PlayerEntity? player) =>
        Players.TryGetValue(playerId, out player);

    public IReadOnlyList<PlayerEntity> GetOrderedPlayers() =>
        Players.Values.OrderBy(p => p.Seat).ToArray();

    public int GetInventoryCount(string itemId) =>
        SharedInventory.TryGetValue(itemId, out int count) ? count : 0;

    public void AddInventory(string itemId, int amount)
    {
        if (amount <= 0) return;
        SharedInventory[itemId] = GetInventoryCount(itemId) + amount;
    }

    public bool ConsumeInventory(string itemId, int amount)
    {
        if (amount <= 0) return true;
        int current = GetInventoryCount(itemId);
        if (current < amount) return false;
        int remaining = current - amount;
        if (remaining == 0)
            SharedInventory.Remove(itemId);
        else
            SharedInventory[itemId] = remaining;
        return true;
    }

    public bool HasItems(IReadOnlyDictionary<string, int> required, int multiplier = 1)
    {
        foreach (var (itemId, amount) in required)
        {
            if (amount > 0 && GetInventoryCount(itemId) < amount * multiplier)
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
                ConsumeInventory(itemId, amount * multiplier);
        }
        return true;
    }
}
