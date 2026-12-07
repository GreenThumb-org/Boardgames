// Wii-inspired glossy HTML5 Canvas Renderer for PosePop
// Renders the warm golden kaleidoscopic background, glossy silhouette bubbles,
// 3D-shaded Mii-inspired characters, pop effects, and the top-right 5-Pose Emote Wheel.

import { POSES, POSE_COUNT, wrapPoseIndex } from './poses.js';
import { PLAYER_COLORS } from './engine.js';

const DEG = Math.PI / 180;

function drawLimbChain(ctx, sx, sy, upperDeg, lowerDeg, len1, len2, width, color1, color2, endRadius) {
  const a1 = upperDeg * DEG;
  const ex = sx + Math.sin(a1) * len1;
  const ey = sy + Math.cos(a1) * len1;

  const a2 = (upperDeg + lowerDeg) * DEG;
  const fx = ex + Math.sin(a2) * len2;
  const fy = ey + Math.cos(a2) * len2;

  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Upper segment
  ctx.strokeStyle = color1;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.stroke();

  // Lower segment
  ctx.strokeStyle = color2;
  ctx.lineWidth = width * 0.9;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(fx, fy);
  ctx.stroke();

  // Hand or shoe
  ctx.fillStyle = color2;
  ctx.beginPath();
  ctx.arc(fx, fy, endRadius, 0, Math.PI * 2);
  ctx.fill();
}

/**
 * Draws a Mii-inspired character OR a clean silhouette cutout for any of the 5 poses.
 * `mode`: 'character' | 'silhouette'
 */
export function drawPoseFigure(ctx, {
  x,
  y,
  scale = 1,
  angleDeg = 0,
  poseIndex = 0,
  mode = 'character',
  palette = PLAYER_COLORS[0],
  silhouetteColor = '#1f1612',
  silhouetteOutline = '#ef4444',
  alpha = 1
}) {
  const pose = POSES[wrapPoseIndex(poseIndex)] || POSES[0];

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.translate(x, y);
  ctx.rotate(angleDeg * DEG);
  ctx.scale(scale, scale);

  const by = pose.bodyOffsetY || 0;

  if (mode === 'silhouette') {
    // Crisp dark cutout with glowing colored rim (just like Wii Play Pose Mii)
    const drawBody = (color, pad) => {
      // Legs
      drawLimbChain(ctx, -7, 11 + by, pose.leftLeg.upper, pose.leftLeg.lower, 16, 15, 7 + pad, color, color, 5 + pad * 0.4);
      drawLimbChain(ctx, 7, 11 + by, pose.rightLeg.upper, pose.rightLeg.lower, 16, 15, 7 + pad, color, color, 5 + pad * 0.4);
      // Arms
      drawLimbChain(ctx, -11, -9 + by, pose.leftArm.upper, pose.leftArm.lower, 15, 13, 6.5 + pad, color, color, 4.5 + pad * 0.4);
      drawLimbChain(ctx, 11, -9 + by, pose.rightArm.upper, pose.rightArm.lower, 15, 13, 6.5 + pad, color, color, 4.5 + pad * 0.4);
      // Torso
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(-12 - pad * 0.4, -14 + by - pad * 0.3, 24 + pad * 0.8, 28 + pad * 0.6, 11);
      ctx.fill();
      // Head
      ctx.beginPath();
      ctx.arc(0, -29 + by, 14 + pad * 0.45, 0, Math.PI * 2);
      ctx.fill();
    };

    drawBody(silhouetteOutline, 4.2);
    drawBody(silhouetteColor, 0);
    ctx.restore();
    return;
  }

  // Glossy 3D-shaded Wii Mii-style character
  // Soft shadow underneath
  ctx.fillStyle = 'rgba(80, 35, 0, 0.22)';
  ctx.beginPath();
  ctx.ellipse(3, 4 + by, 18, 24, 0, 0, Math.PI * 2);
  ctx.fill();

  const skin = '#ffe0c2';
  const pants = '#e2e8f0';
  const shoe = '#f8fafc';

  // Legs
  drawLimbChain(ctx, -7, 11 + by, pose.leftLeg.upper, pose.leftLeg.lower, 16, 15, 7.5, pants, shoe, 5.5);
  drawLimbChain(ctx, 7, 11 + by, pose.rightLeg.upper, pose.rightLeg.lower, 16, 15, 7.5, pants, shoe, 5.5);

  // Arms
  drawLimbChain(ctx, -11, -9 + by, pose.leftArm.upper, pose.leftArm.lower, 15, 13, 7, palette.shirt, skin, 4.8);
  drawLimbChain(ctx, 11, -9 + by, pose.rightArm.upper, pose.rightArm.lower, 15, 13, 7, palette.shirt, skin, 4.8);

  // Glossy Capsule Torso
  const torsoGrad = ctx.createLinearGradient(-13, -14 + by, 13, 14 + by);
  torsoGrad.addColorStop(0, palette.accent);
  torsoGrad.addColorStop(0.45, palette.shirt);
  torsoGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = torsoGrad;
  ctx.beginPath();
  ctx.roundRect(-12, -14 + by, 24, 28, 11);
  ctx.fill();

  // White specular highlight on torso
  ctx.fillStyle = 'rgba(255,255,255,0.32)';
  ctx.beginPath();
  ctx.ellipse(-4, -5 + by, 4, 9, -0.2, 0, Math.PI * 2);
  ctx.fill();

  // Glossy Head
  const headGrad = ctx.createRadialGradient(-4, -34 + by, 2, 0, -29 + by, 16);
  headGrad.addColorStop(0, '#fff4e6');
  headGrad.addColorStop(0.65, skin);
  headGrad.addColorStop(1, '#d4a373');
  ctx.fillStyle = headGrad;
  ctx.beginPath();
  ctx.arc(0, -29 + by, 14.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = 'rgba(120, 70, 30, 0.35)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Hair cap / bangs
  ctx.fillStyle = palette.hair || '#3b2618';
  ctx.beginPath();
  ctx.arc(0, -31 + by, 14.6, Math.PI * 1.04, Math.PI * 1.96);
  ctx.quadraticCurveTo(8, -34 + by, 0, -36 + by);
  ctx.quadraticCurveTo(-8, -34 + by, -14.2, -31 + by);
  ctx.fill();

  // Cute expressive eyes & smile
  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.ellipse(-4.8, -28 + by, 2.0, 2.6, 0, 0, Math.PI * 2);
  ctx.ellipse(4.8, -28 + by, 2.0, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  // Eye shine
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-5.4, -29 + by, 0.8, 0, Math.PI * 2);
  ctx.arc(4.2, -29 + by, 0.8, 0, Math.PI * 2);
  ctx.fill();

  // Rosy cheeks
  ctx.fillStyle = 'rgba(244, 114, 182, 0.32)';
  ctx.beginPath();
  ctx.arc(-8.5, -24.5 + by, 2.4, 0, Math.PI * 2);
  ctx.arc(8.5, -24.5 + by, 2.4, 0, Math.PI * 2);
  ctx.fill();

  // Cheerful smile
  ctx.strokeStyle = '#5c3a21';
  ctx.lineWidth = 1.7;
  ctx.beginPath();
  ctx.arc(0, -24.5 + by, 4.2, 0.15 * Math.PI, 0.85 * Math.PI);
  ctx.stroke();

  ctx.restore();
}

export class PosePopRenderer {
  constructor(mainCanvas, wheelCanvas) {
    this.canvas = mainCanvas;
    this.ctx = mainCanvas.getContext('2d');
    this.wheelCanvas = wheelCanvas;
    this.wCtx = wheelCanvas ? wheelCanvas.getContext('2d') : null;

    this.width = 960;
    this.height = 600;
    this.effects = []; // pop rings & floating score texts
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth;
    this.height = window.innerHeight;
    this.canvas.width = Math.floor(this.width * dpr);
    this.canvas.height = Math.floor(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (this.wheelCanvas && this.wCtx) {
      const ws = 176;
      this.wheelCanvas.width = ws * dpr;
      this.wheelCanvas.height = ws * dpr;
      this.wCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  addPopEffect(normX, normY, text, color = '#fde047') {
    const x = normX * this.width;
    const y = normY * this.height;
    this.effects.push({
      type: 'pop',
      x,
      y,
      text,
      color,
      life: 0.78,
      maxLife: 0.78
    });
  }

  addMissEffect(normX, normY) {
    this.effects.push({
      type: 'miss',
      x: normX * this.width,
      y: normY * this.height,
      text: 'VERPASST!',
      color: '#ef4444',
      life: 0.9,
      maxLife: 0.9
    });
  }

  _drawWiiGoldenBackground(ctx, timeSec) {
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.44;
    const maxR = Math.hypot(w, h) * 0.75;

    // Warm golden radial gradient inspired by Wii Play Pose Mii
    const bg = ctx.createRadialGradient(cx, cy, 18, cx, cy, maxR);
    bg.addColorStop(0, '#fff7d6');
    bg.addColorStop(0.28, '#ffcf56');
    bg.addColorStop(0.62, '#e88b25');
    bg.addColorStop(1, '#b8540b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Rotating kaleidoscopic mosaic rings
    ctx.save();
    ctx.translate(cx, cy);

    const petals = 16;
    for (let ring = 0; ring < 5; ring++) {
      const r = 75 + ring * 105 + ((timeSec * 28) % 105);
      const rot = timeSec * (ring % 2 === 0 ? 0.14 : -0.11);
      ctx.save();
      ctx.rotate(rot);
      ctx.fillStyle = ring % 2 === 0 ? 'rgba(255, 240, 170, 0.14)' : 'rgba(180, 75, 8, 0.12)';
      for (let i = 0; i < petals; i++) {
        const a = (i / petals) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(r - 36, 0);
        ctx.lineTo(r, -24);
        ctx.lineTo(r + 36, 0);
        ctx.lineTo(r, 24);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();
    }

    // Soft glowing sunbeams
    ctx.strokeStyle = 'rgba(255, 250, 210, 0.18)';
    ctx.lineWidth = 3;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + timeSec * 0.08;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 50, Math.sin(a) * 50);
      ctx.lineTo(Math.cos(a) * maxR, Math.sin(a) * maxR);
      ctx.stroke();
    }
    ctx.restore();

    // Soft bokeh light orbs
    for (let i = 0; i < 8; i++) {
      const ox = ((i * 197 + timeSec * 18) % (w + 160)) - 80;
      const oy = h * (0.2 + (i % 4) * 0.22) + Math.sin(timeSec * 0.9 + i) * 20;
      const rad = 26 + (i % 3) * 18;
      const orb = ctx.createRadialGradient(ox, oy, 2, ox, oy, rad);
      orb.addColorStop(0, 'rgba(255, 255, 235, 0.45)');
      orb.addColorStop(1, 'rgba(255, 230, 140, 0)');
      ctx.fillStyle = orb;
      ctx.beginPath();
      ctx.arc(ox, oy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawBubble(ctx, bubble, timeSec) {
    const unit = Math.min(this.width, this.height);
    const slotRadius = Math.max(44, Math.min(64, unit * 0.085));
    const bx = bubble.slots.reduce((acc, s) => acc + s.x, 0) / bubble.slots.length * this.width;
    const by = bubble.y * this.height;

    const anyMatched = bubble.slots.some((s) => s.matchedBy !== null);
    const pulse = 1 + Math.sin(timeSec * 5 + bubble.id) * 0.025;

    ctx.save();
    ctx.translate(bx, by);
    ctx.scale(pulse, pulse);

    if (bubble.slotCount === 2) {
      // Iconic Wii Play 2-slot rounded orange double-ring frame
      const span = Math.abs(bubble.slots[1].x - bubble.slots[0].x) * this.width;
      const frameW = span + slotRadius * 2 + 28;
      const frameH = slotRadius * 2 + 26;

      // Outer glossy orange halo
      ctx.strokeStyle = anyMatched ? '#fef08a' : '#ff9f1c';
      ctx.lineWidth = 6;
      ctx.fillStyle = 'rgba(255, 200, 90, 0.22)';
      ctx.beginPath();
      ctx.roundRect(-frameW * 0.5, -frameH * 0.5, frameW, frameH, frameH * 0.5);
      ctx.fill();
      ctx.stroke();

      // Inner dark bezel
      ctx.fillStyle = '#181c24';
      ctx.beginPath();
      ctx.roundRect(-frameW * 0.5 + 10, -frameH * 0.5 + 10, frameW - 20, frameH - 20, (frameH - 20) * 0.5);
      ctx.fill();
    } else {
      // Single-slot glossy Wii orange outer ring
      ctx.strokeStyle = anyMatched ? '#fef08a' : '#ff9f1c';
      ctx.lineWidth = 5;
      ctx.fillStyle = 'rgba(255, 210, 110, 0.25)';
      ctx.beginPath();
      ctx.arc(0, 0, slotRadius + 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Dark bezel
      ctx.fillStyle = '#181c24';
      ctx.beginPath();
      ctx.arc(0, 0, slotRadius + 5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Draw each individual white disc & silhouette cutout
    for (const slot of bubble.slots) {
      const sx = slot.x * this.width;
      const sy = slot.y * this.height;
      const poseInfo = POSES[wrapPoseIndex(slot.pose)];

      // White shiny bubble disc
      const discGrad = ctx.createRadialGradient(sx - slotRadius * 0.28, sy - slotRadius * 0.28, 4, sx, sy, slotRadius);
      discGrad.addColorStop(0, '#ffffff');
      discGrad.addColorStop(0.82, slot.matchedBy ? '#dcfce7' : '#f1f5f9');
      discGrad.addColorStop(1, slot.matchedBy ? '#86efac' : '#cbd5e1');

      ctx.fillStyle = discGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, slotRadius - 2, 0, Math.PI * 2);
      ctx.fill();

      // Pose silhouette cutout
      drawPoseFigure(ctx, {
        x: sx,
        y: sy + 4,
        scale: (slotRadius / 56) * 0.84,
        angleDeg: slot.angleDeg,
        poseIndex: slot.pose,
        mode: 'silhouette',
        silhouetteColor: slot.matchedBy ? '#15803d' : '#261a14',
        silhouetteOutline: slot.matchedBy ? '#4ade80' : poseInfo.color
      });

      // Small pose number pill at top of bubble so 5 poses are readable at a glance
      ctx.fillStyle = poseInfo.color;
      ctx.beginPath();
      ctx.arc(sx, sy - slotRadius + 10, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#0f172a';
      ctx.font = '800 11px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(poseInfo.key, sx, sy - slotRadius + 10.5);

      // Glossy reflection crescent
      ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
      ctx.beginPath();
      ctx.ellipse(sx - slotRadius * 0.35, sy - slotRadius * 0.35, slotRadius * 0.26, slotRadius * 0.12, -0.65, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  _drawEffects(ctx, dt) {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const e = this.effects[i];
      e.life -= dt;
      if (e.life <= 0) {
        this.effects.splice(i, 1);
        continue;
      }
      const t = 1 - e.life / e.maxLife;
      const alpha = Math.max(0, 1 - t);

      ctx.save();
      ctx.globalAlpha = alpha;

      if (e.type === 'pop') {
        ctx.strokeStyle = e.color;
        ctx.lineWidth = 5 * (1 - t);
        ctx.beginPath();
        ctx.arc(e.x, e.y, 28 + t * 76, 0, Math.PI * 2);
        ctx.stroke();

        // Sparkle stars
        for (let s = 0; s < 8; s++) {
          const a = (s / 8) * Math.PI * 2 + t * 1.5;
          const r = 24 + t * 68;
          ctx.fillStyle = s % 2 === 0 ? '#ffffff' : e.color;
          ctx.beginPath();
          ctx.arc(e.x + Math.cos(a) * r, e.y + Math.sin(a) * r, 5 * (1 - t), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.font = '800 24px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.75)';
      ctx.strokeText(e.text, e.x, e.y - t * 44);
      ctx.fillStyle = e.color;
      ctx.fillText(e.text, e.x, e.y - t * 44);
      ctx.restore();
    }
  }

  /**
   * Renders the top-right Emote-Style 5-Pose Wheel showing all 5 poses,
   * highlighting the active pose and clearly showing Prev (A/Q) and Next (D/E).
   */
  renderPoseWheel(currentPoseIndex) {
    if (!this.wCtx) return;
    const ctx = this.wCtx;
    const size = 176;
    const cx = size * 0.5;
    const cy = size * 0.5;
    const outerR = 78;
    const innerR = 26;

    ctx.clearRect(0, 0, size, size);

    const active = wrapPoseIndex(currentPoseIndex);
    const nextIdx = wrapPoseIndex(active + 1);
    const prevIdx = wrapPoseIndex(active - 1);

    // Outer Wii glossy backing
    ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
    ctx.beginPath();
    ctx.arc(cx, cy, outerR + 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 90, 12, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const step = (Math.PI * 2) / POSE_COUNT;
    const startOffset = -Math.PI * 0.5; // Pose 1 at top

    for (let i = 0; i < POSE_COUNT; i++) {
      const a0 = startOffset + i * step - step * 0.5;
      const a1 = a0 + step;
      const mid = (a0 + a1) * 0.5;
      const pose = POSES[i];
      const isSelected = i === active;
      const isNext = i === nextIdx;
      const isPrev = i === prevIdx;

      ctx.beginPath();
      ctx.arc(cx, cy, isSelected ? outerR + 3 : outerR - 1, a0 + 0.03, a1 - 0.03);
      ctx.arc(cx, cy, innerR, a1 - 0.03, a0 + 0.03, true);
      ctx.closePath();

      if (isSelected) {
        ctx.fillStyle = pose.color;
      } else if (isNext) {
        ctx.fillStyle = 'rgba(251, 191, 36, 0.34)';
      } else if (isPrev) {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
      } else {
        ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      }
      ctx.fill();

      ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.16)';
      ctx.lineWidth = isSelected ? 2.5 : 1.2;
      ctx.stroke();

      // Mini pose silhouette in wedge
      const iconR = (outerR + innerR) * 0.52;
      const ix = cx + Math.cos(mid) * iconR;
      const iy = cy + Math.sin(mid) * iconR;

      drawPoseFigure(ctx, {
        x: ix,
        y: iy + 3,
        scale: isSelected ? 0.38 : 0.31,
        angleDeg: 0,
        poseIndex: i,
        mode: 'silhouette',
        silhouetteColor: isSelected ? '#0f172a' : '#334155',
        silhouetteOutline: isSelected ? '#ffffff' : 'rgba(255,255,255,0.65)'
      });

      // Number badge on outer rim
      const numR = outerR - 10;
      const nx = cx + Math.cos(mid) * numR;
      const ny = cy + Math.sin(mid) * numR;
      ctx.font = '800 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isSelected ? '#0f172a' : '#475569';
      ctx.fillText(pose.key, nx, ny);

      // Next indicator arrow
      if (isNext) {
        ctx.fillStyle = '#b45309';
        ctx.font = '800 8px Inter, system-ui, sans-serif';
        ctx.fillText('NEXT', ix, iy + 18);
      }
    }

    // Center hub displaying active pose name
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.arc(cx, cy, innerR - 1, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = POSES[active].color;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.font = '800 10px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(POSES[active].name.toUpperCase(), cx, cy - 3);
    ctx.fillStyle = POSES[active].color;
    ctx.font = '700 8px Inter, system-ui, sans-serif';
    ctx.fillText(`#${POSES[active].key} / 5`, cx, cy + 9);
  }

  renderFrame({ timeSec, dt, bubbles, players, localId }) {
    const ctx = this.ctx;
    this._drawWiiGoldenBackground(ctx, timeSec);

    // Draw bubbles
    for (const b of bubbles) {
      this._drawBubble(ctx, b, timeSec);
    }

    // Draw players (remote first, local on top)
    const sorted = [...players].sort((a, b) => (a.id === localId ? 1 : b.id === localId ? -1 : 0));
    const unit = Math.min(this.width, this.height);
    const charScale = Math.max(0.85, Math.min(1.22, unit / 620));

    for (const p of sorted) {
      if (p.alive === false) continue;
      const px = p.x * this.width;
      const py = p.y * this.height;
      const palette = PLAYER_COLORS[(p.slot || 0) % PLAYER_COLORS.length];

      drawPoseFigure(ctx, {
        x: px,
        y: py,
        scale: charScale,
        angleDeg: p.angleDeg,
        poseIndex: p.pose,
        mode: 'character',
        palette,
        alpha: p.id === localId ? 1 : 0.88
      });

      // Player name pill below character
      if (players.length > 1) {
        ctx.save();
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        const label = p.name || 'Spieler';
        const tw = ctx.measureText(label).width + 14;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.beginPath();
        ctx.roundRect(px - tw * 0.5, py + 44 * charScale, tw, 20, 10);
        ctx.fill();
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, px, py + 44 * charScale + 10.5);
        ctx.restore();
      }
    }

    this._drawEffects(ctx, dt);
  }
}
