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
    public string PlanetId { get; set; }

    public PlayerEntity(
        int seat,
        string playerId,
        string name,
        double x,
        double y,
        bool connected = true,
        long lastMineMs = long.MinValue,
        IReadOnlyDictionary<string, int>? inventory = null,
        string? scannerOreId = null,
        string? planetId = null)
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
        PlanetId = string.IsNullOrWhiteSpace(planetId) ? "home" : planetId.Trim();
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
    string? ScannerOreId,
    string PlanetId = "home");

public sealed record TntCharge(
    string Id,
    int X,
    int Y,
    string OwnerPlayerId);

public sealed record ExplosionEffect(
    int X,
    int Y,
    long Tick);

public sealed class PlanetRuntime
{
    public string Id { get; }
    public string Name { get; }
    public int Seed { get; }
    public int Width { get; }
    public int Height { get; }
    public bool IsHome { get; }
    public WorldMap? World { get; set; }
    public bool HubPlaced { get; set; }
    public bool Visited { get; set; }
    public Dictionary<(int X, int Y), MachineInstance> Machines { get; }
    public Dictionary<(int X, int Y), (int AnchorX, int AnchorY)> OccupiedMap { get; }
    public List<TntCharge> TntCharges { get; }
    public List<ExplosionEffect> Explosions { get; }

    public PlanetRuntime(
        string id,
        string name,
        int seed,
        int width,
        int height,
        bool isHome,
        WorldMap? world = null,
        bool visited = false)
    {
        Id = id;
        Name = name;
        Seed = seed;
        Width = width;
        Height = height;
        IsHome = isHome;
        World = world;
        HubPlaced = world?.HubPlaced ?? false;
        Visited = visited || world is not null;
        Machines = new Dictionary<(int X, int Y), MachineInstance>();
        OccupiedMap = new Dictionary<(int X, int Y), (int AnchorX, int AnchorY)>();
        TntCharges = new List<TntCharge>();
        Explosions = new List<ExplosionEffect>();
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
    public int RoundRobinIndex { get; set; }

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
    public Dictionary<string, PlanetRuntime> Planets { get; }
    public PlanetRuntime HomePlanet => Planets["home"];
    public WorldMap World => HomePlanet.World!;
    public GameRegistry Registry { get; }
    public long TickCount { get; set; }
    public long Revision { get; set; }
    public int CurrentTier { get; set; }
    public int CurrentStageIndex { get; set; }
    public int EndlessWave { get; set; }
    public bool GoalCompleted { get; set; }
    public bool HubPlaced
    {
        get => HomePlanet.HubPlaced;
        set => HomePlanet.HubPlaced = value;
    }
    public HashSet<string> UnlockedIds { get; }
    public Dictionary<string, int> GoalProgress { get; }
    public Dictionary<(int X, int Y), MachineInstance> Machines => HomePlanet.Machines;
    public Dictionary<(int X, int Y), (int AnchorX, int AnchorY)> OccupiedMap => HomePlanet.OccupiedMap;
    public Dictionary<string, PlayerEntity> Players { get; }
    public Dictionary<string, SavedPlayerState> SavedPlayerStates { get; }
    public SavedPlayerState? SinglePlayerFallback { get; set; }
    public long NextTntSeq { get; set; }

    public string CurrentStageId => Registry.GetStageId(CurrentStageIndex);
    public IReadOnlyDictionary<string, int> CurrentStageRequired => Registry.GetStageRequired(CurrentStageIndex);

    public GameState(WorldMap world, GameRegistry? registry = null)
    {
        ArgumentNullException.ThrowIfNull(world);

        Registry = registry ?? GameRegistry.Default;
        Planets = new Dictionary<string, PlanetRuntime>(StringComparer.Ordinal)
        {
            ["home"] = new PlanetRuntime("home", "Terra Prime", world.Seed, world.Width, world.Height, isHome: true, world: world, visited: true)
        };
        foreach (var spec in WorldGenerator.CreateDestinationPlanetSpecs(world.Seed))
        {
            Planets[spec.Id] = new PlanetRuntime(spec.Id, spec.Name, spec.Seed, spec.Width, spec.Height, isHome: false, world: null, visited: false);
        }

        TickCount = 0;
        Revision = 0;
        CurrentTier = 1;
        CurrentStageIndex = 0;
        EndlessWave = 0;
        GoalCompleted = false;
        UnlockedIds = new HashSet<string>(StringComparer.Ordinal);

        GoalProgress = new Dictionary<string, int>(StringComparer.Ordinal);
        ResetGoalProgressForCurrentStage();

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

    public void RegisterMachine(MachineInstance machine) => HomePlanet.RegisterMachine(machine);

    public void UnregisterMachine(MachineInstance machine) => HomePlanet.UnregisterMachine(machine);

    public bool TryGetMachineAtTile(int x, int y, out MachineInstance? machine) =>
        HomePlanet.TryGetMachineAtTile(x, y, out machine);

    public PlanetRuntime EnsurePlanetLoaded(string planetId)
    {
        if (!Planets.TryGetValue(planetId, out var planet))
            return HomePlanet;

        if (planet.World is null)
        {
            var generated = WorldGenerator.Generate(planet.Seed, Registry, planet.Width, planet.Height, "custom");
            planet.World = generated;
            planet.Visited = true;

            // Place a return rocket landing pad near spawn
            int padX = Math.Clamp(generated.SpawnX - 1, 0, Math.Max(0, generated.Width - 3));
            int padY = Math.Clamp(generated.SpawnY - 4, 0, Math.Max(0, generated.Height - 3));
            if (padY + 2 >= generated.SpawnY - 1 && padY <= generated.SpawnY + 1)
                padY = Math.Clamp(generated.SpawnY + 2, 0, Math.Max(0, generated.Height - 3));

            for (int dy = 0; dy < 3; dy++)
            {
                for (int dx = 0; dx < 3; dx++)
                {
                    generated.SetMountain(padX + dx, padY + dy, false);
                }
            }
            planet.RegisterMachine(new MachineInstance(padX, padY, "rocket_pad", 0, null, null, 3, 3));
            generated.RevealAround(generated.SpawnX, generated.SpawnY, WorldGenerator.InitialSpawnRevealRadius);
        }

        return planet;
    }

    public PlanetRuntime GetPlayerPlanet(PlayerEntity player)
    {
        if (player is not null && Planets.ContainsKey(player.PlanetId))
            return EnsurePlanetLoaded(player.PlanetId);
        return HomePlanet;
    }

    public void ApplyBibUnlock(PlayerEntity player, bool grantTestItems)
    {
        if (!string.Equals(player.Name.Trim(), "BiB", StringComparison.Ordinal))
            return;

        CurrentTier = GameRegistry.MaxTier;
        CurrentStageIndex = Registry.Milestones.Count;
        GoalCompleted = true;
        foreach (var ms in Registry.Milestones)
        {
            UnlockedIds.Add(ms.Id);
            foreach (string u in ms.Unlocks)
                UnlockedIds.Add(u);
        }
        UnlockedIds.Add("final_goal");
        UnlockedIds.Add("rocket_pad");
        ResetGoalProgressForCurrentStage();

        if (grantTestItems)
        {
            var testKit = new (string Id, int Qty)[]
            {
                ("iron_plate", 500), ("iron_rod", 300), ("copper_wire", 500), ("concrete", 500),
                ("cable", 200), ("steel_ingot", 200), ("reinforced_plate", 200), ("rotor", 200),
                ("stator", 200), ("modular_frame", 200), ("circuit_board", 200),
                ("heavy_modular_frame", 200), ("computer", 200), ("motor", 200),
                ("orbital_core", 100), ("sulfur_ore", 100), ("gunpowder", 100), ("tnt", 50)
            };
            foreach (var (id, qty) in testKit)
            {
                if (player.GetInventoryCount(id) < qty)
                    player.AddInventory(id, qty - player.GetInventoryCount(id));
            }
        }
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
            var existingPlanet = GetPlayerPlanet(existing);
            existingPlanet.World!.RevealAround((int)Math.Floor(existing.X), (int)Math.Floor(existing.Y), SimulationEngine.VisionRadius);
            ApplyBibUnlock(existing, grantTestItems: false);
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
        bool isFreshJoin = matchedSaved is null;
        if (matchedSaved is not null)
        {
            ConsumeSavedPlayerState(matchedSaved);
            string resolvedName = string.IsNullOrWhiteSpace(name) ? matchedSaved.Name : name;
            string resolvedPlanetId = Planets.ContainsKey(matchedSaved.PlanetId) ? matchedSaved.PlanetId : "home";
            var targetPlanet = EnsurePlanetLoaded(resolvedPlanetId);
            double px = Math.Clamp(matchedSaved.X, 0.5, targetPlanet.World!.Width - 0.5);
            double py = Math.Clamp(matchedSaved.Y, 0.5, targetPlanet.World!.Height - 0.5);
            player = new PlayerEntity(
                seat,
                playerId,
                resolvedName,
                px,
                py,
                connected,
                inventory: matchedSaved.Inventory,
                scannerOreId: matchedSaved.ScannerOreId,
                planetId: resolvedPlanetId);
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
                inventory: Registry.StarterInventory,
                planetId: "home");
        }

        ApplyBibUnlock(player, grantTestItems: isFreshJoin);
        Players[playerId] = player;
        var pRuntime = GetPlayerPlanet(player);
        pRuntime.World!.RevealAround((int)Math.Floor(player.X), (int)Math.Floor(player.Y), SimulationEngine.VisionRadius);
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
            removed.ScannerOreId,
            removed.PlanetId);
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
