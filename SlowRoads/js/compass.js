// Pure ESM compass & bearing math (zero external dependencies)
// World convention: +X = East (90°), -X = West (270°), -Z = North (0°), +Z = South (180°)
// Car forward vector: (-Math.sin(heading), -Math.cos(heading))

export const CARDINALS_DE = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];

export function normalizeAngleDeg(deg) {
  const raw = Number(deg);
  if (!Number.isFinite(raw)) return 0;
  const n = ((raw % 360) + 360) % 360;
  return n === 0 ? 0 : n;
}

export function wrapSignedDeg(deg) {
  const d = normalizeAngleDeg(deg);
  const signed = d >= 180 ? d - 360 : d;
  return signed === 0 ? 0 : signed;
}

export function computeAzimuthDeg(dx, dz) {
  const vx = Number(dx) || 0;
  const vz = Number(dz) || 0;
  if (Math.hypot(vx, vz) < 1e-9) return 0;
  return normalizeAngleDeg((Math.atan2(vx, -vz) * 180) / Math.PI);
}

export function computeHeadingAzimuthDeg(carHeading) {
  const h = Number(carHeading) || 0;
  return computeAzimuthDeg(-Math.sin(h), -Math.cos(h));
}

export function computeCameraAzimuthDeg(camPos, camLook, fallbackCarHeading = 0) {
  if (camPos && camLook) {
    const dx = (Number(camLook.x) || 0) - (Number(camPos.x) || 0);
    const dz = (Number(camLook.z) || 0) - (Number(camPos.z) || 0);
    if (Math.hypot(dx, dz) > 1e-3) {
      return computeAzimuthDeg(dx, dz);
    }
  }
  return computeHeadingAzimuthDeg(fallbackCarHeading);
}

export function computeBearingDeg(fromX, fromZ, toX, toZ) {
  return computeAzimuthDeg((Number(toX) || 0) - (Number(fromX) || 0), (Number(toZ) || 0) - (Number(fromZ) || 0));
}

export function computeRelativeAngleDeg(viewerAzimuthDeg, targetAzimuthDeg) {
  return wrapSignedDeg((Number(targetAzimuthDeg) || 0) - (Number(viewerAzimuthDeg) || 0));
}

export function getCardinalLabel(azimuthDeg) {
  const index = Math.round(normalizeAngleDeg(azimuthDeg) / 45) % 8;
  return CARDINALS_DE[index];
}

export function computeCompassStripState({
  viewerX = 0,
  viewerZ = 0,
  viewerAzimuthDeg = 0,
  targetX,
  targetZ,
  fovSpanDeg = 140
}) {
  const azimuth = normalizeAngleDeg(viewerAzimuthDeg);
  const headingDeg = Math.round(azimuth) % 360;
  const cardinal = getCardinalLabel(azimuth);
  const span = Math.max(1, Number(fovSpanDeg) || 140);
  const halfSpan = span * 0.5;

  const hasTarget = Number.isFinite(targetX) && Number.isFinite(targetZ);
  if (!hasTarget) {
    return {
      headingDeg,
      cardinal,
      viewerAzimuthDeg: azimuth,
      hasTarget: false,
      distanceM: 0,
      bearingDeg: azimuth,
      relDeg: 0,
      halfSpan,
      clampedToEdge: false,
      edgeSide: 'center',
      normalizedOffset: 0
    };
  }

  const vx = Number(viewerX) || 0;
  const vz = Number(viewerZ) || 0;
  const distanceM = Math.hypot(targetX - vx, targetZ - vz);
  const bearingDeg = computeBearingDeg(vx, vz, targetX, targetZ);
  const relDeg = computeRelativeAngleDeg(azimuth, bearingDeg);
  const clampedToEdge = Math.abs(relDeg) > halfSpan;
  const edgeSide = relDeg < -halfSpan ? 'left' : (relDeg > halfSpan ? 'right' : 'center');
  const normalizedOffset = Math.max(-1, Math.min(1, relDeg / halfSpan));

  return {
    headingDeg,
    cardinal,
    viewerAzimuthDeg: azimuth,
    hasTarget: true,
    distanceM,
    bearingDeg,
    relDeg,
    halfSpan,
    clampedToEdge,
    edgeSide,
    normalizedOffset
  };
}
