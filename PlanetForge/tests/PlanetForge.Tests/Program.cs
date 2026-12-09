using PlanetForge.Tests;

if (args.Length >= 2 && string.Equals(args[0], "--live-ws", StringComparison.OrdinalIgnoreCase))
{
    return await MultiplayerIntegrationTests.RunLiveServerSmokeAsync(args[1]);
}

var runner = new TestRunner();

WorldAndExplorationTests.Register(runner);
FactoryAndProgressionTests.Register(runner);
MultiplayerIntegrationTests.Register(runner);
StaticContractTests.Register(runner);
AdversarialRegressionTests.Register(runner);
SaveAndLauncherTests.Register(runner);
R1ToR5AcceptanceTests.Register(runner);
V4ExpansionTests.Register(runner);

return await runner.RunAllAsync();
