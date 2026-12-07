export const SEAT_COLORS = [
  "#38bdf8",
  "#f59e0b",
  "#22c55e",
  "#f472b6",
  "#a78bfa",
  "#fb7185"
];

export const DIR_NAMES = ["N", "E", "S", "W"];

const MACHINE_SHORT_CODES = {
  extractor: "EXT",
  conveyor: "CNV",
  smelter: "SML",
  constructor: "CNS",
  assembler: "ASM",
  quantum_fabricator: "QNT"
};

function getMachineShortCode(machineId, machineDef) {
  if (MACHINE_SHORT_CODES[machineId]) {
    return MACHINE_SHORT_CODES[machineId];
  }
  const source = (machineDef && machineDef.name) ? machineDef.name : (machineId || "MCH");
  const cleaned = source.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  return cleaned.slice(0, 3) || "MCH";
}

function dirToAngle(dir) {
  switch (dir) {
    case 0: return -Math.PI / 2;
    case 1: return 0;
    case 2: return Math.PI / 2;
    case 3: return Math.PI;
    default: return 0;
  }
}

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.tileSize = 44;
    this.cameraX = 24.5;
    this.cameraY = 24.5;
    this.cameraInitialized = false;
    this.hoverTile = null;
    this.buildTool = null;
    this.buildDir = 1;
    this.selectedMachinePos = null;
    this.displayPlayers = new Map();
    this.pulseTimer = 0;
    this.lastFrameTime = performance.now();
    this.viewWidth = 800;
    this.viewHeight = 600;
  }

  setBuildPreview(machineId, dir) {
    this.buildTool = machineId || null;
    this.buildDir = typeof dir === "number" ? dir : 1;
  }

  setHoverTile(tx, ty) {
    if (typeof tx === "number" && typeof ty === "number") {
      this.hoverTile = { x: tx, y: ty };
    } else {
      this.hoverTile = null;
    }
  }

  setSelectedMachine(pos) {
    this.selectedMachinePos = pos ? { x: pos.x, y: pos.y } : null;
  }

  resetCamera() {
    this.cameraInitialized = false;
    this.displayPlayers.clear();
  }

  _resizeCanvasIfNeeded() {
    const rect = this.canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.floor(rect.width));
    const height = Math.max(1, Math.floor(rect.height));
    const targetW = Math.floor(width * dpr);
    const targetH = Math.floor(height * dpr);

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.viewWidth = width;
    this.viewHeight = height;
  }

  screenToTile(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const worldX = this.cameraX + (sx - rect.width / 2) / this.tileSize;
    const worldY = this.cameraY + (sy - rect.height / 2) / this.tileSize;
    return {
      x: Math.floor(worldX),
      y: Math.floor(worldY),
      worldX,
      worldY
    };
  }

  render(state, catalog, localPlayerId) {
    this._resizeCanvasIfNeeded();
    const ctx = this.ctx;
    const w = this.viewWidth;
    const h = this.viewHeight;

    const now = performance.now();
    const dtSec = Math.min(0.1, Math.max(0.001, (now - this.lastFrameTime) / 1000));
    this.lastFrameTime = now;
    this.pulseTimer += dtSec;

    ctx.fillStyle = "#060a10";
    ctx.fillRect(0, 0, w, h);

    if (!state || !catalog) {
      ctx.fillStyle = "#8fa1bc";
      ctx.font = "14px sans-serif";
      ctx.textAlign = "center";
      ctx.fillText("Waiting for planetary telemetry...", w / 2, h / 2);
      return;
    }

    const players = Array.isArray(state.players) ? state.players : [];
    const activeIds = new Set();
    let localPlayer = null;

    for (const p of players) {
      activeIds.add(p.playerId);
      let dp = this.displayPlayers.get(p.playerId);
      if (!dp) {
        dp = { x: p.x, y: p.y };
        this.displayPlayers.set(p.playerId, dp);
      } else {
        const dx = p.x - dp.x;
        const dy = p.y - dp.y;
        const dist = Math.hypot(dx, dy);
        if (dist > 4) {
          dp.x = p.x;
          dp.y = p.y;
        } else {
          const blend = Math.min(1, dtSec * 14);
          dp.x += dx * blend;
          dp.y += dy * blend;
        }
      }
      if (p.playerId === localPlayerId) {
        localPlayer = dp;
      }
    }

    for (const key of this.displayPlayers.keys()) {
      if (!activeIds.has(key)) {
        this.displayPlayers.delete(key);
      }
    }

    const targetCamX = localPlayer ? localPlayer.x : (state.hubX + 0.5);
    const targetCamY = localPlayer ? localPlayer.y : (state.hubY + 0.5);
    if (!this.cameraInitialized) {
      this.cameraX = targetCamX;
      this.cameraY = targetCamY;
      this.cameraInitialized = true;
    } else {
      const camBlend = Math.min(1, dtSec * 12);
      this.cameraX += (targetCamX - this.cameraX) * camBlend;
      this.cameraY += (targetCamY - this.cameraY) * camBlend;
    }

    const ts = this.tileSize;
    const offsetX = w / 2 - this.cameraX * ts;
    const offsetY = h / 2 - this.cameraY * ts;

    const mapW = state.mapWidth || 48;
    const mapH = state.mapHeight || 48;
    const startX = Math.max(0, Math.floor(this.cameraX - w / (2 * ts) - 1));
    const endX = Math.min(mapW - 1, Math.ceil(this.cameraX + w / (2 * ts) + 1));
    const startY = Math.max(0, Math.floor(this.cameraY - h / (2 * ts) - 1));
    const endY = Math.min(mapH - 1, Math.ceil(this.cameraY + h / (2 * ts) + 1));

    const biomes = state.biomes;
    const explored = state.explored;

    // 1. Terrain & Fog-of-War
    for (let y = startY; y <= endY; y += 1) {
      for (let x = startX; x <= endX; x += 1) {
        const idx = y * mapW + x;
        const px = offsetX + x * ts;
        const py = offsetY + y * ts;
        const isExplored = explored && explored[idx] === 1;

        if (!isExplored) {
          ctx.fillStyle = "#070b12";
          ctx.fillRect(px, py, ts + 0.5, ts + 0.5);
          ctx.strokeStyle = "rgba(30, 41, 59, 0.25)";
          ctx.lineWidth = 1;
          ctx.strokeRect(px, py, ts, ts);
          continue;
        }

        const biomeIdx = biomes ? biomes[idx] : 0;
        const biomeDef = catalog.biomesByIndex[biomeIdx];
        ctx.fillStyle = biomeDef ? biomeDef.colorHex : "#1f3b2c";
        ctx.fillRect(px, py, ts + 0.5, ts + 0.5);

        const hash = ((x * 73856093) ^ (y * 19349663)) & 3;
        if (hash === 0) {
          ctx.fillStyle = "rgba(255,255,255,0.03)";
          ctx.fillRect(px + 4, py + 4, ts - 8, ts - 8);
        } else if (hash === 2) {
          ctx.fillStyle = "rgba(0,0,0,0.08)";
          ctx.fillRect(px + 10, py + 12, 8, 8);
        }

        ctx.strokeStyle = "rgba(255,255,255,0.04)";
        ctx.lineWidth = 1;
        ctx.strokeRect(px, py, ts, ts);
      }
    }

    // 2. Hub Landing Pad (3x3 around hubX, hubY)
    this._drawHub(ctx, state, offsetX, offsetY, ts);

    // Build quick lookup maps for mines and machines
    const mines = Array.isArray(state.mines) ? state.mines : [];
    const machines = Array.isArray(state.machines) ? state.machines : [];
    const mineAt = new Map();
    const machineAt = new Map();

    // 3. Ore Mines
    for (const mine of mines) {
      const key = mine.x + "," + mine.y;
      mineAt.set(key, mine);
      if (mine.x < startX || mine.x > endX || mine.y < startY || mine.y > endY) {
        continue;
      }
      const idx = mine.y * mapW + mine.x;
      const isExplored = explored && explored[idx] === 1;
      if (!isExplored) {
        continue;
      }
      this._drawMine(ctx, mine, catalog, offsetX, offsetY, ts);
    }

    // 4. Placed Machines & Conveyors
    for (const m of machines) {
      const key = m.x + "," + m.y;
      machineAt.set(key, m);
      if (m.x < startX || m.x > endX || m.y < startY || m.y > endY) {
        continue;
      }
      const idx = m.y * mapW + m.x;
      const isExplored = explored && explored[idx] === 1;
      if (!isExplored) {
        continue;
      }
      this._drawMachine(ctx, m, state, catalog, offsetX, offsetY, ts);
    }

    // 5. Build Placement Ghost
    if (this.buildTool && this.hoverTile) {
      const hx = this.hoverTile.x;
      const hy = this.hoverTile.y;
      if (hx >= 0 && hx < mapW && hy >= 0 && hy < mapH) {
        const key = hx + "," + hy;
        const hasMachine = machineAt.has(key);
        const hasMine = mineAt.has(key);
        const isHub = hx === state.hubX && hy === state.hubY;
        let valid = !hasMachine && !isHub;
        if (this.buildTool === "extractor") {
          valid = valid && hasMine;
        } else {
          valid = valid && !hasMine;
        }
        const px = offsetX + hx * ts;
        const py = offsetY + hy * ts;
        ctx.fillStyle = valid ? "rgba(56, 189, 248, 0.25)" : "rgba(239, 68, 68, 0.28)";
        ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
        ctx.strokeStyle = valid ? "#38bdf8" : "#ef4444";
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 2, py + 2, ts - 4, ts - 4);
        this._drawDirArrow(ctx, px + ts / 2, py + ts / 2, this.buildDir, valid ? "#e0f2fe" : "#fecaca", 10);
      }
    }

    // 6. Players (Robots)
    for (const p of players) {
      const dp = this.displayPlayers.get(p.playerId) || { x: p.x, y: p.y };
      const px = offsetX + dp.x * ts;
      const py = offsetY + dp.y * ts;
      const color = SEAT_COLORS[p.seat % SEAT_COLORS.length];
      const isLocal = p.playerId === localPlayerId;

      if (isLocal) {
        const ringR = 16 + Math.sin(this.pulseTimer * 4) * 2;
        ctx.beginPath();
        ctx.arc(px, py, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Shadow
      ctx.beginPath();
      ctx.arc(px, py + 3, 12, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fill();

      // Robot body
      ctx.beginPath();
      ctx.arc(px, py, 12, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = p.connected ? "#0b0f17" : "#64748b";
      ctx.stroke();

      // Visor
      ctx.fillStyle = "#0b0f17";
      ctx.fillRect(px - 6, py - 4, 12, 4);
      ctx.fillStyle = "#e0f2fe";
      ctx.fillRect(px - 4, py - 3, 3, 2);
      ctx.fillRect(px + 1, py - 3, 3, 2);

      // Name label (canvas fillText is safe against HTML injection)
      const label = p.name || ("Player " + (p.seat + 1));
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      const textW = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(11, 15, 23, 0.78)";
      ctx.fillRect(px - textW / 2 - 4, py - 27, textW + 8, 14);
      ctx.fillStyle = isLocal ? "#e0f2fe" : "#cbd5e1";
      ctx.fillText(label, px, py - 16);
    }

    // 7. Corner Minimap
    this._drawMinimap(ctx, state, catalog, localPlayerId);
  }

  _drawHub(ctx, state, offsetX, offsetY, ts) {
    const padX = offsetX + (state.hubX - 1) * ts;
    const padY = offsetY + (state.hubY - 1) * ts;
    const padSize = ts * 3;

    ctx.fillStyle = "#1e293b";
    ctx.fillRect(padX, padY, padSize, padSize);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.strokeRect(padX + 2, padY + 2, padSize - 4, padSize - 4);

    // Center Hub Beacon
    const cx = offsetX + (state.hubX + 0.5) * ts;
    const cy = offsetY + (state.hubY + 0.5) * ts;
    const pulse = 13 + Math.sin(this.pulseTimer * 3) * 2.5;

    ctx.beginPath();
    ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(245, 158, 11, 0.2)";
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, 11, 0, Math.PI * 2);
    ctx.fillStyle = "#f59e0b";
    ctx.fill();
    ctx.strokeStyle = "#fef3c7";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#0b0f17";
    ctx.font = "bold 9px monospace";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("HUB", cx, cy);
    ctx.textBaseline = "alphabetic";
  }

  _drawMine(ctx, mine, catalog, offsetX, offsetY, ts) {
    const px = offsetX + mine.x * ts;
    const py = offsetY + mine.y * ts;
    const cx = px + ts / 2;
    const cy = py + ts / 2;
    const oreDef = catalog.oresById[mine.oreId];
    const color = oreDef ? oreDef.colorHex : "#94a3b8";
    const depleted = mine.remainingOre <= 0;

    ctx.fillStyle = depleted ? "rgba(30, 41, 59, 0.65)" : "rgba(15, 23, 42, 0.7)";
    ctx.beginPath();
    ctx.arc(cx, cy, ts * 0.38, 0, Math.PI * 2);
    ctx.fill();

    if (!depleted) {
      // Crystal shards
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(cx, cy - 12);
      ctx.lineTo(cx + 10, cy - 2);
      ctx.lineTo(cx + 5, cy + 10);
      ctx.lineTo(cx - 7, cy + 9);
      ctx.lineTo(cx - 11, cy - 3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.45)";
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // Reserve badge
    ctx.font = "bold 10px monospace";
    ctx.textAlign = "center";
    const badgeText = depleted ? "0" : String(mine.remainingOre);
    ctx.fillStyle = "rgba(6, 10, 16, 0.85)";
    ctx.fillRect(cx - 14, py + ts - 13, 28, 11);
    ctx.fillStyle = depleted ? "#64748b" : color;
    ctx.fillText(badgeText, cx, py + ts - 4);
  }

  _drawMachine(ctx, m, state, catalog, offsetX, offsetY, ts) {
    const px = offsetX + m.x * ts;
    const py = offsetY + m.y * ts;
    const cx = px + ts / 2;
    const cy = py + ts / 2;
    const mDef = catalog.machinesById[m.machineId];
    const color = mDef ? mDef.colorHex : "#94a3b8";
    const isSelected = this.selectedMachinePos && this.selectedMachinePos.x === m.x && this.selectedMachinePos.y === m.y;

    if (m.machineId === "conveyor") {
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(px + 6, py + 6, ts - 12, ts - 12);
      ctx.strokeStyle = "#475569";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(px + 6, py + 6, ts - 12, ts - 12);
      this._drawDirArrow(ctx, cx, cy, m.dir, "#94a3b8", 8);

      // Draw item carried on belt
      if (m.outputBuffer) {
        const keys = Object.keys(m.outputBuffer);
        for (const itemId of keys) {
          if (m.outputBuffer[itemId] > 0) {
            const itemDef = catalog.itemsById[itemId];
            ctx.beginPath();
            ctx.arc(cx, cy, 6.5, 0, Math.PI * 2);
            ctx.fillStyle = itemDef ? itemDef.colorHex : "#e2e8f0";
            ctx.fill();
            ctx.strokeStyle = "#0b0f17";
            ctx.lineWidth = 1.5;
            ctx.stroke();
            break;
          }
        }
      }
    } else {
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(px + 4, py + 4, ts - 8, ts - 8);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + 4, py + 4, ts - 8, ts - 8);

      // Short machine code
      const shortCode = getMachineShortCode(m.machineId, mDef);
      ctx.fillStyle = color;
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText(shortCode, cx, cy + 3);

      // Output direction indicator on edge
      const ang = dirToAngle(m.dir);
      const ax = cx + Math.cos(ang) * (ts * 0.34);
      const ay = cy + Math.sin(ang) * (ts * 0.34);
      this._drawDirArrow(ctx, ax, ay, m.dir, "#f8fafc", 5);

      // Progress bar
      let ratio = 0;
      if (m.machineId === "extractor" && mDef && mDef.baseCycleMs > 0) {
        ratio = Math.min(1, Math.max(0, (m.progressMs || 0) / mDef.baseCycleMs));
      } else if (m.recipeId && m.activeCraftRemainingMs > 0) {
        const rec = catalog.recipesById[m.recipeId];
        if (rec && rec.durationMs > 0) {
          ratio = Math.min(1, Math.max(0, (rec.durationMs - m.activeCraftRemainingMs) / rec.durationMs));
        }
      }
      if (ratio > 0) {
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(px + 6, py + ts - 9, ts - 12, 4);
        ctx.fillStyle = "#22c55e";
        ctx.fillRect(px + 6, py + ts - 9, (ts - 12) * ratio, 4);
      }

      // Stalled indicator
      if (m.stalledReason) {
        ctx.beginPath();
        ctx.arc(px + ts - 7, py + 7, 6, 0, Math.PI * 2);
        ctx.fillStyle = "#ef4444";
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 9px monospace";
        ctx.textAlign = "center";
        ctx.fillText("!", px + ts - 7, py + 10);
      } else if (m.outputBuffer && Object.keys(m.outputBuffer).length > 0) {
        let totalOut = 0;
        for (const k of Object.keys(m.outputBuffer)) {
          totalOut += m.outputBuffer[k] || 0;
        }
        if (totalOut > 0) {
          ctx.beginPath();
          ctx.arc(px + ts - 8, py + 8, 6, 0, Math.PI * 2);
          ctx.fillStyle = "#f59e0b";
          ctx.fill();
          ctx.fillStyle = "#0b0f17";
          ctx.font = "bold 8px monospace";
          ctx.textAlign = "center";
          ctx.fillText(String(Math.min(99, totalOut)), px + ts - 8, py + 11);
        }
      }
    }

    if (isSelected) {
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(px + 1, py + 1, ts - 2, ts - 2);
    }
  }

  _drawDirArrow(ctx, cx, cy, dir, color, size) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(dirToAngle(dir));
    ctx.beginPath();
    ctx.moveTo(size, 0);
    ctx.lineTo(-size * 0.65, -size * 0.65);
    ctx.lineTo(-size * 0.25, 0);
    ctx.lineTo(-size * 0.65, size * 0.65);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  _drawMinimap(ctx, state, catalog, localPlayerId) {
    const mapW = state.mapWidth || 48;
    const mapH = state.mapHeight || 48;
    const cell = 3;
    const mmW = mapW * cell;
    const mmH = mapH * cell;
    const margin = 12;
    const x0 = this.viewWidth - mmW - margin;
    const y0 = margin;

    if (x0 < 8) {
      return;
    }

    ctx.fillStyle = "rgba(6, 10, 16, 0.88)";
    ctx.fillRect(x0 - 3, y0 - 3, mmW + 6, mmH + 6);
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 - 3, y0 - 3, mmW + 6, mmH + 6);

    const biomes = state.biomes;
    const explored = state.explored;

    for (let y = 0; y < mapH; y += 1) {
      for (let x = 0; x < mapW; x += 1) {
        const idx = y * mapW + x;
        if (!explored || explored[idx] !== 1) {
          continue;
        }
        const bIdx = biomes ? biomes[idx] : 0;
        const bDef = catalog.biomesByIndex[bIdx];
        ctx.fillStyle = bDef ? bDef.colorHex : "#1f3b2c";
        ctx.fillRect(x0 + x * cell, y0 + y * cell, cell, cell);
      }
    }

    // Mines on minimap (explored only)
    if (Array.isArray(state.mines)) {
      for (const mine of state.mines) {
        if (mine.remainingOre <= 0) {
          continue;
        }
        const idx = mine.y * mapW + mine.x;
        if (!explored || explored[idx] !== 1) {
          continue;
        }
        const oreDef = catalog.oresById[mine.oreId];
        ctx.fillStyle = oreDef ? oreDef.colorHex : "#cbd5e1";
        ctx.fillRect(x0 + mine.x * cell, y0 + mine.y * cell, cell, cell);
      }
    }

    // Machines on minimap
    if (Array.isArray(state.machines)) {
      ctx.fillStyle = "#f59e0b";
      for (const m of state.machines) {
        const idx = m.y * mapW + m.x;
        if (!explored || explored[idx] !== 1) {
          continue;
        }
        ctx.fillRect(x0 + m.x * cell, y0 + m.y * cell, cell, cell);
      }
    }

    // Hub marker
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(x0 + state.hubX * cell - 1, y0 + state.hubY * cell - 1, cell + 2, cell + 2);

    // Players on minimap
    if (Array.isArray(state.players)) {
      for (const p of state.players) {
        const color = SEAT_COLORS[p.seat % SEAT_COLORS.length];
        const px = x0 + p.x * cell;
        const py = y0 + p.y * cell;
        ctx.beginPath();
        ctx.arc(px, py, p.playerId === localPlayerId ? 3.5 : 2.5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = "#0b0f17";
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }
  }
}
