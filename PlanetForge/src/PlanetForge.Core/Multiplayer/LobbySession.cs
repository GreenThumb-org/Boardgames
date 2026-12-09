using System.Net.WebSockets;
using System.Text.Json;
using System.Threading.Channels;
using PlanetForge.Core.Content;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Core.Multiplayer;

public sealed class ClientConnection : IAsyncDisposable
{
    private readonly SemaphoreSlim _sendLock = new(1, 1);
    private readonly Channel<byte[]> _sendChannel = Channel.CreateUnbounded<byte[]>(
        new UnboundedChannelOptions { SingleReader = true, SingleWriter = false });
    private readonly CancellationTokenSource _cts = new();
    private readonly Task _pumpTask;
    private int _closed;
    private int _disposed;

    public WebSocket Socket { get; }
    public string? LastSentPlanetId { get; set; }
    public long LastSentExploredRev { get; set; } = -1;
    public long LastSentMountainRev { get; set; } = -1;
    public bool IsBroken { get; private set; }

    public ClientConnection(WebSocket socket)
    {
        ArgumentNullException.ThrowIfNull(socket);
        Socket = socket;
        _pumpTask = Task.Run(PumpSendsAsync);
    }

    public void Enqueue(byte[] utf8Json)
    {
        if (Volatile.Read(ref _closed) != 0 || IsBroken)
            return;

        _sendChannel.Writer.TryWrite(utf8Json);
    }

    private async Task PumpSendsAsync()
    {
        try
        {
            while (await _sendChannel.Reader.WaitToReadAsync(_cts.Token).ConfigureAwait(false))
            {
                while (_sendChannel.Reader.TryRead(out byte[]? payload))
                {
                    if (Volatile.Read(ref _closed) != 0 || IsBroken)
                        return;

                    await _sendLock.WaitAsync(_cts.Token).ConfigureAwait(false);
                    try
                    {
                        if (Socket.State != WebSocketState.Open)
                        {
                            IsBroken = true;
                            return;
                        }

                        using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(_cts.Token);
                        timeoutCts.CancelAfter(TimeSpan.FromSeconds(5));

                        await Socket.SendAsync(
                            new ReadOnlyMemory<byte>(payload),
                            WebSocketMessageType.Text,
                            endOfMessage: true,
                            timeoutCts.Token).ConfigureAwait(false);
                    }
                    catch (Exception ex) when (ex is WebSocketException
                        or OperationCanceledException
                        or ObjectDisposedException
                        or InvalidOperationException
                        or IOException)
                    {
                        IsBroken = true;
                        return;
                    }
                    finally
                    {
                        try
                        {
                            _sendLock.Release();
                        }
                        catch (ObjectDisposedException)
                        {
                            // Connection already disposed
                        }
                    }
                }
            }
        }
        catch (Exception ex) when (ex is OperationCanceledException or ObjectDisposedException)
        {
            // Connection closed
        }
    }

    public async Task CloseOutputSafeAsync(WebSocketCloseStatus status, string description)
    {
        if (Volatile.Read(ref _disposed) != 0)
            return;

        try
        {
            if (Socket.State == WebSocketState.Open || Socket.State == WebSocketState.CloseReceived)
            {
                await _sendLock.WaitAsync(TimeSpan.FromMilliseconds(250)).ConfigureAwait(false);
                try
                {
                    if (Socket.State == WebSocketState.Open || Socket.State == WebSocketState.CloseReceived)
                    {
                        using var timeoutCts = new CancellationTokenSource(TimeSpan.FromMilliseconds(500));
                        await Socket.CloseOutputAsync(status, description, timeoutCts.Token).ConfigureAwait(false);
                    }
                }
                finally
                {
                    try
                    {
                        _sendLock.Release();
                    }
                    catch (ObjectDisposedException)
                    {
                        // Connection already disposed
                    }
                }
            }
        }
        catch
        {
            try
            {
                Socket.Abort();
            }
            catch
            {
                // Ignore abort failure
            }
        }
    }

    public async Task ReplaceAndCloseAsync(string reason)
    {
        if (Interlocked.Exchange(ref _closed, 1) != 0)
            return;

        _sendChannel.Writer.TryComplete();
        try
        {
            _cts.Cancel();
        }
        catch (ObjectDisposedException)
        {
            return;
        }

        try
        {
            await _pumpTask.WaitAsync(TimeSpan.FromMilliseconds(250)).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is OperationCanceledException or TimeoutException)
        {
            // Ignore shutdown timeout or cancellation
        }

        await CloseOutputSafeAsync(WebSocketCloseStatus.NormalClosure, reason).ConfigureAwait(false);
    }

    public async ValueTask DisposeAsync()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
            return;

        Interlocked.Exchange(ref _closed, 1);
        _sendChannel.Writer.TryComplete();

        try
        {
            _cts.Cancel();
        }
        catch (ObjectDisposedException)
        {
            // Already disposed
        }

        try
        {
            await _pumpTask.WaitAsync(TimeSpan.FromMilliseconds(500)).ConfigureAwait(false);
        }
        catch (Exception ex) when (ex is OperationCanceledException or TimeoutException)
        {
            // Ignore shutdown timeout or cancellation
        }

        if (_pumpTask.IsCompleted)
        {
            _cts.Dispose();
            _sendLock.Dispose();
        }
        else
        {
            _ = _pumpTask.ContinueWith(
                static (_, state) =>
                {
                    var (cts, sendLock) = ((CancellationTokenSource, SemaphoreSlim))state!;
                    try { cts.Dispose(); } catch { }
                    try { sendLock.Dispose(); } catch { }
                },
                (_cts, _sendLock),
                CancellationToken.None,
                TaskContinuationOptions.ExecuteSynchronously,
                TaskScheduler.Default);
        }
    }
}

public enum JoinStatus
{
    Joined,
    LobbyFull,
    RoomClosed
}

public readonly record struct JoinResult(JoinStatus Status, int Seat);

public sealed class LobbySession : IAsyncDisposable
{
    public const int MaxPlayers = 6;
    public const int TickIntervalMs = 100;
    public const int MaxPlayerNameLength = 24;

    private readonly SemaphoreSlim _lock = new(1, 1);
    private readonly Dictionary<string, ClientConnection> _connections = new(StringComparer.Ordinal);
    private readonly Func<string, Task>? _onRoomEmpty;

    private CancellationTokenSource? _tickCts;
    private Task? _tickTask;
    private bool _dirty;
    private bool _disposed;
    private volatile int _playerCount;

    public string RoomCode { get; }
    public int Seed { get; }
    public string MapSizeId { get; }
    public string Phase { get; private set; } = "lobby";
    public int HostSeat { get; private set; }
    public GameState State { get; }
    public GameRegistry Registry { get; }
    public int PlayerCount => _playerCount;

    public LobbySession(
        string roomCode,
        int seed,
        string mapSizeId = WorldGenerator.DefaultMapSizeId,
        GameRegistry? registry = null,
        Func<string, Task>? onRoomEmpty = null)
    {
        if (string.IsNullOrWhiteSpace(roomCode))
            throw new ArgumentException("Room code cannot be empty.", nameof(roomCode));

        RoomCode = roomCode.Trim().ToUpperInvariant();
        Seed = seed;
        Registry = registry ?? GameRegistry.Default;
        MapSizeId = Registry.TryGetMapSize(mapSizeId, out var preset) ? preset.Id : WorldGenerator.DefaultMapSizeId;
        State = GameState.Create(seed, MapSizeId, Registry);
        _onRoomEmpty = onRoomEmpty;
    }

    public static string SanitizePlayerName(string? rawName, int seat)
    {
        string trimmed = (rawName ?? string.Empty).Trim();
        if (trimmed.Length == 0)
            return $"Player {seat + 1}";

        if (trimmed.Length > MaxPlayerNameLength)
            trimmed = trimmed[..MaxPlayerNameLength].TrimEnd();

        return trimmed.Length == 0 ? $"Player {seat + 1}" : trimmed;
    }

    public async Task<JoinResult> JoinAsync(string playerId, string? rawPlayerName, ClientConnection conn)
    {
        ArgumentNullException.ThrowIfNull(conn);
        if (string.IsNullOrWhiteSpace(playerId))
            throw new ArgumentException("PlayerId cannot be empty.", nameof(playerId));

        ClientConnection? replacedConn = null;
        JoinResult result;

        await _lock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_disposed)
                return new JoinResult(JoinStatus.RoomClosed, -1);

            if (State.TryGetPlayer(playerId, out var existing) && existing is not null)
            {
                if (_connections.TryGetValue(playerId, out var oldConn) && !ReferenceEquals(oldConn, conn))
                    replacedConn = oldConn;

                string nameToUse = string.IsNullOrWhiteSpace(rawPlayerName)
                    ? existing.Name
                    : SanitizePlayerName(rawPlayerName, existing.Seat);

                State.AddOrReconnectPlayer(playerId, nameToUse, existing.Seat, connected: true);
                _connections[playerId] = conn;
                _playerCount = State.Players.Count;
                conn.LastSentExploredRev = -1;

                conn.Enqueue(ProtocolJson.SerializeToUtf8Bytes(new WelcomeMessage(playerId, existing.Seat, RoomCode)));
                BroadcastLobbyStateLocked();

                if (Phase == "playing")
                    BroadcastGameStateLocked();

                result = new JoinResult(JoinStatus.Joined, existing.Seat);
            }
            else
            {
                if (State.Players.Count >= MaxPlayers)
                {
                    conn.Enqueue(ProtocolSnapshot.SerializeError(
                        ProtocolErrors.LobbyFull,
                        "Lobby is full (max 6 players)."));
                    return new JoinResult(JoinStatus.LobbyFull, -1);
                }

                int seat = AllocateLowestFreeSeatLocked();
                if (seat < 0)
                {
                    conn.Enqueue(ProtocolSnapshot.SerializeError(
                        ProtocolErrors.LobbyFull,
                        "Lobby is full (max 6 players)."));
                    return new JoinResult(JoinStatus.LobbyFull, -1);
                }

                string sanitizedName = SanitizePlayerName(rawPlayerName, seat);
                State.AddOrReconnectPlayer(playerId, sanitizedName, seat, connected: true);
                _connections[playerId] = conn;
                _playerCount = State.Players.Count;
                conn.LastSentExploredRev = -1;

                if (State.Players.Count == 1)
                    HostSeat = seat;

                conn.Enqueue(ProtocolJson.SerializeToUtf8Bytes(new WelcomeMessage(playerId, seat, RoomCode)));
                BroadcastLobbyStateLocked();

                if (Phase == "playing")
                    BroadcastGameStateLocked();

                result = new JoinResult(JoinStatus.Joined, seat);
            }
        }
        finally
        {
            _lock.Release();
        }

        if (replacedConn is not null)
        {
            _ = Task.Run(() => replacedConn.ReplaceAndCloseAsync("Replaced by new connection"));
        }

        return result;
    }

    public async Task StartGameAsync(string playerId, ClientConnection conn)
    {
        await _lock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_disposed)
            {
                conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.RoomNotFound, "Room is closed."));
                return;
            }

            if (!_connections.TryGetValue(playerId, out var activeConn) ||
                !ReferenceEquals(activeConn, conn) ||
                !State.TryGetPlayer(playerId, out var player) ||
                player is null)
            {
                conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.Unauthorized, "Player is not in this lobby."));
                return;
            }

            if (player.Seat != HostSeat)
            {
                conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.Unauthorized, "Only the lobby host can start the game."));
                return;
            }

            if (Phase == "playing")
            {
                if (conn.LastSentExploredRev != State.World.ExploredRev)
                    BroadcastGameStateLocked();
                return;
            }

            Phase = "playing";
            State.Revision++;
            _dirty = false;

            BroadcastLobbyStateLocked();
            BroadcastGameStateLocked();
            StartTickLoopLocked();
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task HandleActionAsync(
        string playerId,
        ClientConnection conn,
        long reqId,
        string kind,
        JsonElement actionElement)
    {
        await _lock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_disposed ||
                !_connections.TryGetValue(playerId, out var activeConn) ||
                !ReferenceEquals(activeConn, conn) ||
                !State.TryGetPlayer(playerId, out _))
            {
                conn.Enqueue(ProtocolJson.SerializeToUtf8Bytes(
                    new ActionResultMessage(reqId, false, kind, ProtocolErrors.Unauthorized, "Player is not in an active lobby.")));
                return;
            }

            if (Phase != "playing")
            {
                conn.Enqueue(ProtocolJson.SerializeToUtf8Bytes(
                    new ActionResultMessage(reqId, false, kind, ProtocolErrors.InvalidAction, "Game has not started yet.")));
                return;
            }

            ActionOutcome outcome = ExecuteActionLocked(playerId, kind, actionElement);
            conn.Enqueue(ProtocolJson.SerializeToUtf8Bytes(
                new ActionResultMessage(reqId, outcome.Ok, outcome.Kind, outcome.ErrorCode, outcome.Message)));

            if (outcome.StateChanged)
            {
                _dirty = false;
                BroadcastGameStateLocked();
            }
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<bool> RemovePlayerAsync(string playerId, ClientConnection conn, bool onlyIfSameConnection)
    {
        bool becameEmpty = false;
        CancellationTokenSource? tickCtsToCancel = null;
        Task? tickTaskToWait = null;

        await _lock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_disposed)
                return false;

            if (!_connections.TryGetValue(playerId, out var currentConn))
                return false;

            if (onlyIfSameConnection && !ReferenceEquals(currentConn, conn))
                return false;

            _connections.Remove(playerId);
            int removedSeat = State.TryGetPlayer(playerId, out var p) && p is not null ? p.Seat : -1;
            State.RemovePlayer(playerId);
            _playerCount = State.Players.Count;

            if (State.Players.Count == 0)
            {
                _disposed = true;
                becameEmpty = true;
                tickCtsToCancel = _tickCts;
                _tickCts = null;
                tickTaskToWait = _tickTask;
                _tickTask = null;
            }
            else
            {
                if (removedSeat == HostSeat)
                {
                    var nextHost = State.GetOrderedPlayers().FirstOrDefault(pl => pl.Connected)
                        ?? State.GetOrderedPlayers().First();
                    HostSeat = nextHost.Seat;
                }

                BroadcastLobbyStateLocked();
                if (Phase == "playing")
                {
                    _dirty = false;
                    BroadcastGameStateLocked();
                }
            }
        }
        finally
        {
            _lock.Release();
        }

        if (tickCtsToCancel is not null)
        {
            try
            {
                tickCtsToCancel.Cancel();
            }
            catch
            {
                // Ignore
            }
            if (tickTaskToWait is not null)
            {
                try
                {
                    await tickTaskToWait.WaitAsync(TimeSpan.FromMilliseconds(500)).ConfigureAwait(false);
                }
                catch
                {
                    // Ignore
                }
            }
            tickCtsToCancel.Dispose();
        }

        if (becameEmpty && _onRoomEmpty is not null)
        {
            await _onRoomEmpty(RoomCode).ConfigureAwait(false);
        }

        return becameEmpty;
    }

    private int AllocateLowestFreeSeatLocked()
    {
        Span<bool> used = stackalloc bool[MaxPlayers];
        foreach (var p in State.Players.Values)
        {
            if (p.Seat >= 0 && p.Seat < MaxPlayers)
                used[p.Seat] = true;
        }

        for (int s = 0; s < MaxPlayers; s++)
        {
            if (!used[s])
                return s;
        }

        return -1;
    }

    private void BroadcastLobbyStateLocked()
    {
        var msg = ProtocolSnapshot.BuildLobbyState(RoomCode, Phase, HostSeat, MaxPlayers, Seed, State);
        byte[] bytes = ProtocolJson.SerializeToUtf8Bytes(msg);
        foreach (var c in _connections.Values)
        {
            c.Enqueue(bytes);
        }
    }

    private void BroadcastGameStateLocked()
    {
        if (_connections.Count == 0)
            return;

        var exploredCache = new Dictionary<string, string>(StringComparer.Ordinal);
        var mountainCache = new Dictionary<string, string>(StringComparer.Ordinal);
        var payloadCache = new Dictionary<(string PlanetId, bool IncExp, bool IncMtn), byte[]>();

        foreach (var (playerId, c) in _connections)
        {
            string targetPlanetId = State.TryGetPlayer(playerId, out var player) && player is not null
                ? player.PlanetId
                : "home";
            var planet = State.EnsurePlanetLoaded(targetPlanetId);
            var world = planet.World!;

            bool planetChanged = !string.Equals(c.LastSentPlanetId, planet.Id, StringComparison.Ordinal);
            bool needExp = planetChanged || c.LastSentExploredRev != world.ExploredRev;
            bool needMtn = planetChanged || c.LastSentMountainRev != world.MountainRev;

            var key = (planet.Id, needExp, needMtn);
            if (!payloadCache.TryGetValue(key, out byte[]? bytes))
            {
                string? expB64 = null;
                if (needExp)
                {
                    if (!exploredCache.TryGetValue(planet.Id, out expB64))
                    {
                        expB64 = world.EncodeExploredRleB64();
                        exploredCache[planet.Id] = expB64;
                    }
                }
                string? mtnB64 = null;
                if (needMtn)
                {
                    if (!mountainCache.TryGetValue(planet.Id, out mtnB64))
                    {
                        mtnB64 = world.EncodeMountainsRleB64();
                        mountainCache[planet.Id] = mtnB64;
                    }
                }
                bytes = ProtocolJson.SerializeToUtf8Bytes(
                    ProtocolSnapshot.BuildGameState(
                        RoomCode,
                        Phase,
                        State,
                        includeExplored: needExp,
                        cachedExploredRleB64: expB64,
                        planetId: planet.Id,
                        includeMountains: needMtn,
                        cachedMountainRleB64: mtnB64));
                payloadCache[key] = bytes;
            }

            c.Enqueue(bytes);
            c.LastSentPlanetId = planet.Id;
            if (needExp) c.LastSentExploredRev = world.ExploredRev;
            if (needMtn) c.LastSentMountainRev = world.MountainRev;
        }
    }

    private void StartTickLoopLocked()
    {
        if (_tickCts is not null || _disposed)
            return;

        _tickCts = new CancellationTokenSource();
        var token = _tickCts.Token;
        _tickTask = Task.Run(() => RunTickLoopAsync(token), CancellationToken.None);
    }

    private async Task RunTickLoopAsync(CancellationToken ct)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromMilliseconds(TickIntervalMs));
        try
        {
            while (await timer.WaitForNextTickAsync(ct).ConfigureAwait(false))
            {
                await _lock.WaitAsync(ct).ConfigureAwait(false);
                try
                {
                    if (_disposed || Phase != "playing" || State.Players.Count == 0)
                        break;

                    bool changed = SimulationEngine.Tick(State, TickIntervalMs);
                    if (changed || _dirty)
                    {
                        _dirty = false;
                        BroadcastGameStateLocked();
                    }
                }
                finally
                {
                    _lock.Release();
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Expected on room shutdown
        }
    }

    private ActionOutcome ExecuteActionLocked(string playerId, string kind, JsonElement el)
    {
        switch (kind)
        {
            case "move":
            {
                if (!TryGetDouble(el, "dx", out double dx) || !TryGetDouble(el, "dy", out double dy))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid 'dx'/'dy' for move.");
                return SimulationEngine.MovePlayer(State, playerId, dx, dy);
            }

            case "mine":
            {
                if (!TryGetInt32(el, "x", out int x) || !TryGetInt32(el, "y", out int y))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid 'x'/'y' for mine.");
                long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                return SimulationEngine.Mine(State, playerId, x, y, nowMs);
            }

            case "craft_manual":
            {
                if (!TryGetString(el, "recipeId", out string? recipeId) || string.IsNullOrWhiteSpace(recipeId))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid 'recipeId' for craft_manual.");

                if (!TryGetOptionalInt32(el, "amount", out int? amount))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Invalid 'amount' for craft_manual.");

                return SimulationEngine.CraftManual(State, playerId, recipeId, amount ?? 1);
            }

            case "place_hub":
            {
                if (!TryGetInt32(el, "x", out int x) || !TryGetInt32(el, "y", out int y))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid 'x'/'y' for place_hub.");

                if (!TryGetOptionalInt32(el, "dir", out int? dir))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Invalid 'dir' for place_hub.");

                return SimulationEngine.PlaceHub(State, playerId, x, y, dir ?? 0);
            }

            case "place_machine":
            {
                if (!TryGetString(el, "machineId", out string? machineId) ||
                    string.IsNullOrWhiteSpace(machineId) ||
                    !TryGetInt32(el, "x", out int x) ||
                    !TryGetInt32(el, "y", out int y) ||
                    !TryGetInt32(el, "dir", out int dir))
                {
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid parameters for place_machine.");
                }

                if (!TryGetOptionalString(el, "recipeId", out string? recipeId))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Invalid 'recipeId' for place_machine.");

                return SimulationEngine.PlaceMachine(State, playerId, machineId, x, y, dir, recipeId);
            }

            case "remove_machine":
            case "dismantle_machine":
            {
                if (!TryGetInt32(el, "x", out int x) || !TryGetInt32(el, "y", out int y))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, $"Missing or invalid 'x'/'y' for {kind}.");
                var outcome = SimulationEngine.RemoveMachine(State, playerId, x, y);
                return outcome with { Kind = kind };
            }

            case "set_recipe":
            {
                if (!TryGetInt32(el, "x", out int x) ||
                    !TryGetInt32(el, "y", out int y) ||
                    !TryGetString(el, "recipeId", out string? recipeId) ||
                    string.IsNullOrWhiteSpace(recipeId))
                {
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid parameters for set_recipe.");
                }
                return SimulationEngine.SetRecipe(State, playerId, x, y, recipeId);
            }

            case "deposit_machine":
            case "deposit_storage":
            {
                if (!TryGetInt32(el, "x", out int x) ||
                    !TryGetInt32(el, "y", out int y) ||
                    !TryGetString(el, "itemId", out string? itemId) ||
                    string.IsNullOrWhiteSpace(itemId) ||
                    !TryGetInt32(el, "amount", out int amount))
                {
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, $"Missing or invalid parameters for {kind}.");
                }
                var outcome = SimulationEngine.DepositMachine(State, playerId, x, y, itemId, amount);
                return outcome with { Kind = kind };
            }

            case "collect_machine":
            case "withdraw_storage":
            {
                if (!TryGetInt32(el, "x", out int x) || !TryGetInt32(el, "y", out int y))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, $"Missing or invalid 'x'/'y' for {kind}.");

                if (!TryGetOptionalString(el, "itemId", out string? itemId))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, $"Invalid 'itemId' for {kind}.");

                if (!TryGetOptionalInt32(el, "amount", out int? amount))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, $"Invalid 'amount' for {kind}.");

                var outcome = SimulationEngine.CollectMachine(State, playerId, x, y, itemId, amount);
                return outcome with { Kind = kind };
            }

            case "set_scanner":
            {
                if (!TryGetOptionalString(el, "oreId", out string? oreId))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Invalid 'oreId' for set_scanner.");

                return SimulationEngine.SetScanner(State, playerId, oreId);
            }

            case "deliver_goal":
            {
                if (!TryGetString(el, "itemId", out string? itemId) ||
                    string.IsNullOrWhiteSpace(itemId) ||
                    !TryGetInt32(el, "amount", out int amount))
                {
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid parameters for deliver_goal.");
                }
                return SimulationEngine.DeliverGoal(State, playerId, itemId, amount);
            }

            case "place_tnt":
            {
                if (!TryGetInt32(el, "x", out int x) || !TryGetInt32(el, "y", out int y))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid 'x'/'y' for place_tnt.");
                return SimulationEngine.PlaceTnt(State, playerId, x, y);
            }

            case "detonate_tnt":
            {
                return SimulationEngine.DetonateTnt(State, playerId);
            }

            case "travel_planet":
            {
                if (!TryGetString(el, "planetId", out string? planetId) || string.IsNullOrWhiteSpace(planetId))
                    return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, "Missing or invalid 'planetId' for travel_planet.");
                return SimulationEngine.TravelPlanet(State, playerId, planetId);
            }

            default:
                return ActionOutcome.Fail(kind, ProtocolErrors.InvalidAction, $"Unknown action kind '{kind}'.");
        }
    }

    private static bool TryGetInt32(JsonElement obj, string prop, out int value)
    {
        value = 0;
        return obj.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out value);
    }

    private static bool TryGetOptionalInt32(JsonElement obj, string prop, out int? value)
    {
        value = null;
        if (!obj.TryGetProperty(prop, out var el) || el.ValueKind == JsonValueKind.Null)
            return true;

        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out int parsed))
        {
            value = parsed;
            return true;
        }
        return false;
    }

    private static bool TryGetDouble(JsonElement obj, string prop, out double value)
    {
        value = 0;
        return obj.TryGetProperty(prop, out var el) && el.ValueKind == JsonValueKind.Number && el.TryGetDouble(out value);
    }

    private static bool TryGetString(JsonElement obj, string prop, out string? value)
    {
        value = null;
        if (!obj.TryGetProperty(prop, out var el) || el.ValueKind != JsonValueKind.String)
            return false;
        value = el.GetString();
        return true;
    }

    private static bool TryGetOptionalString(JsonElement obj, string prop, out string? value)
    {
        value = null;
        if (!obj.TryGetProperty(prop, out var el) || el.ValueKind == JsonValueKind.Null)
            return true;
        if (el.ValueKind != JsonValueKind.String)
            return false;
        value = el.GetString();
        return true;
    }

    public async ValueTask DisposeAsync()
    {
        CancellationTokenSource? cts;
        Task? tickTask;
        ClientConnection[] conns;

        await _lock.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_disposed)
                return;

            _disposed = true;
            cts = _tickCts;
            _tickCts = null;
            tickTask = _tickTask;
            _tickTask = null;
            conns = _connections.Values.ToArray();
            _connections.Clear();
            _playerCount = 0;
        }
        finally
        {
            _lock.Release();
        }

        if (cts is not null)
        {
            try
            {
                cts.Cancel();
            }
            catch
            {
                // Ignore
            }
            if (tickTask is not null)
            {
                try
                {
                    await tickTask.WaitAsync(TimeSpan.FromMilliseconds(500)).ConfigureAwait(false);
                }
                catch
                {
                    // Ignore
                }
            }
            cts.Dispose();
        }

        foreach (var c in conns)
        {
            await c.DisposeAsync().ConfigureAwait(false);
        }

        _lock.Dispose();
    }
}
