// Table Hockey – Pure 2D Rigid-Circle Air/Table Hockey Physics Engine & AI
// Coordinate space: 1000 x 600 landscape rink with rounded corners and centered goals.

export const RINK_W = 1000;
export const RINK_H = 600;
export const GOAL_W = 210;
export const GOAL_TOP = (RINK_H - GOAL_W) / 2;       // 195
export const GOAL_BOTTOM = (RINK_H + GOAL_W) / 2;    // 405
export const CORNER_R = 66;

export const PUCK_R = 21;
export const MALLET_R = 36;
export const MAX_PUCK_SPEED = 1480;
export const PUCK_FRICTION = 0.9965; // per 60Hz frame
export const WALL_RESTITUTION = 0.92;
export const MALLET_RESTITUTION = 0.94;
export const SUBSTEPS = 4;

export const AI_PRESETS = {
  easy:   { label: 'Leicht', maxSpeed: 420, reactZone: 0.56, jitter: 28, aggression: 0.55 },
  medium: { label: 'Mittel', maxSpeed: 640, reactZone: 0.64, jitter: 12, aggression: 0.78 },
  hard:   { label: 'Schwer', maxSpeed: 900, reactZone: 0.72, jitter: 2,  aggression: 0.96 }
};

export function createMatchState({ targetScore = 7, aiLevel = 'medium' } = {}) {
  const s = {
    targetScore: Math.max(1, Math.min(21, Number(targetScore) || 7)),
    aiLevel: AI_PRESETS[aiLevel] ? aiLevel : 'medium',
    scores: [0, 0],
    winner: null,        // null | 0 | 1
    pauseTimer: 0.65,    // brief face-off pause before puck moves
    lastScorer: null,
    puck: { x: RINK_W / 2, y: RINK_H / 2, vx: 0, vy: 0, r: PUCK_R },
    mallets: [
      { x: 170, y: RINK_H / 2, vx: 0, vy: 0, tx: 170, ty: RINK_H / 2, r: MALLET_R },
      { x: RINK_W - 170, y: RINK_H / 2, vx: 0, vy: 0, tx: RINK_W - 170, ty: RINK_H / 2, r: MALLET_R }
    ],
    aiSeed: 0
  };
  return s;
}

export function clampMalletTarget(side, x, y) {
  const r = MALLET_R;
  const minX = side === 0 ? r + 8 : RINK_W / 2 + r + 4;
  const maxX = side === 0 ? RINK_W / 2 - r - 4 : RINK_W - r - 8;
  const minY = r + 8;
  const maxY = RINK_H - r - 8;
  return {
    x: Math.max(minX, Math.min(maxX, x)),
    y: Math.max(minY, Math.min(maxY, y))
  };
}

export function resetAfterGoal(state, serveToSide) {
  // Drop puck on the side that just conceded (classic table hockey serve)
  const puckX = serveToSide === 0 ? RINK_W * 0.34 : (serveToSide === 1 ? RINK_W * 0.66 : RINK_W * 0.5);
  state.puck.x = puckX;
  state.puck.y = RINK_H / 2;
  state.puck.vx = 0;
  state.puck.vy = 0;

  state.mallets[0].x = state.mallets[0].tx = 155;
  state.mallets[0].y = state.mallets[0].ty = RINK_H / 2;
  state.mallets[0].vx = state.mallets[0].vy = 0;

  state.mallets[1].x = state.mallets[1].tx = RINK_W - 155;
  state.mallets[1].y = state.mallets[1].ty = RINK_H / 2;
  state.mallets[1].vx = state.mallets[1].vy = 0;

  state.pauseTimer = 1.05;
}

/**
 * Computes AI target position for right-side mallet (side 1).
 */
export function updateAiTarget(state, dt) {
  const cfg = AI_PRESETS[state.aiLevel] || AI_PRESETS.medium;
  const m = state.mallets[1];
  const p = state.puck;
  state.aiSeed += dt * 3.1;

  const homeX = RINK_W - 125;
  const homeY = RINK_H / 2 + Math.sin(state.aiSeed * 0.9) * 18;

  let desiredX = homeX;
  let desiredY = homeY;

  const puckOnMySide = p.x > RINK_W * (1 - cfg.reactZone);
  const puckHeadingRight = p.vx > 45;

  if (puckOnMySide) {
    if (p.x > m.x - 6) {
      // Puck got behind the AI mallet -> circle safely around it to avoid an own-goal!
      desiredX = Math.min(RINK_W - MALLET_R - 14, p.x + MALLET_R + 28);
      const offsetY = p.y > RINK_H / 2 ? -68 : 68;
      desiredY = Math.max(MALLET_R + 18, Math.min(RINK_H - MALLET_R - 18, p.y + offsetY));
    } else {
      // Attack the puck directly toward the left goal!
      const leadT = Math.min(0.18, Math.hypot(p.x - m.x, p.y - m.y) / Math.max(250, cfg.maxSpeed));
      const predX = p.x + p.vx * leadT * cfg.aggression;
      const predY = p.y + p.vy * leadT * cfg.aggression;
      desiredX = Math.max(RINK_W / 2 + MALLET_R + 6, predX - 8);
      desiredY = predY + Math.sin(state.aiSeed * 2.3) * cfg.jitter;
    }
  } else if (puckHeadingRight) {
    // Predict defensive intercept in front of right goal crease
    const t = Math.min(0.6, (homeX - p.x) / Math.max(120, p.vx));
    let predY = p.y + p.vy * t;
    if (predY < 0) predY = -predY;
    if (predY > RINK_H) predY = 2 * RINK_H - predY;
    desiredX = homeX;
    desiredY = Math.max(GOAL_TOP - 20, Math.min(GOAL_BOTTOM + 20, predY));
  }

  // Smoothly move AI target toward desired position capped by maxSpeed
  const dx = desiredX - m.x;
  const dy = desiredY - m.y;
  const dist = Math.hypot(dx, dy);
  const maxStep = cfg.maxSpeed * dt;
  const clamped = dist > maxStep && dist > 0.001
    ? clampMalletTarget(1, m.x + (dx / dist) * maxStep, m.y + (dy / dist) * maxStep)
    : clampMalletTarget(1, desiredX, desiredY);

  m.tx = clamped.x;
  m.ty = clamped.y;
}

/**
 * Resolves puck collision against rounded rink corners so the puck never sticks.
 */
function collideRoundedCorners(p, events) {
  const r = CORNER_R;
  const innerMinX = r;
  const innerMaxX = RINK_W - r;
  const innerMinY = r;
  const innerMaxY = RINK_H - r;

  let cx = null;
  let cy = null;
  if (p.x < innerMinX && p.y < innerMinY) { cx = innerMinX; cy = innerMinY; }
  else if (p.x > innerMaxX && p.y < innerMinY) { cx = innerMaxX; cy = innerMinY; }
  else if (p.x < innerMinX && p.y > innerMaxY) { cx = innerMinX; cy = innerMaxY; }
  else if (p.x > innerMaxX && p.y > innerMaxY) { cx = innerMaxX; cy = innerMaxY; }

  if (cx === null) return;
  const dx = p.x - cx;
  const dy = p.y - cy;
  const dist = Math.hypot(dx, dy);
  const maxDist = r - p.r;
  if (dist > maxDist && dist > 0.0001) {
    const nx = dx / dist;
    const ny = dy / dist;
    p.x = cx + nx * maxDist;
    p.y = cy + ny * maxDist;
    const vn = p.vx * nx + p.vy * ny;
    if (vn > 0) {
      p.vx -= (1 + WALL_RESTITUTION) * vn * nx;
      p.vy -= (1 + WALL_RESTITUTION) * vn * ny;
      events.push({ type: 'wall', x: p.x, y: p.y, speed: vn });
    }
  }
}

/**
 * Resolves puck collision against the 4 metallic goalposts for crisp realistic bounces.
 */
function collideGoalPosts(p, events) {
  const posts = [
    [0, GOAL_TOP],
    [0, GOAL_BOTTOM],
    [RINK_W, GOAL_TOP],
    [RINK_W, GOAL_BOTTOM]
  ];
  const postR = 7;
  const minDist = p.r + postR;
  for (let i = 0; i < posts.length; i++) {
    const [px, py] = posts[i];
    const dx = p.x - px;
    const dy = p.y - py;
    const dist = Math.hypot(dx, dy);
    if (dist < minDist && dist > 0.0001) {
      const nx = dx / dist;
      const ny = dy / dist;
      p.x = px + nx * minDist;
      p.y = py + ny * minDist;
      const vn = p.vx * nx + p.vy * ny;
      if (vn < 0) {
        p.vx -= (1 + WALL_RESTITUTION) * vn * nx;
        p.vy -= (1 + WALL_RESTITUTION) * vn * ny;
        events.push({ type: 'post', x: px, y: py, speed: -vn });
      }
    }
  }
}

/**
 * Advances physics by `dt` seconds. Returns array of events (`hit`, `wall`, `post`, `goal`, `win`).
 */
export function stepMatch(state, dt) {
  const events = [];
  if (!state || state.winner !== null) return events;

  const clampedDt = Math.min(0.05, Math.max(0.001, dt || 0.016));

  if (state.pauseTimer > 0) {
    state.pauseTimer = Math.max(0, state.pauseTimer - clampedDt);
    // Allow mallets to move smoothly during face-off pause
    for (let i = 0; i < 2; i++) {
      const m = state.mallets[i];
      const clamped = clampMalletTarget(i, m.tx, m.ty);
      m.x += (clamped.x - m.x) * Math.min(1, clampedDt * 22);
      m.y += (clamped.y - m.y) * Math.min(1, clampedDt * 22);
      m.vx = 0;
      m.vy = 0;
    }
    return events;
  }

  const subDt = clampedDt / SUBSTEPS;
  const frameFriction = Math.pow(PUCK_FRICTION, (subDt * 60));
  const p = state.puck;

  for (let step = 0; step < SUBSTEPS; step++) {
    // 1. Move mallets toward target & compute true mallet velocity for slap-shots
    for (let i = 0; i < 2; i++) {
      const m = state.mallets[i];
      const prevX = m.x;
      const prevY = m.y;
      const clamped = clampMalletTarget(i, m.tx, m.ty);
      const lerp = Math.min(1, subDt * 38);
      m.x += (clamped.x - m.x) * lerp;
      m.y += (clamped.y - m.y) * lerp;
      m.vx = (m.x - prevX) / subDt;
      m.vy = (m.y - prevY) / subDt;
    }

    // 2. Move puck
    p.x += p.vx * subDt;
    p.y += p.vy * subDt;
    p.vx *= frameFriction;
    p.vy *= frameFriction;

    // 3. Mallet-Puck elastic collisions
    for (let i = 0; i < 2; i++) {
      const m = state.mallets[i];
      const dx = p.x - m.x;
      const dy = p.y - m.y;
      const dist = Math.hypot(dx, dy);
      const minDist = p.r + m.r;
      if (dist < minDist) {
        const nx = dist > 0.0001 ? dx / dist : (i === 0 ? 1 : -1);
        const ny = dist > 0.0001 ? dy / dist : 0;
        const overlap = minDist - dist;
        p.x += nx * (overlap + 0.5);
        p.y += ny * (overlap + 0.5);

        const rvx = p.vx - m.vx;
        const rvy = p.vy - m.vy;
        const velAlongNormal = rvx * nx + rvy * ny;

        if (velAlongNormal < 0) {
          const impulse = -(1 + MALLET_RESTITUTION) * velAlongNormal;
          p.vx += impulse * nx + m.vx * 0.22;
          p.vy += impulse * ny + m.vy * 0.22;

          // Cap speed cleanly
          const spd = Math.hypot(p.vx, p.vy);
          if (spd > MAX_PUCK_SPEED) {
            p.vx = (p.vx / spd) * MAX_PUCK_SPEED;
            p.vy = (p.vy / spd) * MAX_PUCK_SPEED;
          }
          events.push({ type: 'hit', side: i, x: m.x + nx * m.r, y: m.y + ny * m.r, speed: Math.abs(velAlongNormal) });
        }
      }
    }

    // 4. Top & bottom wall collisions
    if (p.y - p.r < 0) {
      p.y = p.r;
      if (p.vy < 0) {
        events.push({ type: 'wall', x: p.x, y: 0, speed: -p.vy });
        p.vy = -p.vy * WALL_RESTITUTION;
      }
    } else if (p.y + p.r > RINK_H) {
      p.y = RINK_H - p.r;
      if (p.vy > 0) {
        events.push({ type: 'wall', x: p.x, y: RINK_H, speed: p.vy });
        p.vy = -p.vy * WALL_RESTITUTION;
      }
    }

    // 5. Rounded corners & goalposts
    collideRoundedCorners(p, events);
    collideGoalPosts(p, events);

    // 6. Left / Right walls vs. Goal openings!
    const inGoalMouth = p.y > GOAL_TOP + p.r * 0.35 && p.y < GOAL_BOTTOM - p.r * 0.35;

    if (!inGoalMouth) {
      if (p.x - p.r < 0) {
        p.x = p.r;
        if (p.vx < 0) {
          events.push({ type: 'wall', x: 0, y: p.y, speed: -p.vx });
          p.vx = -p.vx * WALL_RESTITUTION;
        }
      } else if (p.x + p.r > RINK_W) {
        p.x = RINK_W - p.r;
        if (p.vx > 0) {
          events.push({ type: 'wall', x: RINK_W, y: p.y, speed: p.vx });
          p.vx = -p.vx * WALL_RESTITUTION;
        }
      }
    } else {
      // Check full goal crossing!
      if (p.x < -p.r * 0.8) {
        // Player 2 (right) scores!
        state.scores[1] += 1;
        state.lastScorer = 1;
        events.push({ type: 'goal', scorer: 1, scores: state.scores.slice() });
        if (state.scores[1] >= state.targetScore) {
          state.winner = 1;
          events.push({ type: 'win', winner: 1 });
        } else {
          resetAfterGoal(state, 0);
        }
        return events;
      } else if (p.x > RINK_W + p.r * 0.8) {
        // Player 1 (left) scores!
        state.scores[0] += 1;
        state.lastScorer = 0;
        events.push({ type: 'goal', scorer: 0, scores: state.scores.slice() });
        if (state.scores[0] >= state.targetScore) {
          state.winner = 0;
          events.push({ type: 'win', winner: 0 });
        } else {
          resetAfterGoal(state, 1);
        }
        return events;
      }
    }
  }

  return events;
}
