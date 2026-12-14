/**
 * Light & Dark spell definitions and award logic for Tricky Towers.
 */

export const LIGHT_SPELLS = ['ivy', 'petrify', 'support'];
export const DARK_SPELLS = ['giant', 'ice', 'mist', 'wind'];

export const SPELL_META = {
  ivy: {
    id: 'ivy',
    kind: 'light',
    name: 'Ivy',
    icon: '🌿',
    color: '#4ade80',
    desc: 'Binds your brick to nearby bricks with sturdy magic vines.',
  },
  petrify: {
    id: 'petrify',
    kind: 'light',
    name: 'Petrify',
    icon: '🪨',
    color: '#94a3b8',
    desc: 'Turns your brick into heavy, unmovable stone.',
  },
  support: {
    id: 'support',
    kind: 'light',
    name: 'Support Platform',
    icon: '🛡️',
    color: '#38bdf8',
    desc: 'Conjures a temporary ledge beside your island.',
  },
  giant: {
    id: 'giant',
    kind: 'dark',
    name: 'Giant Brick',
    icon: '🧱',
    color: '#f97316',
    desc: 'Forces an opponent’s next brick to become oversized.',
  },
  ice: {
    id: 'ice',
    kind: 'dark',
    name: 'Ice Brick',
    icon: '❄️',
    color: '#67e8f9',
    desc: 'Makes an opponent’s next brick slick and slippery.',
  },
  mist: {
    id: 'mist',
    kind: 'dark',
    name: 'Dark Mist',
    icon: '🌫️',
    color: '#a855f7',
    desc: 'Shrouds an opponent’s tower in blinding mist.',
  },
  wind: {
    id: 'wind',
    kind: 'dark',
    name: 'Gale Wind',
    icon: '💨',
    color: '#e2e8f0',
    desc: 'Blasts an opponent’s tower with fierce sideways gusts.',
  },
};

/**
 * Picks a random spell id of the specified kind ('light' or 'dark').
 * @param {'light'|'dark'} kind
 * @param {() => number} [rng]
 * @returns {string}
 */
export function pickRandomSpell(kind, rng = Math.random) {
  const pool = kind === 'dark' ? DARK_SPELLS : LIGHT_SPELLS;
  const r = Math.max(0, Math.min(0.999999999, Number(rng()) || 0));
  return pool[Math.floor(r * pool.length)];
}

export const SPELL_INTERVAL_BRICKS = 9;
export const SPELL_COOLDOWN_SEC = 15;

/**
 * Determines whether a spell should be awarded after placing a brick.
 * Awards every 9 placed bricks when magicEnabled is true, alternating light and dark,
 * keeping abilities rarer and more strategic.
 * @param {number} bricksPlaced
 * @param {boolean} magicEnabled
 * @returns {{ award: 'light'|'dark'|null }}
 */
export function shouldAwardSpell(bricksPlaced, magicEnabled) {
  if (!magicEnabled || bricksPlaced <= 0 || bricksPlaced % SPELL_INTERVAL_BRICKS !== 0) {
    return { award: null };
  }
  const cycleIndex = Math.floor(bricksPlaced / SPELL_INTERVAL_BRICKS);
  return { award: cycleIndex % 2 === 1 ? 'light' : 'dark' };
}
