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
        RegisterWorldGenProbes(runner);
        RegisterFactoryProbes(runner);
        RegisterMultiplayerProbes(runner);
    }

    private static void RegisterWorldGenProbes(TestRunner runner)
    {
        runner.Add(Suite, "WorldGen extreme seeds (0, MinValue, MaxValue, -1) and custom map sizes", () =>
        {
            int[] extremeSeeds = [0, int.MinValue, int.MaxValue, -1, 1];
            var signatures = new HashSet<string>(StringComparer.Ordinal);

            foreach (int seed in extremeSeeds)
            {
                var map = WorldGenerator.Generate(seed);
                Assert.Equal(48, map.Width);
                Assert.Equal(48, map.Height);
                Assert.InRange(map.Mines.Count, 14, 24, $"Seed {seed} mine count out of range.");

                var biomeSet = new HashSet<byte>();
                for (int i = 0; i < map.Biomes.Length; i++)
                    biomeSet.Add(map.Biomes[i]);
                Assert.Equal(4, biomeSet.Count, $"Seed {seed} missing biomes.");

                foreach (var mine in map.Mines)
                {
                    Assert.True(map.InBounds(mine.X, mine.Y));
                    Assert.False(map.IsHubPad(mine.X, mine.Y), $"Seed {seed} mine inside 3x3 Hub pad.");
                    Assert.True(mine.MaxOre > 0 && mine.RemainingOre == mine.MaxOre);
                }

                string sig = string.Join(";", map.Mines.Select(m => $"{m.X},{m.Y}:{m.OreId}:{m.MaxOre}"));
                Assert.True(signatures.Add(sig), $"Extreme seed {seed} collided with another seed's layout.");
            }

            // Custom map sizes: min (8x8), boundary (24x24, 26x26), non-square (24x64, 64x24), large (96x96)
            (int W, int H)[] sizes = [(8, 8), (16, 16), (24, 24), (26, 26), (24, 64), (64, 24), (96, 96)];
            foreach (var (w, h) in sizes)
            {
                var custom = WorldGenerator.Generate(int.MinValue, width: w, height: h);
                Assert.Equal(w, custom.Width);
                Assert.Equal(h, custom.Height);
                Assert.Equal(w / 2, custom.HubX);
                Assert.Equal(h / 2, custom.HubY);

                int upperBound = Math.Max(1, (w * h) / 64);
                Assert.InRange(custom.Mines.Count, 1, upperBound, $"Size {w}x{h} mines out of upper bound {upperBound}.");
                if (w >= 26 && h >= 26)
                    Assert.True(custom.Mines.Count >= 10, $"Size {w}x{h} expected >= 10 mines, got {custom.Mines.Count}.");

                var biomeSet = new HashSet<byte>(custom.Biomes);
                Assert.Equal(4, biomeSet.Count, $"Size {w}x{h} missing biomes.");

                foreach (var mine in custom.Mines)
                {
                    Assert.True(custom.InBounds(mine.X, mine.Y));
                    Assert.False(custom.IsHubPad(mine.X, mine.Y), $"Size {w}x{h} mine on 3x3 Hub pad.");
                }
            }

            // Sizes < 8 rejected
            Assert.Throws<ArgumentOutOfRangeException>(() => WorldGenerator.Generate(1, width: 7, height: 8));
            Assert.Throws<ArgumentOutOfRangeException>(() => WorldGenerator.Generate(1, width: 8, height: 7));
            Assert.Throws<ArgumentOutOfRangeException>(() => WorldGenerator.Generate(1, width: 0, height: 16));
        });

        runner.Add(Suite, "Mine depletion clamps partial yield down to 0 for both manual drill and auto-extractor", () =>
        {
            var biomes = new byte[16 * 16];
            var explored = new bool[16 * 16];
            var manualMine = new OreMine("m1", 9, 8, "iron_ore", 6);
            var autoMine = new OreMine("m2", 6, 8, "iron_ore", 3);
            var world = new WorldMap(16, 16, 8, 8, 1, biomes, explored, [manualMine, autoMine]);
            var state = new GameState(world);
            state.AddOrReconnectPlayer("p1", "Miner", 0);

            // Upgrade drill to Mk2 (yield = 2) -> mine 4 -> remaining 2 -> mine again with yield 2 -> remaining 0
            // Also test Mk4 drill (yield = 4) when remaining = 3 -> clamps to 3
            state.DrillTier = 4;
            var s1 = SimulationEngine.Mine(state, "p1", 9, 8, 1000);
            Assert.True(s1.Ok);
            Assert.Equal(2, manualMine.RemainingOre);

            int invBeforePartial = state.GetInventoryCount("iron_ore");
            var s2 = SimulationEngine.Mine(state, "p1", 9, 8, 2000);
            Assert.True(s2.Ok);
            Assert.Equal(0, manualMine.RemainingOre);
            Assert.Equal(invBeforePartial + 2, state.GetInventoryCount("iron_ore"));

            var s3 = SimulationEngine.Mine(state, "p1", 9, 8, 3000);
            Assert.False(s3.Ok);
            Assert.Equal(0, manualMine.RemainingOre);

            // Auto-extractor depletes down to 0 and enters DEPLETED stall
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "extractor", 6, 8, 1).Ok);
            for (int t = 0; t < 40; t++)
                SimulationEngine.Tick(state, 100);

            Assert.Equal(0, autoMine.RemainingOre);
            Assert.Equal(3, state.Machines[(6, 8)].GetOutputCount("iron_ore"));
            Assert.Equal("DEPLETED", state.Machines[(6, 8)].StalledReason);
        });
    }

    private static void RegisterFactoryProbes(TestRunner runner)
    {
        runner.Add(Suite, "Conveyor 4-cycle loops and single-hop-per-tick across all 4 cardinal directions conserve items", () =>
        {
            var biomes = new byte[24 * 24];
            var explored = new bool[24 * 24];
            var world = new WorldMap(24, 24, 12, 12, 1, biomes, explored, Array.Empty<OreMine>());
            var state = new GameState(world);
            state.AddOrReconnectPlayer("p1", "Builder", 0);
            state.AddInventory("iron_plate", 50);

            // 2x2 conveyor loop: (4,4)->E, (5,4)->S, (5,5)->W, (4,5)->N
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 4, 4, 1).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 5, 4, 2).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 5, 5, 3).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 4, 5, 0).Ok);

            // Test 1: 1 item circulating for 50 cycles (200 ticks of 100ms)
            state.Machines[(4, 4)].AddOutput("iron_ore", 1);
            for (int t = 0; t < 200; t++)
            {
                SimulationEngine.Tick(state, 100);
                int total = state.Machines[(4, 4)].GetTotalOutputCount()
                          + state.Machines[(5, 4)].GetTotalOutputCount()
                          + state.Machines[(5, 5)].GetTotalOutputCount()
                          + state.Machines[(4, 5)].GetTotalOutputCount();
                Assert.Equal(1, total, $"Tick {t}: item lost or duplicated in 4-conveyor cycle.");
            }

            // Test 2: 3 items in 4-conveyor cycle
            state.Machines[(5, 4)].AddOutput("copper_ore", 1);
            state.Machines[(5, 5)].AddOutput("silicon_ore", 1);
            for (int t = 0; t < 100; t++)
            {
                SimulationEngine.Tick(state, 100);
                int total = state.Machines[(4, 4)].GetTotalOutputCount()
                          + state.Machines[(5, 4)].GetTotalOutputCount()
                          + state.Machines[(5, 5)].GetTotalOutputCount()
                          + state.Machines[(4, 5)].GetTotalOutputCount();
                Assert.Equal(3, total, $"Tick {t}: 3-item loop conservation failed.");
            }

            // Test 3: 4 items (full loop) remains deadlocked without item loss
            foreach (var pos in new[] { (4, 4), (5, 4), (5, 5), (4, 5) })
            {
                if (state.Machines[pos].GetTotalOutputCount() == 0)
                    state.Machines[pos].AddOutput("titanium_ore", 1);
            }
            for (int t = 0; t < 40; t++)
            {
                SimulationEngine.Tick(state, 100);
                int total = state.Machines[(4, 4)].GetTotalOutputCount()
                          + state.Machines[(5, 4)].GetTotalOutputCount()
                          + state.Machines[(5, 5)].GetTotalOutputCount()
                          + state.Machines[(4, 5)].GetTotalOutputCount();
                Assert.Equal(4, total, $"Tick {t}: full-loop conservation failed.");
            }

            // Test 4: Single-hop per tick even with huge dtMs=1000 in North and West directions
            // Chain pointing North: (16,16)->N (16,15)->N (16,14)->N
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 16, 16, 0).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 16, 15, 0).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 16, 14, 0).Ok);
            state.Machines[(16, 16)].AddOutput("iron_ingot", 1);

            SimulationEngine.Tick(state, 1000);
            Assert.Equal(0, state.Machines[(16, 16)].GetTotalOutputCount());
            Assert.Equal(1, state.Machines[(16, 15)].GetOutputCount("iron_ingot"));
            Assert.Equal(0, state.Machines[(16, 14)].GetTotalOutputCount());

            // Chain pointing West: (20,16)->W (19,16)->W (18,16)->W
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 20, 16, 3).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 19, 16, 3).Ok);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 18, 16, 3).Ok);
            state.Machines[(20, 16)].AddOutput("copper_ingot", 1);

            SimulationEngine.Tick(state, 1000);
            Assert.Equal(0, state.Machines[(20, 16)].GetTotalOutputCount());
            Assert.Equal(1, state.Machines[(19, 16)].GetOutputCount("copper_ingot"));
            Assert.Equal(0, state.Machines[(18, 16)].GetTotalOutputCount());
        });

        runner.Add(Suite, "set_recipe, remove_machine, place_machine bounds/dir, and deliver_goal strict conservation", () =>
        {
            var mine = new OreMine("m1", 5, 5, "iron_ore", 50);
            var world = new WorldMap(24, 24, 12, 12, 1, new byte[24 * 24], new bool[24 * 24], [mine]);
            var state = new GameState(world);
            state.AddOrReconnectPlayer("p1", "Crafter", 0);
            state.AddInventory("iron_plate", 20);
            state.AddInventory("copper_wire", 20);
            state.AddInventory("iron_ore", 10);
            state.AddInventory("copper_ore", 10);

            int initialPlates = state.GetInventoryCount("iron_plate");

            // Invalid place_machine attempts must not deduct inventory
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "conveyor", -1, 0, 0).Ok);
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 24, 0, 0).Ok);
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 12, 12, 0).Ok); // Hub
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "smelter", 5, 5, 0).Ok); // Mine
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "extractor", 6, 6, 0).Ok); // Non-mine
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "smelter", 6, 6, 0, "make_iron_plate").Ok); // Wrong machine recipe
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "smelter", 6, 6, 0, "refine_silicon").Ok); // Tier 2 locked
            Assert.Equal(initialPlates, state.GetInventoryCount("iron_plate"));

            // Out-of-range dir values normalize safely to [0,3]
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 7, 7, -1).Ok);
            Assert.Equal(3, state.Machines[(7, 7)].Dir);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 7, 8, int.MinValue).Ok);
            Assert.Equal(0, state.Machines[(7, 8)].Dir);
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "conveyor", 7, 9, int.MaxValue).Ok);
            Assert.Equal(3, state.Machines[(7, 9)].Dir);

            // Multi-input mid-craft refund test on constructor (make_reinforced_frame: 2 iron_plate + 2 iron_ingot)
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "constructor", 8, 8, 1, "make_reinforced_frame").Ok);
            state.AddInventory("iron_ingot", 5);
            int platesBeforeCraft = state.GetInventoryCount("iron_plate");
            int ingotsBeforeCraft = state.GetInventoryCount("iron_ingot");

            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 8, "iron_plate", 3).Ok);
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 8, "iron_ingot", 3).Ok);

            // Tick 500ms -> consumes 2 plates + 2 ingots into ActiveCraftConsumedInputs, leaving 1+1 in InputBuffer
            SimulationEngine.Tick(state, 500);
            Assert.True(state.Machines[(8, 8)].ActiveCraftRemainingMs > 0);
            Assert.Equal(1, state.Machines[(8, 8)].GetInputCount("iron_plate"));
            Assert.Equal(1, state.Machines[(8, 8)].GetInputCount("iron_ingot"));

            // Setting same recipe mid-craft is a no-op (no double refund, no craft reset)
            var sameRes = SimulationEngine.SetRecipe(state, "p1", 8, 8, "make_reinforced_frame");
            Assert.True(sameRes.Ok);
            Assert.False(sameRes.StateChanged);
            Assert.True(state.Machines[(8, 8)].ActiveCraftRemainingMs > 0);

            // Setting invalid/empty/locked recipe fails without altering craft
            Assert.False(SimulationEngine.SetRecipe(state, "p1", 8, 8, "").Ok);
            Assert.False(SimulationEngine.SetRecipe(state, "p1", 8, 8, "smelt_iron").Ok);
            Assert.True(state.Machines[(8, 8)].ActiveCraftRemainingMs > 0);

            // Switching to make_iron_plate refunds exact 3 plates + 3 ingots
            Assert.True(SimulationEngine.SetRecipe(state, "p1", 8, 8, "make_iron_plate").Ok);
            Assert.Equal(platesBeforeCraft, state.GetInventoryCount("iron_plate"));
            Assert.Equal(ingotsBeforeCraft, state.GetInventoryCount("iron_ingot"));
            Assert.Equal(0.0, state.Machines[(8, 8)].ActiveCraftRemainingMs);
            Assert.Equal(0, state.Machines[(8, 8)].GetTotalInputCount());

            // Complete one craft of make_iron_plate (2 iron_ingot -> 2 iron_plate), then remove_machine
            Assert.True(SimulationEngine.DepositMachine(state, "p1", 8, 8, "iron_ingot", 2).Ok);
            for (int t = 0; t < 20; t++)
                SimulationEngine.Tick(state, 100);
            Assert.Equal(2, state.Machines[(8, 8)].GetOutputCount("iron_plate"));
            Assert.Equal(0.0, state.Machines[(8, 8)].ActiveCraftRemainingMs);

            int platesBeforeRemove = state.GetInventoryCount("iron_plate");
            int wiresBeforeRemove = state.GetInventoryCount("copper_wire");
            int ingotsBeforeRemove = state.GetInventoryCount("iron_ingot");
            Assert.True(SimulationEngine.RemoveMachine(state, "p1", 8, 8).Ok);
            // Constructor buildCost = 6 iron_plate, 4 copper_wire; OutputBuffer = 2 iron_plate; ActiveCraft = 0 (no double refund!)
            Assert.Equal(platesBeforeRemove + 6 + 2, state.GetInventoryCount("iron_plate"));
            Assert.Equal(wiresBeforeRemove + 4, state.GetInventoryCount("copper_wire"));
            Assert.Equal(ingotsBeforeRemove, state.GetInventoryCount("iron_ingot"));

            // DeliverGoal invalid amounts & clamping
            Assert.False(SimulationEngine.DeliverGoal(state, "p1", "iron_plate", 0).Ok);
            Assert.False(SimulationEngine.DeliverGoal(state, "p1", "iron_plate", -5).Ok);
            Assert.False(SimulationEngine.DeliverGoal(state, "p1", "iron_plate", int.MinValue).Ok);
            Assert.False(SimulationEngine.DeliverGoal(state, "p1", "unknown_item", 1).Ok);

            int invPlatesBeforeDeliver = state.GetInventoryCount("iron_plate");
            Assert.True(invPlatesBeforeDeliver >= 25);
            Assert.True(SimulationEngine.DeliverGoal(state, "p1", "iron_plate", int.MaxValue).Ok);
            Assert.Equal(20, state.GoalProgress["iron_plate"]);
            Assert.Equal(invPlatesBeforeDeliver - 20, state.GetInventoryCount("iron_plate"));
        });

        runner.Add(Suite, "Full unassisted progression from StarterInventory (Tier 1 -> Tier 4 -> GoalCompleted) on generated 48x48 map", () =>
        {
            var state = GameState.Create(12345);
            state.AddOrReconnectPlayer("p1", "SoloPioneer", 0);

            // Helper: move player next to (tx, ty) and mine until we have targetCount of oreId
            long nowMs = 1000;
            void WalkAndMine(string oreId, int neededAmount)
            {
                while (state.GetInventoryCount(oreId) < neededAmount)
                {
                    var mine = state.World.Mines.First(m => m.OreId == oreId && m.RemainingOre > 0);
                    var player = state.Players["p1"];
                    for (int step = 0; step < 60; step++)
                    {
                        double dx = (mine.X + 0.5) - player.X;
                        double dy = (mine.Y + 0.5) - player.Y;
                        double dist = Math.Sqrt(dx * dx + dy * dy);
                        if (dist <= 2.2) break;
                        double len = Math.Min(1.4, dist - 1.5);
                        Assert.True(SimulationEngine.MovePlayer(state, "p1", (dx / dist) * len, (dy / dist) * len).Ok);
                    }
                    var res = SimulationEngine.Mine(state, "p1", mine.X, mine.Y, nowMs);
                    Assert.True(res.Ok, $"Failed to mine {oreId} at DrillTier={state.DrillTier}: {res.Message}");
                    nowMs += 600;
                }
            }

            // Build Tier 1 smelter & constructor on empty non-mine tiles near Hub using only StarterInventory (16 iron_plate, 10 copper_wire)
            (int X, int Y) FindEmptyTileNearHub()
            {
                for (int dy = -3; dy <= 3; dy++)
                {
                    for (int dx = -3; dx <= 3; dx++)
                    {
                        int tx = state.World.HubX + dx;
                        int ty = state.World.HubY + dy;
                        if (tx == state.World.HubX && ty == state.World.HubY) continue;
                        if (!state.World.InBounds(tx, ty)) continue;
                        if (state.World.GetMineAt(tx, ty) is not null) continue;
                        if (state.Machines.ContainsKey((tx, ty))) continue;
                        return (tx, ty);
                    }
                }
                throw new InvalidOperationException("No empty tile near Hub.");
            }

            var (sx, sy) = FindEmptyTileNearHub();
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "smelter", sx, sy, 1, "smelt_iron").Ok); // -6 iron_plate (10 left)
            var (cx, cy) = FindEmptyTileNearHub();
            Assert.True(SimulationEngine.PlaceMachine(state, "p1", "constructor", cx, cy, 1, "make_iron_plate").Ok); // -6 iron_plate, -4 copper_wire (4 plates, 6 wires left)

            void Craft(int mx, int my, string recipeId, params (string Item, int Qty)[] inputs)
            {
                var setRes = SimulationEngine.SetRecipe(state, "p1", mx, my, recipeId);
                Assert.True(setRes.Ok, $"SetRecipe {recipeId} failed: {setRes.Message}");
                foreach (var (item, qty) in inputs)
                {
                    var depRes = SimulationEngine.DepositMachine(state, "p1", mx, my, item, qty);
                    Assert.True(depRes.Ok, $"Deposit {item} x{qty} for {recipeId} failed: {depRes.Message}");
                }

                for (int t = 0; t < 5000; t++)
                {
                    SimulationEngine.Tick(state, 100);
                    var m = state.Machines[(mx, my)];
                    if (m.GetTotalOutputCount() > 0)
                        Assert.True(SimulationEngine.CollectMachine(state, "p1", mx, my).Ok);
                    if (m.GetTotalInputCount() == 0 && m.ActiveCraftRemainingMs <= 0 && m.GetTotalOutputCount() == 0)
                        break;
                }

                var finalMachine = state.Machines[(mx, my)];
                Assert.Equal(0, finalMachine.GetTotalInputCount(), $"Inputs remaining for {recipeId}");
                Assert.Equal(0.0, finalMachine.ActiveCraftRemainingMs, $"Craft still active for {recipeId}");
            }

            // Gather Tier 1 iron + copper ores manually (need ~280 iron_ore, ~130 copper_ore for all tiers + goal)
            WalkAndMine("iron_ore", 280);
            WalkAndMine("copper_ore", 130);

            // Craft enough iron_ingot, copper_ingot, iron_plate, copper_wire, reinforced_frame for all tiers + assembler + goal plates
            Craft(sx, sy, "smelt_iron", ("iron_ore", 280));
            Craft(sx, sy, "smelt_copper", ("copper_ore", 130));
            Craft(cx, cy, "make_iron_plate", ("iron_ingot", 140));
            Craft(cx, cy, "make_copper_wire", ("copper_ingot", 130));
            Craft(cx, cy, "make_reinforced_frame", ("iron_plate", 96), ("iron_ingot", 96));

            // Upgrade Drill Mk2 (8 iron_plate, 8 copper_wire) & Machine Mk2 (10 iron_plate, 8 reinforced_frame, 10 copper_wire)
            var d2 = SimulationEngine.UpgradeDrill(state, "p1");
            Assert.True(d2.Ok, $"Drill Mk2 failed: {d2.Message}");
            var m2 = SimulationEngine.UpgradeMachineTier(state, "p1");
            Assert.True(m2.Ok, $"Machine Mk2 failed: {m2.Message}");
            Assert.Equal(2, state.DrillTier);
            Assert.Equal(2, state.MachineTier);

            // Place Assembler (6 reinforced_frame, 6 copper_wire)
            var (ax, ay) = FindEmptyTileNearHub();
            var placeAsm = SimulationEngine.PlaceMachine(state, "p1", "assembler", ax, ay, 1, "assemble_circuit");
            Assert.True(placeAsm.Ok, $"Place assembler failed: {placeAsm.Message}");

            // Mine silicon_ore with Mk2 drill, refine silicon_wafer, assemble circuit_boards
            WalkAndMine("silicon_ore", 80);
            Craft(sx, sy, "refine_silicon", ("silicon_ore", 80));
            Craft(ax, ay, "assemble_circuit", ("copper_wire", 114), ("silicon_wafer", 38));

            // Upgrade Drill Mk3 (8 reinforced_frame, 4 circuit_board)
            var d3 = SimulationEngine.UpgradeDrill(state, "p1");
            Assert.True(d3.Ok, $"Drill Mk3 failed: {d3.Message}");
            Assert.Equal(3, state.DrillTier);

            // Mine titanium_ore with Mk3 drill, smelt titanium_ingot
            WalkAndMine("titanium_ore", 56);
            Craft(sx, sy, "smelt_titanium", ("titanium_ore", 56));

            // Upgrade Machine Mk3 (6 circuit_board, 6 titanium_ingot, 6 reinforced_frame)
            var m3 = SimulationEngine.UpgradeMachineTier(state, "p1");
            Assert.True(m3.Ok, $"Machine Mk3 failed: {m3.Message}");
            Assert.Equal(3, state.MachineTier);

            // Craft servo_motor (need 4 for Drill Mk4 + 6 for Goal + 4 for orbital_relay + 4 for Machine Mk4 = 18)
            Craft(ax, ay, "assemble_servo", ("reinforced_frame", 18), ("copper_wire", 36), ("titanium_ingot", 18));

            // Upgrade Drill Mk4 (4 servo_motor, 6 circuit_board)
            var d4 = SimulationEngine.UpgradeDrill(state, "p1");
            Assert.True(d4.Ok, $"Drill Mk4 failed: {d4.Message}");
            Assert.Equal(4, state.DrillTier);

            // Mine quantum_crystal with Mk4 drill (8 for 4 orbital_relays + 4 for Machine Mk4 = 12)
            WalkAndMine("quantum_crystal", 12);

            // Place Quantum Fabricator (4 circuit_board, 4 titanium_ingot)
            var (qx, qy) = FindEmptyTileNearHub();
            var placeQnt = SimulationEngine.PlaceMachine(state, "p1", "quantum_fabricator", qx, qy, 1, "synthesize_relay");
            Assert.True(placeQnt.Ok, $"Place quantum_fabricator failed: {placeQnt.Message}");
            Craft(qx, qy, "synthesize_relay", ("circuit_board", 8), ("servo_motor", 4), ("quantum_crystal", 8));
            var m4 = SimulationEngine.UpgradeMachineTier(state, "p1");
            Assert.True(m4.Ok, $"Machine Mk4 failed: {m4.Message}");
            Assert.Equal(4, state.MachineTier);

            // Deliver all goal requirements
            foreach (var (itemId, req) in state.Registry.Goal.Required)
            {
                var deliv = SimulationEngine.DeliverGoal(state, "p1", itemId, req);
                Assert.True(deliv.Ok, $"Goal delivery failed for {itemId}: {deliv.Message}");
            }

            Assert.True(state.GoalCompleted, "Unassisted progression must complete GoalCompleted.");
        });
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
                    Assert.NotNull(recState.GetProperty("biomesB64").GetString());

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
                int hubX = gs.GetProperty("hubX").GetInt32();
                int hubY = gs.GetProperty("hubY").GetInt32();

                await p1.SendJsonAsync(new
                {
                    type = "action",
                    reqId = 1,
                    action = new { kind = "place_machine", machineId = "conveyor", x = hubX + 1, y = hubY, dir = 3 }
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
                int hubX = init.GetProperty("hubX").GetInt32();
                int hubY = init.GetProperty("hubY").GetInt32();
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

                    // Each client places 1 conveyor at a distinct offset from Hub
                    await client.SendJsonAsync(new
                    {
                        type = "action",
                        reqId = 99,
                        action = new { kind = "place_machine", machineId = "conveyor", x = hubX + 2 + idx, y = hubY + 2, dir = 1 }
                    });
                    var pRes = await client.WaitForMessageAsync(
                        m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == 99,
                        timeoutMs: 6000);
                    Assert.True(pRes.GetProperty("ok").GetBoolean(), pRes.GetProperty("message").GetString());
                })).ToArray();

                await Task.WhenAll(tasks);

                // All 6 clients must converge on 6 machines and identical exploredB64 + sharedInventory
                string? refExplored = null;
                int? refPlates = null;
                for (int i = 0; i < 6; i++)
                {
                    var finalState = await clients[i].WaitForGameStateAsync(
                        m => m.GetProperty("machines").GetArrayLength() == 6,
                        timeoutMs: 6000,
                        description: $"client {i} 6 machines");
                    string exp = finalState.GetProperty("exploredB64").GetString()!;
                    int plates = finalState.GetProperty("sharedInventory").GetProperty("iron_plate").GetInt32();
                    Assert.Equal(10, plates); // 16 starter - 6 conveyors = 10

                    refExplored ??= exp;
                    refPlates ??= plates;
                    Assert.Equal(refExplored, exp);
                    Assert.Equal(refPlates, plates);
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
            await client.WaitForGameStateAsync(m => m.GetProperty("phase").GetString() == "playing");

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
            int hubX = init.GetProperty("hubX").GetInt32();
            int hubY = init.GetProperty("hubY").GetInt32();

            // Abruptly sever broken's underlying stream while game is running
            broken.AbortUnderlyingStream();

            // Healthy client must still place a machine, tick, and receive action_result + game_state quickly (< 1s)
            var sw = System.Diagnostics.Stopwatch.StartNew();
            await good.SendJsonAsync(new
            {
                type = "action",
                reqId = 42,
                action = new { kind = "place_machine", machineId = "conveyor", x = hubX + 1, y = hubY, dir = 3 }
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
