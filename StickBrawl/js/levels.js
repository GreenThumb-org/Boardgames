// StickBrawl – 8 Handcrafted Dynamic & Destructible Arenas (Pure ESM, zero DOM imports)
// World coordinate space: 1200 x 680. Falling below y > 740 = Ring-Out KO!

export const WORLD_W = 1200;
export const WORLD_H = 680;
export const VOID_Y = 740;

export const LEVELS = [
  {
    id: 'pillars',
    name: 'Klassische Säulen',
    bgTop: '#1e293b',
    bgBot: '#0f172a',
    accent: '#38bdf8',
    platforms: [
      { x: 140, y: 520, w: 320, h: 28 },
      { x: 740, y: 520, w: 320, h: 28 },
      // Destructible center bridge!
      { x: 470, y: 520, w: 84, h: 24, destructible: true, hp: 50 },
      { x: 558, y: 520, w: 84, h: 24, destructible: true, hp: 50 },
      { x: 646, y: 520, w: 84, h: 24, destructible: true, hp: 50 },
      // Upper platforms
      { x: 260, y: 360, w: 180, h: 22 },
      { x: 760, y: 360, w: 180, h: 22 },
      { x: 510, y: 240, w: 180, h: 22 }
    ],
    bouncePads: [],
    lasers: [],
    spawns: [
      { x: 220, y: 470 },
      { x: 980, y: 470 },
      { x: 350, y: 310 },
      { x: 850, y: 310 }
    ]
  },

  {
    id: 'crumble',
    name: 'Bröckel-Fabrik',
    bgTop: '#291716',
    bgBot: '#120808',
    accent: '#f97316',
    lavaY: 648,
    platforms: [
      { x: 110, y: 500, w: 150, h: 28 },
      { x: 940, y: 500, w: 150, h: 28 },
      // Row of destructible crates over lava
      { x: 280, y: 500, w: 96, h: 28, destructible: true, hp: 40 },
      { x: 392, y: 500, w: 96, h: 28, destructible: true, hp: 40 },
      { x: 504, y: 500, w: 96, h: 28, destructible: true, hp: 40 },
      { x: 616, y: 500, w: 96, h: 28, destructible: true, hp: 40 },
      { x: 728, y: 500, w: 96, h: 28, destructible: true, hp: 40 },
      { x: 840, y: 500, w: 86, h: 28, destructible: true, hp: 40 },
      // High safe beams
      { x: 350, y: 320, w: 160, h: 20 },
      { x: 690, y: 320, w: 160, h: 20 }
    ],
    bouncePads: [],
    lasers: [],
    spawns: [
      { x: 180, y: 450 },
      { x: 1010, y: 450 },
      { x: 430, y: 270 },
      { x: 770, y: 270 }
    ]
  },

  {
    id: 'bounce',
    name: 'Sprung-Grube',
    bgTop: '#172554',
    bgBot: '#090e24',
    accent: '#34d399',
    platforms: [
      { x: 120, y: 540, w: 240, h: 26 },
      { x: 840, y: 540, w: 240, h: 26 },
      { x: 460, y: 560, w: 280, h: 26 },
      { x: 200, y: 260, w: 180, h: 22 },
      { x: 820, y: 260, w: 180, h: 22 },
      { x: 520, y: 340, w: 160, h: 22, destructible: true, hp: 60 }
    ],
    bouncePads: [
      { x: 560, y: 548, w: 80, h: 14, boostVy: -940 },
      { x: 200, y: 528, w: 72, h: 14, boostVy: -860 },
      { x: 928, y: 528, w: 72, h: 14, boostVy: -860 }
    ],
    lasers: [],
    spawns: [
      { x: 160, y: 490 },
      { x: 1030, y: 490 },
      { x: 290, y: 210 },
      { x: 910, y: 210 }
    ]
  },

  {
    id: 'towers',
    name: 'Zwillingstürme',
    bgTop: '#1e1b4b',
    bgBot: '#0c0a24',
    accent: '#a78bfa',
    platforms: [
      // Left tower walls & ledges
      { x: 180, y: 560, w: 220, h: 26 },
      { x: 180, y: 220, w: 26, h: 340 },
      { x: 210, y: 400, w: 120, h: 20 },
      { x: 210, y: 250, w: 160, h: 20 },
      // Right tower walls & ledges
      { x: 800, y: 560, w: 220, h: 26 },
      { x: 994, y: 220, w: 26, h: 340 },
      { x: 870, y: 400, w: 120, h: 20 },
      { x: 830, y: 250, w: 160, h: 20 },
      // Destructible high skybridge
      { x: 430, y: 310, w: 110, h: 20, destructible: true, hp: 45 },
      { x: 545, y: 310, w: 110, h: 20, destructible: true, hp: 45 },
      { x: 660, y: 310, w: 110, h: 20, destructible: true, hp: 45 }
    ],
    bouncePads: [],
    lasers: [],
    spawns: [
      { x: 280, y: 510 },
      { x: 910, y: 510 },
      { x: 290, y: 200 },
      { x: 900, y: 200 }
    ]
  },

  {
    id: 'lasers',
    name: 'Laser-Fabrik',
    bgTop: '#24142c',
    bgBot: '#0e0714',
    accent: '#f43f5e',
    platforms: [
      { x: 140, y: 540, w: 920, h: 28 },
      { x: 260, y: 390, w: 180, h: 22 },
      { x: 760, y: 390, w: 180, h: 22 },
      { x: 500, y: 260, w: 200, h: 22 },
      // Cover blocks
      { x: 580, y: 470, w: 40, h: 70, destructible: true, hp: 70 }
    ],
    bouncePads: [],
    lasers: [
      // Periodic vertical laser beam in center-left & center-right
      { x1: 440, y1: 120, x2: 440, y2: 540, periodSec: 4.0, activeSec: 1.3, phaseOffset: 0 },
      { x1: 760, y1: 120, x2: 760, y2: 540, periodSec: 4.0, activeSec: 1.3, phaseOffset: 2.0 }
    ],
    spawns: [
      { x: 210, y: 490 },
      { x: 990, y: 490 },
      { x: 340, y: 340 },
      { x: 850, y: 340 }
    ]
  },

  {
    id: 'elevators',
    name: 'Schwebende Aufzüge',
    bgTop: '#132a2e',
    bgBot: '#071417',
    accent: '#2dd4bf',
    platforms: [
      { x: 120, y: 520, w: 200, h: 26 },
      { x: 880, y: 520, w: 200, h: 26 },
      // Moving vertical elevators
      { x: 380, y: 420, w: 130, h: 22, moveAxis: 'y', moveAmp: 140, moveSpeed: 1.5, movePhase: 0 },
      { x: 690, y: 420, w: 130, h: 22, moveAxis: 'y', moveAmp: 140, moveSpeed: 1.5, movePhase: Math.PI },
      // Moving horizontal top shuttle
      { x: 530, y: 220, w: 150, h: 22, moveAxis: 'x', moveAmp: 210, moveSpeed: 1.2, movePhase: 0 }
    ],
    bouncePads: [],
    lasers: [],
    spawns: [
      { x: 210, y: 470 },
      { x: 980, y: 470 },
      { x: 440, y: 360 },
      { x: 750, y: 360 }
    ]
  },

  {
    id: 'ice',
    name: 'Eishöhle',
    bgTop: '#0c2742',
    bgBot: '#041222',
    accent: '#7dd3fc',
    platforms: [
      { x: 160, y: 520, w: 880, h: 28, ice: true },
      { x: 260, y: 360, w: 220, h: 22, ice: true, destructible: true, hp: 45 },
      { x: 720, y: 360, w: 220, h: 22, ice: true, destructible: true, hp: 45 },
      { x: 500, y: 220, w: 200, h: 22, ice: true }
    ],
    bouncePads: [],
    lasers: [],
    spawns: [
      { x: 240, y: 470 },
      { x: 960, y: 470 },
      { x: 370, y: 310 },
      { x: 830, y: 310 }
    ]
  },

  {
    id: 'duel',
    name: 'Final-Plattform',
    bgTop: '#1f1635',
    bgBot: '#0a0714',
    accent: '#facc15',
    platforms: [
      { x: 220, y: 500, w: 760, h: 32 },
      // Destructible side shields
      { x: 220, y: 420, w: 26, h: 80, destructible: true, hp: 60 },
      { x: 954, y: 420, w: 26, h: 80, destructible: true, hp: 60 },
      { x: 480, y: 330, w: 240, h: 20 }
    ],
    bouncePads: [],
    lasers: [],
    spawns: [
      { x: 320, y: 450 },
      { x: 880, y: 450 },
      { x: 540, y: 280 },
      { x: 660, y: 280 }
    ]
  }
];

export function cloneLevelPlatforms(levelDef) {
  return levelDef.platforms.map((p, idx) => ({
    ...p,
    id: `plat_${idx}`,
    baseX: p.x,
    baseY: p.y,
    prevX: p.x,
    prevY: p.y,
    maxHp: p.hp || 0,
    hp: p.hp || 0,
    destroyed: false
  }));
}
