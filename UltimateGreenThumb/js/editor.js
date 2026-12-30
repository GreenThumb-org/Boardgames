// Ultimate GreenThumb – Full UCH Map-Editor with Undo/Redo, Live Test-Run & GitHub Publisher

import { MAP_SIZES, PARTS, PARTS_BY_ID, getPartOccupiedCells } from './catalog.js';
import { cloneMapData, normalizeMapData, nextPieceId, serializeMapForGitHub } from './maps.js';

const MAX_HISTORY = 45;

export class MapEditorController {
  constructor({ renderer, onStartTestRun, onStopTestRun, onMapSaved }) {
    this.renderer = renderer;
    this.onStartTestRun = onStartTestRun || (() => {});
    this.onStopTestRun = onStopTestRun || (() => {});
    this.onMapSaved = onMapSaved || (() => {});

    this.active = false;
    this.testing = false;

    this.state = {
      map: this.createBlankMap(),
      tool: 'terrain', // 'terrain' | 'terrain_ice' | 'erase' | 'start' | 'goal' | 'waterwheel' | 'pendulum' | 'part'
      selectedPart: 'wood_2',
      rot: 0,
      flipX: false,
      indestructible: true,
      hoverGx: -1,
      hoverGy: -1
    };

    this.undoStack = [];
    this.redoStack = [];
    this.isPointerDown = false;
    this.pointerButton = 0;
    this.lastPaintedKey = '';
  }

  createBlankMap(biome = 'greenhouse', sizeKey = 'standard') {
    const sz = MAP_SIZES[sizeKey] || MAP_SIZES.standard;
    const terrain = [];
    // Starter left & right platforms so a blank map is immediately playable/understandable
    for (let x = 2; x <= 7; x++) {
      terrain.push({ gx: x, gy: sz.rows - 6, surface: 'normal' });
      terrain.push({ gx: x, gy: sz.rows - 5, surface: 'normal' });
    }
    for (let x = sz.cols - 8; x <= sz.cols - 3; x++) {
      terrain.push({ gx: x, gy: sz.rows - 8, surface: 'normal' });
      terrain.push({ gx: x, gy: sz.rows - 7, surface: 'normal' });
    }
    return normalizeMapData({
      id: `custom_${Date.now().toString(36)}`,
      name: 'Meine Garten-Arena',
      author: localStorage.getItem('ugt_player_name') || 'GreenThumb',
      description: 'Selbstgebaute Ultimate-GreenThumb-Map!',
      difficulty: 'Mittel',
      source: 'local',
      biome,
      size: sz.id,
      cols: sz.cols,
      rows: sz.rows,
      start: { gx: 4, gy: sz.rows - 7 },
      goal: { gx: sz.cols - 5, gy: sz.rows - 9 },
      terrain,
      parts: []
    }, 'local');
  }

  openWithMap(mapData = null) {
    this.active = true;
    this.testing = false;
    this.state.map = mapData ? cloneMapData(mapData) : this.createBlankMap();
    if (this.state.map.source === 'predefined') {
      this.state.map.id = `custom_${Date.now().toString(36)}`;
      this.state.map.name = `${this.state.map.name} (Remix)`;
      this.state.map.source = 'local';
    }
    this.undoStack = [];
    this.redoStack = [];
  }

  close() {
    this.active = false;
    this.testing = false;
    this.isPointerDown = false;
  }

  pushUndoSnapshot() {
    this.undoStack.push(JSON.stringify(this.state.map));
    if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift();
    this.redoStack = [];
  }

  undo() {
    if (this.undoStack.length === 0 || this.testing) return false;
    this.redoStack.push(JSON.stringify(this.state.map));
    const prev = JSON.parse(this.undoStack.pop());
    this.state.map = normalizeMapData(prev, prev.source || 'local');
    return true;
  }

  redo() {
    if (this.redoStack.length === 0 || this.testing) return false;
    this.undoStack.push(JSON.stringify(this.state.map));
    const next = JSON.parse(this.redoStack.pop());
    this.state.map = normalizeMapData(next, next.source || 'local');
    return true;
  }

  setBiome(biomeId) {
    this.pushUndoSnapshot();
    this.state.map.biome = biomeId;
  }

  setSize(sizeKey) {
    const sz = MAP_SIZES[sizeKey];
    if (!sz) return;
    this.pushUndoSnapshot();
    this.state.map.size = sz.id;
    this.state.map.cols = sz.cols;
    this.state.map.rows = sz.rows;
    this.state.map = normalizeMapData(this.state.map, this.state.map.source || 'local');
  }

  setFloorHazard(floorHazard) {
    this.pushUndoSnapshot();
    this.state.map.gimmicks.floorHazard = floorHazard;
  }

  setFrostWind(enabled) {
    this.pushUndoSnapshot();
    this.state.map.gimmicks.frostWind = !!enabled;
  }

  toggleWaterwheel(enabled) {
    this.pushUndoSnapshot();
    this.state.map.gimmicks.waterwheel.enabled = !!enabled;
    if (enabled) this.state.tool = 'waterwheel';
  }

  togglePendulum(enabled) {
    this.pushUndoSnapshot();
    this.state.map.gimmicks.pendulum.enabled = !!enabled;
    if (enabled) this.state.tool = 'pendulum';
  }

  rotateSelection() {
    this.state.rot = (this.state.rot + 1) % 4;
  }

  flipSelection() {
    this.state.flipX = !this.state.flipX;
  }

  clearMap() {
    this.pushUndoSnapshot();
    this.state.map.terrain = [];
    this.state.map.parts = [];
  }

  handlePointerMove(screenX, screenY) {
    if (!this.active || this.testing) return;
    const { gx, gy } = this.renderer.screenToGrid(screenX, screenY);
    this.state.hoverGx = gx;
    this.state.hoverGy = gy;

    if (this.isPointerDown) {
      const paintKey = `${gx},${gy},${this.pointerButton}`;
      if (paintKey !== this.lastPaintedKey) {
        this.lastPaintedKey = paintKey;
        if (this.pointerButton === 2) {
          this.eraseAt(gx, gy, false);
        } else if (this.state.tool === 'terrain' || this.state.tool === 'terrain_ice' || this.state.tool === 'erase') {
          this.applyToolAt(gx, gy, false);
        }
      }
    }
  }

  handlePointerDown(screenX, screenY, button = 0) {
    if (!this.active || this.testing) return;
    const { gx, gy } = this.renderer.screenToGrid(screenX, screenY);
    this.state.hoverGx = gx;
    this.state.hoverGy = gy;
    if (gx < 0 || gx >= this.state.map.cols || gy < 0 || gy >= this.state.map.rows) return;

    this.isPointerDown = true;
    this.pointerButton = button;
    this.lastPaintedKey = `${gx},${gy},${button}`;
    this.pushUndoSnapshot();

    if (button === 2) {
      this.eraseAt(gx, gy, false);
    } else {
      this.applyToolAt(gx, gy, false);
    }
  }

  handlePointerUp() {
    this.isPointerDown = false;
    this.lastPaintedKey = '';
  }

  eraseAt(gx, gy, recordUndo = true) {
    const map = this.state.map;
    if (gx < 0 || gx >= map.cols || gy < 0 || gy >= map.rows) return;
    if (recordUndo) this.pushUndoSnapshot();

    map.terrain = map.terrain.filter((t) => !(t.gx === gx && t.gy === gy));
    map.parts = map.parts.filter((p) => {
      const cells = getPartOccupiedCells(p.type, p.gx, p.gy, p.rot, p.flipX);
      return !cells.some((c) => c.gx === gx && c.gy === gy);
    });
  }

  applyToolAt(gx, gy, recordUndo = true) {
    const map = this.state.map;
    if (gx < 0 || gx >= map.cols || gy < 0 || gy >= map.rows) return;
    if (recordUndo) this.pushUndoSnapshot();

    const tool = this.state.tool;
    if (tool === 'erase') {
      this.eraseAt(gx, gy, false);
      return;
    }

    if (tool === 'terrain' || tool === 'terrain_ice') {
      this.eraseAt(gx, gy, false);
      map.terrain.push({
        gx,
        gy,
        surface: tool === 'terrain_ice' ? 'ice' : 'normal'
      });
      return;
    }

    if (tool === 'start') {
      const cx = Math.max(1, Math.min(map.cols - 2, gx));
      const cy = Math.max(2, Math.min(map.rows - 2, gy));
      if (cx !== map.goal.gx || cy !== map.goal.gy) {
        map.start = { gx: cx, gy: cy };
      }
      return;
    }

    if (tool === 'goal') {
      const cx = Math.max(1, Math.min(map.cols - 2, gx));
      const cy = Math.max(2, Math.min(map.rows - 2, gy));
      if (cx !== map.start.gx || cy !== map.start.gy) {
        map.goal = { gx: cx, gy: cy };
      }
      return;
    }

    if (tool === 'waterwheel') {
      map.gimmicks.waterwheel.enabled = true;
      map.gimmicks.waterwheel.gx = Math.max(2, Math.min(map.cols - 3, gx));
      map.gimmicks.waterwheel.gy = Math.max(2, Math.min(map.rows - 3, gy));
      return;
    }

    if (tool === 'pendulum') {
      map.gimmicks.pendulum.enabled = true;
      map.gimmicks.pendulum.gx = Math.max(2, Math.min(map.cols - 3, gx));
      map.gimmicks.pendulum.gy = Math.max(1, Math.min(map.rows - 5, gy));
      return;
    }

    if (tool === 'part') {
      const def = PARTS_BY_ID[this.state.selectedPart];
      if (!def || def.editorHidden) return;
      const cells = getPartOccupiedCells(def, gx, gy, this.state.rot, this.state.flipX);
      if (cells.some((c) => c.gx < 0 || c.gx >= map.cols || c.gy < 0 || c.gy >= map.rows)) return;

      // Clear any overlapping terrain/part cells first so building in editor feels smooth
      for (const c of cells) {
        this.eraseAt(c.gx, c.gy, false);
      }

      map.parts.push({
        id: nextPieceId('ed'),
        type: def.id,
        gx,
        gy,
        rot: def.rotatable ? this.state.rot : 0,
        flipX: def.flippable ? this.state.flipX : false,
        indestructible: !!this.state.indestructible,
        ownerId: null
      });
    }
  }

  toggleTestRun() {
    if (!this.active) return;
    this.testing = !this.testing;
    if (this.testing) {
      this.onStartTestRun(cloneMapData(this.state.map));
    } else {
      this.onStopTestRun();
    }
  }

  exportJsonFile() {
    const json = serializeMapForGitHub(this.state.map);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = (this.state.map.name || 'garten-map').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'garten-map';
    a.href = url;
    a.download = `${slug}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

export function getEditorPaletteParts() {
  return PARTS.filter((p) => !p.editorHidden);
}
