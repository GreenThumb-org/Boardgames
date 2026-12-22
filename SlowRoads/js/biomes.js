// Pure ESM Procedural Multi-Biome System for SlowRoads (zero external dependencies)
// Deterministic across all clients for any given WorldNoise instance.

export const BIOME_DEFS = {
  alpine: {
    id: 'alpine',
    label: 'Alpental',
    subtitle: 'Saftige Bergwiesen, Fichtenwälder & Granitgipfel',
    badgeBg: 'rgba(16, 185, 129, 0.20)',
    badgeBorder: 'rgba(52, 211, 153, 0.48)',
    badgeText: '#a7f3d0',
    groundLow: [0.22, 0.47, 0.20],
    groundHigh: [0.33, 0.52, 0.25],
    cliff: [0.43, 0.43, 0.42],
    peak: [0.88, 0.90, 0.93],
    peakStartY: 34,
    shoulder: [0.41, 0.39, 0.32],
    dust: [0.72, 0.65, 0.50],
    ambientParticle: null,
    propDensity: 0.66,
    weights: {
      pine: 0.44,
      snowPine: 0.04,
      broadleaf: 0.22,
      birch: 0.06,
      cypress: 0.0,
      cactus: 0.0,
      hoodoo: 0.0,
      crystal: 0.0,
      rock: 0.12,
      shrub: 0.12
    }
  },
  autumn: {
    id: 'autumn',
    label: 'Herbstwald',
    subtitle: 'Goldene Birkenhaine, Kupferlaub & Mooslichtungen',
    badgeBg: 'rgba(245, 158, 11, 0.22)',
    badgeBorder: 'rgba(251, 191, 36, 0.52)',
    badgeText: '#fde68a',
    groundLow: [0.42, 0.38, 0.17],
    groundHigh: [0.56, 0.36, 0.16],
    cliff: [0.42, 0.37, 0.33],
    peak: [0.72, 0.66, 0.58],
    peakStartY: 40,
    shoulder: [0.46, 0.36, 0.25],
    dust: [0.78, 0.60, 0.38],
    ambientParticle: 'leaf',
    propDensity: 0.70,
    weights: {
      pine: 0.12,
      snowPine: 0.0,
      broadleaf: 0.34,
      birch: 0.32,
      cypress: 0.0,
      cactus: 0.0,
      hoodoo: 0.0,
      crystal: 0.0,
      rock: 0.09,
      shrub: 0.13
    }
  },
  canyon: {
    id: 'canyon',
    label: 'Roter Canyon',
    subtitle: 'Sandstein-Mesas, Kakteen & geschichtete Felsbögen',
    badgeBg: 'rgba(234, 88, 12, 0.22)',
    badgeBorder: 'rgba(251, 146, 60, 0.52)',
    badgeText: '#fed7aa',
    groundLow: [0.68, 0.41, 0.24],
    groundHigh: [0.77, 0.52, 0.31],
    cliff: [0.62, 0.30, 0.19],
    peak: [0.82, 0.59, 0.39],
    peakStartY: 32,
    shoulder: [0.63, 0.40, 0.25],
    dust: [0.86, 0.53, 0.33],
    ambientParticle: 'sand',
    propDensity: 0.54,
    weights: {
      pine: 0.0,
      snowPine: 0.0,
      broadleaf: 0.0,
      birch: 0.0,
      cypress: 0.0,
      cactus: 0.34,
      hoodoo: 0.24,
      crystal: 0.0,
      rock: 0.24,
      shrub: 0.18
    }
  },
  sakura: {
    id: 'sakura',
    label: 'Blütenhochland',
    subtitle: 'Kirschblütenhaine, Jademoos & Nebelfelsen',
    badgeBg: 'rgba(236, 72, 153, 0.20)',
    badgeBorder: 'rgba(244, 114, 182, 0.50)',
    badgeText: '#fbcfe8',
    groundLow: [0.26, 0.49, 0.30],
    groundHigh: [0.38, 0.54, 0.36],
    cliff: [0.47, 0.46, 0.50],
    peak: [0.92, 0.90, 0.94],
    peakStartY: 38,
    shoulder: [0.45, 0.42, 0.41],
    dust: [0.84, 0.72, 0.76],
    ambientParticle: 'petal',
    propDensity: 0.66,
    weights: {
      pine: 0.08,
      snowPine: 0.0,
      broadleaf: 0.16,
      birch: 0.44, // Blossom canopy styling applied in sakura biome
      cypress: 0.0,
      cactus: 0.0,
      hoodoo: 0.0,
      crystal: 0.0,
      rock: 0.14,
      shrub: 0.18
    }
  },
  lavender: {
    id: 'lavender',
    label: 'Lavendelhügel',
    subtitle: 'Zypressenalleen, violette Felder & heller Kalkstein',
    badgeBg: 'rgba(139, 92, 246, 0.22)',
    badgeBorder: 'rgba(167, 139, 250, 0.52)',
    badgeText: '#ddd6fe',
    groundLow: [0.38, 0.46, 0.23],
    groundHigh: [0.54, 0.52, 0.28],
    cliff: [0.64, 0.61, 0.54],
    peak: [0.80, 0.77, 0.69],
    peakStartY: 38,
    shoulder: [0.56, 0.53, 0.44],
    dust: [0.80, 0.75, 0.62],
    ambientParticle: null,
    propDensity: 0.62,
    weights: {
      pine: 0.0,
      snowPine: 0.0,
      broadleaf: 0.20,
      birch: 0.0,
      cypress: 0.42,
      cactus: 0.0,
      hoodoo: 0.0,
      crystal: 0.0,
      rock: 0.12,
      shrub: 0.26
    }
  },
  arctic: {
    id: 'arctic',
    label: 'Gletscherpass',
    subtitle: 'Schneefelder, Eiskristalle & gefrorene Bergseen',
    badgeBg: 'rgba(56, 189, 248, 0.20)',
    badgeBorder: 'rgba(125, 211, 252, 0.50)',
    badgeText: '#bae6fd',
    groundLow: [0.76, 0.83, 0.90],
    groundHigh: [0.89, 0.93, 0.97],
    cliff: [0.34, 0.39, 0.46],
    peak: [0.95, 0.97, 1.0],
    peakStartY: 22,
    shoulder: [0.58, 0.63, 0.70],
    dust: [0.90, 0.95, 1.0],
    ambientParticle: 'snow',
    propDensity: 0.52,
    weights: {
      pine: 0.06,
      snowPine: 0.46,
      broadleaf: 0.0,
      birch: 0.0,
      cypress: 0.0,
      cactus: 0.0,
      hoodoo: 0.0,
      crystal: 0.20,
      rock: 0.20,
      shrub: 0.08
    }
  }
};

export const BIOME_ORDER = ['alpine', 'autumn', 'lavender', 'canyon', 'sakura', 'arctic'];

// Biome centers in 2D climate space (temperature [-1..1], moisture [-1..1])
const BIOME_CENTERS = [
  { id: 'alpine', temp: -0.15, moist: 0.48 },
  { id: 'autumn', temp: 0.12, moist: 0.22 },
  { id: 'lavender', temp: 0.52, moist: -0.05 },
  { id: 'canyon', temp: 0.82, moist: -0.68 },
  { id: 'sakura', temp: 0.24, moist: 0.75 },
  { id: 'arctic', temp: -0.82, moist: -0.18 }
];

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

/**
 * Computes smooth deterministic biome blend weights & dominant biome at world (x, z).
 * Combines domain-warped 2D climate noise with a gentle macro journey wave so driving
 * along the road reliably tours diverse biomes every ~650-950 meters.
 */
export function sampleBiome(worldNoise, x, z) {
  const elevN = worldNoise.elevNoise;
  const moistN = worldNoise.moistureNoise;
  const detailN = worldNoise.detailNoise;

  // Domain warp for organic, winding biome coastlines instead of straight lines
  const warpX = detailN.noise2D(x * 0.00085 + 13.7, z * 0.00085 - 29.4) * 260.0;
  const warpZ = detailN.noise2D(x * 0.00085 - 41.2, z * 0.00085 + 18.9) * 260.0;
  const wx = x + warpX;
  const wz = z + warpZ;

  // Macro journey phase ensures road travel (-Z) visits varied climates smoothly
  const seedPhase = elevN.noise2D(7.3, -11.9) * Math.PI * 2;
  const journeyAngle = wz * 0.00145 + wx * 0.00045 + seedPhase;
  const journeyTemp = Math.sin(journeyAngle);
  const journeyMoist = Math.cos(journeyAngle * 0.83 + 1.1);

  const rawTemp = elevN.fbm2D(wx * 0.00072 - 31.4, wz * 0.00072 + 52.1, 2, 2.0, 0.5);
  const rawMoist = moistN.fbm2D(wx * 0.00078 + 64.2, wz * 0.00078 - 17.6, 2, 2.0, 0.5);

  const temp = Math.max(-1, Math.min(1, rawTemp * 0.62 + journeyTemp * 0.58));
  const moist = Math.max(-1, Math.min(1, rawMoist * 0.62 + journeyMoist * 0.58));

  // Soft Gaussian radial basis weights for silky border transitions
  const sharpness = 5.4;
  const weights = {};
  let sum = 0;
  let dominantId = 'alpine';
  let bestW = -1;

  for (let i = 0; i < BIOME_CENTERS.length; i++) {
    const c = BIOME_CENTERS[i];
    const dt = temp - c.temp;
    const dm = moist - c.moist;
    const w = Math.exp(-(dt * dt + dm * dm) * sharpness);
    weights[c.id] = w;
    sum += w;
    if (w > bestW) {
      bestW = w;
      dominantId = c.id;
    }
  }

  const invSum = sum > 1e-9 ? 1 / sum : 1;
  let shoulderR = 0;
  let shoulderG = 0;
  let shoulderB = 0;
  let dustR = 0;
  let dustG = 0;
  let dustB = 0;

  for (let i = 0; i < BIOME_ORDER.length; i++) {
    const id = BIOME_ORDER[i];
    const nw = (weights[id] || 0) * invSum;
    weights[id] = nw;
    const def = BIOME_DEFS[id];
    shoulderR += def.shoulder[0] * nw;
    shoulderG += def.shoulder[1] * nw;
    shoulderB += def.shoulder[2] * nw;
    dustR += def.dust[0] * nw;
    dustG += def.dust[1] * nw;
    dustB += def.dust[2] * nw;
  }

  return {
    dominantId,
    dominant: BIOME_DEFS[dominantId],
    dominance: bestW * invSum,
    temp,
    moist,
    weights,
    shoulderColor: [shoulderR, shoulderG, shoulderB],
    dustColor: [dustR, dustG, dustB]
  };
}

/**
 * Computes rich vertex RGB for terrain at (wx, wy, wz) with slope normal ny and road distance.
 * Includes canyon sedimentary strata, lavender flower stripes, sakura petal meadows,
 * autumn leaf carpets, and frozen glacial tarns.
 */
export function computeBiomeTerrainColor(worldNoise, biomeSample, wx, wy, wz, ny, roadDist, roadHalfPlusShoulder) {
  const micro = worldNoise.detailNoise.noise2D(wx * 0.045 + 19.1, wz * 0.045 - 7.3) * 0.035;
  const patch = worldNoise.detailNoise.noise2D(wx * 0.016 - 8.4, wz * 0.016 + 23.1); // [-1..1]

  if (roadDist < roadHalfPlusShoulder) {
    const sc = biomeSample.shoulderColor;
    return [
      clamp01(sc[0] + micro * 0.55),
      clamp01(sc[1] + micro * 0.50),
      clamp01(sc[2] + micro * 0.45)
    ];
  }

  const w = biomeSample.weights;
  let totalR = 0;
  let totalG = 0;
  let totalB = 0;

  const isCliff = ny < 0.78;
  const cliffBlend = isCliff ? clamp01((0.78 - ny) / 0.16) : 0;

  for (let i = 0; i < BIOME_ORDER.length; i++) {
    const id = BIOME_ORDER[i];
    const bw = w[id];
    if (bw < 0.002) continue;

    const def = BIOME_DEFS[id];
    const elevMix = clamp01((wy + 12) / 42);
    let r = def.groundLow[0] + (def.groundHigh[0] - def.groundLow[0]) * elevMix;
    let g = def.groundLow[1] + (def.groundHigh[1] - def.groundLow[1]) * elevMix;
    let b = def.groundLow[2] + (def.groundHigh[2] - def.groundLow[2]) * elevMix;

    // Biome-specific surface artistry
    if (id === 'canyon') {
      // Sedimentary sandstone strata bands along elevation
      const strata = Math.sin(wy * 0.58 + patch * 1.4);
      r += strata * 0.075 + patch * 0.04;
      g += strata * 0.042 + patch * 0.025;
      b += strata * 0.018;
    } else if (id === 'lavender') {
      // Sweeping purple lavender swaths & sunlit golden wheat hills on gentle slopes
      const rowWave = Math.sin(wx * 0.095 + wz * 0.065 + patch * 2.2);
      if (ny > 0.84 && rowWave > 0.12) {
        const lav = clamp01((rowWave - 0.12) * 1.35) * 0.65;
        r = r * (1 - lav) + 0.50 * lav;
        g = g * (1 - lav) + 0.34 * lav;
        b = b * (1 - lav) + 0.68 * lav;
      }
    } else if (id === 'autumn') {
      // Dappled fallen russet/amber leaf carpets
      if (patch > 0.15) {
        const leaf = clamp01((patch - 0.15) * 1.3) * 0.55;
        r = r * (1 - leaf) + 0.72 * leaf;
        g = g * (1 - leaf) + 0.34 * leaf;
        b = b * (1 - leaf) + 0.13 * leaf;
      }
    } else if (id === 'sakura') {
      // Soft fallen pink blossom petal carpets in sheltered hollows
      if (patch > 0.22 && ny > 0.85) {
        const petal = clamp01((patch - 0.22) * 1.4) * 0.48;
        r = r * (1 - petal) + 0.88 * petal;
        g = g * (1 - petal) + 0.63 * petal;
        b = b * (1 - petal) + 0.74 * petal;
      }
    } else if (id === 'arctic') {
      // Shimmering frozen glacial blue ice tarns in low flat basins
      if (wy < -4 && ny > 0.93) {
        const ice = clamp01((-4 - wy) / 9) * 0.75;
        r = r * (1 - ice) + 0.46 * ice;
        g = g * (1 - ice) + 0.74 * ice;
        b = b * (1 - ice) + 0.92 * ice;
      }
    } else if (id === 'alpine') {
      // Lush wildflower meadow variations
      r += patch * 0.03;
      g += patch * 0.045;
    }

    // High-altitude peak cap (snow or mesa cap)
    if (wy > def.peakStartY && !isCliff) {
      const cap = clamp01((wy - def.peakStartY) / 14);
      r = r * (1 - cap) + def.peak[0] * cap;
      g = g * (1 - cap) + def.peak[1] * cap;
      b = b * (1 - cap) + def.peak[2] * cap;
    }

    // Cliff face blending (with extra sedimentary contrast in canyon)
    if (cliffBlend > 0) {
      let cr = def.cliff[0];
      let cg = def.cliff[1];
      let cb = def.cliff[2];
      if (id === 'canyon') {
        const band = Math.sin(wy * 0.85) * 0.09;
        cr += band;
        cg += band * 0.55;
        cb += band * 0.25;
      }
      r = r * (1 - cliffBlend) + cr * cliffBlend;
      g = g * (1 - cliffBlend) + cg * cliffBlend;
      b = b * (1 - cliffBlend) + cb * cliffBlend;
    }

    totalR += r * bw;
    totalG += g * bw;
    totalB += b * bw;
  }

  return [
    clamp01(totalR + micro * 0.85),
    clamp01(totalG + micro * 0.85),
    clamp01(totalB + micro * 0.75)
  ];
}
