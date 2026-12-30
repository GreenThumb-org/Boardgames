/**
 * Tetromino definitions, deterministic PRNG, cell rotation, and 7-bag queue
 * for Tricky Towers.
 */

export const CELL = 36;

export const TETROMINOES = {
  I: {
    key: 'I',
    cells: [
      [-1.5, 0],
      [-0.5, 0],
      [0.5, 0],
      [1.5, 0],
    ],
    color: '#22d3ee',
    light: '#a5f3fc',
    dark: '#0891b2',
  },
  O: {
    key: 'O',
    cells: [
      [-0.5, -0.5],
      [0.5, -0.5],
      [-0.5, 0.5],
      [0.5, 0.5],
    ],
    color: '#facc15',
    light: '#fef08a',
    dark: '#ca8a04',
  },
  T: {
    key: 'T',
    cells: [
      [-1, 0],
      [0, 0],
      [1, 0],
      [0, -1],
    ],
    color: '#c084fc',
    light: '#e9d5ff',
    dark: '#7e22ce',
  },
  S: {
    key: 'S',
    cells: [
      [-1, 0],
      [0, 0],
      [0, -1],
      [1, -1],
    ],
    color: '#4ade80',
    light: '#bbf7d0',
    dark: '#16a34a',
  },
  Z: {
    key: 'Z',
    cells: [
      [-1, -1],
      [0, -1],
      [0, 0],
      [1, 0],
    ],
    color: '#f87171',
    light: '#fecaca',
    dark: '#dc2626',
  },
  J: {
    key: 'J',
    cells: [
      [-1, -1],
      [-1, 0],
      [0, 0],
      [1, 0],
    ],
    color: '#60a5fa',
    light: '#bfdbfe',
    dark: '#2563eb',
  },
  L: {
    key: 'L',
    cells: [
      [-1, 0],
      [0, 0],
      [1, 0],
      [1, -1],
    ],
    color: '#fb923c',
    light: '#fed7aa',
    dark: '#ea580c',
  },
};

const PIECE_KEYS = Object.keys(TETROMINOES);

function hashSeed(seed) {
  if (typeof seed === 'number' && Number.isFinite(seed)) {
    return (seed >>> 0) || 1;
  }
  const str = String(seed ?? 1);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 1;
}

/**
 * Deterministic Mulberry32 PRNG returning values in [0, 1).
 * @param {number|string} seed
 * @returns {() => number}
 */
export function createSeededRng(seed) {
  let state = hashSeed(seed);
  return function nextRandom() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function cleanZero(n) {
  return n === 0 ? 0 : n;
}

/**
 * Rotates [[col, row], ...] by steps * 90° clockwise cleanly around (0, 0).
 * @param {Array<[number, number]>} cells
 * @param {number} steps
 * @returns {Array<[number, number]>}
 */
export function rotateCells(cells, steps = 1) {
  const s = ((Math.trunc(steps) % 4) + 4) % 4;
  return cells.map(([c, r]) => {
    if (s === 0) return [cleanZero(c), cleanZero(r)];
    if (s === 1) return [cleanZero(-r), cleanZero(c)];
    if (s === 2) return [cleanZero(-c), cleanZero(-r)];
    return [cleanZero(r), cleanZero(-c)];
  });
}

function clonePiece(key) {
  const base = TETROMINOES[key];
  return {
    key: base.key,
    cells: base.cells.map(([c, r]) => [c, r]),
    color: base.color,
    light: base.light,
    dark: base.dark,
  };
}

/**
 * Fair deterministic 7-bag tetromino queue.
 * @param {number|string} seed
 * @returns {{ next: () => object, peek: (n?: number) => Array<object> }}
 */
export function createBagQueue(seed) {
  const rng = createSeededRng(seed);
  const queue = [];

  function refillBag() {
    const bag = PIECE_KEYS.slice();
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = bag[i];
      bag[i] = bag[j];
      bag[j] = tmp;
    }
    for (let i = 0; i < bag.length; i++) {
      queue.push(clonePiece(bag[i]));
    }
  }

  function ensure(count) {
    while (queue.length < count) {
      refillBag();
    }
  }

  return {
    next() {
      ensure(1);
      return queue.shift();
    },
    peek(n = 3) {
      const count = Math.max(0, Math.trunc(n));
      ensure(count);
      return queue.slice(0, count).map((p) => ({
        key: p.key,
        cells: p.cells.map(([c, r]) => [c, r]),
        color: p.color,
        light: p.light,
        dark: p.dark,
      }));
    },
  };
}
