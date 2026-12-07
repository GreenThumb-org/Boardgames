// Pure PosePop Tube-Flight Engine:
// Players fly forward down a long 3D tube toward approaching pose-cutout gates.
// Match pose + rotation angle + hole position as each gate reaches z = 0 to fit through!
// Zero DOM/Canvas imports so Node can unit-test directly.

import { POSE_COUNT, isPoseMatch, normalizeAngleDeg } from './poses.js';

export const MAX_PLAYERS = 4;
export const STARTING_HEARTS = 3;

export const MODES = {
  SOLO: 'solo',
  SURVIVAL: 'survival', // 2-4 players: each has 3 hearts; last standing wins, same-gate elimination = tie!
  COOP: 'coop'          // 1-4 players: shared 3 hearts & team distance/score
};

export const PLAYER_COLORS = [
  { name: 'Blau', shirt: '#1d8cf8', accent: '#7dd3fc', hair: '#3b2618' },
  { name: 'Rot', shirt: '#e63946', accent: '#fda4af', hair: '#1e1b18' },
  { name: 'Grün', shirt: '#16a34a', accent: '#86efac', hair: '#5c3a21' },
  { name: 'Violett', shirt: '#8b5cf6', accent: '#d8b4fe', hair: '#2c1e16' }
];

export const GATE_POSITION_TOLERANCE = 0.12;
export const GATE_ANGLE_TOLERANCE = 24;

export function createSeededRng(seedInput) {
  let h = 2166136261 >>> 0;
  const str = String(seedInput || 'posepop-tube');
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

/**
 * Evaluates multiplayer Survival outcome from all players' statuses:
 * [{ id, name, alive, hearts, eliminatedAtGate, score }]
 * Returns null while match is still ongoing, or:
 *   { outcome: 'winner', winner }
 *   { outcome: 'tie', finalists }
 *   { outcome: 'all_lost', finalists }
 */
export function evaluateSurvivalOutcome(players) {
  if (!Array.isArray(players) || players.length < 2) return null;

  const alive = players.filter((p) => p.alive && (p.hearts ?? 0) > 0);
  if (alive.length > 1) return null; // Still fighting!

  if (alive.length === 1) {
    return { outcome: 'winner', winner: alive[0], finalists: [alive[0]] };
  }

  // Everyone is eliminated (alive.length === 0): check who survived furthest
  const maxGate = Math.max(...players.map((p) => p.eliminatedAtGate || 0));
  const bestGatePlayers = players.filter((p) => (p.eliminatedAtGate || 0) === maxGate);

  if (bestGatePlayers.length === 1) {
    return { outcome: 'winner', winner: bestGatePlayers[0], finalists: bestGatePlayers };
  }

  // Multiple players eliminated on the exact same final gate -> check score tie-break or pure tie
  const maxScore = Math.max(...bestGatePlayers.map((p) => p.score || 0));
  const topScored = bestGatePlayers.filter((p) => (p.score || 0) === maxScore);
  if (topScored.length === 1) {
    return { outcome: 'winner', winner: topScored[0], finalists: topScored };
  }

  return {
    outcome: maxScore === 0 ? 'all_lost' : 'tie',
    winner: null,
    finalists: topScored
  };
}

export class TubeGateEngine {
  constructor(opts = {}) {
    this.mode = opts.mode || MODES.SOLO;
    this.seed = String(opts.seed || 'posepop-tube');
    this.playerCount = Math.max(1, Math.min(MAX_PLAYERS, Number(opts.playerCount) || 1));
    this.rng = createSeededRng(this.seed);

    this.running = false;
    this.localAlive = true;
    this.gameOver = false;
    this.elapsedSec = 0;
    this.distance = 0;
    this.level = 1;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.passedCount = 0;
    this.hearts = STARTING_HEARTS;
    this.eliminatedAtGate = 0;

    this.gates = [];
    this._nextGateId = 1;
    this._spawnTimer = 0.5;
  }

  reset({ mode, seed, playerCount } = {}) {
    if (mode) this.mode = mode;
    if (seed !== undefined) this.seed = String(seed);
    if (playerCount !== undefined) {
      this.playerCount = Math.max(1, Math.min(MAX_PLAYERS, Number(playerCount) || 1));
    }
    this.rng = createSeededRng(this.seed);
    this.running = true;
    this.localAlive = true;
    this.gameOver = false;
    this.elapsedSec = 0;
    this.distance = 0;
    this.level = 1;
    this.score = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.passedCount = 0;
    this.hearts = STARTING_HEARTS;
    this.eliminatedAtGate = 0;
    this.gates = [];
    this._nextGateId = 1;
    this._spawnTimer = 0.35;
  }

  _pickAngleForLevel() {
    const r = this.rng();
    if (this.level === 1) {
      const choices = [0, 0, 0, -30, 30, -45, 45];
      return choices[Math.floor(r * choices.length)];
    }
    if (this.level === 2) {
      const choices = [0, -30, 30, -60, 60, -90, 90];
      return choices[Math.floor(r * choices.length)];
    }
    if (this.level === 3) {
      const choices = [0, -45, 45, -90, 90, -135, 135, 180];
      return choices[Math.floor(r * choices.length)];
    }
    return normalizeAngleDeg(Math.floor(r * 24) * 15);
  }

  spawnGate() {
    const id = this._nextGateId++;
    // Gate starts deep in the tube at z = 1.0 and flies toward player at z = 0.0
    // Double-hole gate (2 identical or distinct holes side-by-side, like the Wii screenshot)
    const isDouble = this.rng() < 0.45;
    const holes = [];

    if (isDouble) {
      // Side-by-side holes inside the iconic orange rounded twin-frame
      const poseA = Math.floor(this.rng() * POSE_COUNT);
      const poseB = this.rng() < 0.65 ? poseA : Math.floor(this.rng() * POSE_COUNT);
      const angleA = this._pickAngleForLevel();
      const angleB = poseB === poseA ? angleA : this._pickAngleForLevel();
      const offsetY = (this.rng() - 0.5) * 0.24; // normalized tube offset [-0.12..0.12]
      holes.push(
        { holeIndex: 0, x: 0.38, y: 0.5 + offsetY, pose: poseA, angleDeg: angleA },
        { holeIndex: 1, x: 0.62, y: 0.5 + offsetY, pose: poseB, angleDeg: angleB }
      );
    } else {
      const hx = 0.32 + this.rng() * 0.36;
      const hy = 0.36 + this.rng() * 0.28;
      holes.push({
        holeIndex: 0,
        x: hx,
        y: hy,
        pose: Math.floor(this.rng() * POSE_COUNT),
        angleDeg: this._pickAngleForLevel()
      });
    }

    const speed = 0.24 + Math.min(0.24, (this.level - 1) * 0.032);
    const gate = {
      id,
      z: 1.0,
      speed,
      isDouble,
      holes,
      resolved: false,
      outcome: null // 'pass' | 'bonk'
    };

    this.gates.push(gate);
    return gate;
  }

  /**
   * Checks whether a player fits cleanly through ANY hole in `gate`.
   */
  doesPlayerFitGate(player, gate) {
    if (!player || !gate) return false;
    for (const hole of gate.holes) {
      if (isPoseMatch(player, hole, GATE_POSITION_TOLERANCE, GATE_ANGLE_TOLERANCE)) {
        return true;
      }
    }
    return false;
  }

  /**
   * Returns the closest upcoming unresolved gate (used for live alignment glow preview).
   */
  getNextGate() {
    let best = null;
    for (const g of this.gates) {
      if (!g.resolved && g.z >= -0.02) {
        if (!best || g.z < best.z) best = g;
      }
    }
    return best;
  }

  /**
   * Advances tunnel flight and evaluates gates crossing z = 0 against `localPlayer`.
   * Returns `{ passed: [...], bonked: [...], localEliminated }`.
   */
  step(dt, localPlayer) {
    if (!this.running) {
      return { passed: [], bonked: [], localEliminated: false };
    }

    const stepDt = Math.min(0.05, Math.max(0, dt));
    this.elapsedSec += stepDt;
    this.level = 1 + Math.floor(this.elapsedSec / 20);
    const tubeSpeed = 12 + (this.level - 1) * 2.2;
    this.distance += tubeSpeed * stepDt;

    this._spawnTimer -= stepDt;
    if (this._spawnTimer <= 0) {
      this.spawnGate();
      // Spacing shrinks smoothly as level rises
      this._spawnTimer = Math.max(1.35, 3.1 - (this.level - 1) * 0.22);
    }

    const passed = [];
    const bonked = [];
    let localEliminated = false;

    for (let i = this.gates.length - 1; i >= 0; i--) {
      const g = this.gates[i];
      g.z -= g.speed * stepDt;

      // Evaluate right as gate passes the player plane (z <= 0)
      if (!g.resolved && g.z <= 0) {
        g.resolved = true;

        if (!this.localAlive) {
          g.outcome = 'spectate';
        } else if (this.doesPlayerFitGate(localPlayer, g)) {
          g.outcome = 'pass';
          this.passedCount += 1;
          this.combo += 1;
          if (this.combo > this.maxCombo) this.maxCombo = this.combo;
          const gained = 100 + Math.min(100, (this.combo - 1) * 20);
          this.score += gained;
          passed.push({ gateId: g.id, gained, combo: this.combo, score: this.score });
        } else {
          g.outcome = 'bonk';
          this.combo = 0;
          this.hearts = Math.max(0, this.hearts - 1);
          bonked.push({ gateId: g.id, heartsLeft: this.hearts });
          if (this.hearts <= 0) {
            this.localAlive = false;
            this.eliminatedAtGate = g.id;
            localEliminated = true;
            if (this.mode === MODES.SOLO) {
              this.gameOver = true;
              this.running = false;
            }
          }
        }
      }

      // Remove gate after it flies behind the camera
      if (g.z < -0.28) {
        this.gates.splice(i, 1);
      }
    }

    return { passed, bonked, localEliminated };
  }
}
