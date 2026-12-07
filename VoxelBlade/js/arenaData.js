// Pure arena layout data & physics collision/grounding/jump-pad/ring-out solver.
// Zero Three.js imports so Node can unit-test directly.

export const GRAVITY = 28.0;
export const PLAYER_RADIUS = 0.45;
export const PLAYER_HEIGHT = 1.85;

export const ARENAS = {
  colosseum: {
    id: 'colosseum',
    name: 'Kolosseum',
    subtitle: 'Klassische Arena mit 4 Deckungssäulen',
    hasWalls: true,
    bounds: { minX: -18, maxX: 18, minZ: -18, maxZ: 18 },
    ringOutY: -8,
    platforms: [
      { id: 'main', x: 0, z: 0, w: 36, d: 36, topY: 0, thickness: 1.4, accent: '#38bdf8' }
    ],
    pillars: [
      { x: -7.5, z: -7.5, w: 2.4, d: 2.4, h: 4.5, baseY: 0 },
      { x: 7.5, z: -7.5, w: 2.4, d: 2.4, h: 4.5, baseY: 0 },
      { x: -7.5, z: 7.5, w: 2.4, d: 2.4, h: 4.5, baseY: 0 },
      { x: 7.5, z: 7.5, w: 2.4, d: 2.4, h: 4.5, baseY: 0 }
    ],
    jumpPads: [],
    spawns: [
      { x: 0, y: 0.1, z: -13.5, yaw: Math.PI },
      { x: 0, y: 0.1, z: 13.5, yaw: 0 },
      { x: -13.5, y: 0.1, z: -5, yaw: -Math.PI * 0.6 },
      { x: 13.5, y: 0.1, z: 5, yaw: Math.PI * 0.4 },
      { x: -13.5, y: 0.1, z: 5, yaw: -Math.PI * 0.4 },
      { x: 13.5, y: 0.1, z: -5, yaw: Math.PI * 0.6 }
    ]
  },

  jumppad: {
    id: 'jumppad',
    name: 'Sprung-Arena',
    subtitle: 'Zentraler Katapult & 4 Eck-Plattformen',
    hasWalls: true,
    bounds: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 },
    ringOutY: -8,
    platforms: [
      { id: 'floor', x: 0, z: 0, w: 40, d: 40, topY: 0, thickness: 1.4, accent: '#a78bfa' },
      { id: 'plat_nw', x: -12.5, z: -12.5, w: 8, d: 8, topY: 2.6, thickness: 0.8, accent: '#38bdf8' },
      { id: 'plat_ne', x: 12.5, z: -12.5, w: 8, d: 8, topY: 2.6, thickness: 0.8, accent: '#fb923c' },
      { id: 'plat_sw', x: -12.5, z: 12.5, w: 8, d: 8, topY: 2.6, thickness: 0.8, accent: '#38bdf8' },
      { id: 'plat_se', x: 12.5, z: 12.5, w: 8, d: 8, topY: 2.6, thickness: 0.8, accent: '#fb923c' }
    ],
    pillars: [
      { x: -5.5, z: 0, w: 1.8, d: 1.8, h: 3.4, baseY: 0 },
      { x: 5.5, z: 0, w: 1.8, d: 1.8, h: 3.4, baseY: 0 }
    ],
    jumpPads: [
      { x: 0, y: 0, z: 0, radius: 2.1, boostVy: 17.5, color: '#34d399' },
      { x: 0, y: 0, z: -14.5, radius: 1.5, boostVy: 15.0, color: '#38bdf8' },
      { x: 0, y: 0, z: 14.5, radius: 1.5, boostVy: 15.0, color: '#fb923c' }
    ],
    spawns: [
      { x: -12.5, y: 2.7, z: -12.5, yaw: -Math.PI * 0.75 },
      { x: 12.5, y: 2.7, z: 12.5, yaw: Math.PI * 0.25 },
      { x: -12.5, y: 2.7, z: 12.5, yaw: -Math.PI * 0.25 },
      { x: 12.5, y: 2.7, z: -12.5, yaw: Math.PI * 0.75 },
      { x: -15.5, y: 0.1, z: 0, yaw: -Math.PI * 0.5 },
      { x: 15.5, y: 0.1, z: 0, yaw: Math.PI * 0.5 }
    ]
  },

  bridges: {
    id: 'bridges',
    name: 'Neon-Brücken',
    subtitle: 'Schwebende Inseln – Absturz eliminiert sofort!',
    hasWalls: false,
    bounds: { minX: -28, maxX: 28, minZ: -28, maxZ: 28 },
    ringOutY: -6.5,
    platforms: [
      // Center hub
      { id: 'center', x: 0, z: 0, w: 11, d: 11, topY: 0, thickness: 1.2, accent: '#f472b6' },
      // North & South islands
      { id: 'north', x: 0, z: -15, w: 11, d: 9, topY: 0, thickness: 1.2, accent: '#38bdf8' },
      { id: 'south', x: 0, z: 15, w: 11, d: 9, topY: 0, thickness: 1.2, accent: '#fb923c' },
      // East & West islands
      { id: 'west', x: -15, z: 0, w: 9, d: 11, topY: 0.5, thickness: 1.2, accent: '#38bdf8' },
      { id: 'east', x: 15, z: 0, w: 9, d: 11, topY: 0.5, thickness: 1.2, accent: '#fb923c' },
      // Connecting bridges
      { id: 'bridge_n', x: 0, z: -8, w: 3.4, d: 5.5, topY: 0, thickness: 0.6, accent: '#e879f9' },
      { id: 'bridge_s', x: 0, z: 8, w: 3.4, d: 5.5, topY: 0, thickness: 0.6, accent: '#e879f9' },
      { id: 'bridge_w', x: -8, z: 0, w: 5.5, d: 3.4, topY: 0.25, thickness: 0.6, accent: '#e879f9' },
      { id: 'bridge_e', x: 8, z: 0, w: 5.5, d: 3.4, topY: 0.25, thickness: 0.6, accent: '#e879f9' }
    ],
    pillars: [
      { x: 0, z: 0, w: 1.8, d: 1.8, h: 3.2, baseY: 0 }
    ],
    jumpPads: [
      { x: -15, y: 0.5, z: 0, radius: 1.4, boostVy: 14.5, color: '#38bdf8' },
      { x: 15, y: 0.5, z: 0, radius: 1.4, boostVy: 14.5, color: '#fb923c' }
    ],
    spawns: [
      { x: 0, y: 0.1, z: -16.5, yaw: Math.PI },
      { x: 0, y: 0.1, z: 16.5, yaw: 0 },
      { x: -16.5, y: 0.6, z: -2.5, yaw: -Math.PI * 0.5 },
      { x: 16.5, y: 0.6, z: 2.5, yaw: Math.PI * 0.5 },
      { x: -3.5, y: 0.1, z: -13.5, yaw: Math.PI },
      { x: 3.5, y: 0.1, z: 13.5, yaw: 0 }
    ]
  }
};

export function getArenaDef(arenaId) {
  return ARENAS[arenaId] || ARENAS.colosseum;
}

function resolveCircleAABB(pos, vel, radius, boxMinX, boxMaxX, boxMinZ, boxMaxZ) {
  const closestX = Math.max(boxMinX, Math.min(pos.x, boxMaxX));
  const closestZ = Math.max(boxMinZ, Math.min(pos.z, boxMaxZ));
  const dx = pos.x - closestX;
  const dz = pos.z - closestZ;
  const distSq = dx * dx + dz * dz;

  if (distSq >= radius * radius) return;

  if (distSq > 1e-8) {
    const dist = Math.sqrt(distSq);
    const nx = dx / dist;
    const nz = dz / dist;
    const push = radius - dist;
    pos.x += nx * push;
    pos.z += nz * push;
    const vn = vel.x * nx + vel.z * nz;
    if (vn < 0) {
      vel.x -= vn * nx;
      vel.z -= vn * nz;
    }
  } else {
    // Center inside AABB: push out along shallowest axis
    const leftPen = Math.abs(pos.x - boxMinX);
    const rightPen = Math.abs(boxMaxX - pos.x);
    const topPen = Math.abs(pos.z - boxMinZ);
    const botPen = Math.abs(boxMaxZ - pos.z);
    const minPen = Math.min(leftPen, rightPen, topPen, botPen);
    if (minPen === leftPen) { pos.x = boxMinX - radius; vel.x = Math.min(0, vel.x); }
    else if (minPen === rightPen) { pos.x = boxMaxX + radius; vel.x = Math.max(0, vel.x); }
    else if (minPen === topPen) { pos.z = boxMinZ - radius; vel.z = Math.min(0, vel.z); }
    else { pos.z = boxMaxZ + radius; vel.z = Math.max(0, vel.z); }
  }
}

/**
 * Advances position/velocity by `dt` seconds against platforms, pillars, jump pads, walls, and ring-out.
 * Mutates `pos` and `vel` in place and returns `{ grounded, hitJumpPad, ringOut }`.
 */
export function resolveArenaPhysics(pos, vel, radius = PLAYER_RADIUS, height = PLAYER_HEIGHT, arenaDef = ARENAS.colosseum, dt = 1 / 60) {
  const step = Math.min(0.05, Math.max(0, dt));
  const prevY = pos.y;

  vel.y -= GRAVITY * step;
  pos.x += vel.x * step;
  pos.y += vel.y * step;
  pos.z += vel.z * step;

  let grounded = false;
  let hitJumpPad = false;

  // 1. Platform vertical landing + side collision for elevated slabs
  for (const plat of arenaDef.platforms) {
    const halfW = plat.w * 0.5;
    const halfD = plat.d * 0.5;
    const withinFootprint =
      pos.x + radius * 0.72 > plat.x - halfW &&
      pos.x - radius * 0.72 < plat.x + halfW &&
      pos.z + radius * 0.72 > plat.z - halfD &&
      pos.z - radius * 0.72 < plat.z + halfD;

    const bottomY = plat.topY - plat.thickness;

    if (withinFootprint) {
      // Landing on top (allow small step-up tolerance of 0.35m)
      if (vel.y <= 0 && prevY >= plat.topY - 0.35 && pos.y <= plat.topY) {
        pos.y = plat.topY;
        vel.y = 0;
        grounded = true;
      } else if (vel.y > 0 && prevY + height <= bottomY + 0.15 && pos.y + height >= bottomY) {
        // Head bonk from underneath elevated platform
        pos.y = bottomY - height;
        vel.y = 0;
      }
    }

    // Horizontal push-out if body is vertically overlapping slab thickness (for raised platforms)
    if (pos.y < plat.topY - 0.35 && pos.y + height > bottomY) {
      resolveCircleAABB(
        pos,
        vel,
        radius,
        plat.x - halfW,
        plat.x + halfW,
        plat.z - halfD,
        plat.z + halfD
      );
    }
  }

  // 2. Pillar collisions (solid AABBs)
  for (const pil of arenaDef.pillars) {
    const baseY = pil.baseY ?? 0;
    const topY = baseY + pil.h;
    const halfW = pil.w * 0.5;
    const halfD = pil.d * 0.5;

    const withinTop =
      pos.x + radius * 0.7 > pil.x - halfW &&
      pos.x - radius * 0.7 < pil.x + halfW &&
      pos.z + radius * 0.7 > pil.z - halfD &&
      pos.z - radius * 0.7 < pil.z + halfD;

    if (withinTop && vel.y <= 0 && prevY >= topY - 0.3 && pos.y <= topY) {
      pos.y = topY;
      vel.y = 0;
      grounded = true;
    } else if (pos.y < topY - 0.2 && pos.y + height > baseY) {
      resolveCircleAABB(
        pos,
        vel,
        radius,
        pil.x - halfW,
        pil.x + halfW,
        pil.z - halfD,
        pil.z + halfD
      );
    }
  }

  // 3. Jump pads
  for (const pad of arenaDef.jumpPads) {
    const dx = pos.x - pad.x;
    const dz = pos.z - pad.z;
    if (dx * dx + dz * dz <= pad.radius * pad.radius && Math.abs(pos.y - pad.y) <= 0.65 && vel.y <= 2) {
      vel.y = pad.boostVy;
      pos.y = Math.max(pos.y, pad.y + 0.08);
      grounded = false;
      hitJumpPad = true;
    }
  }

  // 4. Perimeter walls if arena has walls
  if (arenaDef.hasWalls) {
    const b = arenaDef.bounds;
    if (pos.x < b.minX + radius) { pos.x = b.minX + radius; vel.x = Math.max(0, vel.x); }
    if (pos.x > b.maxX - radius) { pos.x = b.maxX - radius; vel.x = Math.min(0, vel.x); }
    if (pos.z < b.minZ + radius) { pos.z = b.minZ + radius; vel.z = Math.max(0, vel.z); }
    if (pos.z > b.maxZ - radius) { pos.z = b.maxZ - radius; vel.z = Math.min(0, vel.z); }
  }

  const ringOut = pos.y < arenaDef.ringOutY;

  return { grounded, hitJumpPad, ringOut };
}
