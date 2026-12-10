import * as THREE from 'three';

const DEFAULT_YAW = Math.PI * 0.25;
const DEFAULT_PITCH = 0.62;
const DEFAULT_RADIUS = 16.5;
const DEFAULT_TARGET = new THREE.Vector3(0, 2.2, 0);

const MIN_PITCH = 0.14;
const MAX_PITCH = Math.PI * 0.47;
const MIN_RADIUS = 5.5;
const MAX_RADIUS = 34.0;
const PAN_LIMIT = 10.0;
const MAX_TARGET_Y = 14.0;

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

export class PolyBridgeCamera {
  constructor(camera, domElement, options = {}) {
    this.camera = camera;
    this.domElement = domElement;
    this.onQuickRightClick = options.onQuickRightClick || null;
    this.onQuickLeftClick = options.onQuickLeftClick || null;
    this.enableKeyboard = options.enableKeyboard !== false;
    this.allowLeftOrbit = Boolean(options.allowLeftOrbit);
    this.canKeyboardPan = typeof options.canKeyboardPan === 'function' ? options.canKeyboardPan : null;

    // Desired (target) spherical state
    this.desiredYaw = DEFAULT_YAW;
    this.desiredPitch = DEFAULT_PITCH;
    this.desiredRadius = DEFAULT_RADIUS;
    this.desiredTarget = DEFAULT_TARGET.clone();

    // Smoothed current spherical state
    this.yaw = DEFAULT_YAW;
    this.pitch = DEFAULT_PITCH;
    this.radius = DEFAULT_RADIUS;
    this.target = DEFAULT_TARGET.clone();

    this.damping = 12.0;

    // Pointer / drag state
    this._dragMode = null; // 'orbit' | 'pan' | null
    this._activePointerId = null;
    this._lastX = 0;
    this._lastY = 0;

    // Right-click & Left-click quick tap detection
    this._rightDownTime = 0;
    this._rightStartX = 0;
    this._rightStartY = 0;
    this._rightMovedDist = 0;
    this._rightWasShift = false;
    this._leftDownTime = 0;
    this._leftStartX = 0;
    this._leftStartY = 0;
    this._leftMovedDist = 0;

    // Multi-touch state
    this._touches = new Map();
    this._lastPinchDist = 0;
    this._lastTouchCenter = null;

    // Keyboard state
    this._keys = new Set();

    // Reusable vectors
    this._forward = new THREE.Vector3();
    this._right = new THREE.Vector3();

    this._bindEvents();
    this._applyCameraTransform();
  }

  _bindEvents() {
    this._onContextMenu = (e) => {
      e.preventDefault();
    };

    this._onPointerDown = (e) => {
      if (e.pointerType === 'touch') {
        this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._touches.size === 2) {
          this._initTwoFingerGesture();
        }
        return;
      }

      if (e.button === 2) {
        // Right mouse button: Shift+Right = pan, Right = orbit (or quick tap)
        this._rightDownTime = performance.now();
        this._rightStartX = e.clientX;
        this._rightStartY = e.clientY;
        this._rightMovedDist = 0;
        this._rightWasShift = e.shiftKey;
        this._dragMode = e.shiftKey ? 'pan' : 'orbit';
        this._activePointerId = e.pointerId;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        this.domElement.setPointerCapture?.(e.pointerId);
      } else if (e.button === 1) {
        // Middle mouse button: pan
        e.preventDefault();
        this._dragMode = 'pan';
        this._activePointerId = e.pointerId;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        this.domElement.setPointerCapture?.(e.pointerId);
      } else if (e.button === 0 && (e.altKey || this.allowLeftOrbit)) {
        // Alt + Left drag (or Left drag in preview): orbit (+ quick left tap callback)
        this._leftDownTime = performance.now();
        this._leftStartX = e.clientX;
        this._leftStartY = e.clientY;
        this._leftMovedDist = 0;
        this._dragMode = 'orbit';
        this._activePointerId = e.pointerId;
        this._lastX = e.clientX;
        this._lastY = e.clientY;
        this.domElement.setPointerCapture?.(e.pointerId);
      }
    };

    this._onPointerMove = (e) => {
      if (e.pointerType === 'touch') {
        if (!this._touches.has(e.pointerId)) return;
        this._touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (this._touches.size === 2) {
          this._handleTwoFingerMove();
        }
        return;
      }

      if (!this._dragMode || e.pointerId !== this._activePointerId) return;

      const dx = e.clientX - this._lastX;
      const dy = e.clientY - this._lastY;
      this._lastX = e.clientX;
      this._lastY = e.clientY;

      if (this._rightDownTime > 0) {
        this._rightMovedDist = Math.hypot(
          e.clientX - this._rightStartX,
          e.clientY - this._rightStartY
        );
      }
      if (this._leftDownTime > 0) {
        this._leftMovedDist = Math.hypot(
          e.clientX - this._leftStartX,
          e.clientY - this._leftStartY
        );
      }

      if (this._dragMode === 'orbit') {
        this.desiredYaw -= dx * 0.0075;
        this.desiredPitch = THREE.MathUtils.clamp(
          this.desiredPitch + dy * 0.0065,
          MIN_PITCH,
          MAX_PITCH
        );
      } else if (this._dragMode === 'pan') {
        this._panByPixels(dx, dy);
      }
    };

    this._onPointerUp = (e) => {
      if (e.pointerType === 'touch') {
        this._touches.delete(e.pointerId);
        if (this._touches.size < 2) {
          this._lastPinchDist = 0;
          this._lastTouchCenter = null;
        }
        return;
      }

      if (e.pointerId === this._activePointerId) {
        if (e.button === 2 && this._rightDownTime > 0 && !this._rightWasShift) {
          const elapsed = performance.now() - this._rightDownTime;
          if (elapsed < 160 && this._rightMovedDist < 5) {
            this.onQuickRightClick?.(e);
          }
        }
        if (e.button === 0 && this._leftDownTime > 0 && this.allowLeftOrbit) {
          const elapsed = performance.now() - this._leftDownTime;
          if (elapsed < 220 && this._leftMovedDist < 6) {
            this.onQuickLeftClick?.(e);
          }
        }
        this._dragMode = null;
        this._activePointerId = null;
        this._rightDownTime = 0;
        this._leftDownTime = 0;
        this.domElement.releasePointerCapture?.(e.pointerId);
      }
    };

    this._onWheel = (e) => {
      e.preventDefault();
      const factor = Math.exp(e.deltaY * 0.0012);
      this.desiredRadius = THREE.MathUtils.clamp(
        this.desiredRadius * factor,
        MIN_RADIUS,
        MAX_RADIUS
      );
    };

    this._onKeyDown = (e) => {
      if (isTypingTarget(e.target)) return;
      const code = e.code;
      if (code === 'Space' || code === 'Home') {
        e.preventDefault();
        this.reset();
        return;
      }
      if (code === 'Equal' || code === 'NumpadAdd') {
        this.desiredRadius = THREE.MathUtils.clamp(
          this.desiredRadius * 0.88,
          MIN_RADIUS,
          MAX_RADIUS
        );
        return;
      }
      if (code === 'Minus' || code === 'NumpadSubtract') {
        this.desiredRadius = THREE.MathUtils.clamp(
          this.desiredRadius * 1.14,
          MIN_RADIUS,
          MAX_RADIUS
        );
        return;
      }
      this._keys.add(code);
    };

    this._onKeyUp = (e) => {
      this._keys.delete(e.code);
    };

    this._onBlur = () => {
      this._keys.clear();
      this._dragMode = null;
      this._activePointerId = null;
      this._touches.clear();
    };

    this.domElement.addEventListener('contextmenu', this._onContextMenu);
    this.domElement.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    this.domElement.addEventListener('wheel', this._onWheel, { passive: false });
    if (this.enableKeyboard) {
      window.addEventListener('keydown', this._onKeyDown);
      window.addEventListener('keyup', this._onKeyUp);
    }
    window.addEventListener('blur', this._onBlur);
  }

  _initTwoFingerGesture() {
    const pts = Array.from(this._touches.values());
    this._lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    this._lastTouchCenter = {
      x: (pts[0].x + pts[1].x) * 0.5,
      y: (pts[0].y + pts[1].y) * 0.5,
    };
  }

  _handleTwoFingerMove() {
    const pts = Array.from(this._touches.values());
    const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    const center = {
      x: (pts[0].x + pts[1].x) * 0.5,
      y: (pts[0].y + pts[1].y) * 0.5,
    };

    if (this._lastPinchDist > 1 && dist > 1) {
      const ratio = this._lastPinchDist / dist;
      this.desiredRadius = THREE.MathUtils.clamp(
        this.desiredRadius * ratio,
        MIN_RADIUS,
        MAX_RADIUS
      );
    }

    if (this._lastTouchCenter) {
      const dx = center.x - this._lastTouchCenter.x;
      const dy = center.y - this._lastTouchCenter.y;
      this.desiredYaw -= dx * 0.006;
      this.desiredPitch = THREE.MathUtils.clamp(
        this.desiredPitch + dy * 0.005,
        MIN_PITCH,
        MAX_PITCH
      );
    }

    this._lastPinchDist = dist;
    this._lastTouchCenter = center;
  }

  _panByPixels(dx, dy) {
    const scale = this.desiredRadius * 0.0018;
    // Right vector in XZ plane
    this._right.set(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
    // Forward vector in XZ plane (away from camera)
    this._forward.set(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));

    this.desiredTarget.addScaledVector(this._right, -dx * scale);
    this.desiredTarget.addScaledVector(this._forward, dy * scale);
    this._clampTarget();
  }

  _clampTarget() {
    this.desiredTarget.x = THREE.MathUtils.clamp(
      this.desiredTarget.x,
      -PAN_LIMIT,
      PAN_LIMIT
    );
    this.desiredTarget.z = THREE.MathUtils.clamp(
      this.desiredTarget.z,
      -PAN_LIMIT,
      PAN_LIMIT
    );
    this.desiredTarget.y = THREE.MathUtils.clamp(
      this.desiredTarget.y,
      0,
      MAX_TARGET_Y
    );
  }

  update(dt = 0.016) {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);

    // Keyboard continuous controls
    if (this._keys.size > 0) {
      const orbitSpeed = 1.9 * safeDt;
      const panSpeed = this.desiredRadius * 0.65 * safeDt;

      if (this._keys.has('KeyQ')) this.desiredYaw -= orbitSpeed;
      if (this._keys.has('KeyE')) this.desiredYaw += orbitSpeed;

      const allowPan = this.canKeyboardPan ? this.canKeyboardPan() : true;
      if (allowPan) {
        this._right.set(Math.cos(this.desiredYaw), 0, -Math.sin(this.desiredYaw));
        this._forward.set(-Math.sin(this.desiredYaw), 0, -Math.cos(this.desiredYaw));

        if (this._keys.has('KeyW') || this._keys.has('ArrowUp')) {
          this.desiredTarget.addScaledVector(this._forward, panSpeed);
        }
        if (this._keys.has('KeyS') || this._keys.has('ArrowDown')) {
          this.desiredTarget.addScaledVector(this._forward, -panSpeed);
        }
        if (this._keys.has('KeyA') || this._keys.has('ArrowLeft')) {
          this.desiredTarget.addScaledVector(this._right, -panSpeed);
        }
        if (this._keys.has('KeyD') || this._keys.has('ArrowRight')) {
          this.desiredTarget.addScaledVector(this._right, panSpeed);
        }
      }
      this._clampTarget();
    }

    const alpha = 1 - Math.exp(-this.damping * safeDt);
    this.yaw += (this.desiredYaw - this.yaw) * alpha;
    this.pitch += (this.desiredPitch - this.pitch) * alpha;
    this.radius += (this.desiredRadius - this.radius) * alpha;
    this.target.lerp(this.desiredTarget, alpha);

    this._applyCameraTransform();
  }

  _applyCameraTransform() {
    const cosPitch = Math.cos(this.pitch);
    const x = this.target.x + this.radius * cosPitch * Math.sin(this.yaw);
    const y = this.target.y + this.radius * Math.sin(this.pitch);
    const z = this.target.z + this.radius * cosPitch * Math.cos(this.yaw);

    this.camera.position.set(x, y, z);
    this.camera.lookAt(this.target);
  }

  reset() {
    this.desiredYaw = DEFAULT_YAW;
    this.desiredPitch = DEFAULT_PITCH;
    this.desiredRadius = DEFAULT_RADIUS;
    this.desiredTarget.copy(DEFAULT_TARGET);
  }

  frameBounds(minY = 0, maxY = 5) {
    const lo = Number.isFinite(minY) ? minY : 0;
    const hi = Number.isFinite(maxY) ? Math.max(lo + 1, maxY) : 5;
    const midY = (lo + hi) * 0.5;
    const span = hi - lo;

    this.desiredTarget.set(0, THREE.MathUtils.clamp(midY, 0, MAX_TARGET_Y), 0);
    this.desiredRadius = THREE.MathUtils.clamp(
      span * 2.1 + 8.5,
      MIN_RADIUS + 2,
      MAX_RADIUS - 4
    );
    this.desiredPitch = 0.52;
  }

  dispose() {
    this.domElement.removeEventListener('contextmenu', this._onContextMenu);
    this.domElement.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this.domElement.removeEventListener('wheel', this._onWheel);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this._keys.clear();
    this._touches.clear();
  }
}
