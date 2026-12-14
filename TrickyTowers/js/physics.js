/**
 * Physics simulation and game-rule state for a single wizard tower (TowerWorld).
 * Uses Matter.js when available, and provides a deterministic kinematic/balance
 * fallback when running headless in Node.js without Matter.js.
 */

import { CELL, createBagQueue, createSeededRng, rotateCells } from './tetrominoes.js';
import { pickRandomSpell, shouldAwardSpell, SPELL_COOLDOWN_SEC, SPELL_INTERVAL_BRICKS } from './spells.js';

export const ISLAND_W = 6 * CELL; // 216
export const ISLAND_H = 40;
export const FALL_Y = 220;
export const FREE_MOVE_SPEED = 240; // Smooth continuous horizontal movement (px/s, zero grid locking!)

export const MODE_DEFAULTS = {
  race: { finishHeightCells: 18 },
  survival: { hearts: 3, targetBricks: 35 },
  puzzle: { laserHeightCells: 11 },
};

const NORMAL_DROP_SPEED = 115;
const SOFT_DROP_SPEED = 390;
const MAX_SUBSTEP = 1 / 60;
const FINISH_HOLD_REQUIRED = 3.0;
const LASER_VIOLATION_LIMIT = 1.5;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function round1(n) {
  return Math.round(n * 10) / 10;
}

function round2(n) {
  return Math.round(n * 100) / 100;
}

function getActiveCellBoxes(cells, x, y, cellScale) {
  const size = CELL * cellScale;
  const half = size / 2;
  const boxes = new Array(cells.length);
  for (let i = 0; i < cells.length; i++) {
    const cx = x + cells[i][0] * size;
    const cy = y + cells[i][1] * size;
    boxes[i] = {
      cx,
      cy,
      half,
      minX: cx - half,
      maxX: cx + half,
      minY: cy - half,
      maxY: cy + half,
    };
  }
  return boxes;
}

function aabbOverlaps(a, b, eps = 0) {
  return (
    a.maxX > b.minX + eps &&
    a.minX < b.maxX - eps &&
    a.maxY > b.minY + eps &&
    a.minY < b.maxY - eps
  );
}

/**
 * 2D Separating Axis Theorem overlap test between an AABB and a convex polygon.
 */
function aabbOverlapsPolygon(box, vertices, eps = 0.25) {
  let pMinX = Infinity;
  let pMaxX = -Infinity;
  let pMinY = Infinity;
  let pMaxY = -Infinity;
  for (let i = 0; i < vertices.length; i++) {
    const vx = vertices[i].x;
    const vy = vertices[i].y;
    if (vx < pMinX) pMinX = vx;
    if (vx > pMaxX) pMaxX = vx;
    if (vy < pMinY) pMinY = vy;
    if (vy > pMaxY) pMaxY = vy;
  }
  if (
    box.maxX <= pMinX + eps ||
    box.minX >= pMaxX - eps ||
    box.maxY <= pMinY + eps ||
    box.minY >= pMaxY - eps
  ) {
    return false;
  }

  const boxVerts = [
    { x: box.minX + eps, y: box.minY + eps },
    { x: box.maxX - eps, y: box.minY + eps },
    { x: box.maxX - eps, y: box.maxY - eps },
    { x: box.minX + eps, y: box.maxY - eps },
  ];

  const len = vertices.length;
  for (let i = 0; i < len; i++) {
    const v1 = vertices[i];
    const v2 = vertices[(i + 1) % len];
    const nx = -(v2.y - v1.y);
    const ny = v2.x - v1.x;
    if (nx === 0 && ny === 0) continue;

    let minA = Infinity;
    let maxA = -Infinity;
    for (let j = 0; j < 4; j++) {
      const proj = boxVerts[j].x * nx + boxVerts[j].y * ny;
      if (proj < minA) minA = proj;
      if (proj > maxA) maxA = proj;
    }

    let minB = Infinity;
    let maxB = -Infinity;
    for (let j = 0; j < len; j++) {
      const proj = vertices[j].x * nx + vertices[j].y * ny;
      if (proj < minB) minB = proj;
      if (proj > maxB) maxB = proj;
    }

    if (maxA <= minB || minA >= maxB) {
      return false;
    }
  }
  return true;
}

function getFallbackBrickCellBoxes(brick) {
  const size = CELL * brick.cellScale;
  const half = size / 2;
  const cos = Math.cos(brick.angle);
  const sin = Math.sin(brick.angle);
  const boxes = new Array(brick.cells.length);
  for (let i = 0; i < brick.cells.length; i++) {
    const lx = brick.cells[i][0] * size;
    const ly = brick.cells[i][1] * size;
    const cx = brick.x + lx * cos - ly * sin;
    const cy = brick.y + lx * sin + ly * cos;
    boxes[i] = {
      cx,
      cy,
      half,
      minX: cx - half,
      maxX: cx + half,
      minY: cy - half,
      maxY: cy + half,
    };
  }
  return boxes;
}

export class TowerWorld {
  constructor({
    id = 'p1',
    name = 'Zauberer',
    wizardColor = '#38bdf8',
    mode = 'race',
    seed = 1,
    magicEnabled = true,
    finishHeightCells = MODE_DEFAULTS.race.finishHeightCells,
    laserHeightCells = MODE_DEFAULTS.puzzle.laserHeightCells,
    survivalTarget = MODE_DEFAULTS.survival.targetBricks,
    MatterLib = null,
  } = {}) {
    this.id = id;
    this.name = name;
    this.wizardColor = wizardColor;
    this.mode = mode;
    this.seed = seed;
    this.magicEnabled = Boolean(magicEnabled);
    this.finishHeightCells = finishHeightCells;
    this.laserHeightCells = laserHeightCells;
    this.survivalTarget = survivalTarget;

    this.Matter = MatterLib || (typeof window !== 'undefined' ? window.Matter : null) || null;
    this._rng = createSeededRng(seed);
    this._bag = createBagQueue(seed);
    this._nextBrickId = 1;

    this.maxHearts = MODE_DEFAULTS.survival.hearts;
    this.hearts = this.maxHearts;
    this.bricksPlaced = 0;
    this.heightCells = 0;
    this.finishHoldTimer = 0;
    this.laserViolationTimer = 0;
    this.puzzleScore = 0;

    this.alive = true;
    this.finished = false;
    this.winner = false;

    this.queuedLightSpell = null;
    this.queuedDarkSpell = null;
    this.nextModifier = null;

    this.mistTimer = 0;
    this.windTimer = 0;
    this.windDir = 1;
    this.wizardAnimTimer = 0;
    this.lightCooldown = 0;
    this.darkCooldown = 0;

    this.moveDir = 0; // Continuous free horizontal input (-1, 0, +1)
    this.softDrop = false;
    this.supportShelf = null;
    this._supportBody = null;

    this.settledBricks = [];
    this.ivyLinks = [];
    this.activeBrick = null;
    this._pendingEvents = [];

    if (this.Matter) {
      const { Engine, World, Bodies } = this.Matter;
      this.engine = Engine.create({
        positionIterations: 10,
        velocityIterations: 8,
        constraintIterations: 4,
        gravity: { x: 0, y: 1.0 },
      });
      this.islandBody = Bodies.rectangle(0, ISLAND_H / 2, ISLAND_W, ISLAND_H, {
        isStatic: true,
        friction: 0.9,
        frictionStatic: 1.4,
        restitution: 0.0,
        slop: 0.05,
        label: 'island',
      });
      World.add(this.engine.world, this.islandBody);
    } else {
      this.engine = null;
      this.islandBody = null;
    }

    this._spawnNextBrick();
  }

  _getHighestTopY() {
    let minY = 0;
    if (this.Matter) {
      for (let i = 0; i < this.settledBricks.length; i++) {
        const b = this.settledBricks[i].body;
        if (b.position.y > FALL_Y * 0.8) continue;
        if (b.bounds.min.y < minY) minY = b.bounds.min.y;
      }
    } else {
      for (let i = 0; i < this.settledBricks.length; i++) {
        const b = this.settledBricks[i];
        if (b.falling) continue;
        const boxes = getFallbackBrickCellBoxes(b);
        for (let j = 0; j < boxes.length; j++) {
          if (boxes[j].minY < minY) minY = boxes[j].minY;
        }
      }
    }
    return minY;
  }

  _spawnNextBrick() {
    if (!this.alive || this.finished) {
      this.activeBrick = null;
      return;
    }
    const piece = this._bag.next();
    const mod = this.nextModifier;
    this.nextModifier = null;

    const cellScale = mod === 'giant' ? 1.65 : 1;
    const highestTopY = this._getHighestTopY();
    const spawnY = Math.min(-340, highestTopY - 260);

    this.activeBrick = {
      key: piece.key,
      cells: piece.cells.map(([c, r]) => [c, r]),
      x: 0,
      y: spawnY,
      rot: 0,
      color: piece.color,
      light: piece.light,
      dark: piece.dark,
      cellScale,
      modifier: mod,
    };
  }

  _collidesAt(cells, x, y, cellScale, eps = 0) {
    const boxes = getActiveCellBoxes(cells, x, y, cellScale);
    const islandBox = {
      minX: -ISLAND_W / 2,
      maxX: ISLAND_W / 2,
      minY: 0,
      maxY: ISLAND_H,
    };

    for (let i = 0; i < boxes.length; i++) {
      if (aabbOverlaps(boxes[i], islandBox, eps)) return true;
    }

    if (this.supportShelf) {
      const s = this.supportShelf;
      const shelfBox = {
        minX: s.x - s.w / 2,
        maxX: s.x + s.w / 2,
        minY: s.y - s.h / 2,
        maxY: s.y + s.h / 2,
      };
      for (let i = 0; i < boxes.length; i++) {
        if (aabbOverlaps(boxes[i], shelfBox, eps)) return true;
      }
    }

    if (this.Matter) {
      let overallMinX = Infinity;
      let overallMaxX = -Infinity;
      let overallMinY = Infinity;
      let overallMaxY = -Infinity;
      for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].minX < overallMinX) overallMinX = boxes[i].minX;
        if (boxes[i].maxX > overallMaxX) overallMaxX = boxes[i].maxX;
        if (boxes[i].minY < overallMinY) overallMinY = boxes[i].minY;
        if (boxes[i].maxY > overallMaxY) overallMaxY = boxes[i].maxY;
      }
      const queryBounds = {
        min: { x: overallMinX, y: overallMinY },
        max: { x: overallMaxX, y: overallMaxY },
      };
      const bodies = this.settledBricks.map((r) => r.body);
      const candidates = this.Matter.Query.region(bodies, queryBounds);

      for (let i = 0; i < candidates.length; i++) {
        const body = candidates[i];
        const parts = body.parts.length > 1 ? body.parts.slice(1) : [body];
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p];
          for (let b = 0; b < boxes.length; b++) {
            if (aabbOverlapsPolygon(boxes[b], part.vertices, eps)) {
              return true;
            }
          }
        }
      }
    } else {
      for (let i = 0; i < this.settledBricks.length; i++) {
        const sb = this.settledBricks[i];
        if (sb.falling) continue;
        const sbBoxes = getFallbackBrickCellBoxes(sb);
        for (let a = 0; a < boxes.length; a++) {
          for (let b = 0; b < sbBoxes.length; b++) {
            if (aabbOverlaps(boxes[a], sbBoxes[b], eps)) {
              return true;
            }
          }
        }
      }
    }

    return false;
  }

  /**
   * Bottom-only landing check: returns true ONLY when moving downward from prevY to nextY
   * brings the bottom of the active brick into contact with a supporting surface from ABOVE
   * (works for flat AND tilted bricks, with zero vertical sink-in and side-grazing immunity).
   */
  _collidesBottomAt(cells, x, prevY, nextY, cellScale) {
    const prevBoxes = getActiveCellBoxes(cells, x, prevY, cellScale);
    const nextBoxes = getActiveCellBoxes(cells, x, nextY, cellScale);
    const horizEps = 2.0; // Shrink horizontally only so brushing a side wall does NOT trigger landing

    const shrinkHoriz = (box) => ({
      minX: box.minX + horizEps,
      maxX: box.maxX - horizEps,
      minY: box.minY,
      maxY: box.maxY,
    });

    const hitsTopOfBox = (obs) => {
      for (let i = 0; i < nextBoxes.length; i++) {
        const pb = prevBoxes[i];
        const nb = nextBoxes[i];
        if (nb.maxX > obs.minX + horizEps && nb.minX < obs.maxX - horizEps) {
          if (pb.maxY <= obs.minY + 1.0 && nb.maxY >= obs.minY) {
            return true;
          }
        }
      }
      return false;
    };

    const islandBox = {
      minX: -ISLAND_W / 2,
      maxX: ISLAND_W / 2,
      minY: 0,
      maxY: ISLAND_H,
    };
    if (hitsTopOfBox(islandBox)) return true;

    if (this.supportShelf) {
      const s = this.supportShelf;
      if (hitsTopOfBox({
        minX: s.x - s.w / 2,
        maxX: s.x + s.w / 2,
        minY: s.y - s.h / 2,
        maxY: s.y + s.h / 2,
      })) return true;
    }

    if (this.Matter) {
      for (let i = 0; i < this.settledBricks.length; i++) {
        const body = this.settledBricks[i].body;
        if (body.position.y > FALL_Y * 0.85) continue;
        const parts = body.parts.length > 1 ? body.parts.slice(1) : [body];
        for (let p = 0; p < parts.length; p++) {
          const part = parts[p];
          for (let b = 0; b < nextBoxes.length; b++) {
            const pbH = shrinkHoriz(prevBoxes[b]);
            const nbH = shrinkHoriz(nextBoxes[b]);
            // Contact from above: horizontally-inset box was clear at prevY, and touches at nextY
            // with zero vertical inset (eps = 0) so the brick NEVER sinks into the brick below!
            if (
              aabbOverlapsPolygon(nbH, part.vertices, 0) &&
              !aabbOverlapsPolygon(pbH, part.vertices, 0)
            ) {
              return true;
            }
          }
        }
      }
    } else {
      for (let i = 0; i < this.settledBricks.length; i++) {
        const sb = this.settledBricks[i];
        if (sb.falling) continue;
        const sbBoxes = getFallbackBrickCellBoxes(sb);
        for (let b = 0; b < sbBoxes.length; b++) {
          if (hitsTopOfBox(sbBoxes[b])) return true;
        }
      }
    }

    return false;
  }

  setMoveDir(dir) {
    this.moveDir = dir < 0 ? -1 : dir > 0 ? 1 : 0;
  }

  moveActiveBy(dxPx) {
    if (!this.activeBrick || !this.alive || this.finished || !dxPx) return false;
    const limit = ISLAND_W * 0.98;
    const newX = clamp(this.activeBrick.x + dxPx, -limit, limit);
    if (newX === this.activeBrick.x) return false;

    if (
      !this._collidesAt(
        this.activeBrick.cells,
        newX,
        this.activeBrick.y,
        this.activeBrick.cellScale,
        0.5
      )
    ) {
      this.activeBrick.x = newX;
      return true;
    }
    return false;
  }

  moveActive(dx) {
    return this.moveActiveBy(dx * (CELL / 2));
  }

  rotateActive() {
    if (!this.activeBrick || !this.alive || this.finished) return false;
    const rotated = rotateCells(this.activeBrick.cells, 1);
    const kicks = [0, -CELL / 2, CELL / 2, -CELL, CELL];
    const limit = ISLAND_W * 0.95;

    for (let i = 0; i < kicks.length; i++) {
      const candX = clamp(this.activeBrick.x + kicks[i], -limit, limit);
      if (
        !this._collidesAt(
          rotated,
          candX,
          this.activeBrick.y,
          this.activeBrick.cellScale,
          1.0
        )
      ) {
        this.activeBrick.cells = rotated;
        this.activeBrick.x = candX;
        this.activeBrick.rot = (this.activeBrick.rot + 1) % 4;
        return true;
      }
    }
    return false;
  }

  setSoftDrop(on) {
    this.softDrop = Boolean(on);
  }

  castLightSpell() {
    if (!this.queuedLightSpell || !this.alive || this.finished || this.lightCooldown > 0) return null;
    const spellId = this.queuedLightSpell;
    this.queuedLightSpell = null;
    this.lightCooldown = SPELL_COOLDOWN_SEC;
    this.wizardAnimTimer = 0.7;

    if (spellId === 'support') {
      const side = this.bricksPlaced % 2 === 0 ? 1 : -1;
      const shelf = {
        x: side * (ISLAND_W / 2 + CELL * 1.25),
        y: 10,
        w: CELL * 2.5,
        h: 20,
        ttl: 14,
        maxTtl: 14,
      };
      this.supportShelf = shelf;

      if (this.Matter) {
        if (this._supportBody) {
          this.Matter.World.remove(this.engine.world, this._supportBody);
        }
        this._supportBody = this.Matter.Bodies.rectangle(
          shelf.x,
          shelf.y,
          shelf.w,
          shelf.h,
          {
            isStatic: true,
            friction: 0.9,
            frictionStatic: 1.4,
            restitution: 0.0,
            slop: 0.05,
            label: 'support_shelf',
          }
        );
        this.Matter.World.add(this.engine.world, this._supportBody);
      }
    } else if (spellId === 'ivy' || spellId === 'petrify') {
      if (this.activeBrick) {
        this.activeBrick.modifier = spellId;
      } else {
        this.nextModifier = spellId;
      }
    }

    this._pendingEvents.push({ type: 'light_cast', spell: spellId });
    return spellId;
  }

  castDarkSpell() {
    if (!this.queuedDarkSpell || !this.alive || this.finished || this.darkCooldown > 0) return null;
    const spellId = this.queuedDarkSpell;
    this.queuedDarkSpell = null;
    this.darkCooldown = SPELL_COOLDOWN_SEC;
    this.wizardAnimTimer = 0.7;
    this._pendingEvents.push({ type: 'dark_cast', spell: spellId });
    return spellId;
  }

  applyDarkSpell(spellId) {
    if (!this.alive || this.finished) return;
    if (spellId === 'giant' || spellId === 'ice') {
      this.nextModifier = spellId;
    } else if (spellId === 'mist') {
      this.mistTimer = 4.2;
    } else if (spellId === 'wind') {
      // Nerfed wind gust: gentle, fair push rather than blowing over the whole tower
      this.windTimer = 2.0;
      this.windDir = this._rng() < 0.5 ? -1 : 1;
    }
  }

  _bindIvyMatter(newRec) {
    const { Constraint, World } = this.Matter;
    const newBody = newRec.body;
    const newParts = newBody.parts.length > 1 ? newBody.parts.slice(1) : [newBody];
    const maxRange = CELL * 1.7;

    const candidates = [];
    for (let i = 0; i < this.settledBricks.length; i++) {
      const otherRec = this.settledBricks[i];
      if (otherRec.id === newRec.id) continue;
      const otherBody = otherRec.body;
      const otherParts =
        otherBody.parts.length > 1 ? otherBody.parts.slice(1) : [otherBody];

      let bestDist = Infinity;
      let bestA = null;
      let bestB = null;
      for (let a = 0; a < newParts.length; a++) {
        for (let b = 0; b < otherParts.length; b++) {
          const dx = otherParts[b].position.x - newParts[a].position.x;
          const dy = otherParts[b].position.y - newParts[a].position.y;
          const dist = Math.hypot(dx, dy);
          if (dist < bestDist) {
            bestDist = dist;
            bestA = newParts[a].position;
            bestB = otherParts[b].position;
          }
        }
      }
      if (bestDist <= maxRange && bestA && bestB) {
        candidates.push({ otherRec, dist: bestDist, bestA, bestB });
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);
    // Stabilize with gentle, heavily damped vines (no violent rigid spring-fighting!)
    newBody.friction = 0.95;
    newBody.frictionStatic = 1.6;
    newBody.frictionAir = 0.08;
    const limit = Math.min(2, candidates.length);
    for (let i = 0; i < limit; i++) {
      const c = candidates[i];
      const otherBody = c.otherRec.body;
      otherBody.friction = Math.max(otherBody.friction, 0.95);
      otherBody.frictionStatic = Math.max(otherBody.frictionStatic, 1.5);
      otherBody.frictionAir = Math.max(otherBody.frictionAir, 0.06);
      const pointA = {
        x: c.bestA.x - newBody.position.x,
        y: c.bestA.y - newBody.position.y,
      };
      const pointB = {
        x: c.bestB.x - otherBody.position.x,
        y: c.bestB.y - otherBody.position.y,
      };
      const constraint = Constraint.create({
        bodyA: newBody,
        bodyB: otherBody,
        pointA,
        pointB,
        stiffness: 0.025,
        damping: 0.85,
        length: Math.max(2, c.dist),
      });
      World.add(this.engine.world, constraint);
      this.ivyLinks.push({
        a: newRec.id,
        b: c.otherRec.id,
        constraint,
      });
    }
  }

  _bindIvyFallback(newRec) {
    const newBoxes = getFallbackBrickCellBoxes(newRec);
    const maxRange = CELL * 1.7;
    const candidates = [];

    for (let i = 0; i < this.settledBricks.length; i++) {
      const other = this.settledBricks[i];
      if (other.id === newRec.id || other.falling) continue;
      const otherBoxes = getFallbackBrickCellBoxes(other);
      let bestDist = Infinity;
      let bestA = null;
      let bestB = null;
      for (let a = 0; a < newBoxes.length; a++) {
        for (let b = 0; b < otherBoxes.length; b++) {
          const dist = Math.hypot(
            otherBoxes[b].cx - newBoxes[a].cx,
            otherBoxes[b].cy - newBoxes[a].cy
          );
          if (dist < bestDist) {
            bestDist = dist;
            bestA = newBoxes[a];
            bestB = otherBoxes[b];
          }
        }
      }
      if (bestDist <= maxRange && bestA && bestB) {
        candidates.push({ other, dist: bestDist, bestA, bestB });
      }
    }

    candidates.sort((a, b) => a.dist - b.dist);
    const limit = Math.min(3, candidates.length);
    for (let i = 0; i < limit; i++) {
      const c = candidates[i];
      this.ivyLinks.push({
        a: newRec.id,
        b: c.other.id,
        ax: c.bestA.cx,
        ay: c.bestA.cy,
        bx: c.bestB.cx,
        by: c.bestB.cy,
      });
    }
  }

  _checkFallbackBalance(events) {
    const stable = this.settledBricks.filter((b) => !b.falling);
    if (stable.length === 0) return;

    const ivyBoundIds = new Set();
    for (let i = 0; i < this.ivyLinks.length; i++) {
      ivyBoundIds.add(this.ivyLinks[i].a);
      ivyBoundIds.add(this.ivyLinks[i].b);
    }

    // Check individual overhang & cumulative tower COM overhang
    let totalMass = 0;
    let weightedX = 0;
    let baseMinX = Infinity;
    let baseMaxX = -Infinity;

    for (let i = 0; i < stable.length; i++) {
      const b = stable[i];
      const boxes = getFallbackBrickCellBoxes(b);
      let bMinX = Infinity;
      let bMaxX = -Infinity;
      let bMaxY = -Infinity;
      let bCxSum = 0;
      for (let j = 0; j < boxes.length; j++) {
        if (boxes[j].minX < bMinX) bMinX = boxes[j].minX;
        if (boxes[j].maxX > bMaxX) bMaxX = boxes[j].maxX;
        if (boxes[j].maxY > bMaxY) bMaxY = boxes[j].maxY;
        bCxSum += boxes[j].cx;
      }
      const avgBrickX = bCxSum / boxes.length;
      const mass =
        boxes.length *
        (b.modifier === 'petrify' ? 4 : 1) *
        b.cellScale *
        b.cellScale;

      totalMass += mass;
      weightedX += avgBrickX * mass;

      // Determine base footprint on island / support shelf
      if (bMaxY >= -2) {
        if (bMinX < baseMinX) baseMinX = bMinX;
        if (bMaxX > baseMaxX) baseMaxX = bMaxX;
      }
    }

    if (baseMinX === Infinity) {
      baseMinX = -ISLAND_W / 2;
      baseMaxX = ISLAND_W / 2;
    }
    // Constrain base support to actual island (+ support shelf if active)
    let islandMin = -ISLAND_W / 2;
    let islandMax = ISLAND_W / 2;
    if (this.supportShelf) {
      islandMin = Math.min(islandMin, this.supportShelf.x - this.supportShelf.w / 2);
      islandMax = Math.max(islandMax, this.supportShelf.x + this.supportShelf.w / 2);
    }
    baseMinX = Math.max(baseMinX, islandMin);
    baseMaxX = Math.min(baseMaxX, islandMax);

    const avgX = weightedX / totalMass;
    const baseX = (baseMinX + baseMaxX) / 2;
    let supportRadius = Math.max(CELL * 0.5, (baseMaxX - baseMinX) / 2);

    // Check if the most recently placed brick is completely unsupported or overhanging its direct support
    const newest = stable[stable.length - 1];
    const newestBoxes = getFallbackBrickCellBoxes(newest);
    let nMinX = Infinity;
    let nMaxX = -Infinity;
    let nMaxY = -Infinity;
    let nAvgX = 0;
    for (let j = 0; j < newestBoxes.length; j++) {
      nMinX = Math.min(nMinX, newestBoxes[j].minX);
      nMaxX = Math.max(nMaxX, newestBoxes[j].maxX);
      nMaxY = Math.max(nMaxY, newestBoxes[j].maxY);
      nAvgX += newestBoxes[j].cx;
    }
    nAvgX /= newestBoxes.length;

    let localSupMin = islandMin;
    let localSupMax = islandMax;
    if (nMaxY < -2) {
      // Find bricks directly beneath newest
      let supMin = Infinity;
      let supMax = -Infinity;
      for (let i = 0; i < stable.length - 1; i++) {
        const other = stable[i];
        const oBoxes = getFallbackBrickCellBoxes(other);
        for (let a = 0; a < newestBoxes.length; a++) {
          for (let b = 0; b < oBoxes.length; b++) {
            const horizOverlap =
              Math.min(newestBoxes[a].maxX, oBoxes[b].maxX) -
              Math.max(newestBoxes[a].minX, oBoxes[b].minX);
            const vertGap = Math.abs(newestBoxes[a].maxY - oBoxes[b].minY);
            if (horizOverlap > 1 && vertGap <= 4) {
              supMin = Math.min(supMin, oBoxes[b].minX);
              supMax = Math.max(supMax, oBoxes[b].maxX);
            }
          }
        }
      }
      if (supMin !== Infinity) {
        localSupMin = supMin;
        localSupMax = supMax;
      }
    }

    const localBaseX = (localSupMin + localSupMax) / 2;
    let localRadius = Math.max(CELL * 0.45, (localSupMax - localSupMin) / 2);
    if (ivyBoundIds.has(newest.id)) {
      localRadius += CELL * 0.9;
      supportRadius += CELL * 0.9;
    }
    if (newest.modifier === 'ice') {
      localRadius *= 0.8;
    }

    const windBias =
      this.windTimer > 0 && newest.modifier !== 'petrify'
        ? this.windDir * CELL * 0.22
        : 0;

    const towerOverhang = Math.abs(avgX + windBias - baseX) > supportRadius;
    const localOverhang = Math.abs(nAvgX + windBias - localBaseX) > localRadius;

    if (towerOverhang) {
      const dir = Math.sign(avgX + windBias - baseX) || 1;
      for (let i = 0; i < stable.length; i++) {
        const b = stable[i];
        if (b.y < -CELL * 0.5 && b.modifier !== 'petrify') {
          b.falling = true;
          b.vx = dir * 95;
          b.vy = 45;
          b.angVel = dir * 2.1;
        }
      }
    } else if (localOverhang) {
      const dir = Math.sign(nAvgX + windBias - localBaseX) || 1;
      newest.falling = true;
      newest.vx = dir * 85;
      newest.vy = 40;
      newest.angVel = dir * 2.2;
    }
  }

  _landActiveBrick(events) {
    const ab = this.activeBrick;
    if (!ab) return;

    const id = this._nextBrickId++;
    const size = CELL * ab.cellScale;

    if (this.Matter) {
      // Safety depenetration: if a settled brick shifted into the falling brick's corner,
      // lift slightly so the new rigid body NEVER spawns overlapping an existing body!
      let liftGuard = 0;
      while (
        liftGuard < 16 &&
        this._collidesAt(ab.cells, ab.x, ab.y, ab.cellScale, 0.4)
      ) {
        ab.y -= 1.5;
        liftGuard++;
      }

      const { Bodies, Body, World } = this.Matter;
      let friction = 0.85;
      let frictionStatic = 1.25;
      let restitution = 0.0; // Zero bounce for consistent, solid stacking!
      let frictionAir = 0.03;
      let density = 0.0032;

      if (ab.modifier === 'petrify') {
        density = 0.012;
        friction = 0.95;
        frictionStatic = 1.6;
        restitution = 0.0;
        frictionAir = 0.06;
      } else if (ab.modifier === 'ivy') {
        friction = 0.95;
        frictionStatic = 1.6;
        restitution = 0.0;
        frictionAir = 0.08;
      } else if (ab.modifier === 'ice') {
        friction = 0.06;
        frictionStatic = 0.12;
        restitution = 0.0;
        frictionAir = 0.012;
        density = 0.0026;
      }

      let avgC = 0;
      let avgR = 0;
      const parts = [];
      for (let i = 0; i < ab.cells.length; i++) {
        const [c, r] = ab.cells[i];
        avgC += c;
        avgR += r;
        parts.push(
          Bodies.rectangle(
            ab.x + c * size,
            ab.y + r * size,
            size - 0.6,
            size - 0.6,
            {
              chamfer: { radius: 1.5 },
              friction,
              frictionStatic,
              restitution,
              density,
              slop: 0.05,
            }
          )
        );
      }
      avgC /= ab.cells.length;
      avgR /= ab.cells.length;

      const body = Body.create({
        parts,
        friction,
        frictionStatic,
        restitution,
        frictionAir,
        slop: 0.05,
      });

      World.add(this.engine.world, body);

      const rec = {
        id,
        key: ab.key,
        cells: ab.cells.map(([c, r]) => [c, r]),
        comOffset: { x: avgC * size, y: avgR * size },
        color: ab.color,
        light: ab.light,
        dark: ab.dark,
        cellScale: ab.cellScale,
        modifier: ab.modifier,
        settleGrace: 0.15,
        body,
      };
      this.settledBricks.push(rec);

      if (ab.modifier === 'ivy') {
        this._bindIvyMatter(rec);
      }
    } else {
      const rec = {
        id,
        key: ab.key,
        cells: ab.cells.map(([c, r]) => [c, r]),
        x: ab.x,
        y: ab.y,
        angle: 0,
        vx: 0,
        vy: 0,
        angVel: 0,
        falling: false,
        color: ab.color,
        light: ab.light,
        dark: ab.dark,
        cellScale: ab.cellScale,
        modifier: ab.modifier,
      };
      this.settledBricks.push(rec);

      if (ab.modifier === 'ivy') {
        this._bindIvyFallback(rec);
      }
      this._checkFallbackBalance(events);
    }

    this.bricksPlaced += 1;
    events.push({ type: 'land', brickId: id, bricksPlaced: this.bricksPlaced });

    const { award } = shouldAwardSpell(this.bricksPlaced, this.magicEnabled);
    if (award === 'light') {
      const spell = pickRandomSpell('light', this._rng);
      this.queuedLightSpell = spell;
      events.push({ type: 'spell_earned', kind: 'light', spell });
    } else if (award === 'dark') {
      const spell = pickRandomSpell('dark', this._rng);
      this.queuedDarkSpell = spell;
      events.push({ type: 'spell_earned', kind: 'dark', spell });
    }

    this.activeBrick = null;
  }

  _handleFallOff(events, brickId = null) {
    if (brickId !== null) {
      events.push({ type: 'collapse', brickId });
    }
    if (this.mode === 'survival' && this.alive && !this.finished) {
      this.hearts = Math.max(0, this.hearts - 1);
      events.push({ type: 'heart_lost', hearts: this.hearts });
      if (this.hearts <= 0) {
        this.alive = false;
        this.activeBrick = null;
        events.push({ type: 'eliminated' });
      }
    }
  }

  _removeIvyLinksForBrick(brickId) {
    if (this.ivyLinks.length === 0) return;
    const remaining = [];
    for (let i = 0; i < this.ivyLinks.length; i++) {
      const link = this.ivyLinks[i];
      if (link.a === brickId || link.b === brickId) {
        if (this.Matter && link.constraint) {
          this.Matter.World.remove(this.engine.world, link.constraint);
        }
      } else {
        remaining.push(link);
      }
    }
    this.ivyLinks = remaining;
  }

  step(dt) {
    const events = this._pendingEvents.splice(0, this._pendingEvents.length);
    if (!Number.isFinite(dt) || dt <= 0) {
      return { events };
    }

    const totalDt = Math.min(dt, 0.25);
    const steps = Math.max(1, Math.ceil(totalDt / MAX_SUBSTEP));
    const subDt = totalDt / steps;

    for (let s = 0; s < steps; s++) {
      // Update timers
      if (this.mistTimer > 0) this.mistTimer = Math.max(0, this.mistTimer - subDt);
      if (this.windTimer > 0) this.windTimer = Math.max(0, this.windTimer - subDt);
      if (this.lightCooldown > 0) this.lightCooldown = Math.max(0, this.lightCooldown - subDt);
      if (this.darkCooldown > 0) this.darkCooldown = Math.max(0, this.darkCooldown - subDt);
      if (this.wizardAnimTimer > 0) {
        this.wizardAnimTimer = Math.max(0, this.wizardAnimTimer - subDt);
      }

      if (this.supportShelf) {
        this.supportShelf.ttl -= subDt;
        if (this.supportShelf.ttl <= 0) {
          this.supportShelf = null;
          if (this.Matter && this._supportBody) {
            this.Matter.World.remove(this.engine.world, this._supportBody);
            this._supportBody = null;
          }
        }
      }

      if (!this.alive || this.finished) {
        if (this.Matter) {
          this.Matter.Engine.update(this.engine, subDt * 1000);
        }
        continue;
      }

      // Advance active falling brick (free continuous X movement + bottom-only landing!)
      if (this.activeBrick) {
        if (this.moveDir !== 0) {
          this.moveActiveBy(this.moveDir * FREE_MOVE_SPEED * subDt);
        }

        const speed = this.softDrop ? SOFT_DROP_SPEED : NORMAL_DROP_SPEED;
        const prevY = this.activeBrick.y;
        const nextY = prevY + speed * subDt;

        if (
          this._collidesBottomAt(
            this.activeBrick.cells,
            this.activeBrick.x,
            prevY,
            nextY,
            this.activeBrick.cellScale
          )
        ) {
          // Binary search exact bottom contact height to avoid initial interpenetration
          let lo = prevY;
          let hi = nextY;
          for (let iter = 0; iter < 8; iter++) {
            const mid = (lo + hi) * 0.5;
            if (
              this._collidesBottomAt(
                this.activeBrick.cells,
                this.activeBrick.x,
                prevY,
                mid,
                this.activeBrick.cellScale
              )
            ) {
              hi = mid;
            } else {
              lo = mid;
            }
          }
          this.activeBrick.y = lo;
          this._landActiveBrick(events);
          if (this.alive && !this.finished) {
            this._spawnNextBrick();
          }
        } else {
          this.activeBrick.y = nextY;
          if (this.activeBrick.y > FALL_Y) {
            this.activeBrick = null;
            this._handleFallOff(events, null);
            if (this.alive && !this.finished) {
              this._spawnNextBrick();
            }
          }
        }
      }

      // Step physics world (with gentle wind gust & angular jitter stabilization!)
      if (this.Matter) {
        if (this.windTimer > 0) {
          for (let i = 0; i < this.settledBricks.length; i++) {
            const rec = this.settledBricks[i];
            if (rec.modifier === 'petrify') continue;
            const heightFactor = clamp(-rec.body.position.y / (CELL * 12), 0.12, 0.85);
            this.Matter.Body.applyForce(rec.body, rec.body.position, {
              x: this.windDir * 0.00055 * rec.body.mass * heightFactor,
              y: 0,
            });
          }
        }
        this.Matter.Engine.update(this.engine, subDt * 1000);
        // Prevent unrealistic solver explosions & damp micro-jitter so towers feel solid
        for (let i = 0; i < this.settledBricks.length; i++) {
          const rec = this.settledBricks[i];
          const b = rec.body;
          if (b.position.y > FALL_Y * 0.7) continue;

          // Freshly landed grace: kill any artificial upward bounce from initial contact
          if (rec.settleGrace > 0) {
            rec.settleGrace = Math.max(0, rec.settleGrace - subDt);
            if (b.velocity.y < -0.15) {
              this.Matter.Body.setVelocity(b, { x: b.velocity.x * 0.5, y: 0 });
            }
          }

          // Clamp extreme solver impulse spikes so blocks can NEVER "explode" apart
          const vx = clamp(b.velocity.x, -8, 8);
          const vy = clamp(b.velocity.y, -3.5, 14);
          if (vx !== b.velocity.x || vy !== b.velocity.y) {
            this.Matter.Body.setVelocity(b, { x: vx, y: vy });
          }
          if (Math.abs(b.angularVelocity) > 0.22) {
            this.Matter.Body.setAngularVelocity(b, clamp(b.angularVelocity, -0.22, 0.22));
          }

          const angDamp = rec.modifier === 'ivy' ? 0.82 : 0.9;
          if (Math.abs(b.angularVelocity) < 0.08) {
            this.Matter.Body.setAngularVelocity(b, b.angularVelocity * angDamp);
          }
          if (Math.hypot(b.velocity.x, b.velocity.y) < 0.16 && Math.abs(b.angularVelocity) < 0.018) {
            this.Matter.Body.setVelocity(b, { x: b.velocity.x * 0.65, y: b.velocity.y * 0.65 });
            this.Matter.Body.setAngularVelocity(b, 0);
          }
        }
      } else {
        for (let i = 0; i < this.settledBricks.length; i++) {
          const b = this.settledBricks[i];
          if (b.falling) {
            b.vy += 900 * subDt;
            b.x += b.vx * subDt;
            b.y += b.vy * subDt;
            b.angle += b.angVel * subDt;
          } else if (this.windTimer > 0 && b.modifier !== 'petrify' && b.y < -CELL) {
            b.x += this.windDir * 3.5 * subDt;
          }
        }
        if (this.windTimer > 0) {
          this._checkFallbackBalance(events);
        }
      }

      // Check settled bricks falling past FALL_Y
      for (let i = this.settledBricks.length - 1; i >= 0; i--) {
        const rec = this.settledBricks[i];
        const yPos = this.Matter ? rec.body.position.y : rec.y;
        if (yPos > FALL_Y) {
          if (this.Matter) {
            this.Matter.World.remove(this.engine.world, rec.body);
          }
          this._removeIvyLinksForBrick(rec.id);
          this.settledBricks.splice(i, 1);
          this._handleFallOff(events, rec.id);
        }
      }

      // Recompute tower height & check mode win/end conditions
      const highestTopY = this._getHighestTopY();
      this.heightCells = Math.max(0, round2(-highestTopY / CELL));

      if (this.mode === 'race' && this.alive && !this.finished) {
        if (this.heightCells >= this.finishHeightCells) {
          this.finishHoldTimer += subDt;
          if (this.finishHoldTimer >= FINISH_HOLD_REQUIRED) {
            this.finished = true;
            this.winner = true;
            this.activeBrick = null;
            events.push({ type: 'win' });
          }
        } else {
          this.finishHoldTimer = 0;
        }
      } else if (this.mode === 'survival' && this.alive && !this.finished) {
        if (this.bricksPlaced >= this.survivalTarget) {
          this.finished = true;
          this.winner = true;
          this.activeBrick = null;
          events.push({ type: 'win' });
        }
      } else if (this.mode === 'puzzle' && this.alive && !this.finished) {
        const laserY = -this.laserHeightCells * CELL;
        let safeCount = 0;
        for (let i = 0; i < this.settledBricks.length; i++) {
          const rec = this.settledBricks[i];
          if (this.Matter) {
            if (rec.body.bounds.min.y >= laserY - 1 && rec.body.position.y < FALL_Y * 0.8) {
              safeCount++;
            }
          } else if (!rec.falling) {
            const boxes = getFallbackBrickCellBoxes(rec);
            let minY = Infinity;
            for (let j = 0; j < boxes.length; j++) {
              if (boxes[j].minY < minY) minY = boxes[j].minY;
            }
            if (minY >= laserY - 1) safeCount++;
          }
        }
        this.puzzleScore = safeCount;

        if (this.heightCells > this.laserHeightCells + 0.05) {
          this.laserViolationTimer += subDt;
          if (this.laserViolationTimer >= LASER_VIOLATION_LIMIT) {
            this.finished = true;
            this.activeBrick = null;
            events.push({ type: 'puzzle_done', score: this.puzzleScore });
          }
        } else {
          this.laserViolationTimer = Math.max(0, this.laserViolationTimer - subDt * 2);
        }
      }
    }

    return { events };
  }

  _serializeSettledBrick(rec) {
    if (this.Matter) {
      const b = rec.body;
      const cos = Math.cos(b.angle);
      const sin = Math.sin(b.angle);
      const originX = b.position.x - (rec.comOffset.x * cos - rec.comOffset.y * sin);
      const originY = b.position.y - (rec.comOffset.x * sin + rec.comOffset.y * cos);
      return {
        id: rec.id,
        key: rec.key,
        cells: rec.cells.map(([c, r]) => [c, r]),
        x: originX,
        y: originY,
        angle: b.angle,
        color: rec.color,
        light: rec.light,
        dark: rec.dark,
        cellScale: rec.cellScale,
        modifier: rec.modifier,
      };
    }
    return {
      id: rec.id,
      key: rec.key,
      cells: rec.cells.map(([c, r]) => [c, r]),
      x: rec.x,
      y: rec.y,
      angle: rec.angle,
      color: rec.color,
      light: rec.light,
      dark: rec.dark,
      cellScale: rec.cellScale,
      modifier: rec.modifier,
    };
  }

  _serializeIvyLinks() {
    if (!this.Matter) {
      return this.ivyLinks.map((l) => ({
        a: l.a,
        b: l.b,
        ax: l.ax,
        ay: l.ay,
        bx: l.bx,
        by: l.by,
      }));
    }
    return this.ivyLinks.map((l) => {
      const c = l.constraint;
      const bA = c.bodyA;
      const bB = c.bodyB;
      const cosA = Math.cos(bA.angle);
      const sinA = Math.sin(bA.angle);
      const cosB = Math.cos(bB.angle);
      const sinB = Math.sin(bB.angle);
      return {
        a: l.a,
        b: l.b,
        ax: bA.position.x + c.pointA.x * cosA - c.pointA.y * sinA,
        ay: bA.position.y + c.pointA.x * sinA + c.pointA.y * cosA,
        bx: bB.position.x + c.pointB.x * cosB - c.pointB.y * sinB,
        by: bB.position.y + c.pointB.x * sinB + c.pointB.y * cosB,
      };
    });
  }

  getRenderSnapshot() {
    return {
      id: this.id,
      name: this.name,
      wizardColor: this.wizardColor,
      mode: this.mode,
      magicEnabled: this.magicEnabled,
      hearts: this.hearts,
      maxHearts: this.maxHearts,
      bricksPlaced: this.bricksPlaced,
      heightCells: this.heightCells,
      finishHeightCells: this.finishHeightCells,
      laserHeightCells: this.laserHeightCells,
      survivalTarget: this.survivalTarget,
      finishHoldTimer: this.finishHoldTimer,
      alive: this.alive,
      finished: this.finished,
      winner: this.winner,
      puzzleScore: this.puzzleScore,
      queuedLightSpell: this.queuedLightSpell,
      queuedDarkSpell: this.queuedDarkSpell,
      lightCooldown: this.lightCooldown,
      darkCooldown: this.darkCooldown,
      bricksUntilNextSpell: SPELL_INTERVAL_BRICKS - (this.bricksPlaced % SPELL_INTERVAL_BRICKS),
      nextModifier: this.nextModifier,
      mistTimer: this.mistTimer,
      windTimer: this.windTimer,
      windDir: this.windDir,
      wizardAnimTimer: this.wizardAnimTimer,
      supportShelf: this.supportShelf ? { ...this.supportShelf } : null,
      activeBrick: this.activeBrick
        ? {
            key: this.activeBrick.key,
            cells: this.activeBrick.cells.map(([c, r]) => [c, r]),
            x: this.activeBrick.x,
            y: this.activeBrick.y,
            rot: this.activeBrick.rot,
            color: this.activeBrick.color,
            light: this.activeBrick.light,
            dark: this.activeBrick.dark,
            cellScale: this.activeBrick.cellScale,
            modifier: this.activeBrick.modifier,
          }
        : null,
      settledBricks: this.settledBricks.map((rec) => this._serializeSettledBrick(rec)),
      ivyLinks: this._serializeIvyLinks(),
      nextQueue: this._bag.peek(3),
      laserViolationTimer: this.laserViolationTimer,
    };
  }

  getCompactNetworkSnapshot() {
    const compactSettled = this.settledBricks
      .slice(-24)
      .map((rec) => {
        const s = this._serializeSettledBrick(rec);
        return {
          id: s.id,
          key: s.key,
          cells: s.cells,
          x: round1(s.x),
          y: round1(s.y),
          angle: round2(s.angle),
          color: s.color,
          light: s.light,
          dark: s.dark,
          cellScale: s.cellScale,
          modifier: s.modifier,
        };
      });

    const snap = {
      id: this.id,
      name: this.name,
      wizardColor: this.wizardColor,
      hearts: this.hearts,
      bricksPlaced: this.bricksPlaced,
      heightCells: this.heightCells,
      finishHeightCells: this.finishHeightCells,
      laserHeightCells: this.laserHeightCells,
      finishHoldTimer: round2(this.finishHoldTimer),
      alive: this.alive,
      finished: this.finished,
      winner: this.winner,
      puzzleScore: this.puzzleScore,
      mistTimer: round1(this.mistTimer),
      windTimer: round1(this.windTimer),
      windDir: this.windDir,
      wizardAnimTimer: round1(this.wizardAnimTimer),
      supportShelf: this.supportShelf
        ? {
            x: round1(this.supportShelf.x),
            y: round1(this.supportShelf.y),
            w: round1(this.supportShelf.w),
            h: round1(this.supportShelf.h),
            ttl: round1(this.supportShelf.ttl),
          }
        : null,
      activeBrick: this.activeBrick
        ? {
            key: this.activeBrick.key,
            cells: this.activeBrick.cells,
            x: round1(this.activeBrick.x),
            y: round1(this.activeBrick.y),
            rot: this.activeBrick.rot,
            color: this.activeBrick.color,
            light: this.activeBrick.light,
            dark: this.activeBrick.dark,
            cellScale: this.activeBrick.cellScale,
            modifier: this.activeBrick.modifier,
          }
        : null,
      settledBricks: compactSettled,
    };

    // Safety cap to strictly guarantee < 4KB serialized payloads
    while (snap.settledBricks.length > 0 && JSON.stringify(snap).length > 3800) {
      snap.settledBricks.shift();
    }
    return snap;
  }
}
