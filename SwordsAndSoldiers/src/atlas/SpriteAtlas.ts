import { PALETTE } from '../core/palette';
import type {
  GridSheetSpec,
  LoadedAtlasInfo,
  SpriteFrameEntry,
  TexturePackerJson,
} from './types';

export interface DrawFrameOptions {
  scaleX?: number;
  scaleY?: number;
  flipX?: boolean;
  rotation?: number;
  alpha?: number;
  whiteFlash?: boolean;
  drawWidth?: number;
  drawHeight?: number;
}

const MAX_FLASH_CACHE_ENTRIES = 128;

function resolveSiblingUrl(jsonUrl: string, imageName: string): string {
  if (/^(https?:|data:|blob:|\/)/i.test(imageName)) {
    return imageName;
  }
  const slashIdx = jsonUrl.lastIndexOf('/');
  if (slashIdx === -1) {
    return imageName;
  }
  return `${jsonUrl.slice(0, slashIdx + 1)}${imageName}`;
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load atlas image: ${url}`));
    img.src = url;
  });
}

function getSourceDimensions(
  source: HTMLImageElement | HTMLCanvasElement
): { width: number; height: number } {
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    return {
      width: source.naturalWidth || source.width,
      height: source.naturalHeight || source.height,
    };
  }
  return { width: source.width, height: source.height };
}

export class SpriteAtlas {
  private readonly name: string;
  private readonly image: HTMLImageElement | HTMLCanvasElement | null;
  private readonly frames: Map<string, SpriteFrameEntry>;
  private readonly imageWidth: number;
  private readonly imageHeight: number;
  private readonly loaded: boolean;
  private readonly flashCache: Map<string, HTMLCanvasElement> = new Map();

  private constructor(
    name: string,
    image: HTMLImageElement | HTMLCanvasElement | null,
    frames: Map<string, SpriteFrameEntry>,
    imageWidth: number,
    imageHeight: number,
    loaded: boolean
  ) {
    this.name = name;
    this.image = image;
    this.frames = frames;
    this.imageWidth = imageWidth;
    this.imageHeight = imageHeight;
    this.loaded = loaded;
  }

  static createEmpty(name: string): SpriteAtlas {
    return new SpriteAtlas(name, null, new Map(), 0, 0, false);
  }

  static async loadTexturePacker(
    name: string,
    jsonUrl: string,
    imageUrl?: string
  ): Promise<SpriteAtlas> {
    const response = await fetch(jsonUrl);
    if (!response.ok) {
      throw new Error(`Failed to fetch atlas JSON (${response.status}): ${jsonUrl}`);
    }
    const manifest = (await response.json()) as TexturePackerJson;
    if (!manifest || typeof manifest !== 'object' || !manifest.frames || !manifest.meta) {
      throw new Error(`Invalid TexturePacker JSON manifest: ${jsonUrl}`);
    }

    const resolvedImageUrl = imageUrl ?? resolveSiblingUrl(jsonUrl, manifest.meta.image);
    const img = await loadImage(resolvedImageUrl);
    const dims = getSourceDimensions(img);

    const frameMap = new Map<string, SpriteFrameEntry>();
    for (const [key, raw] of Object.entries(manifest.frames)) {
      const pivotX = raw.pivot?.x ?? 0.5;
      const pivotY = raw.pivot?.y ?? 1.0;
      const sourceW = raw.sourceSize?.w ?? raw.frame.w;
      const sourceH = raw.sourceSize?.h ?? raw.frame.h;
      const offsetX = raw.spriteSourceSize?.x ?? 0;
      const offsetY = raw.spriteSourceSize?.y ?? 0;

      frameMap.set(key, {
        key,
        x: raw.frame.x,
        y: raw.frame.y,
        w: raw.frame.w,
        h: raw.frame.h,
        sourceW,
        sourceH,
        offsetX,
        offsetY,
        pivotX,
        pivotY,
        rotated: Boolean(raw.rotated),
      });
    }

    return new SpriteAtlas(
      name,
      img,
      frameMap,
      dims.width || manifest.meta.size.w,
      dims.height || manifest.meta.size.h,
      true
    );
  }

  static loadGridSheet(
    name: string,
    image: HTMLImageElement | HTMLCanvasElement,
    spec: GridSheetSpec
  ): SpriteAtlas {
    const frameMap = new Map<string, SpriteFrameEntry>();
    const pivotX = spec.pivot?.x ?? 0.5;
    const pivotY = spec.pivot?.y ?? 1.0;
    const dims = getSourceDimensions(image);

    for (let row = 0; row < spec.rows; row++) {
      const rowName = spec.rowNames?.[row];
      for (let col = 0; col < spec.columns; col++) {
        const indexStr = String(rowName ? col : row * spec.columns + col).padStart(2, '0');
        const key = rowName
          ? `${spec.keyPrefix}_${rowName}_${indexStr}`
          : `${spec.keyPrefix}_${indexStr}`;
        frameMap.set(key, {
          key,
          x: col * spec.frameWidth,
          y: row * spec.frameHeight,
          w: spec.frameWidth,
          h: spec.frameHeight,
          sourceW: spec.frameWidth,
          sourceH: spec.frameHeight,
          offsetX: 0,
          offsetY: 0,
          pivotX,
          pivotY,
          rotated: false,
        });
      }
    }

    return new SpriteAtlas(name, image, frameMap, dims.width, dims.height, true);
  }

  getFrame(key: string): SpriteFrameEntry | undefined {
    return this.frames.get(key);
  }

  hasFrame(key: string): boolean {
    return this.loaded && this.image !== null && this.frames.has(key);
  }

  getInfo(): LoadedAtlasInfo {
    return {
      name: this.name,
      imageWidth: this.imageWidth,
      imageHeight: this.imageHeight,
      frameCount: this.frames.size,
      loaded: this.loaded,
    };
  }

  getAllFrames(): SpriteFrameEntry[] {
    return Array.from(this.frames.values());
  }

  getImage(): HTMLImageElement | HTMLCanvasElement | null {
    return this.image;
  }

  private getFlashSilhouette(frame: SpriteFrameEntry): HTMLCanvasElement | null {
    if (!this.image || typeof document === 'undefined') {
      return null;
    }
    const cached = this.flashCache.get(frame.key);
    if (cached) {
      return cached;
    }

    const srcW = frame.rotated ? frame.h : frame.w;
    const srcH = frame.rotated ? frame.w : frame.h;
    if (srcW <= 0 || srcH <= 0) {
      return null;
    }

    const offscreen = document.createElement('canvas');
    offscreen.width = srcW;
    offscreen.height = srcH;
    const offCtx = offscreen.getContext('2d');
    if (!offCtx) {
      return null;
    }

    offCtx.clearRect(0, 0, srcW, srcH);
    offCtx.globalCompositeOperation = 'source-over';
    offCtx.drawImage(this.image, frame.x, frame.y, srcW, srcH, 0, 0, srcW, srcH);
    offCtx.globalCompositeOperation = 'source-in';
    offCtx.fillStyle = PALETTE.parchment;
    offCtx.fillRect(0, 0, srcW, srcH);
    offCtx.globalCompositeOperation = 'source-over';

    if (this.flashCache.size >= MAX_FLASH_CACHE_ENTRIES) {
      const oldestKey = this.flashCache.keys().next().value;
      if (oldestKey !== undefined) {
        this.flashCache.delete(oldestKey);
      }
    }
    this.flashCache.set(frame.key, offscreen);
    return offscreen;
  }

  drawFrame(
    ctx: CanvasRenderingContext2D,
    key: string,
    worldX: number,
    worldY: number,
    options?: DrawFrameOptions
  ): boolean {
    if (!this.loaded || !this.image) {
      return false;
    }
    const frame = this.frames.get(key);
    if (!frame) {
      return false;
    }

    const targetW = options?.drawWidth ?? frame.sourceW;
    const targetH = options?.drawHeight ?? frame.sourceH;
    const ratioX = frame.sourceW > 0 ? targetW / frame.sourceW : 1;
    const ratioY = frame.sourceH > 0 ? targetH / frame.sourceH : 1;

    const sx = (options?.scaleX ?? 1) * (options?.flipX ? -1 : 1);
    const sy = options?.scaleY ?? 1;
    const rotation = options?.rotation ?? 0;
    const alpha = options?.alpha;

    const dx = -frame.pivotX * targetW + frame.offsetX * ratioX;
    const dy = -frame.pivotY * targetH + frame.offsetY * ratioY;
    const dw = frame.w * ratioX;
    const dh = frame.h * ratioY;

    const flashSource = options?.whiteFlash ? this.getFlashSilhouette(frame) : null;
    const source: HTMLImageElement | HTMLCanvasElement = flashSource ?? this.image;
    const srcX = flashSource ? 0 : frame.x;
    const srcY = flashSource ? 0 : frame.y;

    ctx.save();
    ctx.translate(worldX, worldY);
    if (rotation !== 0) {
      ctx.rotate(rotation);
    }
    if (sx !== 1 || sy !== 1) {
      ctx.scale(sx, sy);
    }
    if (alpha !== undefined && alpha !== 1) {
      ctx.globalAlpha *= alpha;
    }

    if (frame.rotated) {
      // TexturePacker stores rotated frames 90deg clockwise (srcW = frame.h, srcH = frame.w)
      ctx.translate(dx + dw * 0.5, dy + dh * 0.5);
      ctx.rotate(-Math.PI * 0.5);
      ctx.drawImage(source, srcX, srcY, frame.h, frame.w, -dh * 0.5, -dw * 0.5, dh, dw);
    } else {
      ctx.drawImage(source, srcX, srcY, frame.w, frame.h, dx, dy, dw, dh);
    }

    ctx.restore();
    return true;
  }

  /**
   * Draws a horizontal seamless tile strip for parallax background / bridge layers.
   */
  drawTiledHorizontal(
    ctx: CanvasRenderingContext2D,
    key: string,
    scrollOffsetPx: number,
    y: number,
    viewportW: number,
    drawW: number,
    drawH: number,
    anchorBottom = false
  ): boolean {
    if (!this.loaded || !this.image || drawW <= 0 || drawH <= 0) {
      return false;
    }
    const frame = this.frames.get(key);
    if (!frame) {
      return false;
    }

    const topY = anchorBottom ? y - drawH : y;
    const wrapped = ((scrollOffsetPx % drawW) + drawW) % drawW;
    let startX = -wrapped;
    if (startX > 0) {
      startX -= drawW;
    }

    for (let dx = startX; dx < viewportW + drawW; dx += drawW) {
      ctx.drawImage(this.image, frame.x, frame.y, frame.w, frame.h, dx, topY, drawW + 1, drawH);
    }
    return true;
  }
}

export class AtlasManager {
  units: SpriteAtlas = SpriteAtlas.createEmpty('units');
  envUi: SpriteAtlas = SpriteAtlas.createEmpty('env_ui');
  backgrounds: SpriteAtlas = SpriteAtlas.createEmpty('backgrounds');

  async loadAll(basePath = './assets'): Promise<void> {
    const cleanBase = basePath.replace(/\/+$/, '');
    const [unitsResult, envUiResult, bgResult] = await Promise.allSettled([
      SpriteAtlas.loadTexturePacker('units', `${cleanBase}/units_atlas.json`),
      SpriteAtlas.loadTexturePacker('env_ui', `${cleanBase}/env_ui_atlas.json`),
      SpriteAtlas.loadTexturePacker('backgrounds', `${cleanBase}/backgrounds_atlas.json`),
    ]);

    this.units =
      unitsResult.status === 'fulfilled'
        ? unitsResult.value
        : SpriteAtlas.createEmpty('units');

    this.envUi =
      envUiResult.status === 'fulfilled'
        ? envUiResult.value
        : SpriteAtlas.createEmpty('env_ui');

    this.backgrounds =
      bgResult.status === 'fulfilled'
        ? bgResult.value
        : SpriteAtlas.createEmpty('backgrounds');
  }

  getFrame(key: string): { atlas: SpriteAtlas; frame: SpriteFrameEntry } | null {
    const unitFrame = this.units.getFrame(key);
    if (unitFrame && this.units.hasFrame(key)) {
      return { atlas: this.units, frame: unitFrame };
    }
    const envFrame = this.envUi.getFrame(key);
    if (envFrame && this.envUi.hasFrame(key)) {
      return { atlas: this.envUi, frame: envFrame };
    }
    const bgFrame = this.backgrounds.getFrame(key);
    if (bgFrame && this.backgrounds.hasFrame(key)) {
      return { atlas: this.backgrounds, frame: bgFrame };
    }
    return null;
  }

  drawFrame(
    ctx: CanvasRenderingContext2D,
    key: string,
    worldX: number,
    worldY: number,
    options?: DrawFrameOptions
  ): boolean {
    if (this.units.hasFrame(key)) {
      return this.units.drawFrame(ctx, key, worldX, worldY, options);
    }
    if (this.envUi.hasFrame(key)) {
      return this.envUi.drawFrame(ctx, key, worldX, worldY, options);
    }
    if (this.backgrounds.hasFrame(key)) {
      return this.backgrounds.drawFrame(ctx, key, worldX, worldY, options);
    }
    return false;
  }

  getInfos(): LoadedAtlasInfo[] {
    return [this.units.getInfo(), this.envUi.getInfo(), this.backgrounds.getInfo()];
  }
}
