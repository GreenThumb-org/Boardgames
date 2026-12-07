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
        string? stalledReason = null)
    {
        if (string.IsNullOrWhiteSpace(machineId))
            throw new ArgumentException("MachineId cannot be empty.", nameof(machineId));

        X = x;
        Y = y;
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
    public int DrillTier { get; set; }
    public int MachineTier { get; set; }
    public bool GoalCompleted { get; set; }
    public Dictionary<string, int> SharedInventory { get; }
    public Dictionary<string, int> GoalProgress { get; }
    public Dictionary<(int X, int Y), MachineInstance> Machines { get; }
    public Dictionary<string, PlayerEntity> Players { get; }

    public GameState(WorldMap world, GameRegistry? registry = null)
    {
        ArgumentNullException.ThrowIfNull(world);

        World = world;
        Registry = registry ?? GameRegistry.Default;
        TickCount = 0;
        Revision = 0;
        DrillTier = Registry.DrillTiers[0].Tier;
        MachineTier = Registry.MachineTiers[0].Tier;
        GoalCompleted = false;

        SharedInventory = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (itemId, amount) in Registry.StarterInventory)
        {
            if (amount > 0)
                SharedInventory[itemId] = amount;
        }

        GoalProgress = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var itemId in Registry.Goal.Required.Keys)
        {
            GoalProgress[itemId] = 0;
        }

        Machines = new Dictionary<(int X, int Y), MachineInstance>();
        Players = new Dictionary<string, PlayerEntity>(StringComparer.Ordinal);
    }

    public static GameState Create(
        int seed,
        GameRegistry? registry = null,
        int width = WorldGenerator.DefaultWidth,
        int height = WorldGenerator.DefaultHeight)
    {
        var reg = registry ?? GameRegistry.Default;
        var world = WorldGenerator.Generate(seed, reg, width, height);
        return new GameState(world, reg);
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
            World.RevealAround((int)Math.Floor(existing.X), (int)Math.Floor(existing.Y), 5);
            Revision++;
            return existing;
        }

        double spawnX = World.HubX + 0.5;
        double spawnY = World.HubY + 0.5;
        var player = new PlayerEntity(seat, playerId, name, spawnX, spawnY, connected);
        Players[playerId] = player;
        World.RevealAround((int)Math.Floor(spawnX), (int)Math.Floor(spawnY), 5);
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

    public bool HasItems(IReadOnlyDictionary<string, int> required)
    {
        foreach (var (itemId, amount) in required)
        {
            if (amount > 0 && GetInventoryCount(itemId) < amount)
                return false;
        }
        return true;
    }

    public bool TryConsumeItems(IReadOnlyDictionary<string, int> cost)
    {
        if (!HasItems(cost))
            return false;

        foreach (var (itemId, amount) in cost)
        {
            if (amount > 0)
                ConsumeInventory(itemId, amount);
        }
        return true;
    }
}
