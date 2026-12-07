using System.Text.Json;
using System.Text.Json.Serialization;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Core.Multiplayer;

public static class ProtocolErrors
{
    public const string LobbyFull = "LOBBY_FULL";
    public const string RoomNotFound = "ROOM_NOT_FOUND";
    public const string InvalidMessage = "INVALID_MESSAGE";
    public const string InvalidAction = "INVALID_ACTION";
    public const string Unauthorized = "UNAUTHORIZED";
    public const string DrillTierTooLow = "DRILL_TIER_TOO_LOW";
    public const string MachineTierTooLow = "MACHINE_TIER_TOO_LOW";
    public const string CooldownActive = "COOLDOWN_ACTIVE";
    public const string WorkbenchOutOfRange = "WORKBENCH_OUT_OF_RANGE";
    public const string StorageFull = "STORAGE_FULL";
    public const string HubAlreadyPlaced = "HUB_ALREADY_PLACED";
    public const string HubNotPlaced = "HUB_NOT_PLACED";
    public const string HubOutOfRange = "HUB_OUT_OF_RANGE";
    public const string MountainBlocked = "MOUNTAIN_BLOCKED";
    public const string NoTntPlaced = "NO_TNT_PLACED";
    public const string RocketNotInRange = "ROCKET_NOT_IN_RANGE";
    public const string InvalidPlanet = "INVALID_PLANET";
}

public static class ProtocolJson
{
    public static JsonSerializerOptions Options { get; } = CreateOptions();

    private static JsonSerializerOptions CreateOptions()
    {
        var opts = new JsonSerializerOptions
        {
            PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
            DictionaryKeyPolicy = null,
            PropertyNameCaseInsensitive = true,
            DefaultIgnoreCondition = JsonIgnoreCondition.Never,
            WriteIndented = false
        };
        return opts;
    }

    public static byte[] SerializeToUtf8Bytes<T>(T value) =>
        JsonSerializer.SerializeToUtf8Bytes(value, Options);

    public static string Serialize<T>(T value) =>
        JsonSerializer.Serialize(value, Options);
}

public sealed record MineDto(
    string Id,
    int X,
    int Y,
    string OreId,
    MinePurity Purity,
    double PurityMul,
    bool Infinite);

public sealed record MachineDto(
    int X,
    int Y,
    int W,
    int H,
    string MachineId,
    int Dir,
    string? RecipeId,
    IReadOnlyDictionary<string, int> InputBuffer,
    IReadOnlyDictionary<string, int> OutputBuffer,
    double ProgressMs,
    double ActiveCraftRemainingMs,
    string? StalledReason,
    int RoundRobinIndex = 0);

public sealed record PlayerStateDto(
    int Seat,
    string PlayerId,
    string Name,
    bool Connected,
    double X,
    double Y,
    IReadOnlyDictionary<string, int> Inventory,
    string? ScannerOreId,
    string PlanetId = "home");

public sealed record TntChargeDto(
    string Id,
    int X,
    int Y,
    string OwnerPlayerId);

public sealed record ExplosionDto(
    int X,
    int Y,
    long Tick);

public sealed record PlanetSummaryDto(
    string Id,
    string Name,
    int Width,
    int Height,
    bool IsHome,
    bool Visited,
    int PlayerCount);

public sealed record LobbyPlayerDto(
    int Seat,
    string PlayerId,
    string Name,
    bool Connected);

public sealed record WelcomeMessage(
    string PlayerId,
    int Seat,
    string RoomCode)
{
    public string Type { get; } = "welcome";
}

public sealed record LobbyStateMessage(
    string RoomCode,
    string Phase,
    int HostSeat,
    int MaxPlayers,
    int Seed,
    string MapSizeId,
    int MapWidth,
    int MapHeight,
    IReadOnlyList<LobbyPlayerDto> Players)
{
    public string Type { get; } = "lobby_state";
}

public sealed record GameStateMessage(
    string RoomCode,
    string Phase,
    long Rev,
    long Tick,
    int Seed,
    string MapSizeId,
    int MapWidth,
    int MapHeight,
    int SpawnX,
    int SpawnY,
    bool HubPlaced,
    int? HubX,
    int? HubY,
    long ExploredRev,
    string? ExploredRleB64,
    IReadOnlyList<MineDto> Mines,
    IReadOnlyList<MachineDto> Machines,
    IReadOnlyList<PlayerStateDto> Players,
    int CurrentTier,
    int CurrentStageIndex,
    string CurrentStageId,
    int EndlessWave,
    IReadOnlyList<string> UnlockedIds,
    IReadOnlyDictionary<string, int> GoalProgress,
    IReadOnlyDictionary<string, int> GoalRequired,
    bool GoalCompleted,
    string PlanetId = "home",
    string PlanetName = "Terra Prime",
    long MountainRev = 0,
    string? MountainRleB64 = null,
    IReadOnlyList<TntChargeDto>? TntCharges = null,
    IReadOnlyList<ExplosionDto>? Explosions = null,
    IReadOnlyList<PlanetSummaryDto>? Planets = null)
{
    public string Type { get; } = "game_state";
}

public sealed record ActionResultMessage(
    long ReqId,
    bool Ok,
    string Kind,
    string? ErrorCode,
    string? Message)
{
    public string Type { get; } = "action_result";
}

public sealed record ErrorMessage(
    string Code,
    string Message)
{
    public string Type { get; } = "error";
}

public sealed record PongMessage(
    long ClientTime,
    long ServerTime)
{
    public string Type { get; } = "pong";
}

public static class ProtocolSnapshot
{
    public static LobbyStateMessage BuildLobbyState(
        string roomCode,
        string phase,
        int hostSeat,
        int maxPlayers,
        int seed,
        GameState state)
    {
        var ordered = state.GetOrderedPlayers();
        var players = new LobbyPlayerDto[ordered.Count];
        for (int i = 0; i < ordered.Count; i++)
        {
            var p = ordered[i];
            players[i] = new LobbyPlayerDto(p.Seat, p.PlayerId, p.Name, p.Connected);
        }

        return new LobbyStateMessage(
            roomCode,
            phase,
            hostSeat,
            maxPlayers,
            seed,
            state.World.MapSizeId,
            state.World.Width,
            state.World.Height,
            players);
    }

    public static GameStateMessage BuildGameState(
        string roomCode,
        string phase,
        GameState state,
        bool includeExplored = true,
        string? cachedExploredRleB64 = null,
        string? planetId = null,
        bool includeMountains = true,
        string? cachedMountainRleB64 = null)
    {
        var planet = (!string.IsNullOrWhiteSpace(planetId) && state.Planets.ContainsKey(planetId))
            ? state.EnsurePlanetLoaded(planetId)
            : state.HomePlanet;
        var world = planet.World!;
        string? exploredRleB64 = includeExplored
            ? (cachedExploredRleB64 ?? world.EncodeExploredRleB64())
            : null;
        string? mountainRleB64 = includeMountains
            ? (cachedMountainRleB64 ?? world.EncodeMountainsRleB64())
            : null;

        var mines = new MineDto[world.Mines.Count];
        for (int i = 0; i < world.Mines.Count; i++)
        {
            var m = world.Mines[i];
            mines[i] = new MineDto(m.Id, m.X, m.Y, m.OreId, m.Purity, m.PurityMul, m.Infinite);
        }

        var orderedMachines = planet.Machines.Values
            .OrderBy(m => m.Y)
            .ThenBy(m => m.X)
            .ToArray();
        var machines = new MachineDto[orderedMachines.Length];
        for (int i = 0; i < orderedMachines.Length; i++)
        {
            var m = orderedMachines[i];
            machines[i] = new MachineDto(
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
                m.StalledReason,
                m.RoundRobinIndex);
        }

        var orderedPlayers = state.GetOrderedPlayers();
        var players = new PlayerStateDto[orderedPlayers.Count];
        for (int i = 0; i < orderedPlayers.Count; i++)
        {
            var p = orderedPlayers[i];
            var inv = new Dictionary<string, int>(StringComparer.Ordinal);
            foreach (var (k, v) in p.Inventory)
            {
                if (v > 0)
                    inv[k] = v;
            }
            players[i] = new PlayerStateDto(p.Seat, p.PlayerId, p.Name, p.Connected, p.X, p.Y, inv, p.ScannerOreId, p.PlanetId);
        }

        var tntCharges = planet.TntCharges.Select(t => new TntChargeDto(t.Id, t.X, t.Y, t.OwnerPlayerId)).ToArray();
        var explosions = planet.Explosions.Select(e => new ExplosionDto(e.X, e.Y, e.Tick)).ToArray();
        var planetSummaries = state.Planets.Values
            .Select(p => new PlanetSummaryDto(
                p.Id,
                p.Name,
                p.Width,
                p.Height,
                p.IsHome,
                p.Visited,
                orderedPlayers.Count(pl => string.Equals(pl.PlanetId, p.Id, StringComparison.Ordinal))))
            .ToArray();

        return new GameStateMessage(
            roomCode,
            phase,
            state.Revision,
            state.TickCount,
            world.Seed,
            world.MapSizeId,
            world.Width,
            world.Height,
            world.SpawnX,
            world.SpawnY,
            planet.HubPlaced,
            world.HubX,
            world.HubY,
            world.ExploredRev,
            exploredRleB64,
            mines,
            machines,
            players,
            state.CurrentTier,
            state.CurrentStageIndex,
            state.CurrentStageId,
            state.EndlessWave,
            state.UnlockedIds.OrderBy(id => id, StringComparer.Ordinal).ToArray(),
            new Dictionary<string, int>(state.GoalProgress, StringComparer.Ordinal),
            new Dictionary<string, int>(state.CurrentStageRequired, StringComparer.Ordinal),
            state.GoalCompleted,
            planet.Id,
            planet.Name,
            world.MountainRev,
            mountainRleB64,
            tntCharges,
            explosions,
            planetSummaries);
    }

    public static byte[] SerializeError(string code, string message) =>
        ProtocolJson.SerializeToUtf8Bytes(new ErrorMessage(code, message));
}
