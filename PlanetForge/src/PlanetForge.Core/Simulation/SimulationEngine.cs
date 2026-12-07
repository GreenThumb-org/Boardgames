using PlanetForge.Core.Content;

namespace PlanetForge.Core.Simulation;

public sealed record ActionOutcome(
    bool Ok,
    string Kind,
    string? ErrorCode = null,
    string? Message = null,
    bool StateChanged = false)
{
    public static ActionOutcome Success(string kind, bool stateChanged = true) =>
        new(true, kind, null, null, stateChanged);

    public static ActionOutcome Fail(string kind, string errorCode, string message) =>
        new(false, kind, errorCode, message, false);
}

public static class SimulationEngine
{
    public const int VisionRadius = 5;
    public const double MaxMoveStep = 1.5;
    public const double MaxMineReach = 2.8;
    public const int MaxMachineBufferPerOutput = 10;
    public const int MaxProcessorInputPerItem = 10;

    public const string ErrorInvalidAction = "INVALID_ACTION";
    public const string ErrorDrillTierTooLow = "DRILL_TIER_TOO_LOW";
    public const string ErrorMachineTierTooLow = "MACHINE_TIER_TOO_LOW";
    public const string ErrorCooldownActive = "COOLDOWN_ACTIVE";

    public static (int Dx, int Dy) GetDirectionDelta(int dir)
    {
        return (((dir % 4) + 4) % 4) switch
        {
            0 => (0, -1), // North
            1 => (1, 0),  // East
            2 => (0, 1),  // South
            _ => (-1, 0), // West
        };
    }

    public static ActionOutcome MovePlayer(GameState state, string playerId, double dx, double dy)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("move", ErrorInvalidAction, "Player not found.");

        if (!double.IsFinite(dx) || !double.IsFinite(dy))
            return ActionOutcome.Fail("move", ErrorInvalidAction, "Movement delta must be finite.");

        double stepX = dx;
        double stepY = dy;
        double mag = Math.Sqrt(stepX * stepX + stepY * stepY);
        if (mag > MaxMoveStep)
        {
            double scale = MaxMoveStep / mag;
            stepX *= scale;
            stepY *= scale;
        }

        int tileX = Math.Clamp((int)Math.Floor(player.X), 0, state.World.Width - 1);
        int tileY = Math.Clamp((int)Math.Floor(player.Y), 0, state.World.Height - 1);
        byte biomeIdx = state.World.GetBiomeIndex(tileX, tileY);
        double speedMul = state.Registry.GetBiomeByIndex(biomeIdx).MoveSpeedMul;

        double newX = Math.Clamp(player.X + stepX * speedMul, 0.5, state.World.Width - 0.5);
        double newY = Math.Clamp(player.Y + stepY * speedMul, 0.5, state.World.Height - 0.5);

        bool moved = Math.Abs(newX - player.X) > 1e-12 || Math.Abs(newY - player.Y) > 1e-12;
        player.X = newX;
        player.Y = newY;

        bool revealed = state.World.RevealAround((int)Math.Floor(newX), (int)Math.Floor(newY), VisionRadius);

        if (moved || revealed)
        {
            state.Revision++;
            return ActionOutcome.Success("move", stateChanged: true);
        }

        return ActionOutcome.Success("move", stateChanged: false);
    }

    public static ActionOutcome Mine(GameState state, string playerId, int x, int y, long nowMs)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "Player not found.");

        var mine = state.World.GetMineAt(x, y);
        if (mine is null)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "No ore mine at target tile.");

        if (mine.RemainingOre <= 0)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "Ore mine is depleted.");

        double distX = player.X - (x + 0.5);
        double distY = player.Y - (y + 0.5);
        if (distX * distX + distY * distY > MaxMineReach * MaxMineReach + 1e-9)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "Too far from ore mine.");

        var ore = state.Registry.GetOre(mine.OreId);
        var drillDef = state.Registry.GetDrillTier(state.DrillTier);

        if (drillDef.MaxOreTier < ore.RequiredDrillTier)
            return ActionOutcome.Fail("mine", ErrorDrillTierTooLow, $"Requires drill tier {ore.RequiredDrillTier} to mine {ore.Name}.");

        if (player.LastMineMs != long.MinValue && nowMs - player.LastMineMs < drillDef.CooldownMs)
            return ActionOutcome.Fail("mine", ErrorCooldownActive, "Drill is on cooldown.");

        int extracted = mine.Extract(drillDef.ExtractYield);
        if (extracted <= 0)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "Ore mine is depleted.");

        player.LastMineMs = nowMs;
        state.AddInventory(mine.OreId, extracted);
        state.Revision++;
        return ActionOutcome.Success("mine");
    }

    public static ActionOutcome PlaceMachine(
        GameState state,
        string playerId,
        string machineId,
        int x,
        int y,
        int dir,
        string? recipeId = null)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Player not found.");

        if (string.IsNullOrWhiteSpace(machineId) || !state.Registry.TryGetMachine(machineId, out var machineDef))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, $"Unknown machine '{machineId}'.");

        if (!state.World.InBounds(x, y))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Target coordinates are out of bounds.");

        if (x == state.World.HubX && y == state.World.HubY)
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Cannot place a machine on the Hub tile.");

        if (state.Machines.ContainsKey((x, y)))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "A machine is already placed at this tile.");

        var mine = state.World.GetMineAt(x, y);
        if (machineDef.Category == MachineCategory.Extractor)
        {
            if (mine is null)
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Extractor must be placed on an ore mine.");
        }
        else
        {
            if (mine is not null)
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Cannot place a non-extractor machine on an ore mine.");
        }

        if (state.MachineTier < machineDef.RequiredMachineTier)
            return ActionOutcome.Fail("place_machine", ErrorMachineTierTooLow, $"Requires machine tier {machineDef.RequiredMachineTier}.");

        string? normalizedRecipeId = string.IsNullOrWhiteSpace(recipeId) ? null : recipeId;
        if (normalizedRecipeId is not null)
        {
            if (machineDef.Category != MachineCategory.Processor)
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Only processor machines accept recipes.");

            if (!state.Registry.TryGetRecipe(normalizedRecipeId, out var recipe))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, $"Unknown recipe '{normalizedRecipeId}'.");

            if (!string.Equals(recipe.MachineId, machineId, StringComparison.Ordinal))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, $"Recipe '{normalizedRecipeId}' is not valid for '{machineId}'.");

            if (state.MachineTier < recipe.RequiredMachineTier)
                return ActionOutcome.Fail("place_machine", ErrorMachineTierTooLow, $"Recipe '{normalizedRecipeId}' requires machine tier {recipe.RequiredMachineTier}.");
        }

        if (!state.HasItems(machineDef.BuildCost))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Insufficient resources in shared inventory.");

        state.TryConsumeItems(machineDef.BuildCost);

        string? stalledReason = null;
        if (machineDef.Category == MachineCategory.Extractor && mine is not null)
        {
            var ore = state.Registry.GetOre(mine.OreId);
            var tierDef = state.Registry.GetMachineTier(state.MachineTier);
            if (tierDef.MaxExtractorOreTier < ore.RequiredDrillTier)
                stalledReason = ErrorMachineTierTooLow;
        }

        int normalizedDir = ((dir % 4) + 4) % 4;
        var instance = new MachineInstance(x, y, machineId, normalizedDir, normalizedRecipeId, stalledReason);
        state.Machines[(x, y)] = instance;
        state.Revision++;
        return ActionOutcome.Success("place_machine");
    }

    public static ActionOutcome RemoveMachine(GameState state, string playerId, int x, int y)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("remove_machine", ErrorInvalidAction, "Player not found.");

        if (!state.Machines.Remove((x, y), out var machine))
            return ActionOutcome.Fail("remove_machine", ErrorInvalidAction, "No machine at target tile.");

        if (state.Registry.TryGetMachine(machine.MachineId, out var machineDef))
        {
            foreach (var (itemId, amount) in machineDef.BuildCost)
                state.AddInventory(itemId, amount);
        }

        foreach (var (itemId, amount) in machine.InputBuffer)
            state.AddInventory(itemId, amount);

        foreach (var (itemId, amount) in machine.OutputBuffer)
            state.AddInventory(itemId, amount);

        if (machine.ActiveCraftRemainingMs > 0)
        {
            foreach (var (itemId, amount) in machine.ActiveCraftConsumedInputs)
                state.AddInventory(itemId, amount);
        }

        state.Revision++;
        return ActionOutcome.Success("remove_machine");
    }

    public static ActionOutcome SetRecipe(GameState state, string playerId, int x, int y, string recipeId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, "Player not found.");

        if (!state.Machines.TryGetValue((x, y), out var machine))
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, "No machine at target tile.");

        var machineDef = state.Registry.GetMachine(machine.MachineId);
        if (machineDef.Category != MachineCategory.Processor)
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, "Target machine does not use recipes.");

        if (string.IsNullOrWhiteSpace(recipeId) || !state.Registry.TryGetRecipe(recipeId, out var recipe))
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, $"Unknown recipe '{recipeId}'.");

        if (!string.Equals(recipe.MachineId, machine.MachineId, StringComparison.Ordinal))
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, $"Recipe '{recipeId}' cannot be used in '{machine.MachineId}'.");

        if (state.MachineTier < recipe.RequiredMachineTier)
            return ActionOutcome.Fail("set_recipe", ErrorMachineTierTooLow, $"Recipe '{recipeId}' requires machine tier {recipe.RequiredMachineTier}.");

        if (string.Equals(machine.RecipeId, recipeId, StringComparison.Ordinal))
            return ActionOutcome.Success("set_recipe", stateChanged: false);

        if (machine.ActiveCraftRemainingMs > 0)
        {
            foreach (var (itemId, amount) in machine.ActiveCraftConsumedInputs)
                state.AddInventory(itemId, amount);
        }

        foreach (var (itemId, amount) in machine.InputBuffer)
            state.AddInventory(itemId, amount);

        machine.ActiveCraftRemainingMs = 0;
        machine.ActiveCraftRecipeId = null;
        machine.ActiveCraftConsumedInputs.Clear();
        machine.InputBuffer.Clear();
        machine.ProgressMs = 0;
        machine.StalledReason = null;
        machine.RecipeId = recipeId;

        state.Revision++;
        return ActionOutcome.Success("set_recipe");
    }

    public static ActionOutcome DepositMachine(
        GameState state,
        string playerId,
        int x,
        int y,
        string itemId,
        int amount)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Player not found.");

        if (amount <= 0)
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Deposit amount must be positive.");

        if (string.IsNullOrWhiteSpace(itemId) || !state.Registry.TryGetItem(itemId, out _))
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, $"Unknown item '{itemId}'.");

        if (!state.Machines.TryGetValue((x, y), out var machine))
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "No machine at target tile.");

        var machineDef = state.Registry.GetMachine(machine.MachineId);
        if (machineDef.Category != MachineCategory.Processor)
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Items can only be deposited into processor machines.");

        int available = state.GetInventoryCount(itemId);
        if (available <= 0)
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, $"No '{itemId}' available in shared inventory.");

        int moved = Math.Min(amount, available);
        state.ConsumeInventory(itemId, moved);
        machine.AddInput(itemId, moved);
        state.Revision++;
        return ActionOutcome.Success("deposit_machine");
    }

    public static ActionOutcome CollectMachine(
        GameState state,
        string playerId,
        int x,
        int y,
        string? itemId = null,
        int? amount = null)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Player not found.");

        if (amount.HasValue && amount.Value <= 0)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Collect amount must be positive.");

        if (!state.Machines.TryGetValue((x, y), out var machine))
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "No machine at target tile.");

        if (!string.IsNullOrWhiteSpace(itemId))
        {
            int available = machine.GetOutputCount(itemId);
            if (available <= 0)
                return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, $"No '{itemId}' in machine output buffer.");

            int collected = amount.HasValue ? Math.Min(amount.Value, available) : available;
            machine.RemoveOutput(itemId, collected);
            state.AddInventory(itemId, collected);
            state.Revision++;
            return ActionOutcome.Success("collect_machine");
        }

        if (machine.OutputBuffer.Count == 0)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Machine output buffer is empty.");

        int remainingQuota = amount ?? int.MaxValue;
        var keys = machine.OutputBuffer.Keys.OrderBy(k => k, StringComparer.Ordinal).ToArray();
        bool anyCollected = false;

        foreach (string key in keys)
        {
            if (remainingQuota <= 0) break;
            int available = machine.GetOutputCount(key);
            if (available <= 0) continue;

            int collected = Math.Min(available, remainingQuota);
            machine.RemoveOutput(key, collected);
            state.AddInventory(key, collected);
            remainingQuota -= collected;
            anyCollected = true;
        }

        if (!anyCollected)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Machine output buffer is empty.");

        state.Revision++;
        return ActionOutcome.Success("collect_machine");
    }

    public static ActionOutcome UpgradeDrill(GameState state, string playerId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("upgrade_drill", ErrorInvalidAction, "Player not found.");

        if (state.DrillTier >= state.Registry.MaxDrillTier)
            return ActionOutcome.Fail("upgrade_drill", ErrorInvalidAction, "Drill is already at maximum tier.");

        var nextTier = state.Registry.DrillTiers.FirstOrDefault(t => t.Tier > state.DrillTier);
        if (nextTier is null)
            return ActionOutcome.Fail("upgrade_drill", ErrorInvalidAction, "Drill is already at maximum tier.");

        if (!state.HasItems(nextTier.Cost))
            return ActionOutcome.Fail("upgrade_drill", ErrorInvalidAction, "Insufficient resources for drill upgrade.");

        state.TryConsumeItems(nextTier.Cost);
        state.DrillTier = nextTier.Tier;
        state.Revision++;
        return ActionOutcome.Success("upgrade_drill");
    }

    public static ActionOutcome UpgradeMachineTier(GameState state, string playerId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("upgrade_machine_tier", ErrorInvalidAction, "Player not found.");

        if (state.MachineTier >= state.Registry.MaxMachineTier)
            return ActionOutcome.Fail("upgrade_machine_tier", ErrorInvalidAction, "Machine tier is already at maximum.");

        var nextTier = state.Registry.MachineTiers.FirstOrDefault(t => t.Tier > state.MachineTier);
        if (nextTier is null)
            return ActionOutcome.Fail("upgrade_machine_tier", ErrorInvalidAction, "Machine tier is already at maximum.");

        if (!state.HasItems(nextTier.Cost))
            return ActionOutcome.Fail("upgrade_machine_tier", ErrorInvalidAction, "Insufficient resources for machine tier upgrade.");

        state.TryConsumeItems(nextTier.Cost);
        state.MachineTier = nextTier.Tier;

        foreach (var machine in state.Machines.Values)
        {
            if (state.Registry.TryGetMachine(machine.MachineId, out var mDef) &&
                mDef.Category == MachineCategory.Extractor &&
                string.Equals(machine.StalledReason, ErrorMachineTierTooLow, StringComparison.Ordinal))
            {
                var mine = state.World.GetMineAt(machine.X, machine.Y);
                if (mine is not null)
                {
                    var ore = state.Registry.GetOre(mine.OreId);
                    if (nextTier.MaxExtractorOreTier >= ore.RequiredDrillTier)
                        machine.StalledReason = null;
                }
            }
        }

        state.Revision++;
        return ActionOutcome.Success("upgrade_machine_tier");
    }

    public static ActionOutcome DeliverGoal(GameState state, string playerId, string itemId, int amount)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out _))
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, "Player not found.");

        if (amount <= 0)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, "Delivery amount must be positive.");

        if (string.IsNullOrWhiteSpace(itemId) || !state.Registry.Goal.Required.TryGetValue(itemId, out int required))
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, $"Item '{itemId}' is not part of the Hub goal.");

        int current = state.GoalProgress.GetValueOrDefault(itemId);
        if (current >= required)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, $"Goal requirement for '{itemId}' is already satisfied.");

        int available = state.GetInventoryCount(itemId);
        if (available <= 0)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, $"No '{itemId}' available in shared inventory.");

        int delivered = Math.Min(amount, Math.Min(available, required - current));
        state.ConsumeInventory(itemId, delivered);
        state.GoalProgress[itemId] = current + delivered;

        bool allComplete = true;
        foreach (var (reqItem, reqAmount) in state.Registry.Goal.Required)
        {
            if (state.GoalProgress.GetValueOrDefault(reqItem) < reqAmount)
            {
                allComplete = false;
                break;
            }
        }

        if (allComplete)
            state.GoalCompleted = true;

        state.Revision++;
        return ActionOutcome.Success("deliver_goal");
    }

    public static bool Tick(GameState state, double dtMs)
    {
        ArgumentNullException.ThrowIfNull(state);
        if (dtMs <= 0 || !double.IsFinite(dtMs))
            return false;

        state.TickCount++;

        var machineTierDef = state.Registry.GetMachineTier(state.MachineTier);
        double speedMul = machineTierDef.SpeedMultiplier;
        bool stateChanged = false;

        var orderedMachines = state.Machines.Values
            .OrderBy(m => m.Y)
            .ThenBy(m => m.X)
            .ToList();

        // Step 1: Extractors
        foreach (var machine in orderedMachines)
        {
            var machineDef = state.Registry.GetMachine(machine.MachineId);
            if (machineDef.Category != MachineCategory.Extractor)
                continue;

            var mine = state.World.GetMineAt(machine.X, machine.Y);
            if (mine is null || mine.RemainingOre <= 0)
            {
                if (!string.Equals(machine.StalledReason, "DEPLETED", StringComparison.Ordinal))
                {
                    machine.StalledReason = "DEPLETED";
                    stateChanged = true;
                }
                machine.ProgressMs = 0;
                continue;
            }

            var oreDef = state.Registry.GetOre(mine.OreId);
            if (machineTierDef.MaxExtractorOreTier < oreDef.RequiredDrillTier)
            {
                if (!string.Equals(machine.StalledReason, ErrorMachineTierTooLow, StringComparison.Ordinal))
                {
                    machine.StalledReason = ErrorMachineTierTooLow;
                    stateChanged = true;
                }
                continue;
            }

            if (machine.GetTotalOutputCount() >= MaxMachineBufferPerOutput)
            {
                if (!string.Equals(machine.StalledReason, "OUTPUT_FULL", StringComparison.Ordinal))
                {
                    machine.StalledReason = "OUTPUT_FULL";
                    stateChanged = true;
                }
                continue;
            }

            if (machine.StalledReason is not null)
            {
                machine.StalledReason = null;
                stateChanged = true;
            }

            machine.ProgressMs += dtMs * speedMul;
            stateChanged = true;

            while (machine.ProgressMs >= machineDef.BaseCycleMs &&
                   mine.RemainingOre > 0 &&
                   machine.GetTotalOutputCount() < MaxMachineBufferPerOutput)
            {
                machine.ProgressMs -= machineDef.BaseCycleMs;
                int extracted = mine.Extract(1);
                if (extracted > 0)
                    machine.AddOutput(mine.OreId, extracted);
            }

            if (mine.RemainingOre <= 0 || machine.GetTotalOutputCount() >= MaxMachineBufferPerOutput)
                machine.ProgressMs = 0;
        }

        // Step 2: Processors
        foreach (var machine in orderedMachines)
        {
            var machineDef = state.Registry.GetMachine(machine.MachineId);
            if (machineDef.Category != MachineCategory.Processor)
                continue;

            if (string.IsNullOrEmpty(machine.RecipeId) ||
                !state.Registry.TryGetRecipe(machine.RecipeId, out var recipe) ||
                !string.Equals(recipe.MachineId, machine.MachineId, StringComparison.Ordinal))
            {
                continue;
            }

            if (state.MachineTier < recipe.RequiredMachineTier)
            {
                if (!string.Equals(machine.StalledReason, ErrorMachineTierTooLow, StringComparison.Ordinal))
                {
                    machine.StalledReason = ErrorMachineTierTooLow;
                    stateChanged = true;
                }
                continue;
            }

            if (machine.ActiveCraftRemainingMs > 0)
            {
                if (machine.StalledReason is not null)
                {
                    machine.StalledReason = null;
                    stateChanged = true;
                }

                machine.ActiveCraftRemainingMs -= dtMs * speedMul;
                stateChanged = true;

                if (machine.ActiveCraftRemainingMs <= 0)
                {
                    machine.ActiveCraftRemainingMs = 0;
                    machine.ActiveCraftRecipeId = null;
                    machine.ActiveCraftConsumedInputs.Clear();
                    machine.ProgressMs = 0;

                    foreach (var (outItemId, outAmount) in recipe.Outputs)
                        machine.AddOutput(outItemId, outAmount);
                }
                else
                {
                    machine.ProgressMs = Math.Max(0, recipe.DurationMs - machine.ActiveCraftRemainingMs);
                }
            }

            if (machine.ActiveCraftRemainingMs <= 0)
            {
                if (machine.GetTotalOutputCount() < MaxMachineBufferPerOutput &&
                    machine.HasAllInputs(recipe.Inputs))
                {
                    machine.ActiveCraftConsumedInputs.Clear();
                    foreach (var (inItemId, inAmount) in recipe.Inputs)
                    {
                        if (inAmount > 0)
                        {
                            machine.RemoveInput(inItemId, inAmount);
                            machine.ActiveCraftConsumedInputs[inItemId] = inAmount;
                        }
                    }

                    machine.ActiveCraftRecipeId = recipe.Id;
                    machine.ActiveCraftRemainingMs = recipe.DurationMs;
                    machine.ProgressMs = 0;
                    machine.StalledReason = null;
                    stateChanged = true;
                }
                else if (machine.GetTotalOutputCount() >= MaxMachineBufferPerOutput)
                {
                    if (!string.Equals(machine.StalledReason, "OUTPUT_FULL", StringComparison.Ordinal))
                    {
                        machine.StalledReason = "OUTPUT_FULL";
                        stateChanged = true;
                    }
                }
                else if (machine.StalledReason is not null)
                {
                    machine.StalledReason = null;
                    stateChanged = true;
                }
            }
        }

        // Step 3: Two-Phase Output Push & Conveyor Advance
        var movedConveyors = new HashSet<(int X, int Y)>();

        // Phase 3a: Output Push (Extractors & Processors)
        foreach (var machine in orderedMachines)
        {
            var machineDef = state.Registry.GetMachine(machine.MachineId);
            if (machineDef.Category == MachineCategory.Transport)
                continue;

            if (machine.OutputBuffer.Count == 0)
                continue;

            var (dx, dy) = GetDirectionDelta(machine.Dir);
            int fx = machine.X + dx;
            int fy = machine.Y + dy;
            if (!state.World.InBounds(fx, fy))
                continue;

            var candidateItems = machine.OutputBuffer
                .Where(kv => kv.Value > 0)
                .Select(kv => kv.Key)
                .OrderBy(k => k, StringComparer.Ordinal)
                .ToArray();

            foreach (string itemId in candidateItems)
            {
                if (TryPushItemToTile(state, fx, fy, itemId, movedConveyors))
                {
                    machine.RemoveOutput(itemId, 1);
                    stateChanged = true;
                    break;
                }
            }
        }

        // Phase 3b: Conveyors
        foreach (var machine in orderedMachines)
        {
            var machineDef = state.Registry.GetMachine(machine.MachineId);
            if (machineDef.Category != MachineCategory.Transport)
                continue;

            if (movedConveyors.Contains((machine.X, machine.Y)))
                continue;

            if (machine.GetTotalOutputCount() == 0)
            {
                if (machine.ProgressMs != 0)
                {
                    machine.ProgressMs = 0;
                    stateChanged = true;
                }
                continue;
            }

            machine.ProgressMs += dtMs * speedMul;
            stateChanged = true;

            if (machine.ProgressMs >= machineDef.BaseCycleMs)
            {
                var (dx, dy) = GetDirectionDelta(machine.Dir);
                int fx = machine.X + dx;
                int fy = machine.Y + dy;

                string? itemId = machine.OutputBuffer
                    .Where(kv => kv.Value > 0)
                    .Select(kv => kv.Key)
                    .OrderBy(k => k, StringComparer.Ordinal)
                    .FirstOrDefault();

                if (itemId is not null &&
                    state.World.InBounds(fx, fy) &&
                    TryPushItemToTile(state, fx, fy, itemId, movedConveyors))
                {
                    machine.RemoveOutput(itemId, 1);
                    machine.ProgressMs = 0;
                }
                else
                {
                    machine.ProgressMs = machineDef.BaseCycleMs;
                }
            }
        }

        if (stateChanged)
            state.Revision++;

        return stateChanged;
    }

    private static bool TryPushItemToTile(
        GameState state,
        int fx,
        int fy,
        string itemId,
        HashSet<(int X, int Y)> movedConveyors)
    {
        if (fx == state.World.HubX && fy == state.World.HubY)
        {
            state.AddInventory(itemId, 1);
            return true;
        }

        if (!state.Machines.TryGetValue((fx, fy), out var target))
            return false;

        var targetDef = state.Registry.GetMachine(target.MachineId);

        if (targetDef.Category == MachineCategory.Transport)
        {
            if (target.GetTotalOutputCount() == 0)
            {
                target.AddOutput(itemId, 1);
                target.ProgressMs = 0;
                movedConveyors.Add((fx, fy));
                return true;
            }
            return false;
        }

        if (targetDef.Category == MachineCategory.Processor)
        {
            if (!string.IsNullOrEmpty(target.RecipeId) &&
                state.Registry.TryGetRecipe(target.RecipeId, out var recipe) &&
                string.Equals(recipe.MachineId, target.MachineId, StringComparison.Ordinal) &&
                recipe.Inputs.ContainsKey(itemId) &&
                target.GetInputCount(itemId) < MaxProcessorInputPerItem)
            {
                target.AddInput(itemId, 1);
                return true;
            }
            return false;
        }

        return false;
    }
}
