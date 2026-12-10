import { PALETTE, getOccupiedCells, cellKey } from './bricks.js';

const { orange, green, red, blue, yellow, white, brown, gray } = PALETTE;

export const BLUEPRINTS = [
  {
    id: 'carrot',
    name: 'Karotte',
    difficulty: 'Leicht',
    pieces: [
      // Tapered orange body
      { type: '1x1', color: orange, x: 0, y: 0, z: 0, rot: 0 },
      { type: '2x2', color: orange, x: -1, y: 1, z: -1, rot: 0 },
      { type: '2x2', color: orange, x: -1, y: 2, z: -1, rot: 0 },
      { type: '1x3', color: orange, x: -1, y: 3, z: -1, rot: 90 },
      { type: '1x2', color: orange, x: -1, y: 3, z: 0, rot: 0 },
      { type: '2x2', color: orange, x: 0, y: 3, z: 0, rot: 0 },
      // Leafy green top
      { type: '1x3', color: green, x: -1, y: 4, z: 0, rot: 90 },
      { type: '1x1', color: green, x: 0, y: 4, z: -1, rot: 0 },
      { type: '1x1', color: green, x: 0, y: 4, z: 1, rot: 0 },
      { type: '1x1', color: green, x: -1, y: 5, z: 0, rot: 0 },
      { type: '1x1', color: green, x: 1, y: 5, z: 0, rot: 0 },
      { type: '1x1', color: green, x: 0, y: 5, z: -1, rot: 0 },
      { type: '1x1', color: green, x: 0, y: 5, z: 1, rot: 0 },
    ],
  },
  {
    id: 'letter_a',
    name: 'Buchstabe A',
    difficulty: 'Leicht',
    pieces: [
      // Base legs
      { type: '1x1', color: yellow, x: -2, y: 0, z: 0, rot: 0 },
      { type: '1x1', color: yellow, x: 2, y: 0, z: 0, rot: 0 },
      { type: '1x1', color: yellow, x: -2, y: 1, z: 0, rot: 0 },
      { type: '1x1', color: yellow, x: 2, y: 1, z: 0, rot: 0 },
      // Red crossbar
      { type: '1x4', color: red, x: -2, y: 2, z: 0, rot: 90 },
      { type: '1x1', color: red, x: 2, y: 2, z: 0, rot: 0 },
      // Upper legs
      { type: '1x1', color: yellow, x: -2, y: 3, z: 0, rot: 0 },
      { type: '1x1', color: yellow, x: 2, y: 3, z: 0, rot: 0 },
      // Tapered shoulders & red peak
      { type: '1x2', color: yellow, x: -2, y: 4, z: 0, rot: 90 },
      { type: '1x2', color: yellow, x: 1, y: 4, z: 0, rot: 90 },
      { type: '1x3', color: red, x: -1, y: 5, z: 0, rot: 90 },
    ],
  },
  {
    id: 'letter_b',
    name: 'Buchstabe B',
    difficulty: 'Mittel',
    pieces: [
      // Bottom bar
      { type: '1x3', color: blue, x: -2, y: 0, z: 0, rot: 90 },
      // Lower loop
      { type: '1x1', color: blue, x: -2, y: 1, z: 0, rot: 0 },
      { type: '1x2', color: blue, x: 0, y: 1, z: 0, rot: 90 },
      { type: '1x1', color: blue, x: -2, y: 2, z: 0, rot: 0 },
      { type: '1x2', color: blue, x: 0, y: 2, z: 0, rot: 90 },
      // Middle waist
      { type: '1x3', color: blue, x: -2, y: 3, z: 0, rot: 90 },
      // Upper loop
      { type: '1x1', color: blue, x: -2, y: 4, z: 0, rot: 0 },
      { type: '1x2', color: blue, x: 0, y: 4, z: 0, rot: 90 },
      // Top bar
      { type: '1x3', color: blue, x: -2, y: 5, z: 0, rot: 90 },
    ],
  },
  {
    id: 'tree',
    name: 'Kleiner Baum',
    difficulty: 'Leicht',
    pieces: [
      // Brown trunk
      { type: '2x2', color: brown, x: -1, y: 0, z: -1, rot: 0 },
      { type: '2x2', color: brown, x: -1, y: 1, z: -1, rot: 0 },
      { type: '2x2', color: brown, x: -1, y: 2, z: -1, rot: 0 },
      // Lower canopy (4x4)
      { type: '2x4', color: green, x: -2, y: 3, z: -2, rot: 0 },
      { type: '2x4', color: green, x: 0, y: 3, z: -2, rot: 0 },
      // Mid canopy (rounded cross)
      { type: '2x4', color: green, x: -2, y: 4, z: -1, rot: 90 },
      { type: '1x2', color: green, x: -1, y: 4, z: -2, rot: 90 },
      { type: '1x2', color: green, x: -1, y: 4, z: 1, rot: 90 },
      // Upper crown
      { type: '2x2', color: green, x: -1, y: 5, z: -1, rot: 0 },
    ],
  },
  {
    id: 'house',
    name: 'Häuschen',
    difficulty: 'Schwer',
    pieces: [
      // White walls layer 0 (front doorway open at x=-1..0, z=1)
      { type: '1x4', color: white, x: -2, y: 0, z: -2, rot: 90 },
      { type: '1x3', color: white, x: -2, y: 0, z: -1, rot: 0 },
      { type: '1x3', color: white, x: 1, y: 0, z: -1, rot: 0 },
      // White walls layer 1
      { type: '1x4', color: white, x: -2, y: 1, z: -2, rot: 90 },
      { type: '1x3', color: white, x: -2, y: 1, z: -1, rot: 0 },
      { type: '1x3', color: white, x: 1, y: 1, z: -1, rot: 0 },
      // White walls layer 2 (doorway lintel)
      { type: '1x4', color: white, x: -2, y: 2, z: -2, rot: 90 },
      { type: '1x4', color: white, x: -2, y: 2, z: 1, rot: 90 },
      { type: '1x2', color: white, x: -2, y: 2, z: -1, rot: 0 },
      { type: '1x2', color: white, x: 1, y: 2, z: -1, rot: 0 },
      // Red stepped roof + chimney
      { type: '2x4', color: red, x: -2, y: 3, z: -2, rot: 90 },
      { type: '2x4', color: red, x: -2, y: 3, z: 0, rot: 90 },
      { type: '2x4', color: red, x: -2, y: 4, z: -1, rot: 90 },
      { type: '1x1', color: gray, x: 1, y: 5, z: -1, rot: 0 },
    ],
  },
  {
    id: 'cup',
    name: 'Tasse',
    difficulty: 'Mittel',
    pieces: [
      // Solid yellow base
      { type: '2x4', color: yellow, x: -2, y: 0, z: -2, rot: 90 },
      { type: '2x4', color: yellow, x: -2, y: 0, z: 0, rot: 90 },
      // Blue wall layer 1 + lower handle
      { type: '1x4', color: blue, x: -2, y: 1, z: -2, rot: 90 },
      { type: '1x4', color: blue, x: -2, y: 1, z: 1, rot: 90 },
      { type: '1x2', color: blue, x: -2, y: 1, z: -1, rot: 0 },
      { type: '1x1', color: blue, x: 1, y: 1, z: -1, rot: 0 },
      { type: '1x3', color: yellow, x: 1, y: 1, z: 0, rot: 90 },
      // Yellow wall layer 2 + handle upright
      { type: '1x4', color: yellow, x: -2, y: 2, z: -2, rot: 90 },
      { type: '1x4', color: yellow, x: -2, y: 2, z: 1, rot: 90 },
      { type: '1x2', color: yellow, x: -2, y: 2, z: -1, rot: 0 },
      { type: '1x2', color: yellow, x: 1, y: 2, z: -1, rot: 0 },
      { type: '1x1', color: yellow, x: 3, y: 2, z: 0, rot: 0 },
      // Blue rim layer 3 + upper handle
      { type: '1x4', color: blue, x: -2, y: 3, z: -2, rot: 90 },
      { type: '1x4', color: blue, x: -2, y: 3, z: 1, rot: 90 },
      { type: '1x2', color: blue, x: -2, y: 3, z: -1, rot: 0 },
      { type: '1x1', color: blue, x: 1, y: 3, z: -1, rot: 0 },
      { type: '1x3', color: yellow, x: 1, y: 3, z: 0, rot: 90 },
    ],
  },
];

export function getBlueprintById(id) {
  return BLUEPRINTS.find((bp) => bp.id === id) || BLUEPRINTS[0];
}

export function getBlueprintTargetCells(bp) {
  const target = new Map();
  if (!bp || !Array.isArray(bp.pieces)) return target;
  for (const piece of bp.pieces) {
    const colorHex = String(piece.color).toLowerCase();
    for (const c of getOccupiedCells(piece)) {
      target.set(cellKey(c.x, c.y, c.z), colorHex);
    }
  }
  return target;
}

export function getBlueprintTrayItems(bp) {
  if (!bp || !Array.isArray(bp.pieces)) return [];
  const counts = new Map();
  for (const piece of bp.pieces) {
    const key = `${piece.type}|${piece.color}`;
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { type: piece.type, color: piece.color, count: 1 });
    }
  }
  return Array.from(counts.values());
}
