function isTypingTarget(target) {
  if (!target || !target.tagName) {
    return false;
  }
  const tag = target.tagName.toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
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

    this._onKeyDown = this._handleKeyDown.bind(this);
    this._onKeyUp = this._handleKeyUp.bind(this);
    this._onBlur = this._handleBlur.bind(this);
    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onMouseLeave = this._handleMouseLeave.bind(this);
    this._onClick = this._handleClick.bind(this);
  }

  attach() {
    window.addEventListener("keydown", this._onKeyDown);
    window.addEventListener("keyup", this._onKeyUp);
    window.addEventListener("blur", this._onBlur);
    this.canvas.addEventListener("mousemove", this._onMouseMove);
    this.canvas.addEventListener("mouseleave", this._onMouseLeave);
    this.canvas.addEventListener("click", this._onClick);

    if (this.moveIntervalId === null) {
      this.moveIntervalId = window.setInterval(() => this._tickMove(), 100);
    }
  }

  detach() {
    window.removeEventListener("keydown", this._onKeyDown);
    window.removeEventListener("keyup", this._onKeyUp);
    window.removeEventListener("blur", this._onBlur);
    this.canvas.removeEventListener("mousemove", this._onMouseMove);
    this.canvas.removeEventListener("mouseleave", this._onMouseLeave);
    this.canvas.removeEventListener("click", this._onClick);

    if (this.moveIntervalId !== null) {
      window.clearInterval(this.moveIntervalId);
      this.moveIntervalId = null;
    }
    this.heldKeys.clear();
  }

  setGameActive(isActive) {
    this.active = Boolean(isActive);
    if (!this.active) {
      this.heldKeys.clear();
    }
  }

  updateContext(state, catalog, buildTool) {
    this.latestState = state;
    this.catalog = catalog;
    this.buildTool = buildTool;
  }

  _handleBlur() {
    this.heldKeys.clear();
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

    if (key === "Escape" && !e.repeat) {
      e.preventDefault();
      if (this.callbacks.onClearSelection) {
        this.callbacks.onClearSelection();
      }
      return;
    }

    if (!e.repeat && key >= "1" && key <= "9" && this.catalog && Array.isArray(this.catalog.raw.machines)) {
      const idx = Number(key) - 1;
      const machines = this.catalog.raw.machines;
      if (idx >= 0 && idx < machines.length && this.callbacks.onSelectBuildTool) {
        const chosen = machines[idx];
        const mTier = this.latestState ? (this.latestState.machineTier || 1) : 1;
        if (mTier >= chosen.requiredMachineTier) {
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

  _handleMouseMove(e) {
    if (!this.active) {
      return;
    }
    const tile = this.renderer.screenToTile(e.clientX, e.clientY);
    this.renderer.setHoverTile(tile.x, tile.y);
  }

  _handleMouseLeave() {
    this.renderer.setHoverTile(null, null);
  }

  _handleClick(e) {
    if (!this.active || !this.latestState) {
      return;
    }
    const tile = this.renderer.screenToTile(e.clientX, e.clientY);
    const tx = tile.x;
    const ty = tile.y;
    const mapW = this.latestState.mapWidth || 48;
    const mapH = this.latestState.mapHeight || 48;
    if (tx < 0 || tx >= mapW || ty < 0 || ty >= mapH) {
      return;
    }

    if (this.buildTool) {
      if (this.callbacks.onPlaceMachine) {
        this.callbacks.onPlaceMachine(this.buildTool, tx, ty);
      }
      return;
    }

    const machines = Array.isArray(this.latestState.machines) ? this.latestState.machines : [];
    const machine = machines.find((m) => m.x === tx && m.y === ty);
    if (machine) {
      if (this.callbacks.onSelectMachine) {
        this.callbacks.onSelectMachine({ x: tx, y: ty });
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
