import { GROUND_Y, LANE_WIDTH, WORLD_HEIGHT } from '../core/constants';

const MIN_ZOOM = 0.65;
const MAX_ZOOM = 1.35;
const BASE_PAN_SPEED = 980;
const GROUND_VIEWPORT_RATIO = GROUND_Y / WORLD_HEIGHT;

export class Camera {
  public x: number;
  public zoom: number;
  public viewportW: number;
  public viewportH: number;
  private laneWidth: number = LANE_WIDTH;

  private panVel = 0;
  private snapTarget: number | null = null;

  // Damped trauma / oscillatory shake state (in world pixels)
  private shakeIntensity = 0;
  private shakePhaseX = 0;
  private shakePhaseY = 1.7;
  private shakeOffsetX = 0;
  private shakeOffsetY = 0;

  constructor(viewportW = 1280, viewportH = 720) {
    this.viewportW = Math.max(1, viewportW);
    this.viewportH = Math.max(1, viewportH);
    this.zoom = 1.0;
    this.x = LANE_WIDTH * 0.25;
    this.clampX();
  }

  public setViewport(w: number, h: number): void {
    this.viewportW = Math.max(1, w);
    this.viewportH = Math.max(1, h);
    this.clampX();
  }

  public setLaneWidth(laneWidth: number): void {
    this.laneWidth = Math.max(1200, Math.round(laneWidth));
    this.clampX();
  }

  public getLaneWidth(): number {
    return this.laneWidth;
  }

  public getScale(): number {
    const baseScale = this.viewportH / WORLD_HEIGHT;
    return Math.max(0.05, baseScale * this.zoom);
  }

  public getVisibleWorldWidth(): number {
    return this.viewportW / this.getScale();
  }

  public getVisibleBounds(): { left: number; right: number; top: number; bottom: number } {
    const topLeft = this.screenToWorld(0, 0);
    const bottomRight = this.screenToWorld(this.viewportW, this.viewportH);
    return {
      left: topLeft.x,
      right: bottomRight.x,
      top: topLeft.y,
      bottom: bottomRight.y,
    };
  }

  public panByScreenDelta(dx: number): void {
    if (!Number.isFinite(dx) || dx === 0) return;
    this.snapTarget = null;
    this.panVel = 0;
    this.x -= dx / this.getScale();
    this.clampX();
  }

  public zoomAt(deltaZoom: number, screenX: number): void {
    if (!Number.isFinite(deltaZoom) || deltaZoom === 0) return;
    const clampedScreenX = Math.max(0, Math.min(this.viewportW, screenX));
    const worldBefore = this.screenToWorld(clampedScreenX, 0).x;

    const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, this.zoom + deltaZoom));
    if (Math.abs(nextZoom - this.zoom) < 1e-5) return;

    this.zoom = nextZoom;
    this.snapTarget = null;

    const newScale = this.getScale();
    this.x = worldBefore - (clampedScreenX - this.viewportW * 0.5) / newScale;
    this.clampX();
  }

  public snapTo(targetX: number): void {
    if (!Number.isFinite(targetX)) return;
    this.snapTarget = this.computeClampedX(targetX);
    this.panVel = 0;
  }

  public jumpTo(targetX: number): void {
    if (!Number.isFinite(targetX)) return;
    this.snapTarget = null;
    this.panVel = 0;
    this.x = targetX;
    this.clampX();
  }

  public addShake(intensity: number): void {
    if (!Number.isFinite(intensity) || intensity <= 0) return;
    // Combine existing trauma smoothly without runaway clipping
    const combined = Math.hypot(this.shakeIntensity, intensity);
    this.shakeIntensity = Math.min(26, combined);
    // Nudge phases slightly so repeated hits feel organic rather than periodic
    this.shakePhaseX += 0.9 + (intensity % 1.3);
    this.shakePhaseY += 1.4 + (intensity % 1.7);
  }

  public update(dt: number, panAxis: number): void {
    const safeDt = Math.max(0, Math.min(0.1, dt));
    const clampedAxis = Math.max(-1, Math.min(1, Number.isFinite(panAxis) ? panAxis : 0));

    if (Math.abs(clampedAxis) > 0.01) {
      this.snapTarget = null;
      const targetVel = clampedAxis * (BASE_PAN_SPEED / Math.sqrt(this.zoom));
      const accelLerp = 1 - Math.exp(-14 * safeDt);
      this.panVel += (targetVel - this.panVel) * accelLerp;
    } else {
      const decelLerp = 1 - Math.exp(-12 * safeDt);
      this.panVel *= 1 - decelLerp;
      if (Math.abs(this.panVel) < 1) {
        this.panVel = 0;
      }
    }

    if (this.panVel !== 0) {
      this.x += this.panVel * safeDt;
      this.clampX();
    }

    if (this.snapTarget !== null) {
      const target = this.computeClampedX(this.snapTarget);
      const glideLerp = 1 - Math.exp(-8.5 * safeDt);
      this.x += (target - this.x) * glideLerp;
      if (Math.abs(target - this.x) < 0.75) {
        this.x = target;
        this.snapTarget = null;
      }
      this.clampX();
    }

    // Damped spring-like oscillatory camera shake
    if (this.shakeIntensity > 0.08) {
      this.shakePhaseX += safeDt * 52;
      this.shakePhaseY += safeDt * 43;
      const decay = Math.exp(-10.5 * safeDt);
      this.shakeIntensity *= decay;
      const amp = this.shakeIntensity;
      this.shakeOffsetX =
        (Math.sin(this.shakePhaseX) * 0.72 + Math.cos(this.shakePhaseX * 1.93) * 0.28) * amp;
      this.shakeOffsetY =
        (Math.cos(this.shakePhaseY) * 0.68 + Math.sin(this.shakePhaseY * 1.67) * 0.32) * amp * 0.78;
    } else {
      this.shakeIntensity = 0;
      this.shakeOffsetX = 0;
      this.shakeOffsetY = 0;
    }
  }

  public screenToWorld(sx: number, sy: number): { x: number; y: number } {
    const scale = this.getScale();
    const anchorScreenY = this.viewportH * GROUND_VIEWPORT_RATIO;
    return {
      x: this.x + (sx - this.viewportW * 0.5) / scale,
      y: GROUND_Y + (sy - anchorScreenY) / scale,
    };
  }

  public worldToScreen(wx: number, wy: number): { x: number; y: number } {
    const scale = this.getScale();
    const anchorScreenY = this.viewportH * GROUND_VIEWPORT_RATIO;
    return {
      x: (wx - this.x) * scale + this.viewportW * 0.5,
      y: anchorScreenY + (wy - GROUND_Y) * scale,
    };
  }

  public getShakeOffset(): { x: number; y: number } {
    return { x: this.shakeOffsetX, y: this.shakeOffsetY };
  }

  private computeClampedX(rawX: number): number {
    const halfVisible = this.getVisibleWorldWidth() * 0.5;
    if (halfVisible >= this.laneWidth * 0.5) {
      return this.laneWidth * 0.5;
    }
    return Math.max(halfVisible, Math.min(this.laneWidth - halfVisible, rawX));
  }

  private clampX(): void {
    this.x = this.computeClampedX(this.x);
  }
}
