import { FACTION_THEMES, PALETTE } from '../core/palette';
import type {
  BaseState,
  FactionId,
  GoldMineState,
  ProjectileEntity,
  UnitDefinition,
  UnitEntity,
} from '../core/types';

function setInkStroke(ctx: CanvasRenderingContext2D, width = 2.6): void {
  ctx.strokeStyle = PALETTE.ink;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
}

function fillStrokeRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  fill: string,
  strokeW = 2.4
): void {
  ctx.fillStyle = fill;
  ctx.fillRect(x, y, w, h);
  setInkStroke(ctx, strokeW);
  ctx.strokeRect(x, y, w, h);
}

function fillStrokeCircle(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  fill: string,
  strokeW = 2.4
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = fill;
  ctx.fill();
  setInkStroke(ctx, strokeW);
  ctx.stroke();
}

function fillStrokePoly(
  ctx: CanvasRenderingContext2D,
  pts: readonly [number, number][],
  fill: string,
  strokeW = 2.4
): void {
  if (pts.length < 3) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) {
    ctx.lineTo(pts[i][0], pts[i][1]);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  setInkStroke(ctx, strokeW);
  ctx.stroke();
}

function drawFallbackSiege(
  ctx: CanvasRenderingContext2D,
  unit: UnitEntity,
  def: UnitDefinition,
  whiteFlash: boolean
): void {
  const theme = FACTION_THEMES[def.faction];
  const primary = whiteFlash ? PALETTE.parchment : theme.primary;
  const secondary = whiteFlash ? PALETTE.parchment : theme.secondary;
  const wood = whiteFlash ? PALETTE.parchment : PALETTE.earthUmber;
  const dark = whiteFlash ? PALETTE.parchment : PALETTE.slateNight;

  const walkPhase = unit.state === 'walk' ? unit.stateTime * 7 : 0;
  const joltY = unit.state === 'walk' ? -Math.abs(Math.sin(walkPhase)) * 2.5 : 0;
  const strike = unit.state === 'attack' && unit.animFrame === 2;

  ctx.save();
  if (unit.state === 'die') {
    const t = Math.min(1, unit.stateTime * 2.2);
    ctx.translate(0, t * 10);
    ctx.rotate(-t * 0.35);
  }
  ctx.translate(0, joltY);

  // Chassis
  fillStrokePoly(
    ctx,
    [
      [-42, -18],
      [42, -18],
      [46, -8],
      [-44, -8],
    ],
    def.faction === 'chinese' ? primary : wood,
    2.6
  );

  if (def.faction === 'vikings') {
    // Catapult arm
    const armAng = strike ? -0.75 : unit.state === 'attack' ? -2.4 : -2.1;
    const tipX = -4 + Math.cos(armAng) * 42;
    const tipY = -22 + Math.sin(armAng) * 42;
    ctx.beginPath();
    ctx.moveTo(-4, -22);
    ctx.lineTo(tipX, tipY);
    setInkStroke(ctx, 7);
    ctx.stroke();
    ctx.strokeStyle = wood;
    ctx.lineWidth = 3.5;
    ctx.stroke();
    fillStrokeCircle(ctx, tipX, tipY, 8.5, dark, 2.2);
    fillStrokePoly(
      ctx,
      [
        [-20, -18],
        [6, -50],
        [22, -18],
      ],
      primary,
      2.5
    );
  } else if (def.faction === 'aztecs') {
    // Temple shrine + ram
    fillStrokeRect(ctx, -34, -56, 68, 38, primary, 2.5);
    fillStrokePoly(
      ctx,
      [
        [-38, -56],
        [-22, -72],
        [22, -72],
        [38, -56],
      ],
      secondary,
      2.5
    );
    const ext = strike ? 18 : 0;
    fillStrokeRect(ctx, -26 + ext, -38, 60, 14, wood, 2.4);
    fillStrokeCircle(ctx, 36 + ext, -31, 10, secondary, 2.4);
  } else {
    // Dragon cannon barrel
    ctx.save();
    ctx.translate(0, -34);
    ctx.rotate(-0.15);
    fillStrokePoly(
      ctx,
      [
        [-30, -11],
        [38, -15],
        [40, 12],
        [-30, 11],
      ],
      dark,
      2.6
    );
    fillStrokeRect(ctx, 18, -15, 16, 26, secondary, 2.1);
    if (strike) {
      fillStrokeCircle(ctx, 48, -2, 13, PALETTE.amberForge, 2.0);
      fillStrokeCircle(ctx, 47, -2, 7, PALETTE.sunGold, 1.5);
    }
    ctx.restore();
  }

  // Wheels anchored right at y = 0
  for (const wx of [-24, 24]) {
    fillStrokeCircle(ctx, wx, -13, 13, wood, 2.5);
    fillStrokeCircle(ctx, wx, -13, 4.5, secondary, 1.8);
  }

  ctx.restore();
}

export function drawFallbackUnit(
  ctx: CanvasRenderingContext2D,
  unit: UnitEntity,
  def: UnitDefinition,
  worldX: number,
  worldY: number,
  scaleX: number,
  scaleY: number,
  whiteFlash: boolean
): void {
  const theme = FACTION_THEMES[def.faction];
  const isSkeleton = def.id === 'aztec_skeleton';
  const isGiant = def.id === 'aztec_sun_giant';

  ctx.save();
  ctx.translate(worldX, worldY);
  ctx.scale(scaleX * unit.facing, scaleY);

  // Ground contact shadow
  ctx.fillStyle = PALETTE.ink;
  ctx.globalAlpha *= 0.26;
  ctx.beginPath();
  ctx.ellipse(0, -1, def.radius * 0.9, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  if (def.role === 'siege') {
    drawFallbackSiege(ctx, unit, def, whiteFlash);
    ctx.restore();
    return;
  }

  const sc = isGiant ? 1.28 : def.role === 'worker' ? 0.86 : isSkeleton ? 0.9 : 1.0;
  ctx.scale(sc, sc);

  // Death tumble anchored at ground
  if (unit.state === 'die') {
    const t = Math.min(1, unit.stateTime * 2.6);
    ctx.translate(t * 10, -t * 7);
    ctx.rotate(-t * Math.PI * 0.48);
  } else if (unit.state === 'hit' || unit.state === 'knockback') {
    ctx.translate(-5, -2);
    ctx.rotate(-0.26);
  }

  const walkT = unit.state === 'walk' ? unit.stateTime * 11 : 0;
  const stride = unit.state === 'walk' ? Math.sin(walkT) * 9 : 0;
  const bob =
    unit.state === 'walk'
      ? -Math.abs(Math.cos(walkT)) * 3.5
      : unit.state === 'idle'
        ? Math.sin(unit.stateTime * 4) * 1.4
        : 0;
  const atkPhase = unit.state === 'attack' ? unit.animFrame : -1;
  const weaponAng =
    atkPhase === 0
      ? -1.85
      : atkPhase === 1
        ? -0.65
        : atkPhase === 2
          ? 0.35
          : atkPhase === 3
            ? 0.05
            : -0.35;

  const tunic = whiteFlash
    ? PALETTE.parchment
    : isSkeleton
      ? PALETTE.parchment
      : theme.primary;
  const accent = whiteFlash ? PALETTE.parchment : theme.accent;
  const secondary = whiteFlash ? PALETTE.parchment : theme.secondary;
  const skin = whiteFlash
    ? PALETTE.parchment
    : isSkeleton
      ? PALETTE.parchment
      : isGiant
        ? PALETTE.earthUmber
        : PALETTE.skinWarm;
  const pants = whiteFlash
    ? PALETTE.parchment
    : isSkeleton
      ? PALETTE.parchment
      : PALETTE.barkDark;

  // Legs (feet anchored to y = 0)
  setInkStroke(ctx, 7.5);
  ctx.beginPath();
  ctx.moveTo(-4, -22 + bob);
  ctx.lineTo(-5 - stride, -3);
  ctx.moveTo(4, -22 + bob);
  ctx.lineTo(5 + stride, -3);
  ctx.stroke();

  ctx.strokeStyle = pants;
  ctx.lineWidth = isSkeleton ? 2.8 : 4.2;
  ctx.stroke();

  // Torso
  const torsoW = def.role === 'tank' ? 24 : 20;
  fillStrokePoly(
    ctx,
    [
      [-torsoW * 0.5, -46 + bob],
      [torsoW * 0.5, -46 + bob],
      [torsoW * 0.44, -20 + bob],
      [-torsoW * 0.44, -20 + bob],
    ],
    tunic,
    2.5
  );
  // Belt / sash
  fillStrokeRect(ctx, -torsoW * 0.46, -26 + bob, torsoW * 0.92, 6, accent, 1.8);

  // Head
  const headY = -57 + bob;
  fillStrokeCircle(ctx, 1, headY, 10.5, skin, 2.4);

  // Eye
  if (!whiteFlash) {
    ctx.fillStyle = isSkeleton ? PALETTE.jadeBright : PALETTE.ink;
    ctx.beginPath();
    ctx.arc(5, headY - 1, 2.1, 0, Math.PI * 2);
    ctx.fill();
  }

  // Faction headgear silhouette
  if (def.faction === 'vikings') {
    fillStrokePoly(
      ctx,
      [
        [-10, headY - 2],
        [-8, headY - 12],
        [8, headY - 12],
        [10, headY - 2],
      ],
      whiteFlash ? PALETTE.parchment : PALETTE.mistBlue,
      2.2
    );
    // Viking horns
    fillStrokePoly(
      ctx,
      [
        [-8, headY - 8],
        [-17, headY - 19],
        [-10, headY - 14],
      ],
      PALETTE.parchment,
      1.8
    );
    fillStrokePoly(
      ctx,
      [
        [7, headY - 8],
        [16, headY - 19],
        [9, headY - 14],
      ],
      PALETTE.parchment,
      1.8
    );
  } else if (def.faction === 'aztecs' && !isSkeleton) {
    // Aztec feathered crown
    fillStrokePoly(
      ctx,
      [
        [-10, headY - 5],
        [-14, headY - 20],
        [-3, headY - 12],
        [0, headY - 23],
        [6, headY - 12],
        [14, headY - 18],
        [10, headY - 5],
      ],
      secondary,
      2.1
    );
  } else if (def.faction === 'chinese') {
    if (def.role === 'worker') {
      // Conical straw hat
      fillStrokePoly(
        ctx,
        [
          [-20, headY - 4],
          [0, headY - 18],
          [20, headY - 4],
        ],
        secondary,
        2.3
      );
    } else if (def.id === 'chinese_sage') {
      fillStrokeCircle(ctx, 0, headY - 3, 15, accent, 1.8);
      fillStrokeCircle(ctx, 1, headY, 10, skin, 2.2);
    } else {
      fillStrokePoly(
        ctx,
        [
          [-12, headY - 3],
          [0, headY - 15],
          [12, headY - 3],
        ],
        whiteFlash ? PALETTE.parchment : PALETTE.slateNight,
        2.1
      );
    }
  }

  // Weapon arm
  ctx.save();
  ctx.translate(7, -37 + bob);
  ctx.rotate(weaponAng);
  ctx.beginPath();
  ctx.moveTo(-6, 0);
  ctx.lineTo(24, 0);
  setInkStroke(ctx, 6.2);
  ctx.stroke();
  ctx.strokeStyle = whiteFlash ? PALETTE.parchment : PALETTE.earthUmber;
  ctx.lineWidth = 3.2;
  ctx.stroke();

  if (def.role === 'ranged' || def.role === 'support') {
    fillStrokeCircle(ctx, 25, 0, 5.5, accent, 2.0);
  } else {
    fillStrokePoly(
      ctx,
      [
        [16, -7],
        [29, 0],
        [16, 7],
      ],
      secondary,
      2.1
    );
  }

  // Strike slash arc
  if (atkPhase === 2) {
    ctx.beginPath();
    ctx.arc(0, 0, 26, -1.1, 0.8);
    ctx.strokeStyle = whiteFlash ? PALETTE.parchment : secondary;
    ctx.lineWidth = 5;
    ctx.stroke();
  }
  ctx.restore();

  // Front shield for tank units
  if (def.role === 'tank' && def.faction === 'vikings') {
    ctx.beginPath();
    ctx.ellipse(14, -33 + bob, 9, 17, 0, 0, Math.PI * 2);
    ctx.fillStyle = primaryColor(def.faction, whiteFlash);
    ctx.fill();
    setInkStroke(ctx, 2.5);
    ctx.stroke();
    fillStrokeCircle(ctx, 16, -33 + bob, 4, secondary, 1.8);
  }

  ctx.restore();
}

function primaryColor(faction: FactionId, whiteFlash: boolean): string {
  return whiteFlash ? PALETTE.parchment : FACTION_THEMES[faction].primary;
}

export function drawFallbackBase(
  ctx: CanvasRenderingContext2D,
  base: BaseState,
  worldX: number,
  worldY: number
): void {
  const hpRatio = base.maxHp > 0 ? base.hp / base.maxHp : 0;
  const ruined = hpRatio <= 0.25;
  const damaged = hpRatio <= 0.6;
  const flash = base.hitFlashTimer > 0;
  const theme = FACTION_THEMES[base.faction];

  const primary = flash ? PALETTE.parchment : theme.primary;
  const secondary = flash ? PALETTE.parchment : theme.secondary;
  const accent = flash ? PALETTE.parchment : theme.accent;
  const stone = flash ? PALETTE.parchment : PALETTE.earthUmber;
  const roof = flash
    ? PALETTE.parchment
    : base.faction === 'chinese'
      ? PALETTE.crimsonBanner
      : PALETTE.slateNight;

  ctx.save();
  ctx.translate(worldX, worldY);

  // Contact shadow
  ctx.fillStyle = PALETTE.ink;
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  ctx.ellipse(0, -2, 74, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  if (base.faction === 'vikings') {
    fillStrokeRect(ctx, -68, -22, 136, 22, flash ? PALETTE.parchment : PALETTE.mistBlue, 2.8);
    fillStrokeRect(ctx, -60, ruined ? -64 : -98, 120, ruined ? 42 : 76, stone, 2.8);
    fillStrokeRect(ctx, -20, -60, 40, 56, flash ? PALETTE.parchment : PALETTE.barkDark, 2.6);
    if (!ruined) {
      fillStrokePoly(
        ctx,
        [
          [-76, -88],
          [0, -162],
          [76, -88],
        ],
        roof,
        2.8
      );
      fillStrokeCircle(ctx, -38, -94, 10, primary, 2.2);
      fillStrokeCircle(ctx, 38, -94, 10, primary, 2.2);
    }
  } else if (base.faction === 'aztecs') {
    const tiers = ruined ? 2 : 4;
    for (let i = 0; i < tiers; i++) {
      const tw = 152 - i * 28;
      const ty = -i * 30;
      fillStrokePoly(
        ctx,
        [
          [-tw * 0.5, ty],
          [-tw * 0.45, ty - 30],
          [tw * 0.45, ty - 30],
          [tw * 0.5, ty],
        ],
        stone,
        2.6
      );
      fillStrokeRect(ctx, -tw * 0.44, ty - 28, tw * 0.88, 6, primary, 1.6);
    }
    fillStrokeRect(ctx, -18, ruined ? -58 : -118, 36, ruined ? 58 : 118, PALETTE.parchment, 2.4);
    if (!ruined) {
      fillStrokeCircle(ctx, 0, -148, 18, secondary, 2.6);
      fillStrokeCircle(ctx, 0, -148, 8, accent, 1.8);
    }
  } else {
    fillStrokeRect(ctx, -70, -18, 140, 18, PALETTE.parchment, 2.6);
    fillStrokeRect(ctx, -56, -78, 112, 60, PALETTE.parchment, 2.6);
    fillStrokeRect(ctx, -18, -64, 36, 46, primary, 2.5);
    fillStrokePoly(
      ctx,
      [
        [-78, -74],
        [-58, -96],
        [58, -96],
        [78, -74],
      ],
      roof,
      2.6
    );
    if (!ruined) {
      fillStrokeRect(ctx, -40, -132, 80, 36, PALETTE.parchment, 2.5);
      fillStrokePoly(
        ctx,
        [
          [-64, -128],
          [-42, -152],
          [42, -152],
          [64, -128],
        ],
        roof,
        2.6
      );
      fillStrokePoly(
        ctx,
        [
          [-12, -152],
          [0, -178],
          [12, -152],
        ],
        secondary,
        2.2
      );
    }
  }

  // Damage cracks / embers
  if (damaged) {
    setInkStroke(ctx, 2.8);
    ctx.beginPath();
    ctx.moveTo(-26, -74);
    ctx.lineTo(-14, -54);
    ctx.lineTo(-22, -32);
    ctx.moveTo(24, -80);
    ctx.lineTo(14, -56);
    ctx.stroke();
  }
  if (ruined) {
    fillStrokeCircle(ctx, -20, -24, 10, PALETTE.amberForge, 1.8);
    fillStrokeCircle(ctx, 18, -28, 12, PALETTE.sunGold, 1.8);
  }

  // Turret mounted on roof/side rampart
  if (base.hasTurret && !ruined) {
    const dir = base.team === 0 ? 1 : -1;
    ctx.save();
    ctx.translate(dir * 38, -116);
    ctx.scale(dir, 1);
    fillStrokeRect(ctx, -12, -26, 24, 26, primary, 2.2);
    fillStrokeRect(ctx, -6, -40, 28, 11, PALETTE.slateNight, 2.2);
    fillStrokeCircle(ctx, 2, -34, 5, secondary, 1.8);
    ctx.restore();
  }

  ctx.restore();
}

export function drawFallbackMine(
  ctx: CanvasRenderingContext2D,
  mine: GoldMineState,
  worldX: number,
  worldY: number,
  timeSec: number
): void {
  const rich = mine.yieldMultiplier > 1.2;

  ctx.save();
  ctx.translate(worldX, worldY);

  // Ground shadow
  ctx.fillStyle = PALETTE.ink;
  ctx.globalAlpha = 0.28;
  ctx.beginPath();
  ctx.ellipse(0, -1, 46, 6, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 1;

  // Rock outcrop
  fillStrokePoly(
    ctx,
    [
      [-46, 0],
      [-40, -40],
      [-20, -66],
      [6, -74],
      [34, -54],
      [46, -22],
      [46, 0],
    ],
    rich ? PALETTE.slateNight : PALETTE.mistBlue,
    2.6
  );

  // Timber shaft entrance
  fillStrokeRect(ctx, -22, -42, 44, 42, PALETTE.ink, 2.2);
  fillStrokeRect(ctx, -27, -46, 8, 46, PALETTE.earthUmber, 2.2);
  fillStrokeRect(ctx, 19, -46, 8, 46, PALETTE.earthUmber, 2.2);
  fillStrokeRect(ctx, -30, -52, 60, 9, PALETTE.earthUmber, 2.3);

  // Gold ore clusters
  const ores: readonly [number, number, number][] = rich
    ? [
        [-32, -20, 8],
        [-22, -56, 9],
        [6, -64, 10],
        [32, -36, 9],
        [34, -12, 8],
      ]
    : [
        [-32, -16, 6.5],
        [-16, -56, 7],
        [24, -40, 7.5],
        [32, -12, 6.5],
      ];

  for (const [ox, oy, r] of ores) {
    fillStrokeCircle(ctx, ox, oy, r, PALETTE.sunGold, 2.0);
  }

  // Animated sparkle glint driven by timeSec
  const pulse = 0.55 + 0.45 * Math.sin(timeSec * 4.5 + mine.id * 1.7);
  const glintR = (rich ? 5.5 : 4.0) * pulse;
  fillStrokeCircle(
    ctx,
    rich ? 6 : 24,
    rich ? -64 : -40,
    glintR,
    rich ? PALETTE.jadeBright : PALETTE.parchment,
    1.4
  );

  ctx.restore();
}

export function drawFallbackProjectile(
  ctx: CanvasRenderingContext2D,
  proj: ProjectileEntity
): void {
  ctx.save();
  ctx.translate(proj.x, proj.y);
  ctx.rotate(proj.rotation);

  switch (proj.projectileId) {
    case 'throwing_axe':
      fillStrokeRect(ctx, -10, -2, 20, 4, PALETTE.earthUmber, 1.8);
      fillStrokePoly(
        ctx,
        [
          [2, -3],
          [11, -11],
          [15, 0],
          [11, 10],
          [2, 3],
        ],
        PALETTE.frostIce,
        2.0
      );
      break;
    case 'poison_dart':
      fillStrokeRect(ctx, -12, -1.8, 24, 3.6, PALETTE.earthUmber, 1.6);
      fillStrokePoly(
        ctx,
        [
          [9, -4],
          [18, 0],
          [9, 4],
        ],
        PALETTE.jadeBright,
        1.6
      );
      break;
    case 'spirit_orb':
      fillStrokeCircle(ctx, 0, 0, 10, PALETTE.arcanePlum, 2.0);
      fillStrokeCircle(ctx, 1, -1, 4.5, PALETTE.jadeBright, 1.2);
      break;
    case 'catapult_boulder':
      fillStrokeCircle(ctx, -3, 1, 15, PALETTE.amberForge, 1.8);
      fillStrokeCircle(ctx, 1, 0, 12, PALETTE.slateNight, 2.3);
      fillStrokeCircle(ctx, 4, -4, 4, PALETTE.sunGold, 1.2);
      break;
    case 'firework_rocket':
      fillStrokeCircle(ctx, -14, 0, 6, PALETTE.amberForge, 1.6);
      fillStrokeRect(ctx, -10, -5, 20, 10, PALETTE.crimsonBanner, 2.0);
      fillStrokePoly(
        ctx,
        [
          [10, -6],
          [21, 0],
          [10, 6],
        ],
        PALETTE.sunGold,
        1.8
      );
      break;
    case 'lotus_orb':
      fillStrokeCircle(ctx, 0, 0, 10, PALETTE.jadeBright, 2.0);
      fillStrokeCircle(ctx, 0, 0, 5, PALETTE.sunGold, 1.4);
      break;
    case 'dragon_shell':
      fillStrokeCircle(ctx, -10, 0, 8, PALETTE.amberForge, 1.6);
      fillStrokeCircle(ctx, 3, 0, 10.5, PALETTE.slateNight, 2.2);
      fillStrokeCircle(ctx, 5, -3, 3.5, PALETTE.sunGold, 1.2);
      break;
    default:
      // turret_bolt or unknown projectile
      fillStrokeRect(ctx, -13, -2, 24, 4, PALETTE.earthUmber, 1.8);
      fillStrokePoly(
        ctx,
        [
          [10, -4.5],
          [19, 0],
          [10, 4.5],
        ],
        PALETTE.frostIce,
        1.8
      );
      break;
  }

  ctx.restore();
}
