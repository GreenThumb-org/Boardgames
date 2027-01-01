import type { UnitAnimState } from '../core/types';

export interface TexturePackerRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TexturePackerSize {
  w: number;
  h: number;
}

export interface TexturePackerPivot {
  x: number;
  y: number;
}

export interface TexturePackerFrame {
  frame: TexturePackerRect;
  rotated: boolean;
  trimmed: boolean;
  spriteSourceSize: TexturePackerRect;
  sourceSize: TexturePackerSize;
  pivot?: TexturePackerPivot;
}

export interface TexturePackerMeta {
  app: string;
  version: string;
  image: string;
  format: string;
  size: TexturePackerSize;
  scale: string;
}

export interface TexturePackerJson {
  frames: Record<string, TexturePackerFrame>;
  meta: TexturePackerMeta;
}

export interface GridSheetSpec {
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  keyPrefix: string;
  rowNames?: string[];
  pivot?: TexturePackerPivot;
}

export interface SpriteFrameEntry {
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  sourceW: number;
  sourceH: number;
  offsetX: number;
  offsetY: number;
  pivotX: number; // Ground entities locked to 0.5
  pivotY: number; // Ground entities locked to 1.0
  rotated: boolean;
}

export interface AnimationClipDef {
  state: UnitAnimState;
  frameKeys: string[];
  fps: number;
  loop: boolean;
  strikeFrame?: number;
}

export type UnitClipMap = Record<UnitAnimState, AnimationClipDef>;

export interface LoadedAtlasInfo {
  name: string;
  imageWidth: number;
  imageHeight: number;
  frameCount: number;
  loaded: boolean;
}
