#!/usr/bin/env node
/**
 * Swords & Soldiers — Procedural 2x SSAA Hand-Inked Sprite & Atlas Generator
 * Pure Node ESM (zero external dependencies: fs, path, zlib, url only).
 * Strictly adheres to the locked 16-color palette from src/core/palette.ts.
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT_DIR, 'public', 'assets');

// ============================================================================
// 1. LOCKED 16-COLOR PALETTE (mirrors src/core/palette.ts exactly)
// ============================================================================
const PALETTE = {
  ink: '#1c1917',
  slateNight: '#24303c',
  mistBlue: '#4a6478',
  fjordTeal: '#3d7b74',
  meadowSage: '#6c9258',
  earthUmber: '#6e4b32',
  barkDark: '#3f291c',
  parchment: '#f0e2c4',
  sunGold: '#e6a82e',
  amberForge: '#d96b27',
  crimsonBanner: '#b8352c',
  vikingCobalt: '#2f6ea8',
  frostIce: '#9fd6e6',
  jadeBright: '#49a86b',
  arcanePlum: '#7d4696',
  skinWarm: '#dfb08a',
};

const RGB_CACHE = new Map();
function parseHex(hex) {
  let c = RGB_CACHE.get(hex);
  if (!c) {
    const clean = hex.startsWith('#') ? hex.slice(1) : hex;
    c = [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
    RGB_CACHE.set(hex, c);
  }
  return c;
}

// ============================================================================
// 2. 2x SUPERSAMPLED (SSAA) HAND-INKED RGBA RASTERIZER
// ============================================================================
const SSAA = 2;

class Surface2x {
  constructor(width, height) {
    this.w = width;
    this.h = height;
    this.sw = width * SSAA;
    this.sh = height * SSAA;
    this.buf = new Uint8ClampedArray(this.sw * this.sh * 4);
  }

  blendPx(px, py, r, g, b, a) {
    if (px < 0 || py < 0 || px >= this.sw || py >= this.sh || a <= 0) return;
    const idx = (py * this.sw + px) * 4;
    const buf = this.buf;
    if (a >= 254.5) {
      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = 255;
      return;
    }
    const sa = a / 255;
    const da = buf[idx + 3] / 255;
    const outA = sa + da * (1 - sa);
    if (outA <= 0) return;
    const inv = 1 / outA;
    buf[idx] = (r * sa + buf[idx] * da * (1 - sa)) * inv;
    buf[idx + 1] = (g * sa + buf[idx + 1] * da * (1 - sa)) * inv;
    buf[idx + 2] = (b * sa + buf[idx + 2] * da * (1 - sa)) * inv;
    buf[idx + 3] = outA * 255;
  }

  fillCircle(cx, cy, r, hex, alpha = 1) {
    if (r <= 0 || alpha <= 0) return;
    const [cr, cg, cb] = parseHex(hex);
    const a255 = Math.round(Math.min(1, alpha) * 255);
    const scx = cx * SSAA;
    const scy = cy * SSAA;
    const sr = r * SSAA;
    const r2 = sr * sr;
    const minX = Math.max(0, Math.floor(scx - sr - 1));
    const maxX = Math.min(this.sw - 1, Math.ceil(scx + sr + 1));
    const minY = Math.max(0, Math.floor(scy - sr - 1));
    const maxY = Math.min(this.sh - 1, Math.ceil(scy + sr + 1));
    for (let y = minY; y <= maxY; y++) {
      const dy = y + 0.5 - scy;
      const dy2 = dy * dy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - scx;
        if (dx * dx + dy2 <= r2) {
          this.blendPx(x, y, cr, cg, cb, a255);
        }
      }
    }
  }

  inkCircle(cx, cy, r, fillHex, strokeW = 2.2, highlightHex = null) {
    this.fillCircle(cx, cy, r + strokeW * 0.55, PALETTE.ink);
    this.fillCircle(cx, cy, Math.max(0.5, r - strokeW * 0.35), fillHex);
    if (highlightHex && r >= 3) {
      this.fillCircle(cx - r * 0.22, cy - r * 0.22, r * 0.42, highlightHex, 0.72);
    }
  }

  fillEllipse(cx, cy, rx, ry, hex, rot = 0, alpha = 1) {
    if (rx <= 0 || ry <= 0 || alpha <= 0) return;
    const [cr, cg, cb] = parseHex(hex);
    const a255 = Math.round(Math.min(1, alpha) * 255);
    const scx = cx * SSAA;
    const scy = cy * SSAA;
    const srx = rx * SSAA;
    const sry = ry * SSAA;
    const cos = Math.cos(-rot);
    const sin = Math.sin(-rot);
    const extent = Math.hypot(srx, sry) + 2;
    const minX = Math.max(0, Math.floor(scx - extent));
    const maxX = Math.min(this.sw - 1, Math.ceil(scx + extent));
    const minY = Math.max(0, Math.floor(scy - extent));
    const maxY = Math.min(this.sh - 1, Math.ceil(scy + extent));
    const invRx2 = 1 / (srx * srx);
    const invRy2 = 1 / (sry * sry);
    for (let y = minY; y <= maxY; y++) {
      const dy = y + 0.5 - scy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - scx;
        const lx = dx * cos - dy * sin;
        const ly = dx * sin + dy * cos;
        if (lx * lx * invRx2 + ly * ly * invRy2 <= 1) {
          this.blendPx(x, y, cr, cg, cb, a255);
        }
      }
    }
  }

  inkEllipse(cx, cy, rx, ry, fillHex, strokeW = 2.2, rot = 0, highlightHex = null) {
    const pad = strokeW * 0.58;
    this.fillEllipse(cx, cy, rx + pad, ry + pad, PALETTE.ink, rot);
    this.fillEllipse(cx, cy, Math.max(0.6, rx - strokeW * 0.32), Math.max(0.6, ry - strokeW * 0.32), fillHex, rot);
    if (highlightHex && rx >= 3 && ry >= 3) {
      const cos = Math.cos(rot);
      const sin = Math.sin(rot);
      const ox = -rx * 0.16;
      const oy = -ry * 0.24;
      this.fillEllipse(
        cx + ox * cos - oy * sin,
        cy + ox * sin + oy * cos,
        rx * 0.52,
        ry * 0.38,
        highlightHex,
        rot,
        0.55
      );
    }
  }

  fillCapsule(x1, y1, x2, y2, radius, hex, alpha = 1) {
    if (radius <= 0 || alpha <= 0) return;
    const [cr, cg, cb] = parseHex(hex);
    const a255 = Math.round(Math.min(1, alpha) * 255);
    const sx1 = x1 * SSAA;
    const sy1 = y1 * SSAA;
    const sx2 = x2 * SSAA;
    const sy2 = y2 * SSAA;
    const sr = radius * SSAA;
    const r2 = sr * sr;
    const abx = sx2 - sx1;
    const aby = sy2 - sy1;
    const abLen2 = abx * abx + aby * aby;
    const minX = Math.max(0, Math.floor(Math.min(sx1, sx2) - sr - 1));
    const maxX = Math.min(this.sw - 1, Math.ceil(Math.max(sx1, sx2) + sr + 1));
    const minY = Math.max(0, Math.floor(Math.min(sy1, sy2) - sr - 1));
    const maxY = Math.min(this.sh - 1, Math.ceil(Math.max(sy1, sy2) + sr + 1));
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5 - sy1;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5 - sx1;
        let t = abLen2 > 1e-6 ? (px * abx + py * aby) / abLen2 : 0;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
        const dx = px - t * abx;
        const dy = py - t * aby;
        if (dx * dx + dy * dy <= r2) {
          this.blendPx(x, y, cr, cg, cb, a255);
        }
      }
    }
  }

  inkCapsule(x1, y1, x2, y2, radius, fillHex, strokeW = 2.1, highlightHex = null) {
    this.fillCapsule(x1, y1, x2, y2, radius + strokeW * 0.55, PALETTE.ink);
    this.fillCapsule(x1, y1, x2, y2, Math.max(0.5, radius - strokeW * 0.3), fillHex);
    if (highlightHex && radius >= 2.2) {
      this.fillCapsule(x1 - 0.5, y1 - 0.8, x2 - 0.5, y2 - 0.8, radius * 0.38, highlightHex, 0.5);
    }
  }

  fillPoly(points, hex, alpha = 1) {
    if (!points || points.length < 3 || alpha <= 0) return;
    const [cr, cg, cb] = parseHex(hex);
    const a255 = Math.round(Math.min(1, alpha) * 255);
    const n = points.length;
    const spts = new Float64Array(n * 2);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      const sx = points[i][0] * SSAA;
      const sy = points[i][1] * SSAA;
      spts[i * 2] = sx;
      spts[i * 2 + 1] = sy;
      if (sy < minY) minY = sy;
      if (sy > maxY) maxY = sy;
    }
    const y0 = Math.max(0, Math.floor(minY));
    const y1 = Math.min(this.sh - 1, Math.ceil(maxY));
    const nodes = [];
    for (let y = y0; y <= y1; y++) {
      const fy = y + 0.5;
      nodes.length = 0;
      let j = n - 1;
      for (let i = 0; i < n; i++) {
        const yi = spts[i * 2 + 1];
        const yj = spts[j * 2 + 1];
        if ((yi < fy && yj >= fy) || (yj < fy && yi >= fy)) {
          const xi = spts[i * 2];
          const xj = spts[j * 2];
          nodes.push(xi + ((fy - yi) / (yj - yi)) * (xj - xi));
        }
        j = i;
      }
      nodes.sort((a, b) => a - b);
      for (let k = 0; k + 1 < nodes.length; k += 2) {
        const xStart = Math.max(0, Math.ceil(nodes[k] - 0.5));
        const xEnd = Math.min(this.sw - 1, Math.floor(nodes[k + 1] - 0.5));
        for (let x = xStart; x <= xEnd; x++) {
          this.blendPx(x, y, cr, cg, cb, a255);
        }
      }
    }
  }

  strokePoly(points, width, hex, closed = true, alpha = 1) {
    if (!points || points.length < 2) return;
    const r = width * 0.5;
    const count = closed ? points.length : points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = points[i];
      const b = points[(i + 1) % points.length];
      this.fillCapsule(a[0], a[1], b[0], b[1], r, hex, alpha);
    }
  }

  inkPoly(points, fillHex, strokeW = 2.2, highlightHex = null) {
    this.fillPoly(points, fillHex);
    if (highlightHex && points.length >= 3) {
      // Top-edge cel shimmer band inside polygon
      const cx = points.reduce((s, p) => s + p[0], 0) / points.length;
      const cy = points.reduce((s, p) => s + p[1], 0) / points.length;
      const inner = points.map(([px, py]) => [
        cx + (px - cx) * 0.72,
        cy + (py - cy) * 0.55 - 1.2,
      ]);
      this.fillPoly(inner, highlightHex, 0.35);
    }
    this.strokePoly(points, strokeW, PALETTE.ink, true);
  }

  inkRect(x, y, w, h, fillHex, strokeW = 2.2, highlightHex = null) {
    const pts = [
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h],
    ];
    this.fillPoly(pts, fillHex);
    if (highlightHex && w > 4 && h > 4) {
      this.fillPoly(
        [
          [x + 1.5, y + 1.5],
          [x + w - 1.5, y + 1.5],
          [x + w - 1.5, y + Math.max(2, h * 0.32)],
          [x + 1.5, y + Math.max(2, h * 0.32)],
        ],
        highlightHex,
        0.48
      );
    }
    this.strokePoly(pts, strokeW, PALETTE.ink, true);
  }

  fillArc(cx, cy, rOuter, rInner, startRad, endRad, hex, alpha = 1) {
    if (rOuter <= rInner || alpha <= 0) return;
    const [cr, cg, cb] = parseHex(hex);
    const a255 = Math.round(Math.min(1, alpha) * 255);
    const scx = cx * SSAA;
    const scy = cy * SSAA;
    const ro2 = (rOuter * SSAA) ** 2;
    const ri2 = (rInner * SSAA) ** 2;
    let a0 = startRad;
    let a1 = endRad;
    while (a1 < a0) a1 += Math.PI * 2;
    const span = a1 - a0;
    const minX = Math.max(0, Math.floor(scx - rOuter * SSAA - 1));
    const maxX = Math.min(this.sw - 1, Math.ceil(scx + rOuter * SSAA + 1));
    const minY = Math.max(0, Math.floor(scy - rOuter * SSAA - 1));
    const maxY = Math.min(this.sh - 1, Math.ceil(scy + rOuter * SSAA + 1));
    for (let y = minY; y <= maxY; y++) {
      const dy = y + 0.5 - scy;
      for (let x = minX; x <= maxX; x++) {
        const dx = x + 0.5 - scx;
        const d2 = dx * dx + dy * dy;
        if (d2 <= ro2 && d2 >= ri2) {
          let ang = Math.atan2(dy, dx) - a0;
          ang = ((ang % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
          if (ang <= span) {
            this.blendPx(x, y, cr, cg, cb, a255);
          }
        }
      }
    }
  }

  drawCurve(x0, y0, cx, cy, x1, y1, radius, hex, steps = 10, alpha = 1) {
    let px = x0;
    let py = y0;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const it = 1 - t;
      const nx = it * it * x0 + 2 * it * t * cx + t * t * x1;
      const ny = it * it * y0 + 2 * it * t * cy + t * t * y1;
      this.fillCapsule(px, py, nx, ny, radius, hex, alpha);
      px = nx;
      py = ny;
    }
  }

  inkCurve(x0, y0, cx, cy, x1, y1, radius, fillHex, strokeW = 2.0, steps = 10) {
    this.drawCurve(x0, y0, cx, cy, x1, y1, radius + strokeW * 0.55, PALETTE.ink, steps);
    this.drawCurve(x0, y0, cx, cy, x1, y1, Math.max(0.5, radius - strokeW * 0.25), fillHex, steps);
  }

  /** Transform-aware polygon helper around pivot (ox, oy) with angle rot */
  rotPts(pts, ox, oy, rot) {
    if (rot === 0) return pts.map(([x, y]) => [ox + x, oy + y]);
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    return pts.map(([x, y]) => [ox + x * c - y * s, oy + x * s + y * c]);
  }

  downsample() {
    const out = new Uint8Array(this.w * this.h * 4);
    const buf = this.buf;
    const sw = this.sw;
    for (let y = 0; y < this.h; y++) {
      const sy = y * 2;
      for (let x = 0; x < this.w; x++) {
        const sx = x * 2;
        const i0 = (sy * sw + sx) * 4;
        const i1 = i0 + 4;
        const i2 = ((sy + 1) * sw + sx) * 4;
        const i3 = i2 + 4;

        const a0 = buf[i0 + 3];
        const a1 = buf[i1 + 3];
        const a2 = buf[i2 + 3];
        const a3 = buf[i3 + 3];
        const aSum = a0 + a1 + a2 + a3;
        const oIdx = (y * this.w + x) * 4;
        if (aSum === 0) {
          out[oIdx] = 0;
          out[oIdx + 1] = 0;
          out[oIdx + 2] = 0;
          out[oIdx + 3] = 0;
        } else {
          out[oIdx] = Math.round((buf[i0] * a0 + buf[i1] * a1 + buf[i2] * a2 + buf[i3] * a3) / aSum);
          out[oIdx + 1] = Math.round(
            (buf[i0 + 1] * a0 + buf[i1 + 1] * a1 + buf[i2 + 1] * a2 + buf[i3 + 1] * a3) / aSum
          );
          out[oIdx + 2] = Math.round(
            (buf[i0 + 2] * a0 + buf[i1 + 2] * a1 + buf[i2 + 2] * a2 + buf[i3 + 2] * a3) / aSum
          );
          out[oIdx + 3] = Math.round(aSum * 0.25);
        }
      }
    }
    return { width: this.w, height: this.h, data: out };
  }
}

// ============================================================================
// 3. UNIT SPECIFICATIONS (exact dimensions from src/data/factions.ts)
// ============================================================================
const UNIT_SPECS = [
  { id: 'viking_worker', faction: 'vikings', w: 80, h: 84, kind: 'humanoid' },
  { id: 'viking_berserker', faction: 'vikings', w: 96, h: 96, kind: 'humanoid' },
  { id: 'viking_axe_thrower', faction: 'vikings', w: 96, h: 96, kind: 'humanoid' },
  { id: 'viking_shieldbearer', faction: 'vikings', w: 104, h: 100, kind: 'humanoid' },
  { id: 'viking_valkyrie', faction: 'vikings', w: 100, h: 104, kind: 'humanoid' },
  { id: 'viking_catapult', faction: 'vikings', w: 128, h: 108, kind: 'siege' },

  { id: 'aztec_worker', faction: 'aztecs', w: 80, h: 84, kind: 'humanoid' },
  { id: 'aztec_jaguar', faction: 'aztecs', w: 96, h: 96, kind: 'humanoid' },
  { id: 'aztec_blowgunner', faction: 'aztecs', w: 96, h: 96, kind: 'humanoid' },
  { id: 'aztec_necromancer', faction: 'aztecs', w: 96, h: 104, kind: 'humanoid' },
  { id: 'aztec_sun_giant', faction: 'aztecs', w: 120, h: 124, kind: 'humanoid' },
  { id: 'aztec_totem_ram', faction: 'aztecs', w: 128, h: 108, kind: 'siege' },
  { id: 'aztec_skeleton', faction: 'aztecs', w: 84, h: 88, kind: 'humanoid' },

  { id: 'chinese_worker', faction: 'chinese', w: 80, h: 84, kind: 'humanoid' },
  { id: 'chinese_monk', faction: 'chinese', w: 96, h: 96, kind: 'humanoid' },
  { id: 'chinese_rocketeer', faction: 'chinese', w: 96, h: 96, kind: 'humanoid' },
  { id: 'chinese_ninja', faction: 'chinese', w: 96, h: 96, kind: 'humanoid' },
  { id: 'chinese_sage', faction: 'chinese', w: 96, h: 100, kind: 'humanoid' },
  { id: 'chinese_cannon', faction: 'chinese', w: 128, h: 104, kind: 'siege' },
];

const ANIM_FRAMES = [
  ['idle', 0],
  ['idle', 1],
  ['walk', 0],
  ['walk', 1],
  ['walk', 2],
  ['walk', 3],
  ['attack', 0],
  ['attack', 1],
  ['attack', 2],
  ['attack', 3],
  ['hit', 0],
  ['die', 0],
  ['die', 1],
  ['die', 2],
];

// ============================================================================
// 4. HUMANOID RIG & POSE SYSTEM
// ============================================================================
function computePose(state, f) {
  const pose = {
    bodyX: 0,
    bodyY: 0,
    tilt: 0,
    headBob: 0,
    footLX: -7,
    footLY: 0,
    footRX: 7,
    footRY: 0,
    armSwing: 0, // -1 back, +1 forward
    weaponAngle: -0.35, // radians (0 = right, -PI/2 = up)
    weaponReach: 0,
    shieldPush: 0,
    strikeFlash: false,
    recoil: false,
    deathRot: 0,
    deathDrop: 0,
    deathShiftX: 0,
  };

  if (state === 'idle') {
    if (f === 1) {
      pose.bodyY = -2.2;
      pose.headBob = -1.2;
      pose.weaponAngle = -0.22;
      pose.armSwing = 0.08;
    }
  } else if (state === 'walk') {
    const cycles = [
      { bodyY: -1, tilt: 0.08, lx: -10, ly: -1, rx: 11, ry: -2, arm: 0.55, wAng: -0.18 },
      { bodyY: -4.2, tilt: 0.05, lx: -2, ly: 0, rx: 2, ry: -4, arm: 0.05, wAng: -0.38 },
      { bodyY: -1, tilt: 0.09, lx: 11, ly: -2, rx: -10, ry: -1, arm: -0.45, wAng: -0.52 },
      { bodyY: -4.2, tilt: 0.05, lx: 2, ly: -4, rx: -2, ry: 0, arm: 0.05, wAng: -0.32 },
    ];
    const c = cycles[f % 4];
    pose.bodyY = c.bodyY;
    pose.tilt = c.tilt;
    pose.footLX = c.lx;
    pose.footLY = c.ly;
    pose.footRX = c.rx;
    pose.footRY = c.ry;
    pose.armSwing = c.arm;
    pose.weaponAngle = c.wAng;
  } else if (state === 'attack') {
    if (f === 0) {
      // Wind-up
      pose.bodyX = -4;
      pose.bodyY = -1;
      pose.tilt = -0.22;
      pose.footLX = -10;
      pose.footRX = 8;
      pose.armSwing = -0.9;
      pose.weaponAngle = -1.95;
      pose.weaponReach = -5;
    } else if (f === 1) {
      // Explosive swing
      pose.bodyX = 3;
      pose.bodyY = -2;
      pose.tilt = 0.14;
      pose.footLX = -8;
      pose.footRX = 11;
      pose.armSwing = 0.45;
      pose.weaponAngle = -0.65;
      pose.weaponReach = 4;
      pose.shieldPush = 3;
    } else if (f === 2) {
      // Full strike impact!
      pose.bodyX = 3.5;
      pose.bodyY = 0.5;
      pose.tilt = 0.22;
      pose.footLX = -10;
      pose.footRX = 11;
      pose.armSwing = 0.95;
      pose.weaponAngle = 0.35;
      pose.weaponReach = 5.5;
      pose.shieldPush = 4.5;
      pose.strikeFlash = true;
    } else {
      // Follow-through recovery
      pose.bodyX = 2;
      pose.bodyY = -0.5;
      pose.tilt = 0.08;
      pose.footLX = -8;
      pose.footRX = 9;
      pose.armSwing = 0.4;
      pose.weaponAngle = 0.1;
      pose.weaponReach = 2.5;
    }
  } else if (state === 'hit') {
    pose.bodyX = -5;
    pose.bodyY = -2;
    pose.tilt = -0.3;
    pose.footLX = -9;
    pose.footRX = 7;
    pose.armSwing = -0.6;
    pose.weaponAngle = -1.25;
    pose.recoil = true;
  } else if (state === 'die') {
    if (f === 0) {
      pose.deathRot = -0.52;
      pose.deathDrop = -5;
      pose.deathShiftX = -4;
      pose.weaponAngle = -1.9;
      pose.armSwing = -0.8;
    } else if (f === 1) {
      pose.deathRot = -1.08;
      pose.deathDrop = -3;
      pose.deathShiftX = 4;
      pose.weaponAngle = -2.1;
      pose.armSwing = -0.4;
    } else {
      // Fully sprawled horizontally right on top of ground baseline (zero bottom clip!)
      pose.deathRot = -1.54;
      pose.deathDrop = -9;
      pose.deathShiftX = 14;
      pose.weaponAngle = -0.4;
      pose.armSwing = 0.15;
    }
  }
  return pose;
}

/** Rotate a point around (cx, cy) */
function rotatePt(x, y, cx, cy, ang) {
  if (ang === 0) return [x, y];
  const c = Math.cos(ang);
  const s = Math.sin(ang);
  const dx = x - cx;
  const dy = y - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

function getUnitStyle(id) {
  const styles = {
    viking_worker: {
      scale: 0.84,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.vikingCobalt,
      tunicHi: PALETTE.frostIce,
      trim: PALETTE.earthUmber,
      pants: PALETTE.barkDark,
      boots: PALETTE.earthUmber,
      beard: PALETTE.amberForge,
      helm: 'miner_horns',
      weapon: 'pickaxe',
      backProp: 'gold_pack',
      slashColor: PALETTE.frostIce,
    },
    viking_berserker: {
      scale: 1.0,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.vikingCobalt,
      tunicHi: PALETTE.frostIce,
      trim: PALETTE.sunGold,
      pants: PALETTE.barkDark,
      boots: PALETTE.earthUmber,
      beard: PALETTE.amberForge,
      helm: 'bull_horns',
      weapon: 'battleaxe',
      backProp: 'fur_cape',
      slashColor: PALETTE.frostIce,
    },
    viking_axe_thrower: {
      scale: 0.96,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.vikingCobalt,
      tunicHi: PALETTE.frostIce,
      trim: PALETTE.earthUmber,
      pants: PALETTE.slateNight,
      boots: PALETTE.earthUmber,
      beard: PALETTE.sunGold,
      helm: 'wolf_hood',
      weapon: 'throwing_axe',
      backProp: 'axe_pack',
      slashColor: PALETTE.frostIce,
    },
    viking_shieldbearer: {
      scale: 1.05,
      bulkX: 1.18,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.vikingCobalt,
      tunicHi: PALETTE.frostIce,
      trim: PALETTE.sunGold,
      pants: PALETTE.slateNight,
      boots: PALETTE.slateNight,
      beard: PALETTE.earthUmber,
      helm: 'iron_greathelm',
      weapon: 'short_spear',
      shield: 'viking_round',
      slashColor: PALETTE.frostIce,
    },
    viking_valkyrie: {
      scale: 1.02,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.vikingCobalt,
      tunicHi: PALETTE.sunGold,
      trim: PALETTE.sunGold,
      pants: PALETTE.mistBlue,
      boots: PALETTE.sunGold,
      helm: 'winged_helm',
      weapon: 'rune_spear',
      backProp: 'valkyrie_wings',
      offhand: 'war_horn',
      slashColor: PALETTE.sunGold,
    },
    aztec_worker: {
      scale: 0.84,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.fjordTeal,
      tunicHi: PALETTE.jadeBright,
      trim: PALETTE.sunGold,
      pants: PALETTE.earthUmber,
      boots: PALETTE.earthUmber,
      helm: 'feather_band',
      weapon: 'obsidian_pick',
      backProp: 'gold_basket',
      slashColor: PALETTE.sunGold,
    },
    aztec_jaguar: {
      scale: 0.98,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.sunGold,
      tunicHi: PALETTE.parchment,
      trim: PALETTE.fjordTeal,
      pants: PALETTE.earthUmber,
      boots: PALETTE.barkDark,
      helm: 'jaguar_head',
      weapon: 'macuahuitl',
      backProp: 'teal_plume',
      slashColor: PALETTE.crimsonBanner,
    },
    aztec_blowgunner: {
      scale: 0.94,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.fjordTeal,
      tunicHi: PALETTE.jadeBright,
      trim: PALETTE.crimsonBanner,
      pants: PALETTE.barkDark,
      boots: PALETTE.earthUmber,
      helm: 'jungle_crest',
      weapon: 'blowgun',
      backProp: 'dart_quiver',
      slashColor: PALETTE.jadeBright,
    },
    aztec_necromancer: {
      scale: 1.0,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.arcanePlum,
      tunicHi: PALETTE.crimsonBanner,
      trim: PALETTE.jadeBright,
      pants: PALETTE.slateNight,
      boots: PALETTE.slateNight,
      helm: 'skull_mask',
      weapon: 'skull_staff',
      backProp: 'necro_cape',
      slashColor: PALETTE.arcanePlum,
    },
    aztec_sun_giant: {
      scale: 1.28,
      bulkX: 1.28,
      skin: PALETTE.earthUmber,
      tunic: PALETTE.fjordTeal,
      tunicHi: PALETTE.sunGold,
      trim: PALETTE.sunGold,
      pants: PALETTE.barkDark,
      boots: PALETTE.slateNight,
      helm: 'sun_crown',
      weapon: 'sun_club',
      backProp: 'sun_disc',
      slashColor: PALETTE.sunGold,
    },
    aztec_skeleton: {
      scale: 0.88,
      isSkeleton: true,
      skin: PALETTE.parchment,
      tunic: PALETTE.parchment,
      tunicHi: PALETTE.parchment,
      trim: PALETTE.fjordTeal,
      pants: PALETTE.parchment,
      boots: PALETTE.parchment,
      helm: 'skeleton_skull',
      weapon: 'bone_dagger',
      shield: 'aztec_buckler',
      slashColor: PALETTE.jadeBright,
    },
    chinese_worker: {
      scale: 0.84,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.crimsonBanner,
      tunicHi: PALETTE.amberForge,
      trim: PALETTE.parchment,
      pants: PALETTE.slateNight,
      boots: PALETTE.barkDark,
      helm: 'straw_hat',
      weapon: 'pickaxe',
      backProp: 'jade_pack',
      slashColor: PALETTE.sunGold,
    },
    chinese_monk: {
      scale: 0.98,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.amberForge,
      tunicHi: PALETTE.sunGold,
      trim: PALETTE.crimsonBanner,
      pants: PALETTE.parchment,
      boots: PALETTE.slateNight,
      helm: 'monk_head',
      weapon: 'bo_staff',
      slashColor: PALETTE.sunGold,
    },
    chinese_rocketeer: {
      scale: 0.96,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.crimsonBanner,
      tunicHi: PALETTE.amberForge,
      trim: PALETTE.sunGold,
      pants: PALETTE.slateNight,
      boots: PALETTE.barkDark,
      helm: 'dynasty_helm',
      weapon: 'rocket_launcher',
      backProp: 'rocket_pack',
      slashColor: PALETTE.amberForge,
    },
    chinese_ninja: {
      scale: 0.95,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.slateNight,
      tunicHi: PALETTE.mistBlue,
      trim: PALETTE.crimsonBanner,
      pants: PALETTE.slateNight,
      boots: PALETTE.ink,
      helm: 'ninja_cowl',
      weapon: 'twin_katanas',
      backProp: 'crimson_scarf',
      slashColor: PALETTE.frostIce,
    },
    chinese_sage: {
      scale: 0.98,
      skin: PALETTE.skinWarm,
      tunic: PALETTE.crimsonBanner,
      tunicHi: PALETTE.parchment,
      trim: PALETTE.sunGold,
      pants: PALETTE.parchment,
      boots: PALETTE.earthUmber,
      beard: PALETTE.parchment,
      helm: 'lotus_crown',
      weapon: 'lotus_staff',
      backProp: 'lotus_halo',
      slashColor: PALETTE.jadeBright,
    },
  };
  return styles[id];
}

function drawHumanoidUnit(s, spec, state, f) {
  const st = getUnitStyle(spec.id);
  const p = computePose(state, f);
  const sc = st.scale;
  const bx = st.bulkX || 1.0;

  // Ground anchor strictly at bottom-center (0.5, 1.0)
  const cx = spec.w * 0.5;
  const groundY = spec.h - 4;

  // Pivot for death tumble sits at ankles/base so lying corpse rests cleanly ON groundY
  const deathPivotX = cx;
  const deathPivotY = groundY - 4 * sc;

  const xf = (x, y) => {
    let px = cx + (x + p.bodyX) * sc;
    let py = groundY + y * sc;
    if (p.deathRot !== 0) {
      [px, py] = rotatePt(px, py, deathPivotX, deathPivotY, p.deathRot);
      px += p.deathShiftX * sc;
      py += p.deathDrop * sc;
    }
    return [px, py];
  };

  // Subtle ground contact shadow ellipse (except mid-air death frame 0)
  if (!(state === 'die' && f === 0)) {
    const shadowW = (state === 'die' && f === 2 ? 28 : 16 * bx) * sc;
    const shadowX = state === 'die' ? cx - 6 * sc : cx + p.bodyX * 0.4 * sc;
    s.fillEllipse(shadowX, groundY + 1, shadowW, 3.5 * sc, PALETTE.ink, 0, 0.28);
  }

  const hipY = -22 + p.bodyY;
  const torsoTopY = -44 + p.bodyY;
  const headY = -56 + p.bodyY + p.headBob;

  const tiltPt = (dx, dy) => {
    const c = Math.cos(p.tilt);
    const sn = Math.sin(p.tilt);
    return [dx * c - dy * sn, hipY + dx * sn + dy * c];
  };

  // ---- BACK PROPS (behind torso) ----
  const [shX, shY] = xf(...tiltPt(-4 * bx, -20));
  if (st.backProp === 'valkyrie_wings') {
    const wingFlap = state === 'walk' ? (f % 2 === 0 ? -0.18 : 0.14) : state === 'attack' ? -0.28 : 0;
    const wBase = xf(...tiltPt(-7, -20));
    const wingPoly = s.rotPts(
      [
        [0, 0],
        [-22 * sc, -18 * sc],
        [-26 * sc, -4 * sc],
        [-19 * sc, 5 * sc],
        [-14 * sc, 11 * sc],
        [-3 * sc, 8 * sc],
      ],
      wBase[0],
      wBase[1],
      wingFlap + p.deathRot
    );
    s.inkPoly(wingPoly, PALETTE.parchment, 2.2, PALETTE.frostIce);
    const innerFeather = s.rotPts(
      [
        [-4 * sc, 1 * sc],
        [-17 * sc, -9 * sc],
        [-19 * sc, 0],
        [-10 * sc, 6 * sc],
      ],
      wBase[0],
      wBase[1],
      wingFlap + p.deathRot
    );
    s.fillPoly(innerFeather, PALETTE.frostIce, 0.7);
  } else if (st.backProp === 'lotus_halo') {
    const [hx, hy] = xf(...tiltPt(-1, -35));
    s.fillCircle(hx, hy, 22 * sc, PALETTE.sunGold, 0.32);
    s.inkCircle(hx, hy, 18.5 * sc, PALETTE.jadeBright, 2.0);
    s.fillCircle(hx, hy, 14.5 * sc, PALETTE.parchment, 0.8);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4 + (f % 2) * 0.18;
      s.inkCircle(hx + Math.cos(a) * 18.5 * sc, hy + Math.sin(a) * 18.5 * sc, 2.8 * sc, PALETTE.sunGold, 1.3);
    }
  } else if (st.backProp === 'sun_disc') {
    const [hx, hy] = xf(...tiltPt(-4, -30));
    s.inkCircle(hx, hy, 19 * sc, PALETTE.sunGold, 2.4, PALETTE.parchment);
    s.inkCircle(hx, hy, 12 * sc, PALETTE.fjordTeal, 1.8);
  } else if (st.backProp === 'fur_cape' || st.backProp === 'necro_cape') {
    const capeCol = st.backProp === 'fur_cape' ? PALETTE.vikingCobalt : PALETTE.arcanePlum;
    const flutter = state === 'walk' ? (f % 2 === 0 ? -5 : -2) : state === 'attack' ? -7 : -3;
    const capePts = [
      xf(...tiltPt(-5 * bx, -22)),
      xf(...tiltPt((-17 + flutter) * bx, 3)),
      xf(...tiltPt((-6 + flutter * 0.5) * bx, 8)),
      xf(...tiltPt(2 * bx, -4)),
    ];
    s.inkPoly(capePts, capeCol, 2.2);
  } else if (st.backProp === 'crimson_scarf') {
    const tail = state === 'walk' ? -22 - (f % 2) * 6 : -18;
    const [n0x, n0y] = xf(...tiltPt(-5, -24));
    const [n1x, n1y] = xf(...tiltPt(tail * 0.5, -20));
    const [n2x, n2y] = xf(...tiltPt(tail, -14 - (f % 2) * 4));
    s.inkCurve(n0x, n0y, n1x, n1y, n2x, n2y, 3.2 * sc, PALETTE.crimsonBanner, 1.8, 8);
  } else if (st.backProp === 'gold_pack' || st.backProp === 'gold_basket' || st.backProp === 'jade_pack') {
    const [bx0, by0] = xf(...tiltPt(-11 * bx, -14));
    s.inkEllipse(bx0, by0, 7 * sc, 9 * sc, PALETTE.earthUmber, 2.0);
    s.inkCircle(bx0 - 1 * sc, by0 - 5 * sc, 3.8 * sc, PALETTE.sunGold, 1.6, PALETTE.parchment);
    s.inkCircle(bx0 + 3 * sc, by0 - 4 * sc, 3.2 * sc, st.backProp === 'jade_pack' ? PALETTE.jadeBright : PALETTE.sunGold, 1.5);
  } else if (st.backProp === 'teal_plume') {
    for (let k = 0; k < 3; k++) {
      const [px0, py0] = xf(...tiltPt(-7, -20 - k * 3));
      const [px1, py1] = xf(...tiltPt(-20 - k * 2, -32 - k * 4));
      s.inkCapsule(px0, py0, px1, py1, 2.6 * sc, k === 1 ? PALETTE.sunGold : PALETTE.jadeBright, 1.7);
    }
  } else if (st.backProp === 'rocket_pack') {
    const [rx0, ry0] = xf(...tiltPt(-11, -18));
    s.inkRect(rx0 - 5 * sc, ry0 - 8 * sc, 9 * sc, 15 * sc, PALETTE.earthUmber, 2.0);
    s.inkCapsule(rx0 - 2 * sc, ry0 - 8 * sc, rx0 - 5 * sc, ry0 - 16 * sc, 2.2 * sc, PALETTE.crimsonBanner, 1.6);
    s.inkCapsule(rx0 + 2 * sc, ry0 - 8 * sc, rx0 + 1 * sc, ry0 - 16 * sc, 2.2 * sc, PALETTE.sunGold, 1.6);
  } else if (st.backProp === 'dart_quiver' || st.backProp === 'axe_pack') {
    const [qx, qy] = xf(...tiltPt(-11, -15));
    s.inkCapsule(qx + 3 * sc, qy + 6 * sc, qx - 5 * sc, qy - 10 * sc, 3.5 * sc, PALETTE.earthUmber, 1.8);
  }

  // ---- BACK LEG ----
  const [hipLX, hipLY] = xf(-4 * bx, hipY + 3);
  const [footLX, footLY] = xf(p.footLX, p.footLY - 3);
  if (st.isSkeleton) {
    s.inkCapsule(hipLX, hipLY, footLX, footLY, 2.4 * sc, PALETTE.parchment, 2.0);
  } else {
    s.inkCapsule(hipLX, hipLY, footLX, footLY, 4.4 * sc * bx, st.pants, 2.1);
    s.inkEllipse(footLX + 2.5 * sc, footLY + 1 * sc, 5.4 * sc, 3.2 * sc, st.boots, 2.0, p.deathRot);
  }

  // ---- BACK ARM (optional offhand like war horn or back katana) ----
  const [bShX, bShY] = xf(...tiltPt(-4 * bx, -18));
  const [bHdX, bHdY] = xf(...tiltPt(-8 * bx - p.armSwing * 5, -7));
  if (st.offhand === 'war_horn') {
    const [hX, hY] = xf(...tiltPt(9, -22));
    s.inkCapsule(bShX, bShY, hX - 2 * sc, hY + 3 * sc, 3.2 * sc, st.skin, 1.9);
    s.inkCurve(hX - 2 * sc, hY + 2 * sc, hX + 6 * sc, hY + 4 * sc, hX + 12 * sc, hY - 4 * sc, 2.8 * sc, PALETTE.sunGold, 1.8, 8);
    if (p.strikeFlash) {
      s.fillArc(hX + 13 * sc, hY - 5 * sc, 11 * sc, 8.5 * sc, -0.7, 0.7, PALETTE.sunGold, 0.85);
      s.fillArc(hX + 15 * sc, hY - 5 * sc, 16 * sc, 13.5 * sc, -0.75, 0.75, PALETTE.parchment, 0.75);
    }
  } else if (st.weapon === 'twin_katanas') {
    const [kX, kY] = xf(...tiltPt(-10 + p.armSwing * 10, -10));
    s.inkCapsule(bShX, bShY, kX, kY, 3.0 * sc, st.tunic, 1.9);
    const tipX = kX + Math.cos(p.weaponAngle - 0.55) * 20 * sc;
    const tipY = kY + Math.sin(p.weaponAngle - 0.55) * 20 * sc;
    s.inkCapsule(kX, kY, tipX, tipY, 1.8 * sc, PALETTE.frostIce, 1.7);
  } else {
    s.inkCapsule(bShX, bShY, bHdX, bHdY, (st.isSkeleton ? 2.1 : 3.4) * sc, st.isSkeleton ? PALETTE.parchment : st.skin, 1.9);
  }

  // ---- FRONT LEG ----
  const [hipRX, hipRY] = xf(4 * bx, hipY + 3);
  const [footRX, footRY] = xf(p.footRX, p.footRY - 3);
  if (st.isSkeleton) {
    s.inkCapsule(hipRX, hipRY, footRX, footRY, 2.4 * sc, PALETTE.parchment, 2.0);
  } else {
    s.inkCapsule(hipRX, hipRY, footRX, footRY, 4.6 * sc * bx, st.pants, 2.1);
    s.inkEllipse(footRX + 2.8 * sc, footRY + 1 * sc, 5.8 * sc, 3.3 * sc, st.boots, 2.0, p.deathRot);
  }

  // ---- TORSO ----
  const [tMidX, tMidY] = xf(...tiltPt(0, -12));
  if (st.isSkeleton) {
    // Spine & ribcage
    const [spTopX, spTopY] = xf(...tiltPt(0, -23));
    const [spBotX, spBotY] = xf(...tiltPt(0, -2));
    s.inkCapsule(spTopX, spTopY, spBotX, spBotY, 2.5 * sc, PALETTE.parchment, 2.0);
    for (let r = 0; r < 3; r++) {
      const [rlX, rlY] = xf(...tiltPt(-7, -19 + r * 5));
      const [rrX, rrY] = xf(...tiltPt(7, -19 + r * 5));
      s.inkCapsule(rlX, rlY, rrX, rrY, 1.9 * sc, PALETTE.parchment, 1.7);
    }
    const [pelX, pelY] = xf(...tiltPt(0, -2));
    s.inkEllipse(pelX, pelY, 7 * sc, 3.5 * sc, PALETTE.parchment, 1.8, p.tilt + p.deathRot);
  } else {
    // Tunic / armored torso
    const torsoPoly = [
      xf(...tiltPt(-10 * bx, -24)),
      xf(...tiltPt(11 * bx, -24)),
      xf(...tiltPt(9 * bx, 1)),
      xf(...tiltPt(-10 * bx, 1)),
    ];
    s.inkPoly(torsoPoly, st.tunic, 2.4, st.tunicHi);

    // Belt / Sash / Chest emblem
    const beltPoly = [
      xf(...tiltPt(-10 * bx, -5)),
      xf(...tiltPt(10 * bx, -5)),
      xf(...tiltPt(9.5 * bx, 1)),
      xf(...tiltPt(-10 * bx, 1)),
    ];
    s.inkPoly(beltPoly, st.trim, 1.9);

    if (spec.id === 'aztec_sun_giant') {
      s.inkCircle(tMidX + 2 * sc, tMidY - 2 * sc, 6.5 * sc, PALETTE.sunGold, 2.0, PALETTE.parchment);
    } else if (spec.id === 'chinese_monk') {
      // Prayer beads across chest
      for (let b = 0; b < 5; b++) {
        const [bxp, byp] = xf(...tiltPt(-6 + b * 3.2, -21 + b * 3.8));
        s.inkCircle(bxp, byp, 2.2 * sc, PALETTE.sunGold, 1.3);
      }
    } else if (spec.id === 'viking_valkyrie') {
      const breastPoly = [
        xf(...tiltPt(-7, -22)),
        xf(...tiltPt(9, -22)),
        xf(...tiltPt(6, -10)),
        xf(...tiltPt(-6, -10)),
      ];
      s.inkPoly(breastPoly, PALETTE.sunGold, 2.0, PALETTE.parchment);
    } else if (spec.id === 'aztec_jaguar') {
      // Jaguar spots on tunic
      for (const [sx, sy] of [[-4, -17], [3, -15], [-2, -9], [5, -9]]) {
        const [px, py] = xf(...tiltPt(sx, sy));
        s.fillCircle(px, py, 1.8 * sc, PALETTE.ink);
      }
    } else if (spec.id === 'viking_berserker' || spec.id === 'viking_axe_thrower') {
      // Fur collar across shoulders
      const [fcL, fcLY] = xf(...tiltPt(-10 * bx, -23));
      const [fcR, fcRY] = xf(...tiltPt(10 * bx, -23));
      s.inkCapsule(fcL, fcLY, fcR, fcRY, 3.8 * sc, PALETTE.parchment, 1.9);
    }
  }

  // ---- HEAD & FACE ----
  const [hx, hy] = xf(...tiltPt(1, headY - hipY));
  const headR = (spec.id === 'aztec_sun_giant' ? 10.5 : 10.2) * sc;
  if (st.isSkeleton) {
    s.inkCircle(hx, hy, headR * 0.92, PALETTE.parchment, 2.2);
    // Glowing jade eye socket & jaw
    s.fillCircle(hx + 3.8 * sc, hy - 1 * sc, 2.6 * sc, PALETTE.ink);
    s.fillCircle(hx + 4.1 * sc, hy - 1 * sc, 1.5 * sc, PALETTE.jadeBright);
    s.inkRect(hx - 2 * sc, hy + 4.5 * sc, 8 * sc, 4 * sc, PALETTE.parchment, 1.6);
  } else {
    s.inkCircle(hx, hy, headR, st.skin, 2.2, PALETTE.parchment);
    // Determined comic eye (squinted on hit/die)
    const eyeX = hx + 4.2 * sc;
    const eyeY = hy - 1 * sc;
    if (p.recoil || state === 'die') {
      s.fillCapsule(eyeX - 2.5 * sc, eyeY - 1.5 * sc, eyeX + 2 * sc, eyeY + 1.5 * sc, 1.1 * sc, PALETTE.ink);
      s.fillCapsule(eyeX - 2.5 * sc, eyeY + 1.5 * sc, eyeX + 2 * sc, eyeY - 1.5 * sc, 1.1 * sc, PALETTE.ink);
    } else {
      s.fillCircle(eyeX, eyeY, 2.0 * sc, PALETTE.ink);
      s.fillCircle(eyeX + 0.6 * sc, eyeY - 0.6 * sc, 0.7 * sc, PALETTE.parchment);
      // Fierce brow
      s.fillCapsule(eyeX - 3 * sc, eyeY - 3.6 * sc, eyeX + 2.8 * sc, eyeY - 2.2 * sc, 1.0 * sc, PALETTE.ink);
    }

    // Beard if Viking or Sage
    if (st.beard) {
      const beardPts = s.rotPts(
        [
          [-3 * sc, 3 * sc],
          [9.5 * sc, 2 * sc],
          [11 * sc, 12 * sc],
          [3 * sc, 15.5 * sc],
          [-4 * sc, 10 * sc],
        ],
        hx,
        hy,
        p.tilt + p.deathRot
      );
      s.inkPoly(beardPts, st.beard, 2.0, PALETTE.sunGold);
    }
  }

  // ---- HEADGEAR / HELMETS (distinct faction silhouettes!) ----
  drawHeadgear(s, st.helm, hx, hy, headR, sc, p.tilt + p.deathRot);

  // ---- FRONT ARM & WEAPON ----
  const [fShX, fShY] = xf(...tiltPt(4 * bx, -18));
  const handOffsetX = 9 * bx + p.armSwing * 8 + p.weaponReach * 0.55;
  const handOffsetY = -10 + Math.sin(p.weaponAngle) * 5;
  const [fHdX, fHdY] = xf(...tiltPt(handOffsetX, handOffsetY));

  s.inkCapsule(
    fShX,
    fShY,
    fHdX,
    fHdY,
    (st.isSkeleton ? 2.2 : 3.8) * sc,
    st.isSkeleton ? PALETTE.parchment : st.skin,
    2.0
  );

  // Weapon rendered from hand!
  const wAng = p.weaponAngle + p.deathRot;
  drawWeapon(s, st.weapon, fHdX, fHdY, wAng, sc, p.strikeFlash, st.slashColor, state, f);

  // ---- FRONT SHIELD (Shieldbearer & Skeleton) ----
  if (st.shield === 'viking_round') {
    const [sX, sY] = xf(...tiltPt(14 * bx + p.shieldPush, -11));
    s.inkEllipse(sX, sY, 9.5 * sc, 18.5 * sc, PALETTE.vikingCobalt, 2.5, p.tilt * 0.5 + p.deathRot, PALETTE.frostIce);
    s.inkEllipse(sX + 1.5 * sc, sY, 7 * sc, 14.5 * sc, PALETTE.earthUmber, 1.6, p.tilt * 0.5 + p.deathRot);
    s.inkEllipse(sX + 1.5 * sc, sY, 6 * sc, 13 * sc, PALETTE.vikingCobalt, 1.4, p.tilt * 0.5 + p.deathRot);
    // Iron shield boss & gold rivets
    s.inkCircle(sX + 3.5 * sc, sY, 4.5 * sc, PALETTE.sunGold, 2.0, PALETTE.parchment);
    s.fillCircle(sX + 1 * sc, sY - 10 * sc, 1.6 * sc, PALETTE.frostIce);
    s.fillCircle(sX + 1 * sc, sY + 10 * sc, 1.6 * sc, PALETTE.frostIce);
  } else if (st.shield === 'aztec_buckler') {
    const [sX, sY] = xf(...tiltPt(11 + p.shieldPush * 0.5, -10));
    s.inkEllipse(sX, sY, 5.5 * sc, 10.5 * sc, PALETTE.fjordTeal, 2.0, p.deathRot, PALETTE.sunGold);
    s.inkCircle(sX + 1 * sc, sY, 2.6 * sc, PALETTE.sunGold, 1.4);
  }

  // Hit recoil impact star
  if (p.recoil) {
    s.fillCircle(hx + 12 * sc, hy - 6 * sc, 4.5 * sc, PALETTE.parchment, 0.9);
    s.fillCircle(hx + 14 * sc, hy + 2 * sc, 2.8 * sc, PALETTE.sunGold, 0.9);
  }

  // Avoid unused local warning if shX/shY unused
  void shX;
  void shY;
  void torsoTopY;
}

function drawHeadgear(s, helm, hx, hy, headR, sc, rot) {
  const rp = (pts) => s.rotPts(pts, hx, hy, rot);

  if (helm === 'bull_horns' || helm === 'miner_horns') {
    // Steel dome cap
    const cap = rp([
      [-headR * 1.05, -headR * 0.1],
      [-headR * 0.85, -headR * 1.05],
      [0, -headR * 1.28],
      [headR * 0.88, -headR * 1.02],
      [headR * 1.08, -headR * 0.08],
    ]);
    s.inkPoly(cap, PALETTE.mistBlue, 2.2, PALETTE.frostIce);
    // Gold brow band
    s.inkPoly(
      rp([
        [-headR * 1.06, -headR * 0.25],
        [headR * 1.08, -headR * 0.25],
        [headR * 1.06, headR * 0.06],
        [-headR * 1.06, headR * 0.06],
      ]),
      PALETTE.sunGold,
      1.8
    );
    // Curved bull horns
    const hornScale = helm === 'bull_horns' ? 1.15 : 0.72;
    const hL0 = rotatePt(hx - headR * 0.7, hy - headR * 0.6, hx, hy, rot);
    const hL1 = rotatePt(hx - headR * (1.7 * hornScale), hy - headR * (0.9 * hornScale), hx, hy, rot);
    const hL2 = rotatePt(hx - headR * (1.4 * hornScale), hy - headR * (2.0 * hornScale), hx, hy, rot);
    s.inkCurve(hL0[0], hL0[1], hL1[0], hL1[1], hL2[0], hL2[1], 2.7 * sc * hornScale, PALETTE.parchment, 1.9, 8);

    const hR0 = rotatePt(hx + headR * 0.6, hy - headR * 0.6, hx, hy, rot);
    const hR1 = rotatePt(hx + headR * (1.6 * hornScale), hy - headR * (0.9 * hornScale), hx, hy, rot);
    const hR2 = rotatePt(hx + headR * (1.4 * hornScale), hy - headR * (1.95 * hornScale), hx, hy, rot);
    s.inkCurve(hR0[0], hR0[1], hR1[0], hR1[1], hR2[0], hR2[1], 2.5 * sc * hornScale, PALETTE.parchment, 1.9, 8);
  } else if (helm === 'wolf_hood') {
    const hood = rp([
      [-headR * 1.15, headR * 0.4],
      [-headR * 1.15, -headR * 0.85],
      [-headR * 0.3, -headR * 1.45],
      [headR * 0.5, -headR * 1.35],
      [headR * 1.25, -headR * 0.45],
      [headR * 0.5, -headR * 0.25],
      [-headR * 0.45, -headR * 0.2],
      [-headR * 0.6, headR * 0.6],
    ]);
    s.inkPoly(hood, PALETTE.mistBlue, 2.2, PALETTE.parchment);
    // Pointed wolf ears
    s.inkPoly(
      rp([
        [-headR * 0.4, -headR * 1.1],
        [-headR * 0.7, -headR * 1.85],
        [0, -headR * 1.3],
      ]),
      PALETTE.slateNight,
      1.8
    );
  } else if (helm === 'iron_greathelm') {
    const ghelm = rp([
      [-headR * 1.12, headR * 0.55],
      [-headR * 1.1, -headR * 1.15],
      [0, -headR * 1.4],
      [headR * 1.1, -headR * 1.1],
      [headR * 1.14, headR * 0.5],
    ]);
    s.inkPoly(ghelm, PALETTE.mistBlue, 2.4, PALETTE.frostIce);
    // T-visor slit
    s.inkPoly(
      rp([
        [0, -headR * 0.25],
        [headR * 1.05, -headR * 0.25],
        [headR * 1.05, headR * 0.08],
        [0, headR * 0.08],
      ]),
      PALETTE.ink,
      1.2
    );
    // Crest fin
    s.inkPoly(
      rp([
        [-headR * 0.3, -headR * 1.2],
        [0, -headR * 1.9],
        [headR * 0.4, -headR * 1.2],
      ]),
      PALETTE.sunGold,
      1.8
    );
  } else if (helm === 'winged_helm') {
    s.inkPoly(
      rp([
        [-headR * 1.05, -headR * 0.1],
        [-headR * 0.85, -headR * 1.15],
        [headR * 0.85, -headR * 1.15],
        [headR * 1.05, -headR * 0.1],
      ]),
      PALETTE.sunGold,
      2.1,
      PALETTE.parchment
    );
    // Helm wing
    s.inkPoly(
      rp([
        [-headR * 0.2, -headR * 0.5],
        [-headR * 1.65, -headR * 1.65],
        [-headR * 1.25, -headR * 0.55],
        [-headR * 0.3, -headR * 0.2],
      ]),
      PALETTE.parchment,
      1.9,
      PALETTE.frostIce
    );
  } else if (helm === 'feather_band') {
    s.inkPoly(
      rp([
        [-headR * 1.05, -headR * 0.5],
        [headR * 1.05, -headR * 0.5],
        [headR * 1.05, -headR * 0.1],
        [-headR * 1.05, -headR * 0.1],
      ]),
      PALETTE.fjordTeal,
      1.8
    );
    // Upright twin feathers
    s.inkPoly(
      rp([
        [-headR * 0.3, -headR * 0.5],
        [-headR * 0.8, -headR * 1.9],
        [headR * 0.1, -headR * 1.7],
        [headR * 0.1, -headR * 0.5],
      ]),
      PALETTE.jadeBright,
      1.8
    );
    s.inkPoly(
      rp([
        [0, -headR * 0.5],
        [headR * 0.1, -headR * 1.7],
        [headR * 0.7, -headR * 1.4],
        [headR * 0.4, -headR * 0.5],
      ]),
      PALETTE.sunGold,
      1.8
    );
  } else if (helm === 'jaguar_head') {
    // Open-jaw jaguar helmet framing face!
    s.inkPoly(
      rp([
        [-headR * 1.15, headR * 0.4],
        [-headR * 1.1, -headR * 1.1],
        [-headR * 0.3, -headR * 1.45],
        [headR * 0.75, -headR * 1.3],
        [headR * 1.38, -headR * 0.5],
        [headR * 0.9, -headR * 0.25],
        [-headR * 0.3, -headR * 0.35],
        [-headR * 0.45, headR * 0.55],
      ]),
      PALETTE.sunGold,
      2.2,
      PALETTE.parchment
    );
    // Jaguar ears & spots
    s.inkCircle(...rotatePt(hx - headR * 0.35, hy - headR * 1.35, hx, hy, rot), 3.0 * sc, PALETTE.sunGold, 1.8);
    s.fillCircle(...rotatePt(hx - headR * 0.5, hy - headR * 0.65, hx, hy, rot), 1.8 * sc, PALETTE.ink);
    s.fillCircle(...rotatePt(hx + headR * 0.15, hy - headR * 0.85, hx, hy, rot), 1.8 * sc, PALETTE.ink);
    // White fang peeking from snout
    s.inkPoly(
      rp([
        [headR * 0.8, -headR * 0.35],
        [headR * 1.0, headR * 0.05],
        [headR * 1.15, -headR * 0.4],
      ]),
      PALETTE.parchment,
      1.3
    );
  } else if (helm === 'jungle_crest') {
    // Lush multi-feather Aztec fan
    const colors = [PALETTE.jadeBright, PALETTE.crimsonBanner, PALETTE.sunGold, PALETTE.jadeBright];
    for (let i = 0; i < 4; i++) {
      const a = -2.25 + i * 0.45;
      const fx = Math.cos(a) * headR * 2.15;
      const fy = Math.sin(a) * headR * 2.15;
      const p0 = rotatePt(hx, hy - headR * 0.5, hx, hy, rot);
      const p1 = rotatePt(hx + fx, hy - headR * 0.3 + fy, hx, hy, rot);
      s.inkCapsule(p0[0], p0[1], p1[0], p1[1], 2.8 * sc, colors[i], 1.7);
    }
    s.inkPoly(
      rp([
        [-headR * 1.05, -headR * 0.55],
        [headR * 1.08, -headR * 0.55],
        [headR * 1.05, -headR * 0.12],
        [-headR * 1.05, -headR * 0.12],
      ]),
      PALETTE.sunGold,
      1.8
    );
  } else if (helm === 'skull_mask') {
    // Dark hood + horned bone skull crest
    s.inkPoly(
      rp([
        [-headR * 1.2, headR * 0.65],
        [-headR * 1.25, -headR * 1.15],
        [0, -headR * 1.55],
        [headR * 1.1, -headR * 0.95],
        [headR * 0.7, -headR * 0.35],
        [-headR * 0.4, -headR * 0.35],
        [-headR * 0.6, headR * 0.65],
      ]),
      PALETTE.arcanePlum,
      2.2
    );
    // Bone mask over face
    s.inkEllipse(...rotatePt(hx + 3 * sc, hy - 0.5 * sc, hx, hy, rot), headR * 0.68, headR * 0.85, PALETTE.parchment, 2.0, rot);
    s.fillCircle(...rotatePt(hx + 4.8 * sc, hy - 1.5 * sc, hx, hy, rot), 2.3 * sc, PALETTE.ink);
    s.fillCircle(...rotatePt(hx + 5.0 * sc, hy - 1.5 * sc, hx, hy, rot), 1.3 * sc, PALETTE.jadeBright);
    // Bone horns atop hood
    const b0 = rotatePt(hx - 2 * sc, hy - headR * 1.2, hx, hy, rot);
    const b1 = rotatePt(hx - 11 * sc, hy - headR * 2.1, hx, hy, rot);
    const b2 = rotatePt(hx + 9 * sc, hy - headR * 2.1, hx, hy, rot);
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.2 * sc, PALETTE.parchment, 1.6);
    s.inkCapsule(b0[0], b0[1], b2[0], b2[1], 2.2 * sc, PALETTE.parchment, 1.6);
  } else if (helm === 'sun_crown') {
    // Monumental Aztec sun-ray crown
    for (let i = -2; i <= 2; i++) {
      const a = -Math.PI * 0.5 + i * 0.36;
      const p0 = rotatePt(hx + Math.cos(a) * headR * 0.8, hy + Math.sin(a) * headR * 0.8, hx, hy, rot);
      const p1 = rotatePt(hx + Math.cos(a) * headR * 2.2, hy + Math.sin(a) * headR * 2.2, hx, hy, rot);
      s.inkCapsule(p0[0], p0[1], p1[0], p1[1], 3.0 * sc, i % 2 === 0 ? PALETTE.sunGold : PALETTE.jadeBright, 1.9);
    }
    s.inkPoly(
      rp([
        [-headR * 1.15, -headR * 0.15],
        [-headR * 1.0, -headR * 1.1],
        [headR * 1.0, -headR * 1.1],
        [headR * 1.15, -headR * 0.15],
      ]),
      PALETTE.sunGold,
      2.2,
      PALETTE.parchment
    );
  } else if (helm === 'straw_hat') {
    // Iconic wide conical straw hat
    s.inkPoly(
      rp([
        [-headR * 2.05, -headR * 0.25],
        [0, -headR * 1.65],
        [headR * 2.05, -headR * 0.25],
        [0, -headR * 0.05],
      ]),
      PALETTE.sunGold,
      2.3,
      PALETTE.parchment
    );
    s.strokePoly(
      rp([
        [-headR * 1.95, -headR * 0.25],
        [headR * 1.95, -headR * 0.25],
      ]),
      2.2,
      PALETTE.earthUmber,
      false
    );
  } else if (helm === 'monk_head') {
    // Crimson headband + specular shine on shaved head
    s.fillCircle(...rotatePt(hx - 2.5 * sc, hy - headR * 0.45, hx, hy, rot), 3.0 * sc, PALETTE.parchment, 0.75);
    s.inkPoly(
      rp([
        [-headR * 1.04, -headR * 0.48],
        [headR * 1.04, -headR * 0.48],
        [headR * 1.04, -headR * 0.15],
        [-headR * 1.04, -headR * 0.15],
      ]),
      PALETTE.crimsonBanner,
      1.7
    );
  } else if (helm === 'dynasty_helm') {
    // Lacquered pointed imperial helmet with crimson plume
    s.inkPoly(
      rp([
        [-headR * 1.35, -headR * 0.1],
        [-headR * 0.85, -headR * 1.1],
        [0, -headR * 1.55],
        [headR * 0.85, -headR * 1.1],
        [headR * 1.35, -headR * 0.1],
      ]),
      PALETTE.slateNight,
      2.2,
      PALETTE.mistBlue
    );
    s.inkPoly(
      rp([
        [-headR * 1.25, -headR * 0.28],
        [headR * 1.25, -headR * 0.28],
        [headR * 1.25, -headR * 0.02],
        [-headR * 1.25, -headR * 0.02],
      ]),
      PALETTE.sunGold,
      1.6
    );
    const ptTop = rotatePt(hx, hy - headR * 1.55, hx, hy, rot);
    const ptTail = rotatePt(hx - 9 * sc, hy - headR * 1.9, hx, hy, rot);
    s.inkCapsule(ptTop[0], ptTop[1], ptTail[0], ptTail[1], 2.5 * sc, PALETTE.crimsonBanner, 1.6);
  } else if (helm === 'ninja_cowl') {
    // Full stealth hood leaving narrow eye slit
    s.inkCircle(hx, hy, headR * 1.04, PALETTE.slateNight, 2.2, PALETTE.mistBlue);
    s.inkPoly(
      rp([
        [0, -headR * 0.35],
        [headR * 1.02, -headR * 0.35],
        [headR * 1.02, headR * 0.12],
        [0, headR * 0.12],
      ]),
      PALETTE.skinWarm,
      1.6
    );
    s.fillCircle(...rotatePt(hx + 4.5 * sc, hy - 1.2 * sc, hx, hy, rot), 1.9 * sc, PALETTE.ink);
    // Crimson headband
    s.inkPoly(
      rp([
        [-headR * 1.06, -headR * 0.56],
        [headR * 1.06, -headR * 0.56],
        [headR * 1.06, -headR * 0.26],
        [-headR * 1.06, -headR * 0.26],
      ]),
      PALETTE.crimsonBanner,
      1.7
    );
  } else if (helm === 'lotus_crown') {
    // Ornate golden lotus headpiece
    s.inkPoly(
      rp([
        [-headR * 1.05, -headR * 0.35],
        [-headR * 0.85, -headR * 1.25],
        [0, -headR * 1.68],
        [headR * 0.85, -headR * 1.25],
        [headR * 1.05, -headR * 0.35],
      ]),
      PALETTE.sunGold,
      2.0,
      PALETTE.parchment
    );
    s.inkCircle(...rotatePt(hx, hy - headR * 1.05, hx, hy, rot), 3.0 * sc, PALETTE.jadeBright, 1.5);
  }
}

function drawWeapon(s, weapon, hx, hy, ang, sc, strikeFlash, slashColor, state, f) {
  const c = Math.cos(ang);
  const sn = Math.sin(ang);
  const pt = (along, perp = 0) => [
    hx + (along * c - perp * sn) * sc,
    hy + (along * sn + perp * c) * sc,
  ];

  // Weapon slash smear arc behind blade on strike impact frame!
  if (
    strikeFlash &&
    ['battleaxe', 'macuahuitl', 'bo_staff', 'twin_katanas', 'sun_club', 'rune_spear', 'short_spear', 'bone_dagger', 'pickaxe', 'obsidian_pick'].includes(weapon)
  ) {
    s.fillArc(hx - 2 * sc, hy, 25 * sc, 16 * sc, -1.25, 0.85, slashColor, 0.84);
    s.fillArc(hx - 2 * sc, hy, 22.5 * sc, 19 * sc, -1.1, 0.75, PALETTE.parchment, 0.92);
  }

  if (weapon === 'pickaxe' || weapon === 'obsidian_pick') {
    const [b0, b1] = [pt(-8), pt(22)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.2 * sc, PALETTE.earthUmber, 1.8);
    const headCol = weapon === 'obsidian_pick' ? PALETTE.slateNight : PALETTE.mistBlue;
    const headHi = weapon === 'obsidian_pick' ? PALETTE.fjordTeal : PALETTE.frostIce;
    s.inkPoly([pt(16, -11), pt(24, -6), pt(24, 7), pt(16, 12), pt(20, 0)], headCol, 2.0, headHi);
  } else if (weapon === 'battleaxe') {
    const [b0, b1] = [pt(-11), pt(27)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.4 * sc, PALETTE.earthUmber, 1.9);
    // Double-sided heavy Viking axe head
    s.inkPoly(
      [pt(15, -3), pt(28, -13), pt(32, -5), pt(32, 5), pt(28, 13), pt(15, 3)],
      PALETTE.mistBlue,
      2.2,
      PALETTE.frostIce
    );
    s.inkPoly([pt(27, -11), pt(32, -5), pt(32, 5), pt(27, 11), pt(25, 0)], PALETTE.frostIce, 1.4);
  } else if (weapon === 'throwing_axe') {
    const [b0, b1] = [pt(-6), pt(17)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.1 * sc, PALETTE.earthUmber, 1.8);
    s.inkPoly([pt(10, -2), pt(18, -10), pt(22, -2), pt(18, 6), pt(10, 2)], PALETTE.frostIce, 2.0, PALETTE.parchment);
    if (strikeFlash) {
      s.fillArc(hx + 16 * sc, hy - 4 * sc, 12 * sc, 8 * sc, -1.0, 1.0, PALETTE.frostIce, 0.85);
    }
  } else if (weapon === 'short_spear' || weapon === 'rune_spear') {
    const len = weapon === 'rune_spear' ? 27 : 25;
    const [b0, b1] = [pt(-11), pt(len)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.1 * sc, PALETTE.earthUmber, 1.8);
    const tipCol = weapon === 'rune_spear' ? PALETTE.sunGold : PALETTE.frostIce;
    s.inkPoly([pt(len - 2, -4.8), pt(len + 10, 0), pt(len - 2, 4.8)], tipCol, 2.0, PALETTE.parchment);
  } else if (weapon === 'macuahuitl') {
    // Broad flat Aztec wooden paddle-sword lined with obsidian blades
    const [b0, b1] = [pt(-7), pt(27)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.2 * sc, PALETTE.earthUmber, 1.8);
    s.inkPoly([pt(7, -4.5), pt(28, -5.5), pt(30, 0), pt(28, 5.5), pt(7, 4.5)], PALETTE.earthUmber, 2.1);
    // Obsidian teeth along both edges
    for (let t = 10; t <= 25; t += 5) {
      s.inkPoly([pt(t - 1.5, -5), pt(t + 0.5, -9.5), pt(t + 2.5, -5)], PALETTE.slateNight, 1.4, PALETTE.frostIce);
      s.inkPoly([pt(t - 1.5, 5), pt(t + 0.5, 9.5), pt(t + 2.5, 5)], PALETTE.slateNight, 1.4, PALETTE.frostIce);
    }
  } else if (weapon === 'blowgun') {
    // Aimed forward during attack/walk!
    const aimAng = state === 'die' ? ang : state === 'attack' ? (f === 0 ? -0.25 : 0.0) : -0.1;
    const bc = Math.cos(aimAng);
    const bs = Math.sin(aimAng);
    const x1 = hx - 6 * sc * bc;
    const y1 = hy - 6 * sc * bs - 4 * sc;
    const x2 = hx + 27 * sc * bc;
    const y2 = hy + 27 * sc * bs - 4 * sc;
    s.inkCapsule(x1, y1, x2, y2, 2.2 * sc, PALETTE.meadowSage, 1.9, PALETTE.parchment);
    if (strikeFlash) {
      s.inkCircle(x2 + 6 * sc, y2, 6.5 * sc, PALETTE.jadeBright, 1.8, PALETTE.parchment);
      s.fillCircle(x2 + 13 * sc, y2 - 3 * sc, 3.0 * sc, PALETTE.jadeBright, 0.85);
      s.fillCircle(x2 + 12 * sc, y2 + 4 * sc, 2.4 * sc, PALETTE.sunGold, 0.85);
    }
  } else if (weapon === 'skull_staff') {
    const [b0, b1] = [pt(-14), pt(26)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.2 * sc, PALETTE.barkDark, 1.9);
    const [sx, sy] = pt(27);
    s.fillCircle(sx, sy, (strikeFlash ? 11 : 7) * sc, PALETTE.arcanePlum, 0.45);
    s.inkCircle(sx, sy, 5.5 * sc, PALETTE.parchment, 2.0);
    s.fillCircle(sx + 1.5 * sc, sy - 1 * sc, 1.6 * sc, PALETTE.jadeBright);
    if (strikeFlash) {
      s.inkCircle(sx + 9 * sc, sy, 6.0 * sc, PALETTE.jadeBright, 1.7, PALETTE.parchment);
    }
  } else if (weapon === 'sun_club') {
    // Colossal carved monolith sun club
    const [b0, b1] = [pt(-8), pt(23)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.8 * sc, PALETTE.earthUmber, 2.1);
    s.inkPoly(
      [pt(9, -5), pt(25, -8.5), pt(28, 0), pt(25, 8.5), pt(9, 5)],
      PALETTE.slateNight,
      2.3,
      PALETTE.sunGold
    );
    const [gx, gy] = pt(18);
    s.inkCircle(gx, gy, 4.0 * sc, PALETTE.sunGold, 1.6, PALETTE.parchment);
  } else if (weapon === 'bone_dagger') {
    s.inkPoly([pt(-3, -2), pt(18, 0), pt(-3, 2.5)], PALETTE.slateNight, 1.9, PALETTE.frostIce);
    s.inkCapsule(...pt(-6), ...pt(0), 2.0 * sc, PALETTE.earthUmber, 1.5);
  } else if (weapon === 'bo_staff') {
    const [b0, b1] = [pt(-17), pt(26)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.2 * sc, PALETTE.earthUmber, 1.9, PALETTE.parchment);
    s.inkCapsule(...pt(-17), ...pt(-13), 2.5 * sc, PALETTE.sunGold, 1.6);
    s.inkCapsule(...pt(22), ...pt(26), 2.5 * sc, PALETTE.sunGold, 1.6);
  } else if (weapon === 'rocket_launcher') {
    // Shoulder-mounted crimson firework cannon tube!
    const aimAng = state === 'die' ? ang : state === 'attack' ? (f === 0 ? -0.35 : -0.1) : -0.22;
    const rc = Math.cos(aimAng);
    const rs = Math.sin(aimAng);
    const x1 = hx - 12 * sc * rc;
    const y1 = hy - 12 * sc * rs - 5 * sc;
    const x2 = hx + 22 * sc * rc;
    const y2 = hy + 22 * sc * rs - 5 * sc;
    s.inkCapsule(x1, y1, x2, y2, 4.6 * sc, PALETTE.crimsonBanner, 2.2, PALETTE.amberForge);
    s.inkCircle(x2, y2, 4.6 * sc, PALETTE.sunGold, 1.8);
    s.fillCircle(x2, y2, 2.5 * sc, PALETTE.ink);
    if (strikeFlash) {
      s.inkCircle(x2 + 8 * sc, y2, 8.5 * sc, PALETTE.amberForge, 1.8, PALETTE.sunGold);
      s.fillCircle(x2 + 9 * sc, y2, 4.5 * sc, PALETTE.parchment);
    }
  } else if (weapon === 'twin_katanas') {
    const [b0, b1] = [pt(-5), pt(24)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 1.9 * sc, PALETTE.frostIce, 1.9, PALETTE.parchment);
    s.inkCapsule(...pt(-6), ...pt(1), 2.2 * sc, PALETTE.crimsonBanner, 1.6);
  } else if (weapon === 'lotus_staff') {
    const [b0, b1] = [pt(-14), pt(26)];
    s.inkCapsule(b0[0], b0[1], b1[0], b1[1], 2.1 * sc, PALETTE.earthUmber, 1.8);
    const [lx, ly] = pt(27);
    s.inkCircle(lx, ly, 6.2 * sc, PALETTE.jadeBright, 1.9, PALETTE.parchment);
    s.fillCircle(lx, ly, 3.0 * sc, PALETTE.sunGold);
    if (strikeFlash) {
      s.inkCircle(lx + 10 * sc, ly, 6.5 * sc, PALETTE.jadeBright, 1.7, PALETTE.parchment);
    }
  }
}

// ============================================================================
// 5. BESPOKE SIEGE ENGINE RENDERERS (Catapult, Totem Ram, Dragon Cannon)
// ============================================================================
function drawWheel(s, cx, cy, r, rot, rimCol = PALETTE.earthUmber, hubCol = PALETTE.sunGold) {
  s.inkCircle(cx, cy, r, rimCol, 2.4);
  s.inkCircle(cx, cy, r * 0.68, PALETTE.barkDark, 1.8);
  for (let i = 0; i < 4; i++) {
    const a = rot + (i * Math.PI) / 2;
    s.fillCapsule(
      cx - Math.cos(a) * r * 0.68,
      cy - Math.sin(a) * r * 0.68,
      cx + Math.cos(a) * r * 0.68,
      cy + Math.sin(a) * r * 0.68,
      1.6,
      rimCol
    );
  }
  s.inkCircle(cx, cy, r * 0.28, hubCol, 1.8, PALETTE.parchment);
}

function drawSiegeUnit(s, spec, state, f) {
  const cx = spec.w * 0.5;
  const groundY = spec.h - 4;
  const wheelRot = state === 'walk' ? f * 0.78 : 0;
  const joltY = state === 'walk' ? (f % 2 === 0 ? 0 : -2.2) : state === 'idle' && f === 1 ? -1 : 0;
  const recoilX = state === 'hit' ? -6 : state === 'attack' && f === 2 ? -4 : 0;

  // Ground shadow
  s.fillEllipse(cx, groundY + 1, 44, 5, PALETTE.ink, 0, 0.3);

  // Death collapse progress
  const dieDrop = state === 'die' ? (f === 0 ? 4 : f === 1 ? 14 : 24) : 0;
  const dieTilt = state === 'die' ? (f === 0 ? -0.14 : f === 1 ? -0.28 : -0.4) : 0;
  const ox = cx + recoilX;
  const oy = groundY + joltY + dieDrop * 0.4;

  const rp = (pts) => s.rotPts(pts, ox, oy - 16, dieTilt);

  if (spec.id === 'viking_catapult') {
    // Throwing arm angle
    let armAng = -2.25; // cocked back slightly
    let hasBoulder = true;
    if (state === 'idle' && f === 1) armAng = -2.18;
    else if (state === 'attack') {
      if (f === 0) armAng = -2.75; // fully pulled back
      else if (f === 1) armAng = -1.65; // whipping up
      else if (f === 2) {
        armAng = -0.82; // snapped forward!
        hasBoulder = false;
      } else {
        armAng = -1.35;
        hasBoulder = false;
      }
    } else if (state === 'die') {
      armAng = -0.3;
      hasBoulder = false;
    }

    // Throwing arm behind frame
    const pivotX = ox - 4;
    const pivotY = oy - 24;
    const tipX = pivotX + Math.cos(armAng) * 44;
    const tipY = pivotY + Math.sin(armAng) * 44;
    s.inkCapsule(pivotX, pivotY, tipX, tipY, 4.2, PALETTE.earthUmber, 2.2);
    // Bucket spoon
    s.inkCircle(tipX, tipY, 10, PALETTE.barkDark, 2.2);
    if (hasBoulder) {
      s.inkCircle(tipX, tipY - 3, 9.5, PALETTE.slateNight, 2.2, PALETTE.frostIce);
      s.fillCircle(tipX + 2, tipY - 5, 4, PALETTE.amberForge, 0.85);
    }
    if (state === 'attack' && f === 2) {
      // Launch wind arc!
      s.fillArc(pivotX, pivotY, 52, 42, -2.2, -0.75, PALETTE.frostIce, 0.8);
      s.fillArc(pivotX, pivotY, 48, 45, -2.1, -0.8, PALETTE.parchment, 0.85);
    }

    // Heavy timber chassis
    s.inkPoly(
      rp([
        [-42, -6],
        [44, -6],
        [48, 4],
        [-44, 4],
      ]),
      PALETTE.earthUmber,
      2.5,
      PALETTE.amberForge
    );
    // A-frame upright support with cobalt shield decoration
    s.inkPoly(
      rp([
        [-22, -6],
        [4, -38],
        [14, -38],
        [24, -6],
        [14, -6],
        [8, -26],
        [-10, -6],
      ]),
      PALETTE.barkDark,
      2.4
    );
    // Viking prow dragon ornament on front
    s.inkPoly(
      rp([
        [36, -6],
        [52, -22],
        [56, -15],
        [45, -2],
      ]),
      PALETTE.vikingCobalt,
      2.2,
      PALETTE.sunGold
    );
    // Decorative side shield
    s.inkCircle(ox + 8, oy - 22, 10, PALETTE.vikingCobalt, 2.2, PALETTE.frostIce);
    s.inkCircle(ox + 8, oy - 22, 3.8, PALETTE.sunGold, 1.6);

    // Spoked iron-rimmed wheels
    drawWheel(s, ox - 25, groundY - 13, 13.5, wheelRot, PALETTE.earthUmber, PALETTE.frostIce);
    drawWheel(s, ox + 24, groundY - 13, 13.5, wheelRot, PALETTE.earthUmber, PALETTE.frostIce);
  } else if (spec.id === 'aztec_totem_ram') {
    const ramExtend = state === 'attack' ? (f === 0 ? -12 : f === 1 ? 6 : f === 2 ? 20 : 6) : 0;

    // Wheeled stepped temple frame
    s.inkPoly(
      rp([
        [-42, -4],
        [40, -4],
        [40, 5],
        [-42, 5],
      ]),
      PALETTE.earthUmber,
      2.4
    );
    // Temple roof canopy (Aztec stepped silhouette)
    s.inkPoly(
      rp([
        [-36, -4],
        [-32, -46],
        [30, -46],
        [34, -4],
        [24, -4],
        [22, -36],
        [-24, -36],
        [-26, -4],
      ]),
      PALETTE.fjordTeal,
      2.4,
      PALETTE.jadeBright
    );
    // Stepped crown atop shrine
    s.inkPoly(
      rp([
        [-36, -46],
        [-26, -58],
        [24, -58],
        [34, -46],
      ]),
      PALETTE.earthUmber,
      2.4,
      PALETTE.parchment
    );
    s.inkPoly(
      rp([
        [-18, -58],
        [-12, -70],
        [10, -70],
        [16, -58],
      ]),
      PALETTE.sunGold,
      2.2,
      PALETTE.parchment
    );
    // Crimson banners hanging from eaves
    s.inkRect(ox - 34, oy - 48, 8, 18, PALETTE.crimsonBanner, 1.8);
    s.inkRect(ox + 22, oy - 48, 8, 18, PALETTE.crimsonBanner, 1.8);

    // Suspended golden jaguar battering ram beam!
    const ramX = ox + ramExtend;
    const ramY = oy - 28;
    // Suspension chains
    s.fillCapsule(ox - 12, oy - 50, ramX - 10, ramY, 1.8, PALETTE.ink);
    s.fillCapsule(ox + 12, oy - 50, ramX + 12, ramY, 1.8, PALETTE.ink);
    // Heavy log
    s.inkRect(ramX - 28, ramY - 7, 56, 14, PALETTE.barkDark, 2.3);
    // Golden sculpted jaguar head at front tip
    s.inkPoly(
      [
        [ramX + 24, ramY - 12],
        [ramX + 42, ramY - 8],
        [ramX + 46, ramY + 2],
        [ramX + 38, ramY + 11],
        [ramX + 24, ramY + 10],
      ],
      PALETTE.sunGold,
      2.3,
      PALETTE.parchment
    );
    s.fillCircle(ramX + 36, ramY - 3, 2.4, PALETTE.jadeBright);

    if (state === 'attack' && f === 2) {
      // Golden impact shockwave!
      s.fillArc(ramX + 42, ramY, 22, 13, -1.25, 1.25, PALETTE.sunGold, 0.88);
      s.fillArc(ramX + 44, ramY, 17, 13, -1.0, 1.0, PALETTE.parchment, 0.9);
    }

    // Stone rollers / wheels
    drawWheel(s, ox - 24, groundY - 12, 12.5, wheelRot, PALETTE.slateNight, PALETTE.sunGold);
    drawWheel(s, ox + 22, groundY - 12, 12.5, wheelRot, PALETTE.slateNight, PALETTE.sunGold);
  } else if (spec.id === 'chinese_cannon') {
    const kick = state === 'attack' ? (f === 2 ? -8 : f === 3 ? -4 : 0) : 0;
    const barrelElev = state === 'attack' && f === 0 ? -0.22 : -0.14;
    const bx = ox + kick;
    const by = oy - 34;

    // Ornate red-and-gold lacquer wooden carriage
    s.inkPoly(
      rp([
        [-42, 0],
        [-30, -18],
        [28, -18],
        [36, 0],
      ]),
      PALETTE.crimsonBanner,
      2.5,
      PALETTE.amberForge
    );
    // Gold trim frame
    s.inkPoly(
      rp([
        [-28, -18],
        [26, -18],
        [26, -12],
        [-28, -12],
      ]),
      PALETTE.sunGold,
      1.8
    );

    // Sculpted Dragon Cannon Barrel!
    const barrelPts = s.rotPts(
      [
        [-30, -11],
        [34, -14],
        [44, -17],
        [46, 13],
        [34, 10],
        [-30, 12],
      ],
      bx,
      by,
      barrelElev + dieTilt
    );
    s.inkPoly(barrelPts, PALETTE.slateNight, 2.5, PALETTE.mistBlue);

    // Gold dragon bands & dorsal crest along barrel
    for (const rx of [-18, 0, 18]) {
      const band = s.rotPts(
        [
          [rx - 3, -12],
          [rx + 3, -12],
          [rx + 3, 11],
          [rx - 3, 11],
        ],
        bx,
        by,
        barrelElev + dieTilt
      );
      s.inkPoly(band, PALETTE.sunGold, 1.8);
    }
    // Dragon muzzle snout & fiery eye
    const snout = s.rotPts(
      [
        [26, -15],
        [44, -19],
        [47, -6],
        [30, -5],
      ],
      bx,
      by,
      barrelElev + dieTilt
    );
    s.inkPoly(snout, PALETTE.sunGold, 2.1, PALETTE.parchment);
    const eyePt = rotatePt(bx + 34, by - 11, bx, by, barrelElev + dieTilt);
    s.fillCircle(eyePt[0], eyePt[1], 2.4, PALETTE.crimsonBanner);

    // Rear fuse spark on wind-up
    if (state === 'attack' && (f === 0 || f === 1)) {
      const fusePt = rotatePt(bx - 33, by - 12, bx, by, barrelElev + dieTilt);
      s.inkCircle(fusePt[0], fusePt[1], 5, PALETTE.sunGold, 1.6, PALETTE.parchment);
    }
    // Huge explosive muzzle blast on attack frame 2!
    if (state === 'attack' && f === 2) {
      const mPt = rotatePt(bx + 50, by - 3, bx, by, barrelElev + dieTilt);
      s.inkCircle(mPt[0] + 2, mPt[1], 14, PALETTE.amberForge, 2.0, PALETTE.sunGold);
      s.fillCircle(mPt[0] + 1, mPt[1], 8.5, PALETTE.sunGold);
      s.fillCircle(mPt[0], mPt[1], 4.8, PALETTE.parchment);
      s.fillCircle(mPt[0] + 14, mPt[1] - 9, 4.2, PALETTE.amberForge);
      s.fillCircle(mPt[0] + 13, mPt[1] + 8, 3.8, PALETTE.sunGold);
    }

    // Large lacquered spoked wheels
    drawWheel(s, ox - 20, groundY - 14, 14.5, wheelRot, PALETTE.crimsonBanner, PALETTE.sunGold);
    drawWheel(s, ox + 19, groundY - 14, 14.5, wheelRot, PALETTE.crimsonBanner, PALETTE.sunGold);
  }

  // Smoke & crack lines on die frames
  if (state === 'die') {
    s.fillCircle(ox - 10, oy - 32, 10, PALETTE.slateNight, 0.55);
    s.fillCircle(ox + 12, oy - 38, 12, PALETTE.mistBlue, 0.45);
    if (f >= 1) {
      s.fillCircle(ox, oy - 22, 6, PALETTE.amberForge, 0.85);
      s.fillCircle(ox + 2, oy - 24, 3.5, PALETTE.sunGold, 0.9);
    }
  }
}

// ============================================================================
// 6. BASES (180x190), TURRETS (64x72), GOLD MINES (110x90)
// ============================================================================
function drawDamageCracks(s, cx, groundY, dmgState) {
  if (dmgState === 'intact') return;
  // Jagged dark ink cracks
  s.strokePoly(
    [
      [cx - 32, groundY - 75],
      [cx - 20, groundY - 56],
      [cx - 26, groundY - 38],
      [cx - 12, groundY - 22],
    ],
    3.0,
    PALETTE.ink,
    false
  );
  s.strokePoly(
    [
      [cx + 28, groundY - 88],
      [cx + 18, groundY - 64],
      [cx + 30, groundY - 46],
    ],
    2.8,
    PALETTE.ink,
    false
  );
  if (dmgState === 'ruined') {
    // Smoldering rubble & fire embers
    for (const [rx, ry, r] of [
      [-48, -10, 14],
      [-20, -14, 16],
      [18, -12, 17],
      [48, -9, 13],
    ]) {
      s.inkCircle(cx + rx, groundY + ry, r, PALETTE.slateNight, 2.4, PALETTE.mistBlue);
    }
    for (const [fx, fy, fr] of [
      [-24, -26, 10],
      [12, -32, 12],
      [34, -20, 8],
    ]) {
      s.fillCircle(cx + fx, groundY + fy, fr, PALETTE.amberForge, 0.88);
      s.fillCircle(cx + fx, groundY + fy - 3, fr * 0.55, PALETTE.sunGold, 0.92);
    }
  }
}

function drawBaseSprite(s, faction, dmgState) {
  const cx = 90;
  const groundY = 186;
  const ruined = dmgState === 'ruined';
  const damaged = dmgState === 'damaged';

  s.fillEllipse(cx, groundY, 76, 8, PALETTE.ink, 0, 0.32);

  if (faction === 'vikings') {
    // Stone foundation plinth
    s.inkRect(cx - 72, groundY - 22, 144, 22, PALETTE.mistBlue, 2.8, PALETTE.frostIce);
    // Timber longhouse walls
    const wallH = ruined ? 42 : 76;
    s.inkRect(cx - 64, groundY - 22 - wallH, 128, wallH, PALETTE.earthUmber, 2.8, PALETTE.amberForge);
    // Vertical timber planks
    for (let px = -48; px <= 48; px += 16) {
      s.fillCapsule(cx + px, groundY - 22 - wallH + 2, cx + px, groundY - 24, 1.3, PALETTE.barkDark);
    }
    // Arched oak gate with iron hinges
    s.inkPoly(
      [
        [cx - 22, groundY - 4],
        [cx - 22, groundY - 52],
        [cx - 12, groundY - 64],
        [cx + 12, groundY - 64],
        [cx + 22, groundY - 52],
        [cx + 22, groundY - 4],
      ],
      PALETTE.barkDark,
      2.8
    );
    s.inkRect(cx - 16, groundY - 48, 32, 4, PALETTE.mistBlue, 1.6);
    s.inkRect(cx - 16, groundY - 26, 32, 4, PALETTE.mistBlue, 1.6);

    if (!ruined) {
      // Steep Nordic shingled A-frame roof!
      const roofShift = damaged ? 4 : 0;
      s.inkPoly(
        [
          [cx - 78, groundY - 88],
          [cx, groundY - 164 + roofShift],
          [cx + 78, groundY - 88],
          [cx + 64, groundY - 80],
          [cx, groundY - 142 + roofShift],
          [cx - 64, groundY - 80],
        ],
        PALETTE.slateNight,
        2.8,
        PALETTE.mistBlue
      );
      // Inner gable wood
      s.inkPoly(
        [
          [cx - 56, groundY - 94],
          [cx, groundY - 144 + roofShift],
          [cx + 56, groundY - 94],
        ],
        PALETTE.earthUmber,
        2.4
      );
      // Crossed golden dragon gable finials at roof peak
      s.inkCapsule(cx - 18, groundY - 178 + roofShift, cx + 10, groundY - 146 + roofShift, 3.6, PALETTE.sunGold, 2.0);
      s.inkCapsule(cx + 18, groundY - 178 + roofShift, cx - 10, groundY - 146 + roofShift, 3.6, PALETTE.sunGold, 2.0);
      // Cobalt war banners & hanging round shields
      s.inkPoly(
        [
          [cx - 56, groundY - 84],
          [cx - 38, groundY - 84],
          [cx - 38, groundY - 42],
          [cx - 47, groundY - 32],
          [cx - 56, groundY - 42],
        ],
        PALETTE.vikingCobalt,
        2.2,
        PALETTE.frostIce
      );
      s.inkPoly(
        [
          [cx + 38, groundY - 84],
          [cx + 56, groundY - 84],
          [cx + 56, groundY - 42],
          [cx + 47, groundY - 32],
          [cx + 38, groundY - 42],
        ],
        PALETTE.vikingCobalt,
        2.2,
        PALETTE.frostIce
      );
      // Shields mounted on front beam
      for (const sx of [-42, 0, 42]) {
        s.inkCircle(cx + sx, groundY - 96, 11, PALETTE.vikingCobalt, 2.2, PALETTE.frostIce);
        s.inkCircle(cx + sx, groundY - 96, 4.2, PALETTE.sunGold, 1.6);
      }
    }
  } else if (faction === 'aztecs') {
    // Stepped Aztec Limestone Pyramid!
    const tiers = ruined
      ? [
          { w: 156, y: 0, h: 34 },
          { w: 124, y: 34, h: 32 },
        ]
      : [
          { w: 156, y: 0, h: 34 },
          { w: 126, y: 34, h: 32 },
          { w: 96, y: 66, h: 32 },
          { w: 66, y: 98, h: 28 },
        ];
    for (const t of tiers) {
      s.inkPoly(
        [
          [cx - t.w * 0.5, groundY - t.y],
          [cx - t.w * 0.45, groundY - t.y - t.h],
          [cx + t.w * 0.45, groundY - t.y - t.h],
          [cx + t.w * 0.5, groundY - t.y],
        ],
        PALETTE.earthUmber,
        2.6,
        PALETTE.parchment
      );
      // Teal carved frieze stripe
      s.inkRect(cx - t.w * 0.45, groundY - t.y - t.h + 3, t.w * 0.9, 6, PALETTE.fjordTeal, 1.6);
    }
    // Central monumental staircase
    const stairH = ruined ? 64 : 122;
    s.inkPoly(
      [
        [cx - 26, groundY],
        [cx - 18, groundY - stairH],
        [cx + 18, groundY - stairH],
        [cx + 26, groundY],
      ],
      PALETTE.parchment,
      2.6
    );
    for (let sy = 12; sy < stairH; sy += 11) {
      s.fillCapsule(cx - 20, groundY - sy, cx + 20, groundY - sy, 1.2, PALETTE.earthUmber);
    }
    // Dark temple doorway
    s.inkRect(cx - 15, groundY - 40, 30, 38, PALETTE.ink, 2.2);

    if (!ruined) {
      // Top Sun Sanctuary + radiant golden Sun Disc!
      const tilt = damaged ? 0.14 : 0;
      s.inkRect(cx - 28, groundY - 152, 56, 26, PALETTE.fjordTeal, 2.5, PALETTE.jadeBright);
      s.inkRect(cx - 10, groundY - 144, 20, 18, PALETTE.ink, 2.0);
      const sunX = cx;
      const sunY = groundY - 166;
      for (let i = 0; i < 8; i++) {
        const a = tilt + (i * Math.PI) / 4;
        s.inkCapsule(
          sunX + Math.cos(a) * 14,
          sunY + Math.sin(a) * 14,
          sunX + Math.cos(a) * 23,
          sunY + Math.sin(a) * 23,
          2.6,
          PALETTE.sunGold,
          1.7
        );
      }
      s.inkCircle(sunX, sunY, 15, PALETTE.sunGold, 2.4, PALETTE.parchment);
      s.inkCircle(sunX, sunY, 7, PALETTE.jadeBright, 1.8);

      // Twin jade fire braziers
      for (const bx of [-44, 44]) {
        s.inkRect(cx + bx - 6, groundY - 108, 12, 10, PALETTE.slateNight, 2.0);
        s.inkCircle(cx + bx, groundY - 114, 7, PALETTE.jadeBright, 1.7, PALETTE.parchment);
      }
    }
  } else if (faction === 'chinese') {
    // Imperial Stone Plinth
    s.inkRect(cx - 72, groundY - 18, 144, 18, PALETTE.parchment, 2.6, PALETTE.sunGold);
    // Ground floor crimson pillars & walls
    s.inkRect(cx - 58, groundY - 76, 116, 58, PALETTE.parchment, 2.6);
    for (const px of [-54, -28, 28, 54]) {
      s.inkRect(cx + px - 4, groundY - 76, 8, 58, PALETTE.crimsonBanner, 2.0);
    }
    // Arched crimson palace gate
    s.inkPoly(
      [
        [cx - 20, groundY - 18],
        [cx - 20, groundY - 56],
        [cx - 10, groundY - 68],
        [cx + 10, groundY - 68],
        [cx + 20, groundY - 56],
        [cx + 20, groundY - 18],
      ],
      PALETTE.crimsonBanner,
      2.6,
      PALETTE.amberForge
    );
    s.inkCircle(cx - 7, groundY - 40, 3.0, PALETTE.sunGold, 1.4);
    s.inkCircle(cx + 7, groundY - 40, 3.0, PALETTE.sunGold, 1.4);

    // Tier 1 sweeping pagoda eaves
    s.inkPoly(
      [
        [cx - 80, groundY - 74],
        [cx - 60, groundY - 96],
        [cx + 60, groundY - 96],
        [cx + 80, groundY - 74],
        [cx + 66, groundY - 70],
        [cx - 66, groundY - 70],
      ],
      PALETTE.crimsonBanner,
      2.6,
      PALETTE.amberForge
    );
    s.strokePoly(
      [
        [cx - 78, groundY - 74],
        [cx + 78, groundY - 74],
      ],
      3.0,
      PALETTE.sunGold,
      false
    );

    if (!ruined) {
      // Tier 2 upper pavilion
      const shift = damaged ? 5 : 0;
      s.inkRect(cx - 42, groundY - 134 + shift, 84, 38, PALETTE.parchment, 2.5);
      s.inkRect(cx - 12, groundY - 128 + shift, 24, 24, PALETTE.slateNight, 2.0);
      // Tier 2 upturned roof
      s.inkPoly(
        [
          [cx - 66, groundY - 130 + shift],
          [cx - 44, groundY - 154 + shift],
          [cx + 44, groundY - 154 + shift],
          [cx + 66, groundY - 130 + shift],
          [cx + 50, groundY - 126 + shift],
          [cx - 50, groundY - 126 + shift],
        ],
        PALETTE.crimsonBanner,
        2.6,
        PALETTE.amberForge
      );
      // Golden Pagoda Spire Finial
      s.inkPoly(
        [
          [cx - 14, groundY - 154 + shift],
          [cx, groundY - 182 + shift],
          [cx + 14, groundY - 154 + shift],
        ],
        PALETTE.sunGold,
        2.2,
        PALETTE.parchment
      );
      // Glowing hanging paper lanterns
      for (const lx of [-66, 66]) {
        s.fillCapsule(cx + lx, groundY - 70, cx + lx, groundY - 58, 1.2, PALETTE.ink);
        s.inkEllipse(cx + lx, groundY - 52, 6.5, 8.5, PALETTE.amberForge, 1.8, 0, PALETTE.sunGold);
      }
    }
  }

  drawDamageCracks(s, cx, groundY, dmgState);
}

function drawTurretSprite(s, faction) {
  const cx = 32;
  const groundY = 69;

  if (faction === 'vikings') {
    // Timber & iron watchtower ballista
    s.inkRect(cx - 16, groundY - 30, 32, 30, PALETTE.earthUmber, 2.4, PALETTE.amberForge);
    s.inkRect(cx - 20, groundY - 36, 40, 8, PALETTE.vikingCobalt, 2.2, PALETTE.frostIce);
    // Ballista bow arms & rail
    s.inkCapsule(cx - 10, groundY - 46, cx + 22, groundY - 46, 3.6, PALETTE.barkDark, 2.0);
    s.inkCurve(cx + 8, groundY - 62, cx - 2, groundY - 46, cx + 8, groundY - 32, 2.6, PALETTE.mistBlue, 1.9, 8);
    // Ready bolt
    s.inkCapsule(cx - 4, groundY - 46, cx + 26, groundY - 46, 1.8, PALETTE.frostIce, 1.6);
    s.inkCircle(cx, groundY - 20, 6.5, PALETTE.vikingCobalt, 1.8, PALETTE.sunGold);
  } else if (faction === 'aztecs') {
    // Stone serpent obelisk with glowing sun crystal
    s.inkPoly(
      [
        [cx - 18, groundY],
        [cx - 13, groundY - 42],
        [cx + 13, groundY - 42],
        [cx + 18, groundY],
      ],
      PALETTE.earthUmber,
      2.4,
      PALETTE.parchment
    );
    s.inkRect(cx - 15, groundY - 38, 30, 7, PALETTE.fjordTeal, 1.8);
    // Floating radiant crystal & feathers
    s.fillCircle(cx, groundY - 54, 13, PALETTE.sunGold, 0.35);
    s.inkPoly(
      [
        [cx, groundY - 66],
        [cx + 10, groundY - 54],
        [cx, groundY - 42],
        [cx - 10, groundY - 54],
      ],
      PALETTE.sunGold,
      2.2,
      PALETTE.parchment
    );
    s.inkCircle(cx, groundY - 54, 4, PALETTE.jadeBright, 1.4);
  } else if (faction === 'chinese') {
    // Crimson pagoda swivel cannon
    s.inkRect(cx - 15, groundY - 30, 30, 30, PALETTE.crimsonBanner, 2.4, PALETTE.amberForge);
    s.inkPoly(
      [
        [cx - 24, groundY - 28],
        [cx - 14, groundY - 38],
        [cx + 14, groundY - 38],
        [cx + 24, groundY - 28],
      ],
      PALETTE.sunGold,
      2.0
    );
    // Bronze dragon swivel cannon barrel
    s.inkPoly(
      [
        [cx - 12, groundY - 54],
        [cx + 24, groundY - 58],
        [cx + 26, groundY - 42],
        [cx - 12, groundY - 44],
      ],
      PALETTE.slateNight,
      2.4,
      PALETTE.mistBlue
    );
    s.inkRect(cx + 14, groundY - 58, 6, 15, PALETTE.sunGold, 1.7);
  }
}

function drawGoldMineSprite(s, rich) {
  const cx = 55;
  const groundY = 87;

  s.fillEllipse(cx, groundY, 48, 6, PALETTE.ink, 0, 0.3);

  // Craggy rocky cavern mound
  s.inkPoly(
    [
      [cx - 48, groundY],
      [cx - 42, groundY - 42],
      [cx - 22, groundY - 68],
      [cx + 6, groundY - 78],
      [cx + 34, groundY - 56],
      [cx + 48, groundY - 24],
      [cx + 48, groundY],
    ],
    rich ? PALETTE.slateNight : PALETTE.mistBlue,
    2.6,
    rich ? PALETTE.mistBlue : PALETTE.parchment
  );

  // Dark shaft tunnel entrance framed by timber beams
  s.inkRect(cx - 24, groundY - 44, 48, 44, PALETTE.ink, 2.2);
  // Stout timber posts & crossbeam
  s.inkRect(cx - 28, groundY - 48, 9, 48, PALETTE.earthUmber, 2.2);
  s.inkRect(cx + 19, groundY - 48, 9, 48, PALETTE.earthUmber, 2.2);
  s.inkRect(cx - 32, groundY - 55, 64, 10, PALETTE.earthUmber, 2.4, PALETTE.amberForge);

  // Glowing mine lantern under crossbeam
  s.inkCircle(cx, groundY - 40, 5.5, PALETTE.amberForge, 1.8, PALETTE.sunGold);
  s.fillCircle(cx, groundY - 40, 2.6, PALETTE.parchment);

  // Gleaming Gold Ore Nuggets & Crystals!
  const veins = rich
    ? [
        [-34, -22, 9],
        [-28, -56, 10],
        [4, -68, 12],
        [32, -38, 11],
        [36, -14, 10],
        [-10, -10, 9],
        [10, -10, 9],
      ]
    : [
        [-34, -18, 7],
        [-18, -60, 7],
        [24, -44, 8],
        [34, -14, 7],
        [8, -9, 7],
      ];

  for (const [vx, vy, vr] of veins) {
    s.inkPoly(
      [
        [cx + vx - vr, groundY + vy + vr * 0.4],
        [cx + vx - vr * 0.4, groundY + vy - vr * 0.9],
        [cx + vx + vr * 0.5, groundY + vy - vr * 0.7],
        [cx + vx + vr, groundY + vy + vr * 0.3],
        [cx + vx, groundY + vy + vr * 0.7],
      ],
      PALETTE.sunGold,
      2.0,
      PALETTE.parchment
    );
  }

  if (rich) {
    // Extra dazzling emerald/crystal highlights for rich contested mine
    for (const [gx, gy] of [
      [-14, -66],
      [22, -62],
      [0, -16],
    ]) {
      s.inkPoly(
        [
          [cx + gx, groundY + gy - 9],
          [cx + gx + 5, groundY + gy],
          [cx + gx, groundY + gy + 5],
          [cx + gx - 5, groundY + gy],
        ],
        PALETTE.jadeBright,
        1.6,
        PALETTE.parchment
      );
    }
  }
}

// ============================================================================
// 7. ENV / PROJECTILE / VFX / UI ICON SPRITES (env_ui_atlas)
// ============================================================================
function buildEnvUiSprites() {
  const sprites = [];
  const add = (key, w, h, pivot, drawFn) => {
    const s = new Surface2x(w, h);
    drawFn(s, w, h);
    sprites.push({ key, ...s.downsample(), pivot });
  };

  const P_MID = { x: 0.5, y: 0.5 };
  const P_GND = { x: 0.5, y: 1.0 };

  // ---- Projectiles ----
  const drawThrowingAxe = (s, w, h, rot) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    s.fillArc(cx, cy, 19, 14, rot - 1.4, rot + 0.4, PALETTE.frostIce, 0.55);
    const p0 = rotatePt(cx - 12, cy, cx, cy, rot);
    const p1 = rotatePt(cx + 12, cy, cx, cy, rot);
    s.inkCapsule(p0[0], p0[1], p1[0], p1[1], 2.5, PALETTE.earthUmber, 2.0);
    s.inkPoly(
      s.rotPts(
        [
          [2, -3],
          [11, -13],
          [16, -2],
          [11, 10],
          [2, 3],
        ],
        cx,
        cy,
        rot
      ),
      PALETTE.frostIce,
      2.2,
      PALETTE.parchment
    );
  };
  add('proj_throwing_axe_00', 44, 44, P_MID, (s, w, h) => drawThrowingAxe(s, w, h, 0.25));
  add('proj_throwing_axe_01', 44, 44, P_MID, (s, w, h) => drawThrowingAxe(s, w, h, 1.82));

  add('proj_poison_dart', 44, 20, P_MID, (s, w, h) => {
    const cy = h * 0.5;
    s.inkCapsule(6, cy, 34, cy, 2.0, PALETTE.earthUmber, 1.8);
    s.inkPoly([[4, cy - 6], [13, cy], [4, cy + 6]], PALETTE.crimsonBanner, 1.6);
    s.inkPoly([[30, cy - 4], [41, cy], [30, cy + 4]], PALETTE.jadeBright, 1.8, PALETTE.parchment);
  });

  add('proj_spirit_orb', 40, 40, P_MID, (s, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    s.fillCircle(cx, cy, 17, PALETTE.arcanePlum, 0.45);
    s.inkCircle(cx, cy, 12, PALETTE.arcanePlum, 2.2, PALETTE.jadeBright);
    s.fillCircle(cx + 1, cy - 1, 6, PALETTE.jadeBright);
    s.fillCircle(cx + 2, cy - 2, 3, PALETTE.parchment);
  });

  add('proj_catapult_boulder', 52, 52, P_MID, (s, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    s.fillCircle(cx - 4, cy + 2, 22, PALETTE.amberForge, 0.45);
    s.inkPoly(
      [
        [cx - 16, cy - 6],
        [cx - 6, cy - 17],
        [cx + 10, cy - 15],
        [cx + 18, cy - 2],
        [cx + 13, cy + 14],
        [cx - 4, cy + 17],
        [cx - 16, cy + 8],
      ],
      PALETTE.slateNight,
      2.6,
      PALETTE.mistBlue
    );
    s.fillCircle(cx + 5, cy - 5, 6, PALETTE.amberForge, 0.9);
    s.fillCircle(cx + 6, cy - 6, 3.2, PALETTE.sunGold);
  });

  add('proj_firework_rocket', 52, 26, P_MID, (s, w, h) => {
    const cy = h * 0.5;
    // Sparkling fire tail
    s.inkCircle(9, cy, 7.5, PALETTE.amberForge, 1.6, PALETTE.sunGold);
    s.fillCircle(10, cy, 4, PALETTE.parchment);
    // Crimson cylinder & golden nosecone
    s.inkRect(14, cy - 6, 22, 12, PALETTE.crimsonBanner, 2.0, PALETTE.amberForge);
    s.inkRect(22, cy - 6, 5, 12, PALETTE.sunGold, 1.5);
    s.inkPoly([[36, cy - 7], [49, cy], [36, cy + 7]], PALETTE.sunGold, 2.0, PALETTE.parchment);
  });

  add('proj_lotus_orb', 40, 40, P_MID, (s, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    s.fillCircle(cx, cy, 17, PALETTE.jadeBright, 0.35);
    for (let k = 0; k < 6; k++) {
      const a = (k * Math.PI) / 3;
      s.inkEllipse(cx + Math.cos(a) * 7, cy + Math.sin(a) * 7, 6.5, 3.8, PALETTE.jadeBright, 1.6, a);
    }
    s.inkCircle(cx, cy, 7, PALETTE.sunGold, 1.8, PALETTE.parchment);
  });

  add('proj_dragon_shell', 48, 36, P_MID, (s, w, h) => {
    const cy = h * 0.5;
    s.fillEllipse(15, cy, 14, 10, PALETTE.amberForge, 0, 0.65);
    s.fillEllipse(18, cy, 10, 6.5, PALETTE.sunGold, 0, 0.85);
    s.inkCircle(30, cy, 12.5, PALETTE.slateNight, 2.4, PALETTE.mistBlue);
    s.fillCircle(33, cy - 4, 3.5, PALETTE.sunGold);
  });

  add('proj_turret_bolt', 44, 20, P_MID, (s, w, h) => {
    const cy = h * 0.5;
    s.inkCapsule(5, cy, 33, cy, 2.2, PALETTE.earthUmber, 1.8);
    s.inkPoly([[4, cy - 5], [12, cy], [4, cy + 5]], PALETTE.sunGold, 1.6);
    s.inkPoly([[29, cy - 5], [41, cy], [29, cy + 5]], PALETTE.frostIce, 2.0, PALETTE.parchment);
  });

  // ---- Spell VFX ----
  const drawLightning = (s, w, h, variant) => {
    const cx = w * 0.5;
    const offsets =
      variant === 0
        ? [0, -22, 16, -24, 18, -10, 0]
        : variant === 1
          ? [6, 24, -20, 22, -16, 12, 0]
          : [-8, -26, 20, -14, 24, -12, 0];
    const pts = offsets.map((dx, i) => [cx + dx, 8 + (i * (h - 26)) / (offsets.length - 1)]);
    // Outer cobalt glow
    s.strokePoly(pts, 20, PALETTE.vikingCobalt, false, 0.45);
    // Ink border & frost core
    s.strokePoly(pts, 13, PALETTE.ink, false);
    s.strokePoly(pts, 9.2, PALETTE.frostIce, false);
    s.strokePoly(pts, 4.6, PALETTE.parchment, false);
    // Twin fork branches
    const b1 = pts[2];
    const b1Pts = [b1, [b1[0] + (variant === 1 ? -26 : 26), b1[1] + 34], [b1[0] + (variant === 1 ? -34 : 34), b1[1] + 68]];
    s.strokePoly(b1Pts, 7.0, PALETTE.ink, false);
    s.strokePoly(b1Pts, 4.0, PALETTE.frostIce, false);
    const b2 = pts[4];
    const b2Pts = [b2, [b2[0] + (variant === 1 ? 20 : -22), b2[1] + 24], [b2[0] + (variant === 1 ? 28 : -30), b2[1] + 48]];
    s.strokePoly(b2Pts, 6.0, PALETTE.ink, false);
    s.strokePoly(b2Pts, 3.4, PALETTE.parchment, false);
    // Ground impact burst ring & electric shards
    s.fillEllipse(cx, h - 14, 46, 13, PALETTE.vikingCobalt, 0, 0.58);
    s.inkEllipse(cx, h - 14, 30, 8.5, PALETTE.frostIce, 2.0, 0, PALETTE.parchment);
    for (const [sx, sy] of [[-26, -24], [24, -28], [-14, -36], [16, -20]]) {
      s.inkCircle(cx + sx, h + sy, 3.4, PALETTE.sunGold, 1.3, PALETTE.parchment);
    }
  };
  add('vfx_lightning_00', 110, 280, P_GND, (s, w, h) => drawLightning(s, w, h, 0));
  add('vfx_lightning_01', 110, 280, P_GND, (s, w, h) => drawLightning(s, w, h, 1));
  add('vfx_lightning_02', 110, 280, P_GND, (s, w, h) => drawLightning(s, w, h, 2));

  add('vfx_frost', 140, 110, P_GND, (s, w, h) => {
    const cx = w * 0.5;
    const gy = h - 6;
    s.fillEllipse(cx, gy, 62, 12, PALETTE.vikingCobalt, 0, 0.45);
    const spikes = [
      [-48, 0, -56, -42, -26, -10],
      [-26, 0, -24, -76, 0, -14],
      [-8, 0, 4, -96, 20, -12],
      [14, 0, 32, -70, 42, -8],
      [30, 0, 56, -40, 54, 0],
    ];
    for (const [x1, y1, x2, y2, x3, y3] of spikes) {
      s.inkPoly(
        [
          [cx + x1, gy + y1],
          [cx + x2, gy + y2],
          [cx + x3, gy + y3],
        ],
        PALETTE.frostIce,
        2.6,
        PALETTE.parchment
      );
    }
  });

  add('vfx_heal', 120, 120, P_GND, (s, w, h) => {
    const cx = w * 0.5;
    const gy = h - 8;
    s.fillEllipse(cx, gy, 50, 12, PALETTE.jadeBright, 0, 0.4);
    s.fillPoly([[cx - 34, gy], [cx - 22, 18], [cx + 22, 18], [cx + 34, gy]], PALETTE.sunGold, 0.28);
    // Stylized healing plus & rising sparkles
    s.inkRect(cx - 8, 36, 16, 48, PALETTE.jadeBright, 2.2, PALETTE.parchment);
    s.inkRect(cx - 24, 52, 48, 16, PALETTE.jadeBright, 2.2, PALETTE.parchment);
    for (const [sx, sy, sr] of [[-32, 34, 6], [34, 42, 5.5], [-24, 78, 5], [28, 82, 6], [0, 18, 6.5]]) {
      s.inkCircle(cx + sx, sy, sr, PALETTE.sunGold, 1.6, PALETTE.parchment);
    }
  });

  add('vfx_poison', 140, 100, P_GND, (s, w, h) => {
    const cx = w * 0.5;
    const gy = h - 8;
    s.fillEllipse(cx, gy, 60, 14, PALETTE.arcanePlum, 0, 0.45);
    const puffs = [
      [-36, -24, 22, PALETTE.fjordTeal],
      [34, -22, 22, PALETTE.fjordTeal],
      [-14, -44, 26, PALETTE.jadeBright],
      [16, -42, 24, PALETTE.meadowSage],
      [0, -26, 26, PALETTE.jadeBright],
    ];
    for (const [px, py, pr, col] of puffs) {
      s.inkCircle(cx + px, gy + py, pr, col, 2.4, PALETTE.parchment);
    }
    for (const [bx, by, br] of [[-24, -70, 6], [12, -78, 7.5], [34, -58, 5]]) {
      s.inkCircle(cx + bx, gy + by, br, PALETTE.arcanePlum, 1.8, PALETTE.jadeBright);
    }
  });

  // Giant rolling boulders (centered 0.5, 0.5 so they rotate smoothly!)
  add('vfx_boulder_vik', 136, 136, P_MID, (s, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    const pts = [];
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI * 2) / 12;
      const r = 54 + (i % 2 === 0 ? 7 : -3);
      pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
    }
    s.inkPoly(pts, PALETTE.mistBlue, 3.2, PALETTE.frostIce);
    s.inkPoly(
      [
        [cx - 32, cy - 22],
        [cx + 6, cy - 38],
        [cx + 34, cy - 8],
        [cx + 12, cy + 28],
        [cx - 28, cy + 16],
      ],
      PALETTE.frostIce,
      2.4,
      PALETTE.parchment
    );
    // Viking rune carved in center
    s.strokePoly([[cx - 10, cy - 18], [cx - 10, cy + 18]], 4.0, PALETTE.vikingCobalt, false);
    s.strokePoly([[cx - 10, cy - 10], [cx + 12, cy], [cx - 10, cy + 10]], 4.0, PALETTE.vikingCobalt, false);
  });

  add('vfx_boulder_azt', 144, 144, P_MID, (s, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    // Carved Aztec Sunstone monolith wheel
    s.inkCircle(cx, cy, 62, PALETTE.earthUmber, 3.2, PALETTE.parchment);
    s.inkCircle(cx, cy, 50, PALETTE.sunGold, 2.6, PALETTE.parchment);
    s.inkCircle(cx, cy, 34, PALETTE.fjordTeal, 2.4);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      s.inkCapsule(
        cx + Math.cos(a) * 34,
        cy + Math.sin(a) * 34,
        cx + Math.cos(a) * 52,
        cy + Math.sin(a) * 52,
        3.5,
        PALETTE.crimsonBanner,
        1.8
      );
    }
    s.inkCircle(cx, cy, 20, PALETTE.sunGold, 2.4, PALETTE.parchment);
    s.fillCircle(cx - 7, cy - 4, 3.5, PALETTE.ink);
    s.fillCircle(cx + 7, cy - 4, 3.5, PALETTE.ink);
    s.inkRect(cx - 8, cy + 5, 16, 5, PALETTE.jadeBright, 1.5);
  });

  add('vfx_boulder_chi', 148, 148, P_MID, (s, w, h) => {
    const cx = w * 0.5;
    const cy = h * 0.5;
    // Blazing Celestial Dragon fire wheel
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI * 2) / 12;
      const fx = cx + Math.cos(a) * 54;
      const fy = cy + Math.sin(a) * 54;
      s.inkCircle(fx, fy, 14, i % 2 === 0 ? PALETTE.amberForge : PALETTE.crimsonBanner, 2.2, PALETTE.sunGold);
    }
    s.inkCircle(cx, cy, 48, PALETTE.crimsonBanner, 3.0, PALETTE.amberForge);
    s.inkCircle(cx, cy, 34, PALETTE.sunGold, 2.5, PALETTE.parchment);
    // Stylized coiled dragon emblem inside
    s.inkCurve(cx - 20, cy + 12, cx - 18, cy - 22, cx + 16, cy - 16, 7.5, PALETTE.crimsonBanner, 2.2, 10);
    s.inkCurve(cx + 16, cy - 16, cx + 26, cy + 10, cx - 4, cy + 18, 6.5, PALETTE.crimsonBanner, 2.0, 10);
    s.fillCircle(cx + 12, cy - 14, 3.2, PALETTE.parchment);
  });

  // ---- Icons & Faction Crests (48x48) ----
  add('icon_gold', 48, 48, P_MID, (s) => {
    s.inkCircle(19, 29, 12, PALETTE.amberForge, 2.2, PALETTE.sunGold);
    s.inkCircle(29, 21, 13, PALETTE.sunGold, 2.4, PALETTE.parchment);
    s.inkCircle(29, 21, 8, PALETTE.amberForge, 1.6);
    s.inkCircle(29, 21, 6, PALETTE.sunGold, 1.4, PALETTE.parchment);
  });

  add('icon_mana', 48, 48, P_MID, (s) => {
    s.inkPoly(
      [
        [24, 5],
        [38, 22],
        [34, 39],
        [24, 44],
        [14, 39],
        [10, 22],
      ],
      PALETTE.vikingCobalt,
      2.4,
      PALETTE.frostIce
    );
    s.inkPoly([[24, 10], [32, 24], [24, 37], [16, 24]], PALETTE.frostIce, 1.8, PALETTE.parchment);
  });

  add('crest_vikings', 48, 48, P_MID, (s) => {
    s.inkCircle(24, 24, 20, PALETTE.vikingCobalt, 2.6, PALETTE.frostIce);
    s.inkCircle(24, 24, 15, PALETTE.earthUmber, 1.8);
    s.inkCircle(24, 24, 13, PALETTE.vikingCobalt, 1.6);
    // Crossed axes & gold boss
    s.inkCapsule(13, 13, 35, 35, 2.4, PALETTE.frostIce, 1.7);
    s.inkCapsule(35, 13, 13, 35, 2.4, PALETTE.frostIce, 1.7);
    s.inkCircle(24, 24, 5.5, PALETTE.sunGold, 2.0, PALETTE.parchment);
  });

  add('crest_aztecs', 48, 48, P_MID, (s) => {
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      s.inkCapsule(24 + Math.cos(a) * 12, 24 + Math.sin(a) * 12, 24 + Math.cos(a) * 20, 24 + Math.sin(a) * 20, 2.6, PALETTE.sunGold, 1.7);
    }
    s.inkCircle(24, 24, 15, PALETTE.fjordTeal, 2.4, PALETTE.jadeBright);
    s.inkPoly([[24, 13], [33, 31], [15, 31]], PALETTE.sunGold, 2.0, PALETTE.parchment);
    s.inkCircle(24, 25, 4, PALETTE.crimsonBanner, 1.5);
  });

  add('crest_chinese', 48, 48, P_MID, (s) => {
    s.inkCircle(24, 24, 20, PALETTE.crimsonBanner, 2.6, PALETTE.amberForge);
    s.inkCircle(24, 24, 15, PALETTE.sunGold, 2.0);
    s.inkCircle(24, 24, 12, PALETTE.crimsonBanner, 1.8);
    // Stylized golden dragon S-curve
    s.inkCurve(16, 30, 14, 14, 30, 18, 3.2, PALETTE.sunGold, 1.7, 8);
    s.inkCircle(31, 18, 3.6, PALETTE.sunGold, 1.5, PALETTE.parchment);
  });

  // --- Placeable Tower Pad & 6 Faction Towers (pivot 0.5, 1.0) ---

  add('tower_pad_empty', 80, 56, P_GND, (s) => {
    s.fillEllipse(40, 54, 34, 5, PALETTE.ink, 0, 0.3);
    s.inkRect(6, 40, 68, 14, PALETTE.mistBlue, 2.4, PALETTE.parchment);
    s.fillPoly([[11, 42], [69, 42], [69, 46], [11, 46]], PALETTE.parchment, 0.72);
    s.inkCircle(40, 21, 17, PALETTE.sunGold, 2.4, PALETTE.parchment);
    s.inkCircle(40, 21, 12, PALETTE.slateNight, 1.8);
    s.inkCapsule(33, 21, 47, 21, 2.6, PALETTE.parchment, 1.5);
    s.inkCapsule(40, 14, 40, 28, 2.6, PALETTE.parchment, 1.5);
  });

  const drawTowerPedestalAndBody = (s, wallHex, bandHex, hiHex) => {
    s.fillEllipse(40, 126, 32, 5, PALETTE.ink, 0, 0.32);
    s.inkRect(6, 114, 68, 13, PALETTE.mistBlue, 2.4, PALETTE.parchment);
    s.inkPoly(
      [[16, 114], [21, 48], [59, 48], [64, 114]],
      wallHex,
      2.6,
      hiHex
    );
    s.inkRect(20, 76, 40, 11, bandHex, 2.0);
    s.inkRect(34, 96, 12, 18, PALETTE.barkDark, 1.9);
  };

  // Vikings: Longbow Tower
  add('tower_vik_tower_arrow', 80, 128, P_GND, (s) => {
    drawTowerPedestalAndBody(s, PALETTE.earthUmber, PALETTE.vikingCobalt, PALETTE.skinWarm);
    s.inkPoly([[12, 50], [40, 22], [68, 50]], PALETTE.barkDark, 2.6, PALETTE.earthUmber);
    s.inkRect(32, 58, 16, 12, PALETTE.frostIce, 1.9);
    s.inkCircle(40, 20, 5, PALETTE.sunGold, 1.8, PALETTE.parchment);
  });

  // Vikings: Frost Rune Totem
  add('tower_vik_tower_frost', 80, 136, P_GND, (s) => {
    s.fillEllipse(40, 134, 32, 5, PALETTE.ink, 0, 0.32);
    s.inkRect(6, 122, 68, 13, PALETTE.mistBlue, 2.4, PALETTE.parchment);
    s.inkPoly([[16, 122], [21, 56], [59, 56], [64, 122]], PALETTE.earthUmber, 2.6, PALETTE.mistBlue);
    s.inkRect(20, 84, 40, 11, PALETTE.frostIce, 2.0);
    s.inkPoly([[40, 10], [23, 56], [57, 56]], PALETTE.frostIce, 2.6, PALETTE.parchment);
    s.inkPoly([[40, 22], [32, 52], [48, 52]], PALETTE.vikingCobalt, 1.8);
  });

  // Aztecs: Venom Dart Shrine
  add('tower_azt_tower_dart', 80, 128, P_GND, (s) => {
    drawTowerPedestalAndBody(s, PALETTE.sunGold, PALETTE.fjordTeal, PALETTE.parchment);
    s.inkRect(16, 32, 48, 18, PALETTE.jadeBright, 2.5, PALETTE.parchment);
    s.inkPoly([[14, 32], [40, 16], [66, 32]], PALETTE.earthUmber, 2.4, PALETTE.sunGold);
    s.inkCircle(40, 41, 6, PALETTE.arcanePlum, 1.9, PALETTE.jadeBright);
  });

  // Aztecs: Sun Obelisk
  add('tower_azt_tower_sun', 80, 132, P_GND, (s) => {
    s.fillEllipse(40, 130, 32, 5, PALETTE.ink, 0, 0.32);
    s.inkRect(6, 118, 68, 13, PALETTE.mistBlue, 2.4, PALETTE.parchment);
    s.inkPoly([[17, 118], [22, 52], [58, 52], [63, 118]], PALETTE.sunGold, 2.6, PALETTE.parchment);
    s.inkRect(21, 80, 38, 11, PALETTE.crimsonBanner, 2.0);
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      s.inkCapsule(40 + Math.cos(a) * 14, 34 + Math.sin(a) * 14, 40 + Math.cos(a) * 23, 34 + Math.sin(a) * 23, 2.6, PALETTE.sunGold, 1.7);
    }
    s.inkCircle(40, 34, 15, PALETTE.amberForge, 2.5, PALETTE.sunGold);
    s.inkCircle(40, 34, 7.5, PALETTE.sunGold, 1.8, PALETTE.parchment);
  });

  // Chinese: Firework Pagoda
  add('tower_chi_tower_rocket', 80, 132, P_GND, (s) => {
    s.fillEllipse(40, 130, 32, 5, PALETTE.ink, 0, 0.32);
    s.inkRect(6, 118, 68, 13, PALETTE.mistBlue, 2.4, PALETTE.parchment);
    s.inkPoly([[16, 118], [21, 52], [59, 52], [64, 118]], PALETTE.crimsonBanner, 2.6, PALETTE.amberForge);
    s.inkRect(20, 80, 40, 11, PALETTE.sunGold, 2.0);
    s.inkPoly([[8, 56], [40, 28], [72, 56]], PALETTE.sunGold, 2.6, PALETTE.parchment);
    s.inkPoly([[18, 34], [40, 14], [62, 34]], PALETTE.crimsonBanner, 2.4, PALETTE.amberForge);
    s.inkCircle(40, 12, 4.5, PALETTE.sunGold, 1.6, PALETTE.parchment);
  });

  // Chinese: Lotus Bell Tower
  add('tower_chi_tower_lotus', 80, 132, P_GND, (s) => {
    s.fillEllipse(40, 130, 32, 5, PALETTE.ink, 0, 0.32);
    s.inkRect(6, 118, 68, 13, PALETTE.mistBlue, 2.4, PALETTE.parchment);
    s.inkPoly([[16, 118], [21, 54], [59, 54], [64, 118]], PALETTE.crimsonBanner, 2.6, PALETTE.parchment);
    s.inkRect(20, 82, 40, 11, PALETTE.jadeBright, 2.0);
    s.inkCircle(40, 36, 17, PALETTE.jadeBright, 2.6, PALETTE.parchment);
    s.inkCircle(40, 36, 9, PALETTE.sunGold, 2.0, PALETTE.parchment);
    s.inkPoly([[40, 11], [34, 21], [46, 21]], PALETTE.sunGold, 1.8);
  });

  // --- Shield-Arrow Junction Signposts (pivot 0.5, 1.0) ---
  const drawSignpost = (s, w, h, isPlayer, up) => {
    const cx = w * 0.5;
    const postH = isPlayer ? 64 : 50;
    const shieldR = isPlayer ? 24 : 18;
    const sy = h - postH - shieldR + 10;
    const dirX = isPlayer ? 1 : -1;
    const angle = up ? -dirX * 0.72 : dirX * 0.14;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const rotPt = (px, py) => [cx + (px * cos - py * sin), sy + (px * sin + py * cos)];

    s.inkRect(cx - 5, h - postH, 10, postH, PALETTE.earthUmber, 2.3, PALETTE.skinWarm);
    s.inkCircle(cx, sy, shieldR, isPlayer ? PALETTE.vikingCobalt : PALETTE.crimsonBanner, 2.6, isPlayer ? PALETTE.frostIce : PALETTE.amberForge);
    s.inkCircle(cx, sy, shieldR - 5.5, isPlayer ? PALETTE.sunGold : PALETTE.parchment, 1.8);
    s.inkCircle(cx, sy, shieldR - 8.5, isPlayer ? PALETTE.vikingCobalt : PALETTE.crimsonBanner, 1.5);

    const arrow = [
      rotPt(-10 * dirX, -4),
      rotPt(2 * dirX, -4),
      rotPt(2 * dirX, -10),
      rotPt(13 * dirX, 0),
      rotPt(2 * dirX, 10),
      rotPt(2 * dirX, 4),
      rotPt(-10 * dirX, 4),
    ];
    s.inkPoly(arrow, isPlayer ? PALETTE.sunGold : PALETTE.parchment, 2.0);
  };

  add('signpost_player_up', 64, 104, P_GND, (s) => drawSignpost(s, 64, 104, true, true));
  add('signpost_player_down', 64, 104, P_GND, (s) => drawSignpost(s, 64, 104, true, false));
  add('signpost_enemy_up', 56, 88, P_GND, (s) => drawSignpost(s, 56, 88, false, true));
  add('signpost_enemy_down', 56, 88, P_GND, (s) => drawSignpost(s, 56, 88, false, false));

  return sprites;
}

// ============================================================================
// 7b. BACKGROUNDS ATLAS (3 Biomes x 5 Seamless Layers = 15 Frames)
// ============================================================================
function buildBackgroundsAtlasSprites() {
  const sprites = [];
  const P_TL = { x: 0, y: 0 };
  const P_BL = { x: 0, y: 1.0 };

  const add = (key, w, h, pivot, drawFn) => {
    const s = new Surface2x(w, h);
    drawFn(s);
    sprites.push({ key, ...s.downsample(), pivot });
  };

  const biomes = [
    {
      id: 'fjord',
      skyTop: PALETTE.slateNight,
      skyMid: PALETTE.mistBlue,
      skyBot: PALETTE.frostIce,
      disc: PALETTE.parchment,
      discRim: PALETTE.frostIce,
      farCol: PALETTE.mistBlue,
      farShade: PALETTE.slateNight,
      farCap: PALETTE.frostIce,
      midCol: PALETTE.fjordTeal,
      midTree: PALETTE.meadowSage,
      turf: PALETTE.meadowSage,
      road: PALETTE.earthUmber,
      roadDark: PALETTE.barkDark,
    },
    {
      id: 'jungle',
      skyTop: PALETTE.slateNight,
      skyMid: PALETTE.fjordTeal,
      skyBot: PALETTE.meadowSage,
      disc: PALETTE.sunGold,
      discRim: PALETTE.amberForge,
      farCol: PALETTE.fjordTeal,
      farShade: PALETTE.slateNight,
      farCap: PALETTE.meadowSage,
      midCol: PALETTE.meadowSage,
      midTree: PALETTE.jadeBright,
      turf: PALETTE.meadowSage,
      road: PALETTE.earthUmber,
      roadDark: PALETTE.barkDark,
    },
    {
      id: 'dynasty',
      skyTop: PALETTE.slateNight,
      skyMid: PALETTE.mistBlue,
      skyBot: PALETTE.parchment,
      disc: PALETTE.amberForge,
      discRim: PALETTE.crimsonBanner,
      farCol: PALETTE.mistBlue,
      farShade: PALETTE.slateNight,
      farCap: PALETTE.parchment,
      midCol: PALETTE.fjordTeal,
      midTree: PALETTE.crimsonBanner,
      turf: PALETTE.meadowSage,
      road: PALETTE.earthUmber,
      roadDark: PALETTE.barkDark,
    },
  ];

  const drawCloud = (s, x, y, rx, ry, col) => {
    s.fillEllipse(x - rx * 0.42, y + ry * 0.14, rx * 0.56, ry * 0.62, col, 0, 0.34);
    s.fillEllipse(x, y - ry * 0.12, rx * 0.68, ry * 0.85, col, 0, 0.38);
    s.fillEllipse(x + rx * 0.44, y + ry * 0.16, rx * 0.52, ry * 0.58, col, 0, 0.34);
  };

  for (const b of biomes) {
    // Sky layer (640x320)
    add(`bg_${b.id}_sky`, 640, 320, P_TL, (s) => {
      s.fillPoly([[0, 0], [640, 0], [640, 145], [0, 145]], b.skyTop);
      s.fillPoly([[0, 125], [640, 125], [640, 260], [0, 260]], b.skyMid);
      s.fillPoly([[0, 240], [640, 240], [640, 320], [0, 320]], b.skyBot, 0.62);
      if (b.id === 'fjord') {
        s.fillPoly([[0, 46], [220, 34], [460, 58], [640, 46], [640, 88], [460, 96], [220, 74], [0, 88]], PALETTE.jadeBright, 0.14);
      }
      s.fillCircle(420, 92, 46, b.discRim, 0.25);
      s.inkCircle(420, 92, 32, b.disc, 2.0, PALETTE.parchment);
      drawCloud(s, 120, 88, 62, 18, PALETTE.parchment);
      drawCloud(s, 290, 126, 48, 14, PALETTE.parchment);
      drawCloud(s, 540, 108, 56, 16, PALETTE.parchment);
    });

    // Far silhouette layer (640x240, seamless tile)
    add(`bg_${b.id}_far`, 640, 240, P_BL, (s) => {
      if (b.id === 'fjord') {
        const peaks = [[80, 195, 130], [230, 155, 115], [390, 210, 145], [560, 168, 125]];
        for (const [cx, ph, hw] of peaks) {
          s.fillPoly([[cx - hw, 240], [cx, 240 - ph], [cx + 8, 240]], b.farCol);
          s.fillPoly([[cx, 240 - ph], [cx + hw, 240], [cx + 8, 240]], b.farShade);
          s.fillPoly([[cx, 240 - ph], [cx - hw * 0.28, 240 - ph * 0.68], [cx + hw * 0.28, 240 - ph * 0.68]], b.farCap, 0.85);
        }
      } else if (b.id === 'jungle') {
        // Stepped temple pyramid silhouettes + misty ridge
        s.fillPoly([[0, 240], [0, 168], [160, 128], [340, 160], [500, 118], [640, 168], [640, 240]], b.farCol);
        for (const tx of [180, 470]) {
          s.inkRect(tx - 64, 184, 128, 56, b.farShade, 2.0);
          s.inkRect(tx - 46, 144, 92, 42, b.farCol, 2.0);
          s.inkRect(tx - 26, 110, 52, 36, b.farShade, 2.0);
          s.inkRect(tx - 14, 92, 28, 20, b.farCap, 1.8);
        }
      } else {
        // Karst dynasty peaks
        const peaks = [[70, 185, 105], [200, 215, 95], [350, 150, 115], [490, 205, 98], [610, 165, 95]];
        for (const [cx, ph, hw] of peaks) {
          s.fillEllipse(cx, 240 - ph * 0.45, hw * 0.62, ph * 0.65, b.farCol);
          s.fillEllipse(cx + hw * 0.14, 240 - ph * 0.4, hw * 0.46, ph * 0.56, b.farShade, 0, 0.55);
        }
      }
      s.fillPoly([[0, 198], [640, 198], [640, 240], [0, 240]], b.skyMid, 0.28);
    });

    // Mid-ground layer (640x220, seamless tile)
    add(`bg_${b.id}_mid`, 640, 220, P_BL, (s) => {
      s.fillPoly(
        [[0, 220], [0, 148], [160, 118], [320, 148], [480, 118], [640, 148], [640, 220]],
        b.midCol
      );
      if (b.id === 'fjord') {
        for (let tx = 40; tx < 640; tx += 76) {
          const th = 72 + ((tx * 13) % 34);
          s.inkRect(tx - 4, 154, 8, 66, PALETTE.barkDark, 1.6);
          s.inkPoly([[tx, 160 - th], [tx - 24, 162], [tx + 24, 162]], b.midTree, 2.0);
          s.inkPoly([[tx, 160 - th - 14], [tx - 16, 160 - th * 0.45], [tx + 16, 160 - th * 0.45]], PALETTE.fjordTeal, 1.8);
        }
        s.inkRect(306, 112, 22, 68, PALETTE.mistBlue, 2.0, PALETTE.frostIce);
      } else if (b.id === 'jungle') {
        for (let tx = 50; tx < 640; tx += 84) {
          s.inkRect(tx - 6, 134, 12, 86, PALETTE.barkDark, 1.8);
          s.inkEllipse(tx, 126, 36, 22, b.midTree, 2.0, 0, PALETTE.meadowSage);
        }
        s.inkRect(220, 108, 22, 74, PALETTE.earthUmber, 2.0, PALETTE.sunGold);
      } else {
        // Bamboo + pagoda silhouette
        for (let bx = 32; bx < 640; bx += 54) {
          s.inkRect(bx - 3, 98, 6, 122, PALETTE.meadowSage, 1.4);
        }
        s.inkRect(420, 116, 52, 68, PALETTE.earthUmber, 2.2);
        s.inkPoly([[400, 120], [446, 92], [492, 120]], b.midTree, 2.2, PALETTE.sunGold);
        s.inkPoly([[410, 96], [446, 72], [482, 96]], b.midTree, 2.0, PALETTE.sunGold);
      }
    });

    // Ground & battle road tile (640x180, top 26px turf/curb above GROUND_Y)
    add(`bg_${b.id}_ground`, 640, 180, P_TL, (s) => {
      // Turf verge (0..26)
      s.fillPoly([[0, 0], [640, 0], [640, 26], [0, 26]], b.turf);
      s.fillPoly([[0, 0], [640, 0], [640, 7], [0, 7]], PALETTE.jadeBright, 0.35);
      s.strokePoly([[0, 1], [640, 1]], 2.2, PALETTE.ink, false);
      // Stone curb blocks (16..26)
      for (let sx = 0; sx < 640; sx += 64) {
        s.inkRect(sx, 16, 64, 10, (sx / 64) % 2 === 0 ? PALETTE.parchment : b.road, 1.8);
      }
      // Dirt road surface (26..180)
      s.fillPoly([[0, 26], [640, 26], [640, 180], [0, 180]], b.road);
      s.fillPoly([[0, 29], [640, 29], [640, 56], [0, 56]], PALETTE.parchment, 0.14);
      s.fillPoly([[0, 60], [640, 60], [640, 70], [0, 70]], b.roadDark, 0.45);
      s.fillPoly([[0, 82], [640, 82], [640, 90], [0, 90]], b.roadDark, 0.38);
      s.fillPoly([[0, 106], [640, 106], [640, 180], [0, 180]], b.roadDark, 0.65);
      for (let px = 28; px < 640; px += 76) {
        s.fillEllipse(px, 44 + ((px * 7) % 24), 7, 2.8, b.roadDark, 0, 0.55);
      }
      s.strokePoly([[0, 26], [640, 26]], 2.6, PALETTE.ink, false);
    });

    // Elevated split-path bridge tile (256x64, seamless)
    add(`bg_${b.id}_bridge`, 256, 64, P_TL, (s) => {
      // Deck body
      s.fillPoly([[0, 0], [256, 0], [256, 20], [0, 20]], b.roadDark);
      s.fillPoly([[0, 0], [256, 0], [256, 7], [0, 7]], b.turf);
      s.strokePoly([[0, 1], [256, 1]], 2.2, PALETTE.ink, false);
      s.strokePoly([[0, 19], [256, 19]], 2.4, PALETTE.ink, false);
      for (let dx = 10; dx < 256; dx += 28) {
        s.fillPoly([[dx, 10], [dx + 14, 10], [dx + 14, 13], [dx, 13]], PALETTE.parchment, 0.4);
      }
      // Timber/stone cross braces below
      for (let px = 32; px < 256; px += 96) {
        s.inkRect(px - 8, 19, 16, 45, b.roadDark, 2.0, b.road);
      }
    });
  }

  return sprites;
}

// ============================================================================
// 8. SHELF / RECT ATLAS PACKER + TEXTUREPACKER JSON BUILDER
// ============================================================================
function nextPow2(n) {
  let p = 64;
  while (p < n) p *= 2;
  return p;
}

function packSpritesToAtlas(sprites, imageName, targetW, targetH, padding = 2) {
  const sorted = [...sprites].sort((a, b) => b.height - a.height || b.width - a.width || a.key.localeCompare(b.key));

  const tryPack = (atlasW, atlasH) => {
    let cursorX = padding;
    let cursorY = padding;
    let rowH = 0;
    const placements = [];
    for (const sp of sorted) {
      if (cursorX + sp.width + padding > atlasW) {
        cursorX = padding;
        cursorY += rowH + padding;
        rowH = 0;
      }
      if (cursorY + sp.height + padding > atlasH) {
        return null;
      }
      placements.push({ sp, x: cursorX, y: cursorY });
      cursorX += sp.width + padding;
      if (sp.height > rowH) rowH = sp.height;
    }
    return { atlasW, atlasH, placements };
  };

  let packed = tryPack(targetW, targetH);
  let w = targetW;
  let h = targetH;
  while (!packed) {
    if (w <= h) w = nextPow2(w + 1);
    else h = nextPow2(h + 1);
    packed = tryPack(w, h);
  }

  const rgba = new Uint8Array(packed.atlasW * packed.atlasH * 4);
  const frames = {};

  for (const { sp, x, y } of packed.placements) {
    for (let sy = 0; sy < sp.height; sy++) {
      const srcOff = sy * sp.width * 4;
      const dstOff = ((y + sy) * packed.atlasW + x) * 4;
      rgba.set(sp.data.subarray(srcOff, srcOff + sp.width * 4), dstOff);
    }
    frames[sp.key] = {
      frame: { x, y, w: sp.width, h: sp.height },
      rotated: false,
      trimmed: false,
      spriteSourceSize: { x: 0, y: 0, w: sp.width, h: sp.height },
      sourceSize: { w: sp.width, h: sp.height },
      pivot: sp.pivot,
    };
  }

  const json = {
    frames,
    meta: {
      app: 'SwordsAndSoldiers Atlas Generator (2x SSAA)',
      version: '1.0.0',
      image: imageName,
      format: 'RGBA8888',
      size: { w: packed.atlasW, h: packed.atlasH },
      scale: '1',
    },
  };

  return { width: packed.atlasW, height: packed.atlasH, rgba, json, frameCount: packed.placements.length };
}

// ============================================================================
// 9. PURE NODE RGBA8888 PNG ENCODER (EXACT IEEE CRC32 + SUB FILTER + ZLIB)
// ============================================================================
const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBytes = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBytes, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  // Apply PNG Sub filter (type 1) per row for crisp flat-color compression
  const stride = width * 4;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    const rowOut = y * (stride + 1);
    const rowIn = y * stride;
    raw[rowOut] = 1; // Sub filter
    for (let x = 0; x < stride; x++) {
      const cur = rgba[rowIn + x];
      const left = x >= 4 ? rgba[rowIn + x - 4] : 0;
      raw[rowOut + 1 + x] = (cur - left) & 0xff;
    }
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

// ============================================================================
// 10. MAIN GENERATION PIPELINE
// ============================================================================
function buildUnitsAtlasSprites() {
  const sprites = [];
  const P_GND = { x: 0.5, y: 1.0 };

  // 19 units x 14 animation frames = 266 sprites
  for (const spec of UNIT_SPECS) {
    for (const [state, f] of ANIM_FRAMES) {
      const key = `${spec.id}_${state}_${String(f).padStart(2, '0')}`;
      const s = new Surface2x(spec.w, spec.h);
      if (spec.kind === 'siege') {
        drawSiegeUnit(s, spec, state, f);
      } else {
        drawHumanoidUnit(s, spec, state, f);
      }
      sprites.push({ key, ...s.downsample(), pivot: P_GND });
    }
  }

  // 9 faction bases (180x190)
  for (const faction of ['vikings', 'aztecs', 'chinese']) {
    for (const dmgState of ['intact', 'damaged', 'ruined']) {
      const s = new Surface2x(180, 190);
      drawBaseSprite(s, faction, dmgState);
      sprites.push({
        key: `base_${faction}_${dmgState}`,
        ...s.downsample(),
        pivot: P_GND,
      });
    }
  }

  // 3 base turrets (64x72)
  for (const faction of ['vikings', 'aztecs', 'chinese']) {
    const s = new Surface2x(64, 72);
    drawTurretSprite(s, faction);
    sprites.push({
      key: `turret_${faction}`,
      ...s.downsample(),
      pivot: P_GND,
    });
  }

  // 2 gold mines (110x90)
  for (const [key, rich] of [
    ['gold_mine_normal', false],
    ['gold_mine_rich', true],
  ]) {
    const s = new Surface2x(110, 90);
    drawGoldMineSprite(s, rich);
    sprites.push({ key, ...s.downsample(), pivot: P_GND });
  }

  return sprites;
}

function main() {
  const ifMissing = process.argv.includes('--if-missing');
  const requiredFiles = [
    'units_atlas.png',
    'units_atlas.json',
    'env_ui_atlas.png',
    'env_ui_atlas.json',
    'backgrounds_atlas.png',
    'backgrounds_atlas.json',
  ];
  if (ifMissing && requiredFiles.every((f) => fs.existsSync(path.join(OUT_DIR, f)))) {
    console.log('[AtlasGen] Atlases already exist — preserving custom artwork.');
    return;
  }

  const t0 = Date.now();
  fs.mkdirSync(OUT_DIR, { recursive: true });

  console.log('[AtlasGen] Rasterizing units, bases, turrets & gold mines (2x SSAA)...');
  const unitSprites = buildUnitsAtlasSprites();
  const unitsAtlas = packSpritesToAtlas(unitSprites, 'units_atlas.png', 2048, 2048, 2);
  const unitsPng = encodePng(unitsAtlas.width, unitsAtlas.height, unitsAtlas.rgba);
  fs.writeFileSync(path.join(OUT_DIR, 'units_atlas.png'), unitsPng);
  fs.writeFileSync(path.join(OUT_DIR, 'units_atlas.json'), JSON.stringify(unitsAtlas.json, null, 2));

  console.log('[AtlasGen] Rasterizing projectiles, spell VFX, towers, signposts & UI icons (2x SSAA)...');
  const envUiSprites = buildEnvUiSprites();
  const envUiAtlas = packSpritesToAtlas(envUiSprites, 'env_ui_atlas.png', 1024, 1024, 2);
  const envUiPng = encodePng(envUiAtlas.width, envUiAtlas.height, envUiAtlas.rgba);
  fs.writeFileSync(path.join(OUT_DIR, 'env_ui_atlas.png'), envUiPng);
  fs.writeFileSync(path.join(OUT_DIR, 'env_ui_atlas.json'), JSON.stringify(envUiAtlas.json, null, 2));

  console.log('[AtlasGen] Rasterizing biome parallax backgrounds & bridges (2x SSAA)...');
  const bgSprites = buildBackgroundsAtlasSprites();
  const bgAtlas = packSpritesToAtlas(bgSprites, 'backgrounds_atlas.png', 2048, 1024, 2);
  const bgPng = encodePng(bgAtlas.width, bgAtlas.height, bgAtlas.rgba);
  fs.writeFileSync(path.join(OUT_DIR, 'backgrounds_atlas.png'), bgPng);
  fs.writeFileSync(path.join(OUT_DIR, 'backgrounds_atlas.json'), JSON.stringify(bgAtlas.json, null, 2));

  const elapsed = ((Date.now() - t0) / 1000).toFixed(2);
  console.log(
    `[AtlasGen] Done in ${elapsed}s:` +
      `\n  - units_atlas.png       (${unitsAtlas.width}x${unitsAtlas.height}, ${unitsAtlas.frameCount} frames, ${(unitsPng.length / 1024).toFixed(1)} KB)` +
      `\n  - env_ui_atlas.png      (${envUiAtlas.width}x${envUiAtlas.height}, ${envUiAtlas.frameCount} frames, ${(envUiPng.length / 1024).toFixed(1)} KB)` +
      `\n  - backgrounds_atlas.png (${bgAtlas.width}x${bgAtlas.height}, ${bgAtlas.frameCount} frames, ${(bgPng.length / 1024).toFixed(1)} KB)`
  );
}

main();
