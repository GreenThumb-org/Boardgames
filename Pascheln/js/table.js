// Pascheln – Interactive Leather Dice Cup & 3D Tumbling Dice Physics Canvas
// Hold & shake the leather cup with Mouse/Touch (or Space) to build shake energy & rattle dice,
// then release to tip the cup and launch 3D-bouncing dice onto the green felt tavern table!

export const TABLE_W = 860;
export const TABLE_H = 540;
export const DICE_COUNT = 5;
const PLAY_LEFT = 56;
const PLAY_RIGHT = TABLE_W - 56;
const PLAY_TOP = 54;
const PLAY_BOTTOM = TABLE_H - 134;
const DIE_SIZE = 58;
const DIE_HALF = DIE_SIZE / 2;

const KEEP_SLOTS = [
  { x: TABLE_W / 2 - 176, y: TABLE_H - 66 },
  { x: TABLE_W / 2 - 88,  y: TABLE_H - 66 },
  { x: TABLE_W / 2,       y: TABLE_H - 66 },
  { x: TABLE_W / 2 + 88,  y: TABLE_H - 66 },
  { x: TABLE_W / 2 + 176, y: TABLE_H - 66 }
];

const CUP_HOME = { x: TABLE_W / 2, y: (PLAY_TOP + PLAY_BOTTOM) / 2 };

// Pip layouts in normalized [-1, 1] coordinates
const PIP_LAYOUTS = {
  1: [[0, 0]],
  2: [[-0.52, -0.52], [0.52, 0.52]],
  3: [[-0.52, -0.52], [0, 0], [0.52, 0.52]],
  4: [[-0.52, -0.52], [0.52, -0.52], [-0.52, 0.52], [0.52, 0.52]],
  5: [[-0.52, -0.52], [0.52, -0.52], [0, 0], [-0.52, 0.52], [0.52, 0.52]],
  6: [[-0.52, -0.55], [0.52, -0.55], [-0.52, 0], [0.52, 0], [-0.52, 0.55], [0.52, 0.55]]
};

export class DiceTableCanvas {
  constructor(canvas, { audio, onThrowStart, onRollSettled, onDieClick } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.audio = audio || null;
    this.onThrowStart = onThrowStart || (() => {});
    this.onRollSettled = onRollSettled || (() => {});
    this.onDieClick = onDieClick || (() => {});

    this.dpr = 1;
    this.width = TABLE_W;
    this.height = TABLE_H;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

    // Interactive state: 'ready' | 'shaking' | 'pouring' | 'rolling' | 'settled'
    this.animPhase = 'ready';
    this.interactive = true;
    this.canLockDice = false;

    // Leather cup state
    this.cup = {
      x: CUP_HOME.x,
      y: CUP_HOME.y,
      vx: 0,
      vy: 0,
      tilt: 0,
      visible: true,
      alpha: 1,
      pourTimer: 0,
      pourDir: 1
    };

    // Shake tracking
    this.shakingPointerId = null;
    this.spaceShaking = false;
    this.shakeEnergy = 0; // 0..1
    this.shakePhase = 0;
    this.lastHandX = CUP_HOME.x;
    this.lastHandY = CUP_HOME.y;
    this.handVx = 0;
    this.handVy = 0;
    this.prevHandVx = 0;

    // 5 Dice physical entities
    this.dice = Array.from({ length: DICE_COUNT }, (_, i) => ({
      index: i,
      value: (i % 6) + 1,
      displayValue: (i % 6) + 1,
      targetValue: (i % 6) + 1,
      locked: false,
      inCup: true,
      x: CUP_HOME.x + (i - 2) * 78,
      y: CUP_HOME.y,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      rot: 0,
      vrot: 0,
      faceTimer: 0,
      settled: true
    }));

    this.dustPuffs = [];
    this.rattleSparks = [];
    this.pendingThrowDice = null;
    this.botShakeTimer = 0;

    this._bindEvents();
    this.resize();
  }

  resize() {
    if (!this.canvas) return;
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.width = Math.max(320, Math.floor(rect.width || TABLE_W));
    this.height = Math.max(240, Math.floor(rect.height || TABLE_H));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);

    this.scale = Math.min(this.width / TABLE_W, this.height / TABLE_H);
    this.offsetX = (this.width - TABLE_W * this.scale) / 2;
    this.offsetY = (this.height - TABLE_H * this.scale) / 2;
  }

  clientToTable(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.offsetX) / this.scale,
      y: (clientY - rect.top - this.offsetY) / this.scale
    };
  }

  /**
   * Syncs dice values & lock flags from engine state (when not actively rolling).
   */
  syncFromEngine(values, locked, { showCup = true, canInteract = true, canLock = false } = {}) {
    this.interactive = canInteract;
    this.canLockDice = canLock;

    if (this.animPhase === 'rolling' || this.animPhase === 'pouring') return;

    for (let i = 0; i < DICE_COUNT; i++) {
      const d = this.dice[i];
      d.value = values[i];
      d.displayValue = values[i];
      d.targetValue = values[i];
      d.locked = !!locked[i];
      if (d.locked) {
        d.inCup = false;
      } else if (showCup && this.animPhase === 'ready') {
        d.inCup = true;
      }
    }

    if (showCup && this.animPhase !== 'shaking') {
      this.cup.visible = true;
      this.cup.alpha = 1;
      this.cup.x = CUP_HOME.x;
      this.cup.y = CUP_HOME.y;
      this.cup.tilt = 0;
    }
  }

  prepareNextRoll(locked) {
    this.animPhase = 'ready';
    this.shakeEnergy = 0;
    this.cup.visible = true;
    this.cup.alpha = 1;
    this.cup.x = CUP_HOME.x;
    this.cup.y = CUP_HOME.y;
    this.cup.tilt = 0;

    for (let i = 0; i < DICE_COUNT; i++) {
      const d = this.dice[i];
      d.locked = !!locked[i];
      d.inCup = !d.locked;
      d.settled = true;
      d.z = 0;
      d.vx = d.vy = d.vz = d.vrot = 0;
    }
  }

  /**
   * Triggers a full shake -> pour -> tumble animation (used by Bots, Remote Players, or Quick-Roll button).
   */
  triggerAutomatedRoll(forcedValues = null, locked = [false, false, false, false, false]) {
    if (this.animPhase === 'pouring' || this.animPhase === 'rolling') return;
    this.prepareNextRoll(locked);
    this.pendingThrowDice = forcedValues ? forcedValues.slice() : null;
    this.animPhase = 'shaking';
    this.botShakeTimer = 0.62;
    this.shakeEnergy = 0.2;
  }

  _bindEvents() {
    this._onPointerDown = (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const pt = this.clientToTable(e.clientX, e.clientY);

      // 1. Check if clicking a settled die to lock/unlock it!
      if (this.canLockDice && (this.animPhase === 'settled' || this.animPhase === 'ready')) {
        for (let i = 0; i < DICE_COUNT; i++) {
          const d = this.dice[i];
          if (d.inCup) continue;
          if (Math.hypot(pt.x - d.x, pt.y - d.y) <= DIE_HALF + 12) {
            this.onDieClick(i);
            return;
          }
        }
      }

      // 2. Otherwise grab the leather cup and start shaking!
      if (!this.interactive) return;
      if (this.animPhase !== 'ready' && this.animPhase !== 'settled') return;

      // Put unlocked dice into the cup to shake
      const anyUnlocked = this.dice.some((d) => !d.locked);
      if (!anyUnlocked) return;

      e.preventDefault();
      this.canvas.setPointerCapture?.(e.pointerId);
      this.shakingPointerId = e.pointerId;
      this.animPhase = 'shaking';
      this.shakeEnergy = 0.12;
      this.cup.visible = true;
      this.cup.alpha = 1;
      for (const d of this.dice) {
        if (!d.locked) d.inCup = true;
      }
      this.lastHandX = pt.x;
      this.lastHandY = pt.y;
      this.cup.x = Math.max(PLAY_LEFT + 70, Math.min(PLAY_RIGHT - 70, pt.x));
      this.cup.y = Math.max(PLAY_TOP + 60, Math.min(PLAY_BOTTOM - 50, pt.y));
      this.audio?.playCupRattle(0.4);
    };

    this._onPointerMove = (e) => {
      if (this.shakingPointerId === null || e.pointerId !== this.shakingPointerId) return;
      const pt = this.clientToTable(e.clientX, e.clientY);
      const dx = pt.x - this.lastHandX;
      const dy = pt.y - this.lastHandY;
      this.prevHandVx = this.handVx;
      this.handVx = dx * 28;
      this.handVy = dy * 28;
      this.lastHandX = pt.x;
      this.lastHandY = pt.y;

      const moveDist = Math.hypot(dx, dy);
      if (moveDist > 2) {
        this.shakeEnergy = Math.min(1, this.shakeEnergy + moveDist * 0.0085);
        // Trigger rattle clack on vigorous movement or direction reversal!
        if (moveDist > 9 || (this.prevHandVx * this.handVx < -1200)) {
          this.audio?.playCupRattle(Math.min(1, moveDist / 28));
          this._spawnRattleSpark(this.cup.x, this.cup.y);
        }
      }

      this.cup.x = Math.max(PLAY_LEFT + 65, Math.min(PLAY_RIGHT - 65, pt.x));
      this.cup.y = Math.max(PLAY_TOP + 55, Math.min(PLAY_BOTTOM - 45, pt.y));
      this.cup.tilt = Math.max(-0.55, Math.min(0.55, dx * 0.032));
    };

    this._onPointerUp = (e) => {
      if (this.shakingPointerId === null || e.pointerId !== this.shakingPointerId) return;
      this.canvas.releasePointerCapture?.(e.pointerId);
      this.shakingPointerId = null;
      this._releaseAndThrow();
    };

    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
  }

  startSpaceShake() {
    if (!this.interactive || this.spaceShaking) return;
    if (this.animPhase !== 'ready' && this.animPhase !== 'settled') return;
    if (!this.dice.some((d) => !d.locked)) return;

    this.spaceShaking = true;
    this.animPhase = 'shaking';
    this.shakeEnergy = 0.18;
    this.cup.visible = true;
    this.cup.alpha = 1;
    for (const d of this.dice) {
      if (!d.locked) d.inCup = true;
    }
    this.audio?.playCupRattle(0.5);
  }

  releaseSpaceShake() {
    if (!this.spaceShaking) return;
    this.spaceShaking = false;
    this._releaseAndThrow();
  }

  _releaseAndThrow() {
    if (this.animPhase !== 'shaking') return;

    // Generate target rolled dice values (or use pre-supplied forced values for online sync)
    const rolled = this.dice.map((d, i) => {
      if (d.locked) return d.value;
      if (this.pendingThrowDice && this.pendingThrowDice[i]) return this.pendingThrowDice[i];
      return 1 + Math.floor(Math.random() * 6);
    });
    this.pendingThrowDice = null;

    // Notify controller immediately so online peers can mirror the throw!
    this.onThrowStart(rolled.slice());

    this.animPhase = 'pouring';
    this.cup.pourTimer = 0.22;
    this.cup.pourDir = this.handVx >= 0 ? 1 : -1;

    // Launch all unlocked dice out of the cup with 3D arc & spin!
    const energy = Math.max(0.45, this.shakeEnergy);
    const baseThrowVx = Math.max(-420, Math.min(420, this.handVx * 0.45)) || (this.cup.pourDir * (170 + Math.random() * 140));
    const baseThrowVy = Math.max(-280, Math.min(280, this.handVy * 0.45)) || ((Math.random() - 0.5) * 180);

    let launchIdx = 0;
    const unlockedCount = this.dice.filter((d) => !d.locked).length;
    const mid = (unlockedCount - 1) / 2;
    for (let i = 0; i < DICE_COUNT; i++) {
      const d = this.dice[i];
      if (d.locked) continue;

      const spread = (launchIdx - mid) * 0.42 + (Math.random() - 0.5) * 0.32;
      const cos = Math.cos(spread);
      const sin = Math.sin(spread);
      const vx = (baseThrowVx * cos - baseThrowVy * sin) * (0.85 + energy * 0.55) + (Math.random() - 0.5) * 230;
      const vy = (baseThrowVx * sin + baseThrowVy * cos) * (0.85 + energy * 0.55) + (Math.random() - 0.5) * 220;

      d.inCup = false;
      d.settled = false;
      d.targetValue = rolled[i];
      d.value = rolled[i];
      d.x = this.cup.x + (launchIdx - mid) * 20;
      d.y = this.cup.y + (Math.random() - 0.5) * 18;
      d.z = 55 + Math.random() * 44;
      d.vx = vx;
      d.vy = vy;
      d.vz = 150 + energy * 160 + Math.random() * 90;
      d.rot = Math.random() * Math.PI * 2;
      d.vrot = (Math.random() < 0.5 ? -1 : 1) * (10 + energy * 11 + Math.random() * 6);
      d.faceTimer = 0.04;
      launchIdx++;
    }

    this.audio?.playDieBounce(0.75);
    this.handVx = 0;
    this.handVy = 0;
  }

  _spawnDust(x, y, radius = 18) {
    this.dustPuffs.push({ x, y, r: radius * 0.4, maxR: radius, alpha: 0.45 });
  }

  _spawnRattleSpark(x, y) {
    const ang = Math.random() * Math.PI * 2;
    this.rattleSparks.push({
      x: x + Math.cos(ang) * 46,
      y: y + Math.sin(ang) * 46,
      vx: Math.cos(ang) * 75,
      vy: Math.sin(ang) * 75,
      life: 0.24
    });
  }

  step(dt) {
    const safeDt = Math.min(0.05, Math.max(0.001, dt || 0.016));

    // Automated / Space-key shaking motion
    if (this.animPhase === 'shaking' && (this.spaceShaking || this.botShakeTimer > 0)) {
      this.shakePhase += safeDt * 24;
      this.shakeEnergy = Math.min(1, this.shakeEnergy + safeDt * 1.35);
      const amp = 26 + this.shakeEnergy * 24;
      const nextX = CUP_HOME.x + Math.sin(this.shakePhase) * amp;
      const nextY = CUP_HOME.y + Math.sin(this.shakePhase * 2) * (amp * 0.45);
      this.handVx = (nextX - this.cup.x) / safeDt * 0.4;
      this.handVy = (nextY - this.cup.y) / safeDt * 0.4;
      this.cup.x = nextX;
      this.cup.y = nextY;
      this.cup.tilt = Math.cos(this.shakePhase) * 0.44;

      if (Math.random() < safeDt * 14) {
        this.audio?.playCupRattle(0.5 + this.shakeEnergy * 0.5);
        this._spawnRattleSpark(this.cup.x, this.cup.y);
      }

      if (this.botShakeTimer > 0) {
        this.botShakeTimer -= safeDt;
        if (this.botShakeTimer <= 0) {
          this._releaseAndThrow();
        }
      }
    }

    // Cup pour & fade-out transition
    if (this.animPhase === 'pouring') {
      this.cup.pourTimer -= safeDt;
      this.cup.tilt += (this.cup.pourDir * 1.45 - this.cup.tilt) * Math.min(1, safeDt * 18);
      this.cup.alpha = Math.max(0, this.cup.pourTimer / 0.22);
      if (this.cup.pourTimer <= 0) {
        this.cup.visible = false;
        this.animPhase = 'rolling';
      }
    }

    // Step 3D tumbling dice physics during pouring & rolling
    if (this.animPhase === 'pouring' || this.animPhase === 'rolling') {
      let allSettled = true;
      const activeDice = this.dice.filter((d) => !d.locked && !d.inCup);

      for (const d of activeDice) {
        if (d.settled) continue;

        // Gravity & vertical bounces (z axis)
        d.vz -= 1280 * safeDt;
        d.z += d.vz * safeDt;
        if (d.z <= 0) {
          d.z = 0;
          if (Math.abs(d.vz) > 75) {
            const impact = Math.min(1, Math.abs(d.vz) / 480);
            d.vz = -d.vz * 0.44;
            d.vx *= 0.84;
            d.vy *= 0.84;
            d.vrot *= 0.72;
            this.audio?.playDieBounce(impact);
            this._spawnDust(d.x, d.y, 26 + impact * 20);
          } else {
            d.vz = 0;
          }
        }

        // Planar sliding & green-felt friction
        d.x += d.vx * safeDt;
        d.y += d.vy * safeDt;
        const drag = d.z > 0 ? 0.992 : Math.pow(0.91, safeDt * 60);
        d.vx *= drag;
        d.vy *= drag;
        d.rot += d.vrot * safeDt;
        d.vrot *= d.z > 0 ? 0.99 : Math.pow(0.88, safeDt * 60);

        // Cushion rim bounces
        if (d.x - DIE_HALF < PLAY_LEFT) {
          d.x = PLAY_LEFT + DIE_HALF;
          d.vx = Math.abs(d.vx) * 0.68;
          d.vrot += (Math.random() - 0.5) * 6;
          this.audio?.playDieBounce(0.4);
        } else if (d.x + DIE_HALF > PLAY_RIGHT) {
          d.x = PLAY_RIGHT - DIE_HALF;
          d.vx = -Math.abs(d.vx) * 0.68;
          d.vrot += (Math.random() - 0.5) * 6;
          this.audio?.playDieBounce(0.4);
        }
        if (d.y - DIE_HALF < PLAY_TOP) {
          d.y = PLAY_TOP + DIE_HALF;
          d.vy = Math.abs(d.vy) * 0.68;
          this.audio?.playDieBounce(0.4);
        } else if (d.y + DIE_HALF > PLAY_BOTTOM) {
          d.y = PLAY_BOTTOM - DIE_HALF;
          d.vy = -Math.abs(d.vy) * 0.68;
          this.audio?.playDieBounce(0.4);
        }

        // Cycle tumbling pips while moving fast; lock to targetValue as it slows
        const speed = Math.hypot(d.vx, d.vy) + Math.abs(d.vz);
        if (speed > 135 || d.z > 8) {
          d.faceTimer -= safeDt;
          if (d.faceTimer <= 0) {
            d.displayValue = 1 + Math.floor(Math.random() * 6);
            d.faceTimer = 0.055;
          }
          allSettled = false;
        } else {
          d.displayValue = d.targetValue;
          if (speed < 18 && d.z === 0 && Math.abs(d.vrot) < 0.8) {
            d.vx = d.vy = d.vz = d.vrot = 0;
            // Snap rotation gently to clean readable angle
            d.rot = Math.round(d.rot / (Math.PI / 2)) * (Math.PI / 2);
            d.settled = true;
          } else {
            allSettled = false;
          }
        }
      }

      // Die-to-die elastic collisions
      for (let i = 0; i < activeDice.length; i++) {
        for (let j = i + 1; j < activeDice.length; j++) {
          const a = activeDice[i], b = activeDice[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy);
          const minD = DIE_SIZE * 1.06;
          if (dist < minD && dist > 0.01) {
            const nx = dx / dist;
            const ny = dy / dist;
            const overlap = (minD - dist) * 0.52;
            a.x -= nx * overlap; a.y -= ny * overlap;
            b.x += nx * overlap; b.y += ny * overlap;

            const rvx = b.vx - a.vx;
            const rvy = b.vy - a.vy;
            const vn = rvx * nx + rvy * ny;
            if (vn < 0) {
              const imp = -0.82 * vn;
              a.vx -= imp * nx; a.vy -= imp * ny;
              b.vx += imp * nx; b.vy += imp * ny;
              if (Math.abs(vn) > 65) this.audio?.playDieBounce(Math.min(0.8, Math.abs(vn) / 360));
            }
          }
        }
      }

      if (allSettled && this.animPhase === 'rolling') {
        this.animPhase = 'settled';
        this.shakeEnergy = 0;
        this.onRollSettled(this.dice.map((d) => d.value));
      }
    }

    // Smoothly glide locked dice into their bottom Keep Tray slots
    for (let i = 0; i < DICE_COUNT; i++) {
      const d = this.dice[i];
      if (d.locked) {
        const slot = KEEP_SLOTS[i];
        d.x += (slot.x - d.x) * Math.min(1, safeDt * 16);
        d.y += (slot.y - d.y) * Math.min(1, safeDt * 16);
        d.rot += (0 - d.rot) * Math.min(1, safeDt * 16);
        d.z = 0;
      }
    }

    // Step dust puffs & rattle sparks
    for (let i = this.dustPuffs.length - 1; i >= 0; i--) {
      const p = this.dustPuffs[i];
      p.r += (p.maxR - p.r) * Math.min(1, safeDt * 10);
      p.alpha -= safeDt * 1.4;
      if (p.alpha <= 0) this.dustPuffs.splice(i, 1);
    }
    for (let i = this.rattleSparks.length - 1; i >= 0; i--) {
      const s = this.rattleSparks[i];
      s.x += s.vx * safeDt;
      s.y += s.vy * safeDt;
      s.life -= safeDt;
      if (s.life <= 0) this.rattleSparks.splice(i, 1);
    }
  }

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    ctx.save();
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);

    this._drawTavernTable(ctx);
    this._drawKeepTray(ctx);

    // Dust rings
    for (const p of this.dustPuffs) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(235, 245, 220, ${Math.max(0, p.alpha).toFixed(3)})`;
      ctx.lineWidth = 2.5;
      ctx.stroke();
    }

    // Draw visible dice (sorted by z so airborne dice render on top)
    const visibleDice = this.dice.filter((d) => !d.inCup).sort((a, b) => a.z - b.z);
    for (const d of visibleDice) {
      this._drawDie(ctx, d);
    }

    // Rattle sparks around cup
    for (const s of this.rattleSparks) {
      ctx.globalAlpha = Math.max(0, s.life / 0.24);
      ctx.fillStyle = '#fde68a';
      ctx.beginPath();
      ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Draw Leather Dice Cup
    if (this.cup.visible && this.cup.alpha > 0.02) {
      this._drawLeatherCup(ctx);
    }

    // Shake Energy Meter (shown while shaking!)
    if (this.animPhase === 'shaking') {
      this._drawShakeMeter(ctx);
    }

    ctx.restore();
  }

  _drawTavernTable(ctx) {
    // Carved Oak outer frame
    ctx.save();
    this._roundRect(ctx, 10, 10, TABLE_W - 20, TABLE_H - 20, 32);
    const wood = ctx.createLinearGradient(0, 0, TABLE_W, TABLE_H);
    wood.addColorStop(0, '#6e421f');
    wood.addColorStop(0.5, '#522f14');
    wood.addColorStop(1, '#3b200c');
    ctx.fillStyle = wood;
    ctx.fill();
    ctx.strokeStyle = '#2a1507';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Inner brass trim
    this._roundRect(ctx, 32, 32, TABLE_W - 64, TABLE_H - 64, 22);
    ctx.strokeStyle = 'rgba(214, 178, 99, 0.42)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Rich dark emerald baize felt
    this._roundRect(ctx, 36, 36, TABLE_W - 72, TABLE_H - 72, 20);
    const felt = ctx.createRadialGradient(TABLE_W / 2, TABLE_H * 0.42, 40, TABLE_W / 2, TABLE_H * 0.48, TABLE_W * 0.56);
    felt.addColorStop(0, '#1f5a42');
    felt.addColorStop(0.7, '#154230');
    felt.addColorStop(1, '#0e2d20');
    ctx.fillStyle = felt;
    ctx.fill();
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.45)';
    ctx.lineWidth = 4;
    ctx.stroke();

    // Subtle decorative center circle on felt
    ctx.beginPath();
    ctx.arc(TABLE_W / 2, (PLAY_TOP + PLAY_BOTTOM) / 2, 118, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(205, 226, 145, 0.12)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.restore();
  }

  _drawKeepTray(ctx) {
    ctx.save();
    // Recessed wooden tray strip at bottom for 5 dice
    this._roundRect(ctx, TABLE_W / 2 - 246, TABLE_H - 108, 492, 82, 16);
    ctx.fillStyle = 'rgba(11, 28, 20, 0.58)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(205, 226, 145, 0.25)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.fillStyle = 'rgba(205, 226, 145, 0.65)';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('BEHALTEN (WÜRFEL ANKLICKEN)', TABLE_W / 2, TABLE_H - 114);

    for (const slot of KEEP_SLOTS) {
      this._roundRect(ctx, slot.x - 31, slot.y - 31, 62, 62, 12);
      ctx.fillStyle = 'rgba(7, 18, 13, 0.45)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(205, 226, 145, 0.22)';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([5, 4]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }

  _drawDie(ctx, d) {
    const liftScale = 1 + d.z * 0.0038;
    const sz = DIE_SIZE * liftScale;
    const half = sz / 2;

    ctx.save();
    // Dynamic 3D shadow offset by height `z`
    ctx.save();
    ctx.translate(d.x + 5 + d.z * 0.26, d.y + 7 + d.z * 0.3);
    ctx.rotate(d.rot);
    this._roundRect(ctx, -half, -half, sz, sz, 12 * liftScale);
    ctx.fillStyle = `rgba(4, 12, 8, ${Math.max(0.14, 0.44 - d.z * 0.0022).toFixed(3)})`;
    ctx.fill();
    ctx.restore();

    // Die body (ivory bone-white with warm 3D bevel)
    ctx.translate(d.x, d.y - d.z * 0.55);
    ctx.rotate(d.rot);

    // Subtle 3D thickness edge when airborne
    if (d.z > 2) {
      this._roundRect(ctx, -half, -half + 5, sz, sz, 12 * liftScale);
      ctx.fillStyle = '#c8bca3';
      ctx.fill();
    }

    const grad = ctx.createLinearGradient(-half, -half, half, half);
    grad.addColorStop(0, '#fffef9');
    grad.addColorStop(0.65, '#f5efe0');
    grad.addColorStop(1, '#dfd5be');
    this._roundRect(ctx, -half, -half, sz, sz, 12 * liftScale);
    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = d.locked ? '#cde291' : '#8c7e62';
    ctx.lineWidth = d.locked ? 3.5 : 2;
    ctx.stroke();

    // Crisp recessed pips (1 is classic crimson red, 2–6 deep espresso!)
    const pips = PIP_LAYOUTS[d.displayValue] || PIP_LAYOUTS[1];
    const pipR = (d.displayValue === 1 ? 7.2 : 5.4) * liftScale;
    ctx.fillStyle = d.displayValue === 1 ? '#c83226' : '#1f1a16';
    for (const [px, py] of pips) {
      ctx.beginPath();
      ctx.arc(px * half * 0.85, py * half * 0.85, pipR, 0, Math.PI * 2);
      ctx.fill();
    }

    // Lock badge indicator
    if (d.locked) {
      ctx.fillStyle = '#cde291';
      ctx.beginPath();
      ctx.arc(half - 6, -half + 6, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawLeatherCup(ctx) {
    const c = this.cup;
    ctx.save();
    ctx.globalAlpha = c.alpha;

    // Ground shadow
    ctx.beginPath();
    ctx.ellipse(c.x + 8, c.y + 42, 48, 20, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(4, 12, 8, 0.42)';
    ctx.fill();

    ctx.translate(c.x, c.y);
    ctx.rotate(c.tilt);

    // Tapered leather cup silhouette
    const cupGrad = ctx.createLinearGradient(-46, 0, 46, 0);
    cupGrad.addColorStop(0, '#512810');
    cupGrad.addColorStop(0.32, '#8b4d26');
    cupGrad.addColorStop(0.7, '#6b3818');
    cupGrad.addColorStop(1, '#3e1e0b');

    ctx.beginPath();
    ctx.moveTo(-44, -44);
    ctx.lineTo(44, -44);
    ctx.lineTo(35, 42);
    ctx.quadraticCurveTo(0, 52, -35, 42);
    ctx.closePath();
    ctx.fillStyle = cupGrad;
    ctx.fill();
    ctx.strokeStyle = '#2d1507';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Decorative stitched leather seam
    ctx.strokeStyle = 'rgba(235, 198, 134, 0.42)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(0, -34);
    ctx.lineTo(0, 40);
    ctx.stroke();
    ctx.setLineDash([]);

    // Brass collar band
    ctx.strokeStyle = '#d6b263';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-42, -30);
    ctx.quadraticCurveTo(0, -22, 42, -30);
    ctx.stroke();

    // Top dark leather interior opening
    ctx.beginPath();
    ctx.ellipse(0, -44, 44, 14, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#231005';
    ctx.fill();
    ctx.strokeStyle = '#9e5d31';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Interactive prompt below cup when ready
    if (this.animPhase === 'ready' && this.interactive) {
      ctx.rotate(-c.tilt);
      ctx.fillStyle = 'rgba(234, 243, 236, 0.9)';
      ctx.font = '700 13px Inter, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('HALTEN & SCHÜTTELN (ODER LEERTASTE)', 0, 74);
    }
    ctx.restore();
  }

  _drawShakeMeter(ctx) {
    const w = 180, h = 10;
    const x = TABLE_W / 2 - w / 2;
    const y = 64;
    ctx.save();
    this._roundRect(ctx, x, y, w, h, 99);
    ctx.fillStyle = 'rgba(8, 20, 14, 0.72)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(205, 226, 145, 0.4)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    const fillW = Math.max(8, w * this.shakeEnergy);
    this._roundRect(ctx, x, y, fillW, h, 99);
    ctx.fillStyle = this.shakeEnergy > 0.7 ? '#facc15' : '#cde291';
    ctx.fill();

    ctx.fillStyle = '#eaf3ec';
    ctx.font = '700 11px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('LOSLASSEN ZUM WERFEN!', TABLE_W / 2, y + 25);
    ctx.restore();
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  dispose() {
    this.canvas.removeEventListener('pointerdown', this._onPointerDown);
    window.removeEventListener('pointermove', this._onPointerMove);
    window.removeEventListener('pointerup', this._onPointerUp);
    window.removeEventListener('pointercancel', this._onPointerUp);
  }
}
