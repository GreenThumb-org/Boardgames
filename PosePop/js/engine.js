// Pure PosePop game engine: deterministic seeded bubble waves, Co-op & Versus scoring/hearts.
// Zero DOM/Canvas imports so Node can unit-test directly.

import { POSE_COUNT, isPoseMatch, normalizeAngleDeg } from './poses.js';

export const MAX_PLAYERS = 4;
export const STARTING_HEARTS = 3;

export const MODES = {
  SOLO: 'solo',
  COOP: 'coop',
  VERSUS: 'versus'
};

export const PLAYER_COLORS = [
  { name: 'Blau', shirt: '#1d8cf8', accent: '#7dd3fc', hair: '#3b2618' },
  { name: 'Rot', shirt: '#e63946', accent: '#fda4af', hair: '#1e1b18' },
  { name: 'Grün', shirt: '#16a34a', accent: '#86efac', hair: '#5c3a21' },
  { name: 'Violett', shirt: '#8b5cf6', accent: '#d8b4fe', hair: '#2c1e16' }
];

// Deterministic Mulberry32 PRNG so Versus & Co-op waves stay synced from a shared seed
export function createSeededRng(seedInput) {
  let h = 2166136261 >>> 0;
  const str = String(seedInput || 'posepop');
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let a = h >>> 0;
  return function rng() {
    a |= 0;
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class PoseGameEngine {
  constructor(opts = {}) {
    this.mode = opts.mode || MODES.SOLO;
    this.seed = String(opts.seed || 'posepop');
    this.playerCount = Math.max(1, Math.min(MAX_PLAYERS, Number(opts.playerCount) || 1));
    this.rng = createSeededRng(this.seed);

    this.running = false;
    this.gameOver = false;
    this.elapsedSec = 0;
    this.level = 1;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.poppedCount = 0;
    this.hearts = STARTING_HEARTS;

    this.bubbles = [];
    this._nextBubbleId = 1;
    this._spawnCooldown = 0.6;
  }

  reset({ mode, seed, playerCount } = {}) {
    if (mode) this.mode = mode;
    if (seed !== undefined) this.seed = String(seed);
    if (playerCount !== undefined) {
      this.playerCount = Math.max(1, Math.min(MAX_PLAYERS, Number(playerCount) || 1));
    }
    this.rng = createSeededRng(this.seed);
    this.running = true;
    this.gameOver = false;
    this.elapsedSec = 0;
    this.level = 1;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.poppedCount = 0;
    this.hearts = STARTING_HEARTS;
    this.bubbles = [];
    this._nextBubbleId = 1;
    this._spawnCooldown = 0.45;
  }

  _pickAngleForLevel() {
    // Level 1: mostly upright (0 deg), occasional gentle ±30°
    // Level 2+: ±45°, ±90°; Level 4+: full 360° in 15° increments
    const r = this.rng();
    if (this.level === 1) {
      return r < 0.65 ? 0 : (r < 0.82 ? -30 : 30);
    }
    if (this.level === 2) {
      const choices = [0, -30, 30, -60, 60, -90, 90];
      return choices[Math.floor(this.rng() * choices.length)];
    }
    if (this.level === 3) {
      const choices = [0, -45, 45, -90, 90, -135, 135, 180];
      return choices[Math.floor(this.rng() * choices.length)];
    }
    const step = Math.floor(this.rng() * 24) * 15;
    return normalizeAngleDeg(step);
  }

  spawnBubble() {
    const id = this._nextBubbleId++;
    const isCoopMulti = this.mode === MODES.COOP && this.playerCount >= 2 && this.rng() < 0.34;
    const slotCount = isCoopMulti ? 2 : 1;

    // Normalized x in [0.18..0.82], y starts above top (-0.12) and drifts down to 1.08
    const margin = slotCount === 2 ? 0.24 : 0.16;
    const centerX = margin + this.rng() * (1 - margin * 2);
    const baseSpeed = 0.085 + Math.min(0.115, (this.level - 1) * 0.014) + this.rng() * 0.018;

    const slots = [];
    const slotSpacing = 0.145;
    for (let i = 0; i < slotCount; i++) {
      const offsetX = slotCount === 2 ? (i === 0 ? -slotSpacing * 0.5 : slotSpacing * 0.5) : 0;
      slots.push({
        slotIndex: i,
        offsetX,
        x: centerX + offsetX,
        y: -0.10,
        pose: Math.floor(this.rng() * POSE_COUNT),
        angleDeg: this._pickAngleForLevel(),
        matchedBy: null
      });
    }

    const bubble = {
      id,
      x: centerX,
      y: -0.10,
      vy: baseSpeed,
      swayAmp: this.level >= 3 ? (0.015 + this.rng() * 0.025) : 0,
      swayFreq: 1.4 + this.rng() * 1.1,
      swayPhase: this.rng() * Math.PI * 2,
      slotCount,
      slots,
      popped: false,
      missed: false,
      points: slotCount === 2 ? 40 : 15
    };

    this.bubbles.push(bubble);
    return bubble;
  }

  /**
   * Advances bubble positions and checks matches against `players` array:
   * [{ id, x, y, pose, angleDeg, alive }]
   * Returns `{ popped: [...], missed: [...], gameOverTriggered }`.
   */
  step(dt, players = []) {
    if (!this.running || this.gameOver) {
      return { popped: [], missed: [], gameOverTriggered: false };
    }

    const stepDt = Math.min(0.05, Math.max(0, dt));
    this.elapsedSec += stepDt;
    this.level = 1 + Math.floor(this.elapsedSec / 22);

    this._spawnCooldown -= stepDt;
    if (this._spawnCooldown <= 0) {
      this.spawnBubble();
      const baseInterval = Math.max(0.85, 2.35 - (this.level - 1) * 0.18);
      // In Co-op with more players, slightly brisker spawn rate
      const coopFactor = this.mode === MODES.COOP ? Math.max(0.68, 1 - (this.playerCount - 1) * 0.1) : 1;
      this._spawnCooldown = baseInterval * coopFactor;
    }

    const poppedEvents = [];
    const missedEvents = [];
    let gameOverTriggered = false;

    const activePlayers = players.filter((p) => p && p.alive !== false);

    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.y += b.vy * stepDt;
      const swayX = b.swayAmp > 0 ? Math.sin(this.elapsedSec * b.swayFreq + b.swayPhase) * b.swayAmp : 0;
      const curX = Math.max(0.12, Math.min(0.88, b.x + swayX));

      for (const slot of b.slots) {
        slot.x = curX + slot.offsetX;
        slot.y = b.y;
        slot.matchedBy = null;
      }

      // Evaluate matches (each player can only fill one slot of a multi-slot bubble at once)
      const usedPlayers = new Set();
      let matchedSlots = 0;
      for (const slot of b.slots) {
        for (const p of activePlayers) {
          if (usedPlayers.has(p.id)) continue;
          if (isPoseMatch(p, slot)) {
            slot.matchedBy = p.id;
            usedPlayers.add(p.id);
            matchedSlots++;
            break;
          }
        }
      }

      if (matchedSlots === b.slotCount) {
        const evt = this.popBubbleById(b.id, Array.from(usedPlayers));
        if (evt) poppedEvents.push(evt);
        continue;
      }

      // Missed at bottom edge
      if (b.y > 1.07) {
        b.missed = true;
        this.bubbles.splice(i, 1);
        this.combo = 0;
        this.hearts = Math.max(0, this.hearts - 1);
        missedEvents.push({ id: b.id, x: curX, y: 0.98, heartsLeft: this.hearts });
        if (this.hearts <= 0) {
          this.gameOver = true;
          this.running = false;
          gameOverTriggered = true;
          break;
        }
      }
    }

    return { popped: poppedEvents, missed: missedEvents, gameOverTriggered };
  }

  popBubbleById(bubbleId, playerIds = []) {
    const idx = this.bubbles.findIndex((b) => b.id === bubbleId);
    if (idx === -1) return null;
    const b = this.bubbles[idx];
    this.bubbles.splice(idx, 1);

    this.poppedCount += 1;
    this.combo += 1;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;

    const comboBonus = Math.min(40, (this.combo - 1) * 5);
    const gained = b.points + comboBonus;
    this.score += gained;

    return {
      id: b.id,
      x: b.slots[0]?.x ?? b.x,
      y: b.y,
      slotCount: b.slotCount,
      gained,
      combo: this.combo,
      score: this.score,
      playerIds
    };
  }
}
