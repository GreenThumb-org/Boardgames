import { CENTER_MINE_BONUS, LEFT_BASE_X } from '../core/constants';
import type {
  GoldMineState,
  LaneBranch,
  MapLayoutId,
  MapSizeId,
  SplitSegmentState,
  TowerPadState,
} from '../core/types';

export const UPPER_PATH_OFFSET_Y = -104;
export const SPLIT_RAMP_WIDTH = 72;

export const MAP_SIZE_WIDTHS: Record<MapSizeId, number> = {
  small: 2400,
  medium: 3400,
  large: 4400,
};

export interface MapSizeMeta {
  id: MapSizeId;
  label: string;
  width: number;
  desc: string;
}

export const MAP_SIZES: readonly MapSizeMeta[] = [
  { id: 'small', label: 'Small', width: 2400, desc: 'Fast brawls & early clashes.' },
  { id: 'medium', label: 'Medium', width: 3400, desc: 'Classic balanced tug-of-war.' },
  { id: 'large', label: 'Large', width: 4400, desc: 'Epic economy & flanking sieges.' },
];

export interface MapLayoutMeta {
  id: MapLayoutId;
  name: string;
  subtitle: string;
  hasSplits: boolean;
}

export const MAP_LAYOUTS: readonly MapLayoutMeta[] = [
  {
    id: 'kingsroad',
    name: 'Kingsroad',
    subtitle: 'Direct single lane with frontline tower pads & contested gold.',
    hasSplits: false,
  },
  {
    id: 'twin_pass',
    name: 'Twin Pass',
    subtitle: 'Wide center split — seize the upper tower ridge or flank below.',
    hasSplits: true,
  },
  {
    id: 'crossroads',
    name: 'Crossroads',
    subtitle: 'Two mirrored loop forks with upper gold mines & bridge towers.',
    hasSplits: true,
  },
];

export interface BuiltMapGeometry {
  laneWidth: number;
  rightBaseX: number;
  mines: GoldMineState[];
  splits: SplitSegmentState[];
  towerPads: TowerPadState[];
}

function createMine(
  id: number,
  x: number,
  branch: LaneBranch,
  ownerHint: 0 | 1 | 'contested',
  yieldMultiplier: number
): GoldMineState {
  return {
    id,
    x: Math.round(x),
    branch,
    ownerHint,
    yieldMultiplier,
    remainingGold: -1,
    sparkleTimer: id * 0.35,
  };
}

function createPad(id: number, x: number, branch: LaneBranch): TowerPadState {
  return {
    id,
    x: Math.round(x),
    branch,
    owner: null,
    towerDefId: null,
    hp: 0,
    maxHp: 0,
    cooldown: 0,
    healTimer: 0,
    hitFlashTimer: 0,
  };
}

export function buildMapGeometry(
  layout: MapLayoutId,
  size: MapSizeId,
  hasCenterMine: boolean
): BuiltMapGeometry {
  const laneWidth = MAP_SIZE_WIDTHS[size];
  const rightBaseX = laneWidth - LEFT_BASE_X;
  const homeMineOffset = size === 'small' ? 270 : 335;
  const leftMineX = LEFT_BASE_X + homeMineOffset;
  const rightMineX = rightBaseX - homeMineOffset;

  const mines: GoldMineState[] = [];
  const splits: SplitSegmentState[] = [];
  const towerPads: TowerPadState[] = [];

  if (layout === 'kingsroad') {
    mines.push(createMine(0, leftMineX, 'main', 0, 1.0));
    mines.push(createMine(1, rightMineX, 'main', 1, 1.0));
    if (hasCenterMine) {
      mines.push(createMine(2, laneWidth * 0.5, 'main', 'contested', CENTER_MINE_BONUS));
    }

    if (size === 'small') {
      towerPads.push(createPad(0, laneWidth * 0.34, 'main'));
      towerPads.push(createPad(1, laneWidth * 0.66, 'main'));
    } else {
      towerPads.push(createPad(0, laneWidth * 0.28, 'main'));
      towerPads.push(createPad(1, laneWidth * 0.5, 'main'));
      towerPads.push(createPad(2, laneWidth * 0.72, 'main'));
      if (size === 'large') {
        mines.push(createMine(3, laneWidth * 0.38, 'main', 'contested', 1.25));
        mines.push(createMine(4, laneWidth * 0.62, 'main', 'contested', 1.25));
      }
    }
  } else if (layout === 'twin_pass') {
    mines.push(createMine(0, leftMineX, 'main', 0, 1.0));
    mines.push(createMine(1, rightMineX, 'main', 1, 1.0));
    if (hasCenterMine) {
      mines.push(createMine(2, laneWidth * 0.5, 'lower', 'contested', CENTER_MINE_BONUS));
    }

    const startX = Math.round(laneWidth * 0.33);
    const endX = Math.round(laneWidth * 0.67);
    splits.push({
      id: 0,
      startX,
      endX,
      upperOffsetY: UPPER_PATH_OFFSET_Y,
      lowerOffsetY: 0,
      leftChoice: 'lower',
      rightChoice: 'lower',
    });

    towerPads.push(createPad(0, laneWidth * 0.43, 'upper'));
    towerPads.push(createPad(1, laneWidth * 0.57, 'upper'));

    if (size === 'medium' || size === 'large') {
      towerPads.push(createPad(2, laneWidth * 0.24, 'main'));
      towerPads.push(createPad(3, laneWidth * 0.76, 'main'));
    }
    if (size === 'large') {
      mines.push(createMine(3, leftMineX + 165, 'main', 0, 1.0));
      mines.push(createMine(4, rightMineX - 165, 'main', 1, 1.0));
    }
  } else {
    // crossroads: twin mirrored split loops with upper mines & tower pads + center bridge pads
    const leftSplitStart = Math.round(laneWidth * 0.23);
    const leftSplitEnd = Math.round(laneWidth * 0.4);
    const rightSplitStart = Math.round(laneWidth * 0.6);
    const rightSplitEnd = Math.round(laneWidth * 0.77);

    splits.push({
      id: 0,
      startX: leftSplitStart,
      endX: leftSplitEnd,
      upperOffsetY: UPPER_PATH_OFFSET_Y,
      lowerOffsetY: 0,
      leftChoice: 'upper',
      rightChoice: 'lower',
    });
    splits.push({
      id: 1,
      startX: rightSplitStart,
      endX: rightSplitEnd,
      upperOffsetY: UPPER_PATH_OFFSET_Y,
      lowerOffsetY: 0,
      leftChoice: 'lower',
      rightChoice: 'upper',
    });

    mines.push(createMine(0, leftMineX, 'main', 0, 1.0));
    mines.push(createMine(1, rightMineX, 'main', 1, 1.0));
    mines.push(createMine(2, (leftSplitStart + leftSplitEnd) * 0.46, 'upper', 0, 1.25));
    mines.push(createMine(3, (rightSplitStart + rightSplitEnd) * 0.54, 'upper', 1, 1.25));
    if (hasCenterMine && size === 'large') {
      mines.push(createMine(4, laneWidth * 0.5, 'main', 'contested', CENTER_MINE_BONUS));
    }

    towerPads.push(createPad(0, (leftSplitStart + leftSplitEnd) * 0.56, 'upper'));
    towerPads.push(createPad(1, (rightSplitStart + rightSplitEnd) * 0.44, 'upper'));
    towerPads.push(createPad(2, laneWidth * 0.47, 'main'));
    towerPads.push(createPad(3, laneWidth * 0.53, 'main'));

    if (size === 'large') {
      towerPads.push(createPad(4, laneWidth * 0.315, 'lower'));
      towerPads.push(createPad(5, laneWidth * 0.685, 'lower'));
    }
  }

  return {
    laneWidth,
    rightBaseX,
    mines,
    splits,
    towerPads,
  };
}

export function findSplitAtX(
  x: number,
  splits: readonly SplitSegmentState[]
): SplitSegmentState | undefined {
  for (let i = 0; i < splits.length; i++) {
    const seg = splits[i];
    if (x >= seg.startX && x <= seg.endX) {
      return seg;
    }
  }
  return undefined;
}

export function areBranchesCompatible(a: LaneBranch, b: LaneBranch): boolean {
  return a === b || a === 'main' || b === 'main';
}

function smoothstep(t: number): number {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Returns visual Y offset relative to GROUND_Y for an entity at world X on `branch`.
 * Upper branches smoothly ramp up over SPLIT_RAMP_WIDTH at startX and back down at endX.
 */
export function getBranchOffsetY(
  x: number,
  branch: LaneBranch,
  splits: readonly SplitSegmentState[]
): number {
  if (branch !== 'upper') {
    return 0;
  }
  const seg = findSplitAtX(x, splits);
  if (!seg) {
    return 0;
  }
  const ramp = Math.min(SPLIT_RAMP_WIDTH, (seg.endX - seg.startX) * 0.32);
  if (ramp <= 0) {
    return seg.upperOffsetY;
  }
  if (x < seg.startX + ramp) {
    return seg.upperOffsetY * smoothstep((x - seg.startX) / ramp);
  }
  if (x > seg.endX - ramp) {
    return seg.upperOffsetY * smoothstep((seg.endX - x) / ramp);
  }
  return seg.upperOffsetY;
}
