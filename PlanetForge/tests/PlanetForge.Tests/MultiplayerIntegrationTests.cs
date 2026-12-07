using System.Collections.Concurrent;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using PlanetForge.Core.Content;
using PlanetForge.Core.Multiplayer;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class MultiplayerIntegrationTests
{
    private const string Suite = "MultiplayerIntegrationTests";

    private sealed class TestWsClient : IAsyncDisposable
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

        private TestWsClient(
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

        public static TestWsClient ConnectInMemory(LobbyManager manager)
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
            return new TestWsClient(clientWs, clientStream, serverStream, serverTask);
        }

        public static async Task<TestWsClient> ConnectLiveAsync(Uri wsUri, CancellationToken ct = default)
        {
            var clientWs = new ClientWebSocket();
            await clientWs.ConnectAsync(wsUri, ct).ConfigureAwait(false);
            return new TestWsClient(clientWs, null, null, Task.CompletedTask);
        }

        public WebSocketState State => _clientSocket.State;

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

    public static void Register(TestRunner runner)
    {
        runner.AddAsync(Suite, "Lobby accepts 6 players, rejects 7th with LOBBY_FULL, and rejects unknown rooms", async () =>
        {
            await using var manager = new LobbyManager();
            var clients = new List<TestWsClient>();

            try
            {
                var host = TestWsClient.ConnectInMemory(manager);
                clients.Add(host);

                await host.SendJsonAsync(new { type = "create_lobby", playerName = "Host", seed = 12345, playerId = "p0" });
                var hostWelcome = await host.WaitForTypeAsync("welcome");
                Assert.Equal(0, hostWelcome.GetProperty("seat").GetInt32());
                string roomCode = hostWelcome.GetProperty("roomCode").GetString()!;
                Assert.Equal(5, roomCode.Length);

                for (int i = 1; i < 6; i++)
                {
                    var joiner = TestWsClient.ConnectInMemory(manager);
                    clients.Add(joiner);
                    await joiner.SendJsonAsync(new
                    {
                        type = "join_lobby",
                        roomCode,
                        playerName = $"Bot-{i}",
                        playerId = $"p{i}"
                    });
                    var welcome = await joiner.WaitForTypeAsync("welcome");
                    Assert.Equal(i, welcome.GetProperty("seat").GetInt32());
                }

                var fullLobby = await host.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "lobby_state" &&
                         m.GetProperty("players").GetArrayLength() == 6,
                    description: "lobby_state with 6 players");
                Assert.Equal(6, fullLobby.GetProperty("maxPlayers").GetInt32());

                Assert.True(manager.TryGetRoom(roomCode, out var session));
                Assert.Equal(6, session.PlayerCount);

                // 7th player must be rejected with LOBBY_FULL
                var seventh = TestWsClient.ConnectInMemory(manager);
                clients.Add(seventh);
                await seventh.SendJsonAsync(new
                {
                    type = "join_lobby",
                    roomCode,
                    playerName = "Seventh",
                    playerId = "p6"
                });

                var err = await seventh.WaitForTypeAsync("error");
                Assert.Equal(ProtocolErrors.LobbyFull, err.GetProperty("code").GetString());
                Assert.Equal(6, session.PlayerCount);

                // Unknown room returns ROOM_NOT_FOUND
                var stray = TestWsClient.ConnectInMemory(manager);
                clients.Add(stray);
                await stray.SendJsonAsync(new { type = "join_lobby", roomCode = "ZZZZZ", playerName = "Stray" });
                var notFound = await stray.WaitForTypeAsync("error");
                Assert.Equal(ProtocolErrors.RoomNotFound, notFound.GetProperty("code").GetString());
            }
            finally
            {
                foreach (var c in clients)
                    await c.DisposeAsync();
            }
        });

        runner.AddAsync(Suite, "Concurrent join burst (2 existing + 8 simultaneous) accepts exactly 6 and rejects 4 with LOBBY_FULL", async () =>
        {
            await using var manager = new LobbyManager();
            var clients = new List<TestWsClient>();

            try
            {
                var c0 = TestWsClient.ConnectInMemory(manager);
                var c1 = TestWsClient.ConnectInMemory(manager);
                clients.Add(c0);
                clients.Add(c1);

                await c0.SendJsonAsync(new { type = "create_lobby", playerName = "Host", seed = 555 });
                string roomCode = (await c0.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

                await c1.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "Ally" });
                await c1.WaitForTypeAsync("welcome");

                var burstClients = new TestWsClient[8];
                for (int i = 0; i < 8; i++)
                {
                    burstClients[i] = TestWsClient.ConnectInMemory(manager);
                    clients.Add(burstClients[i]);
                }

                var joinTasks = burstClients.Select((client, idx) => Task.Run(async () =>
                {
                    await client.SendJsonAsync(new
                    {
                        type = "join_lobby",
                        roomCode,
                        playerName = $"Burst-{idx}",
                        playerId = $"burst_{idx}"
                    });

                    var msg = await client.WaitForMessageAsync(
                        m =>
                        {
                            string? t = m.GetProperty("type").GetString();
                            return t == "welcome" || t == "error";
                        },
                        timeoutMs: 6000,
                        description: $"burst_{idx} outcome");
                    return msg;
                })).ToArray();

                var outcomes = await Task.WhenAll(joinTasks);

                int accepted = 0;
                int rejected = 0;
                foreach (var msg in outcomes)
                {
                    string? type = msg.GetProperty("type").GetString();
                    if (type == "welcome")
                    {
                        accepted++;
                    }
                    else
                    {
                        Assert.Equal("error", type);
                        Assert.Equal(ProtocolErrors.LobbyFull, msg.GetProperty("code").GetString());
                        rejected++;
                    }
                }

                Assert.Equal(4, accepted);
                Assert.Equal(4, rejected);
                Assert.True(manager.TryGetRoom(roomCode, out var session));
                Assert.Equal(6, session.PlayerCount);
            }
            finally
            {
                foreach (var c in clients)
                    await c.DisposeAsync();
            }
        });

        runner.AddAsync(Suite, "Host transfer on leave/disconnect, non-host start rejection, mid-game join, and reconnect", async () =>
        {
            await using var manager = new LobbyManager();
            var clients = new List<TestWsClient>();

            try
            {
                var host = TestWsClient.ConnectInMemory(manager);
                var p1 = TestWsClient.ConnectInMemory(manager);
                var p2 = TestWsClient.ConnectInMemory(manager);
                clients.AddRange([host, p1, p2]);

                await host.SendJsonAsync(new { type = "create_lobby", playerName = "Host", seed = 777, playerId = "id_host" });
                string roomCode = (await host.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

                await p1.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "P1", playerId = "id_p1" });
                await p1.WaitForTypeAsync("welcome");

                await p2.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "P2", playerId = "id_p2" });
                await p2.WaitForTypeAsync("welcome");

                // Non-host cannot start_game
                await p1.SendJsonAsync(new { type = "start_game" });
                var unauth = await p1.WaitForTypeAsync("error");
                Assert.Equal(ProtocolErrors.Unauthorized, unauth.GetProperty("code").GetString());

                // Host disconnects -> HostSeat transfers to lowest remaining seat (1)
                await host.DisposeAsync();
                var transferredLobby = await p1.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "lobby_state" &&
                         m.GetProperty("hostSeat").GetInt32() == 1 &&
                         m.GetProperty("players").GetArrayLength() == 2,
                    description: "host transfer to seat 1");
                Assert.Equal(1, transferredLobby.GetProperty("hostSeat").GetInt32());

                // New host starts game
                await p1.SendJsonAsync(new { type = "start_game" });
                var p1Start = await p1.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                Assert.True(p1Start.GetProperty("exploredRleB64").GetString()!.Length > 0);
                var p2Start = await p2.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                Assert.True(p2Start.GetProperty("exploredRleB64").GetString()!.Length > 0);

                // Fill up to 6 players mid-game (4 more players)
                for (int k = 3; k <= 6; k++)
                {
                    var mid = TestWsClient.ConnectInMemory(manager);
                    clients.Add(mid);
                    await mid.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = $"Mid-{k}", playerId = $"id_mid_{k}" });
                    var midWelcome = await mid.WaitForTypeAsync("welcome");
                    var midLobby = await mid.WaitForTypeAsync("lobby_state");
                    var midState = await mid.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

                    Assert.Equal(roomCode, midWelcome.GetProperty("roomCode").GetString());
                    Assert.Equal("playing", midLobby.GetProperty("phase").GetString());
                    Assert.True(midState.GetProperty("exploredRleB64").GetString()!.Length > 0);
                }

                Assert.True(manager.TryGetRoom(roomCode, out var session));
                Assert.Equal(6, session.PlayerCount);

                // Reconnect id_p2 on a fresh socket even when room is at 6/6 players
                var p2Reconnect = TestWsClient.ConnectInMemory(manager);
                clients.Add(p2Reconnect);
                await p2Reconnect.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "P2-Back", playerId = "id_p2" });

                var recWelcome = await p2Reconnect.WaitForTypeAsync("welcome");
                Assert.Equal(2, recWelcome.GetProperty("seat").GetInt32());
                var recState = await p2Reconnect.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
                Assert.True(recState.GetProperty("exploredRleB64").GetString()!.Length > 0);
                Assert.Equal(6, session.PlayerCount);
            }
            finally
            {
                foreach (var c in clients)
                    await c.DisposeAsync();
            }
        });

        runner.AddAsync(Suite, "Full 6-client synchronization: exploration, mining, belt placement, workbench rejection, and goal delivery", async () =>
        {
            await using var manager = new LobbyManager();
            var clients = new TestWsClient[6];

            try
            {
                for (int i = 0; i < 6; i++)
                    clients[i] = TestWsClient.ConnectInMemory(manager);

                await clients[0].SendJsonAsync(new { type = "create_lobby", playerName = "Client-1", seed = 12345, playerId = "c0", mapSize = "small" });
                string roomCode = (await clients[0].WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;

                for (int i = 1; i < 6; i++)
                {
                    await clients[i].SendJsonAsync(new { type = "join_lobby", roomCode, playerName = $"Client-{i + 1}", playerId = $"c{i}" });
                    await clients[i].WaitForTypeAsync("welcome");
                }

                await clients[0].SendJsonAsync(new { type = "start_game" });
                var initStates = new JsonElement[6];
                for (int i = 0; i < 6; i++)
                {
                    initStates[i] = await clients[i].WaitForGameStateAsync(
                        m => m.GetProperty("phase").GetString() == "playing",
                        description: $"client {i} initial game_state");
                    Assert.False(initStates[i].TryGetProperty("biomesB64", out _), "biomesB64 must not be sent in V3.");
                    Assert.False(initStates[i].TryGetProperty("sharedInventory", out _), "sharedInventory must be absent in V3.");
                    Assert.False(initStates[i].GetProperty("hubPlaced").GetBoolean(), "hubPlaced must be false at game start.");
                    Assert.Equal(JsonValueKind.Null, initStates[i].GetProperty("hubX").ValueKind);
                    Assert.Equal(JsonValueKind.Null, initStates[i].GetProperty("hubY").ValueKind);
                    Assert.Equal("small", initStates[i].GetProperty("mapSizeId").GetString());
                    Assert.Equal(200, initStates[i].GetProperty("mapWidth").GetInt32());
                    Assert.True(initStates[i].GetProperty("exploredRleB64").GetString()!.Length > 0);
                    Assert.Equal(6, initStates[i].GetProperty("players").GetArrayLength());
                }

                int spawnX = initStates[0].GetProperty("spawnX").GetInt32();
                int spawnY = initStates[0].GetProperty("spawnY").GetInt32();
                long initialRev = initStates[0].GetProperty("exploredRev").GetInt64();
                long reqCounter = 100;

                // 0. Before Hub placement: Workbench-only recipe fails with WORKBENCH_OUT_OF_RANGE and deliver_goal fails with HUB_NOT_PLACED
                var probeState = GameState.Create(1, "small");
                var wbRecipe = probeState.Registry.ManualRecipes.First(r => r.RequiresWorkbench && probeState.IsManualRecipeUnlocked(r));
                long craftReq = reqCounter++;
                await clients[3].SendJsonAsync(new { type = "action", reqId = craftReq, action = new { kind = "craft_manual", recipeId = wbRecipe.Id, amount = 1 } });
                var craftRes = await clients[3].WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == craftReq);
                Assert.False(craftRes.GetProperty("ok").GetBoolean());
                Assert.Equal("WORKBENCH_OUT_OF_RANGE", craftRes.GetProperty("errorCode").GetString());

                long preHubDelivReq = reqCounter++;
                await clients[4].SendJsonAsync(new { type = "action", reqId = preHubDelivReq, action = new { kind = "deliver_goal", itemId = "iron_plate", amount = 1 } });
                var preHubDelivRes = await clients[4].WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == preHubDelivReq);
                Assert.False(preHubDelivRes.GetProperty("ok").GetBoolean());
                Assert.Equal("HUB_NOT_PLACED", preHubDelivRes.GetProperty("errorCode").GetString());

                // Client 0 places the 3x3 Expedition Hub on the mine-free spawn pad
                long hubReq = reqCounter++;
                await clients[0].SendJsonAsync(new { type = "action", reqId = hubReq, action = new { kind = "place_hub", x = spawnX - 1, y = spawnY - 1 } });
                var hubRes = await clients[0].WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == hubReq);
                Assert.True(hubRes.GetProperty("ok").GetBoolean(), hubRes.GetProperty("message").GetString());

                int hubX = spawnX;
                int hubY = spawnY;

                foreach (var mine in initStates[0].GetProperty("mines").EnumerateArray())
                {
                    Assert.True(mine.GetProperty("infinite").GetBoolean(), "All mines are infinite.");
                    double mul = mine.GetProperty("purityMul").GetDouble();
                    Assert.True(mul == 0.5 || mul == 1.0 || mul == 2.0, $"Unexpected purityMul {mul}.");
                }

                // 1. Client 2 explores West/North -> exploredRev advances on every client
                for (int step = 0; step < 5; step++)
                {
                    await clients[1].SendJsonAsync(new
                    {
                        type = "action",
                        reqId = step + 1,
                        action = new { kind = "move", dx = -1.2, dy = -0.8 }
                    });
                    var res = await clients[1].WaitForMessageAsync(
                        m => m.GetProperty("type").GetString() == "action_result" &&
                             m.GetProperty("reqId").GetInt64() == step + 1);
                    Assert.True(res.GetProperty("ok").GetBoolean());
                }

                for (int i = 0; i < 6; i++)
                {
                    await clients[i].WaitForGameStateAsync(
                        m =>
                        {
                            if (m.GetProperty("exploredRev").GetInt64() <= initialRev) return false;
                            foreach (var p in m.GetProperty("players").EnumerateArray())
                            {
                                if (p.GetProperty("playerId").GetString() == "c1")
                                    return p.GetProperty("x").GetDouble() < hubX - 4.0;
                            }
                            return false;
                        },
                        description: $"client {i} explored sync");
                }

                // 2. Client 3 walks to nearest Tier-1 mine, mines 1 ore, and places a Belt Mk1
                JsonElement targetMine = default;
                double bestDist = double.MaxValue;
                var mineSet = new HashSet<(int, int)>();
                foreach (var mine in initStates[0].GetProperty("mines").EnumerateArray())
                {
                    int mx = mine.GetProperty("x").GetInt32();
                    int my = mine.GetProperty("y").GetInt32();
                    mineSet.Add((mx, my));
                    string oreId = mine.GetProperty("oreId").GetString()!;
                    if (oreId != "iron_ore" && oreId != "copper_ore") continue;
                    double dx = (mx + 0.5) - (hubX + 0.5);
                    double dy = (my + 0.5) - (hubY + 0.5);
                    double dist = Math.Sqrt(dx * dx + dy * dy);
                    if (dist < bestDist)
                    {
                        bestDist = dist;
                        targetMine = mine;
                    }
                }

                int mineX = targetMine.GetProperty("x").GetInt32();
                int mineY = targetMine.GetProperty("y").GetInt32();
                string mineOreId = targetMine.GetProperty("oreId").GetString()!;

                double cx = hubX + 0.5;
                double cy = hubY + 0.5;
                long c2Rev = initStates[2].GetProperty("rev").GetInt64();
                for (int step = 0; step < 80; step++)
                {
                    double remX = (mineX + 0.5) - cx;
                    double remY = (mineY + 0.5) - cy;
                    double remDist = Math.Sqrt(remX * remX + remY * remY);
                    if (remDist <= 2.2) break;

                    double moveLen = Math.Min(1.4, Math.Max(0.2, remDist - 1.5));
                    double stepDx = (remX / remDist) * moveLen;
                    double stepDy = (remY / remDist) * moveLen;
                    long reqId = reqCounter++;
                    await clients[2].SendJsonAsync(new { type = "action", reqId, action = new { kind = "move", dx = stepDx, dy = stepDy } });
                    await clients[2].WaitForMessageAsync(
                        m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == reqId);

                    var c2State = await clients[2].WaitForGameStateAsync(m =>
                    {
                        if (m.GetProperty("rev").GetInt64() <= c2Rev) return false;
                        foreach (var p in m.GetProperty("players").EnumerateArray())
                        {
                            if (p.GetProperty("playerId").GetString() == "c2")
                                return Math.Abs(p.GetProperty("x").GetDouble() - cx) > 1e-4 || Math.Abs(p.GetProperty("y").GetDouble() - cy) > 1e-4;
                        }
                        return false;
                    });
                    c2Rev = c2State.GetProperty("rev").GetInt64();
                    foreach (var p in c2State.GetProperty("players").EnumerateArray())
                    {
                        if (p.GetProperty("playerId").GetString() == "c2")
                        {
                            cx = p.GetProperty("x").GetDouble();
                            cy = p.GetProperty("y").GetDouble();
                            break;
                        }
                    }
                }

                long mineReq = reqCounter++;
                await clients[2].SendJsonAsync(new { type = "action", reqId = mineReq, action = new { kind = "mine", x = mineX, y = mineY } });
                var mineRes = await clients[2].WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == mineReq);
                Assert.True(mineRes.GetProperty("ok").GetBoolean(), mineRes.GetProperty("message").GetString());

                int placeX = hubX + 3;
                int placeY = hubY;
                while (mineSet.Contains((placeX, placeY))) placeY++;
                long placeReq = reqCounter++;
                await clients[2].SendJsonAsync(new
                {
                    type = "action",
                    reqId = placeReq,
                    action = new { kind = "place_machine", machineId = "conveyor_mk1", x = placeX, y = placeY, dir = 3 }
                });
                var placeRes = await clients[2].WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == placeReq);
                Assert.True(placeRes.GetProperty("ok").GetBoolean(), placeRes.GetProperty("message").GetString());

                // 3. Client 5 delivers 1 iron_plate to the placed Hub goal (Client 5 is at spawn within 4.5 tiles)
                long delivReq = reqCounter++;
                await clients[4].SendJsonAsync(new
                {
                    type = "action",
                    reqId = delivReq,
                    action = new { kind = "deliver_goal", itemId = "iron_plate", amount = 1 }
                });
                var delivRes = await clients[4].WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == delivReq);
                Assert.True(delivRes.GetProperty("ok").GetBoolean(), delivRes.GetProperty("message").GetString());

                for (int i = 0; i < 6; i++)
                {
                    var synced = await clients[i].WaitForGameStateAsync(
                        m => m.GetProperty("machines").GetArrayLength() == 2 &&
                             m.GetProperty("goalProgress").TryGetProperty("iron_plate", out var gp) && gp.GetInt32() == 1,
                        description: $"client {i} final synchronized state");

                    Assert.False(synced.TryGetProperty("sharedInventory", out _), "sharedInventory must stay absent.");
                    Assert.True(synced.GetProperty("hubPlaced").GetBoolean());
                    Assert.Equal(hubX, synced.GetProperty("hubX").GetInt32());
                    Assert.Equal(hubY, synced.GetProperty("hubY").GetInt32());

                    JsonElement placedBelt = default;
                    bool foundBelt = false;
                    foreach (var mach in synced.GetProperty("machines").EnumerateArray())
                    {
                        if (mach.GetProperty("machineId").GetString() == "conveyor_mk1")
                        {
                            placedBelt = mach;
                            foundBelt = true;
                        }
                    }
                    Assert.True(foundBelt);
                    Assert.Equal(placeX, placedBelt.GetProperty("x").GetInt32());
                    Assert.Equal(placeY, placedBelt.GetProperty("y").GetInt32());

                    // Personal inventories: c2 has mined ore & 23 iron_plate (placed 1 belt); c0 still has 24 iron_plate & no mined ore; c4 has 23 iron_plate (delivered 1)
                    var players = synced.GetProperty("players").EnumerateArray().ToDictionary(p => p.GetProperty("playerId").GetString()!);
                    Assert.True(players["c2"].GetProperty("inventory").GetProperty(mineOreId).GetInt32() >= 1);
                    Assert.False(players["c0"].GetProperty("inventory").TryGetProperty(mineOreId, out _));
                    Assert.Equal(24, players["c0"].GetProperty("inventory").GetProperty("iron_plate").GetInt32());
                    Assert.Equal(23, players["c4"].GetProperty("inventory").GetProperty("iron_plate").GetInt32());
                    Assert.Equal(1, synced.GetProperty("currentTier").GetInt32() >= 1 ? 1 : 0);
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

        runner.AddAsync(Suite, "Goal completion and Endless Wave synchronize across multiple clients", async () =>
        {
            var def = GameRegistry.Default;
            var tinyStage = new Dictionary<string, int>(StringComparer.Ordinal) { ["iron_plate"] = 1 };
            var m0 = def.Milestones[0];
            var customMilestones = new[] { new MilestoneDef(m0.Id, m0.Tier, m0.Index, m0.Name, m0.Description, tinyStage, m0.Unlocks) };
            var customReg = new GameRegistry(
                def.CatalogVersion, def.Biomes, def.MapSizes, def.Ores, def.Items, def.Machines, def.Recipes,
                def.ManualRecipes, customMilestones, def.StarterInventory, new GoalSpec(tinyStage));

            await using var manager = new LobbyManager(customReg);
            await using var c0 = TestWsClient.ConnectInMemory(manager);
            await using var c1 = TestWsClient.ConnectInMemory(manager);

            await c0.SendJsonAsync(new { type = "create_lobby", playerName = "Host", seed = 99 });
            string roomCode = (await c0.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;
            await c1.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "Ally" });
            await c1.WaitForTypeAsync("welcome");

            await c0.SendJsonAsync(new { type = "start_game" });
            var c0Init = await c0.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
            await c1.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

            int sx = c0Init.GetProperty("spawnX").GetInt32();
            int sy = c0Init.GetProperty("spawnY").GetInt32();
            await c0.SendJsonAsync(new { type = "action", reqId = 100, action = new { kind = "place_hub", x = sx - 1, y = sy - 1 } });
            var hubRes = await c0.WaitForMessageAsync(
                m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 100);
            Assert.True(hubRes.GetProperty("ok").GetBoolean(), hubRes.GetProperty("message").GetString());
            await c1.WaitForGameStateAsync(m => m.GetProperty("hubPlaced").GetBoolean());

            for (int req = 1; req <= 2; req++)
            {
                await c1.SendJsonAsync(new
                {
                    type = "action",
                    reqId = req,
                    action = new { kind = "deliver_goal", itemId = "iron_plate", amount = 1 }
                });
                var res = await c1.WaitForMessageAsync(
                    m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == req);
                Assert.True(res.GetProperty("ok").GetBoolean(), res.GetProperty("message").GetString());
            }

            var s0 = await c0.WaitForGameStateAsync(m => m.GetProperty("goalCompleted").GetBoolean());
            var s1 = await c1.WaitForGameStateAsync(m => m.GetProperty("goalCompleted").GetBoolean());
            Assert.True(s0.GetProperty("goalCompleted").GetBoolean());
            Assert.True(s1.GetProperty("goalCompleted").GetBoolean());
            Assert.Equal(1, s0.GetProperty("endlessWave").GetInt32());
            Assert.Equal(1, s1.GetProperty("endlessWave").GetInt32());
        });

        runner.AddAsync(Suite, "Malformed JSON, invalid action payloads, and oversized messages are handled safely without dropping socket", async () =>
        {
            await using var manager = new LobbyManager();
            await using var client = TestWsClient.ConnectInMemory(manager);

            // 1. Malformed JSON
            await client.SendRawTextAsync("{not-valid-json");
            var parseErr = await client.WaitForTypeAsync("error");
            Assert.Equal(ProtocolErrors.InvalidMessage, parseErr.GetProperty("code").GetString());
            client.ClearMessages();

            // 2. Oversized > 64KB payload
            string hugePayload = "{\"type\":\"ping\",\"pad\":\"" + new string('A', LobbyManager.MaxMessageBytes + 1024) + "\"}";
            await client.SendRawTextAsync(hugePayload);
            var sizeErr = await client.WaitForTypeAsync("error");
            Assert.Equal(ProtocolErrors.InvalidMessage, sizeErr.GetProperty("code").GetString());
            client.ClearMessages();

            // 3. Create lobby + start game, then send move with missing/string/NaN-like dx
            await client.SendJsonAsync(new { type = "create_lobby", playerName = "Tester", seed = 101 });
            await client.WaitForTypeAsync("welcome");
            await client.SendJsonAsync(new { type = "start_game" });
            await client.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

            await client.SendRawTextAsync("{\"type\":\"action\",\"reqId\":7,\"action\":{\"kind\":\"move\",\"dx\":\"NaN\",\"dy\":0}}");
            var actionErr = await client.WaitForMessageAsync(
                m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 7);
            Assert.False(actionErr.GetProperty("ok").GetBoolean());
            Assert.Equal(ProtocolErrors.InvalidAction, actionErr.GetProperty("errorCode").GetString());

            // 4. Connection still responds cleanly to ping
            await client.SendJsonAsync(new { type = "ping", clientTime = 123456 });
            var pong = await client.WaitForTypeAsync("pong");
            Assert.Equal(123456, pong.GetProperty("clientTime").GetInt64());
        });
    }

    public static async Task<int> RunLiveServerSmokeAsync(string httpBaseUrl)
    {
        Console.WriteLine($"== Live Server Smoke ({httpBaseUrl}) ==");
        var baseUri = new Uri(httpBaseUrl.TrimEnd('/') + "/");
        string wsScheme = baseUri.Scheme.Equals("https", StringComparison.OrdinalIgnoreCase) ? "wss" : "ws";
        var wsUri = new Uri($"{wsScheme}://{baseUri.Authority}/ws");

        using var http = new HttpClient { BaseAddress = baseUri, Timeout = TimeSpan.FromSeconds(5) };
        var healthResp = await http.GetAsync("/health");
        Assert.Equal(200, (int)healthResp.StatusCode, "GET /health");
        var htmlResp = await http.GetAsync("/");
        Assert.Equal(200, (int)htmlResp.StatusCode, "GET /");
        var catalogJson = await http.GetStringAsync("/api/catalog");
        using (var doc = JsonDocument.Parse(catalogJson))
        {
            Assert.True(doc.RootElement.GetProperty("biomes").GetArrayLength() >= 4, "Catalog biomes");
            Assert.True(doc.RootElement.GetProperty("recipes").GetArrayLength() >= 21, "Catalog recipes");
        }
        Console.WriteLine("  [PASS] HTTP /health, /, and /api/catalog");

        await using var c0 = await TestWsClient.ConnectLiveAsync(wsUri);
        await using var c1 = await TestWsClient.ConnectLiveAsync(wsUri);

        await c0.SendJsonAsync(new { type = "create_lobby", playerName = "LiveHost", seed = 2026 });
        string roomCode = (await c0.WaitForTypeAsync("welcome")).GetProperty("roomCode").GetString()!;
        await c1.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "LivePeer" });
        await c1.WaitForTypeAsync("welcome");

        await c0.SendJsonAsync(new { type = "start_game" });
        await c0.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
        var peerInit = await c1.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");
        string beforeExplored = peerInit.GetProperty("exploredRev").GetInt64().ToString();

        for (int step = 1; step <= 3; step++)
        {
            await c1.SendJsonAsync(new { type = "action", reqId = step, action = new { kind = "move", dx = 1.3, dy = 0.0 } });
            await c1.WaitForMessageAsync(m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == step);
        }

        var c0After = await c0.WaitForGameStateAsync(m => m.GetProperty("exploredRev").GetInt64().ToString() != beforeExplored);
        Assert.NotEqual(beforeExplored, c0After.GetProperty("exploredRev").GetInt64().ToString());
        Console.WriteLine("  [PASS] Live TCP WebSocket 2-client lobby + exploration sync");
        return 0;
    }
}

