export class BuildHistory {
  constructor(maxSize = 100) {
    this.maxSize = maxSize;
    this.undoStack = [];
    this.redoStack = [];
  }

  push(cmd) {
    if (!cmd || !cmd.type) return;
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.maxSize) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  clear() {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  undo(engine) {
    if (!this.canUndo() || !engine) return false;
    const cmd = this.undoStack.pop();
    const ok = this._applyInverse(engine, cmd);
    if (ok) {
      this.redoStack.push(cmd);
    }
    return ok;
  }

  redo(engine) {
    if (!this.canRedo() || !engine) return false;
    const cmd = this.redoStack.pop();
    const ok = this._applyForward(engine, cmd);
    if (ok) {
      this.undoStack.push(cmd);
    }
    return ok;
  }

  _applyInverse(engine, cmd) {
    switch (cmd.type) {
      case 'place':
        return engine._rawRemove(cmd.brick.id);
      case 'remove':
        return engine._rawInsert(cmd.brick);
      case 'move':
        return engine._rawUpdate(cmd.id, cmd.from);
      case 'rotate':
        return engine._rawUpdate(cmd.id, { rot: cmd.fromRot });
      default:
        return false;
    }
  }

  _applyForward(engine, cmd) {
    switch (cmd.type) {
      case 'place':
        return engine._rawInsert(cmd.brick);
      case 'remove':
        return engine._rawRemove(cmd.brick.id);
      case 'move':
        return engine._rawUpdate(cmd.id, cmd.to);
      case 'rotate':
        return engine._rawUpdate(cmd.id, { rot: cmd.toRot });
      default:
        return false;
    }
  }
}
