// Pure 3D sword-combat geometry, directional swings, parry/clash, and limb hit evaluation.
// Zero Three.js imports so Node can unit-test directly.

export const SWING_TYPES = {
  LEFT: 'left',       // Strafe A -> slash from right to left
  RIGHT: 'right',     // Strafe D -> slash from left to right
  OVERHEAD: 'overhead' // Forward/Idle -> vertical overhead chop
};

export const SWING_DURATION_MS = 320;
export const SWING_COOLDOWN_MS = 380;
export const ACTIVE_WINDOW_START = 0.22;
export const ACTIVE_WINDOW_END = 0.78;
export const PARRY_WINDOW_MS = 220;
export const STAGGER_DURATION_MS = 550;
export const CLASH_KNOCKBACK = 9.5;
export const BLADE_LENGTH = 1.65;

export function chooseSwingType(strafeInput) {
  if (strafeInput < -0.25) return SWING_TYPES.LEFT;
  if (strafeInput > 0.25) return SWING_TYPES.RIGHT;
  return SWING_TYPES.OVERHEAD;
}

function getBasis(yaw) {
  const s = Math.sin(yaw);
  const c = Math.cos(yaw);
  return {
    forward: { x: -s, y: 0, z: -c },
    right: { x: c, y: 0, z: -s }
  };
}

function addScaled(base, dir, scale, out = { x: 0, y: 0, z: 0 }) {
  out.x = base.x + dir.x * scale;
  out.y = base.y + dir.y * scale;
  out.z = base.z + dir.z * scale;
  return out;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

/**
 * Returns { base, tip } in world space for the attacking sword at normalized progress [0..1].
 * Origin is the robot's ground feet position.
 */
export function computeBladeSegment(origin, yaw, swordHand, swingType, progress) {
  const t = Math.max(0, Math.min(1, progress));
  const { forward, right } = getBasis(yaw);
  const handSide = swordHand === 'left' ? -1 : 1;

  // Shoulder anchor
  const base = {
    x: origin.x + right.x * (0.42 * handSide) + forward.x * 0.32,
    y: origin.y + 1.24,
    z: origin.z + right.z * (0.42 * handSide) + forward.z * 0.32
  };

  let dirRight = 0;
  let dirFwd = 1;
  let dirUp = 0;

  if (swingType === SWING_TYPES.LEFT) {
    // Sweep from right (+1.1) across front to left (-1.1)
    const angle = lerp(1.15, -1.15, t);
    dirRight = Math.sin(angle);
    dirFwd = Math.cos(angle);
    dirUp = lerp(0.18, -0.08, t);
    base.x += forward.x * 0.2;
    base.z += forward.z * 0.2;
  } else if (swingType === SWING_TYPES.RIGHT) {
    // Sweep from left (-1.1) across front to right (+1.1)
    const angle = lerp(-1.15, 1.15, t);
    dirRight = Math.sin(angle);
    dirFwd = Math.cos(angle);
    dirUp = lerp(0.18, -0.08, t);
    base.x += forward.x * 0.2;
    base.z += forward.z * 0.2;
  } else {
    // Overhead vertical chop: raised up (+1.15 rad) down to low front (-0.65 rad)
    const pitch = lerp(1.15, -0.65, t);
    dirFwd = Math.cos(pitch);
    dirUp = Math.sin(pitch);
    dirRight = -0.08 * handSide;
    base.y += 0.12;
  }

  const len = Math.hypot(dirRight, dirUp, dirFwd) || 1;
  const nRight = dirRight / len;
  const nUp = dirUp / len;
  const nFwd = dirFwd / len;

  const tip = {
    x: base.x + (right.x * nRight + forward.x * nFwd) * BLADE_LENGTH,
    y: base.y + nUp * BLADE_LENGTH,
    z: base.z + (right.z * nRight + forward.z * nFwd) * BLADE_LENGTH
  };

  return { base, tip };
}

/**
 * Guard blade segment held across the defender's chest/front.
 */
export function computeGuardSegment(origin, yaw) {
  const { forward, right } = getBasis(yaw);
  const center = {
    x: origin.x + forward.x * 0.65,
    y: origin.y + 1.18,
    z: origin.z + forward.z * 0.65
  };
  return {
    base: {
      x: center.x - right.x * 0.65,
      y: center.y - 0.28,
      z: center.z - right.z * 0.65
    },
    tip: {
      x: center.x + right.x * 0.65,
      y: center.y + 0.34,
      z: center.z + right.z * 0.65
    }
  };
}

/**
 * Computes visual local Euler angles (radians) for the robot's torso, arms, and sword
 * in robot-local space (facing -Z, right +X, up +Y).
 * Arms use Euler order 'YXZ' so rotation.x raises the hanging (-Y) arm forward toward -Z
 * and rotation.y sweeps horizontally around vertical +Y.
 * Sword uses Euler order 'XYZ' relative to the active arm's hand.
 */
export function computeSwordPose({
  swordHand = 'right',
  swingType = null,
  swingProgress = 0,
  guarding = false,
  staggered = false,
  dashing = false,
  walkPhase = 0,
  legAmp = 0
} = {}) {
  const sideSign = swordHand === 'left' ? -1 : 1;
  const torsoRot = { x: dashing ? -0.22 : 0, y: 0, z: 0 };
  const offArmRot = {
    x: Math.sin(walkPhase) * legAmp * 0.6,
    y: 0,
    z: -0.14 * sideSign
  };

  if (staggered) {
    return {
      torsoRot: { x: 0.32, y: 0, z: 0 },
      activeArmRot: { x: 0.35, y: -0.45 * sideSign, z: 0.45 * sideSign },
      offArmRot,
      swordRot: { x: -Math.PI * 0.62, y: 0, z: 0 }
    };
  }

  if (guarding) {
    return {
      torsoRot: { x: -0.08, y: 0.22 * sideSign, z: 0 },
      activeArmRot: { x: 1.25, y: 0.2 * sideSign, z: -0.1 * sideSign },
      offArmRot: { x: 0.82, y: -0.35 * sideSign, z: -0.15 * sideSign },
      swordRot: { x: -1.65, y: 0, z: 0.92 * sideSign }
    };
  }

  if (swingType) {
    const t = Math.max(0, Math.min(1, swingProgress));

    if (swingType === SWING_TYPES.LEFT || swingType === SWING_TYPES.RIGHT) {
      const angle = swingType === SWING_TYPES.LEFT
        ? lerp(1.15, -1.15, t)
        : lerp(-1.15, 1.15, t);
      return {
        torsoRot: { x: -0.12, y: -angle * 0.32, z: 0 },
        activeArmRot: { x: lerp(1.68, 1.42, t), y: -angle, z: 0 },
        offArmRot: { x: 0.3, y: angle * 0.25, z: -0.22 * sideSign },
        swordRot: { x: -Math.PI * 0.96, y: 0, z: 0 }
      };
    }

    // Overhead vertical chop matching computeBladeSegment's pitch [1.15 -> -0.65]
    const pitch = lerp(1.15, -0.65, t);
    const swordPitch = -Math.PI * 0.85;
    const armPitch = pitch - Math.PI * 0.5 - swordPitch;
    return {
      torsoRot: { x: lerp(0.15, -0.22, t), y: 0, z: 0 },
      activeArmRot: { x: armPitch, y: 0.08 * sideSign, z: 0.04 * sideSign },
      offArmRot: { x: lerp(0.55, -0.25, t), y: 0, z: -0.2 * sideSign },
      swordRot: { x: swordPitch, y: 0, z: 0 }
    };
  }

  // Combat ready stance: arm forward-down, blade pointed forward and slightly up
  return {
    torsoRot,
    activeArmRot: {
      x: 0.68 + Math.sin(walkPhase) * 0.08,
      y: -0.12 * sideSign,
      z: 0.14 * sideSign
    },
    offArmRot,
    swordRot: { x: -Math.PI * 0.62, y: 0, z: 0 }
  };
}

/**
 * Closest distance squared between segment AB and point P, plus closest point on AB.
 */
export function closestPointOnSegment(a, b, p) {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const abz = b.z - a.z;
  const lenSq = abx * abx + aby * aby + abz * abz;
  let t = 0;
  if (lenSq > 1e-8) {
    t = ((p.x - a.x) * abx + (p.y - a.y) * aby + (p.z - a.z) * abz) / lenSq;
    t = Math.max(0, Math.min(1, t));
  }
  const cx = a.x + abx * t;
  const cy = a.y + aby * t;
  const cz = a.z + abz * t;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dz = p.z - cz;
  return {
    distSq: dx * dx + dy * dy + dz * dz,
    point: { x: cx, y: cy, z: cz },
    t
  };
}

/**
 * Approximate minimum distance between two 3D line segments AB and CD.
 */
export function segmentDistanceSq(a, b, c, d) {
  const u = { x: b.x - a.x, y: b.y - a.y, z: b.z - a.z };
  const v = { x: d.x - c.x, y: d.y - c.y, z: d.z - c.z };
  const w = { x: a.x - c.x, y: a.y - c.y, z: a.z - c.z };

  const aDot = u.x * u.x + u.y * u.y + u.z * u.z;
  const bDot = u.x * v.x + u.y * v.y + u.z * v.z;
  const cDot = v.x * v.x + v.y * v.y + v.z * v.z;
  const dDot = u.x * w.x + u.y * w.y + u.z * w.z;
  const eDot = v.x * w.x + v.y * w.y + v.z * w.z;
  const D = aDot * cDot - bDot * bDot;

  let sc, sN, sD = D;
  let tc, tN, tD = D;
  const EPS = 1e-7;

  if (D < EPS) {
    sN = 0;
    sD = 1;
    tN = eDot;
    tD = cDot;
  } else {
    sN = bDot * eDot - cDot * dDot;
    tN = aDot * eDot - bDot * dDot;
    if (sN < 0) {
      sN = 0;
      tN = eDot;
      tD = cDot;
    } else if (sN > sD) {
      sN = sD;
      tN = eDot + bDot;
      tD = cDot;
    }
  }

  if (tN < 0) {
    tN = 0;
    if (-dDot < 0) sN = 0;
    else if (-dDot > aDot) sN = sD;
    else {
      sN = -dDot;
      sD = aDot;
    }
  } else if (tN > tD) {
    tN = tD;
    if (-dDot + bDot < 0) sN = 0;
    else if (-dDot + bDot > aDot) sN = sD;
    else {
      sN = -dDot + bDot;
      sD = aDot;
    }
  }

  sc = Math.abs(sN) < EPS ? 0 : sN / sD;
  tc = Math.abs(tN) < EPS ? 0 : tN / tD;

  const px = w.x + sc * u.x - tc * v.x;
  const py = w.y + sc * u.y - tc * v.y;
  const pz = w.z + sc * u.z - tc * v.z;

  return {
    distSq: px * px + py * py + pz * pz,
    point: {
      x: a.x + sc * u.x,
      y: a.y + sc * u.y,
      z: a.z + sc * u.z
    }
  };
}

/**
 * Returns hit-spheres for each intact limb of a robot at `origin` with facing `yaw`.
 */
export function getLimbHitSpheres(origin, yaw, limbs) {
  const { right, forward } = getBasis(yaw);
  const spheres = [];
  const legOffset = (limbs && (!limbs.leftLeg || !limbs.rightLeg)) ? 0.08 : 0;

  if (!limbs || limbs.head) {
    spheres.push({
      region: 'head',
      center: { x: origin.x, y: origin.y + 1.66 + legOffset, z: origin.z },
      radius: 0.28
    });
  }
  if (!limbs || limbs.torso) {
    spheres.push({
      region: 'torso',
      center: { x: origin.x, y: origin.y + 1.12 + legOffset, z: origin.z },
      radius: 0.34
    });
  }
  if (!limbs || limbs.leftArm) {
    spheres.push({
      region: 'leftArm',
      center: {
        x: origin.x - right.x * 0.44 + forward.x * 0.08,
        y: origin.y + 1.12 + legOffset,
        z: origin.z - right.z * 0.44 + forward.z * 0.08
      },
      radius: 0.22
    });
  }
  if (!limbs || limbs.rightArm) {
    spheres.push({
      region: 'rightArm',
      center: {
        x: origin.x + right.x * 0.44 + forward.x * 0.08,
        y: origin.y + 1.12 + legOffset,
        z: origin.z + right.z * 0.44 + forward.z * 0.08
      },
      radius: 0.22
    });
  }
  if (!limbs || limbs.leftLeg) {
    spheres.push({
      region: 'leftLeg',
      center: {
        x: origin.x - right.x * 0.21,
        y: origin.y + 0.44,
        z: origin.z - right.z * 0.21
      },
      radius: 0.23
    });
  }
  if (!limbs || limbs.rightLeg) {
    spheres.push({
      region: 'rightLeg',
      center: {
        x: origin.x + right.x * 0.21,
        y: origin.y + 0.44,
        z: origin.z + right.z * 0.21
      },
      radius: 0.23
    });
  }

  return spheres;
}

/**
 * Evaluates whether `attacker`'s swing at `progress` hits or clashes with `victim`.
 * Expects attacker/victim to have `{ pos, yaw, limbs, guarding, guardStartAt }`.
 */
export function evaluateSwordStrike(attacker, victim, swingType, progress, now = Date.now()) {
  if (!attacker || !victim) return null;
  if (progress < ACTIVE_WINDOW_START || progress > ACTIVE_WINDOW_END) return null;

  const dx = victim.pos.x - attacker.pos.x;
  const dy = victim.pos.y - attacker.pos.y;
  const dz = victim.pos.z - attacker.pos.z;
  if (dx * dx + dy * dy + dz * dz > 12.25) return null; // > 3.5m quick reject

  const swordHand = attacker.limbs?.swordHand || 'right';
  const blade = computeBladeSegment(attacker.pos, attacker.yaw, swordHand, swingType, progress);
  const bladeRadius = 0.14;

  // 1. Check guard/parry first if victim is guarding & facing roughly toward attacker
  if (victim.guarding) {
    const vBasis = getBasis(victim.yaw);
    const toAttackerX = attacker.pos.x - victim.pos.x;
    const toAttackerZ = attacker.pos.z - victim.pos.z;
    const flatLen = Math.hypot(toAttackerX, toAttackerZ) || 1;
    const facingDot = (vBasis.forward.x * toAttackerX + vBasis.forward.z * toAttackerZ) / flatLen;

    if (facingDot > -0.15) {
      const guardSeg = computeGuardSegment(victim.pos, victim.yaw);
      const clash = segmentDistanceSq(blade.base, blade.tip, guardSeg.base, guardSeg.tip);
      // Also catch frontal horizontal and overhead strikes when guard is raised
      const upperBodyDist = closestPointOnSegment(blade.base, blade.tip, {
        x: victim.pos.x,
        y: victim.pos.y + 1.35,
        z: victim.pos.z
      });

      if (clash.distSq <= 0.58 * 0.58 || (facingDot > 0.1 && upperBodyDist.distSq <= 0.82 * 0.82)) {
        const perfectParry = typeof victim.guardStartAt === 'number' && (now - victim.guardStartAt) <= PARRY_WINDOW_MS;
        return {
          type: 'clash',
          perfectParry,
          impactPoint: clash.distSq <= upperBodyDist.distSq ? clash.point : upperBodyDist.point
        };
      }
    }
  }

  // 2. Check intact limb hit spheres; pick closest penetration
  const spheres = getLimbHitSpheres(victim.pos, victim.yaw, victim.limbs);
  let bestHit = null;
  let bestScore = Infinity;

  for (const sphere of spheres) {
    const res = closestPointOnSegment(blade.base, blade.tip, sphere.center);
    const hitRadius = sphere.radius + bladeRadius;
    if (res.distSq <= hitRadius * hitRadius) {
      const score = res.distSq / (hitRadius * hitRadius);
      if (score < bestScore) {
        bestScore = score;
        bestHit = {
          type: 'hit',
          region: sphere.region,
          impactPoint: res.point
        };
      }
    }
  }

  return bestHit;
}
