using System.Net.WebSockets;
using System.Text.Json;
using PlanetForge.Core.Content;
using PlanetForge.Core.Multiplayer;
using PlanetForge.Core.Simulation;
using PlanetForge.Core.World;

namespace PlanetForge.Tests;

public static class R1ToR5AcceptanceTests
{
    private const string Suite = "R1ToR5AcceptanceTests";

    private static void Ok(ActionOutcome r, string what) =>
        Assert.True(r.Ok, $"{what}: {r.ErrorCode} {r.Message}");

    private sealed class MiniWsClient : IAsyncDisposable
    {
        private readonly WebSocket _ws;
        private readonly DuplexStream _clientStream;
        private readonly DuplexStream _serverStream;
        private readonly Task _serverTask;
        private readonly CancellationTokenSource _cts = new();
        private readonly Task _recvTask;
        private readonly List<JsonElement> _messages = new();
        private readonly SemaphoreSlim _signal = new(0);
        private readonly object _lock = new();
        private int _disposed;

        private MiniWsClient(WebSocket ws, DuplexStream cs, DuplexStream ss, Task serverTask)
        {
            _ws = ws;
            _clientStream = cs;
            _serverStream = ss;
            _serverTask = serverTask;
            _recvTask = Task.Run(RecvLoopAsync);
        }

        public static MiniWsClient Connect(LobbyManager manager)
        {
            var (cs, ss) = DuplexStream.CreatePair();
            var serverWs = WebSocket.CreateFromStream(ss, new WebSocketCreationOptions { IsServer = true, KeepAliveInterval = Timeout.InfiniteTimeSpan });
            var clientWs = WebSocket.CreateFromStream(cs, new WebSocketCreationOptions { IsServer = false, KeepAliveInterval = Timeout.InfiniteTimeSpan });
            var serverTask = Task.Run(() => manager.HandleWebSocketAsync(serverWs, CancellationToken.None));
            return new MiniWsClient(clientWs, cs, ss, serverTask);
        }

        public async Task SendJsonAsync(object payload)
        {
            byte[] bytes = ProtocolJson.SerializeToUtf8Bytes(payload);
            await _ws.SendAsync(bytes, WebSocketMessageType.Text, true, CancellationToken.None).ConfigureAwait(false);
        }

        private async Task RecvLoopAsync()
        {
            byte[] buf = new byte[8192];
            try
            {
                while (!_cts.IsCancellationRequested && _ws.State == WebSocketState.Open)
                {
                    using var ms = new MemoryStream();
                    WebSocketReceiveResult res;
                    do
                    {
                        res = await _ws.ReceiveAsync(new ArraySegment<byte>(buf), _cts.Token).ConfigureAwait(false);
                        if (res.MessageType == WebSocketMessageType.Close) return;
                        if (res.Count > 0) ms.Write(buf, 0, res.Count);
                    } while (!res.EndOfMessage);

                    if (res.MessageType == WebSocketMessageType.Text)
                    {
                        using var doc = JsonDocument.Parse(ms.ToArray());
                        lock (_lock) _messages.Add(doc.RootElement.Clone());
                        _signal.Release();
                    }
                }
            }
            catch { }
        }

        public async Task<JsonElement> WaitForAsync(Func<JsonElement, bool> pred, string desc, int timeoutMs = 4000)
        {
            var deadline = DateTime.UtcNow.AddMilliseconds(timeoutMs);
            int idx = 0;
            while (true)
            {
                lock (_lock)
                {
                    for (int i = idx; i < _messages.Count; i++)
                    {
                        if (pred(_messages[i])) return _messages[i];
                    }
                    idx = _messages.Count;
                }
                var rem = deadline - DateTime.UtcNow;
                if (rem <= TimeSpan.Zero)
                    throw new TestAssertionException($"Timed out waiting for {desc}.");
                await _signal.WaitAsync(rem).ConfigureAwait(false);
            }
        }

        public async Task<JsonElement> SendActionAndWaitAsync(long reqId, object action)
        {
            await SendJsonAsync(new { type = "action", reqId, action }).ConfigureAwait(false);
            return await WaitForAsync(
                m => m.GetProperty("type").GetString() == "action_result" && m.GetProperty("reqId").GetInt64() == reqId,
                $"action_result reqId={reqId}").ConfigureAwait(false);
        }

        public async ValueTask DisposeAsync()
        {
            if (Interlocked.Exchange(ref _disposed, 1) != 0) return;
            _cts.Cancel();
            try
            {
                if (_ws.State == WebSocketState.Open || _ws.State == WebSocketState.CloseReceived)
                {
                    using var cts = new CancellationTokenSource(250);
                    await _ws.CloseOutputAsync(WebSocketCloseStatus.NormalClosure, "done", cts.Token).ConfigureAwait(false);
                }
            }
            catch { }
            _ws.Dispose();
            _clientStream.Dispose();
            _serverStream.Dispose();
            try { await _recvTask.WaitAsync(TimeSpan.FromMilliseconds(400)).ConfigureAwait(false); } catch { }
            try { await _serverTask.WaitAsync(TimeSpan.FromMilliseconds(800)).ConfigureAwait(false); } catch { }
            _cts.Dispose();
            _signal.Dispose();
        }
    }

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "R1: SharedInventory is absent from GameState, ProtocolSnapshot, and SaveSnapshot; two players keep independent personal inventories", () =>
        {
            Assert.Null(typeof(GameState).GetProperty("SharedInventory"), "GameState.SharedInventory must be removed.");
            Assert.Null(typeof(GameStateMessage).GetProperty("SharedInventory"), "GameStateMessage.SharedInventory must be removed.");
            Assert.Null(typeof(SaveSnapshot).GetProperty("SharedInventory"), "SaveSnapshot.SharedInventory must be removed.");

            var mine = new OreMine("m1", 22, 24, "iron_ore", MinePurity.Normal);
            var state = Kit.Flat(48, 48, 10, [mine], unlockAll: true, placeHub: false);
            var p1 = state.Players["p1"];
            var p2 = state.AddOrReconnectPlayer("p2", "Partner", 1);

            // Both start with StarterInventory
            foreach (var (itemId, qty) in state.Registry.StarterInventory)
            {
                Assert.Equal(qty, p1.GetInventoryCount(itemId));
                Assert.Equal(qty, p2.GetInventoryCount(itemId));
            }
            var p2Initial = new Dictionary<string, int>(p2.Inventory, StringComparer.Ordinal);

            // p1 moves to mine and mines iron_ore -> only p1 gets iron_ore
            p1.X = 22.5;
            p1.Y = 25.0;
            Ok(SimulationEngine.Mine(state, "p1", 22, 24, 1000), "p1 mine");
            Assert.Equal(1, p1.GetInventoryCount("iron_ore"));
            Assert.Equal(0, p2.GetInventoryCount("iron_ore"));

            // p1 pocket-crafts iron_ingot -> only p1 inventory changes
            Ok(SimulationEngine.CraftManual(state, "p1", "manual_smelt_iron", 1), "p1 pocket craft");
            Assert.Equal(0, p1.GetInventoryCount("iron_ore"));
            Assert.Equal(1, p1.GetInventoryCount("iron_ingot"));
            Assert.Equal(0, p2.GetInventoryCount("iron_ingot"));

            // p1 places and dismantles a belt -> only p1 inventory changes
            Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk1", 10, 10, 0), "p1 place belt");
            Assert.Equal(23, p1.GetInventoryCount("iron_plate"));
            Assert.Equal(24, p2.GetInventoryCount("iron_plate"));
            Ok(SimulationEngine.RemoveMachine(state, "p1", 10, 10), "p1 dismantle belt");
            Assert.Equal(24, p1.GetInventoryCount("iron_plate"));

            // p2 inventory stayed completely untouched
            Assert.Equal(p2Initial.Count, p2.Inventory.Count);
            foreach (var (k, v) in p2Initial) Assert.Equal(v, p2.GetInventoryCount(k));

            // Protocol & Save JSON do not expose sharedInventory
            string protoJson = ProtocolJson.Serialize(ProtocolSnapshot.BuildGameState("ROOM1", "playing", state));
            string saveJson = SaveSerializer.Serialize(SaveSerializer.CreateSnapshot(state));
            Assert.False(protoJson.Contains("sharedInventory", StringComparison.OrdinalIgnoreCase));
            Assert.False(saveJson.Contains("sharedInventory", StringComparison.OrdinalIgnoreCase));

            // Leave & reconnect preserves personal inventory and scanner selection
            Ok(SimulationEngine.SetScanner(state, "p1", "copper_ore"), "set scanner p1");
            Assert.True(state.RemovePlayer("p1"));
            var p1Back = state.AddOrReconnectPlayer("p1", "Builder", 0);
            Assert.Equal(1, p1Back.GetInventoryCount("iron_ingot"));
            Assert.Equal("copper_ore", p1Back.ScannerOreId);
        });

        runner.Add(Suite, "R1: Machine internal storage buffers up to MAX_MACHINE_BUFFER_PER_OUTPUT=10, stalls with OUTPUT_FULL, and transfers exact quantities", () =>
        {
            Assert.Equal(10, SimulationEngine.MaxMachineBufferPerOutput);
            var mine = new OreMine("m_iron", 10, 10, "iron_ore", MinePurity.Normal);
            var state = Kit.Flat(48, 48, 3, [mine], unlockAll: true, placeHub: false);
            Kit.Stock(state, 50, "p1");
            var p1 = state.Players["p1"];
            var p2 = state.AddOrReconnectPlayer("p2", "Observer", 1);

            Ok(SimulationEngine.PlaceMachine(state, "p1", "drill_mk1", 10, 10, 0), "place drill");
            var drill = state.Machines[(10, 10)];

            // Tick 15s (cycle is 1s): drill should cap at 10 and set OUTPUT_FULL
            for (int i = 0; i < 150; i++) SimulationEngine.Tick(state, 100);
            Assert.Equal(10, drill.GetOutputCount("iron_ore"));
            Assert.Equal("OUTPUT_FULL", drill.StalledReason);

            // Take 1 into p1 -> buffer 9, p1 +1, p2 unchanged, next tick refills to 10
            int p1Before = p1.GetInventoryCount("iron_ore");
            int p2Before = p2.GetInventoryCount("iron_ore");
            Ok(SimulationEngine.CollectMachine(state, "p1", 10, 10, "iron_ore", 1), "Take 1 from drill");
            Assert.Equal(9, drill.GetOutputCount("iron_ore"));
            Assert.Equal(p1Before + 1, p1.GetInventoryCount("iron_ore"));
            Assert.Equal(p2Before, p2.GetInventoryCount("iron_ore"));

            for (int i = 0; i < 15; i++) SimulationEngine.Tick(state, 100);
            Assert.Equal(10, drill.GetOutputCount("iron_ore"));

            // Processor buffer cap & Collect All
            Ok(SimulationEngine.PlaceMachine(state, "p1", "smelter", 16, 16, 0, "smelt_iron"), "place smelter");
            Ok(SimulationEngine.DepositMachine(state, "p1", 16, 16, "iron_ore", 15), "deposit smelter");
            for (int i = 0; i < 150; i++) SimulationEngine.Tick(state, 100);
            var smelter = state.Machines[(16, 16)];
            Assert.Equal(10, smelter.GetOutputCount("iron_ingot"));
            Assert.Equal("OUTPUT_FULL", smelter.StalledReason);

            int ingotsBefore = p1.GetInventoryCount("iron_ingot");
            Ok(SimulationEngine.CollectMachine(state, "p1", 16, 16), "Collect All from smelter");
            Assert.Equal(0, smelter.GetTotalOutputCount());
            Assert.Equal(ingotsBefore + 10, p1.GetInventoryCount("iron_ingot"));

            // Empty buffer collect fails cleanly
            Assert.False(SimulationEngine.CollectMachine(state, "p1", 16, 16).Ok);
        });

        runner.Add(Suite, "R2: Tiered storage containers (Mk1/Mk2/Mk3) strictly scale capacity & footprint, enforce STORAGE_FULL, support belts, and refund on dismantle", () =>
        {
            var state = Kit.Flat(48, 48, 7, [new OreMine("m", 5, 5, "iron_ore")], unlockAll: true, placeHub: false);
            Kit.Stock(state, 600, "p1");
            var p1 = state.Players["p1"];

            var mk1Def = state.Registry.GetMachine("storage_mk1");
            var mk2Def = state.Registry.GetMachine("storage_mk2");
            var mk3Def = state.Registry.GetMachine("storage_mk3");

            Assert.Equal(40, mk1Def.StorageCapacity);
            Assert.Equal(160, mk2Def.StorageCapacity);
            Assert.Equal(500, mk3Def.StorageCapacity);
            Assert.Equal(1, mk1Def.FootprintW * mk1Def.FootprintH);
            Assert.Equal(4, mk2Def.FootprintW * mk2Def.FootprintH);
            Assert.Equal(9, mk3Def.FootprintW * mk3Def.FootprintH);

            // Place all 3 tiers and test multi-tile collision
            Ok(SimulationEngine.PlaceMachine(state, "p1", "storage_mk1", 10, 10, 1), "place mk1");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "storage_mk2", 14, 10, 1), "place mk2");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "storage_mk3", 20, 10, 1), "place mk3");

            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "storage_mk1", 15, 11, 0).Ok, "overlap mk2");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "storage_mk2", 21, 11, 0).Ok, "overlap mk3");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "storage_mk2", 4, 4, 0).Ok, "overlap mine");
            Assert.False(SimulationEngine.PlaceMachine(state, "p1", "storage_mk3", 46, 46, 0).Ok, "out of bounds");

            // Inner tile lookup for 3x3 Mk3
            Assert.True(state.TryGetMachineAtTile(22, 12, out var mk3AtCorner) && mk3AtCorner!.MachineId == "storage_mk3");

            // Deposit up to capacity (40 on Mk1), clamp overshoot, then fail with STORAGE_FULL
            int invStart = p1.GetInventoryCount("iron_plate");
            Ok(SimulationEngine.DepositMachine(state, "p1", 10, 10, "iron_plate", 30), "deposit 30");
            Ok(SimulationEngine.DepositMachine(state, "p1", 10, 10, "iron_plate", 25), "deposit 25 (clamped to 10)");
            var mk1 = state.Machines[(10, 10)];
            Assert.Equal(40, mk1.GetTotalOutputCount());
            Assert.Equal(invStart - 40, p1.GetInventoryCount("iron_plate"));

            var fullOutcome = SimulationEngine.DepositMachine(state, "p1", 10, 10, "copper_wire", 1);
            Assert.False(fullOutcome.Ok);
            Assert.Equal(SimulationEngine.ErrorStorageFull, fullOutcome.ErrorCode);

            // Withdraw exact quantity
            Ok(SimulationEngine.CollectMachine(state, "p1", 10, 10, "iron_plate", 15), "withdraw 15");
            Assert.Equal(25, mk1.GetOutputCount("iron_plate"));
            Assert.Equal(invStart - 25, p1.GetInventoryCount("iron_plate"));

            // Deposit into Mk3 via inner tile & verify belt output push from Mk3
            Ok(SimulationEngine.DepositMachine(state, "p1", 22, 12, "copper_ingot", 5), "deposit mk3 inner tile");
            Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk3", 23, 10, 1), "belt from mk3 front");
            SimulationEngine.Tick(state, 100);
            var mk3 = state.Machines[(20, 10)];
            Assert.Equal(4, mk3.GetOutputCount("copper_ingot"));
            Assert.Equal(1, state.Machines[(23, 10)].GetOutputCount("copper_ingot"));

            // Dismantle Mk1 -> refunds buildCost + remaining 25 buffered iron_plate
            int platesBeforeDismantle = p1.GetInventoryCount("iron_plate");
            int rodsBeforeDismantle = p1.GetInventoryCount("iron_rod");
            Ok(SimulationEngine.RemoveMachine(state, "p1", 10, 10), "dismantle mk1");
            Assert.Equal(platesBeforeDismantle + mk1Def.BuildCost["iron_plate"] + 25, p1.GetInventoryCount("iron_plate"));
            Assert.Equal(rodsBeforeDismantle + mk1Def.BuildCost["iron_rod"], p1.GetInventoryCount("iron_rod"));
        });

        runner.Add(Suite, "R3: Starting Hub starts unplaced, enforces HUB_NOT_PLACED / HUB_OUT_OF_RANGE / HUB_ALREADY_PLACED, grants workbench & goal delivery, and buffers belt inputs", () =>
        {
            var state = GameState.Create(42, "small");
            var p1 = state.AddOrReconnectPlayer("p1", "Pioneer", 0);
            Assert.False(state.HubPlaced);
            Assert.False(state.World.HubPlaced);
            Assert.Null(state.World.HubX);
            Assert.Null(state.World.HubY);

            // Before Hub placement: deliver_goal fails with HUB_NOT_PLACED; workbench crafting fails with WORKBENCH_OUT_OF_RANGE
            var preGoal = SimulationEngine.DeliverGoal(state, "p1", "iron_plate", 1);
            Assert.False(preGoal.Ok);
            Assert.Equal(SimulationEngine.ErrorHubNotPlaced, preGoal.ErrorCode);

            var wbRecipe = state.Registry.ManualRecipes.First(r => r.RequiresWorkbench && state.IsManualRecipeUnlocked(r));
            Assert.Equal(SimulationEngine.ErrorWorkbenchOutOfRange, SimulationEngine.CraftManual(state, "p1", wbRecipe.Id, 1).ErrorCode);

            // Place Hub on mine-free 3x3 spawn pad
            int ax = state.World.SpawnX - 1;
            int ay = state.World.SpawnY - 1;
            Ok(SimulationEngine.PlaceHub(state, "p1", ax, ay), "place_hub");
            Assert.True(state.HubPlaced);
            Assert.Equal(ax + 1, state.World.HubX);
            Assert.Equal(ay + 1, state.World.HubY);

            // Second Hub fails with HUB_ALREADY_PLACED; dismantling Hub fails
            var secondHub = SimulationEngine.PlaceMachine(state, "p1", "hub", ax + 5, ay, 0);
            Assert.False(secondHub.Ok);
            Assert.Equal(SimulationEngine.ErrorHubAlreadyPlaced, secondHub.ErrorCode);
            Assert.False(SimulationEngine.RemoveMachine(state, "p1", ax + 1, ay + 1).Ok);

            // Within 4.5 tiles of Hub: Workbench crafting & Goal delivery succeed
            p1.AddInventory("iron_ingot", 10);
            Assert.True(SimulationEngine.IsPlayerNearWorkbench(state, p1));
            Assert.True(SimulationEngine.IsPlayerNearHub(state, p1));
            Ok(SimulationEngine.CraftManual(state, "p1", wbRecipe.Id, 1), "craft via Hub workbench");
            Ok(SimulationEngine.DeliverGoal(state, "p1", "iron_plate", 5), "deliver goal near Hub");
            Assert.Equal(5, state.GoalProgress["iron_plate"]);

            // Outside 4.5 tiles of Hub: HUB_OUT_OF_RANGE & WORKBENCH_OUT_OF_RANGE
            p1.X = state.World.HubX!.Value + 0.5 + 5.0;
            p1.Y = state.World.HubY!.Value + 0.5;
            Assert.False(SimulationEngine.IsPlayerNearHub(state, p1));
            var farGoal = SimulationEngine.DeliverGoal(state, "p1", "iron_plate", 1);
            Assert.False(farGoal.Ok);
            Assert.Equal(SimulationEngine.ErrorHubOutOfRange, farGoal.ErrorCode);
            Assert.Equal(SimulationEngine.ErrorWorkbenchOutOfRange, SimulationEngine.CraftManual(state, "p1", wbRecipe.Id, 1).ErrorCode);

            // Belt pushing into Hub buffers into Hub OutputBuffer (not shared inventory) and can be collected
            int bx = ax - 1, by = ay + 1;
            if (state.World.GetMineAt(bx, by) is null)
            {
                Ok(SimulationEngine.PlaceMachine(state, "p1", "conveyor_mk1", bx, by, 1), "belt into Hub");
                state.Machines[(bx, by)].AddOutput("iron_ore", 1);
                for (int t = 0; t < 6; t++) SimulationEngine.Tick(state, 100);
                var hubMachine = state.Machines[(ax, ay)];
                Assert.Equal(1, hubMachine.GetOutputCount("iron_ore"));
                int beforeOre = p1.GetInventoryCount("iron_ore");
                Ok(SimulationEngine.CollectMachine(state, "p1", ax + 1, ay + 1, "iron_ore", 1), "collect from Hub buffer");
                Assert.Equal(beforeOre + 1, p1.GetInventoryCount("iron_ore"));
            }
        });

        runner.Add(Suite, "R4: Random spawn coordinates vary across seeds and ScanNearestResource computes exact direction, bearing, cardinal, and Euclidean distance", () =>
        {
            var spawns = new HashSet<(int X, int Y)>();
            for (int seed = 101; seed <= 120; seed++)
            {
                var w = WorldGenerator.Generate(seed, "small");
                spawns.Add((w.SpawnX, w.SpawnY));
                for (int dy = -1; dy <= 1; dy++)
                    for (int dx = -1; dx <= 1; dx++)
                        Assert.Null(w.GetMineAt(w.SpawnX + dx, w.SpawnY + dy), "3x3 spawn pad must be mine-free");
            }
            Assert.True(spawns.Count >= 10, $"Expected varied spawn coordinates across 20 seeds, got {spawns.Count}.");

            // Exact directional geometry test for ScanNearestResource
            var mines = new[]
            {
                new OreMine("n", 20, 10, "iron_ore", MinePurity.Pure),
                new OreMine("ne", 30, 10, "copper_ore", MinePurity.Normal),
                new OreMine("e", 30, 20, "limestone", MinePurity.Impure),
                new OreMine("se", 30, 30, "coal", MinePurity.Normal),
                new OreMine("s", 20, 30, "quartz_ore", MinePurity.Normal),
                new OreMine("sw", 10, 30, "titanium_ore", MinePurity.Pure),
                new OreMine("far_iron", 45, 45, "iron_ore", MinePurity.Normal)
            };
            var state = Kit.Flat(48, 48, 1, mines, unlockAll: true, placeHub: false);
            double px = 20.5, py = 20.5;

            var rN = SimulationEngine.ScanNearestResource(state, px, py, "iron_ore");
            Assert.True(rN.Found);
            Assert.Equal(20, rN.TargetX);
            Assert.Equal(10, rN.TargetY);
            Assert.Equal("N", rN.Cardinal);
            Assert.InRange(rN.BearingDeg, 0.0, 0.01);
            Assert.InRange(rN.Distance, 9.999, 10.001);
            Assert.Equal(MinePurity.Pure, rN.Purity);

            var rNE = SimulationEngine.ScanNearestResource(state, px, py, "copper_ore");
            Assert.Equal("NE", rNE.Cardinal);
            Assert.InRange(rNE.BearingDeg, 44.9, 45.1);
            Assert.InRange(rNE.Distance, Math.Sqrt(200) - 0.001, Math.Sqrt(200) + 0.001);

            var rE = SimulationEngine.ScanNearestResource(state, px, py, "limestone");
            Assert.Equal("E", rE.Cardinal);
            Assert.InRange(rE.BearingDeg, 89.9, 90.1);

            var rSE = SimulationEngine.ScanNearestResource(state, px, py, "coal");
            Assert.Equal("SE", rSE.Cardinal);
            Assert.InRange(rSE.BearingDeg, 134.9, 135.1);

            var rS = SimulationEngine.ScanNearestResource(state, px, py, "quartz_ore");
            Assert.Equal("S", rS.Cardinal);
            Assert.InRange(rS.BearingDeg, 179.9, 180.1);

            var rSW = SimulationEngine.ScanNearestResource(state, px, py, "titanium_ore");
            Assert.Equal("SW", rSW.Cardinal);
            Assert.InRange(rSW.BearingDeg, 224.9, 225.1);

            // Moving closer updates distance dynamically
            var p1 = state.Players["p1"];
            p1.X = 20.5;
            p1.Y = 15.5;
            var rNCloser = SimulationEngine.ScanNearestResource(state, p1.X, p1.Y, "iron_ore");
            Assert.InRange(rNCloser.Distance, 4.999, 5.001);

            Assert.False(SimulationEngine.ScanNearestResource(state, px, py, "nonexistent_ore").Found);
            Assert.False(SimulationEngine.SetScanner(state, "p1", "nonexistent_ore").Ok);
            Ok(SimulationEngine.SetScanner(state, "p1", "iron_ore"), "set_scanner");
            Assert.Equal("iron_ore", p1.ScannerOreId);
        });

        runner.AddAsync(Suite, "R5: WebSocket multiplayer synchronizes personal inventories, storage containers, Hub placement/goal, and scanner selection", async () =>
        {
            await using var manager = new LobbyManager();
            await using var c0 = MiniWsClient.Connect(manager);
            await using var c1 = MiniWsClient.Connect(manager);

            await c0.SendJsonAsync(new { type = "create_lobby", playerName = "Alice", seed = 3210, playerId = "p0", mapSize = "small" });
            var w0 = await c0.WaitForAsync(m => m.GetProperty("type").GetString() == "welcome", "welcome c0");
            string roomCode = w0.GetProperty("roomCode").GetString()!;

            await c1.SendJsonAsync(new { type = "join_lobby", roomCode, playerName = "Bob", playerId = "p1" });
            await c1.WaitForAsync(m => m.GetProperty("type").GetString() == "welcome", "welcome c1");

            await c0.SendJsonAsync(new { type = "start_game" });
            var init0 = await c0.WaitForAsync(m => m.GetProperty("type").GetString() == "game_state" && m.GetProperty("phase").GetString() == "playing", "init c0");
            await c1.WaitForAsync(m => m.GetProperty("type").GetString() == "game_state" && m.GetProperty("phase").GetString() == "playing", "init c1");

            Assert.False(init0.TryGetProperty("sharedInventory", out _));
            Assert.False(init0.GetProperty("hubPlaced").GetBoolean());
            int sx = init0.GetProperty("spawnX").GetInt32();
            int sy = init0.GetProperty("spawnY").GetInt32();

            // p0 selects scanner ore, places Hub, places storage_mk1, deposits & withdraws via storage aliases
            Assert.True((await c0.SendActionAndWaitAsync(1, new { kind = "set_scanner", oreId = "iron_ore" })).GetProperty("ok").GetBoolean());
            Assert.True((await c0.SendActionAndWaitAsync(2, new { kind = "place_hub", x = sx - 1, y = sy - 1 })).GetProperty("ok").GetBoolean());

            int storX = sx + 2, storY = sy;
            Assert.True((await c0.SendActionAndWaitAsync(3, new { kind = "place_machine", machineId = "storage_mk1", x = storX, y = storY, dir = 0 })).GetProperty("ok").GetBoolean());
            Assert.True((await c0.SendActionAndWaitAsync(4, new { kind = "deposit_storage", x = storX, y = storY, itemId = "copper_wire", amount = 10 })).GetProperty("ok").GetBoolean());
            Assert.True((await c0.SendActionAndWaitAsync(5, new { kind = "withdraw_storage", x = storX, y = storY, itemId = "copper_wire", amount = 4 })).GetProperty("ok").GetBoolean());

            // p1 delivers 5 iron_plate to the Hub goal (only p1's inventory changes)
            Assert.True((await c1.SendActionAndWaitAsync(6, new { kind = "deliver_goal", itemId = "iron_plate", amount = 5 })).GetProperty("ok").GetBoolean());

            var synced1 = await c1.WaitForAsync(
                m => m.GetProperty("type").GetString() == "game_state" &&
                     m.GetProperty("hubPlaced").GetBoolean() &&
                     m.GetProperty("machines").GetArrayLength() == 2 &&
                     m.GetProperty("goalProgress").TryGetProperty("iron_plate", out var gp) && gp.GetInt32() == 5,
                "synced c1 state");

            Assert.False(synced1.TryGetProperty("sharedInventory", out _));
            Assert.Equal(sx, synced1.GetProperty("hubX").GetInt32());
            Assert.Equal(sy, synced1.GetProperty("hubY").GetInt32());

            var players = synced1.GetProperty("players").EnumerateArray().ToDictionary(p => p.GetProperty("playerId").GetString()!);
            Assert.Equal("iron_ore", players["p0"].GetProperty("scannerOreId").GetString());
            Assert.Equal(JsonValueKind.Null, players["p1"].GetProperty("scannerOreId").ValueKind);

            // p0: starter(24 plate, 16 rod, 16 wire) - storage_mk1(6 plate, 4 rod) - deposit(10 wire) + withdraw(4 wire) = 18 plate, 12 rod, 10 wire
            Assert.Equal(18, players["p0"].GetProperty("inventory").GetProperty("iron_plate").GetInt32());
            Assert.Equal(12, players["p0"].GetProperty("inventory").GetProperty("iron_rod").GetInt32());
            Assert.Equal(10, players["p0"].GetProperty("inventory").GetProperty("copper_wire").GetInt32());

            // p1: starter(24 plate, 16 rod, 16 wire) - deliver_goal(5 plate) = 19 plate, 16 rod, 16 wire
            Assert.Equal(19, players["p1"].GetProperty("inventory").GetProperty("iron_plate").GetInt32());
            Assert.Equal(16, players["p1"].GetProperty("inventory").GetProperty("iron_rod").GetInt32());
            Assert.Equal(16, players["p1"].GetProperty("inventory").GetProperty("copper_wire").GetInt32());

            // Storage container holds remaining 6 copper_wire
            var stor = synced1.GetProperty("machines").EnumerateArray().First(m => m.GetProperty("machineId").GetString() == "storage_mk1");
            Assert.Equal(6, stor.GetProperty("outputBuffer").GetProperty("copper_wire").GetInt32());
        });

        runner.Add(Suite, "Regression: CraftManual and AddInventory reject Int32 overflow without wrapping negative", () =>
        {
            var state = Kit.Flat(48, 48, 1, unlockAll: true, placeHub: false);
            var p1 = state.Players["p1"];
            p1.Inventory.Clear();

            // 2 * 1073741824 == 2^31 (would overflow Int32 to int.MinValue without long arithmetic)
            var overflowCraft = SimulationEngine.CraftManual(state, "p1", "manual_iron_plate", 1073741824);
            Assert.False(overflowCraft.Ok);
            Assert.Equal(SimulationEngine.ErrorInvalidAction, overflowCraft.ErrorCode);
            Assert.Equal(0, p1.GetInventoryCount("iron_plate"));
            Assert.False(p1.HasItems(new Dictionary<string, int> { ["iron_ingot"] = 2 }, 1073741824));

            // Near Int32.MaxValue: CraftManual must fail cleanly without wrapping output negative
            p1.AddInventory("iron_ingot", 10);
            p1.AddInventory("iron_plate", int.MaxValue);
            var capCraft = SimulationEngine.CraftManual(state, "p1", "manual_iron_plate", 1);
            Assert.False(capCraft.Ok);
            Assert.Equal(SimulationEngine.ErrorInvalidAction, capCraft.ErrorCode);
            Assert.Equal(int.MaxValue, p1.GetInventoryCount("iron_plate"));
            Assert.Equal(10, p1.GetInventoryCount("iron_ingot"));

            // AddInventory throws OverflowException instead of wrapping negative
            Assert.Throws<OverflowException>(() => p1.AddInventory("iron_plate", 1));
            Assert.Equal(int.MaxValue, p1.GetInventoryCount("iron_plate"));
        });
    }
}
