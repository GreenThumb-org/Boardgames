const CELL = 36;
const ISLAND_W = 216;
const ISLAND_H = 40;

const SPELL_PALETTE = {
  ivy: { core: '#dcfce7', glow: '#22c55e', trail: '#86efac' },
  shelf: { core: '#e0f2fe', glow: '#38bdf8', trail: '#7dd3fc' },
  undo: { core: '#fef9c3', glow: '#facc15', trail: '#fde047' },
  cleanse: { core: '#ffffff', glow: '#fde047', trail: '#fef08a' },
  mist: { core: '#f3e8ff', glow: '#a855f7', trail: '#c084fc' },
  wind: { core: '#ecfeff', glow: '#22d3ee', trail: '#a5f3fc' },
  giant: { core: '#ffedd5', glow: '#f97316', trail: '#fdba74' },
  petrify: { core: '#e2e8f0', glow: '#64748b', trail: '#94a3b8' },
  ice: { core: '#e0f2fe', glow: '#38bdf8', trail: '#bae6fd' },
  rotate: { core: '#fce7f3', glow: '#ec4899', trail: '#f472b6' },
  defaultLight: { core: '#fef9c3', glow: '#fde047', trail: '#fef08a' },
  defaultDark: { core: '#f3e8ff', glow: '#9333ea', trail: '#c084fc' },
};

const MODIFIER_LABELS = {
  petrify: 'STEIN',
  ice: 'EIS',
  giant: 'RIESIG',
  ivy: 'EFEU',
  support: 'STÜTZE',
  shelf: 'STÜTZE',
  mist: 'NEBEL',
  wind: 'WIND',
};

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w * 0.5, h * 0.5);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function resolveCells(cells, cellSize) {
  if (!Array.isArray(cells) || cells.length === 0) return [];
  let maxAbs = 0;
  const raw = [];
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    const cx = Array.isArray(c) ? c[0] : (c?.x ?? 0);
    const cy = Array.isArray(c) ? c[1] : (c?.y ?? 0);
    if (Math.abs(cx) > maxAbs) maxAbs = Math.abs(cx);
    if (Math.abs(cy) > maxAbs) maxAbs = Math.abs(cy);
    raw.push({ cx, cy });
  }
  // Grid offsets are small (typically <= 4); pixel offsets are multiples of half-CELL.
  const inPixels = maxAbs > 5;
  return raw.map(({ cx, cy }) => ({
    x: inPixels ? cx : cx * cellSize,
    y: inPixels ? cy : cy * cellSize,
  }));
}

/**
 * Fairy-tale 2D Canvas renderer for Tricky Towers.
 */
export class TrickyRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 960;
    this.height = 640;
    this.dpr = 1;
    this.time = 0;

    this.cameras = new Map();
    this.towerViewports = [];
    this.bolts = [];
    this.particles = [];

    this.stars = Array.from({ length: 78 }, (_, i) => ({
      nx: ((i * 73 + 19) % 1000) / 1000,
      ny: ((i * 137 + 41) % 720) / 1000,
      r: 0.8 + ((i * 29) % 10) * 0.16,
      phase: (i * 1.7) % (Math.PI * 2),
      speed: 1.2 + ((i * 17) % 10) * 0.22,
      glint: i % 9 === 0,
    }));

    this.clouds = Array.from({ length: 7 }, (_, i) => ({
      nx: (i / 7) + 0.05,
      ny: 0.14 + (i % 4) * 0.12,
      scale: 0.7 + (i % 3) * 0.35,
      speed: 0.0055 + (i % 3) * 0.0025,
      alpha: 0.06 + (i % 3) * 0.025,
    }));

    this.resize();
  }

  /** Resizes the backing canvas to match CSS layout size and DPR. */
  resize() {
    if (!this.canvas) return;
    const parent = this.canvas.parentElement;
    const rect = this.canvas.getBoundingClientRect();
    const winW = typeof window !== 'undefined' ? window.innerWidth : 960;
    const winH = typeof window !== 'undefined' ? window.innerHeight : 640;
    const w = Math.max(320, rect.width || parent?.clientWidth || winW || 960);
    const h = Math.max(240, rect.height || parent?.clientHeight || winH || 640);
    const dpr = Math.min((typeof window !== 'undefined' ? window.devicePixelRatio : 1) || 1, 2);

    this.width = w;
    this.height = h;
    this.dpr = dpr;

    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  /**
   * Spawns a glowing magical bolt arcing from tower `fromIdx` to `toIdx`.
   */
  spawnSpellBolt(fromIdx, toIdx, spellId = 'defaultLight') {
    const palette = SPELL_PALETTE[spellId] ||
      (['mist', 'wind', 'giant', 'petrify', 'ice', 'rotate'].includes(spellId)
        ? SPELL_PALETTE.defaultDark
        : SPELL_PALETTE.defaultLight);

    const bolt = {
      fromIdx,
      toIdx,
      spellId,
      palette,
      t: 0,
      duration: fromIdx === toIdx ? 0.5 : 0.68,
      trailTimer: 0,
      sx: 0,
      sy: 0,
      cx: 0,
      cy: 0,
      ex: 0,
      ey: 0,
      initialized: false,
    };
    this._initBoltPoints(bolt);
    this.bolts.push(bolt);
  }

  /** @private */
  _initBoltPoints(bolt) {
    const fromVp = this.towerViewports[bolt.fromIdx];
    const toVp = this.towerViewports[bolt.toIdx];
    if (!fromVp || !toVp) return false;

    const sx = fromVp.camX + (-ISLAND_W * 0.5 - 32) * fromVp.scale;
    const sy = fromVp.anchorY + (-34 - fromVp.camY) * fromVp.scale;
    const ex = toVp.camX;
    const ey = toVp.colY + toVp.colH * (bolt.fromIdx === bolt.toIdx ? 0.48 : 0.42);
    const arcLift = Math.max(95, Math.abs(ex - sx) * 0.28);

    bolt.sx = sx;
    bolt.sy = clamp(sy, fromVp.colY + 70, fromVp.colY + fromVp.colH - 40);
    bolt.ex = ex;
    bolt.ey = ey;
    bolt.cx = (bolt.sx + bolt.ex) * 0.5;
    bolt.cy = Math.min(bolt.sy, bolt.ey) - arcLift;
    bolt.initialized = true;
    return true;
  }

  /**
   * Spawns burst particles in world space of tower `towerIdx`.
   */
  spawnParticles(towerIdx, worldX, worldY, color = '#fde047', count = 12) {
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const speed = 55 + Math.random() * 145;
      this.particles.push({
        space: 'world',
        towerIdx,
        x: worldX,
        y: worldY,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 45,
        gravity: 240,
        size: 2.5 + Math.random() * 3.5,
        life: 0,
        maxLife: 0.45 + Math.random() * 0.35,
        color,
      });
    }
  }

  /** @private */
  _spawnScreenParticles(x, y, color, count = 16, speedScale = 1) {
    for (let i = 0; i < count; i++) {
      const angle = Math.random() * Math.PI * 2;
      const speed = (40 + Math.random() * 160) * speedScale;
      this.particles.push({
        space: 'screen',
        towerIdx: -1,
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 25,
        gravity: 160,
        size: 2 + Math.random() * 3.6,
        life: 0,
        maxLife: 0.35 + Math.random() * 0.35,
        color,
      });
    }
  }

  /**
   * Main render loop entry point.
   */
  render({ towers = [], myIndex = 0, mode = 'race', dt = 0.016 } = {}) {
    const safeDt = clamp(dt || 0.016, 0.001, 0.08);
    this.time += safeDt;

    const ctx = this.ctx;
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    const w = this.width;
    const h = this.height;

    this._drawSky(ctx, w, h, safeDt);

    const slots = this._computeColumnLayout(towers, myIndex, w, h);
    this.towerViewports = new Array(towers.length);

    for (let s = 0; s < slots.length; s++) {
      const { tower, origIdx, x, y, colW, colH, isPrimary } = slots[s];
      const vp = this._updateTowerViewport(tower, origIdx, x, y, colW, colH, isPrimary, safeDt);
      this.towerViewports[origIdx] = vp;
      this._renderTowerColumn(ctx, tower, origIdx, vp, mode, isPrimary, towers.length);
    }

    // Column separators on top of clipped viewports (below top HUD bar)
    if (slots.length > 1) {
      const topY = slots[0].y || 0;
      for (let s = 1; s < slots.length; s++) {
        const divX = slots[s].x;
        const grad = ctx.createLinearGradient(divX, topY, divX, h);
        grad.addColorStop(0, 'rgba(196, 181, 253, 0.1)');
        grad.addColorStop(0.5, 'rgba(196, 181, 253, 0.42)');
        grad.addColorStop(1, 'rgba(196, 181, 253, 0.12)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(divX, topY);
        ctx.lineTo(divX, h);
        ctx.stroke();
      }
    }

    this._updateAndDrawBolts(ctx, safeDt);
    this._updateAndDrawParticles(ctx, safeDt);

    ctx.restore();
  }

  /** @private */
  _drawSky(ctx, w, h, dt) {
    const sky = ctx.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#1b123b');
    sky.addColorStop(0.54, '#32236b');
    sky.addColorStop(1, '#533880');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // Subtle twilight horizon glow
    const horizon = ctx.createRadialGradient(w * 0.5, h * 1.05, 40, w * 0.5, h * 1.05, Math.max(w, h) * 0.72);
    horizon.addColorStop(0, 'rgba(244, 114, 182, 0.16)');
    horizon.addColorStop(0.5, 'rgba(168, 85, 247, 0.08)');
    horizon.addColorStop(1, 'rgba(27, 18, 59, 0)');
    ctx.fillStyle = horizon;
    ctx.fillRect(0, 0, w, h);

    // Distant moon
    const moonX = w * 0.84;
    const moonY = h * 0.18;
    const moonHalo = ctx.createRadialGradient(moonX, moonY, 12, moonX, moonY, 85);
    moonHalo.addColorStop(0, 'rgba(254, 240, 138, 0.28)');
    moonHalo.addColorStop(1, 'rgba(254, 240, 138, 0)');
    ctx.fillStyle = moonHalo;
    ctx.beginPath();
    ctx.arc(moonX, moonY, 85, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(254, 243, 199, 0.88)';
    ctx.beginPath();
    ctx.arc(moonX, moonY, 22, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#25194f';
    ctx.beginPath();
    ctx.arc(moonX + 8, moonY - 5, 18, 0, Math.PI * 2);
    ctx.fill();

    // Twinkling stars
    for (let i = 0; i < this.stars.length; i++) {
      const s = this.stars[i];
      const tw = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(this.time * s.speed + s.phase));
      const sx = s.nx * w;
      const sy = s.ny * h;
      ctx.fillStyle = `rgba(255, 251, 235, ${tw.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();

      if (s.glint && tw > 0.72) {
        ctx.strokeStyle = `rgba(224, 231, 255, ${(tw * 0.55).toFixed(3)})`;
        ctx.lineWidth = 1;
        const arm = s.r * 3.1;
        ctx.beginPath();
        ctx.moveTo(sx - arm, sy);
        ctx.lineTo(sx + arm, sy);
        ctx.moveTo(sx, sy - arm);
        ctx.lineTo(sx, sy + arm);
        ctx.stroke();
      }
    }

    // Drifting fairy-tale clouds
    for (let i = 0; i < this.clouds.length; i++) {
      const c = this.clouds[i];
      c.nx += c.speed * dt;
      if (c.nx > 1.18) c.nx = -0.18;
      const cx = c.nx * w;
      const cy = c.ny * h;
      const sc = c.scale;

      ctx.fillStyle = `rgba(216, 180, 254, ${c.alpha})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 48 * sc, 15 * sc, 0, 0, Math.PI * 2);
      ctx.ellipse(cx - 26 * sc, cy + 4 * sc, 30 * sc, 12 * sc, 0, 0, Math.PI * 2);
      ctx.ellipse(cx + 28 * sc, cy + 5 * sc, 28 * sc, 11 * sc, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** @private */
  _computeColumnLayout(towers, myIndex, w, h) {
    const n = towers.length;
    if (n === 0) return [];
    const topPad = 64; // Reserve clean non-overlapping space for the top HUD bar
    const colH = Math.max(240, h - topPad);
    if (n === 1) {
      return [{ tower: towers[0], origIdx: 0, x: 0, y: topPad, colW: w, colH, isPrimary: true }];
    }
    if (n === 2) {
      const half = w * 0.5;
      return [
        { tower: towers[0], origIdx: 0, x: 0, y: topPad, colW: half, colH, isPrimary: myIndex === 0 },
        { tower: towers[1], origIdx: 1, x: half, y: topPad, colW: half, colH, isPrimary: myIndex === 1 },
      ];
    }

    const safeMyIdx = clamp(myIndex | 0, 0, n - 1);
    const mainW = w * 0.42;
    const rivalCount = n - 1;
    const rivalW = (w - mainW) / rivalCount;
    const slots = [
      { tower: towers[safeMyIdx], origIdx: safeMyIdx, x: 0, y: topPad, colW: mainW, colH, isPrimary: true },
    ];
    let rx = mainW;
    for (let i = 0; i < n; i++) {
      if (i === safeMyIdx) continue;
      slots.push({
        tower: towers[i],
        origIdx: i,
        x: rx,
        y: topPad,
        colW: rivalW,
        colH,
        isPrimary: false,
      });
      rx += rivalW;
    }
    return slots;
  }

  /** @private */
  _updateTowerViewport(tower, origIdx, colX, colY, colW, colH, isPrimary, dt) {
    const camKey = tower.id ?? origIdx;
    let cam = this.cameras.get(camKey);
    if (!cam) {
      cam = { y: 0 };
      this.cameras.set(camKey, cam);
    }

    const desiredWorldSpan = isPrimary ? 380 : 350;
    const scale = clamp((colW * 0.88) / desiredWorldSpan, 0.4, 1.2);
    const anchorY = colY + colH * 0.82;

    const topTowerY = -(tower.heightCells || 0) * CELL;
    const headroomPx = colH * 0.42;
    let targetCamY = Math.min(0, topTowerY + (anchorY - (colY + headroomPx)) / scale);

    if (tower.activeBrick && typeof tower.activeBrick.y === 'number') {
      const brickScreenY = anchorY + (tower.activeBrick.y - targetCamY) * scale;
      const minBrickScreenY = colY + Math.max(94, colH * 0.19);
      if (brickScreenY < minBrickScreenY) {
        targetCamY = Math.min(targetCamY, tower.activeBrick.y - (minBrickScreenY - anchorY) / scale);
      }
    }

    cam.y += (targetCamY - cam.y) * Math.min(1, dt * 5.5);

    return {
      colX,
      colY,
      colW,
      colH,
      camX: colX + colW * 0.5,
      camY: cam.y,
      anchorY,
      scale,
    };
  }

  /** @private */
  _renderTowerColumn(ctx, tower, origIdx, vp, globalMode, isPrimary, totalTowers) {
    const { colX, colY, colW, colH, camX, camY, anchorY, scale } = vp;
    const mode = tower.mode || globalMode || 'race';

    ctx.save();
    ctx.beginPath();
    ctx.rect(colX, colY, colW, colH);
    ctx.clip();

    // Subtle spotlight behind primary tower in multiplayer
    if (isPrimary && totalTowers > 1) {
      const spot = ctx.createRadialGradient(camX, colY + colH * 0.55, 20, camX, colY + colH * 0.55, colW * 0.65);
      spot.addColorStop(0, 'rgba(196, 181, 253, 0.08)');
      spot.addColorStop(1, 'rgba(196, 181, 253, 0)');
      ctx.fillStyle = spot;
      ctx.fillRect(colX, colY, colW, colH);
    }

    // World space transform
    ctx.save();
    ctx.translate(camX, anchorY);
    ctx.scale(scale, scale);
    ctx.translate(0, -camY);

    // Mode goal/hazard lines behind blocks
    if (mode === 'race') {
      this._drawFinishLine(ctx, tower, colW / scale);
    } else if (mode === 'puzzle') {
      this._drawLaserLine(ctx, tower, colW / scale);
    }

    // Floating stone island & cute wizard
    this._drawIsland(ctx, tower);
    this._drawWizard(ctx, tower);

    // Support shelf if active
    if (tower.supportShelf) {
      this._drawSupportShelf(ctx, tower.supportShelf);
    }

    // Settled bricks
    const settled = tower.settledBricks || [];
    for (let i = 0; i < settled.length; i++) {
      this._drawBrick(ctx, settled[i], false);
    }

    // Ivy vines connecting bound bricks
    if (Array.isArray(tower.ivyLinks) && tower.ivyLinks.length > 0) {
      this._drawIvyLinks(ctx, tower.ivyLinks);
    }

    // Active falling brick + drop guide lines
    if (tower.activeBrick && tower.alive !== false) {
      this._drawDropGuides(ctx, tower.activeBrick);
      this._drawBrick(ctx, tower.activeBrick, true);
    }

    ctx.restore(); // exit world space

    // Weather / Spell overlays in column space
    if ((tower.windTimer || 0) > 0) {
      this._drawWindEffect(ctx, vp, tower.windDir ?? 1, tower.windTimer);
    }
    if ((tower.mistTimer || 0) > 0) {
      this._drawMistEffect(ctx, vp, tower.mistTimer);
    }

    // Race finish countdown ring
    if (mode === 'race' && (tower.finishHoldTimer || 0) > 0 && !tower.finished) {
      this._drawFinishHoldRing(ctx, vp, tower);
    }

    // Knocked-out / Winner status veil
    if (tower.alive === false && !tower.winner) {
      ctx.fillStyle = 'rgba(15, 10, 30, 0.36)';
      ctx.fillRect(colX, colY, colW, colH);
    }

    // Column HUD Header
    this._drawColumnHeader(ctx, vp, tower, mode, isPrimary, totalTowers);

    ctx.restore(); // exit column clip
  }

  /** @private */
  _drawIsland(ctx, tower) {
    const hw = ISLAND_W * 0.5;
    const h = ISLAND_H;
    const hover = Math.sin(this.time * 1.4 + (tower.name?.length || 1)) * 1.8;

    ctx.save();
    ctx.translate(0, hover);

    // Hanging roots / tendrils
    ctx.strokeStyle = '#3f6212';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    const roots = [-74, -22, 34, 78];
    for (let i = 0; i < roots.length; i++) {
      const rx = roots[i];
      const len = 18 + (i % 2) * 14;
      ctx.beginPath();
      ctx.moveTo(rx, h + 12);
      ctx.quadraticCurveTo(rx + (i % 2 ? 5 : -5), h + 12 + len * 0.6, rx + 1, h + 12 + len);
      ctx.stroke();
    }

    // Main jagged stone body
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(-hw, 6);
    ctx.lineTo(hw, 6);
    ctx.lineTo(hw - 12, h - 4);
    ctx.lineTo(hw * 0.56, h + 16);
    ctx.lineTo(hw * 0.22, h + 34);
    ctx.lineTo(-4, h + 42);
    ctx.lineTo(-hw * 0.36, h + 28);
    ctx.lineTo(-hw * 0.72, h + 12);
    ctx.lineTo(-hw + 8, h - 6);
    ctx.closePath();
    ctx.fill();

    // Stone shading facets
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(hw - 12, h - 4);
    ctx.lineTo(hw * 0.56, h + 16);
    ctx.lineTo(hw * 0.22, h + 34);
    ctx.lineTo(-4, h + 42);
    ctx.lineTo(-10, 22);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(-hw + 4, 8);
    ctx.lineTo(12, 8);
    ctx.lineTo(-18, 28);
    ctx.lineTo(-hw * 0.68, h + 8);
    ctx.lineTo(-hw + 10, h - 6);
    ctx.closePath();
    ctx.fill();

    // Stone outline
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-hw, 6);
    ctx.lineTo(hw, 6);
    ctx.lineTo(hw - 12, h - 4);
    ctx.lineTo(hw * 0.56, h + 16);
    ctx.lineTo(hw * 0.22, h + 34);
    ctx.lineTo(-4, h + 42);
    ctx.lineTo(-hw * 0.36, h + 28);
    ctx.lineTo(-hw * 0.72, h + 12);
    ctx.lineTo(-hw + 8, h - 6);
    ctx.closePath();
    ctx.stroke();

    // Floating pebbles beneath island
    const pebbles = [
      { x: -48, y: h + 48, r: 4.5, c: '#475569' },
      { x: 28, y: h + 54, r: 3.5, c: '#64748b' },
      { x: -8, y: h + 64, r: 2.5, c: '#334155' },
    ];
    for (let i = 0; i < pebbles.length; i++) {
      const p = pebbles[i];
      const py = p.y + Math.sin(this.time * 2.1 + i * 1.4) * 2.5;
      ctx.fillStyle = p.c;
      ctx.beginPath();
      ctx.arc(p.x, py, p.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lush mossy grass top cap (surface precisely at y = 0)
    const grassGrad = ctx.createLinearGradient(0, -2, 0, 14);
    grassGrad.addColorStop(0, '#4ade80');
    grassGrad.addColorStop(0.6, '#22c55e');
    grassGrad.addColorStop(1, '#15803d');
    ctx.fillStyle = grassGrad;

    roundRectPath(ctx, -hw - 3, 0, ISLAND_W + 6, 12, 5);
    ctx.fill();

    // Mossy overhang tufts
    const tufts = [-86, -54, -18, 22, 62, 92];
    for (let i = 0; i < tufts.length; i++) {
      ctx.fillStyle = i % 2 === 0 ? '#22c55e' : '#16a34a';
      ctx.beginPath();
      ctx.arc(tufts[i], 11, 6.5 + (i % 2) * 2, 0, Math.PI);
      ctx.fill();
    }

    // Top landing rim highlight
    ctx.strokeStyle = 'rgba(220, 252, 231, 0.7)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-hw + 3, 1);
    ctx.lineTo(hw - 3, 1);
    ctx.stroke();

    ctx.restore();
  }

  /** @private */
  _drawWizard(ctx, tower) {
    const color = tower.wizardColor || '#a855f7';
    const anim = tower.wizardAnimTimer || 0;
    const isCasting = anim > 0;
    const alive = tower.alive !== false;
    const bob = alive ? Math.sin(this.time * 2.8) * 2 : 3;
    const wx = -ISLAND_W * 0.5 - 32;
    const wy = 4 + bob;

    ctx.save();
    ctx.translate(wx, wy);
    if (!alive) ctx.globalAlpha = 0.55;

    // Small floating stone perch for the wizard
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(-18, 2);
    ctx.lineTo(18, 2);
    ctx.lineTo(12, 13);
    ctx.lineTo(-2, 18);
    ctx.lineTo(-14, 11);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#22c55e';
    roundRectPath(ctx, -19, -1, 38, 5, 2.5);
    ctx.fill();

    // Wizard robe body
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-11, 0);
    ctx.lineTo(-7, -21);
    ctx.lineTo(7, -21);
    ctx.lineTo(12, 0);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Robe gold sash
    ctx.fillStyle = '#fde047';
    ctx.fillRect(-7.5, -13, 15, 2.8);

    // Cute face
    ctx.fillStyle = '#fde68a';
    ctx.beginPath();
    ctx.arc(0, -25, 7, 0, Math.PI * 2);
    ctx.fill();

    // Eyes
    ctx.fillStyle = '#1e1b4b';
    ctx.beginPath();
    ctx.arc(-2.2, -25.5, 1.2, 0, Math.PI * 2);
    ctx.arc(2.6, -25.5, 1.2, 0, Math.PI * 2);
    ctx.fill();

    // Pointy wizard hat
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(-14, -29);
    ctx.lineTo(14, -29);
    ctx.lineTo(7, -33);
    ctx.lineTo(1, -51);
    ctx.lineTo(-7, -33);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Hat gold band
    ctx.fillStyle = '#fde047';
    ctx.fillRect(-7.5, -33, 15, 3);

    // Wand / Staff
    const waveAngle = isCasting ? Math.sin(this.time * 18) * 0.45 - 0.3 : Math.sin(this.time * 2.2) * 0.06;
    ctx.save();
    ctx.translate(10, -14);
    ctx.rotate(waveAngle);

    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 12);
    ctx.lineTo(5, -22);
    ctx.stroke();

    const orbX = 5;
    const orbY = -24;
    const orbR = isCasting ? 5.2 + Math.sin(this.time * 24) * 1.1 : 3.6;

    // Wand glow aura
    const aura = ctx.createRadialGradient(orbX, orbY, 1, orbX, orbY, isCasting ? 22 : 11);
    aura.addColorStop(0, isCasting ? 'rgba(253, 224, 71, 0.95)' : 'rgba(196, 181, 253, 0.65)');
    aura.addColorStop(1, 'rgba(253, 224, 71, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(orbX, orbY, isCasting ? 22 : 11, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = isCasting ? '#fef08a' : '#e0f2fe';
    ctx.beginPath();
    ctx.arc(orbX, orbY, orbR, 0, Math.PI * 2);
    ctx.fill();

    if (isCasting) {
      for (let k = 0; k < 4; k++) {
        const a = this.time * 8 + (k * Math.PI) / 2;
        const sx = orbX + Math.cos(a) * 12;
        const sy = orbY + Math.sin(a) * 12;
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(sx, sy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
    ctx.restore();
  }

  /** @private */
  _drawSupportShelf(ctx, shelf) {
    const x = shelf.x ?? 0;
    const y = shelf.y ?? -140;
    const w = shelf.width ?? shelf.w ?? 124;
    const h = shelf.height ?? shelf.h ?? 16;

    ctx.save();
    ctx.translate(x, y);

    // Glow underneath shelf
    const glow = ctx.createRadialGradient(0, 0, 8, 0, 0, w * 0.7);
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.42)');
    glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-w * 0.7, -h * 1.4, w * 1.4, h * 2.8);

    // Floating runic stone slab
    roundRectPath(ctx, -w * 0.5, -h * 0.5, w, h, 6);
    ctx.fillStyle = '#334155';
    ctx.fill();
    ctx.strokeStyle = '#7dd3fc';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Runic diamonds
    ctx.fillStyle = '#bae6fd';
    const count = 5;
    for (let i = 0; i < count; i++) {
      const rx = -w * 0.34 + (i * w * 0.68) / (count - 1);
      ctx.beginPath();
      ctx.moveTo(rx, -3.5);
      ctx.lineTo(rx + 3.5, 0);
      ctx.lineTo(rx, 3.5);
      ctx.lineTo(rx - 3.5, 0);
      ctx.closePath();
      ctx.fill();
    }

    ctx.restore();
  }

  /** @private */
  _drawDropGuides(ctx, brick) {
    const scale = brick.cellScale || (brick.modifier === 'giant' ? 1.65 : 1);
    const cellSize = CELL * scale;
    const pts = resolveCells(brick.cells, cellSize);
    if (pts.length === 0) return;

    const ang = brick.angle || 0;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const half = cellSize * 0.5;

    let minX = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (let i = 0; i < pts.length; i++) {
      const wx = brick.x + pts[i].x * cos - pts[i].y * sin;
      const wy = brick.y + pts[i].x * sin + pts[i].y * cos;
      if (wx - half < minX) minX = wx - half;
      if (wx + half > maxX) maxX = wx + half;
      if (wy + half > maxY) maxY = wy + half;
    }

    ctx.save();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.setLineDash([5, 6]);
    ctx.beginPath();
    ctx.moveTo(minX, maxY);
    ctx.lineTo(minX, Math.max(0, maxY + 40));
    ctx.moveTo(maxX, maxY);
    ctx.lineTo(maxX, Math.max(0, maxY + 40));
    ctx.stroke();
    ctx.restore();
  }

  /** @private */
  _drawBrick(ctx, brick, isActive) {
    if (!brick || !brick.cells) return;
    const mod = brick.modifier || null;
    const scale = brick.cellScale || (mod === 'giant' ? 1.65 : 1);
    const s = CELL * scale;
    const pts = resolveCells(brick.cells, s);
    if (pts.length === 0) return;

    let baseColor = brick.color || '#38bdf8';
    let lightColor = brick.light || 'rgba(255, 255, 255, 0.38)';
    let darkColor = brick.dark || 'rgba(15, 23, 42, 0.34)';

    if (mod === 'petrify') {
      baseColor = '#4b5563';
      lightColor = '#9ca3af';
      darkColor = '#1f2937';
    } else if (mod === 'ice') {
      baseColor = 'rgba(125, 211, 252, 0.78)';
      lightColor = 'rgba(240, 249, 255, 0.85)';
      darkColor = 'rgba(14, 116, 144, 0.48)';
    }

    ctx.save();
    ctx.translate(brick.x || 0, brick.y || 0);
    ctx.rotate(brick.angle || 0);

    if (isActive) {
      ctx.shadowColor = mod === 'ice' ? '#7dd3fc' : 'rgba(255, 255, 255, 0.35)';
      ctx.shadowBlur = 10;
    }

    const r = Math.max(2.5, s * 0.13);
    const bevel = Math.max(3, s * 0.14);

    for (let i = 0; i < pts.length; i++) {
      const cx = pts[i].x - s * 0.5;
      const cy = pts[i].y - s * 0.5;

      // Base block
      roundRectPath(ctx, cx + 0.5, cy + 0.5, s - 1, s - 1, r);
      ctx.fillStyle = baseColor;
      ctx.fill();

      // Top & left bevel highlight
      ctx.fillStyle = lightColor;
      ctx.beginPath();
      ctx.moveTo(cx + 1.5, cy + s - 1.5);
      ctx.lineTo(cx + 1.5, cy + 1.5);
      ctx.lineTo(cx + s - 1.5, cy + 1.5);
      ctx.lineTo(cx + s - bevel, cy + bevel);
      ctx.lineTo(cx + bevel, cy + bevel);
      ctx.lineTo(cx + bevel, cy + s - bevel);
      ctx.closePath();
      ctx.fill();

      // Bottom & right bevel shadow
      ctx.fillStyle = darkColor;
      ctx.beginPath();
      ctx.moveTo(cx + s - 1.5, cy + 1.5);
      ctx.lineTo(cx + s - 1.5, cy + s - 1.5);
      ctx.lineTo(cx + 1.5, cy + s - 1.5);
      ctx.lineTo(cx + bevel, cy + s - bevel);
      ctx.lineTo(cx + s - bevel, cy + s - bevel);
      ctx.lineTo(cx + s - bevel, cy + bevel);
      ctx.closePath();
      ctx.fill();

      // Modifier surface details
      if (mod === 'petrify') {
        ctx.strokeStyle = '#111827';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.22, cy + s * 0.18);
        ctx.lineTo(cx + s * 0.48, cy + s * 0.48);
        ctx.lineTo(cx + s * 0.36, cy + s * 0.78);
        ctx.moveTo(cx + s * 0.48, cy + s * 0.48);
        ctx.lineTo(cx + s * 0.78, cy + s * 0.62);
        ctx.stroke();
      } else if (mod === 'ice') {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(cx + s * 0.22, cy + s * 0.34);
        ctx.lineTo(cx + s * 0.38, cy + s * 0.18);
        ctx.moveTo(cx + s * 0.26, cy + s * 0.56);
        ctx.lineTo(cx + s * 0.62, cy + s * 0.2);
        ctx.stroke();
      } else if (mod === 'giant') {
        const pulse = 0.45 + 0.35 * Math.sin(this.time * 7);
        ctx.strokeStyle = `rgba(253, 224, 71, ${pulse.toFixed(2)})`;
        ctx.lineWidth = 2;
        roundRectPath(ctx, cx + 2, cy + 2, s - 4, s - 4, r);
        ctx.stroke();
      }

      // Crisp block outline
      ctx.strokeStyle = mod === 'ice' ? 'rgba(224, 242, 254, 0.8)' : 'rgba(15, 23, 42, 0.42)';
      ctx.lineWidth = 1.3;
      roundRectPath(ctx, cx + 0.5, cy + 0.5, s - 1, s - 1, r);
      ctx.stroke();
    }

    ctx.restore();
  }

  /** @private */
  _drawIvyLinks(ctx, links) {
    ctx.save();
    for (let i = 0; i < links.length; i++) {
      const link = links[i];
      const x1 = link.x1 ?? link.ax ?? link.a?.x ?? link.from?.x;
      const y1 = link.y1 ?? link.ay ?? link.a?.y ?? link.from?.y;
      const x2 = link.x2 ?? link.bx ?? link.b?.x ?? link.to?.x;
      const y2 = link.y2 ?? link.by ?? link.b?.y ?? link.to?.y;
      if (x1 == null || y1 == null || x2 == null || y2 == null) continue;

      const mx = (x1 + x2) * 0.5;
      const my = (y1 + y2) * 0.5 + 8;

      // Vine stem
      ctx.strokeStyle = '#15803d';
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();

      ctx.strokeStyle = '#4ade80';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo(mx, my, x2, y2);
      ctx.stroke();

      // Tiny leaves along the vine curve
      const steps = [0.25, 0.5, 0.75];
      for (let j = 0; j < steps.length; j++) {
        const t = steps[j];
        const omt = 1 - t;
        const lx = omt * omt * x1 + 2 * omt * t * mx + t * t * x2;
        const ly = omt * omt * y1 + 2 * omt * t * my + t * t * y2;
        ctx.fillStyle = j % 2 === 0 ? '#22c55e' : '#86efac';
        ctx.beginPath();
        ctx.ellipse(lx, ly + (j % 2 ? -3 : 3), 4.5, 2.5, (j % 2 ? -0.6 : 0.6), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** @private */
  _drawFinishLine(ctx, tower, spanW) {
    const fy = -(tower.finishHeightCells || 18) * CELL;
    const hw = Math.max(ISLAND_W * 0.95, spanW * 0.48);

    ctx.save();
    // Glowing golden aura band
    const glow = ctx.createLinearGradient(0, fy - 14, 0, fy + 14);
    glow.addColorStop(0, 'rgba(250, 204, 21, 0)');
    glow.addColorStop(0.5, 'rgba(250, 204, 21, 0.25)');
    glow.addColorStop(1, 'rgba(250, 204, 21, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-hw, fy - 14, hw * 2, 28);

    // Checkered finish ribbon
    const checkW = 12;
    const checkH = 5;
    const startX = -hw;
    const count = Math.ceil((hw * 2) / checkW);
    for (let i = 0; i < count; i++) {
      const cx = startX + i * checkW;
      ctx.fillStyle = i % 2 === 0 ? 'rgba(253, 224, 71, 0.9)' : 'rgba(30, 27, 75, 0.72)';
      ctx.fillRect(cx, fy - checkH, checkW, checkH);
      ctx.fillStyle = i % 2 === 0 ? 'rgba(30, 27, 75, 0.72)' : 'rgba(253, 224, 71, 0.9)';
      ctx.fillRect(cx, fy, checkW, checkH);
    }

    // Label tag
    ctx.fillStyle = '#fde047';
    ctx.font = '700 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('ZIEL', hw - 6, fy - 9);
    ctx.restore();
  }

  /** @private */
  _drawLaserLine(ctx, tower, spanW) {
    const ly = -(tower.laserHeightCells || 11) * CELL;
    const hw = Math.max(ISLAND_W * 0.95, spanW * 0.48);
    const violated = (tower.laserViolationTimer || 0) > 0;
    const pulse = 0.65 + 0.35 * Math.sin(this.time * (violated ? 20 : 6));

    ctx.save();
    // Red warning glow
    const glow = ctx.createLinearGradient(0, ly - 16, 0, ly + 16);
    glow.addColorStop(0, 'rgba(239, 68, 68, 0)');
    glow.addColorStop(0.5, `rgba(239, 68, 68, ${(violated ? 0.45 : 0.24) * pulse})`);
    glow.addColorStop(1, 'rgba(239, 68, 68, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(-hw, ly - 16, hw * 2, 32);

    // Beam
    ctx.strokeStyle = `rgba(239, 68, 68, ${0.85 * pulse})`;
    ctx.lineWidth = violated ? 5 : 3;
    ctx.beginPath();
    ctx.moveTo(-hw, ly);
    ctx.lineTo(hw, ly);
    ctx.stroke();

    ctx.strokeStyle = '#fecaca';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-hw, ly);
    ctx.lineTo(hw, ly);
    ctx.stroke();

    // Emitter nodes at column edges
    const emitters = [-hw + 8, hw - 8];
    for (let i = 0; i < emitters.length; i++) {
      const ex = emitters[i];
      ctx.fillStyle = '#334155';
      roundRectPath(ctx, ex - 7, ly - 9, 14, 18, 4);
      ctx.fill();
      ctx.fillStyle = violated ? '#ffffff' : '#ef4444';
      ctx.beginPath();
      ctx.arc(ex, ly, 4, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.fillStyle = '#fca5a5';
    ctx.font = '700 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('LASER', hw - 18, ly - 10);
    ctx.restore();
  }

  /** @private */
  _drawFinishHoldRing(ctx, vp, tower) {
    const fyWorld = -(tower.finishHeightCells || 18) * CELL;
    const screenY = clamp(vp.anchorY + (fyWorld - vp.camY) * vp.scale, vp.colY + 95, vp.colY + vp.colH - 60);
    const cx = vp.camX;
    const cy = screenY - 36;
    const timer = tower.finishHoldTimer || 0;
    const progress = clamp(timer / 3, 0, 1);
    const countdown = Math.ceil(Math.max(0.01, 3 - timer));

    ctx.save();
    ctx.fillStyle = 'rgba(15, 10, 34, 0.82)';
    ctx.beginPath();
    ctx.arc(cx, cy, 26, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(253, 224, 71, 0.25)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(cx, cy, 22, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.arc(cx, cy, 22, -Math.PI * 0.5, -Math.PI * 0.5 + progress * Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#fef08a';
    ctx.font = '800 19px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(countdown), cx, cy + 1);
    ctx.restore();
  }

  /** @private */
  _drawMistEffect(ctx, vp, mistTimer) {
    const alpha = clamp(mistTimer / 0.8, 0, 1) * 0.84;
    const { colX, colY, colW, colH } = vp;
    const topY = colY + 62;
    const bandH = colH * 0.46;

    ctx.save();
    const grad = ctx.createLinearGradient(0, topY, 0, topY + bandH);
    grad.addColorStop(0, `rgba(126, 34, 206, ${(0.58 * alpha).toFixed(3)})`);
    grad.addColorStop(0.65, `rgba(168, 85, 247, ${(0.45 * alpha).toFixed(3)})`);
    grad.addColorStop(1, 'rgba(88, 28, 135, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(colX, topY, colW, bandH);

    // Billowing drifting purple mist puffs
    for (let i = 0; i < 7; i++) {
      const px = colX + ((i * 0.21 + this.time * (0.04 + (i % 3) * 0.015)) % 1.2 - 0.1) * colW;
      const py = topY + 26 + (i % 3) * (bandH * 0.24) + Math.sin(this.time * 1.4 + i) * 8;
      const rx = colW * (0.24 + (i % 2) * 0.1);
      const ry = 26 + (i % 3) * 10;
      ctx.fillStyle = `rgba(147, 51, 234, ${(0.34 * alpha).toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  /** @private */
  _drawWindEffect(ctx, vp, windDir, windTimer) {
    const dir = windDir >= 0 ? 1 : -1;
    const alpha = clamp(windTimer / 0.6, 0, 1);
    const { colX, colY, colW, colH } = vp;

    ctx.save();
    ctx.lineCap = 'round';
    for (let i = 0; i < 8; i++) {
      const progress = ((this.time * (1.1 + (i % 3) * 0.25) + i * 0.17) % 1);
      const x = dir > 0 ? colX - 40 + progress * (colW + 80) : colX + colW + 40 - progress * (colW + 80);
      const y = colY + 90 + ((i * 79) % Math.max(120, colH - 150));
      const len = 38 + (i % 3) * 20;

      ctx.strokeStyle = `rgba(165, 243, 252, ${(0.36 * alpha).toFixed(3)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - dir * len, y);
      ctx.quadraticCurveTo(x - dir * len * 0.4, y - 5, x, y);
      ctx.stroke();

      // Tiny wind swirl curl at tip
      ctx.beginPath();
      ctx.arc(x, y - 4, 4, dir > 0 ? Math.PI * 0.5 : -Math.PI * 0.5, dir > 0 ? Math.PI * 1.8 : Math.PI * 0.8);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** @private */
  _drawColumnHeader(ctx, vp, tower, mode, isPrimary, totalTowers) {
    const { colX, colY, colW } = vp;
    const pad = totalTowers >= 3 && !isPrimary ? 6 : 10;
    const boxX = colX + pad;
    const boxY = colY + 8;
    const boxW = Math.max(120, colW - pad * 2);
    const boxH = 56;
    const previewSize = 42;

    ctx.save();
    // Frosted dark twilight header bar
    roundRectPath(ctx, boxX, boxY, boxW, boxH, 12);
    ctx.fillStyle = 'rgba(18, 12, 40, 0.72)';
    ctx.fill();
    ctx.strokeStyle = isPrimary ? 'rgba(196, 181, 253, 0.55)' : 'rgba(196, 181, 253, 0.24)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Wizard color emblem
    const wizX = boxX + 18;
    const wizY = boxY + 20;
    ctx.fillStyle = tower.wizardColor || '#a855f7';
    ctx.beginPath();
    ctx.arc(wizX, wizY, 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#fde047';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Player name
    const textLeft = boxX + 32;
    const textMaxW = Math.max(40, boxW - previewSize - 46);
    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${boxW < 180 ? 12 : 14}px system-ui, -apple-system, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';

    let displayName = tower.name || 'Zauberer';
    if (ctx.measureText(displayName).width > textMaxW) {
      while (displayName.length > 2 && ctx.measureText(`${displayName}…`).width > textMaxW) {
        displayName = displayName.slice(0, -1);
      }
      displayName = `${displayName}…`;
    }
    ctx.fillText(displayName, textLeft, boxY + 19);

    // Sub-row: Hearts in Survival, Height & Bricks otherwise
    const subY = boxY + 39;
    if (mode === 'survival' && (tower.maxHearts || 0) > 0) {
      const maxH = tower.maxHearts || 3;
      const curH = tower.hearts ?? maxH;
      for (let i = 0; i < maxH; i++) {
        this._drawHeartIcon(ctx, textLeft + 6 + i * 16, subY, 5.5, i < curH);
      }
      ctx.fillStyle = 'rgba(226, 232, 240, 0.78)';
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.fillText(`${tower.bricksPlaced || 0} St.`, textLeft + maxH * 16 + 8, subY);
    } else {
      const hCells = (tower.heightCells || 0).toFixed(1);
      const goalSuffix = mode === 'race' ? ` / ${tower.finishHeightCells || 18}` : '';
      ctx.fillStyle = '#cbd5e1';
      ctx.font = '600 11px system-ui, -apple-system, sans-serif';
      ctx.fillText(`Höhe ${hCells}${goalSuffix} · ${tower.bricksPlaced || 0} St.`, textLeft, subY);
    }

    // Active / queued spell or modifier badge
    const badgeText = tower.winner
      ? 'SIEG!'
      : tower.finished
        ? 'ZIEL!'
        : tower.alive === false
          ? 'K.O.'
          : MODIFIER_LABELS[tower.nextModifier] ||
            MODIFIER_LABELS[tower.queuedLightSpell] ||
            MODIFIER_LABELS[tower.queuedDarkSpell] ||
            null;

    if (badgeText) {
      const badgeColor = tower.winner || tower.finished
        ? '#facc15'
        : tower.alive === false
          ? '#ef4444'
          : '#c4b5fd';
      ctx.font = '800 10px system-ui, -apple-system, sans-serif';
      const bw = ctx.measureText(badgeText).width + 10;
      const bx = boxX + boxW - previewSize - bw - 14;
      const by = boxY + 8;
      if (bx > textLeft + 30) {
        roundRectPath(ctx, bx, by, bw, 16, 6);
        ctx.fillStyle = 'rgba(30, 27, 75, 0.9)';
        ctx.fill();
        ctx.strokeStyle = badgeColor;
        ctx.lineWidth = 1;
        ctx.stroke();
        ctx.fillStyle = badgeColor;
        ctx.textAlign = 'center';
        ctx.fillText(badgeText, bx + bw * 0.5, by + 8.5);
      }
    }

    // Next Brick preview box
    const px = boxX + boxW - previewSize - 7;
    const py = boxY + 7;
    roundRectPath(ctx, px, py, previewSize, previewSize, 8);
    ctx.fillStyle = 'rgba(15, 10, 32, 0.78)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 181, 253, 0.32)';
    ctx.lineWidth = 1;
    ctx.stroke();

    const nextBrick = Array.isArray(tower.nextQueue) ? tower.nextQueue[0] : null;
    if (nextBrick && nextBrick.cells) {
      this._drawNextBrickPreview(ctx, nextBrick, px + previewSize * 0.5, py + previewSize * 0.5, previewSize - 10);
    }

    ctx.restore();
  }

  /** @private */
  _drawHeartIcon(ctx, cx, cy, r, filled) {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(0, r * 0.7);
    ctx.bezierCurveTo(-r * 1.4, -r * 0.2, -r * 0.7, -r * 1.25, 0, -r * 0.45);
    ctx.bezierCurveTo(r * 0.7, -r * 1.25, r * 1.4, -r * 0.2, 0, r * 0.7);
    ctx.closePath();
    if (filled) {
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.strokeStyle = '#fecaca';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    } else {
      ctx.fillStyle = 'rgba(30, 41, 59, 0.7)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** @private */
  _drawNextBrickPreview(ctx, brick, cx, cy, maxSpan) {
    const pts = resolveCells(brick.cells, 1);
    if (pts.length === 0) return;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      if (pts[i].x < minX) minX = pts[i].x;
      if (pts[i].x > maxX) maxX = pts[i].x;
      if (pts[i].y < minY) minY = pts[i].y;
      if (pts[i].y > maxY) maxY = pts[i].y;
    }

    const cols = Math.max(1, maxX - minX + 1);
    const rows = Math.max(1, maxY - minY + 1);
    const cell = clamp(maxSpan / Math.max(cols, rows), 4, 9);
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;

    const mod = brick.modifier || null;
    const fill = mod === 'petrify' ? '#64748b' : mod === 'ice' ? '#7dd3fc' : (brick.color || '#c4b5fd');

    ctx.save();
    for (let i = 0; i < pts.length; i++) {
      const bx = cx + (pts[i].x - midX) * cell - cell * 0.5;
      const by = cy + (pts[i].y - midY) * cell - cell * 0.5;
      roundRectPath(ctx, bx + 0.4, by + 0.4, cell - 0.8, cell - 0.8, 1.5);
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.45)';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.restore();
  }

  /** @private */
  _updateAndDrawBolts(ctx, dt) {
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      if (!b.initialized && !this._initBoltPoints(b)) {
        this.bolts.splice(i, 1);
        continue;
      }

      b.t += dt / b.duration;
      const p = clamp(b.t, 0, 1);
      const omt = 1 - p;
      const bx = omt * omt * b.sx + 2 * omt * p * b.cx + p * p * b.ex;
      const by = omt * omt * b.sy + 2 * omt * p * b.cy + p * p * b.ey;

      // Trailing sparkles
      b.trailTimer += dt;
      if (b.trailTimer >= 0.02) {
        b.trailTimer = 0;
        this.particles.push({
          space: 'screen',
          towerIdx: -1,
          x: bx + (Math.random() - 0.5) * 6,
          y: by + (Math.random() - 0.5) * 6,
          vx: (Math.random() - 0.5) * 28,
          vy: (Math.random() - 0.5) * 28,
          gravity: 20,
          size: 2.2 + Math.random() * 2.2,
          life: 0,
          maxLife: 0.28 + Math.random() * 0.16,
          color: b.palette.trail,
        });
      }

      // Draw glowing orb
      ctx.save();
      const aura = ctx.createRadialGradient(bx, by, 2, bx, by, 22);
      aura.addColorStop(0, b.palette.core);
      aura.addColorStop(0.45, b.palette.glow);
      aura.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(bx, by, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(bx, by, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      if (b.t >= 1) {
        this._spawnScreenParticles(b.ex, b.ey, b.palette.glow, 18, 1.15);
        this._spawnScreenParticles(b.ex, b.ey, b.palette.core, 10, 0.75);
        this.bolts.splice(i, 1);
      }
    }
  }

  /** @private */
  _updateAndDrawParticles(ctx, dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life += dt;
      if (pt.life >= pt.maxLife) {
        this.particles.splice(i, 1);
        continue;
      }

      pt.vy += pt.gravity * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;

      let sx = pt.x;
      let sy = pt.y;
      let r = pt.size;

      if (pt.space === 'world') {
        const vp = this.towerViewports[pt.towerIdx];
        if (!vp) continue;
        sx = vp.camX + pt.x * vp.scale;
        sy = vp.anchorY + (pt.y - vp.camY) * vp.scale;
        r = pt.size * vp.scale;
      }

      const alpha = 1 - pt.life / pt.maxLife;
      ctx.save();
      ctx.globalAlpha = clamp(alpha, 0, 1);
      ctx.fillStyle = pt.color;
      ctx.beginPath();
      ctx.arc(sx, sy, Math.max(0.8, r * (0.4 + 0.6 * alpha)), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }
}
