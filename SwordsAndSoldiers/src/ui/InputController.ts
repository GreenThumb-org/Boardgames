import { LANE_WIDTH } from '../core/constants';
import type { Camera } from '../render/Camera';

export interface InputCallbacks {
  onTrainHotkey: (index: number) => void;
  onSpellHotkey: (index: number) => void;
  onCastSpellAt: (worldX: number) => void;
  onCancelSpell: () => void;
  onToggleTech: () => void;
  onTogglePause: () => void;
  onToggleDebug: () => void;
  onSnapOwnBase: () => void;
  onSnapFrontline: () => void;
  onSnapEnemyBase: () => void;
  onUserGesture: () => void;
  onCanvasClickWorld?: (worldX: number, worldY: number, screenX: number, screenY: number) => void;
}

export interface SpellReticle {
  active: boolean;
  spellId: string | null;
  worldX: number;
  radius: number;
}

const DRAG_THRESHOLD_PX = 7;
const EDGE_SCROLL_ZONE_PX = 42;
const HUD_TOP_SAFE_PX = 86;
const HUD_BOTTOM_SAFE_PX = 148;
const WHEEL_ZOOM_STEP = 0.1;

const TRAIN_KEY_MAP: Record<string, number> = {
  Digit1: 0,
  Digit2: 1,
  Digit3: 2,
  Digit4: 3,
  Digit5: 4,
  Digit6: 5,
  Numpad1: 0,
  Numpad2: 1,
  Numpad3: 2,
  Numpad4: 3,
  Numpad5: 4,
  Numpad6: 5,
};

const SPELL_KEY_MAP: Record<string, number> = {
  KeyQ: 0,
  KeyW: 1,
  KeyE: 2,
  KeyR: 3,
  KeyT: 4,
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
}

export class InputController {
  private readonly canvas: HTMLCanvasElement;
  private readonly camera: Camera;
  private readonly callbacks: InputCallbacks;

  private readonly heldKeys = new Set<string>();
  private readonly activePointers = new Map<number, { x: number; y: number }>();

  private primaryPointerId: number | null = null;
  private pointerDownX = 0;
  private pointerDownY = 0;
  private lastPointerX = 0;
  private isDragging = false;
  private lastPinchDist: number | null = null;

  private pointerOnCanvas = false;
  private pointerIsMouse = false;
  private pointerScreenX = 0;
  private pointerScreenY = 0;
  private hasPointerPosition = false;

  private targetingSpellId: string | null = null;
  private targetingRadius = 0;
  private reticleWorldX = LANE_WIDTH * 0.5;
  private laneWidth = LANE_WIDTH;

  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onPointerCancelBound: (e: PointerEvent) => void;
  private readonly onPointerLeaveBound: () => void;
  private readonly onWindowPointerMoveBound: (e: PointerEvent) => void;
  private readonly onWheelBound: (e: WheelEvent) => void;
  private readonly onContextMenuBound: (e: MouseEvent) => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onWindowBlurBound: () => void;

  constructor(canvas: HTMLCanvasElement, camera: Camera, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.camera = camera;
    this.callbacks = callbacks;

    this.onPointerDownBound = (e) => this.handlePointerDown(e);
    this.onPointerMoveBound = (e) => this.handlePointerMove(e);
    this.onPointerUpBound = (e) => this.handlePointerUp(e);
    this.onPointerCancelBound = (e) => this.handlePointerCancel(e);
    this.onPointerLeaveBound = () => this.handlePointerLeave();
    this.onWindowPointerMoveBound = (e) => this.handleWindowPointerMove(e);
    this.onWheelBound = (e) => this.handleWheel(e);
    this.onContextMenuBound = (e) => this.handleContextMenu(e);
    this.onKeyDownBound = (e) => this.handleKeyDown(e);
    this.onKeyUpBound = (e) => this.handleKeyUp(e);
    this.onWindowBlurBound = () => this.handleWindowBlur();

    this.canvas.addEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.addEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.addEventListener('pointerup', this.onPointerUpBound);
    this.canvas.addEventListener('pointercancel', this.onPointerCancelBound);
    this.canvas.addEventListener('pointerleave', this.onPointerLeaveBound);
    this.canvas.addEventListener('wheel', this.onWheelBound, { passive: false });
    this.canvas.addEventListener('contextmenu', this.onContextMenuBound);

    window.addEventListener('pointermove', this.onWindowPointerMoveBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onWindowBlurBound);
  }

  public setLaneWidth(laneWidth: number): void {
    this.laneWidth = Math.max(1200, Math.round(laneWidth));
  }

  private clampToLane(x: number): number {
    return Math.max(24, Math.min(this.laneWidth - 24, x));
  }

  public setSpellTargeting(spellId: string | null, radius: number): void {
    this.targetingSpellId = spellId;
    this.targetingRadius = Math.max(0, radius);
    this.canvas.classList.toggle('is-targeting-spell', spellId !== null);

    if (spellId !== null) {
      if (this.hasPointerPosition) {
        const world = this.camera.screenToWorld(this.pointerScreenX, this.pointerScreenY);
        this.reticleWorldX = this.clampToLane(world.x);
      } else {
        this.reticleWorldX = this.clampToLane(this.camera.x);
      }
    }
  }

  public getSpellReticle(): SpellReticle | null {
    if (!this.targetingSpellId) return null;

    if (this.hasPointerPosition && this.pointerOnCanvas) {
      const world = this.camera.screenToWorld(this.pointerScreenX, this.pointerScreenY);
      this.reticleWorldX = this.clampToLane(world.x);
    }

    return {
      active: true,
      spellId: this.targetingSpellId,
      worldX: this.reticleWorldX,
      radius: this.targetingRadius,
    };
  }

  public getPanAxis(): number {
    let keyAxis = 0;
    if (this.heldKeys.has('KeyA') || this.heldKeys.has('ArrowLeft')) keyAxis -= 1;
    if (this.heldKeys.has('KeyD') || this.heldKeys.has('ArrowRight')) keyAxis += 1;
    if (keyAxis !== 0) return keyAxis;

    // Edge scroll only for desktop mouse directly over open canvas (not HUD) and not dragging
    if (!this.pointerOnCanvas || !this.pointerIsMouse || this.isDragging || this.primaryPointerId !== null) {
      return 0;
    }

    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= EDGE_SCROLL_ZONE_PX * 3) return 0;

    if (this.pointerScreenY < HUD_TOP_SAFE_PX || this.pointerScreenY > rect.height - HUD_BOTTOM_SAFE_PX) {
      return 0;
    }

    if (this.pointerScreenX < EDGE_SCROLL_ZONE_PX) {
      const ratio = 1 - Math.max(0, this.pointerScreenX) / EDGE_SCROLL_ZONE_PX;
      return -(0.35 + 0.65 * ratio);
    }

    if (this.pointerScreenX > rect.width - EDGE_SCROLL_ZONE_PX) {
      const distFromEdge = Math.max(0, rect.width - this.pointerScreenX);
      const ratio = 1 - distFromEdge / EDGE_SCROLL_ZONE_PX;
      return 0.35 + 0.65 * ratio;
    }

    return 0;
  }

  public destroy(): void {
    this.canvas.classList.remove('is-dragging', 'is-targeting-spell');
    this.canvas.removeEventListener('pointerdown', this.onPointerDownBound);
    this.canvas.removeEventListener('pointermove', this.onPointerMoveBound);
    this.canvas.removeEventListener('pointerup', this.onPointerUpBound);
    this.canvas.removeEventListener('pointercancel', this.onPointerCancelBound);
    this.canvas.removeEventListener('pointerleave', this.onPointerLeaveBound);
    this.canvas.removeEventListener('wheel', this.onWheelBound);
    this.canvas.removeEventListener('contextmenu', this.onContextMenuBound);

    window.removeEventListener('pointermove', this.onWindowPointerMoveBound);
    window.removeEventListener('keydown', this.onKeyDownBound);
    window.removeEventListener('keyup', this.onKeyUpBound);
    window.removeEventListener('blur', this.onWindowBlurBound);

    this.heldKeys.clear();
    this.activePointers.clear();
  }

  private toCanvasLocal(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: clientX - rect.left,
      y: clientY - rect.top,
    };
  }

  private handlePointerDown(e: PointerEvent): void {
    this.callbacks.onUserGesture();

    // Right click cancels armed spell immediately
    if (e.button === 2) {
      if (this.targetingSpellId) {
        e.preventDefault();
        this.callbacks.onCancelSpell();
      }
      return;
    }

    // Only primary button (0) or touch starts pan / cast
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const local = this.toCanvasLocal(e.clientX, e.clientY);
    this.pointerScreenX = local.x;
    this.pointerScreenY = local.y;
    this.hasPointerPosition = true;
    this.pointerOnCanvas = true;
    this.pointerIsMouse = e.pointerType === 'mouse';

    this.activePointers.set(e.pointerId, { x: local.x, y: local.y });

    try {
      this.canvas.setPointerCapture(e.pointerId);
    } catch {
      // Ignore synthetic events without active pointer capture support
    }

    if (this.activePointers.size === 1) {
      this.primaryPointerId = e.pointerId;
      this.pointerDownX = local.x;
      this.pointerDownY = local.y;
      this.lastPointerX = local.x;
      this.isDragging = false;
      this.lastPinchDist = null;
    } else if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      this.lastPinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      this.isDragging = true;
    }

    if (this.targetingSpellId) {
      const world = this.camera.screenToWorld(local.x, local.y);
      this.reticleWorldX = this.clampToLane(world.x);
    }
  }

  private handlePointerMove(e: PointerEvent): void {
    const local = this.toCanvasLocal(e.clientX, e.clientY);
    this.pointerScreenX = local.x;
    this.pointerScreenY = local.y;
    this.hasPointerPosition = true;
    this.pointerOnCanvas = true;
    this.pointerIsMouse = e.pointerType === 'mouse';

    if (this.targetingSpellId) {
      const world = this.camera.screenToWorld(local.x, local.y);
      this.reticleWorldX = this.clampToLane(world.x);
    }

    if (!this.activePointers.has(e.pointerId)) return;
    this.activePointers.set(e.pointerId, { x: local.x, y: local.y });

    // Two-finger pinch zoom on touch devices
    if (this.activePointers.size === 2) {
      const pts = Array.from(this.activePointers.values());
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
      const midX = (pts[0].x + pts[1].x) * 0.5;
      if (this.lastPinchDist !== null && Math.abs(dist - this.lastPinchDist) > 1.5) {
        const deltaZoom = (dist - this.lastPinchDist) * 0.003;
        this.camera.zoomAt(deltaZoom, midX);
      }
      this.lastPinchDist = dist;
      return;
    }

    // Single pointer drag pan
    if (e.pointerId === this.primaryPointerId) {
      const totalDist = Math.hypot(local.x - this.pointerDownX, local.y - this.pointerDownY);
      if (!this.isDragging && totalDist >= DRAG_THRESHOLD_PX) {
        this.isDragging = true;
        this.canvas.classList.add('is-dragging');
      }

      if (this.isDragging) {
        const dx = local.x - this.lastPointerX;
        if (dx !== 0) {
          this.camera.panByScreenDelta(dx);
        }
      }

      this.lastPointerX = local.x;
    }
  }

  private handlePointerUp(e: PointerEvent): void {
    const local = this.toCanvasLocal(e.clientX, e.clientY);
    const wasPrimary = e.pointerId === this.primaryPointerId;
    const wasDragging = this.isDragging;

    this.activePointers.delete(e.pointerId);
    try {
      if (this.canvas.hasPointerCapture(e.pointerId)) {
        this.canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Safe fallback
    }

    if (this.activePointers.size < 2) {
      this.lastPinchDist = null;
    }

    if (wasPrimary) {
      this.primaryPointerId = null;
      this.isDragging = false;
      this.canvas.classList.remove('is-dragging');

      // Cast armed spell OR interact with world signposts/tower pads on crisp click/tap
      if (!wasDragging && (e.button === 0 || e.pointerType !== 'mouse')) {
        const world = this.camera.screenToWorld(local.x, local.y);
        if (this.targetingSpellId) {
          const worldX = this.clampToLane(world.x);
          this.reticleWorldX = worldX;
          this.callbacks.onCastSpellAt(worldX);
        } else {
          this.callbacks.onCanvasClickWorld?.(world.x, world.y, e.clientX, e.clientY);
        }
      }
    }
  }

  private handlePointerCancel(e: PointerEvent): void {
    this.activePointers.delete(e.pointerId);
    if (e.pointerId === this.primaryPointerId) {
      this.primaryPointerId = null;
      this.isDragging = false;
      this.canvas.classList.remove('is-dragging');
    }
    if (this.activePointers.size < 2) {
      this.lastPinchDist = null;
    }
  }

  private handlePointerLeave(): void {
    if (this.primaryPointerId === null) {
      this.pointerOnCanvas = false;
    }
  }

  private handleWindowPointerMove(e: PointerEvent): void {
    // Disable edge-scrolling immediately when mouse moves over HUD / modal controls
    if (e.target !== this.canvas && this.primaryPointerId === null) {
      this.pointerOnCanvas = false;
    }
  }

  private handleWheel(e: WheelEvent): void {
    e.preventDefault();
    this.callbacks.onUserGesture();
    const local = this.toCanvasLocal(e.clientX, e.clientY);
    const direction = e.deltaY < 0 ? 1 : -1;
    this.camera.zoomAt(direction * WHEEL_ZOOM_STEP, local.x);
  }

  private handleContextMenu(e: MouseEvent): void {
    e.preventDefault();
    if (this.targetingSpellId) {
      this.callbacks.onCancelSpell();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    this.callbacks.onUserGesture();

    if (e.code === 'F9') {
      e.preventDefault();
      if (!e.repeat) this.callbacks.onToggleDebug();
      return;
    }

    if (e.code === 'Escape') {
      e.preventDefault();
      if (!e.repeat) {
        if (this.targetingSpellId) {
          this.callbacks.onCancelSpell();
        } else {
          this.callbacks.onTogglePause();
        }
      }
      return;
    }

    if (isEditableTarget(e.target)) return;

    // Track continuous horizontal pan keys
    if (e.code === 'KeyA' || e.code === 'KeyD' || e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      this.heldKeys.add(e.code);
      return;
    }

    if (e.repeat) return;

    // Unit production hotkeys 1..6
    const trainIndex = TRAIN_KEY_MAP[e.code];
    if (trainIndex !== undefined) {
      e.preventDefault();
      this.callbacks.onTrainHotkey(trainIndex);
      return;
    }

    // Spell selection hotkeys Q/W/E/R/T
    const spellIndex = SPELL_KEY_MAP[e.code];
    if (spellIndex !== undefined) {
      e.preventDefault();
      this.callbacks.onSpellHotkey(spellIndex);
      return;
    }

    switch (e.code) {
      case 'Tab':
        e.preventDefault();
        this.callbacks.onToggleTech();
        break;
      case 'Space':
        e.preventDefault();
        this.callbacks.onSnapFrontline();
        break;
      case 'Home':
        e.preventDefault();
        this.callbacks.onSnapOwnBase();
        break;
      case 'End':
        e.preventDefault();
        this.callbacks.onSnapEnemyBase();
        break;
      case 'KeyP':
        e.preventDefault();
        this.callbacks.onTogglePause();
        break;
      default:
        break;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.heldKeys.delete(e.code);
  }

  private handleWindowBlur(): void {
    this.heldKeys.clear();
    this.activePointers.clear();
    this.primaryPointerId = null;
    this.isDragging = false;
    this.pointerOnCanvas = false;
    this.canvas.classList.remove('is-dragging');
  }
}
