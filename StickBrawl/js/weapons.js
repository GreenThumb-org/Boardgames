// StickBrawl – 10 Distinct Landfall-Inspired Weapons (Pure ESM, zero DOM imports)

export const WEAPONS = {
  fists: {
    id: 'fists',
    name: 'Fäuste',
    kind: 'melee',
    damage: 22,
    knockback: 420,
    recoil: 0,
    cooldownMs: 280,
    range: 46,
    ammo: Infinity,
    color: '#e2e8f0',
    dropWeight: 0
  },
  pistol: {
    id: 'pistol',
    name: 'Pistole',
    kind: 'bullet',
    damage: 26,
    knockback: 260,
    recoil: 130,
    cooldownMs: 240,
    speed: 980,
    pellets: 1,
    spread: 0.03,
    ammo: 12,
    color: '#94a3b8',
    dropWeight: 14
  },
  shotgun: {
    id: 'shotgun',
    name: 'Schrotflinte',
    kind: 'bullet',
    damage: 14,
    knockback: 340,
    recoil: 440,
    cooldownMs: 680,
    speed: 880,
    pellets: 6,
    spread: 0.24,
    ammo: 6,
    color: '#f97316',
    dropWeight: 12
  },
  smg: {
    id: 'smg',
    name: 'SMG',
    kind: 'bullet',
    damage: 13,
    knockback: 140,
    recoil: 95,
    cooldownMs: 95,
    speed: 940,
    pellets: 1,
    spread: 0.12,
    ammo: 28,
    color: '#38bdf8',
    dropWeight: 13
  },
  railgun: {
    id: 'railgun',
    name: 'Railgun',
    kind: 'beam',
    damage: 72,
    knockback: 620,
    recoil: 460,
    cooldownMs: 950,
    range: 1100,
    ammo: 4,
    color: '#a78bfa',
    dropWeight: 8
  },
  rocket: {
    id: 'rocket',
    name: 'Raketenwerfer',
    kind: 'rocket',
    damage: 64,
    blastRadius: 118,
    knockback: 680,
    recoil: 480,
    cooldownMs: 900,
    speed: 580,
    ammo: 4,
    color: '#ef4444',
    dropWeight: 9
  },
  minigun: {
    id: 'minigun',
    name: 'Minigun',
    kind: 'bullet',
    damage: 11,
    knockback: 165,
    recoil: 175,
    cooldownMs: 62,
    speed: 1020,
    pellets: 1,
    spread: 0.16,
    ammo: 50,
    color: '#facc15',
    dropWeight: 7
  },
  katana: {
    id: 'katana',
    name: 'Katana',
    kind: 'melee',
    damage: 44,
    knockback: 540,
    recoil: -220, // forward dash lunge!
    cooldownMs: 360,
    range: 74,
    slicesBullets: true,
    ammo: 10,
    color: '#34d399',
    dropWeight: 10
  },
  disc: {
    id: 'disc',
    name: 'Sägeblatt',
    kind: 'disc',
    damage: 38,
    knockback: 420,
    recoil: 180,
    cooldownMs: 480,
    speed: 740,
    bounces: 5,
    ammo: 5,
    color: '#ec4899',
    dropWeight: 9
  },
  snake: {
    id: 'snake',
    name: 'Schlangen-Kanone',
    kind: 'snake',
    damage: 34,
    knockback: 310,
    recoil: 210,
    cooldownMs: 560,
    speed: 390,
    ammo: 5,
    color: '#22c55e',
    dropWeight: 9
  }
};

export const WEAPON_LIST = Object.values(WEAPONS);
export const DROPPABLE_WEAPONS = WEAPON_LIST.filter((w) => w.dropWeight > 0);

export function pickRandomDropWeapon(rng = Math.random) {
  const total = DROPPABLE_WEAPONS.reduce((acc, w) => acc + w.dropWeight, 0);
  let r = rng() * total;
  for (const w of DROPPABLE_WEAPONS) {
    r -= w.dropWeight;
    if (r <= 0) return w.id;
  }
  return DROPPABLE_WEAPONS[0].id;
}
