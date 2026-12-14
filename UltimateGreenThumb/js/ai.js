// Ultimate GreenThumb – Smart UCH Bot AI (Party-Box Cursor, Strategic Placement & Wall-Jump Platforming)

import { TILE, PARTS_BY_ID } from './catalog.js';
import { PLAYER_W, PLAYER_H } from './engine.js';

export class BotController {
  constructor() {
    this.botMemory = new Map(); // playerId -> { targetBoxIdx, grabDelay, placeTarget, placeDelay, jumpCooldown, stuckTimer, lastX }
  }

  ensureState(bot) {
    let st = this.botMemory.get(bot.id);
    if (!st) {
      st = {
        roundSeen: -1,
        phaseSeen: '',
        targetBoxIdx: -1,
        grabDelay: 0.4,
        placeTarget: null,
        placeDelay: 0.8,
        jumpCooldown: 0,
        stuckTimer: 0,
        lastX: 0
      };
      this.botMemory.set(bot.id, st);
    }
    return st;
  }

  updateBots(engine, dt) {
    for (const p of engine.players) {
      if (!p.isBot) continue;
      const st = this.ensureState(p);
      if (st.roundSeen !== engine.round || st.phaseSeen !== engine.phase) {
        st.roundSeen = engine.round;
        st.phaseSeen = engine.phase;
        st.targetBoxIdx = -1;
        st.grabDelay = 0.35 + Math.random() * 0.75;
        st.placeTarget = null;
        st.placeDelay = 0.75 + Math.random() * 1.3;
        st.jumpCooldown = 0;
        st.stuckTimer = 0;
        st.lastX = p.x;
      }

      if (engine.phase === 'partybox') {
        this.stepPartyBoxBot(engine, p, st, dt);
      } else if (engine.phase === 'place') {
        this.stepPlaceBot(engine, p, st, dt);
      } else if (engine.phase === 'run') {
        this.stepRunBot(engine, p, st, dt);
      }
    }
  }

  stepPartyBoxBot(engine, bot, st, dt) {
    bot.input.left = bot.input.right = bot.input.up = bot.input.down = false;
    bot.input.actionPressed = false;
    if (bot.pickedPart) return;

    st.grabDelay -= dt;

    // Pick a desirable available item
    let item = st.targetBoxIdx >= 0 ? engine.partyBoxItems[st.targetBoxIdx] : null;
    if (!item || item.takenBy) {
      const free = engine.partyBoxItems.filter((i) => !i.takenBy);
      if (free.length === 0) return;
      // Early rounds prefer blocks/helpers; later rounds love traps & coins!
      free.sort((a, b) => this.scorePartyItem(engine, b.type) - this.scorePartyItem(engine, a.type));
      const pickIdx = Math.min(free.length - 1, Math.floor(Math.random() * Math.min(2, free.length)));
      item = free[pickIdx];
      st.targetBoxIdx = item.idx;
    }

    const dx = item.x - bot.boxCursorX;
    const dy = item.y - bot.boxCursorY;
    if (Math.abs(dx) > 0.03) {
      bot.input.right = dx > 0;
      bot.input.left = dx < 0;
    }
    if (Math.abs(dy) > 0.03) {
      bot.input.down = dy > 0;
      bot.input.up = dy < 0;
    }

    if (Math.hypot(dx, dy) < 0.075 && st.grabDelay <= 0) {
      bot.input.actionPressed = true;
    }
  }

  scorePartyItem(engine, type) {
    const def = PARTS_BY_ID[type];
    if (!def) return 0;
    let w = 5 + Math.random() * 4;
    if (engine.round <= 2 && (def.category === 'block' || def.category === 'helper')) w += 6;
    if (engine.round >= 2 && def.category === 'trap') w += 6;
    if (type === 'coin') w += 5;
    return w;
  }

  stepPlaceBot(engine, bot, st, dt) {
    bot.input.actionPressed = false;
    bot.input.rotatePressed = false;
    if (bot.placed || !bot.pickedPart) return;

    if (!st.placeTarget) {
      st.placeTarget = this.findSmartPlacement(engine, bot);
    }

    st.placeDelay -= dt;
    const tgt = st.placeTarget;
    if (!tgt) return;

    // Smoothly step grid cursor toward target so human players see where the bot is building!
    if (Math.random() < 0.35) {
      if (bot.placeGx < tgt.gx) bot.placeGx += 1;
      else if (bot.placeGx > tgt.gx) bot.placeGx -= 1;
      if (bot.placeGy < tgt.gy) bot.placeGy += 1;
      else if (bot.placeGy > tgt.gy) bot.placeGy -= 1;
      bot.placeRot = tgt.rot;
      bot.placeFlipX = tgt.flipX;
    }

    if (st.placeDelay <= 0 && bot.placeGx === tgt.gx && bot.placeGy === tgt.gy) {
      if (!engine.canPlacePart(bot.pickedPart, tgt.gx, tgt.gy, tgt.rot, tgt.flipX)) {
        // Another player built there first! Recompute target
        st.placeTarget = this.findSmartPlacement(engine, bot);
        st.placeDelay = 0.25;
        return;
      }
      bot.input.actionPressed = true;
    }
  }

  findSmartPlacement(engine, bot) {
    const type = bot.pickedPart;
    const def = PARTS_BY_ID[type];
    const s = engine.map.start;
    const g = engine.map.goal;
    const minX = Math.max(2, Math.min(s.gx, g.gx) - 1);
    const maxX = Math.min(engine.map.cols - 3, Math.max(s.gx, g.gx) + 1);
    const minY = Math.max(3, Math.min(s.gy, g.gy) - 4);
    const maxY = Math.min(engine.map.rows - 3, Math.max(s.gy, g.gy) + 4);

    if (def?.isBomb) {
      // Bomb opponent traps if any exist!
      const enemyTraps = engine.map.parts.filter((p) => !p.indestructible && p.ownerId !== bot.id);
      if (enemyTraps.length > 0) {
        const pick = enemyTraps[Math.floor(Math.random() * enemyTraps.length)];
        return { gx: pick.gx, gy: pick.gy, rot: 0, flipX: false };
      }
      return { gx: Math.floor((s.gx + g.gx) / 2), gy: 2, rot: 0, flipX: false };
    }

    const occupied = engine.buildOccupiedGridSet();
    let best = null;
    let bestScore = -999;

    for (let attempt = 0; attempt < 55; attempt++) {
      const gx = minX + Math.floor(Math.random() * Math.max(1, maxX - minX + 1));
      const gy = minY + Math.floor(Math.random() * Math.max(1, maxY - minY + 1));
      const rot = def?.rotatable && def.category === 'trap' ? 0 : 0;
      const flipX = def?.flippable ? Math.random() < 0.5 : false;
      if (!engine.canPlacePart(type, gx, gy, rot, flipX)) continue;

      // Interpolated ideal path line between start and goal
      const t = (gx - s.gx) / Math.max(1, g.gx - s.gx);
      const idealY = s.gy + (g.gy - s.gy) * Math.max(0, Math.min(1, t));
      let sc = -Math.abs(gy - idealY) * 1.4 + Math.random() * 2.5;

      const hasGroundBelow = occupied.has(`${gx},${gy + 1}`) || occupied.has(`${gx},${gy + 2}`);
      if (def?.category === 'trap' || type === 'spring') {
        // Traps & springs love sitting right on top of solid terrain!
        if (occupied.has(`${gx},${gy + 1}`)) sc += 9;
      } else if (def?.category === 'block' || def?.category === 'surface' || def?.category === 'helper') {
        // Platforms love bridging empty air gaps!
        if (!hasGroundBelow) sc += 6;
      }

      if (sc > bestScore) {
        bestScore = sc;
        best = { gx, gy, rot, flipX };
      }
    }

    if (best) return best;

    // Fallback scan anywhere valid
    for (let gy = 3; gy < engine.map.rows - 2; gy++) {
      for (let gx = 2; gx < engine.map.cols - 2; gx++) {
        if (engine.canPlacePart(type, gx, gy, 0, false)) {
          return { gx, gy, rot: 0, flipX: false };
        }
      }
    }
    return { gx: bot.placeGx, gy: bot.placeGy, rot: 0, flipX: false };
  }

  stepRunBot(engine, bot, st, dt) {
    const inp = bot.input;
    inp.left = false;
    inp.right = false;
    inp.down = false;
    inp.jumpPressed = false;

    if (!bot.alive || bot.finished) {
      inp.jump = false;
      inp.sprint = false;
      return;
    }

    st.jumpCooldown = Math.max(0, st.jumpCooldown - dt);

    const goalX = (engine.map.goal.gx + 0.5) * TILE;
    const goalY = engine.map.goal.gy * TILE;
    const cx = bot.x + PLAYER_W / 2;
    const cy = bot.y + PLAYER_H / 2;

    // Also opportunistically target nearby unclaimed coin if close!
    let targetX = goalX;
    let targetY = goalY;
    for (const c of engine.activeCoins) {
      if (!c.taken && Math.hypot(c.x - cx, c.y - cy) < TILE * 5.5) {
        targetX = c.x;
        targetY = c.y;
        break;
      }
    }

    const dir = targetX >= cx ? 1 : -1;
    if (Math.abs(targetX - cx) > 10) {
      if (dir > 0) inp.right = true;
      else inp.left = true;
    }
    inp.sprint = Math.abs(targetX - cx) > TILE * 3.5;

    // Track if stuck against an obstacle
    if (Math.abs(bot.x - st.lastX) < 1.2) {
      st.stuckTimer += dt;
    } else {
      st.stuckTimer = 0;
      st.lastX = bot.x;
    }

    const { solids, oneWays } = engine.collectColliders();
    const probeX = cx + dir * (PLAYER_W * 0.9 + 14);
    const footY = bot.y + PLAYER_H + 8;

    // Check if ground exists ahead
    let groundAhead = false;
    for (const s of solids) {
      if (probeX >= s.x && probeX <= s.x + s.w && footY >= s.y - 4 && footY <= s.y + TILE * 1.5) {
        groundAhead = true;
        break;
      }
    }
    if (!groundAhead) {
      for (const ow of oneWays) {
        if (probeX >= ow.x && probeX <= ow.x + ow.w && footY >= ow.y - 6 && footY <= ow.y + TILE * 1.5) {
          groundAhead = true;
          break;
        }
      }
    }

    // Check if hazard is directly ahead
    const hazardAhead = engine.map.parts.some((part) => {
      const def = PARTS_BY_ID[part.type];
      if (!def || def.category !== 'trap') return false;
      const hx = (part.gx + 0.5) * TILE;
      const hy = (part.gy + 0.5) * TILE;
      return Math.abs(hx - (cx + dir * 34)) < 38 && Math.abs(hy - cy) < 42;
    });

    const wantClimb = targetY < cy - TILE * 1.1;
    const shouldJump =
      (bot.onGround && (!groundAhead || hazardAhead || st.stuckTimer > 0.16 || (wantClimb && Math.random() < 0.08))) ||
      (!bot.onGround && bot.wallDir !== 0 && (bot.vy > -40 || wantClimb));

    if (shouldJump && st.jumpCooldown <= 0) {
      inp.jumpPressed = true;
      inp.jump = true;
      st.jumpCooldown = 0.18 + Math.random() * 0.08;
    } else if (bot.vy >= 0) {
      inp.jump = false;
    }
  }
}
