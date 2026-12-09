# PlanetForge

**PlanetForge** is a multiplayer Satisfactory / Robot-Planet-style 2D top-down exploration and factory-automation web game. Up to 6 players share a planet (`200×200`, `500×500`, or `2000×2000`), push back the fog-of-war, extract **infinite scarce ore veins** with **Impure (0.5x) / Normal (1.0x) / Pure (2.0x)** purities across 4 biome tiers, build multi-tile (`2×2`, `3×3`, `4×4`) production lines with `2 / 5 / 10 items/s` conveyor belts, craft at a **Workbench** (`≤ 4.5` tiles), and advance through **3 Tiers (9 Milestones) → Final Orbital Project Goal → Endless Scaling Waves** together.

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
- **Mid-Game Join & Reconnect**: Teammates can join an active expedition mid-game or reconnect after a page reload or network drop—their robot position, explored terrain, machines, and shared stockpile stay synchronized (using deterministic on-demand biomes + varint-RLE fog-of-war bitsets).
- **Automatic Host Migration**: If the current host disconnects, another connected player automatically takes over simulation authority so the factory keeps running without interruption.

## Save & Continue Later

- **Auto-Save**: Active worlds are periodically auto-saved in the browser so progress is preserved across sessions.
- **Browser Save Slots**: Create, overwrite, load, or delete manual save slots stored locally in the browser (`localStorage`).
- **`.json` Export / Import**: Export any saved world or active game state to a portable `.json` file for backup or sharing, and import `.json` save files back into your save slots.
- **Resume into New Multiplayer Lobbies**: Load any saved world (auto-save, manual slot, or imported `.json`) when hosting a new lobby to continue exploring and building together with friends, keeping all explored fog-of-war, mines, multi-tile machines, conveyor items, milestones, and endless wave progress intact.

## Playing in the Browser

### Controls
- **WASD / Arrow Keys**: Move your robot and reveal uncharted terrain (fog-of-war).
- **Mouse Wheel**: Smoothly zoom in and out (`14px`–`64px` per tile).
- **Left-Click Mine** (with *Interact / Drill* selected): Manually extract ore from a nearby vein (`≤ 3.2` tiles).
- **1–9 or Build Bar + Left-Click Tile**: Place a Conveyor Belt (`Mk1–Mk3`), Drill (`Mk1–Mk3`), Workbench, Smelter (`2×2`), Constructor (`2×2`), Assembler (`3×3`), or Manufacturer (`4×4`).
- **Click & Drag (with Conveyor Belt selected)**: Rapidly lay a line of conveyor belts.
- **R**: Rotate machine / conveyor output direction (`N`, `E`, `S`, `W`).
- **Left-Click Placed Machine**: Open the **Machine Inspector** to select a recipe, feed inputs from the Shared Stockpile, collect outputs, or dismantle.
- **C / Click Minimap**: Recenter camera on your robot (or jump view on the `160×160` cached minimap).
- **H**: Toggle the **Controls & Guide** tab (also accessible from the Lobby screen).
- **Esc**: Clear the active build tool or close the Machine Inspector / Guide modal.

### Crafting Chain & Progression Overview
1. **Infinite Scarce Mines & Purity**:
   - **6 Ores**: Tier 1 (`Iron Ore`, `Copper Ore`, `Limestone`), Tier 2 (`Coal`, `Quartz Ore`), Tier 3 (`Caterium-Titanium`).
   - **Purity**: `Impure (0.5x)`, `Normal (1.0x)`, `Pure (2.0x)` scales Drill `Mk1–Mk3` extraction speed. Mines never deplete (`∞`).
2. **Belts & Multi-Tile Machines**:
   - **Conveyor Belts**: `Mk1` (`2 items/s`), `Mk2` (`5 items/s`), `Mk3` (`10 items/s`)—supports in-place tier upgrades.
   - **Multi-Tile Processors**: `Smelter` (`2×2`, 1 rear input), `Constructor` (`2×2`, 1 rear input), `Assembler` (`3×3`, 2 rear inputs), `Manufacturer` (`4×4`, 4 parallel rear inputs) with cyan rear input arrows and amber front output arrow.
   - **Workbench (`1×1`)**: Stand within `4.5` tiles to unlock full manual crafting recipes in the **Workbench** tab.
3. **3-Tier Milestones → Final Goal → Endless Scaling**:
   - Complete **Milestones 1.1–3.3** across **3 Tiers** to unlock higher-tier drills, belts, crafters, and recipes.
   - Deliver the **Final Project Goal** (`Orbital Project Core`, `Computer`, `Heavy Modular Frame`, `Concrete`, `Iron Plate`) to achieve Victory, then continue into **Endless Scaling Waves**.

## Running Tests

Run both the JavaScript ES module unit suite and the .NET test suite from the repository root:

```powershell
# JavaScript simulation, save/restore & static contract tests (Node.js)
node PlanetForge/tests/unit.test.mjs

# .NET simulation, protocol, save snapshot & static contract tests (.NET 10 SDK)
dotnet run --project PlanetForge/tests/PlanetForge.Tests --nologo
```
