import { PALETTE } from '../core/palette';
import type { FactionId, SpellDefinition, UnitRole } from '../core/types';

export type IconName =
  | 'gold'
  | 'mana'
  | 'sword'
  | 'shield'
  | 'bow'
  | 'staff'
  | 'catapult'
  | 'pickaxe'
  | 'lightning'
  | 'heal'
  | 'frost'
  | 'poison'
  | 'boulder'
  | 'clone'
  | 'skulls'
  | 'rage'
  | 'sacrifice'
  | 'fireworks'
  | 'slow'
  | 'dragon'
  | 'tech'
  | 'cameraSnap'
  | 'baseOwn'
  | 'frontline'
  | 'baseEnemy'
  | 'gear'
  | 'volume'
  | 'volumeMuted'
  | 'pause'
  | 'play'
  | 'trophy'
  | 'lock'
  | 'check'
  | 'close'
  | 'arrowLeft'
  | 'clock'
  | 'step'
  | 'turret'
  | 'mine'
  | 'vikingCrest'
  | 'aztecCrest'
  | 'chineseCrest';

const P = PALETTE;

const ICON_BODY: Record<IconName, string> = {
  gold: `
    <circle cx="12" cy="12" r="9" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2.2"/>
    <circle cx="12" cy="12" r="5.5" fill="${P.amberForge}" stroke="${P.ink}" stroke-width="1.6"/>
    <path d="M12 8.2v7.6M9.6 10.2h4.8M9.6 13.8h4.8" stroke="${P.parchment}" stroke-width="1.7" stroke-linecap="round"/>
  `,
  mana: `
    <polygon points="12,2.5 19,10.5 15.5,21.5 8.5,21.5 5,10.5" fill="${P.vikingCobalt}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <polygon points="12,2.5 15.2,10.5 12,18.5 8.8,10.5" fill="${P.frostIce}" stroke="${P.ink}" stroke-width="1.4" stroke-linejoin="round"/>
    <path d="M5 10.5h14" stroke="${P.ink}" stroke-width="1.5"/>
  `,
  sword: `
    <path d="M19.5 3.5L13 10l-3.5 3.5L6 10l3.5-3.5L16 3.5h3.5z" fill="${P.frostIce}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M17.5 5.5L8.5 14.5" stroke="${P.parchment}" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M5 11.5l7.5 7.5" stroke="${P.sunGold}" stroke-width="3" stroke-linecap="round"/>
    <path d="M5 11.5l7.5 7.5" stroke="${P.ink}" stroke-width="1.6" stroke-linecap="round"/>
    <path d="M7.5 16.5L4 20" stroke="${P.earthUmber}" stroke-width="3.2" stroke-linecap="round"/>
    <circle cx="4" cy="20" r="2" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="1.8"/>
  `,
  shield: `
    <path d="M12 3L4.5 6.2v5.4c0 4.9 3.2 8.2 7.5 9.9 4.3-1.7 7.5-5 7.5-9.9V6.2L12 3z" fill="${P.vikingCobalt}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M12 5.4v13.8M6.8 10.5h10.4" stroke="${P.sunGold}" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="12" cy="10.5" r="2.2" fill="${P.parchment}" stroke="${P.ink}" stroke-width="1.6"/>
  `,
  bow: `
    <path d="M7 4c6.5 2.5 6.5 13.5 0 16" fill="none" stroke="${P.earthUmber}" stroke-width="2.8" stroke-linecap="round"/>
    <path d="M7 4c6.5 2.5 6.5 13.5 0 16" fill="none" stroke="${P.ink}" stroke-width="1.4" stroke-linecap="round"/>
    <line x1="7" y1="4.5" x2="7" y2="19.5" stroke="${P.parchment}" stroke-width="1.6"/>
    <line x1="4.5" y1="12" x2="19.5" y2="12" stroke="${P.ink}" stroke-width="2.2" stroke-linecap="round"/>
    <polygon points="21,12 16.5,9.2 16.5,14.8" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="1.8" stroke-linejoin="round"/>
  `,
  staff: `
    <line x1="5" y1="20" x2="15" y2="10" stroke="${P.earthUmber}" stroke-width="3.2" stroke-linecap="round"/>
    <line x1="5" y1="20" x2="15" y2="10" stroke="${P.ink}" stroke-width="1.6" stroke-linecap="round"/>
    <circle cx="17" cy="7.5" r="4.2" fill="${P.arcanePlum}" stroke="${P.ink}" stroke-width="2.1"/>
    <circle cx="16.3" cy="6.8" r="1.6" fill="${P.frostIce}"/>
  `,
  catapult: `
    <rect x="4" y="14.5" width="16" height="4" rx="1.5" fill="${P.earthUmber}" stroke="${P.ink}" stroke-width="2"/>
    <line x1="15" y1="14.5" x2="7.5" y2="6.5" stroke="${P.barkDark}" stroke-width="2.8" stroke-linecap="round"/>
    <circle cx="7" cy="6" r="3.2" fill="${P.amberForge}" stroke="${P.ink}" stroke-width="2"/>
    <circle cx="7.5" cy="18.5" r="2.8" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2"/>
    <circle cx="16.5" cy="18.5" r="2.8" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2"/>
  `,
  pickaxe: `
    <line x1="5" y1="19" x2="16" y2="8" stroke="${P.earthUmber}" stroke-width="3.2" stroke-linecap="round"/>
    <line x1="5" y1="19" x2="16" y2="8" stroke="${P.ink}" stroke-width="1.5" stroke-linecap="round"/>
    <path d="M9 5.5c3.5-.8 7 .5 9.5 3.5l-2.4 2.4c-1.8-2-4.2-3-6.8-2.6L9 5.5z" fill="${P.frostIce}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
  `,
  lightning: `
    <polygon points="14,2.5 5.5,13 11.5,13 9.5,21.5 18.5,10.5 12.5,10.5" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
  `,
  heal: `
    <path d="M9.5 4h5v5.5H20v5h-5.5V20h-5v-5.5H4v-5h5.5V4z" fill="${P.jadeBright}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <circle cx="12" cy="12" r="1.8" fill="${P.parchment}"/>
  `,
  frost: `
    <path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2L3.8 16.8" stroke="${P.ink}" stroke-width="3.8" stroke-linecap="round"/>
    <path d="M12 2.5v19M3.8 7.2l16.4 9.6M20.2 7.2L3.8 16.8" stroke="${P.frostIce}" stroke-width="2" stroke-linecap="round"/>
    <circle cx="12" cy="12" r="3" fill="${P.parchment}" stroke="${P.ink}" stroke-width="1.8"/>
  `,
  poison: `
    <path d="M12 3c4.2 5.2 6.8 8.3 6.8 11.5A6.8 6.8 0 0 1 5.2 14.5C5.2 11.3 7.8 8.2 12 3z" fill="${P.jadeBright}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="10" cy="14.2" r="1.5" fill="${P.parchment}"/>
    <circle cx="14.2" cy="16.2" r="1.1" fill="${P.meadowSage}"/>
  `,
  boulder: `
    <polygon points="12,3 19,6.5 21,14 16.5,20.5 7.5,20.5 3.2,14 5.5,6.5" fill="${P.mistBlue}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M8.5 7.5l3 4.5 4.5-1.5M11.5 12l-2 5.5" stroke="${P.ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
    <polygon points="12,4.5 17.5,7.2 15.2,10.2 10.5,8.2" fill="${P.frostIce}" opacity="0.6"/>
  `,
  clone: `
    <circle cx="8.5" cy="7.5" r="3.2" fill="${P.frostIce}" stroke="${P.ink}" stroke-width="2"/>
    <path d="M3.5 19.5c.4-3.8 2.4-6 5-6s4.6 2.2 5 6H3.5z" fill="${P.vikingCobalt}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="15.5" cy="7.5" r="3.2" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2"/>
    <path d="M10.5 19.5c.4-3.8 2.4-6 5-6s4.6 2.2 5 6h-10z" fill="${P.arcanePlum}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
  `,
  skulls: `
    <path d="M12 3.5c-4.4 0-7.5 3-7.5 7 0 2.5 1.3 4.5 3 5.7V19h9v-2.8c1.7-1.2 3-3.2 3-5.7 0-4-3.1-7-7.5-7z" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <circle cx="9.2" cy="10.8" r="1.8" fill="${P.ink}"/>
    <circle cx="14.8" cy="10.8" r="1.8" fill="${P.ink}"/>
    <path d="M10 19v-2.5M12 19v-2.5M14 19v-2.5" stroke="${P.ink}" stroke-width="1.6" stroke-linecap="round"/>
  `,
  rage: `
    <path d="M12 2.5c2.2 3.4 6.5 5.4 6.5 10.6a6.5 6.5 0 1 1-13 0c0-2.6 1.2-5 3.1-6.9-.1 2.2 1 3.4 2.1 3.8C10.2 7.4 10.8 4.8 12 2.5z" fill="${P.crimsonBanner}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M12 10.5c1.5 1.8 2.8 3.2 2.8 5.2a2.8 2.8 0 1 1-5.6 0c0-2 1.3-3.4 2.8-5.2z" fill="${P.sunGold}"/>
  `,
  sacrifice: `
    <path d="M6 4.5h12l-1.5 6.5c-.6 2.5-2.4 4-4.5 4s-3.9-1.5-4.5-4L6 4.5z" fill="${P.crimsonBanner}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M12 15v5M8 20h8" stroke="${P.sunGold}" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M12 15v5M8 20h8" stroke="${P.ink}" stroke-width="1.4" stroke-linecap="round"/>
  `,
  fireworks: `
    <polygon points="12,2.5 14.3,8.2 20.5,8.2 15.6,12 17.4,18.2 12,14.5 6.6,18.2 8.4,12 3.5,8.2 9.7,8.2" fill="${P.amberForge}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="12" cy="11" r="2.2" fill="${P.sunGold}"/>
  `,
  slow: `
    <path d="M4 13c0 4.5 3.6 7.5 8 7.5s8-3 8-7.5H4z" fill="${P.earthUmber}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M6 13c0-3.2 2.7-5.5 6-5.5s6 2.3 6 5.5" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <circle cx="10" cy="10.8" r="1" fill="${P.ink}"/>
    <circle cx="14" cy="10.2" r="1" fill="${P.ink}"/>
  `,
  dragon: `
    <path d="M4.5 17.5c1.5-5 5-7 7.5-7 3.2 0 5-2 5.5-5.5 2 2.5 2.5 6.5.5 10-1.6 2.8-4.5 4.5-8 4.5-2.2 0-4.2-.6-5.5-2z" fill="${P.crimsonBanner}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
    <path d="M13 6.5l3.5-2.5M14.5 11.5l4-1.5" stroke="${P.sunGold}" stroke-width="2.2" stroke-linecap="round"/>
    <circle cx="14.5" cy="8.5" r="1.3" fill="${P.sunGold}"/>
  `,
  tech: `
    <path d="M4.5 10.5h15l-2 5.5H7.5l-3-5.5z" fill="${P.mistBlue}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M8.5 16l-1.5 4h10l-1.5-4" fill="${P.slateNight}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M12 3.5v5M9.5 6h5" stroke="${P.sunGold}" stroke-width="2.4" stroke-linecap="round"/>
  `,
  cameraSnap: `
    <circle cx="12" cy="12" r="7.5" fill="none" stroke="${P.parchment}" stroke-width="2.2"/>
    <circle cx="12" cy="12" r="3" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="1.8"/>
    <path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3" stroke="${P.parchment}" stroke-width="2.2" stroke-linecap="round"/>
  `,
  baseOwn: `
    <path d="M5 20V8h3V5h3v3h2V5h3v3h3v12H5z" fill="${P.vikingCobalt}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <rect x="10" y="13.5" width="4" height="6.5" rx="1" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="1.7"/>
  `,
  frontline: `
    <path d="M5 19L17 5M19 19L7 5" stroke="${P.ink}" stroke-width="4" stroke-linecap="round"/>
    <path d="M5 19L17 5M19 19L7 5" stroke="${P.parchment}" stroke-width="2" stroke-linecap="round"/>
    <path d="M4.5 15l4.5 4.5M19.5 15L15 19.5" stroke="${P.sunGold}" stroke-width="2.4" stroke-linecap="round"/>
  `,
  baseEnemy: `
    <path d="M5 20V8h3V5h3v3h2V5h3v3h3v12H5z" fill="${P.crimsonBanner}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <rect x="10" y="13.5" width="4" height="6.5" rx="1" fill="${P.amberForge}" stroke="${P.ink}" stroke-width="1.7"/>
  `,
  gear: `
    <circle cx="12" cy="12" r="4" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2"/>
    <path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M18.4 5.6l-1.8 1.8M7.4 16.6l-1.8 1.8" stroke="${P.parchment}" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="12" cy="12" r="2.1" fill="${P.slateNight}"/>
  `,
  volume: `
    <polygon points="4,9.5 8.5,9.5 14,5 14,19 8.5,14.5 4,14.5" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M17 8.5a5 5 0 0 1 0 7M19.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="${P.sunGold}" stroke-width="2.2" stroke-linecap="round"/>
  `,
  volumeMuted: `
    <polygon points="4,9.5 8.5,9.5 14,5 14,19 8.5,14.5 4,14.5" fill="${P.mistBlue}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M16.5 9l4.5 6M21 9l-4.5 6" stroke="${P.crimsonBanner}" stroke-width="2.5" stroke-linecap="round"/>
  `,
  pause: `
    <rect x="6" y="4.5" width="4.5" height="15" rx="1.2" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2"/>
    <rect x="13.5" y="4.5" width="4.5" height="15" rx="1.2" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2"/>
  `,
  play: `
    <polygon points="6.5,4.5 19.5,12 6.5,19.5" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2.2" stroke-linejoin="round"/>
  `,
  trophy: `
    <path d="M7 4.5h10v5.5a5 5 0 0 1-10 0V4.5z" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M7 6.5H4a2.5 2.5 0 0 0 2.5 3.5H7M17 6.5h3a2.5 2.5 0 0 1-2.5 3.5H17" fill="none" stroke="${P.sunGold}" stroke-width="2.1" stroke-linecap="round"/>
    <path d="M12 15v4.5M8 19.5h8" stroke="${P.amberForge}" stroke-width="2.8" stroke-linecap="round"/>
  `,
  lock: `
    <rect x="5" y="10.5" width="14" height="10" rx="2" fill="${P.earthUmber}" stroke="${P.ink}" stroke-width="2.1"/>
    <path d="M8.5 10.5V7.8a3.5 3.5 0 0 1 7 0v2.7" fill="none" stroke="${P.parchment}" stroke-width="2.3" stroke-linecap="round"/>
    <circle cx="12" cy="15.2" r="1.5" fill="${P.sunGold}"/>
  `,
  check: `
    <path d="M4.5 12.5l5 5 10-10.5" fill="none" stroke="${P.ink}" stroke-width="4.4" stroke-linecap="round" stroke-linejoin="round"/>
    <path d="M4.5 12.5l5 5 10-10.5" fill="none" stroke="${P.jadeBright}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  close: `
    <path d="M6 6l12 12M18 6L6 18" stroke="${P.parchment}" stroke-width="2.8" stroke-linecap="round"/>
  `,
  arrowLeft: `
    <path d="M19 12H6M11.5 6.5L5.5 12l6 5.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  clock: `
    <circle cx="12" cy="12" r="8.5" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2.1"/>
    <path d="M12 7v5.2l3.4 2" fill="none" stroke="${P.ink}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
  `,
  step: `
    <polygon points="5,5.5 14,12 5,18.5" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <rect x="16" y="5.5" width="3.5" height="13" rx="1" fill="${P.parchment}" stroke="${P.ink}" stroke-width="1.9"/>
  `,
  turret: `
    <path d="M6 20l2-10h8l2 10H6z" fill="${P.mistBlue}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <rect x="9" y="5.5" width="9.5" height="4.5" rx="1.2" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2"/>
  `,
  mine: `
    <polygon points="4,19 9,7 16,5 20,13 18,19" fill="${P.earthUmber}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <polygon points="9.5,11 13.5,8.5 15.5,12.5 11.5,14.5" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="1.6" stroke-linejoin="round"/>
  `,
  vikingCrest: `
    <path d="M5 9.5C3.5 6.5 4.2 4 6.5 3.5 6.2 6 7 7.5 8.5 8.5" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M19 9.5c1.5-3 .8-5.5-1.5-6 .3 2.5-.5 4-2 5" fill="${P.parchment}" stroke="${P.ink}" stroke-width="2" stroke-linejoin="round"/>
    <path d="M6.5 14a5.5 5.5 0 0 1 11 0v4.5h-11V14z" fill="${P.vikingCobalt}" stroke="${P.ink}" stroke-width="2.1" stroke-linejoin="round"/>
    <path d="M12 8.5v10M6.5 14h11" stroke="${P.sunGold}" stroke-width="2" stroke-linecap="round"/>
  `,
  aztecCrest: `
    <circle cx="12" cy="12" r="5.5" fill="${P.sunGold}" stroke="${P.ink}" stroke-width="2.1"/>
    <path d="M12 2.5l1.6 3.5h-3.2L12 2.5zM12 21.5l1.6-3.5h-3.2l1.6 3.5zM2.5 12l3.5-1.6v3.2L2.5 12zM21.5 12l-3.5-1.6v3.2l3.5-1.6z" fill="${P.jadeBright}" stroke="${P.ink}" stroke-width="1.6" stroke-linejoin="round"/>
    <circle cx="12" cy="12" r="2.2" fill="${P.crimsonBanner}" stroke="${P.ink}" stroke-width="1.5"/>
  `,
  chineseCrest: `
    <rect x="6.5" y="6.5" width="11" height="11" rx="5.5" fill="${P.crimsonBanner}" stroke="${P.ink}" stroke-width="2.1"/>
    <path d="M9.5 4.5h5M9.5 19.5h5M12 6.5v11" stroke="${P.sunGold}" stroke-width="2.2" stroke-linecap="round"/>
    <path d="M7.5 12h9" stroke="${P.sunGold}" stroke-width="1.8"/>
  `,
};

export function renderIcon(name: IconName, size = 20, className = ''): string {
  const cls = className ? `ss-icon ${className}` : 'ss-icon';
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${ICON_BODY[name]}</svg>`;
}

export function getUnitRoleIcon(role: UnitRole, unitId?: string): IconName {
  if (unitId === 'aztec_necromancer' || unitId === 'aztec_skeleton') return 'skulls';
  if (unitId === 'chinese_sage') return 'heal';
  switch (role) {
    case 'worker':
      return 'pickaxe';
    case 'melee':
      return 'sword';
    case 'ranged':
      return 'bow';
    case 'tank':
      return 'shield';
    case 'support':
      return 'staff';
    case 'siege':
      return 'catapult';
  }
}

export function getSpellIcon(spell: SpellDefinition): IconName {
  if (spell.id === 'vik_lightning') return 'lightning';
  if (spell.id === 'vik_frost') return 'frost';
  if (spell.id === 'vik_rage') return 'rage';
  if (spell.id === 'azt_poison') return 'poison';
  if (spell.id === 'azt_sacrifice') return 'sacrifice';
  if (spell.id === 'azt_skeletons') return 'skulls';
  if (spell.id === 'chi_slow') return 'slow';
  if (spell.id === 'chi_clone') return 'clone';
  if (spell.id === 'chi_fireworks') return 'fireworks';
  if (spell.id === 'chi_dragon') return 'dragon';
  switch (spell.kind) {
    case 'heal':
      return 'heal';
    case 'buff_aura':
      return 'rage';
    case 'debuff_zone':
      return 'frost';
    case 'strike':
      return 'lightning';
    case 'summon':
      return 'skulls';
    case 'boulder':
      return 'boulder';
    case 'sacrifice':
      return 'sacrifice';
    case 'clone':
      return 'clone';
  }
}

export function getFactionCrestIcon(faction: FactionId): IconName {
  switch (faction) {
    case 'vikings':
      return 'vikingCrest';
    case 'aztecs':
      return 'aztecCrest';
    case 'chinese':
      return 'chineseCrest';
  }
}
