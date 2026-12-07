// Wii Play Motion–inspired 3D Perspective Tube Renderer for PosePop
// Renders the receding golden kaleidoscopic tunnel, approaching pose-cutout gates,
// 3D-shaded Mii-style characters with rotation indicator, and the top-right 5-Pose Wheel.

import { POSES, POSE_COUNT, wrapPoseIndex, isPoseMatch, angleDiffDeg } from './poses.js';
import { PLAYER_COLORS, GATE_POSITION_TOLERANCE, GATE_ANGLE_TOLERANCE } from './engine.js';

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

  ctx.strokeStyle = color1;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(sx, sy);
  ctx.lineTo(ex, ey);
  ctx.stroke();

  ctx.strokeStyle = color2;
  ctx.lineWidth = width * 0.9;
  ctx.beginPath();
  ctx.moveTo(ex, ey);
  ctx.lineTo(fx, fy);
  ctx.stroke();

  ctx.fillStyle = color2;
  ctx.beginPath();
  ctx.arc(fx, fy, endRadius, 0, Math.PI * 2);
  ctx.fill();
}

export function drawPoseFigure(ctx, {
  x,
  y,
  scale = 1,
  angleDeg = 0,
  poseIndex = 0,
  mode = 'character',
  palette = PLAYER_COLORS[0],
  silhouetteColor = '#211510',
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
    const drawBody = (color, pad) => {
      drawLimbChain(ctx, -7, 11 + by, pose.leftLeg.upper, pose.leftLeg.lower, 16, 15, 7 + pad, color, color, 5 + pad * 0.4);
      drawLimbChain(ctx, 7, 11 + by, pose.rightLeg.upper, pose.rightLeg.lower, 16, 15, 7 + pad, color, color, 5 + pad * 0.4);
      drawLimbChain(ctx, -11, -9 + by, pose.leftArm.upper, pose.leftArm.lower, 15, 13, 6.5 + pad, color, color, 4.5 + pad * 0.4);
      drawLimbChain(ctx, 11, -9 + by, pose.rightArm.upper, pose.rightArm.lower, 15, 13, 6.5 + pad, color, color, 4.5 + pad * 0.4);
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(-12 - pad * 0.4, -14 + by - pad * 0.3, 24 + pad * 0.8, 28 + pad * 0.6, 11);
      ctx.fill();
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
  ctx.fillStyle = 'rgba(80, 35, 0, 0.24)';
  ctx.beginPath();
  ctx.ellipse(3, 5 + by, 18, 24, 0, 0, Math.PI * 2);
  ctx.fill();

  const skin = '#ffe0c2';
  const pants = '#e2e8f0';
  const shoe = '#f8fafc';

  drawLimbChain(ctx, -7, 11 + by, pose.leftLeg.upper, pose.leftLeg.lower, 16, 15, 7.5, pants, shoe, 5.5);
  drawLimbChain(ctx, 7, 11 + by, pose.rightLeg.upper, pose.rightLeg.lower, 16, 15, 7.5, pants, shoe, 5.5);
  drawLimbChain(ctx, -11, -9 + by, pose.leftArm.upper, pose.leftArm.lower, 15, 13, 7, palette.shirt, skin, 4.8);
  drawLimbChain(ctx, 11, -9 + by, pose.rightArm.upper, pose.rightArm.lower, 15, 13, 7, palette.shirt, skin, 4.8);

  const torsoGrad = ctx.createLinearGradient(-13, -14 + by, 13, 14 + by);
  torsoGrad.addColorStop(0, palette.accent);
  torsoGrad.addColorStop(0.45, palette.shirt);
  torsoGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = torsoGrad;
  ctx.beginPath();
  ctx.roundRect(-12, -14 + by, 24, 28, 11);
  ctx.fill();

  ctx.fillStyle = 'rgba(255,255,255,0.34)';
  ctx.beginPath();
  ctx.ellipse(-4, -5 + by, 4, 9, -0.2, 0, Math.PI * 2);
  ctx.fill();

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

  ctx.fillStyle = palette.hair || '#3b2618';
  ctx.beginPath();
  ctx.arc(0, -31 + by, 14.6, Math.PI * 1.04, Math.PI * 1.96);
  ctx.quadraticCurveTo(8, -34 + by, 0, -36 + by);
  ctx.quadraticCurveTo(-8, -34 + by, -14.2, -31 + by);
  ctx.fill();

  ctx.fillStyle = '#1e293b';
  ctx.beginPath();
  ctx.ellipse(-4.8, -28 + by, 2.0, 2.6, 0, 0, Math.PI * 2);
  ctx.ellipse(4.8, -28 + by, 2.0, 2.6, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(-5.4, -29 + by, 0.8, 0, Math.PI * 2);
  ctx.arc(4.2, -29 + by, 0.8, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(244, 114, 182, 0.32)';
  ctx.beginPath();
  ctx.arc(-8.5, -24.5 + by, 2.4, 0, Math.PI * 2);
  ctx.arc(8.5, -24.5 + by, 2.4, 0, Math.PI * 2);
  ctx.fill();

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
    this.effects = [];
    this.bonkFlash = 0;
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

  triggerPassEffect(normX, normY, text) {
    this.effects.push({
      type: 'pass',
      x: normX * this.width,
      y: normY * this.height,
      text,
      color: '#fef08a',
      life: 0.85,
      maxLife: 0.85
    });
  }

  triggerBonkEffect(normX, normY) {
    this.bonkFlash = 0.45;
    this.effects.push({
      type: 'bonk',
      x: normX * this.width,
      y: normY * this.height,
      text: 'BONK!',
      color: '#ef4444',
      life: 0.9,
      maxLife: 0.9
    });
  }

  _projectScale(z) {
    // At z = 1.0 (deep tunnel): ~0.12; at z = 0.0 (player plane): 1.0; at z < 0: zooms past camera
    const clampedZ = Math.max(-0.22, z);
    return 0.25 / (0.25 + clampedZ * 1.85);
  }

  _drawGoldenPerspectiveTube(ctx, distance, timeSec) {
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.44;
    const maxR = Math.hypot(w, h) * 0.78;

    // Warm golden radial glow from the vanishing point of the tube
    const bg = ctx.createRadialGradient(cx, cy, 12, cx, cy, maxR);
    bg.addColorStop(0, '#fffbe0');
    bg.addColorStop(0.2, '#ffd86b');
    bg.addColorStop(0.55, '#e88b25');
    bg.addColorStop(1, '#9e4306');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // Receding 3D tunnel rings rushing toward camera
    const ringCount = 9;
    const scroll = (distance * 0.08) % 1;
    const petals = 14;

    ctx.save();
    ctx.translate(cx, cy);

    for (let i = ringCount - 1; i >= 0; i--) {
      const z = (i + (1 - scroll)) / ringCount; // 0..1
      const p = this._projectScale(z);
      const r = maxR * 0.72 * p;
      const alpha = Math.min(0.32, (1 - z) * 0.36);

      // Kaleidoscopic diamond ring
      ctx.save();
      ctx.rotate(timeSec * 0.1 + i * 0.15);
      ctx.fillStyle = i % 2 === 0
        ? `rgba(255, 244, 180, ${alpha})`
        : `rgba(160, 62, 6, ${alpha * 0.85})`;
      for (let k = 0; k < petals; k++) {
        const a = (k / petals) * Math.PI * 2;
        ctx.save();
        ctx.rotate(a);
        ctx.beginPath();
        ctx.moveTo(r * 0.78, 0);
        ctx.lineTo(r * 0.96, -r * 0.14);
        ctx.lineTo(r * 1.12, 0);
        ctx.lineTo(r * 0.96, r * 0.14);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
      ctx.restore();

      // Subtle glowing tunnel rib circle
      ctx.strokeStyle = `rgba(255, 232, 160, ${alpha * 0.9})`;
      ctx.lineWidth = Math.max(1, 3.2 * p);
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Perspective speed-rails stretching from vanishing center to viewport edges (just like Wii screenshot!)
    const railAngles = [-2.55, -0.59, 0.52, 2.62, -1.9, -1.24, 1.15, 1.98];
    for (const a of railAngles) {
      const grad = ctx.createLinearGradient(0, 0, Math.cos(a) * maxR, Math.sin(a) * maxR);
      grad.addColorStop(0, 'rgba(255, 252, 220, 0.05)');
      grad.addColorStop(0.4, 'rgba(255, 225, 130, 0.35)');
      grad.addColorStop(1, 'rgba(255, 245, 200, 0.6)');
      ctx.strokeStyle = grad;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 28, Math.sin(a) * 28);
      ctx.lineTo(Math.cos(a) * maxR, Math.sin(a) * maxR);
      ctx.stroke();
    }

    ctx.restore();
  }

  _drawApproachingGate(ctx, gate, localPlayer, isNextGate) {
    const w = this.width;
    const h = this.height;
    const cx = w * 0.5;
    const cy = h * 0.44;

    const p = this._projectScale(gate.z);
    if (p <= 0.04) return;

    // Fade in smoothly from distance, fade out smoothly after passing player
    let alpha = 1;
    if (gate.z > 0.78) alpha = Math.max(0, (1 - gate.z) / 0.22);
    else if (gate.z < 0) alpha = Math.max(0, 1 + gate.z / 0.25);

    const unit = Math.min(w, h);
    const baseHoleR = Math.max(54, Math.min(76, unit * 0.11));
    const holeR = baseHoleR * p;

    // Compute projected hole screen centers
    const projHoles = gate.holes.map((hole) => ({
      hole,
      sx: cx + (hole.x * w - cx) * p,
      sy: cy + (hole.y * h - cy) * p,
      matched: isNextGate && localPlayer?.alive && isPoseMatch(localPlayer, hole, GATE_POSITION_TOLERANCE, GATE_ANGLE_TOLERANCE)
    }));

    const anyMatched = projHoles.some((ph) => ph.matched);

    ctx.save();
    ctx.globalAlpha = alpha;

    // Frame color reflects pass/bonk/live-alignment state
    const frameStroke = gate.outcome === 'pass'
      ? '#4ade80'
      : gate.outcome === 'bonk'
        ? '#ef4444'
        : anyMatched
          ? '#4ade80'
          : '#ff9f1c';

    // Draw the iconic rounded orange double-ring barrier frame connecting the hole(s)
    const minX = Math.min(...projHoles.map((ph) => ph.sx));
    const maxX = Math.max(...projHoles.map((ph) => ph.sx));
    const midY = projHoles[0].sy;
    const frameW = (maxX - minX) + holeR * 2 + 26 * p;
    const frameH = holeR * 2 + 26 * p;
    const frameX = (minX + maxX) * 0.5 - frameW * 0.5;
    const frameY = midY - frameH * 0.5;

    // Side anchor rails connecting gate to tunnel walls (Wii Play Motion look!)
    ctx.strokeStyle = 'rgba(255, 224, 130, 0.55)';
    ctx.lineWidth = Math.max(2, 6 * p);
    ctx.beginPath();
    ctx.moveTo(frameX, midY);
    ctx.lineTo(0, midY + (midY - cy) * 0.35);
    ctx.moveTo(frameX + frameW, midY);
    ctx.lineTo(w, midY + (midY - cy) * 0.35);
    ctx.stroke();

    // Outer glossy rounded frame
    ctx.fillStyle = anyMatched ? 'rgba(74, 222, 128, 0.22)' : 'rgba(255, 184, 70, 0.28)';
    ctx.strokeStyle = frameStroke;
    ctx.lineWidth = Math.max(2, 6 * p);
    ctx.beginPath();
    ctx.roundRect(frameX, frameY, frameW, frameH, frameH * 0.5);
    ctx.fill();
    ctx.stroke();

    // Dark inner bezel (like Wii screenshot)
    const pad = 9 * p;
    ctx.fillStyle = '#151922';
    ctx.beginPath();
    ctx.roundRect(frameX + pad, frameY + pad, frameW - pad * 2, frameH - pad * 2, (frameH - pad * 2) * 0.5);
    ctx.fill();

    // Draw each cutout hole inside the gate
    for (const ph of projHoles) {
      const { hole, sx, sy, matched } = ph;
      const poseInfo = POSES[wrapPoseIndex(hole.pose)];

      // White glowing hole disc
      const discGrad = ctx.createRadialGradient(sx - holeR * 0.25, sy - holeR * 0.25, 2, sx, sy, holeR);
      discGrad.addColorStop(0, '#ffffff');
      discGrad.addColorStop(0.84, matched ? '#dcfce7' : '#f1f5f9');
      discGrad.addColorStop(1, matched ? '#86efac' : '#cbd5e1');

      ctx.fillStyle = discGrad;
      ctx.beginPath();
      ctx.arc(sx, sy, holeR - 2 * p, 0, Math.PI * 2);
      ctx.fill();

      // Rotated head-direction marker triangle on rim so players immediately see the required turn angle!
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(hole.angleDeg * DEG);
      ctx.fillStyle = matched ? '#16a34a' : poseInfo.color;
      ctx.beginPath();
      ctx.moveTo(0, -holeR + 3 * p);
      ctx.lineTo(-7 * p, -holeR + 14 * p);
      ctx.lineTo(7 * p, -holeR + 14 * p);
      ctx.closePath();
      ctx.fill();
      ctx.restore();

      // Cutout silhouette inside the hole
      drawPoseFigure(ctx, {
        x: sx,
        y: sy + 4 * p,
        scale: (holeR / 62) * 0.9,
        angleDeg: hole.angleDeg,
        poseIndex: hole.pose,
        mode: 'silhouette',
        silhouetteColor: matched ? '#15803d' : '#261812',
        silhouetteOutline: matched ? '#4ade80' : poseInfo.color
      });

      // Small pose number pill at bottom of hole
      if (p > 0.26) {
        const badgeR = Math.max(8, 11 * p);
        ctx.fillStyle = poseInfo.color;
        ctx.beginPath();
        ctx.arc(sx, sy + holeR - badgeR * 0.9, badgeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#0f172a';
        ctx.font = `800 ${Math.round(badgeR * 1.15)}px Inter, system-ui, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(poseInfo.key, sx, sy + holeR - badgeR * 0.85);
      }
    }

    ctx.restore();
  }

  _drawPlayerAngleRing(ctx, px, py, radius, angleDeg, angleMatches) {
    ctx.save();
    ctx.translate(px, py);

    // Subtle circular rotation guide
    ctx.strokeStyle = angleMatches ? 'rgba(74, 222, 128, 0.85)' : 'rgba(255, 255, 255, 0.55)';
    ctx.lineWidth = angleMatches ? 3.5 : 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rotating pointer needle showing player's current head orientation
    ctx.rotate(angleDeg * DEG);
    ctx.fillStyle = angleMatches ? '#4ade80' : '#38bdf8';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(0, -radius - 10);
    ctx.lineTo(-7, -radius + 2);
    ctx.lineTo(7, -radius + 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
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

      if (e.type === 'pass') {
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 6 * (1 - t);
        ctx.beginPath();
        ctx.arc(e.x, e.y, 40 + t * 95, 0, Math.PI * 2);
        ctx.stroke();
      }

      ctx.font = '900 28px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = 6;
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.8)';
      ctx.strokeText(e.text, e.x, e.y - 35 - t * 48);
      ctx.fillStyle = e.color;
      ctx.fillText(e.text, e.x, e.y - 35 - t * 48);
      ctx.restore();
    }

    if (this.bonkFlash > 0) {
      this.bonkFlash = Math.max(0, this.bonkFlash - dt);
      ctx.fillStyle = `rgba(239, 68, 68, ${this.bonkFlash * 0.45})`;
      ctx.fillRect(0, 0, this.width, this.height);
    }
  }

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

    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.beginPath();
    ctx.arc(cx, cy, outerR + 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = 'rgba(180, 90, 12, 0.45)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    const step = (Math.PI * 2) / POSE_COUNT;
    const startOffset = -Math.PI * 0.5;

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

      if (isSelected) ctx.fillStyle = pose.color;
      else if (isNext) ctx.fillStyle = 'rgba(251, 191, 36, 0.34)';
      else if (isPrev) ctx.fillStyle = 'rgba(148, 163, 184, 0.22)';
      else ctx.fillStyle = 'rgba(226, 232, 240, 0.65)';
      ctx.fill();

      ctx.strokeStyle = isSelected ? '#ffffff' : 'rgba(15, 23, 42, 0.16)';
      ctx.lineWidth = isSelected ? 2.5 : 1.2;
      ctx.stroke();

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

      const numR = outerR - 10;
      const nx = cx + Math.cos(mid) * numR;
      const ny = cy + Math.sin(mid) * numR;
      ctx.font = '800 10px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isSelected ? '#0f172a' : '#475569';
      ctx.fillText(pose.key, nx, ny);

      if (isNext) {
        ctx.fillStyle = '#b45309';
        ctx.font = '800 8px Inter, system-ui, sans-serif';
        ctx.fillText('NEXT', ix, iy + 18);
      }
    }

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

  renderFrame({ timeSec, dt, distance, gates, nextGate, players, localId }) {
    const ctx = this.ctx;
    this._drawGoldenPerspectiveTube(ctx, distance, timeSec);

    const localPlayer = players.find((p) => p.id === localId) || null;

    // 1. Draw gates still ahead of the player (z >= 0) back-to-front
    const ahead = gates.filter((g) => g.z >= 0).sort((a, b) => b.z - a.z);
    for (const g of ahead) {
      this._drawApproachingGate(ctx, g, localPlayer, nextGate && g.id === nextGate.id);
    }

    // 2. Draw players flying in the tube (remote homies slightly translucent, local on top)
    const sortedPlayers = [...players].sort((a, b) => (a.id === localId ? 1 : b.id === localId ? -1 : 0));
    const unit = Math.min(this.width, this.height);
    const charScale = Math.max(0.88, Math.min(1.22, unit / 580));

    for (const p of sortedPlayers) {
      if (p.alive === false) continue;
      const px = p.x * this.width;
      const py = p.y * this.height;
      const palette = PLAYER_COLORS[(p.slot || 0) % PLAYER_COLORS.length];
      const isLocal = p.id === localId;

      if (isLocal) {
        const angleMatches = nextGate
          ? nextGate.holes.some((h) => angleDiffDeg(p.angleDeg, h.angleDeg) <= GATE_ANGLE_TOLERANCE)
          : false;
        this._drawPlayerAngleRing(ctx, px, py, 52 * charScale, p.angleDeg, angleMatches);
      }

      drawPoseFigure(ctx, {
        x: px,
        y: py,
        scale: charScale,
        angleDeg: p.angleDeg,
        poseIndex: p.pose,
        mode: 'character',
        palette,
        alpha: isLocal ? 1 : 0.68
      });

      if (players.length > 1) {
        ctx.save();
        ctx.font = '700 12px Inter, system-ui, sans-serif';
        const heartsStr = '♥'.repeat(Math.max(0, p.hearts ?? 3));
        const label = `${p.name || 'Spieler'} ${heartsStr}`;
        const tw = ctx.measureText(label).width + 14;
        ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
        ctx.beginPath();
        ctx.roundRect(px - tw * 0.5, py + 48 * charScale, tw, 20, 10);
        ctx.fill();
        ctx.strokeStyle = palette.accent;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, px, py + 48 * charScale + 10.5);
        ctx.restore();
      }
    }

    // 3. Draw gates that just passed the player (z < 0) zooming past the camera!
    const passedBehind = gates.filter((g) => g.z < 0).sort((a, b) => b.z - a.z);
    for (const g of passedBehind) {
      this._drawApproachingGate(ctx, g, localPlayer, false);
    }

    this._drawEffects(ctx, dt);
  }
}
