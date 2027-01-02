import { describe, expect, it } from 'vitest';
import {
  AnimationController,
  computeAnimFrame,
  getClipFrameKey,
  getUnitClipDef,
} from '../src/atlas/AnimationController';
import { SpriteAtlas } from '../src/atlas/SpriteAtlas';
import type { TexturePackerFrame, TexturePackerJson } from '../src/atlas/types';
import type { FactionId, UnitAnimState } from '../src/core/types';
import { UNITS } from '../src/data/factions';

interface NodeFsPromises {
  readFile(path: URL | string): Promise<Uint8Array>;
  readFile(path: URL | string, encoding: 'utf8'): Promise<string>;
}

async function loadFs(): Promise<NodeFsPromises> {
  const specifier: string = 'node:fs/promises';
  return (await import(/* @vite-ignore */ specifier)) as NodeFsPromises;
}

const PNG_MAGIC_BYTES: readonly number[] = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
];

interface LoadedSheet {
  name: string;
  manifest: TexturePackerJson;
  pngBytes: Uint8Array;
}

async function loadAtlasSheet(baseName: string): Promise<LoadedSheet> {
  const fs = await loadFs();
  const jsonUrl = new URL(`../public/assets/${baseName}.json`, import.meta.url);
  const pngUrl = new URL(`../public/assets/${baseName}.png`, import.meta.url);

  const [rawJson, pngBytes] = await Promise.all([
    fs.readFile(jsonUrl, 'utf8'),
    fs.readFile(pngUrl),
  ]);

  const manifest = JSON.parse(rawJson) as TexturePackerJson;
  return { name: baseName, manifest, pngBytes };
}

function parsePngIhdr(bytes: Uint8Array): {
  magicValid: boolean;
  chunkType: string;
  width: number;
  height: number;
} {
  const magicValid =
    bytes.length >= 24 &&
    PNG_MAGIC_BYTES.every((expected, idx) => bytes[idx] === expected);

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunkType = String.fromCharCode(
    bytes[12] ?? 0,
    bytes[13] ?? 0,
    bytes[14] ?? 0,
    bytes[15] ?? 0
  );
  const width = bytes.length >= 24 ? view.getUint32(16, false) : 0;
  const height = bytes.length >= 24 ? view.getUint32(20, false) : 0;

  return { magicValid, chunkType, width, height };
}

function rectsOverlap(
  a: TexturePackerFrame['frame'],
  b: TexturePackerFrame['frame']
): boolean {
  return (
    a.x < b.x + b.w &&
    a.x + a.w > b.x &&
    a.y < b.y + b.h &&
    a.y + a.h > b.y
  );
}

describe('Sprite Atlases & TexturePacker Manifest Integrity', () => {
  it('validates PNG magic bytes and IHDR dimensions match meta.size for all three sheets', async () => {
    const sheets = await Promise.all([
      loadAtlasSheet('units_atlas'),
      loadAtlasSheet('env_ui_atlas'),
      loadAtlasSheet('backgrounds_atlas'),
    ]);

    for (const sheet of sheets) {
      const ihdr = parsePngIhdr(sheet.pngBytes);
      expect(ihdr.magicValid, `${sheet.name}.png invalid PNG signature`).toBe(true);
      expect(ihdr.chunkType, `${sheet.name}.png missing IHDR chunk`).toBe('IHDR');
      expect(ihdr.width, `${sheet.name}.png width mismatch`).toBe(
        sheet.manifest.meta.size.w
      );
      expect(ihdr.height, `${sheet.name}.png height mismatch`).toBe(
        sheet.manifest.meta.size.h
      );
      expect(sheet.manifest.meta.image).toBe(`${sheet.name}.png`);
    }
  });

  it('validates every frame rect is strictly in-bounds with positive size and zero overlaps', async () => {
    const sheets = await Promise.all([
      loadAtlasSheet('units_atlas'),
      loadAtlasSheet('env_ui_atlas'),
      loadAtlasSheet('backgrounds_atlas'),
    ]);

    for (const sheet of sheets) {
      const { w: sheetW, h: sheetH } = sheet.manifest.meta.size;
      const entries = Object.entries(sheet.manifest.frames);
      expect(entries.length).toBeGreaterThan(0);

      for (const [key, entry] of entries) {
        const { x, y, w, h } = entry.frame;
        expect(w, `${sheet.name}:${key} width must be > 0`).toBeGreaterThan(0);
        expect(h, `${sheet.name}:${key} height must be > 0`).toBeGreaterThan(0);
        expect(x, `${sheet.name}:${key} x must be >= 0`).toBeGreaterThanOrEqual(0);
        expect(y, `${sheet.name}:${key} y must be >= 0`).toBeGreaterThanOrEqual(0);
        expect(
          x + w,
          `${sheet.name}:${key} exceeds atlas width (${x + w} > ${sheetW})`
        ).toBeLessThanOrEqual(sheetW);
        expect(
          y + h,
          `${sheet.name}:${key} exceeds atlas height (${y + h} > ${sheetH})`
        ).toBeLessThanOrEqual(sheetH);
      }

      for (let i = 0; i < entries.length; i++) {
        const [keyA, frameA] = entries[i];
        for (let j = i + 1; j < entries.length; j++) {
          const [keyB, frameB] = entries[j];
          expect(
            rectsOverlap(frameA.frame, frameB.frame),
            `Overlapping frames on ${sheet.name}: ${keyA} and ${keyB}`
          ).toBe(false);
        }
      }
    }
  });

  it('verifies 100% coverage of all 19 units across required animation clips, 9 base states, 3 turrets, and 2 mines', async () => {
    const { manifest } = await loadAtlasSheet('units_atlas');
    const frames = manifest.frames;

    expect(UNITS.length).toBe(19);

    const requiredClipSpecs: readonly { clip: string; count: number }[] = [
      { clip: 'idle', count: 2 },
      { clip: 'walk', count: 4 },
      { clip: 'attack', count: 4 },
      { clip: 'hit', count: 1 },
      { clip: 'die', count: 3 },
    ];

    for (const unit of UNITS) {
      for (const spec of requiredClipSpecs) {
        for (let i = 0; i < spec.count; i++) {
          const key = `${unit.id}_${spec.clip}_${String(i).padStart(2, '0')}`;
          expect(frames[key], `Missing unit frame: ${key}`).toBeDefined();
        }
      }

      // Cross-check every clip definition produced by AnimationController
      const states: readonly UnitAnimState[] = [
        'idle',
        'walk',
        'attack',
        'hit',
        'knockback',
        'die',
      ];
      for (const state of states) {
        const clipDef = getUnitClipDef(unit.id, state);
        for (let f = 0; f < clipDef.frameKeys.length; f++) {
          const resolved = getClipFrameKey(unit.id, state, f);
          expect(
            frames[resolved],
            `AnimationController key missing from atlas: ${resolved}`
          ).toBeDefined();
        }
      }
    }

    const factions: readonly FactionId[] = ['vikings', 'aztecs', 'chinese'];
    const baseStates = ['intact', 'damaged', 'ruined'] as const;
    for (const faction of factions) {
      for (const damageState of baseStates) {
        const baseKey = `base_${faction}_${damageState}`;
        expect(frames[baseKey], `Missing base frame: ${baseKey}`).toBeDefined();
      }
      const turretKey = `turret_${faction}`;
      expect(frames[turretKey], `Missing turret frame: ${turretKey}`).toBeDefined();
    }

    expect(frames['gold_mine_normal'], 'Missing gold_mine_normal').toBeDefined();
    expect(frames['gold_mine_rich'], 'Missing gold_mine_rich').toBeDefined();
  });

  it('verifies 100% coverage of all projectiles, VFX sprites, icons, and faction crests in env_ui_atlas', async () => {
    const { manifest } = await loadAtlasSheet('env_ui_atlas');
    const frames = manifest.frames;

    const requiredEnvUiKeys = [
      // Projectiles
      'proj_throwing_axe_00',
      'proj_throwing_axe_01',
      'proj_catapult_boulder',
      'proj_poison_dart',
      'proj_spirit_orb',
      'proj_firework_rocket',
      'proj_lotus_orb',
      'proj_dragon_shell',
      'proj_turret_bolt',
      // VFX
      'vfx_lightning_00',
      'vfx_lightning_01',
      'vfx_lightning_02',
      'vfx_boulder_vik',
      'vfx_boulder_azt',
      'vfx_boulder_chi',
      'vfx_heal',
      'vfx_frost',
      'vfx_poison',
      // UI Icons & Faction Crests
      'icon_gold',
      'icon_mana',
      'crest_vikings',
      'crest_aztecs',
      'crest_chinese',
      // Placeable Tower Pad, 6 Faction Towers & 4 Shield-Arrow Signposts
      'tower_pad_empty',
      'tower_vik_tower_arrow',
      'tower_vik_tower_frost',
      'tower_azt_tower_dart',
      'tower_azt_tower_sun',
      'tower_chi_tower_rocket',
      'tower_chi_tower_lotus',
      'signpost_player_up',
      'signpost_player_down',
      'signpost_enemy_up',
      'signpost_enemy_down',
    ];

    for (const key of requiredEnvUiKeys) {
      expect(frames[key], `Missing env_ui frame: ${key}`).toBeDefined();
    }

    const groundEnvKeys = [
      'tower_pad_empty',
      'tower_vik_tower_arrow',
      'tower_vik_tower_frost',
      'tower_azt_tower_dart',
      'tower_azt_tower_sun',
      'tower_chi_tower_rocket',
      'tower_chi_tower_lotus',
      'signpost_player_up',
      'signpost_player_down',
      'signpost_enemy_up',
      'signpost_enemy_down',
    ];
    for (const key of groundEnvKeys) {
      expect(frames[key].pivot, `Missing pivot on ${key}`).toEqual({ x: 0.5, y: 1.0 });
    }

    // Ensure every projectileId declared on UNITS resolves to a sprite in env_ui_atlas
    for (const unit of UNITS) {
      if (!unit.projectileId) continue;
      const direct = frames[`proj_${unit.projectileId}`];
      const animated = frames[`proj_${unit.projectileId}_00`];
      expect(
        Boolean(direct || animated),
        `Missing projectile sprite for unit ${unit.id} (${unit.projectileId})`
      ).toBe(true);
    }
  });

  it('enforces locked bottom-center pivot { x: 0.5, y: 1.0 } on every unit, base, turret, and mine frame', async () => {
    const { manifest } = await loadAtlasSheet('units_atlas');
    const entries = Object.entries(manifest.frames);
    expect(entries.length).toBe(280);

    for (const [key, entry] of entries) {
      expect(entry.pivot, `Missing pivot on ${key}`).toBeDefined();
      expect(entry.pivot?.x, `Non-0.5 pivot.x on ${key}`).toBe(0.5);
      expect(entry.pivot?.y, `Non-1.0 pivot.y on ${key}`).toBe(1.0);
    }
  });

  it('verifies 100% coverage of all 3 biome parallax layers and split bridges in backgrounds_atlas', async () => {
    const { manifest } = await loadAtlasSheet('backgrounds_atlas');
    const frames = manifest.frames;
    const biomes = ['fjord', 'jungle', 'dynasty'] as const;
    const layers = ['sky', 'far', 'mid', 'ground', 'bridge'] as const;

    for (const biome of biomes) {
      for (const layer of layers) {
        const key = `bg_${biome}_${layer}`;
        expect(frames[key], `Missing background layer: ${key}`).toBeDefined();
      }
    }
    expect(Object.keys(frames).length).toBe(15);
  });

  it('validates SpriteAtlas.loadGridSheet uniform grid slicing math on a mock canvas', () => {
    const mockCanvas = {
      width: 384,
      height: 288,
    } as unknown as HTMLCanvasElement;

    const namedAtlas = SpriteAtlas.loadGridSheet('mock_unit', mockCanvas, {
      frameWidth: 96,
      frameHeight: 96,
      columns: 4,
      rows: 3,
      keyPrefix: 'test_warrior',
      rowNames: ['idle', 'walk', 'attack'],
      pivot: { x: 0.5, y: 1.0 },
    });

    const info = namedAtlas.getInfo();
    expect(info.loaded).toBe(true);
    expect(info.imageWidth).toBe(384);
    expect(info.imageHeight).toBe(288);
    expect(info.frameCount).toBe(12);

    const walk2 = namedAtlas.getFrame('test_warrior_walk_02');
    expect(walk2).toEqual({
      key: 'test_warrior_walk_02',
      x: 192,
      y: 96,
      w: 96,
      h: 96,
      sourceW: 96,
      sourceH: 96,
      offsetX: 0,
      offsetY: 0,
      pivotX: 0.5,
      pivotY: 1.0,
      rotated: false,
    });

    const attack3 = namedAtlas.getFrame('test_warrior_attack_03');
    expect(attack3?.x).toBe(288);
    expect(attack3?.y).toBe(192);
    expect(namedAtlas.hasFrame('test_warrior_idle_00')).toBe(true);
    expect(namedAtlas.hasFrame('nonexistent_frame')).toBe(false);

    // Also verify sequential numbering when rowNames is omitted
    const flatAtlas = SpriteAtlas.loadGridSheet('mock_flat', mockCanvas, {
      frameWidth: 128,
      frameHeight: 144,
      columns: 3,
      rows: 2,
      keyPrefix: 'fx_spark',
    });

    expect(flatAtlas.getInfo().frameCount).toBe(6);
    const frame4 = flatAtlas.getFrame('fx_spark_04');
    expect(frame4?.x).toBe(128);
    expect(frame4?.y).toBe(144);
    expect(frame4?.w).toBe(128);
    expect(frame4?.h).toBe(144);
    expect(frame4?.pivotX).toBe(0.5);
    expect(frame4?.pivotY).toBe(1.0);
  });

  it('fires AnimationController strike callback exactly once on strikeFrame (frame 2)', () => {
    const controller = new AnimationController('viking_berserker', 'attack');
    let strikeCount = 0;
    const observedFrames: number[] = [];

    // Attack clip is 4 frames at 12 FPS = 20 ticks at 60 Hz
    const dt = 1 / 60;
    for (let tick = 0; tick < 24; tick++) {
      controller.update(dt, () => {
        strikeCount += 1;
        expect(controller.getFrameIndex()).toBe(2);
      });
      const idx = controller.getFrameIndex();
      if (observedFrames[observedFrames.length - 1] !== idx) {
        observedFrames.push(idx);
      }
      if (idx < 2) {
        expect(strikeCount).toBe(0);
      } else {
        expect(strikeCount).toBe(1);
      }
    }

    expect(observedFrames).toEqual([0, 1, 2, 3]);
    expect(controller.isFinished()).toBe(true);
    expect(computeAnimFrame('viking_berserker', 'attack', 0.2).frameKey).toBe(
      'viking_berserker_attack_02'
    );
  });
});
