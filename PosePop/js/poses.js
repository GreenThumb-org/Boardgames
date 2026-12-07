// 5 Distinct Pose definitions, pose cycling, and angle/position matching math.
// Pure ESM (zero DOM/canvas dependencies) for Node unit testing.

export const POSES = [
  {
    id: 0,
    key: '1',
    name: 'Stand',
    color: '#38bdf8',
    // Joint angles in degrees relative to body down/up axes
    leftArm: { upper: 36, lower: 14 },    // relaxed down-out
    rightArm: { upper: -36, lower: -14 },
    leftLeg: { upper: 12, lower: 4 },
    rightLeg: { upper: -12, lower: -4 },
    bodyOffsetY: 0
  },
  {
    id: 1,
    key: '2',
    name: 'Stern',
    color: '#fb923c',
    leftArm: { upper: 132, lower: 8 },    // wide V up
    rightArm: { upper: -132, lower: -8 },
    leftLeg: { upper: 38, lower: 4 },     // legs wide
    rightLeg: { upper: -38, lower: -4 },
    bodyOffsetY: -2
  },
  {
    id: 2,
    key: '3',
    name: 'Jubel',
    color: '#34d399',
    leftArm: { upper: 166, lower: -8 },   // straight up high
    rightArm: { upper: -166, lower: 8 },
    leftLeg: { upper: 6, lower: 0 },      // legs close together
    rightLeg: { upper: -6, lower: 0 },
    bodyOffsetY: -4
  },
  {
    id: 3,
    key: '4',
    name: 'Flieger',
    color: '#a78bfa',
    leftArm: { upper: 92, lower: 0 },     // straight T horizontal
    rightArm: { upper: -92, lower: 0 },
    leftLeg: { upper: 14, lower: -4 },
    rightLeg: { upper: -54, lower: 78 },  // one knee bent up for unmistakable silhouette
    bodyOffsetY: -1
  },
  {
    id: 4,
    key: '5',
    name: 'Hocke',
    color: '#f472b6',
    leftArm: { upper: 72, lower: 88 },    // arms flexed upward
    rightArm: { upper: -72, lower: -88 },
    leftLeg: { upper: 56, lower: -64 },   // squat knees bent
    rightLeg: { upper: -56, lower: 64 },
    bodyOffsetY: 8
  }
];

export const POSE_COUNT = POSES.length;
export const ANGLE_TOLERANCE_DEG = 24;
export const POSITION_TOLERANCE_NORM = 0.085; // normalized playfield distance

export function wrapPoseIndex(index) {
  return ((index % POSE_COUNT) + POSE_COUNT) % POSE_COUNT;
}

export function stepPoseIndex(current, delta) {
  return wrapPoseIndex(current + delta);
}

export function normalizeAngleDeg(deg) {
  let a = deg % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

export function angleDiffDeg(a, b) {
  return Math.abs(normalizeAngleDeg(a - b));
}

export function isPoseMatch(player, slot, posTolerance = POSITION_TOLERANCE_NORM, angleTolerance = ANGLE_TOLERANCE_DEG) {
  if (!player || !slot) return false;
  if (wrapPoseIndex(player.pose) !== wrapPoseIndex(slot.pose)) return false;

  const dx = player.x - slot.x;
  const dy = player.y - slot.y;
  if (dx * dx + dy * dy > posTolerance * posTolerance) return false;

  if (angleDiffDeg(player.angleDeg, slot.angleDeg) > angleTolerance) return false;
  return true;
}
