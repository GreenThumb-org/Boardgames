// Ultimate GreenThumb – 5 Predefined Maps & Map Normalization / Serialization

import { BIOMES, MAP_SIZES, PARTS_BY_ID } from './catalog.js';

let _uidCounter = 1;
export function nextPieceId(prefix = 'p') {
  _uidCounter += 1;
  return `${prefix}_${Date.now().toString(36)}_${_uidCounter.toString(36)}`;
}

/**
 * Helper to create rectangular indestructible base terrain blocks `[gx, gy, w, h]`.
 */
function rectBlocks(gx, gy, w, h) {
  const out = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      out.push({ gx: gx + x, gy: gy + y });
    }
  }
  return out;
}

/**
 * Normalizes and validates any map JSON (predefined, editor, or loaded from GitHub).
 */
export function normalizeMapData(raw, fallbackSource = 'custom') {
  const src = raw && typeof raw === 'object' ? raw : {};
  const sizeDef = MAP_SIZES[src.size] || MAP_SIZES.standard;
  const cols = Number.isInteger(src.cols) && src.cols >= 20 && src.cols <= 64 ? src.cols : sizeDef.cols;
  const rows = Number.isInteger(src.rows) && src.rows >= 14 && src.rows <= 40 ? src.rows : sizeDef.rows;
  const biome = BIOMES[src.biome] ? src.biome : 'greenhouse';

  const clampX = (v, def) => Math.max(1, Math.min(cols - 2, Number.isFinite(Number(v)) ? Math.round(Number(v)) : def));
  const clampY = (v, def) => Math.max(2, Math.min(rows - 2, Number.isFinite(Number(v)) ? Math.round(Number(v)) : def));

  const start = {
    gx: clampX(src.start?.gx, 4),
    gy: clampY(src.start?.gy, rows - 5)
  };
  const goal = {
    gx: clampX(src.goal?.gx, cols - 5),
    gy: clampY(src.goal?.gy, Math.max(4, rows - 9))
  };
  if (start.gx === goal.gx && start.gy === goal.gy) {
    goal.gx = Math.min(cols - 3, start.gx + 8);
  }

  // Indestructible base terrain tiles: [{ gx, gy, style }]
  const terrainSeen = new Set();
  const terrain = [];
  if (Array.isArray(src.terrain)) {
    for (const t of src.terrain) {
      const gx = Number(t?.gx);
      const gy = Number(t?.gy);
      if (!Number.isInteger(gx) || !Number.isInteger(gy)) continue;
      if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) continue;
      const key = `${gx},${gy}`;
      if (terrainSeen.has(key)) continue;
      terrainSeen.add(key);
      terrain.push({ gx, gy, surface: t.surface === 'ice' ? 'ice' : 'normal' });
    }
  }

  // Placed parts (either pre-placed in editor or placed during match)
  const parts = [];
  if (Array.isArray(src.parts)) {
    for (const p of src.parts) {
      if (!p || !PARTS_BY_ID[p.type] || p.type === 'bomb') continue;
      const gx = Math.round(Number(p.gx));
      const gy = Math.round(Number(p.gy));
      if (!Number.isFinite(gx) || !Number.isFinite(gy)) continue;
      parts.push({
        id: String(p.id || nextPieceId('mp')),
        type: p.type,
        gx,
        gy,
        rot: ((Number(p.rot) || 0) % 4 + 4) % 4,
        flipX: !!p.flipX,
        indestructible: !!p.indestructible,
        ownerId: p.ownerId || null
      });
    }
  }

  const g = src.gimmicks && typeof src.gimmicks === 'object' ? src.gimmicks : {};
  const gimmicks = {
    floorHazard: ['abyss', 'lava', 'water', 'solid'].includes(g.floorHazard)
      ? g.floorHazard
      : BIOMES[biome].hazardDefault,
    frostWind: !!g.frostWind,
    waterwheel: g.waterwheel && g.waterwheel.enabled
      ? {
          enabled: true,
          gx: clampX(g.waterwheel.gx, Math.floor(cols / 2)),
          gy: clampY(g.waterwheel.gy, Math.floor(rows / 2) + 1),
          radiusTiles: Math.max(3, Math.min(6, Number(g.waterwheel.radiusTiles) || 4.5)),
          speed: Number(g.waterwheel.speed) || 0.75
        }
      : { enabled: false, gx: Math.floor(cols / 2), gy: Math.floor(rows / 2) + 1, radiusTiles: 4.5, speed: 0.75 },
    pendulum: g.pendulum && g.pendulum.enabled
      ? {
          enabled: true,
          gx: clampX(g.pendulum.gx, Math.floor(cols / 2)),
          gy: Math.max(1, Math.min(rows - 6, Math.round(Number(g.pendulum.gy) || 2))),
          lengthTiles: Math.max(4, Math.min(10, Number(g.pendulum.lengthTiles) || 6.5)),
          speed: Number(g.pendulum.speed) || 1.45
        }
      : { enabled: false, gx: Math.floor(cols / 2), gy: 2, lengthTiles: 6.5, speed: 1.45 }
  };

  return {
    version: 1,
    id: String(src.id || `map_${Date.now().toString(36)}`),
    name: String(src.name || 'Unbenannte Garten-Map').trim().slice(0, 40) || 'Unbenannte Garten-Map',
    author: String(src.author || 'GreenThumb').trim().slice(0, 24) || 'GreenThumb',
    description: String(src.description || '').trim().slice(0, 140),
    difficulty: ['Leicht', 'Mittel', 'Knackig', 'Chaos'].includes(src.difficulty) ? src.difficulty : 'Mittel',
    source: src.source || fallbackSource,
    biome,
    size: MAP_SIZES[src.size] ? src.size : 'standard',
    cols,
    rows,
    start,
    goal,
    terrain,
    parts,
    gimmicks
  };
}

export function cloneMapData(map) {
  return normalizeMapData(JSON.parse(JSON.stringify(map)), map?.source || 'custom');
}

export function serializeMapForGitHub(map) {
  const clean = normalizeMapData(map, 'github');
  delete clean.source;
  return JSON.stringify(clean, null, 2) + '\n';
}

// ============================================================================
// 5 PREDEFINED MAPS
// ============================================================================

export const PREDEFINED_MAPS = [
  // 1. Scheune & Gewächshaus (Classic Farm-style layout)
  normalizeMapData({
    id: 'pre_greenhouse',
    name: 'Scheune & Gewächshaus',
    author: 'GreenThumb',
    source: 'predefined',
    difficulty: 'Leicht',
    biome: 'greenhouse',
    size: 'standard',
    cols: 36,
    rows: 20,
    description: 'Der Klassiker: Vom Heuboden der alten Scheune über das Gartenbeet hinauf auf die Gewächshaus-Empore!',
    start: { gx: 4, gy: 13 },
    goal: { gx: 31, gy: 7 },
    terrain: [
      ...rectBlocks(1, 14, 9, 5),      // Left barn floor
      ...rectBlocks(1, 7, 2, 7),       // Barn back wall for wall-jumping
      ...rectBlocks(13, 16, 10, 3),    // Central garden bed
      ...rectBlocks(17, 11, 2, 5),     // Central greenhouse pillar
      ...rectBlocks(27, 8, 8, 11)      // Right elevated greenhouse balcony
    ],
    parts: [
      { id: 'gh_1', type: 'oneway_3', gx: 12, gy: 12, rot: 0, flipX: false, indestructible: true },
      { id: 'gh_2', type: 'wood_2', gx: 22, gy: 10, rot: 0, flipX: false, indestructible: false }
    ],
    gimmicks: { floorHazard: 'abyss', frostWind: false }
  }, 'predefined'),

  // 2. Hochhaus-Dachgärten (Rooftops wide gap!)
  normalizeMapData({
    id: 'pre_rooftops',
    name: 'Hochhaus-Dachgärten',
    author: 'GreenThumb',
    source: 'predefined',
    difficulty: 'Mittel',
    biome: 'rooftops',
    size: 'standard',
    cols: 36,
    rows: 20,
    description: 'Zwei begrünte Wolkenkratzer, getrennt durch eine schwindelerregende Häuserschlucht. Baut eure eigenen Brücken!',
    start: { gx: 5, gy: 10 },
    goal: { gx: 30, gy: 9 },
    terrain: [
      ...rectBlocks(2, 11, 8, 9),      // Left skyscraper
      ...rectBlocks(17, 13, 3, 2),     // Tiny suspended planter island in mid-air
      ...rectBlocks(26, 10, 8, 10)     // Right skyscraper
    ],
    parts: [
      { id: 'rt_1', type: 'spring', gx: 9, gy: 10, rot: 0, flipX: false, indestructible: false },
      { id: 'rt_2', type: 'wood_4', gx: 13, gy: 11, rot: 0, flipX: false, indestructible: false }
    ],
    gimmicks: { floorHazard: 'abyss', frostWind: false }
  }, 'predefined'),

  // 3. Alte Wassermühle (Rotating central Waterwheel!)
  normalizeMapData({
    id: 'pre_watermill',
    name: 'Alte Wassermühle',
    author: 'GreenThumb',
    source: 'predefined',
    difficulty: 'Mittel',
    biome: 'watermill',
    size: 'standard',
    cols: 36,
    rows: 20,
    description: 'Ein riesiges Mühlrad dreht sich unaufhörlich über dem reißenden Mühlbach. Nutzt die Schaufeln als Sprungbrett!',
    start: { gx: 4, gy: 12 },
    goal: { gx: 31, gy: 8 },
    terrain: [
      ...rectBlocks(1, 13, 7, 7),      // Mill dock left
      ...rectBlocks(28, 9, 7, 11),     // Waterfall cliff right
      ...rectBlocks(16, 3, 4, 2)       // Upper aqueduct beam
    ],
    parts: [
      { id: 'wm_1', type: 'oneway_3', gx: 18, gy: 16, rot: 0, flipX: false, indestructible: true }
    ],
    gimmicks: {
      floorHazard: 'water',
      frostWind: false,
      waterwheel: { enabled: true, gx: 18, gy: 11, radiusTiles: 4.6, speed: 0.78 }
    }
  }, 'predefined'),

  // 4. Frost-Wintergarten (Ice ledges & periodic Frost Wind!)
  normalizeMapData({
    id: 'pre_frost',
    name: 'Frost-Wintergarten',
    author: 'GreenThumb',
    source: 'predefined',
    difficulty: 'Knackig',
    biome: 'frost',
    size: 'wide',
    cols: 46,
    rows: 22,
    description: 'Vereiste Glaskuppel-Terrassen und böiger Schneewind sorgen für rutschige Hochgeschwindigkeits-Duelle!',
    start: { gx: 4, gy: 15 },
    goal: { gx: 41, gy: 7 },
    terrain: [
      ...rectBlocks(1, 16, 8, 6),
      ...rectBlocks(13, 14, 6, 2).map((b) => ({ ...b, surface: 'ice' })),
      ...rectBlocks(23, 11, 6, 2).map((b) => ({ ...b, surface: 'ice' })),
      ...rectBlocks(31, 15, 5, 2).map((b) => ({ ...b, surface: 'ice' })),
      ...rectBlocks(38, 8, 7, 14)
    ],
    parts: [
      { id: 'fr_1', type: 'ice_3', gx: 10, gy: 15, rot: 0, flipX: false, indestructible: true },
      { id: 'fr_2', type: 'spring', gx: 34, gy: 14, rot: 0, flipX: false, indestructible: false }
    ],
    gimmicks: {
      floorHazard: 'abyss',
      frostWind: true
    }
  }, 'predefined'),

  // 5. Kompost-Schmelzofen (Lava pit + Swinging Wrecking Pendulum!)
  normalizeMapData({
    id: 'pre_furnace',
    name: 'Kompost-Schmelzofen',
    author: 'GreenThumb',
    source: 'predefined',
    difficulty: 'Chaos',
    biome: 'furnace',
    size: 'standard',
    cols: 36,
    rows: 20,
    description: 'Brodelnde Glut am Boden und ein schwingendes Abriss-Pendel unter der Decke – hier überlebt nur präzises Timing!',
    start: { gx: 4, gy: 11 },
    goal: { gx: 32, gy: 10 },
    terrain: [
      ...rectBlocks(1, 12, 6, 8),
      ...rectBlocks(11, 14, 3, 6),
      ...rectBlocks(21, 13, 3, 7),
      ...rectBlocks(29, 11, 6, 9)
    ],
    parts: [
      { id: 'fn_1', type: 'crumble_2', gx: 16, gy: 12, rot: 0, flipX: false, indestructible: false },
      { id: 'fn_2', type: 'conveyor_3', gx: 25, gy: 12, rot: 0, flipX: false, indestructible: false }
    ],
    gimmicks: {
      floorHazard: 'lava',
      frostWind: false,
      pendulum: { enabled: true, gx: 18, gy: 2, lengthTiles: 7.2, speed: 1.55 }
    }
  }, 'predefined')
];
