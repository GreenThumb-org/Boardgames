// Robotic Greenthumb – High-DPI 2D Top-Down Canvas Renderer
// Pure Vanilla ES6+ Module

import {
  TILE_SIZE,
  ELEVATION,
  RESOURCE_NODES,
  RESOURCES,
  ROBOT_TYPES,
  BUILDINGS,
  TEAM_SLOTS,
  BATTERY_LOW_THRESHOLD,
  BATTLE_TOOL_REACH_TILES,
  ROCKET_RANGE_TILES,
  getRotatedFootprint,
  getBuildingDoorTile
} from './constants.js';

const TEAM_COLORS = {
  1: '#3b82f6',
  2: '#ef4444'
};

function getSeatColor(sim, seat) {
  const mode = sim?.mode || '1v1';
  const slots = TEAM_SLOTS[mode] || TEAM_SLOTS['1v1'];
  const found = slots[seat];
  if (found) return found.color;
  return seat % 2 === 0 ? '#3b82f6' : '#ef4444';
}

export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 0;
    this.height = 0;

    // Camera in world pixel coordinates (center of viewport)
    this.camera = {
      x: 1152,
      y: 1152,
      zoom: 1.0,
      minZoom: 0.45,
      maxZoom: 2.2
    };

    this._lastFogTick = -1;
    this._cachedFog = null;
    this._cachedFogTeam = -1;

    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.floor(rect.width || window.innerWidth));
    this.height = Math.max(1, Math.floor(rect.height || window.innerHeight));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  centerOnTile(tx, ty) {
    this.camera.x = (tx + 0.5) * TILE_SIZE;
    this.camera.y = (ty + 0.5) * TILE_SIZE;
  }

  panByScreenDelta(dx, dy) {
    this.camera.x -= dx / this.camera.zoom;
    this.camera.y -= dy / this.camera.zoom;
  }

  zoomAtScreenPoint(factor, sx, sy) {
    const before = this.screenToWorld(sx, sy);
    const nextZoom = Math.max(this.camera.minZoom, Math.min(this.camera.maxZoom, this.camera.zoom * factor));
    this.camera.zoom = nextZoom;
    const after = this.screenToWorld(sx, sy);
    this.camera.x += before.x - after.x;
    this.camera.y += before.y - after.y;
  }

  clampCamera(map) {
    if (!map) return;
    const maxW = map.width * TILE_SIZE;
    const maxH = map.height * TILE_SIZE;
    const pad = TILE_SIZE * 4;
    this.camera.x = Math.max(-pad, Math.min(maxW + pad, this.camera.x));
    this.camera.y = Math.max(-pad, Math.min(maxH + pad, this.camera.y));
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width * 0.5) / this.camera.zoom + this.camera.x,
      y: (sy - this.height * 0.5) / this.camera.zoom + this.camera.y
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.camera.x) * this.camera.zoom + this.width * 0.5,
      y: (wy - this.camera.y) * this.camera.zoom + this.height * 0.5
    };
  }

  screenToTile(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    return {
      x: Math.floor(w.x / TILE_SIZE),
      y: Math.floor(w.y / TILE_SIZE)
    };
  }

  tileToScreen(tx, ty) {
    return this.worldToScreen(tx * TILE_SIZE, ty * TILE_SIZE);
  }

  _getVisibleBounds(map) {
    const tl = this.screenToTile(0, 0);
    const br = this.screenToTile(this.width, this.height);
    return {
      minX: Math.max(0, tl.x - 2),
      minY: Math.max(0, tl.y - 2),
      maxX: Math.min(map.width - 1, br.x + 2),
      maxY: Math.min(map.height - 1, br.y + 2)
    };
  }

  _getFog(sim, team) {
    if (!sim || !sim.map) return null;
    if (sim.fog && sim.fog[team]) {
      return sim.fog[team];
    }
    if (sim.fogByTeam && sim.fogByTeam[team]) {
      return sim.fogByTeam[team];
    }
    const tick = sim.tick ?? 0;
    if (this._cachedFog && this._lastFogTick === tick && this._cachedFogTeam === team) {
      return this._cachedFog;
    }
    this._cachedFog = sim.map.computeFogOfWar(sim.buildings || [], sim.robots || [], team);
    this._lastFogTick = tick;
    this._cachedFogTeam = team;
    return this._cachedFog;
  }

  render(sim, viewState = {}, nowSec = performance.now() / 1000) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Ocean backdrop with subtle animated shimmer
    this._drawOceanBackdrop(ctx, nowSec);

    if (!sim || !sim.map) {
      ctx.restore();
      return;
    }

    const map = sim.map;
    const myTeam = viewState.myTeam || 1;
    const fog = this._getFog(sim, myTeam);
    const bounds = this._getVisibleBounds(map);

    // World transform
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    // 2. Island Terrain, Elevation Tinting, Cliff Shadows & Slope Ramps
    this._drawTerrain(ctx, map, bounds, nowSec);

    // 3. Territory Borders
    this._drawTerritoryBorders(ctx, map, bounds);

    // 4. Roads
    this._drawRoads(ctx, map, bounds, sim);

    // 5. 45s Colored Powder No-Build Zones
    this._drawPowderZones(ctx, map, bounds, nowSec);

    // 6. Resource Nodes
    this._drawResourceNodes(ctx, map, bounds, fog, nowSec);

    // 7. Buildings
    this._drawBuildings(ctx, sim, viewState, fog, nowSec);

    // 8. Animated Robots
    this._drawRobots(ctx, sim, viewState, fog, nowSec);

    // 9. Projectiles & Effects
    this._drawProjectiles(ctx, sim, fog, nowSec);
    this._drawEffects(ctx, sim, fog);

    // 10. Fog of War Overlay
    if (fog) {
      this._drawFogOfWar(ctx, map, bounds, fog);
    }

    // 11. Interactive Overlays (Ghost, Road Preview, Battle Reach, Rocket Range)
    if (viewState.tool === 'build' && viewState.buildType && viewState.ghostTile) {
      this._drawPlacementGhost(ctx, sim, viewState, nowSec);
    }

    if (viewState.tool === 'road' && viewState.roadPath && viewState.roadPath.length > 0) {
      this._drawRoadPreview(ctx, viewState, nowSec);
    }

    if (viewState.tool === 'battle') {
      this._drawBattleOverlay(ctx, sim, viewState, nowSec);
    }

    if (viewState.tool === 'rocket' && viewState.rocketSourceBuilding) {
      this._drawRocketOverlay(ctx, viewState, nowSec);
    }

    ctx.restore();
    ctx.restore();
  }

  _drawOceanBackdrop(ctx, nowSec) {
    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, '#092230');
    grad.addColorStop(0.5, '#0c2b3b');
    grad.addColorStop(1, '#081d29');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle animated shimmer lines aligned to world space
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.08)';
    ctx.lineWidth = 1.5;
    const spacing = 48 * this.camera.zoom;
    if (spacing > 14) {
      const offsetX = ((-this.camera.x * this.camera.zoom) % spacing + spacing) % spacing;
      const offsetY = ((-this.camera.y * this.camera.zoom) % spacing + spacing) % spacing;
      for (let y = offsetY - spacing; y < this.height + spacing; y += spacing) {
        const waveShift = Math.sin(nowSec * 1.1 + y * 0.03) * 14;
        for (let x = offsetX - spacing; x < this.width + spacing; x += spacing * 2) {
          ctx.beginPath();
          ctx.moveTo(x + waveShift, y);
          ctx.lineTo(x + waveShift + spacing * 0.55, y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  _drawTerrain(ctx, map, bounds, nowSec) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile) continue;

        const px = x * T;
        const py = y * T;

        if (tile.elevation === ELEVATION.WATER) {
          // Coastal foam / shallow water ring if adjacent to land
          const nLand = map.isLand(x, y - 1) || map.isLand(x, y + 1) || map.isLand(x - 1, y) || map.isLand(x + 1, y);
          if (nLand) {
            ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
            ctx.fillRect(px, py, T, T);
            const pulse = 0.12 + 0.05 * Math.sin(nowSec * 2.2 + x * 0.5 + y * 0.5);
            ctx.fillStyle = `rgba(186, 230, 253, ${pulse.toFixed(3)})`;
            ctx.fillRect(px + 2, py + 2, T - 4, T - 4);
          }
          continue;
        }

        // Base elevation tinting
        const checker = ((x + y) & 1) === 0;
        let baseColor = '#3a6b42';
        if (tile.elevation === ELEVATION.LOW) {
          baseColor = checker ? '#2b5436' : '#284f33';
        } else if (tile.elevation === ELEVATION.MID) {
          baseColor = checker ? '#3c6f44' : '#396940';
        } else if (tile.elevation === ELEVATION.HIGH) {
          baseColor = checker ? '#568a55' : '#518350';
        }

        ctx.fillStyle = baseColor;
        ctx.fillRect(px, py, T + 0.5, T + 0.5);

        // Subtle team territory ground tint
        if (tile.territoryTeam === 1) {
          ctx.fillStyle = 'rgba(59, 130, 246, 0.08)';
          ctx.fillRect(px, py, T, T);
        } else if (tile.territoryTeam === 2) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
          ctx.fillRect(px, py, T, T);
        }

        // Slope ramp rendering
        if (tile.isSlope) {
          ctx.fillStyle = 'rgba(207, 169, 130, 0.24)';
          ctx.fillRect(px + 2, py + 2, T - 4, T - 4);
          ctx.strokeStyle = 'rgba(255, 244, 214, 0.34)';
          ctx.lineWidth = 1.5;
          for (let s = 6; s < T - 4; s += 7) {
            ctx.beginPath();
            ctx.moveTo(px + 4, py + s);
            ctx.lineTo(px + T - 4, py + s);
            ctx.stroke();
          }
        } else {
          // Crisp cliff edges & drop shadows along elevation steps
          const sTile = map.getTile(x, y + 1);
          const eTile = map.getTile(x + 1, y);
          const nTile = map.getTile(x, y - 1);
          const wTile = map.getTile(x - 1, y);

          if (!sTile || sTile.elevation < tile.elevation) {
            // South cliff face + drop shadow
            ctx.fillStyle = sTile && sTile.elevation === ELEVATION.WATER ? '#27422d' : '#1f3624';
            ctx.fillRect(px, py + T - 5, T, 5);
            ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
            ctx.fillRect(px, py + T, T, 4);
          }
          if (!eTile || eTile.elevation < tile.elevation) {
            ctx.fillStyle = 'rgba(15, 28, 19, 0.55)';
            ctx.fillRect(px + T - 3, py, 3, T);
          }
          if (!nTile || nTile.elevation < tile.elevation) {
            // Sunlit top cliff rim
            ctx.fillStyle = 'rgba(220, 252, 231, 0.24)';
            ctx.fillRect(px, py, T, 2);
          }
          if (!wTile || wTile.elevation < tile.elevation) {
            ctx.fillStyle = 'rgba(220, 252, 231, 0.16)';
            ctx.fillRect(px, py, 2, T);
          }
        }
      }
    }
  }

  _drawTerritoryBorders(ctx, map, bounds) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    ctx.save();
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 4]);

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || !tile.territoryTeam) continue;
        const team = tile.territoryTeam;
        ctx.strokeStyle = team === 1 ? 'rgba(96, 165, 250, 0.78)' : 'rgba(248, 113, 113, 0.78)';
        const px = x * T;
        const py = y * T;

        const n = map.getTile(x, y - 1);
        const s = map.getTile(x, y + 1);
        const w = map.getTile(x - 1, y);
        const e = map.getTile(x + 1, y);

        if (!n || n.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px, py + 1); ctx.lineTo(px + T, py + 1); ctx.stroke();
        }
        if (!s || s.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px, py + T - 1); ctx.lineTo(px + T, py + T - 1); ctx.stroke();
        }
        if (!w || w.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px + 1, py); ctx.lineTo(px + 1, py + T); ctx.stroke();
        }
        if (!e || e.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px + T - 1, py); ctx.lineTo(px + T - 1, py + T); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  _drawRoads(ctx, map, bounds, sim) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || tile.roadOwner === null || tile.roadOwner === undefined) continue;

        const px = x * T;
        const py = y * T;
        const cx = px + T * 0.5;
        const cy = py + T * 0.5;
        const teamColor = getSeatColor(sim, tile.roadOwner);

        const hasRoad = (nx, ny) => {
          const t = map.getTile(nx, ny);
          return t && (t.roadOwner !== null && t.roadOwner !== undefined || t.buildingId !== null);
        };

        const connN = hasRoad(x, y - 1);
        const connS = hasRoad(x, y + 1);
        const connW = hasRoad(x - 1, y);
        const connE = hasRoad(x + 1, y);

        // Asphalt body
        ctx.fillStyle = '#334155';
        ctx.fillRect(px + 5, py + 5, T - 10, T - 10);
        if (connN) ctx.fillRect(px + 5, py, T - 10, 6);
        if (connS) ctx.fillRect(px + 5, py + T - 6, T - 10, 6);
        if (connW) ctx.fillRect(px, py + 5, 6, T - 10);
        if (connE) ctx.fillRect(px + T - 6, py + 5, 6, T - 10);

        // Team trim border
        ctx.strokeStyle = teamColor;
        ctx.globalAlpha = 0.72;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(px + 5.5, py + 5.5, T - 11, T - 11);
        ctx.globalAlpha = 1;

        // Center road dashes
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        if (connN || connS) {
          ctx.moveTo(cx, connN ? py + 2 : cy);
          ctx.lineTo(cx, connS ? py + T - 2 : cy);
        }
        if (connW || connE) {
          ctx.moveTo(connW ? px + 2 : cx, cy);
          ctx.lineTo(connE ? px + T - 2 : cx, cy);
        }
        if (!connN && !connS && !connW && !connE) {
          ctx.arc(cx, cy, 2, 0, Math.PI * 2);
        }
        ctx.stroke();
      }
    }
  }

  _drawPowderZones(ctx, map, bounds, nowSec) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || !tile.powderTimer || tile.powderTimer <= 0) continue;

        const px = x * T;
        const py = y * T;
        const fade = Math.min(1, tile.powderTimer / 10);
        const pulse = 0.8 + 0.2 * Math.sin(nowSec * 3 + x + y);

        ctx.save();
        ctx.globalAlpha = fade * pulse;
        ctx.fillStyle = tile.powderColor || 'rgba(239, 68, 68, 0.42)';
        ctx.fillRect(px + 1, py + 1, T - 2, T - 2);

        // Stipple particles
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(px + 6, py + 7, 3, 3);
        ctx.fillRect(px + 18, py + 12, 4, 3);
        ctx.fillRect(px + 10, py + 21, 3, 3);
        ctx.fillRect(px + 22, py + 22, 2, 2);

        if (this.camera.zoom >= 0.85 && ((x + y) % 3 === 0)) {
          ctx.globalAlpha = fade;
          ctx.fillStyle = '#fff';
          ctx.font = '700 9px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`${Math.ceil(tile.powderTimer)}s`, px + T * 0.5, py + T * 0.58);
        }
        ctx.restore();
      }
    }
  }

  _drawResourceNodes(ctx, map, bounds, fog, nowSec) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || tile.node === RESOURCE_NODES.NONE) continue;
        if (fog && fog[y * map.width + x] === 0) continue;

        const cx = x * T + T * 0.5;
        const cy = y * T + T * 0.5;
        const ratio = Math.max(0.25, Math.min(1, (tile.nodeAmount || 1) / (tile.nodeMax || 5)));

        switch (tile.node) {
          case RESOURCE_NODES.TREE: {
            const r = (5 + 6.5 * ratio);
            // Shadow
            ctx.fillStyle = 'rgba(0, 0, 0, 0.28)';
            ctx.beginPath();
            ctx.ellipse(cx + 2, cy + 4, r * 0.95, r * 0.65, 0, 0, Math.PI * 2);
            ctx.fill();
            // Trunk
            ctx.fillStyle = '#713f12';
            ctx.fillRect(cx - 2, cy + 1, 4, 6);
            // Canopy layers
            ctx.fillStyle = '#15803d';
            ctx.beginPath();
            ctx.arc(cx, cy - 1, r, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#22c55e';
            ctx.beginPath();
            ctx.arc(cx - 2, cy - 3, r * 0.65, 0, Math.PI * 2);
            ctx.fill();
            break;
          }

          case RESOURCE_NODES.GRANITE: {
            const s = 5 + 6 * ratio;
            ctx.fillStyle = 'rgba(0, 0, 0, 0.26)';
            ctx.beginPath();
            ctx.ellipse(cx + 2, cy + 4, s * 1.1, s * 0.7, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#94a3b8';
            ctx.beginPath();
            ctx.moveTo(cx - s, cy + s * 0.4);
            ctx.lineTo(cx - s * 0.5, cy - s * 0.8);
            ctx.lineTo(cx + s * 0.6, cy - s * 0.6);
            ctx.lineTo(cx + s, cy + s * 0.3);
            ctx.lineTo(cx + s * 0.2, cy + s * 0.8);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#cbd5e1';
            ctx.beginPath();
            ctx.moveTo(cx - s * 0.4, cy - s * 0.65);
            ctx.lineTo(cx + s * 0.45, cy - s * 0.5);
            ctx.lineTo(cx, cy);
            ctx.closePath();
            ctx.fill();
            break;
          }

          case RESOURCE_NODES.IRON: {
            const s = 5 + 6 * ratio;
            ctx.fillStyle = '#57534e';
            ctx.beginPath();
            ctx.moveTo(cx - s, cy + s * 0.3);
            ctx.lineTo(cx - s * 0.4, cy - s * 0.8);
            ctx.lineTo(cx + s * 0.8, cy - s * 0.5);
            ctx.lineTo(cx + s, cy + s * 0.5);
            ctx.lineTo(cx - s * 0.2, cy + s * 0.8);
            ctx.closePath();
            ctx.fill();
            // Rust iron veins
            ctx.fillStyle = '#ea580c';
            ctx.fillRect(cx - s * 0.4, cy - s * 0.3, s * 0.55, s * 0.35);
            ctx.fillRect(cx + s * 0.1, cy + s * 0.05, s * 0.45, s * 0.35);
            break;
          }

          case RESOURCE_NODES.QUARTZ: {
            const s = 5 + 6.5 * ratio;
            ctx.fillStyle = '#bae6fd';
            ctx.beginPath();
            ctx.moveTo(cx, cy - s * 1.05);
            ctx.lineTo(cx + s * 0.55, cy - s * 0.1);
            ctx.lineTo(cx + s * 0.25, cy + s * 0.7);
            ctx.lineTo(cx - s * 0.35, cy + s * 0.7);
            ctx.lineTo(cx - s * 0.6, cy - s * 0.1);
            ctx.closePath();
            ctx.fill();
            ctx.fillStyle = '#f0f9ff';
            ctx.beginPath();
            ctx.moveTo(cx, cy - s * 0.9);
            ctx.lineTo(cx + s * 0.2, cy - s * 0.1);
            ctx.lineTo(cx - s * 0.2, cy - s * 0.1);
            ctx.closePath();
            ctx.fill();
            break;
          }

          case RESOURCE_NODES.OIL: {
            const rx = 11 * Math.max(0.55, ratio);
            const ry = 8.5 * Math.max(0.55, ratio);
            ctx.fillStyle = '#0f172a';
            ctx.beginPath();
            ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
            ctx.fill();
            // Iridescent shimmer
            const shift = Math.sin(nowSec * 2 + x + y) * 2.2;
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
            ctx.lineWidth = 1.5;
            ctx.beginPath();
            ctx.ellipse(cx + shift * 0.4, cy - 1.5, rx * 0.55, ry * 0.4, 0.2, 0, Math.PI * 1.4);
            ctx.stroke();
            if (this.camera.zoom >= 0.75) {
              ctx.fillStyle = '#e2e8f0';
              ctx.font = '800 9px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(`${Math.ceil(tile.nodeAmount || 0)}`, cx, cy + 3);
            }
            break;
          }

          case RESOURCE_NODES.CROP: {
            const sway = Math.sin(nowSec * 2.5 + x * 0.7) * 1.2;
            ctx.fillStyle = '#713f12';
            ctx.fillRect(x * T + 4, y * T + 4, T - 8, T - 8);
            ctx.strokeStyle = '#facc15';
            ctx.lineWidth = 2.2;
            for (let row = 8; row <= T - 8; row += 6) {
              ctx.beginPath();
              ctx.moveTo(x * T + 6, y * T + row);
              ctx.lineTo(x * T + T - 6 + sway, y * T + row - 1);
              ctx.stroke();
            }
            break;
          }
        }
      }
    }
  }

  _drawBuildings(ctx, sim, viewState, fog, nowSec) {
    const T = TILE_SIZE;
    const buildings = sim.buildings || [];
    const myTeam = viewState.myTeam || 1;
    const map = sim.map;

    for (const b of buildings) {
      if (!b || b.destroyed || (typeof b.hp === 'number' && b.hp <= 0)) continue;
      const def = BUILDINGS[b.type];
      if (!def) continue;

      const { w, h } = getRotatedFootprint(def, b.rot || 0);
      const bTeam = b.team ?? (b.owner < 2 && sim.mode === '2v2' ? 1 : (b.owner === 0 ? 1 : 2));

      // Check Fog of War for enemy buildings
      if (fog && bTeam !== myTeam) {
        let visible = false;
        for (let dy = 0; dy < h && !visible; dy++) {
          for (let dx = 0; dx < w && !visible; dx++) {
            const tx = b.x + dx;
            const ty = b.y + dy;
            if (map.inBounds(tx, ty) && fog[ty * map.width + tx] > 0) {
              visible = true;
            }
          }
        }
        if (!visible) continue;
      }

      const px = b.x * T;
      const py = b.y * T;
      const pw = w * T;
      const ph = h * T;
      const seatColor = getSeatColor(sim, b.owner);
      const isSelected = viewState.selectedBuildingId === b.id;

      // Drop shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.36)';
      ctx.beginPath();
      ctx.roundRect(px + 5, py + 7, pw - 4, ph - 4, 7);
      ctx.fill();

      // Foundation plate
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = isSelected ? '#cde291' : seatColor;
      ctx.lineWidth = isSelected ? 3 : 2;
      ctx.beginPath();
      ctx.roundRect(px + 2, py + 2, pw - 4, ph - 4, 6);
      ctx.fill();
      ctx.stroke();

      // Interior roof & distinct industrial/sci-fi motif
      this._drawBuildingRoof(ctx, b, def, px, py, pw, ph, seatColor, nowSec);

      // Door indicator
      const door = getBuildingDoorTile(b);
      const dcx = door.x * T + T * 0.5;
      const dcy = door.y * T + T * 0.5;
      const bcx = px + pw * 0.5;
      const bcy = py + ph * 0.5;
      const vx = Math.sign(dcx - bcx);
      const vy = Math.sign(dcy - bcy);
      const edgeX = vx !== 0 ? (vx > 0 ? px + pw - 3 : px + 3) : dcx;
      const edgeY = vy !== 0 ? (vy > 0 ? py + ph - 3 : py + 3) : dcy;

      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(edgeX, edgeY, 4.2, 0, Math.PI * 2);
      ctx.fill();

      // Construction scaffolding & progress bar
      const isComplete = b.completed || b.state === 'active' || (b.buildProgress ?? 0) >= 1;
      const progress = isComplete ? 1 : Math.max(0, Math.min(1, b.buildProgress ?? 0));
      if (!isComplete && progress < 1) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.58)';
        ctx.fillRect(px + 3, py + 3, pw - 6, ph - 6);
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px + 6, py + 6, pw - 12, ph - 12);

        // Progress bar
        const bw = pw - 14;
        ctx.fillStyle = 'rgba(0,0,0,0.7)';
        ctx.fillRect(px + 7, py + ph - 12, bw, 5);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(px + 7, py + ph - 12, bw * progress, 5);
      }

      // HP Bar (when damaged or selected)
      const maxHp = b.maxHp || def.maxHp || 300;
      const hpRatio = Math.max(0, Math.min(1, (b.hp ?? maxHp) / maxHp));
      if (hpRatio < 0.995 || isSelected) {
        const bw = pw - 10;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
        ctx.fillRect(px + 5, py - 7, bw, 5);
        ctx.fillStyle = hpRatio > 0.5 ? '#22c55e' : (hpRatio > 0.25 ? '#f59e0b' : '#ef4444');
        ctx.fillRect(px + 5, py - 7, bw * hpRatio, 5);
      }

      // Priority badge (own buildings in analyze mode or selected)
      if (b.owner === viewState.mySeat && (isSelected || viewState.tool === 'analyze')) {
        const prio = b.priority ?? 3;
        ctx.fillStyle = 'rgba(16, 33, 25, 0.88)';
        ctx.strokeStyle = '#cde291';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(px + pw - 22, py + 4, 18, 14, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#cde291';
        ctx.font = '800 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`P${prio}`, px + pw - 13, py + 14);
      }
    }
  }

  _drawBuildingRoof(ctx, b, def, px, py, pw, ph, seatColor, nowSec) {
    const cx = px + pw * 0.5;
    const cy = py + ph * 0.5;

    // Category roof tint
    let roofFill = '#334155';
    if (b.type === 'base') roofFill = '#1e3a4c';
    else if (def.category === 'Resources') roofFill = '#294032';
    else if (def.category === 'Factories') roofFill = '#363b47';
    else if (def.category === 'Utility') roofFill = '#243c47';
    else if (def.category === 'Military') roofFill = '#42272c';

    ctx.fillStyle = roofFill;
    ctx.beginPath();
    ctx.roundRect(px + 6, py + 6, pw - 12, ph - 12, 4);
    ctx.fill();

    // Team accent stripe
    ctx.fillStyle = seatColor;
    ctx.fillRect(px + 8, py + 8, pw - 16, 4);

    // Distinct icon silhouettes
    ctx.save();
    if (b.type === 'base') {
      // Command dome + glowing core
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx, cy + 2, Math.min(pw, ph) * 0.28, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = seatColor;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.fillStyle = '#6ee7b7';
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 7 + Math.sin(nowSec * 3) * 1.5, 0, Math.PI * 2);
      ctx.fill();
    } else if (b.type === 'radarTower') {
      // Rotating radar sweep
      ctx.strokeStyle = '#6ee7b7';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 16, 0, Math.PI * 2);
      ctx.stroke();
      const ang = nowSec * 2.2 + (b.id || 0);
      ctx.beginPath();
      ctx.moveTo(cx, cy + 2);
      ctx.lineTo(cx + Math.cos(ang) * 16, cy + 2 + Math.sin(ang) * 16);
      ctx.stroke();
    } else if (b.type === 'rocketStation') {
      // Silo ring + red warhead
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 18, 0, Math.PI * 2);
      ctx.fill();
      const hasRocket = (b.inputs?.bigRocket || 0) >= 1;
      ctx.fillStyle = hasRocket ? '#ef4444' : '#475569';
      ctx.beginPath();
      ctx.arc(cx, cy + 2, 9, 0, Math.PI * 2);
      ctx.fill();
      if (hasRocket) {
        ctx.fillStyle = '#fef2f2';
        ctx.beginPath();
        ctx.arc(cx, cy + 2, 3.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (b.type === 'militaryStation') {
      // Armored bunker + crosshair emblem
      ctx.strokeStyle = '#f87171';
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - 14, cy - 10, 28, 24);
      ctx.beginPath();
      ctx.moveTo(cx - 8, cy + 2); ctx.lineTo(cx + 8, cy + 2);
      ctx.moveTo(cx, cy - 6); ctx.lineTo(cx, cy + 10);
      ctx.stroke();
    } else if (b.type === 'chargingStation') {
      // Lightning bolt coil
      ctx.fillStyle = '#38bdf8';
      ctx.beginPath();
      ctx.moveTo(cx + 2, cy - 12);
      ctx.lineTo(cx - 7, cy + 2);
      ctx.lineTo(cx, cy + 2);
      ctx.lineTo(cx - 3, cy + 14);
      ctx.lineTo(cx + 8, cy - 1);
      ctx.lineTo(cx + 1, cy - 1);
      ctx.closePath();
      ctx.fill();
    } else {
      // Industrial roof vents + short label
      ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
      ctx.fillRect(px + 12, py + 16, pw - 24, ph - 28);
      ctx.fillStyle = '#e2e8f0';
      ctx.font = '800 10px sans-serif';
      ctx.textAlign = 'center';
      const shortName = def.name.split(' ')[0].slice(0, 8).toUpperCase();
      ctx.fillText(shortName, cx, cy + 5);
    }
    ctx.restore();
  }

  _drawRobots(ctx, sim, viewState, fog, nowSec) {
    const T = TILE_SIZE;
    const robots = sim.robots || [];
    const myTeam = viewState.myTeam || 1;
    const map = sim.map;

    for (const r of robots) {
      if (!r || r.dead || (typeof r.hp === 'number' && r.hp <= 0)) continue;
      if (r.garrisoned || r.garrisonBuildingId != null || r.state === 'garrisoned') continue;

      const rTeam = r.team ?? (r.owner < 2 && sim.mode === '2v2' ? 1 : (r.owner === 0 ? 1 : 2));
      const tx = Math.floor(r.x);
      const ty = Math.floor(r.y);
      if (fog && rTeam !== myTeam) {
        if (!map.inBounds(tx, ty) || fog[ty * map.width + tx] < 2) continue;
      }

      const def = ROBOT_TYPES[r.type] || ROBOT_TYPES.carrier;
      const rx = (r.x + 0.5) * T;
      const ry = (r.y + 0.5) * T + Math.sin(nowSec * 8 + (r.id || 0)) * 1.1;
      const seatColor = getSeatColor(sim, r.owner);
      const battery = r.battery ?? 1.0;
      const isCrawling = battery <= 0.001;

      // Shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
      ctx.beginPath();
      ctx.ellipse(rx, ry + 5.5, 6.5, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Team ring
      ctx.fillStyle = seatColor;
      ctx.beginPath();
      ctx.arc(rx, ry, r.type === 'battle' ? 7.8 : 6.6, 0, Math.PI * 2);
      ctx.fill();

      // Robot body (crawling tint at 0% battery)
      ctx.fillStyle = isCrawling && Math.floor(nowSec * 4) % 2 === 0 ? '#ef4444' : def.color;
      ctx.beginPath();
      ctx.arc(rx, ry, r.type === 'battle' ? 5.6 : 4.6, 0, Math.PI * 2);
      ctx.fill();

      // Carried resource pip
      const cargo = r.carry || r.carrying;
      const cargoRes = cargo && (cargo.resource || cargo.type);
      if (cargo && cargoRes && (cargo.amount || 0) > 0) {
        const resColor = RESOURCES[cargoRes]?.color || '#facc15';
        ctx.fillStyle = resColor;
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(rx + 4.5, ry - 4.5, 3.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }

      // Battle Robot ammo pips
      if (r.type === 'battle') {
        const shots = Math.max(0, Math.min(5, Math.round(r.ammo ?? r.ammoShots ?? 0)));
        for (let i = 0; i < shots; i++) {
          ctx.fillStyle = '#f97316';
          ctx.fillRect(rx - 7 + i * 3, ry - 11, 2.2, 2.5);
        }
      }

      // Battery bar when low
      if (battery < BATTERY_LOW_THRESHOLD) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
        ctx.fillRect(rx - 7, ry + 8, 14, 3);
        ctx.fillStyle = isCrawling ? '#ef4444' : '#f59e0b';
        ctx.fillRect(rx - 7, ry + 8, 14 * Math.max(0, battery), 3);
      }
    }
  }

  _drawProjectiles(ctx, sim, fog, nowSec) {
    const T = TILE_SIZE;
    const projectiles = sim.projectiles || [];
    const map = sim.map;

    for (const p of projectiles) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.y);
      if (fog && map.inBounds(tx, ty) && fog[ty * map.width + tx] === 0) continue;

      const px = (p.x + 0.5) * T;
      const py = (p.y + 0.5) * T;

      if (p.kind === 'radarLaser') {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.6;
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 8;
        ctx.beginPath();
        ctx.moveTo((p.startX + 0.5) * T, (p.startY + 0.5) * T);
        ctx.lineTo((p.targetX + 0.5) * T, (p.targetY + 0.5) * T);
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'bigRocket') {
        const ang = Math.atan2((p.targetY ?? p.y) - (p.startY ?? p.y), (p.targetX ?? p.x) - (p.startX ?? p.x));
        ctx.save();
        // Smoke trail
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.45)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(px - Math.cos(ang) * 26, py - Math.sin(ang) * 26);
        ctx.lineTo(px, py);
        ctx.stroke();

        // Missile body
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(10, 0);
        ctx.lineTo(-7, -4.5);
        ctx.lineTo(-7, 4.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(-8, 0, 3 + Math.sin(nowSec * 30) * 1.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        // Small rocket
        ctx.fillStyle = '#fb923c';
        ctx.beginPath();
        ctx.arc(px, py, 3.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  _drawEffects(ctx, sim, fog) {
    const T = TILE_SIZE;
    const effects = sim.effects || sim.particles || [];
    const map = sim.map;

    for (const fx of effects) {
      const tx = Math.floor(fx.x);
      const ty = Math.floor(fx.y);
      if (fog && map.inBounds(tx, ty) && fog[ty * map.width + tx] === 0) continue;

      const t = Math.max(0, Math.min(1, (fx.age || 0) / (fx.duration || 0.6)));
      const alpha = 1 - t;
      const px = (fx.x + 0.5) * T;
      const py = (fx.y + 0.5) * T;
      const r = (fx.radius || 1.2) * T * (0.4 + t * 0.9);

      ctx.save();
      ctx.globalAlpha = alpha * 0.85;
      if (fx.type === 'explosion') {
        ctx.fillStyle = fx.color || '#f97316';
        ctx.beginPath();
        ctx.arc(px, py, r * 0.7, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = fx.color || '#cbd5e1';
        ctx.beginPath();
        ctx.arc(px, py, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawFogOfWar(ctx, map, bounds, fog) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      const rowOff = y * map.width;
      for (let x = minX; x <= maxX; x++) {
        const state = fog[rowOff + x];
        if (state === 2) continue;
        ctx.fillStyle = state === 0 ? 'rgba(6, 15, 20, 0.86)' : 'rgba(6, 15, 20, 0.44)';
        ctx.fillRect(x * T, y * T, T + 0.5, T + 0.5);
      }
    }
  }

  _drawPlacementGhost(ctx, sim, viewState, nowSec) {
    const T = TILE_SIZE;
    const def = BUILDINGS[viewState.buildType];
    if (!def) return;

    const { x, y } = viewState.ghostTile;
    const rot = viewState.buildRot || 0;
    const { w, h } = getRotatedFootprint(def, rot);
    const valid = Boolean(viewState.ghostValid);
    const doorConnected = Boolean(viewState.ghostDoorConnected);

    const px = x * T;
    const py = y * T;
    const pw = w * T;
    const ph = h * T;

    ctx.save();
    ctx.fillStyle = valid ? 'rgba(34, 197, 94, 0.34)' : 'rgba(239, 68, 68, 0.38)';
    ctx.strokeStyle = valid ? '#4ade80' : '#f87171';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(px + 2, py + 2, pw - 4, ph - 4, 6);
    ctx.fill();
    ctx.stroke();

    // Footprint label
    ctx.fillStyle = '#fff';
    ctx.font = '800 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${def.name} (${w}×${h})`, px + pw * 0.5, py + ph * 0.5 + 4);

    // Directional Door Arrow (Green when adjacent to existing road, Orange when needing road)
    const door = getBuildingDoorTile({ type: viewState.buildType, x, y, rot });
    const dcx = door.x * T + T * 0.5;
    const dcy = door.y * T + T * 0.5;
    const pulse = 1 + 0.14 * Math.sin(nowSec * 6);

    ctx.fillStyle = doorConnected ? '#22c55e' : '#f59e0b';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(dcx, dcy, 8 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Arrow triangle pointing out of door
    const ang = [Math.PI / 2, Math.PI, -Math.PI / 2, 0][((rot % 4) + 4) % 4];
    ctx.translate(dcx, dcy);
    ctx.rotate(ang);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.lineTo(-3, -4);
    ctx.lineTo(-3, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawRoadPreview(ctx, viewState, nowSec) {
    const T = TILE_SIZE;
    const path = viewState.roadPath;
    if (!path || path.length === 0) return;

    const pulse = 0.65 + 0.25 * Math.sin(nowSec * 5);

    ctx.save();
    for (const pt of path) {
      ctx.fillStyle = `rgba(56, 189, 248, ${(0.28 * pulse).toFixed(3)})`;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.fillRect(pt.x * T + 3, pt.y * T + 3, T - 6, T - 6);
      ctx.strokeRect(pt.x * T + 3, pt.y * T + 3, T - 6, T - 6);
    }

    // Glowing centerline
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 3;
    ctx.beginPath();
    path.forEach((pt, idx) => {
      const cx = pt.x * T + T * 0.5;
      const cy = pt.y * T + T * 0.5;
      if (idx === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    });
    ctx.stroke();

    // Floating Cement cost badge near end of path
    const last = path[path.length - 1];
    const bx = last.x * T + T * 0.5;
    const by = last.y * T - 12;
    const costLabel = `${(viewState.roadCost ?? 0).toFixed(1)} Cement`;
    ctx.font = '800 11px sans-serif';
    const textW = ctx.measureText(costLabel).width;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx - textW * 0.5 - 8, by - 11, textW + 16, 20, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e0f2fe';
    ctx.textAlign = 'center';
    ctx.fillText(costLabel, bx, by + 3);
    ctx.restore();
  }

  _drawBattleOverlay(ctx, sim, viewState, nowSec) {
    const T = TILE_SIZE;
    const reach = viewState.battleReach;
    const targets = viewState.battleTargets;

    ctx.save();
    // 10-tile reach circles around friendly Military Stations
    if (reach && reach.stations) {
      for (const st of reach.stations) {
        const cx = st.x * T;
        const cy = st.y * T;
        const r = (st.reach || BATTLE_TOOL_REACH_TILES) * T;
        ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.72)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    // Enlarged animated crosshairs on reachable enemy buildings
    ctx.setLineDash([]);
    if (targets && targets.targets) {
      for (const t of targets.targets) {
        const b = t.building;
        const def = BUILDINGS[b.type];
        if (!def) continue;
        const { w, h } = getRotatedFootprint(def, b.rot || 0);
        const cx = (b.x + w * 0.5) * T;
        const cy = (b.y + h * 0.5) * T;
        const isSel = viewState.selectedTargetId === b.id;
        const pulse = 1 + 0.14 * Math.sin(nowSec * 6.5);
        const radius = (Math.max(w, h) * T * 0.52 + 8) * pulse;

        ctx.strokeStyle = isSel ? '#fde047' : '#ef4444';
        ctx.lineWidth = isSel ? 3.5 : 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();

        // Crosshair ticks
        const tick = 12;
        ctx.beginPath();
        ctx.moveTo(cx - radius - tick, cy); ctx.lineTo(cx - radius + 6, cy);
        ctx.moveTo(cx + radius - 6, cy); ctx.lineTo(cx + radius + tick, cy);
        ctx.moveTo(cx, cy - radius - tick); ctx.lineTo(cx, cy - radius + 6);
        ctx.moveTo(cx, cy + radius - 6); ctx.lineTo(cx, cy + radius + tick);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawRocketOverlay(ctx, viewState, nowSec) {
    const T = TILE_SIZE;
    const b = viewState.rocketSourceBuilding;
    const def = BUILDINGS[b.type];
    if (!def) return;
    const { w, h } = getRotatedFootprint(def, b.rot || 0);
    const cx = (b.x + w * 0.5) * T;
    const cy = (b.y + h * 0.5) * T;
    const r = ROCKET_RANGE_TILES * T;

    ctx.save();
    ctx.fillStyle = 'rgba(249, 115, 22, 0.06)';
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.85)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Hover crosshair
    if (viewState.hoverTile) {
      const hx = (viewState.hoverTile.x + 0.5) * T;
      const hy = (viewState.hoverTile.y + 0.5) * T;
      const pulse = 1 + 0.15 * Math.sin(nowSec * 8);
      ctx.setLineDash([]);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(hx, hy, 22 * pulse, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
