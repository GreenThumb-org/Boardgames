// Ultimate GreenThumb – Canvas 2D World, Biome, 20-Part, 6-Character, Party-Box & Scoreboard Renderer

import {
  TILE,
  BIOMES,
  CHARACTERS,
  PARTS_BY_ID,
  getPartOccupiedCells,
  getFacingVector
} from './catalog.js';
import {
  PLAYER_W,
  PLAYER_H,
  BOMB_BLAST_TILES,
  SAFE_ZONE_RADIUS
} from './engine.js';

export class UGTRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.width = 1280;
    this.height = 720;

    // Last computed viewport transform (world -> screen)
    this.view = { scale: 1, offsetX: 0, offsetY: 0, worldW: 1440, worldH: 800 };
    // Last Party Box rect on screen for mouse hit-testing
    this.partyBoxRect = { x: 0, y: 0, w: 700, h: 400 };
  }

  resize() {
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
  }

  computeViewport(map, padTop = 54, padBottom = 38, padSides = 24) {
    const worldW = map.cols * TILE;
    const worldH = map.rows * TILE;
    const availW = Math.max(320, this.width - padSides * 2);
    const availH = Math.max(240, this.height - padTop - padBottom);
    const scale = Math.min(availW / worldW, availH / worldH);
    const offsetX = Math.floor((this.width - worldW * scale) / 2);
    const offsetY = Math.floor(padTop + (availH - worldH * scale) / 2);
    this.view = { scale, offsetX, offsetY, worldW, worldH };
    return this.view;
  }

  screenToWorld(sx, sy) {
    const { scale, offsetX, offsetY } = this.view;
    return {
      wx: (sx - offsetX) / scale,
      wy: (sy - offsetY) / scale
    };
  }

  screenToGrid(sx, sy) {
    const { wx, wy } = this.screenToWorld(sx, sy);
    return {
      gx: Math.floor(wx / TILE),
      gy: Math.floor(wy / TILE)
    };
  }

  screenToPartyBox(sx, sy) {
    const r = this.partyBoxRect;
    const innerH = Math.max(1, r.h - 30);
    return {
      nx: Math.max(0.03, Math.min(0.97, (sx - r.x) / Math.max(1, r.w))),
      ny: Math.max(0.05, Math.min(0.95, (sy - (r.y + 20)) / innerH)),
      inside: sx >= r.x && sx <= r.x + r.w && sy >= r.y && sy <= r.y + r.h
    };
  }

  hitTestPartyBoxItem(sx, sy, items) {
    const r = this.partyBoxRect;
    if (!Array.isArray(items) || r.w <= 0) return -1;
    let bestIdx = -1;
    let bestDist2 = Infinity;
    for (const item of items) {
      if (!item || item.takenBy) continue;
      const ix = r.x + item.x * r.w;
      const iy = r.y + 20 + item.y * (r.h - 30);
      // Exact 128x104 card bounds + 10px click grace margin
      if (Math.abs(sx - ix) <= 74 && Math.abs(sy - iy) <= 62) {
        const d2 = (sx - ix) * (sx - ix) + (sy - iy) * (sy - iy);
        if (d2 < bestDist2) {
          bestDist2 = d2;
          bestIdx = item.idx;
        }
      }
    }
    return bestIdx;
  }

  // ==========================================================================
  // MAIN GAME RENDER
  // ==========================================================================

  renderGame(engine, localPlayerIds = []) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    const map = engine.map;
    const biome = BIOMES[map.biome] || BIOMES.greenhouse;
    this.computeViewport(map);

    // Outer letterbox backdrop
    ctx.fillStyle = '#0b1611';
    ctx.fillRect(0, 0, this.width, this.height);

    // Enter world coordinates
    ctx.save();
    ctx.translate(this.view.offsetX, this.view.offsetY);
    ctx.scale(this.view.scale, this.view.scale);

    // Clip to world bounds
    ctx.beginPath();
    ctx.rect(0, 0, this.view.worldW, this.view.worldH);
    ctx.clip();

    this.drawBiomeBackground(ctx, map, biome, engine.runTime, engine.windDir);

    if (engine.phase === 'place') {
      this.drawPlacementGridAndSafeZones(ctx, map);
    }

    this.drawBaseTerrain(ctx, map, biome);
    this.drawWaterwheel(ctx, map, engine.runTime);
    this.drawPlacedParts(ctx, map, engine.partRuntime, engine.runTime);
    this.drawStartAndGoal(ctx, map, engine.runTime);
    this.drawCoins(ctx, engine.activeCoins, engine.runTime);
    this.drawPendulum(ctx, engine.getPendulumHazard());
    this.drawProjectiles(ctx, engine.projectiles);
    this.drawFloorHazardForeground(ctx, map, engine.runTime);

    if (engine.phase === 'place') {
      this.drawPlacementCursors(ctx, engine, localPlayerIds);
    }

    if (engine.phase === 'countdown' || engine.phase === 'run' || engine.phase === 'score') {
      this.drawPlayers(ctx, engine.players, engine.runTime);
    }

    this.drawParticles(ctx, engine.particles);
    ctx.restore(); // exit world space

    // World frame border
    ctx.strokeStyle = 'rgba(205, 226, 145, 0.22)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(
      this.view.offsetX,
      this.view.offsetY,
      this.view.worldW * this.view.scale,
      this.view.worldH * this.view.scale
    );

    // Phase-specific screen-space overlays
    if (engine.phase === 'partybox') {
      this.drawPartyBoxOverlay(ctx, engine);
    } else if (engine.phase === 'countdown') {
      this.drawCountdownOverlay(ctx, engine);
    } else if (engine.phase === 'score' && engine.roundResult) {
      this.drawScoreboardOverlay(ctx, engine);
    }

    ctx.restore();
  }

  // ==========================================================================
  // EDITOR RENDER
  // ==========================================================================

  renderEditor(editorState) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    const map = editorState.map;
    const biome = BIOMES[map.biome] || BIOMES.greenhouse;
    this.computeViewport(map, 68, 86, 260);

    ctx.fillStyle = '#0b1611';
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.save();
    ctx.translate(this.view.offsetX, this.view.offsetY);
    ctx.scale(this.view.scale, this.view.scale);

    ctx.beginPath();
    ctx.rect(0, 0, this.view.worldW, this.view.worldH);
    ctx.clip();

    const t = performance.now() * 0.001;
    this.drawBiomeBackground(ctx, map, biome, t, map.gimmicks.frostWind ? 1 : 0);
    this.drawPlacementGridAndSafeZones(ctx, map, true);
    this.drawBaseTerrain(ctx, map, biome);
    this.drawWaterwheel(ctx, map, t);
    this.drawPlacedParts(ctx, map, new Map(), t);
    // Draw coin markers in editor
    for (const p of map.parts) {
      if (p.type === 'coin') {
        this.drawCoinGlyph(ctx, (p.gx + 0.5) * TILE, (p.gy + 0.5) * TILE, t);
      }
    }
    this.drawStartAndGoal(ctx, map, t);
    this.drawPendulum(ctx, this.previewPendulum(map, t));
    this.drawFloorHazardForeground(ctx, map, t);

    // Editor hover brush preview
    if (editorState.hoverGx >= 0 && editorState.hoverGx < map.cols && editorState.hoverGy >= 0 && editorState.hoverGy < map.rows) {
      this.drawEditorHoverPreview(ctx, editorState);
    }

    ctx.restore();

    ctx.strokeStyle = 'rgba(205, 226, 145, 0.32)';
    ctx.lineWidth = 2;
    ctx.strokeRect(
      this.view.offsetX,
      this.view.offsetY,
      this.view.worldW * this.view.scale,
      this.view.worldH * this.view.scale
    );

    ctx.restore();
  }

  previewPendulum(map, t) {
    const pd = map.gimmicks?.pendulum;
    if (!pd || !pd.enabled) return null;
    const px = (pd.gx + 0.5) * TILE;
    const py = (pd.gy + 0.5) * TILE;
    const L = pd.lengthTiles * TILE;
    const theta = Math.sin(t * pd.speed) * 0.86;
    return {
      pivotX: px,
      pivotY: py,
      ballX: px + Math.sin(theta) * L,
      ballY: py + Math.cos(theta) * L,
      r: TILE * 0.78
    };
  }

  drawEditorHoverPreview(ctx, st) {
    const { tool, selectedPart, hoverGx, hoverGy, rot, flipX, indestructible, map } = st;
    ctx.save();
    if (tool === 'terrain') {
      ctx.fillStyle = 'rgba(205, 226, 145, 0.35)';
      ctx.strokeStyle = '#cde291';
      ctx.lineWidth = 2;
      ctx.fillRect(hoverGx * TILE, hoverGy * TILE, TILE, TILE);
      ctx.strokeRect(hoverGx * TILE + 1, hoverGy * TILE + 1, TILE - 2, TILE - 2);
    } else if (tool === 'erase') {
      ctx.fillStyle = 'rgba(239, 68, 68, 0.28)';
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.fillRect(hoverGx * TILE, hoverGy * TILE, TILE, TILE);
      ctx.strokeRect(hoverGx * TILE + 1, hoverGy * TILE + 1, TILE - 2, TILE - 2);
    } else if (tool === 'start' || tool === 'goal') {
      ctx.fillStyle = tool === 'start' ? 'rgba(74, 222, 128, 0.3)' : 'rgba(251, 191, 36, 0.3)';
      ctx.strokeStyle = tool === 'start' ? '#4ade80' : '#fbbf24';
      ctx.lineWidth = 2;
      ctx.fillRect((hoverGx - 1) * TILE, (hoverGy - 1) * TILE, TILE * 3, TILE * 3);
      ctx.strokeRect(hoverGx * TILE, hoverGy * TILE, TILE, TILE);
    } else if (tool === 'waterwheel' || tool === 'pendulum') {
      ctx.strokeStyle = '#5eead4';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc((hoverGx + 0.5) * TILE, (hoverGy + 0.5) * TILE, TILE * 1.2, 0, Math.PI * 2);
      ctx.stroke();
    } else if (tool === 'part' && PARTS_BY_ID[selectedPart]) {
      const cells = getPartOccupiedCells(selectedPart, hoverGx, hoverGy, rot, flipX);
      const valid = cells.every((c) => c.gx >= 0 && c.gx < map.cols && c.gy >= 0 && c.gy < map.rows);
      ctx.globalAlpha = 0.72;
      this.drawSinglePart(ctx, {
        id: 'preview',
        type: selectedPart,
        gx: hoverGx,
        gy: hoverGy,
        rot,
        flipX,
        indestructible
      }, { ox: 0, oy: 0, crumbleState: 'solid', flyState: 'open' }, 0);
      ctx.globalAlpha = 1;
      for (const c of cells) {
        ctx.strokeStyle = valid ? '#4ade80' : '#ef4444';
        ctx.lineWidth = 2;
        ctx.strokeRect(c.gx * TILE + 1, c.gy * TILE + 1, TILE - 2, TILE - 2);
      }
    }
    ctx.restore();
  }

  // ==========================================================================
  // BIOME BACKGROUNDS & GIMMICKS
  // ==========================================================================

  drawBiomeBackground(ctx, map, biome, t, windDir) {
    const W = map.cols * TILE;
    const H = map.rows * TILE;
    const grad = ctx.createLinearGradient(0, 0, 0, H);
    grad.addColorStop(0, biome.skyTop);
    grad.addColorStop(1, biome.skyBottom);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    ctx.save();
    if (map.biome === 'greenhouse') {
      // Glasshouse arches & warm diagonal sunbeams
      ctx.strokeStyle = 'rgba(205, 226, 145, 0.08)';
      ctx.lineWidth = 3;
      for (let x = 120; x < W; x += 240) {
        ctx.beginPath();
        ctx.moveTo(x, H);
        ctx.lineTo(x, 110);
        ctx.arc(x + 120, 110, 120, Math.PI, 0);
        ctx.lineTo(x + 240, H);
        ctx.stroke();
      }
      ctx.fillStyle = 'rgba(254, 249, 195, 0.035)';
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        const bx = 180 + i * 340;
        ctx.moveTo(bx, 0);
        ctx.lineTo(bx + 130, 0);
        ctx.lineTo(bx - 120, H);
        ctx.lineTo(bx - 250, H);
        ctx.closePath();
        ctx.fill();
      }
    } else if (map.biome === 'rooftops') {
      // Distant city skyline silhouettes + lit windows
      const blds = [
        [40, 260, 130], [200, 340, 150], [390, 220, 120], [560, 380, 160],
        [760, 290, 140], [940, 350, 170], [1160, 240, 130], [1330, 320, 150]
      ];
      for (const [bx, bh, bw] of blds) {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.45)';
        ctx.fillRect(bx, H - bh, bw, bh);
        ctx.fillStyle = 'rgba(253, 224, 71, 0.16)';
        for (let wy = H - bh + 22; wy < H - 30; wy += 32) {
          for (let wx = bx + 16; wx < bx + bw - 20; wx += 28) {
            if (((wx + wy) % 3) !== 0) ctx.fillRect(wx, wy, 12, 16);
          }
        }
      }
    } else if (map.biome === 'watermill') {
      // Distant cascading waterfall ribbons
      ctx.fillStyle = 'rgba(94, 234, 212, 0.08)';
      const cx = W * 0.5;
      ctx.fillRect(cx - 110, 0, 220, H);
      ctx.strokeStyle = 'rgba(204, 251, 241, 0.14)';
      ctx.lineWidth = 2;
      for (let i = -4; i <= 4; i++) {
        const lx = cx + i * 22;
        const off = (t * 140 + i * 37) % 80;
        for (let y = -80 + off; y < H; y += 80) {
          ctx.beginPath();
          ctx.moveTo(lx, y);
          ctx.lineTo(lx, y + 42);
          ctx.stroke();
        }
      }
    } else if (map.biome === 'frost') {
      // Falling snowflakes & wind streaks
      ctx.fillStyle = 'rgba(224, 242, 254, 0.32)';
      for (let i = 0; i < 42; i++) {
        const sx = ((i * 173 + t * (40 + windDir * 190)) % W + W) % W;
        const sy = ((i * 97 + t * 55) % H);
        ctx.beginPath();
        ctx.arc(sx, sy, (i % 3) + 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (map.biome === 'furnace') {
      // Rising glowing embers
      ctx.fillStyle = 'rgba(251, 146, 60, 0.34)';
      for (let i = 0; i < 36; i++) {
        const ex = (i * 151 + Math.sin(t * 2 + i) * 24 + W) % W;
        const ey = H - ((i * 89 + t * 75) % H);
        ctx.beginPath();
        ctx.arc(ex, ey, (i % 2) + 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Active Frost-Wind indicator arrows across sky
    if (windDir !== 0) {
      ctx.strokeStyle = 'rgba(186, 230, 253, 0.28)';
      ctx.lineWidth = 3;
      for (let row = 0; row < 4; row++) {
        const wy = 110 + row * 165;
        const wx = (((t * 380 * windDir) % 360) + 360) % 360;
        for (let x = wx - 200; x < W; x += 360) {
          ctx.beginPath();
          ctx.moveTo(x, wy);
          ctx.lineTo(x + windDir * 72, wy);
          ctx.lineTo(x + windDir * 56, wy - 10);
          ctx.moveTo(x + windDir * 72, wy);
          ctx.lineTo(x + windDir * 56, wy + 10);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  drawPlacementGridAndSafeZones(ctx, map, isEditor = false) {
    const W = map.cols * TILE;
    const H = map.rows * TILE;
    ctx.save();
    ctx.strokeStyle = isEditor ? 'rgba(205, 226, 145, 0.14)' : 'rgba(205, 226, 145, 0.1)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 0; x <= W; x += TILE) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, H);
    }
    for (let y = 0; y <= H; y += TILE) {
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
    }
    ctx.stroke();

    // Protected Start & Goal zones
    const zones = [
      { gx: map.start.gx, gy: map.start.gy, color: 'rgba(74, 222, 128, 0.12)', stroke: 'rgba(74, 222, 128, 0.45)' },
      { gx: map.goal.gx, gy: map.goal.gy, color: 'rgba(251, 191, 36, 0.12)', stroke: 'rgba(251, 191, 36, 0.45)' }
    ];
    for (const z of zones) {
      const rx = (z.gx - SAFE_ZONE_RADIUS) * TILE;
      const ry = (z.gy - SAFE_ZONE_RADIUS) * TILE;
      const rw = (SAFE_ZONE_RADIUS * 2 + 1) * TILE;
      ctx.fillStyle = z.color;
      ctx.fillRect(rx, ry, rw, rw);
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = z.stroke;
      ctx.lineWidth = 1.5;
      ctx.strokeRect(rx + 1, ry + 1, rw - 2, rw - 2);
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  drawBaseTerrain(ctx, map, biome) {
    const set = new Set(map.terrain.map((t) => `${t.gx},${t.gy}`));
    for (const t of map.terrain) {
      const x = t.gx * TILE;
      const y = t.gy * TILE;
      const hasAbove = set.has(`${t.gx},${t.gy - 1}`);

      ctx.fillStyle = t.surface === 'ice' ? '#38bdf8' : biome.terrainFill;
      ctx.fillRect(x, y, TILE, TILE);

      // Subtle brick/soil texture dot
      ctx.fillStyle = 'rgba(0,0,0,0.16)';
      ctx.fillRect(x + 6, y + 14, 8, 5);
      ctx.fillRect(x + 22, y + 26, 10, 5);

      if (!hasAbove) {
        ctx.fillStyle = t.surface === 'ice' ? '#e0f2fe' : biome.terrainTop;
        ctx.fillRect(x, y, TILE, 8);
      }

      ctx.strokeStyle = biome.terrainStroke;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, TILE - 1, TILE - 1);
    }
  }

  drawWaterwheel(ctx, map, t) {
    const ww = map.gimmicks?.waterwheel;
    if (!ww || !ww.enabled) return;
    const cx = (ww.gx + 0.5) * TILE;
    const cy = (ww.gy + 0.5) * TILE;
    const R = ww.radiusTiles * TILE;

    ctx.save();
    // Outer wooden wheel rim & rotating spokes
    ctx.strokeStyle = '#784826';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(cx, cy, R, 0, Math.PI * 2);
    ctx.stroke();

    for (let k = 0; k < 4; k++) {
      const a = t * ww.speed + (k * Math.PI) / 2;
      const px = cx + Math.cos(a) * R;
      const py = cy + Math.sin(a) * R;

      ctx.strokeStyle = '#5c361b';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(px, py);
      ctx.stroke();

      // Horizontal rider paddle
      const pw = TILE * 2.4;
      const ph = 16;
      ctx.fillStyle = '#c68b59';
      this.roundRect(ctx, px - pw / 2, py - ph / 2, pw, ph, 5);
      ctx.fill();
      ctx.fillStyle = '#e7b98a';
      ctx.fillRect(px - pw / 2 + 5, py - ph / 2 + 2, pw - 10, 3);
      ctx.strokeStyle = '#3b2110';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Center hub
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.arc(cx, cy, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawPendulum(ctx, pend) {
    if (!pend) return;
    ctx.save();
    // Chain
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 5;
    ctx.setLineDash([8, 4]);
    ctx.beginPath();
    ctx.moveTo(pend.pivotX, pend.pivotY);
    ctx.lineTo(pend.ballX, pend.ballY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Pivot bracket
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.arc(pend.pivotX, pend.pivotY, 10, 0, Math.PI * 2);
    ctx.fill();

    // Spiked wrecking ball
    const r = pend.r;
    ctx.fillStyle = '#e2e8f0';
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(pend.ballX + Math.cos(a) * (r + 8), pend.ballY + Math.sin(a) * (r + 8));
      ctx.lineTo(pend.ballX + Math.cos(a - 0.22) * (r - 3), pend.ballY + Math.sin(a - 0.22) * (r - 3));
      ctx.lineTo(pend.ballX + Math.cos(a + 0.22) * (r - 3), pend.ballY + Math.sin(a + 0.22) * (r - 3));
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.arc(pend.ballX, pend.ballY, r - 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fb923c';
    ctx.beginPath();
    ctx.arc(pend.ballX - r * 0.25, pend.ballY - r * 0.25, r * 0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawFloorHazardForeground(ctx, map, t) {
    const W = map.cols * TILE;
    const H = map.rows * TILE;
    const hz = map.gimmicks?.floorHazard;
    if (hz === 'lava') {
      const yTop = H - TILE * 0.72;
      const grad = ctx.createLinearGradient(0, yTop, 0, H);
      grad.addColorStop(0, '#facc15');
      grad.addColorStop(0.35, '#f97316');
      grad.addColorStop(1, '#991b1b');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 24) {
        const wy = yTop + Math.sin(x * 0.04 + t * 4.2) * 4;
        ctx.lineTo(x, wy);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    } else if (hz === 'water') {
      const yTop = H - TILE * 0.5;
      ctx.fillStyle = 'rgba(20, 184, 166, 0.42)';
      ctx.beginPath();
      ctx.moveTo(0, H);
      for (let x = 0; x <= W; x += 24) {
        ctx.lineTo(x, yTop + Math.sin(x * 0.05 + t * 3.5) * 4);
      }
      ctx.lineTo(W, H);
      ctx.closePath();
      ctx.fill();
    }
  }

  drawStartAndGoal(ctx, map, t) {
    // START wooden sign
    const sx = (map.start.gx + 0.5) * TILE;
    const sy = (map.start.gy + 1) * TILE;
    ctx.save();
    ctx.fillStyle = '#5c3a21';
    ctx.fillRect(sx - 3, sy - 42, 6, 42);
    ctx.fillStyle = '#22543d';
    this.roundRect(ctx, sx - 28, sy - 54, 56, 22, 5);
    ctx.fill();
    ctx.strokeStyle = '#cde291';
    ctx.lineWidth = 1.8;
    ctx.stroke();
    ctx.fillStyle = '#eef3df';
    ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('START', sx, sy - 39);

    // GOAL waving flagpole
    const gx = (map.goal.gx + 0.5) * TILE;
    const gy = (map.goal.gy + 1) * TILE;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(gx - 3, gy - 72, 5, 72);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(gx - 0.5, gy - 74, 6, 0, Math.PI * 2);
    ctx.fill();

    // Waving banner
    const wave = Math.sin(t * 5) * 4;
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.moveTo(gx + 2, gy - 70);
    ctx.quadraticCurveTo(gx + 22, gy - 74 + wave, gx + 42, gy - 62 - wave * 0.6);
    ctx.lineTo(gx + 2, gy - 46);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.font = '800 10px "Plus Jakarta Sans", sans-serif';
    ctx.fillText('ZIEL', gx + 19, gy - 56);
    ctx.restore();
  }

  // ==========================================================================
  // ALL 20 PARTS & TRAPS
  // ==========================================================================

  drawPlacedParts(ctx, map, partRuntime, t) {
    for (const part of map.parts) {
      if (part.type === 'coin') continue; // Drawn by drawCoins during run
      const rt = partRuntime.get(part.id) || { ox: 0, oy: 0, crumbleState: 'solid', flyState: 'open' };
      this.drawSinglePart(ctx, part, rt, t);
    }
  }

  drawSinglePart(ctx, part, rt, t) {
    const def = PARTS_BY_ID[part.type];
    if (!def) return;
    const ox = rt.ox || 0;
    const oy = rt.oy || 0;

    ctx.save();

    if (part.type === 'crumble_2') {
      if (rt.crumbleState === 'broken') {
        // Faint dashed outline where it will reform
        const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
        ctx.strokeStyle = 'rgba(198, 139, 89, 0.3)';
        ctx.setLineDash([4, 4]);
        for (const c of cells) {
          ctx.strokeRect(c.gx * TILE + ox + 3, c.gy * TILE + oy + 3, TILE - 6, TILE - 6);
        }
        ctx.restore();
        return;
      }
      const jitter = rt.crumbleState === 'shaking' ? Math.sin(t * 55) * 3 : 0;
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      for (const c of cells) {
        const x = c.gx * TILE + ox + jitter;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = '#78553a';
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, TILE - 2, 5);
        ctx.fill();
        ctx.strokeStyle = '#3b2313';
        ctx.lineWidth = 2;
        ctx.stroke();
        // Crack lines
        ctx.beginPath();
        ctx.moveTo(x + 8, y + 6);
        ctx.lineTo(x + 18, y + 19);
        ctx.lineTo(x + 13, y + 32);
        ctx.moveTo(x + 18, y + 19);
        ctx.lineTo(x + 31, y + 24);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (['wood_2', 'wood_4', 'l_block', 'stairs'].includes(part.type)) {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      for (const c of cells) {
        const x = c.gx * TILE + ox;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = def.color;
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, TILE - 2, 4);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.14)';
        ctx.fillRect(x + 4, y + 4, TILE - 8, 4);
        ctx.strokeStyle = '#472a14';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1.5, y + 1.5, TILE - 3, TILE - 3);
        this.drawIndestructibleRivets(ctx, x, y, part.indestructible);
      }
      ctx.restore();
      return;
    }

    if (part.type === 'oneway_3') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      for (const c of cells) {
        const x = c.gx * TILE + ox;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = '#65a30d';
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, 13, 5);
        ctx.fill();
        ctx.fillStyle = '#bef264';
        ctx.fillRect(x + 5, y + 3, TILE - 10, 3);
        ctx.strokeStyle = '#1a2e05';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (part.type === 'ice_3') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      for (const c of cells) {
        const x = c.gx * TILE + ox;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = '#7dd3fc';
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, TILE - 2, 5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.beginPath();
        ctx.moveTo(x + 6, y + 5);
        ctx.lineTo(x + 22, y + 5);
        ctx.lineTo(x + 10, y + 22);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#0284c7';
        ctx.lineWidth = 2;
        ctx.stroke();
        this.drawIndestructibleRivets(ctx, x, y, part.indestructible);
      }
      ctx.restore();
      return;
    }

    if (part.type === 'honey_2') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      for (const c of cells) {
        const x = c.gx * TILE + ox;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = '#d97706';
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, TILE - 2, 6);
        ctx.fill();
        // Sticky golden honey drips on all edges
        ctx.fillStyle = '#fbbf24';
        this.roundRect(ctx, x + 3, y + 3, TILE - 6, 10, 5);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x + 11, y + 14, 4, 0, Math.PI * 2);
        ctx.arc(x + 27, y + 16, 5, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#78350f';
        ctx.lineWidth = 2;
        ctx.strokeRect(x + 1.5, y + 1.5, TILE - 3, TILE - 3);
      }
      ctx.restore();
      return;
    }

    if (part.type === 'spring') {
      const cx = (part.gx + 0.5) * TILE + ox;
      const cy = (part.gy + 0.5) * TILE + oy;
      ctx.translate(cx, cy);
      ctx.rotate((part.rot * Math.PI) / 2);
      // Stem
      ctx.fillStyle = '#fef3c7';
      ctx.fillRect(-7, 2, 14, 14);
      // Pink spotted mushroom cap
      ctx.fillStyle = '#ec4899';
      ctx.beginPath();
      ctx.arc(0, 3, 17, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#fce7f3';
      ctx.beginPath();
      ctx.arc(-7, -4, 3, 0, Math.PI * 2);
      ctx.arc(6, -5, 3.5, 0, Math.PI * 2);
      ctx.arc(0, -10, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    if (part.type === 'conveyor_3') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      const dir = part.flipX ? -1 : 1;
      for (const c of cells) {
        const x = c.gx * TILE + ox;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = '#334155';
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, TILE - 2, 6);
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.stroke();
        // Moving chevrons
        const shift = (((t * 50 * dir) % 20) + 20) % 20;
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        const cx = x + 10 + shift * 0.8;
        ctx.moveTo(cx - dir * 5, y + 12);
        ctx.lineTo(cx + dir * 4, y + 20);
        ctx.lineTo(cx - dir * 5, y + 28);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (part.type === 'mover_3') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      // Faint travel guide line behind mover
      const vertical = (part.rot % 2) === 1;
      const baseCx = (part.gx + 0.5) * TILE;
      const baseCy = (part.gy + 0.5) * TILE;
      ctx.strokeStyle = 'rgba(45, 212, 191, 0.25)';
      ctx.setLineDash([5, 5]);
      ctx.lineWidth = 2;
      ctx.beginPath();
      if (vertical) {
        ctx.moveTo(baseCx, baseCy - TILE * 2);
        ctx.lineTo(baseCx, baseCy + TILE * 2);
      } else {
        ctx.moveTo(baseCx - TILE * 2, baseCy);
        ctx.lineTo(baseCx + TILE * 2, baseCy);
      }
      ctx.stroke();
      ctx.setLineDash([]);

      for (const c of cells) {
        const x = c.gx * TILE + ox;
        const y = c.gy * TILE + oy;
        ctx.fillStyle = '#0f766e';
        this.roundRect(ctx, x + 1, y + 1, TILE - 2, TILE - 2, 6);
        ctx.fill();
        ctx.fillStyle = '#5eead4';
        ctx.fillRect(x + 6, y + 6, TILE - 12, 5);
        ctx.strokeStyle = '#134e4a';
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (part.type === 'spikes_2') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      for (const c of cells) {
        const cx = (c.gx + 0.5) * TILE + ox;
        const cy = (c.gy + 0.5) * TILE + oy;
        ctx.save();
        ctx.translate(cx, cy);
        ctx.rotate((part.rot * Math.PI) / 2);
        ctx.fillStyle = '#166534';
        ctx.fillRect(-TILE / 2 + 2, TILE / 2 - 10, TILE - 4, 8);
        ctx.fillStyle = '#f43f5e';
        for (let k = -1; k <= 1; k++) {
          ctx.beginPath();
          ctx.moveTo(k * 11 - 6, TILE / 2 - 9);
          ctx.lineTo(k * 11, -TILE / 2 + 5);
          ctx.lineTo(k * 11 + 6, TILE / 2 - 9);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
      ctx.restore();
      return;
    }

    if (part.type === 'saw') {
      const sx = (part.gx + 0.5) * TILE + ox;
      const sy = (part.gy + 0.5) * TILE + oy;
      this.drawSawBlade(ctx, sx, sy, TILE * 0.64, t * 7);
      ctx.restore();
      return;
    }

    if (part.type === 'rail_saw') {
      const cells = getPartOccupiedCells(def, part.gx, part.gy, part.rot, part.flipX);
      const c0 = cells[0];
      const cLast = cells[cells.length - 1];
      const x1 = (c0.gx + 0.5) * TILE + ox;
      const y1 = (c0.gy + 0.5) * TILE + oy;
      const x2 = (cLast.gx + 0.5) * TILE + ox;
      const y2 = (cLast.gy + 0.5) * TILE + oy;
      ctx.strokeStyle = '#475569';
      ctx.lineWidth = 7;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      const prog = 0.5 + 0.5 * Math.sin(t * 2.5 * (part.flipX ? -1 : 1));
      const bx = x1 + (x2 - x1) * prog;
      const by = y1 + (y2 - y1) * prog;
      this.drawSawBlade(ctx, bx, by, TILE * 0.6, t * 8);
      ctx.restore();
      return;
    }

    if (part.type === 'peashooter') {
      const x = part.gx * TILE + ox;
      const y = part.gy * TILE + oy;
      ctx.fillStyle = '#365314';
      this.roundRect(ctx, x + 2, y + 2, TILE - 4, TILE - 4, 7);
      ctx.fill();
      ctx.strokeStyle = '#a3e635';
      ctx.lineWidth = 2;
      ctx.stroke();
      const [ux, uy] = getFacingVector(part.rot, false);
      const cx = x + TILE / 2;
      const cy = y + TILE / 2;
      ctx.fillStyle = '#84cc16';
      ctx.beginPath();
      ctx.arc(cx, cy, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ecfccb';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(cx + ux * 18, cy + uy * 18);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (part.type === 'rotator') {
      const hx = (part.gx + 0.5) * TILE + ox;
      const hy = (part.gy + 0.5) * TILE + oy;
      ctx.fillStyle = '#431407';
      this.roundRect(ctx, part.gx * TILE + ox + 2, part.gy * TILE + oy + 2, TILE - 4, TILE - 4, 6);
      ctx.fill();
      ctx.strokeStyle = '#f97316';
      ctx.lineWidth = 2;
      ctx.stroke();

      const angle = t * 2.15 * (part.flipX ? -1 : 1);
      for (let step = 1; step <= 4; step++) {
        const dist = step * TILE * 0.74;
        const fx = hx + Math.cos(angle) * dist;
        const fy = hy + Math.sin(angle) * dist;
        ctx.fillStyle = step % 2 === 0 ? '#fb923c' : '#facc15';
        ctx.beginPath();
        ctx.arc(fx, fy, 10, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    if (part.type === 'blackhole') {
      const bx = (part.gx + 0.5) * TILE + ox;
      const by = (part.gy + 0.5) * TILE + oy;
      const g = ctx.createRadialGradient(bx, by, 4, bx, by, TILE * 1.4);
      g.addColorStop(0, '#090314');
      g.addColorStop(0.38, '#7e22ce');
      g.addColorStop(1, 'rgba(168, 85, 247, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(bx, by, TILE * 1.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = 'rgba(216, 180, 254, 0.55)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, by, 17 + Math.sin(t * 5) * 2, t * 3, t * 3 + Math.PI * 1.3);
      ctx.stroke();

      ctx.fillStyle = '#05010a';
      ctx.beginPath();
      ctx.arc(bx, by, 13, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      return;
    }

    if (part.type === 'flytrap') {
      const cx = (part.gx + 0.5) * TILE + ox;
      const cy = (part.gy + 0.5) * TILE + oy;
      ctx.translate(cx, cy);
      ctx.rotate((part.rot * Math.PI) / 2);
      const state = rt.flyState || 'open';
      const jawSpread = state === 'closed' ? 0.08 : (state === 'windup' ? 1.05 : 0.75);
      // Stem
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(0, 18);
      ctx.lineTo(0, 4);
      ctx.stroke();

      // Left & right toothed jaws
      for (const side of [-1, 1]) {
        ctx.save();
        ctx.rotate(side * jawSpread);
        ctx.fillStyle = '#22c55e';
        ctx.beginPath();
        ctx.ellipse(0, -10, 8, 14, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e11d48';
        ctx.beginPath();
        ctx.ellipse(0, -10, 4, 9, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
      return;
    }

    if (part.type === 'coin') {
      this.drawCoinGlyph(ctx, (part.gx + 0.5) * TILE + ox, (part.gy + 0.5) * TILE + oy, t);
      ctx.restore();
      return;
    }

    if (part.type === 'bomb') {
      const bx = (part.gx + 0.5) * TILE;
      const by = (part.gy + 0.5) * TILE;
      ctx.fillStyle = 'rgba(239, 68, 68, 0.16)';
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(bx, by, BOMB_BLAST_TILES * TILE, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#1e293b';
      ctx.beginPath();
      ctx.arc(bx, by, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#facc15';
      ctx.beginPath();
      ctx.arc(bx + 8, by - 12, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  drawIndestructibleRivets(ctx, x, y, indestructible) {
    if (!indestructible) return;
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x + 4, y + 4, 4, 4);
    ctx.fillRect(x + TILE - 8, y + 4, 4, 4);
    ctx.fillRect(x + 4, y + TILE - 8, 4, 4);
    ctx.fillRect(x + TILE - 8, y + TILE - 8, 4, 4);
  }

  drawSawBlade(ctx, cx, cy, r, angle) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(angle);
    ctx.fillStyle = '#e2e8f0';
    const teeth = 10;
    ctx.beginPath();
    for (let i = 0; i < teeth * 2; i++) {
      const rad = i % 2 === 0 ? r : r * 0.74;
      const a = (i * Math.PI) / teeth;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.28, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawCoins(ctx, coins, t) {
    for (const c of coins) {
      if (c.taken) continue;
      this.drawCoinGlyph(ctx, c.x, c.y + Math.sin(t * 4) * 3, t);
    }
  }

  drawCoinGlyph(ctx, cx, cy, t) {
    ctx.save();
    const scaleX = 0.65 + 0.35 * Math.abs(Math.cos(t * 3.2));
    ctx.translate(cx, cy);
    ctx.scale(scaleX, 1);
    ctx.fillStyle = '#facc15';
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#a16207';
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.fillStyle = '#fef9c3';
    ctx.beginPath();
    ctx.arc(0, 0, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  drawProjectiles(ctx, projectiles) {
    for (const pr of projectiles) {
      ctx.fillStyle = '#a3e635';
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#1a2e05';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  // ==========================================================================
  // PLACEMENT CURSORS
  // ==========================================================================

  drawPlacementCursors(ctx, engine, localPlayerIds) {
    for (const p of engine.players) {
      if (p.placed || !p.pickedPart) continue;
      const valid = engine.canPlacePart(p.pickedPart, p.placeGx, p.placeGy, p.placeRot, p.placeFlipX);
      const isLocal = localPlayerIds.includes(p.id);

      ctx.save();
      // When holding a Bomb, highlight all destructible obstacles inside blast radius!
      if (p.pickedPart === 'bomb') {
        const r2 = BOMB_BLAST_TILES * BOMB_BLAST_TILES;
        for (const existing of engine.map.parts) {
          if (existing.indestructible) continue;
          const eCells = getPartOccupiedCells(existing.type, existing.gx, existing.gy, existing.rot, existing.flipX);
          const willBlow = eCells.some((ec) => {
            const dx = ec.gx - p.placeGx;
            const dy = ec.gy - p.placeGy;
            return dx * dx + dy * dy <= r2;
          });
          if (willBlow) {
            ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
            ctx.strokeStyle = '#fca5a5';
            ctx.lineWidth = 2.5;
            for (const ec of eCells) {
              ctx.fillRect(ec.gx * TILE + 1, ec.gy * TILE + 1, TILE - 2, TILE - 2);
              ctx.strokeRect(ec.gx * TILE + 1, ec.gy * TILE + 1, TILE - 2, TILE - 2);
            }
          }
        }
      }

      ctx.globalAlpha = isLocal ? 0.85 : 0.45;
      this.drawSinglePart(ctx, {
        id: 'ghost_' + p.id,
        type: p.pickedPart,
        gx: p.placeGx,
        gy: p.placeGy,
        rot: p.placeRot,
        flipX: p.placeFlipX,
        indestructible: false
      }, { ox: 0, oy: 0, crumbleState: 'solid', flyState: 'open' }, performance.now() * 0.001);
      ctx.globalAlpha = 1;

      const cells = getPartOccupiedCells(p.pickedPart, p.placeGx, p.placeGy, p.placeRot, p.placeFlipX);
      for (const c of cells) {
        ctx.strokeStyle = valid ? p.color : '#ef4444';
        ctx.lineWidth = isLocal ? 3 : 2;
        ctx.strokeRect(c.gx * TILE + 1, c.gy * TILE + 1, TILE - 2, TILE - 2);
      }

      // Player badge above cursor
      const tx = (p.placeGx + 0.5) * TILE;
      const ty = p.placeGy * TILE - 10;
      ctx.fillStyle = p.color;
      ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.name, tx, ty);
      ctx.restore();
    }
  }

  // ==========================================================================
  // 6 PLAYABLE CHARACTERS
  // ==========================================================================

  drawPlayers(ctx, players, t) {
    for (const p of players) {
      if (!p.alive && p.deathTimer <= 0 && !p.postMortem) continue;
      this.drawCharacter(ctx, p, t);
    }
  }

  drawCharacter(ctx, p, t) {
    const charDef = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[0];
    const cx = p.x + PLAYER_W / 2;
    const cy = p.y + PLAYER_H / 2;

    ctx.save();
    ctx.translate(cx, cy);

    if (!p.alive) {
      ctx.rotate(t * 9);
      ctx.globalAlpha = 0.82;
    } else if (p.dance) {
      ctx.translate(0, -Math.abs(Math.sin(t * 11)) * 7);
    }

    const dir = p.facing >= 0 ? 1 : -1;
    ctx.scale(dir, 1);

    // Subtle squash & stretch
    const stretchY = !p.onGround ? clampRatio(1 + Math.abs(p.vy) * 0.00022, 0.9, 1.15) : 1;
    const stretchX = 1 / stretchY;
    ctx.scale(stretchX, stretchY);

    // Running feet
    const stride = p.onGround && Math.abs(p.vx) > 20 ? Math.sin(t * 18) * 5 : 0;
    ctx.fillStyle = charDef.accentColor;
    ctx.beginPath();
    ctx.arc(-5 + stride, PLAYER_H / 2 - 3, 4, 0, Math.PI * 2);
    ctx.arc(5 - stride, PLAYER_H / 2 - 3, 4, 0, Math.PI * 2);
    ctx.fill();

    // Character body
    ctx.fillStyle = charDef.bodyColor;
    this.roundRect(ctx, -11, -12, 22, 24, 9);
    ctx.fill();
    ctx.strokeStyle = p.color;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    // Character-specific silhouette details!
    if (charDef.id === 'chicken') {
      // Red comb + orange beak + straw hat brim
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(-2, -15, 4, 0, Math.PI * 2);
      ctx.arc(3, -14, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.moveTo(11, -3);
      ctx.lineTo(18, 0);
      ctx.lineTo(11, 3);
      ctx.closePath();
      ctx.fill();
    } else if (charDef.id === 'horse') {
      // Pointed ears, snout & emerald bandana
      ctx.fillStyle = '#5c3a21';
      ctx.fillRect(-11, -13, 6, 14);
      ctx.fillStyle = '#6ee7b7';
      ctx.fillRect(-10, 4, 20, 4);
      ctx.fillStyle = '#dfc19d';
      this.roundRect(ctx, 7, -4, 8, 8, 3);
      ctx.fill();
    } else if (charDef.id === 'raccoon') {
      // Dark bandit mask & striped tail
      ctx.fillStyle = '#1e293b';
      this.roundRect(ctx, -8, -8, 18, 7, 3);
      ctx.fill();
      ctx.fillStyle = '#64748b';
      ctx.beginPath();
      ctx.ellipse(-14, 5, 6, 4, -0.4, 0, Math.PI * 2);
      ctx.fill();
    } else if (charDef.id === 'frog') {
      // Twin top eyes + golden crown leaf
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(-4, -14, 5, 0, Math.PI * 2);
      ctx.arc(5, -14, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (charDef.id === 'cactus') {
      // Pink flower on head + terracotta pot belt
      ctx.fillStyle = '#b45309';
      ctx.fillRect(-10, 5, 20, 7);
      ctx.fillStyle = '#f472b6';
      ctx.beginPath();
      ctx.arc(0, -15, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (charDef.id === 'sprout') {
      // Twin sprout leaves on top
      ctx.fillStyle = '#65a30d';
      ctx.beginPath();
      ctx.ellipse(-5, -16, 6, 3, -0.5, 0, Math.PI * 2);
      ctx.ellipse(5, -16, 6, 3, 0.5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Eye
    ctx.fillStyle = charDef.id === 'raccoon' ? '#f8fafc' : '#0f172a';
    if (!p.alive) {
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(2, -7); ctx.lineTo(7, -2);
      ctx.moveTo(7, -7); ctx.lineTo(2, -2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(5, charDef.id === 'frog' ? -14 : -5, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();

    // Floating name tag + held coin indicator (unflipped!)
    ctx.save();
    ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    const label = p.coinsHeld > 0 ? `${p.name} ●` : p.name;
    const tw = ctx.measureText(label).width + 10;
    ctx.fillStyle = 'rgba(13, 27, 20, 0.78)';
    this.roundRect(ctx, cx - tw / 2, p.y - 21, tw, 15, 6);
    ctx.fill();
    ctx.fillStyle = p.color;
    ctx.fillText(label, cx, p.y - 10);
    ctx.restore();
  }

  drawParticles(ctx, particles) {
    for (const pt of particles) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  // ==========================================================================
  // OVERLAYS: PARTY BOX, COUNTDOWN & UCH ANIMATED SCORE BARS
  // ==========================================================================

  drawPartyBoxOverlay(ctx, engine) {
    ctx.save();
    ctx.fillStyle = 'rgba(8, 18, 13, 0.62)';
    ctx.fillRect(0, 0, this.width, this.height);

    const bw = Math.min(820, this.width - 40);
    const bh = Math.min(430, this.height - 120);
    const bx = Math.floor((this.width - bw) / 2);
    const by = Math.floor((this.height - bh) / 2) + 12;
    this.partyBoxRect = { x: bx, y: by, w: bw, h: bh };

    // Wooden crate panel
    ctx.fillStyle = '#1b3528';
    this.roundRect(ctx, bx, by, bw, bh, 16);
    ctx.fill();
    ctx.strokeStyle = '#cde291';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Header
    ctx.fillStyle = '#eaf3ec';
    ctx.font = '800 22px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`PARTY-BOX · RUNDE ${engine.round}`, bx + bw / 2, by - 16);

    ctx.fillStyle = '#9eb9a8';
    ctx.font = '600 13px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(
      `Schnappt euch gleichzeitig ein Bauteil! (${Math.ceil(engine.phaseTimer)}s)`,
      bx + bw / 2,
      by + 28
    );

    // Items inside Party Box
    for (const item of engine.partyBoxItems) {
      const ix = bx + item.x * bw;
      const iy = by + 20 + item.y * (bh - 30);
      const def = PARTS_BY_ID[item.type];
      const takenOwner = item.takenBy ? engine.players.find((p) => p.id === item.takenBy) : null;

      ctx.save();
      ctx.fillStyle = item.takenBy ? 'rgba(16, 33, 25, 0.45)' : '#12261c';
      this.roundRect(ctx, ix - 64, iy - 52, 128, 104, 12);
      ctx.fill();
      ctx.strokeStyle = takenOwner ? takenOwner.color : 'rgba(205, 226, 145, 0.28)';
      ctx.lineWidth = takenOwner ? 2.5 : 1.4;
      ctx.stroke();

      if (!item.takenBy && def) {
        // Mini preview centered at (ix, iy - 10)
        ctx.save();
        ctx.translate(ix - TILE * 0.35, iy - 26);
        ctx.scale(0.7, 0.7);
        this.drawSinglePart(ctx, {
          id: 'box_' + item.idx,
          type: item.type,
          gx: 0,
          gy: 0,
          rot: 0,
          flipX: false,
          indestructible: false
        }, { ox: 0, oy: 0, crumbleState: 'solid', flyState: 'open' }, performance.now() * 0.001);
        ctx.restore();

        ctx.fillStyle = '#eaf3ec';
        ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(def.name, ix, iy + 36);
      } else if (takenOwner) {
        ctx.fillStyle = takenOwner.color;
        ctx.font = '700 12px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`✓ ${takenOwner.name}`, ix, iy + 4);
      }
      ctx.restore();
    }

    // Live Player Cursors!
    for (const p of engine.players) {
      if (p.pickedPart) continue;
      const px = bx + p.boxCursorX * bw;
      const py = by + 20 + p.boxCursorY * (bh - 30);

      ctx.save();
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(px, py, 11, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#0b1611';
      ctx.lineWidth = 2.5;
      ctx.stroke();

      ctx.font = '800 11px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.name, px, py - 16);
      ctx.restore();
    }

    ctx.restore();
  }

  drawCountdownOverlay(ctx, engine) {
    const label = engine.phaseTimer > 0.55 ? Math.ceil(engine.phaseTimer * 1.8).toString() : 'LOS!';
    ctx.save();
    ctx.fillStyle = 'rgba(12, 26, 19, 0.52)';
    this.roundRect(ctx, this.width / 2 - 110, this.height / 2 - 54, 220, 108, 16);
    ctx.fill();
    ctx.strokeStyle = '#cde291';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#cde291';
    ctx.font = '800 52px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, this.width / 2, this.height / 2);
    ctx.restore();
  }

  drawScoreboardOverlay(ctx, engine) {
    const res = engine.roundResult;
    if (!res) return;

    ctx.save();
    ctx.fillStyle = 'rgba(8, 18, 13, 0.78)';
    ctx.fillRect(0, 0, this.width, this.height);

    const pw = Math.min(780, this.width - 36);
    const rowH = 54;
    const ph = 148 + engine.players.length * rowH;
    const px = Math.floor((this.width - pw) / 2);
    const py = Math.floor((this.height - ph) / 2);

    ctx.fillStyle = '#172e23';
    this.roundRect(ctx, px, py, pw, ph, 16);
    ctx.fill();
    ctx.strokeStyle = res.tooEasy ? '#fbbf24' : '#cde291';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Banner title
    ctx.fillStyle = res.tooEasy ? '#fbbf24' : '#eaf3ec';
    ctx.font = '800 26px "Plus Jakarta Sans", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(res.banner, px + pw / 2, py + 40);

    ctx.fillStyle = '#9eb9a8';
    ctx.font = '600 13.5px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(res.bannerSub, px + pw / 2, py + 64);

    // Animated reveal progress (0 -> 1 over first 1.6s of score phase)
    const elapsed = Math.max(0, 5.4 - engine.phaseTimer);
    const anim = Math.min(1, elapsed / 1.4);

    const barLeft = px + 170;
    const barRight = px + pw - 74;
    const barW = Math.max(120, barRight - barLeft);
    const targetPts = Math.max(engine.winScore, ...engine.players.map((p) => p.score));

    // Finish line marker
    const winX = barLeft + (engine.winScore / targetPts) * barW;
    ctx.strokeStyle = 'rgba(205, 226, 145, 0.45)';
    ctx.setLineDash([5, 4]);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(winX, py + 84);
    ctx.lineTo(winX, py + ph - 26);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = '#cde291';
    ctx.font = '700 11px "Plus Jakarta Sans", sans-serif';
    ctx.fillText(`ZIEL (${engine.winScore})`, winX, py + 80);

    engine.players.forEach((p, idx) => {
      const ry = py + 98 + idx * rowH;
      const info = res.breakdown[p.id] || { scoreBefore: p.score, gained: 0, awards: [] };

      // Player name
      ctx.fillStyle = p.color;
      ctx.font = '700 14px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(p.name, px + 24, ry + 22);

      // Track background
      ctx.fillStyle = '#0f2018';
      this.roundRect(ctx, barLeft, ry + 6, barW, 24, 8);
      ctx.fill();

      // Previous points bar
      const baseW = (info.scoreBefore / targetPts) * barW;
      if (baseW > 0) {
        ctx.fillStyle = p.color;
        this.roundRect(ctx, barLeft, ry + 6, baseW, 24, 8);
        ctx.fill();
      }

      // Newly awarded UCH segments!
      let cursorW = baseW;
      for (const aw of info.awards) {
        const segW = (aw.pts / targetPts) * barW * anim;
        if (segW > 0.5) {
          ctx.fillStyle = aw.color;
          ctx.fillRect(barLeft + cursorW, ry + 6, segW, 24);
          if (segW > 34) {
            ctx.fillStyle = '#0b1611';
            ctx.font = '800 10.5px "Plus Jakarta Sans", sans-serif';
            ctx.textAlign = 'center';
            ctx.fillText(`${aw.label} +${aw.pts}`, barLeft + cursorW + segW / 2, ry + 22);
          }
          cursorW += segW;
        }
      }

      // Total score number on right
      ctx.fillStyle = '#eaf3ec';
      ctx.font = '800 15px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${p.score}`, px + pw - 24, ry + 23);
    });

    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }
}

function clampRatio(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}
