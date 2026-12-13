/**
 * AI Wizard controller for Tricky Towers bots.
 */

import { CELL, rotateCells } from './tetrominoes.js';
import { ISLAND_W } from './physics.js';

const DIFFICULTY_CFG = {
  easy: {
    actionInterval: 0.28,
    noise: 28,
    softDropChance: 0.25,
    spellDelay: 1.8,
  },
  medium: {
    actionInterval: 0.14,
    noise: 9,
    softDropChance: 0.75,
    spellDelay: 1.0,
  },
  hard: {
    actionInterval: 0.06,
    noise: 1.5,
    softDropChance: 1.0,
    spellDelay: 0.45,
  },
};

function getSettledCellRects(settledBricks) {
  const rects = [];
  for (let i = 0; i < settledBricks.length; i++) {
    const b = settledBricks[i];
    const size = CELL * (b.cellScale || 1);
    const half = size / 2;
    const cos = Math.cos(b.angle || 0);
    const sin = Math.sin(b.angle || 0);
    for (let j = 0; j < b.cells.length; j++) {
      const lx = b.cells[j][0] * size;
      const ly = b.cells[j][1] * size;
      const cx = b.x + lx * cos - ly * sin;
      const cy = b.y + lx * sin + ly * cos;
      rects.push({
        cx,
        cy,
        minX: cx - half,
        maxX: cx + half,
        minY: cy - half,
        maxY: cy + half,
        modifier: b.modifier,
        scale: b.cellScale || 1,
      });
    }
  }
  return rects;
}

export class WizardAI {
  constructor(world, difficulty = 'medium') {
    this.world = world;
    this.difficulty = DIFFICULTY_CFG[difficulty] ? difficulty : 'medium';
    this.cfg = DIFFICULTY_CFG[this.difficulty];

    this._actionTimer = 0;
    this._spellTimer = this.cfg.spellDelay;
    this._planSig = null;
    this._targetX = 0;
    this._targetRot = 0;
    this._wantSoftDrop = false;
  }

  _choosePlan(snap) {
    const ab = snap.activeBrick;
    if (!ab) return;

    const settledRects = getSettledCellRects(snap.settledBricks);
    const stepX = CELL / 2;
    const halfIsland = ISLAND_W / 2;
    const size = CELL * (ab.cellScale || 1);
    const halfCell = size / 2;

    // Current tower center of mass
    let towerMass = 0;
    let towerMx = 0;
    for (let i = 0; i < settledRects.length; i++) {
      const r = settledRects[i];
      const m = (r.modifier === 'petrify' ? 4 : 1) * r.scale * r.scale;
      towerMass += m;
      towerMx += r.cx * m;
    }

    const shelf = snap.supportShelf;
    const minSurfaceLeft = shelf ? Math.min(-halfIsland, shelf.x - shelf.w / 2) : -halfIsland;
    const maxSurfaceRight = shelf ? Math.max(halfIsland, shelf.x + shelf.w / 2) : halfIsland;

    let bestScore = -Infinity;
    let bestX = 0;
    let bestRot = ab.rot;

    for (let rotOffset = 0; rotOffset < 4; rotOffset++) {
      const candRot = (ab.rot + rotOffset) % 4;
      const candCells = rotateCells(ab.cells, rotOffset);

      for (let candX = -halfIsland + stepX; candX <= halfIsland - stepX; candX += stepX) {
        // Determine landing Y for this (candRot, candX)
        let landY = Infinity;
        let supportedCells = 0;
        let outOfBoundsCells = 0;
        let minCellRelY = Infinity;
        let avgCellX = 0;

        // First compute exact resting Y so the lowest colliding cell rests on a surface
        for (let i = 0; i < candCells.length; i++) {
          const cx = candX + candCells[i][0] * size;
          const cyRel = candCells[i][1] * size;
          avgCellX += cx;
          if (cyRel - halfCell < minCellRelY) minCellRelY = cyRel - halfCell;

          const cMinX = cx - halfCell;
          const cMaxX = cx + halfCell;

          let surfaceY = Infinity;
          if (cMaxX > -halfIsland + 2 && cMinX < halfIsland - 2) {
            surfaceY = 0;
          } else if (
            shelf &&
            cMaxX > shelf.x - shelf.w / 2 + 2 &&
            cMinX < shelf.x + shelf.w / 2 - 2
          ) {
            surfaceY = shelf.y - shelf.h / 2;
          }

          for (let j = 0; j < settledRects.length; j++) {
            const sr = settledRects[j];
            const overlapX = Math.min(cMaxX, sr.maxX) - Math.max(cMinX, sr.minX);
            if (overlapX > 3 && sr.minY < surfaceY) {
              surfaceY = sr.minY;
            }
          }

          if (surfaceY === Infinity) {
            outOfBoundsCells++;
          } else {
            const candidateY = surfaceY - (cyRel + halfCell);
            if (candidateY < landY) {
              landY = candidateY;
            }
          }
        }

        if (landY === Infinity) continue;

        avgCellX /= candCells.length;

        // Check how many cells actually touch the support surface at landY
        let overhangCells = outOfBoundsCells;
        let maxTopY = Infinity;
        for (let i = 0; i < candCells.length; i++) {
          const cx = candX + candCells[i][0] * size;
          const cy = landY + candCells[i][1] * size;
          const cBottom = cy + halfCell;
          const cTop = cy - halfCell;
          if (cTop < maxTopY) maxTopY = cTop;

          if (cx < minSurfaceLeft || cx > maxSurfaceRight) {
            overhangCells++;
          }

          let hasSupport = Math.abs(cBottom - 0) <= 4 && cx >= -halfIsland && cx <= halfIsland;
          if (!hasSupport && shelf) {
            const shelfTop = shelf.y - shelf.h / 2;
            if (
              Math.abs(cBottom - shelfTop) <= 4 &&
              cx >= shelf.x - shelf.w / 2 &&
              cx <= shelf.x + shelf.w / 2
            ) {
              hasSupport = true;
            }
          }
          if (!hasSupport) {
            for (let j = 0; j < settledRects.length; j++) {
              const sr = settledRects[j];
              const overlapX =
                Math.min(cx + halfCell, sr.maxX) - Math.max(cx - halfCell, sr.minX);
              if (overlapX > 4 && Math.abs(cBottom - sr.minY) <= 4) {
                hasSupport = true;
                break;
              }
            }
          }
          if (hasSupport) supportedCells++;
        }

        const brickMass = candCells.length * (ab.cellScale || 1) * (ab.cellScale || 1);
        const newComX = (towerMx + avgCellX * brickMass) / (towerMass + brickMass);

        let score = 0;
        score += supportedCells * 24;
        score -= overhangCells * 80;
        score -= Math.abs(newComX) * 0.85;
        score -= Math.abs(candX) * 0.12;

        if (snap.mode === 'puzzle') {
          const laserY = -snap.laserHeightCells * CELL;
          if (maxTopY < laserY + CELL * 0.4) {
            score -= 220;
          } else {
            // Prefer packing lower/flatter in puzzle mode
            score += landY * 0.35;
          }
        } else {
          // Race / survival: prefer sturdy level stacking with gentle upward progress
          score += -landY * 0.12;
        }

        // Slight deterministic-safe jitter per difficulty
        score += (Math.random() - 0.5) * this.cfg.noise;

        if (score > bestScore) {
          bestScore = score;
          bestX = candX;
          bestRot = candRot;
        }
      }
    }

    this._targetX = bestX;
    this._targetRot = bestRot;
    this._wantSoftDrop = Math.random() < this.cfg.softDropChance;
  }

  update(dt) {
    if (!this.world || !this.world.alive || this.world.finished) {
      if (this.world) this.world.setSoftDrop(false);
      return null;
    }

    const snap = this.world.getRenderSnapshot();
    const ab = snap.activeBrick;
    if (!ab) {
      this.world.setSoftDrop(false);
      return null;
    }

    const sig = `${snap.bricksPlaced}:${ab.key}:${ab.cellScale}`;
    if (sig !== this._planSig) {
      this._planSig = sig;
      this._choosePlan(snap);
      this.world.setSoftDrop(false);
    }

    // Spell usage logic
    let darkSpellCast = null;
    this._spellTimer -= dt;
    if (this._spellTimer <= 0) {
      this._spellTimer = this.cfg.spellDelay;

      if (snap.queuedLightSpell) {
        if (
          snap.queuedLightSpell === 'ivy' ||
          snap.queuedLightSpell === 'petrify' ||
          (snap.queuedLightSpell === 'support' && snap.heightCells >= 3)
        ) {
          this.world.castLightSpell();
        }
      }

      if (snap.queuedDarkSpell) {
        darkSpellCast = this.world.castDarkSpell();
      }
    }

    // Movement & rotation stepping
    this._actionTimer -= dt;
    if (this._actionTimer <= 0) {
      this._actionTimer = this.cfg.actionInterval;

      if (ab.rot !== this._targetRot) {
        this.world.rotateActive();
      } else {
        const diffX = this._targetX - ab.x;
        if (Math.abs(diffX) >= CELL * 0.35) {
          this.world.moveActive(Math.sign(diffX));
        } else if (this._wantSoftDrop) {
          this.world.setSoftDrop(true);
        }
      }
    }

    return darkSpellCast ? { darkSpell: darkSpellCast } : null;
  }
}
