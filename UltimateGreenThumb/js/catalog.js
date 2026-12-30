// Ultimate GreenThumb – Characters, Biomes, Grid & 20-Part UCH Arsenal

export const TILE = 40;
export const MAX_PLAYERS = 6;

export const MAP_SIZES = {
  standard: { id: 'standard', label: 'Standard (36×20)', cols: 36, rows: 20 },
  wide:     { id: 'wide',     label: 'Breit (46×22)',    cols: 46, rows: 22 },
  tall:     { id: 'tall',     label: 'Hoch (34×26)',     cols: 34, rows: 26 }
};

export const PLAYER_SLOT_COLORS = [
  '#fbbf24', // P1 Amber
  '#38bdf8', // P2 Sky
  '#fb7185', // P3 Coral Rose
  '#4ade80', // P4 Meadow Green
  '#c084fc', // P5 Violet
  '#fb923c'  // P6 Tangerine
];

export const CHARACTERS = [
  {
    id: 'chicken',
    name: 'Gärtner-Huhn',
    short: 'Huhn',
    bodyColor: '#fef3c7',
    accentColor: '#ef4444',
    hatColor: '#cfa982',
    desc: 'Strohhut, roter Kamm & flatternde Panik-Sprünge'
  },
  {
    id: 'horse',
    name: 'Acker-Pferd',
    short: 'Pferd',
    bodyColor: '#c68b59',
    accentColor: '#5c3a21',
    hatColor: '#6ee7b7',
    desc: 'Stolzer Huf-Athlet mit grünem Halstuch'
  },
  {
    id: 'raccoon',
    name: 'Kompost-Waschbär',
    short: 'Waschbär',
    bodyColor: '#94a3b8',
    accentColor: '#1e293b',
    hatColor: '#cde291',
    desc: 'Schlauer Nachtgärtner mit Banditenmaske'
  },
  {
    id: 'frog',
    name: 'Teich-Frosch',
    short: 'Frosch',
    bodyColor: '#4ade80',
    accentColor: '#166534',
    hatColor: '#fde047',
    desc: 'Seerosen-Akrobat mit riesigen Kulleraugen'
  },
  {
    id: 'cactus',
    name: 'Kaktus-Krieger',
    short: 'Kaktus',
    bodyColor: '#22c55e',
    accentColor: '#f472b6',
    hatColor: '#b45309',
    desc: 'Stacheliger Topf-Held mit pinker Kopfblüte'
  },
  {
    id: 'sprout',
    name: 'Sonnen-Spross',
    short: 'Spross',
    bodyColor: '#cde291',
    accentColor: '#facc15',
    hatColor: '#65a30d',
    desc: 'Junger Pflanzenspross mit leuchtender Blütenkrone'
  }
];

export const BIOMES = {
  greenhouse: {
    id: 'greenhouse',
    name: 'Scheune & Gewächshaus',
    skyTop: '#163528',
    skyBottom: '#244d39',
    accent: '#cde291',
    terrainFill: '#4d3423',
    terrainTop: '#6e9934',
    terrainStroke: '#2b1b11',
    hazardDefault: 'abyss'
  },
  rooftops: {
    id: 'rooftops',
    name: 'Hochhaus-Dachgärten',
    skyTop: '#141d33',
    skyBottom: '#2b3957',
    accent: '#7dd3fc',
    terrainFill: '#334155',
    terrainTop: '#6ee7b7',
    terrainStroke: '#0f172a',
    hazardDefault: 'abyss'
  },
  watermill: {
    id: 'watermill',
    name: 'Alte Wassermühle',
    skyTop: '#132d2f',
    skyBottom: '#22504f',
    accent: '#5eead4',
    terrainFill: '#475569',
    terrainTop: '#84cc16',
    terrainStroke: '#1e293b',
    hazardDefault: 'water'
  },
  frost: {
    id: 'frost',
    name: 'Frost-Wintergarten',
    skyTop: '#10243a',
    skyBottom: '#1f4566',
    accent: '#bae6fd',
    terrainFill: '#3b5b78',
    terrainTop: '#e0f2fe',
    terrainStroke: '#172a3d',
    hazardDefault: 'abyss'
  },
  furnace: {
    id: 'furnace',
    name: 'Kompost-Schmelzofen',
    skyTop: '#2a1210',
    skyBottom: '#4c1d14',
    accent: '#fdba74',
    terrainFill: '#3f2722',
    terrainTop: '#9a4d2e',
    terrainStroke: '#1c0e0b',
    hazardDefault: 'lava'
  }
};

/**
 * 20 UCH Building Parts & Traps.
 * `cells` are integer [dx, dy] grid coordinates around anchor [0, 0] at rotation = 0, flipX = false.
 * `rot` is 0..3 (90 deg clockwise steps).
 */
export const PARTS = [
  // ---- BLOCKS ----
  {
    id: 'wood_2',
    name: 'Holzbalken (2)',
    category: 'block',
    cells: [[0, 0], [1, 0]],
    solid: true,
    rotatable: true,
    flippable: false,
    partyWeight: 12,
    color: '#c68b59',
    desc: 'Solider 2er-Gartenbalken für Brücken und Wände.'
  },
  {
    id: 'wood_4',
    name: 'Langer Balken (4)',
    category: 'block',
    cells: [[-1, 0], [0, 0], [1, 0], [2, 0]],
    solid: true,
    rotatable: true,
    flippable: false,
    partyWeight: 11,
    color: '#b07543',
    desc: 'Lange Planke zum Überbrücken tiefer Abgründe.'
  },
  {
    id: 'l_block',
    name: 'Winkel-Holz',
    category: 'block',
    cells: [[0, 0], [1, 0], [0, -1]],
    solid: true,
    rotatable: true,
    flippable: true,
    partyWeight: 9,
    color: '#a46938',
    desc: 'L-förmiger Winkel für Wandsprünge und Deckung.'
  },
  {
    id: 'stairs',
    name: 'Gartentreppe',
    category: 'block',
    cells: [[0, 0], [1, 0], [1, -1], [2, -1], [2, -2]],
    solid: true,
    rotatable: true,
    flippable: true,
    partyWeight: 8,
    color: '#8f5b30',
    desc: 'Stufenblock für schnelle Aufstiege.'
  },
  {
    id: 'oneway_3',
    name: 'Ranken-Steg (Einweg)',
    category: 'block',
    cells: [[-1, 0], [0, 0], [1, 0]],
    solid: false,
    oneWay: true,
    rotatable: false,
    flippable: false,
    partyWeight: 9,
    color: '#65a30d',
    desc: 'Von unten durchspringbar, trägt von oben.'
  },
  {
    id: 'crumble_2',
    name: 'Bröckel-Erde',
    category: 'block',
    cells: [[0, 0], [1, 0]],
    solid: true,
    crumble: true,
    rotatable: true,
    flippable: false,
    partyWeight: 8,
    color: '#78553a',
    desc: 'Zittert beim Betreten und bricht kurz danach weg!'
  },

  // ---- SURFACES ----
  {
    id: 'ice_3',
    name: 'Eis-Platte',
    category: 'surface',
    cells: [[-1, 0], [0, 0], [1, 0]],
    solid: true,
    surface: 'ice',
    rotatable: true,
    flippable: false,
    partyWeight: 9,
    color: '#7dd3fc',
    desc: 'Extrem rutschige Eisfläche für waghalsigen Schwung.'
  },
  {
    id: 'honey_2',
    name: 'Harz-Kleber',
    category: 'surface',
    cells: [[0, 0], [1, 0]],
    solid: true,
    surface: 'honey',
    gluesNeighbors: true,
    rotatable: true,
    flippable: false,
    partyWeight: 8,
    color: '#f59e0b',
    desc: 'Bremst Läufer, erlaubt sanftes Wandkleben & klebt angrenzende Fallen an Fahr-Plattformen!'
  },

  // ---- HELPERS ----
  {
    id: 'spring',
    name: 'Sprungpilz',
    category: 'helper',
    cells: [[0, 0]],
    solid: false,
    rotatable: true,
    flippable: false,
    partyWeight: 10,
    color: '#ec4899',
    desc: 'Katapultiert Spieler mit voller Wucht in Blickrichtung!'
  },
  {
    id: 'conveyor_3',
    name: 'Förderband',
    category: 'helper',
    cells: [[-1, 0], [0, 0], [1, 0]],
    solid: true,
    surface: 'conveyor',
    rotatable: false,
    flippable: true,
    partyWeight: 8,
    color: '#64748b',
    desc: 'Treibt jeden darauf unaufhaltsam seitwärts (F zum Umkehren).'
  },
  {
    id: 'mover_3',
    name: 'Fahr-Plattform',
    category: 'helper',
    cells: [[-1, 0], [0, 0], [1, 0]],
    solid: true,
    mover: true,
    rotatable: true,
    flippable: true,
    partyWeight: 8,
    color: '#2dd4bf',
    desc: 'Pendelt 4 Felder hin und her (R wechselt horizontal/vertikal). Mit Harz angeklebte Teile fahren mit!'
  },

  // ---- TRAPS ----
  {
    id: 'spikes_2',
    name: 'Dornenranke',
    category: 'trap',
    cells: [[0, 0], [1, 0]],
    solid: false,
    lethal: true,
    rotatable: true,
    flippable: false,
    partyWeight: 10,
    color: '#e11d48',
    desc: 'Spitze Rosendornen – ein falscher Schritt reicht!'
  },
  {
    id: 'saw',
    name: 'Kreissäge',
    category: 'trap',
    cells: [[0, 0]],
    solid: false,
    lethal: true,
    rotatable: false,
    flippable: false,
    partyWeight: 10,
    color: '#cbd5e1',
    desc: 'Rotierendes Sägeblatt mit großem Gefahrenradius.'
  },
  {
    id: 'rail_saw',
    name: 'Schienensäge',
    category: 'trap',
    cells: [[-1, 0], [0, 0], [1, 0], [2, 0]],
    solid: false,
    lethal: true,
    rotatable: true,
    flippable: true,
    partyWeight: 8,
    color: '#94a3b8',
    desc: 'Kreissäge, die rastlos auf einer 4er-Schiene patrouilliert.'
  },
  {
    id: 'peashooter',
    name: 'Erbsen-Armbrust',
    category: 'trap',
    cells: [[0, 0]],
    solid: true,
    rotatable: true,
    flippable: false,
    partyWeight: 9,
    color: '#84cc16',
    desc: 'Feuert im Takt schnelle Dornen-Erbsen in Blickrichtung.'
  },
  {
    id: 'rotator',
    name: 'Feuer-Drehbalken',
    category: 'trap',
    cells: [[0, 0]],
    solid: true,
    rotatable: false,
    flippable: true,
    partyWeight: 7,
    color: '#f97316',
    desc: 'Rotierender Glut-Arm (F kehrt Drehrichtung um).'
  },
  {
    id: 'blackhole',
    name: 'Schwarzes Loch',
    category: 'trap',
    cells: [[0, 0]],
    solid: false,
    lethal: true,
    rotatable: false,
    flippable: false,
    partyWeight: 6,
    color: '#a855f7',
    desc: 'Krümmt Flugbahnen in der Nähe und verschluckt Unvorsichtige!'
  },
  {
    id: 'flytrap',
    name: 'Venusfliegenfalle',
    category: 'trap',
    cells: [[0, 0]],
    solid: false,
    lethal: true,
    rotatable: true,
    flippable: false,
    partyWeight: 8,
    color: '#16a34a',
    desc: 'Lauert offen und schnappt blitzschnell zu, sobald jemand naht!'
  },

  // ---- SPECIALS ----
  {
    id: 'coin',
    name: 'Gold-Samenmünze',
    category: 'special',
    cells: [[0, 0]],
    solid: false,
    rotatable: false,
    flippable: false,
    partyWeight: 7,
    color: '#facc15',
    desc: 'Bringt +1 Extrapunkt für jeden, der sie einsammelt UND lebend das Ziel erreicht!'
  },
  {
    id: 'bomb',
    name: 'Garten-Bombe',
    category: 'special',
    cells: [[0, 0]],
    solid: false,
    isBomb: true,
    editorHidden: true,
    rotatable: false,
    flippable: false,
    partyWeight: 7,
    color: '#ef4444',
    desc: 'Sprengt in der Bauphase platzierte Fallen & Blöcke im Umkreis weg!'
  }
];

export const PARTS_BY_ID = Object.fromEntries(PARTS.map((p) => [p.id, p]));

/**
 * Transforms a single relative cell [dx, dy] by flipX and 90-degree clockwise rotation (0..3).
 */
export function transformCell(dx, dy, rot = 0, flipX = false) {
  let x = flipX ? -dx : dx;
  let y = dy;
  const r = ((rot % 4) + 4) % 4;
  for (let i = 0; i < r; i++) {
    const nx = -y;
    const ny = x;
    x = nx;
    y = ny;
  }
  return [x, y];
}

/**
 * Returns absolute grid cells `[{ gx, gy }]` occupied by a placed part.
 */
export function getPartOccupiedCells(partOrId, gx, gy, rot = 0, flipX = false) {
  const def = typeof partOrId === 'string' ? PARTS_BY_ID[partOrId] : partOrId;
  if (!def) return [];
  if (!def.rotatable) rot = 0;
  if (!def.flippable) flipX = false;
  return def.cells.map(([dx, dy]) => {
    const [tx, ty] = transformCell(dx, dy, rot, flipX);
    return { gx: gx + tx, gy: gy + ty };
  });
}

/**
 * Unit direction vector `[ux, uy]` for directional parts (rot=0 => up [0,-1] for spring/spikes/flytrap,
 * or right [1,0] for peashooter).
 */
export function getFacingVector(rot = 0, baseUp = true) {
  const r = ((rot % 4) + 4) % 4;
  if (baseUp) {
    if (r === 0) return [0, -1];
    if (r === 1) return [1, 0];
    if (r === 2) return [0, 1];
    return [-1, 0];
  }
  // Base facing right (e.g. peashooter at rot=0 shoots right)
  if (r === 0) return [1, 0];
  if (r === 1) return [0, 1];
  if (r === 2) return [-1, 0];
  return [0, -1];
}
