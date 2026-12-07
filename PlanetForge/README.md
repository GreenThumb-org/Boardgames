# PlanetForge

**PlanetForge** is a multiplayer Satisfactory / Robot-Planet-style 2D top-down exploration and factory-automation web game. Up to 6 players share a planet, push back the fog-of-war, extract finite ore veins across 4 biome tiers, build multi-step conveyor and machine production lines, unlock drill and machinery upgrades, and complete the Hub's orbital resource goal together.

## Launching & Hosting

PlanetForge runs 100% client-side in any modern browser—no backend server is required.

- **Dynamic Launcher**: Open the repository's root `index.html` (which loads `PlanetForge/card.js`) and click the **PlanetForge** card.
- **Direct Launch**: Open `PlanetForge/index.html` directly on any static host:
  - **GitHub Pages** (or any static web host)
  - **VS Code Live Server**
  - **Python**: `python -m http.server` from the repository root, then visit `http://localhost:8000/` or `http://localhost:8000/PlanetForge/`
- **Optional .NET Server**: You can also host it via ASP.NET Core from `PlanetForge/`:
  ```powershell
  dotnet run --project src/PlanetForge.Server --nologo
  ```
  (Defaults to `http://localhost:5080`; override with `--urls "http://localhost:5090"` or `ASPNETCORE_URLS`.)

## Cross-Network 1–6 Player Multiplayer

- **Zero-Setup Transport**: Uses a **Multi-Relay MQTT over WSS** mesh with an automatic **Port-443 HTTPS `ntfy.sh` fallback**, allowing players across different networks, NATs, and restrictive firewalls to connect without port forwarding or a dedicated server.
- **Invite Links (`?code=`)**: Creating a lobby generates a room code and shareable `?code=<ROOM_CODE>` invite link that auto-fills and joins the session when opened.
- **Mid-Game Join & Reconnect**: Teammates can join an active expedition mid-game or reconnect after a page reload or network drop—their robot position, explored terrain, machines, and shared stockpile stay synchronized.
- **Automatic Host Migration**: If the current host disconnects, another connected player automatically takes over simulation authority so the factory keeps running without interruption.

## Save & Continue Later

- **Auto-Save**: Active worlds are periodically auto-saved in the browser so progress is preserved across sessions.
- **Browser Save Slots**: Create, overwrite, load, or delete manual save slots stored locally in the browser (`localStorage`).
- **`.json` Export / Import**: Export any saved world or active game state to a portable `.json` file for backup or sharing, and import `.json` save files back into your save slots.
- **Resume into New Multiplayer Lobbies**: Load any saved world (auto-save, manual slot, or imported `.json`) when hosting a new lobby to continue exploring and building together with friends, keeping all explored fog-of-war, mine reserves, placed machines, conveyor items, upgrades, and Hub progress intact.

## Playing in the Browser

### Controls
- **WASD / Arrow Keys**: Move your robot and reveal uncharted terrain (fog-of-war).
- **Left-Click Mine** (with *Interact / Drill* selected): Manually extract ore from an adjacent vein.
- **1–6 or Build Bar + Left-Click Tile**: Place an Extractor, Conveyor Belt, Smelter, Constructor, Assembler, or Quantum Fabricator.
- **R**: Rotate machine / conveyor output direction (`N`, `E`, `S`, `W`).
- **Left-Click Placed Machine**: Open the **Machine Inspector** to select a recipe, deposit inputs from the Shared Stockpile, collect outputs, or dismantle (full resource refund).
- **Esc**: Clear the active build tool or close the Machine Inspector.

### Crafting Chain & Progression Overview
1. **Biomes & Finite Ores**:
   - **Verdant Landing Flats (T1)**: `Iron Ore`, `Copper Ore` (Hand Drill Mk1 / Grid Mk1)
   - **Rust & Silica Dunes (T2)**: `Silicon Quartz` (requires Drill Mk2 / Grid Mk2)
   - **Basalt Crags (T3)**: `Titanium Vein` (requires Drill Mk3 / Grid Mk3)
   - **Luminescent Crystal Ridge (T4)**: `Quantum Crystal` (requires Drill Mk4 / Grid Mk4)
2. **Multi-Step Production**:
   - **Auto-Extractor** (on a mine) → **Conveyor Belt** → **Smelter** (`iron_ingot`, `copper_ingot`, `silicon_wafer`, `titanium_ingot`)
   - **Constructor**: `iron_plate`, `copper_wire`, `reinforced_frame`
   - **Assembler** (Grid Mk2+): `circuit_board`, `servo_motor`
   - **Quantum Fabricator** (Grid Mk3+): `orbital_relay`
3. **Upgrades & Hub Goal**:
   - Upgrade **Drills (Mk1–Mk4)** for higher ore tiers, larger yield per swing, and shorter cooldowns.
   - Upgrade **Machinery Grid (Mk1–Mk4)** to unlock `Assembler`, `Quantum Fabricator`, higher-tier automated extraction, and up to `2.5x` processing/conveyor speed.
   - Deliver crafted parts from the Shared Stockpile to the **Hub Orbital Goal** (`20 Iron Plate`, `10 Circuit Board`, `6 Servo Motor`, `4 Orbital Relay`) to win together.

## Running Tests

Run both the JavaScript ES module unit suite and the .NET test suite from the repository root:

```powershell
# JavaScript simulation, save/restore & static contract tests (Node.js)
node PlanetForge/tests/unit.test.mjs

# .NET simulation, protocol, save snapshot & static contract tests (.NET 10 SDK)
dotnet run --project PlanetForge/tests/PlanetForge.Tests --nologo
```

## Extending Content (`GameRegistry`)

All biomes, ores, items, machines, recipes, upgrade tiers, and Hub goal targets are data-driven records defined in `PlanetForge/src/PlanetForge.Core/Content/GameRegistry.cs` (`ContentModels.cs`) and mirrored in `PlanetForge/js/catalog.js`. To add new content, update both registries (and `GET /api/catalog` on the optional .NET server automatically exposes the updated registry).
