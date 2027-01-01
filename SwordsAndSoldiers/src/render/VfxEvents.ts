import { GROUND_Y, HEAVY_HITSTOP_FRAMES } from '../core/constants';
import { PALETTE, type PaletteHex } from '../core/palette';
import type { SimEvent } from '../core/types';
import type { Camera } from './Camera';
import type { ParticleSystem } from './ParticleSystem';

export interface LightningPoint {
  x: number;
  y: number;
}

export interface LightningBoltOverlay {
  x: number;
  targetY: number;
  age: number;
  duration: number;
  mainPath: LightningPoint[];
  branches: LightningPoint[][];
}

interface FlashColumnOverlay {
  x: number;
  radius: number;
  color: PaletteHex;
  age: number;
  duration: number;
}

const PALETTE_SET = new Set<string>(Object.values(PALETTE));

function ensurePaletteHex(color: string | undefined, fallback: PaletteHex): PaletteHex {
  if (color && PALETTE_SET.has(color)) return color as PaletteHex;
  return fallback;
}

function withAlpha(hex: PaletteHex, alpha: number): string {
  const clean = hex.slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export class VfxCoordinator {
  public hitstopFrames = 0;
  public lightningBolts: LightningBoltOverlay[] = [];

  private flashColumns: FlashColumnOverlay[] = [];
  private rngState = 0x9e3779b9;

  private rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState & 0xfffffff) / 0x10000000;
  }

  public clear(): void {
    this.hitstopFrames = 0;
    this.lightningBolts.length = 0;
    this.flashColumns.length = 0;
  }

  public consumeEvents(events: SimEvent[], camera: Camera, particles: ParticleSystem): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.type) {
        case 'hitstop': {
          const frames = Math.max(1, Math.round(ev.intensity ?? HEAVY_HITSTOP_FRAMES));
          this.hitstopFrames = Math.max(this.hitstopFrames, frames);
          break;
        }
        case 'shake': {
          camera.addShake(ev.intensity ?? 6);
          break;
        }
        case 'damage': {
          const dmg = Math.round(ev.value ?? 0);
          const isHeavy = dmg >= 35 || (ev.intensity ?? 0) >= 1.5;
          const popupColor = isHeavy ? PALETTE.amberForge : PALETTE.crimsonBanner;
          if (dmg > 0) {
            particles.spawnPopup(ev.x, ev.y - 26, `-${dmg}`, popupColor, isHeavy ? 1.24 : 0.96);
          }
          const sparkColor = ensurePaletteHex(
            ev.color,
            isHeavy ? PALETTE.amberForge : PALETTE.sunGold
          );
          particles.spawnHitSparks(ev.x, ev.y - 18, sparkColor, isHeavy ? 10 : 5);
          break;
        }
        case 'heal': {
          const amt = Math.round(ev.value ?? 0);
          if (amt > 0) {
            particles.spawnPopup(ev.x, ev.y - 30, `+${amt}`, PALETTE.jadeBright, 1.0);
          }
          particles.spawnHealMotes(ev.x, ev.y - 14, 7);
          break;
        }
        case 'gold': {
          const amt = Math.round(ev.value ?? 0);
          if (amt > 0) {
            particles.spawnPopup(ev.x, ev.y - 34, `+${amt}g`, PALETTE.sunGold, 1.06);
          }
          particles.spawnGoldSparkle(ev.x, ev.y - 16, 6);
          break;
        }
        case 'dust': {
          particles.spawnDust(ev.x, Math.min(ev.y, GROUND_Y), Math.round(ev.intensity ?? 5));
          break;
        }
        case 'unit_die': {
          const teamCol = ensurePaletteHex(
            ev.color,
            ev.team === 0 ? PALETTE.vikingCobalt : PALETTE.crimsonBanner
          );
          particles.spawnDeathPuff(ev.x, Math.min(ev.y, GROUND_Y), teamCol);
          break;
        }
        case 'base_hit': {
          particles.spawnHitSparks(ev.x, ev.y - 40, PALETTE.amberForge, 9);
          particles.spawnDust(ev.x, GROUND_Y, 6);
          break;
        }
        case 'spell_cast': {
          const radius = Math.max(45, ev.value ?? 90);
          this.spawnFlashColumn(ev.x, radius * 0.45, PALETTE.sunGold, 0.22);
          break;
        }
        case 'spell_impact': {
          const spellId = ev.spellId ?? 'spell';
          const radius = Math.max(55, ev.value ?? 130);
          particles.spawnSpellBurst(ev.x, ev.y, spellId, radius);

          if (spellId === 'vik_lightning') {
            this.spawnLightningBolt(ev.x, Math.min(ev.y, GROUND_Y));
            this.spawnFlashColumn(ev.x, radius * 0.9, PALETTE.frostIce, 0.28);
            camera.addShake(11);
          } else if (spellId === 'chi_fireworks') {
            this.spawnFlashColumn(ev.x, radius * 0.72, PALETTE.amberForge, 0.24);
          } else if (spellId === 'vik_frost') {
            this.spawnFlashColumn(ev.x, radius * 0.85, PALETTE.frostIce, 0.3);
          } else if (spellId === 'azt_sacrifice') {
            this.spawnFlashColumn(ev.x, 70, PALETTE.crimsonBanner, 0.32);
          } else if (spellId === 'azt_skeletons') {
            this.spawnFlashColumn(ev.x, radius * 0.7, PALETTE.arcanePlum, 0.3);
          } else if (spellId === 'vik_heal' || spellId === 'azt_heal' || spellId === 'chi_heal') {
            this.spawnFlashColumn(ev.x, radius * 0.8, PALETTE.jadeBright, 0.28);
          }
          break;
        }
        case 'tech_unlock': {
          if (ev.label) {
            particles.spawnPopup(ev.x, ev.y - 70, ev.label, PALETTE.sunGold, 1.15);
          }
          particles.spawnGoldSparkle(ev.x, ev.y - 50, 10);
          break;
        }
        default:
          break;
      }
    }
  }

  public tickHitstop(): boolean {
    if (this.hitstopFrames > 0) {
      this.hitstopFrames -= 1;
      return true;
    }
    return false;
  }

  public updateOverlays(dt: number): void {
    const safeDt = Math.max(0, Math.min(0.1, dt));

    let boltWrite = 0;
    for (let i = 0; i < this.lightningBolts.length; i++) {
      const bolt = this.lightningBolts[i];
      bolt.age += safeDt;
      if (bolt.age < bolt.duration) {
        this.lightningBolts[boltWrite++] = bolt;
      }
    }
    this.lightningBolts.length = boltWrite;

    let colWrite = 0;
    for (let i = 0; i < this.flashColumns.length; i++) {
      const col = this.flashColumns[i];
      col.age += safeDt;
      if (col.age < col.duration) {
        this.flashColumns[colWrite++] = col;
      }
    }
    this.flashColumns.length = colWrite;
  }

  public renderOverlays(ctx: CanvasRenderingContext2D): void {
    // 1. Soft atmospheric spell sky-columns
    for (let i = 0; i < this.flashColumns.length; i++) {
      const col = this.flashColumns[i];
      const t = Math.max(0, Math.min(1, col.age / col.duration));
      const inv = 1 - t;
      const halfW = col.radius * (0.65 + 0.35 * t);

      ctx.save();
      const grad = ctx.createLinearGradient(col.x, -40, col.x, GROUND_Y + 20);
      grad.addColorStop(0, withAlpha(col.color, 0));
      grad.addColorStop(0.55, withAlpha(col.color, 0.24 * inv));
      grad.addColorStop(1, withAlpha(col.color, 0.42 * inv));
      ctx.fillStyle = grad;
      ctx.fillRect(col.x - halfW, -40, halfW * 2, GROUND_Y + 60);
      ctx.restore();
    }

    // 2. Jagged hand-inked lightning strikes
    for (let i = 0; i < this.lightningBolts.length; i++) {
      const bolt = this.lightningBolts[i];
      const t = Math.max(0, Math.min(1, bolt.age / bolt.duration));
      const inv = 1 - t;
      const flicker = Math.sin(bolt.age * 95) > -0.35 ? 1 : 0.45;
      const alpha = inv * flicker;

      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Wide sky column flash right on impact
      if (t < 0.35) {
        const flashAlpha = (1 - t / 0.35) * 0.34;
        const grad = ctx.createRadialGradient(
          bolt.x,
          bolt.targetY - 20,
          10,
          bolt.x,
          bolt.targetY - 20,
          175
        );
        grad.addColorStop(0, withAlpha(PALETTE.parchment, flashAlpha * 1.4));
        grad.addColorStop(0.45, withAlpha(PALETTE.frostIce, flashAlpha));
        grad.addColorStop(1, withAlpha(PALETTE.frostIce, 0));
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(bolt.x, bolt.targetY - 20, 175, 0, Math.PI * 2);
        ctx.fill();
      }

      // Draw branch forks
      for (let b = 0; b < bolt.branches.length; b++) {
        const branch = bolt.branches[b];
        this.strokePolyline(ctx, branch, withAlpha(PALETTE.ink, alpha * 0.75), 6.5 * inv + 1.5);
        this.strokePolyline(
          ctx,
          branch,
          withAlpha(PALETTE.frostIce, alpha * 0.9),
          3.4 * inv + 1
        );
      }

      // Main bolt: bold ink outline -> frostIce glow -> parchment hot core
      this.strokePolyline(ctx, bolt.mainPath, withAlpha(PALETTE.ink, alpha * 0.9), 15 * inv + 3);
      this.strokePolyline(
        ctx,
        bolt.mainPath,
        withAlpha(PALETTE.frostIce, alpha * 0.95),
        9.5 * inv + 2
      );
      this.strokePolyline(
        ctx,
        bolt.mainPath,
        withAlpha(PALETTE.parchment, alpha),
        4.2 * inv + 1
      );

      // Impact starburst on ground
      const starR = (28 + 30 * t) * inv;
      if (starR > 2) {
        ctx.fillStyle = withAlpha(PALETTE.parchment, alpha);
        ctx.strokeStyle = withAlpha(PALETTE.ink, alpha * 0.85);
        ctx.lineWidth = 2;
        ctx.beginPath();
        const spikes = 8;
        for (let s = 0; s < spikes * 2; s++) {
          const ang = (s / (spikes * 2)) * Math.PI * 2;
          const rad = s % 2 === 0 ? starR : starR * 0.42;
          const sx = bolt.x + Math.cos(ang) * rad;
          const sy = bolt.targetY - 6 + Math.sin(ang) * rad * 0.45;
          if (s === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      ctx.restore();
    }
  }

  private strokePolyline(
    ctx: CanvasRenderingContext2D,
    pts: LightningPoint[],
    strokeStyle: string,
    lineWidth: number
  ): void {
    if (pts.length < 2) return;
    ctx.strokeStyle = strokeStyle;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) {
      ctx.lineTo(pts[i].x, pts[i].y);
    }
    ctx.stroke();
  }

  private spawnFlashColumn(x: number, radius: number, color: PaletteHex, duration: number): void {
    if (this.flashColumns.length > 12) {
      this.flashColumns.shift();
    }
    this.flashColumns.push({
      x,
      radius,
      color,
      age: 0,
      duration,
    });
  }

  private spawnLightningBolt(x: number, targetY: number): void {
    const startY = -60;
    const steps = 11;
    const mainPath: LightningPoint[] = [];

    for (let i = 0; i <= steps; i++) {
      const frac = i / steps;
      const py = startY + (targetY - startY) * frac;
      const jitter = i === 0 || i === steps ? 0 : (this.rand() - 0.5) * 68 * Math.sin(frac * Math.PI);
      mainPath.push({ x: x + jitter, y: py });
    }

    const branches: LightningPoint[][] = [];
    for (let b = 0; b < 2; b++) {
      const startIdx = 3 + b * 3;
      const origin = mainPath[Math.min(startIdx, mainPath.length - 2)];
      const dir = b === 0 ? -1 : 1;
      const branch: LightningPoint[] = [origin];
      let bx = origin.x;
      let by = origin.y;
      for (let s = 0; s < 3; s++) {
        bx += dir * (22 + this.rand() * 28);
        by += 36 + this.rand() * 30;
        branch.push({ x: bx, y: Math.min(targetY - 12, by) });
      }
      branches.push(branch);
    }

    this.lightningBolts.push({
      x,
      targetY,
      age: 0,
      duration: 0.36,
      mainPath,
      branches,
    });
  }
}
