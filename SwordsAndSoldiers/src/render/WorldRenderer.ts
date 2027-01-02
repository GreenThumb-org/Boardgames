import { computeAnimFrame } from '../atlas/AnimationController';
import type { AtlasManager } from '../atlas/SpriteAtlas';
import {
  BASE_HIT_RADIUS,
  GROUND_Y,
  LEFT_BASE_X,
  UNIT_DEATH_FADE_SEC,
} from '../core/constants';
import { FACTION_THEMES, PALETTE, type PaletteHex } from '../core/palette';
import type {
  BaseState,
  BiomeId,
  DebugOptions,
  GoldMineState,
  PendingSpellStrike,
  ProjectileEntity,
  RollingBoulderEntity,
  SimEvent,
  SimState,
  SplitSegmentState,
  TowerPadState,
  UnitDefinition,
  UnitEntity,
  ZoneEffectEntity,
} from '../core/types';
import { getTowerDef, getUnitDef } from '../data/factions';
import { getBranchOffsetY } from '../data/maps';
import type { Camera } from './Camera';
import { ParallaxRenderer } from './ParallaxRenderer';
import { ParticleSystem } from './ParticleSystem';
import { VfxCoordinator } from './VfxEvents';

export interface SpellReticleState {
  active: boolean;
  spellId: string | null;
  worldX: number;
  radius: number;
}

function withAlpha(hex: PaletteHex, alpha: number): string {
  const clean = hex.slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function resolveUnitFootY(unit: UnitEntity, splits: readonly SplitSegmentState[] = []): number {
  const branchOffset = getBranchOffsetY(unit.x, unit.branch, splits);
  return unit.y > 200 ? unit.y + branchOffset : GROUND_Y + branchOffset + unit.y;
}

function getSpellAccentColor(spellId: string | null): PaletteHex {
  if (!spellId) return PALETTE.sunGold;
  if (spellId.includes('heal')) return PALETTE.jadeBright;
  if (spellId.includes('frost') || spellId.includes('lightning')) return PALETTE.frostIce;
  if (spellId.includes('poison')) return PALETTE.jadeBright;
  if (spellId.includes('rage') || spellId.includes('fireworks') || spellId.includes('dragon')) {
    return PALETTE.amberForge;
  }
  if (spellId.includes('skeletons') || spellId.includes('clone')) return PALETTE.arcanePlum;
  if (spellId.includes('sacrifice')) return PALETTE.crimsonBanner;
  if (spellId.includes('boulder')) return PALETTE.sunGold;
  return PALETTE.sunGold;
}

export class WorldRenderer {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly atlasManager: AtlasManager;
  private readonly camera: Camera;

  private readonly parallax = new ParallaxRenderer();
  private readonly particles = new ParticleSystem();
  private readonly vfx = new VfxCoordinator();

  private cssWidth = 1280;
  private cssHeight = 720;
  private dpr = 1;
  private elapsed = 0;
  private boulderDustTimer = 0;

  constructor(canvas: HTMLCanvasElement, atlasManager: AtlasManager, camera: Camera) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('WorldRenderer requires a 2D canvas rendering context.');
    }
    this.ctx = ctx;
    this.atlasManager = atlasManager;
    this.camera = camera;
    this.resize(canvas.clientWidth || 1280, canvas.clientHeight || 720, window.devicePixelRatio || 1);
  }

  public resize(width: number, height: number, dpr: number): void {
    this.cssWidth = Math.max(1, Math.round(width));
    this.cssHeight = Math.max(1, Math.round(height));
    this.dpr = clamp(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, 1, 3);

    this.canvas.width = Math.max(1, Math.round(this.cssWidth * this.dpr));
    this.canvas.height = Math.max(1, Math.round(this.cssHeight * this.dpr));
    this.camera.setViewport(this.cssWidth, this.cssHeight);
  }

  public reset(): void {
    this.particles.clear();
    this.vfx.clear();
    this.boulderDustTimer = 0;
  }

  public consumeEvents(events: SimEvent[]): void {
    if (events.length === 0) return;
    this.vfx.consumeEvents(events, this.camera, this.particles);
  }

  public isHitstopped(): boolean {
    return this.vfx.tickHitstop();
  }

  public tickPresentation(dt: number, biome: BiomeId): void {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.elapsed += safeDt;
    this.boulderDustTimer += safeDt;
    this.particles.update(safeDt, biome, this.camera.x, this.camera.getVisibleWorldWidth());
    this.vfx.updateOverlays(safeDt);
  }

  public render(
    state: SimState,
    debug: DebugOptions,
    spellReticle: SpellReticleState | null,
    selectedPadId: number | null = null
  ): void {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = true;

    // 1. 4-layer biome parallax (atlas PNG layers with procedural fallback) + upper split paths
    this.parallax.render(
      ctx,
      state.config.biome,
      this.camera,
      this.elapsed,
      state.laneWidth,
      state.splits,
      this.atlasManager
    );

    // 2. Enter world-space coordinate transform synced to camera & shake
    const scale = this.camera.getScale();
    const shake = this.camera.getShakeOffset();
    const origin = this.camera.worldToScreen(0, 0);
    const bounds = this.camera.getVisibleBounds();
    const cullLeft = bounds.left - 220;
    const cullRight = bounds.right + 220;

    ctx.save();
    ctx.translate(origin.x + shake.x * scale, origin.y + shake.y * scale);
    ctx.scale(scale, scale);

    // 3. Active spell ground zones
    for (let i = 0; i < state.zones.length; i++) {
      const zone = state.zones[i];
      if (zone.x + zone.radius < cullLeft || zone.x - zone.radius > cullRight) continue;
      this.drawZoneEffect(ctx, zone);
    }

    // 4. Pulsing telegraphs for incoming strikes
    for (let i = 0; i < state.pendingStrikes.length; i++) {
      const strike = state.pendingStrikes[i];
      if (strike.x + strike.radius < cullLeft || strike.x - strike.radius > cullRight) continue;
      this.drawPendingStrike(ctx, strike);
    }

    // 5. Ground contact shadows under mines, bases, boulders, and units
    this.drawAllGroundShadows(ctx, state, cullLeft, cullRight);

    // 6. Gold Mines with pulsing gold shimmer (placed on their branch road)
    for (let i = 0; i < state.mines.length; i++) {
      const mine = state.mines[i];
      if (mine.x < cullLeft || mine.x > cullRight) continue;
      this.drawGoldMine(ctx, mine, state.splits);
    }

    // 6b. Buildable Tower Pads & Constructed Faction Towers
    for (let i = 0; i < state.towerPads.length; i++) {
      const pad = state.towerPads[i];
      if (pad.x < cullLeft || pad.x > cullRight) continue;
      this.drawTowerPad(ctx, pad, state, pad.id === selectedPadId);
    }

    // 6c. Interactive Shield-Arrow Junction Signposts on Split Segments
    for (let i = 0; i < state.splits.length; i++) {
      const seg = state.splits[i];
      if (seg.startX >= cullLeft && seg.startX <= cullRight) {
        this.drawForkSignpost(ctx, seg.startX, seg.leftChoice, 0);
      }
      if (seg.endX >= cullLeft && seg.endX <= cullRight) {
        this.drawForkSignpost(ctx, seg.endX, seg.rightChoice, 1);
      }
    }

    // 7. Team Bases, Watchtower Turrets, Banners & Base HP Bars
    for (let t = 0; t < 2; t++) {
      const base = state.teams[t].base;
      if (base.x < cullLeft - 80 || base.x > cullRight + 80) continue;
      this.drawBase(ctx, base);
    }

    // 8. Units sorted cleanly by lane depth (branch + footY + slight uid lane weave)
    const sortedUnits = state.units
      .filter((u) => u.x >= cullLeft && u.x <= cullRight)
      .sort((a, b) => {
        const depthA = resolveUnitFootY(a, state.splits) + (a.uid % 5) * 1.1;
        const depthB = resolveUnitFootY(b, state.splits) + (b.uid % 5) * 1.1;
        if (Math.abs(depthA - depthB) > 0.01) return depthA - depthB;
        return a.uid - b.uid;
      });

    for (let i = 0; i < sortedUnits.length; i++) {
      this.drawUnit(ctx, sortedUnits[i], debug, state.splits);
    }

    // 9. Rolling Boulders & Celestial Dragons (with motion dust)
    const emitDust = this.boulderDustTimer >= 0.06;
    if (emitDust) {
      this.boulderDustTimer = 0;
    }
    for (let i = 0; i < state.boulders.length; i++) {
      const boulder = state.boulders[i];
      if (!boulder.alive) continue;
      const bGroundY = GROUND_Y + getBranchOffsetY(boulder.x, boulder.branch, state.splits);
      if (emitDust) {
        this.particles.spawnDust(boulder.x - Math.sign(boulder.vx) * boulder.radius * 0.5, bGroundY, 2);
      }
      if (boulder.x + boulder.radius < cullLeft || boulder.x - boulder.radius > cullRight) continue;
      this.drawRollingBoulder(ctx, boulder, bGroundY);
    }

    // 10. Projectiles with crisp directional trails
    for (let i = 0; i < state.projectiles.length; i++) {
      const proj = state.projectiles[i];
      if (!proj.alive) continue;
      if (proj.x < cullLeft || proj.x > cullRight) continue;
      this.drawProjectile(ctx, proj);
    }

    // 11. World particles & floating spring popups
    this.particles.renderWorld(ctx);

    // 12. VFX overlays (jagged lightning strikes & sky flashes)
    this.vfx.renderOverlays(ctx);

    // 13. Spell targeting reticle (ground ring + sky beam preview)
    if (spellReticle && spellReticle.active) {
      this.drawSpellReticle(ctx, spellReticle);
    }

    // 14. Diagnostic debug overlays
    if (debug.showGroundPlane || debug.showHitboxes || debug.showAtlasBounds) {
      this.drawDebugOverlays(ctx, state, debug, sortedUnits);
    }

    ctx.restore();
  }

  private findFirstAtlasKey(candidates: readonly string[]): string | null {
    for (let i = 0; i < candidates.length; i++) {
      const k = candidates[i];
      if (this.atlasManager.getFrame(k)) return k;
    }
    return null;
  }

  private drawAllGroundShadows(
    ctx: CanvasRenderingContext2D,
    state: SimState,
    cullLeft: number,
    cullRight: number
  ): void {
    ctx.save();
    ctx.fillStyle = withAlpha(PALETTE.ink, 0.34);

    // Mine shadows
    for (let i = 0; i < state.mines.length; i++) {
      const m = state.mines[i];
      if (m.x < cullLeft || m.x > cullRight) continue;
      const my = GROUND_Y + getBranchOffsetY(m.x, m.branch, state.splits);
      ctx.beginPath();
      ctx.ellipse(m.x, my + 4, 56, 12, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Base shadows
    for (let t = 0; t < 2; t++) {
      const b = state.teams[t].base;
      if (b.x < cullLeft - 80 || b.x > cullRight + 80) continue;
      ctx.beginPath();
      ctx.ellipse(b.x, GROUND_Y + 6, 98, 17, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Boulder shadows
    for (let i = 0; i < state.boulders.length; i++) {
      const b = state.boulders[i];
      if (!b.alive || b.x < cullLeft || b.x > cullRight) continue;
      const by = GROUND_Y + getBranchOffsetY(b.x, b.branch, state.splits);
      ctx.beginPath();
      ctx.ellipse(b.x, by + 5, b.radius * 0.92, 13, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Unit ground contact shadows (shrink slightly when airborne during knockback)
    for (let i = 0; i < state.units.length; i++) {
      const u = state.units[i];
      if (u.x < cullLeft || u.x > cullRight) continue;
      const def = getUnitDef(u.defId);
      const branchGroundY = GROUND_Y + getBranchOffsetY(u.x, u.branch, state.splits);
      const footY = resolveUnitFootY(u, state.splits);
      const heightAbove = Math.max(0, branchGroundY - footY);
      const airScale = clamp(1 - heightAbove / 220, 0.42, 1);
      const deathAlpha = u.alive ? 1 : clamp(1 - u.deathTimer / UNIT_DEATH_FADE_SEC, 0, 1);
      if (deathAlpha <= 0.02) continue;

      const rx = Math.max(15, def.radius * 0.98) * airScale;
      const ry = Math.max(5.5, def.radius * 0.27) * airScale;
      ctx.fillStyle = withAlpha(PALETTE.ink, 0.34 * deathAlpha * (u.isClone ? 0.6 : 1));
      ctx.beginPath();
      ctx.ellipse(u.x, branchGroundY + 3, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawZoneEffect(ctx: CanvasRenderingContext2D, zone: ZoneEffectEntity): void {
    const fade = clamp(zone.remaining / 0.55, 0, 1);
    const pulse = 0.85 + 0.15 * Math.sin(this.elapsed * 5.2 + zone.uid);
    const color = getSpellAccentColor(zone.spellId);
    const rx = zone.radius;
    const ry = Math.max(14, zone.radius * 0.18);

    ctx.save();
    ctx.globalAlpha = fade;

    // Ground aura fill
    const grad = ctx.createRadialGradient(zone.x, GROUND_Y + 2, 6, zone.x, GROUND_Y + 2, rx);
    grad.addColorStop(0, withAlpha(color, 0.34 * pulse));
    grad.addColorStop(0.75, withAlpha(color, 0.18 * pulse));
    grad.addColorStop(1, withAlpha(color, 0));
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.ellipse(zone.x, GROUND_Y + 2, rx, ry * 1.15, 0, 0, Math.PI * 2);
    ctx.fill();

    // Animated dashed perimeter ring
    ctx.strokeStyle = withAlpha(color, 0.82);
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 10]);
    ctx.lineDashOffset = -this.elapsed * 38;
    ctx.beginPath();
    ctx.ellipse(zone.x, GROUND_Y + 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Subtle atlas zone emblem sprite when available
    const zoneSpriteKey = zone.spellId.includes('heal')
      ? 'vfx_heal'
      : zone.spellId.includes('frost')
        ? 'vfx_frost'
        : zone.spellId.includes('poison')
          ? 'vfx_poison'
          : null;
    if (zoneSpriteKey && this.atlasManager.getFrame(zoneSpriteKey)) {
      this.atlasManager.drawFrame(ctx, zoneSpriteKey, zone.x, GROUND_Y + 4, {
        scaleX: (zone.radius * 1.45) / 130,
        scaleY: 0.92 + 0.08 * pulse,
        alpha: fade * 0.42,
      });
    }

    // Rising thematic zone wisps
    const wispCount = 5;
    for (let i = 0; i < wispCount; i++) {
      const frac = ((this.elapsed * 0.75 + i / wispCount + zone.uid * 0.17) % 1);
      const wx = zone.x + Math.sin(i * 2.1 + zone.uid) * (rx * 0.74);
      const wy = GROUND_Y - frac * 62;
      const wAlpha = Math.sin(frac * Math.PI) * 0.75;
      ctx.fillStyle = withAlpha(i % 2 === 0 ? color : PALETTE.parchment, wAlpha);
      ctx.strokeStyle = withAlpha(PALETTE.ink, wAlpha * 0.7);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.arc(wx, wy, 3.8 + (1 - frac) * 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawPendingStrike(ctx: CanvasRenderingContext2D, strike: PendingSpellStrike): void {
    const progress = clamp(
      1 - strike.delayRemaining / Math.max(0.05, strike.totalDelay),
      0,
      1
    );
    const pulse = 0.65 + 0.35 * Math.sin(this.elapsed * 18);
    const accent = getSpellAccentColor(strike.spellId);
    const warnColor: PaletteHex = strike.team === 1 ? PALETTE.crimsonBanner : accent;
    const rx = strike.radius;
    const ry = Math.max(12, strike.radius * 0.19);

    ctx.save();

    // Vertical incoming sky telegraph column
    const beamGrad = ctx.createLinearGradient(strike.x, -40, strike.x, GROUND_Y);
    beamGrad.addColorStop(0, withAlpha(warnColor, 0.02));
    beamGrad.addColorStop(0.6, withAlpha(warnColor, (0.14 + 0.2 * progress) * pulse));
    beamGrad.addColorStop(1, withAlpha(warnColor, (0.3 + 0.25 * progress) * pulse));
    ctx.fillStyle = beamGrad;
    const beamHalfW = rx * (0.28 + 0.4 * (1 - progress));
    ctx.fillRect(strike.x - beamHalfW, -40, beamHalfW * 2, GROUND_Y + 42);

    // Outer danger boundary
    ctx.strokeStyle = withAlpha(PALETTE.ink, 0.85);
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.ellipse(strike.x, GROUND_Y + 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = warnColor;
    ctx.lineWidth = 2.6;
    ctx.setLineDash([12, 8]);
    ctx.lineDashOffset = -this.elapsed * 65;
    ctx.beginPath();
    ctx.ellipse(strike.x, GROUND_Y + 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Expanding charge fill inside telegraph ellipse
    ctx.fillStyle = withAlpha(warnColor, 0.26 + 0.22 * progress);
    ctx.beginPath();
    ctx.ellipse(strike.x, GROUND_Y + 2, rx * progress, ry * progress, 0, 0, Math.PI * 2);
    ctx.fill();

    // Center crosshair mark
    ctx.strokeStyle = PALETTE.parchment;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(strike.x - 14, GROUND_Y + 2);
    ctx.lineTo(strike.x + 14, GROUND_Y + 2);
    ctx.moveTo(strike.x, GROUND_Y - 5);
    ctx.lineTo(strike.x, GROUND_Y + 9);
    ctx.stroke();

    ctx.restore();
  }

  private drawGoldMine(
    ctx: CanvasRenderingContext2D,
    mine: GoldMineState,
    splits: readonly SplitSegmentState[]
  ): void {
    const mineY = GROUND_Y + getBranchOffsetY(mine.x, mine.branch, splits);
    ctx.save();
    ctx.translate(0, mineY - GROUND_Y);

    const isRich = mine.ownerHint === 'contested' || mine.yieldMultiplier > 1.1;
    const atlasKey = this.findFirstAtlasKey(
      isRich
        ? ['gold_mine_rich', 'gold_mine_normal', 'env_gold_mine', 'gold_mine']
        : ['gold_mine_normal', 'gold_mine_rich', 'env_gold_mine', 'gold_mine']
    );

    if (atlasKey) {
      this.atlasManager.drawFrame(ctx, atlasKey, mine.x, GROUND_Y + 2, {
        drawWidth: 110,
        drawHeight: 90,
      });
    } else {
      this.drawVectorGoldMine(ctx, mine);
    }

    // Pulsing golden ore shimmer stars on every mine
    const phase = mine.sparkleTimer * 3.4 + this.elapsed * 2.2;
    for (let i = 0; i < 3; i++) {
      const s = Math.max(0, Math.sin(phase + i * 2.15));
      if (s < 0.25) continue;
      const sx = mine.x + (i - 1) * 24;
      const sy = GROUND_Y - 22 - (i % 2) * 16;
      const r = (4 + s * 6) * (mine.ownerHint === 'contested' ? 1.2 : 1);
      this.drawSparkleStar(ctx, sx, sy, r, i % 2 === 0 ? PALETTE.sunGold : PALETTE.parchment);
    }

    // Contested or rich bonus badge
    if (mine.ownerHint === 'contested' || mine.yieldMultiplier > 1.1) {
      const badgeY = GROUND_Y - 94 + Math.sin(this.elapsed * 3) * 3;
      const label = mine.yieldMultiplier >= 1.5 ? '1.5x GOLD' : `${mine.yieldMultiplier.toFixed(2).replace(/0$/, '')}x GOLD`;
      ctx.fillStyle = PALETTE.slateNight;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.roundRect(mine.x - 34, badgeY - 12, 68, 22, 6);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = PALETTE.sunGold;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(mine.x - 32, badgeY - 10, 64, 18);

      ctx.fillStyle = PALETTE.sunGold;
      ctx.font = '800 11px "Nunito", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, mine.x, badgeY - 0.5);
    }

    ctx.restore();
  }

  private drawForkSignpost(
    ctx: CanvasRenderingContext2D,
    worldX: number,
    choice: 'upper' | 'lower',
    team: 0 | 1
  ): void {
    const isPlayer = team === 0;
    const postH = isPlayer ? 64 : 50;
    const baseY = GROUND_Y + 2;
    const shieldY = baseY - postH;
    const signKey = `signpost_${isPlayer ? 'player' : 'enemy'}_${choice === 'upper' ? 'up' : 'down'}`;

    if (this.atlasManager.getFrame(signKey)) {
      const pulse = isPlayer ? 0.96 + 0.04 * Math.sin(this.elapsed * 4.2) : 1;
      this.atlasManager.drawFrame(ctx, signKey, worldX, baseY, {
        scaleX: pulse,
        scaleY: pulse,
      });
    } else {
      const pulse = isPlayer ? 0.92 + 0.08 * Math.sin(this.elapsed * 4.2) : 1;
      ctx.save();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2.6;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      ctx.fillStyle = PALETTE.earthUmber;
      ctx.fillRect(worldX - 5, baseY - postH, 10, postH);
      ctx.strokeRect(worldX - 5, baseY - postH, 10, postH);

      ctx.translate(worldX, shieldY - 14);
      ctx.scale(pulse, pulse);
      const shieldR = isPlayer ? 24 : 18;
      ctx.fillStyle = isPlayer ? PALETTE.vikingCobalt : PALETTE.crimsonBanner;
      ctx.beginPath();
      ctx.arc(0, 0, shieldR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = isPlayer ? PALETTE.sunGold : PALETTE.parchment;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, 0, shieldR - 4.5, 0, Math.PI * 2);
      ctx.stroke();

      const dirX = isPlayer ? 1 : -1;
      const angle = choice === 'upper' ? -dirX * 0.72 : dirX * 0.14;
      ctx.rotate(angle);
      ctx.fillStyle = isPlayer ? PALETTE.sunGold : PALETTE.parchment;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-10 * dirX, -4);
      ctx.lineTo(2 * dirX, -4);
      ctx.lineTo(2 * dirX, -10);
      ctx.lineTo(13 * dirX, 0);
      ctx.lineTo(2 * dirX, 10);
      ctx.lineTo(2 * dirX, 4);
      ctx.lineTo(-10 * dirX, 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (isPlayer) {
      ctx.save();
      ctx.font = '800 10px "Nunito", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = PALETTE.slateNight;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(worldX - 24, shieldY - 54, 48, 15, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.sunGold;
      ctx.textBaseline = 'middle';
      ctx.fillText(choice === 'upper' ? 'UP ▲' : 'LOW ▼', worldX, shieldY - 46.5);
      ctx.restore();
    }
  }

  private drawTowerPad(
    ctx: CanvasRenderingContext2D,
    pad: TowerPadState,
    state: SimState,
    isSelected: boolean
  ): void {
    const padY = GROUND_Y + getBranchOffsetY(pad.x, pad.branch, state.splits);
    ctx.save();
    ctx.translate(pad.x, padY);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';

    if (pad.owner === null || !pad.towerDefId) {
      if (this.atlasManager.getFrame('tower_pad_empty')) {
        const pulse = isSelected ? 1.1 : 0.96 + 0.04 * Math.sin(this.elapsed * 3.8 + pad.id);
        this.atlasManager.drawFrame(ctx, 'tower_pad_empty', 0, 2, {
          scaleX: pulse,
          scaleY: pulse,
        });
        if (isSelected) {
          ctx.strokeStyle = PALETTE.parchment;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(0, -33, 21, 0, Math.PI * 2);
          ctx.stroke();
        }
      } else {
        // Fallback vector pedestal + construct emblem
        ctx.fillStyle = PALETTE.mistBlue;
        ctx.beginPath();
        ctx.roundRect(-34, -12, 68, 14, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = PALETTE.parchment;
        ctx.fillRect(-29, -10, 58, 3);

        const pulse = 0.72 + 0.28 * Math.sin(this.elapsed * 3.8 + pad.id);
        ctx.fillStyle = isSelected ? PALETTE.sunGold : withAlpha(PALETTE.sunGold, 0.25 * pulse);
        ctx.strokeStyle = isSelected ? PALETTE.parchment : PALETTE.sunGold;
        ctx.lineWidth = isSelected ? 3 : 2.2;
        ctx.beginPath();
        ctx.arc(0, -34, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        ctx.strokeStyle = isSelected ? PALETTE.ink : PALETTE.parchment;
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-7, -34);
        ctx.lineTo(7, -34);
        ctx.moveTo(0, -41);
        ctx.lineTo(0, -27);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // Built Faction Tower (atlas sprite when available, vector fallback otherwise)
    const def = getTowerDef(pad.towerDefId);
    const theme = FACTION_THEMES[def.faction];
    const teamColor = pad.owner === 0 ? PALETTE.vikingCobalt : PALETTE.crimsonBanner;
    const flash = pad.hitFlashTimer > 0;
    const towerKey = `tower_${def.id}`;

    if (this.atlasManager.getFrame(towerKey)) {
      this.atlasManager.drawFrame(ctx, towerKey, 0, 2, {
        whiteFlash: flash,
      });
    } else {
      ctx.fillStyle = PALETTE.mistBlue;
      ctx.beginPath();
      ctx.roundRect(-34, -12, 68, 14, 4);
      ctx.fill();
      ctx.stroke();

      const wallColor = flash ? PALETTE.parchment : def.faction === 'vikings' ? PALETTE.earthUmber : def.faction === 'aztecs' ? PALETTE.sunGold : PALETTE.crimsonBanner;
      ctx.fillStyle = wallColor;
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(-24, -12);
      ctx.lineTo(-19, -78);
      ctx.lineTo(19, -78);
      ctx.lineTo(24, -12);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = flash ? PALETTE.parchment : theme.secondary;
      ctx.fillRect(-20, -48, 40, 10);
      ctx.strokeRect(-20, -48, 40, 10);

      if (def.id === 'vik_tower_frost') {
        ctx.fillStyle = flash ? PALETTE.parchment : PALETTE.frostIce;
        ctx.beginPath();
        ctx.moveTo(0, -118);
        ctx.lineTo(-15, -78);
        ctx.lineTo(15, -78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (def.id === 'chi_tower_lotus') {
        ctx.fillStyle = flash ? PALETTE.parchment : PALETTE.jadeBright;
        ctx.beginPath();
        ctx.arc(0, -88, 17, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = PALETTE.sunGold;
        ctx.beginPath();
        ctx.arc(0, -88, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (def.id === 'azt_tower_sun') {
        ctx.fillStyle = flash ? PALETTE.parchment : PALETTE.amberForge;
        ctx.beginPath();
        ctx.arc(0, -90, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = PALETTE.sunGold;
        ctx.beginPath();
        ctx.arc(0, -90, 8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (def.id === 'chi_tower_rocket') {
        ctx.fillStyle = flash ? PALETTE.parchment : PALETTE.sunGold;
        ctx.beginPath();
        ctx.moveTo(-29, -76);
        ctx.lineTo(0, -104);
        ctx.lineTo(29, -76);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (def.id === 'azt_tower_dart') {
        ctx.fillStyle = flash ? PALETTE.parchment : PALETTE.jadeBright;
        ctx.fillRect(-22, -92, 44, 15);
        ctx.strokeRect(-22, -92, 44, 15);
      } else {
        ctx.fillStyle = flash ? PALETTE.parchment : PALETTE.barkDark;
        ctx.beginPath();
        ctx.moveTo(-26, -78);
        ctx.lineTo(0, -102);
        ctx.lineTo(26, -78);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
    }

    // Team pennant badge
    ctx.fillStyle = teamColor;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.fillRect(-10, -30, 20, 13);
    ctx.strokeRect(-10, -30, 20, 13);

    // HP bar above tower
    const pct = clamp(pad.hp / Math.max(1, pad.maxHp), 0, 1);
    const barW = 54;
    const barY = def.id === 'vik_tower_frost' ? -136 : -128;
    ctx.fillStyle = PALETTE.slateNight;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2;
    ctx.fillRect(-barW * 0.5, barY, barW, 8);
    ctx.fillStyle = pct > 0.45 ? teamColor : PALETTE.amberForge;
    ctx.fillRect(-barW * 0.5 + 1.5, barY + 1.5, (barW - 3) * pct, 5);
    ctx.strokeRect(-barW * 0.5, barY, barW, 8);

    ctx.restore();
  }

  private drawVectorGoldMine(ctx: CanvasRenderingContext2D, mine: GoldMineState): void {
    const x = mine.x;
    const y = GROUND_Y + 2;

    ctx.save();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';

    // Rocky mound silhouette
    ctx.fillStyle = PALETTE.slateNight;
    ctx.beginPath();
    ctx.moveTo(x - 52, y);
    ctx.lineTo(x - 42, y - 48);
    ctx.lineTo(x - 16, y - 74);
    ctx.lineTo(x + 18, y - 70);
    ctx.lineTo(x + 44, y - 42);
    ctx.lineTo(x + 54, y);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Lighter stone ridge highlight
    ctx.fillStyle = PALETTE.mistBlue;
    ctx.beginPath();
    ctx.moveTo(x - 40, y - 44);
    ctx.lineTo(x - 16, y - 72);
    ctx.lineTo(x + 14, y - 66);
    ctx.lineTo(x - 6, y - 42);
    ctx.closePath();
    ctx.fill();

    // Dark tunnel opening
    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.moveTo(x - 22, y);
    ctx.lineTo(x - 19, y - 40);
    ctx.lineTo(x + 19, y - 40);
    ctx.lineTo(x + 22, y);
    ctx.closePath();
    ctx.fill();

    // Timber support beams
    ctx.fillStyle = PALETTE.earthUmber;
    ctx.fillRect(x - 27, y - 44, 8, 44);
    ctx.strokeRect(x - 27, y - 44, 8, 44);
    ctx.fillRect(x + 19, y - 44, 8, 44);
    ctx.strokeRect(x + 19, y - 44, 8, 44);
    ctx.fillStyle = PALETTE.barkDark;
    ctx.fillRect(x - 32, y - 50, 64, 10);
    ctx.strokeRect(x - 32, y - 50, 64, 10);

    // Rich gleaming gold ore veins & nuggets piled by entrance
    const nuggets: readonly [number, number, number][] = [
      [-34, -10, 9],
      [-26, -24, 7],
      [30, -11, 10],
      [22, -26, 7],
      [0, -56, 8],
    ];
    for (let i = 0; i < nuggets.length; i++) {
      const [ox, oy, r] = nuggets[i];
      ctx.fillStyle = i % 2 === 0 ? PALETTE.sunGold : PALETTE.amberForge;
      ctx.beginPath();
      ctx.moveTo(x + ox - r, y + oy + r * 0.4);
      ctx.lineTo(x + ox - r * 0.4, y + oy - r * 0.8);
      ctx.lineTo(x + ox + r * 0.6, y + oy - r * 0.6);
      ctx.lineTo(x + ox + r, y + oy + r * 0.4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawSparkleStar(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    r: number,
    color: PaletteHex
  ): void {
    ctx.save();
    ctx.fillStyle = color;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(x, y - r);
    ctx.lineTo(x + r * 0.28, y - r * 0.28);
    ctx.lineTo(x + r, y);
    ctx.lineTo(x + r * 0.28, y + r * 0.28);
    ctx.lineTo(x, y + r);
    ctx.lineTo(x - r * 0.28, y + r * 0.28);
    ctx.lineTo(x - r, y);
    ctx.lineTo(x - r * 0.28, y - r * 0.28);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  private drawBase(ctx: CanvasRenderingContext2D, base: BaseState): void {
    const facing: 1 | -1 = base.team === 0 ? 1 : -1;
    const hitFlash = base.hitFlashTimer > 0;
    const recoilX = hitFlash ? -facing * 4.5 : 0;
    const drawX = base.x + recoilX;
    const theme = FACTION_THEMES[base.faction];
    const hpRatio = clamp(base.hp / Math.max(1, base.maxHp), 0, 1);
    const damageSuffix = hpRatio <= 0.15 ? 'ruined' : hpRatio <= 0.55 ? 'damaged' : 'intact';

    const atlasKey = this.findFirstAtlasKey([
      `base_${base.faction}_${damageSuffix}`,
      `base_${base.faction}_intact`,
      `base_${base.faction}`,
      `env_base_${base.faction}`,
    ]);

    if (atlasKey) {
      this.atlasManager.drawFrame(ctx, atlasKey, drawX, GROUND_Y + 4, {
        flipX: base.team === 1,
        whiteFlash: hitFlash,
        drawWidth: 180,
        drawHeight: 190,
      });
    } else {
      this.drawVectorBase(ctx, base, drawX, facing, hitFlash);
    }

    // Watchtower defense turret when unlocked
    if (base.hasTurret) {
      this.drawBaseTurret(ctx, base, drawX, facing);
    }

    // Fluttering faction war banner pole
    const poleX = drawX + facing * 34;
    const poleBaseY = GROUND_Y - 148;
    const wave = Math.sin(this.elapsed * 4.4 + base.team * 1.9) * 6;
    ctx.save();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(poleX, poleBaseY + 24);
    ctx.lineTo(poleX, poleBaseY - 46);
    ctx.stroke();

    ctx.fillStyle = base.team === 0 ? theme.primary : PALETTE.crimsonBanner;
    ctx.beginPath();
    ctx.moveTo(poleX, poleBaseY - 44);
    ctx.quadraticCurveTo(poleX + facing * 22, poleBaseY - 48 + wave, poleX + facing * 42, poleBaseY - 36 + wave * 0.7);
    ctx.lineTo(poleX + facing * 34, poleBaseY - 26 + wave * 0.5);
    ctx.lineTo(poleX + facing * 42, poleBaseY - 16 + wave * 0.8);
    ctx.quadraticCurveTo(poleX + facing * 20, poleBaseY - 18 + wave * 0.4, poleX, poleBaseY - 20);
    ctx.closePath();
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.stroke();

    // Banner trim emblem
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(poleX + facing * 16, poleBaseY - 31 + wave * 0.35, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Crisp Base HP Bar cleanly above roof & turret
    const barW = 136;
    const barH = 14;
    const barX = base.x - barW * 0.5;
    const barY = GROUND_Y - 238;

    ctx.save();
    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.roundRect(barX - 3, barY - 3, barW + 6, barH + 6, 5);
    ctx.fill();

    ctx.fillStyle = PALETTE.slateNight;
    ctx.fillRect(barX, barY, barW, barH);

    const hpColor: PaletteHex =
      base.team === 0
        ? hpRatio > 0.3
          ? PALETTE.jadeBright
          : PALETTE.amberForge
        : PALETTE.crimsonBanner;
    ctx.fillStyle = hpColor;
    ctx.fillRect(barX, barY, barW * hpRatio, barH);

    // Top specular highlight band
    ctx.fillStyle = withAlpha(PALETTE.parchment, 0.28);
    ctx.fillRect(barX, barY, barW * hpRatio, 4);

    // Crisp HP number text
    ctx.font = '900 11px "Trebuchet MS", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 3;
    const hpText = `${Math.max(0, Math.ceil(base.hp))} / ${Math.round(base.maxHp)}`;
    ctx.strokeText(hpText, base.x, barY + barH * 0.5 + 0.5);
    ctx.fillStyle = PALETTE.parchment;
    ctx.fillText(hpText, base.x, barY + barH * 0.5 + 0.5);
    ctx.restore();
  }

  private drawVectorBase(
    ctx: CanvasRenderingContext2D,
    base: BaseState,
    x: number,
    facing: 1 | -1,
    hitFlash: boolean
  ): void {
    const y = GROUND_Y + 4;
    const theme = FACTION_THEMES[base.faction];

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(facing, 1);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';

    const mainFill: PaletteHex = hitFlash ? PALETTE.parchment : theme.primary;
    const trimFill: PaletteHex = hitFlash ? PALETTE.parchment : theme.accent;

    if (base.faction === 'vikings') {
      // Nordic Timber Longhouse Fortress with Dragon-Prow Gables & Rampart Shields
      ctx.fillStyle = hitFlash ? PALETTE.parchment : PALETTE.earthUmber;
      ctx.fillRect(-74, -108, 148, 108);
      ctx.strokeRect(-74, -108, 148, 108);

      // Timber log plank lines
      ctx.strokeStyle = withAlpha(PALETTE.barkDark, 0.7);
      ctx.lineWidth = 2;
      for (let ly = -88; ly <= -22; ly += 18) {
        ctx.beginPath();
        ctx.moveTo(-72, ly);
        ctx.lineTo(72, ly);
        ctx.stroke();
      }
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 3;

      // Steep pitched roof with cobalt trim
      ctx.fillStyle = mainFill;
      ctx.beginPath();
      ctx.moveTo(-88, -96);
      ctx.lineTo(0, -172);
      ctx.lineTo(88, -96);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Crossed Nordic dragon-horn gable beams
      ctx.strokeStyle = hitFlash ? PALETTE.parchment : PALETTE.sunGold;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.moveTo(-18, -156);
      ctx.lineTo(14, -188);
      ctx.moveTo(18, -156);
      ctx.lineTo(-14, -188);
      ctx.stroke();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 3;

      // Archway gate facing the lane
      ctx.fillStyle = PALETTE.ink;
      ctx.beginPath();
      ctx.moveTo(22, 0);
      ctx.lineTo(22, -52);
      ctx.arc(46, -52, 24, Math.PI, 0, false);
      ctx.lineTo(70, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Mounted round Viking shields along parapet
      for (let s = -46; s <= 12; s += 29) {
        ctx.fillStyle = s % 2 === 0 ? theme.primary : PALETTE.crimsonBanner;
        ctx.beginPath();
        ctx.arc(s, -88, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = trimFill;
        ctx.beginPath();
        ctx.arc(s, -88, 4.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (base.faction === 'aztecs') {
      // Stepped Obsidian & Sandstone Sun Temple Fortress
      const tiers: readonly [number, number, number][] = [
        [156, 46, 0],
        [124, 44, -46],
        [92, 42, -90],
      ];
      for (let t = 0; t < tiers.length; t++) {
        const [w, h, topOff] = tiers[t];
        ctx.fillStyle = hitFlash
          ? PALETTE.parchment
          : t % 2 === 0
            ? PALETTE.earthUmber
            : PALETTE.parchment;
        ctx.fillRect(-w * 0.5, topOff - h, w, h);
        ctx.strokeRect(-w * 0.5, topOff - h, w, h);

        // Turquoise/jade carved temple frieze
        ctx.fillStyle = hitFlash ? PALETTE.parchment : theme.primary;
        ctx.fillRect(-w * 0.44, topOff - h + 7, w * 0.88, 9);
      }

      // Upper Sun Sanctuary crown
      ctx.fillStyle = hitFlash ? PALETTE.parchment : PALETTE.slateNight;
      ctx.fillRect(-34, -172, 68, 40);
      ctx.strokeRect(-34, -172, 68, 40);

      // Blazing carved Sun Disc emblem
      ctx.fillStyle = trimFill;
      ctx.beginPath();
      ctx.arc(0, -152, 16, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.sunGold;
      ctx.beginPath();
      ctx.arc(0, -152, 9, 0, Math.PI * 2);
      ctx.fill();

      // Temple gate opening
      ctx.fillStyle = PALETTE.ink;
      ctx.fillRect(22, -48, 38, 48);
      ctx.strokeRect(22, -48, 38, 48);
    } else {
      // Chinese Imperial Lacquered Gatehouse with Sweeping Golden Eaves
      ctx.fillStyle = hitFlash ? PALETTE.parchment : PALETTE.slateNight;
      ctx.fillRect(-74, -56, 148, 56);
      ctx.strokeRect(-74, -56, 148, 56);

      // Crimson pavilion second story
      ctx.fillStyle = mainFill;
      ctx.fillRect(-58, -116, 116, 60);
      ctx.strokeRect(-58, -116, 116, 60);

      // Upper watch chamber
      ctx.fillStyle = hitFlash ? PALETTE.parchment : PALETTE.parchment;
      ctx.fillRect(-36, -152, 72, 36);
      ctx.strokeRect(-36, -152, 72, 36);

      // Two sweeping upturned golden/crimson pagoda roofs
      const drawEave = (ey: number, halfW: number, peakH: number): void => {
        ctx.fillStyle = hitFlash ? PALETTE.parchment : PALETTE.sunGold;
        ctx.beginPath();
        ctx.moveTo(-halfW, ey);
        ctx.quadraticCurveTo(-halfW * 0.35, ey - peakH * 0.3, 0, ey - peakH);
        ctx.quadraticCurveTo(halfW * 0.35, ey - peakH * 0.3, halfW, ey);
        ctx.lineTo(halfW * 0.78, ey + 9);
        ctx.lineTo(-halfW * 0.78, ey + 9);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      };
      drawEave(-114, 86, 24);
      drawEave(-150, 62, 26);

      // Stone imperial archway
      ctx.fillStyle = PALETTE.ink;
      ctx.beginPath();
      ctx.moveTo(20, 0);
      ctx.lineTo(20, -34);
      ctx.arc(44, -34, 24, Math.PI, 0, false);
      ctx.lineTo(68, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Glowing hanging palace lanterns
      for (const lx of [-58, 58]) {
        ctx.fillStyle = PALETTE.amberForge;
        ctx.beginPath();
        ctx.ellipse(lx, -96, 7, 10, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawBaseTurret(
    ctx: CanvasRenderingContext2D,
    base: BaseState,
    drawX: number,
    facing: 1 | -1
  ): void {
    const recoil = base.turretCooldown > 0.9 ? -facing * 4.5 : 0;
    const turretX = drawX + facing * 10 + recoil;
    const turretY = GROUND_Y - 166;
    const atlasKey = this.findFirstAtlasKey([
      `turret_${base.faction}`,
      `env_turret_${base.faction}`,
    ]);

    if (atlasKey) {
      this.atlasManager.drawFrame(ctx, atlasKey, turretX, turretY + 18, {
        flipX: base.team === 1,
        drawWidth: 64,
        drawHeight: 72,
      });
      return;
    }

    // Crisp hand-inked watchtower ballista/cannon turret
    const theme = FACTION_THEMES[base.faction];

    ctx.save();
    ctx.translate(turretX, turretY);
    ctx.scale(facing, 1);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';

    // Turret pedestal
    ctx.fillStyle = PALETTE.barkDark;
    ctx.fillRect(-16, -6, 32, 18);
    ctx.strokeRect(-16, -6, 32, 18);

    // Barrel / Crossbow arm
    ctx.fillStyle = theme.primary;
    ctx.fillRect(-14, -22, 46, 14);
    ctx.strokeRect(-14, -22, 46, 14);

    // Gold muzzle band
    ctx.fillStyle = PALETTE.sunGold;
    ctx.fillRect(24, -24, 9, 18);
    ctx.strokeRect(24, -24, 9, 18);

    // Shielded gunner helm peeking above turret
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    ctx.arc(-4, -27, 9, Math.PI, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private drawUnit(
    ctx: CanvasRenderingContext2D,
    unit: UnitEntity,
    debug: DebugOptions,
    splits: readonly SplitSegmentState[]
  ): void {
    const def = getUnitDef(unit.defId);
    const branchGroundY = GROUND_Y + getBranchOffsetY(unit.x, unit.branch, splits);
    const footY = resolveUnitFootY(unit, splits);
    const anim = computeAnimFrame(unit.defId, unit.state, unit.stateTime);

    // Procedural squash-and-stretch + knockback tilt around locked (0.5, 1.0) ground anchor!
    let scaleX = 1;
    let scaleY = 1;
    let rotation = 0;
    let bobY = 0;
    let alpha = 1;

    if (unit.state === 'idle') {
      const breath = Math.sin(this.elapsed * 3.4 + unit.uid * 0.7) * 0.028;
      scaleY = 1 + breath;
      scaleX = 1 - breath * 0.7;
    } else if (unit.state === 'walk') {
      const stride = Math.abs(Math.sin(unit.stateTime * 11.5));
      scaleY = 1 + stride * 0.06;
      scaleX = 1 - stride * 0.04;
      bobY = -stride * 3.5;
    } else if (unit.state === 'attack') {
      const t = anim.normalizedT;
      if (t < 0.44) {
        // Anticipation windup stretch
        const w = t / 0.44;
        scaleX = 1 - 0.08 * w;
        scaleY = 1 + 0.1 * w;
        rotation = -unit.facing * 0.09 * w;
      } else if (t < 0.72) {
        // Strike frame impact squash + forward lunge
        const s = 1 - (t - 0.44) / 0.28;
        scaleX = 1 + 0.15 * s;
        scaleY = 1 - 0.12 * s;
        rotation = unit.facing * 0.13 * s;
      } else {
        // Smooth follow-through settle
        const r = (t - 0.72) / 0.28;
        scaleX = 1 + 0.04 * (1 - r);
        scaleY = 1 - 0.03 * (1 - r);
      }
    } else if (unit.state === 'knockback') {
      // Airborne knockback elongation & directional tilt
      scaleX = 0.87;
      scaleY = 1.15;
      rotation = -unit.facing * 0.34;
    } else if (unit.state === 'hit') {
      scaleX = 1.12;
      scaleY = 0.89;
      rotation = -unit.facing * 0.12;
    } else if (unit.state === 'die') {
      const d = clamp(unit.deathTimer / UNIT_DEATH_FADE_SEC, 0, 1);
      alpha = 1 - d;
      rotation = -unit.facing * Math.min(1.45, d * 2.1);
      scaleY = 1 - d * 0.15;
    }

    if (unit.isClone) {
      alpha *= 0.68;
    }
    if (alpha <= 0.02) return;

    const whiteFlash = unit.hitFlashTimer > 0;
    const drawY = footY + bobY;

    // 1. Passive aura ground ring (Valkyrie War Horn, Lotus Sage Heal, Shieldbearer Wall)
    if (unit.alive && def.passive) {
      this.drawUnitPassiveAura(ctx, unit, def, footY);
    }

    // 2. Status under-glow (Rage amber ring, Frost ice base)
    if (unit.alive && unit.status.rageTimer > 0) {
      const pulse = 0.7 + 0.3 * Math.sin(this.elapsed * 12 + unit.uid);
      ctx.save();
      ctx.strokeStyle = withAlpha(PALETTE.amberForge, 0.85 * pulse);
      ctx.fillStyle = withAlpha(PALETTE.crimsonBanner, 0.22 * pulse);
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.ellipse(unit.x, branchGroundY + 2, def.radius * 1.35, def.radius * 0.36, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    if (unit.alive && (unit.status.slowTimer > 0 || unit.status.brittleTimer > 0)) {
      ctx.save();
      ctx.fillStyle = withAlpha(PALETTE.frostIce, 0.48);
      ctx.strokeStyle = PALETTE.vikingCobalt;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(unit.x, branchGroundY + 2, def.radius * 1.25, def.radius * 0.34, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 3. Draw Sprite from Atlas (locked bottom-center 0.5, 1.0) or crisp Vector Fallback
    const hasAtlasFrame = Boolean(this.atlasManager.getFrame(anim.frameKey));
    if (hasAtlasFrame) {
      this.atlasManager.drawFrame(ctx, anim.frameKey, unit.x, drawY, {
        scaleX,
        scaleY,
        flipX: unit.facing === -1,
        rotation,
        alpha,
        whiteFlash,
        drawWidth: def.spriteWidth,
        drawHeight: def.spriteHeight,
      });
    } else {
      this.drawVectorUnit(
        ctx,
        unit,
        def,
        unit.x,
        drawY,
        scaleX,
        scaleY,
        rotation,
        alpha,
        whiteFlash,
        anim.frameIndex
      );
    }

    // 4. Status visual overlays on top of unit (Rage sparks, Frost tint, Poison bubbles, Clone shimmer, Stun stars)
    if (unit.alive) {
      this.drawUnitStatusOverlays(ctx, unit, def, drawY);
    }

    // 5. Carried gold sack indicator for workers returning to base
    if (unit.alive && unit.worker && unit.worker.carriedGold > 0) {
      const sackX = unit.x + unit.facing * 14;
      const sackY = drawY - def.spriteHeight * 0.45;
      ctx.save();
      ctx.fillStyle = PALETTE.sunGold;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(sackX, sackY, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.parchment;
      ctx.beginPath();
      ctx.arc(sackX - 2.5, sackY - 2.5, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 6. Subtle team chevron under feet (ensures clarity even in mirror matches)
    if (unit.alive) {
      ctx.save();
      ctx.fillStyle = unit.team === 0 ? PALETTE.vikingCobalt : PALETTE.crimsonBanner;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(unit.x - 6, GROUND_Y + 9);
      ctx.lineTo(unit.x + 6, GROUND_Y + 9);
      ctx.lineTo(unit.x, GROUND_Y + 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 7. Crisp miniature team-colored HP bar above damaged units
    if (unit.alive && unit.hp < unit.maxHp) {
      const ratio = clamp(unit.hp / Math.max(1, unit.maxHp), 0, 1);
      const barW = clamp(def.radius * 2.1, 34, 62);
      const barH = 6;
      const bx = unit.x - barW * 0.5;
      const by = drawY - def.spriteHeight - 10;

      ctx.save();
      ctx.fillStyle = PALETTE.ink;
      ctx.fillRect(bx - 1.5, by - 1.5, barW + 3, barH + 3);
      ctx.fillStyle = PALETTE.slateNight;
      ctx.fillRect(bx, by, barW, barH);
      ctx.fillStyle = unit.team === 0 ? PALETTE.jadeBright : PALETTE.crimsonBanner;
      ctx.fillRect(bx, by, barW * ratio, barH);
      ctx.fillStyle = withAlpha(PALETTE.parchment, 0.3);
      ctx.fillRect(bx, by, barW * ratio, 2);
      ctx.restore();
    }

    // 8. Per-unit debug atlas bounds label if enabled
    if (debug.showAtlasBounds) {
      this.drawUnitAtlasDebug(ctx, unit, def, footY, anim.frameKey, anim.frameIndex);
    }
  }

  private drawUnitPassiveAura(
    ctx: CanvasRenderingContext2D,
    unit: UnitEntity,
    def: UnitDefinition,
    footY: number
  ): void {
    let auraCol: PaletteHex | null = null;
    let auraR = def.radius * 1.4;
    if (def.passive === 'war_horn') {
      auraCol = PALETTE.sunGold;
      auraR = 34;
    } else if (def.passive === 'lotus_heal') {
      auraCol = PALETTE.jadeBright;
      auraR = 34;
    } else if (def.passive === 'shield_wall') {
      auraCol = PALETTE.vikingCobalt;
      auraR = 32;
    }
    if (!auraCol) return;

    const pulse = 0.55 + 0.45 * Math.sin(this.elapsed * 4 + unit.uid);
    ctx.save();
    ctx.strokeStyle = withAlpha(auraCol, 0.52 * pulse);
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(unit.x, footY + 2, auraR, auraR * 0.28, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawUnitStatusOverlays(
    ctx: CanvasRenderingContext2D,
    unit: UnitEntity,
    def: UnitDefinition,
    drawY: number
  ): void {
    const centerY = drawY - def.spriteHeight * 0.52;

    // Rage fiery amber shoulder aura
    if (unit.status.rageTimer > 0) {
      const pulse = 0.65 + 0.35 * Math.sin(this.elapsed * 14 + unit.uid);
      ctx.save();
      ctx.strokeStyle = withAlpha(PALETTE.amberForge, 0.85 * pulse);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.ellipse(
        unit.x,
        centerY,
        def.radius * 1.15,
        def.spriteHeight * 0.46,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.restore();
    }

    // Frost / Brittle ice crystal tint
    if (unit.status.slowTimer > 0 || unit.status.brittleTimer > 0) {
      ctx.save();
      ctx.fillStyle = withAlpha(PALETTE.frostIce, 0.32);
      ctx.strokeStyle = withAlpha(PALETTE.frostIce, 0.85);
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(unit.x, centerY, def.radius * 0.95, def.spriteHeight * 0.4, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // Poison rising jade bubbles
    if (unit.status.poisonTimer > 0) {
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const phase = (this.elapsed * 1.6 + i * 0.33 + unit.uid * 0.13) % 1;
        const bx = unit.x + Math.sin(phase * 6.2 + i * 2) * (def.radius * 0.65);
        const by = drawY - 14 - phase * (def.spriteHeight * 0.78);
        const br = 3.2 + (1 - phase) * 2.5;
        ctx.fillStyle = withAlpha(i % 2 === 0 ? PALETTE.jadeBright : PALETTE.arcanePlum, 0.9 * (1 - phase * 0.5));
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
    }

    // Clone translucent arcane shimmer outline
    if (unit.isClone) {
      const shimmer = 0.5 + 0.5 * Math.sin(this.elapsed * 9 + unit.uid);
      ctx.save();
      ctx.strokeStyle = withAlpha(PALETTE.frostIce, 0.65 * shimmer);
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      ctx.ellipse(unit.x, centerY, def.radius * 1.05, def.spriteHeight * 0.45, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.restore();
    }

    // Stun orbiting stars above head
    if (unit.status.stunTimer > 0) {
      const sy = drawY - def.spriteHeight - 4;
      ctx.save();
      for (let i = 0; i < 3; i++) {
        const ang = this.elapsed * 6.5 + (i / 3) * Math.PI * 2;
        const sx = unit.x + Math.cos(ang) * 16;
        const oy = sy + Math.sin(ang) * 5;
        this.drawSparkleStar(ctx, sx, oy, 5, PALETTE.sunGold);
      }
      ctx.restore();
    }
  }

  private drawVectorUnit(
    ctx: CanvasRenderingContext2D,
    unit: UnitEntity,
    def: UnitDefinition,
    x: number,
    footY: number,
    scaleX: number,
    scaleY: number,
    rotation: number,
    alpha: number,
    whiteFlash: boolean,
    frameIndex: number
  ): void {
    const theme = FACTION_THEMES[def.faction];
    const h = def.spriteHeight;
    const w = def.spriteWidth;
    const bodyFill: PaletteHex = whiteFlash
      ? PALETTE.parchment
      : unit.defId === 'aztec_skeleton'
        ? PALETTE.parchment
        : theme.primary;
    const accentFill: PaletteHex = whiteFlash ? PALETTE.parchment : theme.accent;
    const skinFill: PaletteHex = whiteFlash
      ? PALETTE.parchment
      : unit.defId === 'aztec_skeleton'
        ? PALETTE.parchment
        : PALETTE.skinWarm;

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.translate(x, footY);
    ctx.rotate(rotation);
    ctx.scale(unit.facing * scaleX, scaleY);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.6;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    if (def.role === 'siege') {
      // Wheeled siege engine (Catapult, Sun Totem Ram, Dragon Cannon)
      ctx.fillStyle = whiteFlash ? PALETTE.parchment : PALETTE.earthUmber;
      ctx.fillRect(-w * 0.36, -h * 0.42, w * 0.72, h * 0.24);
      ctx.strokeRect(-w * 0.36, -h * 0.42, w * 0.72, h * 0.24);

      // Wheels
      for (const wx of [-w * 0.22, w * 0.22]) {
        ctx.fillStyle = whiteFlash ? PALETTE.parchment : PALETTE.barkDark;
        ctx.beginPath();
        ctx.arc(wx, -16, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = accentFill;
        ctx.beginPath();
        ctx.arc(wx, -16, 5, 0, Math.PI * 2);
        ctx.fill();
      }

      // Upper siege mechanism
      ctx.fillStyle = bodyFill;
      if (def.id === 'chinese_cannon') {
        ctx.fillRect(-w * 0.16, -h * 0.66, w * 0.56, h * 0.22);
        ctx.strokeRect(-w * 0.16, -h * 0.66, w * 0.56, h * 0.22);
      } else if (def.id === 'viking_catapult') {
        const armAngle = unit.state === 'attack' && frameIndex >= 2 ? 0.35 : -0.65;
        ctx.save();
        ctx.translate(-8, -h * 0.4);
        ctx.rotate(armAngle);
        ctx.fillRect(-8, -h * 0.44, 12, h * 0.44);
        ctx.strokeRect(-8, -h * 0.44, 12, h * 0.44);
        ctx.fillStyle = accentFill;
        ctx.beginPath();
        ctx.arc(-2, -h * 0.44, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.restore();
      } else {
        // Aztec Sun Totem Ram
        ctx.fillRect(-w * 0.3, -h * 0.78, w * 0.62, h * 0.38);
        ctx.strokeRect(-w * 0.3, -h * 0.78, w * 0.62, h * 0.38);
        ctx.fillStyle = accentFill;
        ctx.beginPath();
        ctx.arc(w * 0.22, -h * 0.58, 12, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    // Humanoid / Titan fighter silhouette anchored cleanly at (0, 0)
    const stride = unit.state === 'walk' ? Math.sin(unit.stateTime * 11.5) * 8 : 0;
    const bodyW = clamp(def.radius * 1.15, 22, 42);
    const bodyH = h * 0.42;
    const legH = h * 0.24;
    const headR = clamp(def.radius * 0.58, 11, 20);

    // Legs
    ctx.fillStyle = whiteFlash ? PALETTE.parchment : PALETTE.barkDark;
    ctx.fillRect(-8 - stride * 0.5, -legH, 7, legH);
    ctx.strokeRect(-8 - stride * 0.5, -legH, 7, legH);
    ctx.fillRect(2 + stride * 0.5, -legH, 7, legH);
    ctx.strokeRect(2 + stride * 0.5, -legH, 7, legH);

    // Torso tunic / armor
    ctx.fillStyle = bodyFill;
    ctx.beginPath();
    ctx.roundRect(-bodyW * 0.5, -legH - bodyH + 4, bodyW, bodyH, 7);
    ctx.fill();
    ctx.stroke();

    // Trim belt
    ctx.fillStyle = accentFill;
    ctx.fillRect(-bodyW * 0.48, -legH - 8, bodyW * 0.96, 7);

    // Head
    const headY = -legH - bodyH - headR * 0.62;
    ctx.fillStyle = skinFill;
    ctx.beginPath();
    ctx.arc(0, headY, headR, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Faction headgear silhouette
    ctx.fillStyle = def.faction === 'vikings' ? PALETTE.mistBlue : accentFill;
    if (def.faction === 'vikings') {
      // Horned helmet
      ctx.beginPath();
      ctx.arc(0, headY - 2, headR + 1, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.parchment;
      ctx.beginPath();
      ctx.moveTo(-headR, headY - 4);
      ctx.lineTo(-headR - 8, headY - headR - 5);
      ctx.lineTo(-headR + 3, headY - headR * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(headR, headY - 4);
      ctx.lineTo(headR + 8, headY - headR - 5);
      ctx.lineTo(headR - 3, headY - headR * 0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (def.faction === 'aztecs') {
      // Feathered crest
      ctx.fillStyle = PALETTE.jadeBright;
      ctx.beginPath();
      ctx.moveTo(-headR * 0.8, headY - 4);
      ctx.lineTo(-headR * 1.1, headY - headR - 10);
      ctx.lineTo(0, headY - headR - 13);
      ctx.lineTo(headR * 0.9, headY - headR - 7);
      ctx.lineTo(headR * 0.7, headY - 4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Bamboo conical hat / headband
      ctx.fillStyle = PALETTE.sunGold;
      ctx.beginPath();
      ctx.moveTo(-headR * 1.45, headY - 3);
      ctx.lineTo(0, headY - headR - 9);
      ctx.lineTo(headR * 1.45, headY - 3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Eye dot facing forward
    ctx.fillStyle = PALETTE.ink;
    ctx.beginPath();
    ctx.arc(headR * 0.36, headY + 1, 2.2, 0, Math.PI * 2);
    ctx.fill();

    // Weapon / Shield arm swing
    const swing =
      unit.state === 'attack'
        ? frameIndex === 2
          ? 0.9
          : frameIndex < 2
            ? -0.75
            : 0.25
        : Math.sin(unit.stateTime * 6) * 0.12;
    ctx.save();
    ctx.translate(bodyW * 0.35, -legH - bodyH * 0.6);
    ctx.rotate(swing);
    ctx.fillStyle = whiteFlash ? PALETTE.parchment : PALETTE.earthUmber;
    ctx.fillRect(-3, -24, 6, 30);
    ctx.strokeRect(-3, -24, 6, 30);
    ctx.fillStyle = def.role === 'tank' ? theme.secondary : PALETTE.parchment;
    ctx.beginPath();
    ctx.arc(4, -22, def.role === 'tank' ? 12 : 8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private drawRollingBoulder(
    ctx: CanvasRenderingContext2D,
    boulder: RollingBoulderEntity,
    groundY: number = GROUND_Y
  ): void {
    const r = boulder.radius;
    const cy = groundY - r * 0.88;
    const dir = Math.sign(boulder.vx) || 1;

    ctx.save();

    // Speed motion streaks trailing behind boulder
    ctx.strokeStyle = withAlpha(
      boulder.spellId === 'chi_dragon'
        ? PALETTE.amberForge
        : boulder.spellId === 'vik_boulder'
          ? PALETTE.frostIce
          : PALETTE.parchment,
      0.72
    );
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      const sy = cy - r * 0.5 + i * r * 0.45;
      ctx.beginPath();
      ctx.moveTo(boulder.x - dir * (r + 8), sy);
      ctx.lineTo(boulder.x - dir * (r + 42 + i * 14), sy);
      ctx.stroke();
    }

    // Draw crisp atlas boulder sprite when available (centered pivot 0.5, 0.5)
    const boulderKey =
      boulder.spellId === 'chi_dragon'
        ? 'vfx_boulder_chi'
        : boulder.spellId === 'vik_boulder'
          ? 'vfx_boulder_vik'
          : 'vfx_boulder_azt';

    if (this.atlasManager.getFrame(boulderKey)) {
      ctx.restore();
      const diam = r * 2.05;
      this.atlasManager.drawFrame(ctx, boulderKey, boulder.x, cy, {
        rotation: boulder.rotation,
        flipX: dir < 0,
        drawWidth: diam,
        drawHeight: diam,
      });
      return;
    }

    ctx.translate(boulder.x, cy);
    ctx.rotate(boulder.rotation);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 3.5;

    if (boulder.spellId === 'chi_dragon') {
      // Blazing Celestial Fire-Dragon Sphere
      ctx.fillStyle = PALETTE.crimsonBanner;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.amberForge;
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r * 0.65, Math.sin(ang) * r * 0.65);
        ctx.lineTo(Math.cos(ang + 0.25) * r * 1.12, Math.sin(ang + 0.25) * r * 1.12);
        ctx.lineTo(Math.cos(ang + 0.5) * r * 0.65, Math.sin(ang + 0.5) * r * 0.65);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.fillStyle = PALETTE.sunGold;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.44, 0, Math.PI * 2);
      ctx.fill();
    } else if (boulder.spellId === 'vik_boulder') {
      // Faceted Glacial Boulder
      ctx.fillStyle = PALETTE.mistBlue;
      this.drawOctagonPath(ctx, r);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = PALETTE.frostIce;
      this.drawOctagonPath(ctx, r * 0.62);
      ctx.fill();
      ctx.stroke();
    } else {
      // Carved Aztec Sunstone Monolith
      ctx.fillStyle = PALETTE.earthUmber;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      ctx.strokeStyle = PALETTE.sunGold;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
      ctx.stroke();
      for (let i = 0; i < 8; i++) {
        const ang = (i / 8) * Math.PI * 2;
        ctx.beginPath();
        ctx.moveTo(Math.cos(ang) * r * 0.35, Math.sin(ang) * r * 0.35);
        ctx.lineTo(Math.cos(ang) * r * 0.9, Math.sin(ang) * r * 0.9);
        ctx.stroke();
      }
    }

    ctx.restore();
  }

  private drawOctagonPath(ctx: CanvasRenderingContext2D, r: number): void {
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const ang = (i / 8) * Math.PI * 2;
      const rad = i % 2 === 0 ? r : r * 0.88;
      const px = Math.cos(ang) * rad;
      const py = Math.sin(ang) * rad;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
  }

  private drawProjectile(ctx: CanvasRenderingContext2D, proj: ProjectileEntity): void {
    const id = proj.projectileId;
    let trailColor: PaletteHex = PALETTE.parchment;
    let coreColor: PaletteHex = PALETTE.sunGold;
    let trailLen = 30;

    if (id === 'poison_dart') {
      trailColor = PALETTE.jadeBright;
      coreColor = PALETTE.jadeBright;
      trailLen = 28;
    } else if (id === 'firework_rocket') {
      trailColor = PALETTE.amberForge;
      coreColor = PALETTE.crimsonBanner;
      trailLen = 40;
    } else if (id === 'dragon_shell') {
      trailColor = PALETTE.amberForge;
      coreColor = PALETTE.slateNight;
      trailLen = 44;
    } else if (id === 'catapult_boulder') {
      trailColor = PALETTE.amberForge;
      coreColor = PALETTE.earthUmber;
      trailLen = 36;
    } else if (id === 'spirit_orb') {
      trailColor = PALETTE.arcanePlum;
      coreColor = PALETTE.arcanePlum;
      trailLen = 32;
    } else if (id === 'lotus_orb') {
      trailColor = PALETTE.jadeBright;
      coreColor = PALETTE.parchment;
      trailLen = 30;
    } else if (id === 'throwing_axe') {
      trailColor = PALETTE.frostIce;
      coreColor = PALETTE.parchment;
      trailLen = 24;
    }

    // 1. Directional tapered trail
    const speed = Math.hypot(proj.vx, proj.vy) || 1;
    const tx = proj.x - (proj.vx / speed) * trailLen;
    const ty = proj.y - (proj.vy / speed) * trailLen;

    ctx.save();
    const trailGrad = ctx.createLinearGradient(tx, ty, proj.x, proj.y);
    trailGrad.addColorStop(0, withAlpha(trailColor, 0));
    trailGrad.addColorStop(1, withAlpha(trailColor, 0.78));
    ctx.strokeStyle = trailGrad;
    ctx.lineWidth = id === 'catapult_boulder' || id === 'dragon_shell' ? 8 : 4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(proj.x, proj.y);
    ctx.stroke();
    ctx.restore();

    // 2. Atlas projectile frame if available, else crisp hand-inked projectile
    const axeFrame = Math.floor(proj.age * 16) % 2 === 0 ? '00' : '01';
    const atlasKey = this.findFirstAtlasKey(
      id === 'throwing_axe'
        ? [`proj_throwing_axe_${axeFrame}`, 'proj_throwing_axe_00', id]
        : [id, `proj_${id}`, `projectile_${id}`]
    );
    if (atlasKey) {
      const entry = this.atlasManager.getFrame(atlasKey);
      const scaleFactor = 0.72;
      const drawWidth = entry ? entry.frame.sourceW * scaleFactor : 30;
      const drawHeight = entry ? entry.frame.sourceH * scaleFactor : 22;
      this.atlasManager.drawFrame(ctx, atlasKey, proj.x, proj.y, {
        rotation: proj.rotation,
        drawWidth,
        drawHeight,
      });
      return;
    }

    ctx.save();
    ctx.translate(proj.x, proj.y);
    ctx.rotate(proj.rotation);
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.2;

    if (id === 'catapult_boulder') {
      ctx.fillStyle = coreColor;
      this.drawOctagonPath(ctx, 13);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.amberForge;
      ctx.beginPath();
      ctx.arc(-4, -3, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'throwing_axe') {
      ctx.fillStyle = PALETTE.earthUmber;
      ctx.fillRect(-10, -2, 20, 4);
      ctx.strokeRect(-10, -2, 20, 4);
      ctx.fillStyle = PALETTE.frostIce;
      ctx.beginPath();
      ctx.arc(6, -6, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (id === 'spirit_orb' || id === 'lotus_orb') {
      ctx.fillStyle = coreColor;
      ctx.beginPath();
      ctx.arc(0, 0, 8, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.parchment;
      ctx.beginPath();
      ctx.arc(-2, -2, 3, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'dragon_shell') {
      ctx.fillStyle = PALETTE.slateNight;
      ctx.beginPath();
      ctx.arc(0, 0, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.amberForge;
      ctx.beginPath();
      ctx.arc(-6, 0, 5, 0, Math.PI * 2);
      ctx.fill();
    } else if (id === 'firework_rocket') {
      ctx.fillStyle = PALETTE.crimsonBanner;
      ctx.fillRect(-11, -4, 18, 8);
      ctx.strokeRect(-11, -4, 18, 8);
      ctx.fillStyle = PALETTE.sunGold;
      ctx.beginPath();
      ctx.moveTo(7, -5);
      ctx.lineTo(15, 0);
      ctx.lineTo(7, 5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else {
      // Arrow / Poison Dart / Turret Bolt
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(-12, 0);
      ctx.lineTo(11, 0);
      ctx.stroke();
      ctx.strokeStyle = coreColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-11, 0);
      ctx.lineTo(10, 0);
      ctx.stroke();
    }

    ctx.restore();
  }

  private drawSpellReticle(ctx: CanvasRenderingContext2D, reticle: SpellReticleState): void {
    const color = getSpellAccentColor(reticle.spellId);
    const rx = Math.max(46, reticle.radius);
    const ry = Math.max(14, rx * 0.2);
    const pulse = 0.8 + 0.2 * Math.sin(this.elapsed * 8);

    ctx.save();

    // Animated sky beam preview descending onto target lane X
    const beamGrad = ctx.createLinearGradient(reticle.worldX, -40, reticle.worldX, GROUND_Y);
    beamGrad.addColorStop(0, withAlpha(color, 0));
    beamGrad.addColorStop(0.55, withAlpha(color, 0.16 * pulse));
    beamGrad.addColorStop(1, withAlpha(color, 0.34 * pulse));
    ctx.fillStyle = beamGrad;
    ctx.fillRect(reticle.worldX - rx * 0.55, -40, rx * 1.1, GROUND_Y + 42);

    // Subtle ground fill inside targeting ellipse
    ctx.fillStyle = withAlpha(color, 0.22 * pulse);
    ctx.beginPath();
    ctx.ellipse(reticle.worldX, GROUND_Y + 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Crisp hand-inked outer ground ring
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.ellipse(reticle.worldX, GROUND_Y + 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.setLineDash([14, 9]);
    ctx.lineDashOffset = -this.elapsed * 52;
    ctx.beginPath();
    ctx.ellipse(reticle.worldX, GROUND_Y + 2, rx, ry, 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Inner animated ring + center beacon diamond
    ctx.strokeStyle = withAlpha(PALETTE.parchment, 0.85);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.ellipse(reticle.worldX, GROUND_Y + 2, rx * 0.45 * pulse, ry * 0.45 * pulse, 0, 0, Math.PI * 2);
    ctx.stroke();

    const pinY = GROUND_Y - 38 + Math.sin(this.elapsed * 6) * 6;
    ctx.fillStyle = color;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(reticle.worldX, pinY + 14);
    ctx.lineTo(reticle.worldX - 10, pinY);
    ctx.lineTo(reticle.worldX, pinY - 12);
    ctx.lineTo(reticle.worldX + 10, pinY);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
  }

  private drawUnitAtlasDebug(
    ctx: CanvasRenderingContext2D,
    unit: UnitEntity,
    def: UnitDefinition,
    footY: number,
    frameKey: string,
    frameIndex: number
  ): void {
    const halfW = def.spriteWidth * 0.5;
    const h = def.spriteHeight;

    ctx.save();
    // Sprite draw bounds anchored at (0.5, 1.0)
    ctx.strokeStyle = PALETTE.frostIce;
    ctx.lineWidth = 1.4;
    ctx.setLineDash([4, 3]);
    ctx.strokeRect(unit.x - halfW, footY - h, def.spriteWidth, h);
    ctx.setLineDash([]);

    // Locked bottom-center (0.5, 1.0) pivot marker
    ctx.fillStyle = PALETTE.sunGold;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(unit.x, footY, 4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Compact frame + atlas rect readout
    const entry = this.atlasManager.getFrame(frameKey);
    const label = entry
      ? `${frameKey} [${entry.frame.x},${entry.frame.y} ${entry.frame.w}x${entry.frame.h}]`
      : `${frameKey} [${frameIndex}] (vec)`;
    ctx.font = '700 10px monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = PALETTE.ink;
    ctx.fillText(label, unit.x + 1, footY - h - 15);
    ctx.fillStyle = PALETTE.frostIce;
    ctx.fillText(label, unit.x, footY - h - 16);
    ctx.restore();
  }

  private drawDebugOverlays(
    ctx: CanvasRenderingContext2D,
    state: SimState,
    debug: DebugOptions,
    visibleUnits: UnitEntity[]
  ): void {
    ctx.save();

    if (debug.showGroundPlane) {
      // Exact GROUND_Y reference line across lane
      ctx.strokeStyle = PALETTE.sunGold;
      ctx.lineWidth = 2;
      ctx.setLineDash([10, 6]);
      ctx.beginPath();
      ctx.moveTo(0, GROUND_Y);
      ctx.lineTo(state.laneWidth, GROUND_Y);
      ctx.stroke();
      ctx.setLineDash([]);

      // Landmark rulers
      const markers: readonly [number, string][] = [
        [LEFT_BASE_X, 'L-BASE'],
        [state.laneWidth * 0.5, 'CENTER'],
        [state.teams[1].base.x, 'R-BASE'],
      ];
      ctx.font = '700 11px monospace';
      ctx.textAlign = 'center';
      for (let i = 0; i < markers.length; i++) {
        const [mx, label] = markers[i];
        ctx.strokeStyle = PALETTE.amberForge;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(mx, GROUND_Y - 190);
        ctx.lineTo(mx, GROUND_Y + 34);
        ctx.stroke();
        ctx.fillStyle = PALETTE.sunGold;
        ctx.fillText(`${label} (${mx})`, mx, GROUND_Y + 46);
      }
    }

    if (debug.showHitboxes) {
      // Base hitboxes
      for (let t = 0; t < 2; t++) {
        const b = state.teams[t].base;
        ctx.strokeStyle = t === 0 ? PALETTE.jadeBright : PALETTE.crimsonBanner;
        ctx.lineWidth = 2;
        ctx.strokeRect(b.x - BASE_HIT_RADIUS, GROUND_Y - 175, BASE_HIT_RADIUS * 2, 175);
      }

      // Unit collision boxes & attack range bars
      for (let i = 0; i < visibleUnits.length; i++) {
        const u = visibleUnits[i];
        if (!u.alive) continue;
        const def = getUnitDef(u.defId);
        const footY = resolveUnitFootY(u, state.splits);

        ctx.strokeStyle = u.team === 0 ? PALETTE.jadeBright : PALETTE.crimsonBanner;
        ctx.lineWidth = 1.6;
        ctx.strokeRect(u.x - def.radius, footY - def.spriteHeight * 0.85, def.radius * 2, def.spriteHeight * 0.85);

        // Attack range tick
        const rangeEnd = u.x + u.facing * def.attackRange;
        ctx.strokeStyle = withAlpha(PALETTE.amberForge, 0.75);
        ctx.beginPath();
        ctx.moveTo(u.x, footY - 16);
        ctx.lineTo(rangeEnd, footY - 16);
        ctx.moveTo(rangeEnd, footY - 22);
        ctx.lineTo(rangeEnd, footY - 10);
        ctx.stroke();
      }

      // Projectile collision dots
      ctx.fillStyle = PALETTE.sunGold;
      for (let i = 0; i < state.projectiles.length; i++) {
        const p = state.projectiles[i];
        if (!p.alive) continue;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
