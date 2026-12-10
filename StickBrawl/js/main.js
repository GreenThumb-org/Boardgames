import { WEAPONS } from './weapons.js';
import { LEVELS } from './levels.js';
import {
  STICK_COLORS,
  StickBrawlEngine,
  GRAVITY,
  MOVE_ACCEL,
  AIR_ACCEL,
  ICE_ACCEL,
  GROUND_FRICTION,
  MAX_RUN_SPEED,
  JUMP_VY,
  WALL_JUMP_VX,
  WALL_JUMP_VY,
  COYOTE_TIME,
  JUMP_BUFFER_TIME,
  PLAYER_W,
  PLAYER_H
} from './engine.js';
import { StickNetClient, generateRoomCode } from './net.js';
import { StickBrawlRenderer } from './renderer.js';
import { StickAudio } from './audio.js';

// ---------- DOM ----------
const canvas = document.getElementById('game-canvas');
const hud = document.getElementById('hud');
const lobbyOverlay = document.getElementById('lobby-overlay');
const matchoverOverlay = document.getElementById('matchover-overlay');

const connectView = document.getElementById('connect-view');
const roomView = document.getElementById('room-view');
const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const winBtns = Array.from(document.querySelectorAll('#wins-group .seg-btn'));
const botBtns = Array.from(document.querySelectorAll('#bots-group .seg-btn'));
const btnSolo = document.getElementById('btn-solo');
const btnLocal2p = document.getElementById('btn-local2p');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');

const roomCodeDisplay = document.getElementById('room-code-display');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnStartOnline = document.getElementById('btn-start-online');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const roomHint = document.getElementById('room-hint');

const btnMenu = document.getElementById('btn-menu');
const btnMute = document.getElementById('btn-mute');
const hudArena = document.getElementById('hud-arena');
const hudScores = document.getElementById('hud-scores');
const btnHudCode = document.getElementById('btn-hud-code');
const hudTarget = document.getElementById('hud-target');
const roundBanner = document.getElementById('round-banner');
const hudWeapon = document.getElementById('hud-weapon');

const moTitle = document.getElementById('mo-title');
const moStats = document.getElementById('mo-stats');
const btnRematch = document.getElementById('btn-rematch');
const btnMoLobby = document.getElementById('btn-mo-lobby');

// ---------- Core ----------
const renderer = new StickBrawlRenderer(canvas);
const audio = new StickAudio();
const engine = new StickBrawlEngine({ winTarget: 5 });

renderer.resize();
window.addEventListener('resize', () => renderer.resize());

let net = null;
let mode = 'solo'; // 'solo' | 'local2p' | 'online'
let isHost = true;
let localId = 'P1';
let winTarget = 5;
let botCount = 3;
let inGame = false;

// Input tracking
const keys = new Set();
let mouseScreenX = window.innerWidth * 0.6;
let mouseScreenY = window.innerHeight * 0.5;
let mouseDownLeft = false;
let pendingJumpP1 = false;
let pendingJumpP2 = false;
let pendingBlockP1 = false;
let pendingBlockP2 = false;
let pendingThrowP1 = false;
let pendingThrowP2 = false;

const guestInputs = new Map();
let lastNetSentAt = 0;
let lastGuestInputSig = '';
let hostSnapSeq = 0;
let lastAppliedSnapSeq = 0;
let pendingNetEvents = [];

inputName.value = localStorage.getItem('stickbrawl_name') || '';

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ---------- Input Listeners ----------
canvas.addEventListener('mousemove', (e) => {
  mouseScreenX = e.clientX;
  mouseScreenY = e.clientY;
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (!inGame) return;
  if (e.button === 0) mouseDownLeft = true;
  else if (e.button === 2) pendingBlockP1 = true;
});
window.addEventListener('mouseup', (e) => {
  if (e.button === 0) mouseDownLeft = false;
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (!keys.has(e.code)) {
    if (e.code === 'KeyW' || e.code === 'Space') pendingJumpP1 = true;
    if (e.code === 'ShiftLeft') pendingBlockP1 = true;
    if (e.code === 'KeyQ' || e.code === 'KeyE') pendingThrowP1 = true;

    if (e.code === 'ArrowUp') pendingJumpP2 = true;
    if (e.code === 'KeyL' || e.code === 'ShiftRight') pendingBlockP2 = true;
    if (e.code === 'KeyO' || e.code === 'KeyM') pendingThrowP2 = true;
  }
  keys.add(e.code);
  if (e.code === 'Escape' && inGame) openLobby();
});

window.addEventListener('keyup', (e) => keys.delete(e.code));

// ---------- HUD & Overlay Updates ----------
function updateHUD() {
  hudArena.textContent = `Runde ${engine.roundNumber} · ${engine.levelDef.name}`;
  hudTarget.textContent = engine.winTarget >= 99 ? 'Endlos' : `Ziel: ${engine.winTarget} Siege`;

  hudScores.innerHTML = '';
  for (const p of engine.players.values()) {
    const pill = document.createElement('span');
    pill.className = 'score-pill';
    pill.style.borderColor = p.color;
    pill.style.color = p.color;
    pill.textContent = `${p.name}: ${p.wins}`;
    hudScores.appendChild(pill);
  }

  const me = engine.players.get(localId);
  if (me) {
    const w = WEAPONS[me.weaponId] || WEAPONS.fists;
    const ammoStr = Number.isFinite(me.ammo) ? String(me.ammo) : '∞';
    hudWeapon.textContent = `${w.name} · ${ammoStr}`;
  }

  if (engine.phase === 'round_over') {
    const w = engine.lastRoundWinnerId ? engine.players.get(engine.lastRoundWinnerId) : null;
    roundBanner.textContent = w ? `🏆 ${w.name} gewinnt die Runde!` : 'Unentschieden!';
    roundBanner.style.borderColor = w ? w.color : '#94a3b8';
    roundBanner.classList.remove('hidden');
  } else {
    roundBanner.classList.add('hidden');
  }

  if (engine.phase === 'match_over' && matchoverOverlay.classList.contains('hidden')) {
    showMatchOver();
  }
}

function showMatchOver() {
  const winner = engine.matchWinnerId ? engine.players.get(engine.matchWinnerId) : null;
  moTitle.textContent = winner ? `👑 ${winner.name} gewinnt das Match!` : 'Match beendet!';

  moStats.innerHTML = '';
  const sorted = Array.from(engine.players.values()).sort((a, b) => b.wins - a.wins || b.kills - a.kills);
  for (const p of sorted) {
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}</span>
      <span>${p.wins} Siege · ${p.kills} KOs · ${p.deflects} Parrys</span>
    `;
    moStats.appendChild(row);
  }

  btnRematch.classList.toggle('hidden', mode === 'online' && !isHost);
  matchoverOverlay.classList.remove('hidden');
}

function openLobby() {
  inGame = false;
  hud.classList.add('hidden');
  matchoverOverlay.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
}

function enterGame() {
  inGame = true;
  lobbyOverlay.classList.add('hidden');
  matchoverOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  btnHudCode.classList.toggle('hidden', !net);
  if (net) btnHudCode.textContent = `Code: ${net.code}`;
  updateHUD();
}

function renderOnlineRoster() {
  if (!net) return;
  roomCodeDisplay.textContent = net.code;
  const list = Array.from(net.players.values());
  rosterCount.textContent = String(list.length);
  rosterList.innerHTML = '';
  list.forEach((p, idx) => {
    const col = STICK_COLORS[idx % STICK_COLORS.length].main;
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="dot" style="background:${col}"></span>${escapeHtml(p.name)}${p.id === localId ? ' (Du)' : ''}</span>
      <span class="muted">${p.isHost ? 'Host' : 'Bereit'}</span>
    `;
    rosterList.appendChild(row);
  });
  btnStartOnline.classList.toggle('hidden', !isHost);
  btnStartOnline.disabled = list.length < 2;
  roomHint.textContent = isHost
    ? (list.length < 2 ? 'Teile den Raumcode – ab 2 Spielern kannst du starten!' : 'Alle bereit!')
    : 'Warte darauf, dass der Host den Kampf startet...';
}

// ---------- Compact, Clock-Skew-Free Snapshot Serialization for Online Guests ----------
function serializeSnapshot(events, nowMs) {
  hostSnapSeq += 1;
  return {
    seq: hostSnapSeq,
    phase: engine.phase,
    roundNumber: engine.roundNumber,
    winTarget: engine.winTarget,
    levelId: engine.levelDef.id,
    roundTimer: Math.round(engine.roundTimer * 100) / 100,
    lastRoundWinnerId: engine.lastRoundWinnerId,
    matchWinnerId: engine.matchWinnerId,
    players: Array.from(engine.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      slot: p.slot,
      color: p.color,
      isBot: p.isBot,
      wins: p.wins,
      kills: p.kills,
      deflects: p.deflects,
      x: Math.round(p.x * 10) / 10,
      y: Math.round(p.y * 10) / 10,
      vx: Math.round(p.vx),
      vy: Math.round(p.vy),
      aimAngle: Math.round(p.aimAngle * 100) / 100,
      facing: p.facing,
      hp: Math.round(p.hp),
      alive: p.alive,
      grounded: p.grounded,
      jumpsLeft: p.jumpsLeft,
      weaponId: p.weaponId,
      ammo: Number.isFinite(p.ammo) ? p.ammo : -1,
      blockMs: Math.max(0, Math.round((p.blockingUntil || 0) - nowMs)),
      hitFlash: Math.round((p.hitFlash || 0) * 100) / 100,
      meleeAnim: Math.round((p.meleeAnim || 0) * 100) / 100,
      walkPhase: Math.round((p.walkPhase || 0) * 100) / 100
    })),
    platforms: engine.platforms.map((p) => ({
      x: Math.round(p.x),
      y: Math.round(p.y),
      hp: Math.round(p.hp || 0),
      destroyed: !!p.destroyed
    })),
    projectiles: engine.projectiles.map((pr) => ({
      id: pr.id,
      kind: pr.kind,
      ownerId: pr.ownerId,
      x: Math.round(pr.x),
      y: Math.round(pr.y),
      vx: Math.round(pr.vx),
      vy: Math.round(pr.vy),
      radius: pr.radius,
      color: pr.color,
      phase: pr.phase ? Math.round(pr.phase * 10) / 10 : 0
    })),
    beams: engine.beams.map((b) => ({ ...b })),
    explosions: engine.explosions.map((e) => ({ ...e })),
    drops: engine.drops.map((d) => ({
      id: d.id,
      weaponId: d.weaponId,
      x: Math.round(d.x),
      y: Math.round(d.y),
      vx: Math.round(d.vx || 0),
      vy: Math.round(d.vy || 0),
      grounded: !!d.grounded,
      isSkyDrop: !!d.isSkyDrop
    })),
    ragdolls: engine.ragdolls.map((r) => ({
      x: Math.round(r.x),
      y: Math.round(r.y),
      vx: Math.round(r.vx),
      vy: Math.round(r.vy),
      angle: Math.round(r.angle * 100) / 100,
      vAngle: Math.round(r.vAngle * 10) / 10,
      color: r.color,
      life: Math.round(r.life * 100) / 100
    })),
    debris: engine.debris.slice(-16).map((d) => ({
      x: Math.round(d.x),
      y: Math.round(d.y),
      vx: Math.round(d.vx),
      vy: Math.round(d.vy),
      size: d.size,
      color: d.color,
      life: Math.round(d.life * 100) / 100
    })),
    events
  };
}

function applyGuestSnapshot(snap) {
  if (!snap) return;
  if (typeof snap.seq === 'number') {
    if (snap.seq <= lastAppliedSnapSeq && snap.roundNumber === engine.roundNumber) return;
    lastAppliedSnapSeq = snap.seq;
  }

  const now = Date.now();
  const lvl = LEVELS.find((l) => l.id === snap.levelId) || LEVELS[0];
  const levelChanged = engine.levelDef.id !== lvl.id || engine.roundNumber !== snap.roundNumber || engine.platforms.length !== (snap.platforms || []).length;
  if (levelChanged) {
    engine.levelDef = lvl;
    engine.platforms = lvl.platforms.map((p, idx) => ({ ...p, id: `plat_${idx}`, maxHp: p.hp || 0, hp: p.hp || 0, destroyed: false }));
  }
  (snap.platforms || []).forEach((sp, i) => {
    if (engine.platforms[i]) {
      engine.platforms[i].x = sp.x;
      engine.platforms[i].y = sp.y;
      engine.platforms[i].hp = sp.hp;
      engine.platforms[i].destroyed = sp.destroyed;
    }
  });

  engine.phase = snap.phase;
  engine.roundNumber = snap.roundNumber;
  engine.winTarget = snap.winTarget;
  engine.roundTimer = snap.roundTimer;
  engine.lastRoundWinnerId = snap.lastRoundWinnerId;
  engine.matchWinnerId = snap.matchWinnerId;

  const nextPlayers = new Map();
  for (const sp of snap.players || []) {
    const prev = engine.players.get(sp.id);
    const ammo = sp.ammo === -1 ? Infinity : sp.ammo;
    const blockingUntil = sp.blockMs > 0 ? now + sp.blockMs : 0;
    const isMe = sp.id === localId;
    const dist = prev ? Math.hypot(sp.x - prev.x, sp.y - prev.y) : 999;
    const gotHit = prev && sp.hp < prev.hp;
    const shouldSnap = levelChanged || !prev || prev.alive !== sp.alive || dist > 160;

    if (isMe && !shouldSnap && prev) {
      // Local guest prediction: keep instant local position/velocity unless host strongly disagrees or we took knockback!
      const blend = gotHit ? 0.55 : (dist > 28 ? 0.25 : 0.08);
      nextPlayers.set(sp.id, {
        ...prev,
        ...sp,
        ammo,
        blockingUntil,
        x: prev.x + (sp.x - prev.x) * blend,
        y: prev.y + (sp.y - prev.y) * blend,
        vx: gotHit ? sp.vx : prev.vx,
        vy: gotHit ? sp.vy : prev.vy,
        grounded: prev.grounded,
        onIce: prev.onIce,
        wallDir: prev.wallDir,
        jumpsLeft: gotHit ? sp.jumpsLeft : prev.jumpsLeft,
        coyoteTimer: prev.coyoteTimer || 0,
        jumpBufferTimer: prev.jumpBufferTimer || 0,
        targetX: sp.x,
        targetY: sp.y
      });
    } else {
      nextPlayers.set(sp.id, {
        ...sp,
        ammo,
        blockingUntil,
        x: shouldSnap ? sp.x : prev.x,
        y: shouldSnap ? sp.y : prev.y,
        coyoteTimer: sp.grounded ? COYOTE_TIME : 0,
        jumpBufferTimer: 0,
        targetX: sp.x,
        targetY: sp.y
      });
    }
  }
  engine.players = nextPlayers;

  engine.projectiles = (snap.projectiles || []).map((pr) => ({ ...pr }));
  engine.beams = (snap.beams || []).map((b) => ({ ...b }));
  engine.explosions = (snap.explosions || []).map((e) => ({ ...e }));
  engine.drops = (snap.drops || []).map((d) => ({ ...d }));
  engine.ragdolls = (snap.ragdolls || []).map((r) => ({ ...r }));
  engine.debris = (snap.debris || []).map((d) => ({ ...d }));

  if (!inGame && (snap.phase === 'fighting' || snap.phase === 'round_over')) {
    enterGame();
  }
  handleSoundAndShake(snap.events || []);
  updateHUD();
}

/**
 * Instant 60 FPS client-side physics prediction for the local guest stickman
 * so jumping, double-jumping, and running feel 100% as responsive as single-player!
 */
function predictLocalGuestPlayer(dt, inp) {
  if (engine.phase !== 'fighting') return;
  const p = engine.players.get(localId);
  if (!p || !p.alive) return;

  if (typeof inp.aimAngle === 'number' && !Number.isNaN(inp.aimAngle)) {
    p.aimAngle = inp.aimAngle;
    p.facing = Math.cos(p.aimAngle) >= 0 ? 1 : -1;
  }

  const moveDir = (inp.right ? 1 : 0) - (inp.left ? 1 : 0);
  const accel = p.onIce ? ICE_ACCEL : (p.grounded ? MOVE_ACCEL : AIR_ACCEL);
  if (moveDir !== 0) {
    if (p.grounded && !p.onIce && Math.sign(p.vx) === -moveDir && Math.abs(p.vx) <= MAX_RUN_SPEED * 1.15) {
      p.vx *= Math.max(0, 1 - 24 * dt);
    }
    p.vx += moveDir * accel * dt;
    if (Math.abs(p.vx) > MAX_RUN_SPEED && Math.sign(p.vx) === moveDir) {
      const damp = p.grounded && !p.onIce ? 14 : 6;
      p.vx += (moveDir * MAX_RUN_SPEED - p.vx) * Math.min(1, dt * damp);
    }
    p.walkPhase = (p.walkPhase || 0) + dt * 16;
  } else if (p.grounded) {
    const friction = p.onIce ? 1.5 : GROUND_FRICTION;
    p.vx *= Math.exp(-friction * dt);
    if (Math.abs(p.vx) < (p.onIce ? 5 : 14)) p.vx = 0;
  } else {
    p.vx *= Math.exp(-2.4 * dt);
    if (Math.abs(p.vx) < 6) p.vx = 0;
  }

  if (p.grounded) {
    p.coyoteTimer = COYOTE_TIME;
  } else if (p.coyoteTimer > 0) {
    p.coyoteTimer = Math.max(0, p.coyoteTimer - dt);
    if (p.coyoteTimer === 0 && p.jumpsLeft > 1) p.jumpsLeft = 1;
  }
  if (inp.jump) {
    p.jumpBufferTimer = JUMP_BUFFER_TIME;
  } else if (p.jumpBufferTimer > 0) {
    p.jumpBufferTimer = Math.max(0, p.jumpBufferTimer - dt);
  }

  if (p.jumpBufferTimer > 0) {
    if (p.grounded || p.coyoteTimer > 0) {
      p.vy = JUMP_VY;
      p.grounded = false;
      p.coyoteTimer = 0;
      p.jumpBufferTimer = 0;
      p.jumpsLeft = 1;
      audio.play('jump');
    } else if (p.wallDir !== 0) {
      p.vx = -p.wallDir * WALL_JUMP_VX;
      p.vy = WALL_JUMP_VY;
      p.wallDir = 0;
      p.jumpBufferTimer = 0;
      p.jumpsLeft = 1;
      audio.play('jump');
    } else if (inp.jump && p.jumpsLeft > 0) {
      p.vy = JUMP_VY * 0.94;
      p.jumpsLeft -= 1;
      p.jumpBufferTimer = 0;
      audio.play('jump');
      engine.beams.push({
        kind: 'jump_ring',
        x: p.x,
        y: p.y + PLAYER_H * 0.45,
        color: p.color,
        life: 0.24,
        maxLife: 0.24
      });
    }
  }

  p.vy += GRAVITY * dt;
  if (p.wallDir !== 0 && p.vy > 180) p.vy = 180;

  const prevY = p.y;
  p.x += p.vx * dt;
  p.y += p.vy * dt;

  p.grounded = false;
  p.onIce = false;
  p.wallDir = 0;
  const halfW = PLAYER_W * 0.5;
  const halfH = PLAYER_H * 0.5;

  for (const plat of engine.platforms) {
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
}

/**
 * Silky 60 FPS visual interpolation & extrapolation on online guests between host snapshots.
 */
function stepGuestSmoothing(dt) {
  const alpha = 1 - Math.exp(-22 * dt);
  for (const p of engine.players.values()) {
    if (!p.alive) continue;
    if (p.id !== localId && typeof p.targetX === 'number' && typeof p.targetY === 'number') {
      // Gently advance remote players by velocity and smoothly blend rendered position
      p.targetX += (p.vx || 0) * dt * 0.55;
      p.targetY += (p.vy || 0) * dt * 0.55;
      p.x += (p.targetX - p.x) * alpha;
      p.y += (p.targetY - p.y) * alpha;
      if (Math.abs(p.vx || 0) > 25 && p.grounded) p.walkPhase = (p.walkPhase || 0) + dt * 16;
    }
    if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt);
    if (p.meleeAnim > 0) p.meleeAnim = Math.max(0, p.meleeAnim - dt);
  }
  for (const pr of engine.projectiles) {
    pr.x += (pr.vx || 0) * dt;
    pr.y += (pr.vy || 0) * dt;
    if (pr.kind === 'snake') pr.phase = (pr.phase || 0) + dt * 16;
  }
  for (const d of engine.drops) {
    if (!d.grounded) {
      d.x += (d.vx || 0) * dt;
      d.y += (d.vy || 0) * dt;
    }
  }
  for (const r of engine.ragdolls) {
    r.x += (r.vx || 0) * dt;
    r.y += (r.vy || 0) * dt;
    r.angle += (r.vAngle || 0) * dt;
    r.life = Math.max(0, r.life - dt);
  }
  for (let i = engine.beams.length - 1; i >= 0; i--) {
    engine.beams[i].life -= dt;
    if (engine.beams[i].life <= 0) engine.beams.splice(i, 1);
  }
  for (let i = engine.explosions.length - 1; i >= 0; i--) {
    engine.explosions[i].life -= dt;
    if (engine.explosions[i].life <= 0) engine.explosions.splice(i, 1);
  }
  for (let i = engine.debris.length - 1; i >= 0; i--) {
    const d = engine.debris[i];
    d.x += (d.vx || 0) * dt;
    d.y += (d.vy || 0) * dt;
    d.life -= dt;
    if (d.life <= 0) engine.debris.splice(i, 1);
  }
}

function handleSoundAndShake(events) {
  for (const ev of events) {
    audio.play(ev.type);
    if (ev.type === 'explosion' || ev.type === 'ko') renderer.addShake(15);
    else if (ev.type === 'shotgun' || ev.type === 'railgun' || ev.type === 'shatter') renderer.addShake(8);
    else if (ev.type === 'deflect') renderer.addShake(6);
  }
}

// ---------- Lobby Button Handlers ----------
for (const b of winBtns) {
  b.addEventListener('click', () => {
    winTarget = Number(b.dataset.wins) || 5;
    winBtns.forEach((x) => x.classList.toggle('active', x === b));
  });
}

for (const b of botBtns) {
  b.addEventListener('click', () => {
    botCount = Number(b.dataset.bots) || 3;
    botBtns.forEach((x) => x.classList.toggle('active', x === b));
  });
}

btnSolo.addEventListener('click', () => {
  if (net) { net.close(); net = null; }
  mode = 'solo';
  isHost = true;
  localId = 'P1';
  const name = (inputName.value || '').trim() || 'StickMaster';
  localStorage.setItem('stickbrawl_name', name);

  const roster = [{ id: 'P1', name, slot: 0, isBot: false }];
  const botNames = ['Bot Viper', 'Bot Nova', 'Bot Apex'];
  for (let i = 0; i < botCount; i++) {
    roster.push({ id: `BOT_${i}`, name: botNames[i], slot: i + 1, isBot: true });
  }
  engine.syncPlayers(roster);
  engine.startMatch({ winTarget });
  enterGame();
});

btnLocal2p.addEventListener('click', () => {
  if (net) { net.close(); net = null; }
  mode = 'local2p';
  isHost = true;
  localId = 'P1';
  const name = (inputName.value || '').trim() || 'Spieler 1';
  localStorage.setItem('stickbrawl_name', name);
  engine.syncPlayers([
    { id: 'P1', name, slot: 0, isBot: false },
    { id: 'P2', name: 'Spieler 2', slot: 1, isBot: false }
  ]);
  engine.startMatch({ winTarget });
  enterGame();
});

function connectOnline(hostFlag, code) {
  clearError();
  const name = (inputName.value || '').trim() || 'Stick';
  localStorage.setItem('stickbrawl_name', name);
  if (net) { net.close(); net = null; }

  mode = 'online';
  isHost = hostFlag;
  hostSnapSeq = 0;
  lastAppliedSnapSeq = 0;
  pendingNetEvents = [];
  lastGuestInputSig = '';
  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
  netStatus.textContent = 'Verbinde...';

  net = new StickNetClient({
    code,
    isHost: hostFlag,
    name,
    onStatus: (s) => { netStatus.textContent = s; },
    onError: (err) => {
      if (net) { net.close(); net = null; }
      roomView.classList.add('hidden');
      connectView.classList.remove('hidden');
      showError(err);
    },
    onWelcome: () => renderOnlineRoster(),
    onRoster: () => renderOnlineRoster(),
    onGuestInput: (fromId, inp) => {
      // OR-merge one-shot triggers so rapid packets never drop a guest's jump, parry, or throw!
      const prev = guestInputs.get(fromId);
      guestInputs.set(fromId, {
        left: !!inp.left,
        right: !!inp.right,
        fire: !!inp.fire,
        aimAngle: typeof inp.aimAngle === 'number' ? inp.aimAngle : (prev?.aimAngle || 0),
        jump: !!(prev?.jump || inp.jump),
        block: !!(prev?.block || inp.block),
        throwW: !!(prev?.throwW || inp.throwW)
      });
    },
    onSnapshot: (snap) => applyGuestSnapshot(snap),
    onPlayerLeave: (id) => {
      guestInputs.delete(id);
      renderOnlineRoster();
    }
  });
  localId = net.myId;
  renderOnlineRoster();
}

btnCreateRoom.addEventListener('click', () => connectOnline(true, generateRoomCode()));
btnJoinRoom.addEventListener('click', () => {
  const code = inputCode.value.trim().toUpperCase();
  if (code.length !== 5) { showError('Bitte einen 5-stelligen Raumcode eingeben.'); return; }
  connectOnline(false, code);
});
inputCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') btnJoinRoom.click(); });

btnStartOnline.addEventListener('click', () => {
  if (!net || !isHost || net.players.size < 2) return;
  engine.syncPlayers(Array.from(net.players.values()));
  engine.startMatch({ winTarget });
  enterGame();
});

btnRematch.addEventListener('click', () => {
  matchoverOverlay.classList.add('hidden');
  engine.startMatch({ winTarget });
  enterGame();
});

btnMoLobby.addEventListener('click', openLobby);
btnMenu.addEventListener('click', openLobby);
btnLeaveRoom.addEventListener('click', () => {
  if (net) { net.close(); net = null; }
  roomView.classList.add('hidden');
  connectView.classList.remove('hidden');
});

btnCopyCode.addEventListener('click', () => {
  if (!net) return;
  navigator.clipboard?.writeText(net.code).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  setTimeout(() => { btnCopyCode.textContent = 'Kopieren'; }, 1200);
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

window.addEventListener('pagehide', () => { try { net?.close(); } catch {} });

// ---------- Main Simulation & Render Loop ----------
let prevTime = performance.now();

function buildLocalP1Input(consumeOneShots = true) {
  const me = engine.players.get(localId);
  let aimAngle = me ? me.aimAngle : 0;
  if (me && mode !== 'local2p') {
    const worldM = renderer.screenToWorld(mouseScreenX, mouseScreenY);
    aimAngle = Math.atan2(worldM.y - (me.y - 6), worldM.x - me.x);
  } else if (me) {
    // Local 2P: P1 aims with facing direction
    if (keys.has('KeyD')) aimAngle = 0;
    else if (keys.has('KeyA')) aimAngle = Math.PI;
  }

  const inp = {
    left: keys.has('KeyA'),
    right: keys.has('KeyD'),
    jump: pendingJumpP1,
    fire: mouseDownLeft || keys.has('KeyF'),
    block: pendingBlockP1,
    throwW: pendingThrowP1,
    aimAngle: Math.round(aimAngle * 100) / 100
  };
  if (consumeOneShots) {
    pendingJumpP1 = false;
    pendingBlockP1 = false;
    pendingThrowP1 = false;
  }
  return inp;
}

function buildLocalP2Input() {
  const p2 = engine.players.get('P2');
  let aimAngle = p2 ? p2.aimAngle : Math.PI;
  if (keys.has('ArrowRight')) aimAngle = 0;
  else if (keys.has('ArrowLeft')) aimAngle = Math.PI;

  const inp = {
    left: keys.has('ArrowLeft'),
    right: keys.has('ArrowRight'),
    jump: pendingJumpP2,
    fire: keys.has('KeyK'),
    block: pendingBlockP2,
    throwW: pendingThrowP2,
    aimAngle
  };
  pendingJumpP2 = false;
  pendingBlockP2 = false;
  pendingThrowP2 = false;
  return inp;
}

function loop(nowMs) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.04, (nowMs - prevTime) / 1000);
  prevTime = nowMs;
  const now = Date.now();

  if (inGame) {
    if (mode === 'online' && !isHost) {
      // Guest: run instant local prediction for own stickman + never drop one-shot inputs!
      const p1Inp = buildLocalP1Input(false);
      const slow = !!net?.isSlowTransport?.();
      const sendIntervalMs = slow ? 220 : 30;
      const hasUrgent = p1Inp.jump || p1Inp.block || p1Inp.throwW;
      const moveSig = `${p1Inp.left ? 1 : 0}${p1Inp.right ? 1 : 0}${p1Inp.fire ? 1 : 0}`;
      const stateChanged = moveSig !== lastGuestInputSig;

      // Predict own stickman immediately on this frame
      predictLocalGuestPlayer(dt, p1Inp);

      if (hasUrgent || (stateChanged && (!slow || now - lastNetSentAt >= 90)) || (!slow && now - lastNetSentAt >= sendIntervalMs)) {
        lastNetSentAt = now;
        lastGuestInputSig = moveSig;
        pendingJumpP1 = false;
        pendingBlockP1 = false;
        pendingThrowP1 = false;
        net?.sendInput(p1Inp);
      } else if (hasUrgent) {
        // Keep pending flags armed until transmitted
      }
      stepGuestSmoothing(dt);
    } else {
      const p1Inp = buildLocalP1Input(true);
      const inputs = { [localId]: p1Inp };
      if (mode === 'local2p') inputs.P2 = buildLocalP2Input();
      if (mode === 'online') {
        for (const [gid, ginp] of guestInputs.entries()) {
          inputs[gid] = { ...ginp };
          // Clear one-shot triggers only after host consumes them
          ginp.jump = false;
          ginp.block = false;
          ginp.throwW = false;
        }
      }

      engine.step(dt, inputs, now);
      const events = engine.consumeEvents();
      handleSoundAndShake(events);
      if (mode === 'online' && events.length > 0) {
        pendingNetEvents.push(...events);
      }
      updateHUD();

      const hostIntervalMs = net?.isSlowTransport?.() ? 240 : 30;
      if (mode === 'online' && net && now - lastNetSentAt >= hostIntervalMs) {
        lastNetSentAt = now;
        const evBatch = pendingNetEvents;
        pendingNetEvents = [];
        net.broadcastSnapshot(serializeSnapshot(evBatch, now));
      }
    }
  }

  renderer.render(engine, dt, now);
}

requestAnimationFrame(loop);
