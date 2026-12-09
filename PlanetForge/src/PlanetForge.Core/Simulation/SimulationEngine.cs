using PlanetForge.Core.Content;
using PlanetForge.Core.World;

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

public sealed record ScanResult(
    bool Found,
    string OreId,
    int TargetX,
    int TargetY,
    MinePurity? Purity,
    double PurityMul,
    double Dx,
    double Dy,
    double Distance,
    double AngleRad,
    double BearingDeg,
    string Cardinal);

public static class SimulationEngine
{
    public const int VisionRadius = 7;
    public const double MaxMoveStep = 1.35;
    public const double MaxMineReach = 3.2;
    public const double WorkbenchRange = 4.5;
    public const double HubInteractRange = WorkbenchRange;
    public const double RocketInteractRange = 5.5;
    public const int HandMineCooldownMs = 350;
    public const int MaxMachineBufferPerOutput = 10;
    public const int MaxProcessorInputPerItem = 10;
    public const int MaxHubBuffer = 200;

    public const string ErrorInvalidAction = "INVALID_ACTION";
    public const string ErrorDrillTierTooLow = "DRILL_TIER_TOO_LOW";
    public const string ErrorMachineTierTooLow = "MACHINE_TIER_TOO_LOW";
    public const string ErrorCooldownActive = "COOLDOWN_ACTIVE";
    public const string ErrorWorkbenchOutOfRange = "WORKBENCH_OUT_OF_RANGE";
    public const string ErrorStorageFull = "STORAGE_FULL";
    public const string ErrorHubAlreadyPlaced = "HUB_ALREADY_PLACED";
    public const string ErrorHubNotPlaced = "HUB_NOT_PLACED";
    public const string ErrorHubOutOfRange = "HUB_OUT_OF_RANGE";
    public const string ErrorMountainBlocked = "MOUNTAIN_BLOCKED";
    public const string ErrorNoTntPlaced = "NO_TNT_PLACED";
    public const string ErrorRocketNotInRange = "ROCKET_NOT_IN_RANGE";
    public const string ErrorInvalidPlanet = "INVALID_PLANET";

    private static readonly string[] Cardinals = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];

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

    public static bool IsPlayerNearWorkbench(GameState state, PlayerEntity player)
    {
        var planet = state.GetPlayerPlanet(player);
        double maxDistSq = WorkbenchRange * WorkbenchRange + 1e-9;
        foreach (var machine in planet.Machines.Values)
        {
            if (state.Registry.TryGetMachine(machine.MachineId, out var def) &&
                (def.Category == MachineCategory.Workbench || def.Category == MachineCategory.Hub))
            {
                double cx = machine.X + machine.W * 0.5;
                double cy = machine.Y + machine.H * 0.5;
                double dx = player.X - cx;
                double dy = player.Y - cy;
                if (dx * dx + dy * dy <= maxDistSq)
                    return true;
            }
        }
        return false;
    }

    public static bool IsPlayerNearHub(GameState state, PlayerEntity player)
    {
        var planet = state.GetPlayerPlanet(player);
        var world = planet.World;
        if (world is null || !planet.HubPlaced || !world.HubX.HasValue || !world.HubY.HasValue)
            return false;

        double maxDistSq = HubInteractRange * HubInteractRange + 1e-9;
        double cx = world.HubX.Value + 0.5;
        double cy = world.HubY.Value + 0.5;
        double dx = player.X - cx;
        double dy = player.Y - cy;
        return dx * dx + dy * dy <= maxDistSq;
    }

    public static bool IsPlayerNearRocketPad(GameState state, PlayerEntity player)
    {
        var planet = state.GetPlayerPlanet(player);
        double maxDistSq = RocketInteractRange * RocketInteractRange + 1e-9;
        foreach (var machine in planet.Machines.Values)
        {
            if (string.Equals(machine.MachineId, "rocket_pad", StringComparison.Ordinal))
            {
                double cx = machine.X + machine.W * 0.5;
                double cy = machine.Y + machine.H * 0.5;
                double dx = player.X - cx;
                double dy = player.Y - cy;
                if (dx * dx + dy * dy <= maxDistSq)
                    return true;
            }
        }
        return false;
    }

    public static ScanResult ScanNearestResource(GameState state, double playerX, double playerY, string? oreId, string? planetId = null)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (string.IsNullOrWhiteSpace(oreId) || !state.Registry.TryGetOre(oreId, out _))
        {
            return new ScanResult(false, oreId ?? string.Empty, 0, 0, null, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, "N");
        }

        var world = (!string.IsNullOrWhiteSpace(planetId) && state.Planets.ContainsKey(planetId))
            ? state.EnsurePlanetLoaded(planetId).World!
            : state.World;

        OreMine? best = null;
        double bestDistSq = double.PositiveInfinity;

        foreach (var mine in world.Mines)
        {
            if (!string.Equals(mine.OreId, oreId, StringComparison.Ordinal))
                continue;

            double dxMine = (mine.X + 0.5) - playerX;
            double dyMine = (mine.Y + 0.5) - playerY;
            double distSq = dxMine * dxMine + dyMine * dyMine;

            if (best is null ||
                distSq < bestDistSq - 1e-12 ||
                (Math.Abs(distSq - bestDistSq) <= 1e-12 &&
                 (mine.Y < best.Y || (mine.Y == best.Y && mine.X < best.X))))
            {
                best = mine;
                bestDistSq = distSq;
            }
        }

        if (best is null)
        {
            return new ScanResult(false, oreId, 0, 0, null, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, "N");
        }

        double dx = (best.X + 0.5) - playerX;
        double dy = (best.Y + 0.5) - playerY;
        double distance = Math.Sqrt(dx * dx + dy * dy);

        double angleRad;
        double bearingDeg;
        string cardinal;
        if (dx == 0.0 && dy == 0.0)
        {
            angleRad = 0.0;
            bearingDeg = 0.0;
            cardinal = "N";
        }
        else
        {
            angleRad = Math.Atan2(dy, dx);
            bearingDeg = ((Math.Atan2(dx, -dy) * 180.0 / Math.PI) + 360.0) % 360.0;
            int sector = (int)Math.Round(bearingDeg / 45.0, MidpointRounding.AwayFromZero) % 8;
            cardinal = Cardinals[sector];
        }

        return new ScanResult(
            true,
            oreId,
            best.X,
            best.Y,
            best.Purity,
            best.PurityMul,
            dx,
            dy,
            distance,
            angleRad,
            bearingDeg,
            cardinal);
    }

    public static ActionOutcome SetScanner(GameState state, string playerId, string? oreId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("set_scanner", ErrorInvalidAction, "Player not found.");

        string? normalized = string.IsNullOrWhiteSpace(oreId) ? null : oreId.Trim();
        if (normalized is not null && !state.Registry.TryGetOre(normalized, out _))
            return ActionOutcome.Fail("set_scanner", ErrorInvalidAction, $"Unknown ore '{normalized}'.");

        if (string.Equals(player.ScannerOreId, normalized, StringComparison.Ordinal))
            return ActionOutcome.Success("set_scanner", stateChanged: false);

        player.ScannerOreId = normalized;
        state.Revision++;
        return ActionOutcome.Success("set_scanner");
    }

    public static ActionOutcome MovePlayer(GameState state, string playerId, double dx, double dy)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("move", ErrorInvalidAction, "Player not found.");

        if (!double.IsFinite(dx) || !double.IsFinite(dy))
            return ActionOutcome.Fail("move", ErrorInvalidAction, "Movement delta must be finite.");

        var planet = state.GetPlayerPlanet(player);
        var world = planet.World!;

        double stepX = dx;
        double stepY = dy;
        double mag = Math.Sqrt(stepX * stepX + stepY * stepY);
        if (mag > MaxMoveStep)
        {
            double scale = MaxMoveStep / mag;
            stepX *= scale;
            stepY *= scale;
        }

        int tileX = Math.Clamp((int)Math.Floor(player.X), 0, world.Width - 1);
        int tileY = Math.Clamp((int)Math.Floor(player.Y), 0, world.Height - 1);
        byte biomeIdx = world.GetBiomeIndex(tileX, tileY);
        double speedMul = state.Registry.GetBiomeByIndex(biomeIdx).MoveSpeedMul;

        double targetX = Math.Clamp(player.X + stepX * speedMul, 0.5, world.Width - 0.5);
        double targetY = Math.Clamp(player.Y + stepY * speedMul, 0.5, world.Height - 0.5);

        double newX = targetX;
        double newY = targetY;
        if (world.IsMountain((int)Math.Floor(targetX), (int)Math.Floor(targetY)))
        {
            if (!world.IsMountain((int)Math.Floor(targetX), (int)Math.Floor(player.Y)))
            {
                newY = player.Y;
            }
            else if (!world.IsMountain((int)Math.Floor(player.X), (int)Math.Floor(targetY)))
            {
                newX = player.X;
            }
            else
            {
                newX = player.X;
                newY = player.Y;
            }
        }

        bool moved = Math.Abs(newX - player.X) > 1e-12 || Math.Abs(newY - player.Y) > 1e-12;
        player.X = newX;
        player.Y = newY;

        bool revealed = world.RevealAround((int)Math.Floor(newX), (int)Math.Floor(newY), VisionRadius);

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

        var planet = state.GetPlayerPlanet(player);
        var mine = planet.World!.GetMineAt(x, y);
        if (mine is null)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "No ore mine at target tile.");

        double distX = player.X - (x + 0.5);
        double distY = player.Y - (y + 0.5);
        if (distX * distX + distY * distY > MaxMineReach * MaxMineReach + 1e-9)
            return ActionOutcome.Fail("mine", ErrorInvalidAction, "Too far from ore mine.");

        var ore = state.Registry.GetOre(mine.OreId);
        if (state.CurrentTier < ore.RequiredDrillTier)
            return ActionOutcome.Fail("mine", ErrorDrillTierTooLow, $"Requires Tier {ore.RequiredDrillTier} to mine {ore.Name}.");

        if (player.LastMineMs != long.MinValue && nowMs - player.LastMineMs < HandMineCooldownMs)
            return ActionOutcome.Fail("mine", ErrorCooldownActive, "Hand drill is on cooldown.");

        int extracted = mine.Extract(1);
        player.LastMineMs = nowMs;
        player.AddInventory(mine.OreId, extracted);
        state.Revision++;
        return ActionOutcome.Success("mine");
    }

    public static ActionOutcome CraftManual(GameState state, string playerId, string recipeId, int amount = 1)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("craft_manual", ErrorInvalidAction, "Player not found.");

        if (amount <= 0)
            return ActionOutcome.Fail("craft_manual", ErrorInvalidAction, "Craft amount must be positive.");

        if (string.IsNullOrWhiteSpace(recipeId) || !state.Registry.TryGetManualRecipe(recipeId, out var recipe))
            return ActionOutcome.Fail("craft_manual", ErrorInvalidAction, $"Unknown manual recipe '{recipeId}'.");

        if (!state.IsManualRecipeUnlocked(recipe))
            return ActionOutcome.Fail("craft_manual", ErrorMachineTierTooLow, $"Recipe '{recipe.Name}' is locked.");

        if (recipe.RequiresWorkbench && !IsPlayerNearWorkbench(state, player))
            return ActionOutcome.Fail("craft_manual", ErrorWorkbenchOutOfRange, "Move within 4.5 tiles of a Workbench or Expedition Hub to craft this recipe.");

        foreach (var (_, inQty) in recipe.Inputs)
        {
            if (inQty > 0 && (long)inQty * amount > int.MaxValue)
                return ActionOutcome.Fail("craft_manual", ErrorInvalidAction, "Craft amount too large.");
        }

        foreach (var (itemId, outQty) in recipe.Outputs)
        {
            if (outQty <= 0) continue;
            long totalOut = (long)outQty * amount;
            if (totalOut > int.MaxValue || (long)player.GetInventoryCount(itemId) + totalOut > int.MaxValue)
                return ActionOutcome.Fail("craft_manual", ErrorInvalidAction, "Craft amount too large.");
        }

        if (!player.HasItems(recipe.Inputs, amount))
            return ActionOutcome.Fail("craft_manual", ErrorInvalidAction, "Insufficient resources in personal inventory.");

        player.TryConsumeItems(recipe.Inputs, amount);
        foreach (var (itemId, outQty) in recipe.Outputs)
        {
            if (outQty > 0)
                player.AddInventory(itemId, (int)((long)outQty * amount));
        }

        state.Revision++;
        return ActionOutcome.Success("craft_manual");
    }

    public static ActionOutcome PlaceHub(GameState state, string playerId, int x, int y, int dir = 0)
    {
        var outcome = PlaceMachine(state, playerId, "hub", x, y, dir);
        return outcome with { Kind = "place_hub" };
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

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Player not found.");

        if (string.IsNullOrWhiteSpace(machineId) || !state.Registry.TryGetMachine(machineId, out var machineDef))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, $"Unknown machine '{machineId}'.");

        if (!state.IsMachineUnlocked(machineDef))
            return ActionOutcome.Fail("place_machine", ErrorMachineTierTooLow, $"Machine '{machineDef.Name}' is not unlocked yet.");

        var planet = state.GetPlayerPlanet(player);
        var world = planet.World!;

        int w = machineDef.FootprintW;
        int h = machineDef.FootprintH;
        int normalizedDir = ((dir % 4) + 4) % 4;

        if (machineDef.Category == MachineCategory.Hub)
        {
            if (planet.HubPlaced)
                return ActionOutcome.Fail("place_machine", ErrorHubAlreadyPlaced, "Expedition Hub has already been placed.");

            if (!string.IsNullOrWhiteSpace(recipeId))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Only processor machines accept recipes.");

            for (int dy = 0; dy < h; dy++)
            {
                for (int dx = 0; dx < w; dx++)
                {
                    int tx = x + dx;
                    int ty = y + dy;
                    if (!world.InBounds(tx, ty))
                        return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Target footprint is out of bounds.");
                    if (world.IsMountain(tx, ty))
                        return ActionOutcome.Fail("place_machine", ErrorMountainBlocked, "Cannot place the Expedition Hub on a mountain.");
                    if (planet.OccupiedMap.ContainsKey((tx, ty)))
                        return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Target footprint overlaps an existing machine.");
                    if (world.GetMineAt(tx, ty) is not null)
                        return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Cannot place the Expedition Hub on an ore mine.");
                }
            }

            if (!player.HasItems(machineDef.BuildCost))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Insufficient resources in personal inventory.");

            player.TryConsumeItems(machineDef.BuildCost);

            var hubInstance = new MachineInstance(x, y, machineId, normalizedDir, null, null, w, h);
            planet.RegisterMachine(hubInstance);
            planet.HubPlaced = true;
            world.SetHubPosition(x + 1, y + 1);
            world.RevealAround(x + 1, y + 1, WorldGenerator.InitialHubRevealRadius);
            state.Revision++;
            return ActionOutcome.Success("place_machine");
        }

        for (int dy = 0; dy < h; dy++)
        {
            for (int dx = 0; dx < w; dx++)
            {
                int tx = x + dx;
                int ty = y + dy;
                if (!world.InBounds(tx, ty))
                    return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Target footprint is out of bounds.");
                if (world.IsMountain(tx, ty))
                    return ActionOutcome.Fail("place_machine", ErrorMountainBlocked, "Cannot build on a mountain. Use TNT to clear mountains first.");
                if (world.IsHubPad(tx, ty))
                    return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Cannot place a machine on the 3x3 Hub pad.");
            }
        }

        // In-place reorient for same conveyor belt when dragging around corners (only when direction differs)
        if (w == 1 && h == 1 &&
            machineId.StartsWith("conveyor_", StringComparison.Ordinal) &&
            planet.TryGetMachineAtTile(x, y, out var sameBelt) &&
            sameBelt is not null &&
            string.Equals(sameBelt.MachineId, machineId, StringComparison.Ordinal) &&
            sameBelt.Dir != normalizedDir)
        {
            sameBelt.Dir = normalizedDir;
            state.Revision++;
            return ActionOutcome.Success("place_machine");
        }

        // In-place upgrade for 1x1 Transport (belts) or 1x1 Extractor (drills)
        if (w == 1 && h == 1 &&
            (machineDef.Category == MachineCategory.Transport || machineDef.Category == MachineCategory.Extractor) &&
            planet.TryGetMachineAtTile(x, y, out var existing) &&
            existing is not null &&
            state.Registry.TryGetMachine(existing.MachineId, out var existingDef) &&
            existingDef.Category == machineDef.Category &&
            !string.Equals(existing.MachineId, machineId, StringComparison.Ordinal) &&
            existing.MachineId.StartsWith("conveyor_", StringComparison.Ordinal) == machineId.StartsWith("conveyor_", StringComparison.Ordinal))
        {
            if (!player.HasItems(machineDef.BuildCost))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Insufficient resources in personal inventory.");

            player.TryConsumeItems(machineDef.BuildCost);
            foreach (var (itemId, amount) in existingDef.BuildCost)
                player.AddInventory(itemId, amount);

            planet.UnregisterMachine(existing);

            string? upgradeStalled = null;
            if (machineDef.Category == MachineCategory.Extractor)
            {
                var mineAtTile = world.GetMineAt(x, y);
                if (mineAtTile is not null)
                {
                    var ore = state.Registry.GetOre(mineAtTile.OreId);
                    if (machineDef.MaxOreTier < ore.RequiredDrillTier)
                        upgradeStalled = ErrorMachineTierTooLow;
                }
            }

            var upgraded = new MachineInstance(x, y, machineId, normalizedDir, null, upgradeStalled, 1, 1)
            {
                ProgressMs = Math.Min(existing.ProgressMs, machineDef.BaseCycleMs)
            };
            foreach (var (k, v) in existing.OutputBuffer)
                upgraded.OutputBuffer[k] = v;

            planet.RegisterMachine(upgraded);
            state.Revision++;
            return ActionOutcome.Success("place_machine");
        }

        for (int dy = 0; dy < h; dy++)
        {
            for (int dx = 0; dx < w; dx++)
            {
                if (planet.OccupiedMap.ContainsKey((x + dx, y + dy)))
                    return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Target footprint overlaps an existing machine.");
            }
        }

        var mine = world.GetMineAt(x, y);
        if (machineDef.Category == MachineCategory.Extractor)
        {
            if (mine is null)
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Extractor must be placed on an ore mine.");
        }
        else
        {
            for (int dy = 0; dy < h; dy++)
            {
                for (int dx = 0; dx < w; dx++)
                {
                    if (world.GetMineAt(x + dx, y + dy) is not null)
                        return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Cannot place a non-extractor machine on an ore mine.");
                }
            }
        }

        string? normalizedRecipeId = string.IsNullOrWhiteSpace(recipeId) ? null : recipeId;
        if (normalizedRecipeId is not null)
        {
            if (machineDef.Category != MachineCategory.Processor)
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Only processor machines accept recipes.");

            if (!state.Registry.TryGetRecipe(normalizedRecipeId, out var recipe))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, $"Unknown recipe '{normalizedRecipeId}'.");

            if (!string.Equals(recipe.MachineId, machineId, StringComparison.Ordinal))
                return ActionOutcome.Fail("place_machine", ErrorInvalidAction, $"Recipe '{normalizedRecipeId}' is not valid for '{machineId}'.");

            if (!state.IsRecipeUnlocked(recipe))
                return ActionOutcome.Fail("place_machine", ErrorMachineTierTooLow, $"Recipe '{normalizedRecipeId}' is locked.");
        }

        if (!player.HasItems(machineDef.BuildCost))
            return ActionOutcome.Fail("place_machine", ErrorInvalidAction, "Insufficient resources in personal inventory.");

        player.TryConsumeItems(machineDef.BuildCost);

        string? stalledReason = null;
        if (machineDef.Category == MachineCategory.Extractor && mine is not null)
        {
            var ore = state.Registry.GetOre(mine.OreId);
            if (machineDef.MaxOreTier < ore.RequiredDrillTier)
                stalledReason = ErrorMachineTierTooLow;
        }

        var instance = new MachineInstance(x, y, machineId, normalizedDir, normalizedRecipeId, stalledReason, w, h);
        planet.RegisterMachine(instance);
        state.Revision++;
        return ActionOutcome.Success("place_machine");
    }

    public static ActionOutcome RemoveMachine(GameState state, string playerId, int x, int y)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("remove_machine", ErrorInvalidAction, "Player not found.");

        var planet = state.GetPlayerPlanet(player);
        if (!planet.TryGetMachineAtTile(x, y, out var machine) || machine is null)
            return ActionOutcome.Fail("remove_machine", ErrorInvalidAction, "No machine at target tile.");

        if (string.Equals(machine.MachineId, "hub", StringComparison.Ordinal))
            return ActionOutcome.Fail("remove_machine", ErrorInvalidAction, "Cannot dismantle the Expedition Hub.");

        planet.UnregisterMachine(machine);

        if (state.Registry.TryGetMachine(machine.MachineId, out var machineDef))
        {
            foreach (var (itemId, amount) in machineDef.BuildCost)
                player.AddInventory(itemId, amount);
        }

        foreach (var (itemId, amount) in machine.InputBuffer)
            player.AddInventory(itemId, amount);

        foreach (var (itemId, amount) in machine.OutputBuffer)
            player.AddInventory(itemId, amount);

        if (machine.ActiveCraftRemainingMs > 0)
        {
            foreach (var (itemId, amount) in machine.ActiveCraftConsumedInputs)
                player.AddInventory(itemId, amount);
        }

        state.Revision++;
        return ActionOutcome.Success("remove_machine");
    }

    public static ActionOutcome SetRecipe(GameState state, string playerId, int x, int y, string recipeId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, "Player not found.");

        var planet = state.GetPlayerPlanet(player);
        if (!planet.TryGetMachineAtTile(x, y, out var machine) || machine is null)
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, "No machine at target tile.");

        var machineDef = state.Registry.GetMachine(machine.MachineId);
        if (machineDef.Category != MachineCategory.Processor)
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, "Target machine does not use recipes.");

        if (string.IsNullOrWhiteSpace(recipeId) || !state.Registry.TryGetRecipe(recipeId, out var recipe))
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, $"Unknown recipe '{recipeId}'.");

        if (!string.Equals(recipe.MachineId, machine.MachineId, StringComparison.Ordinal))
            return ActionOutcome.Fail("set_recipe", ErrorInvalidAction, $"Recipe '{recipeId}' cannot be used in '{machine.MachineId}'.");

        if (!state.IsRecipeUnlocked(recipe))
            return ActionOutcome.Fail("set_recipe", ErrorMachineTierTooLow, $"Recipe '{recipeId}' is locked.");

        if (string.Equals(machine.RecipeId, recipeId, StringComparison.Ordinal))
            return ActionOutcome.Success("set_recipe", stateChanged: false);

        if (machine.ActiveCraftRemainingMs > 0)
        {
            foreach (var (itemId, amount) in machine.ActiveCraftConsumedInputs)
                player.AddInventory(itemId, amount);
        }

        foreach (var (itemId, amount) in machine.InputBuffer)
            player.AddInventory(itemId, amount);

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

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Player not found.");

        if (amount <= 0)
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Deposit amount must be positive.");

        if (string.IsNullOrWhiteSpace(itemId) || !state.Registry.TryGetItem(itemId, out _))
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, $"Unknown item '{itemId}'.");

        var planet = state.GetPlayerPlanet(player);
        if (!planet.TryGetMachineAtTile(x, y, out var machine) || machine is null)
            return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "No machine at target tile.");

        var machineDef = state.Registry.GetMachine(machine.MachineId);
        if (machineDef.Category == MachineCategory.Processor)
        {
            int available = player.GetInventoryCount(itemId);
            if (available <= 0)
                return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, $"No '{itemId}' available in personal inventory.");

            int moved = Math.Min(amount, available);
            if ((long)machine.GetInputCount(itemId) + moved > int.MaxValue)
                return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Machine input buffer capacity exceeded.");

            player.ConsumeInventory(itemId, moved);
            machine.AddInput(itemId, moved);
            state.Revision++;
            return ActionOutcome.Success("deposit_machine");
        }

        if (machineDef.Category == MachineCategory.Storage)
        {
            long remaining = (long)machineDef.StorageCapacity - machine.GetTotalOutputCount();
            if (remaining <= 0)
                return ActionOutcome.Fail("deposit_machine", ErrorStorageFull, "Storage container is full.");

            int available = player.GetInventoryCount(itemId);
            if (available <= 0)
                return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, $"No '{itemId}' available in personal inventory.");

            int moved = (int)Math.Min(amount, Math.Min((long)available, remaining));
            player.ConsumeInventory(itemId, moved);
            machine.AddOutput(itemId, moved);
            state.Revision++;
            return ActionOutcome.Success("deposit_machine");
        }

        return ActionOutcome.Fail("deposit_machine", ErrorInvalidAction, "Items can only be deposited into processor machines or storage containers.");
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

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Player not found.");

        if (amount.HasValue && amount.Value <= 0)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Collect amount must be positive.");

        var planet = state.GetPlayerPlanet(player);
        if (!planet.TryGetMachineAtTile(x, y, out var machine) || machine is null)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "No machine at target tile.");

        if (!string.IsNullOrWhiteSpace(itemId))
        {
            int available = machine.GetOutputCount(itemId);
            if (available <= 0)
                return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, $"No '{itemId}' in machine output buffer.");

            int collected = amount.HasValue ? Math.Min(amount.Value, available) : available;
            if ((long)player.GetInventoryCount(itemId) + collected > int.MaxValue)
                return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Player inventory capacity exceeded.");

            machine.RemoveOutput(itemId, collected);
            player.AddInventory(itemId, collected);
            state.Revision++;
            return ActionOutcome.Success("collect_machine");
        }

        if (machine.OutputBuffer.Count == 0)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Machine output buffer is empty.");

        int remainingQuota = amount ?? int.MaxValue;
        var keys = machine.OutputBuffer.Keys.OrderBy(k => k, StringComparer.Ordinal).ToArray();

        foreach (string key in keys)
        {
            if (remainingQuota <= 0) break;
            int available = machine.GetOutputCount(key);
            if (available <= 0) continue;

            int planned = Math.Min(available, remainingQuota);
            if ((long)player.GetInventoryCount(key) + planned > int.MaxValue)
                return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Player inventory capacity exceeded.");
            remainingQuota -= planned;
        }

        remainingQuota = amount ?? int.MaxValue;
        bool anyCollected = false;

        foreach (string key in keys)
        {
            if (remainingQuota <= 0) break;
            int available = machine.GetOutputCount(key);
            if (available <= 0) continue;

            int collected = Math.Min(available, remainingQuota);
            machine.RemoveOutput(key, collected);
            player.AddInventory(key, collected);
            remainingQuota -= collected;
            anyCollected = true;
        }

        if (!anyCollected)
            return ActionOutcome.Fail("collect_machine", ErrorInvalidAction, "Machine output buffer is empty.");

        state.Revision++;
        return ActionOutcome.Success("collect_machine");
    }

    public static ActionOutcome DeliverGoal(GameState state, string playerId, string itemId, int amount)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, "Player not found.");

        if (!state.HubPlaced)
            return ActionOutcome.Fail("deliver_goal", ErrorHubNotPlaced, "Place the Expedition Hub on the map before delivering goal materials.");

        if (!IsPlayerNearHub(state, player))
            return ActionOutcome.Fail("deliver_goal", ErrorHubOutOfRange, "Move within 4.5 tiles of the Expedition Hub to deliver goal materials.");

        if (amount <= 0)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, "Delivery amount must be positive.");

        var stageRequired = state.CurrentStageRequired;
        if (string.IsNullOrWhiteSpace(itemId) || !stageRequired.TryGetValue(itemId, out int required))
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, $"Item '{itemId}' is not part of the current stage goal.");

        int current = state.GoalProgress.GetValueOrDefault(itemId);
        if (current >= required)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, $"Goal requirement for '{itemId}' is already satisfied.");

        int available = player.GetInventoryCount(itemId);
        if (available <= 0)
            return ActionOutcome.Fail("deliver_goal", ErrorInvalidAction, $"No '{itemId}' available in personal inventory.");

        int delivered = Math.Min(amount, Math.Min(available, required - current));
        player.ConsumeInventory(itemId, delivered);
        state.GoalProgress[itemId] = current + delivered;

        bool allComplete = true;
        foreach (var (reqItem, reqAmount) in stageRequired)
        {
            if (state.GoalProgress.GetValueOrDefault(reqItem) < reqAmount)
            {
                allComplete = false;
                break;
            }
        }

        if (allComplete)
        {
            if (state.CurrentStageIndex < state.Registry.Milestones.Count)
            {
                var completed = state.Registry.Milestones[state.CurrentStageIndex];
                state.UnlockedIds.Add(completed.Id);
                foreach (string unlockId in completed.Unlocks)
                {
                    state.UnlockedIds.Add(unlockId);
                }

                state.CurrentStageIndex++;
                if (state.CurrentStageIndex < state.Registry.Milestones.Count)
                {
                    int nextTier = state.Registry.Milestones[state.CurrentStageIndex].Tier;
                    state.CurrentTier = Math.Min(GameRegistry.MaxTier, Math.Max(state.CurrentTier, nextTier));
                }
                else
                {
                    state.CurrentTier = GameRegistry.MaxTier;
                }
            }
            else if (state.CurrentStageIndex == state.Registry.Milestones.Count)
            {
                state.GoalCompleted = true;
                state.CurrentStageIndex++;
                state.EndlessWave = 1;
            }
            else
            {
                state.CurrentStageIndex++;
                state.EndlessWave = state.CurrentStageIndex - state.Registry.Milestones.Count;
            }

            state.ResetGoalProgressForCurrentStage();
        }

        state.Revision++;
        return ActionOutcome.Success("deliver_goal");
    }

    public static ActionOutcome PlaceTnt(GameState state, string playerId, int x, int y)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("place_tnt", ErrorInvalidAction, "Player not found.");

        if (player.GetInventoryCount("tnt") < 1)
            return ActionOutcome.Fail("place_tnt", ErrorInvalidAction, "No TNT available in personal inventory.");

        var planet = state.GetPlayerPlanet(player);
        var world = planet.World!;
        if (!world.InBounds(x, y))
            return ActionOutcome.Fail("place_tnt", ErrorInvalidAction, "Target tile is out of bounds.");

        if (world.IsMountain(x, y))
            return ActionOutcome.Fail("place_tnt", ErrorMountainBlocked, "Cannot place TNT directly on a mountain tile.");

        if (planet.OccupiedMap.ContainsKey((x, y)) || world.GetMineAt(x, y) is not null || world.IsHubPad(x, y))
            return ActionOutcome.Fail("place_tnt", ErrorInvalidAction, "Target tile is occupied.");

        if (planet.TntCharges.Any(c => c.X == x && c.Y == y))
            return ActionOutcome.Fail("place_tnt", ErrorInvalidAction, "TNT is already placed on that tile.");

        player.ConsumeInventory("tnt", 1);
        planet.TntCharges.Add(new TntCharge($"tnt_{++state.NextTntSeq}", x, y, player.PlayerId));
        state.Revision++;
        return ActionOutcome.Success("place_tnt");
    }

    public static ActionOutcome DetonateTnt(GameState state, string playerId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("detonate_tnt", ErrorInvalidAction, "Player not found.");

        var planet = state.GetPlayerPlanet(player);
        var world = planet.World!;
        var owned = planet.TntCharges.Where(c => string.Equals(c.OwnerPlayerId, player.PlayerId, StringComparison.Ordinal)).ToList();
        if (owned.Count == 0)
            return ActionOutcome.Fail("detonate_tnt", ErrorNoTntPlaced, "You have no TNT placed on this planet.");

        planet.TntCharges.RemoveAll(c => string.Equals(c.OwnerPlayerId, player.PlayerId, StringComparison.Ordinal));
        foreach (var charge in owned)
        {
            world.ClearMountainBox(charge.X, charge.Y, 2);
            planet.Explosions.Add(new ExplosionEffect(charge.X, charge.Y, state.TickCount));
        }

        state.Revision++;
        return ActionOutcome.Success("detonate_tnt");
    }

    public static ActionOutcome TravelPlanet(GameState state, string playerId, string planetId)
    {
        ArgumentNullException.ThrowIfNull(state);

        if (!state.TryGetPlayer(playerId, out var player) || player is null)
            return ActionOutcome.Fail("travel_planet", ErrorInvalidAction, "Player not found.");

        if (string.IsNullOrWhiteSpace(planetId) || !state.Planets.ContainsKey(planetId.Trim()))
            return ActionOutcome.Fail("travel_planet", ErrorInvalidPlanet, $"Unknown planet '{planetId}'.");

        string targetId = planetId.Trim();
        if (string.Equals(player.PlanetId, targetId, StringComparison.Ordinal))
            return ActionOutcome.Success("travel_planet", stateChanged: false);

        if (!IsPlayerNearRocketPad(state, player))
            return ActionOutcome.Fail("travel_planet", ErrorRocketNotInRange, "Move within 5.5 tiles of a Rocket Launchpad to travel.");

        var targetPlanet = state.EnsurePlanetLoaded(targetId);
        var targetWorld = targetPlanet.World!;

        player.PlanetId = targetId;
        player.X = targetWorld.SpawnX + 0.5;
        player.Y = targetWorld.SpawnY + 0.5;
        targetWorld.RevealAround(targetWorld.SpawnX, targetWorld.SpawnY, VisionRadius);
        state.Revision++;
        return ActionOutcome.Success("travel_planet");
    }

    public static bool Tick(GameState state, double dtMs)
    {
        ArgumentNullException.ThrowIfNull(state);
        if (dtMs <= 0 || !double.IsFinite(dtMs))
            return false;

        state.TickCount++;
        bool stateChanged = false;

        // Only simulate planets that currently have at least one player (or "home" if no players yet)
        var activePlanetIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var p in state.Players.Values)
        {
            if (state.Planets.ContainsKey(p.PlanetId))
                activePlanetIds.Add(p.PlanetId);
        }
        if (activePlanetIds.Count == 0)
            activePlanetIds.Add("home");

        foreach (string planetId in activePlanetIds)
        {
            var planet = state.EnsurePlanetLoaded(planetId);
            if (TickPlanet(state, planet, dtMs))
                stateChanged = true;
        }

        if (stateChanged)
            state.Revision++;

        return stateChanged;
    }

    private static bool TickPlanet(GameState state, PlanetRuntime planet, double dtMs)
    {
        var world = planet.World!;
        bool stateChanged = false;

        if (planet.Explosions.Count > 0)
        {
            int removed = planet.Explosions.RemoveAll(e => state.TickCount - e.Tick > 20);
            if (removed > 0)
                stateChanged = true;
        }

        var orderedMachines = planet.Machines.Values
            .OrderBy(m => m.Y)
            .ThenBy(m => m.X)
            .ToList();

        // Step 1: Extractors (Infinite mines with PurityMul)
        foreach (var machine in orderedMachines)
        {
            var machineDef = state.Registry.GetMachine(machine.MachineId);
            if (machineDef.Category != MachineCategory.Extractor)
                continue;

            var mine = world.GetMineAt(machine.X, machine.Y);
            if (mine is null)
            {
                if (!string.Equals(machine.StalledReason, "NO_MINE", StringComparison.Ordinal))
                {
                    machine.StalledReason = "NO_MINE";
                    stateChanged = true;
                }
                machine.ProgressMs = 0;
                continue;
            }

            var oreDef = state.Registry.GetOre(mine.OreId);
            if (machineDef.MaxOreTier < oreDef.RequiredDrillTier)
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

            machine.ProgressMs += dtMs * mine.PurityMul;
            stateChanged = true;

            while (machine.ProgressMs >= machineDef.BaseCycleMs &&
                   machine.GetTotalOutputCount() < MaxMachineBufferPerOutput)
            {
                machine.ProgressMs -= machineDef.BaseCycleMs;
                int extracted = mine.Extract(1);
                if (extracted > 0)
                    machine.AddOutput(mine.OreId, extracted);
            }

            if (machine.GetTotalOutputCount() >= MaxMachineBufferPerOutput)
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

            if (!state.IsRecipeUnlocked(recipe))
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

                machine.ActiveCraftRemainingMs -= dtMs;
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
                int totalOutput = machine.GetTotalOutputCount();
                int recipeOutputTotal = 0;
                foreach (int outAmt in recipe.Outputs.Values)
                {
                    if (outAmt > 0) recipeOutputTotal += outAmt;
                }
                bool outputHasRoom = totalOutput == 0 || totalOutput + recipeOutputTotal <= MaxMachineBufferPerOutput;

                if (outputHasRoom && machine.HasAllInputs(recipe.Inputs))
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
                else if (!outputHasRoom)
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

        // Step 3: Output Push (Extractors, Processors, Storage) + Downstream-First Conveyor Relaxation
        var movedConveyors = new HashSet<(int X, int Y)>();

        // Phase 3a: Output Push from Extractors, Processors, & Storage along front face (Hub excluded)
        foreach (var machine in orderedMachines)
        {
            var machineDef = state.Registry.GetMachine(machine.MachineId);
            if (machineDef.Category != MachineCategory.Extractor &&
                machineDef.Category != MachineCategory.Processor &&
                machineDef.Category != MachineCategory.Storage)
                continue;

            if (machine.OutputBuffer.Count == 0)
                continue;

            var candidateItems = machine.OutputBuffer
                .Where(kv => kv.Value > 0)
                .Select(kv => kv.Key)
                .OrderBy(k => k, StringComparer.Ordinal)
                .ToArray();

            if (candidateItems.Length == 0)
                continue;

            bool pushed = false;
            foreach (var (fx, fy) in GetFrontOutputTiles(machine))
            {
                if (!world.InBounds(fx, fy))
                    continue;

                foreach (string itemId in candidateItems)
                {
                    if (TryPushItemToTile(state, planet, fx, fy, itemId, movedConveyors))
                    {
                        machine.RemoveOutput(itemId, 1);
                        stateChanged = true;
                        pushed = true;
                        break;
                    }
                }

                if (pushed) break;
            }
        }

        // Phase 3b: Advance transport (belts, splitters, mergers) timers once, then relax downstream-first
        var readyConveyors = new List<MachineInstance>();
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

            machine.ProgressMs += dtMs;
            stateChanged = true;

            if (machine.ProgressMs >= machineDef.BaseCycleMs)
            {
                machine.ProgressMs = machineDef.BaseCycleMs;
                readyConveyors.Add(machine);
            }
        }

        // Downstream-first relaxation loop
        bool relaxed = true;
        int maxPasses = readyConveyors.Count + 1;
        for (int pass = 0; pass < maxPasses && relaxed && readyConveyors.Count > 0; pass++)
        {
            relaxed = false;
            for (int i = readyConveyors.Count - 1; i >= 0; i--)
            {
                var belt = readyConveyors[i];
                string? itemId = belt.OutputBuffer
                    .Where(kv => kv.Value > 0)
                    .Select(kv => kv.Key)
                    .OrderBy(k => k, StringComparer.Ordinal)
                    .FirstOrDefault();

                if (itemId is null)
                    continue;

                if (string.Equals(belt.MachineId, "splitter", StringComparison.Ordinal))
                {
                    int[] dirs = [belt.Dir, (belt.Dir + 1) % 4, (belt.Dir + 3) % 4];
                    bool splitPushed = false;
                    for (int k = 0; k < 3; k++)
                    {
                        int outIdx = (belt.RoundRobinIndex + k) % 3;
                        var (dx, dy) = GetDirectionDelta(dirs[outIdx]);
                        int fx = belt.X + dx;
                        int fy = belt.Y + dy;
                        if (world.InBounds(fx, fy) && TryPushItemToTile(state, planet, fx, fy, itemId, movedConveyors))
                        {
                            belt.RemoveOutput(itemId, 1);
                            belt.ProgressMs = 0;
                            belt.RoundRobinIndex = (outIdx + 1) % 3;
                            readyConveyors.RemoveAt(i);
                            relaxed = true;
                            stateChanged = true;
                            splitPushed = true;
                            break;
                        }
                    }
                    if (splitPushed) continue;
                }
                else
                {
                    var (dx, dy) = GetDirectionDelta(belt.Dir);
                    int fx = belt.X + dx;
                    int fy = belt.Y + dy;

                    if (world.InBounds(fx, fy) &&
                        TryPushItemToTile(state, planet, fx, fy, itemId, movedConveyors))
                    {
                        belt.RemoveOutput(itemId, 1);
                        belt.ProgressMs = 0;
                        readyConveyors.RemoveAt(i);
                        relaxed = true;
                        stateChanged = true;
                    }
                }
            }
        }

        return stateChanged;
    }

    private static IEnumerable<(int X, int Y)> GetFrontOutputTiles(MachineInstance machine)
    {
        return machine.Dir switch
        {
            0 => EnumerateRangeX(machine.X, machine.W, machine.Y - 1),          // North
            1 => EnumerateRangeY(machine.X + machine.W, machine.Y, machine.H), // East
            2 => EnumerateRangeX(machine.X, machine.W, machine.Y + machine.H), // South
            _ => EnumerateRangeY(machine.X - 1, machine.Y, machine.H),         // West
        };
    }

    private static IEnumerable<(int X, int Y)> EnumerateRangeX(int startX, int count, int y)
    {
        for (int i = 0; i < count; i++)
            yield return (startX + i, y);
    }

    private static IEnumerable<(int X, int Y)> EnumerateRangeY(int x, int startY, int count)
    {
        for (int i = 0; i < count; i++)
            yield return (x, startY + i);
    }

    private static bool TryPushItemToTile(
        GameState state,
        PlanetRuntime planet,
        int fx,
        int fy,
        string itemId,
        HashSet<(int X, int Y)> movedConveyors)
    {
        if (planet.World!.IsHubPad(fx, fy))
        {
            if (planet.TryGetMachineAtTile(fx, fy, out var hubMachine) &&
                hubMachine is not null &&
                string.Equals(hubMachine.MachineId, "hub", StringComparison.Ordinal))
            {
                var hubDef = state.Registry.GetMachine("hub");
                int hubCap = hubDef.StorageCapacity > 0 ? hubDef.StorageCapacity : MaxHubBuffer;
                if (hubMachine.GetTotalOutputCount() < hubCap)
                {
                    hubMachine.AddOutput(itemId, 1);
                    return true;
                }
            }
            return false;
        }

        if (!planet.TryGetMachineAtTile(fx, fy, out var target) || target is null)
            return false;

        var targetDef = state.Registry.GetMachine(target.MachineId);

        if (targetDef.Category == MachineCategory.Transport)
        {
            int cap = targetDef.StorageCapacity > 0 ? targetDef.StorageCapacity : 1;
            if (target.GetTotalOutputCount() < cap)
            {
                target.AddOutput(itemId, 1);
                target.ProgressMs = 0;
                movedConveyors.Add((target.X, target.Y));
                return true;
            }
            return false;
        }

        if (targetDef.Category == MachineCategory.Storage)
        {
            if (target.GetTotalOutputCount() < targetDef.StorageCapacity)
            {
                target.AddOutput(itemId, 1);
                return true;
            }
            return false;
        }

        if (targetDef.Category == MachineCategory.Processor)
        {
            if (!string.IsNullOrEmpty(target.RecipeId) &&
                state.Registry.TryGetRecipe(target.RecipeId, out var recipe) &&
                string.Equals(recipe.MachineId, target.MachineId, StringComparison.Ordinal) &&
                recipe.Inputs.TryGetValue(itemId, out int requiredAmount))
            {
                int cap = Math.Max(MaxProcessorInputPerItem, requiredAmount * 2);
                if (target.GetInputCount(itemId) < cap)
                {
                    target.AddInput(itemId, 1);
                    return true;
                }
            }
            return false;
        }

        return false;
    }
}
