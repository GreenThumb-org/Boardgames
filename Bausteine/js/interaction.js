import * as THREE from 'three';
import {
  STUD_SIZE,
  normalizeRot,
  getBrickDims,
  rotateAnchorIndex,
  isInsideGrid,
  findDropY,
} from './bricks.js';

const DRAG_THRESHOLD_PX = 4;

function findBrickId(object) {
  let cur = object;
  while (cur) {
    if (cur.userData && cur.userData.brickId) {
      return cur.userData.brickId;
    }
    cur = cur.parent;
  }
  return null;
}

function getWorldNormal(hit, target) {
  if (!hit.face) return target.set(0, 1, 0);
  target.copy(hit.face.normal);
  const normalMatrix = new THREE.Matrix3().getNormalMatrix(hit.object.matrixWorld);
  return target.applyMatrix3(normalMatrix).normalize();
}

export class BrickInteraction {
  constructor({ camera, domElement, engine, scene, onMutate, onSfx, onAnchorChange }) {
    this.camera = camera;
    this.domElement = domElement;
    this.engine = engine;
    this.scene = scene;
    this.onMutate = onMutate || null;
    this.onSfx = onSfx || null;
    this.onAnchorChange = onAnchorChange || null;

    this.enabled = true;
    this.selectedId = null;

    // Active drag state:
    // { mode: 'spawn' | 'move', id?, type, color, rot, ghost, valid, pointerId, startX, startY, activated }
    this._drag = null;
    this._lastClientX = 0;
    this._lastClientY = 0;

    this._raycaster = new THREE.Raycaster();
    this._ndc = new THREE.Vector2();
    this._groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._planeHit = new THREE.Vector3();
    this._normal = new THREE.Vector3();

    this._bindEvents();
  }

  _bindEvents() {
    this._onPointerDown = (e) => {
      if (!this.enabled) return;
      // Ignore non-left click or Alt+Left (camera orbit)
      if (e.button !== 0 || e.altKey) return;
      if (this._drag) return;

      this._lastClientX = e.clientX;
      this._lastClientY = e.clientY;

      const hitBrickId = this._pickPlacedBrick(e.clientX, e.clientY);
      if (hitBrickId) {
        const brick = this.engine.getBrickById(hitBrickId);
        if (!brick) return;

        this.selectedId = brick.id;
        this.scene.setSelectedBrick?.(brick.id);

        this._drag = {
          mode: 'move',
          id: brick.id,
          type: brick.type,
          color: brick.color,
          rot: brick.rot,
          anchorIdx: 0,
          ghost: null,
          valid: false,
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          activated: false,
        };
      } else {
        this.selectedId = null;
        this.scene.setSelectedBrick?.(null);
      }
    };

    this._onPointerMove = (e) => {
      if (!this.enabled || !this._drag) return;
      if (this._drag.pointerId !== null && e.pointerId !== this._drag.pointerId) {
        return;
      }

      this._lastClientX = e.clientX;
      this._lastClientY = e.clientY;

      if (!this._drag.activated) {
        const dist = Math.hypot(
          e.clientX - this._drag.startX,
          e.clientY - this._drag.startY
        );
        if (dist < DRAG_THRESHOLD_PX) return;
        this._drag.activated = true;
        this.onSfx?.('pickup');
      }

      this._updateGhostAt(e.clientX, e.clientY);
    };

    this._onPointerUp = (e) => {
      if (!this._drag) return;
      if (this._drag.pointerId !== null && e.pointerId !== this._drag.pointerId) {
        return;
      }

      const drag = this._drag;
      this._drag = null;
      this.scene.setGhost?.(null);
      this.onAnchorChange?.(0, 0);

      if (!this.enabled) return;

      if (drag.mode === 'spawn') {
        this._updateGhostForDrag(drag, e.clientX, e.clientY);
        if (drag.ghost && drag.valid) {
          const res = this.engine.placeBrick(drag.ghost);
          if (res.ok) {
            this.selectedId = res.brick.id;
            this.scene.setSelectedBrick?.(res.brick.id);
            this.onSfx?.('snap');
            this.onMutate?.();
          } else {
            this.onSfx?.('error');
          }
        } else if (this._isInsideCanvas(e.clientX, e.clientY)) {
          this.onSfx?.('error');
        }
        return;
      }

      // mode === 'move'
      if (!drag.activated) {
        // Simple click: keep brick selected for R / Delete
        return;
      }

      this._updateGhostForDrag(drag, e.clientX, e.clientY);
      if (!drag.ghost || !isInsideGrid(drag.ghost)) {
        // Dropped off-grid -> delete brick
        const res = this.engine.removeBrick(drag.id);
        if (res.ok) {
          this.selectedId = null;
          this.scene.setSelectedBrick?.(null);
          this.onSfx?.('undo');
          this.onMutate?.();
        }
        return;
      }

      if (drag.valid) {
        const res = this.engine.moveBrick(drag.id, {
          x: drag.ghost.x,
          y: drag.ghost.y,
          z: drag.ghost.z,
          rot: drag.ghost.rot,
        });
        if (res.ok) {
          this.onSfx?.('snap');
          this.onMutate?.();
        } else {
          this.onSfx?.('error');
        }
      } else {
        this.onSfx?.('error');
      }
    };

    this.domElement.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
  }

  startSpawnDrag(type, color, pointerEvent = null) {
    if (!this.enabled) return;
    this.selectedId = null;
    this.scene.setSelectedBrick?.(null);

    const clientX = pointerEvent?.clientX ?? this._lastClientX;
    const clientY = pointerEvent?.clientY ?? this._lastClientY;
    this._lastClientX = clientX;
    this._lastClientY = clientY;

    this._drag = {
      mode: 'spawn',
      id: null,
      type,
      color,
      rot: 0,
      anchorIdx: 0,
      ghost: null,
      valid: false,
      pointerId: pointerEvent?.pointerId ?? null,
      startX: clientX,
      startY: clientY,
      activated: true,
    };

    const { w, d } = getBrickDims(type, 0);
    this.onAnchorChange?.(0, w * d);
    this.onSfx?.('pickup');
    if (pointerEvent) {
      this._updateGhostAt(clientX, clientY);
    }
  }

  isHolding() {
    return Boolean(this._drag && this._drag.activated);
  }

  cycleAnchor(delta = 1) {
    if (!this.enabled || !this._drag || !this._drag.activated) return false;
    const { w, d } = getBrickDims(this._drag.type, this._drag.rot);
    const total = Math.max(1, w * d);
    this._drag.anchorIdx = ((this._drag.anchorIdx || 0) + delta + total * 4) % total;
    this._updateGhostAt(this._lastClientX, this._lastClientY);
    this.onAnchorChange?.(this._drag.anchorIdx, total);
    this.onSfx?.('rotate');
    return true;
  }

  rotateHeld(delta = 90) {
    if (!this.enabled) return false;

    if (this._drag && this._drag.activated) {
      const oldRot = this._drag.rot;
      this._drag.anchorIdx = rotateAnchorIndex(this._drag.type, oldRot, this._drag.anchorIdx, delta);
      this._drag.rot = normalizeRot(oldRot + delta);
      const { w, d } = getBrickDims(this._drag.type, this._drag.rot);
      const total = Math.max(1, w * d);
      this._updateGhostAt(this._lastClientX, this._lastClientY);
      this.onAnchorChange?.(this._drag.anchorIdx, total);
      this.onSfx?.('rotate');
      return true;
    }

    if (this.selectedId) {
      const res = this.engine.rotateBrick(this.selectedId, delta);
      if (res.ok) {
        this.onSfx?.('rotate');
        this.onMutate?.();
        return true;
      }
      this.onSfx?.('error');
      return false;
    }

    return false;
  }

  cancelOrDeleteHeld() {
    if (!this.enabled) return false;

    if (this._drag) {
      const drag = this._drag;
      this._drag = null;
      this.scene.setGhost?.(null);
      this.onAnchorChange?.(0, 0);

      if (drag.mode === 'move' && drag.id) {
        const res = this.engine.removeBrick(drag.id);
        this.selectedId = null;
        this.scene.setSelectedBrick?.(null);
        if (res.ok) {
          this.onSfx?.('undo');
          this.onMutate?.();
        }
      }
      return true;
    }

    if (this.selectedId) {
      const id = this.selectedId;
      const res = this.engine.removeBrick(id);
      this.selectedId = null;
      this.scene.setSelectedBrick?.(null);
      if (res.ok) {
        this.onSfx?.('undo');
        this.onMutate?.();
        return true;
      }
    }

    return false;
  }

  setEnabled(bool) {
    this.enabled = Boolean(bool);
    if (!this.enabled) {
      this._drag = null;
      this.selectedId = null;
      this.scene.setGhost?.(null);
      this.scene.setSelectedBrick?.(null);
    }
  }

  _isInsideCanvas(clientX, clientY) {
    const rect = this.domElement.getBoundingClientRect();
    return (
      clientX >= rect.left &&
      clientX <= rect.right &&
      clientY >= rect.top &&
      clientY <= rect.bottom
    );
  }

  _setRayFromClient(clientX, clientY) {
    const rect = this.domElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    this._ndc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    this._ndc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    this._raycaster.setFromCamera(this._ndc, this.camera);
    return true;
  }

  _pickPlacedBrick(clientX, clientY) {
    if (!this._setRayFromClient(clientX, clientY)) return null;
    const pickables = this.scene.getPickableObjects?.() || [];
    if (pickables.length === 0) return null;

    const hits = this._raycaster.intersectObjects(pickables, true);
    if (hits.length === 0) return null;

    let firstBrickId = null;
    let firstTopCapBrickId = null;

    for (let i = 0; i < hits.length; i++) {
      const hit = hits[i];
      const brickId = findBrickId(hit.object);
      if (!brickId) continue;

      if (!firstBrickId) {
        firstBrickId = brickId;
      }

      const isTopCap =
        Boolean(hit.object.userData?.isTopCap) ||
        getWorldNormal(hit, this._normal).y > 0.65;

      if (isTopCap) {
        firstTopCapBrickId = brickId;
        break;
      }
    }

    return firstTopCapBrickId || firstBrickId;
  }

  _updateGhostAt(clientX, clientY) {
    if (!this._drag) return;
    this._updateGhostForDrag(this._drag, clientX, clientY);
    this.scene.setGhost?.(this._drag.ghost, this._drag.valid, this._drag.anchorStud || null);
  }

  _updateGhostForDrag(drag, clientX, clientY) {
    if (!this._setRayFromClient(clientX, clientY)) {
      drag.ghost = null;
      drag.valid = false;
      return;
    }

    const excludeId = drag.mode === 'move' ? drag.id : null;
    const pickables = this.scene.getPickableObjects?.() || [];
    const hits = pickables.length
      ? this._raycaster.intersectObjects(pickables, true)
      : [];

    let wx = null;
    let wz = null;
    let minY = 0;

    // Prioritize hitting another placed brick (especially its top surface)
    let brickHit = null;
    for (let i = 0; i < hits.length; i++) {
      const h = hits[i];
      const bId = findBrickId(h.object);
      if (bId && bId !== excludeId) {
        brickHit = { hit: h, brickId: bId };
        break;
      }
    }

    if (brickHit) {
      const { hit, brickId } = brickHit;
      const targetBrick = this.engine.getBrickById(brickId);
      const isTop =
        Boolean(hit.object.userData?.isTopCap) ||
        getWorldNormal(hit, this._normal).y > 0.65;

      if (isTop) {
        wx = hit.point.x;
        wz = hit.point.z;
        minY = targetBrick ? targetBrick.y + 1 : 1;
      } else {
        const n = getWorldNormal(hit, this._normal);
        wx = hit.point.x + n.x * 0.5 * STUD_SIZE;
        wz = hit.point.z + n.z * 0.5 * STUD_SIZE;
        minY = targetBrick ? targetBrick.y : 0;
      }
    } else {
      // Fall back to baseplate or mathematical y=0 plane
      const baseplate = this.scene.getBaseplateMesh?.();
      const baseHit = baseplate
        ? hits.find((h) => h.object === baseplate)
        : null;

      if (baseHit) {
        wx = baseHit.point.x;
        wz = baseHit.point.z;
        minY = 0;
      } else if (this._raycaster.ray.intersectPlane(this._groundPlane, this._planeHit)) {
        wx = this._planeHit.x;
        wz = this._planeHit.z;
        minY = 0;
      }
    }

    if (wx === null || wz === null) {
      drag.ghost = null;
      drag.valid = false;
      return;
    }

    const { w, d } = getBrickDims(drag.type, drag.rot);
    const totalStuds = Math.max(1, w * d);
    const aIdx = ((drag.anchorIdx || 0) % totalStuds + totalStuds) % totalStuds;
    const ax = aIdx % w;
    const az = Math.floor(aIdx / w);

    // Lock the brick's active anchor stud directly onto the hovered stud cell!
    const targetStudX = Math.floor(wx / STUD_SIZE);
    const targetStudZ = Math.floor(wz / STUD_SIZE);
    const gx = targetStudX - ax;
    const gz = targetStudZ - az;

    const occupied = this.engine.getOccupiedSet(excludeId);
    const gy = findDropY(drag.type, gx, gz, drag.rot, occupied, minY);

    const ghost = {
      type: drag.type,
      color: drag.color,
      x: gx,
      y: gy,
      z: gz,
      rot: drag.rot,
    };

    drag.ghost = ghost;
    drag.anchorStud = { x: targetStudX, z: targetStudZ, idx: aIdx, total: totalStuds };
    drag.valid = this.engine.canPlace(ghost, excludeId);
  }

  dispose() {
    this.domElement.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
    this._drag = null;
    this.selectedId = null;
  }
}
