import { GROUND_Y, LANE_WIDTH } from '../core/constants';
import { PALETTE, type PaletteHex } from '../core/palette';
import type { BiomeId } from '../core/types';

export interface FloatingPopup {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  age: number;
  duration: number;
  scale: number;
}

type ParticleKind = 'dust' | 'spark' | 'ring' | 'mote' | 'shard';

interface Particle {
  kind: ParticleKind;
  x: number;
  y: number;
  vx: number;
  vy: number;
  gravity: number;
  drag: number;
  size: number;
  endSize: number;
  rotation: number;
  vRot: number;
  color: string;
  outline: boolean;
  age: number;
  duration: number;
}

interface AmbientMote {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  phase: number;
  alpha: number;
}

const MAX_PARTICLES = 420;
const MAX_POPUPS = 64;
const AMBIENT_COUNT = 52;

const PALETTE_SET = new Set<string>(Object.values(PALETTE));

function ensurePaletteColor(color: string, fallback: PaletteHex): PaletteHex {
  return PALETTE_SET.has(color) ? (color as PaletteHex) : fallback;
}

function withAlpha(hex: PaletteHex, alpha: number): string {
  const clean = hex.slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

export class ParticleSystem {
  private particles: Particle[] = [];
  private popups: FloatingPopup[] = [];
  private ambient: AmbientMote[] = [];
  private currentBiome: BiomeId | null = null;
  private rngState = 0x51a7c3d9;

  private rand(): number {
    // Fast deterministic-style visual PRNG (zero Math.random GC overhead)
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return (this.rngState & 0xfffffff) / 0x10000000;
  }

  private range(min: number, max: number): number {
    return min + (max - min) * this.rand();
  }

  private pushParticle(p: Particle): void {
    if (this.particles.length >= MAX_PARTICLES) {
      this.particles.shift();
    }
    this.particles.push(p);
  }

  public clear(): void {
    this.particles.length = 0;
    this.popups.length = 0;
  }

  public spawnDust(x: number, y: number, count = 6): void {
    const safeCount = Math.max(1, Math.min(24, count));
    for (let i = 0; i < safeCount; i++) {
      const color = i % 3 === 0 ? PALETTE.parchment : PALETTE.earthUmber;
      this.pushParticle({
        kind: 'dust',
        x: x + this.range(-14, 14),
        y: y + this.range(-5, 3),
        vx: this.range(-48, 48),
        vy: this.range(-58, -14),
        gravity: -16,
        drag: 3.2,
        size: this.range(5, 10),
        endSize: this.range(13, 22),
        rotation: this.range(0, Math.PI * 2),
        vRot: this.range(-2, 2),
        color,
        outline: true,
        age: 0,
        duration: this.range(0.32, 0.58),
      });
    }
  }

  public spawnHitSparks(x: number, y: number, color: string, count = 6): void {
    const safeColor = ensurePaletteColor(color, PALETTE.sunGold);
    const safeCount = Math.max(1, Math.min(28, count));
    for (let i = 0; i < safeCount; i++) {
      const angle = this.range(0, Math.PI * 2);
      const speed = this.range(120, 310);
      const sparkColor = i % 3 === 0 ? PALETTE.parchment : safeColor;
      this.pushParticle({
        kind: 'spark',
        x: x + this.range(-6, 6),
        y: y + this.range(-6, 6),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 45,
        gravity: 560,
        drag: 2.2,
        size: this.range(4.5, 8.5),
        endSize: 1.5,
        rotation: angle,
        vRot: 0,
        color: sparkColor,
        outline: true,
        age: 0,
        duration: this.range(0.18, 0.36),
      });
    }
  }

  public spawnHealMotes(x: number, y: number, count = 7): void {
    const safeCount = Math.max(1, Math.min(20, count));
    for (let i = 0; i < safeCount; i++) {
      this.pushParticle({
        kind: 'mote',
        x: x + this.range(-20, 20),
        y: y + this.range(-12, 8),
        vx: this.range(-18, 18),
        vy: this.range(-78, -36),
        gravity: -18,
        drag: 1.4,
        size: this.range(4, 7.5),
        endSize: 1.2,
        rotation: 0,
        vRot: 0,
        color: i % 3 === 0 ? PALETTE.parchment : PALETTE.jadeBright,
        outline: true,
        age: 0,
        duration: this.range(0.48, 0.85),
      });
    }
  }

  public spawnGoldSparkle(x: number, y: number, count = 6): void {
    const safeCount = Math.max(1, Math.min(18, count));
    for (let i = 0; i < safeCount; i++) {
      const angle = this.range(-Math.PI * 0.88, -Math.PI * 0.12);
      const speed = this.range(70, 175);
      this.pushParticle({
        kind: 'spark',
        x: x + this.range(-10, 10),
        y: y + this.range(-10, 4),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: 340,
        drag: 1.8,
        size: this.range(4.5, 7.5),
        endSize: 1.5,
        rotation: angle,
        vRot: this.range(-5, 5),
        color: i % 2 === 0 ? PALETTE.sunGold : PALETTE.parchment,
        outline: true,
        age: 0,
        duration: this.range(0.32, 0.56),
      });
    }
  }

  public spawnSpellBurst(x: number, y: number, spellId: string, radius: number): void {
    const r = Math.max(40, radius);
    const groundY = Math.min(y, GROUND_Y);

    let primary: PaletteHex = PALETTE.sunGold;
    let secondary: PaletteHex = PALETTE.parchment;
    let burstCount = 18;
    let shardMode = false;

    if (spellId === 'vik_lightning') {
      primary = PALETTE.frostIce;
      secondary = PALETTE.parchment;
      burstCount = 26;
      shardMode = true;
    } else if (spellId === 'vik_frost') {
      primary = PALETTE.frostIce;
      secondary = PALETTE.vikingCobalt;
      burstCount = 22;
      shardMode = true;
    } else if (spellId === 'vik_rage') {
      primary = PALETTE.amberForge;
      secondary = PALETTE.crimsonBanner;
      burstCount = 20;
    } else if (spellId === 'vik_heal' || spellId === 'azt_heal' || spellId === 'chi_heal') {
      primary = PALETTE.jadeBright;
      secondary = PALETTE.sunGold;
      burstCount = 18;
    } else if (spellId === 'azt_poison') {
      primary = PALETTE.jadeBright;
      secondary = PALETTE.arcanePlum;
      burstCount = 20;
    } else if (spellId === 'azt_sacrifice') {
      primary = PALETTE.crimsonBanner;
      secondary = PALETTE.sunGold;
      burstCount = 22;
    } else if (spellId === 'azt_skeletons') {
      primary = PALETTE.arcanePlum;
      secondary = PALETTE.parchment;
      burstCount = 22;
    } else if (spellId === 'chi_slow') {
      primary = PALETTE.parchment;
      secondary = PALETTE.sunGold;
      burstCount = 18;
    } else if (spellId === 'chi_clone') {
      primary = PALETTE.frostIce;
      secondary = PALETTE.arcanePlum;
      burstCount = 20;
    } else if (spellId === 'chi_fireworks') {
      primary = PALETTE.crimsonBanner;
      secondary = PALETTE.sunGold;
      burstCount = 26;
    } else if (spellId === 'vik_boulder' || spellId === 'azt_boulder' || spellId === 'chi_dragon') {
      primary = spellId === 'chi_dragon' ? PALETTE.amberForge : PALETTE.earthUmber;
      secondary = spellId === 'vik_boulder' ? PALETTE.frostIce : PALETTE.sunGold;
      burstCount = 22;
      shardMode = true;
    }

    // Ground impact ring
    this.pushParticle({
      kind: 'ring',
      x,
      y: groundY,
      vx: 0,
      vy: 0,
      gravity: 0,
      drag: 0,
      size: r * 0.2,
      endSize: r * 1.05,
      rotation: 0,
      vRot: 0,
      color: primary,
      outline: true,
      age: 0,
      duration: 0.42,
    });

    // Secondary crisp ring
    this.pushParticle({
      kind: 'ring',
      x,
      y: groundY,
      vx: 0,
      vy: 0,
      gravity: 0,
      drag: 0,
      size: r * 0.1,
      endSize: r * 0.72,
      rotation: 0,
      vRot: 0,
      color: secondary,
      outline: false,
      age: 0,
      duration: 0.3,
    });

    // Radial sparks / motes / shards
    for (let i = 0; i < burstCount; i++) {
      const col = i % 3 === 0 ? secondary : primary;
      const spreadX = this.range(-r * 0.55, r * 0.55);

      if (spellId === 'chi_fireworks') {
        const angle = (i / burstCount) * Math.PI * 2 + this.range(-0.14, 0.14);
        const speed = this.range(150, 340);
        const fwCol: PaletteHex =
          i % 4 === 0
            ? PALETTE.crimsonBanner
            : i % 4 === 1
              ? PALETTE.sunGold
              : i % 4 === 2
                ? PALETTE.amberForge
                : PALETTE.parchment;
        this.pushParticle({
          kind: 'spark',
          x,
          y: groundY - 46,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 40,
          gravity: 420,
          drag: 2.0,
          size: this.range(5.5, 9.5),
          endSize: 1.5,
          rotation: angle,
          vRot: 0,
          color: fwCol,
          outline: true,
          age: 0,
          duration: this.range(0.32, 0.62),
        });
      } else if (shardMode) {
        const angle = this.range(-Math.PI * 0.92, -Math.PI * 0.08);
        const speed = this.range(110, 290);
        this.pushParticle({
          kind: i % 2 === 0 ? 'shard' : 'spark',
          x: x + spreadX * 0.5,
          y: groundY - this.range(4, 24),
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          gravity: 680,
          drag: 1.4,
          size: this.range(5, 10),
          endSize: 2,
          rotation: this.range(0, Math.PI * 2),
          vRot: this.range(-9, 9),
          color: col,
          outline: true,
          age: 0,
          duration: this.range(0.32, 0.64),
        });
      } else {
        this.pushParticle({
          kind: 'mote',
          x: x + spreadX,
          y: groundY - this.range(4, 34),
          vx: this.range(-65, 65),
          vy: this.range(-155, -50),
          gravity: 80,
          drag: 1.9,
          size: this.range(5, 10.5),
          endSize: 1.5,
          rotation: 0,
          vRot: 0,
          color: col,
          outline: true,
          age: 0,
          duration: this.range(0.42, 0.82),
        });
      }
    }

    this.spawnDust(x, groundY, 7);
  }

  public spawnDeathPuff(x: number, y: number, teamColor: string): void {
    const accent = ensurePaletteColor(teamColor, PALETTE.parchment);
    this.spawnDust(x, y, 8);
    for (let i = 0; i < 8; i++) {
      const angle = this.range(-Math.PI * 0.95, -Math.PI * 0.05);
      const speed = this.range(60, 175);
      this.pushParticle({
        kind: i % 2 === 0 ? 'dust' : 'shard',
        x: x + this.range(-14, 14),
        y: y - this.range(10, 34),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed,
        gravity: 380,
        drag: 2.3,
        size: this.range(5.5, 11),
        endSize: i % 2 === 0 ? 18 : 2,
        rotation: this.range(0, Math.PI * 2),
        vRot: this.range(-7, 7),
        color: i % 3 === 0 ? accent : PALETTE.parchment,
        outline: true,
        age: 0,
        duration: this.range(0.35, 0.65),
      });
    }
  }

  public spawnPopup(x: number, y: number, text: string, color: string, scale = 1.0): void {
    if (this.popups.length >= MAX_POPUPS) {
      this.popups.shift();
    }
    const safeColor = ensurePaletteColor(color, PALETTE.parchment);
    this.popups.push({
      x: x + this.range(-12, 12),
      y,
      vy: -78 - this.range(0, 18),
      text,
      color: safeColor,
      age: 0,
      duration: 0.88,
      scale: Math.max(0.6, Math.min(2.0, scale)),
    });
  }

  public update(dt: number, biome: BiomeId, cameraX: number, viewW: number): void {
    const safeDt = Math.max(0, Math.min(0.1, dt));

    // Update combat particles
    let writeIdx = 0;
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      p.age += safeDt;
      if (p.age >= p.duration) continue;

      if (p.drag > 0) {
        const damp = Math.exp(-p.drag * safeDt);
        p.vx *= damp;
        p.vy *= damp;
      }
      p.vy += p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.rotation += p.vRot * safeDt;

      // Keep ground sparks from falling endlessly under the road
      if (p.kind === 'spark' || p.kind === 'shard') {
        if (p.y > GROUND_Y + 6 && p.vy > 0) {
          p.y = GROUND_Y + 6;
          p.vy *= -0.35;
          p.vx *= 0.6;
        }
      }

      this.particles[writeIdx++] = p;
    }
    this.particles.length = writeIdx;

    // Update floating spring popups
    let popIdx = 0;
    for (let i = 0; i < this.popups.length; i++) {
      const pop = this.popups[i];
      pop.age += safeDt;
      if (pop.age >= pop.duration) continue;
      pop.y += pop.vy * safeDt;
      pop.vy *= Math.exp(-3.4 * safeDt);
      this.popups[popIdx++] = pop;
    }
    this.popups.length = popIdx;

    // Initialize or switch ambient biome weather particles
    const spanW = Math.max(900, viewW * 1.25);
    const minX = Math.max(-100, cameraX - spanW * 0.5);
    const maxX = Math.min(LANE_WIDTH + 100, cameraX + spanW * 0.5);

    if (this.currentBiome !== biome || this.ambient.length === 0) {
      this.currentBiome = biome;
      this.ambient.length = 0;
      for (let i = 0; i < AMBIENT_COUNT; i++) {
        this.ambient.push(this.createAmbientMote(biome, minX, maxX, true));
      }
    }

    for (let i = 0; i < this.ambient.length; i++) {
      const a = this.ambient[i];
      a.phase += safeDt * (biome === 'fjord' ? 2.1 : biome === 'jungle' ? 1.6 : 2.8);

      const sway = Math.sin(a.phase) * (biome === 'fjord' ? 22 : biome === 'jungle' ? 14 : 26);
      a.x += (a.vx + sway) * safeDt;
      a.y += a.vy * safeDt;

      // Wrap vertically & horizontally around camera view
      const outLeft = a.x < minX - 40;
      const outRight = a.x > maxX + 40;
      if (outLeft) a.x = maxX + 20;
      else if (outRight) a.x = minX - 20;

      if (biome === 'fjord' && a.y > GROUND_Y + 35) {
        a.y = this.range(-30, 10);
        a.x = this.range(minX, maxX);
      } else if (biome !== 'fjord' && a.y < 30) {
        a.y = this.range(GROUND_Y - 20, GROUND_Y + 30);
        a.x = this.range(minX, maxX);
      }
    }
  }

  private createAmbientMote(
    biome: BiomeId,
    minX: number,
    maxX: number,
    randomY: boolean
  ): AmbientMote {
    if (biome === 'fjord') {
      return {
        x: this.range(minX, maxX),
        y: randomY ? this.range(0, GROUND_Y + 20) : this.range(-30, 10),
        vx: this.range(-32, -10),
        vy: this.range(36, 76),
        size: this.range(2.2, 4.6),
        phase: this.range(0, Math.PI * 2),
        alpha: this.range(0.32, 0.72),
      };
    }
    if (biome === 'jungle') {
      return {
        x: this.range(minX, maxX),
        y: randomY ? this.range(80, GROUND_Y + 20) : this.range(GROUND_Y - 30, GROUND_Y + 20),
        vx: this.range(-12, 16),
        vy: this.range(-24, -10),
        size: this.range(2.4, 4.8),
        phase: this.range(0, Math.PI * 2),
        alpha: this.range(0.28, 0.65),
      };
    }
    // dynasty: warm floating embers
    return {
      x: this.range(minX, maxX),
      y: randomY ? this.range(80, GROUND_Y + 20) : this.range(GROUND_Y - 20, GROUND_Y + 30),
      vx: this.range(-18, 22),
      vy: this.range(-48, -20),
      size: this.range(2.0, 4.0),
      phase: this.range(0, Math.PI * 2),
      alpha: this.range(0.36, 0.78),
    };
  }

  public renderWorld(ctx: CanvasRenderingContext2D): void {
    // 1. Subtle ambient biome particles (snow / spores / embers)
    if (this.currentBiome && this.ambient.length > 0) {
      ctx.save();
      for (let i = 0; i < this.ambient.length; i++) {
        const a = this.ambient[i];
        const flicker = 0.72 + 0.28 * Math.sin(a.phase * 1.7);
        const alpha = a.alpha * flicker;
        let col: PaletteHex = PALETTE.frostIce;
        if (this.currentBiome === 'fjord') {
          col = i % 2 === 0 ? PALETTE.parchment : PALETTE.frostIce;
        } else if (this.currentBiome === 'jungle') {
          col = i % 3 === 0 ? PALETTE.sunGold : PALETTE.jadeBright;
        } else {
          col = i % 2 === 0 ? PALETTE.amberForge : PALETTE.sunGold;
        }

        ctx.fillStyle = withAlpha(col, alpha);
        ctx.beginPath();
        ctx.arc(a.x, a.y, a.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 2. Combat & Spell particles
    ctx.save();
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      const t = Math.max(0, Math.min(1, p.age / p.duration));
      const invT = 1 - t;
      const size = p.size + (p.endSize - p.size) * t;
      const alpha = p.kind === 'ring' ? invT * invT * 0.85 : invT < 0.35 ? invT / 0.35 : 1;
      const safeCol = ensurePaletteColor(p.color, PALETTE.parchment);

      if (p.kind === 'ring') {
        ctx.save();
        ctx.strokeStyle = withAlpha(safeCol, alpha);
        ctx.lineWidth = Math.max(1.5, 5 * invT);
        ctx.beginPath();
        ctx.ellipse(p.x, p.y, Math.max(2, size), Math.max(1, size * 0.24), 0, 0, Math.PI * 2);
        ctx.stroke();
        if (p.outline) {
          ctx.strokeStyle = withAlpha(PALETTE.ink, alpha * 0.65);
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.ellipse(
            p.x,
            p.y,
            Math.max(2, size + 2.5),
            Math.max(1, (size + 2.5) * 0.24),
            0,
            0,
            Math.PI * 2
          );
          ctx.stroke();
        }
        ctx.restore();
        continue;
      }

      if (p.kind === 'dust') {
        ctx.fillStyle = withAlpha(safeCol, alpha * 0.68);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1, size), 0, Math.PI * 2);
        ctx.fill();
        if (p.outline) {
          ctx.strokeStyle = withAlpha(PALETTE.ink, alpha * 0.38);
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        continue;
      }

      if (p.kind === 'mote') {
        ctx.fillStyle = withAlpha(safeCol, alpha * 0.88);
        ctx.beginPath();
        ctx.arc(p.x, p.y, Math.max(1.2, size), 0, Math.PI * 2);
        ctx.fill();
        if (p.outline) {
          ctx.strokeStyle = withAlpha(PALETTE.ink, alpha * 0.72);
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        continue;
      }

      if (p.kind === 'spark') {
        const angle = Math.atan2(p.vy, p.vx);
        const len = Math.max(size * 1.4, Math.min(22, Math.hypot(p.vx, p.vy) * 0.055));
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(angle);
        ctx.beginPath();
        ctx.moveTo(len, 0);
        ctx.lineTo(0, size * 0.42);
        ctx.lineTo(-len * 0.55, 0);
        ctx.lineTo(0, -size * 0.42);
        ctx.closePath();
        ctx.fillStyle = withAlpha(safeCol, alpha);
        ctx.fill();
        if (p.outline) {
          ctx.strokeStyle = withAlpha(PALETTE.ink, alpha * 0.82);
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }
        ctx.restore();
        continue;
      }

      // shard
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rotation);
      ctx.beginPath();
      ctx.moveTo(size, 0);
      ctx.lineTo(-size * 0.4, size * 0.75);
      ctx.lineTo(-size * 0.85, -size * 0.35);
      ctx.lineTo(size * 0.2, -size * 0.7);
      ctx.closePath();
      ctx.fillStyle = withAlpha(safeCol, alpha);
      ctx.fill();
      if (p.outline) {
        ctx.strokeStyle = withAlpha(PALETTE.ink, alpha * 0.85);
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();

    // 3. Spring-animated floating popups (damage, gold, heal, banners)
    if (this.popups.length > 0) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (let i = 0; i < this.popups.length; i++) {
        const pop = this.popups[i];
        const t = Math.max(0, Math.min(1, pop.age / pop.duration));
        const fade = t > 0.68 ? Math.max(0, (1 - t) / 0.32) : 1;

        // Underdamped spring pop scale (overshoots briefly on spawn then settles to 1.0)
        const spring = 1 - Math.exp(-13 * pop.age) * Math.cos(pop.age * 26) * 0.55;
        const overshoot = 1 + Math.exp(-10 * pop.age) * Math.sin(pop.age * 22) * 0.28;
        const finalScale = pop.scale * Math.max(0.4, spring * overshoot);
        const fontSize = Math.round(18 * finalScale);

        ctx.save();
        ctx.globalAlpha = fade;
        ctx.font = `900 ${fontSize}px "Trebuchet MS", "Segoe UI", system-ui, sans-serif`;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.24));
        ctx.strokeText(pop.text, pop.x, pop.y);
        ctx.fillStyle = ensurePaletteColor(pop.color, PALETTE.parchment);
        ctx.fillText(pop.text, pop.x, pop.y);
        ctx.restore();
      }
      ctx.restore();
    }
  }
}
