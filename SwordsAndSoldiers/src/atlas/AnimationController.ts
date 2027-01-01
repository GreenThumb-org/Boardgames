import type { UnitAnimState } from '../core/types';
import type { AnimationClipDef } from './types';

export interface ComputedAnimFrame {
  frameIndex: number;
  frameKey: string;
  finished: boolean;
  normalizedT: number;
}

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function buildFrameKeys(unitId: string, clipName: string, count: number): string[] {
  const keys: string[] = [];
  for (let i = 0; i < count; i++) {
    keys.push(`${unitId}_${clipName}_${pad2(i)}`);
  }
  return keys;
}

export function getUnitClipDef(unitId: string, state: UnitAnimState): AnimationClipDef {
  switch (state) {
    case 'idle':
      return {
        state: 'idle',
        frameKeys: buildFrameKeys(unitId, 'idle', 2),
        fps: 6,
        loop: true,
      };
    case 'walk':
      return {
        state: 'walk',
        frameKeys: buildFrameKeys(unitId, 'walk', 4),
        fps: 10,
        loop: true,
      };
    case 'attack':
      return {
        state: 'attack',
        frameKeys: buildFrameKeys(unitId, 'attack', 4),
        fps: 12,
        loop: false,
        strikeFrame: 2,
      };
    case 'hit':
      return {
        state: 'hit',
        frameKeys: buildFrameKeys(unitId, 'hit', 1),
        fps: 12,
        loop: false,
      };
    case 'knockback':
      return {
        state: 'knockback',
        frameKeys: buildFrameKeys(unitId, 'hit', 1),
        fps: 12,
        loop: false,
      };
    case 'die':
      return {
        state: 'die',
        frameKeys: buildFrameKeys(unitId, 'die', 3),
        fps: 8,
        loop: false,
      };
  }
}

export function getClipFrameKey(
  unitId: string,
  state: UnitAnimState,
  frameIndex: number
): string {
  const clip = getUnitClipDef(unitId, state);
  const count = clip.frameKeys.length;
  if (count === 0) {
    return `${unitId}_idle_00`;
  }
  const intIdx = Math.floor(frameIndex);
  const safeIdx = clip.loop
    ? ((intIdx % count) + count) % count
    : Math.max(0, Math.min(count - 1, intIdx));
  return clip.frameKeys[safeIdx];
}

export function computeAnimFrame(
  unitId: string,
  state: UnitAnimState,
  stateTime: number
): ComputedAnimFrame {
  const clip = getUnitClipDef(unitId, state);
  const count = clip.frameKeys.length;
  const safeTime = Math.max(0, stateTime);
  const totalDuration = clip.fps > 0 ? count / clip.fps : 0;

  if (count <= 0) {
    return {
      frameIndex: 0,
      frameKey: `${unitId}_idle_00`,
      finished: true,
      normalizedT: 1,
    };
  }

  if (clip.loop) {
    const rawIdx = Math.floor(safeTime * clip.fps);
    const frameIndex = ((rawIdx % count) + count) % count;
    const normalizedT =
      totalDuration > 0 ? (safeTime % totalDuration) / totalDuration : 0;
    return {
      frameIndex,
      frameKey: clip.frameKeys[frameIndex],
      finished: false,
      normalizedT,
    };
  }

  const rawIdx = Math.floor(safeTime * clip.fps);
  const frameIndex = Math.max(0, Math.min(count - 1, rawIdx));
  const finished = safeTime >= totalDuration;
  const normalizedT =
    totalDuration > 0 ? Math.min(1, safeTime / totalDuration) : 1;

  return {
    frameIndex,
    frameKey: clip.frameKeys[frameIndex],
    finished,
    normalizedT,
  };
}

export class AnimationController {
  private readonly unitId: string;
  private state: UnitAnimState;
  private stateTime = 0;
  private frameIndex = 0;
  private strikeTriggered = false;
  private finished = false;

  constructor(unitId: string, initialState: UnitAnimState = 'idle') {
    this.unitId = unitId;
    this.state = initialState;
  }

  setState(state: UnitAnimState, forceRestart = false): void {
    if (this.state === state && !forceRestart) {
      return;
    }
    this.state = state;
    this.stateTime = 0;
    this.frameIndex = 0;
    this.strikeTriggered = false;
    this.finished = false;
  }

  update(dt: number, onStrikeFrame?: () => void): void {
    const clampedDt = Math.max(0, dt);
    this.stateTime += clampedDt;

    const clip = getUnitClipDef(this.unitId, this.state);
    const computed = computeAnimFrame(this.unitId, this.state, this.stateTime);
    this.frameIndex = computed.frameIndex;
    this.finished = computed.finished;

    if (
      clip.strikeFrame !== undefined &&
      !this.strikeTriggered &&
      this.frameIndex >= clip.strikeFrame
    ) {
      this.strikeTriggered = true;
      onStrikeFrame?.();
    }
  }

  getCurrentFrameKey(): string {
    return getClipFrameKey(this.unitId, this.state, this.frameIndex);
  }

  getFrameIndex(): number {
    return this.frameIndex;
  }

  getState(): UnitAnimState {
    return this.state;
  }

  getStateTime(): number {
    return this.stateTime;
  }

  isFinished(): boolean {
    return this.finished;
  }
}
