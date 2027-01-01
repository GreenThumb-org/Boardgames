import type { BiomeId, FactionId } from './types';

/**
 * Locked 16-color curated palette (anti-slop: zero raw primary RGB).
 * Warm saturated foreground fighters vs. cool desaturated 4-layer parallax backdrops,
 * unified by bold #1c1917 hand-inked outlines.
 */
export const PALETTE = {
  ink: '#1c1917',
  slateNight: '#24303c',
  mistBlue: '#4a6478',
  fjordTeal: '#3d7b74',
  meadowSage: '#6c9258',
  earthUmber: '#6e4b32',
  barkDark: '#3f291c',
  parchment: '#f0e2c4',
  sunGold: '#e6a82e',
  amberForge: '#d96b27',
  crimsonBanner: '#b8352c',
  vikingCobalt: '#2f6ea8',
  frostIce: '#9fd6e6',
  jadeBright: '#49a86b',
  arcanePlum: '#7d4696',
  skinWarm: '#dfb08a',
} as const;

export type PaletteKey = keyof typeof PALETTE;
export type PaletteHex = (typeof PALETTE)[PaletteKey];

export const PALETTE_LIST: readonly PaletteHex[] = Object.values(PALETTE);

export interface FactionVisualTheme {
  id: FactionId;
  primary: PaletteHex;
  secondary: PaletteHex;
  accent: PaletteHex;
  banner: PaletteHex;
  trim: PaletteHex;
}

export const FACTION_THEMES: Record<FactionId, FactionVisualTheme> = {
  vikings: {
    id: 'vikings',
    primary: PALETTE.vikingCobalt,
    secondary: PALETTE.frostIce,
    accent: PALETTE.sunGold,
    banner: PALETTE.vikingCobalt,
    trim: PALETTE.earthUmber,
  },
  aztecs: {
    id: 'aztecs',
    primary: PALETTE.fjordTeal,
    secondary: PALETTE.sunGold,
    accent: PALETTE.jadeBright,
    banner: PALETTE.crimsonBanner,
    trim: PALETTE.arcanePlum,
  },
  chinese: {
    id: 'chinese',
    primary: PALETTE.crimsonBanner,
    secondary: PALETTE.sunGold,
    accent: PALETTE.amberForge,
    banner: PALETTE.crimsonBanner,
    trim: PALETTE.parchment,
  },
};

export interface BiomeVisualConfig {
  id: BiomeId;
  name: string;
  skyTop: PaletteHex;
  skyBottom: PaletteHex;
  farMountain: PaletteHex;
  midHills: PaletteHex;
  nearFoliage: PaletteHex;
  groundTurf: PaletteHex;
  roadDirt: PaletteHex;
  roadShadow: PaletteHex;
  ambientParticle: 'snow' | 'spores' | 'embers';
}

export const BIOME_CONFIGS: Record<BiomeId, BiomeVisualConfig> = {
  fjord: {
    id: 'fjord',
    name: 'Frostfang Fjord',
    skyTop: PALETTE.slateNight,
    skyBottom: PALETTE.mistBlue,
    farMountain: PALETTE.mistBlue,
    midHills: PALETTE.fjordTeal,
    nearFoliage: PALETTE.meadowSage,
    groundTurf: PALETTE.meadowSage,
    roadDirt: PALETTE.earthUmber,
    roadShadow: PALETTE.barkDark,
    ambientParticle: 'snow',
  },
  jungle: {
    id: 'jungle',
    name: 'Obsidian Canopy',
    skyTop: PALETTE.slateNight,
    skyBottom: PALETTE.fjordTeal,
    farMountain: PALETTE.fjordTeal,
    midHills: PALETTE.meadowSage,
    nearFoliage: PALETTE.jadeBright,
    groundTurf: PALETTE.meadowSage,
    roadDirt: PALETTE.earthUmber,
    roadShadow: PALETTE.barkDark,
    ambientParticle: 'spores',
  },
  dynasty: {
    id: 'dynasty',
    name: 'Dragon Valley',
    skyTop: PALETTE.slateNight,
    skyBottom: PALETTE.mistBlue,
    farMountain: PALETTE.mistBlue,
    midHills: PALETTE.fjordTeal,
    nearFoliage: PALETTE.meadowSage,
    groundTurf: PALETTE.meadowSage,
    roadDirt: PALETTE.earthUmber,
    roadShadow: PALETTE.barkDark,
    ambientParticle: 'embers',
  },
};
