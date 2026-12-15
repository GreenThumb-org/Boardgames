// Ultimate GreenThumb – Deterministic UCH Round, Placement, Trap, Glue & Platformer Physics Engine
// Supports 1–6 Players (Online, Local & AI Bots) + Editor Live Test-Run Mode

import {
  TILE,
  MAX_PLAYERS,
  PLAYER_SLOT_COLORS,
  CHARACTERS,
  PARTS,
  PARTS_BY_ID,
  getPartOccupiedCells,
  getFacingVector
} from './catalog.js';
import { cloneMapData, nextPieceId, PREDEFINED_MAPS } from './maps.js';

export const PLAYER_W = 24;
export const PLAYER_H = 32;

// Physics constants (tuned for crisp UCH platforming + wall-jumping)
export const GRAVITY = 1680;
export const MAX_FALL_SPEED = 860;
export const RUN_SPEED = 275;
export const SPRINT_SPEED = 355;
export const HONEY_SPEED = 155;
export const GROUND_ACCEL = 2400;
export const AIR_ACCEL = 1650;
export const ICE_ACCEL = 620;
export const GROUND_DECEL = 2200;
export const ICE_DECEL = 165;
export const HONEY_DECEL = 3400;
export const JUMP_VY = -610;
export const WALL_JUMP_VX = 360;
export const WALL_JUMP_VY = -575;
export const WALL_SLIDE_MAX_VY = 155;
export const HONEY_WALL_SLIDE_VY = 48;
export const COYOTE_TIME = 0.11;
export const JUMP_BUFFER_TIME = 0.12;
export const SPRING_POWER = 770;

// Phase durations (seconds)
export const PARTYBOX_DURATION = 14;
export const PLACE_DURATION = 22;
export const COUNTDOWN_DURATION = 1.6;
export const RUN_DURATION = 44;
export const SCORE_DURATION = 5.4;
export const POST_MORTEM_WINDOW = 1.25;

export const BOMB_BLAST_TILES = 2.35;
export const SAFE_ZONE_RADIUS = 1; // 3x3 tiles around Start and Goal protected from building

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function dist2(x1, y1, x2, y2) {
  const dx = x1 - x2;
  const dy = y1 - y2;
  return dx * dx + dy * dy;
}

function aabbOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

function circleRectOverlap(cx, cy, r, rx, ry, rw, rh) {
  const nx = clamp(cx, rx, rx + rw);
  const ny = clamp(cy, ry, ry + rh);
  return dist2(cx, cy, nx, ny) <= r * r;
}

export class UltimateGreenThumbEngine {
  constructor(opts = {}) {
    this.winScore = Number(opts.winScore) || 12;
    this.maxRounds = Number(opts.maxRounds) || 15;
    this.testMode = !!opts.testMode;

    this.map = cloneMapData(opts.map || PREDEFINED_MAPS[0]);
    this.players = [];
    this.phase = 'idle'; // 'partybox' | 'place' | 'countdown' | 'run' | 'score' | 'gameover'
    this.phaseTimer = 0;
    this.round = 0;
    this.runTime = 0;
    this.noWinnerStreak = 0; // Consecutive rounds where nobody reached the goal -> boosts Bomb chance!
    this.partsVersion = 1;   // Incremented whenever map.parts changes so snapshots only resend parts on change

    this.partyBoxItems = []; // [{ idx, type, x, y, takenBy }]
    this.projectiles = [];
    this.particles = [];
    this.events = []; // transient audio/FX events drained by main/renderer/net

    // Runtime dynamic state of parts during run
    this.partRuntime = new Map(); // partId -> { moverParentId, ox, oy, vx, vy, crumbleState, crumbleTimer, fireTimer, flyState, flyTimer, collected }
    this.activeCoins = []; // [{ id, partId, x, y, taken, carrierId, dropped }]

    // Score summary of current round
    this.roundResult = null;
    this.winnerIds = [];
    this.windDir = 0; // -1 | 0 | 1 during frostWind gusts
  }

  // ---------- Setup & Roster ----------

  setConfig({ winScore, maxRounds } = {}) {
    if (Number.isFinite(winScore) && winScore > 0) this.winScore = winScore;
    if (Number.isFinite(maxRounds) && maxRounds > 0) this.maxRounds = maxRounds;
  }

  loadMap(mapData) {
    this.map = cloneMapData(mapData || PREDEFINED_MAPS[0]);
  }

  setPlayers(rosterList) {
    this.players = (rosterList || []).slice(0, MAX_PLAYERS).map((p, idx) => {
      const slot = Number.isInteger(p.slot) ? p.slot : idx;
      const charDef = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[slot % CHARACTERS.length];
      return {
        id: String(p.id || `P${slot + 1}`),
        name: String(p.name || `Spieler ${slot + 1}`).slice(0, 16),
        slot,
        charId: charDef.id,
        color: p.color || PLAYER_SLOT_COLORS[slot % PLAYER_SLOT_COLORS.length],
        isBot: !!p.isBot,
        localIndex: Number.isInteger(p.localIndex) ? p.localIndex : -1,
        score: Number(p.score) || 0,
        // Party Box cursor (normalized 0..1 inside party box overlay)
        boxCursorX: 0.2 + (idx % 3) * 0.3,
        boxCursorY: idx < 3 ? 0.32 : 0.68,
        pickedPart: null,
        pickedBoxIdx: -1,
        // Placement cursor (grid coords)
        placeGx: Math.floor(this.map.cols / 2) + (idx - 2) * 2,
        placeGy: Math.floor(this.map.rows / 2),
        placeRot: 0,
        placeFlipX: false,
        placed: false,
        // Runner physics state
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        facing: 1,
        onGround: false,
        surface: 'normal',
        carryVx: 0,
        carryVy: 0,
        coyoteTimer: 0,
        jumpBufferTimer: 0,
        jumpHeld: false,
        wallDir: 0,
        wallHoney: false,
        alive: true,
        finished: false,
        finishOrder: 0,
        finishTime: 0,
        postMortem: false,
        deathTimer: 0,
        killedByOwnerId: null,
        killedByReason: '',
        coinsHeld: 0,
        animTime: 0,
        dance: false,
        // Smooth remote interpolation state (for lag-free 60Hz rendering on non-host clients)
        netTargetX: 0,
        netTargetY: 0,
        netTargetVx: 0,
        netTargetVy: 0,
        netTargetCx: 0.2 + (idx % 3) * 0.3,
        netTargetCy: idx < 3 ? 0.32 : 0.68,
        hasNetTarget: false,
        input: { left: false, right: false, up: false, down: false, jump: false, jumpPressed: false, sprint: false, actionPressed: false, rotatePressed: false, flipPressed: false }
      };
    });
  }

  startMatch(mapData, rosterList) {
    if (mapData) this.loadMap(mapData);
    if (rosterList) this.setPlayers(rosterList);
    for (const p of this.players) {
      p.score = 0;
    }
    this.round = 0;
    this.noWinnerStreak = 0;
    this.partsVersion += 1;
    this.winnerIds = [];
    this.events = [];
    if (this.testMode) {
      this.startRunPhase();
    } else {
      this.startNextRound();
    }
  }

  clearTransientInputs() {
    for (const p of this.players) {
      if (!p.input) continue;
      p.input.jumpPressed = false;
      p.input.actionPressed = false;
      p.input.rotatePressed = false;
      p.input.flipPressed = false;
    }
  }

  startEditorTestRun(mapData, charId = 'chicken') {
    this.testMode = true;
    this.loadMap(mapData);
    this.setPlayers([{ id: 'TEST', name: 'Testläufer', slot: 0, charId, isBot: false, localIndex: 0 }]);
    this.round = 1;
    this.startRunPhase();
  }

  emit(type, payload = {}) {
    this.events.push({ type, ...payload });
    if (this.events.length > 64) this.events.shift();
  }

  drainEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  // ---------- Phase 1: Party Box ----------

  startNextRound() {
    this.round += 1;
    this.phase = 'partybox';
    this.phaseTimer = PARTYBOX_DURATION;
    this.roundResult = null;
    this.projectiles = [];
    this.clearTransientInputs();

    const itemCount = Math.min(10, Math.max(4, this.players.length + 3));
    this.partyBoxItems = this.rollPartyBoxItems(itemCount);

    this.players.forEach((p, idx) => {
      p.boxCursorX = 0.18 + ((idx % 3) * 0.32);
      p.boxCursorY = idx < 3 ? 0.28 : 0.72;
      p.netTargetCx = p.boxCursorX;
      p.netTargetCy = p.boxCursorY;
      p.pickedPart = null;
      p.pickedBoxIdx = -1;
      p.placed = false;
      p.placeRot = 0;
      p.placeFlipX = false;
      p.placeGx = clamp(Math.floor(this.map.cols / 2) + (idx - 2) * 2, 2, this.map.cols - 3);
      p.placeGy = clamp(Math.floor(this.map.rows / 2), 2, this.map.rows - 3);
    });

    this.emit('phase', { phase: 'partybox', round: this.round });
  }

  /**
   * Computes current Bomb spawn probability & weight based on `noWinnerStreak`
   * (consecutive rounds where nobody reached the goal).
   */
  getBombSpawnChance() {
    const destructibleCount = this.map.parts.filter((p) => !p.indestructible).length;
    if (destructibleCount < 1) return 0;
    if (this.noWinnerStreak <= 0) return destructibleCount >= 2 ? 0.22 : 0.10;
    if (this.noWinnerStreak === 1) return 0.58;
    if (this.noWinnerStreak === 2) return 0.85;
    return 1.0; // 3+ consecutive rounds with no winner -> guaranteed bomb!
  }

  rollPartyBoxItems(count) {
    const destructibleCount = this.map.parts.filter((p) => !p.indestructible).length;
    const bombChance = this.getBombSpawnChance();
    const maxBombs = (this.noWinnerStreak >= 4 && destructibleCount >= 3) ? 2 : 1;

    const pool = PARTS.filter((p) => {
      if (p.id === 'bomb' && destructibleCount < 1) return false;
      return p.partyWeight > 0;
    });

    const getWeight = (p) => {
      if (p.id === 'bomb') {
        return p.partyWeight + this.noWinnerStreak * 10;
      }
      return p.partyWeight;
    };

    const pickFromCategory = (cats) => {
      const sub = pool.filter((p) => cats.includes(p.category));
      const total = sub.reduce((acc, p) => acc + getWeight(p), 0);
      let r = Math.random() * total;
      for (const p of sub) {
        r -= getWeight(p);
        if (r <= 0) return p.id;
      }
      return sub[0]?.id || 'wood_2';
    };

    const chosen = [];
    // Guarantee balanced UCH party box: blocks/helpers + traps + dynamic Bomb!
    chosen.push(pickFromCategory(['block']));
    chosen.push(pickFromCategory(['block', 'surface', 'helper']));
    if (this.round === 1) {
      // Extra traversal piece in round 1 for wide gaps like Rooftops
      chosen.push(pickFromCategory(['block', 'helper']));
    } else {
      chosen.push(pickFromCategory(['trap']));
    }

    // Dynamic Bomb injection scaled by noWinnerStreak!
    if (destructibleCount >= 1 && Math.random() < bombChance) {
      chosen.push('bomb');
      if (maxBombs >= 2 && Math.random() < 0.55) {
        chosen.push('bomb');
      }
    } else {
      chosen.push(pickFromCategory(['trap']));
    }

    let safety = 0;
    while (chosen.length < count && safety < 120) {
      safety += 1;
      const total = pool.reduce((acc, p) => acc + getWeight(p), 0);
      let r = Math.random() * total;
      let picked = pool[0].id;
      for (const p of pool) {
        r -= getWeight(p);
        if (r <= 0) {
          picked = p.id;
          break;
        }
      }
      // Max 1 coin, and cap bombs at maxBombs
      if (picked === 'coin' && chosen.includes('coin')) continue;
      if (picked === 'bomb' && chosen.filter((x) => x === 'bomb').length >= maxBombs) continue;
      chosen.push(picked);
    }
    while (chosen.length < count) {
      chosen.push('wood_2');
    }

    // Shuffle
    for (let i = chosen.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [chosen[i], chosen[j]] = [chosen[j], chosen[i]];
    }

    // Arrange in 2 neat rows inside normalized [0..1] Party Box space
    const cols = Math.ceil(chosen.length / 2);
    return chosen.map((type, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const x = (col + 0.5) / cols;
      const y = chosen.length <= 4 ? 0.5 : (row === 0 ? 0.32 : 0.70);
      return { idx, type, x, y, takenBy: null };
    });
  }

  tryGrabPartyBoxItem(player, boxIdx = null) {
    if (this.phase !== 'partybox' || player.pickedPart) return false;
    let target = null;
    if (Number.isInteger(boxIdx) && this.partyBoxItems[boxIdx] && !this.partyBoxItems[boxIdx].takenBy) {
      target = this.partyBoxItems[boxIdx];
    } else {
      let bestDist = 0.23 * 0.23;
      for (const item of this.partyBoxItems) {
        if (item.takenBy) continue;
        const d = dist2(player.boxCursorX, player.boxCursorY, item.x, item.y);
        if (d <= bestDist) {
          bestDist = d;
          target = item;
        }
      }
    }
    if (!target) return false;

    target.takenBy = player.id;
    player.pickedPart = target.type;
    player.pickedBoxIdx = target.idx;
    this.emit('grab', { playerId: player.id, partType: target.type, idx: target.idx });

    if (this.players.every((p) => !!p.pickedPart)) {
      this.startPlacePhase();
    }
    return true;
  }

  // ---------- Phase 2: Placement & Bombs ----------

  startPlacePhase() {
    this.clearTransientInputs();
    // Auto-assign unclaimed items to any AFK player
    for (const p of this.players) {
      if (!p.pickedPart) {
        const free = this.partyBoxItems.find((i) => !i.takenBy);
        if (free) {
          free.takenBy = p.id;
          p.pickedPart = free.type;
          p.pickedBoxIdx = free.idx;
        } else {
          p.pickedPart = 'wood_2';
        }
      }
      p.placed = false;
    }
    this.phase = 'place';
    this.phaseTimer = PLACE_DURATION;
    this.emit('phase', { phase: 'place', round: this.round });
  }

  isInStartOrGoalSafeZone(gx, gy) {
    if (Math.abs(gx - this.map.start.gx) <= SAFE_ZONE_RADIUS && Math.abs(gy - this.map.start.gy) <= SAFE_ZONE_RADIUS) {
      return true;
    }
    if (Math.abs(gx - this.map.goal.gx) <= SAFE_ZONE_RADIUS && Math.abs(gy - this.map.goal.gy) <= SAFE_ZONE_RADIUS) {
      return true;
    }
    return false;
  }

  canPlacePart(type, gx, gy, rot = 0, flipX = false) {
    const def = PARTS_BY_ID[type];
    if (!def) return false;

    if (def.isBomb) {
      return gx >= 0 && gx < this.map.cols && gy >= 0 && gy < this.map.rows;
    }

    const cells = getPartOccupiedCells(def, gx, gy, rot, flipX);
    if (cells.length === 0) return false;

    // Build occupied set of terrain + existing parts
    const occupied = this.buildOccupiedGridSet();

    for (const c of cells) {
      if (c.gx < 0 || c.gx >= this.map.cols || c.gy < 0 || c.gy >= this.map.rows) return false;
      if (this.isInStartOrGoalSafeZone(c.gx, c.gy)) return false;
      if (occupied.has(`${c.gx},${c.gy}`)) return false;
    }
    return true;
  }

  buildOccupiedGridSet(ignorePartId = null) {
    const set = new Set();
    for (const t of this.map.terrain) {
      set.add(`${t.gx},${t.gy}`);
    }
    for (const p of this.map.parts) {
      if (ignorePartId && p.id === ignorePartId) continue;
      const cells = getPartOccupiedCells(p.type, p.gx, p.gy, p.rot, p.flipX);
      for (const c of cells) {
        set.add(`${c.gx},${c.gy}`);
      }
    }
    return set;
  }

  tryPlacePlayerPart(player, overrideCoords = null) {
    if (this.phase !== 'place' || player.placed || !player.pickedPart) return false;
    const gx = overrideCoords ? overrideCoords.gx : player.placeGx;
    const gy = overrideCoords ? overrideCoords.gy : player.placeGy;
    const rot = overrideCoords && Number.isInteger(overrideCoords.rot) ? overrideCoords.rot : player.placeRot;
    const flipX = overrideCoords && typeof overrideCoords.flipX === 'boolean' ? overrideCoords.flipX : player.placeFlipX;

    if (!this.canPlacePart(player.pickedPart, gx, gy, rot, flipX)) return false;

    const def = PARTS_BY_ID[player.pickedPart];
    if (def.isBomb) {
      // Explode destructible placed parts within blast radius!
      const r2 = BOMB_BLAST_TILES * BOMB_BLAST_TILES;
      const removedIds = [];
      this.map.parts = this.map.parts.filter((part) => {
        if (part.indestructible) return true;
        const cells = getPartOccupiedCells(part.type, part.gx, part.gy, part.rot, part.flipX);
        const hit = cells.some((c) => dist2(c.gx, c.gy, gx, gy) <= r2);
        if (hit) removedIds.push(part.id);
        return !hit;
      });
      player.placed = true;
      this.partsVersion += 1;
      this.spawnExplosionParticles((gx + 0.5) * TILE, (gy + 0.5) * TILE, '#ef4444', 28);
      this.emit('bomb', { playerId: player.id, gx, gy, removedCount: removedIds.length });
    } else {
      const piece = {
        id: nextPieceId('pl'),
        type: player.pickedPart,
        gx,
        gy,
        rot: def.rotatable ? ((rot % 4) + 4) % 4 : 0,
        flipX: def.flippable ? !!flipX : false,
        indestructible: false,
        ownerId: player.id
      };
      this.map.parts.push(piece);
      player.placed = true;
      this.partsVersion += 1;
      this.emit('place', { playerId: player.id, piece });
    }

    if (this.players.every((p) => p.placed)) {
      this.startCountdownPhase();
    }
    return true;
  }

  // ---------- Phase 3 & 4: Countdown & Platforming Run ----------

  startCountdownPhase() {
    this.clearTransientInputs();
    this.phase = 'countdown';
    this.phaseTimer = COUNTDOWN_DURATION;
    this.prepareRunWorld();
    this.emit('phase', { phase: 'countdown', round: this.round });
  }

  startRunPhase() {
    this.clearTransientInputs();
    this.prepareRunWorld();
    this.phase = 'run';
    this.phaseTimer = this.testMode ? 9999 : RUN_DURATION;
    this.emit('phase', { phase: 'run', round: this.round });
  }

  prepareRunWorld() {
    this.runTime = 0;
    this.windDir = 0;
    this.projectiles = [];
    this.partRuntime.clear();
    this.activeCoins = [];

    // Initialize part runtime states + compute Honey-Glue linkage to Moving Platforms!
    for (const p of this.map.parts) {
      this.partRuntime.set(p.id, {
        moverParentId: p.type === 'mover_3' ? p.id : null,
        ox: 0,
        oy: 0,
        vx: 0,
        vy: 0,
        crumbleState: 'solid', // 'solid' | 'shaking' | 'broken'
        crumbleTimer: 0,
        fireTimer: 0.7 + ((p.gx * 17 + p.gy * 31) % 10) * 0.08,
        flyState: 'open', // 'open' | 'windup' | 'closed' | 'cooldown'
        flyTimer: 0
      });
      if (p.type === 'coin') {
        this.activeCoins.push({
          id: `coin_${p.id}`,
          partId: p.id,
          x: (p.gx + 0.5) * TILE,
          y: (p.gy + 0.5) * TILE,
          taken: false,
          carrierId: null
        });
      }
    }

    this.computeHoneyGlueGroups();

    // Spawn all players staggered slightly around Start pad
    const baseX = (this.map.start.gx + 0.5) * TILE - PLAYER_W / 2;
    const baseY = (this.map.start.gy + 1) * TILE - PLAYER_H;
    this.players.forEach((p, idx) => {
      const spread = (idx - (this.players.length - 1) / 2) * 10;
      p.x = clamp(baseX + spread, TILE * 0.5, (this.map.cols - 1.5) * TILE);
      p.y = baseY;
      p.vx = 0;
      p.vy = 0;
      p.facing = this.map.goal.gx >= this.map.start.gx ? 1 : -1;
      p.onGround = false;
      p.surface = 'normal';
      p.carryVx = 0;
      p.carryVy = 0;
      p.coyoteTimer = 0;
      p.jumpBufferTimer = 0;
      p.wallDir = 0;
      p.wallHoney = false;
      p.alive = true;
      p.finished = false;
      p.finishOrder = 0;
      p.finishTime = 0;
      p.postMortem = false;
      p.deathTimer = 0;
      p.killedByOwnerId = null;
      p.killedByReason = '';
      p.coinsHeld = 0;
      p.dance = false;
    });
  }

  /**
   * Connects parts glued via `honey_2` (`gluesNeighbors`) to adjacent `mover_3` platforms via BFS
   * so glued saws, spikes, peashooters, coins, and blocks ride moving platforms smoothly!
   */
  computeHoneyGlueGroups() {
    const parts = this.map.parts;
    if (parts.length < 2) return;

    const cellLists = new Map();
    for (const p of parts) {
      cellLists.set(p.id, getPartOccupiedCells(p.type, p.gx, p.gy, p.rot, p.flipX));
    }

    const areGluedNeighbors = (a, b) => {
      const defA = PARTS_BY_ID[a.type];
      const defB = PARTS_BY_ID[b.type];
      if (!defA?.gluesNeighbors && !defB?.gluesNeighbors) return false;
      const ca = cellLists.get(a.id);
      const cb = cellLists.get(b.id);
      for (const c1 of ca) {
        for (const c2 of cb) {
          if (Math.abs(c1.gx - c2.gx) + Math.abs(c1.gy - c2.gy) === 1) return true;
        }
      }
      return false;
    };

    const movers = parts.filter((p) => p.type === 'mover_3');
    const visited = new Set(movers.map((m) => m.id));
    const queue = movers.map((m) => ({ part: m, rootId: m.id }));

    while (queue.length > 0) {
      const { part, rootId } = queue.shift();
      for (const other of parts) {
        if (visited.has(other.id)) continue;
        if (areGluedNeighbors(part, other)) {
          visited.add(other.id);
          const rt = this.partRuntime.get(other.id);
          if (rt) rt.moverParentId = rootId;
          queue.push({ part: other, rootId });
        }
      }
    }
  }

  // ---------- Main Fixed-Timestep Update ----------

  step(dt) {
    dt = Math.min(0.05, Math.max(0.001, dt));
    this.updateParticles(dt);

    if (this.phase === 'idle' || this.phase === 'gameover') return;

    if (this.phase === 'partybox') {
      this.phaseTimer -= dt;
      this.stepPartyBoxCursors(dt);
      if (this.phaseTimer <= 0) {
        this.startPlacePhase();
      }
      return;
    }

    if (this.phase === 'place') {
      this.phaseTimer -= dt;
      this.stepPlacementInputs();
      if (this.phaseTimer <= 0) {
        // Auto-place for anyone who hasn't placed yet if valid, otherwise skip
        for (const p of this.players) {
          if (!p.placed) {
            if (!this.tryPlacePlayerPart(p)) {
              p.placed = true;
            }
          }
        }
        this.startCountdownPhase();
      }
      return;
    }

    if (this.phase === 'countdown') {
      this.phaseTimer -= dt;
      this.updateDynamicWorld(0);
      if (this.phaseTimer <= 0) {
        this.phase = 'run';
        this.phaseTimer = this.testMode ? 9999 : RUN_DURATION;
        this.emit('phase', { phase: 'run', round: this.round });
      }
      return;
    }

    if (this.phase === 'run') {
      this.runTime += dt;
      if (!this.testMode) this.phaseTimer -= dt;

      this.updateDynamicWorld(dt);
      this.updateProjectiles(dt);
      const nowMs = Date.now();
      for (const p of this.players) {
        if (p.lastGuestStateAt && (nowMs - p.lastGuestStateAt) < 450) {
          // Guest is running buttery-smooth local 60Hz physics & streaming authoritative runner state
          p.animTime += dt;
          if (!p.alive && p.deathTimer > 0) p.deathTimer = Math.max(0, p.deathTimer - dt);
        } else {
          this.updateRunner(p, dt);
        }
      }
      this.updateCoins();

      if (this.testMode) {
        const tester = this.players[0];
        if (tester && (!tester.alive && tester.deathTimer <= 0 || tester.finished && tester.animTime > 1.0)) {
          this.prepareRunWorld();
        }
        return;
      }

      // End run when time expires OR everyone is either finished or dead (after post-mortem window!)
      const allSettled = this.players.every((p) => p.finished || (!p.alive && p.deathTimer <= 0));
      if (this.phaseTimer <= 0 || allSettled) {
        this.finishRunAndScore();
      }
      return;
    }

    if (this.phase === 'score') {
      this.phaseTimer -= dt;
      if (this.phaseTimer <= 0) {
        if (this.winnerIds.length > 0) {
          this.phase = 'gameover';
          this.emit('gameover', { winnerIds: this.winnerIds });
        } else {
          this.startNextRound();
        }
      }
    }
  }

  stepPartyBoxCursors(dt) {
    const speed = 0.72;
    for (const p of this.players) {
      if (p.pickedPart) continue;
      const inp = p.input;
      let dx = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      let dy = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
      if (dx !== 0 || dy !== 0) {
        const len = Math.hypot(dx, dy);
        p.boxCursorX = clamp(p.boxCursorX + (dx / len) * speed * dt, 0.05, 0.95);
        p.boxCursorY = clamp(p.boxCursorY + (dy / len) * speed * dt, 0.08, 0.92);
      }
      if (inp.actionPressed || inp.jumpPressed) {
        inp.actionPressed = false;
        inp.jumpPressed = false;
        this.tryGrabPartyBoxItem(p);
      }
    }
  }

  stepPlacementInputs() {
    for (const p of this.players) {
      if (p.placed) continue;
      const inp = p.input;
      if (inp.rotatePressed) {
        inp.rotatePressed = false;
        p.placeRot = (p.placeRot + 1) % 4;
      }
      if (inp.flipPressed) {
        inp.flipPressed = false;
        p.placeFlipX = !p.placeFlipX;
      }
      if (inp.actionPressed || inp.jumpPressed) {
        inp.actionPressed = false;
        inp.jumpPressed = false;
        this.tryPlacePlayerPart(p);
      }
    }
  }

  // ---------- Dynamic World: Movers, Waterwheel, Frost Wind, Traps ----------

  updateDynamicWorld(dt) {
    // 1. Frost wind gusts
    if (this.map.gimmicks.frostWind) {
      const cycle = this.runTime % 7.0;
      if (cycle >= 3.8 && cycle <= 6.5) {
        const gustIndex = Math.floor(this.runTime / 7.0);
        this.windDir = gustIndex % 2 === 0 ? 1 : -1;
      } else {
        this.windDir = 0;
      }
    } else {
      this.windDir = 0;
    }

    // 2. First update all root `mover_3` offsets & velocities
    const omega = 1.65;
    const amp = 2.0 * TILE;
    for (const p of this.map.parts) {
      if (p.type !== 'mover_3') continue;
      const rt = this.partRuntime.get(p.id);
      if (!rt) continue;
      const dirSign = p.flipX ? -1 : 1;
      const s = Math.sin(this.runTime * omega) * amp * dirSign;
      const ds = Math.cos(this.runTime * omega) * omega * amp * dirSign;
      const vertical = (p.rot % 2) === 1;
      rt.ox = vertical ? 0 : s;
      rt.oy = vertical ? s : 0;
      rt.vx = vertical ? 0 : ds;
      rt.vy = vertical ? ds : 0;
    }

    // 3. Propagate mover offset/velocity to honey-glued parts & update crumble / peashooter / flytrap
    for (const p of this.map.parts) {
      const rt = this.partRuntime.get(p.id);
      if (!rt) continue;
      if (rt.moverParentId && rt.moverParentId !== p.id) {
        const parentRt = this.partRuntime.get(rt.moverParentId);
        if (parentRt) {
          rt.ox = parentRt.ox;
          rt.oy = parentRt.oy;
          rt.vx = parentRt.vx;
          rt.vy = parentRt.vy;
        }
      }

      if (dt <= 0) continue;

      // Crumble timer
      if (p.type === 'crumble_2') {
        if (rt.crumbleState === 'shaking') {
          rt.crumbleTimer -= dt;
          if (rt.crumbleTimer <= 0) {
            rt.crumbleState = 'broken';
            rt.crumbleTimer = 2.8;
            this.spawnExplosionParticles((p.gx + 1) * TILE + rt.ox, (p.gy + 0.5) * TILE + rt.oy, '#8b5e3c', 10);
            this.emit('crumble', { gx: p.gx, gy: p.gy });
          }
        } else if (rt.crumbleState === 'broken') {
          rt.crumbleTimer -= dt;
          if (rt.crumbleTimer <= 0) {
            rt.crumbleState = 'solid';
          }
        }
      }

      // Peashooter firing
      if (p.type === 'peashooter') {
        rt.fireTimer -= dt;
        if (rt.fireTimer <= 0) {
          rt.fireTimer = 1.65;
          const [ux, uy] = getFacingVector(p.rot, false);
          const cx = (p.gx + 0.5) * TILE + rt.ox + ux * (TILE * 0.62);
          const cy = (p.gy + 0.5) * TILE + rt.oy + uy * (TILE * 0.62);
          this.projectiles.push({
            x: cx,
            y: cy,
            vx: ux * 430,
            vy: uy * 430,
            r: 7,
            ownerId: p.ownerId,
            ttl: 4.5
          });
          this.emit('shoot', { x: cx, y: cy });
        }
      }

      // Venus flytrap state machine
      if (p.type === 'flytrap') {
        const cx = (p.gx + 0.5) * TILE + rt.ox;
        const cy = (p.gy + 0.5) * TILE + rt.oy;
        if (rt.flyState === 'open') {
          const near = this.players.some(
            (pl) => pl.alive && !pl.finished && dist2(pl.x + PLAYER_W / 2, pl.y + PLAYER_H / 2, cx, cy) <= (TILE * 0.95) ** 2
          );
          if (near) {
            rt.flyState = 'windup';
            rt.flyTimer = 0.25;
          }
        } else if (rt.flyState === 'windup') {
          rt.flyTimer -= dt;
          if (rt.flyTimer <= 0) {
            rt.flyState = 'closed';
            rt.flyTimer = 0.85;
            this.emit('chomp', { x: cx, y: cy });
          }
        } else if (rt.flyState === 'closed') {
          rt.flyTimer -= dt;
          if (rt.flyTimer <= 0) {
            rt.flyState = 'cooldown';
            rt.flyTimer = 1.0;
          }
        } else if (rt.flyState === 'cooldown') {
          rt.flyTimer -= dt;
          if (rt.flyTimer <= 0) {
            rt.flyState = 'open';
          }
        }
      }
    }

    // Sync coin positions if glued to moving platforms
    for (const c of this.activeCoins) {
      if (c.taken) continue;
      const part = this.map.parts.find((p) => p.id === c.partId);
      const rt = part ? this.partRuntime.get(part.id) : null;
      if (part && rt) {
        c.x = (part.gx + 0.5) * TILE + rt.ox;
        c.y = (part.gy + 0.5) * TILE + rt.oy;
      }
    }
  }

  getWaterwheelPaddles() {
    const ww = this.map.gimmicks.waterwheel;
    if (!ww || !ww.enabled) return [];
    const cx = (ww.gx + 0.5) * TILE;
    const cy = (ww.gy + 0.5) * TILE;
    const R = ww.radiusTiles * TILE;
    const w = TILE * 2.4;
    const h = 16;
    const paddles = [];
    for (let k = 0; k < 4; k++) {
      const a = this.runTime * ww.speed + (k * Math.PI) / 2;
      const px = cx + Math.cos(a) * R;
      const py = cy + Math.sin(a) * R;
      const vx = -Math.sin(a) * R * ww.speed;
      const vy = Math.cos(a) * R * ww.speed;
      paddles.push({
        x: px - w / 2,
        y: py - h / 2,
        w,
        h,
        vx,
        vy,
        oneWay: true,
        surface: 'normal'
      });
    }
    return paddles;
  }

  getPendulumHazard() {
    const pd = this.map.gimmicks.pendulum;
    if (!pd || !pd.enabled) return null;
    const px = (pd.gx + 0.5) * TILE;
    const py = (pd.gy + 0.5) * TILE;
    const L = pd.lengthTiles * TILE;
    const theta = Math.sin(this.runTime * pd.speed) * 0.86;
    return {
      pivotX: px,
      pivotY: py,
      ballX: px + Math.sin(theta) * L,
      ballY: py + Math.cos(theta) * L,
      r: TILE * 0.78
    };
  }

  collectColliders() {
    const solids = [];
    const oneWays = [];

    for (const t of this.map.terrain) {
      solids.push({
        x: t.gx * TILE,
        y: t.gy * TILE,
        w: TILE,
        h: TILE,
        vx: 0,
        vy: 0,
        surface: t.surface || 'normal',
        partId: null
      });
    }

    if (this.map.gimmicks.floorHazard === 'solid') {
      solids.push({
        x: 0,
        y: (this.map.rows - 1) * TILE,
        w: this.map.cols * TILE,
        h: TILE * 2,
        vx: 0,
        vy: 0,
        surface: 'normal',
        partId: null
      });
    }

    for (const p of this.map.parts) {
      const def = PARTS_BY_ID[p.type];
      if (!def) continue;
      const rt = this.partRuntime.get(p.id) || { ox: 0, oy: 0, vx: 0, vy: 0, crumbleState: 'solid' };
      if (p.type === 'crumble_2' && rt.crumbleState === 'broken') continue;

      if (def.solid) {
        const cells = getPartOccupiedCells(def, p.gx, p.gy, p.rot, p.flipX);
        let surf = def.surface || 'normal';
        for (const c of cells) {
          solids.push({
            x: c.gx * TILE + rt.ox,
            y: c.gy * TILE + rt.oy,
            w: TILE,
            h: TILE,
            vx: rt.vx,
            vy: rt.vy,
            surface: surf,
            conveyorDir: p.flipX ? -1 : 1,
            partId: p.id,
            partType: p.type
          });
        }
      } else if (def.oneWay) {
        const cells = getPartOccupiedCells(def, p.gx, p.gy, p.rot, p.flipX);
        for (const c of cells) {
          oneWays.push({
            x: c.gx * TILE + rt.ox,
            y: c.gy * TILE + rt.oy,
            w: TILE,
            h: 14,
            vx: rt.vx,
            vy: rt.vy,
            surface: 'normal'
          });
        }
      }
    }

    for (const pad of this.getWaterwheelPaddles()) {
      oneWays.push(pad);
    }

    return { solids, oneWays };
  }

  // ---------- Projectiles ----------

  updateProjectiles(dt) {
    if (this.projectiles.length === 0) return;
    const { solids } = this.collectColliders();
    const maxW = this.map.cols * TILE;
    const maxH = this.map.rows * TILE;

    const alive = [];
    for (const pr of this.projectiles) {
      pr.ttl -= dt;
      if (pr.ttl <= 0) continue;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;
      if (pr.x < -40 || pr.x > maxW + 40 || pr.y < -40 || pr.y > maxH + 40) continue;

      let hitWall = false;
      for (const s of solids) {
        if (circleRectOverlap(pr.x, pr.y, pr.r * 0.7, s.x, s.y, s.w, s.h)) {
          // Don't collide with own launcher cell immediately on spawn
          if (pr.ttl > 4.35 && s.partType === 'peashooter') continue;
          hitWall = true;
          break;
        }
      }
      if (hitWall) {
        this.spawnExplosionParticles(pr.x, pr.y, '#a3e635', 5);
        continue;
      }

      let hitPlayer = false;
      for (const pl of this.players) {
        if (!pl.alive || pl.finished) continue;
        if (circleRectOverlap(pr.x, pr.y, pr.r, pl.x, pl.y, PLAYER_W, PLAYER_H)) {
          this.killPlayer(pl, pr.ownerId, 'Erbsen-Armbrust', pr.vx * 0.55, -240);
          hitPlayer = true;
          break;
        }
      }
      if (!hitPlayer) alive.push(pr);
    }
    this.projectiles = alive;
  }

  // ---------- Runner Movement, Wall-Jump, Traps & Goal ----------

  updateRunner(p, dt) {
    p.animTime += dt;
    if (p.finished) return;

    // Dead ragdoll post-mortem trajectory!
    if (!p.alive) {
      if (p.deathTimer > 0) {
        p.deathTimer -= dt;
        p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * 0.85 * dt);
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.pow(0.45, dt);
        // Check Post-Mortem Goal touch!
        if (!p.postMortem && this.touchesGoal(p)) {
          p.postMortem = true;
          this.emit('postmortem', { playerId: p.id });
        }
      }
      return;
    }

    const inp = p.input;
    if (inp.jumpPressed) {
      p.jumpBufferTimer = JUMP_BUFFER_TIME;
      inp.jumpPressed = false;
    } else {
      p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
    }

    const { solids, oneWays } = this.collectColliders();

    // Apply carry displacement from moving platform stood upon last frame
    if (p.onGround && (p.carryVx !== 0 || p.carryVy !== 0)) {
      p.x += p.carryVx * dt;
      p.y += p.carryVy * dt;
    }

    // Horizontal acceleration
    const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
    if (moveDir !== 0) p.facing = moveDir;

    let maxSpd = inp.sprint ? SPRINT_SPEED : RUN_SPEED;
    if (p.onGround && p.surface === 'honey') maxSpd = HONEY_SPEED;
    if (p.onGround && p.surface === 'ice') maxSpd *= 1.18;

    const accel = !p.onGround ? AIR_ACCEL : (p.surface === 'ice' ? ICE_ACCEL : GROUND_ACCEL);
    const decel = !p.onGround ? 380 : (p.surface === 'ice' ? ICE_DECEL : (p.surface === 'honey' ? HONEY_DECEL : GROUND_DECEL));

    if (moveDir !== 0) {
      const targetVx = moveDir * maxSpd;
      if (p.vx < targetVx) p.vx = Math.min(targetVx, p.vx + accel * dt);
      else if (p.vx > targetVx) p.vx = Math.max(targetVx, p.vx - accel * dt);
    } else {
      if (p.vx > 0) p.vx = Math.max(0, p.vx - decel * dt);
      else if (p.vx < 0) p.vx = Math.min(0, p.vx + decel * dt);
    }

    // Frost wind force
    if (this.windDir !== 0 && (!p.onGround || p.surface === 'ice')) {
      p.vx += this.windDir * 310 * dt;
    }

    // Black Hole gravitational pull!
    for (const part of this.map.parts) {
      if (part.type !== 'blackhole') continue;
      const rt = this.partRuntime.get(part.id) || { ox: 0, oy: 0 };
      const bx = (part.gx + 0.5) * TILE + rt.ox;
      const by = (part.gy + 0.5) * TILE + rt.oy;
      const cx = p.x + PLAYER_W / 2;
      const cy = p.y + PLAYER_H / 2;
      const dx = bx - cx;
      const dy = by - cy;
      const d = Math.hypot(dx, dy);
      const pullRadius = TILE * 4.35;
      if (d > 4 && d < pullRadius) {
        const strength = (1 - d / pullRadius) * 1120;
        p.vx += (dx / d) * strength * dt;
        p.vy += (dy / d) * strength * dt;
      }
    }

    // Gravity & Wall-Slide cap
    p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * dt);
    if (!p.onGround && p.wallDir !== 0 && p.vy > 0 && (moveDir === p.wallDir || p.wallHoney)) {
      const slideCap = p.wallHoney ? HONEY_WALL_SLIDE_VY : WALL_SLIDE_MAX_VY;
      if (p.vy > slideCap) p.vy = slideCap;
    }

    // Jump / Wall-Jump execution
    if (p.jumpBufferTimer > 0) {
      if (p.coyoteTimer > 0) {
        p.vy = (p.surface === 'honey' ? JUMP_VY * 0.84 : JUMP_VY);
        p.onGround = false;
        p.coyoteTimer = 0;
        p.jumpBufferTimer = 0;
        p.jumpHeld = true;
        this.emit('jump', { playerId: p.id, x: p.x, y: p.y });
      } else if (p.wallDir !== 0) {
        p.vx = -p.wallDir * WALL_JUMP_VX;
        p.vy = WALL_JUMP_VY;
        p.facing = -p.wallDir;
        p.wallDir = 0;
        p.jumpBufferTimer = 0;
        p.jumpHeld = true;
        this.emit('walljump', { playerId: p.id, x: p.x, y: p.y });
      }
    }

    // Variable jump height (short hop on release)
    if (p.jumpHeld && !inp.jump && p.vy < -220) {
      p.vy *= 0.56;
      p.jumpHeld = false;
    }

    // ---- Move X & Collide ----
    const conveyorBoost = (p.onGround && p.surface === 'conveyor') ? p.conveyorSpeed || 0 : 0;
    p.x += (p.vx + conveyorBoost) * dt;
    p.wallDir = 0;
    p.wallHoney = false;

    for (const s of solids) {
      if (aabbOverlap(p.x, p.y + 2, PLAYER_W, PLAYER_H - 4, s.x, s.y, s.w, s.h)) {
        if (p.x + PLAYER_W / 2 < s.x + s.w / 2) {
          p.x = s.x - PLAYER_W;
          p.wallDir = 1;
        } else {
          p.x = s.x + s.w;
          p.wallDir = -1;
        }
        if (s.surface === 'honey') p.wallHoney = true;
        p.vx = 0;
      }
    }

    // Keep within horizontal world bounds
    const worldW = this.map.cols * TILE;
    if (p.x < 0) { p.x = 0; p.vx = 0; }
    if (p.x + PLAYER_W > worldW) { p.x = worldW - PLAYER_W; p.vx = 0; }

    // Also detect adjacent wall within 2px for effortless wall-jumps!
    if (!p.onGround && p.wallDir === 0) {
      for (const s of solids) {
        if (p.y + PLAYER_H - 4 > s.y && p.y + 4 < s.y + s.h) {
          if (Math.abs((p.x + PLAYER_W) - s.x) <= 2.5) {
            p.wallDir = 1;
            if (s.surface === 'honey') p.wallHoney = true;
            break;
          }
          if (Math.abs(p.x - (s.x + s.w)) <= 2.5) {
            p.wallDir = -1;
            if (s.surface === 'honey') p.wallHoney = true;
            break;
          }
        }
      }
    }

    // ---- Move Y & Collide ----
    const prevBottom = p.y + PLAYER_H;
    p.y += p.vy * dt;
    let landed = false;
    p.carryVx = 0;
    p.carryVy = 0;
    p.conveyorSpeed = 0;

    for (const s of solids) {
      if (aabbOverlap(p.x + 2, p.y, PLAYER_W - 4, PLAYER_H, s.x, s.y, s.w, s.h)) {
        if (p.vy >= 0 && prevBottom <= s.y + 18) {
          p.y = s.y - PLAYER_H;
          p.vy = 0;
          landed = true;
          p.surface = s.surface || 'normal';
          p.carryVx = s.vx || 0;
          p.carryVy = s.vy || 0;
          if (s.surface === 'conveyor') {
            p.conveyorSpeed = (s.conveyorDir || 1) * 175;
          }
          if (s.partType === 'crumble_2' && s.partId) {
            const rt = this.partRuntime.get(s.partId);
            if (rt && rt.crumbleState === 'solid') {
              rt.crumbleState = 'shaking';
              rt.crumbleTimer = 0.55;
            }
          }
        } else if (p.vy < 0 && p.y >= s.y + s.h - 18) {
          p.y = s.y + s.h;
          p.vy = 0;
        }
      }
    }

    // One-way platforms (drop through when holding Down)
    if (!landed && p.vy >= 0 && !inp.down) {
      for (const ow of oneWays) {
        if (
          p.x + PLAYER_W - 2 > ow.x &&
          p.x + 2 < ow.x + ow.w &&
          prevBottom <= ow.y + 12 &&
          p.y + PLAYER_H >= ow.y &&
          p.y + PLAYER_H <= ow.y + ow.h + 14
        ) {
          p.y = ow.y - PLAYER_H;
          p.vy = 0;
          landed = true;
          p.surface = ow.surface || 'normal';
          p.carryVx = ow.vx || 0;
          p.carryVy = ow.vy || 0;
          break;
        }
      }
    }

    p.onGround = landed;
    if (landed) {
      p.coyoteTimer = COYOTE_TIME;
      p.jumpHeld = false;
    } else {
      p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    }

    // ---- Helpers & Traps Checks ----
    this.checkSpringsAndTraps(p);
    if (!p.alive) return;

    // ---- Goal Check ----
    if (this.touchesGoal(p)) {
      p.finished = true;
      p.dance = true;
      const currentFinishers = this.players.filter((x) => x.finished).length;
      p.finishOrder = currentFinishers;
      p.finishTime = this.runTime;
      this.spawnExplosionParticles(p.x + PLAYER_W / 2, p.y + PLAYER_H / 2, '#cde291', 18);
      this.emit('goal', { playerId: p.id, order: p.finishOrder });
    }
  }

  touchesGoal(p) {
    const gx = this.map.goal.gx * TILE - 6;
    const gy = (this.map.goal.gy - 1) * TILE;
    return aabbOverlap(p.x, p.y, PLAYER_W, PLAYER_H, gx, gy, TILE + 12, TILE * 2);
  }

  checkSpringsAndTraps(p) {
    const cx = p.x + PLAYER_W / 2;
    const cy = p.y + PLAYER_H / 2;

    // 1. World floor hazards
    const worldH = this.map.rows * TILE;
    if (this.map.gimmicks.floorHazard === 'lava' && p.y + PLAYER_H >= worldH - TILE * 0.72) {
      this.killPlayer(p, null, 'Schmelzofen-Glut', p.vx * 0.3, -420);
      return;
    }
    if (p.y > worldH + 42) {
      this.killPlayer(p, null, this.map.gimmicks.floorHazard === 'water' ? 'Mühlbach' : 'Abgrund', 0, -200);
      return;
    }

    // 2. Swinging Pendulum gimmick
    const pend = this.getPendulumHazard();
    if (pend && circleRectOverlap(pend.ballX, pend.ballY, pend.r * 0.88, p.x, p.y, PLAYER_W, PLAYER_H)) {
      const pushX = cx >= pend.ballX ? 340 : -340;
      this.killPlayer(p, null, 'Abriss-Pendel', pushX, -320);
      return;
    }

    // 3. Placed parts (springs & traps)
    for (const part of this.map.parts) {
      const rt = this.partRuntime.get(part.id) || { ox: 0, oy: 0 };

      if (part.type === 'spring') {
        const sx = part.gx * TILE + rt.ox + 4;
        const sy = part.gy * TILE + rt.oy + 4;
        if (aabbOverlap(p.x, p.y, PLAYER_W, PLAYER_H, sx, sy, TILE - 8, TILE - 8)) {
          const [ux, uy] = getFacingVector(part.rot, true);
          if (uy < 0) {
            p.vy = -SPRING_POWER;
          } else if (uy > 0) {
            p.vy = SPRING_POWER * 0.85;
          } else {
            p.vx = ux * SPRING_POWER * 0.92;
            p.vy = -290;
          }
          p.onGround = false;
          p.coyoteTimer = 0;
          this.emit('spring', { playerId: p.id, x: sx, y: sy });
        }
        continue;
      }

      if (part.type === 'spikes_2') {
        const cells = getPartOccupiedCells(part.type, part.gx, part.gy, part.rot, part.flipX);
        for (const c of cells) {
          const rx = c.gx * TILE + rt.ox + 6;
          const ry = c.gy * TILE + rt.oy + 8;
          if (aabbOverlap(p.x + 2, p.y + 2, PLAYER_W - 4, PLAYER_H - 4, rx, ry, TILE - 12, TILE - 12)) {
            this.killPlayer(p, part.ownerId, 'Dornenranke', -p.facing * 180, -310);
            return;
          }
        }
        continue;
      }

      if (part.type === 'saw') {
        const sx = (part.gx + 0.5) * TILE + rt.ox;
        const sy = (part.gy + 0.5) * TILE + rt.oy;
        if (circleRectOverlap(sx, sy, TILE * 0.62, p.x + 2, p.y + 2, PLAYER_W - 4, PLAYER_H - 4)) {
          const pushX = cx >= sx ? 320 : -320;
          this.killPlayer(p, part.ownerId, 'Kreissäge', pushX, -350);
          return;
        }
        continue;
      }

      if (part.type === 'rail_saw') {
        const cells = getPartOccupiedCells(part.type, part.gx, part.gy, part.rot, part.flipX);
        const c0 = cells[0];
        const cLast = cells[cells.length - 1];
        const t = 0.5 + 0.5 * Math.sin(this.runTime * 2.5 * (part.flipX ? -1 : 1));
        const sx = ((c0.gx + (cLast.gx - c0.gx) * t) + 0.5) * TILE + rt.ox;
        const sy = ((c0.gy + (cLast.gy - c0.gy) * t) + 0.5) * TILE + rt.oy;
        if (circleRectOverlap(sx, sy, TILE * 0.58, p.x + 2, p.y + 2, PLAYER_W - 4, PLAYER_H - 4)) {
          const pushX = cx >= sx ? 320 : -320;
          this.killPlayer(p, part.ownerId, 'Schienensäge', pushX, -340);
          return;
        }
        continue;
      }

      if (part.type === 'rotator') {
        const hx = (part.gx + 0.5) * TILE + rt.ox;
        const hy = (part.gy + 0.5) * TILE + rt.oy;
        const angle = this.runTime * 2.15 * (part.flipX ? -1 : 1);
        for (let step = 1; step <= 4; step++) {
          const dist = step * TILE * 0.74;
          const fx = hx + Math.cos(angle) * dist;
          const fy = hy + Math.sin(angle) * dist;
          if (circleRectOverlap(fx, fy, 11, p.x + 2, p.y + 2, PLAYER_W - 4, PLAYER_H - 4)) {
            this.killPlayer(p, part.ownerId, 'Feuer-Drehbalken', Math.cos(angle + 1.5) * 290, -320);
            return;
          }
        }
        continue;
      }

      if (part.type === 'blackhole') {
        const bx = (part.gx + 0.5) * TILE + rt.ox;
        const by = (part.gy + 0.5) * TILE + rt.oy;
        if (circleRectOverlap(bx, by, TILE * 0.44, p.x + 3, p.y + 3, PLAYER_W - 6, PLAYER_H - 6)) {
          this.killPlayer(p, part.ownerId, 'Schwarzes Loch', 0, 0);
          p.deathTimer = 0; // Swallowed into event horizon!
          return;
        }
        continue;
      }

      if (part.type === 'flytrap' && rt.flyState === 'closed') {
        const fx = (part.gx + 0.5) * TILE + rt.ox;
        const fy = (part.gy + 0.5) * TILE + rt.oy;
        if (circleRectOverlap(fx, fy, TILE * 0.56, p.x + 2, p.y + 2, PLAYER_W - 4, PLAYER_H - 4)) {
          this.killPlayer(p, part.ownerId, 'Venusfliegenfalle', 0, -240);
          return;
        }
      }
    }
  }

  killPlayer(p, killerOwnerId, reason, knockVx = 0, knockVy = -260) {
    if (!p.alive || p.finished) return;
    p.alive = false;
    p.killedByOwnerId = killerOwnerId || null;
    p.killedByReason = reason || 'Falle';
    p.vx = knockVx;
    p.vy = knockVy;
    p.deathTimer = POST_MORTEM_WINDOW;

    // Drop held coins back into the arena so another runner can still snatch them!
    if (p.coinsHeld > 0) {
      for (const c of this.activeCoins) {
        if (c.carrierId === p.id) {
          c.taken = false;
          c.carrierId = null;
          c.x = p.x + PLAYER_W / 2;
          c.y = Math.max(TILE, p.y - 10);
        }
      }
      p.coinsHeld = 0;
    }

    this.spawnExplosionParticles(p.x + PLAYER_W / 2, p.y + PLAYER_H / 2, p.color, 18);
    this.emit('death', { playerId: p.id, killerOwnerId, reason });
  }

  updateCoins() {
    for (const c of this.activeCoins) {
      if (c.taken) continue;
      for (const p of this.players) {
        if (!p.alive || p.finished) continue;
        if (circleRectOverlap(c.x, c.y, 16, p.x, p.y, PLAYER_W, PLAYER_H)) {
          c.taken = true;
          c.carrierId = p.id;
          p.coinsHeld += 1;
          this.spawnExplosionParticles(c.x, c.y, '#facc15', 12);
          this.emit('coin', { playerId: p.id, x: c.x, y: c.y });
          break;
        }
      }
    }
  }

  // ---------- Phase 5: Authentic Ultimate Chicken Horse Scoring ----------

  finishRunAndScore() {
    this.phase = 'score';
    this.phaseTimer = SCORE_DURATION;

    const totalPlayers = this.players.length;
    const finishers = this.players
      .filter((p) => p.finished)
      .sort((a, b) => (a.finishOrder || 99) - (b.finishOrder || 99));

    const tooEasy = totalPlayers >= 2 && finishers.length === totalPlayers;
    const nobodyMadeIt = finishers.length === 0;

    // Track consecutive rounds where nobody made it -> increases Bomb probability!
    if (nobodyMadeIt) {
      this.noWinnerStreak += 1;
    } else {
      this.noWinnerStreak = 0;
    }

    const maxScoreBefore = this.players.reduce((m, p) => Math.max(m, p.score), 0);

    // Count trap kills per owner (excluding suicides)
    const trapKillsByOwner = new Map();
    for (const victim of this.players) {
      if (!victim.alive && victim.killedByOwnerId && victim.killedByOwnerId !== victim.id) {
        trapKillsByOwner.set(victim.killedByOwnerId, (trapKillsByOwner.get(victim.killedByOwnerId) || 0) + 1);
      }
    }

    const breakdown = {};
    for (const p of this.players) {
      const awards = [];
      const scoreBefore = p.score;

      // Authentic strict rule: if EVERYONE makes it ("Too Easy") OR NOBODY makes it,
      // NOBODY receives ANY points (no trap kills, no post-mortem, no coins)!
      if (!tooEasy && !nobodyMadeIt) {
        if (p.finished) {
          awards.push({ key: 'goal', label: 'Ziel', pts: 2, color: '#4ade80' });
          if (p.finishOrder === 1 && totalPlayers >= 2) {
            if (finishers.length === 1) {
              awards.push({ key: 'solo', label: 'Solo!', pts: 2, color: '#fbbf24' });
            } else {
              awards.push({ key: 'first', label: 'Erster', pts: 1, color: '#38bdf8' });
            }
          }
          if (p.coinsHeld > 0) {
            awards.push({ key: 'coin', label: 'Münze', pts: p.coinsHeld, color: '#facc15' });
          }
          if (totalPlayers >= 2 && maxScoreBefore - scoreBefore >= 4) {
            awards.push({ key: 'comeback', label: 'Aufholjagd', pts: 1, color: '#c084fc' });
          }
        }

        const kills = Math.min(2, trapKillsByOwner.get(p.id) || 0);
        if (kills > 0) {
          awards.push({ key: 'trap', label: kills > 1 ? `Fallen ×${kills}` : 'Falle', pts: kills, color: '#fb7185' });
        }

        if (!p.finished && p.postMortem) {
          awards.push({ key: 'postmortem', label: 'Post-Mortem!', pts: 1, color: '#2dd4bf' });
        }
      }

      const gained = awards.reduce((s, a) => s + a.pts, 0);
      p.score += gained;
      breakdown[p.id] = {
        playerId: p.id,
        scoreBefore,
        gained,
        scoreAfter: p.score,
        awards
      };
    }

    let banner = 'Punkte-Abrechnung!';
    let bannerSub = '';
    if (tooEasy) {
      banner = 'ZU EINFACH!';
      bannerSub = 'Alle haben das Ziel erreicht – 0 Punkte für alle! Baut mehr Fallen!';
    } else if (nobodyMadeIt) {
      const nextChancePct = Math.round(this.getBombSpawnChance() * 100);
      banner = 'NIEMAND IM ZIEL!';
      bannerSub = nextChancePct > 0
        ? `Keiner hat das Ziel erreicht – 0 Punkte für alle! Bomben-Chance nächste Runde: ${nextChancePct}%`
        : 'Keiner hat das Ziel erreicht – 0 Punkte für alle!';
    } else if (finishers.length === 1 && totalPlayers >= 2) {
      banner = `${finishers[0].name} schafft es SOLO!`;
      bannerSub = 'Alle anderen sind gescheitert – massiver Punkteschub!';
    } else {
      banner = `${finishers.length} von ${totalPlayers} im Ziel!`;
      bannerSub = `${finishers[0].name} war am schnellsten an der Fahne.`;
    }

    this.roundResult = {
      round: this.round,
      tooEasy,
      nobodyMadeIt,
      banner,
      bannerSub,
      breakdown
    };

    // Check Victory (with tie-break sudden death if 2+ players tied at >= winScore!)
    const topScore = this.players.reduce((m, p) => Math.max(m, p.score), 0);
    if (topScore >= this.winScore || this.round >= this.maxRounds) {
      const leaders = this.players.filter((p) => p.score === topScore && p.score > 0);
      if (leaders.length === 1 || this.round >= this.maxRounds) {
        this.winnerIds = leaders.length > 0 ? leaders.map((l) => l.id) : [this.players[0]?.id].filter(Boolean);
      } else if (leaders.length > 1) {
        this.roundResult.bannerSub = 'Gleichstand an der Spitze – Nächste Runde ist SUDDEN DEATH!';
      }
    }

    this.emit('score', { roundResult: this.roundResult });
  }

  // ---------- Particles ----------

  spawnExplosionParticles(x, y, color, count = 14) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 60 + Math.random() * 240;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd - 60,
        size: 3 + Math.random() * 4,
        color,
        life: 0.35 + Math.random() * 0.35,
        maxLife: 0.7
      });
    }
  }

  updateParticles(dt) {
    if (this.particles.length === 0) return;
    const next = [];
    for (const pt of this.particles) {
      pt.life -= dt;
      if (pt.life <= 0) continue;
      pt.vy += 520 * dt;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      next.push(pt);
    }
    this.particles = next;
  }

  // ---------- Local Client 60Hz Simulation & Smooth Remote Interpolation ----------

  /**
   * Runs full 60Hz local physics for the non-host's own player + smooth interpolation
   * for all remote players so non-host clients NEVER stutter or rubberband!
   */
  stepLocalClient(dt, localPlayerId) {
    dt = Math.min(0.05, Math.max(0.001, dt));
    this.updateParticles(dt);

    if (this.phase === 'partybox') {
      const me = this.players.find((p) => p.id === localPlayerId);
      if (me && !me.pickedPart) {
        const inp = me.input;
        let dx = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
        let dy = (inp.down ? 1 : 0) - (inp.up ? 1 : 0);
        if (dx !== 0 || dy !== 0) {
          const len = Math.hypot(dx, dy);
          me.boxCursorX = clamp(me.boxCursorX + (dx / len) * 0.72 * dt, 0.05, 0.95);
          me.boxCursorY = clamp(me.boxCursorY + (dy / len) * 0.72 * dt, 0.08, 0.92);
        }
      }
      // Smooth remote cursors
      const alpha = 1 - Math.exp(-16 * dt);
      for (const p of this.players) {
        if (p.id === localPlayerId || !p.hasNetTarget) continue;
        p.boxCursorX += (p.netTargetCx - p.boxCursorX) * alpha;
        p.boxCursorY += (p.netTargetCy - p.boxCursorY) * alpha;
      }
      return;
    }

    if (this.phase === 'countdown') {
      this.phaseTimer = Math.max(0, this.phaseTimer - dt);
      this.updateDynamicWorld(0);
      return;
    }

    if (this.phase === 'run') {
      this.runTime += dt;
      this.phaseTimer = Math.max(0, this.phaseTimer - dt);
      this.updateDynamicWorld(dt);
      this.updateProjectiles(dt);

      const me = this.players.find((p) => p.id === localPlayerId);
      if (me) {
        this.updateRunner(me, dt);
      }
      this.updateCoins();

      // Smoothly interpolate & velocity-predict all remote players at 60Hz!
      const posAlpha = 1 - Math.exp(-18 * dt);
      for (const p of this.players) {
        if (p.id === localPlayerId) continue;
        p.animTime += dt;
        if (!p.hasNetTarget) continue;
        // Extrapolate target gently by its velocity for fluid motion between snapshots
        p.netTargetX += p.netTargetVx * dt * 0.65;
        p.netTargetY += p.netTargetVy * dt * 0.65;
        if (dist2(p.x, p.y, p.netTargetX, p.netTargetY) > 220 * 220) {
          p.x = p.netTargetX;
          p.y = p.netTargetY;
        } else {
          p.x += (p.netTargetX - p.x) * posAlpha;
          p.y += (p.netTargetY - p.y) * posAlpha;
        }
      }
      return;
    }

    if (this.phase === 'score') {
      this.phaseTimer = Math.max(0, this.phaseTimer - dt);
    }
  }

  /**
   * Called on the Host when a guest sends its locally-simulated runner state (`st` packet).
   * Accepting guest-authoritative position/velocity/goal/death eliminates rubberbanding!
   */
  applyGuestRunnerState(guestId, st) {
    if (this.phase !== 'run' || !st) return;
    const p = this.players.find((x) => x.id === guestId);
    if (!p) return;
    p.lastGuestStateAt = Date.now();

    const maxW = this.map.cols * TILE;
    const maxH = this.map.rows * TILE + 120;
    if (typeof st.x === 'number' && Number.isFinite(st.x)) p.x = clamp(st.x, 0, maxW - PLAYER_W);
    if (typeof st.y === 'number' && Number.isFinite(st.y)) p.y = clamp(st.y, -120, maxH);
    if (typeof st.vx === 'number' && Number.isFinite(st.vx)) p.vx = clamp(st.vx, -1200, 1200);
    if (typeof st.vy === 'number' && Number.isFinite(st.vy)) p.vy = clamp(st.vy, -1200, 1200);
    if (st.fc === 1 || st.fc === -1) p.facing = st.fc;
    p.onGround = !!st.og;
    if (typeof st.wd === 'number') p.wallDir = st.wd;

    // Guest collected a coin locally
    if (Number.isInteger(st.ch) && st.ch > p.coinsHeld) {
      p.coinsHeld = st.ch;
    }

    // Guest died locally
    if (p.alive && !p.finished && st.al === 0) {
      this.killPlayer(p, st.ko || null, st.kr || 'Falle', p.vx, p.vy);
    }

    // Guest reached post-mortem locally
    if (!p.alive && !p.postMortem && st.pm === 1) {
      p.postMortem = true;
      this.emit('postmortem', { playerId: p.id });
    }

    // Guest reached goal locally
    if (p.alive && !p.finished && st.fn === 1) {
      p.finished = true;
      p.dance = true;
      const currentFinishers = this.players.filter((x) => x.finished).length;
      p.finishOrder = currentFinishers;
      p.finishTime = this.runTime;
      this.spawnExplosionParticles(p.x + PLAYER_W / 2, p.y + PLAYER_H / 2, '#cde291', 18);
      this.emit('goal', { playerId: p.id, order: p.finishOrder });
    }
  }

  // ---------- Network Snapshot Serialization (Host <-> up to 5 Guests) ----------

  exportSnapshot(includeParts = true) {
    return {
      ph: this.phase,
      pt: Number(this.phaseTimer.toFixed(2)),
      rd: this.round,
      rt: Number(this.runTime.toFixed(3)),
      wd: this.windDir,
      ns: this.noWinnerStreak,
      pv: this.partsVersion,
      bx: this.phase === 'partybox' ? this.partyBoxItems : undefined,
      mp: includeParts ? this.map.parts : undefined,
      cn: this.phase === 'run' ? this.activeCoins.map((c) => ({ id: c.id, x: Math.round(c.x), y: Math.round(c.y), t: c.taken ? 1 : 0 })) : undefined,
      pr: this.phase === 'run' && this.projectiles.length > 0 ? this.projectiles.map((p) => [Math.round(p.x), Math.round(p.y), Math.round(p.vx), Math.round(p.vy)]) : undefined,
      cr: this.phase === 'run'
        ? Array.from(this.partRuntime.entries())
            .filter(([, v]) => v.crumbleState !== 'solid' || v.flyState !== 'open')
            .map(([id, v]) => [id, v.crumbleState, v.flyState])
        : undefined,
      rr: this.phase === 'score' ? this.roundResult : undefined,
      wn: this.winnerIds,
      pl: this.players.map((p) => ({
        id: p.id,
        sc: p.score,
        cx: Number(p.boxCursorX.toFixed(3)),
        cy: Number(p.boxCursorY.toFixed(3)),
        pp: p.pickedPart,
        gx: p.placeGx,
        gy: p.placeGy,
        ro: p.placeRot,
        fl: p.placeFlipX ? 1 : 0,
        pd: p.placed ? 1 : 0,
        x: Number(p.x.toFixed(1)),
        y: Number(p.y.toFixed(1)),
        vx: Math.round(p.vx),
        vy: Math.round(p.vy),
        fc: p.facing,
        og: p.onGround ? 1 : 0,
        wd: p.wallDir,
        al: p.alive ? 1 : 0,
        fn: p.finished ? 1 : 0,
        fo: p.finishOrder,
        pm: p.postMortem ? 1 : 0,
        ch: p.coinsHeld
      }))
    };
  }

  applySnapshot(snap, localPlayerId = null) {
    if (!snap) return;
    const prevPhase = this.phase;
    const prevRound = this.round;
    const phaseChanged = prevPhase !== snap.ph || prevRound !== snap.rd;

    this.phase = snap.ph;
    this.phaseTimer = snap.pt;
    this.round = snap.rd;
    if (typeof snap.ns === 'number') this.noWinnerStreak = snap.ns;
    this.windDir = snap.wd || 0;

    if (phaseChanged) {
      this.clearTransientInputs();
    }

    // Soft clock sync for runTime so moving platforms/waterwheels never jump/stutter!
    if (typeof snap.rt === 'number') {
      if (phaseChanged || Math.abs(snap.rt - this.runTime) > 0.35) {
        this.runTime = snap.rt;
      } else {
        this.runTime += (snap.rt - this.runTime) * 0.15;
      }
    }

    if (Array.isArray(snap.bx)) this.partyBoxItems = snap.bx;
    if (Array.isArray(snap.mp)) {
      this.map.parts = snap.mp;
      if (typeof snap.pv === 'number') this.partsVersion = snap.pv;
      if (this.phase === 'countdown' && prevPhase !== 'countdown') {
        this.prepareRunWorld();
      }
    }
    if ((prevPhase !== 'run' && this.phase === 'run') || (this.phase === 'run' && this.partRuntime.size === 0)) {
      this.prepareRunWorld();
    }
    this.updateDynamicWorld(0);

    if (Array.isArray(snap.cn)) {
      this.activeCoins = snap.cn.map((c) => ({ id: c.id, x: c.x, y: c.y, taken: !!c.t }));
    }
    if (Array.isArray(snap.pr)) {
      this.projectiles = snap.pr.map(([x, y, vx, vy]) => ({ x, y, vx, vy, r: 7, ttl: 2 }));
    } else if (this.phase !== 'run') {
      this.projectiles = [];
    }
    if (Array.isArray(snap.cr)) {
      for (const [id, cs, fs] of snap.cr) {
        const rt = this.partRuntime.get(id);
        if (rt) {
          rt.crumbleState = cs;
          rt.flyState = fs;
        }
      }
    }
    if (snap.rr) this.roundResult = snap.rr;
    if (Array.isArray(snap.wn)) this.winnerIds = snap.wn;

    if (Array.isArray(snap.pl)) {
      for (const sp of snap.pl) {
        const p = this.players.find((x) => x.id === sp.id);
        if (!p) continue;
        const isLocal = localPlayerId && p.id === localPlayerId;

        p.score = sp.sc;
        p.pickedPart = sp.pp;
        p.placed = !!sp.pd;

        if (isLocal) {
          // NEVER overwrite local guest's cursor or placement ghost mid-phase!
          if (phaseChanged) {
            p.boxCursorX = sp.cx;
            p.boxCursorY = sp.cy;
            p.placeGx = sp.gx;
            p.placeGy = sp.gy;
            p.placeRot = sp.ro;
            p.placeFlipX = !!sp.fl;
            p.x = sp.x;
            p.y = sp.y;
            p.vx = sp.vx;
            p.vy = sp.vy;
            p.alive = !!sp.al;
            p.finished = !!sp.fn;
            p.finishOrder = sp.fo;
            p.postMortem = !!sp.pm;
            p.coinsHeld = sp.ch;
          } else if (this.phase !== 'run') {
            p.x = sp.x;
            p.y = sp.y;
            p.alive = !!sp.al;
            p.finished = !!sp.fn;
            p.finishOrder = sp.fo;
          } else {
            // In run phase, local guest simulates its own runner smoothly at 60Hz!
            // Only accept authoritative finishOrder from Host.
            if (sp.fn) {
              p.finished = true;
              p.dance = true;
              p.finishOrder = sp.fo;
            }
          }
        } else {
          // Remote player: update smooth interpolation targets instead of snapping!
          p.placeGx = sp.gx;
          p.placeGy = sp.gy;
          p.placeRot = sp.ro;
          p.placeFlipX = !!sp.fl;
          p.facing = sp.fc;
          p.onGround = !!sp.og;
          p.wallDir = sp.wd;
          p.alive = !!sp.al;
          p.finished = !!sp.fn;
          p.dance = !!sp.fn;
          p.finishOrder = sp.fo;
          p.postMortem = !!sp.pm;
          p.coinsHeld = sp.ch;

          p.netTargetCx = sp.cx;
          p.netTargetCy = sp.cy;
          p.netTargetX = sp.x;
          p.netTargetY = sp.y;
          p.netTargetVx = sp.vx;
          p.netTargetVy = sp.vy;

          if (!p.hasNetTarget || phaseChanged) {
            p.hasNetTarget = true;
            p.boxCursorX = sp.cx;
            p.boxCursorY = sp.cy;
            p.x = sp.x;
            p.y = sp.y;
            p.vx = sp.vx;
            p.vy = sp.vy;
          }
        }
      }
    }
  }
}
