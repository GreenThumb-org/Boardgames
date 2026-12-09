// Amoung Thumb – Classic Skeld-Style 10-Room Spaceship Map, Doors, Vents, Tasks & 2D Raycast FOV
// Pure ESM (zero DOM dependencies) for Node unit testing.

export const TILE = 44;
export const GRID_W = 54; // 2376 px
export const GRID_H = 34; // 1496 px
export const WORLD_W = GRID_W * TILE;
export const WORLD_H = GRID_H * TILE;
export const PLAYER_RADIUS = 15;

// 11 named areas (10 classic rooms + MedBay/Security/Engines/Reactor/Cafeteria/Electrical/Storage/Admin/Navigation/Shields)
export const ROOMS = [
  { id: 'cafeteria',    name: 'Cafeteria',     tx: 21, ty: 2,  tw: 12, th: 9,  floor: '#2b3648', accent: '#38bdf8' },
  { id: 'medbay',       name: 'MedBay',        tx: 13, ty: 8,  tw: 6,  th: 6,  floor: '#1f3a40', accent: '#34d399' },
  { id: 'upper_engine', name: 'Oberer Motor',  tx: 4,  ty: 3,  tw: 7,  th: 6,  floor: '#322b3d', accent: '#fb923c' },
  { id: 'reactor',      name: 'Reaktor',       tx: 2,  ty: 13, tw: 6,  th: 8,  floor: '#2c2638', accent: '#a78bfa' },
  { id: 'security',     name: 'Sicherheit',    tx: 10, ty: 15, tw: 5,  th: 5,  floor: '#242c3b', accent: '#60a5fa' },
  { id: 'lower_engine', name: 'Unterer Motor', tx: 4,  ty: 24, tw: 7,  th: 6,  floor: '#322b3d', accent: '#fb923c' },
  { id: 'electrical',   name: 'Elektrik',      tx: 14, ty: 21, tw: 7,  th: 7,  floor: '#292e3a', accent: '#facc15' },
  { id: 'storage',      name: 'Lager',         tx: 23, ty: 20, tw: 9,  th: 10, floor: '#2f2d2b', accent: '#d97706' },
  { id: 'admin',        name: 'Admin',         tx: 34, ty: 14, tw: 7,  th: 6,  floor: '#213339', accent: '#2dd4bf' },
  { id: 'navigation',   name: 'Navigation',    tx: 44, ty: 11, tw: 7,  th: 8,  floor: '#1f2b3f', accent: '#818cf8' },
  { id: 'shields',      name: 'Schilde',       tx: 37, ty: 23, tw: 7,  th: 7,  floor: '#2b3242', accent: '#f472b6' }
];

// Wide corridors connecting every room smoothly
export const CORRIDORS = [
  // Upper Engine <-> Cafeteria
  { tx: 11, ty: 5, tw: 10, th: 3 },
  // MedBay <-> Upper corridor
  { tx: 15, ty: 7, tw: 2, th: 2 },
  // Upper Engine <-> Reactor <-> Lower Engine (west vertical spine)
  { tx: 5, ty: 9, tw: 3, th: 15 },
  // Reactor <-> Security hallway
  { tx: 8, ty: 16, tw: 3, th: 3 },
  // Lower Engine <-> Electrical <-> Storage (south horizontal spine)
  { tx: 11, ty: 26, tw: 12, th: 3 },
  // Electrical entrance from south corridor
  { tx: 16, ty: 27, tw: 3, th: 2 },
  // Cafeteria <-> Storage (central vertical spine)
  { tx: 25, ty: 11, tw: 4, th: 9 },
  // Central spine <-> Admin
  { tx: 29, ty: 15, tw: 5, th: 3 },
  // Cafeteria <-> Navigation (east-north corridor)
  { tx: 33, ty: 6, tw: 9, th: 3 },
  { tx: 40, ty: 6, tw: 3, th: 10 },
  { tx: 42, ty: 13, tw: 2, th: 3 },
  // Storage <-> Shields <-> Navigation (east-south corridor)
  { tx: 32, ty: 25, tw: 5, th: 3 },
  { tx: 40, ty: 19, tw: 3, th: 5 }
];

// Sabotageable doors (tile strips)
export const DOORS = [
  { id: 'door_caf_w',  roomId: 'cafeteria',  label: 'Cafeteria West',  tx: 20, ty: 5,  tw: 1, th: 3 },
  { id: 'door_caf_s',  roomId: 'cafeteria',  label: 'Cafeteria Süd',   tx: 25, ty: 11, tw: 4, th: 1 },
  { id: 'door_med',    roomId: 'medbay',     label: 'MedBay',          tx: 15, ty: 7,  tw: 2, th: 1 },
  { id: 'door_sec',    roomId: 'security',   label: 'Sicherheit',      tx: 9,  ty: 16, tw: 1, th: 3 },
  { id: 'door_elec',   roomId: 'electrical', label: 'Elektrik',        tx: 16, ty: 27, tw: 3, th: 1 },
  { id: 'door_stor',   roomId: 'storage',    label: 'Lager Nord',      tx: 25, ty: 19, tw: 4, th: 1 }
];

// 3 Interconnected Vent Loops (Impostors only)
export const VENTS = [
  // Loop A: Security <-> MedBay <-> Electrical
  { id: 'v_sec',  roomId: 'security',     x: 11.5 * TILE, y: 16.5 * TILE, links: ['v_med', 'v_elec'] },
  { id: 'v_med',  roomId: 'medbay',       x: 14.5 * TILE, y: 12.2 * TILE, links: ['v_sec', 'v_elec'] },
  { id: 'v_elec', roomId: 'electrical',   x: 15.5 * TILE, y: 22.5 * TILE, links: ['v_sec', 'v_med'] },
  // Loop B: Reactor <-> Upper Engine <-> Lower Engine
  { id: 'v_reac', roomId: 'reactor',      x: 4.5 * TILE,  y: 14.5 * TILE, links: ['v_ueng', 'v_leng'] },
  { id: 'v_ueng', roomId: 'upper_engine', x: 9.2 * TILE,  y: 4.5 * TILE,  links: ['v_reac', 'v_leng'] },
  { id: 'v_leng', roomId: 'lower_engine', x: 9.2 * TILE,  y: 28.2 * TILE, links: ['v_reac', 'v_ueng'] },
  // Loop C: Cafeteria <-> Admin <-> Navigation <-> Shields
  { id: 'v_caf',  roomId: 'cafeteria',    x: 31.2 * TILE, y: 9.2 * TILE,  links: ['v_adm', 'v_nav'] },
  { id: 'v_adm',  roomId: 'admin',        x: 35.5 * TILE, y: 18.2 * TILE, links: ['v_caf', 'v_shd'] },
  { id: 'v_nav',  roomId: 'navigation',   x: 49.0 * TILE, y: 12.5 * TILE, links: ['v_caf', 'v_shd'] },
  { id: 'v_shd',  roomId: 'shields',      x: 42.2 * TILE, y: 28.2 * TILE, links: ['v_adm', 'v_nav'] }
];

// 8 Interactive Task Stations across the spaceship
export const TASK_STATIONS = [
  { id: 't_wires_elec',  type: 'wires',     name: 'Kabel verbinden',      roomId: 'electrical',   x: 18.5 * TILE, y: 22.2 * TILE },
  { id: 't_wires_stor',  type: 'wires',     name: 'Kabel verbinden',      roomId: 'storage',      x: 24.5 * TILE, y: 21.5 * TILE },
  { id: 't_swipe_admin', type: 'swipe',     name: 'Ausweis durchziehen',  roomId: 'admin',        x: 38.8 * TILE, y: 15.5 * TILE },
  { id: 't_dl_caf',      type: 'download',  name: 'Daten herunterladen',  roomId: 'cafeteria',    x: 29.8 * TILE, y: 3.3 * TILE },
  { id: 't_dl_nav',      type: 'download',  name: 'Daten hochladen',      roomId: 'navigation',   x: 47.5 * TILE, y: 14.8 * TILE },
  { id: 't_ast_nav',     type: 'asteroids', name: 'Asteroiden abschießen',roomId: 'navigation',   x: 49.2 * TILE, y: 17.2 * TILE },
  { id: 't_key_reac',    type: 'keypad',    name: 'Zahlenfeld entsperren',roomId: 'reactor',      x: 3.5 * TILE,  y: 19.2 * TILE },
  { id: 't_shd_shields', type: 'shields',   name: 'Schilde aktivieren',   roomId: 'shields',      x: 40.5 * TILE, y: 25.0 * TILE },
  { id: 't_scan_med',    type: 'medscan',   name: 'MedBay-Scan',          roomId: 'medbay',       x: 16.5 * TILE, y: 11.5 * TILE },
  { id: 't_trash_caf',   type: 'trash',     name: 'Müll ablassen',        roomId: 'cafeteria',    x: 31.5 * TILE, y: 4.5 * TILE },
  { id: 't_trash_stor',  type: 'trash',     name: 'Müll ablassen',        roomId: 'storage',      x: 29.5 * TILE, y: 28.2 * TILE }
];

// Special interactive consoles
export const CONSOLES = {
  emergency:     { id: 'emergency',     label: 'Notfall-Knopf',       roomId: 'cafeteria',  x: 27.0 * TILE, y: 6.5 * TILE,  radius: 56 },
  adminMap:      { id: 'adminMap',      label: 'Admin-Karte',         roomId: 'admin',      x: 36.8 * TILE, y: 17.2 * TILE, radius: 52 },
  securityCams:  { id: 'securityCams',  label: 'Sicherheitskameras',  roomId: 'security',   x: 12.2 * TILE, y: 16.0 * TILE, radius: 52 },
  lightsFix:     { id: 'lightsFix',     label: 'Licht reparieren',    roomId: 'electrical', x: 16.5 * TILE, y: 22.0 * TILE, radius: 54 },
  reactorFixTop: { id: 'reactorFixTop', label: 'Reaktor-Scanner 1',   roomId: 'reactor',    x: 3.5 * TILE,  y: 14.2 * TILE, radius: 56 },
  reactorFixBot: { id: 'reactorFixBot', label: 'Reaktor-Scanner 2',   roomId: 'reactor',    x: 3.5 * TILE,  y: 19.8 * TILE, radius: 56 }
};

// 4 Live Security Camera viewpoints
export const SECURITY_CAMERAS = [
  { id: 'cam_caf',  name: 'Cafeteria-Flur', x: 20.5 * TILE, y: 6.5 * TILE },
  { id: 'cam_med',  name: 'MedBay-Flur',    x: 15.5 * TILE, y: 7.5 * TILE },
  { id: 'cam_reac', name: 'Reaktor-Flur',   x: 7.5 * TILE,  y: 17.0 * TILE },
  { id: 'cam_nav',  name: 'Navigation',     x: 42.5 * TILE, y: 14.5 * TILE }
];

// Spawn ring around the Cafeteria table
export function getCafeteriaSpawn(slotIndex, totalPlayers = 10) {
  const cx = 27.0 * TILE;
  const cy = 6.5 * TILE;
  const angle = (slotIndex / Math.max(1, totalPlayers)) * Math.PI * 2 - Math.PI / 2;
  return {
    x: cx + Math.cos(angle) * 110,
    y: cy + Math.sin(angle) * 92
  };
}

// Build static walkability & room-id lookup grid
const WALK_GRID = new Uint8Array(GRID_W * GRID_H);
const ROOM_INDEX_GRID = new Int8Array(GRID_W * GRID_H).fill(-1);

function carveRect(tx, ty, tw, th, roomIdx = -1) {
  for (let y = ty; y < ty + th; y++) {
    for (let x = tx; x < tx + tw; x++) {
      if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) continue;
      const idx = y * GRID_W + x;
      WALK_GRID[idx] = 1;
      if (roomIdx >= 0) ROOM_INDEX_GRID[idx] = roomIdx;
    }
  }
}

ROOMS.forEach((r, idx) => carveRect(r.tx, r.ty, r.tw, r.th, idx));
CORRIDORS.forEach((c) => carveRect(c.tx, c.ty, c.tw, c.th, -1));

export function isTileWalkable(tx, ty, closedDoorIds = null) {
  if (tx < 0 || tx >= GRID_W || ty < 0 || ty >= GRID_H) return false;
  if (WALK_GRID[ty * GRID_W + tx] === 0) return false;
  if (closedDoorIds && closedDoorIds.size > 0) {
    for (const d of DOORS) {
      if (!closedDoorIds.has(d.id)) continue;
      if (tx >= d.tx && tx < d.tx + d.tw && ty >= d.ty && ty < d.ty + d.th) {
        return false;
      }
    }
  }
  return true;
}

export function getRoomAt(wx, wy) {
  const tx = Math.floor(wx / TILE);
  const ty = Math.floor(wy / TILE);
  if (tx < 0 || tx >= GRID_W || ty < 0 || ty >= GRID_H) return null;
  const rIdx = ROOM_INDEX_GRID[ty * GRID_W + tx];
  return rIdx >= 0 ? ROOMS[rIdx] : null;
}

/**
 * Resolves smooth circle movement against tile walls and closed sabotage doors.
 * Ghosts pass freely through walls & closed doors (clamped to ship bounds).
 */
export function moveWithCollision(x, y, dx, dy, { radius = PLAYER_RADIUS, isGhost = false, closedDoorIds = null } = {}) {
  if (isGhost) {
    return {
      x: Math.max(TILE, Math.min(WORLD_W - TILE, x + dx)),
      y: Math.max(TILE, Math.min(WORLD_H - TILE, y + dy))
    };
  }

  const canStand = (nx, ny) => {
    const r = radius;
    const pts = [
      [nx - r, ny - r],
      [nx + r, ny - r],
      [nx - r, ny + r],
      [nx + r, ny + r]
    ];
    for (const [px, py] of pts) {
      if (!isTileWalkable(Math.floor(px / TILE), Math.floor(py / TILE), closedDoorIds)) {
        return false;
      }
    }
    return true;
  };

  let curX = x;
  let curY = y;

  if (dx !== 0 && canStand(curX + dx, curY)) {
    curX += dx;
  }
  if (dy !== 0 && canStand(curX, curY + dy)) {
    curY += dy;
  }

  return { x: curX, y: curY };
}

/**
 * Fast 2D DDA raycast visibility polygon around (ox, oy) up to `maxRadius`.
 * Returns array of `{ x, y }` world points forming the lit vision polygon.
 */
export function computeVisibilityPolygon(ox, oy, maxRadius, closedDoorIds = null, rayCount = 96) {
  const pts = [];
  const stepSize = 10;

  for (let i = 0; i < rayCount; i++) {
    const angle = (i / rayCount) * Math.PI * 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let dist = 0;

    while (dist < maxRadius) {
      dist = Math.min(maxRadius, dist + stepSize);
      const px = ox + cos * dist;
      const py = oy + sin * dist;
      const tx = Math.floor(px / TILE);
      const ty = Math.floor(py / TILE);
      if (!isTileWalkable(tx, ty, closedDoorIds)) {
        break;
      }
    }

    pts.push({
      x: ox + cos * dist,
      y: oy + sin * dist
    });
  }

  return pts;
}
