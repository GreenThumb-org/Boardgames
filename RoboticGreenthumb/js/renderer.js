// Robotic Greenthumb – 2.5D Top-Down Industrial Sci-Fi Canvas Renderer
// Pre-rendered 128x128 Offscreen Sprite Atlas + Articulated Rovers + Rich Particles
// Pure Vanilla ES6+ Module

import {
  TILE_SIZE,
  ELEVATION,
  RESOURCE_NODES,
  RESOURCES,
  ROBOT_TYPES,
  BUILDINGS,
  TEAM_SLOTS,
  BATTERY_LOW_THRESHOLD,
  BATTLE_TOOL_REACH_TILES,
  ROCKET_RANGE_TILES,
  getRotatedFootprint,
  getBuildingDoorTile
} from './constants.js';

const ATLAS_SIZE = 128;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function tileHash(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = (h ^ (h >>> 13)) * 1274126177;
  return ((h ^ (h >>> 16)) >>> 0);
}

function getSeatColor(sim, seat) {
  const mode = sim?.mode || '1v1';
  const slots = TEAM_SLOTS[mode] || TEAM_SLOTS['1v1'];
  const found = slots[seat];
  if (found) return found.color;
  return seat % 2 === 0 ? '#3b82f6' : '#ef4444';
}

function getSeatTeam(sim, seat) {
  if (seat === null || seat === undefined) return 0;
  const mode = sim?.mode || '1v1';
  const slots = TEAM_SLOTS[mode] || TEAM_SLOTS['1v1'];
  const found = slots[seat];
  if (found) return found.team;
  return seat % 2 === 0 ? 1 : 2;
}

function getRobotCargo(r) {
  const raw = r.cargo || r.carry || r.carrying;
  if (!raw) return null;
  if (typeof raw === 'string') return { resource: raw, amount: 1 };
  const resource = raw.resource || raw.type || raw.id;
  const amount = raw.amount ?? 1;
  if (!resource || amount <= 0) return null;
  return { resource, amount };
}

function createOffscreen(size = ATLAS_SIZE) {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  return c;
}

// ============================================================================
// PRE-RENDERED 128x128 OFFSCREEN SPRITE ATLAS (CACHED ONCE AT BOOT)
// ============================================================================
class SpriteAtlas {
  constructor() {
    this.ready = false;
    this.terrain = { low: [], mid: [], high: [] };
    this.nodes = {};
    this.roads = new Array(16).fill(null);
    this.slopeOverlay = null;
    this._init();
  }

  _init() {
    if (typeof document === 'undefined') return;

    // 1. Pre-render 3 subtle variants per elevation level for organic non-repeating terrain
    for (let v = 0; v < 3; v++) {
      this.terrain.low.push(this._buildTerrainTile('low', 1001 + v * 97));
      this.terrain.mid.push(this._buildTerrainTile('mid', 2003 + v * 113));
      this.terrain.high.push(this._buildTerrainTile('high', 3007 + v * 131));
    }

    // 2. Pre-render crisp 128x128 resource node sprites
    this.nodes[RESOURCE_NODES.TREE] = this._buildTreeSprite();
    this.nodes[RESOURCE_NODES.GRANITE] = this._buildGraniteSprite();
    this.nodes[RESOURCE_NODES.IRON] = this._buildIronSprite();
    this.nodes[RESOURCE_NODES.QUARTZ] = this._buildQuartzSprite();
    this.nodes[RESOURCE_NODES.OIL] = this._buildOilSprite();
    this.nodes[RESOURCE_NODES.CROP] = this._buildCropSprite();

    // 3. Pre-render all 16 bitmask auto-tiled asphalt road shapes (N=1, E=2, S=4, W=8)
    for (let mask = 0; mask < 16; mask++) {
      this.roads[mask] = this._buildRoadTile(mask);
    }

    // 4. Pre-render industrial slope grate texture
    this.slopeOverlay = this._buildSlopeTile();

    this.ready = true;
  }

  _buildTerrainTile(level, seed) {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const S = ATLAS_SIZE;
    const rng = mulberry32(seed);

    // Base palette per elevation
    let baseA, baseB, speckDark, speckLight, accentColor;
    if (level === 'low') {
      // Deep mossy basin
      baseA = '#234632';
      baseB = '#1d3c2b';
      speckDark = 'rgba(12, 29, 20, 0.34)';
      speckLight = 'rgba(74, 140, 96, 0.22)';
      accentColor = 'rgba(52, 118, 82, 0.28)';
    } else if (level === 'mid') {
      // Olive/slate plains
      baseA = '#376242';
      baseB = '#325a3c';
      speckDark = 'rgba(26, 48, 34, 0.24)';
      speckLight = 'rgba(134, 186, 128, 0.18)';
      accentColor = 'rgba(92, 112, 102, 0.2)';
    } else {
      // Warm sunlit highland plateau
      baseA = '#588250';
      baseB = '#4f7748';
      speckDark = 'rgba(48, 70, 40, 0.22)';
      speckLight = 'rgba(216, 232, 168, 0.24)';
      accentColor = 'rgba(182, 174, 138, 0.28)';
    }

    const grad = ctx.createLinearGradient(0, 0, S, S);
    grad.addColorStop(0, baseA);
    grad.addColorStop(1, baseB);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, S, S);

    // Soft organic mottled patches
    for (let i = 0; i < 22; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const r = 10 + rng() * 20;
      ctx.fillStyle = i % 2 === 0 ? speckDark : speckLight;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Fine mineral / organic grain
    for (let i = 0; i < 160; i++) {
      const x = rng() * S;
      const y = rng() * S;
      const w = 1.5 + rng() * 3.2;
      const h = 1.2 + rng() * 2.4;
      ctx.fillStyle = rng() > 0.48 ? speckLight : speckDark;
      ctx.fillRect(x, y, w, h);
    }

    // Elevation-specific micro-details
    if (level === 'low') {
      // Damp moss tufts & dark slate pebbles
      for (let i = 0; i < 14; i++) {
        const x = 6 + rng() * (S - 12);
        const y = 6 + rng() * (S - 12);
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.ellipse(x, y, 4 + rng() * 5, 2.5 + rng() * 3, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (level === 'mid') {
      // Subtle grass blades & olive-slate texture
      ctx.strokeStyle = 'rgba(148, 206, 138, 0.22)';
      ctx.lineWidth = 1.5;
      for (let i = 0; i < 18; i++) {
        const x = 6 + rng() * (S - 12);
        const y = 8 + rng() * (S - 14);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 2, y - 5);
        ctx.moveTo(x, y);
        ctx.lineTo(x + 2.5, y - 4.5);
        ctx.stroke();
      }
    } else {
      // Sunlit plateau pebbles with tiny shadows
      for (let i = 0; i < 16; i++) {
        const x = 8 + rng() * (S - 16);
        const y = 8 + rng() * (S - 16);
        const rx = 2.2 + rng() * 3.5;
        const ry = 1.6 + rng() * 2.5;
        ctx.fillStyle = 'rgba(20, 32, 18, 0.26)';
        ctx.beginPath();
        ctx.ellipse(x + 1.5, y + 1.5, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    return c;
  }

  _buildTreeSprite() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const cx = 64, cy = 62;

    // Grounded soft ambient shadow
    const shGrad = ctx.createRadialGradient(cx + 12, cy + 18, 6, cx + 12, cy + 18, 44);
    shGrad.addColorStop(0, 'rgba(6, 18, 12, 0.52)');
    shGrad.addColorStop(1, 'rgba(6, 18, 12, 0)');
    ctx.fillStyle = shGrad;
    ctx.beginPath();
    ctx.ellipse(cx + 12, cy + 18, 44, 32, 0.1, 0, Math.PI * 2);
    ctx.fill();

    // Trunk & root flare
    ctx.fillStyle = '#5c3415';
    ctx.beginPath();
    ctx.roundRect(cx - 8, cy + 10, 16, 26, 4);
    ctx.fill();
    ctx.fillStyle = '#7c4a21';
    ctx.fillRect(cx - 5, cy + 10, 5, 24);

    // Lower dark canopy boughs
    const lowerClusters = [
      [-22, 6, 22], [22, 8, 21], [0, 16, 23], [-16, -12, 21], [18, -10, 20]
    ];
    ctx.fillStyle = '#14532d';
    for (const [dx, dy, r] of lowerClusters) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Mid foliage volume
    const midClusters = [
      [-15, -4, 21], [15, -2, 20], [0, 6, 22], [0, -16, 22]
    ];
    ctx.fillStyle = '#15803d';
    for (const [dx, dy, r] of midClusters) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Sunlit upper canopy crown (top-left light)
    const topClusters = [
      [-11, -12, 16], [8, -11, 14], [-3, -2, 15]
    ];
    ctx.fillStyle = '#22c55e';
    for (const [dx, dy, r] of topClusters) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    // Crisp sunlit leaf highlights
    ctx.fillStyle = '#86efac';
    ctx.beginPath();
    ctx.arc(cx - 12, cy - 17, 7, 0, Math.PI * 2);
    ctx.arc(cx + 3, cy - 16, 5, 0, Math.PI * 2);
    ctx.arc(cx - 6, cy - 6, 4.5, 0, Math.PI * 2);
    ctx.fill();

    return c;
  }

  _buildGraniteSprite() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const cx = 64, cy = 66;

    // Grounded shadow
    ctx.fillStyle = 'rgba(8, 16, 14, 0.45)';
    ctx.beginPath();
    ctx.ellipse(cx + 9, cy + 16, 46, 30, 0.08, 0, Math.PI * 2);
    ctx.fill();

    // Main faceted boulder base (dark underside)
    ctx.fillStyle = '#475569';
    ctx.beginPath();
    ctx.moveTo(cx - 42, cy + 12);
    ctx.lineTo(cx - 28, cy - 30);
    ctx.lineTo(cx + 12, cy - 36);
    ctx.lineTo(cx + 42, cy - 6);
    ctx.lineTo(cx + 34, cy + 28);
    ctx.lineTo(cx - 14, cy + 32);
    ctx.closePath();
    ctx.fill();

    // Mid stone face
    ctx.fillStyle = '#94a3b8';
    ctx.beginPath();
    ctx.moveTo(cx - 38, cy + 4);
    ctx.lineTo(cx - 24, cy - 28);
    ctx.lineTo(cx + 12, cy - 33);
    ctx.lineTo(cx + 34, cy - 6);
    ctx.lineTo(cx + 14, cy + 16);
    ctx.lineTo(cx - 16, cy + 14);
    ctx.closePath();
    ctx.fill();

    // Sunlit top facet
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy - 28);
    ctx.lineTo(cx + 12, cy - 33);
    ctx.lineTo(cx + 18, cy - 10);
    ctx.lineTo(cx - 10, cy - 4);
    ctx.closePath();
    ctx.fill();

    // Bright bevel ridge
    ctx.strokeStyle = '#f1f5f9';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(cx - 22, cy - 25);
    ctx.lineTo(cx + 10, cy - 30);
    ctx.stroke();

    // Secondary smaller rock
    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.moveTo(cx + 16, cy + 26);
    ctx.lineTo(cx + 26, cy + 6);
    ctx.lineTo(cx + 46, cy + 12);
    ctx.lineTo(cx + 42, cy + 30);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#cbd5e1';
    ctx.beginPath();
    ctx.moveTo(cx + 26, cy + 6);
    ctx.lineTo(cx + 42, cy + 11);
    ctx.lineTo(cx + 32, cy + 18);
    ctx.closePath();
    ctx.fill();

    // Mineral speckles
    const rng = mulberry32(4401);
    for (let i = 0; i < 24; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(15, 23, 42, 0.35)' : 'rgba(248, 250, 252, 0.45)';
      ctx.fillRect(cx - 26 + rng() * 52, cy - 22 + rng() * 40, 3, 3);
    }

    return c;
  }

  _buildIronSprite() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const cx = 64, cy = 66;

    // Grounded shadow
    ctx.fillStyle = 'rgba(10, 12, 12, 0.48)';
    ctx.beginPath();
    ctx.ellipse(cx + 9, cy + 16, 46, 30, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dark ironstone matrix
    ctx.fillStyle = '#3f3b38';
    ctx.beginPath();
    ctx.moveTo(cx - 42, cy + 14);
    ctx.lineTo(cx - 26, cy - 32);
    ctx.lineTo(cx + 18, cy - 34);
    ctx.lineTo(cx + 44, cy + 2);
    ctx.lineTo(cx + 28, cy + 30);
    ctx.lineTo(cx - 20, cy + 32);
    ctx.closePath();
    ctx.fill();

    // Mid-tone basalt facet
    ctx.fillStyle = '#57534e';
    ctx.beginPath();
    ctx.moveTo(cx - 34, cy + 4);
    ctx.lineTo(cx - 22, cy - 28);
    ctx.lineTo(cx + 15, cy - 30);
    ctx.lineTo(cx + 32, cy - 2);
    ctx.lineTo(cx + 4, cy + 16);
    ctx.closePath();
    ctx.fill();

    // Rich rusty hematite iron ore veins
    const veins = [
      [[-24, -10], [-6, -24], [8, -14], [-10, 2]],
      [[6, -6], [26, -12], [32, 4], [12, 10]],
      [[-18, 8], [2, 4], [10, 22], [-14, 24]]
    ];
    for (const poly of veins) {
      ctx.fillStyle = '#c2410c';
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(cx + x, cy + y) : ctx.lineTo(cx + x, cy + y)));
      ctx.closePath();
      ctx.fill();

      // Oxidized orange highlight edge
      ctx.fillStyle = '#f97316';
      ctx.beginPath();
      ctx.arc(cx + poly[0][0] + 6, cy + poly[0][1] + 2, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    // Metallic specular glints
    ctx.fillStyle = '#fed7aa';
    ctx.fillRect(cx - 10, cy - 18, 6, 4);
    ctx.fillRect(cx + 18, cy - 6, 6, 4);
    ctx.fillRect(cx - 6, cy + 12, 5, 3);

    return c;
  }

  _buildQuartzSprite() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const cx = 64, cy = 72;

    // Cyan ambient crystal glow on ground
    const glow = ctx.createRadialGradient(cx, cy, 8, cx, cy, 54);
    glow.addColorStop(0, 'rgba(56, 189, 248, 0.45)');
    glow.addColorStop(0.6, 'rgba(56, 189, 248, 0.14)');
    glow.addColorStop(1, 'rgba(56, 189, 248, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, 54, 0, Math.PI * 2);
    ctx.fill();

    // Base rock bed
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.ellipse(cx, cy + 12, 34, 18, 0, 0, Math.PI * 2);
    ctx.fill();

    // Helper to draw a 2.5D faceted crystal spire
    const drawSpire = (bx, by, len, w, angle, colA, colB) => {
      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(angle);
      // Left lit facet
      ctx.fillStyle = colA;
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(-w, -len * 0.25);
      ctx.lineTo(-w * 0.75, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      // Right shaded facet
      ctx.fillStyle = colB;
      ctx.beginPath();
      ctx.moveTo(0, -len);
      ctx.lineTo(w, -len * 0.25);
      ctx.lineTo(w * 0.75, 0);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      // Crisp specular center ridge
      ctx.strokeStyle = '#f0f9ff';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(0, -len + 2);
      ctx.lineTo(0, -4);
      ctx.stroke();
      ctx.restore();
    };

    drawSpire(cx - 18, cy + 8, 44, 12, -0.42, '#7dd3fc', '#0284c7');
    drawSpire(cx + 18, cy + 10, 42, 12, 0.44, '#bae6fd', '#0369a1');
    drawSpire(cx - 6, cy + 12, 62, 15, -0.1, '#e0f2fe', '#38bdf8');
    drawSpire(cx + 10, cy + 14, 52, 13, 0.16, '#f0f9ff', '#0ea5e9');

    return c;
  }

  _buildOilSprite() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const cx = 64, cy = 64;

    // Raised muddy crater rim
    const rimGrad = ctx.createRadialGradient(cx, cy, 24, cx, cy, 56);
    rimGrad.addColorStop(0, '#1e293b');
    rimGrad.addColorStop(0.65, '#3b2f24');
    rimGrad.addColorStop(0.88, '#292118');
    rimGrad.addColorStop(1, 'rgba(41, 33, 24, 0)');
    ctx.fillStyle = rimGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, 56, 46, 0, 0, Math.PI * 2);
    ctx.fill();

    // Inner obsidian oil crater
    ctx.fillStyle = '#090d16';
    ctx.beginPath();
    ctx.ellipse(cx, cy, 42, 33, -0.06, 0, Math.PI * 2);
    ctx.fill();

    // Subtle iridescent slick bands
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(cx - 5, cy - 4, 26, 18, 0.15, 0.2, Math.PI * 1.15);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(168, 85, 247, 0.24)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.ellipse(cx + 6, cy + 4, 20, 13, -0.2, Math.PI, Math.PI * 1.9);
    ctx.stroke();

    // Oil bubbles
    ctx.fillStyle = 'rgba(148, 163, 184, 0.35)';
    ctx.beginPath();
    ctx.arc(cx - 14, cy + 6, 4.5, 0, Math.PI * 2);
    ctx.arc(cx + 16, cy - 8, 3.2, 0, Math.PI * 2);
    ctx.fill();

    return c;
  }

  _buildCropSprite() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const S = ATLAS_SIZE;

    // Plowed rich loam field pad
    ctx.fillStyle = '#573619';
    ctx.beginPath();
    ctx.roundRect(10, 10, S - 20, S - 20, 10);
    ctx.fill();

    // Furrow trenches + golden wheat rows
    for (let row = 22; row <= S - 22; row += 18) {
      ctx.fillStyle = '#3f250f';
      ctx.fillRect(16, row + 4, S - 32, 6);

      // Golden crop stalks
      ctx.fillStyle = '#ca8a04';
      ctx.fillRect(16, row - 3, S - 32, 8);
      ctx.fillStyle = '#facc15';
      for (let x = 20; x < S - 22; x += 12) {
        ctx.beginPath();
        ctx.ellipse(x, row, 5, 3.2, -0.25, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fef08a';
      for (let x = 24; x < S - 22; x += 18) {
        ctx.fillRect(x, row - 2, 4, 2.5);
      }
    }

    return c;
  }

  _buildSlopeTile() {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const S = ATLAS_SIZE;

    // Concrete ramp bed
    ctx.fillStyle = 'rgba(148, 163, 184, 0.34)';
    ctx.beginPath();
    ctx.roundRect(8, 8, S - 16, S - 16, 8);
    ctx.fill();

    // Side metallic guide rails
    ctx.fillStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.fillRect(10, 12, 8, S - 24);
    ctx.fillRect(S - 18, 12, 8, S - 24);

    // Industrial chevron grate markings pointing up-slope (-Y)
    ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let y = 34; y <= S - 24; y += 26) {
      ctx.beginPath();
      ctx.moveTo(30, y + 10);
      ctx.lineTo(S * 0.5, y - 6);
      ctx.lineTo(S - 30, y + 10);
      ctx.stroke();
    }

    return c;
  }

  // 16-tile bitmask auto-tiled asphalt road (N=1, E=2, S=4, W=8)
  _buildRoadTile(mask) {
    const c = createOffscreen(ATLAS_SIZE);
    if (!c) return null;
    const ctx = c.getContext('2d');
    const S = ATLAS_SIZE;
    const mid = S * 0.5;
    const N = (mask & 1) !== 0;
    const E = (mask & 2) !== 0;
    const S_ = (mask & 4) !== 0;
    const W = (mask & 8) !== 0;

    const roadW = 76; // asphalt width out of 128
    const curbW = 90; // outer curb width out of 128

    // Helper to stroke the road geometry at a given width
    const traceRoadShape = (lineWidth) => {
      ctx.lineWidth = lineWidth;
      ctx.lineCap = 'butt';
      ctx.lineJoin = 'round';

      // Smooth curved 90-degree corners for L-turns (NE=3, ES=6, SW=12, WN=9)
      if (mask === 3) {
        ctx.beginPath();
        ctx.arc(S, 0, mid, Math.PI * 0.5, Math.PI);
        ctx.stroke();
        return;
      }
      if (mask === 6) {
        ctx.beginPath();
        ctx.arc(S, S, mid, Math.PI, Math.PI * 1.5);
        ctx.stroke();
        return;
      }
      if (mask === 12) {
        ctx.beginPath();
        ctx.arc(0, S, mid, Math.PI * 1.5, Math.PI * 2);
        ctx.stroke();
        return;
      }
      if (mask === 9) {
        ctx.beginPath();
        ctx.arc(0, 0, mid, 0, Math.PI * 0.5);
        ctx.stroke();
        return;
      }

      if (mask === 0) {
        // Isolated hub pad
        ctx.beginPath();
        ctx.arc(mid, mid, lineWidth * 0.5, 0, Math.PI * 2);
        ctx.fill();
        return;
      }

      // Draw center hub disk for junctions & dead-ends
      ctx.beginPath();
      ctx.arc(mid, mid, lineWidth * 0.5, 0, Math.PI * 2);
      ctx.fill();

      ctx.beginPath();
      if (N) { ctx.moveTo(mid, mid); ctx.lineTo(mid, 0); }
      if (E) { ctx.moveTo(mid, mid); ctx.lineTo(S, mid); }
      if (S_) { ctx.moveTo(mid, mid); ctx.lineTo(mid, S); }
      if (W) { ctx.moveTo(mid, mid); ctx.lineTo(0, mid); }
      ctx.stroke();
    };

    // 1. Subtle ground contact shadow
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.translate(3, 4);
    traceRoadShape(curbW + 4);
    ctx.restore();

    // 2. Concrete curb base
    ctx.strokeStyle = '#94a3b8';
    ctx.fillStyle = '#94a3b8';
    traceRoadShape(curbW);

    // 3. Inner curb bevel shadow
    ctx.strokeStyle = '#475569';
    ctx.fillStyle = '#475569';
    traceRoadShape(roadW + 4);

    // 4. Dark asphalt body
    ctx.strokeStyle = '#273240';
    ctx.fillStyle = '#273240';
    traceRoadShape(roadW);

    // 5. Asphalt aggregate grain (clipped to asphalt via source-atop)
    ctx.save();
    ctx.globalCompositeOperation = 'source-atop';
    const rng = mulberry32(9000 + mask * 37);
    for (let i = 0; i < 240; i++) {
      const gx = rng() * S;
      const gy = rng() * S;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(255, 255, 255, 0.06)' : 'rgba(10, 15, 24, 0.14)';
      ctx.fillRect(gx, gy, 2.5, 2.5);
    }
    ctx.restore();

    // 6. Subtle dashed lane centerline (dividing the two right-hand driving lanes)
    ctx.save();
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.48)';
    ctx.lineWidth = 4;
    ctx.setLineDash([12, 12]);
    ctx.lineCap = 'butt';

    if (mask === 3) {
      ctx.beginPath(); ctx.arc(S, 0, mid, Math.PI * 0.5, Math.PI); ctx.stroke();
    } else if (mask === 6) {
      ctx.beginPath(); ctx.arc(S, S, mid, Math.PI, Math.PI * 1.5); ctx.stroke();
    } else if (mask === 12) {
      ctx.beginPath(); ctx.arc(0, S, mid, Math.PI * 1.5, Math.PI * 2); ctx.stroke();
    } else if (mask === 9) {
      ctx.beginPath(); ctx.arc(0, 0, mid, 0, Math.PI * 0.5); ctx.stroke();
    } else if (mask === 0) {
      ctx.setLineDash([]);
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.35)';
      ctx.beginPath(); ctx.arc(mid, mid, 14, 0, Math.PI * 2); ctx.stroke();
    } else {
      const connCount = (N ? 1 : 0) + (E ? 1 : 0) + (S_ ? 1 : 0) + (W ? 1 : 0);
      const stop = connCount >= 3 ? 22 : 0;
      ctx.beginPath();
      if (N) { ctx.moveTo(mid, mid - stop); ctx.lineTo(mid, 0); }
      if (E) { ctx.moveTo(mid + stop, mid); ctx.lineTo(S, mid); }
      if (S_) { ctx.moveTo(mid, mid + stop); ctx.lineTo(mid, S); }
      if (W) { ctx.moveTo(mid - stop, mid); ctx.lineTo(0, mid); }
      ctx.stroke();

      // Intersection hub diamond
      if (connCount >= 3) {
        ctx.setLineDash([]);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.25)';
        ctx.beginPath();
        ctx.arc(mid, mid, 12, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    return c;
  }
}

// ============================================================================
// GAME RENDERER
// ============================================================================
export class GameRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = 0;
    this.height = 0;

    // Camera in world pixel coordinates (center of viewport)
    this.camera = {
      x: 1152,
      y: 1152,
      zoom: 1.0,
      minZoom: 0.45,
      maxZoom: 2.2
    };

    this._lastFogTick = -1;
    this._cachedFog = null;
    this._cachedFogTeam = -1;

    // Pre-rendered 128x128 offscreen sprite atlas
    this.atlas = new SpriteAtlas();

    // Smooth robot heading memory & ambient/combat particle system
    this._robotHeading = new Map();
    this._particles = [];
    this._lastRenderSec = 0;
    this._particleAccum = 0;

    this.resize();
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(1, Math.floor(rect.width || window.innerWidth));
    this.height = Math.max(1, Math.floor(rect.height || window.innerHeight));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
  }

  centerOnTile(tx, ty) {
    this.camera.x = (tx + 0.5) * TILE_SIZE;
    this.camera.y = (ty + 0.5) * TILE_SIZE;
  }

  panByScreenDelta(dx, dy) {
    this.camera.x -= dx / this.camera.zoom;
    this.camera.y -= dy / this.camera.zoom;
  }

  zoomAtScreenPoint(factor, sx, sy) {
    const before = this.screenToWorld(sx, sy);
    const nextZoom = Math.max(this.camera.minZoom, Math.min(this.camera.maxZoom, this.camera.zoom * factor));
    this.camera.zoom = nextZoom;
    const after = this.screenToWorld(sx, sy);
    this.camera.x += before.x - after.x;
    this.camera.y += before.y - after.y;
  }

  clampCamera(map) {
    if (!map) return;
    const maxW = map.width * TILE_SIZE;
    const maxH = map.height * TILE_SIZE;
    const pad = TILE_SIZE * 4;
    this.camera.x = Math.max(-pad, Math.min(maxW + pad, this.camera.x));
    this.camera.y = Math.max(-pad, Math.min(maxH + pad, this.camera.y));
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.width * 0.5) / this.camera.zoom + this.camera.x,
      y: (sy - this.height * 0.5) / this.camera.zoom + this.camera.y
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: (wx - this.camera.x) * this.camera.zoom + this.width * 0.5,
      y: (wy - this.camera.y) * this.camera.zoom + this.height * 0.5
    };
  }

  screenToTile(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    return {
      x: Math.floor(w.x / TILE_SIZE),
      y: Math.floor(w.y / TILE_SIZE)
    };
  }

  tileToScreen(tx, ty) {
    return this.worldToScreen(tx * TILE_SIZE, ty * TILE_SIZE);
  }

  _getVisibleBounds(map) {
    const tl = this.screenToTile(0, 0);
    const br = this.screenToTile(this.width, this.height);
    return {
      minX: Math.max(0, tl.x - 2),
      minY: Math.max(0, tl.y - 2),
      maxX: Math.min(map.width - 1, br.x + 2),
      maxY: Math.min(map.height - 1, br.y + 2)
    };
  }

  _getFog(sim, team) {
    if (!sim || !sim.map) return null;
    if (sim.fog && sim.fog[team]) {
      return sim.fog[team];
    }
    if (sim.fogByTeam && sim.fogByTeam[team]) {
      return sim.fogByTeam[team];
    }
    const tick = sim.tick ?? 0;
    if (this._cachedFog && this._lastFogTick === tick && this._cachedFogTeam === team) {
      return this._cachedFog;
    }
    this._cachedFog = sim.map.computeFogOfWar(sim.buildings || [], sim.robots || [], team);
    this._lastFogTick = tick;
    this._cachedFogTeam = team;
    return this._cachedFog;
  }

  render(sim, viewState = {}, nowSec = performance.now() / 1000) {
    const dt = this._lastRenderSec > 0 ? Math.min(0.05, Math.max(0, nowSec - this._lastRenderSec)) : 0.016;
    this._lastRenderSec = nowSec;

    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. Ocean backdrop with subtle animated shimmer
    this._drawOceanBackdrop(ctx, nowSec);

    if (!sim || !sim.map) {
      ctx.restore();
      return;
    }

    const map = sim.map;
    const myTeam = viewState.myTeam || 1;
    const fog = this._getFog(sim, myTeam);
    const bounds = this._getVisibleBounds(map);

    // Update ambient & combat particles
    this._updateParticles(sim, bounds, fog, dt);

    // World transform
    ctx.save();
    ctx.translate(this.width * 0.5, this.height * 0.5);
    ctx.scale(this.camera.zoom, this.camera.zoom);
    ctx.translate(-this.camera.x, -this.camera.y);

    // 2. Island Terrain, Pre-rendered Textures, 2.5D Cliffs & Slope Ramps
    this._drawTerrain(ctx, map, bounds, nowSec);

    // 2b. Contextual Grid (ONLY when placing buildings, laying roads, or removing roads)
    if (viewState.tool === 'build' || viewState.tool === 'road' || viewState.tool === 'removeRoad') {
      this._drawContextualGrid(ctx, map, bounds);
    }

    // 3. Territory Borders
    this._drawTerritoryBorders(ctx, map, bounds);

    // 4. 16-Tile Bitmask Auto-Tiled Asphalt Roads
    this._drawRoads(ctx, map, bounds, sim);

    // 5. 45s Colored Powder No-Build Zones
    this._drawPowderZones(ctx, map, bounds, nowSec);

    // 6. Pre-Rendered Resource Nodes
    this._drawResourceNodes(ctx, map, bounds, fog, nowSec);

    // 7. Detailed 2.5D Architectural Buildings + Physical Loading Pad Crates
    this._drawBuildings(ctx, sim, viewState, fog, nowSec);

    // 8. Articulated Mini-Rover Robots
    this._drawRobots(ctx, sim, viewState, fog, nowSec);

    // 9. Projectiles, Simulation Effects & Client Ambient/Combat Particles
    this._drawProjectiles(ctx, sim, fog, nowSec);
    this._drawEffects(ctx, sim, fog);
    this._drawParticles(ctx, map, fog);

    // 10. Fog of War Overlay
    if (fog) {
      this._drawFogOfWar(ctx, map, bounds, fog);
    }

    // 11. Interactive Overlays (Ghost, Road Preview, Remove Road, Battle Reach, Rocket Range)
    if (viewState.tool === 'build' && viewState.buildType && viewState.ghostTile) {
      this._drawPlacementGhost(ctx, sim, viewState, nowSec);
    }

    if (viewState.tool === 'road' && viewState.roadPath && viewState.roadPath.length > 0) {
      this._drawRoadPreview(ctx, viewState, nowSec);
    }

    if (viewState.tool === 'removeRoad' && viewState.hoverTile) {
      this._drawRemoveRoadOverlay(ctx, sim, viewState, nowSec);
    }

    if (viewState.tool === 'battle') {
      this._drawBattleOverlay(ctx, sim, viewState, nowSec);
    }

    if (viewState.tool === 'rocket' && viewState.rocketSourceBuilding) {
      this._drawRocketOverlay(ctx, viewState, nowSec);
    }

    ctx.restore();
    ctx.restore();
  }

  // ==========================================================================
  // 1. OCEAN BACKDROP
  // ==========================================================================
  _drawOceanBackdrop(ctx, nowSec) {
    const grad = ctx.createLinearGradient(0, 0, 0, this.height);
    grad.addColorStop(0, '#071b27');
    grad.addColorStop(0.5, '#0b2738');
    grad.addColorStop(1, '#061824');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);

    // Subtle animated shimmer lines aligned to world space
    ctx.save();
    ctx.strokeStyle = 'rgba(125, 211, 252, 0.085)';
    ctx.lineWidth = 1.5;
    const spacing = 48 * this.camera.zoom;
    if (spacing > 14) {
      const offsetX = ((-this.camera.x * this.camera.zoom) % spacing + spacing) % spacing;
      const offsetY = ((-this.camera.y * this.camera.zoom) % spacing + spacing) % spacing;
      for (let y = offsetY - spacing; y < this.height + spacing; y += spacing) {
        const waveShift = Math.sin(nowSec * 1.1 + y * 0.03) * 14;
        for (let x = offsetX - spacing; x < this.width + spacing; x += spacing * 2) {
          ctx.beginPath();
          ctx.moveTo(x + waveShift, y);
          ctx.lineTo(x + waveShift + spacing * 0.55, y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // ==========================================================================
  // 2. TERRAIN, 2.5D CLIFFS & SLOPE RAMPS
  // ==========================================================================
  _drawTerrain(ctx, map, bounds, nowSec) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;
    const atlasReady = this.atlas.ready;

    // Pass 1: Coastal water shelves & base pre-rendered terrain textures
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile) continue;

        const px = x * T;
        const py = y * T;

        if (tile.elevation === ELEVATION.WATER) {
          const nLand = map.isLand(x, y - 1);
          const sLand = map.isLand(x, y + 1);
          const wLand = map.isLand(x - 1, y);
          const eLand = map.isLand(x + 1, y);
          if (nLand || sLand || wLand || eLand) {
            // Shallow turquoise coastal shelf
            ctx.fillStyle = 'rgba(14, 116, 144, 0.34)';
            ctx.fillRect(px, py, T + 0.5, T + 0.5);
            // Animated coastal surf foam along land edges
            const surf = 0.22 + 0.1 * Math.sin(nowSec * 2.4 + x * 0.6 + y * 0.6);
            ctx.fillStyle = `rgba(186, 230, 253, ${surf.toFixed(3)})`;
            const foamW = 4 + Math.sin(nowSec * 2 + x + y) * 1.2;
            if (nLand) ctx.fillRect(px, py, T, foamW);
            if (sLand) ctx.fillRect(px, py + T - foamW, T, foamW);
            if (wLand) ctx.fillRect(px, py, foamW, T);
            if (eLand) ctx.fillRect(px + T - foamW, py, foamW, T);
          }
          continue;
        }

        if (atlasReady) {
          const idx = tileHash(x, y) % 3;
          let sprite = this.atlas.terrain.mid[idx];
          if (tile.elevation === ELEVATION.LOW) sprite = this.atlas.terrain.low[idx];
          else if (tile.elevation === ELEVATION.HIGH) sprite = this.atlas.terrain.high[idx];
          ctx.drawImage(sprite, px, py, T + 0.5, T + 0.5);
        } else {
          ctx.fillStyle = tile.elevation === ELEVATION.LOW ? '#234632'
            : (tile.elevation === ELEVATION.HIGH ? '#588250' : '#376242');
          ctx.fillRect(px, py, T + 0.5, T + 0.5);
        }

        // Subtle team territory ground wash
        if (tile.territoryTeam === 1) {
          ctx.fillStyle = 'rgba(59, 130, 246, 0.085)';
          ctx.fillRect(px, py, T, T);
        } else if (tile.territoryTeam === 2) {
          ctx.fillStyle = 'rgba(239, 68, 68, 0.085)';
          ctx.fillRect(px, py, T, T);
        }
      }
    }

    // Pass 2: 2.5D Elevation Cliffs, Drop Shadows & Slope Ramps (drawn over base tiles so shadows fall cleanly)
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || tile.elevation === ELEVATION.WATER) continue;

        const px = x * T;
        const py = y * T;
        const nTile = map.getTile(x, y - 1);
        const sTile = map.getTile(x, y + 1);
        const wTile = map.getTile(x - 1, y);
        const eTile = map.getTile(x + 1, y);

        if (tile.isSlope) {
          // Determine slope direction toward higher neighbor for chevron orientation
          let rot = 0;
          const elev = tile.elevation;
          if (nTile && nTile.elevation > elev) rot = 0;
          else if (eTile && eTile.elevation > elev) rot = Math.PI * 0.5;
          else if (sTile && sTile.elevation > elev) rot = Math.PI;
          else if (wTile && wTile.elevation > elev) rot = -Math.PI * 0.5;
          else if (sTile && sTile.elevation < elev) rot = 0;
          else if (wTile && wTile.elevation < elev) rot = Math.PI * 0.5;
          else if (nTile && nTile.elevation < elev) rot = Math.PI;
          else if (eTile && eTile.elevation < elev) rot = -Math.PI * 0.5;

          if (atlasReady && this.atlas.slopeOverlay) {
            ctx.save();
            ctx.translate(px + T * 0.5, py + T * 0.5);
            ctx.rotate(rot);
            ctx.drawImage(this.atlas.slopeOverlay, -T * 0.5, -T * 0.5, T, T);
            ctx.restore();
          }
          continue;
        }

        // South cliff face (2.5D vertical rock wall + striations + drop shadow on lower tile)
        if (!sTile || sTile.elevation < tile.elevation) {
          const isWaterDrop = !sTile || sTile.elevation === ELEVATION.WATER;
          const stepH = isWaterDrop ? 8 : 7;

          // Cast soft drop shadow onto tile below
          const shadowGrad = ctx.createLinearGradient(0, py + T, 0, py + T + (isWaterDrop ? 9 : 7));
          shadowGrad.addColorStop(0, 'rgba(4, 12, 10, 0.52)');
          shadowGrad.addColorStop(1, 'rgba(4, 12, 10, 0)');
          ctx.fillStyle = shadowGrad;
          ctx.fillRect(px, py + T, T + 0.5, isWaterDrop ? 9 : 7);

          // Rocky cliff wall face
          ctx.fillStyle = isWaterDrop ? '#2c3a35' : '#3a463c';
          ctx.fillRect(px, py + T - stepH, T + 0.5, stepH);

          // Darker lower cliff band
          ctx.fillStyle = isWaterDrop ? '#1c2623' : '#242e27';
          ctx.fillRect(px, py + T - 3, T + 0.5, 3);

          // Vertical stone striations
          ctx.fillStyle = 'rgba(15, 23, 20, 0.45)';
          const h = tileHash(x, y);
          for (let sx = 4; sx < T - 3; sx += 7) {
            const jitter = ((h >> (sx & 7)) & 3) - 1;
            ctx.fillRect(px + sx + jitter, py + T - stepH + 1, 2, stepH - 2);
          }
          ctx.fillStyle = 'rgba(203, 213, 225, 0.22)';
          ctx.fillRect(px, py + T - stepH, T + 0.5, 1.5);
        }

        // East cliff edge + cast shadow
        if (!eTile || eTile.elevation < tile.elevation) {
          const isWaterDrop = !eTile || eTile.elevation === ELEVATION.WATER;
          ctx.fillStyle = isWaterDrop ? '#23302c' : '#2b362e';
          ctx.fillRect(px + T - 4, py, 4, T + 0.5);
          ctx.fillStyle = 'rgba(4, 12, 10, 0.32)';
          ctx.fillRect(px + T, py + 2, 4, T - 2);
        }

        // Sunlit top bevel highlights (North & West rims)
        if (!nTile || nTile.elevation < tile.elevation) {
          ctx.fillStyle = 'rgba(236, 253, 245, 0.30)';
          ctx.fillRect(px, py, T, 2.2);
        }
        if (!wTile || wTile.elevation < tile.elevation) {
          ctx.fillStyle = 'rgba(236, 253, 245, 0.20)';
          ctx.fillRect(px, py, 2, T);
        }
      }
    }
  }

  _drawContextualGrid(ctx, map, bounds) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    ctx.save();
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.13)';
    ctx.lineWidth = 1 / Math.max(0.75, this.camera.zoom);
    ctx.beginPath();
    for (let x = minX; x <= maxX + 1; x++) {
      const px = x * T;
      ctx.moveTo(px, minY * T);
      ctx.lineTo(px, (maxY + 1) * T);
    }
    for (let y = minY; y <= maxY + 1; y++) {
      const py = y * T;
      ctx.moveTo(minX * T, py);
      ctx.lineTo((maxX + 1) * T, py);
    }
    ctx.stroke();
    ctx.restore();
  }

  // ==========================================================================
  // 3. TERRITORY BORDERS
  // ==========================================================================
  _drawTerritoryBorders(ctx, map, bounds) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    ctx.save();
    ctx.lineWidth = 2.2;
    ctx.setLineDash([6, 4]);

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || !tile.territoryTeam) continue;
        const team = tile.territoryTeam;
        ctx.strokeStyle = team === 1 ? 'rgba(96, 165, 250, 0.78)' : 'rgba(248, 113, 113, 0.78)';
        const px = x * T;
        const py = y * T;

        const n = map.getTile(x, y - 1);
        const s = map.getTile(x, y + 1);
        const w = map.getTile(x - 1, y);
        const e = map.getTile(x + 1, y);

        if (!n || n.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px, py + 1); ctx.lineTo(px + T, py + 1); ctx.stroke();
        }
        if (!s || s.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px, py + T - 1); ctx.lineTo(px + T, py + T - 1); ctx.stroke();
        }
        if (!w || w.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px + 1, py); ctx.lineTo(px + 1, py + T); ctx.stroke();
        }
        if (!e || e.territoryTeam !== team) {
          ctx.beginPath(); ctx.moveTo(px + T - 1, py); ctx.lineTo(px + T - 1, py + T); ctx.stroke();
        }
      }
    }
    ctx.restore();
  }

  // ==========================================================================
  // 4. 16-TILE BITMASK AUTO-TILED ASPHALT ROADS
  // ==========================================================================
  _drawRoads(ctx, map, bounds, sim) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;
    const atlasReady = this.atlas.ready;

    const connects = (nx, ny) => {
      const t = map.getTile(nx, ny);
      return Boolean(t && ((t.roadOwner !== null && t.roadOwner !== undefined) || t.buildingId !== null));
    };

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || tile.roadOwner === null || tile.roadOwner === undefined) continue;

        const px = x * T;
        const py = y * T;
        const mask =
          (connects(x, y - 1) ? 1 : 0) |
          (connects(x + 1, y) ? 2 : 0) |
          (connects(x, y + 1) ? 4 : 0) |
          (connects(x - 1, y) ? 8 : 0);

        if (atlasReady && this.atlas.roads[mask]) {
          ctx.drawImage(this.atlas.roads[mask], px, py, T, T);
        } else {
          ctx.fillStyle = '#273240';
          ctx.fillRect(px + 5, py + 5, T - 10, T - 10);
        }

        // Subtle team-color trim at hubs, intersections, and road caps
        const teamColor = getSeatColor(sim, tile.roadOwner);
        const connCount = ((mask & 1) ? 1 : 0) + ((mask & 2) ? 1 : 0) + ((mask & 4) ? 1 : 0) + ((mask & 8) ? 1 : 0);
        if (connCount >= 3 || connCount <= 1) {
          ctx.save();
          ctx.fillStyle = teamColor;
          ctx.globalAlpha = 0.78;
          ctx.beginPath();
          ctx.arc(px + T * 0.5, py + T * 0.5, connCount >= 3 ? 2.6 : 2.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          // Subtle curb LED dots on straights/corners
          ctx.save();
          ctx.fillStyle = teamColor;
          ctx.globalAlpha = 0.42;
          if (mask === 5) {
            ctx.fillRect(px + 4.5, py + T * 0.5 - 2, 1.5, 4);
            ctx.fillRect(px + T - 6, py + T * 0.5 - 2, 1.5, 4);
          } else if (mask === 10) {
            ctx.fillRect(px + T * 0.5 - 2, py + 4.5, 4, 1.5);
            ctx.fillRect(px + T * 0.5 - 2, py + T - 6, 4, 1.5);
          }
          ctx.restore();
        }
      }
    }
  }

  // ==========================================================================
  // 5. 45s COLORED POWDER NO-BUILD ZONES
  // ==========================================================================
  _drawPowderZones(ctx, map, bounds, nowSec) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || !tile.powderTimer || tile.powderTimer <= 0) continue;

        const px = x * T;
        const py = y * T;
        const fade = Math.min(1, tile.powderTimer / 10);
        const pulse = 0.82 + 0.18 * Math.sin(nowSec * 3.2 + x * 0.7 + y * 0.9);
        const h = tileHash(x, y);

        ctx.save();
        ctx.globalAlpha = fade * pulse;
        ctx.fillStyle = tile.powderColor || 'rgba(239, 68, 68, 0.42)';
        ctx.fillRect(px + 1, py + 1, T - 2, T - 2);

        // Textured drifting powder motes
        const drift = Math.sin(nowSec * 2.1 + (h & 31)) * 2.2;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
        for (let i = 0; i < 6; i++) {
          const ox = 4 + ((h >> (i * 4)) & 15) * 1.45 + (i % 2 === 0 ? drift : -drift * 0.6);
          const oy = 4 + ((h >> (i * 4 + 2)) & 15) * 1.45 + Math.cos(nowSec * 1.8 + i) * 1.4;
          const sz = (i % 3 === 0) ? 3 : 2;
          ctx.fillRect(px + ox, py + oy, sz, sz);
        }

        if (this.camera.zoom >= 0.85 && ((x + y) % 3 === 0)) {
          ctx.globalAlpha = fade;
          ctx.fillStyle = '#ffffff';
          ctx.font = '800 9px sans-serif';
          ctx.textAlign = 'center';
          ctx.fillText(`${Math.ceil(tile.powderTimer)}s`, px + T * 0.5, py + T * 0.58);
        }
        ctx.restore();
      }
    }
  }

  // ==========================================================================
  // 6. PRE-RENDERED RESOURCE NODES
  // ==========================================================================
  _drawResourceNodes(ctx, map, bounds, fog, nowSec) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;
    const atlasReady = this.atlas.ready;

    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const tile = map.getTile(x, y);
        if (!tile || tile.node === RESOURCE_NODES.NONE) continue;
        if (fog && fog[y * map.width + x] === 0) continue;

        const cx = x * T + T * 0.5;
        const cy = y * T + T * 0.5;
        const ratio = Math.max(0.35, Math.min(1, (tile.nodeAmount || 1) / (tile.nodeMax || 5)));
        const sprite = atlasReady ? this.atlas.nodes[tile.node] : null;

        if (sprite) {
          // Slight scale based on remaining resource amount + subtle organic animation
          let scale = 0.68 + 0.36 * ratio;
          let ox = 0;
          let oy = 0;
          if (tile.node === RESOURCE_NODES.TREE) {
            scale = 0.62 + 0.46 * ratio;
            ox = Math.sin(nowSec * 1.6 + x * 0.8 + y * 0.5) * 0.8;
          } else if (tile.node === RESOURCE_NODES.CROP) {
            scale = 1.0;
            ox = Math.sin(nowSec * 2.4 + x * 0.7) * 0.9;
          } else if (tile.node === RESOURCE_NODES.OIL) {
            scale = 0.75 + 0.28 * ratio;
          }

          const drawSize = T * scale;
          ctx.drawImage(sprite, cx - drawSize * 0.5 + ox, cy - drawSize * 0.5 + oy, drawSize, drawSize);

          // Live accents for Oil & Quartz
          if (tile.node === RESOURCE_NODES.OIL) {
            const shift = Math.sin(nowSec * 2.2 + x + y) * 2.0;
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            ctx.ellipse(cx + shift * 0.35, cy - 1, 7 * ratio, 4.5 * ratio, 0.2, 0, Math.PI * 1.3);
            ctx.stroke();

            if (this.camera.zoom >= 0.72) {
              ctx.fillStyle = '#f8fafc';
              ctx.font = '800 9px sans-serif';
              ctx.textAlign = 'center';
              ctx.fillText(`${Math.ceil(tile.nodeAmount || 0)}`, cx, cy + 3.2);
            }
          } else if (tile.node === RESOURCE_NODES.QUARTZ) {
            const glint = 0.35 + 0.45 * Math.sin(nowSec * 3.4 + x * 1.3 + y);
            ctx.fillStyle = `rgba(224, 242, 254, ${glint.toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(cx - 2, cy - 5, 2.2, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  }

  // ==========================================================================
  // 7. DETAILED 2.5D ARCHITECTURAL BUILDINGS + PHYSICAL LOADING PAD CRATES
  // ==========================================================================
  _drawBuildings(ctx, sim, viewState, fog, nowSec) {
    const T = TILE_SIZE;
    const buildings = sim.buildings || [];
    const myTeam = viewState.myTeam || 1;
    const map = sim.map;

    for (const b of buildings) {
      if (!b || b.destroyed || (typeof b.hp === 'number' && b.hp <= 0)) continue;
      const def = BUILDINGS[b.type];
      if (!def) continue;

      const { w, h } = getRotatedFootprint(def, b.rot || 0);
      const bTeam = b.team ?? getSeatTeam(sim, b.owner);

      // Check Fog of War for enemy buildings
      if (fog && bTeam !== myTeam) {
        let visible = false;
        for (let dy = 0; dy < h && !visible; dy++) {
          for (let dx = 0; dx < w && !visible; dx++) {
            const tx = b.x + dx;
            const ty = b.y + dy;
            if (map.inBounds(tx, ty) && fog[ty * map.width + tx] > 0) {
              visible = true;
            }
          }
        }
        if (!visible) continue;
      }

      const px = b.x * T;
      const py = b.y * T;
      const pw = w * T;
      const ph = h * T;
      const seatColor = getSeatColor(sim, b.owner);
      const isSelected = viewState.selectedBuildingId === b.id;
      const isComplete = b.completed || b.state === 'active' || (b.buildProgress ?? 0) >= 1;

      // 1. Grounded ambient-occlusion drop shadow
      ctx.fillStyle = 'rgba(4, 10, 14, 0.46)';
      ctx.beginPath();
      ctx.roundRect(px + 6, py + 8, pw - 2, ph - 2, 7);
      ctx.fill();

      // 2. 2.5D raised concrete/steel plinth (south extruded wall face)
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(px + 2, py + 4, pw - 4, ph - 2, 6);
      ctx.fill();

      // 3. Main foundation deck with metallic bevel & selection highlight
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = isSelected ? '#cde291' : '#475569';
      ctx.lineWidth = isSelected ? 2.8 : 1.6;
      ctx.beginPath();
      ctx.roundRect(px + 2, py + 1, pw - 4, ph - 5, 6);
      ctx.fill();
      ctx.stroke();

      // Top-left metallic bevel glint
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.22)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(px + 8, py + 2.5);
      ctx.lineTo(px + pw - 8, py + 2.5);
      ctx.stroke();

      // 4. Architectural roof & building-specific animated mechanical details
      this._drawBuildingArchitecture(ctx, b, def, px, py, pw, ph, seatColor, isComplete, nowSec);

      // 5. Door bay with hazard stripes & physical loading pad crates
      this._drawBuildingDoorAndCrates(ctx, b, px, py, pw, ph, seatColor);

      // 6. Construction scaffolding & progress bar
      const progress = isComplete ? 1 : Math.max(0, Math.min(1, b.buildProgress ?? 0));
      if (!isComplete && progress < 1) {
        ctx.save();
        ctx.fillStyle = 'rgba(15, 23, 42, 0.62)';
        ctx.beginPath();
        ctx.roundRect(px + 3, py + 2, pw - 6, ph - 6, 5);
        ctx.fill();

        // Steel scaffolding frame
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.72)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([4, 3]);
        ctx.strokeRect(px + 6, py + 6, pw - 12, ph - 12);
        ctx.setLineDash([]);

        // Progress bar
        const bw = pw - 16;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.78)';
        ctx.fillRect(px + 8, py + ph - 13, bw, 5.5);
        ctx.fillStyle = '#38bdf8';
        ctx.fillRect(px + 8, py + ph - 13, bw * progress, 5.5);
        ctx.restore();
      }

      // 7. HP Bar (when damaged or selected)
      const maxHp = b.maxHp || def.maxHp || 300;
      const hpRatio = Math.max(0, Math.min(1, (b.hp ?? maxHp) / maxHp));
      if (hpRatio < 0.995 || isSelected) {
        const bw = pw - 10;
        ctx.fillStyle = 'rgba(0, 0, 0, 0.76)';
        ctx.fillRect(px + 5, py - 7, bw, 5);
        ctx.fillStyle = hpRatio > 0.5 ? '#22c55e' : (hpRatio > 0.25 ? '#f59e0b' : '#ef4444');
        ctx.fillRect(px + 5, py - 7, bw * hpRatio, 5);
      }

      // 8. Priority badge (own buildings in analyze mode or selected)
      if (b.owner === viewState.mySeat && (isSelected || viewState.tool === 'analyze')) {
        const prio = b.priority ?? 3;
        ctx.fillStyle = 'rgba(16, 33, 25, 0.9)';
        ctx.strokeStyle = '#cde291';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(px + pw - 22, py + 4, 18, 14, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#cde291';
        ctx.font = '800 9.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(`P${prio}`, px + pw - 13, py + 14);
      }
    }
  }

  _drawBuildingArchitecture(ctx, b, def, px, py, pw, ph, seatColor, isComplete, nowSec) {
    const cx = px + pw * 0.5;
    const cy = py + ph * 0.5 - 1;
    const t = isComplete ? nowSec : 0;

    // Category industrial roof plate
    let roofTop = '#334155';
    let roofEdge = '#1e293b';
    if (b.type === 'base') { roofTop = '#223b4a'; roofEdge = '#132430'; }
    else if (def.category === 'Resources') { roofTop = '#2d4235'; roofEdge = '#1c2b22'; }
    else if (def.category === 'Factories') { roofTop = '#3a414e'; roofEdge = '#242933'; }
    else if (def.category === 'Utility') { roofTop = '#253d4a'; roofEdge = '#172730'; }
    else if (def.category === 'Military') { roofTop = '#442b31'; roofEdge = '#2b1a1e'; }

    // 2.5D upper hull block
    ctx.fillStyle = roofEdge;
    ctx.beginPath();
    ctx.roundRect(px + 6, py + 7, pw - 12, ph - 12, 4);
    ctx.fill();

    ctx.fillStyle = roofTop;
    ctx.beginPath();
    ctx.roundRect(px + 6, py + 4, pw - 12, ph - 15, 4);
    ctx.fill();

    // Team banner stripe along top edge
    ctx.fillStyle = seatColor;
    ctx.fillRect(px + 9, py + 6, pw - 18, 3.5);

    ctx.save();
    switch (b.type) {
      case 'base': {
        // Helipad / dispatch bay on left
        ctx.fillStyle = '#0f172a';
        ctx.beginPath();
        ctx.roundRect(px + 12, py + 16, 36, 36, 5);
        ctx.fill();
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(px + 15, py + 19, 30, 30);
        ctx.fillStyle = 'rgba(250, 204, 21, 0.75)';
        ctx.font = '900 15px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('H', px + 30, py + 40);

        // Armored Command Dome + skylight ribs
        const domeR = Math.min(pw, ph) * 0.27;
        const dcx = cx + 14;
        const dcy = cy + 4;
        const domeGrad = ctx.createRadialGradient(dcx - 8, dcy - 8, 4, dcx, dcy, domeR);
        domeGrad.addColorStop(0, '#475569');
        domeGrad.addColorStop(0.65, '#1e293b');
        domeGrad.addColorStop(1, '#0f172a');
        ctx.fillStyle = domeGrad;
        ctx.beginPath();
        ctx.arc(dcx, dcy, domeR, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = seatColor;
        ctx.lineWidth = 2.6;
        ctx.stroke();

        // Pulsing glowing reactor core
        const pulse = 8 + Math.sin(t * 3.2) * 2;
        const coreGrad = ctx.createRadialGradient(dcx, dcy, 2, dcx, dcy, pulse + 6);
        coreGrad.addColorStop(0, '#ecfdf5');
        coreGrad.addColorStop(0.45, '#34d399');
        coreGrad.addColorStop(1, 'rgba(52, 211, 153, 0)');
        ctx.fillStyle = coreGrad;
        ctx.beginPath();
        ctx.arc(dcx, dcy, pulse + 6, 0, Math.PI * 2);
        ctx.fill();

        // Dual team banners on bottom-left
        ctx.fillStyle = seatColor;
        ctx.fillRect(px + 14, py + ph - 32, 10, 14);
        ctx.fillRect(px + 28, py + ph - 32, 10, 14);
        break;
      }

      case 'woodcutter': {
        // Stacked timber logs
        for (let i = 0; i < 3; i++) {
          ctx.fillStyle = '#78350f';
          ctx.fillRect(px + 12, py + 16 + i * 7, 28, 5.5);
          ctx.fillStyle = '#d97706';
          ctx.fillRect(px + 38, py + 16.5 + i * 7, 3, 4.5);
        }
        // Timber shed & spinning circular sawblade
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(cx + 2, cy - 10, 26, 26);
        ctx.save();
        ctx.translate(cx + 15, cy + 3);
        ctx.rotate(t * 5.5);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2;
          const r = i % 2 === 0 ? 11 : 7.5;
          if (i === 0) ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r);
          else ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
        }
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#475569';
        ctx.beginPath(); ctx.arc(0, 0, 3.2, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
        break;
      }

      case 'quarry':
      case 'ironMine':
      case 'quartzMine': {
        const oreCol = b.type === 'ironMine' ? '#ea580c' : (b.type === 'quartzMine' ? '#38bdf8' : '#cbd5e1');
        // Ore hopper bin
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px + 12, py + 16, 30, 24);
        ctx.fillStyle = oreCol;
        ctx.beginPath();
        ctx.arc(px + 22, py + 28, 5, 0, Math.PI * 2);
        ctx.arc(px + 32, py + 26, 4.5, 0, Math.PI * 2);
        ctx.arc(px + 27, py + 33, 4, 0, Math.PI * 2);
        ctx.fill();

        // Oscillating rock crusher jaws
        const jawShift = Math.sin(t * 6.5) * 2.2;
        ctx.fillStyle = '#475569';
        ctx.fillRect(cx + 4, cy - 14, 24, 28);
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(cx + 7, cy - 11 + jawShift, 18, 8);
        ctx.fillRect(cx + 7, cy + 3 - jawShift, 18, 8);
        break;
      }

      case 'oilPump': {
        // Dark oil storage tank
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(px + 26, py + 30, 13, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2; ctx.stroke();

        // Derrick + animated rocking pumpjack arm
        const rock = Math.sin(t * 3.2 + (b.id || 0)) * 5;
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(cx + 12, cy - 14);
        ctx.lineTo(cx + 22, cy + 16);
        ctx.moveTo(cx + 12, cy - 14);
        ctx.lineTo(cx + 2, cy + 16);
        ctx.stroke();

        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(cx - 2, cy + rock);
        ctx.lineTo(cx + 28, cy - rock);
        ctx.stroke();
        ctx.fillStyle = '#fde047';
        ctx.beginPath(); ctx.arc(cx + 13, cy, 3.5, 0, Math.PI * 2); ctx.fill();
        break;
      }

      case 'farm': {
        // Pitched wooden barn + skylight
        ctx.fillStyle = '#7c2d12';
        ctx.fillRect(px + 12, py + 15, pw - 24, 24);
        ctx.fillStyle = '#9a3412';
        ctx.fillRect(px + 12, py + 15, pw - 24, 12);
        // Glass greenhouse skylight
        ctx.fillStyle = '#7dd3fc';
        ctx.fillRect(cx - 10, py + 20, 20, 12);
        // Miniature plowed crop rows on lower deck
        ctx.fillStyle = '#573619';
        ctx.fillRect(px + 12, py + 44, pw - 24, ph - 60);
        ctx.fillStyle = '#facc15';
        for (let ry = py + 48; ry < py + ph - 18; ry += 6) {
          ctx.fillRect(px + 16, ry, pw - 32, 2.5);
        }
        break;
      }

      case 'cementPlant': {
        // Twin cement silos
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath(); ctx.arc(px + 24, cy - 2, 12, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(px + 24, cy + 18, 9, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#475569'; ctx.lineWidth = 1.5; ctx.stroke();

        // Rotating cylindrical mixer drum
        const drumX = cx - 4;
        const drumY = cy - 12;
        const drumW = 38;
        const drumH = 24;
        ctx.fillStyle = '#94a3b8';
        ctx.beginPath(); ctx.roundRect(drumX, drumY, drumW, drumH, 6); ctx.fill();
        const stripeOff = (t * 20) % 10;
        ctx.save();
        ctx.beginPath(); ctx.roundRect(drumX, drumY, drumW, drumH, 6); ctx.clip();
        ctx.fillStyle = '#475569';
        for (let sx = -10; sx < drumW + 10; sx += 10) {
          ctx.fillRect(drumX + sx + stripeOff, drumY, 4, drumH);
        }
        ctx.restore();
        break;
      }

      case 'steelFoundry': {
        // Glowing molten-orange crucible furnace
        const glowPulse = 0.72 + 0.28 * Math.sin(t * 4.5);
        ctx.fillStyle = '#1e293b';
        ctx.beginPath(); ctx.arc(cx - 10, cy + 2, 19, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = `rgba(249, 115, 22, ${glowPulse.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(cx - 10, cy + 2, 13, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath(); ctx.arc(cx - 10, cy + 2, 6, 0, Math.PI * 2); ctx.fill();

        // Twin smokestacks on right
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(px + pw - 22, py + 24, 7.5, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(px + pw - 22, py + 44, 7.5, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#64748b'; ctx.lineWidth = 2; ctx.stroke();
        break;
      }

      case 'siliconRefinery':
      case 'biofuelPlant': {
        const tankCol = b.type === 'siliconRefinery' ? '#38bdf8' : '#84cc16';
        // Twin chemical / crystal tanks
        for (const ox of [-18, 12]) {
          ctx.fillStyle = '#0f172a';
          ctx.beginPath(); ctx.arc(cx + ox, cy + 2, 14, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = tankCol;
          ctx.globalAlpha = 0.78 + 0.16 * Math.sin(t * 3 + ox);
          ctx.beginPath(); ctx.arc(cx + ox, cy + 2, 9.5, 0, Math.PI * 2); ctx.fill();
          ctx.globalAlpha = 1;
        }
        // Chrome connecting manifold pipe
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.moveTo(cx - 6, cy + 2);
        ctx.lineTo(cx + 2, cy + 2);
        ctx.stroke();
        break;
      }

      case 'electronicsFab': {
        // Cleanroom green PCB circuit-board roof
        ctx.fillStyle = '#14532d';
        ctx.fillRect(px + 14, py + 15, pw - 28, ph - 32);
        ctx.strokeStyle = '#4ade80';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(px + 20, cy - 6); ctx.lineTo(cx - 6, cy - 6); ctx.lineTo(cx, cy);
        ctx.moveTo(px + 20, cy + 8); ctx.lineTo(cx - 10, cy + 8); ctx.lineTo(cx - 4, cy + 2);
        ctx.moveTo(px + pw - 20, cy - 4); ctx.lineTo(cx + 8, cy - 4);
        ctx.moveTo(px + pw - 20, cy + 8); ctx.lineTo(cx + 6, cy + 8);
        ctx.stroke();
        // Microchip die
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(cx - 9, cy - 8, 18, 16);
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.2;
        ctx.strokeRect(cx - 9, cy - 8, 18, 16);
        break;
      }

      case 'munitionsFactory': {
        // Armored roof + visible brass shell & warhead racks
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(px + 14, py + 16, pw - 28, ph - 32);
        for (let i = 0; i < 4; i++) {
          const rx = px + 22 + i * 16;
          ctx.fillStyle = '#d97706';
          ctx.fillRect(rx, cy - 8, 9, 14);
          ctx.fillStyle = '#f97316';
          ctx.beginPath();
          ctx.moveTo(rx, cy - 8);
          ctx.lineTo(rx + 4.5, cy - 14);
          ctx.lineTo(rx + 9, cy - 8);
          ctx.closePath();
          ctx.fill();
        }
        break;
      }

      case 'rocketFactory': {
        // Recessed warhead bay
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px + 14, py + 16, pw - 28, ph - 32);
        // Horizontal rocket fuselage under construction
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(cx - 22, cy - 5, 34, 10);
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(cx + 12, cy - 5);
        ctx.lineTo(cx + 24, cy);
        ctx.lineTo(cx + 12, cy + 5);
        ctx.closePath();
        ctx.fill();
        // Overhead yellow gantry crane sliding gently
        const craneX = cx + Math.sin(t * 1.4) * 16;
        ctx.fillStyle = '#facc15';
        ctx.fillRect(craneX - 3, py + 14, 6, ph - 28);
        break;
      }

      case 'robotFactory': {
        // Illuminated chassis assembly bay
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(px + 14, py + 16, pw - 28, ph - 32);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(cx - 12, cy - 10, 24, 20);
        // Articulated robotic assembly arm sweeping
        const ang = Math.sin(t * 2.4) * 0.7;
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(px + 20, cy);
        ctx.lineTo(px + 20 + Math.cos(ang) * 20, cy + Math.sin(ang) * 14);
        ctx.lineTo(cx + 4, cy + Math.sin(ang * 1.5) * 6);
        ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.arc(cx + 4, cy + Math.sin(ang * 1.5) * 6, 3, 0, Math.PI * 2); ctx.fill();
        break;
      }

      case 'chargingStation': {
        // 4 glowing cyan capacitor coils + electric arc pulse
        const coils = [[-16, -12], [16, -12], [-16, 12], [16, 12]];
        const pulse = 0.65 + 0.35 * Math.sin(t * 5);
        for (const [ox, oy] of coils) {
          ctx.fillStyle = '#0f172a';
          ctx.beginPath(); ctx.arc(cx + ox, cy + oy, 7.5, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = `rgba(56, 189, 248, ${pulse.toFixed(3)})`;
          ctx.beginPath(); ctx.arc(cx + ox, cy + oy, 4.5, 0, Math.PI * 2); ctx.fill();
        }
        // Center lightning emblem
        ctx.fillStyle = '#e0f2fe';
        ctx.beginPath();
        ctx.moveTo(cx + 2, cy - 10);
        ctx.lineTo(cx - 5, cy + 1);
        ctx.lineTo(cx, cy + 1);
        ctx.lineTo(cx - 2, cy + 10);
        ctx.lineTo(cx + 6, cy - 1);
        ctx.lineTo(cx + 1, cy - 1);
        ctx.closePath();
        ctx.fill();
        break;
      }

      case 'storageDepot': {
        // Reinforced corrugated shipping container bays
        const cols = ['#475569', '#64748b', '#334155'];
        for (let i = 0; i < 3; i++) {
          const rx = px + 14 + i * 22;
          ctx.fillStyle = cols[i];
          ctx.fillRect(rx, py + 18, 18, ph - 36);
          ctx.strokeStyle = '#94a3b8';
          ctx.lineWidth = 1;
          ctx.strokeRect(rx, py + 18, 18, ph - 36);
        }
        break;
      }

      case 'radarTower': {
        // Elevated pedestal + rotating parabolic dish & translucent sweep cone
        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(cx, cy + 1, 18, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#334155'; ctx.lineWidth = 2; ctx.stroke();

        const ang = t * 2.2 + (b.id || 0);
        // Sweep cone
        ctx.fillStyle = 'rgba(52, 211, 153, 0.24)';
        ctx.beginPath();
        ctx.moveTo(cx, cy + 1);
        ctx.arc(cx, cy + 1, 17, ang - 0.65, ang);
        ctx.closePath();
        ctx.fill();

        // Dish arm
        ctx.strokeStyle = '#6ee7b7';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(cx, cy + 1);
        ctx.lineTo(cx + Math.cos(ang) * 16, cy + 1 + Math.sin(ang) * 16);
        ctx.stroke();
        ctx.fillStyle = '#ecfdf5';
        ctx.beginPath(); ctx.arc(cx, cy + 1, 3.5, 0, Math.PI * 2); ctx.fill();
        break;
      }

      case 'militaryStation': {
        // Armored sloped bunker + crosshair parapet + ammo crates
        ctx.fillStyle = '#27272a';
        ctx.beginPath();
        ctx.roundRect(cx - 19, cy - 15, 38, 30, 4);
        ctx.fill();
        ctx.strokeStyle = '#f87171';
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(cx - 9, cy); ctx.lineTo(cx + 9, cy);
        ctx.moveTo(cx, cy - 9); ctx.lineTo(cx, cy + 9);
        ctx.stroke();

        // Small orange ammo crate stack on corner
        ctx.fillStyle = '#f97316';
        ctx.fillRect(px + 11, py + ph - 24, 7, 7);
        ctx.fillRect(px + 19, py + ph - 24, 7, 7);
        break;
      }

      case 'rocketStation': {
        // Twin vertical missile silo blast doors
        const hasRocket = (b.inputs?.bigRocket || 0) >= 1;
        const doorOpen = hasRocket ? 5 : 0;

        ctx.fillStyle = '#0f172a';
        ctx.beginPath(); ctx.arc(cx, cy + 1, 21, 0, Math.PI * 2); ctx.fill();

        // Warhead visible inside when loaded
        if (hasRocket) {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath(); ctx.arc(cx, cy + 1, 10, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#fef2f2';
          ctx.beginPath(); ctx.arc(cx, cy + 1, 4, 0, Math.PI * 2); ctx.fill();
        }

        // Twin blast doors
        ctx.fillStyle = '#475569';
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.4;
        ctx.fillRect(cx - 18 - doorOpen, cy - 14, 16, 28);
        ctx.strokeRect(cx - 18 - doorOpen, cy - 14, 16, 28);
        ctx.fillRect(cx + 2 + doorOpen, cy - 14, 16, 28);
        ctx.strokeRect(cx + 2 + doorOpen, cy - 14, 16, 28);

        // Warning strobe when armed
        if (hasRocket && Math.floor(t * 4) % 2 === 0) {
          ctx.fillStyle = '#ef4444';
          ctx.beginPath(); ctx.arc(px + 16, py + 18, 3.2, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.arc(px + pw - 16, py + 18, 3.2, 0, Math.PI * 2); ctx.fill();
        }
        break;
      }

      default: {
        ctx.fillStyle = 'rgba(15, 23, 42, 0.55)';
        ctx.fillRect(px + 12, py + 16, pw - 24, ph - 28);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '800 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(def.name.split(' ')[0].slice(0, 8).toUpperCase(), cx, cy + 4);
      }
    }
    ctx.restore();
  }

  _drawBuildingDoorAndCrates(ctx, b, px, py, pw, ph, seatColor) {
    const T = TILE_SIZE;
    const door = getBuildingDoorTile(b);
    const dcx = door.x * T + T * 0.5;
    const dcy = door.y * T + T * 0.5;
    const bcx = px + pw * 0.5;
    const bcy = py + ph * 0.5;
    const vx = Math.sign(dcx - bcx);
    const vy = Math.sign(dcy - bcy);
    const edgeX = vx !== 0 ? (vx > 0 ? px + pw - 5 : px + 5) : dcx;
    const edgeY = vy !== 0 ? (vy > 0 ? py + ph - 5 : py + 5) : dcy;

    // Industrial hazard-stripe loading apron at door edge
    ctx.save();
    ctx.fillStyle = '#facc15';
    ctx.fillRect(edgeX - 8, edgeY - 3, 16, 6);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(edgeX - 5, edgeY - 3, 3, 6);
    ctx.fillRect(edgeX + 2, edgeY - 3, 3, 6);

    // Collect physical crates from inputs + outputs inventory (up to 5 visible crates)
    const crateColors = [];
    const collect = (bag) => {
      if (!bag) return;
      for (const [resId, amt] of Object.entries(bag)) {
        const count = Math.floor(amt || 0);
        if (count <= 0) continue;
        const col = RESOURCES[resId]?.color || '#cbd5e1';
        const slots = Math.min(3, count);
        for (let i = 0; i < slots && crateColors.length < 5; i++) {
          crateColors.push(col);
        }
      }
    };
    collect(b.outputs);
    collect(b.inputs);

    if (crateColors.length > 0) {
      // Position crates neatly on the loading pad just inside the door
      const padX = edgeX - vx * 9;
      const padY = edgeY - vy * 9;
      for (let i = 0; i < crateColors.length; i++) {
        const row = Math.floor(i / 3);
        const colIdx = i % 3;
        const ox = (colIdx - 1) * 6.5;
        const oy = -row * 5.5;
        const cx = padX + ox;
        const cy = padY + oy;

        // Tiny 2.5D crate
        ctx.fillStyle = 'rgba(0, 0, 0, 0.45)';
        ctx.fillRect(cx - 2, cy - 1.5, 5.5, 5.5);
        ctx.fillStyle = crateColors[i];
        ctx.fillRect(cx - 2.5, cy - 2.5, 5, 5);
        ctx.strokeStyle = '#0f172a';
        ctx.lineWidth = 0.8;
        ctx.strokeRect(cx - 2.5, cy - 2.5, 5, 5);
        // Sunlit top bevel
        ctx.fillStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.fillRect(cx - 2, cy - 2, 4, 1.5);
      }
    }
    ctx.restore();
  }

  // ==========================================================================
  // 8. ARTICULATED MINI-ROVER ROBOTS (TWO-LANE RIGHT-HAND DRIVING)
  // ==========================================================================
  _drawRobots(ctx, sim, viewState, fog, nowSec) {
    const T = TILE_SIZE;
    const robots = sim.robots || [];
    const myTeam = viewState.myTeam || 1;
    const map = sim.map;

    for (const r of robots) {
      if (!r || r.dead || (typeof r.hp === 'number' && r.hp <= 0)) continue;
      if (r.garrisoned || r.garrisonBuildingId != null || r.state === 'garrisoned') continue;

      const rTeam = r.team ?? getSeatTeam(sim, r.owner);
      const tx = Math.floor(r.x);
      const ty = Math.floor(r.y);
      if (fog && rTeam !== myTeam) {
        if (!map.inBounds(tx, ty) || fog[ty * map.width + tx] < 2) continue;
      }

      // Apply two-lane right-hand road driving offset
      const wx = (r.x + (r.laneOffsetX || 0) + 0.5) * T;
      const wy = (r.y + (r.laneOffsetY || 0) + 0.5) * T;

      // Smooth heading angle from (dirX, dirY) or delta-position memory
      let targetAngle = null;
      if (typeof r.dirX === 'number' && typeof r.dirY === 'number' && (Math.abs(r.dirX) > 0.01 || Math.abs(r.dirY) > 0.01)) {
        targetAngle = Math.atan2(r.dirY, r.dirX);
      }
      const prev = this._robotHeading.get(r.id);
      if (targetAngle === null && prev) {
        const dx = wx - prev.x;
        const dy = wy - prev.y;
        if (dx * dx + dy * dy > 0.25) {
          targetAngle = Math.atan2(dy, dx);
        }
      }
      let angle = prev ? prev.angle : (targetAngle ?? 0);
      if (targetAngle !== null) {
        let diff = targetAngle - angle;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        angle += diff * 0.28;
      }
      this._robotHeading.set(r.id, { x: wx, y: wy, angle });

      const def = ROBOT_TYPES[r.type] || ROBOT_TYPES.carrier;
      const seatColor = getSeatColor(sim, r.owner);
      const battery = r.battery ?? 1.0;
      const isCrawling = battery <= 0.001;
      const bob = Math.sin(nowSec * 9 + (r.id || 0)) * 0.6;
      const isBattle = r.type === 'battle';

      ctx.save();
      ctx.translate(wx, wy + bob);

      // Grounded drop shadow
      ctx.fillStyle = 'rgba(0, 0, 0, 0.38)';
      ctx.beginPath();
      ctx.ellipse(1.5, 4.5, isBattle ? 9.5 : 8, isBattle ? 6.5 : 5.5, 0, 0, Math.PI * 2);
      ctx.fill();

      // Rotated articulated rover chassis (nose pointing +X)
      ctx.save();
      ctx.rotate(angle);

      const L = isBattle ? 15 : 13;
      const W = isBattle ? 12 : 10;

      // Dual dark treads
      ctx.fillStyle = '#0f172a';
      ctx.beginPath();
      ctx.roundRect(-L * 0.55, -W * 0.62, L * 1.1, 3.2, 1.5);
      ctx.roundRect(-L * 0.55, W * 0.62 - 3.2, L * 1.1, 3.2, 1.5);
      ctx.fill();

      // Main metallic hull
      const hullColor = isCrawling && Math.floor(nowSec * 4) % 2 === 0 ? '#ef4444' : def.color;
      ctx.fillStyle = '#334155';
      ctx.beginPath();
      ctx.roundRect(-L * 0.5, -W * 0.44, L, W * 0.88, 2.5);
      ctx.fill();

      // Upper armor plate
      ctx.fillStyle = hullColor;
      ctx.beginPath();
      ctx.roundRect(-L * 0.42, -W * 0.34, L * 0.82, W * 0.68, 2);
      ctx.fill();

      // Team stripe & glowing visor on front nose
      ctx.fillStyle = seatColor;
      ctx.fillRect(-2, -W * 0.34, 3.2, W * 0.68);
      ctx.fillStyle = '#38bdf8';
      ctx.fillRect(L * 0.28, -W * 0.24, 2.2, W * 0.48);

      // Class-specific attachments
      if (r.type === 'carrier') {
        // Flatbed cargo tray on back
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-L * 0.46, -W * 0.3, 6.2, W * 0.6);
        const cargo = getRobotCargo(r);
        if (cargo) {
          const resCol = RESOURCES[cargo.resource]?.color || '#facc15';
          ctx.fillStyle = resCol;
          ctx.fillRect(-L * 0.44, -W * 0.26, 5.4, W * 0.52);
          ctx.strokeStyle = '#0f172a';
          ctx.lineWidth = 0.8;
          ctx.strokeRect(-L * 0.44, -W * 0.26, 5.4, W * 0.52);
        }
      } else if (r.type === 'builder') {
        // Dual front welding arms
        ctx.strokeStyle = '#facc15';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(L * 0.4, -3.5); ctx.lineTo(L * 0.78, -2);
        ctx.moveTo(L * 0.4, 3.5); ctx.lineTo(L * 0.78, 2);
        ctx.stroke();
        // Welding spark flash when working
        if (r.state === 'building' || r.state === 'deconstructing' || r.state === 'working') {
          ctx.fillStyle = '#fef08a';
          ctx.beginPath();
          ctx.arc(L * 0.82, 0, 2.2 + Math.sin(nowSec * 36) * 1.2, 0, Math.PI * 2);
          ctx.fill();
        }
      } else if (r.type === 'harvester') {
        // Front circular saw / harvester tines
        ctx.save();
        ctx.translate(L * 0.62, 0);
        ctx.rotate(nowSec * 12);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath(); ctx.arc(0, 0, 3.4, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#475569'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(-3.2, 0); ctx.lineTo(3.2, 0); ctx.moveTo(0, -3.2); ctx.lineTo(0, 3.2); ctx.stroke();
        ctx.restore();
      } else if (r.type === 'miner') {
        // Heavy conical front drill bit
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.moveTo(L * 0.45, -3);
        ctx.lineTo(L * 0.92, 0);
        ctx.lineTo(L * 0.45, 3);
        ctx.closePath();
        ctx.fill();
      } else if (r.type === 'charger') {
        // Dual cyan capacitor prongs
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(L * 0.4, -3); ctx.lineTo(L * 0.76, -3);
        ctx.moveTo(L * 0.4, 3); ctx.lineTo(L * 0.76, 3);
        ctx.stroke();
        if (r.state === 'charging' || r.state === 'working') {
          ctx.strokeStyle = '#e0f2fe';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.moveTo(L * 0.76, -3);
          ctx.lineTo(L * 0.85, Math.sin(nowSec * 40) * 2);
          ctx.lineTo(L * 0.76, 3);
          ctx.stroke();
        }
      } else if (r.type === 'battle') {
        // Shoulder-mounted rocket pod
        const shots = Math.max(0, Math.round(r.ammo ?? r.ammoShots ?? 0));
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-3, -W * 0.62, 8.5, 4);
        ctx.fillRect(-3, W * 0.62 - 4, 8.5, 4);
        if (shots > 0) {
          // Visible orange-red warhead tips when loaded
          ctx.fillStyle = '#f97316';
          ctx.fillRect(4.5, -W * 0.58, 2.8, 3);
          ctx.fillRect(4.5, W * 0.58 - 3, 2.8, 3);
        }
      }

      ctx.restore(); // end rotation

      // Battle Robot ammo pips above unit
      if (isBattle) {
        const shots = Math.max(0, Math.min(5, Math.round(r.ammo ?? r.ammoShots ?? 0)));
        for (let i = 0; i < shots; i++) {
          ctx.fillStyle = '#f97316';
          ctx.fillRect(-7 + i * 3, -12, 2.2, 2.5);
        }
      }

      // Low battery indicator bar
      if (battery < BATTERY_LOW_THRESHOLD) {
        ctx.fillStyle = 'rgba(0, 0, 0, 0.8)';
        ctx.fillRect(-7, 8, 14, 3);
        ctx.fillStyle = isCrawling ? '#ef4444' : '#f59e0b';
        ctx.fillRect(-7, 8, 14 * Math.max(0, battery), 3);
      }

      ctx.restore();
    }
  }

  // ==========================================================================
  // 9. PROJECTILES, SIMULATION EFFECTS & CLIENT PARTICLES
  // ==========================================================================
  _updateParticles(sim, bounds, fog, dt) {
    if (!sim || !sim.map || dt <= 0) return;
    const T = TILE_SIZE;
    const map = sim.map;

    // Advance existing particles
    for (let i = this._particles.length - 1; i >= 0; i--) {
      const p = this._particles[i];
      p.age += dt;
      if (p.age >= p.life) {
        this._particles.splice(i, 1);
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= 0.96;
      p.vy *= 0.96;
    }

    this._particleAccum += dt;
    if (this._particleAccum < 0.09) return;
    this._particleAccum = 0;

    if (this._particles.length > 260) return;

    // 1. Factory chimney smoke puffs
    const smokeTypes = new Set(['steelFoundry', 'cementPlant', 'munitionsFactory', 'rocketFactory', 'biofuelPlant', 'siliconRefinery']);
    for (const b of sim.buildings || []) {
      if (!b || b.destroyed || !smokeTypes.has(b.type)) continue;
      if (!(b.completed || b.state === 'active' || (b.buildProgress ?? 0) >= 1)) continue;
      if (b.x < bounds.minX - 2 || b.x > bounds.maxX + 2 || b.y < bounds.minY - 2 || b.y > bounds.maxY + 2) continue;
      if (Math.random() > 0.22) continue;

      const def = BUILDINGS[b.type];
      const { w, h } = getRotatedFootprint(def, b.rot || 0);
      this._particles.push({
        kind: 'smoke',
        x: (b.x + w - 0.55) * T,
        y: (b.y + 0.65) * T,
        vx: 4 + Math.random() * 6,
        vy: -10 - Math.random() * 8,
        r: 3 + Math.random() * 3,
        color: b.type === 'steelFoundry' ? '#94a3b8' : '#cbd5e1',
        age: 0,
        life: 1.3 + Math.random() * 0.7
      });
    }

    // 2. Working builder/miner/harvester sparks
    for (const r of sim.robots || []) {
      if (!r || r.dead || r.garrisoned) continue;
      if (r.state !== 'building' && r.state !== 'deconstructing' && r.state !== 'working' && r.state !== 'harvesting' && r.state !== 'mining') continue;
      if (Math.random() > 0.45) continue;

      const wx = (r.x + (r.laneOffsetX || 0) + 0.5) * T;
      const wy = (r.y + (r.laneOffsetY || 0) + 0.5) * T;
      const ang = Math.random() * Math.PI * 2;
      const spd = 18 + Math.random() * 24;
      this._particles.push({
        kind: 'spark',
        x: wx,
        y: wy,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd,
        r: 1.6,
        color: r.type === 'charger' ? '#38bdf8' : '#fef08a',
        age: 0,
        life: 0.28 + Math.random() * 0.16
      });
    }

    // 3. Rocket exhaust trails
    for (const p of sim.projectiles || []) {
      if (p.kind === 'radarLaser') continue;
      const px = (p.x + 0.5) * T;
      const py = (p.y + 0.5) * T;
      this._particles.push({
        kind: 'smoke',
        x: px + (Math.random() - 0.5) * 3,
        y: py + (Math.random() - 0.5) * 3,
        vx: (Math.random() - 0.5) * 8,
        vy: (Math.random() - 0.5) * 8,
        r: p.kind === 'bigRocket' ? 4.5 : 2.4,
        color: p.kind === 'bigRocket' ? '#fde047' : '#fb923c',
        age: 0,
        life: p.kind === 'bigRocket' ? 0.55 : 0.28
      });
    }
  }

  _drawParticles(ctx, map, fog) {
    const T = TILE_SIZE;
    for (const p of this._particles) {
      const tx = Math.floor(p.x / T);
      const ty = Math.floor(p.y / T);
      if (fog && map.inBounds(tx, ty) && fog[ty * map.width + tx] === 0) continue;

      const t = p.age / p.life;
      const alpha = (1 - t) * (p.kind === 'smoke' ? 0.42 : 0.9);
      ctx.save();
      ctx.globalAlpha = Math.max(0, alpha);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r * (p.kind === 'smoke' ? (0.8 + t * 1.4) : (1 - t * 0.4)), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawProjectiles(ctx, sim, fog, nowSec) {
    const T = TILE_SIZE;
    const projectiles = sim.projectiles || [];
    const map = sim.map;

    for (const p of projectiles) {
      const tx = Math.floor(p.x);
      const ty = Math.floor(p.y);
      if (fog && map.inBounds(tx, ty) && fog[ty * map.width + tx] === 0) continue;

      const px = (p.x + 0.5) * T;
      const py = (p.y + 0.5) * T;

      if (p.kind === 'radarLaser') {
        ctx.save();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.8;
        ctx.shadowColor = '#38bdf8';
        ctx.shadowBlur = 10;
        ctx.beginPath();
        ctx.moveTo((p.startX + 0.5) * T, (p.startY + 0.5) * T);
        ctx.lineTo((p.targetX + 0.5) * T, (p.targetY + 0.5) * T);
        ctx.stroke();
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.restore();
      } else if (p.kind === 'bigRocket') {
        const ang = Math.atan2((p.targetY ?? p.y) - (p.startY ?? p.y), (p.targetX ?? p.x) - (p.startX ?? p.x));
        ctx.save();
        // Dense exhaust trail
        ctx.strokeStyle = 'rgba(226, 232, 240, 0.5)';
        ctx.lineWidth = 5.5;
        ctx.beginPath();
        ctx.moveTo(px - Math.cos(ang) * 28, py - Math.sin(ang) * 28);
        ctx.lineTo(px, py);
        ctx.stroke();

        // Missile body
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(-7, -3.5, 11, 7);
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(4, -4);
        ctx.lineTo(4, 4);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(-8.5, 0, 3.2 + Math.sin(nowSec * 32) * 1.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      } else {
        // Small rocket with directional flame tail
        const ang = Math.atan2((p.targetY ?? p.y) - (p.startY ?? p.y), (p.targetX ?? p.x) - (p.startX ?? p.x));
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(ang);
        ctx.fillStyle = '#fde047';
        ctx.beginPath(); ctx.arc(-4, 0, 2.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f97316';
        ctx.beginPath();
        ctx.moveTo(5, 0);
        ctx.lineTo(-3, -2.6);
        ctx.lineTo(-3, 2.6);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  _drawEffects(ctx, sim, fog) {
    const T = TILE_SIZE;
    const effects = sim.effects || sim.particles || [];
    const map = sim.map;

    for (const fx of effects) {
      const tx = Math.floor(fx.x);
      const ty = Math.floor(fx.y);
      if (fog && map.inBounds(tx, ty) && fog[ty * map.width + tx] === 0) continue;

      const t = Math.max(0, Math.min(1, (fx.age || 0) / (fx.duration || 0.6)));
      const alpha = 1 - t;
      const px = (fx.x + 0.5) * T;
      const py = (fx.y + 0.5) * T;
      const r = (fx.radius || 1.2) * T * (0.4 + t * 0.95);

      ctx.save();
      ctx.globalAlpha = alpha * 0.88;
      if (fx.type === 'explosion') {
        const grad = ctx.createRadialGradient(px, py, 2, px, py, r * 0.85);
        grad.addColorStop(0, '#fef9c3');
        grad.addColorStop(0.45, fx.color || '#f97316');
        grad.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(px, py, r * 0.85, 0, Math.PI * 2);
        ctx.fill();

        // Expanding shockwave ring
        ctx.strokeStyle = '#fde047';
        ctx.lineWidth = 2.6 * (1 - t * 0.5);
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.stroke();
      } else if (fx.type === 'capture') {
        ctx.strokeStyle = fx.color || '#38bdf8';
        ctx.lineWidth = 3.2 * (1 - t * 0.5);
        ctx.beginPath();
        ctx.arc(px, py, r * 1.25, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        ctx.fillStyle = fx.color || '#cbd5e1';
        ctx.beginPath();
        ctx.arc(px, py, r * 0.6, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // ==========================================================================
  // 10. FOG OF WAR
  // ==========================================================================
  _drawFogOfWar(ctx, map, bounds, fog) {
    const T = TILE_SIZE;
    const { minX, minY, maxX, maxY } = bounds;

    for (let y = minY; y <= maxY; y++) {
      const rowOff = y * map.width;
      for (let x = minX; x <= maxX; x++) {
        const state = fog[rowOff + x];
        if (state === 2) continue;
        ctx.fillStyle = state === 0 ? 'rgba(6, 15, 20, 0.86)' : 'rgba(6, 15, 20, 0.44)';
        ctx.fillRect(x * T, y * T, T + 0.5, T + 0.5);
      }
    }
  }

  // ==========================================================================
  // 11. INTERACTIVE OVERLAYS
  // ==========================================================================
  _drawPlacementGhost(ctx, sim, viewState, nowSec) {
    const T = TILE_SIZE;
    const def = BUILDINGS[viewState.buildType];
    if (!def) return;

    const { x, y } = viewState.ghostTile;
    const rot = viewState.buildRot || 0;
    const { w, h } = getRotatedFootprint(def, rot);
    const valid = Boolean(viewState.ghostValid);
    const doorConnected = Boolean(viewState.ghostDoorConnected);

    const px = x * T;
    const py = y * T;
    const pw = w * T;
    const ph = h * T;

    ctx.save();
    ctx.fillStyle = valid ? 'rgba(34, 197, 94, 0.32)' : 'rgba(239, 68, 68, 0.36)';
    ctx.strokeStyle = valid ? '#4ade80' : '#f87171';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.roundRect(px + 2, py + 2, pw - 4, ph - 4, 6);
    ctx.fill();
    ctx.stroke();

    // Footprint label
    ctx.fillStyle = '#ffffff';
    ctx.font = '800 11px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${def.name} (${w}×${h})`, px + pw * 0.5, py + ph * 0.5 + 4);

    // Directional Door Arrow (Green when adjacent to existing road, Orange when needing road)
    const door = getBuildingDoorTile({ type: viewState.buildType, x, y, rot });
    const dcx = door.x * T + T * 0.5;
    const dcy = door.y * T + T * 0.5;
    const pulse = 1 + 0.14 * Math.sin(nowSec * 6);

    ctx.fillStyle = doorConnected ? '#22c55e' : '#f59e0b';
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(dcx, dcy, 8 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const ang = [Math.PI / 2, Math.PI, -Math.PI / 2, 0][((rot % 4) + 4) % 4];
    ctx.translate(dcx, dcy);
    ctx.rotate(ang);
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.moveTo(5, 0);
    ctx.lineTo(-3, -4);
    ctx.lineTo(-3, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  _drawRoadPreview(ctx, viewState, nowSec) {
    const T = TILE_SIZE;
    const path = viewState.roadPath;
    if (!path || path.length === 0) return;

    const pulse = 0.65 + 0.25 * Math.sin(nowSec * 5);

    ctx.save();
    for (const pt of path) {
      ctx.fillStyle = `rgba(56, 189, 248, ${(0.28 * pulse).toFixed(3)})`;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 1.5;
      ctx.fillRect(pt.x * T + 3, pt.y * T + 3, T - 6, T - 6);
      ctx.strokeRect(pt.x * T + 3, pt.y * T + 3, T - 6, T - 6);
    }

    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 3;
    ctx.beginPath();
    path.forEach((pt, idx) => {
      const cx = pt.x * T + T * 0.5;
      const cy = pt.y * T + T * 0.5;
      if (idx === 0) ctx.moveTo(cx, cy);
      else ctx.lineTo(cx, cy);
    });
    ctx.stroke();

    const last = path[path.length - 1];
    const bx = last.x * T + T * 0.5;
    const by = last.y * T - 12;
    const costLabel = `${(viewState.roadCost ?? 0).toFixed(1)} Cement`;
    ctx.font = '800 11px sans-serif';
    const textW = ctx.measureText(costLabel).width;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx - textW * 0.5 - 8, by - 11, textW + 16, 20, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#e0f2fe';
    ctx.textAlign = 'center';
    ctx.fillText(costLabel, bx, by + 3);
    ctx.restore();
  }

  _drawRemoveRoadOverlay(ctx, sim, viewState, nowSec) {
    const T = TILE_SIZE;
    const { x, y } = viewState.hoverTile;
    const tile = sim.map?.getTile(x, y);
    if (!tile || tile.roadOwner === null || tile.roadOwner === undefined) return;

    const myTeam = viewState.myTeam || 1;
    const roadTeam = tile.roadTeam ?? getSeatTeam(sim, tile.roadOwner);
    if (roadTeam !== myTeam && tile.roadOwner !== viewState.mySeat) return;

    const px = x * T;
    const py = y * T;
    const pulse = 0.72 + 0.28 * Math.sin(nowSec * 7);

    ctx.save();
    ctx.fillStyle = `rgba(239, 68, 68, ${(0.34 * pulse).toFixed(3)})`;
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.roundRect(px + 2, py + 2, T - 4, T - 4, 5);
    ctx.fill();
    ctx.stroke();

    // Red X mark
    ctx.strokeStyle = '#fecaca';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(px + 9, py + 9); ctx.lineTo(px + T - 9, py + T - 9);
    ctx.moveTo(px + T - 9, py + 9); ctx.lineTo(px + 9, py + T - 9);
    ctx.stroke();

    // Floating -0.05 Cement refund badge
    const bx = px + T * 0.5;
    const by = py - 12;
    const label = '-0.05 Cement';
    ctx.font = '800 10.5px sans-serif';
    const textW = ctx.measureText(label).width;
    ctx.fillStyle = 'rgba(42, 12, 16, 0.94)';
    ctx.strokeStyle = '#f87171';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(bx - textW * 0.5 - 8, by - 10, textW + 16, 19, 999);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fecaca';
    ctx.textAlign = 'center';
    ctx.fillText(label, bx, by + 3);
    ctx.restore();
  }

  _drawBattleOverlay(ctx, sim, viewState, nowSec) {
    const T = TILE_SIZE;
    const reach = viewState.battleReach;
    const targets = viewState.battleTargets;

    ctx.save();
    if (reach && reach.stations) {
      for (const st of reach.stations) {
        const cx = st.x * T;
        const cy = st.y * T;
        const r = (st.reach || BATTLE_TOOL_REACH_TILES) * T;
        ctx.fillStyle = 'rgba(239, 68, 68, 0.08)';
        ctx.strokeStyle = 'rgba(248, 113, 113, 0.72)';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    ctx.setLineDash([]);
    if (targets && targets.targets) {
      for (const t of targets.targets) {
        const b = t.building;
        const def = BUILDINGS[b.type];
        if (!def) continue;
        const { w, h } = getRotatedFootprint(def, b.rot || 0);
        const cx = (b.x + w * 0.5) * T;
        const cy = (b.y + h * 0.5) * T;
        const isSel = viewState.selectedTargetId === b.id;
        const pulse = 1 + 0.14 * Math.sin(nowSec * 6.5);
        const radius = (Math.max(w, h) * T * 0.52 + 8) * pulse;

        ctx.strokeStyle = isSel ? '#fde047' : '#ef4444';
        ctx.lineWidth = isSel ? 3.5 : 2.5;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, Math.PI * 2);
        ctx.stroke();

        const tick = 12;
        ctx.beginPath();
        ctx.moveTo(cx - radius - tick, cy); ctx.lineTo(cx - radius + 6, cy);
        ctx.moveTo(cx + radius - 6, cy); ctx.lineTo(cx + radius + tick, cy);
        ctx.moveTo(cx, cy - radius - tick); ctx.lineTo(cx, cy - radius + 6);
        ctx.moveTo(cx, cy + radius - 6); ctx.lineTo(cx, cy + radius + tick);
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  _drawRocketOverlay(ctx, viewState, nowSec) {
    const T = TILE_SIZE;
    const b = viewState.rocketSourceBuilding;
    const def = BUILDINGS[b.type];
    if (!def) return;
    const { w, h } = getRotatedFootprint(def, b.rot || 0);
    const cx = (b.x + w * 0.5) * T;
    const cy = (b.y + h * 0.5) * T;
    const r = ROCKET_RANGE_TILES * T;

    ctx.save();
    ctx.fillStyle = 'rgba(249, 115, 22, 0.06)';
    ctx.strokeStyle = 'rgba(249, 115, 22, 0.85)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([10, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    if (viewState.hoverTile) {
      const hx = (viewState.hoverTile.x + 0.5) * T;
      const hy = (viewState.hoverTile.y + 0.5) * T;
      const pulse = 1 + 0.15 * Math.sin(nowSec * 8);
      ctx.setLineDash([]);
      ctx.strokeStyle = '#ef4444';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(hx, hy, 22 * pulse, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }
}
