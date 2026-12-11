// Stack – 1-to-1 Ketchapp Isometric 3D Canvas Renderer
// Renders the main isometric tower, foundation monolith, falling sliced overhangs,
// expanding perfect-drop halo rings, smooth camera rise + game-over zoom-out,
// and live miniature isometric rival towers in Multiplayer / Team Battle.

import { BASE_SIZE, BLOCK_HEIGHT, colorForLevel } from './engine.js';

const COS30 = Math.cos(Math.PI / 6); // ~0.8660254
const SIN30 = 0.5;

export class StackRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.width = 800;
    this.height = 600;

    // Smooth camera state
    this.camY = 0;
    this.camZoom = 1;
    this.bgHue = 185;
    this.flashAlpha = 0;

    this.resize();
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(320, Math.floor(rect.width || window.innerWidth));
    this.height = Math.max(320, Math.floor(rect.height || window.innerHeight));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  resetCamera(hueStart = 185) {
    this.camY = 0;
    this.camZoom = 1;
    this.bgHue = hueStart;
    this.flashAlpha = 0;
  }

  triggerPerfectFlash(grown = false) {
    this.flashAlpha = grown ? 0.24 : 0.12;
  }

  /**
   * Projects 3D world coordinates (x, yInBlocks, z) into 2D screen coordinates.
   */
  project(x, yBlocks, z, originX, originY, scale) {
    const sx = originX + (x - z) * COS30 * scale;
    const sy = originY + ((x + z) * SIN30 - yBlocks * BLOCK_HEIGHT) * scale;
    return { x: sx, y: sy };
  }

  /**
   * Draws a single isometric 3D rectangular prism (block) with 3 shaded faces.
   */
  drawIsoBox(ctx, b, heightUnits, colors, originX, originY, scale, alpha = 1) {
    const hw = b.w / 2;
    const hd = b.d / 2;
    const yBot = b.y;
    const yTop = b.y + heightUnits;

    // 4 top corners
    const t0 = this.project(b.x - hw, yTop, b.z - hd, originX, originY, scale); // back
    const t1 = this.project(b.x + hw, yTop, b.z - hd, originX, originY, scale); // right
    const t2 = this.project(b.x + hw, yTop, b.z + hd, originX, originY, scale); // front
    const t3 = this.project(b.x - hw, yTop, b.z + hd, originX, originY, scale); // left

    // 3 visible bottom corners (left, front, right)
    const b1 = this.project(b.x + hw, yBot, b.z - hd, originX, originY, scale); // right
    const b2 = this.project(b.x + hw, yBot, b.z + hd, originX, originY, scale); // front
    const b3 = this.project(b.x - hw, yBot, b.z + hd, originX, originY, scale); // left

    ctx.save();
    if (alpha < 1) ctx.globalAlpha = Math.max(0, alpha);

    // Left visible face (z = +hd, between t3-t2-b2-b3)
    ctx.beginPath();
    ctx.moveTo(t3.x, t3.y);
    ctx.lineTo(t2.x, t2.y);
    ctx.lineTo(b2.x, b2.y);
    ctx.lineTo(b3.x, b3.y);
    ctx.closePath();
    ctx.fillStyle = colors.left;
    ctx.fill();

    // Right visible face (x = +hw, between t2-t1-b1-b2)
    ctx.beginPath();
    ctx.moveTo(t2.x, t2.y);
    ctx.lineTo(t1.x, t1.y);
    ctx.lineTo(b1.x, b1.y);
    ctx.lineTo(b2.x, b2.y);
    ctx.closePath();
    ctx.fillStyle = colors.right;
    ctx.fill();

    // Top face (t0-t1-t2-t3)
    ctx.beginPath();
    ctx.moveTo(t0.x, t0.y);
    ctx.lineTo(t1.x, t1.y);
    ctx.lineTo(t2.x, t2.y);
    ctx.lineTo(t3.x, t3.y);
    ctx.closePath();
    ctx.fillStyle = colors.top;
    ctx.fill();

    ctx.restore();
  }

  /**
   * Draws the expanding white halo pulse on a perfect drop.
   */
  drawPulse(ctx, p, originX, originY, scale) {
    const t = Math.min(1, p.age / p.duration);
    const ease = 1 - Math.pow(1 - t, 3);
    const alpha = (1 - t) * 0.92;
    const expand = 1 + ease * (p.grown ? 0.42 : 0.24);

    const drawRing = (mult, a, lw) => {
      const hw = (p.w / 2) * mult;
      const hd = (p.d / 2) * mult;
      const y = p.y;
      const c0 = this.project(p.x - hw, y, p.z - hd, originX, originY, scale);
      const c1 = this.project(p.x + hw, y, p.z - hd, originX, originY, scale);
      const c2 = this.project(p.x + hw, y, p.z + hd, originX, originY, scale);
      const c3 = this.project(p.x - hw, y, p.z + hd, originX, originY, scale);

      ctx.save();
      ctx.globalAlpha = Math.max(0, a);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(c0.x, c0.y);
      ctx.lineTo(c1.x, c1.y);
      ctx.lineTo(c2.x, c2.y);
      ctx.lineTo(c3.x, c3.y);
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    };

    drawRing(expand, alpha, 2.5);
    if (p.grown) {
      drawRing(1 + ease * 0.65, alpha * 0.7, 2);
    }
  }

  /**
   * Renders a full frame: dynamic Ketchapp gradient background, main tower, debris, pulses,
   * and optional live rival mini-towers on the right.
   */
  render({ mainTower, rivalTowers = [], dt = 0.016, isMyTurn = true, isTeamMode = false }) {
    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Smoothly track target hue, cameraY, and zoom
    const targetLevel = mainTower ? mainTower.score : 0;
    const targetHue = mainTower ? (mainTower.hueStart + targetLevel * 7.5) % 360 : 185;

    // Shortest-angle hue interpolation
    let dh = ((targetHue - this.bgHue + 540) % 360) - 180;
    this.bgHue = (this.bgHue + dh * Math.min(1, dt * 3.5) + 360) % 360;

    // Game-over zoom out (Ketchapp Stack signature!)
    const targetZoom = mainTower && !mainTower.alive
      ? Math.max(0.38, Math.min(0.95, 16 / Math.max(16, targetLevel + 6)))
      : 1;
    const targetCamY = mainTower && !mainTower.alive
      ? targetLevel * 0.52
      : targetLevel;

    const camLerp = Math.min(1, dt * 6.5);
    this.camY += (targetCamY - this.camY) * camLerp;
    this.camZoom += (targetZoom - this.camZoom) * Math.min(1, dt * 3.2);
    if (this.flashAlpha > 0) this.flashAlpha = Math.max(0, this.flashAlpha - dt * 0.9);

    // 1. Dynamic Ketchapp atmospheric gradient background
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    const hTop = (this.bgHue + 18) % 360;
    const hMid = (this.bgHue + 345) % 360;
    const hBot = (this.bgHue + 315) % 360;
    bgGrad.addColorStop(0, `hsl(${hTop.toFixed(1)}, 38%, 22%)`);
    bgGrad.addColorStop(0.55, `hsl(${hMid.toFixed(1)}, 34%, 17%)`);
    bgGrad.addColorStop(1, `hsl(${hBot.toFixed(1)}, 36%, 12%)`);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle radial bloom behind tower
    const hasRivals = rivalTowers.length > 0 && W >= 720;
    const centerX = hasRivals ? W * 0.42 : W * 0.5;
    const glow = ctx.createRadialGradient(centerX, H * 0.46, 20, centerX, H * 0.48, Math.min(W, H) * 0.55);
    glow.addColorStop(0, `hsla(${this.bgHue.toFixed(1)}, 65%, 62%, 0.14)`);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    if (!mainTower) return;

    // 2. Main Tower Isometric Scale & Origin
    const baseScale = Math.min(W * (hasRivals ? 0.62 : 0.78), H * 0.76) / 310;
    const scale = baseScale * this.camZoom;
    const originX = centerX;
    const originY = H * 0.62 + this.camY * BLOCK_HEIGHT * scale;

    // Tall foundation monolith beneath block 0 (signature Ketchapp Stack base!)
    const baseColors = colorForLevel(mainTower.hueStart, 0);
    const monolith = { x: 0, z: 0, w: BASE_SIZE, d: BASE_SIZE, y: -10, level: 0 };
    this.drawIsoBox(ctx, monolith, 10, {
      top: baseColors.top,
      left: `hsl(${baseColors.h.toFixed(1)}, 54%, 44%)`,
      right: `hsl(${baseColors.h.toFixed(1)}, 52%, 34%)`
    }, originX, originY, scale, 1);

    // Draw placed blocks from bottom to top (skip off-screen deep blocks for speed when alive)
    const minVisibleLevel = mainTower.alive ? Math.max(0, Math.floor(this.camY) - 26) : 0;
    for (let i = 0; i < mainTower.blocks.length; i++) {
      const b = mainTower.blocks[i];
      if (b.level < minVisibleLevel) continue;
      const cols = colorForLevel(mainTower.hueStart, b.level);
      this.drawIsoBox(ctx, b, 1, cols, originX, originY, scale, 1);
    }

    // Draw perfect-drop halo pulses
    for (const p of mainTower.pulses) {
      this.drawPulse(ctx, p, originX, originY, scale);
    }

    // Draw falling overhang debris
    for (const d of mainTower.debris) {
      const cols = colorForLevel(mainTower.hueStart, d.level);
      this.drawIsoBox(ctx, d, 1, cols, originX, originY, scale, d.alpha);
    }

    // Draw currently sliding top block
    if (mainTower.alive && mainTower.moving) {
      const m = mainTower.moving;
      const cols = colorForLevel(mainTower.hueStart, m.level);
      // In Team Mode when watching a teammate's turn, keep it slightly translucent to signal it's their drop
      const movingAlpha = (isTeamMode && !isMyTurn) ? 0.78 : 1;
      this.drawIsoBox(ctx, m, 1, cols, originX, originY, scale, movingAlpha);
    }

    // Subtle full-screen white pulse on perfect drop
    if (this.flashAlpha > 0.005) {
      ctx.fillStyle = `rgba(255,255,255,${this.flashAlpha.toFixed(3)})`;
      ctx.fillRect(0, 0, W, H);
    }

    // 3. Multiplayer Live Rival Mini-Towers (on desktop right panel or compact mobile top strip)
    if (rivalTowers.length > 0) {
      this.renderRivalMiniTowers(ctx, rivalTowers, W, H);
    }
  }

  renderRivalMiniTowers(ctx, rivals, W, H) {
    const count = Math.min(5, rivals.length);
    const desktop = W >= 720;

    if (desktop) {
      const cardW = 166;
      const cardH = Math.min(150, Math.max(96, Math.floor((H - 130) / count) - 10));
      const x0 = W - cardW - 18;
      const yStart = 76;

      for (let i = 0; i < count; i++) {
        const r = rivals[i];
        const y0 = yStart + i * (cardH + 10);
        this.drawMiniTowerCard(ctx, r, x0, y0, cardW, cardH);
      }
    } else {
      // Compact top strip on mobile screens
      const gap = 8;
      const cardW = Math.min(118, Math.floor((W - 24 - gap * (count - 1)) / count));
      const cardH = 86;
      const totalW = cardW * count + gap * (count - 1);
      const xStart = (W - totalW) / 2;
      const y0 = 64;

      for (let i = 0; i < count; i++) {
        this.drawMiniTowerCard(ctx, rivals[i], xStart + i * (cardW + gap), y0, cardW, cardH);
      }
    }
  }

  drawMiniTowerCard(ctx, tower, x, y, w, h) {
    ctx.save();
    // Card backdrop
    ctx.fillStyle = 'rgba(12, 24, 18, 0.72)';
    ctx.strokeStyle = tower.alive
      ? (tower.accentColor || 'rgba(205,226,145,0.4)')
      : 'rgba(248, 113, 113, 0.35)';
    ctx.lineWidth = 1.5;
    this.roundRect(ctx, x, y, w, h, 12);
    ctx.fill();
    ctx.stroke();

    // Clip to card interior for mini isometric tower
    ctx.save();
    this.roundRect(ctx, x + 2, y + 2, w - 4, h - 4, 10);
    ctx.clip();

    const miniScale = Math.min(w, h) / 290;
    const topLvl = tower.score || 0;
    const originX = x + w * 0.5;
    const originY = y + h * 0.66 + topLvl * BLOCK_HEIGHT * miniScale;

    const blocks = tower.blocks || [];
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i];
      if (b.level < topLvl - 14) continue;
      const cols = colorForLevel(tower.hueStart || 185, b.level);
      this.drawIsoBox(ctx, b, 1, cols, originX, originY, miniScale, tower.alive ? 0.95 : 0.45);
    }
    if (tower.alive && tower.moving) {
      const cols = colorForLevel(tower.hueStart || 185, tower.moving.level);
      this.drawIsoBox(ctx, tower.moving, 1, cols, originX, originY, miniScale, 0.9);
    }
    ctx.restore();

    // Header label + score badge
    ctx.fillStyle = '#eaf3ec';
    ctx.font = '700 11.5px Inter, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    const nameStr = String(tower.label || 'Gegner').slice(0, 12);
    ctx.fillText(nameStr, x + 9, y + 7);

    // Height score on top-right
    ctx.textAlign = 'right';
    ctx.fillStyle = tower.alive ? '#cde291' : '#fca5a5';
    ctx.font = '800 13px Inter, system-ui, sans-serif';
    ctx.fillText(String(tower.score || 0), x + w - 9, y + 6);

    if (!tower.alive) {
      ctx.font = '700 9.5px Inter, system-ui, sans-serif';
      ctx.fillStyle = 'rgba(252,165,165,0.9)';
      ctx.fillText('FERTIG', x + w - 9, y + h - 16);
    }
    ctx.restore();
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
