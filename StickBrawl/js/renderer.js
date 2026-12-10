// StickBrawl – Ultra-Crisp Landfall-Inspired Canvas2D Renderer
// Features dynamic auto-zoom framing camera, articulated stickmen + leader crown,
// 10 distinct weapon visuals, destructible cracked blocks, ragdolls, snakes, lasers & explosions.

import { WORLD_W, WORLD_H } from './levels.js';
import { WEAPONS } from './weapons.js';

export class StickBrawlRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = 1200;
    this.height = 680;

    // Smooth framing camera
    this.camX = WORLD_W * 0.5;
    this.camY = WORLD_H * 0.5;
    this.camZoom = 1.0;
    this.shake = 0;
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  addShake(amount) {
    this.shake = Math.min(24, this.shake + amount);
  }

  /**
   * Converts screen (clientX, clientY) to world coordinates for accurate mouse aiming.
   */
  screenToWorld(sx, sy) {
    const wx = (sx - this.width * 0.5) / this.camZoom + this.camX;
    const wy = (sy - this.height * 0.5) / this.camZoom + this.camY;
    return { x: wx, y: wy };
  }

  _updateCamera(players, dt) {
    const baseScale = Math.min(this.width / WORLD_W, this.height / WORLD_H);
    const alive = players.filter((p) => p.alive);

    let targetX = WORLD_W * 0.5;
    let targetY = WORLD_H * 0.48;
    let targetZoom = baseScale * 0.96;

    if (alive.length > 0) {
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const p of alive) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
      const spanX = Math.max(460, (maxX - minX) + 340);
      const spanY = Math.max(300, (maxY - minY) + 260);
      const fitZoom = Math.min(this.width / spanX, this.height / spanY);
      targetZoom = Math.max(baseScale * 0.92, Math.min(baseScale * 1.38, fitZoom));
      targetX = (minX + maxX) * 0.5;
      targetY = (minY + maxY) * 0.5;
      // Gently pull toward center so edges stay framed
      targetX = targetX * 0.65 + (WORLD_W * 0.5) * 0.35;
      targetY = targetY * 0.65 + (WORLD_H * 0.48) * 0.35;
    }

    const lerp = Math.min(1, dt * 6);
    this.camX += (targetX - this.camX) * lerp;
    this.camY += (targetY - this.camY) * lerp;
    this.camZoom += (targetZoom - this.camZoom) * lerp;
    this.shake = Math.max(0, this.shake - dt * 42);
  }

  _drawStickman(ctx, p, nowMs, isLeader) {
    const col = p.hitFlash > 0 ? '#ffffff' : p.color;
    const isBlocking = nowMs < p.blockingUntil;

    ctx.save();
    ctx.translate(p.x, p.y);

    // Leader crown above head
    if (isLeader) {
      ctx.fillStyle = '#facc15';
      ctx.strokeStyle = '#854d0e';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-8, -32);
      ctx.lineTo(-9, -41);
      ctx.lineTo(-3, -36);
      ctx.lineTo(0, -43);
      ctx.lineTo(3, -36);
      ctx.lineTo(9, -41);
      ctx.lineTo(8, -32);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Blocking / Parry golden-cyan shield aura
    if (isBlocking) {
      ctx.strokeStyle = '#38bdf8';
      ctx.fillStyle = 'rgba(56, 189, 248, 0.22)';
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      ctx.arc(0, -2, 32, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Legs (animated running or airborne tuck)
    const swing = p.grounded ? Math.sin(p.walkPhase) * 11 : 6;
    ctx.lineWidth = 5;
    ctx.beginPath();
    // Left leg
    ctx.moveTo(0, 6);
    ctx.lineTo(-5 + swing * 0.5, 16);
    ctx.lineTo(-7 + swing, 24);
    // Right leg
    ctx.moveTo(0, 6);
    ctx.lineTo(5 - swing * 0.5, 16);
    ctx.lineTo(7 - swing, 24);
    ctx.stroke();

    // Torso
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(0, -12);
    ctx.lineTo(0, 7);
    ctx.stroke();

    // Head
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(0, -20, 8.5, 0, Math.PI * 2);
    ctx.fill();
    // Expressive glowing eyes facing aim direction
    ctx.fillStyle = '#0f172a';
    const ex = p.facing * 3.5;
    ctx.beginPath();
    ctx.arc(ex, -21, 1.8, 0, Math.PI * 2);
    ctx.fill();

    // Aiming arm + held weapon
    const cos = Math.cos(p.aimAngle);
    const sin = Math.sin(p.aimAngle);
    const punchReach = p.meleeAnim > 0 ? 14 : 0;
    const handX = cos * (17 + punchReach);
    const handY = -7 + sin * (17 + punchReach);

    ctx.strokeStyle = col;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.moveTo(0, -8);
    ctx.lineTo(handX, handY);
    // Back balance arm
    ctx.moveTo(0, -8);
    ctx.lineTo(-p.facing * 11, 2);
    ctx.stroke();

    // Draw equipped weapon
    if (p.weaponId && p.weaponId !== 'fists') {
      const w = WEAPONS[p.weaponId];
      ctx.save();
      ctx.translate(handX, handY);
      ctx.rotate(p.aimAngle);
      if (p.weaponId === 'katana') {
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 4;
        ctx.beginPath(); ctx.moveTo(-4, 0); ctx.lineTo(34, -4); ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(2, 0); ctx.lineTo(32, -3.5); ctx.stroke();
      } else if (p.weaponId === 'rocket') {
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-6, -5, 28, 10);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(18, -6, 6, 12);
      } else if (p.weaponId === 'railgun') {
        ctx.fillStyle = '#a78bfa';
        ctx.fillRect(-4, -4, 30, 8);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(4, -1.5, 22, 3);
      } else if (p.weaponId === 'minigun') {
        ctx.fillStyle = '#facc15';
        ctx.fillRect(-4, -5, 24, 10);
        ctx.fillStyle = '#334155';
        ctx.fillRect(18, -4, 10, 8);
      } else {
        ctx.fillStyle = w?.color || '#cbd5e1';
        ctx.fillRect(-3, -3.5, 18, 7);
      }
      ctx.restore();
    }

    // Compact HP bar above head (shown when damaged)
    if (p.hp < 100) {
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fillRect(-16, -35, 32, 4.5);
      ctx.fillStyle = p.hp > 40 ? '#4ade80' : '#ef4444';
      ctx.fillRect(-16, -35, 32 * Math.max(0, p.hp / 100), 4.5);
    }

    // Double-jump pip dots right below feet (clearly shows 0, 1 or 2 jumps ready!)
    const jLeft = typeof p.jumpsLeft === 'number' ? p.jumpsLeft : 0;
    for (let j = 0; j < 2; j++) {
      const px = j === 0 ? -5 : 5;
      const py = 31;
      ctx.beginPath();
      ctx.arc(px, py, 2.7, 0, Math.PI * 2);
      if (j < jLeft) {
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.9;
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.45)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  _drawRagdoll(ctx, r) {
    ctx.save();
    ctx.translate(r.x, r.y);
    ctx.rotate(r.angle);
    ctx.globalAlpha = Math.min(1, r.life);
    ctx.strokeStyle = r.color;
    ctx.fillStyle = r.color;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, -12); ctx.lineTo(0, 8);
    ctx.moveTo(0, -6); ctx.lineTo(-15, -14);
    ctx.moveTo(0, -6); ctx.lineTo(15, -2);
    ctx.moveTo(0, 8); ctx.lineTo(-12, 22);
    ctx.moveTo(0, 8); ctx.lineTo(14, 20);
    ctx.stroke();
    ctx.beginPath(); ctx.arc(0, -19, 8, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }

  render(engine, dt, nowMs) {
    const players = Array.from(engine.players.values());
    this._updateCamera(players, dt);

    const ctx = this.ctx;
    const lvl = engine.levelDef;

    // 1. Background gradient
    const bg = ctx.createLinearGradient(0, 0, 0, this.height);
    bg.addColorStop(0, lvl.bgTop);
    bg.addColorStop(1, lvl.bgBot);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    const sx = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;
    const sy = this.shake > 0.2 ? (Math.random() - 0.5) * this.shake : 0;

    ctx.save();
    ctx.translate(this.width * 0.5 + sx, this.height * 0.5 + sy);
    ctx.scale(this.camZoom, this.camZoom);
    ctx.translate(-this.camX, -this.camY);

    // 2. Lava floor (if arena has lavaY)
    if (lvl.lavaY) {
      const lavaGrad = ctx.createLinearGradient(0, lvl.lavaY, 0, lvl.lavaY + 90);
      lavaGrad.addColorStop(0, '#fb923c');
      lavaGrad.addColorStop(0.4, '#ef4444');
      lavaGrad.addColorStop(1, '#7f1d1d');
      ctx.fillStyle = lavaGrad;
      ctx.fillRect(-100, lvl.lavaY, WORLD_W + 200, 140);
    }

    // 3. Platforms (solid, destructible with cracks, ice with sheen, moving)
    for (const plat of engine.platforms) {
      if (plat.destroyed) continue;
      if (plat.ice) {
        ctx.fillStyle = '#38bdf8';
        ctx.strokeStyle = '#e0f2fe';
      } else if (plat.destructible) {
        ctx.fillStyle = '#b45309';
        ctx.strokeStyle = '#fb923c';
      } else if (plat.moveAxis) {
        ctx.fillStyle = '#0f766e';
        ctx.strokeStyle = '#5eead4';
      } else {
        ctx.fillStyle = '#334155';
        ctx.strokeStyle = lvl.accent;
      }
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.roundRect(plat.x, plat.y, plat.w, plat.h, 5);
      ctx.fill();
      ctx.stroke();

      // Cracks on damaged destructible blocks
      if (plat.destructible && plat.hp < plat.maxHp) {
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(plat.x + plat.w * 0.3, plat.y);
        ctx.lineTo(plat.x + plat.w * 0.5, plat.y + plat.h * 0.6);
        ctx.lineTo(plat.x + plat.w * 0.72, plat.y + plat.h);
        ctx.stroke();
      }
    }

    // 4. Bounce pads
    for (const pad of lvl.bouncePads || []) {
      ctx.fillStyle = '#34d399';
      ctx.strokeStyle = '#a7f3d0';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(pad.x, pad.y, pad.w, pad.h, 6);
      ctx.fill();
      ctx.stroke();
    }

    // 5. Periodic Laser hazards
    for (const las of lvl.lasers || []) {
      const cycle = (engine.roundTimer + (las.phaseOffset || 0)) % las.periodSec;
      const active = cycle < las.activeSec;
      const warning = cycle > las.periodSec - 0.85;
      if (active) {
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.38)';
        ctx.lineWidth = 20;
        ctx.beginPath(); ctx.moveTo(las.x1, las.y1); ctx.lineTo(las.x2, las.y2); ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 5;
        ctx.beginPath(); ctx.moveTo(las.x1, las.y1); ctx.lineTo(las.x2, las.y2); ctx.stroke();
      } else if (warning) {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.7)';
        ctx.setLineDash([8, 8]);
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.moveTo(las.x1, las.y1); ctx.lineTo(las.x2, las.y2); ctx.stroke();
        ctx.setLineDash([]);
      }
      // Emitter cap
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(las.x1 - 12, las.y1 - 10, 24, 12);
    }

    // 6. Weapon drops (with gentle parachute & glow aura while floating down!)
    for (const dr of engine.drops) {
      const w = WEAPONS[dr.weaponId];
      ctx.save();
      ctx.translate(dr.x, dr.y);

      if (dr.isSkyDrop && !dr.grounded) {
        // Parachute strings
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-14, -24); ctx.lineTo(-4, -7);
        ctx.moveTo(0, -26);   ctx.lineTo(0, -7);
        ctx.moveTo(14, -24);  ctx.lineTo(4, -7);
        ctx.stroke();
        // Parachute canopy
        ctx.fillStyle = w?.color || '#38bdf8';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(0, -23, 15, Math.PI, 0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      const pulse = 1 + Math.sin(nowMs * 0.008) * 0.12;
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.beginPath(); ctx.arc(0, 0, 17 * pulse, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = w?.color || '#ffffff';
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(-13, -7, 26, 14, 5); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = '800 10px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(w?.name || '', 0, dr.isSkyDrop && !dr.grounded ? -42 : -14);
      ctx.restore();
    }

    // 7. Determine leader for crown
    let maxWins = 0;
    for (const p of players) if (p.wins > maxWins) maxWins = p.wins;

    // 8. Stickmen & Ragdolls
    for (const r of engine.ragdolls) this._drawRagdoll(ctx, r);
    for (const p of players) {
      if (!p.alive) continue;
      this._drawStickman(ctx, p, nowMs, maxWins > 0 && p.wins === maxWins);
    }

    // 9. Projectiles
    for (const pr of engine.projectiles) {
      if (pr.kind === 'snake') {
        ctx.strokeStyle = '#22c55e';
        ctx.lineWidth = 5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        for (let k = 0; k < 5; k++) {
          const sxp = pr.x - Math.sign(pr.vx || 1) * k * 7;
          const syp = pr.y + Math.sin(pr.phase + k * 1.1) * 5;
          if (k === 0) ctx.moveTo(sxp, syp);
          else ctx.lineTo(sxp, syp);
        }
        ctx.stroke();
      } else if (pr.kind === 'disc') {
        ctx.fillStyle = '#ec4899';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 2.5;
        ctx.beginPath(); ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      } else if (pr.kind === 'rocket') {
        ctx.save();
        ctx.translate(pr.x, pr.y);
        ctx.rotate(Math.atan2(pr.vy, pr.vx));
        ctx.fillStyle = '#ef4444';
        ctx.fillRect(-10, -4, 18, 8);
        ctx.fillStyle = '#facc15';
        ctx.beginPath(); ctx.arc(-11, 0, 5, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      } else {
        ctx.fillStyle = '#fef08a';
        ctx.beginPath(); ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2); ctx.fill();
      }
    }

    // 10. Railgun beams & Melee slashes
    for (const b of engine.beams) {
      const a = Math.max(0, b.life / b.maxLife);
      ctx.save();
      ctx.globalAlpha = a;
      if (b.kind === 'railgun') {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 14 * a;
        ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 4 * a;
        ctx.beginPath(); ctx.moveTo(b.x1, b.y1); ctx.lineTo(b.x2, b.y2); ctx.stroke();
      } else if (b.kind === 'slash') {
        ctx.strokeStyle = b.color;
        ctx.lineWidth = 6 * a;
        ctx.beginPath();
        ctx.arc(b.x, b.y, b.range * 0.72, b.angle - 0.85, b.angle + 0.85);
        ctx.stroke();
      } else if (b.kind === 'jump_ring') {
        const t = 1 - a;
        ctx.strokeStyle = b.color || '#ffffff';
        ctx.lineWidth = 3.5 * a;
        ctx.beginPath();
        ctx.ellipse(b.x, b.y, 10 + t * 22, 4 + t * 7, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 11. Explosions & Debris
    for (const ex of engine.explosions) {
      const t = 1 - ex.life / ex.maxLife;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t);
      ctx.fillStyle = '#fb923c';
      ctx.beginPath(); ctx.arc(ex.x, ex.y, ex.radius * (0.35 + t * 0.75), 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 6 * (1 - t);
      ctx.stroke();
      ctx.restore();
    }

    for (const d of engine.debris) {
      ctx.fillStyle = d.color;
      ctx.fillRect(d.x - d.size * 0.5, d.y - d.size * 0.5, d.size, d.size);
    }

    ctx.restore();
  }
}
