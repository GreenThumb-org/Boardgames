// StickBrawl – Pure 2D Physics, Combat, Ragdoll, Destructible Terrain, AI & Round Engine
// Zero DOM dependencies so Node can unit-test directly (`node StickBrawl/tests/unit.test.mjs`).

import { WEAPONS, pickRandomDropWeapon } from './weapons.js';
import { LEVELS, WORLD_W, VOID_Y, cloneLevelPlatforms } from './levels.js';

export const GRAVITY = 1520;
export const MOVE_ACCEL = 5200;
export const AIR_ACCEL = 2800;
export const ICE_ACCEL = 780;
export const GROUND_FRICTION = 34;
export const MAX_RUN_SPEED = 360;
export const JUMP_VY = -610;
export const WALL_JUMP_VX = 390;
export const WALL_JUMP_VY = -570;
export const COYOTE_TIME = 0.11;
export const JUMP_BUFFER_TIME = 0.11;
export const MAX_DROP_FALL_SPEED = 95;
export const PLAYER_W = 24;
export const PLAYER_H = 48;
export const MAX_HP = 100;
export const BLOCK_DURATION_MS = 340;
export const BLOCK_COOLDOWN_MS = 850;
export const MAX_PLAYERS = 4;

export const STICK_COLORS = [
  { name: 'Gold',  main: '#facc15', glow: '#fef08a' },
  { name: 'Cyan',  main: '#38bdf8', glow: '#bae6fd' },
  { name: 'Rot',   main: '#f43f5e', glow: '#fda4af' },
  { name: 'Grün',  main: '#4ade80', glow: '#bbf7d0' }
];

export class StickBrawlEngine {
  constructor(opts = {}) {
    this.winTarget = Number(opts.winTarget) || 5;
    this.rng = opts.rng || Math.random;
    this.levelIndex = 0;
    this.roundNumber = 0;
    this.phase = 'lobby'; // 'lobby' | 'fighting' | 'round_over' | 'match_over'
    this.roundTimer = 0;
    this.slowMoTimer = 0;
    this.roundOverCountdown = 0;
    this.lastRoundWinnerId = null;
    this.matchWinnerId = null;

    this.players = new Map(); // id -> stickman state
    this.levelDef = LEVELS[0];
    this.platforms = [];
    this.projectiles = [];
    this.beams = [];      // transient railgun beams / melee slashes for renderer
    this.explosions = []; // transient explosion rings
    this.drops = [];      // falling/grounded weapon pickups
    this.ragdolls = [];   // knocked-out tumbling stickmen
    this.debris = [];     // shattered block cubes & sparks
    this.events = [];     // SFX triggers consumed by main.js each frame

    this._nextId = 1;
    this._dropTimer = 2.4;
  }

  syncPlayers(roster) {
    const next = new Map();
    (roster || []).forEach((r, idx) => {
      const prev = this.players.get(r.id);
      next.set(r.id, {
        id: r.id,
        name: String(r.name || `Stick ${idx + 1}`).slice(0, 14),
        slot: r.slot ?? idx,
        color: STICK_COLORS[(r.slot ?? idx) % STICK_COLORS.length].main,
        isBot: !!r.isBot,
        wins: prev ? prev.wins : 0,
        kills: prev ? prev.kills : 0,
        deflects: prev ? prev.deflects : 0,
        // Dynamic per-round state
        x: 300, y: 300, vx: 0, vy: 0,
        aimAngle: 0,
        facing: 1,
        hp: MAX_HP,
        alive: true,
        grounded: false,
        onIce: false,
        wallDir: 0, // -1 left wall, +1 right wall
        jumpsLeft: 2,
        coyoteTimer: 0,
        jumpBufferTimer: 0,
        weaponId: 'fists',
        ammo: Infinity,
        lastFireAt: 0,
        blockingUntil: 0,
        lastBlockAt: -5000,
        hitFlash: 0,
        meleeAnim: 0,
        walkPhase: 0,
        lastAttackerId: null
      });
    });
    this.players = next;
  }

  startMatch({ winTarget = 5, startLevelIndex = 0 } = {}) {
    this.winTarget = Number(winTarget) || 5;
    this.levelIndex = startLevelIndex % LEVELS.length;
    this.roundNumber = 0;
    this.matchWinnerId = null;
    for (const p of this.players.values()) {
      p.wins = 0;
      p.kills = 0;
      p.deflects = 0;
    }
    this.startNextRound();
  }

  startNextRound() {
    this.roundNumber += 1;
    this.levelDef = LEVELS[this.levelIndex % LEVELS.length];
    this.levelIndex = (this.levelIndex + 1) % LEVELS.length;
    this.platforms = cloneLevelPlatforms(this.levelDef);
    this.projectiles = [];
    this.beams = [];
    this.explosions = [];
    this.drops = [];
    this.ragdolls = [];
    this.debris = [];
    this.roundTimer = 0;
    this.slowMoTimer = 0;
    this.roundOverCountdown = 0;
    this.lastRoundWinnerId = null;
    this._dropTimer = 1.6;
    this.phase = 'fighting';

    const list = Array.from(this.players.values());
    list.forEach((p, idx) => {
      const sp = this.levelDef.spawns[idx % this.levelDef.spawns.length];
      p.x = sp.x;
      p.y = sp.y;
      p.vx = 0;
      p.vy = 0;
      p.facing = sp.x < WORLD_W * 0.5 ? 1 : -1;
      p.aimAngle = p.facing > 0 ? 0 : Math.PI;
      p.hp = MAX_HP;
      p.alive = true;
      p.grounded = false;
      p.onIce = false;
      p.wallDir = 0;
      p.jumpsLeft = 2;
      p.coyoteTimer = 0;
      p.jumpBufferTimer = 0;
      p.weaponId = 'fists';
      p.ammo = Infinity;
      p.lastFireAt = 0;
      p.blockingUntil = 0;
      p.lastBlockAt = -5000;
      p.hitFlash = 0;
      p.meleeAnim = 0;
      p.lastAttackerId = null;
    });
  }

  _emit(type, data = {}) {
    this.events.push({ type, ...data });
  }

  consumeEvents() {
    const out = this.events;
    this.events = [];
    return out;
  }

  spawnWeaponDrop(forcedWeaponId = null, xOverride = null) {
    const weaponId = forcedWeaponId || pickRandomDropWeapon(this.rng);
    const x = xOverride !== null ? xOverride : (190 + this.rng() * (WORLD_W - 380));
    const drop = {
      id: this._nextId++,
      weaponId,
      x,
      y: 36,
      vx: 0,
      vy: 35,
      grounded: false,
      isSkyDrop: true,
      swayPhase: this.rng() * Math.PI * 2,
      thrownBy: null,
      life: 24
    };
    this.drops.push(drop);
    return drop;
  }

  /**
   * Executes an attack or weapon shot for player `p` at timestamp `nowMs`.
   */
  fireWeapon(p, nowMs = Date.now()) {
    if (!p || !p.alive || this.phase !== 'fighting') return false;
    if (nowMs < p.blockingUntil) return false;
    const w = WEAPONS[p.weaponId] || WEAPONS.fists;
    if (nowMs - p.lastFireAt < w.cooldownMs) return false;

    p.lastFireAt = nowMs;
    const cos = Math.cos(p.aimAngle);
    const sin = Math.sin(p.aimAngle);
    const muzzleX = p.x + cos * 22;
    const muzzleY = p.y - 6 + sin * 22;

    // Recoil kick!
    if (w.recoil !== 0) {
      p.vx -= cos * w.recoil;
      p.vy -= sin * w.recoil * 0.72;
    }

    if (w.kind === 'melee') {
      p.meleeAnim = 0.22;
      this._emit(w.id === 'katana' ? 'katana' : 'punch', { x: muzzleX, y: muzzleY });
      this.beams.push({
        kind: 'slash',
        x: p.x, y: p.y - 6,
        angle: p.aimAngle,
        range: w.range,
        color: w.color,
        life: 0.14, maxLife: 0.14
      });

      // Katana slices enemy projectiles out of the air!
      if (w.slicesBullets) {
        for (let i = this.projectiles.length - 1; i >= 0; i--) {
          const pr = this.projectiles[i];
          if (pr.ownerId === p.id) continue;
          if (Math.hypot(pr.x - muzzleX, pr.y - muzzleY) <= w.range) {
            pr.ownerId = p.id;
            pr.vx = -pr.vx * 1.15;
            pr.vy = -pr.vy * 1.15;
            p.deflects += 1;
            this._emit('deflect', { x: pr.x, y: pr.y });
          }
        }
      }

      // Hit enemies in melee arc
      for (const other of this.players.values()) {
        if (other.id === p.id || !other.alive) continue;
        const dx = other.x - p.x;
        const dy = (other.y - 4) - (p.y - 6);
        const dist = Math.hypot(dx, dy);
        if (dist <= w.range + 16) {
          const dot = (dx * cos + dy * sin) / (dist || 1);
          if (dot > 0.15) {
            this.applyDamage(other, w.damage, cos * w.knockback, sin * w.knockback - 160, p.id, nowMs);
          }
        }
      }

      // Melee also chips destructible blocks
      for (const plat of this.platforms) {
        if (!plat.destructible || plat.destroyed) continue;
        if (muzzleX >= plat.x - 14 && muzzleX <= plat.x + plat.w + 14 && muzzleY >= plat.y - 14 && muzzleY <= plat.y + plat.h + 14) {
          this.damagePlatform(plat, w.damage);
        }
      }
    } else if (w.kind === 'beam') {
      // Instant piercing Railgun beam!
      this._emit('railgun', { x: muzzleX, y: muzzleY });
      let endX = muzzleX + cos * w.range;
      let endY = muzzleY + sin * w.range;

      // March along ray to stop at solid wall / hit enemies
      const steps = 60;
      const hitSet = new Set();
      for (let s = 1; s <= steps; s++) {
        const px = muzzleX + cos * (w.range * (s / steps));
        const py = muzzleY + sin * (w.range * (s / steps));
        let stopped = false;
        for (const plat of this.platforms) {
          if (plat.destroyed) continue;
          if (px >= plat.x && px <= plat.x + plat.w && py >= plat.y && py <= plat.y + plat.h) {
            if (plat.destructible) this.damagePlatform(plat, w.damage);
            endX = px; endY = py;
            stopped = true;
            break;
          }
        }
        for (const other of this.players.values()) {
          if (other.id === p.id || !other.alive || hitSet.has(other.id)) continue;
          if (Math.abs(px - other.x) <= 18 && Math.abs(py - other.y) <= 26) {
            hitSet.add(other.id);
            this.applyDamage(other, w.damage, cos * w.knockback, sin * w.knockback - 120, p.id, nowMs);
          }
        }
        if (stopped) break;
      }

      this.beams.push({
        kind: 'railgun',
        x1: muzzleX, y1: muzzleY, x2: endX, y2: endY,
        color: w.color,
        life: 0.24, maxLife: 0.24
      });
    } else if (w.kind === 'bullet') {
      this._emit(w.id === 'shotgun' ? 'shotgun' : 'shoot', { x: muzzleX, y: muzzleY });
      const count = w.pellets || 1;
      for (let i = 0; i < count; i++) {
        const ang = p.aimAngle + (this.rng() - 0.5) * (w.spread || 0);
        this.projectiles.push({
          id: this._nextId++,
          kind: 'bullet',
          ownerId: p.id,
          x: muzzleX,
          y: muzzleY,
          vx: Math.cos(ang) * w.speed,
          vy: Math.sin(ang) * w.speed,
          damage: w.damage,
          knockback: w.knockback,
          color: w.color,
          radius: 4,
          life: 1.8
        });
      }
    } else if (w.kind === 'rocket') {
      this._emit('rocket', { x: muzzleX, y: muzzleY });
      this.projectiles.push({
        id: this._nextId++,
        kind: 'rocket',
        ownerId: p.id,
        x: muzzleX,
        y: muzzleY,
        vx: cos * w.speed,
        vy: sin * w.speed,
        damage: w.damage,
        blastRadius: w.blastRadius,
        knockback: w.knockback,
        color: w.color,
        radius: 7,
        life: 3.0
      });
    } else if (w.kind === 'disc') {
      this._emit('shoot', { x: muzzleX, y: muzzleY });
      this.projectiles.push({
        id: this._nextId++,
        kind: 'disc',
        ownerId: p.id,
        x: muzzleX,
        y: muzzleY,
        vx: cos * w.speed,
        vy: sin * w.speed,
        damage: w.damage,
        knockback: w.knockback,
        bouncesLeft: w.bounces,
        color: w.color,
        radius: 9,
        life: 4.5
      });
    } else if (w.kind === 'snake') {
      this._emit('shoot', { x: muzzleX, y: muzzleY });
      this.projectiles.push({
        id: this._nextId++,
        kind: 'snake',
        ownerId: p.id,
        x: muzzleX,
        y: muzzleY,
        vx: cos * w.speed,
        vy: sin * w.speed - 90,
        damage: w.damage,
        knockback: w.knockback,
        color: w.color,
        radius: 7,
        phase: 0,
        life: 5.0
      });
    }

    // Consume ammo
    if (Number.isFinite(p.ammo)) {
      p.ammo -= 1;
      if (p.ammo <= 0) {
        p.weaponId = 'fists';
        p.ammo = Infinity;
      }
    }
    return true;
  }

  throwWeapon(p) {
    if (!p || !p.alive || p.weaponId === 'fists') return false;
    const cos = Math.cos(p.aimAngle);
    const sin = Math.sin(p.aimAngle);
    this.drops.push({
      id: this._nextId++,
      weaponId: p.weaponId,
      x: p.x + cos * 20,
      y: p.y - 6 + sin * 20,
      vx: cos * 560,
      vy: sin * 560 - 110,
      grounded: false,
      thrownBy: p.id,
      life: 12
    });
    p.weaponId = 'fists';
    p.ammo = Infinity;
    this._emit('punch', { x: p.x, y: p.y });
    return true;
  }

  triggerBlock(p, nowMs = Date.now()) {
    if (!p || !p.alive || nowMs - p.lastBlockAt < BLOCK_COOLDOWN_MS) return false;
    p.lastBlockAt = nowMs;
    p.blockingUntil = nowMs + BLOCK_DURATION_MS;
    return true;
  }

  damagePlatform(plat, amount) {
    if (!plat.destructible || plat.destroyed) return;
    plat.hp -= amount;
    if (plat.hp <= 0) {
      plat.destroyed = true;
      this._emit('shatter', { x: plat.x + plat.w * 0.5, y: plat.y + plat.h * 0.5 });
      for (let i = 0; i < 10; i++) {
        this.debris.push({
          x: plat.x + this.rng() * plat.w,
          y: plat.y + this.rng() * plat.h,
          vx: (this.rng() - 0.5) * 320,
          vy: -80 - this.rng() * 240,
          size: 7 + this.rng() * 8,
          color: plat.ice ? '#7dd3fc' : '#f97316',
          life: 0.9 + this.rng() * 0.5
        });
      }
    }
  }

  explode(x, y, radius, damage, knockback, ownerId, nowMs) {
    this._emit('explosion', { x, y });
    this.explosions.push({ x, y, radius, life: 0.34, maxLife: 0.34 });

    for (const plat of this.platforms) {
      if (!plat.destructible || plat.destroyed) continue;
      const cx = plat.x + plat.w * 0.5;
      const cy = plat.y + plat.h * 0.5;
      if (Math.hypot(cx - x, cy - y) <= radius + Math.max(plat.w, plat.h) * 0.5) {
        this.damagePlatform(plat, damage * 1.4);
      }
    }

    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const dx = p.x - x;
      const dy = p.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist <= radius) {
        const falloff = 1 - dist / radius;
        const nx = dist > 1 ? dx / dist : 0;
        const ny = dist > 1 ? dy / dist : -1;
        this.applyDamage(
          p,
          Math.round(damage * (0.35 + 0.65 * falloff)),
          nx * knockback * (0.5 + 0.5 * falloff),
          ny * knockback * (0.5 + 0.5 * falloff) - 240,
          ownerId,
          nowMs
        );
      }
    }
  }

  applyDamage(victim, amount, kbx, kby, attackerId, nowMs) {
    if (!victim || !victim.alive) return;
    victim.hp = Math.max(0, victim.hp - amount);
    victim.vx += kbx;
    victim.vy += kby;
    victim.hitFlash = 0.2;
    if (attackerId && attackerId !== victim.id) {
      victim.lastAttackerId = attackerId;
    }

    for (let i = 0; i < 6; i++) {
      this.debris.push({
        x: victim.x, y: victim.y - 6,
        vx: (this.rng() - 0.5) * 280 + kbx * 0.3,
        vy: (this.rng() - 0.5) * 260 + kby * 0.3,
        size: 5,
        color: victim.color,
        life: 0.45
      });
    }

    if (victim.hp <= 0) {
      this.eliminatePlayer(victim, attackerId);
    }
  }

  eliminatePlayer(victim, attackerId = null) {
    if (!victim.alive) return;
    victim.alive = false;
    const killerId = attackerId || victim.lastAttackerId;
    if (killerId && killerId !== victim.id && this.players.has(killerId)) {
      this.players.get(killerId).kills += 1;
    }

    // Spawn tumbling ragdoll!
    this.ragdolls.push({
      x: victim.x,
      y: victim.y,
      vx: victim.vx * 0.85,
      vy: Math.min(-180, victim.vy * 0.8),
      angle: 0,
      vAngle: (victim.vx >= 0 ? 1 : -1) * (8 + this.rng() * 6),
      color: victim.color,
      life: 3.5
    });

    this._emit('ko', { x: victim.x, y: victim.y });

    // Check round end
    const alive = Array.from(this.players.values()).filter((p) => p.alive);
    if (alive.length <= 1 && this.phase === 'fighting') {
      this.slowMoTimer = 0.75;
      this.roundOverCountdown = 2.0;
      this.phase = 'round_over';
      if (alive.length === 1) {
        const w = alive[0];
        w.wins += 1;
        this.lastRoundWinnerId = w.id;
        if (w.wins >= this.winTarget) {
          this.matchWinnerId = w.id;
          this.phase = 'match_over';
          this._emit('victory');
        }
      } else {
        this.lastRoundWinnerId = null; // Draw!
      }
    }
  }

  /**
   * Smart AI input generator for Bot Stickmen (chases drops, avoids gaps, aims & fights!).
   */
  computeBotInput(bot, nowMs) {
    const input = { left: false, right: false, jump: false, fire: false, block: false, throwW: false, aimAngle: bot.aimAngle };
    if (!bot.alive || this.phase !== 'fighting') return input;

    // 1. Find nearest living enemy
    let enemy = null;
    let enemyDist = Infinity;
    for (const p of this.players.values()) {
      if (p.id === bot.id || !p.alive) continue;
      const d = Math.hypot(p.x - bot.x, p.y - bot.y);
      if (d < enemyDist) { enemyDist = d; enemy = p; }
    }

    // 2. If unarmed, prioritize nearest weapon drop
    let targetX = enemy ? enemy.x : WORLD_W * 0.5;
    let targetY = enemy ? enemy.y : 350;
    if (bot.weaponId === 'fists' && this.drops.length > 0) {
      let bestDrop = null;
      let bestD = Infinity;
      for (const dr of this.drops) {
        if (dr.y > 580) continue;
        const d = Math.hypot(dr.x - bot.x, dr.y - bot.y);
        if (d < bestD) { bestD = d; bestDrop = dr; }
      }
      if (bestDrop && bestD < 480) {
        targetX = bestDrop.x;
        targetY = bestDrop.y;
      }
    }

    // Stay away from lethal side edges
    if (bot.x < 130) input.right = true;
    else if (bot.x > WORLD_W - 130) input.left = true;
    else if (bot.weaponId !== 'fists' && enemy && enemyDist < 180) {
      // Maintain gun spacing
      if (enemy.x > bot.x) input.left = true;
      else input.right = true;
    } else if (Math.abs(targetX - bot.x) > 36) {
      if (targetX > bot.x) input.right = true;
      else input.left = true;
    }

    // Jump if target is higher, or falling near bottom, or stuck on wall
    if ((targetY < bot.y - 50 && bot.grounded) || bot.y > 550 || bot.wallDir !== 0) {
      input.jump = true;
    }

    // Aim & attack enemy
    if (enemy) {
      input.aimAngle = Math.atan2((enemy.y - 6) - (bot.y - 6), enemy.x - bot.x);
      const w = WEAPONS[bot.weaponId] || WEAPONS.fists;
      const wantFire = w.kind === 'melee' ? enemyDist < w.range + 22 : enemyDist < 680;
      if (wantFire && this.rng() < 0.35) {
        input.fire = true;
      }
    }

    // Occasionally block incoming nearby bullet!
    for (const pr of this.projectiles) {
      if (pr.ownerId !== bot.id && Math.hypot(pr.x - bot.x, pr.y - bot.y) < 75 && this.rng() < 0.25) {
        input.block = true;
        break;
      }
    }

    return input;
  }

  /**
   * Advances the entire physics & combat simulation by `rawDt` seconds.
   * `inputsById`: Map or Object of `playerId -> { left, right, jump, fire, block, throwW, aimAngle }`.
   */
  step(rawDt, inputsById = {}, nowMs = Date.now()) {
    let dt = Math.min(0.04, Math.max(0, rawDt));
    if (this.slowMoTimer > 0) {
      this.slowMoTimer = Math.max(0, this.slowMoTimer - dt);
      dt *= 0.25;
    }

    if (this.phase === 'round_over') {
      this.roundOverCountdown -= rawDt;
      if (this.roundOverCountdown <= 0) {
        this.startNextRound();
        return;
      }
    }

    if (this.phase !== 'fighting' && this.phase !== 'round_over') return;
    this.roundTimer += dt;

    // 1. Update moving platforms
    for (const plat of this.platforms) {
      if (plat.destroyed) continue;
      plat.prevX = plat.x;
      plat.prevY = plat.y;
      if (plat.moveAxis === 'x') {
        plat.x = plat.baseX + Math.sin(this.roundTimer * plat.moveSpeed + (plat.movePhase || 0)) * plat.moveAmp;
      } else if (plat.moveAxis === 'y') {
        plat.y = plat.baseY + Math.sin(this.roundTimer * plat.moveSpeed + (plat.movePhase || 0)) * plat.moveAmp;
      }
    }

    // 2. Spawn weapon drops periodically
    if (this.phase === 'fighting') {
      this._dropTimer -= dt;
      if (this._dropTimer <= 0 && this.drops.length < 4) {
        this.spawnWeaponDrop();
        this._dropTimer = 3.2 + this.rng() * 2.2;
      }
    }

    // 3. Step Stickmen
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt);
      if (p.meleeAnim > 0) p.meleeAnim = Math.max(0, p.meleeAnim - dt);

      const inp = p.isBot
        ? this.computeBotInput(p, nowMs)
        : (inputsById[p.id] || {});

      if (typeof inp.aimAngle === 'number' && !Number.isNaN(inp.aimAngle)) {
        p.aimAngle = inp.aimAngle;
        p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
      }

      const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
      const accel = p.onIce ? ICE_ACCEL : (p.grounded ? MOVE_ACCEL : AIR_ACCEL);
      if (moveDir !== 0) {
        // Snappy turn-around braking on normal ground (preserves strong recoil kicks above run speed)
        if (p.grounded && !p.onIce && Math.sign(p.vx) === -moveDir && Math.abs(p.vx) <= MAX_RUN_SPEED * 1.15) {
          p.vx *= Math.max(0, 1 - 24 * dt);
        }
        p.vx += moveDir * accel * dt;
        if (Math.abs(p.vx) > MAX_RUN_SPEED && Math.sign(p.vx) === moveDir) {
          const damp = p.grounded && !p.onIce ? 14 : 6;
          p.vx += (moveDir * MAX_RUN_SPEED - p.vx) * Math.min(1, dt * damp);
        }
        p.walkPhase += dt * 16;
      } else {
        if (p.grounded) {
          const friction = p.onIce ? 1.5 : GROUND_FRICTION;
          p.vx *= Math.exp(-friction * dt);
          if (Math.abs(p.vx) < (p.onIce ? 5 : 14)) p.vx = 0;
        } else {
          p.vx *= Math.exp(-2.4 * dt);
          if (Math.abs(p.vx) < 6) p.vx = 0;
        }
      }

      // Coyote Time & Jump Buffering for rock-solid Double-Jump feel
      if (p.grounded) {
        p.coyoteTimer = COYOTE_TIME;
      } else if (p.coyoteTimer > 0) {
        p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
        if (p.coyoteTimer === 0 && p.jumpsLeft > 1) {
          p.jumpsLeft = 1; // Walked off ledge without jumping -> still have 1 air double-jump!
        }
      }
      if (inp.jump) {
        p.jumpBufferTimer = JUMP_BUFFER_TIME;
      } else if (p.jumpBufferTimer > 0) {
        p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
      }

      // Jump / Wall-Jump / Double-Jump
      if (p.jumpBufferTimer > 0) {
        if (p.grounded || p.coyoteTimer > 0) {
          p.vy = JUMP_VY;
          p.grounded = false;
          p.coyoteTimer = 0;
          p.jumpBufferTimer = 0;
          p.jumpsLeft = 1;
          this._emit('jump', { x: p.x, y: p.y });
        } else if (p.wallDir !== 0) {
          p.vx = -p.wallDir * WALL_JUMP_VX;
          p.vy = WALL_JUMP_VY;
          p.wallDir = 0;
          p.jumpBufferTimer = 0;
          p.jumpsLeft = 1;
          this._emit('jump', { x: p.x, y: p.y });
        } else if (inp.jump && p.jumpsLeft > 0) {
          p.vy = JUMP_VY * 0.94;
          p.jumpsLeft -= 1;
          p.jumpBufferTimer = 0;
          this._emit('jump', { x: p.x, y: p.y });
          this.beams.push({
            kind: 'jump_ring',
            x: p.x,
            y: p.y + PLAYER_H * 0.45,
            color: p.color,
            life: 0.24,
            maxLife: 0.24
          });
        }
      }

      // Gravity & Wall-slide
      p.vy += GRAVITY * dt;
      if (p.wallDir !== 0 && p.vy > 180) p.vy = 180;

      const prevY = p.y;
      p.x += p.vx * dt;
      p.y += p.vy * dt;

      // Platform collisions
      p.grounded = false;
      p.onIce = false;
      p.wallDir = 0;
      const halfW = PLAYER_W * 0.5;
      const halfH = PLAYER_H * 0.5;

      for (const plat of this.platforms) {
        if (plat.destroyed) continue;
        if (p.x + halfW > plat.x && p.x - halfW < plat.x + plat.w &&
            p.y + halfH > plat.y && p.y - halfH < plat.y + plat.h) {
          const prevBot = prevY + halfH;
          if (p.vy >= 0 && prevBot <= plat.y + 18) {
            p.y = plat.y - halfH;
            p.vy = 0;
            p.grounded = true;
            p.onIce = !!plat.ice;
            p.jumpsLeft = 2;
            // Ride moving platform cleanly
            p.x += (plat.x - plat.prevX);
            p.y += (plat.y - plat.prevY);
          } else if (p.vy < 0 && prevY - halfH >= plat.y + plat.h - 16) {
            p.y = plat.y + plat.h + halfH;
            p.vy = 0;
          } else if (p.x < plat.x + plat.w * 0.5) {
            p.x = plat.x - halfW;
            p.vx = Math.min(0, p.vx);
            p.wallDir = 1;
          } else {
            p.x = plat.x + plat.w + halfW;
            p.vx = Math.max(0, p.vx);
            p.wallDir = -1;
          }
        }
      }

      // Bounce pads
      for (const pad of this.levelDef.bouncePads || []) {
        if (p.x + halfW > pad.x && p.x - halfW < pad.x + pad.w &&
            p.y + halfH >= pad.y && p.y + halfH <= pad.y + pad.h + 14 && p.vy >= -50) {
          p.vy = pad.boostVy;
          p.grounded = false;
          p.jumpsLeft = 1;
          this._emit('bounce', { x: p.x, y: p.y });
        }
      }

      // Periodic Laser hazards
      for (const las of this.levelDef.lasers || []) {
        const cycle = (this.roundTimer + (las.phaseOffset || 0)) % las.periodSec;
        if (cycle < las.activeSec) {
          if (Math.abs(p.x - las.x1) < 16 && p.y > las.y1 && p.y < las.y2) {
            this.applyDamage(p, 120 * dt, (p.x < las.x1 ? -1 : 1) * 280, -180, null, nowMs);
          }
        }
      }

      // Block / Throw / Fire actions
      if (inp.block) this.triggerBlock(p, nowMs);
      if (inp.throwW) this.throwWeapon(p);
      if (inp.fire) this.fireWeapon(p, nowMs);

      // Ring-out / Lava KO
      const lethalY = this.levelDef.lavaY ? this.levelDef.lavaY - 6 : VOID_Y;
      if (p.y > lethalY || p.x < -120 || p.x > WORLD_W + 120) {
        this.eliminatePlayer(p);
      }
    }

    // 4. Step Weapon Drops (gravity, platform landing, player pickup, thrown-weapon bonk!)
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const dr = this.drops[i];
      dr.life -= dt;
      if (dr.life <= 0 || dr.y > VOID_Y) {
        this.drops.splice(i, 1);
        continue;
      }
      if (dr.isSkyDrop && !dr.grounded && !dr.thrownBy) {
        // Gentle slow parachute float for sky-dropped weapons!
        dr.vy = Math.min(MAX_DROP_FALL_SPEED, dr.vy + GRAVITY * 0.16 * dt);
        dr.swayPhase = (dr.swayPhase || 0) + dt * 2.8;
        dr.vx = Math.sin(dr.swayPhase) * 28;
      } else {
        dr.vy += GRAVITY * 0.52 * dt;
        dr.vx *= Math.max(0, 1 - 2.5 * dt);
      }
      dr.x += dr.vx * dt;
      dr.y += dr.vy * dt;

      for (const plat of this.platforms) {
        if (plat.destroyed) continue;
        if (dr.x > plat.x && dr.x < plat.x + plat.w && dr.y + 12 >= plat.y && dr.y <= plat.y + 18 && dr.vy >= 0) {
          dr.y = plat.y - 12;
          dr.vy = 0;
          dr.vx *= 0.6;
          dr.grounded = true;
          dr.isSkyDrop = false;
          dr.thrownBy = null;
        }
      }

      let consumed = false;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (Math.hypot(p.x - dr.x, p.y - dr.y) < 30) {
          if (dr.thrownBy && dr.thrownBy !== p.id && Math.hypot(dr.vx, dr.vy) > 180) {
            this.applyDamage(p, 18, dr.vx * 0.7, -200, dr.thrownBy, nowMs);
            dr.thrownBy = null;
            dr.vx *= -0.3;
          } else if (p.weaponId === 'fists' && dr.thrownBy !== p.id) {
            p.weaponId = dr.weaponId;
            p.ammo = WEAPONS[dr.weaponId].ammo;
            this._emit('pickup', { x: p.x, y: p.y });
            consumed = true;
            break;
          }
        }
      }
      if (consumed) this.drops.splice(i, 1);
    }

    // 5. Step Projectiles (Bullets, Rockets, Bouncy Discs, Homing Snakes)
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.life <= 0 || pr.x < -100 || pr.x > WORLD_W + 100 || pr.y > VOID_Y) {
        this.projectiles.splice(i, 1);
        continue;
      }

      if (pr.kind === 'snake') {
        pr.phase = (pr.phase || 0) + dt * 16;
        pr.vy += GRAVITY * 0.65 * dt;
        // Home horizontally toward nearest living enemy
        let target = null, bestD = Infinity;
        for (const p of this.players.values()) {
          if (p.id === pr.ownerId || !p.alive) continue;
          const d = Math.hypot(p.x - pr.x, p.y - pr.y);
          if (d < bestD) { bestD = d; target = p; }
        }
        if (target) {
          pr.vx += Math.sign(target.x - pr.x) * 650 * dt;
          pr.vx = Math.max(-340, Math.min(340, pr.vx));
          if (target.y < pr.y - 35 && Math.abs(pr.vy) < 20) pr.vy = -420;
        }
      }

      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;

      // Platform hit
      let removeProj = false;
      for (const plat of this.platforms) {
        if (plat.destroyed) continue;
        if (pr.x + pr.radius > plat.x && pr.x - pr.radius < plat.x + plat.w &&
            pr.y + pr.radius > plat.y && pr.y - pr.radius < plat.y + plat.h) {
          if (pr.kind === 'rocket') {
            this.explode(pr.x, pr.y, pr.blastRadius, pr.damage, pr.knockback, pr.ownerId, nowMs);
            removeProj = true;
          } else if (pr.kind === 'disc' && pr.bouncesLeft > 0) {
            pr.bouncesLeft -= 1;
            const prevX = pr.x - pr.vx * dt;
            if (prevX <= plat.x || prevX >= plat.x + plat.w) pr.vx = -pr.vx;
            else pr.vy = -pr.vy;
            this._emit('deflect', { x: pr.x, y: pr.y });
          } else if (pr.kind === 'snake') {
            if (pr.vy > 0 && pr.y - pr.vy * dt <= plat.y + 8) {
              pr.y = plat.y - pr.radius;
              pr.vy = 0;
            } else {
              pr.vx = -pr.vx;
            }
          } else {
            if (plat.destructible) this.damagePlatform(plat, pr.damage);
            removeProj = true;
          }
          break;
        }
      }

      if (removeProj) {
        this.projectiles.splice(i, 1);
        continue;
      }

      // Player hit (with Bullet Deflection Parry!)
      for (const p of this.players.values()) {
        if (!p.alive || p.id === pr.ownerId) continue;
        if (Math.abs(pr.x - p.x) <= 15 + pr.radius && Math.abs(pr.y - p.y) <= 24 + pr.radius) {
          if (nowMs < p.blockingUntil) {
            // PARRY DEFLECT! Send projectile right back at attacker!
            pr.ownerId = p.id;
            pr.vx = -pr.vx * 1.25;
            pr.vy = -pr.vy * 1.25;
            p.deflects += 1;
            this.slowMoTimer = 0.08;
            this._emit('deflect', { x: pr.x, y: pr.y });
            break;
          }

          if (pr.kind === 'rocket') {
            this.explode(pr.x, pr.y, pr.blastRadius, pr.damage, pr.knockback, pr.ownerId, nowMs);
          } else {
            const spd = Math.hypot(pr.vx, pr.vy) || 1;
            this.applyDamage(p, pr.damage, (pr.vx / spd) * pr.knockback, (pr.vy / spd) * pr.knockback - 120, pr.ownerId, nowMs);
          }
          this.projectiles.splice(i, 1);
          break;
        }
      }
    }

    // 6. Step Ragdolls, Debris, Beams, Explosions
    for (let i = this.ragdolls.length - 1; i >= 0; i--) {
      const r = this.ragdolls[i];
      r.life -= dt;
      r.vy += GRAVITY * dt;
      r.x += r.vx * dt;
      r.y += r.vy * dt;
      r.angle += r.vAngle * dt;
      for (const plat of this.platforms) {
        if (!plat.destroyed && r.x > plat.x && r.x < plat.x + plat.w && r.y + 18 > plat.y && r.y < plat.y + 18 && r.vy > 0) {
          r.y = plat.y - 18;
          r.vy = -r.vy * 0.45;
          r.vx *= 0.72;
          r.vAngle *= 0.75;
        }
      }
      if (r.life <= 0 || r.y > VOID_Y + 80) this.ragdolls.splice(i, 1);
    }

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const d = this.debris[i];
      d.life -= dt;
      d.vy += GRAVITY * 0.75 * dt;
      d.x += d.vx * dt;
      d.y += d.vy * dt;
      if (d.life <= 0) this.debris.splice(i, 1);
    }
    for (let i = this.beams.length - 1; i >= 0; i--) {
      this.beams[i].life -= dt;
      if (this.beams[i].life <= 0) this.beams.splice(i, 1);
    }
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      this.explosions[i].life -= dt;
      if (this.explosions[i].life <= 0) this.explosions.splice(i, 1);
    }
  }
}
