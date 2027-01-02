import type { AtlasManager } from '../atlas/SpriteAtlas';
import {
  GROUND_Y,
  LEFT_BASE_X,
} from '../core/constants';
import { BIOME_CONFIGS, PALETTE, type PaletteHex } from '../core/palette';
import type { BiomeId, SplitSegmentState } from '../core/types';
import { SPLIT_RAMP_WIDTH } from '../data/maps';
import type { Camera } from './Camera';

function withAlpha(hex: PaletteHex, alpha: number): string {
  const clean = hex.slice(1);
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  const a = Math.max(0, Math.min(1, alpha));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

function hash01(seed: number): number {
  const s = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

function isNearLandmark(worldX: number, laneWidth: number): boolean {
  const rightBaseX = laneWidth - LEFT_BASE_X;
  const landmarks = [LEFT_BASE_X, rightBaseX, LEFT_BASE_X + 335, laneWidth * 0.5, rightBaseX - 335];
  for (let i = 0; i < landmarks.length; i++) {
    if (Math.abs(worldX - landmarks[i]) < 120) return true;
  }
  return false;
}

export class ParallaxRenderer {
  public render(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camera: Camera,
    elapsed: number,
    laneWidth: number = camera.getLaneWidth(),
    splits: readonly SplitSegmentState[] = [],
    atlasManager?: AtlasManager
  ): void {
    const cfg = BIOME_CONFIGS[biome];
    const vw = camera.viewportW;
    const vh = camera.viewportH;
    const scale = camera.getScale();
    const shake = camera.getShakeOffset();
    const groundScreenY = camera.worldToScreen(camera.x, GROUND_Y).y + shake.y * scale;
    const camCenterOffset = camera.x - laneWidth * 0.5;
    const bgAtlas = atlasManager?.backgrounds;

    // ==================== LAYER 0 (0.08x): SKY, CELESTIAL DISC & CLOUDS ====================
    const skyKey = `bg_${biome}_sky`;
    if (bgAtlas && bgAtlas.hasFrame(skyKey)) {
      const drawH = Math.max(vh, groundScreenY + 12 * scale);
      const drawW = drawH * 2.0; // matches 640x320 aspect cleanly
      ctx.fillStyle = cfg.skyTop;
      ctx.fillRect(0, 0, vw, vh);
      bgAtlas.drawTiledHorizontal(ctx, skyKey, camCenterOffset * 0.08 * scale, 0, vw, drawW, drawH, false);
    } else {
      this.renderSkyAndClouds(ctx, biome, cfg.skyTop, cfg.skyBottom, vw, vh, groundScreenY, camCenterOffset, scale, elapsed);
    }

    // ==================== LAYER 1 (0.22x): DISTANT PEAKS / PYRAMIDS + ATMOSPHERIC HAZE ====================
    const farKey = `bg_${biome}_far`;
    if (bgAtlas && bgAtlas.hasFrame(farKey)) {
      const tileW = 640 * scale * 1.15;
      const tileH = 240 * scale * 1.15;
      bgAtlas.drawTiledHorizontal(ctx, farKey, camCenterOffset * 0.22 * scale, groundScreenY - 12 * scale, vw, tileW, tileH, true);
    } else {
      this.renderFarSilhouettes(ctx, biome, cfg.farMountain, cfg.skyBottom, vw, groundScreenY, camCenterOffset, scale);
    }

    // ==================== LAYER 2 (0.48x): MID-GROUND RIDGES, RUNESTONES, TOTEMS, PAGODAS ====================
    const midKey = `bg_${biome}_mid`;
    if (bgAtlas && bgAtlas.hasFrame(midKey)) {
      const tileW = 640 * scale * 1.08;
      const tileH = 220 * scale * 1.08;
      bgAtlas.drawTiledHorizontal(ctx, midKey, camCenterOffset * 0.48 * scale, groundScreenY - 8 * scale, vw, tileW, tileH, true);
    } else {
      this.renderMidGround(ctx, biome, cfg.midHills, cfg.skyBottom, vw, groundScreenY, camCenterOffset, scale, elapsed);
    }

    // ==================== LAYER 3 (1.0x WORLD SPACE): TURF VERGE, MILE-POSTS, STONE TRIM & BATTLE ROAD ====================
    const groundKey = `bg_${biome}_ground`;
    if (bgAtlas && bgAtlas.hasFrame(groundKey)) {
      const tileW = 640 * scale;
      const tileH = Math.max(180 * scale, vh - (groundScreenY - 26 * scale) + 12);
      const scroll = (camera.x - shake.x) * scale - vw * 0.5;
      bgAtlas.drawTiledHorizontal(ctx, groundKey, scroll, groundScreenY - 26 * scale, vw, tileW, Math.max(180 * scale, tileH), false);
      // Fill deep road below ground tile if viewport is very tall
      const bottomY = groundScreenY - 26 * scale + 180 * scale;
      if (bottomY < vh) {
        ctx.fillStyle = cfg.roadShadow;
        ctx.fillRect(0, bottomY, vw, vh - bottomY + 12);
      }
    } else {
      this.renderWorldGround(ctx, biome, camera, groundScreenY, scale, shake.x, laneWidth);
    }

    // ==================== LAYER 3b: ELEVATED UPPER SPLIT-PATH BRIDGES / RIDGES ====================
    if (splits.length > 0) {
      this.renderUpperSplitPaths(ctx, biome, camera, groundScreenY, scale, shake.x, splits, bgAtlas);
    }
  }

  private renderSkyAndClouds(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    skyTop: PaletteHex,
    skyBottom: PaletteHex,
    vw: number,
    vh: number,
    groundScreenY: number,
    camCenterOffset: number,
    scale: number,
    elapsed: number
  ): void {
    // Base cool desaturated atmospheric sky gradient
    const horizonY = Math.min(vh, groundScreenY + 24 * scale);
    const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(100, horizonY));
    skyGrad.addColorStop(0, skyTop);
    skyGrad.addColorStop(0.68, skyBottom);
    if (biome === 'fjord') {
      skyGrad.addColorStop(1, withAlpha(PALETTE.frostIce, 0.55));
    } else if (biome === 'jungle') {
      skyGrad.addColorStop(1, withAlpha(PALETTE.meadowSage, 0.48));
    } else {
      skyGrad.addColorStop(1, withAlpha(PALETTE.parchment, 0.32));
    }
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, vw, vh);

    // Subtle Nordic aurora ribbons for fjord biome
    if (biome === 'fjord') {
      ctx.save();
      const auroraShift = -camCenterOffset * 0.05 * scale;
      for (let band = 0; band < 2; band++) {
        ctx.beginPath();
        const baseY = (72 + band * 44) * scale;
        ctx.moveTo(0, baseY);
        for (let sx = 0; sx <= vw + 80; sx += 80) {
          const wave =
            Math.sin((sx - auroraShift) * 0.0045 + elapsed * 0.35 + band * 1.8) * 26 * scale +
            Math.cos((sx - auroraShift) * 0.009 - elapsed * 0.2) * 12 * scale;
          ctx.lineTo(sx, baseY + wave);
        }
        ctx.lineTo(vw, baseY + 65 * scale);
        ctx.lineTo(0, baseY + 65 * scale);
        ctx.closePath();
        const aGrad = ctx.createLinearGradient(0, baseY - 25 * scale, 0, baseY + 65 * scale);
        aGrad.addColorStop(0, withAlpha(PALETTE.jadeBright, 0));
        aGrad.addColorStop(0.45, withAlpha(band === 0 ? PALETTE.frostIce : PALETTE.jadeBright, 0.14));
        aGrad.addColorStop(1, withAlpha(PALETTE.fjordTeal, 0));
        ctx.fillStyle = aGrad;
        ctx.fill();
      }
      ctx.restore();
    }

    // Celestial disc (0.08x parallax)
    const celestialX = vw * (biome === 'dynasty' ? 0.72 : biome === 'jungle' ? 0.56 : 0.32) - camCenterOffset * 0.08 * scale;
    const celestialY = Math.max(66 * scale, groundScreenY - 405 * scale);
    const discR = 46 * scale;

    ctx.save();
    if (biome === 'fjord') {
      // Cold Nordic sun with atmospheric ice halo
      const halo = ctx.createRadialGradient(celestialX, celestialY, discR * 0.4, celestialX, celestialY, discR * 3.1);
      halo.addColorStop(0, withAlpha(PALETTE.frostIce, 0.42));
      halo.addColorStop(0.45, withAlpha(PALETTE.frostIce, 0.14));
      halo.addColorStop(1, withAlpha(PALETTE.frostIce, 0));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 3.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = PALETTE.parchment;
      ctx.strokeStyle = withAlpha(PALETTE.frostIce, 0.85);
      ctx.lineWidth = 3 * scale;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Thin sun-dog halo ring
      ctx.strokeStyle = withAlpha(PALETTE.frostIce, 0.28);
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 1.65, 0, Math.PI * 2);
      ctx.stroke();
    } else if (biome === 'jungle') {
      // Aztec Solar Eclipse: golden blazing corona around obsidian core
      const corona = ctx.createRadialGradient(celestialX, celestialY, discR * 0.85, celestialX, celestialY, discR * 3.2);
      corona.addColorStop(0, withAlpha(PALETTE.sunGold, 0.65));
      corona.addColorStop(0.35, withAlpha(PALETTE.amberForge, 0.26));
      corona.addColorStop(1, withAlpha(PALETTE.sunGold, 0));
      ctx.fillStyle = corona;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 3.2, 0, Math.PI * 2);
      ctx.fill();

      // Stylized Aztec sun-ray ticks
      ctx.strokeStyle = withAlpha(PALETTE.sunGold, 0.55);
      ctx.lineWidth = 2.4 * scale;
      const rayCount = 12;
      for (let r = 0; r < rayCount; r++) {
        const ang = (r / rayCount) * Math.PI * 2 + elapsed * 0.04;
        const inner = discR * 1.12;
        const outer = discR * (r % 2 === 0 ? 1.72 : 1.42);
        ctx.beginPath();
        ctx.moveTo(celestialX + Math.cos(ang) * inner, celestialY + Math.sin(ang) * inner);
        ctx.lineTo(celestialX + Math.cos(ang) * outer, celestialY + Math.sin(ang) * outer);
        ctx.stroke();
      }

      // Bright gold rim + dark eclipsed moon
      ctx.fillStyle = PALETTE.sunGold;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 1.07, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = PALETTE.slateNight;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = 2 * scale;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 0.94, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else {
      // Dynasty Crimson Harvest Moon
      const moonHalo = ctx.createRadialGradient(celestialX, celestialY, discR * 0.5, celestialX, celestialY, discR * 3.0);
      moonHalo.addColorStop(0, withAlpha(PALETTE.amberForge, 0.34));
      moonHalo.addColorStop(0.5, withAlpha(PALETTE.crimsonBanner, 0.14));
      moonHalo.addColorStop(1, withAlpha(PALETTE.crimsonBanner, 0));
      ctx.fillStyle = moonHalo;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 3.0, 0, Math.PI * 2);
      ctx.fill();

      const moonGrad = ctx.createLinearGradient(celestialX, celestialY - discR, celestialX, celestialY + discR);
      moonGrad.addColorStop(0, PALETTE.amberForge);
      moonGrad.addColorStop(1, PALETTE.crimsonBanner);
      ctx.fillStyle = moonGrad;
      ctx.strokeStyle = withAlpha(PALETTE.ink, 0.45);
      ctx.lineWidth = 2 * scale;
      ctx.beginPath();
      ctx.arc(celestialX, celestialY, discR * 1.12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Atmospheric mist band drifting subtly across moon face
      ctx.fillStyle = withAlpha(PALETTE.slateNight, 0.28);
      ctx.fillRect(celestialX - discR * 1.3, celestialY + discR * 0.18, discR * 2.6, discR * 0.22);
    }
    ctx.restore();

    // Slow drifting stylized cel-shaded clouds (0.08x parallax)
    const cloudSpan = vw + 520 * scale;
    const cloudScroll = camCenterOffset * 0.08 * scale - elapsed * 6.5 * scale;
    const cloudTopColor: PaletteHex =
      biome === 'fjord'
        ? PALETTE.parchment
        : biome === 'jungle'
          ? PALETTE.parchment
          : PALETTE.parchment;
    const cloudShadeColor: PaletteHex =
      biome === 'jungle' ? PALETTE.fjordTeal : PALETTE.mistBlue;

    ctx.save();
    for (let i = 0; i < 8; i++) {
      const rawX = i * 260 * scale - cloudScroll;
      const wrappedX = (((rawX % cloudSpan) + cloudSpan) % cloudSpan) - 240 * scale;
      const cy = groundScreenY - (345 + (hash01(i * 11 + 3) - 0.5) * 145) * scale;
      const cw = (115 + hash01(i * 7 + 1) * 95) * scale;
      const ch = (26 + hash01(i * 13 + 5) * 18) * scale;
      this.drawStylizedCloud(ctx, wrappedX, cy, cw, ch, cloudTopColor, cloudShadeColor, scale);
    }
    ctx.restore();
  }

  private drawStylizedCloud(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    topColor: PaletteHex,
    shadeColor: PaletteHex,
    scale: number
  ): void {
    ctx.beginPath();
    ctx.moveTo(x - w * 0.48, y + h * 0.35);
    ctx.quadraticCurveTo(x - w * 0.52, y - h * 0.15, x - w * 0.26, y - h * 0.22);
    ctx.quadraticCurveTo(x - w * 0.14, y - h * 0.85, x + w * 0.08, y - h * 0.55);
    ctx.quadraticCurveTo(x + w * 0.28, y - h * 0.72, x + w * 0.36, y - h * 0.15);
    ctx.quadraticCurveTo(x + w * 0.54, y - h * 0.05, x + w * 0.46, y + h * 0.35);
    ctx.closePath();

    ctx.fillStyle = withAlpha(topColor, 0.32);
    ctx.fill();

    // Flat cel-shaded cloud underside strip
    ctx.save();
    ctx.clip();
    ctx.fillStyle = withAlpha(shadeColor, 0.36);
    ctx.fillRect(x - w * 0.6, y + h * 0.06, w * 1.2, h * 0.45);
    ctx.restore();

    ctx.strokeStyle = withAlpha(PALETTE.ink, 0.22);
    ctx.lineWidth = Math.max(1, 1.4 * scale);
    ctx.stroke();
  }

  private renderFarSilhouettes(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    farColor: PaletteHex,
    skyBottom: PaletteHex,
    vw: number,
    groundScreenY: number,
    camCenterOffset: number,
    scale: number
  ): void {
    const scrollX = -camCenterOffset * 0.22 * scale;
    const baseY = groundScreenY - 12 * scale;

    ctx.save();
    if (biome === 'fjord') {
      // Jagged snow-capped Nordic mountain crags
      const step = 190 * scale;
      const startIdx = Math.floor((-scrollX - 280 * scale) / step);
      const endIdx = Math.ceil((vw - scrollX + 280 * scale) / step);

      for (let i = startIdx; i <= endIdx; i++) {
        const px = scrollX + i * step;
        const h = (165 + hash01(i * 19 + 2) * 145) * scale;
        const halfW = (130 + hash01(i * 23 + 7) * 75) * scale;
        const ridgeOffset = (hash01(i * 31 + 4) - 0.5) * 42 * scale;

        // Left sunlit slope
        ctx.beginPath();
        ctx.moveTo(px - halfW, baseY);
        ctx.lineTo(px, baseY - h);
        ctx.lineTo(px + ridgeOffset, baseY);
        ctx.closePath();
        ctx.fillStyle = farColor;
        ctx.fill();

        // Right shadowed facet
        ctx.beginPath();
        ctx.moveTo(px, baseY - h);
        ctx.lineTo(px + halfW, baseY);
        ctx.lineTo(px + ridgeOffset, baseY);
        ctx.closePath();
        ctx.fillStyle = PALETTE.slateNight;
        ctx.fill();

        // Crisp snow cap on sunlit peak
        const snowH = h * 0.34;
        ctx.beginPath();
        ctx.moveTo(px, baseY - h);
        ctx.lineTo(px - halfW * 0.33, baseY - h + snowH);
        ctx.lineTo(px - halfW * 0.12, baseY - h + snowH * 0.72);
        ctx.lineTo(px + ridgeOffset * 0.34, baseY - h + snowH * 0.92);
        ctx.closePath();
        ctx.fillStyle = withAlpha(PALETTE.frostIce, 0.78);
        ctx.fill();

        ctx.strokeStyle = withAlpha(PALETTE.ink, 0.36);
        ctx.lineWidth = Math.max(1, 1.8 * scale);
        ctx.beginPath();
        ctx.moveTo(px - halfW, baseY);
        ctx.lineTo(px, baseY - h);
        ctx.lineTo(px + halfW, baseY);
        ctx.stroke();
      }
    } else if (biome === 'jungle') {
      // Distant misty ridge + stepped Aztec pyramid silhouettes
      ctx.beginPath();
      ctx.moveTo(0, baseY);
      const segW = 140 * scale;
      for (let sx = -segW; sx <= vw + segW; sx += segW) {
        const worldSample = Math.round((sx - scrollX) / segW);
        const ridgeH = (115 + hash01(worldSample * 17 + 9) * 95) * scale;
        ctx.lineTo(sx, baseY - ridgeH);
      }
      ctx.lineTo(vw, baseY);
      ctx.closePath();
      ctx.fillStyle = farColor;
      ctx.fill();

      // Stepped Aztec temple pyramids rising above the jungle ridge
      const pyrStep = 420 * scale;
      const startIdx = Math.floor((-scrollX - 240 * scale) / pyrStep);
      const endIdx = Math.ceil((vw - scrollX + 240 * scale) / pyrStep);
      for (let i = startIdx; i <= endIdx; i++) {
        if (hash01(i * 13 + 5) < 0.25) continue;
        const cx = scrollX + i * pyrStep + 80 * scale;
        const tiers = 4 + (Math.abs(i) % 2);
        const totalH = (155 + hash01(i * 29 + 1) * 75) * scale;
        const baseW = (175 + hash01(i * 37 + 3) * 55) * scale;
        const tierH = totalH / tiers;

        for (let t = 0; t < tiers; t++) {
          const frac = t / tiers;
          const tw = baseW * (1 - frac * 0.68);
          const ty = baseY - (t + 1) * tierH;
          ctx.fillStyle = t % 2 === 0 ? PALETTE.slateNight : farColor;
          ctx.fillRect(cx - tw * 0.5, ty, tw, tierH + 1);
          ctx.strokeStyle = withAlpha(PALETTE.ink, 0.38);
          ctx.lineWidth = Math.max(1, 1.5 * scale);
          ctx.strokeRect(cx - tw * 0.5, ty, tw, tierH);
        }

        // Temple crown shrine & faint golden crest
        const topW = baseW * 0.24;
        const crownY = baseY - totalH - 22 * scale;
        ctx.fillStyle = PALETTE.slateNight;
        ctx.fillRect(cx - topW * 0.5, crownY, topW, 22 * scale);
        ctx.fillStyle = withAlpha(PALETTE.sunGold, 0.58);
        ctx.fillRect(cx - topW * 0.18, crownY + 6 * scale, topW * 0.36, 9 * scale);
      }
    } else {
      // Dynasty: Towering misty Chinese karst peaks with distant cliffside pagodas
      const step = 175 * scale;
      const startIdx = Math.floor((-scrollX - 240 * scale) / step);
      const endIdx = Math.ceil((vw - scrollX + 240 * scale) / step);

      for (let i = startIdx; i <= endIdx; i++) {
        const cx = scrollX + i * step;
        const h = (175 + hash01(i * 41 + 6) * 145) * scale;
        const w = (74 + hash01(i * 17 + 11) * 56) * scale;

        ctx.beginPath();
        ctx.moveTo(cx - w, baseY);
        ctx.bezierCurveTo(cx - w * 0.85, baseY - h * 0.55, cx - w * 0.42, baseY - h * 0.96, cx, baseY - h);
        ctx.bezierCurveTo(cx + w * 0.44, baseY - h * 0.96, cx + w * 0.88, baseY - h * 0.52, cx + w, baseY);
        ctx.closePath();

        const peakGrad = ctx.createLinearGradient(cx, baseY - h, cx, baseY);
        peakGrad.addColorStop(0, PALETTE.slateNight);
        peakGrad.addColorStop(0.65, farColor);
        peakGrad.addColorStop(1, withAlpha(skyBottom, 0.85));
        ctx.fillStyle = peakGrad;
        ctx.fill();

        ctx.strokeStyle = withAlpha(PALETTE.ink, 0.32);
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.stroke();

        // Tiny distant silhouette monastery eaves on tall peaks
        if (Math.abs(i) % 3 === 1) {
          const py = baseY - h - 4 * scale;
          ctx.fillStyle = PALETTE.slateNight;
          ctx.fillRect(cx - 10 * scale, py - 10 * scale, 20 * scale, 14 * scale);
          ctx.beginPath();
          ctx.moveTo(cx - 18 * scale, py - 9 * scale);
          ctx.quadraticCurveTo(cx, py - 18 * scale, cx + 18 * scale, py - 9 * scale);
          ctx.lineTo(cx + 12 * scale, py - 5 * scale);
          ctx.lineTo(cx - 12 * scale, py - 5 * scale);
          ctx.closePath();
          ctx.fill();
        }
      }
    }

    // Cool atmospheric depth haze veil separating Layer 1 from Layer 2
    const hazeGrad = ctx.createLinearGradient(0, baseY - 240 * scale, 0, baseY + 12 * scale);
    hazeGrad.addColorStop(0, withAlpha(skyBottom, 0.04));
    hazeGrad.addColorStop(0.65, withAlpha(skyBottom, 0.28));
    hazeGrad.addColorStop(1, withAlpha(skyBottom, 0.44));
    ctx.fillStyle = hazeGrad;
    ctx.fillRect(0, baseY - 240 * scale, vw, 255 * scale);
    ctx.restore();
  }

  private renderMidGround(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    midHills: PaletteHex,
    skyBottom: PaletteHex,
    vw: number,
    groundScreenY: number,
    camCenterOffset: number,
    scale: number,
    elapsed: number
  ): void {
    const scrollX = -camCenterOffset * 0.48 * scale;
    const baseY = groundScreenY - 4 * scale;

    ctx.save();
    // Rolling mid-ground silhouette hills
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    const hillSeg = 95 * scale;
    for (let sx = -hillSeg; sx <= vw + hillSeg; sx += hillSeg) {
      const worldPhase = (sx - scrollX) / (150 * scale);
      const h =
        (68 + Math.sin(worldPhase * 0.9) * 26 + Math.cos(worldPhase * 1.7 + 1.1) * 16) * scale;
      ctx.lineTo(sx, baseY - h);
    }
    ctx.lineTo(vw, baseY);
    ctx.closePath();
    ctx.fillStyle = midHills;
    ctx.fill();
    ctx.strokeStyle = withAlpha(PALETTE.ink, 0.52);
    ctx.lineWidth = Math.max(1.2, 2 * scale);
    ctx.stroke();

    if (biome === 'fjord') {
      // Stylized Nordic pine ridges & glowing carved runestones
      const treeStep = 58 * scale;
      const startIdx = Math.floor((-scrollX - 100 * scale) / treeStep);
      const endIdx = Math.ceil((vw - scrollX + 100 * scale) / treeStep);

      for (let i = startIdx; i <= endIdx; i++) {
        const tx = scrollX + i * treeStep + (hash01(i * 17) - 0.5) * 18 * scale;
        const hillPhase = (tx - scrollX) / (150 * scale);
        const hillY =
          baseY - (60 + Math.sin(hillPhase * 0.9) * 22 + Math.cos(hillPhase * 1.7 + 1.1) * 12) * scale;

        if (Math.abs(i) % 7 === 2) {
          // Carved Viking Runestone
          const rw = 24 * scale;
          const rh = 58 * scale;
          ctx.fillStyle = PALETTE.mistBlue;
          ctx.strokeStyle = withAlpha(PALETTE.ink, 0.72);
          ctx.lineWidth = Math.max(1.2, 2 * scale);
          ctx.beginPath();
          ctx.moveTo(tx - rw * 0.55, hillY + 12 * scale);
          ctx.lineTo(tx - rw * 0.4, hillY - rh * 0.85);
          ctx.lineTo(tx, hillY - rh);
          ctx.lineTo(tx + rw * 0.45, hillY - rh * 0.8);
          ctx.lineTo(tx + rw * 0.55, hillY + 12 * scale);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();

          // Subtle pulsing frost rune glyph
          const runeGlow = 0.45 + 0.25 * Math.sin(elapsed * 2.2 + i);
          ctx.strokeStyle = withAlpha(PALETTE.frostIce, runeGlow);
          ctx.lineWidth = Math.max(1, 1.8 * scale);
          ctx.beginPath();
          ctx.moveTo(tx, hillY - rh * 0.72);
          ctx.lineTo(tx, hillY - rh * 0.24);
          ctx.moveTo(tx - 5 * scale, hillY - rh * 0.58);
          ctx.lineTo(tx + 5 * scale, hillY - rh * 0.44);
          ctx.moveTo(tx + 5 * scale, hillY - rh * 0.62);
          ctx.lineTo(tx - 4 * scale, hillY - rh * 0.36);
          ctx.stroke();
        } else {
          // Layered triangular Nordic pine tree
          const th = (54 + hash01(i * 29 + 3) * 42) * scale;
          const tw = (22 + hash01(i * 11 + 7) * 14) * scale;
          ctx.fillStyle = i % 2 === 0 ? PALETTE.slateNight : PALETTE.fjordTeal;
          ctx.strokeStyle = withAlpha(PALETTE.ink, 0.62);
          ctx.lineWidth = Math.max(1, 1.6 * scale);
          for (let layer = 0; layer < 3; layer++) {
            const ly = hillY + 8 * scale - layer * th * 0.27;
            const lw = tw * (1 - layer * 0.22);
            const lh = th * 0.46;
            ctx.beginPath();
            ctx.moveTo(tx - lw, ly);
            ctx.lineTo(tx, ly - lh);
            ctx.lineTo(tx + lw, ly);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();
          }
        }
      }
    } else if (biome === 'jungle') {
      // Jungle canopy clusters, vines & carved Aztec stone totems
      const step = 115 * scale;
      const startIdx = Math.floor((-scrollX - 160 * scale) / step);
      const endIdx = Math.ceil((vw - scrollX + 160 * scale) / step);

      for (let i = startIdx; i <= endIdx; i++) {
        const cx = scrollX + i * step;
        const hillPhase = (cx - scrollX) / (150 * scale);
        const hillY =
          baseY - (56 + Math.sin(hillPhase * 0.9) * 20 + Math.cos(hillPhase * 1.7 + 1.1) * 10) * scale;

        if (Math.abs(i) % 4 === 1) {
          // Carved Aztec Serpent Totem Pillar
          const tw = 26 * scale;
          const th = 84 * scale;
          ctx.fillStyle = PALETTE.earthUmber;
          ctx.strokeStyle = withAlpha(PALETTE.ink, 0.72);
          ctx.lineWidth = Math.max(1.2, 2 * scale);
          ctx.fillRect(cx - tw * 0.5, hillY - th, tw, th + 16 * scale);
          ctx.strokeRect(cx - tw * 0.5, hillY - th, tw, th + 16 * scale);

          // Decorative jade & gold carved bands
          ctx.fillStyle = withAlpha(PALETTE.jadeBright, 0.72);
          ctx.fillRect(cx - tw * 0.35, hillY - th + 14 * scale, tw * 0.7, 9 * scale);
          ctx.fillStyle = withAlpha(PALETTE.sunGold, 0.65);
          ctx.fillRect(cx - tw * 0.28, hillY - th + 34 * scale, tw * 0.56, 8 * scale);

          // Winged stone headdress
          ctx.fillStyle = PALETTE.fjordTeal;
          ctx.beginPath();
          ctx.moveTo(cx - tw * 0.95, hillY - th + 8 * scale);
          ctx.lineTo(cx, hillY - th - 16 * scale);
          ctx.lineTo(cx + tw * 0.95, hillY - th + 8 * scale);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
        } else {
          // Broad tropical tree trunk + billowing jungle canopy
          const trunkH = (64 + hash01(i * 19) * 32) * scale;
          ctx.fillStyle = PALETTE.barkDark;
          ctx.fillRect(cx - 7 * scale, hillY - trunkH, 14 * scale, trunkH + 14 * scale);

          const crownR = (38 + hash01(i * 31) * 18) * scale;
          ctx.fillStyle = i % 2 === 0 ? PALETTE.fjordTeal : PALETTE.meadowSage;
          ctx.strokeStyle = withAlpha(PALETTE.ink, 0.62);
          ctx.lineWidth = Math.max(1.2, 1.8 * scale);
          ctx.beginPath();
          ctx.arc(cx - crownR * 0.45, hillY - trunkH, crownR * 0.68, 0, Math.PI * 2);
          ctx.arc(cx + crownR * 0.45, hillY - trunkH + 4 * scale, crownR * 0.64, 0, Math.PI * 2);
          ctx.arc(cx, hillY - trunkH - crownR * 0.34, crownR * 0.76, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();

          // Subtle hanging vine
          ctx.strokeStyle = withAlpha(PALETTE.jadeBright, 0.5);
          ctx.lineWidth = Math.max(1, 1.6 * scale);
          const sway = Math.sin(elapsed * 1.4 + i) * 5 * scale;
          ctx.beginPath();
          ctx.moveTo(cx + crownR * 0.3, hillY - trunkH + 6 * scale);
          ctx.quadraticCurveTo(cx + crownR * 0.3 + sway, hillY - trunkH * 0.45, cx + crownR * 0.25 + sway * 1.4, hillY - 6 * scale);
          ctx.stroke();
        }
      }
    } else {
      // Dynasty: Tiered silhouette pagodas & swaying bamboo groves
      const step = 135 * scale;
      const startIdx = Math.floor((-scrollX - 180 * scale) / step);
      const endIdx = Math.ceil((vw - scrollX + 180 * scale) / step);

      for (let i = startIdx; i <= endIdx; i++) {
        const cx = scrollX + i * step;
        const hillPhase = (cx - scrollX) / (150 * scale);
        const hillY =
          baseY - (56 + Math.sin(hillPhase * 0.9) * 20 + Math.cos(hillPhase * 1.7 + 1.1) * 10) * scale;

        if (Math.abs(i) % 3 === 0) {
          // 3-tier pagoda silhouette with warm lantern pinpoints
          const tiers = 3;
          for (let t = 0; t < tiers; t++) {
            const w = (66 - t * 14) * scale;
            const h = 26 * scale;
            const ty = hillY - (t + 1) * h;

            ctx.fillStyle = PALETTE.slateNight;
            ctx.strokeStyle = withAlpha(PALETTE.ink, 0.72);
            ctx.lineWidth = Math.max(1.2, 1.8 * scale);
            ctx.fillRect(cx - w * 0.36, ty, w * 0.72, h + 4 * scale);
            ctx.strokeRect(cx - w * 0.36, ty, w * 0.72, h + 4 * scale);

            // Upturned pagoda eave roof
            ctx.fillStyle = PALETTE.barkDark;
            ctx.beginPath();
            ctx.moveTo(cx - w * 0.65, ty + 3 * scale);
            ctx.quadraticCurveTo(cx - w * 0.2, ty - 2 * scale, cx, ty - 11 * scale);
            ctx.quadraticCurveTo(cx + w * 0.2, ty - 2 * scale, cx + w * 0.65, ty + 3 * scale);
            ctx.lineTo(cx + w * 0.45, ty + 8 * scale);
            ctx.lineTo(cx - w * 0.45, ty + 8 * scale);
            ctx.closePath();
            ctx.fill();
            ctx.stroke();

            // Warm lantern window pinpoint
            ctx.fillStyle = withAlpha(PALETTE.sunGold, 0.78);
            ctx.fillRect(cx - 4 * scale, ty + 11 * scale, 8 * scale, 9 * scale);
          }
          // Pagoda spire
          ctx.strokeStyle = withAlpha(PALETTE.ink, 0.78);
          ctx.lineWidth = Math.max(1.4, 2 * scale);
          ctx.beginPath();
          ctx.moveTo(cx, hillY - 88 * scale);
          ctx.lineTo(cx, hillY - 108 * scale);
          ctx.stroke();
        } else {
          // Bamboo grove stalks with gentle breeze sway
          const stalks = 4;
          for (let s = 0; s < stalks; s++) {
            const sx = cx + (s - 1.5) * 14 * scale;
            const sh = (68 + hash01(i * 19 + s * 7) * 44) * scale;
            const bend = Math.sin(elapsed * 1.5 + i + s * 0.7) * 6 * scale;
            ctx.strokeStyle = s % 2 === 0 ? PALETTE.meadowSage : PALETTE.fjordTeal;
            ctx.lineWidth = Math.max(2, 4 * scale);
            ctx.beginPath();
            ctx.moveTo(sx, hillY + 12 * scale);
            ctx.quadraticCurveTo(sx + bend * 0.5, hillY - sh * 0.5, sx + bend, hillY - sh);
            ctx.stroke();

            // Bamboo leaf clusters
            ctx.fillStyle = PALETTE.meadowSage;
            ctx.beginPath();
            ctx.ellipse(sx + bend + 8 * scale, hillY - sh * 0.78, 10 * scale, 3 * scale, -0.3, 0, Math.PI * 2);
            ctx.ellipse(sx + bend - 7 * scale, hillY - sh * 0.92, 9 * scale, 2.8 * scale, 0.35, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }

    // Subtle mid-ground mist band right behind the battle turf verge for clean figure-ground separation
    const lowMist = ctx.createLinearGradient(0, baseY - 62 * scale, 0, baseY + 10 * scale);
    lowMist.addColorStop(0, withAlpha(skyBottom, 0));
    lowMist.addColorStop(1, withAlpha(skyBottom, 0.24));
    ctx.fillStyle = lowMist;
    ctx.fillRect(0, baseY - 62 * scale, vw, 72 * scale);
    ctx.restore();
  }

  private renderWorldGround(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camera: Camera,
    groundScreenY: number,
    scale: number,
    shakeX: number,
    laneWidth: number
  ): void {
    const cfg = BIOME_CONFIGS[biome];
    const vw = camera.viewportW;
    const vh = camera.viewportH;
    const worldToScreenX = (wx: number): number =>
      (wx - camera.x + shakeX) * scale + vw * 0.5;

    const bounds = camera.getVisibleBounds();
    const minWX = Math.max(-160, Math.floor((bounds.left - 140) / 80) * 80);
    const maxWX = Math.min(laneWidth + 160, Math.ceil((bounds.right + 140) / 80) * 80);

    ctx.save();

    // 1. Crisp back turf verge behind road
    const vergeTopY = groundScreenY - 26 * scale;
    ctx.fillStyle = cfg.groundTurf;
    ctx.fillRect(0, vergeTopY, vw, 24 * scale);

    // Subtle highlight strip along turf crest
    ctx.fillStyle = withAlpha(cfg.nearFoliage, 0.65);
    ctx.fillRect(0, vergeTopY, vw, 6 * scale);

    // Hand-inked turf crest line
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = Math.max(1.5, 2.2 * scale);
    ctx.beginPath();
    ctx.moveTo(0, vergeTopY);
    ctx.lineTo(vw, vergeTopY);
    ctx.stroke();

    // 2. Roadside grass tufts & wooden mile-posts (1.0x world space)
    for (let wx = minWX; wx <= maxWX; wx += 80) {
      if (wx < 40 || wx > laneWidth - 40) continue;
      const sx = worldToScreenX(wx);
      const idx = Math.round(wx / 80);

      // Stylized grass tuft on turf verge
      if (hash01(idx * 13 + 4) > 0.35) {
        const tuftX = sx + (hash01(idx * 23) - 0.5) * 32 * scale;
        const tuftH = (10 + hash01(idx * 17) * 8) * scale;
        ctx.fillStyle = cfg.nearFoliage;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.beginPath();
        ctx.moveTo(tuftX - 9 * scale, vergeTopY + 3 * scale);
        ctx.lineTo(tuftX - 5 * scale, vergeTopY - tuftH);
        ctx.lineTo(tuftX, vergeTopY - tuftH * 0.45);
        ctx.lineTo(tuftX + 4 * scale, vergeTopY - tuftH * 1.05);
        ctx.lineTo(tuftX + 9 * scale, vergeTopY + 3 * scale);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }

      // Wooden mile-posts & biome markers every 400 world px (avoiding bases & mines)
      if (wx % 400 === 0 && !isNearLandmark(wx, laneWidth)) {
        this.drawRoadsideMarker(ctx, biome, sx, vergeTopY + 8 * scale, scale, idx);
      }
    }

    // 3. Stone border trim directly above battle road
    const trimTopY = groundScreenY - 12 * scale;
    const trimH = 10 * scale;
    ctx.fillStyle = biome === 'fjord' ? PALETTE.mistBlue : PALETTE.earthUmber;
    ctx.fillRect(0, trimTopY, vw, trimH);

    // Individual hand-inked curb stone blocks
    const stoneW = 54;
    const firstStone = Math.floor((bounds.left - 60) / stoneW) * stoneW;
    const lastStone = Math.ceil((bounds.right + 60) / stoneW) * stoneW;
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = Math.max(1.2, 1.8 * scale);
    for (let wx = firstStone; wx <= lastStone; wx += stoneW) {
      const sx = worldToScreenX(wx);
      const sw = stoneW * scale;
      ctx.fillStyle =
        Math.abs(Math.round(wx / stoneW)) % 2 === 0
          ? biome === 'fjord'
            ? PALETTE.mistBlue
            : PALETTE.parchment
          : PALETTE.earthUmber;
      ctx.fillRect(sx, trimTopY, sw, trimH);
      // Warm top highlight on stone curb
      ctx.fillStyle = withAlpha(PALETTE.parchment, 0.25);
      ctx.fillRect(sx + 2 * scale, trimTopY + 1.5 * scale, sw - 4 * scale, 2.5 * scale);
      ctx.strokeRect(sx, trimTopY, sw, trimH);
    }

    // 4. Textured dirt battle road extending to bottom of canvas
    const roadTopY = groundScreenY - 2 * scale;
    const roadH = Math.max(40, vh - roadTopY + 40);
    const roadGrad = ctx.createLinearGradient(0, roadTopY, 0, roadTopY + 165 * scale);
    roadGrad.addColorStop(0, cfg.roadDirt);
    roadGrad.addColorStop(0.52, cfg.roadDirt);
    roadGrad.addColorStop(1, cfg.roadShadow);
    ctx.fillStyle = roadGrad;
    ctx.fillRect(0, roadTopY, vw, roadH);

    // Sunlit warm lane track band where units march
    ctx.fillStyle = withAlpha(PALETTE.parchment, 0.14);
    ctx.fillRect(0, groundScreenY + 3 * scale, vw, 26 * scale);

    // Darker wagon rut bands along the lane
    ctx.fillStyle = withAlpha(cfg.roadShadow, 0.45);
    ctx.fillRect(0, groundScreenY + 32 * scale, vw, 8 * scale);
    ctx.fillRect(0, groundScreenY + 54 * scale, vw, 6 * scale);

    // Deterministic pebbles, flagstones & dirt texture dashes in world space
    const pebbleStep = 64;
    const firstPeb = Math.floor((bounds.left - 80) / pebbleStep) * pebbleStep;
    const lastPeb = Math.ceil((bounds.right + 80) / pebbleStep) * pebbleStep;
    for (let wx = firstPeb; wx <= lastPeb; wx += pebbleStep) {
      const idx = Math.round(wx / pebbleStep);
      const px = worldToScreenX(wx + (hash01(idx * 11) - 0.5) * 34);
      const py = groundScreenY + (12 + hash01(idx * 19 + 5) * 58) * scale;
      const rx = (5 + hash01(idx * 29) * 7) * scale;
      const ry = (2.2 + hash01(idx * 37) * 2.5) * scale;

      ctx.fillStyle = idx % 3 === 0 ? withAlpha(PALETTE.parchment, 0.22) : withAlpha(cfg.roadShadow, 0.55);
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp #1c1917 ink road edge & ground contact line at exact GROUND_Y!
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = Math.max(2, 2.8 * scale);
    ctx.beginPath();
    ctx.moveTo(0, groundScreenY);
    ctx.lineTo(vw, groundScreenY);
    ctx.stroke();

    // Subtle lower road ink shadow border
    ctx.fillStyle = withAlpha(PALETTE.ink, 0.35);
    ctx.fillRect(0, groundScreenY + 78 * scale, vw, Math.max(2, 3 * scale));

    ctx.restore();
  }

  private renderUpperSplitPaths(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    camera: Camera,
    groundScreenY: number,
    scale: number,
    shakeX: number,
    splits: readonly SplitSegmentState[],
    bgAtlas?: AtlasManager['backgrounds']
  ): void {
    const cfg = BIOME_CONFIGS[biome];
    const worldToScreenX = (wx: number): number =>
      (wx - camera.x + shakeX) * scale + camera.viewportW * 0.5;
    const bounds = camera.getVisibleBounds();
    const bridgeKey = `bg_${biome}_bridge`;
    const hasBridgeTile = Boolean(bgAtlas && bgAtlas.hasFrame(bridgeKey));

    ctx.save();
    for (let s = 0; s < splits.length; s++) {
      const seg = splits[s];
      if (seg.endX < bounds.left - 120 || seg.startX > bounds.right + 120) continue;

      const ramp = Math.min(SPLIT_RAMP_WIDTH, (seg.endX - seg.startX) * 0.32);
      const sx1 = worldToScreenX(seg.startX);
      const sx2 = worldToScreenX(seg.startX + ramp);
      const sx3 = worldToScreenX(seg.endX - ramp);
      const sx4 = worldToScreenX(seg.endX);
      const topY = groundScreenY + seg.upperOffsetY * scale;
      const deckThick = 18 * scale;

      // Vertical timber/stone bridge support pillars down to main road
      const pillarSpacing = 120;
      ctx.fillStyle = biome === 'fjord' ? PALETTE.barkDark : biome === 'jungle' ? PALETTE.earthUmber : PALETTE.barkDark;
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = Math.max(1.4, 2.2 * scale);
      for (let wx = seg.startX + ramp + 36; wx <= seg.endX - ramp - 36; wx += pillarSpacing) {
        const px = worldToScreenX(wx);
        const pw = 16 * scale;
        ctx.fillRect(px - pw * 0.5, topY + deckThick - 2 * scale, pw, groundScreenY - topY - deckThick + 4 * scale);
        ctx.strokeRect(px - pw * 0.5, topY + deckThick - 2 * scale, pw, groundScreenY - topY - deckThick + 4 * scale);
      }

      // Elevated road deck body
      ctx.beginPath();
      ctx.moveTo(sx1, groundScreenY);
      ctx.lineTo(sx2, topY);
      ctx.lineTo(sx3, topY);
      ctx.lineTo(sx4, groundScreenY);
      ctx.lineTo(sx4, groundScreenY + 12 * scale);
      ctx.lineTo(sx3, topY + deckThick);
      ctx.lineTo(sx2, topY + deckThick);
      ctx.lineTo(sx1, groundScreenY + 12 * scale);
      ctx.closePath();
      ctx.fillStyle = cfg.roadShadow;
      ctx.fill();
      ctx.strokeStyle = PALETTE.ink;
      ctx.lineWidth = Math.max(2, 2.6 * scale);
      ctx.stroke();

      // Sunlit upper turf/dirt surface strip
      ctx.beginPath();
      ctx.moveTo(sx1, groundScreenY);
      ctx.lineTo(sx2, topY);
      ctx.lineTo(sx3, topY);
      ctx.lineTo(sx4, groundScreenY);
      ctx.lineTo(sx3, topY + 6 * scale);
      ctx.lineTo(sx2, topY + 6 * scale);
      ctx.closePath();
      ctx.fillStyle = cfg.groundTurf;
      ctx.fill();

      // Subtle dashed lane divider across flat top deck
      ctx.strokeStyle = withAlpha(PALETTE.parchment, 0.35);
      ctx.lineWidth = Math.max(1.2, 2 * scale);
      ctx.setLineDash([12 * scale, 10 * scale]);
      ctx.beginPath();
      ctx.moveTo(sx2 + 8 * scale, topY + 10 * scale);
      ctx.lineTo(sx3 - 8 * scale, topY + 10 * scale);
      ctx.stroke();
      ctx.setLineDash([]);

      if (hasBridgeTile && bgAtlas && sx3 > sx2) {
        const frame = bgAtlas.getFrame(bridgeKey);
        const img = bgAtlas.getImage();
        if (frame && img) {
          ctx.save();
          ctx.beginPath();
          ctx.rect(sx2, topY, sx3 - sx2, Math.max(20 * scale, groundScreenY - topY));
          ctx.clip();
          const tileW = 256 * scale;
          const tileH = 64 * scale;
          for (let tx = sx2; tx < sx3; tx += tileW) {
            ctx.drawImage(img, frame.x, frame.y, frame.w, frame.h, tx, topY, tileW + 1, tileH);
          }
          ctx.restore();
        }
      }

      // Small banner ribbon indicating Upper High Road
      const midX = (sx2 + sx3) * 0.5;
      if (sx3 - sx2 > 140 * scale) {
        ctx.fillStyle = PALETTE.slateNight;
        ctx.strokeStyle = PALETTE.ink;
        ctx.lineWidth = 1.6 * scale;
        ctx.beginPath();
        ctx.roundRect(midX - 38 * scale, topY + deckThick + 4 * scale, 76 * scale, 18 * scale, 5 * scale);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = PALETTE.parchment;
        ctx.font = `800 ${Math.max(8, 10 * scale)}px "Nunito", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('HIGH ROAD', midX, topY + deckThick + 13 * scale);
      }
    }
    ctx.restore();
  }

  private drawRoadsideMarker(
    ctx: CanvasRenderingContext2D,
    biome: BiomeId,
    sx: number,
    baseY: number,
    scale: number,
    idx: number
  ): void {
    ctx.save();
    ctx.strokeStyle = PALETTE.ink;
    ctx.lineWidth = Math.max(1.4, 2 * scale);

    if (biome === 'fjord') {
      // Wooden Nordic mile-post with snow cap & small shield plaque
      const w = 12 * scale;
      const h = 44 * scale;
      ctx.fillStyle = PALETTE.earthUmber;
      ctx.fillRect(sx - w * 0.5, baseY - h, w, h);
      ctx.strokeRect(sx - w * 0.5, baseY - h, w, h);

      // Crossbar
      ctx.fillStyle = PALETTE.barkDark;
      ctx.fillRect(sx - 16 * scale, baseY - h + 8 * scale, 32 * scale, 7 * scale);
      ctx.strokeRect(sx - 16 * scale, baseY - h + 8 * scale, 32 * scale, 7 * scale);

      // Snow cap on post
      ctx.fillStyle = PALETTE.frostIce;
      ctx.beginPath();
      ctx.ellipse(sx, baseY - h, 9 * scale, 4 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    } else if (biome === 'jungle') {
      // Mossy carved Aztec mile-pillar with gold inlay
      const w = 16 * scale;
      const h = 40 * scale;
      ctx.fillStyle = PALETTE.earthUmber;
      ctx.fillRect(sx - w * 0.5, baseY - h, w, h);
      ctx.strokeRect(sx - w * 0.5, baseY - h, w, h);

      ctx.fillStyle = PALETTE.sunGold;
      ctx.fillRect(sx - 4 * scale, baseY - h + 8 * scale, 8 * scale, 10 * scale);
      ctx.strokeRect(sx - 4 * scale, baseY - h + 8 * scale, 8 * scale, 10 * scale);

      // Mossy jade cap
      ctx.fillStyle = PALETTE.jadeBright;
      ctx.fillRect(sx - w * 0.6, baseY - h - 4 * scale, w * 1.2, 6 * scale);
      ctx.strokeRect(sx - w * 0.6, baseY - h - 4 * scale, w * 1.2, 6 * scale);
    } else {
      // Dynasty carved crimson mile-lantern post
      const w = 9 * scale;
      const h = 48 * scale;
      ctx.fillStyle = PALETTE.crimsonBanner;
      ctx.fillRect(sx - w * 0.5, baseY - h, w, h);
      ctx.strokeRect(sx - w * 0.5, baseY - h, w, h);

      // Curved lantern arm
      const dir = idx % 2 === 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(sx, baseY - h + 4 * scale);
      ctx.lineTo(sx + dir * 14 * scale, baseY - h + 4 * scale);
      ctx.stroke();

      // Warm glowing paper lantern
      ctx.fillStyle = PALETTE.amberForge;
      ctx.beginPath();
      ctx.ellipse(sx + dir * 14 * scale, baseY - h + 13 * scale, 6 * scale, 8 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = PALETTE.sunGold;
      ctx.beginPath();
      ctx.arc(sx + dir * 14 * scale, baseY - h + 13 * scale, 3 * scale, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
