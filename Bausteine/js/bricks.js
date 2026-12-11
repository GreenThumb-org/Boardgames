export const STUD_SIZE = 1.0;
export const BRICK_H = 0.96;
export const GRID_HALF = 6;
export const MAX_HEIGHT = 16;

export const BRICK_TYPES = {
  '1x1': { w: 1, d: 1, label: '1×1' },
  '1x2': { w: 1, d: 2, label: '1×2' },
  '1x3': { w: 1, d: 3, label: '1×3' },
  '1x4': { w: 1, d: 4, label: '1×4' },
  '2x2': { w: 2, d: 2, label: '2×2' },
  '2x3': { w: 2, d: 3, label: '2×3' },
  '2x4': { w: 2, d: 4, label: '2×4' },
};

export const PALETTE = {
  orange: '#f97316',
  green: '#22c55e',
  red: '#ef4444',
  blue: '#38bdf8',
  yellow: '#facc15',
  white: '#f8fafc',
  brown: '#92400e',
  gray: '#94a3b8',
};

export function normalizeRot(rot = 0) {
  const snapped = Math.round((Number(rot) || 0) / 90) * 90;
  return ((snapped % 360) + 360) % 360;
}

export function getBrickDims(type, rot = 0) {
  const def = BRICK_TYPES[type];
  if (!def) {
    throw new Error(`Unknown brick type: ${type}`);
  }
  const r = normalizeRot(rot);
  return r % 180 !== 0 ? { w: def.d, d: def.w } : { w: def.w, d: def.d };
}

/**
 * Rotates a brick's active anchor stud index by `delta` degrees (multiples of 90°)
 * so that rotating around the locked stud sweeps through all 4 cardinal directions
 * (+Z, -X, -Z, +X) instead of collapsing 180°/270° back onto 0°/90°.
 */
export function rotateAnchorIndex(type, oldRot, anchorIdx, delta = 90) {
  let { w, d } = getBrickDims(type, oldRot);
  const total = Math.max(1, w * d);
  const idx = ((anchorIdx || 0) % total + total) % total;
  let ax = idx % w;
  let az = Math.floor(idx / w);

  const steps = ((Math.round((Number(delta) || 0) / 90) % 4) + 4) % 4;
  for (let s = 0; s < steps; s++) {
    const nextW = d;
    const nextD = w;
    const nextAx = (d - 1) - az;
    const nextAz = ax;
    w = nextW;
    d = nextD;
    ax = nextAx;
    az = nextAz;
  }
  return az * w + ax;
}

export function cellKey(x, y, z) {
  return `${x},${y},${z}`;
}

export function getOccupiedCells(brick) {
  const { type, x, y, z, rot = 0 } = brick;
  const { w, d } = getBrickDims(type, rot);
  const cells = [];
  for (let dx = 0; dx < w; dx++) {
    for (let dz = 0; dz < d; dz++) {
      cells.push({ x: x + dx, y, z: z + dz });
    }
  }
  return cells;
}

export function isInsideGrid(brick) {
  if (!brick || !BRICK_TYPES[brick.type]) return false;
  const { x, y, z, rot = 0 } = brick;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(z)) {
    return false;
  }
  const { w, d } = getBrickDims(brick.type, rot);
  return (
    x >= -GRID_HALF &&
    x + w <= GRID_HALF &&
    z >= -GRID_HALF &&
    z + d <= GRID_HALF &&
    y >= 0 &&
    y < MAX_HEIGHT
  );
}

export function hasOverlap(brick, occupiedSet) {
  if (!occupiedSet || occupiedSet.size === 0) return false;
  const cells = getOccupiedCells(brick);
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i];
    if (occupiedSet.has(cellKey(c.x, c.y, c.z))) {
      return true;
    }
  }
  return false;
}

export function findDropY(type, x, z, rot, occupiedSet, minY = 0) {
  const startY = Math.max(0, Math.floor(Number(minY) || 0));
  const r = normalizeRot(rot);
  for (let y = startY; y < MAX_HEIGHT; y++) {
    if (!hasOverlap({ type, x, y, z, rot: r }, occupiedSet)) {
      return y;
    }
  }
  return MAX_HEIGHT;
}
