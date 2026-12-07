using System.Text.RegularExpressions;
using PlanetForge.Core.Content;

namespace PlanetForge.Tests;

public static class StaticContractTests
{
    private const string Suite = "StaticContractTests";

    private static readonly string[] RequiredWwwrootFiles =
    [
        "index.html",
        "css/style.css",
        "js/net.js",
        "js/renderer.js",
        "js/hud.js",
        "js/input.js",
        "js/main.js"
    ];

    private static readonly string[] RequiredDomIds =
    [
        "screen-lobby", "input-player-name", "btn-create-lobby", "input-room-code", "btn-join-lobby",
        "lobby-room-panel", "lobby-code-display", "lobby-player-list", "lobby-player-count", "btn-start-game", "lobby-error",
        "screen-game", "game-canvas", "hud-room-code", "hud-player-count", "hud-drill-tier", "hud-machine-tier", "hud-explored-pct", "hud-status-toast",
        "panel-inventory", "panel-build-bar", "panel-inspector", "panel-upgrades", "panel-goal", "panel-players",
        "btn-upgrade-drill", "btn-upgrade-machine", "btn-leave-game"
    ];

    private static string FindPlanetForgeRoot()
    {
        string[] startDirs = [Directory.GetCurrentDirectory(), AppContext.BaseDirectory];
        foreach (string start in startDirs)
        {
            var dir = new DirectoryInfo(start);
            while (dir is not null)
            {
                if (File.Exists(Path.Combine(dir.FullName, "PlanetForge.sln")))
                    return dir.FullName;

                string nested = Path.Combine(dir.FullName, "PlanetForge");
                if (File.Exists(Path.Combine(nested, "PlanetForge.sln")))
                    return nested;

                dir = dir.Parent;
            }
        }

        throw new DirectoryNotFoundException("Could not locate PlanetForge root directory containing PlanetForge.sln.");
    }

    public static void Register(TestRunner runner)
    {
        runner.Add(Suite, "Required wwwroot files exist", () =>
        {
            string root = FindPlanetForgeRoot();
            string wwwroot = Path.Combine(root, "src", "PlanetForge.Server", "wwwroot");
            Assert.True(Directory.Exists(wwwroot), $"Missing wwwroot directory: {wwwroot}");

            foreach (string relPath in RequiredWwwrootFiles)
            {
                string fullPath = Path.Combine(wwwroot, relPath.Replace('/', Path.DirectorySeparatorChar));
                Assert.True(File.Exists(fullPath), $"Missing required wwwroot file: {relPath}");
                Assert.True(new FileInfo(fullPath).Length > 0, $"Required file is empty: {relPath}");
            }
        });

        runner.Add(Suite, "index.html has all 28 required DOM IDs without duplicates and loads js/main.js as module", () =>
        {
            string root = FindPlanetForgeRoot();
            string htmlPath = Path.Combine(root, "src", "PlanetForge.Server", "wwwroot", "index.html");
            string html = File.ReadAllText(htmlPath);

            var idMatches = Regex.Matches(html, @"\bid\s*=\s*""([^""]+)""");
            var seenIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (Match m in idMatches)
            {
                string id = m.Groups[1].Value;
                Assert.True(seenIds.Add(id), $"Duplicate DOM id '{id}' found in index.html.");
            }

            Assert.Equal(28, RequiredDomIds.Length);
            foreach (string requiredId in RequiredDomIds)
            {
                Assert.True(seenIds.Contains(requiredId), $"Missing required DOM id '{requiredId}' in index.html.");
            }

            bool hasModuleScript = Regex.IsMatch(
                html,
                @"<script\b[^>]*\btype\s*=\s*""module""[^>]*\bsrc\s*=\s*""js/main\.js""[^>]*>\s*</script>",
                RegexOptions.IgnoreCase);
            Assert.True(hasModuleScript, "index.html must load js/main.js via <script type=\"module\" src=\"js/main.js\">.");
        });

        runner.Add(Suite, "wwwroot/js/*.js have balanced delimiters/quotes, valid ES module imports/exports, and zero innerHTML", () =>
        {
            string root = FindPlanetForgeRoot();
            string jsDir = Path.Combine(root, "src", "PlanetForge.Server", "wwwroot", "js");
            string[] jsFiles = Directory.GetFiles(jsDir, "*.js", SearchOption.TopDirectoryOnly);
            Assert.True(jsFiles.Length >= 5, "Expected at least 5 JS modules under wwwroot/js.");

            var exportsByFile = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);

            foreach (string file in jsFiles)
            {
                string source = File.ReadAllText(file);
                string fileName = Path.GetFileName(file);

                Assert.False(
                    source.Contains("innerHTML", StringComparison.Ordinal),
                    $"{fileName} must not use innerHTML.");

                ValidateBalancedJs(fileName, source);
                exportsByFile[Path.GetFullPath(file)] = ExtractExports(source);
            }

            // Validate relative ES module imports resolve to real files and exported symbols
            var importRegex = new Regex(
                @"import\s+(?:\{([^}]+)\}|([A-Za-z_$][A-Za-z0-9_$]*))\s+from\s+[""'](\.[^""']+)[""']",
                RegexOptions.Multiline);

            foreach (string file in jsFiles)
            {
                string source = File.ReadAllText(file);
                string fileName = Path.GetFileName(file);

                foreach (Match match in importRegex.Matches(source))
                {
                    string relTarget = match.Groups[3].Value;
                    string targetPath = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(file)!, relTarget));
                    Assert.True(File.Exists(targetPath), $"{fileName} imports missing module '{relTarget}'.");

                    if (match.Groups[1].Success)
                    {
                        var targetExports = exportsByFile[targetPath];
                        string[] specifiers = match.Groups[1].Value.Split(',', StringSplitOptions.RemoveEmptyEntries);
                        foreach (string spec in specifiers)
                        {
                            string symbol = spec.Trim().Split(" as ", StringSplitOptions.RemoveEmptyEntries)[0].Trim();
                            Assert.True(
                                targetExports.Contains(symbol),
                                $"{fileName} imports '{symbol}' from '{relTarget}', which does not export it.");
                        }
                    }
                }
            }
        });

        runner.Add(Suite, "GameRegistry.Default integrity: valid items, machines, recipes, upgrade costs, no circular tier deps", () =>
        {
            var reg = GameRegistry.Default;

            Assert.True(reg.Biomes.Count >= 4, "Expected at least 4 biomes.");
            Assert.True(reg.Ores.Count >= 5, "Expected at least 5 ores.");
            Assert.True(reg.Machines.Count >= 6, "Expected at least 6 machines.");
            Assert.True(reg.Recipes.Count >= 10, "Expected at least 10 recipes.");
            Assert.True(reg.DrillTiers.Count >= 4, "Expected at least 4 drill tiers.");
            Assert.True(reg.MachineTiers.Count >= 4, "Expected at least 4 machine tiers.");

            // Check biomes
            var biomeIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var b in reg.Biomes)
            {
                Assert.True(biomeIds.Add(b.Id), $"Duplicate biome id '{b.Id}'.");
                Assert.True(b.Tier >= 1);
                Assert.True(b.MoveSpeedMul > 0 && b.MoveSpeedMul <= 2.0);
                Assert.True(b.ColorHex.StartsWith('#'));
            }

            // Check items
            var itemIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in reg.Items)
            {
                Assert.True(itemIds.Add(item.Id), $"Duplicate item id '{item.Id}'.");
                Assert.True(item.Tier >= 1);
                Assert.True(item.ColorHex.StartsWith('#'));
            }

            // Check ores
            foreach (var ore in reg.Ores)
            {
                Assert.True(reg.TryGetBiome(ore.BiomeId, out _), $"Ore '{ore.Id}' references unknown biome '{ore.BiomeId}'.");
                if (ore.SecondaryBiomeIds is not null)
                {
                    foreach (string secBiome in ore.SecondaryBiomeIds)
                        Assert.True(reg.TryGetBiome(secBiome, out _), $"Ore '{ore.Id}' references unknown secondary biome '{secBiome}'.");
                }
                Assert.True(reg.TryGetItem(ore.Id, out var oreItem) && oreItem.IsRawOre, $"Ore '{ore.Id}' missing raw-ore ItemDef.");
                Assert.True(ore.MineReserveRange.Min > 0 && ore.MineReserveRange.Max >= ore.MineReserveRange.Min);
                Assert.InRange(ore.RequiredDrillTier, 1, reg.MaxDrillTier);
            }

            // Check machines
            foreach (var machine in reg.Machines)
            {
                Assert.True(machine.BaseCycleMs > 0, $"Machine '{machine.Id}' must have positive BaseCycleMs.");
                Assert.InRange(machine.RequiredMachineTier, 1, reg.MaxMachineTier);
                foreach (var (itemId, qty) in machine.BuildCost)
                {
                    Assert.True(reg.TryGetItem(itemId, out _), $"Machine '{machine.Id}' buildCost references unknown item '{itemId}'.");
                    Assert.True(qty > 0);
                }
            }

            // Check recipes
            foreach (var recipe in reg.Recipes)
            {
                Assert.True(reg.TryGetMachine(recipe.MachineId, out var machine), $"Recipe '{recipe.Id}' references unknown machine '{recipe.MachineId}'.");
                Assert.Equal(MachineCategory.Processor, machine.Category);
                Assert.True(recipe.RequiredMachineTier >= machine.RequiredMachineTier,
                    $"Recipe '{recipe.Id}' tier {recipe.RequiredMachineTier} < machine tier {machine.RequiredMachineTier}.");
                Assert.True(recipe.DurationMs > 0);
                Assert.True(recipe.Inputs.Count > 0);
                Assert.True(recipe.Outputs.Count > 0);

                foreach (var (inId, qty) in recipe.Inputs)
                {
                    Assert.True(reg.TryGetItem(inId, out _), $"Recipe '{recipe.Id}' input references unknown item '{inId}'.");
                    Assert.True(qty > 0);
                }
                foreach (var (outId, qty) in recipe.Outputs)
                {
                    Assert.True(reg.TryGetItem(outId, out _), $"Recipe '{recipe.Id}' output references unknown item '{outId}'.");
                    Assert.True(qty > 0);
                }
            }

            // Check contiguous tiers & upgrade costs & reachability (no circular tier dependencies)
            for (int i = 0; i < reg.DrillTiers.Count; i++)
            {
                var dt = reg.DrillTiers[i];
                Assert.Equal(i + 1, dt.Tier);
                Assert.True(dt.ExtractYield >= (i == 0 ? 1 : reg.DrillTiers[i - 1].ExtractYield));
                Assert.True(dt.CooldownMs > 0);
                foreach (var (itemId, qty) in dt.Cost)
                {
                    Assert.True(reg.TryGetItem(itemId, out _), $"DrillTier {dt.Tier} cost references unknown item '{itemId}'.");
                    Assert.True(qty > 0);
                }
            }

            for (int i = 0; i < reg.MachineTiers.Count; i++)
            {
                var mt = reg.MachineTiers[i];
                Assert.Equal(i + 1, mt.Tier);
                Assert.True(mt.SpeedMultiplier >= (i == 0 ? 1.0 : reg.MachineTiers[i - 1].SpeedMultiplier));
                foreach (var (itemId, qty) in mt.Cost)
                {
                    Assert.True(reg.TryGetItem(itemId, out _), $"MachineTier {mt.Tier} cost references unknown item '{itemId}'.");
                    Assert.True(qty > 0);
                }
            }

            // Progression deadlock / circular dependency verification:
            // Simulate monotonically unlocking drill and machine tiers using only items obtainable from already-unlocked tiers
            int curDrill = 1;
            int curMachine = 1;
            bool progressed = true;
            while (progressed && (curDrill < reg.MaxDrillTier || curMachine < reg.MaxMachineTier))
            {
                progressed = false;
                var obtainable = ComputeObtainableItems(reg, curDrill, curMachine);

                if (curDrill < reg.MaxDrillTier && reg.DrillTiers[curDrill].Cost.Keys.All(k => obtainable.Contains(k)))
                {
                    curDrill++;
                    progressed = true;
                }

                obtainable = ComputeObtainableItems(reg, curDrill, curMachine);
                if (curMachine < reg.MaxMachineTier && reg.MachineTiers[curMachine].Cost.Keys.All(k => obtainable.Contains(k)))
                {
                    curMachine++;
                    progressed = true;
                }
            }

            Assert.Equal(reg.MaxDrillTier, curDrill, "Drill progression deadlocked before reaching MaxDrillTier.");
            Assert.Equal(reg.MaxMachineTier, curMachine, "Machine progression deadlocked before reaching MaxMachineTier.");

            var finalObtainable = ComputeObtainableItems(reg, curDrill, curMachine);
            Assert.True(reg.Goal.Required.Count > 0, "Goal must require at least one item.");
            foreach (var (goalItemId, qty) in reg.Goal.Required)
            {
                Assert.True(reg.TryGetItem(goalItemId, out _), $"Goal references unknown item '{goalItemId}'.");
                Assert.True(qty > 0);
                Assert.True(finalObtainable.Contains(goalItemId), $"Goal item '{goalItemId}' is not obtainable.");
            }
        });
    }

    private static HashSet<string> ComputeObtainableItems(GameRegistry reg, int drillTier, int machineTier)
    {
        var items = new HashSet<string>(reg.StarterInventory.Keys, StringComparer.Ordinal);
        int maxHandOreTier = reg.GetDrillTier(drillTier).MaxOreTier;
        int maxExtractorOreTier = reg.GetMachineTier(machineTier).MaxExtractorOreTier;

        foreach (var ore in reg.Ores)
        {
            if (ore.RequiredDrillTier <= maxHandOreTier || ore.RequiredDrillTier <= maxExtractorOreTier)
                items.Add(ore.Id);
        }

        bool changed = true;
        while (changed)
        {
            changed = false;
            foreach (var recipe in reg.Recipes)
            {
                var machine = reg.GetMachine(recipe.MachineId);
                if (machine.RequiredMachineTier > machineTier || recipe.RequiredMachineTier > machineTier)
                    continue;

                if (recipe.Inputs.Keys.All(k => items.Contains(k)))
                {
                    foreach (string outId in recipe.Outputs.Keys)
                    {
                        if (items.Add(outId))
                            changed = true;
                    }
                }
            }
        }

        return items;
    }

    private static HashSet<string> ExtractExports(string source)
    {
        var exports = new HashSet<string>(StringComparer.Ordinal);

        foreach (Match m in Regex.Matches(source, @"\bexport\s+(?:async\s+)?(?:function|class|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)"))
        {
            exports.Add(m.Groups[1].Value);
        }

        foreach (Match m in Regex.Matches(source, @"\bexport\s*\{([^}]+)\}"))
        {
            foreach (string part in m.Groups[1].Value.Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                string trimmed = part.Trim();
                var asParts = trimmed.Split(" as ", StringSplitOptions.RemoveEmptyEntries);
                string exportedName = asParts.Length > 1 ? asParts[1].Trim() : asParts[0].Trim();
                if (!string.IsNullOrEmpty(exportedName))
                    exports.Add(exportedName);
            }
        }

        return exports;
    }

    private static void ValidateBalancedJs(string fileName, string source)
    {
        var stack = new Stack<char>();
        int i = 0;
        int len = source.Length;

        while (i < len)
        {
            char c = source[i];

            // Line comment
            if (c == '/' && i + 1 < len && source[i + 1] == '/')
            {
                i += 2;
                while (i < len && source[i] != '\n') i++;
                continue;
            }

            // Block comment
            if (c == '/' && i + 1 < len && source[i + 1] == '*')
            {
                i += 2;
                bool closed = false;
                while (i + 1 < len)
                {
                    if (source[i] == '*' && source[i + 1] == '/')
                    {
                        i += 2;
                        closed = true;
                        break;
                    }
                    i++;
                }
                Assert.True(closed, $"{fileName}: Unclosed block comment.");
                continue;
            }

            // String or template literal
            if (c == '\'' || c == '"' || c == '`')
            {
                char quote = c;
                i++;
                bool closed = false;
                while (i < len)
                {
                    char sc = source[i];
                    if (sc == '\\')
                    {
                        i += 2;
                        continue;
                    }
                    if (sc == quote)
                    {
                        i++;
                        closed = true;
                        break;
                    }
                    if (quote != '`' && (sc == '\n' || sc == '\r'))
                    {
                        Assert.True(false, $"{fileName}: Unterminated string literal.");
                    }
                    i++;
                }
                Assert.True(closed, $"{fileName}: Unterminated {quote} literal.");
                continue;
            }

            if (c == '{' || c == '(' || c == '[')
            {
                stack.Push(c);
            }
            else if (c == '}' || c == ')' || c == ']')
            {
                Assert.True(stack.Count > 0, $"{fileName}: Unexpected closing '{c}' at index {i}.");
                char open = stack.Pop();
                char expected = open switch
                {
                    '{' => '}',
                    '(' => ')',
                    '[' => ']',
                    _ => '\0'
                };
                Assert.Equal(expected, c, $"{fileName}: Mismatched delimiter at index {i}");
            }

            i++;
        }

        Assert.Equal(0, stack.Count, $"{fileName}: Unclosed delimiter(s) remaining.");
    }
}
