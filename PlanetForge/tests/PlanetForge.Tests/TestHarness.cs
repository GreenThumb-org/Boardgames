using System.Diagnostics.CodeAnalysis;

namespace PlanetForge.Tests;

public sealed class TestAssertionException : Exception
{
    public TestAssertionException(string message) : base(message) { }
}

public static class Assert
{
    public static void True([DoesNotReturnIf(false)] bool condition, string? message = null)
    {
        if (!condition)
            throw new TestAssertionException(message ?? "Expected condition to be true, but was false.");
    }

    public static void False([DoesNotReturnIf(true)] bool condition, string? message = null)
    {
        if (condition)
            throw new TestAssertionException(message ?? "Expected condition to be false, but was true.");
    }

    public static void Equal<T>(T expected, T actual, string? message = null)
    {
        if (!EqualityComparer<T>.Default.Equals(expected, actual))
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected <{expected}>, but got <{actual}>.");
        }
    }

    public static void NotEqual<T>(T notExpected, T actual, string? message = null)
    {
        if (EqualityComparer<T>.Default.Equals(notExpected, actual))
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Did not expect <{notExpected}>.");
        }
    }

    public static void Null(object? value, string? message = null)
    {
        if (value is not null)
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected null, but got <{value}>.");
        }
    }

    public static void NotNull([NotNull] object? value, string? message = null)
    {
        if (value is null)
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected non-null value.");
        }
    }

    public static void InRange(int actual, int minInclusive, int maxInclusive, string? message = null)
    {
        if (actual < minInclusive || actual > maxInclusive)
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected value in [{minInclusive}, {maxInclusive}], but got {actual}.");
        }
    }

    public static void InRange(double actual, double minInclusive, double maxInclusive, string? message = null)
    {
        if (double.IsNaN(actual) || actual < minInclusive || actual > maxInclusive)
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected value in [{minInclusive}, {maxInclusive}], but got {actual}.");
        }
    }

    public static void Contains(string expectedSubstring, string actual, string? message = null)
    {
        if (actual is null || !actual.Contains(expectedSubstring, StringComparison.Ordinal))
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected string to contain \"{expectedSubstring}\".");
        }
    }

    public static void SequenceEqual<T>(IReadOnlyList<T> expected, IReadOnlyList<T> actual, string? message = null)
    {
        if (expected.Count != actual.Count)
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Sequence length mismatch: expected {expected.Count}, got {actual.Count}.");
        }

        var comparer = EqualityComparer<T>.Default;
        for (int i = 0; i < expected.Count; i++)
        {
            if (!comparer.Equals(expected[i], actual[i]))
            {
                string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
                throw new TestAssertionException($"{prefix}Sequence differs at index {i}: expected <{expected[i]}>, got <{actual[i]}>.");
            }
        }
    }

    public static TException Throws<TException>(Action action, string? message = null) where TException : Exception
    {
        try
        {
            action();
        }
        catch (TException ex)
        {
            return ex;
        }
        catch (Exception ex)
        {
            string prefix = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
            throw new TestAssertionException($"{prefix}Expected {typeof(TException).Name}, but threw {ex.GetType().Name}: {ex.Message}");
        }

        string p = string.IsNullOrEmpty(message) ? "" : $"{message}: ";
        throw new TestAssertionException($"{p}Expected {typeof(TException).Name}, but no exception was thrown.");
    }
}

public sealed class TestRunner
{
    private readonly List<(string Suite, string Name, Func<Task> Body)> _tests = new();

    public void Add(string suite, string name, Action body)
    {
        _tests.Add((suite, name, () =>
        {
            body();
            return Task.CompletedTask;
        }));
    }

    public void AddAsync(string suite, string name, Func<Task> body)
    {
        _tests.Add((suite, name, body));
    }

    public async Task<int> RunAllAsync()
    {
        int passed = 0;
        int failed = 0;
        string? currentSuite = null;

        foreach (var (suite, name, body) in _tests)
        {
            if (!string.Equals(currentSuite, suite, StringComparison.Ordinal))
            {
                currentSuite = suite;
                Console.WriteLine($"== {suite} ==");
            }

            try
            {
                await body().ConfigureAwait(false);
                passed++;
                Console.WriteLine($"  [PASS] {name}");
            }
            catch (Exception ex)
            {
                failed++;
                Console.WriteLine($"  [FAIL] {name}");
                Console.WriteLine($"         {ex.GetType().Name}: {ex.Message}");
                if (ex is not TestAssertionException && ex.StackTrace is not null)
                {
                    Console.WriteLine(ex.StackTrace);
                }
            }
        }

        Console.WriteLine();
        Console.WriteLine($"Summary: {passed} passed, {failed} failed, {_tests.Count} total.");
        return failed == 0 ? 0 : 1;
    }
}

/// <summary>
/// Lightweight in-memory bidirectional stream pair suitable for System.Net.WebSockets.WebSocket.CreateFromStream
/// without requiring System.IO.Pipelines or TCP sockets.
/// </summary>
public sealed class DuplexStream : Stream
{
    private sealed class PipeBuffer
    {
        private readonly object _lock = new();
        private readonly Queue<byte[]> _chunks = new();
        private int _headOffset;
        private bool _completed;
        private TaskCompletionSource? _waiter;

        public void Write(ReadOnlySpan<byte> data)
        {
            if (data.Length == 0)
                return;

            byte[] copy = data.ToArray();
            TaskCompletionSource? waiter;
            lock (_lock)
            {
                if (_completed)
                    throw new IOException("The duplex stream has been closed.");

                _chunks.Enqueue(copy);
                waiter = _waiter;
                _waiter = null;
            }
            waiter?.TrySetResult();
        }

        public async ValueTask<int> ReadAsync(Memory<byte> destination, CancellationToken cancellationToken)
        {
            if (destination.Length == 0)
                return 0;

            while (true)
            {
                TaskCompletionSource waiter;
                lock (_lock)
                {
                    if (_chunks.Count > 0)
                    {
                        byte[] head = _chunks.Peek();
                        int available = head.Length - _headOffset;
                        int toCopy = Math.Min(available, destination.Length);
                        head.AsSpan(_headOffset, toCopy).CopyTo(destination.Span);
                        _headOffset += toCopy;
                        if (_headOffset >= head.Length)
                        {
                            _chunks.Dequeue();
                            _headOffset = 0;
                        }
                        return toCopy;
                    }

                    if (_completed)
                        return 0;

                    cancellationToken.ThrowIfCancellationRequested();

                    _waiter ??= new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                    waiter = _waiter;
                }

                using var reg = cancellationToken.Register(
                    static s => ((TaskCompletionSource)s!).TrySetCanceled(),
                    waiter);
                await waiter.Task.ConfigureAwait(false);
            }
        }

        public void Complete()
        {
            TaskCompletionSource? waiter;
            lock (_lock)
            {
                if (_completed) return;
                _completed = true;
                waiter = _waiter;
                _waiter = null;
            }
            waiter?.TrySetResult();
        }
    }

    private readonly PipeBuffer _inbound;
    private readonly PipeBuffer _outbound;
    private int _disposed;

    private DuplexStream(PipeBuffer inbound, PipeBuffer outbound)
    {
        _inbound = inbound;
        _outbound = outbound;
    }

    public static (DuplexStream ClientStream, DuplexStream ServerStream) CreatePair()
    {
        var clientToServer = new PipeBuffer();
        var serverToClient = new PipeBuffer();
        return (
            new DuplexStream(serverToClient, clientToServer),
            new DuplexStream(clientToServer, serverToClient)
        );
    }

    public override bool CanRead => Volatile.Read(ref _disposed) == 0;
    public override bool CanSeek => false;
    public override bool CanWrite => Volatile.Read(ref _disposed) == 0;
    public override long Length => throw new NotSupportedException();
    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    public override void Flush() { }
    public override Task FlushAsync(CancellationToken cancellationToken) => Task.CompletedTask;
    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();
    public override void SetLength(long value) => throw new NotSupportedException();

    public override int Read(byte[] buffer, int offset, int count)
    {
        ValidateBufferArguments(buffer, offset, count);
        return _inbound.ReadAsync(buffer.AsMemory(offset, count), CancellationToken.None).AsTask().GetAwaiter().GetResult();
    }

    public override Task<int> ReadAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        ValidateBufferArguments(buffer, offset, count);
        return _inbound.ReadAsync(buffer.AsMemory(offset, count), cancellationToken).AsTask();
    }

    public override ValueTask<int> ReadAsync(Memory<byte> buffer, CancellationToken cancellationToken = default) =>
        _inbound.ReadAsync(buffer, cancellationToken);

    public override void Write(byte[] buffer, int offset, int count)
    {
        ValidateBufferArguments(buffer, offset, count);
        _outbound.Write(buffer.AsSpan(offset, count));
    }

    public override void Write(ReadOnlySpan<byte> buffer) =>
        _outbound.Write(buffer);

    public override Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        ValidateBufferArguments(buffer, offset, count);
        cancellationToken.ThrowIfCancellationRequested();
        _outbound.Write(buffer.AsSpan(offset, count));
        return Task.CompletedTask;
    }

    public override ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        if (cancellationToken.IsCancellationRequested)
            return ValueTask.FromCanceled(cancellationToken);
        _outbound.Write(buffer.Span);
        return ValueTask.CompletedTask;
    }

    protected override void Dispose(bool disposing)
    {
        if (Interlocked.Exchange(ref _disposed, 1) == 0 && disposing)
        {
            _outbound.Complete();
            _inbound.Complete();
        }
        base.Dispose(disposing);
    }
}
