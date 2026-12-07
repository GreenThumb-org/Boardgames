import { isMachineUnlockedForState, getVisibleBuildMachines } from "./renderer.js";

function isTypingTarget(target) {
  if (!target || !target.tagName) {
    return false;
  }
  const tag = target.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function isBeltTool(toolId) {
  return toolId === "conveyor" || (typeof toolId === "string" && toolId.indexOf("conveyor_") === 0);
}

function isMachineUnlocked(state, machineDef) {
  return isMachineUnlockedForState(state, machineDef);
}

export class InputController {
  constructor(canvas, renderer, callbacks = {}) {
    this.canvas = canvas;
    this.renderer = renderer;
    this.callbacks = callbacks;
    this.heldKeys = new Set();
    this.active = false;
    this.lastMoveSentMs = 0;
    this.moveIntervalId = null;
    this.latestState = null;
    this.catalog = null;
    this.buildTool = null;

    this.isDraggingBelt = false;
    this.lastDraggedTileKey = null;
    this.lastDraggedTile = null;
    this.suppressNextClick = false;

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = this._handleBlur.bind(this);
    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onMouseDown = this._handleMouseDown.bind(this);
    this._onMouseUp = this._handleMouseUp.bind(this);
    this._onMouseLeave = this._handleMouseLeave.bind(this);
    this._onWheel = this._handleWheel.bind(this);
    this._onClick = this._handleClick.bind(this);
  }

  attach() {
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);
    window.addEventListener("mouseup", this._onMouseUp);
    this.canvas.addEventListener("mousemove", this._onMouseMove);
    this.canvas.addEventListener("mousedown", this._onMouseDown);
    this.canvas.addEventListener("mouseleave", this._onMouseLeave);
    this.canvas.addEventListener("wheel", this._onWheel, { passive: false });
    this.canvas.addEventListener("click", this._onClick);

    if (this.moveIntervalId === null) {
      this.moveIntervalId = window.setInterval(() => this._tickMove(), 100);
    }
  }

  detach() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
    window.removeEventListener("mouseup", this._onMouseUp);
    this.canvas.removeEventListener("mousemove", this._onMouseMove);
    this.canvas.removeEventListener("mousedown", this._onMouseDown);
    this.canvas.removeEventListener("mouseleave", this._onMouseLeave);
    this.canvas.removeEventListener("wheel", this._onWheel);
    this.canvas.removeEventListener("click", this._onClick);

    if (this.moveIntervalId !== null) {
      window.clearInterval(this.moveIntervalId);
      this.moveIntervalId = null;
    }
    this.heldKeys.clear();
    this.isDraggingBelt = false;
    this.lastDraggedTileKey = null;
  }

  setGameActive(isActive) {
    this.active = Boolean(isActive);
    if (!this.active) {
      this.heldKeys.clear();
      this.isDraggingBelt = false;
      this.lastDraggedTileKey = null;
    }
  }

  updateContext(state, catalog, buildTool) {
    this.latestState = state;
    this.catalog = catalog;
    this.buildTool = buildTool;
  }

  _handleBlur() {
    this.heldKeys.clear();
    this.isDraggingBelt = false;
    this.lastDraggedTileKey = null;
  }

  _handleKeyDown(e) {
    if (!this.active || isTypingTarget(e.target)) {
      return;
    }

    const key = e.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;

    if (
      lower === "w" ||
      lower === "a" ||
      lower === "s" ||
      lower === "d" ||
      key === "ArrowUp" ||
      key === "ArrowDown" ||
      key === "ArrowLeft" ||
      key === "ArrowRight"
    ) {
      e.preventDefault();
      const wasEmpty = this.heldKeys.size === 0;
      this.heldKeys.add(lower);
      if (wasEmpty) {
        this._tickMove();
      }
      return;
    }

    if (lower === "r" && !e.repeat) {
      e.preventDefault();
      if (this.callbacks.onRotateDir) {
        this.callbacks.onRotateDir();
      }
      return;
    }

    if (lower === "c" && !e.repeat) {
      e.preventDefault();
      if (typeof this.renderer.recenterCamera === "function") {
        this.renderer.recenterCamera();
      }
      if (this.callbacks.onCenterCamera) {
        this.callbacks.onCenterCamera();
      }
      return;
    }

    if (lower === "h" && !e.repeat) {
      e.preventDefault();
      if (this.callbacks.onToggleGuide) {
        this.callbacks.onToggleGuide();
      }
      return;
    }

    if (key === "Escape" && !e.repeat) {
      e.preventDefault();
      if (this.callbacks.onClearSelection) {
        this.callbacks.onClearSelection();
      }
      return;
    }

    if (!e.repeat && key >= "1" && key <= "5" && this.catalog && Array.isArray(this.catalog.raw.machines)) {
      const idx = Number(key) - 1;
      const favIds = typeof this.callbacks.getFavoriteMachines === "function"
        ? this.callbacks.getFavoriteMachines()
        : null;
      let chosen = null;
      if (Array.isArray(favIds) && idx < favIds.length) {
        chosen = this.catalog.machinesById[favIds[idx]] || null;
      } else {
        const machines = getVisibleBuildMachines(this.latestState, this.catalog);
        chosen = idx < machines.length ? machines[idx] : null;
      }
      if (chosen && this.callbacks.onSelectBuildTool) {
        if (chosen.id === "hub" && this.latestState && this.latestState.hubPlaced) {
          return;
        }
        if (isMachineUnlocked(this.latestState, chosen)) {
          this.callbacks.onSelectBuildTool(this.buildTool === chosen.id ? null : chosen.id);
        }
      }
    }
  }

  _handleKeyUp(e) {
    const key = e.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    this.heldKeys.delete(lower);
  }

  _tickMove() {
    if (!this.active || this.heldKeys.size === 0) {
      return;
    }
    const now = performance.now();
    if (now - this.lastMoveSentMs < 90) {
      return;
    }

    let dx = 0;
    let dy = 0;
    if (this.heldKeys.has("w") || this.heldKeys.has("ArrowUp")) {
      dy -= 1;
    }
    if (this.heldKeys.has("s") || this.heldKeys.has("ArrowDown")) {
      dy += 1;
    }
    if (this.heldKeys.has("a") || this.heldKeys.has("ArrowLeft")) {
      dx -= 1;
    }
    if (this.heldKeys.has("d") || this.heldKeys.has("ArrowRight")) {
      dx += 1;
    }

    if (dx === 0 && dy === 0) {
      return;
    }

    const mag = Math.hypot(dx, dy);
    const step = 0.85;
    this.lastMoveSentMs = now;
    if (this.callbacks.onMove) {
      this.callbacks.onMove((dx / mag) * step, (dy / mag) * step);
    }
  }

  _handleWheel(e) {
    if (!this.active) {
      return;
    }
    e.preventDefault();
    if (typeof this.renderer.zoomBy === "function") {
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.renderer.zoomBy(factor, e.clientX, e.clientY);
    }
  }

  _handleMouseDown(e) {
    if (!this.active || !this.latestState || e.button !== 0) {
      return;
    }
    if (typeof this.renderer.handleMinimapClick === "function" && this.renderer.handleMinimapClick(e.clientX, e.clientY, this.latestState)) {
      this.suppressNextClick = true;
      return;
    }

    if (this.buildTool && isBeltTool(this.buildTool)) {
      const tile = this.renderer.screenToTile(e.clientX, e.clientY);
      const mapW = this.latestState.mapWidth || 200;
      const mapH = this.latestState.mapHeight || 200;
      if (tile.x >= 0 && tile.x < mapW && tile.y >= 0 && tile.y < mapH) {
        this.isDraggingBelt = true;
        this.lastDraggedTileKey = tile.x + "," + tile.y;
        this.lastDraggedTile = { x: tile.x, y: tile.y };
        this.suppressNextClick = true;
        if (this.callbacks.onPlaceMachine) {
          this.callbacks.onPlaceMachine(this.buildTool, tile.x, tile.y);
        }
      }
    }
  }

  _handleMouseUp() {
    this.isDraggingBelt = false;
    this.lastDraggedTileKey = null;
    this.lastDraggedTile = null;
  }

  _handleMouseMove(e) {
    if (!this.active) {
      return;
    }
    const tile = this.renderer.screenToTile(e.clientX, e.clientY);
    this.renderer.setHoverTile(tile.x, tile.y);

    if (this.isDraggingBelt) {
      if ((e.buttons & 1) === 0 || !this.buildTool || !isBeltTool(this.buildTool) || !this.latestState) {
        this.isDraggingBelt = false;
        this.lastDraggedTileKey = null;
        this.lastDraggedTile = null;
        return;
      }
      const mapW = this.latestState.mapWidth || 200;
      const mapH = this.latestState.mapHeight || 200;
      if (tile.x >= 0 && tile.x < mapW && tile.y >= 0 && tile.y < mapH) {
        const key = tile.x + "," + tile.y;
        if (key !== this.lastDraggedTileKey) {
          const prev = this.lastDraggedTile;
          let stepDir = null;
          if (prev) {
            const dx = tile.x - prev.x;
            const dy = tile.y - prev.y;
            if (Math.abs(dx) + Math.abs(dy) === 1) {
              if (dx === 1) stepDir = 1;
              else if (dx === -1) stepDir = 3;
              else if (dy === 1) stepDir = 2;
              else if (dy === -1) stepDir = 0;
            }
          }
          this.lastDraggedTileKey = key;
          this.lastDraggedTile = { x: tile.x, y: tile.y };
          if (stepDir !== null) {
            if (typeof this.callbacks.onSetBuildDir === "function") {
              this.callbacks.onSetBuildDir(stepDir);
            }
            if (this.callbacks.onPlaceMachine && prev) {
              this.callbacks.onPlaceMachine(this.buildTool, prev.x, prev.y, stepDir);
            }
          }
          if (this.callbacks.onPlaceMachine) {
            this.callbacks.onPlaceMachine(this.buildTool, tile.x, tile.y, stepDir);
          }
        }
      }
    }
  }

  _handleMouseLeave() {
    this.renderer.setHoverTile(null, null);
  }

  _handleClick(e) {
    if (this.suppressNextClick) {
      this.suppressNextClick = false;
      return;
    }
    if (!this.active || !this.latestState) {
      return;
    }
    if (typeof this.renderer.isPointInMinimap === "function" && this.renderer.isPointInMinimap(e.clientX, e.clientY)) {
      return;
    }

    const tile = this.renderer.screenToTile(e.clientX, e.clientY);
    const tx = tile.x;
    const ty = tile.y;
    const mapW = this.latestState.mapWidth || 200;
    const mapH = this.latestState.mapHeight || 200;
    if (tx < 0 || tx >= mapW || ty < 0 || ty >= mapH) {
      return;
    }

    if (this.buildTool) {
      if (this.buildTool === "tnt_charge") {
        if (this.callbacks.onPlaceTnt) {
          this.callbacks.onPlaceTnt(tx, ty);
        }
        return;
      }
      if (this.callbacks.onPlaceMachine) {
        this.callbacks.onPlaceMachine(this.buildTool, tx, ty);
      }
      return;
    }

    const machines = Array.isArray(this.latestState.machines) ? this.latestState.machines : [];
    const machine = machines.find((m) => {
      const mw = m.w || 1;
      const mh = m.h || 1;
      return tx >= m.x && tx < m.x + mw && ty >= m.y && ty < m.y + mh;
    });
    if (machine) {
      if (this.callbacks.onSelectMachine) {
        this.callbacks.onSelectMachine({ x: machine.x, y: machine.y });
      }
      return;
    }

    const mines = Array.isArray(this.latestState.mines) ? this.latestState.mines : [];
    const mine = mines.find((m) => m.x === tx && m.y === ty);
    if (mine) {
      if (this.callbacks.onMine) {
        this.callbacks.onMine(tx, ty);
      }
      return;
    }

    if (this.callbacks.onSelectMachine) {
      this.callbacks.onSelectMachine(null);
    }
  }
}
