// Table Hockey – Arcade Ice Rink Canvas Renderer
// Renders frosted ice table, rink lines, face-off circles, rounded rails,
// LED goal pockets, puck trail, impact sparks, and 3D-shaded mallets.

import {
  RINK_W,
  RINK_H,
  GOAL_TOP,
  GOAL_BOTTOM,
  CORNER_R
} from './engine.js';

export class HockeyRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.width = 1000;
    this.height = 600;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

    this.trail = [];
    this.sparks = [];
    this.goalFlash = { side: -1, alpha: 0 };
    this.shake = 0;

    this.resize();
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(320, Math.floor(rect.width || window.innerWidth));
    this.height = Math.max(240, Math.floor(rect.height || window.innerHeight));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);

    // Fit 1000x600 rink cleanly with padding for rails & HUD
    const padX = 28;
    const padY = 26;
    const availW = Math.max(200, this.width - padX * 2);
    const availH = Math.max(150, this.height - padY * 2);
    this.scale = Math.min(availW / RINK_W, availH / RINK_H);
    this.offsetX = (this.width - RINK_W * this.scale) / 2;
    this.offsetY = (this.height - RINK_H * this.scale) / 2;
  }

  /**
   * Converts screen client coordinates to rink world coordinates (0..1000, 0..600).
   */
  clientToRink(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.offsetX) / this.scale,
      y: (sy - this.offsetY) / this.scale
    };
  }

  spawnSparks(x, y, color = '#e2f1ff', count = 10, speed = 260) {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = speed * (0.35 + Math.random() * 0.75);
      this.sparks.push({
        x, y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        life: 0.25 + Math.random() * 0.2,
        maxLife: 0.45,
        r: 2 + Math.random() * 2.5,
        color
      });
    }
  }

  triggerGoalFlash(scorerSide) {
    this.goalFlash = { side: scorerSide, alpha: 0.75 };
    this.shake = 12;
    const gx = scorerSide === 0 ? RINK_W : 0;
    const col = scorerSide === 0 ? '#38bdf8' : '#fb7185';
    this.spawnSparks(gx, RINK_H / 2, col, 26, 420);
  }

  resetEffects() {
    this.trail = [];
    this.sparks = [];
    this.goalFlash = { side: -1, alpha: 0 };
    this.shake = 0;
  }

  render(state, dt = 0.016) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // Outer dark arena backdrop
    ctx.fillStyle = '#0d1e18';
    ctx.fillRect(0, 0, this.width, this.height);

    // Update effects
    if (this.goalFlash.alpha > 0) this.goalFlash.alpha = Math.max(0, this.goalFlash.alpha - dt * 1.4);
    if (this.shake > 0) this.shake = Math.max(0, this.shake - dt * 36);

    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const sp = this.sparks[i];
      sp.x += sp.vx * dt;
      sp.y += sp.vy * dt;
      sp.vx *= 0.94;
      sp.vy *= 0.94;
      sp.life -= dt;
      if (sp.life <= 0) this.sparks.splice(i, 1);
    }

    if (state && state.puck) {
      const spd = Math.hypot(state.puck.vx, state.puck.vy);
      if (spd > 140 && state.pauseTimer <= 0) {
        this.trail.push({ x: state.puck.x, y: state.puck.y, a: Math.min(0.45, spd / 2000) });
        if (this.trail.length > 14) this.trail.shift();
      } else if (this.trail.length > 0) {
        this.trail.shift();
      }
    }

    ctx.save();
    const jx = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    const jy = this.shake > 0 ? (Math.random() - 0.5) * this.shake : 0;
    ctx.translate(this.offsetX + jx, this.offsetY + jy);
    ctx.scale(this.scale, this.scale);

    this.drawRink(ctx);

    if (state) {
      // Puck motion trail
      for (let i = 0; i < this.trail.length; i++) {
        const t = this.trail[i];
        const ratio = (i + 1) / this.trail.length;
        ctx.beginPath();
        ctx.arc(t.x, t.y, state.puck.r * (0.45 + ratio * 0.5), 0, Math.PI * 2);
        ctx.fillStyle = `rgba(250, 204, 21, ${(t.a * ratio * 0.55).toFixed(3)})`;
        ctx.fill();
      }

      // Sparks
      for (const sp of this.sparks) {
        ctx.globalAlpha = Math.max(0, sp.life / sp.maxLife);
        ctx.fillStyle = sp.color;
        ctx.beginPath();
        ctx.arc(sp.x, sp.y, sp.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;

      // Draw Puck
      this.drawPuck(ctx, state.puck);

      // Draw Mallets (Left = Cyan/Blue, Right = Coral/Red)
      this.drawMallet(ctx, state.mallets[0], '#38bdf8', '#0284c7', '#bae6fd');
      this.drawMallet(ctx, state.mallets[1], '#fb7185', '#be123c', '#fecdd3');
    }

    // Goal flash overlay
    if (this.goalFlash.alpha > 0.01) {
      ctx.save();
      this.roundRectPath(ctx, 0, 0, RINK_W, RINK_H, CORNER_R);
      ctx.clip();
      ctx.fillStyle = this.goalFlash.side === 0
        ? `rgba(56, 189, 248, ${(this.goalFlash.alpha * 0.25).toFixed(3)})`
        : `rgba(251, 113, 133, ${(this.goalFlash.alpha * 0.25).toFixed(3)})`;
      ctx.fillRect(0, 0, RINK_W, RINK_H);
      ctx.restore();
    }

    ctx.restore();
  }

  drawRink(ctx) {
    // Outer metallic bumper frame
    ctx.save();
    this.roundRectPath(ctx, -14, -14, RINK_W + 28, RINK_H + 28, CORNER_R + 12);
    ctx.fillStyle = '#19323f';
    ctx.fill();
    ctx.strokeStyle = '#365b6e';
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.restore();

    // Frosted ice table interior
    ctx.save();
    this.roundRectPath(ctx, 0, 0, RINK_W, RINK_H, CORNER_R);
    const iceGrad = ctx.createRadialGradient(RINK_W / 2, RINK_H / 2, 60, RINK_W / 2, RINK_H / 2, RINK_W * 0.65);
    iceGrad.addColorStop(0, '#132c3d');
    iceGrad.addColorStop(1, '#0b1c28');
    ctx.fillStyle = iceGrad;
    ctx.fill();
    ctx.clip();

    // Subtle air-table micro-dot texture
    ctx.fillStyle = 'rgba(186, 230, 253, 0.04)';
    for (let x = 50; x < RINK_W; x += 50) {
      for (let y = 50; y < RINK_H; y += 50) {
        ctx.fillRect(x - 1, y - 1, 2, 2);
      }
    }

    // Blue zone lines
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(RINK_W * 0.34, 0); ctx.lineTo(RINK_W * 0.34, RINK_H);
    ctx.moveTo(RINK_W * 0.66, 0); ctx.lineTo(RINK_W * 0.66, RINK_H);
    ctx.stroke();

    // Red center line
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.45)';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(RINK_W / 2, 0);
    ctx.lineTo(RINK_W / 2, RINK_H);
    ctx.stroke();

    // Center face-off circle
    ctx.strokeStyle = 'rgba(248, 113, 113, 0.42)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(RINK_W / 2, RINK_H / 2, 82, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = 'rgba(248, 113, 113, 0.55)';
    ctx.beginPath();
    ctx.arc(RINK_W / 2, RINK_H / 2, 10, 0, Math.PI * 2);
    ctx.fill();

    // 4 Corner face-off circles
    const dots = [[210, 150], [210, 450], [790, 150], [790, 450]];
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.16)';
    ctx.lineWidth = 3;
    for (const [dx, dy] of dots) {
      ctx.beginPath();
      ctx.arc(dx, dy, 46, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = 'rgba(186, 230, 253, 0.25)';
      ctx.beginPath();
      ctx.arc(dx, dy, 6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Left & Right Goal Creases
    ctx.fillStyle = 'rgba(56, 189, 248, 0.12)';
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.5)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, RINK_H / 2, 105, -Math.PI / 2, Math.PI / 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = 'rgba(251, 113, 133, 0.12)';
    ctx.strokeStyle = 'rgba(251, 113, 133, 0.5)';
    ctx.beginPath();
    ctx.arc(RINK_W, RINK_H / 2, 105, Math.PI / 2, -Math.PI / 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();

    // Crisp rink border rail
    ctx.save();
    this.roundRectPath(ctx, 0, 0, RINK_W, RINK_H, CORNER_R);
    ctx.strokeStyle = '#60889e';
    ctx.lineWidth = 6;
    ctx.stroke();
    ctx.restore();

    // Recessed Goal Slots (overwriting left/right rail in goal mouths)
    ctx.fillStyle = '#061017';
    ctx.fillRect(-16, GOAL_TOP, 20, GOAL_BOTTOM - GOAL_TOP);
    ctx.fillRect(RINK_W - 4, GOAL_TOP, 20, GOAL_BOTTOM - GOAL_TOP);

    // Glowing goal lines
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(0, GOAL_TOP);
    ctx.lineTo(0, GOAL_BOTTOM);
    ctx.stroke();

    ctx.strokeStyle = '#fb7185';
    ctx.beginPath();
    ctx.moveTo(RINK_W, GOAL_TOP);
    ctx.lineTo(RINK_W, GOAL_BOTTOM);
    ctx.stroke();

    // Metallic Goal Posts
    const posts = [[0, GOAL_TOP], [0, GOAL_BOTTOM], [RINK_W, GOAL_TOP], [RINK_W, GOAL_BOTTOM]];
    for (const [px, py] of posts) {
      ctx.beginPath();
      ctx.arc(px, py, 8, 0, Math.PI * 2);
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  drawPuck(ctx, p) {
    ctx.save();
    // Soft shadow
    ctx.beginPath();
    ctx.arc(p.x, p.y + 4, p.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.fill();

    // High-visibility arcade gold/amber puck
    const g = ctx.createRadialGradient(p.x - 6, p.y - 6, 3, p.x, p.y, p.r);
    g.addColorStop(0, '#fef08a');
    g.addColorStop(0.55, '#facc15');
    g.addColorStop(1, '#ca8a04');
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.strokeStyle = '#713f12';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Inner ring detail
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r * 0.58, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  drawMallet(ctx, m, mainCol, darkCol, rimCol) {
    ctx.save();
    // Drop shadow
    ctx.beginPath();
    ctx.arc(m.x, m.y + 5, m.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.44)';
    ctx.fill();

    // Outer pusher base
    const baseGrad = ctx.createRadialGradient(m.x - 9, m.y - 9, 5, m.x, m.y, m.r);
    baseGrad.addColorStop(0, rimCol);
    baseGrad.addColorStop(0.45, mainCol);
    baseGrad.addColorStop(1, darkCol);
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r, 0, Math.PI * 2);
    ctx.fillStyle = baseGrad;
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Recessed groove
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r * 0.66, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7, 18, 26, 0.35)';
    ctx.fill();

    // Raised ergonomic center grip knob
    const knobGrad = ctx.createRadialGradient(m.x - 4, m.y - 4, 2, m.x, m.y, m.r * 0.42);
    knobGrad.addColorStop(0, '#ffffff');
    knobGrad.addColorStop(0.35, rimCol);
    knobGrad.addColorStop(1, mainCol);
    ctx.beginPath();
    ctx.arc(m.x, m.y, m.r * 0.4, 0, Math.PI * 2);
    ctx.fillStyle = knobGrad;
    ctx.fill();
    ctx.strokeStyle = darkCol;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  roundRectPath(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
