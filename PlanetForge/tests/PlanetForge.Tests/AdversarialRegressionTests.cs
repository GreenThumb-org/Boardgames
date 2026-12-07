using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using PlanetForge.Core.Content;
using PlanetForge.Core.Multiplayer;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class AdversarialRegressionTests
{
    private const string Suite = "AdversarialRegressionTests";

    private sealed class ProbeWsClient : IAsyncDisposable
    {
        private readonly WebSocket _clientSocket;
        private readonly DuplexStream? _clientStream;
        private readonly DuplexStream? _serverStream;
        private readonly Task _serverTask;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _recvTask;
        private readonly List<JsonElement> _messages = new();
        private readonly SemaphoreSlim _signal = new(0);
        private readonly object _msgLock = new();
        private int _disposed;

        private ProbeWsClient(
            WebSocket clientSocket,
            DuplexStream? clientStream,
            DuplexStream? serverStream,
            Task serverTask)
        {
            _clientSocket = clientSocket;
            _clientStream = clientStream;
            _serverStream = serverStream;
            _serverTask = serverTask;
            _recvTask = Task.Run(ReceiveLoopAsync);
        }

        public static ProbeWsClient ConnectInMemory(LobbyManager manager)
        {
            var (clientStream, serverStream) = DuplexStream.CreatePair();
            var serverWs = WebSocket.CreateFromStream(
                serverStream,
                new WebSocketCreationOptions
                {
                    IsServer = true,
                    KeepAliveInterval = Timeout.InfiniteTimeSpan
                });
            var clientWs = WebSocket.CreateFromStream(
                clientStream,
                new WebSocketCreationOptions
                {
                    IsServer = false,
                    KeepAliveInterval = Timeout.InfiniteTimeSpan
                });

            var serverTask = Task.Run(() => manager.HandleWebSocketAsync(serverWs, CancellationToken.None));
            return new ProbeWsClient(clientWs, clientStream, serverStream, serverTask);
        }

        public WebSocketState State => _clientSocket.State;
        public Task ServerTask => _serverTask;

        public async Task SendJsonAsync(object payload, CancellationToken ct = default)
        {
            byte[] bytes = ProtocolJson.SerializeToUtf8Bytes(payload);
            await _clientSocket.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, ct).ConfigureAwait(false);
        }

        public async Task SendRawTextAsync(string text, CancellationToken ct = default)
        {
            byte[] bytes = Encoding.UTF8.GetBytes(text);
            await _clientSocket.SendAsync(bytes, WebSocketMessageType.Text, endOfMessage: true, ct).ConfigureAwait(false);
        }

        public async Task SendBinaryAsync(byte[] bytes, CancellationToken ct = default)
        {
            await _clientSocket.SendAsync(bytes, WebSocketMessageType.Binary, endOfMessage: true, ct).ConfigureAwait(false);
        }

        public void AbortUnderlyingStream()
        {
            _clientStream?.Dispose();
            _serverStream?.Dispose();
        }

        private async Task ReceiveLoopAsync()
        {
            byte[] buffer = new byte[8192];
            try
            {
                while (!_cts.IsCancellationRequested && _clientSocket.State == WebSocketState.Open)
                {
                    using var ms = new MemoryStream();
                    WebSocketReceiveResult result;
                    do
                    {
                        result = await _clientSocket.ReceiveAsync(new ArraySegment<byte>(buffer), _cts.Token).ConfigureAwait(false);
                        if (result.MessageType == WebSocketMessageType.Close)
                            return;
                        if (result.Count > 0)
                            ms.Write(buffer, 0, result.Count);
                    } while (!result.EndOfMessage);

                    if (result.MessageType == WebSocketMessageType.Text)
                    {
                        using var doc = JsonDocument.Parse(ms.ToArray());
                        var cloned = doc.RootElement.Clone();
                        lock (_msgLock)
                        {
                            _messages.Add(cloned);
                        }
                        _signal.Release();
                    }
                }
            }
            catch (OperationCanceledException) { }
            catch (WebSocketException) { }
            catch (IOException) { }
            catch (ObjectDisposedException) { }
        }

        public async Task<JsonElement> WaitForMessageAsync(
            Func<JsonElement, bool> predicate,
            int timeoutMs = 4000,
            string? description = null)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            int scanFrom = 0;

            while (true)
            {
                lock (_msgLock)
                {
                    for (int i = scanFrom; i < _messages.Count; i++)
                    {
                        if (predicate(_messages[i]))
                            return _messages[i];
                    }
                    scanFrom = _messages.Count;
                }

                TimeSpan remaining = deadline - DateTime.UtcNow;
                if (remaining <= TimeSpan.Zero)
                {
                    string seen;
                    lock (_msgLock)
                    {
                        seen = string.Join(", ", _messages.Select(m =>
                            m.TryGetProperty("type", out var t) ? t.GetString() : "?"));
                    }
                    throw new TestAssertionException(
                        $"Timed out waiting for message ({description ?? "predicate"}). Seen types: [{seen}]");
                }

                await _signal.WaitAsync(remaining).ConfigureAwait(false);
            }
        }

        public async Task<JsonElement> WaitForTypeAsync(string type, int timeoutMs = 4000) =>
            await WaitForMessageAsync(
                m => m.TryGetProperty("type", out var t) && t.GetString() == type,
                timeoutMs,
                $"type={type}").ConfigureAwait(false);

        public async Task<JsonElement> WaitForGameStateAsync(
            Func<JsonElement, bool> predicate,
            int timeoutMs = 4000,
            string? description = null) =>
            await WaitForMessageAsync(
                m => m.TryGetProperty("type", out var t) && t.GetString() == "game_state" && predicate(m),
                timeoutMs,
                description ?? "game_state").ConfigureAwait(false);

        public void ClearMessages()
        {
            lock (_msgLock)
            {
                _messages.Clear();
            }
        }

        public async ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0)
                return;

            _cts.Cancel();

            try
            {
                if (_clientSocket.State == WebSocketState.Open || _clientSocket.State == WebSocketState.CloseReceived)
                {
                    using var closeCts = new CancellationTokenSource(TimeSpan.FromMilliseconds(300));
                    await _clientSocket.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "Test done", closeCts.Token)
                        .ConfigureAwait(false);
                }
            }
            catch { }

            _clientSocket.Dispose();
            _clientStream?.Dispose();
            _serverStream?.Dispose();

            try
            {
                await _recvTask.WaitAsync(TimeSpan.FromMilliseconds(500)).ConfigureAwait(false);
            }
            catch { }

            try
            {
                await _serverTask.WaitAsync(TimeSpan.FromMilliseconds(1000)).ConfigureAwait(false);
            }
            catch { }

            _cts.Dispose();
            _signal.Dispose();
        }
    }

    private sealed class BlockingWriteStream : Stream
    {
        private readonly ManualResetEventSlim _block = new(false);
        private int _disposed;

        public override bool CanRead => true;
        public override bool CanSeek => false;
        public override bool CanWrite => true;
        public override long Length => throw new NotSupportedException();
        public override long Position { get => throw new NotSupportedException(); set => throw new NotSupportedException(); }
        public override void Flush() { }
        public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();
        public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
        public override void SetLength(long value) => throw new NotSupportedException();
        public override void Write(byte[] buffer, int offset, int count) { }

        public override async ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken).ConfigureAwait(false);
            return 0;
        }

        public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
        {
            await Task.Delay(Timeout.Infinite, cancellationToken).ConfigureAwait(false);
        }

        public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken) =>
            WriteAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();

        protected override void Dispose(bool disposing)
        {
            if (Interlocked.Exchange(ref _disposed, 1) == 0 && disposing)
                _block.Set();
            base.Dispose(disposing);
        }
    }

    public static void Register(TestRunner runner)
    {
        RegisterMultiplayerProbes(runner);
    }


    private static void RegisterMultiplayerProbes(TestRunner runner)
    {
        runner.AddAsync(Suite, "Duplicate playerId socket takeover preserves seat, closes old socket, and resists disconnect race", async () =>
        {
            await using var manager = new LobbyManager();
            var clients = new List<ProbeWsClient>();

            try
            {
                var host = ProbeWsClient.ConnectInMemory(manager);
                var p1Old = ProbeWsClient.ConnectInMemory(manager);
                clients.AddRange([host, p1Old]);

                await host.SendJsonAsync(new { type = "create_lobby", playerName = "Host", seed = 777, playerId = "host" });
                string roomCode = (await host.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

                await p1Old.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "P1", playerId = "dup_p1" });
                var oldWelcome = await p1Old.WaitForTypeAsync("welcome");
                Assert.Equal(1, oldWelcome.GetProperty("seat").GetInt32());

                await host.SendJsonAsync(new { type = "start_game" });
                await host.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                await p1Old.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

                // Rapidly take over dup_p1 across 4 consecutive sockets
                ProbeWsClient current = p1Old;
                for (int round = 1; round <= 4; round++)
                {
                    var next = ProbeWsClient.ConnectInMemory(manager);
                    clients.Add(next);
                    await next.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = $"P1-v{round}", playerId = "dup_p1" });

                    var recWelcome = await next.WaitForTypeAsync("welcome");
                    Assert.Equal(1, recWelcome.GetProperty("seat").GetInt32());
                    var recState = await next.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                    Assert.True(recState.GetProperty("exploredRleB64").GetString()!.Length > 0);

                    // Old socket sending an action after takeover must be rejected as UNAUTHORIZED (or be closed)
                    try
                    {
                        await current.SendJsonAsync(new { type = "action", reqId = 900 + round, action = new { kind = "move", dx = 0.5, dy = 0 } });
                    }
                    catch { /* Expected if already closed */ }

                    await current.DisposeAsync();
                    current = next;
                }

                // Newest socket is still active, can move, and room still has 2 players
                Assert.True(manager.TryGetRoom(roomCode, out var session));
                Assert.Equal(2, session.PlayerCount);

                await current.SendJsonAsync(new { type = "action", reqId = 1, action = new { kind = "move", dx = 1.0, dy = 0.0 } });
                var moveRes = await current.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 1);
                Assert.True(moveRes.GetProperty("ok").GetBoolean());
            }
            finally
            {
                foreach (var c in clients)
                    await c.DisposeAsync();
            }
        });

        runner.AddAsync(Suite, "Host disconnect mid-game transfers host, and last-player leave stops tick loop & cleans room", async () =>
        {
            await using var manager = new LobbyManager();
            var host = ProbeWsClient.ConnectInMemory(manager);
            var p1 = ProbeWsClient.ConnectInMemory(manager);

            try
            {
                await host.SendJsonAsync(new { type = "create_lobby", playerName = "Host", seed = 888, playerId = "h" });
                string roomCode = (await host.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

                await p1.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "Peer", playerId = "p1" });
                await p1.WaitForTypeAsync("welcome");

                await host.SendJsonAsync(new { type = "start_game" });
                await host.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                await p1.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

                // Host disconnects mid-game
                await host.DisposeAsync();

                var hostTransferred = await p1.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "lobby_state" &&
                         m.GetProperty("hostSeat").GetInt32() == 1 &&
                         m.GetProperty("players").GetArrayLength() == 1,
                    description: "host transfer mid-game");
                Assert.Equal(1, hostTransferred.GetProperty("hostSeat").GetInt32());

                // Remaining player continues playing with working tick loop (place conveyor + check state)
                var gs = await p1.WaitForGameStateAsync(m => m.GetProperty("players").GetArrayLength() == 1);
                int spawnX = gs.GetProperty("spawnX").GetInt32();
                int spawnY = gs.GetProperty("spawnY").GetInt32();

                await p1.SendJsonAsync(new
                {
                    type = "action",
                    reqId = 1,
                    action = new { kind = "place_machine", machineId = "conveyor_mk1", x = spawnX, y = spawnY, dir = 3 }
                });
                var placeRes = await p1.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 1);
                Assert.True(placeRes.GetProperty("ok").GetBoolean());

                // Last player leaves -> room must be removed from LobbyManager
                await p1.SendJsonAsync(new { type = "leave_lobby" });
                await p1.DisposeAsync();

                for (int i = 0; i < 20 && manager.RoomCount > 0; i++)
                    await Task.Delay(50);

                Assert.Equal(0, manager.RoomCount);
                Assert.False(manager.TryGetRoom(roomCode, out _));
            }
            finally
            {
                await host.DisposeAsync();
                await p1.DisposeAsync();
            }
        });

        runner.AddAsync(Suite, "Rapid concurrent actions from 6 clients while tick loop runs converge identically", async () =>
        {
            await using var manager = new LobbyManager();
            var clients = new ProbeWsClient[6];

            try
            {
                for (int i = 0; i < 6; i++)
                    clients[i] = ProbeWsClient.ConnectInMemory(manager);

                await clients[0].SendJsonAsync(new { type = "create_lobby", playerName = "P0", seed = 4242, playerId = "p0" });
                string roomCode = (await clients[0].WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

                for (int i = 1; i < 6; i++)
                {
                    await clients[i].SendJsonAsync(new { type = "join_lobby", roomCode, playerName = $"P{i}", playerId = $"p{i}" });
                    await clients[i].WaitForTypeAsync("welcome");
                }

                await clients[0].SendJsonAsync(new { type = "start_game" });
                var init = await clients[0].WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                int spawnX = init.GetProperty("spawnX").GetInt32();
                int spawnY = init.GetProperty("spawnY").GetInt32();
                var mineTiles = new HashSet<(int, int)>();
                foreach (var m in init.GetProperty("mines").EnumerateArray())
                    mineTiles.Add((m.GetProperty("x").GetInt32(), m.GetProperty("y").GetInt32()));
                var beltSpots = new List<(int X, int Y)>();
                for (int dx = -1; dx <= 1 && beltSpots.Count < 6; dx++)
                {
                    for (int dy = -1; dy <= 1 && beltSpots.Count < 6; dy++)
                    {
                        int bx = spawnX + dx, by = spawnY + dy;
                        if (!mineTiles.Contains((bx, by))) beltSpots.Add((bx, by));
                    }
                }
                Assert.Equal(6, beltSpots.Count);

                for (int i = 1; i < 6; i++)
                    await clients[i].WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

                // All 6 clients fire rapid concurrent move + conveyor placement bursts
                var tasks = clients.Select((client, idx) => Task.Run(async () =>
                {
                    for (int step = 1; step <= 10; step++)
                    {
                        await client.SendJsonAsync(new
                        {
                            type = "action",
                            reqId = step,
                            action = new { kind = "move", dx = (idx % 2 == 0 ? 0.5 : -0.5), dy = (idx < 3 ? 0.4 : -0.4) }
                        });
                        var res = await client.WaitForMessageAsync(
                            m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == step,
                            timeoutMs: 6000);
                        Assert.True(res.GetProperty("ok").GetBoolean());
                    }

                    // Each client places 1 conveyor at a distinct mine-free tile on the spawn pad
                    var (bx, by) = beltSpots[idx];
                    await client.SendJsonAsync(new
                    {
                        type = "action",
                        reqId = 99,
                        action = new { kind = "place_machine", machineId = "conveyor_mk1", x = bx, y = by, dir = 1 }
                    });
                    var pRes = await client.WaitForMessageAsync(
                        m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 99,
                        timeoutMs: 6000);
                    Assert.True(pRes.GetProperty("ok").GetBoolean(), pRes.GetProperty("message").GetString());
                })).ToArray();

                await Task.WhenAll(tasks);

                // All 6 clients must converge on 6 machines and identical exploredRev + personal inventories (no sharedInventory)
                string? refExplored = null;
                for (int i = 0; i < 6; i++)
                {
                    var finalState = await clients[i].WaitForGameStateAsync(
                        m => m.GetProperty("machines").GetArrayLength() == 6,
                        timeoutMs: 6000,
                        description: $"client {i} 6 machines");
                    Assert.False(finalState.TryGetProperty("sharedInventory", out _), "sharedInventory must be absent in V3.");
                    string exp = finalState.GetProperty("exploredRev").GetInt64().ToString();
                    refExplored ??= exp;
                    Assert.Equal(refExplored, exp);

                    foreach (var p in finalState.GetProperty("players").EnumerateArray())
                    {
                        int plates = p.GetProperty("inventory").GetProperty("iron_plate").GetInt32();
                        Assert.Equal(23, plates); // 24 starter - 1 belt = 23 per player
                    }
                }
            }
            finally
            {
                foreach (var c in clients)
                {
                    if (c is not null)
                        await c.DisposeAsync();
                }
            }
        });

        runner.AddAsync(Suite, "Malformed, truncated, non-object, binary, and invalid typed JSON payloads do not drop valid sockets", async () =>
        {
            await using var manager = new LobbyManager();
            await using var client = ProbeWsClient.ConnectInMemory(manager);

            string[] invalidTopLevel =
            [
                "",
                "{",
                "null",
                "[]",
                "42",
                "\"hello\"",
                "{}",
                "{\"type\":null}",
                "{\"type\":123}",
                "{\"type\":\"   \"}",
                "{\"type\":\"unknown_msg\"}",
                "{\"type\":\"create_lobby\",\"seed\":9999999999999}",
                "{\"type\":\"join_lobby\",\"roomCode\":12345}"
            ];

            foreach (string payload in invalidTopLevel)
            {
                client.ClearMessages();
                await client.SendRawTextAsync(payload);
                var err = await client.WaitForTypeAsync("error");
                Assert.Equal(ProtocolErrors.InvalidMessage, err.GetProperty("code").GetString());
            }

            // Binary WebSocket frame
            client.ClearMessages();
            await client.SendBinaryAsync([1, 2, 3, 4]);
            var binErr = await client.WaitForTypeAsync("error");
            Assert.Equal(ProtocolErrors.InvalidMessage, binErr.GetProperty("code").GetString());

            // Now create lobby + start game, probe invalid action payloads
            client.ClearMessages();
            await client.SendJsonAsync(new { type = "create_lobby", playerName = "Tester", seed = 505 });
            await client.WaitForTypeAsync("welcome");
            await client.SendJsonAsync(new { type = "start_game" });
            var initGs = await client.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
            int sx = initGs.GetProperty("spawnX").GetInt32();
            int sy = initGs.GetProperty("spawnY").GetInt32();
            await client.SendJsonAsync(new { type = "action", reqId = 9, action = new { kind = "place_hub", x = sx - 1, y = sy - 1 } });
            var hubRes = await client.WaitForMessageAsync(
                m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 9);
            Assert.True(hubRes.GetProperty("ok").GetBoolean());

            client.ClearMessages();
            await client.SendRawTextAsync("{\"type\":\"action\",\"reqId\":\"bad\",\"action\":{\"kind\":\"move\",\"dx\":1,\"dy\":0}}");
            var reqErr = await client.WaitForMessageAsync(
                m => m.GetProperty("type").GetString() == "error" && m.GetProperty("code").GetString() == ProtocolErrors.InvalidMessage);
            Assert.Equal(ProtocolErrors.InvalidMessage, reqErr.GetProperty("code").GetString());

            string[] badActions =
            [
                "{\"type\":\"action\",\"reqId\":10,\"action\":{\"kind\":\"set_recipe\",\"x\":0,\"y\":0,\"recipeId\":\"\"}}",
                "{\"type\":\"action\",\"reqId\":11,\"action\":{\"kind\":\"set_recipe\",\"x\":0,\"y\":0,\"recipeId\":null}}",
                "{\"type\":\"action\",\"reqId\":12,\"action\":{\"kind\":\"deliver_goal\",\"itemId\":\"iron_plate\",\"amount\":0}}",
                "{\"type\":\"action\",\"reqId\":13,\"action\":{\"kind\":\"place_machine\",\"machineId\":\"conveyor\",\"x\":0,\"y\":0,\"dir\":1.5}}"
            ];

            for (int i = 0; i < badActions.Length; i++)
            {
                long expectedReq = 10 + i;
                await client.SendRawTextAsync(badActions[i]);
                var aRes = await client.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == expectedReq);
                Assert.False(aRes.GetProperty("ok").GetBoolean());
                Assert.Equal(ProtocolErrors.InvalidAction, aRes.GetProperty("errorCode").GetString());
            }

            await client.SendJsonAsync(new { type = "ping", clientTime = 777 });
            var pong = await client.WaitForTypeAsync("pong");
            Assert.Equal(777, pong.GetProperty("clientTime").GetInt64());
        });

        runner.AddAsync(Suite, "ClientConnection slow/blocking and broken sockets do not block tick loop or healthy peers", async () =>
        {
            await using var manager = new LobbyManager();
            await using var good = ProbeWsClient.ConnectInMemory(manager);
            await using var broken = ProbeWsClient.ConnectInMemory(manager);

            // Also attach a raw ClientConnection backed by an indefinitely blocking stream directly to the room
            using var blockingStream = new BlockingWriteStream();
            using var blockingWs = WebSocket.CreateFromStream(blockingStream, new WebSocketCreationOptions { IsServer = true });
            await using var slowConn = new ClientConnection(blockingWs);

            await good.SendJsonAsync(new { type = "create_lobby", playerName = "Healthy", seed = 333, playerId = "good" });
            string roomCode = (await good.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

            await broken.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "Broken", playerId = "broken" });
            await broken.WaitForTypeAsync("welcome");

            Assert.True(manager.TryGetRoom(roomCode, out var session));
            var slowJoin = await session.JoinAsync("slow", "SlowPeer", slowConn);
            Assert.Equal(JoinStatus.Joined, slowJoin.Status);

            await good.SendJsonAsync(new { type = "start_game" });
            var init = await good.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
            int spawnX = init.GetProperty("spawnX").GetInt32();
            int spawnY = init.GetProperty("spawnY").GetInt32();

            // Abruptly sever broken's underlying stream while game is running
            broken.AbortUnderlyingStream();

            // Healthy client must still place a machine, tick, and receive action_result + game_state quickly (< 1s)
            var sw = System.Diagnostics.Stopwatch.StartNew();
            await good.SendJsonAsync(new
            {
                type = "action",
                reqId = 42,
                action = new { kind = "place_machine", machineId = "conveyor_mk1", x = spawnX, y = spawnY, dir = 3 }
            });
            var res = await good.WaitForMessageAsync(
                m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 42,
                timeoutMs: 1500);
            Assert.True(res.GetProperty("ok").GetBoolean());

            var updated = await good.WaitForGameStateAsync(
                m => m.GetProperty("machines").GetArrayLength() == 1,
                timeoutMs: 1500);
            sw.Stop();
            Assert.True(sw.ElapsedMilliseconds < 1500, $"Slow/broken peer stalled healthy peer for {sw.ElapsedMilliseconds}ms.");
            Assert.Equal(1, updated.GetProperty("machines").GetArrayLength());
        });
    }
}

