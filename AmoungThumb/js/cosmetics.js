// Amoung Thumb – 10 Exclusive Colors + 15 Distinct Mix-and-Match Wearables (5 Hats, 5 Glasses, 5 Pants)
// Pure ESM (zero DOM dependencies) for Node unit testing.

export const COLORS = [
  { id: 'red',    name: 'Rot',     main: '#dc2626', shadow: '#991b1b', visor: '#bae6fd' },
  { id: 'blue',   name: 'Blau',    main: '#2563eb', shadow: '#1e40af', visor: '#bae6fd' },
  { id: 'green',  name: 'Grün',    main: '#16a34a', shadow: '#166534', visor: '#dcfce7' },
  { id: 'pink',   name: 'Pink',    main: '#ec4899', shadow: '#9d174d', visor: '#fce7f3' },
  { id: 'orange', name: 'Orange',  main: '#f97316', shadow: '#c2410c', visor: '#ffedd5' },
  { id: 'yellow', name: 'Gelb',    main: '#eab308', shadow: '#a16207', visor: '#fef9c3' },
  { id: 'black',  name: 'Schwarz', main: '#334155', shadow: '#1e293b', visor: '#e2e8f0' },
  { id: 'white',  name: 'Weiß',    main: '#e2e8f0', shadow: '#94a3b8', visor: '#7dd3fc' },
  { id: 'purple', name: 'Violett', main: '#9333ea', shadow: '#581c87', visor: '#f3e8ff' },
  { id: 'cyan',   name: 'Cyan',    main: '#06b6d4', shadow: '#155e75', visor: '#cffafe' }
];

export const HATS = [
  { id: 'none',          name: 'Kein Hut' },
  { id: 'crown',         name: 'Goldene Krone' },
  { id: 'sprout',        name: 'GreenThumb-Keimling' },
  { id: 'cowboy',        name: 'Cowboy-Hut' },
  { id: 'astro_antenna', name: 'Funk-Antenne' },
  { id: 'chef',          name: 'Kochmütze' }
];

export const GLASSES = [
  { id: 'none',         name: 'Keine Brille' },
  { id: 'shades',       name: 'Sonnenbrille' },
  { id: 'monocle',      name: 'Goldenes Monokel' },
  { id: 'cyber_visor',  name: 'Cyber-Visier' },
  { id: 'nerd_glasses', name: 'Nerd-Brille' },
  { id: 'eyepatch',     name: 'Augenklappe' }
];

export const PANTS = [
  { id: 'none',     name: 'Keine Hose' },
  { id: 'jeans',    name: 'Blaue Jeans' },
  { id: 'tuxedo',   name: 'Smoking-Anzug' },
  { id: 'overalls', name: 'Latzhose' },
  { id: 'labcoat',  name: 'Laborkittel' },
  { id: 'tutu',     name: 'Bunter Rock' }
];

// Total non-'none' wearables = 5 + 5 + 5 = 15 distinct items
export const WEARABLE_COUNT = (HATS.length - 1) + (GLASSES.length - 1) + (PANTS.length - 1);

const COLOR_MAP = new Map(COLORS.map((c) => [c.id, c]));
const HAT_IDS = new Set(HATS.map((h) => h.id));
const GLASSES_IDS = new Set(GLASSES.map((g) => g.id));
const PANTS_IDS = new Set(PANTS.map((p) => p.id));

export function getColorDef(colorId) {
  return COLOR_MAP.get(colorId) || COLORS[0];
}

export function sanitizeWearables(w = {}) {
  return {
    hat: HAT_IDS.has(w.hat) ? w.hat : 'none',
    glasses: GLASSES_IDS.has(w.glasses) ? w.glasses : 'none',
    pants: PANTS_IDS.has(w.pants) ? w.pants : 'none'
  };
}

/**
 * Returns true if `colorId` is valid and NOT currently owned by any other player.
 * `players` can be a Map or Array of `{ id, color }`.
 */
export function canClaimColor(colorId, requesterId, players) {
  if (!COLOR_MAP.has(colorId)) return false;
  const list = players instanceof Map ? Array.from(players.values()) : (players || []);
  for (const p of list) {
    if (p && p.id !== requesterId && p.color === colorId) {
      return false;
    }
  }
  return true;
}

/**
 * Picks the first available color not used by any player in `players`.
 */
export function getFirstFreeColor(players, excludeId = null) {
  const list = players instanceof Map ? Array.from(players.values()) : (players || []);
  const used = new Set();
  for (const p of list) {
    if (p && p.id !== excludeId && p.color) used.add(p.color);
  }
  for (const c of COLORS) {
    if (!used.has(c.id)) return c.id;
  }
  return COLORS[0].id;
}
