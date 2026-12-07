using PlanetForge.Core.Content;
using PlanetForge.Core.Multiplayer;

var builder = WebApplication.CreateBuilder(args);

bool hasConfiguredUrls =
    !string.IsNullOrWhiteSpace(builder.Configuration["urls"]) ||
    !string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("ASPNETCORE_URLS")) ||
    args.Any(a => a.StartsWith("--urls", StringComparison.OrdinalIgnoreCase));

if (!hasConfiguredUrls)
{
    builder.WebHost.UseUrls("http://localhost:5080");
}

builder.Services.AddSingleton(GameRegistry.Default);
builder.Services.AddSingleton<LobbyManager>();

var app = builder.Build();

app.UseDefaultFiles();
app.UseStaticFiles();

app.UseWebSockets(new WebSocketOptions
{
    KeepAliveInterval = TimeSpan.FromSeconds(30)
});

app.MapGet("/health", () => Results.Json(new { status = "ok" }, ProtocolJson.Options));

app.MapGet("/api/catalog", (GameRegistry registry) =>
    Results.Json(registry.ToCatalog(), ProtocolJson.Options));

app.Map("/ws", async (HttpContext context, LobbyManager lobbyManager) =>
{
    if (!context.WebSockets.IsWebSocketRequest)
    {
        context.Response.StatusCode = StatusCodes.Status400BadRequest;
        return;
    }

    using var socket = await context.WebSockets.AcceptWebSocketAsync();
    await lobbyManager.HandleWebSocketAsync(socket, context.RequestAborted);
});

app.Run();
