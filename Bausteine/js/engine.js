import {
  BRICK_TYPES,
  normalizeRot,
  getOccupiedCells,
  cellKey,
  isInsideGrid,
  hasOverlap,
} from './bricks.js';
import { getBlueprintById, getBlueprintTargetCells } from './blueprints.js';
import { BuildHistory } from './history.js';

const VALID_PHASES = new Set(['lobby', 'countdown', 'building', 'inspect']);

export class BausteineEngine {
  constructor() {
    this.bricks = new Map();
    this.nextId = 1;
    this.history = new BuildHistory(100);
    this.blueprint = null;
    this.targetCells = new Map();
    this.phase = 'lobby';
    this.startedAt = null;
    this.finishedAt = null;
  }

  loadBlueprint(bpOrId) {
    const bp =
      typeof bpOrId === 'string'
        ? getBlueprintById(bpOrId)
        : bpOrId || getBlueprintById('carrot');
    this.bricks.clear();
    this.history.clear();
    this.nextId = 1;
    this.blueprint = bp;
    this.targetCells = getBlueprintTargetCells(bp);
    this.phase = 'building';
    this.startedAt = Date.now();
    this.finishedAt = null;
    return this.blueprint;
  }

  setPhase(phase) {
    if (VALID_PHASES.has(phase)) {
      this.phase = phase;
    }
    return this.phase;
  }

  getBricks() {
    const out = [];
    for (const b of this.bricks.values()) {
      out.push({ ...b });
    }
    return out;
  }

  getBrickById(id) {
    const b = this.bricks.get(id);
    return b ? { ...b } : null;
  }

  getOccupiedSet(excludeId = null) {
    const set = new Set();
    for (const b of this.bricks.values()) {
      if (excludeId !== null && b.id === excludeId) continue;
      for (const c of getOccupiedCells(b)) {
        set.add(cellKey(c.x, c.y, c.z));
      }
    }
    return set;
  }

  canPlace(brick, excludeId = null) {
    if (!brick || !BRICK_TYPES[brick.type]) return false;
    const candidate = {
      type: brick.type,
      x: brick.x,
      y: brick.y,
      z: brick.z,
      rot: normalizeRot(brick.rot || 0),
    };
    if (!isInsideGrid(candidate)) return false;
    const occupied = this.getOccupiedSet(excludeId);
    return !hasOverlap(candidate, occupied);
  }

  placeBrick({ type, color, x, y, z, rot = 0 }) {
    const normalized = {
      type,
      color,
      x,
      y,
      z,
      rot: normalizeRot(rot),
    };
    if (!this.canPlace(normalized)) {
      return { ok: false, error: 'Ungültige Position oder Überlappung' };
    }
    const brick = {
      id: `b${this.nextId++}`,
      ...normalized,
    };
    this.bricks.set(brick.id, brick);
    this.history.push({ type: 'place', brick: { ...brick } });
    this._checkCompletionTimestamp();
    return { ok: true, brick: { ...brick } };
  }

  moveBrick(id, { x, y, z, rot }) {
    const existing = this.bricks.get(id);
    if (!existing) {
      return { ok: false, error: 'Baustein nicht gefunden' };
    }
    const nextRot = rot !== undefined ? normalizeRot(rot) : existing.rot;
    if (
      existing.x === x &&
      existing.y === y &&
      existing.z === z &&
      existing.rot === nextRot
    ) {
      return { ok: true, brick: { ...existing } };
    }
    const candidate = {
      ...existing,
      x,
      y,
      z,
      rot: nextRot,
    };
    if (!this.canPlace(candidate, id)) {
      return { ok: false, error: 'Ungültige Position oder Überlappung' };
    }
    const from = {
      x: existing.x,
      y: existing.y,
      z: existing.z,
      rot: existing.rot,
    };
    const to = { x, y, z, rot: nextRot };
    this.bricks.set(id, candidate);
    this.history.push({ type: 'move', id, from, to });
    this._checkCompletionTimestamp();
    return { ok: true, brick: { ...candidate } };
  }

  removeBrick(id) {
    const existing = this.bricks.get(id);
    if (!existing) {
      return { ok: false, error: 'Baustein nicht gefunden' };
    }
    this.bricks.delete(id);
    this.history.push({ type: 'remove', brick: { ...existing } });
    return { ok: true, removed: { ...existing } };
  }

  rotateBrick(id, delta = 90) {
    const existing = this.bricks.get(id);
    if (!existing) {
      return { ok: false, error: 'Baustein nicht gefunden' };
    }
    const toRot = normalizeRot(existing.rot + delta);
    if (toRot === existing.rot) {
      return { ok: true, brick: { ...existing } };
    }
    const candidate = { ...existing, rot: toRot };
    if (!this.canPlace(candidate, id)) {
      return { ok: false, error: 'Drehung blockiert' };
    }
    const fromRot = existing.rot;
    this.bricks.set(id, candidate);
    this.history.push({ type: 'rotate', id, fromRot, toRot });
    this._checkCompletionTimestamp();
    return { ok: true, brick: { ...candidate } };
  }

  undo() {
    const changed = this.history.undo(this);
    return { ok: changed, changed };
  }

  redo() {
    const changed = this.history.redo(this);
    if (changed) {
      this._checkCompletionTimestamp();
    }
    return { ok: changed, changed };
  }

  computeProgress() {
    const placedCells = new Map();
    for (const b of this.bricks.values()) {
      const colorHex = String(b.color).toLowerCase();
      for (const c of getOccupiedCells(b)) {
        placedCells.set(cellKey(c.x, c.y, c.z), colorHex);
      }
    }

    const totalCells = this.targetCells.size;
    let correctCells = 0;
    for (const [key, targetColor] of this.targetCells.entries()) {
      if (placedCells.get(key) === targetColor) {
        correctCells += 1;
      }
    }

    let extraCells = 0;
    for (const [key, placedColor] of placedCells.entries()) {
      const targetColor = this.targetCells.get(key);
      if (targetColor === undefined || targetColor !== placedColor) {
        extraCells += 1;
      }
    }

    const complete =
      totalCells > 0 && correctCells === totalCells && extraCells === 0;
    const rawPct =
      totalCells > 0 ? Math.round((correctCells / totalCells) * 100) : 0;
    const pct = !complete && rawPct >= 100 ? 99 : rawPct;

    return {
      pct,
      correctCells,
      totalCells,
      extraCells,
      placedCount: this.bricks.size,
      complete,
    };
  }

  getCompactBricks() {
    const out = [];
    for (const b of this.bricks.values()) {
      out.push([b.type, b.color, b.x, b.y, b.z, b.rot]);
    }
    return out;
  }

  loadCompactBricks(arr) {
    this.bricks.clear();
    this.history.clear();
    this.nextId = 1;
    if (!Array.isArray(arr)) return [];
    for (const item of arr) {
      if (!Array.isArray(item) || item.length < 6) continue;
      const [type, color, x, y, z, rot] = item;
      const candidate = {
        type,
        color,
        x,
        y,
        z,
        rot: normalizeRot(rot),
      };
      if (this.canPlace(candidate)) {
        const brick = { id: `b${this.nextId++}`, ...candidate };
        this.bricks.set(brick.id, brick);
      }
    }
    return this.getBricks();
  }

  // Internal non-recording mutators used by BuildHistory
  _rawInsert(brick) {
    if (!brick || !brick.id) return false;
    this.bricks.set(brick.id, { ...brick });
    return true;
  }

  _rawRemove(id) {
    return this.bricks.delete(id);
  }

  _rawUpdate(id, patch) {
    const existing = this.bricks.get(id);
    if (!existing) return false;
    this.bricks.set(id, { ...existing, ...patch });
    return true;
  }

  _checkCompletionTimestamp() {
    if (this.finishedAt === null && this.phase === 'building') {
      const prog = this.computeProgress();
      if (prog.complete) {
        this.finishedAt = Date.now();
      }
    }
  }
}
