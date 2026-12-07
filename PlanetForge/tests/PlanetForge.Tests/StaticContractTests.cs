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
        "js/catalog.js",
        "js/engine.js",
        "js/save.js",
        "js/relay.js",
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
        "btn-upgrade-drill", "btn-upgrade-machine", "btn-leave-game",
        "select-map-size", "btn-lobby-guide", "modal-guide", "modal-guide-body", "btn-close-guide-modal", "lobby-map-size",
        "tab-btn-factory", "tab-btn-workbench", "tab-btn-guide",
        "tab-panel-factory", "tab-panel-workbench", "tab-panel-guide",
        "workbench-proximity-banner", "workbench-recipe-list", "guide-content-body",
        "panel-scanner", "scanner-resource-select", "scanner-readout",
        "hud-planet-name", "tab-btn-build", "tab-panel-build", "build-catalog-list",
        "modal-planets", "modal-planets-body", "btn-close-planets-modal", "planet-fade-overlay"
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

        runner.Add(Suite, "index.html has all 46 required V3 DOM IDs without duplicates, omits Shared Stockpile, and loads js/main.js as module", () =>
        {
            string root = FindPlanetForgeRoot();
            string htmlPath = Path.Combine(root, "src", "PlanetForge.Server", "wwwroot", "index.html");
            string html = File.ReadAllText(htmlPath);

            Assert.False(html.Contains("Shared Stockpile", StringComparison.OrdinalIgnoreCase), "index.html must not contain 'Shared Stockpile'.");
            Assert.False(html.Contains("sharedInventory", StringComparison.OrdinalIgnoreCase), "index.html must not contain 'sharedInventory'.");
            Assert.Contains("Personal Inventory", html, "index.html must show 'Personal Inventory'.");

            var idMatches = Regex.Matches(html, @"\bid\s*=\s*""([^""]+)""");
            var seenIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (Match m in idMatches)
            {
                string id = m.Groups[1].Value;
                Assert.True(seenIds.Add(id), $"Duplicate DOM id '{id}' found in index.html.");
            }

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

        runner.Add(Suite, "wwwroot/js/*.js and tests/unit.test.mjs have balanced delimiters/quotes, valid ES module imports/exports, catalog dual-lookup, zero innerHTML, and no sharedInventory", () =>
        {
            string root = FindPlanetForgeRoot();
            string jsDir = Path.Combine(root, "src", "PlanetForge.Server", "wwwroot", "js");
            string[] jsFiles = Directory.GetFiles(jsDir, "*.js", SearchOption.TopDirectoryOnly);
            Assert.True(jsFiles.Length >= 9, "Expected at least 9 JS modules under wwwroot/js.");

            var exportsByFile = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);

            foreach (string file in jsFiles)
            {
                string source = File.ReadAllText(file);
                string fileName = Path.GetFileName(file);

                Assert.False(
                    source.Contains("innerHTML", StringComparison.Ordinal),
                    $"{fileName} must not use innerHTML.");
                Assert.False(
                    source.Contains("sharedInventory", StringComparison.OrdinalIgnoreCase),
                    $"{fileName} must not reference sharedInventory.");
                Assert.False(
                    source.Contains("Shared Stockpile", StringComparison.OrdinalIgnoreCase),
                    $"{fileName} must not reference 'Shared Stockpile'.");

                ValidateBalancedJs(fileName, source);
                exportsByFile[Path.GetFullPath(file)] = ExtractExports(source);
            }

            // Also validate root JS mirror exports and tests/unit.test.mjs syntax & imports
            string rootJsDir = Path.Combine(root, "js");
            var rootExportsByFile = new Dictionary<string, HashSet<string>>(StringComparer.OrdinalIgnoreCase);
            foreach (string file in Directory.GetFiles(rootJsDir, "*.js", SearchOption.TopDirectoryOnly))
            {
                rootExportsByFile[Path.GetFullPath(file)] = ExtractExports(File.ReadAllText(file));
            }

            string unitTestPath = Path.Combine(root, "tests", "unit.test.mjs");
            Assert.True(File.Exists(unitTestPath), "Missing tests/unit.test.mjs");
            string unitSource = File.ReadAllText(unitTestPath);
            ValidateBalancedJs("unit.test.mjs", unitSource);
            var mjsImportRegex = new Regex(
                @"import\s+\{([^}]+)\}\s+from\s+[""'](\.\./js/[^""']+)[""']",
                RegexOptions.Multiline);
            foreach (Match match in mjsImportRegex.Matches(unitSource))
            {
                string relTarget = match.Groups[2].Value;
                string targetPath = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(unitTestPath)!, relTarget));
                Assert.True(File.Exists(targetPath), $"unit.test.mjs imports missing module '{relTarget}'.");
                var targetExports = rootExportsByFile[targetPath];
                foreach (string spec in match.Groups[1].Value.Split(',', StringSplitOptions.RemoveEmptyEntries))
                {
                    string symbol = spec.Trim().Split(" as ", StringSplitOptions.RemoveEmptyEntries)[0].Trim();
                    Assert.True(
                        targetExports.Contains(symbol),
                        $"unit.test.mjs imports '{symbol}' from '{relTarget}', which does not export it.");
                }
            }

            string catalogPath = Path.GetFullPath(Path.Combine(jsDir, "catalog.js"));
            Assert.True(exportsByFile[catalogPath].Contains("createDualLookup"), "catalog.js must export createDualLookup.");
            string catalogSource = File.ReadAllText(catalogPath);
            Assert.Contains("createDualLookup(", catalogSource, "catalog.js must use createDualLookup in buildCatalogIndex.");
            Assert.Contains("get:", catalogSource, "createDualLookup must define .get.");
            Assert.Contains("has:", catalogSource, "createDualLookup must define .has.");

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

        runner.Add(Suite, "GameRegistry.Default V4 integrity: 7 ores, 18 machines (incl. Hub, Storage Mk1-3, Splitter, Merger, Rocket), 23 recipes, 9 milestones, and obtainable Final Goal", () =>
        {
            var reg = GameRegistry.Default;

            Assert.True(reg.Biomes.Count >= 4, "Expected at least 4 biomes.");
            Assert.Equal(3, reg.MapSizes.Count);
            Assert.Equal(7, reg.Ores.Count);
            Assert.True(reg.Items.Count >= 25, "Expected at least 25 items.");
            Assert.Equal(18, reg.Machines.Count);
            Assert.Equal(23, reg.Recipes.Count);
            Assert.True(reg.ManualRecipes.Count >= 20, "Expected at least 20 manual recipes.");
            Assert.Equal(9, reg.Milestones.Count);
            Assert.Equal(3, GameRegistry.MaxTier);

            var hubDef = reg.GetMachine("hub");
            Assert.Equal(MachineCategory.Hub, hubDef.Category);
            Assert.Equal(3, hubDef.FootprintW);
            Assert.Equal(3, hubDef.FootprintH);
            Assert.Equal(0, hubDef.BuildCost.Count);
            Assert.Equal(200, hubDef.StorageCapacity);

            var s1 = reg.GetMachine("storage_mk1");
            var s2 = reg.GetMachine("storage_mk2");
            var s3 = reg.GetMachine("storage_mk3");
            Assert.Equal(MachineCategory.Storage, s1.Category);
            Assert.Equal(MachineCategory.Storage, s2.Category);
            Assert.Equal(MachineCategory.Storage, s3.Category);
            Assert.True(s1.StorageCapacity == 40 && s2.StorageCapacity == 160 && s3.StorageCapacity == 500);
            Assert.True(s1.StorageCapacity < s2.StorageCapacity && s2.StorageCapacity < s3.StorageCapacity);
            Assert.True(s1.FootprintW == 1 && s1.FootprintH == 1);
            Assert.True(s2.FootprintW == 2 && s2.FootprintH == 2);
            Assert.True(s3.FootprintW == 3 && s3.FootprintH == 3);
            Assert.True(s1.FootprintW * s1.FootprintH < s2.FootprintW * s2.FootprintH &&
                        s2.FootprintW * s2.FootprintH < s3.FootprintW * s3.FootprintH);

            var biomeIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var b in reg.Biomes)
            {
                Assert.True(biomeIds.Add(b.Id), $"Duplicate biome id '{b.Id}'.");
                Assert.True(b.Tier >= 1);
                Assert.True(b.MoveSpeedMul > 0 && b.MoveSpeedMul <= 2.0);
                Assert.True(b.ColorHex.StartsWith('#'));
            }

            var itemIds = new HashSet<string>(StringComparer.Ordinal);
            foreach (var item in reg.Items)
            {
                Assert.True(itemIds.Add(item.Id), $"Duplicate item id '{item.Id}'.");
                Assert.InRange(item.Tier, 1, GameRegistry.MaxTier);
                Assert.True(item.ColorHex.StartsWith('#'));
            }

            foreach (var ore in reg.Ores)
            {
                Assert.True(reg.TryGetBiome(ore.BiomeId, out _), $"Ore '{ore.Id}' references unknown biome '{ore.BiomeId}'.");
                if (ore.SecondaryBiomeIds is not null)
                {
                    foreach (string secBiome in ore.SecondaryBiomeIds)
                        Assert.True(reg.TryGetBiome(secBiome, out _), $"Ore '{ore.Id}' references unknown secondary biome '{secBiome}'.");
                }
                Assert.True(reg.TryGetItem(ore.Id, out var oreItem) && oreItem.IsRawOre, $"Ore '{ore.Id}' missing raw-ore ItemDef.");
                Assert.InRange(ore.RequiredDrillTier, 1, GameRegistry.MaxTier);
            }

            foreach (var machine in reg.Machines)
            {
                Assert.True(machine.BaseCycleMs > 0, $"Machine '{machine.Id}' must have positive BaseCycleMs.");
                Assert.InRange(machine.Tier, 1, GameRegistry.MaxTier);
                Assert.True(machine.FootprintW >= 1 && machine.FootprintH >= 1);
                foreach (var (itemId, qty) in machine.BuildCost)
                {
                    Assert.True(reg.TryGetItem(itemId, out _), $"Machine '{machine.Id}' buildCost references unknown item '{itemId}'.");
                    Assert.True(qty > 0);
                }
            }

            foreach (var recipe in reg.Recipes)
            {
                Assert.True(reg.TryGetMachine(recipe.MachineId, out var machine), $"Recipe '{recipe.Id}' references unknown machine '{recipe.MachineId}'.");
                Assert.Equal(MachineCategory.Processor, machine.Category);
                Assert.True(recipe.Tier >= machine.Tier, $"Recipe '{recipe.Id}' tier {recipe.Tier} < machine tier {machine.Tier}.");
                Assert.True(recipe.DurationMs > 0);
                Assert.InRange(recipe.Inputs.Count, 1, machine.InputCount);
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

            // Verify 3-tier milestone progression has no deadlock and makes Final Goal obtainable
            var unlocked = new HashSet<string>(StringComparer.Ordinal);
            int curTier = 1;
            foreach (var m in reg.Milestones)
            {
                Assert.InRange(m.Tier, 1, GameRegistry.MaxTier);
                curTier = Math.Min(GameRegistry.MaxTier, Math.Max(curTier, m.Tier));
                var obtainable = ComputeObtainableItems(reg, curTier, unlocked);
                foreach (var (reqId, qty) in m.Required)
                {
                    Assert.True(reg.TryGetItem(reqId, out _), $"Milestone '{m.Id}' requires unknown item '{reqId}'.");
                    Assert.True(qty > 0);
                    Assert.True(obtainable.Contains(reqId), $"Milestone '{m.Id}' item '{reqId}' is not obtainable at Tier {curTier}.");
                }
                unlocked.Add(m.Id);
                foreach (string u in m.Unlocks) unlocked.Add(u);
                curTier = Math.Min(GameRegistry.MaxTier, Math.Max(curTier, m.Tier));
            }

            var finalObtainable = ComputeObtainableItems(reg, GameRegistry.MaxTier, unlocked);
            Assert.True(reg.Goal.Required.Count > 0, "Goal must require at least one item.");
            foreach (var (goalItemId, qty) in reg.Goal.Required)
            {
                Assert.True(reg.TryGetItem(goalItemId, out _), $"Goal references unknown item '{goalItemId}'.");
                Assert.True(qty > 0);
                Assert.True(finalObtainable.Contains(goalItemId), $"Goal item '{goalItemId}' is not obtainable.");
            }
        });
    }

    private static HashSet<string> ComputeObtainableItems(GameRegistry reg, int currentTier, HashSet<string> unlocked)
    {
        var items = new HashSet<string>(reg.StarterInventory.Keys, StringComparer.Ordinal);
        foreach (var ore in reg.Ores)
        {
            if (ore.RequiredDrillTier <= currentTier)
                items.Add(ore.Id);
        }

        bool changed = true;
        while (changed)
        {
            changed = false;
            foreach (var mr in reg.ManualRecipes)
            {
                if (mr.Tier > currentTier) continue;
                if (!string.IsNullOrEmpty(mr.RequiredMilestoneId) && !unlocked.Contains(mr.RequiredMilestoneId) && !unlocked.Contains(mr.Id))
                    continue;
                if (mr.Inputs.Keys.All(items.Contains))
                {
                    foreach (string outId in mr.Outputs.Keys)
                        if (items.Add(outId)) changed = true;
                }
            }
            foreach (var recipe in reg.Recipes)
            {
                var machine = reg.GetMachine(recipe.MachineId);
                if (machine.Tier > currentTier || recipe.Tier > currentTier) continue;
                if (!string.IsNullOrEmpty(machine.RequiredMilestoneId) && !unlocked.Contains(machine.RequiredMilestoneId) && !unlocked.Contains(machine.Id))
                    continue;
                if (!string.IsNullOrEmpty(recipe.RequiredMilestoneId) && !unlocked.Contains(recipe.RequiredMilestoneId) && !unlocked.Contains(recipe.Id))
                    continue;
                if (recipe.Inputs.Keys.All(items.Contains))
                {
                    foreach (string outId in recipe.Outputs.Keys)
                        if (items.Add(outId)) changed = true;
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

            if (c == '/' && i + 1 < len && source[i + 1] == '/')
            {
                i += 2;
                while (i < len && source[i] != '\n') i++;
                continue;
            }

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
