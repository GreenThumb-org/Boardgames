import { createBiomeParams, getBiomeIndexAt, isTileExplored, isTileMountain, scanNearestResource } from "./engine.js";

export const SEAT_COLORS = [
  "#38bdf8",
  "#f59e0b",
  "#22c55e",
  "#f472b6",
  "#a78bfa",
  "#fb7185"
];

export const DIR_NAMES = ["N", "E", "S", "W"];

export function isMachineUnlockedForState(state, machineDef) {
  if (!machineDef) {
    return false;
  }
  const tier = Math.max((state && state.currentTier) || 1, (state && state.machineTier) || 1);
  if (tier < (machineDef.requiredMachineTier || 1)) {
    return false;
  }
  if (machineDef.unlockedByMilestone) {
    if (machineDef.unlockedByMilestone === "final_goal" && state && state.goalCompleted) {
      return true;
    }
    const unlocked = state && Array.isArray(state.unlockedIds) ? state.unlockedIds : [];
    if (unlocked.indexOf(machineDef.unlockedByMilestone) === -1 && unlocked.indexOf(machineDef.id) === -1) {
      return false;
    }
  }
  return true;
}

const MACHINE_SHORT_CODES = {
  hub: "HUB",
  conveyor_mk1: "B1",
  conveyor_mk2: "B2",
  conveyor_mk3: "B3",
  conveyor: "CNV",
  splitter: "SPL",
  merger: "MRG",
  rocket_pad: "RKT",
  drill_mk1: "D1",
  drill_mk2: "D2",
  drill_mk3: "D3",
  extractor: "EXT",
  workbench: "WB",
  storage_mk1: "ST1",
  storage_mk2: "ST2",
  storage_mk3: "ST3",
  smelter: "SML",
  constructor: "CNS",
  assembler: "ASM",
  manufacturer: "MNF",
  quantum_fabricator: "QNT"
};

export function getVisibleBuildMachines(state, catalog) {
  const rawMachines = catalog && catalog.raw && Array.isArray(catalog.raw.machines)
    ? catalog.raw.machines
    : [];
  const hubPlaced = Boolean(state && state.hubPlaced);
  const filtered = rawMachines.filter((m) => !(m.id === "hub" && hubPlaced));
  if (!hubPlaced) {
    const hubList = filtered.filter((m) => m.id === "hub");
    const rest = filtered.filter((m) => m.id !== "hub");
    return hubList.concat(rest);
  }
  return filtered;
}

function cleanAlphaNum(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    const isNum = ch >= 48 && ch <= 57;
    const isUpper = ch >= 65 && ch <= 90;
    const isLower = ch >= 97 && ch <= 122;
    if (isNum || isUpper || isLower) {
      out += text[i];
    }
  }
  return out.toUpperCase();
}

function getMachineShortCode(machineId, machineDef) {
  if (MACHINE_SHORT_CODES[machineId]) {
    return MACHINE_SHORT_CODES[machineId];
  }
  const source = (machineDef && machineDef.name) ? machineDef.name : (machineId || "MCH");
  const cleaned = cleanAlphaNum(source);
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

function isBeltId(machineId) {
  return machineId === "conveyor" || (typeof machineId === "string" && machineId.indexOf("conveyor_") === 0);
}

function isDrillId(machineId, mDef) {
  if (mDef && mDef.category === "Extractor") {
    return true;
  }
  return machineId === "extractor" || (typeof machineId === "string" && machineId.indexOf("drill_") === 0);
}

function getBeltTier(machineId) {
  if (machineId === "conveyor_mk3") {
    return 3;
  }
  if (machineId === "conveyor_mk2") {
    return 2;
  }
  return 1;
}

function getPurityVisual(mine) {
  const mul = typeof mine.purityMul === "number"
    ? mine.purityMul
    : (mine.purity === "pure" ? 2.0 : (mine.purity === "impure" ? 0.5 : 1.0));
  if (mul >= 1.5) {
    return { label: "2x", color: "#22c55e" };
  }
  if (mul <= 0.75) {
    return { label: "0.5x", color: "#f97316" };
  }
  return { label: "1x", color: "#38bdf8" };
}

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.tileSize = 36;
    this.minTileSize = 14;
    this.maxTileSize = 64;
    this.cameraX = 100.5;
    this.cameraY = 100.5;
    this.cameraInitialized = false;
    this.cameraFree = false;
    this.hoverTile = null;
    this.buildTool = null;
    this.buildDir = 1;
    this.selectedMachinePos = null;
    this.displayPlayers = new Map();
    this.pulseTimer = 0;
    this.lastFrameTime = performance.now();
    this.viewWidth = 800;
    this.viewHeight = 600;

    this.cachedBiomeSeed = null;
    this.cachedBiomeParams = null;

    this.minimapSize = 160;
    this.minimapCanvas = document.createElement("canvas");
    this.minimapCanvas.width = this.minimapSize;
    this.minimapCanvas.height = this.minimapSize;
    this.minimapCtx = this.minimapCanvas.getContext("2d");
    this.minimapCacheKey = null;
    this.minimapRect = null;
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
    this.cameraFree = false;
    this.displayPlayers.clear();
    this.minimapCacheKey = null;
  }

  recenterCamera() {
    this.cameraFree = false;
    this.cameraInitialized = false;
  }

  zoomBy(factor, clientX, clientY) {
    const oldTs = this.tileSize;
    const nextTs = Math.max(this.minTileSize, Math.min(this.maxTileSize, Math.round(oldTs * factor * 10) / 10));
    if (nextTs === oldTs) {
      return;
    }
    if (typeof clientX === "number" && typeof clientY === "number" && this.cameraFree) {
      const rect = this.canvas.getBoundingClientRect();
      const sx = clientX - rect.left - rect.width / 2;
      const sy = clientY - rect.top - rect.height / 2;
      this.cameraX += sx / oldTs - sx / nextTs;
      this.cameraY += sy / oldTs - sy / nextTs;
    }
    this.tileSize = nextTs;
  }

  isPointInMinimap(clientX, clientY) {
    if (!this.minimapRect) {
      return false;
    }
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const mm = this.minimapRect;
    return sx >= mm.x && sx <= mm.x + mm.size && sy >= mm.y && sy <= mm.y + mm.size;
  }

  handleMinimapClick(clientX, clientY, state) {
    if (!this.minimapRect || !state) {
      return false;
    }
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    const mm = this.minimapRect;
    if (sx < mm.x || sx > mm.x + mm.size || sy < mm.y || sy > mm.y + mm.size) {
      return false;
    }
    const mapW = state.mapWidth || 200;
    const mapH = state.mapHeight || 200;
    const worldX = ((sx - mm.x) / mm.size) * mapW;
    const worldY = ((sy - mm.y) / mm.size) * mapH;
    this.cameraFree = true;
    this.cameraInitialized = true;
    this.cameraX = Math.max(0, Math.min(mapW, worldX));
    this.cameraY = Math.max(0, Math.min(mapH, worldY));
    return true;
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

  _getBiomeParams(state) {
    if (state.biomeParams) {
      return state.biomeParams;
    }
    const seed = state.seed || 1;
    if (this.cachedBiomeSeed !== seed || !this.cachedBiomeParams) {
      this.cachedBiomeSeed = seed;
      this.cachedBiomeParams = createBiomeParams(seed);
    }
    return this.cachedBiomeParams;
  }

  render(state, catalog, localPlayerId, scannerOreId = undefined) {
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

    const currentPlanetId = state.planetId || "home";
    const players = (Array.isArray(state.players) ? state.players : []).filter(
      (p) => (p.planetId || "home") === currentPlanetId
    );
    const activeIds = new Set();
    let localPlayer = null;
    let localPlayerEntity = null;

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
        localPlayerEntity = p;
      }
    }

    for (const key of this.displayPlayers.keys()) {
      if (!activeIds.has(key)) {
        this.displayPlayers.delete(key);
      }
    }

    const mapW = state.mapWidth || 200;
    const mapH = state.mapHeight || 200;
    let fallbackCamX = mapW / 2 + 0.5;
    let fallbackCamY = mapH / 2 + 0.5;
    if (state.hubPlaced && typeof state.hubX === "number" && typeof state.hubY === "number") {
      fallbackCamX = state.hubX + 0.5;
      fallbackCamY = state.hubY + 0.5;
    } else if (typeof state.spawnX === "number" && typeof state.spawnY === "number") {
      fallbackCamX = state.spawnX + 0.5;
      fallbackCamY = state.spawnY + 0.5;
    }

    const targetCamX = localPlayer ? localPlayer.x : fallbackCamX;
    const targetCamY = localPlayer ? localPlayer.y : fallbackCamY;
    if (!this.cameraInitialized) {
      this.cameraX = targetCamX;
      this.cameraY = targetCamY;
      this.cameraInitialized = true;
    } else if (!this.cameraFree) {
      const camBlend = Math.min(1, dtSec * 12);
      this.cameraX += (targetCamX - this.cameraX) * camBlend;
      this.cameraY += (targetCamY - this.cameraY) * camBlend;
    }

    const ts = this.tileSize;
    const offsetX = w / 2 - this.cameraX * ts;
    const offsetY = h / 2 - this.cameraY * ts;

    const startX = Math.max(0, Math.floor(this.cameraX - w / (2 * ts) - 1));
    const endX = Math.min(mapW - 1, Math.ceil(this.cameraX + w / (2 * ts) + 1));
    const startY = Math.max(0, Math.floor(this.cameraY - h / (2 * ts) - 1));
    const endY = Math.min(mapH - 1, Math.ceil(this.cameraY + h / (2 * ts) + 1));

    const biomeParams = this._getBiomeParams(state);

    // 1. Viewport-Culled Terrain & Fog-of-War (zero full-map loops)
    const drawGrid = ts >= 20;
    for (let y = startY; y <= endY; y += 1) {
      const py = offsetY + y * ts;
      for (let x = startX; x <= endX; x += 1) {
        const px = offsetX + x * ts;
        const exploredTile = isTileExplored(state, x, y);

        if (!exploredTile) {
          ctx.fillStyle = "#070b12";
          ctx.fillRect(px, py, ts + 0.5, ts + 0.5);
          if (drawGrid) {
            ctx.strokeStyle = "rgba(30, 41, 59, 0.25)";
            ctx.lineWidth = 1;
            ctx.strokeRect(px, py, ts, ts);
          }
          continue;
        }

        const biomeIdx = getBiomeIndexAt(x, y, mapW, mapH, biomeParams);
        const biomeDef = catalog.biomesByIndex[biomeIdx];
        ctx.fillStyle = biomeDef ? biomeDef.colorHex : "#1f3b2c";
        ctx.fillRect(px, py, ts + 0.5, ts + 0.5);

        if (isTileMountain(state, x, y)) {
          this._drawMountain(ctx, px, py, ts);
          continue;
        }

        if (drawGrid) {
          const hash = ((x * 73856093) ^ (y * 19349663)) & 3;
          if (hash === 0) {
            ctx.fillStyle = "rgba(255,255,255,0.03)";
            ctx.fillRect(px + 4, py + 4, ts - 8, ts - 8);
          } else if (hash === 2) {
            ctx.fillStyle = "rgba(0,0,0,0.08)";
            ctx.fillRect(px + 8, py + 10, Math.max(4, ts * 0.2), Math.max(4, ts * 0.2));
          }
          ctx.strokeStyle = "rgba(255,255,255,0.04)";
          ctx.lineWidth = 1;
          ctx.strokeRect(px, py, ts, ts);
        }
      }
    }

    // 2. Hub Landing Pad (3x3 around hubX, hubY when placed)
    if (state.hubPlaced && typeof state.hubX === "number" && typeof state.hubY === "number") {
      this._drawHub(ctx, state, offsetX, offsetY, ts);
    }

    // Build quick lookup maps for mines and multi-tile machine occupancy
    const mines = Array.isArray(state.mines) ? state.mines : [];
    const machines = Array.isArray(state.machines) ? state.machines : [];
    const mineAt = new Map();
    const occupiedAt = new Map();

    // 3. Infinite Ore Mines
    for (const mine of mines) {
      mineAt.set(mine.x + "," + mine.y, mine);
      if (mine.x < startX || mine.x > endX || mine.y < startY || mine.y > endY) {
        continue;
      }
      if (!isTileExplored(state, mine.x, mine.y)) {
        continue;
      }
      this._drawMine(ctx, mine, catalog, offsetX, offsetY, ts);
    }

    // 4. Placed Machines & Conveyors
    for (const m of machines) {
      const mDef = catalog.machinesById[m.machineId];
      const mw = m.w || (mDef && mDef.footprintW) || 1;
      const mh = m.h || (mDef && mDef.footprintH) || 1;
      for (let dy = 0; dy < mh; dy += 1) {
        for (let dx = 0; dx < mw; dx += 1) {
          occupiedAt.set((m.x + dx) + "," + (m.y + dy), m);
        }
      }
    }
    for (const m of machines) {
      const mDef = catalog.machinesById[m.machineId];
      const mw = m.w || (mDef && mDef.footprintW) || 1;
      const mh = m.h || (mDef && mDef.footprintH) || 1;
      if (m.x + mw - 1 < startX || m.x > endX || m.y + mh - 1 < startY || m.y > endY) {
        continue;
      }
      if (!isTileExplored(state, m.x, m.y)) {
        continue;
      }
      this._drawMachine(ctx, m, mDef, mw, mh, catalog, offsetX, offsetY, ts, occupiedAt);
    }

    // 4b. Placed TNT Charges & Explosion Blasts
    if (Array.isArray(state.tntCharges)) {
      for (const tc of state.tntCharges) {
        if (tc.x < startX || tc.x > endX || tc.y < startY || tc.y > endY) continue;
        if (!isTileExplored(state, tc.x, tc.y)) continue;
        this._drawTntCharge(ctx, tc, offsetX, offsetY, ts);
      }
    }
    if (Array.isArray(state.explosions)) {
      for (const ex of state.explosions) {
        this._drawExplosion(ctx, ex, state.tick || 0, offsetX, offsetY, ts);
      }
    }

    // 5. Build Placement Ghost (supports multi-tile w x h + ports + Hub + TNT)
    if (this.buildTool && this.hoverTile) {
      const hx = this.hoverTile.x;
      const hy = this.hoverTile.y;
      if (this.buildTool === "tnt_charge") {
        const key = hx + "," + hy;
        const valid = hx >= 0 && hy >= 0 && hx < mapW && hy < mapH &&
          !isTileMountain(state, hx, hy) &&
          !occupiedAt.has(key) &&
          !mineAt.has(key);
        const px = offsetX + hx * ts;
        const py = offsetY + hy * ts;
        ctx.fillStyle = valid ? "rgba(239, 68, 68, 0.25)" : "rgba(127, 29, 29, 0.4)";
        ctx.fillRect(px + 2, py + 2, ts - 4, ts - 4);
        ctx.strokeStyle = valid ? "#ef4444" : "#991b1b";
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 2, py + 2, ts - 4, ts - 4);
        if (ts >= 18) {
          ctx.fillStyle = "#fecaca";
          ctx.font = "bold 9px monospace";
          ctx.textAlign = "center";
          ctx.fillText("TNT", px + ts / 2, py + ts / 2 + 3);
        }
      } else {
        const mDef = catalog.machinesById[this.buildTool];
        const gw = (mDef && mDef.footprintW) || 1;
        const gh = (mDef && mDef.footprintH) || 1;
        const isExtractor = isDrillId(this.buildTool, mDef);
        const isBelt = isBeltId(this.buildTool);
        const isHubTool = this.buildTool === "hub" || (mDef && mDef.category === "Hub");

        let valid = hx >= 0 && hy >= 0 && hx + gw <= mapW && hy + gh <= mapH;
        if (isHubTool && state.hubPlaced) {
          valid = false;
        }
        if (valid) {
          for (let dy = 0; dy < gh && valid; dy += 1) {
            for (let dx = 0; dx < gw && valid; dx += 1) {
              const tx = hx + dx;
              const ty = hy + dy;
              const key = tx + "," + ty;
              if (isTileMountain(state, tx, ty)) {
                valid = false;
                break;
              }
              const isHubPad = Boolean(
                state.hubPlaced &&
                typeof state.hubX === "number" &&
                typeof state.hubY === "number" &&
                Math.abs(tx - state.hubX) <= 1 &&
                Math.abs(ty - state.hubY) <= 1
              );
              if (isHubPad) {
                valid = false;
                break;
              }
              const existing = occupiedAt.get(key);
              if (existing) {
                const canUpgradeBelt = isBelt && isBeltId(existing.machineId) && existing.machineId !== this.buildTool;
                const existingDef = catalog.machinesById[existing.machineId];
                const canUpgradeDrill = isExtractor && isDrillId(existing.machineId, existingDef) && existing.machineId !== this.buildTool;
                if (!canUpgradeBelt && !canUpgradeDrill) {
                  valid = false;
                  break;
                }
              }
              const hasMine = mineAt.has(key);
              if (isExtractor && !hasMine) {
                valid = false;
              } else if (!isExtractor && hasMine) {
                valid = false;
              }
            }
          }
        }

        const px = offsetX + hx * ts;
        const py = offsetY + hy * ts;
        const pw = gw * ts;
        const ph = gh * ts;

        const ghostFill = isHubTool
          ? (valid ? "rgba(245, 158, 11, 0.24)" : "rgba(239, 68, 68, 0.28)")
          : (valid ? "rgba(56, 189, 248, 0.24)" : "rgba(239, 68, 68, 0.28)");
        const ghostStroke = isHubTool
          ? (valid ? "#f59e0b" : "#ef4444")
          : (valid ? "#38bdf8" : "#ef4444");

        ctx.fillStyle = ghostFill;
        ctx.fillRect(px + 2, py + 2, pw - 4, ph - 4);
        ctx.strokeStyle = ghostStroke;
        ctx.lineWidth = 2;
        ctx.strokeRect(px + 2, py + 2, pw - 4, ph - 4);

        if (isHubTool) {
          ctx.fillStyle = valid ? "#fde68a" : "#fecaca";
          ctx.font = "bold 11px monospace";
          ctx.textAlign = "center";
          ctx.fillText("HUB 3x3", px + pw / 2, py + ph / 2 + 4);
        } else if (gw > 1 || gh > 1) {
          this._drawMultiTilePorts(ctx, px, py, gw, gh, ts, this.buildDir, valid);
        } else {
          this._drawDirArrow(ctx, px + pw / 2, py + ph / 2, this.buildDir, valid ? "#e0f2fe" : "#fecaca", Math.max(6, ts * 0.22));
        }
      }
    }

    // 6. Players (Robots)
    for (const p of players) {
      const dp = this.displayPlayers.get(p.playerId) || { x: p.x, y: p.y };
      const px = offsetX + dp.x * ts;
      const py = offsetY + dp.y * ts;
      const color = SEAT_COLORS[p.seat % SEAT_COLORS.length];
      const isLocal = p.playerId === localPlayerId;
      const radius = Math.max(7, Math.min(14, ts * 0.3));

      if (isLocal) {
        const ringR = radius + 4 + Math.sin(this.pulseTimer * 4) * 2;
        ctx.beginPath();
        ctx.arc(px, py, ringR, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.arc(px, py + 3, radius, 0, Math.PI * 2);
      ctx.fillStyle = "rgba(0,0,0,0.45)";
      ctx.fill();

      ctx.beginPath();
      ctx.arc(px, py, radius, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = p.connected ? "#0b0f17" : "#64748b";
      ctx.stroke();

      ctx.fillStyle = "#0b0f17";
      ctx.fillRect(px - radius * 0.5, py - radius * 0.33, radius, radius * 0.33);
      ctx.fillStyle = "#e0f2fe";
      ctx.fillRect(px - radius * 0.33, py - radius * 0.25, radius * 0.25, radius * 0.18);
      ctx.fillRect(px + radius * 0.08, py - radius * 0.25, radius * 0.25, radius * 0.18);

      const label = p.name || ("Player " + (p.seat + 1));
      ctx.font = "bold 11px sans-serif";
      ctx.textAlign = "center";
      const textW = ctx.measureText(label).width;
      ctx.fillStyle = "rgba(11, 15, 23, 0.78)";
      ctx.fillRect(px - textW / 2 - 4, py - radius - 16, textW + 8, 14);
      ctx.fillStyle = isLocal ? "#e0f2fe" : "#cbd5e1";
      ctx.fillText(label, px, py - radius - 5);
    }

    // 6b. Resource Scanner Compass Chevron near local player
    const activeOreId = scannerOreId !== undefined
      ? scannerOreId
      : (localPlayerEntity && localPlayerEntity.scannerOreId ? localPlayerEntity.scannerOreId : null);
    if (activeOreId && localPlayer) {
      this._drawScannerIndicator(ctx, state, catalog, localPlayer, activeOreId, offsetX, offsetY, ts);
    }

    // 7. Offscreen Cached 160x160 Corner Minimap
    this._drawMinimap(ctx, state, catalog, localPlayerId, biomeParams);
  }

  _drawScannerIndicator(ctx, state, catalog, localPlayer, oreId, offsetX, offsetY, ts) {
    const scan = scanNearestResource(state, { x: localPlayer.x, y: localPlayer.y }, oreId);
    if (!scan || !scan.found) {
      return;
    }

    const oreDef = catalog && catalog.oresById ? catalog.oresById[oreId] : null;
    const color = oreDef && oreDef.colorHex ? oreDef.colorHex : "#38bdf8";
    const px = offsetX + localPlayer.x * ts;
    const py = offsetY + localPlayer.y * ts;
    const radius = Math.max(7, Math.min(14, ts * 0.3));
    const orbitR = radius + 16;
    const ang = typeof scan.angleRad === "number" ? scan.angleRad : Math.atan2(scan.dy, scan.dx);

    ctx.save();
    ctx.beginPath();
    ctx.arc(px, py, orbitR - 4, ang - 0.55, ang + 0.55);
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.globalAlpha = 1;

    const tipX = px + Math.cos(ang) * (orbitR + 6);
    const tipY = py + Math.sin(ang) * (orbitR + 6);
    ctx.translate(tipX, tipY);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.lineTo(-5, -5);
    ctx.lineTo(-2, 0);
    ctx.lineTo(-5, 5);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.strokeStyle = "#0b0f17";
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.restore();

    if (scan.distance > 1.2) {
      const lx = px + Math.cos(ang) * (orbitR + 19);
      const ly = py + Math.sin(ang) * (orbitR + 19);
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const tag = (scan.cardinal || "") + " " + Math.round(scan.distance) + "m";
      const tw = ctx.measureText(tag).width;
      ctx.fillStyle = "rgba(11, 15, 23, 0.8)";
      ctx.fillRect(lx - tw / 2 - 3, ly - 6, tw + 6, 12);
      ctx.fillStyle = color;
      ctx.fillText(tag, lx, ly);
      ctx.textBaseline = "alphabetic";
    }
  }

  _drawHub(ctx, state, offsetX, offsetY, ts) {
    if (!state.hubPlaced || typeof state.hubX !== "number" || typeof state.hubY !== "number") {
      return;
    }
    const padX = offsetX + (state.hubX - 1) * ts;
    const padY = offsetY + (state.hubY - 1) * ts;
    const padSize = ts * 3;

    ctx.fillStyle = "#1e293b";
    ctx.fillRect(padX, padY, padSize, padSize);
    ctx.strokeStyle = "#f59e0b";
    ctx.lineWidth = 2;
    ctx.strokeRect(padX + 2, padY + 2, padSize - 4, padSize - 4);

    const cx = offsetX + (state.hubX + 0.5) * ts;
    const cy = offsetY + (state.hubY + 0.5) * ts;
    const pulse = Math.max(8, ts * 0.32) + Math.sin(this.pulseTimer * 3) * 2.5;

    ctx.beginPath();
    ctx.arc(cx, cy, pulse, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(245, 158, 11, 0.2)";
    ctx.fill();

    const coreR = Math.max(6, ts * 0.25);
    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fillStyle = "#f59e0b";
    ctx.fill();
    ctx.strokeStyle = "#fef3c7";
    ctx.lineWidth = 2;
    ctx.stroke();

    if (ts >= 20) {
      ctx.fillStyle = "#0b0f17";
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("HUB", cx, cy);
      ctx.textBaseline = "alphabetic";
    }
  }

  _drawMine(ctx, mine, catalog, offsetX, offsetY, ts) {
    const px = offsetX + mine.x * ts;
    const py = offsetY + mine.y * ts;
    const cx = px + ts / 2;
    const cy = py + ts / 2;
    const oreDef = catalog.oresById[mine.oreId];
    const color = oreDef ? oreDef.colorHex : "#94a3b8";
    const purity = getPurityVisual(mine);

    ctx.fillStyle = "rgba(15, 23, 42, 0.78)";
    ctx.beginPath();
    ctx.arc(cx, cy, ts * 0.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = purity.color;
    ctx.lineWidth = 1.8;
    ctx.stroke();

    const s = ts * 0.28;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s * 0.85, cy - s * 0.15);
    ctx.lineTo(cx + s * 0.42, cy + s * 0.82);
    ctx.lineTo(cx - s * 0.58, cy + s * 0.74);
    ctx.lineTo(cx - s * 0.9, cy - s * 0.25);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,0.45)";
    ctx.lineWidth = 1;
    ctx.stroke();

    if (ts >= 22) {
      ctx.font = "bold 9px monospace";
      ctx.textAlign = "center";
      const badgeText = purity.label + " \u221e";
      const bw = Math.min(ts - 2, 32);
      ctx.fillStyle = "rgba(6, 10, 16, 0.88)";
      ctx.fillRect(cx - bw / 2, py + ts - 12, bw, 11);
      ctx.fillStyle = purity.color;
      ctx.fillText(badgeText, cx, py + ts - 3);
    }
  }

  _drawMultiTilePorts(ctx, px, py, mw, mh, ts, dir, isValidGhost = true) {
    const inColor = isValidGhost ? "#38bdf8" : "#fca5a5";
    const outColor = isValidGhost ? "#f59e0b" : "#fecaca";
    const arrowSz = Math.max(4, Math.min(7, ts * 0.16));

    // Rear input ports (cyan): mw ports for N/S, mh ports for E/W
    if (dir === 0) {
      for (let i = 0; i < mw; i += 1) {
        this._drawDirArrow(ctx, px + (i + 0.5) * ts, py + mh * ts - 4, 0, inColor, arrowSz);
      }
      this._drawDirArrow(ctx, px + (mw * ts) / 2, py + 4, 0, outColor, arrowSz + 1);
    } else if (dir === 1) {
      for (let i = 0; i < mh; i += 1) {
        this._drawDirArrow(ctx, px + 4, py + (i + 0.5) * ts, 1, inColor, arrowSz);
      }
      this._drawDirArrow(ctx, px + mw * ts - 4, py + (mh * ts) / 2, 1, outColor, arrowSz + 1);
    } else if (dir === 2) {
      for (let i = 0; i < mw; i += 1) {
        this._drawDirArrow(ctx, px + (i + 0.5) * ts, py + 4, 2, inColor, arrowSz);
      }
      this._drawDirArrow(ctx, px + (mw * ts) / 2, py + mh * ts - 4, 2, outColor, arrowSz + 1);
    } else {
      for (let i = 0; i < mh; i += 1) {
        this._drawDirArrow(ctx, px + mw * ts - 4, py + (i + 0.5) * ts, 3, inColor, arrowSz);
      }
      this._drawDirArrow(ctx, px + 4, py + (mh * ts) / 2, 3, outColor, arrowSz + 1);
    }
  }

  _drawMountain(ctx, px, py, ts) {
    ctx.fillStyle = "#1e2430";
    ctx.fillRect(px, py, ts + 0.5, ts + 0.5);
    const pad = Math.max(1, ts * 0.1);
    ctx.fillStyle = "#334155";
    ctx.beginPath();
    ctx.moveTo(px + ts * 0.5, py + pad);
    ctx.lineTo(px + ts - pad, py + ts - pad);
    ctx.lineTo(px + pad, py + ts - pad);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#475569";
    ctx.beginPath();
    ctx.moveTo(px + ts * 0.5, py + pad);
    ctx.lineTo(px + ts * 0.65, py + ts - pad);
    ctx.lineTo(px + ts * 0.5, py + ts * 0.62);
    ctx.closePath();
    ctx.fill();
  }

  _drawTntCharge(ctx, tc, offsetX, offsetY, ts) {
    const px = offsetX + tc.x * ts;
    const py = offsetY + tc.y * ts;
    const pad = Math.max(3, ts * 0.18);
    ctx.fillStyle = "#991b1b";
    ctx.fillRect(px + pad, py + pad, ts - pad * 2, ts - pad * 2);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2;
    ctx.strokeRect(px + pad, py + pad, ts - pad * 2, ts - pad * 2);
    const blink = Math.sin(this.pulseTimer * 8) > 0;
    ctx.beginPath();
    ctx.arc(px + ts * 0.5, py + ts * 0.5, Math.max(2.5, ts * 0.1), 0, Math.PI * 2);
    ctx.fillStyle = blink ? "#fde047" : "#ef4444";
    ctx.fill();
    if (ts >= 20) {
      ctx.fillStyle = "#fef2f2";
      ctx.font = "bold 8px monospace";
      ctx.textAlign = "center";
      ctx.fillText("TNT", px + ts / 2, py + ts - pad - 2);
    }
  }

  _drawExplosion(ctx, ex, currentTick, offsetX, offsetY, ts) {
    const age = Math.max(0, currentTick - (ex.tick || 0));
    const progress = Math.min(1, age / 20);
    const cx = offsetX + (ex.x + 0.5) * ts;
    const cy = offsetY + (ex.y + 0.5) * ts;
    const radius = ts * (0.6 + progress * 2.4);
    ctx.save();
    ctx.globalAlpha = Math.max(0, 1 - progress);
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(249, 115, 22, 0.35)";
    ctx.fill();
    ctx.strokeStyle = "#fde047";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.restore();
  }

  _detectBeltCornerInput(m, occupiedAt) {
    if (!occupiedAt) return null;
    const deltas = [
      [0, 1, 0],  // neighbor at South moving North (dir 0)
      [-1, 0, 1], // neighbor at West moving East (dir 1)
      [0, -1, 2], // neighbor at North moving South (dir 2)
      [1, 0, 3]   // neighbor at East moving West (dir 3)
    ];
    let perpFromDir = null;
    let hasStraightInput = false;
    for (let i = 0; i < deltas.length; i += 1) {
      const [dx, dy, neededDir] = deltas[i];
      const n = occupiedAt.get((m.x + dx) + "," + (m.y + dy));
      if (!n || n.dir !== neededDir) continue;
      if (neededDir === m.dir) {
        hasStraightInput = true;
      } else if (neededDir !== (m.dir + 2) % 4) {
        perpFromDir = neededDir;
      }
    }
    if (hasStraightInput || perpFromDir === null) return null;
    return perpFromDir;
  }

  _drawMachine(ctx, m, mDef, mw, mh, catalog, offsetX, offsetY, ts, occupiedAt = null) {
    const px = offsetX + m.x * ts;
    const py = offsetY + m.y * ts;
    const pw = mw * ts;
    const ph = mh * ts;
    const cx = px + pw / 2;
    const cy = py + ph / 2;
    const color = mDef ? mDef.colorHex : "#94a3b8";
    const isSelected = this.selectedMachinePos && this.selectedMachinePos.x === m.x && this.selectedMachinePos.y === m.y;

    let totalOut = 0;
    if (m.outputBuffer) {
      for (const k of Object.keys(m.outputBuffer)) {
        totalOut += m.outputBuffer[k] || 0;
      }
    }

    if (m.machineId === "hub" || (mDef && mDef.category === "Hub")) {
      if (totalOut > 0) {
        const badgeText = totalOut > 999 ? "999+" : String(totalOut);
        const rx = badgeText.length >= 3 ? 9 : 6.5;
        ctx.beginPath();
        ctx.arc(px + pw - rx - 3, py + 9, rx, 0, Math.PI * 2);
        ctx.fillStyle = "#f59e0b";
        ctx.fill();
        ctx.fillStyle = "#0b0f17";
        ctx.font = "bold 8px monospace";
        ctx.textAlign = "center";
        ctx.fillText(badgeText, px + pw - rx - 3, py + 12);
      }
      if (isSelected) {
        ctx.strokeStyle = "#facc15";
        ctx.lineWidth = 2.5;
        ctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
      }
      return;
    }

    if (isBeltId(m.machineId)) {
      const beltTier = getBeltTier(m.machineId);
      const pad = Math.max(2, ts * 0.13);
      const bg = beltTier === 3 ? "#2e1065" : (beltTier === 2 ? "#082f49" : "#1e293b");
      const stroke = beltTier === 3 ? "#f59e0b" : (beltTier === 2 ? "#38bdf8" : "#475569");
      const arrowColor = beltTier === 3 ? "#fbbf24" : (beltTier === 2 ? "#38bdf8" : "#94a3b8");
      const arrowSz = Math.max(4, ts * 0.18);

      const cornerInDir = this._detectBeltCornerInput(m, occupiedAt);
      if (cornerInDir !== null) {
        const entrySide = (cornerInDir + 2) % 4;
        const exitSide = m.dir;
        const sidePoint = (side) => {
          if (side === 0) return [cx, py + pad];
          if (side === 1) return [px + ts - pad, cy];
          if (side === 2) return [cx, py + ts - pad];
          return [px + pad, cy];
        };
        const [sx, sy] = sidePoint(entrySide);
        const [ex, ey] = sidePoint(exitSide);
        ctx.save();
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = Math.max(6, ts - pad * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.strokeStyle = bg;
        ctx.lineWidth = Math.max(4, ts - pad * 2 - 3);
        ctx.stroke();
        ctx.restore();
        this._drawDirArrow(ctx, (cx + ex) * 0.5, (cy + ey) * 0.5, m.dir, arrowColor, arrowSz * 0.85);
      } else {
        ctx.fillStyle = bg;
        ctx.fillRect(px + pad, py + pad, ts - pad * 2, ts - pad * 2);
        ctx.strokeStyle = stroke;
        ctx.lineWidth = beltTier > 1 ? 2 : 1.5;
        ctx.strokeRect(px + pad, py + pad, ts - pad * 2, ts - pad * 2);

        if (beltTier === 1) {
          this._drawDirArrow(ctx, cx, cy, m.dir, arrowColor, arrowSz);
        } else {
          const ang = dirToAngle(m.dir);
          const shift = ts * 0.14;
          const dx = Math.cos(ang) * shift;
          const dy = Math.sin(ang) * shift;
          this._drawDirArrow(ctx, cx - dx, cy - dy, m.dir, arrowColor, arrowSz * 0.85);
          this._drawDirArrow(ctx, cx + dx, cy + dy, m.dir, arrowColor, arrowSz * 0.85);
        }
      }

      if (m.outputBuffer) {
        const keys = Object.keys(m.outputBuffer);
        for (const itemId of keys) {
          if (m.outputBuffer[itemId] > 0) {
            const itemDef = catalog.itemsById[itemId];
            ctx.beginPath();
            ctx.arc(cx, cy, Math.max(3.5, ts * 0.15), 0, Math.PI * 2);
            ctx.fillStyle = itemDef ? itemDef.colorHex : "#e2e8f0";
            ctx.fill();
            ctx.strokeStyle = "#0b0f17";
            ctx.lineWidth = 1.5;
            ctx.stroke();
            break;
          }
        }
      }
    } else if (m.machineId === "splitter" || m.machineId === "merger") {
      const margin = Math.max(2, ts * 0.1);
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(px + margin, py + margin, ts - margin * 2, ts - margin * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + margin, py + margin, ts - margin * 2, ts - margin * 2);
      const aSz = Math.max(3.5, ts * 0.13);
      if (m.machineId === "splitter") {
        this._drawDirArrow(ctx, cx, cy, m.dir, "#38bdf8", aSz);
        const lDir = (m.dir + 3) % 4;
        const rDir = (m.dir + 1) % 4;
        const lAng = dirToAngle(lDir);
        const rAng = dirToAngle(rDir);
        this._drawDirArrow(ctx, cx + Math.cos(lAng) * ts * 0.26, cy + Math.sin(lAng) * ts * 0.26, lDir, "#38bdf8", aSz * 0.85);
        this._drawDirArrow(ctx, cx + Math.cos(rAng) * ts * 0.26, cy + Math.sin(rAng) * ts * 0.26, rDir, "#38bdf8", aSz * 0.85);
      } else {
        this._drawDirArrow(ctx, cx, cy, m.dir, "#0ea5e9", aSz);
        const fAng = dirToAngle(m.dir);
        this._drawDirArrow(ctx, cx + Math.cos(fAng) * ts * 0.28, cy + Math.sin(fAng) * ts * 0.28, m.dir, "#fde047", aSz);
      }
    } else if (m.machineId === "rocket_pad") {
      const margin = Math.max(2, ts * 0.08);
      ctx.fillStyle = "#1e293b";
      ctx.fillRect(px + margin, py + margin, pw - margin * 2, ph - margin * 2);
      ctx.strokeStyle = "#f97316";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(px + margin, py + margin, pw - margin * 2, ph - margin * 2);
      ctx.beginPath();
      ctx.arc(cx, cy, Math.min(pw, ph) * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = "#f97316";
      ctx.fill();
      ctx.strokeStyle = "#fed7aa";
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = "#0b0f17";
      ctx.font = "bold 10px monospace";
      ctx.textAlign = "center";
      ctx.fillText("ROCKET", cx, cy + 4);
    } else {
      const margin = Math.max(2, ts * 0.09);
      ctx.fillStyle = "#0f172a";
      ctx.fillRect(px + margin, py + margin, pw - margin * 2, ph - margin * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(px + margin, py + margin, pw - margin * 2, ph - margin * 2);

      const shortCode = getMachineShortCode(m.machineId, mDef);
      const label = (mw > 1 || mh > 1) ? (shortCode + " " + mw + "x" + mh) : shortCode;
      ctx.fillStyle = color;
      ctx.font = (mw > 1 ? "bold 12px monospace" : "bold 10px monospace");
      ctx.textAlign = "center";
      ctx.fillText(label, cx, cy + 4);

      if (mw > 1 || mh > 1) {
        this._drawMultiTilePorts(ctx, px, py, mw, mh, ts, m.dir, true);
      } else {
        const ang = dirToAngle(m.dir);
        const ax = cx + Math.cos(ang) * (ts * 0.34);
        const ay = cy + Math.sin(ang) * (ts * 0.34);
        this._drawDirArrow(ctx, ax, ay, m.dir, "#f8fafc", Math.max(4, ts * 0.12));
      }

      let ratio = 0;
      let barColor = "#22c55e";
      if (mDef && mDef.category === "Storage" && (mDef.storageCapacity || 0) > 0) {
        ratio = Math.min(1, Math.max(0, totalOut / mDef.storageCapacity));
        barColor = "#38bdf8";
      } else if (isDrillId(m.machineId, mDef) && mDef && mDef.baseCycleMs > 0) {
        ratio = Math.min(1, Math.max(0, (m.progressMs || 0) / mDef.baseCycleMs));
      } else if (m.recipeId && m.activeCraftRemainingMs > 0) {
        const rec = catalog.recipesById[m.recipeId];
        if (rec && rec.durationMs > 0) {
          ratio = Math.min(1, Math.max(0, (rec.durationMs - m.activeCraftRemainingMs) / rec.durationMs));
        }
      }
      if (ratio > 0) {
        ctx.fillStyle = "rgba(0,0,0,0.6)";
        ctx.fillRect(px + 6, py + ph - 9, pw - 12, 4);
        ctx.fillStyle = barColor;
        ctx.fillRect(px + 6, py + ph - 9, (pw - 12) * ratio, 4);
      }

      if (m.stalledReason) {
        ctx.beginPath();
        ctx.arc(px + pw - 8, py + 8, 6, 0, Math.PI * 2);
        ctx.fillStyle = "#ef4444";
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = "bold 9px monospace";
        ctx.textAlign = "center";
        ctx.fillText("!", px + pw - 8, py + 11);
      } else if (totalOut > 0) {
        const badgeText = totalOut > 999 ? "999+" : String(totalOut);
        const rx = badgeText.length >= 3 ? 9 : 6.5;
        ctx.beginPath();
        ctx.arc(px + pw - rx - 2, py + 9, rx, 0, Math.PI * 2);
        ctx.fillStyle = "#f59e0b";
        ctx.fill();
        ctx.fillStyle = "#0b0f17";
        ctx.font = "bold 8px monospace";
        ctx.textAlign = "center";
        ctx.fillText(badgeText, px + pw - rx - 2, py + 12);
      }
    }

    if (isSelected) {
      ctx.strokeStyle = "#facc15";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(px + 1, py + 1, pw - 2, ph - 2);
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

  _updateMinimapCache(state, catalog, biomeParams) {
    const mapW = state.mapWidth || 200;
    const mapH = state.mapHeight || 200;
    const seed = state.seed || 1;
    const rev = state.exploredRev || 0;
    const mRev = state.mountainRev || 0;
    const pId = state.planetId || "home";
    const cacheKey = pId + "|" + seed + "|" + mapW + "|" + mapH + "|" + rev + "|" + mRev;
    if (this.minimapCacheKey === cacheKey) {
      return;
    }
    this.minimapCacheKey = cacheKey;

    const mmSize = this.minimapSize;
    const mctx = this.minimapCtx;
    mctx.fillStyle = "#070b12";
    mctx.fillRect(0, 0, mmSize, mmSize);

    for (let my = 0; my < mmSize; my += 1) {
      const ty = Math.min(mapH - 1, Math.floor((my / mmSize) * mapH));
      for (let mx = 0; mx < mmSize; mx += 1) {
        const tx = Math.min(mapW - 1, Math.floor((mx / mmSize) * mapW));
        if (!isTileExplored(state, tx, ty)) {
          continue;
        }
        if (isTileMountain(state, tx, ty)) {
          mctx.fillStyle = "#475569";
          mctx.fillRect(mx, my, 1, 1);
          continue;
        }
        const bIdx = getBiomeIndexAt(tx, ty, mapW, mapH, biomeParams);
        const bDef = catalog.biomesByIndex[bIdx];
        mctx.fillStyle = bDef ? bDef.colorHex : "#1f3b2c";
        mctx.fillRect(mx, my, 1, 1);
      }
    }
  }

  _drawMinimap(ctx, state, catalog, localPlayerId, biomeParams) {
    const mapW = state.mapWidth || 200;
    const mapH = state.mapHeight || 200;
    const mmSize = this.minimapSize;
    const margin = 12;
    const x0 = this.viewWidth - mmSize - margin;
    const y0 = margin;

    if (x0 < 8) {
      this.minimapRect = null;
      return;
    }

    this.minimapRect = { x: x0, y: y0, size: mmSize };
    this._updateMinimapCache(state, catalog, biomeParams);

    ctx.fillStyle = "rgba(6, 10, 16, 0.9)";
    ctx.fillRect(x0 - 3, y0 - 3, mmSize + 6, mmSize + 6);
    ctx.drawImage(this.minimapCanvas, x0, y0, mmSize, mmSize);
    ctx.strokeStyle = "#334155";
    ctx.lineWidth = 1;
    ctx.strokeRect(x0 - 3, y0 - 3, mmSize + 6, mmSize + 6);

    const scaleX = mmSize / mapW;
    const scaleY = mmSize / mapH;

    if (Array.isArray(state.mines)) {
      for (const mine of state.mines) {
        if (!isTileExplored(state, mine.x, mine.y)) {
          continue;
        }
        const oreDef = catalog.oresById[mine.oreId];
        ctx.fillStyle = oreDef ? oreDef.colorHex : "#cbd5e1";
        ctx.fillRect(x0 + mine.x * scaleX, y0 + mine.y * scaleY, 2, 2);
      }
    }

    if (Array.isArray(state.machines)) {
      ctx.fillStyle = "#f59e0b";
      for (const m of state.machines) {
        if (!isTileExplored(state, m.x, m.y)) {
          continue;
        }
        ctx.fillRect(x0 + m.x * scaleX, y0 + m.y * scaleY, 2, 2);
      }
    }

    // Hub marker (only when Hub is placed)
    if (state.hubPlaced && typeof state.hubX === "number" && typeof state.hubY === "number") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x0 + state.hubX * scaleX - 2, y0 + state.hubY * scaleY - 2, 4, 4);
    } else if (typeof state.spawnX === "number" && typeof state.spawnY === "number") {
      ctx.fillStyle = "#94a3b8";
      ctx.fillRect(x0 + state.spawnX * scaleX - 1.5, y0 + state.spawnY * scaleY - 1.5, 3, 3);
    }

    // Camera viewport box
    const viewTilesW = this.viewWidth / this.tileSize;
    const viewTilesH = this.viewHeight / this.tileSize;
    const vx = x0 + (this.cameraX - viewTilesW / 2) * scaleX;
    const vy = y0 + (this.cameraY - viewTilesH / 2) * scaleY;
    ctx.strokeStyle = "rgba(224, 242, 254, 0.55)";
    ctx.lineWidth = 1;
    ctx.strokeRect(vx, vy, Math.max(4, viewTilesW * scaleX), Math.max(4, viewTilesH * scaleY));

    // Players on minimap
    const curPlanetId = state.planetId || "home";
    if (Array.isArray(state.players)) {
      for (const p of state.players) {
        if ((p.planetId || "home") !== curPlanetId) continue;
        const color = SEAT_COLORS[p.seat % SEAT_COLORS.length];
        const px = x0 + p.x * scaleX;
        const py = y0 + p.y * scaleY;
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
