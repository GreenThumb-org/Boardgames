using System.Text.Json;
using System.Text.Json.Serialization;
using PlanetForge.Core.Simulation;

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
    int RemainingOre,
    int MaxOre);

public sealed record MachineDto(
    int X,
    int Y,
    string MachineId,
    int Dir,
    string? RecipeId,
    IReadOnlyDictionary<string, int> InputBuffer,
    IReadOnlyDictionary<string, int> OutputBuffer,
    double ProgressMs,
    double ActiveCraftRemainingMs,
    string? StalledReason);

public sealed record PlayerStateDto(
    int Seat,
    string PlayerId,
    string Name,
    bool Connected,
    double X,
    double Y);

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
    IReadOnlyList<LobbyPlayerDto> Players)
{
    public string Type { get; } = "lobby_state";
}

public sealed record GameStateMessage(
    string RoomCode,
    string Phase,
    long Rev,
    long Tick,
    int MapWidth,
    int MapHeight,
    int HubX,
    int HubY,
    string? BiomesB64,
    string ExploredB64,
    IReadOnlyList<MineDto> Mines,
    IReadOnlyList<MachineDto> Machines,
    IReadOnlyList<PlayerStateDto> Players,
    IReadOnlyDictionary<string, int> SharedInventory,
    int DrillTier,
    int MachineTier,
    IReadOnlyDictionary<string, int> GoalProgress,
    IReadOnlyDictionary<string, int> GoalRequired,
    bool GoalCompleted)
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

        return new LobbyStateMessage(roomCode, phase, hostSeat, maxPlayers, seed, players);
    }

    public static GameStateMessage BuildGameState(
        string roomCode,
        string phase,
        GameState state,
        bool includeBiomes,
        string? cachedExploredB64 = null,
        string? cachedBiomesB64 = null)
    {
        var world = state.World;
        string? biomesB64 = includeBiomes
            ? (cachedBiomesB64 ?? Convert.ToBase64String(world.Biomes))
            : null;
        string exploredB64 = cachedExploredB64 ?? Convert.ToBase64String(world.GetExploredBytes());

        var mines = new MineDto[world.Mines.Count];
        for (int i = 0; i < world.Mines.Count; i++)
        {
            var m = world.Mines[i];
            mines[i] = new MineDto(m.Id, m.X, m.Y, m.OreId, m.RemainingOre, m.MaxOre);
        }

        var orderedMachines = state.Machines.Values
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
                m.MachineId,
                m.Dir,
                m.RecipeId,
                new Dictionary<string, int>(m.InputBuffer, StringComparer.Ordinal),
                new Dictionary<string, int>(m.OutputBuffer, StringComparer.Ordinal),
                m.ProgressMs,
                m.ActiveCraftRemainingMs,
                m.StalledReason);
        }

        var orderedPlayers = state.GetOrderedPlayers();
        var players = new PlayerStateDto[orderedPlayers.Count];
        for (int i = 0; i < orderedPlayers.Count; i++)
        {
            var p = orderedPlayers[i];
            players[i] = new PlayerStateDto(p.Seat, p.PlayerId, p.Name, p.Connected, p.X, p.Y);
        }

        return new GameStateMessage(
            roomCode,
            phase,
            state.Revision,
            state.TickCount,
            world.Width,
            world.Height,
            world.HubX,
            world.HubY,
            biomesB64,
            exploredB64,
            mines,
            machines,
            players,
            new Dictionary<string, int>(state.SharedInventory, StringComparer.Ordinal),
            state.DrillTier,
            state.MachineTier,
            new Dictionary<string, int>(state.GoalProgress, StringComparer.Ordinal),
            new Dictionary<string, int>(state.Registry.Goal.Required, StringComparer.Ordinal),
            state.GoalCompleted);
    }

    public static byte[] SerializeError(string code, string message) =>
        ProtocolJson.SerializeToUtf8Bytes(new ErrorMessage(code, message));
}
