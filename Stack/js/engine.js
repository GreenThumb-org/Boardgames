// Stack – 1-to-1 Ketchapp Stack Core Engine (Pure, Deterministic, Unit-Testable)
// Supports Solo, FFA Tower Battle (2–6 players), and Team Tower Mode (shared co-op / team vs team).

export const BASE_SIZE = 100;
export const BLOCK_HEIGHT = 22;
export const SWING_SPAN = 122;
export const BASE_SPEED = 118;
export const MAX_SPEED = 260;
export const SPEED_PER_LEVEL = 3.1;
export const PERFECT_TOLERANCE = 4.6;
export const STREAK_GROW_THRESHOLD = 8;
export const STREAK_GROW_AMOUNT = 7;
export const MIN_SURVIVING_SLICE = 1.2;
export const MAX_PLAYERS = 6;

export const PLAYER_COLORS = [
  '#38bdf8', // Sky
  '#fb7185', // Rose
  '#a78bfa', // Violet
  '#fbbf24', // Amber
  '#34d399', // Emerald
  '#fb923c'  // Orange
];

export const TEAM_META = {
  blue: { id: 'blue', name: 'Team Blau', color: '#38bdf8' },
  orange: { id: 'orange', name: 'Team Orange', color: '#fb923c' }
};

/**
 * Exact Ketchapp Stack HSL color progression per block level.
 */
export function colorForLevel(hueStart, level) {
  const h = (((hueStart || 0) + level * 7.5) % 360 + 360) % 360;
  return {
    h,
    top: `hsl(${h.toFixed(1)}, 70%, 66%)`,
    left: `hsl(${h.toFixed(1)}, 64%, 54%)`,
    right: `hsl(${h.toFixed(1)}, 62%, 44%)`,
    glow: `hsla(${h.toFixed(1)}, 88%, 78%, 0.9)`
  };
}

/**
 * Computes slide speed for a given tower level.
 */
export function speedForLevel(level) {
  return Math.min(MAX_SPEED, BASE_SPEED + Math.max(0, level - 1) * SPEED_PER_LEVEL);
}

/**
 * Creates a fresh tower state (used for Solo, each player in FFA, or each Team in Team Mode).
 */
export function createTower({
  id = 'solo',
  label = 'Spieler',
  accentColor = '#38bdf8',
  hueStart = 185,
  members = null,
  teamId = null
} = {}) {
  const baseBlock = {
    x: 0,
    z: 0,
    w: BASE_SIZE,
    d: BASE_SIZE,
    y: 0,
    level: 0
  };
  const tower = {
    id,
    label,
    accentColor,
    hueStart: Number.isFinite(hueStart) ? hueStart : 185,
    teamId,
    members: Array.isArray(members) && members.length > 0 ? members.map((m) => ({ ...m })) : [{ id, name: label }],
    turnIndex: 0,
    blocks: [baseBlock],
    moving: null,
    debris: [],
    pulses: [],
    score: 0,
    combo: 0,
    bestCombo: 0,
    perfectCount: 0,
    alive: true,
    lastDropBy: null,
    lastDropType: null // 'perfect' | 'grow' | 'slice' | 'miss'
  };
  spawnNextMovingBlock(tower);
  return tower;
}

export function getActiveTurnMember(tower) {
  if (!tower || !tower.members || tower.members.length === 0) return null;
  return tower.members[tower.turnIndex % tower.members.length];
}

export function canPlayerDrop(tower, playerId) {
  if (!tower || !tower.alive || !tower.moving) return false;
  if (!tower.teamId) return tower.id === playerId;
  const active = getActiveTurnMember(tower);
  return active ? active.id === playerId : false;
}

/**
 * Spawns the next oscillating block on alternating X / Z axis.
 */
export function spawnNextMovingBlock(tower) {
  const top = tower.blocks[tower.blocks.length - 1];
  const level = top.level + 1;
  const axis = level % 2 === 1 ? 'x' : 'z';
  const dir = level % 4 <= 1 ? 1 : -1;
  const startOffset = -dir * SWING_SPAN;

  tower.moving = {
    axis,
    x: axis === 'x' ? top.x + startOffset : top.x,
    z: axis === 'z' ? top.z + startOffset : top.z,
    w: top.w,
    d: top.d,
    y: level,
    level,
    dir,
    speed: speedForLevel(level),
    minBound: (axis === 'x' ? top.x : top.z) - SWING_SPAN,
    maxBound: (axis === 'x' ? top.x : top.z) + SWING_SPAN
  };
  return tower.moving;
}

/**
 * Advances the sliding block oscillation, falling sliced debris, and perfect-drop pulse rings.
 */
export function stepTower(tower, dt) {
  const clampedDt = Math.min(0.05, Math.max(0, dt || 0));
  if (clampedDt <= 0) return;

  // 1. Oscillate moving block smoothly
  if (tower.alive && tower.moving) {
    const m = tower.moving;
    const pos = m[m.axis] + m.dir * m.speed * clampedDt;
    if (pos >= m.maxBound) {
      m[m.axis] = m.maxBound - (pos - m.maxBound);
      m.dir = -1;
    } else if (pos <= m.minBound) {
      m[m.axis] = m.minBound + (m.minBound - pos);
      m.dir = 1;
    } else {
      m[m.axis] = pos;
    }
  }

  // 2. Step falling overhang debris with gravity
  for (let i = tower.debris.length - 1; i >= 0; i--) {
    const d = tower.debris[i];
    d.vy -= 26 * clampedDt; // gravity in block-height units/s^2
    d.x += d.vx * clampedDt;
    d.z += d.vz * clampedDt;
    d.y += d.vy * clampedDt;
    d.rot += d.vrot * clampedDt;
    d.alpha -= 0.72 * clampedDt;
    if (d.alpha <= 0 || d.y < tower.score - 22) {
      tower.debris.splice(i, 1);
    }
  }

  // 3. Step expanding perfect-drop pulse rings
  for (let i = tower.pulses.length - 1; i >= 0; i--) {
    const p = tower.pulses[i];
    p.age += clampedDt;
    if (p.age >= p.duration) {
      tower.pulses.splice(i, 1);
    }
  }
}

/**
 * Drops the currently moving block onto the tower.
 * Implements exact Ketchapp Stack snapping, 8-combo expansion, overhang slicing, and miss detection.
 */
export function dropBlock(tower, actorName = null) {
  if (!tower || !tower.alive || !tower.moving) {
    return { result: 'ignored', height: tower ? tower.score : 0 };
  }

  const m = tower.moving;
  const top = tower.blocks[tower.blocks.length - 1];
  const axis = m.axis;
  const sizeKey = axis === 'x' ? 'w' : 'd';

  const delta = m[axis] - top[axis];
  const absDelta = Math.abs(delta);

  // Case 1: PERFECT DROP (within tolerance -> clean snap + combo)
  if (absDelta <= PERFECT_TOLERANCE) {
    tower.combo += 1;
    tower.perfectCount += 1;
    if (tower.combo > tower.bestCombo) tower.bestCombo = tower.combo;

    let newW = top.w;
    let newD = top.d;
    let grown = false;

    // Ketchapp Stack rule: 8+ consecutive perfects expand the block slightly back toward BASE_SIZE
    if (tower.combo >= STREAK_GROW_THRESHOLD) {
      const curSize = axis === 'x' ? newW : newD;
      if (curSize < BASE_SIZE) {
        const grownSize = Math.min(BASE_SIZE, curSize + STREAK_GROW_AMOUNT);
        if (axis === 'x') newW = grownSize;
        else newD = grownSize;
        grown = true;
      }
    }

    const placed = {
      x: top.x,
      z: top.z,
      w: newW,
      d: newD,
      y: m.level,
      level: m.level
    };
    tower.blocks.push(placed);
    tower.score = m.level;
    tower.lastDropBy = actorName;
    tower.lastDropType = grown ? 'grow' : 'perfect';

    // Expanding white halo pulse around the seam (double ring when grown!)
    tower.pulses.push({
      x: placed.x,
      z: placed.z,
      w: placed.w,
      d: placed.d,
      y: placed.y,
      age: 0,
      duration: grown ? 0.62 : 0.45,
      grown
    });

    if (tower.teamId && tower.members.length > 0) {
      tower.turnIndex = (tower.turnIndex + 1) % tower.members.length;
    }
    spawnNextMovingBlock(tower);

    return {
      result: grown ? 'grow' : 'perfect',
      combo: tower.combo,
      height: tower.score,
      placed,
      debris: null
    };
  }

  // Case 2: OVERLAP / SLICE or COMPLETE MISS
  const prevHalf = top[sizeKey] / 2;
  const curHalf = m[sizeKey] / 2;
  const prevMin = top[axis] - prevHalf;
  const prevMax = top[axis] + prevHalf;
  const curMin = m[axis] - curHalf;
  const curMax = m[axis] + curHalf;

  const overlapMin = Math.max(prevMin, curMin);
  const overlapMax = Math.min(prevMax, curMax);
  const overlap = overlapMax - overlapMin;

  // Complete miss -> entire moving block tumbles off & tower ends
  if (overlap < MIN_SURVIVING_SLICE) {
    const sign = delta >= 0 ? 1 : -1;
    const missDebris = {
      x: m.x,
      z: m.z,
      w: m.w,
      d: m.d,
      y: m.level,
      level: m.level,
      vx: axis === 'x' ? sign * 28 : 0,
      vz: axis === 'z' ? sign * 28 : 0,
      vy: -1.5,
      rot: 0,
      vrot: sign * 2.4,
      alpha: 1
    };
    tower.debris.push(missDebris);
    tower.moving = null;
    tower.alive = false;
    tower.combo = 0;
    tower.lastDropBy = actorName;
    tower.lastDropType = 'miss';

    return {
      result: 'miss',
      combo: 0,
      height: tower.score,
      placed: null,
      debris: missDebris
    };
  }

  // Partial hit -> slice off the overhang!
  tower.combo = 0;
  const newCenter = (overlapMin + overlapMax) / 2;
  const cutSize = m[sizeKey] - overlap;
  const cutSign = delta >= 0 ? 1 : -1;
  const cutCenter = delta >= 0
    ? overlapMax + cutSize / 2
    : overlapMin - cutSize / 2;

  const placed = {
    x: axis === 'x' ? newCenter : top.x,
    z: axis === 'z' ? newCenter : top.z,
    w: axis === 'x' ? overlap : top.w,
    d: axis === 'z' ? overlap : top.d,
    y: m.level,
    level: m.level
  };
  tower.blocks.push(placed);
  tower.score = m.level;
  tower.lastDropBy = actorName;
  tower.lastDropType = 'slice';

  const cutDebris = {
    x: axis === 'x' ? cutCenter : top.x,
    z: axis === 'z' ? cutCenter : top.z,
    w: axis === 'x' ? cutSize : top.w,
    d: axis === 'z' ? cutSize : top.d,
    y: m.level,
    level: m.level,
    vx: axis === 'x' ? cutSign * 26 : 0,
    vz: axis === 'z' ? cutSign * 26 : 0,
    vy: -0.8,
    rot: 0,
    vrot: cutSign * 3.0,
    alpha: 1
  };
  tower.debris.push(cutDebris);

  if (tower.teamId && tower.members.length > 0) {
    tower.turnIndex = (tower.turnIndex + 1) % tower.members.length;
  }
  spawnNextMovingBlock(tower);

  return {
    result: 'slice',
    combo: 0,
    height: tower.score,
    placed,
    debris: cutDebris
  };
}

/**
 * Compact serializable summary of a tower for real-time multiplayer sync.
 */
export function serializeTowerSummary(tower) {
  // Send the top 24 blocks so remote mini-towers (and teammates in Team Mode) render accurately & cheaply
  const tail = tower.blocks.slice(-24);
  return {
    id: tower.id,
    label: tower.label,
    accentColor: tower.accentColor,
    hueStart: tower.hueStart,
    teamId: tower.teamId,
    members: tower.members,
    turnIndex: tower.turnIndex,
    score: tower.score,
    combo: tower.combo,
    bestCombo: tower.bestCombo,
    perfectCount: tower.perfectCount,
    alive: tower.alive,
    lastDropBy: tower.lastDropBy,
    lastDropType: tower.lastDropType,
    blocks: tail,
    moving: tower.moving ? { ...tower.moving } : null
  };
}

/**
 * Computes sorted standings for FFA or Team Battle.
 */
export function computeStandings(towers) {
  return [...towers].sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.perfectCount !== a.perfectCount) return b.perfectCount - a.perfectCount;
    if (b.alive !== a.alive) return b.alive ? 1 : -1;
    return String(a.label).localeCompare(String(b.label));
  });
}
