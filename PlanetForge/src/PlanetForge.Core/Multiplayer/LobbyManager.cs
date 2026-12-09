using System.Collections.Concurrent;
using System.Diagnostics.CodeAnalysis;
using System.Net.WebSockets;
using System.Text.Json;
using PlanetForge.Core.Content;

namespace PlanetForge.Core.Multiplayer;

public sealed class LobbyManager : IAsyncDisposable
{
    public const int MaxMessageBytes = 64 * 1024;
    public const int RoomCodeLength = 5;
    public const string RoomCodeAlphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private readonly ConcurrentDictionary<string, LobbySession> _rooms = new(StringComparer.Ordinal);
    private readonly object _createLock = new();

    public GameRegistry Registry { get; }
    public int RoomCount => _rooms.Count;

    public LobbyManager(GameRegistry? registry = null)
    {
        Registry = registry ?? GameRegistry.Default;
    }

    public bool TryGetRoom(string? roomCode, [NotNullWhen(true)] out LobbySession? session)
    {
        session = null;
        if (string.IsNullOrWhiteSpace(roomCode))
            return false;

        string normalized = roomCode.Trim().ToUpperInvariant();
        return _rooms.TryGetValue(normalized, out session);
    }

    public async Task HandleWebSocketAsync(WebSocket socket, CancellationToken ct = default)
    {
        ArgumentNullException.ThrowIfNull(socket);

        await using var conn = new ClientConnection(socket);
        LobbySession? currentSession = null;
        string? currentPlayerId = null;
        byte[] buffer = new byte[4096];

        try
        {
            while (socket.State == WebSocketState.Open && !ct.IsCancellationRequested && !conn.IsBroken)
            {
                using var ms = new MemoryStream();
                WebSocketReceiveResult result;
                bool tooLarge = false;

                do
                {
                    result = await socket.ReceiveAsync(new ArraySegment<byte>(buffer), ct).ConfigureAwait(false);
                    if (result.MessageType == WebSocketMessageType.Close)
                    {
                        await conn.CloseOutputSafeAsync(WebSocketCloseStatus.NormalClosure, "Closing").ConfigureAwait(false);
                        return;
                    }

                    if (ms.Length + result.Count > MaxMessageBytes)
                    {
                        tooLarge = true;
                    }
                    else if (result.Count > 0)
                    {
                        ms.Write(buffer, 0, result.Count);
                    }
                } while (!result.EndOfMessage);

                if (tooLarge)
                {
                    conn.Enqueue(ProtocolSnapshot.SerializeError(
                        ProtocolErrors.InvalidMessage,
                        "Message exceeds 64 KB limit."));
                    continue;
                }

                if (result.MessageType != WebSocketMessageType.Text)
                {
                    conn.Enqueue(ProtocolSnapshot.SerializeError(
                        ProtocolErrors.InvalidMessage,
                        "Only UTF-8 text WebSocket messages are supported."));
                    continue;
                }

                (currentSession, currentPlayerId) = await ProcessMessageAsync(
                    ms.ToArray(),
                    conn,
                    currentSession,
                    currentPlayerId).ConfigureAwait(false);
            }
        }
        catch (OperationCanceledException)
        {
            // Normal cancellation
        }
        catch (WebSocketException)
        {
            // Peer disconnected abruptly
        }
        catch (IOException)
        {
            // Underlying stream closed
        }
        catch (ObjectDisposedException)
        {
            // Socket disposed
        }
        finally
        {
            if (currentSession is not null && currentPlayerId is not null)
            {
                await currentSession.RemovePlayerAsync(
                    currentPlayerId,
                    conn,
                    onlyIfSameConnection: true).ConfigureAwait(false);
            }
        }
    }

    private async Task<(LobbySession? Session, string? PlayerId)> ProcessMessageAsync(
        byte[] utf8Bytes,
        ClientConnection conn,
        LobbySession? currentSession,
        string? currentPlayerId)
    {
        JsonDocument doc;
        try
        {
            doc = JsonDocument.Parse(utf8Bytes);
        }
        catch (JsonException)
        {
            conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Malformed JSON payload."));
            return (currentSession, currentPlayerId);
        }

        using (doc)
        {
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object ||
                !root.TryGetProperty("type", out var typeEl) ||
                typeEl.ValueKind != JsonValueKind.String)
            {
                conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Message must be a JSON object with a string 'type'."));
                return (currentSession, currentPlayerId);
            }

            string? msgType = typeEl.GetString();
            if (string.IsNullOrWhiteSpace(msgType))
            {
                conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Message 'type' cannot be empty."));
                return (currentSession, currentPlayerId);
            }

            switch (msgType)
            {
                case "ping":
                {
                    long clientTime = 0;
                    if (root.TryGetProperty("clientTime", out var ctEl) && ctEl.ValueKind != JsonValueKind.Null)
                    {
                        if (ctEl.ValueKind == JsonValueKind.Number && ctEl.TryGetInt64(out long parsed))
                        {
                            clientTime = parsed;
                        }
                        else if (ctEl.ValueKind == JsonValueKind.Number && ctEl.TryGetDouble(out double d) && double.IsFinite(d))
                        {
                            clientTime = (long)d;
                        }
                        else
                        {
                            conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Invalid 'clientTime' value."));
                            return (currentSession, currentPlayerId);
                        }
                    }

                    long serverTime = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                    conn.Enqueue(ProtocolJson.SerializeToUtf8Bytes(new PongMessage(clientTime, serverTime)));
                    return (currentSession, currentPlayerId);
                }

                case "create_lobby":
                {
                    if (!TryReadOptionalString(root, "playerName", out string? playerName) ||
                        !TryReadOptionalString(root, "playerId", out string? requestedPlayerId) ||
                        !TryReadOptionalInt32(root, "seed", out int? requestedSeed) ||
                        !TryReadOptionalString(root, "mapSize", out string? requestedMapSize))
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Invalid 'create_lobby' payload."));
                        return (currentSession, currentPlayerId);
                    }

                    string mapSizeId = string.IsNullOrWhiteSpace(requestedMapSize)
                        ? World.WorldGenerator.DefaultMapSizeId
                        : requestedMapSize.Trim().ToLowerInvariant();
                    if (!Registry.TryGetMapSize(mapSizeId, out _))
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, $"Unknown mapSize '{requestedMapSize}'."));
                        return (currentSession, currentPlayerId);
                    }

                    if (currentSession is not null && currentPlayerId is not null)
                    {
                        await currentSession.RemovePlayerAsync(currentPlayerId, conn, onlyIfSameConnection: true).ConfigureAwait(false);
                        currentSession = null;
                        currentPlayerId = null;
                    }

                    string playerId = NormalizeOrGeneratePlayerId(requestedPlayerId);
                    int seed = requestedSeed ?? Random.Shared.Next();
                    LobbySession newSession = CreateRoom(seed, mapSizeId);

                    var joinResult = await newSession.JoinAsync(playerId, playerName, conn).ConfigureAwait(false);
                    if (joinResult.Status != JoinStatus.Joined)
                    {
                        await RemoveRoomAsync(newSession.RoomCode).ConfigureAwait(false);
                        return (null, null);
                    }

                    return (newSession, playerId);
                }

                case "join_lobby":
                {
                    if (!TryReadOptionalString(root, "roomCode", out string? rawRoomCode) ||
                        !TryReadOptionalString(root, "playerName", out string? playerName) ||
                        !TryReadOptionalString(root, "playerId", out string? requestedPlayerId))
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Invalid 'join_lobby' payload."));
                        return (currentSession, currentPlayerId);
                    }

                    if (!TryGetRoom(rawRoomCode, out var targetSession))
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.RoomNotFound, "Room not found."));
                        return (currentSession, currentPlayerId);
                    }

                    string playerId = NormalizeOrGeneratePlayerId(requestedPlayerId);

                    if (currentSession is not null && currentPlayerId is not null &&
                        (!ReferenceEquals(currentSession, targetSession) ||
                         !string.Equals(currentPlayerId, playerId, StringComparison.Ordinal)))
                    {
                        await currentSession.RemovePlayerAsync(currentPlayerId, conn, onlyIfSameConnection: true).ConfigureAwait(false);
                        currentSession = null;
                        currentPlayerId = null;
                    }

                    var joinResult = await targetSession.JoinAsync(playerId, playerName, conn).ConfigureAwait(false);
                    if (joinResult.Status == JoinStatus.Joined)
                        return (targetSession, playerId);

                    if (joinResult.Status == JoinStatus.RoomClosed)
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.RoomNotFound, "Room not found."));

                    return (null, null);
                }

                case "start_game":
                {
                    if (currentSession is null || currentPlayerId is null)
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.Unauthorized, "Not currently in a lobby."));
                        return (currentSession, currentPlayerId);
                    }

                    await currentSession.StartGameAsync(currentPlayerId, conn).ConfigureAwait(false);
                    return (currentSession, currentPlayerId);
                }

                case "action":
                {
                    if (currentSession is null || currentPlayerId is null)
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.Unauthorized, "Not currently in a lobby."));
                        return (currentSession, currentPlayerId);
                    }

                    long reqId = 0;
                    if (root.TryGetProperty("reqId", out var reqEl) && reqEl.ValueKind != JsonValueKind.Null)
                    {
                        if (reqEl.ValueKind != JsonValueKind.Number || !reqEl.TryGetInt64(out reqId))
                        {
                            conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Invalid 'reqId' in action message."));
                            return (currentSession, currentPlayerId);
                        }
                    }

                    if (!root.TryGetProperty("action", out var actionEl) ||
                        actionEl.ValueKind != JsonValueKind.Object ||
                        !actionEl.TryGetProperty("kind", out var kindEl) ||
                        kindEl.ValueKind != JsonValueKind.String)
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Action message must contain an 'action' object with a string 'kind'."));
                        return (currentSession, currentPlayerId);
                    }

                    string? kind = kindEl.GetString();
                    if (string.IsNullOrWhiteSpace(kind))
                    {
                        conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, "Action 'kind' cannot be empty."));
                        return (currentSession, currentPlayerId);
                    }

                    await currentSession.HandleActionAsync(currentPlayerId, conn, reqId, kind, actionEl).ConfigureAwait(false);
                    return (currentSession, currentPlayerId);
                }

                case "leave_lobby":
                {
                    if (currentSession is not null && currentPlayerId is not null)
                    {
                        await currentSession.RemovePlayerAsync(currentPlayerId, conn, onlyIfSameConnection: true).ConfigureAwait(false);
                    }
                    return (null, null);
                }

                default:
                {
                    conn.Enqueue(ProtocolSnapshot.SerializeError(ProtocolErrors.InvalidMessage, $"Unknown message type '{msgType}'."));
                    return (currentSession, currentPlayerId);
                }
            }
        }
    }

    private LobbySession CreateRoom(int seed, string mapSizeId = World.WorldGenerator.DefaultMapSizeId)
    {
        lock (_createLock)
        {
            for (int attempt = 0; attempt < 256; attempt++)
            {
                string code = GenerateRoomCode();
                if (!_rooms.ContainsKey(code))
                {
                    var session = new LobbySession(code, seed, mapSizeId, Registry, RemoveRoomAsync);
                    if (_rooms.TryAdd(code, session))
                        return session;
                }
            }

            throw new InvalidOperationException("Unable to allocate a unique room code.");
        }
    }

    private async Task RemoveRoomAsync(string roomCode)
    {
        if (_rooms.TryRemove(roomCode, out var session))
        {
            await session.DisposeAsync().ConfigureAwait(false);
        }
    }

    private static string GenerateRoomCode()
    {
        Span<char> chars = stackalloc char[RoomCodeLength];
        for (int i = 0; i < RoomCodeLength; i++)
        {
            chars[i] = RoomCodeAlphabet[Random.Shared.Next(RoomCodeAlphabet.Length)];
        }
        return new string(chars);
    }

    private static string NormalizeOrGeneratePlayerId(string? rawPlayerId)
    {
        string trimmed = (rawPlayerId ?? string.Empty).Trim();
        return trimmed.Length > 0 ? trimmed : Guid.NewGuid().ToString("N")[..12];
    }

    private static bool TryReadOptionalString(JsonElement obj, string propertyName, out string? value)
    {
        value = null;
        if (!obj.TryGetProperty(propertyName, out var el) || el.ValueKind == JsonValueKind.Null)
            return true;

        if (el.ValueKind != JsonValueKind.String)
            return false;

        value = el.GetString();
        return true;
    }

    private static bool TryReadOptionalInt32(JsonElement obj, string propertyName, out int? value)
    {
        value = null;
        if (!obj.TryGetProperty(propertyName, out var el) || el.ValueKind == JsonValueKind.Null)
            return true;

        if (el.ValueKind == JsonValueKind.Number && el.TryGetInt32(out int parsed))
        {
            value = parsed;
            return true;
        }

        return false;
    }

    public async ValueTask DisposeAsync()
    {
        var keys = _rooms.Keys.ToArray();
        foreach (string key in keys)
        {
            if (_rooms.TryRemove(key, out var session))
            {
                await session.DisposeAsync().ConfigureAwait(false);
            }
        }
    }
}
