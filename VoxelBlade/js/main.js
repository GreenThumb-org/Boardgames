import * as THREE from 'three';
import {
  MAX_PLAYERS,
  MODES,
  TEAMS,
  SPAWN_SHIELD_MS,
  createLimbState,
  applyLimbHit,
  getMovementMultiplier,
  encodeLimbMask,
  decodeLimbMask,
  canDamage,
  getPlayerAccentColor,
  MatchState
} from './rules.js';
import {
  SWING_TYPES,
  SWING_DURATION_MS,
  SWING_COOLDOWN_MS,
  STAGGER_DURATION_MS,
  CLASH_KNOCKBACK,
  chooseSwingType,
  evaluateSwordStrike
} from './combat.js';
import { ARENAS, PLAYER_RADIUS, PLAYER_HEIGHT, getArenaDef, resolveArenaPhysics } from './arenaData.js';
import { MultiplayerClient, generateRoomCode } from './net.js';
import { VoxelBotMesh } from './voxelBot.js';
import { ArenaScene } from './arena.js';
import { ParticleSystem } from './particles.js';
import { SoundEffects } from './audio.js';

// ---------- DOM References ----------
const canvas = document.getElementById('game-canvas');
const hud = document.getElementById('hud');
const lobbyOverlay = document.getElementById('lobby-overlay');
const victoryOverlay = document.getElementById('victory-overlay');

const connectView = document.getElementById('connect-view');
const roomView = document.getElementById('room-view');
const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');

const roomCodeDisplay = document.getElementById('room-code-display');
const btnCopyLobbyCode = document.getElementById('btn-copy-lobby-code');
const netStatusPill = document.getElementById('net-status-pill');
const modeButtons = Array.from(document.querySelectorAll('#mode-selector .seg-btn'));
const arenaButtons = Array.from(document.querySelectorAll('#arena-selector .seg-btn'));
const teamControls = document.getElementById('team-controls');
const btnJoinBlue = document.getElementById('btn-join-blue');
const btnJoinOrange = document.getElementById('btn-join-orange');
const btnAutoBalance = document.getElementById('btn-auto-balance');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnWarmup = document.getElementById('btn-warmup');
const btnStartMatch = document.getElementById('btn-start-match');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const roomHint = document.getElementById('room-hint');

const btnMenu = document.getElementById('btn-menu');
const btnMute = document.getElementById('btn-mute');
const hudPhaseBadge = document.getElementById('hud-phase-badge');
const scoreboardBar = document.getElementById('scoreboard-bar');
const btnCopyCode = document.getElementById('btn-copy-code');
const hudPlayerCount = document.getElementById('hud-player-count');
const killFeedEl = document.getElementById('kill-feed');
const chRing = document.getElementById('ch-ring');
const pointerHint = document.getElementById('pointer-hint');
const respawnBanner = document.getElementById('respawn-banner');
const respawnTimerEl = document.getElementById('respawn-timer');
const energyFill = document.getElementById('energy-fill');
const combatStateLabel = document.getElementById('combat-state-label');
const limbStatusText = document.getElementById('limb-status-text');
const tabScoreboard = document.getElementById('tab-scoreboard');
const tabScoreboardRows = document.getElementById('tab-scoreboard-rows');

const victoryTitle = document.getElementById('victory-title');
const victorySubtitle = document.getElementById('victory-subtitle');
const victoryScores = document.getElementById('victory-scores');
const btnRematch = document.getElementById('btn-rematch');
const btnBackLobby = document.getElementById('btn-back-lobby');

const limbBoxes = {
  head: document.getElementById('limb-head'),
  torso: document.getElementById('limb-torso'),
  leftArm: document.getElementById('limb-leftArm'),
  rightArm: document.getElementById('limb-rightArm'),
  leftLeg: document.getElementById('limb-leftLeg'),
  rightLeg: document.getElementById('limb-rightLeg')
};

// ---------- Three.js Setup ----------
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b14);
scene.fog = new THREE.FogExp2(0x070b14, 0.014);

const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.1, 180);

const hemiLight = new THREE.HemisphereLight(0xbae6fd, 0x0f172a, 0.85);
scene.add(hemiLight);

const dirLight = new THREE.DirectionalLight(0xffffff, 1.15);
dirLight.position.set(18, 32, 14);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(1024, 1024);
dirLight.shadow.camera.near = 2;
dirLight.shadow.camera.far = 90;
const d = 28;
dirLight.shadow.camera.left = -d;
dirLight.shadow.camera.right = d;
dirLight.shadow.camera.top = d;
dirLight.shadow.camera.bottom = -d;
scene.add(dirLight);

const arenaScene = new ArenaScene(scene);
const particles = new ParticleSystem(scene);
const sfx = new SoundEffects();

arenaScene.build('colosseum');

// ---------- Game & Network State ----------
let net = null;
const matchState = new MatchState({ mode: MODES.FFA, arenaId: 'colosseum' });
let inArenaView = false; // true during warmup or playing

const botMeshes = new Map();     // playerId -> VoxelBotMesh
const remoteSnapshots = new Map(); // playerId -> interpolated remote visual/combat state
const seenClaimKeys = new Set();
const seenClaimOrder = [];

const local = {
  pos: { x: 0, y: 0.1, z: 12 },
  vel: { x: 0, y: 0, z: 0 },
  yaw: 0,
  pitch: 0.14,
  grounded: true,
  energy: 100,
  dashing: false,
  guarding: false,
  guardStartAt: 0,
  swingType: null,
  swingStartAt: 0,
  lastSwingAt: 0,
  swingSeq: 0,
  hitSentForSwing: new Set(),
  staggerUntil: 0,
  ringOutSent: false
};

let hitstopUntil = 0;
let shakeIntensity = 0;
let lastStateSentAt = 0;
let lastTrailAt = 0;

// ---------- Input State ----------
const keys = new Set();
let pointerLocked = false;

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  keys.add(e.code);

  if (e.code === 'Tab' && inArenaView) {
    e.preventDefault();
    renderTabScoreboard();
    tabScoreboard.classList.remove('hidden');
  }
  if (e.code === 'Escape' && inArenaView && !pointerLocked) {
    openLobbyPause();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
  if (e.code === 'Tab') {
    tabScoreboard.classList.add('hidden');
  }
});

document.addEventListener('pointerlockchange', () => {
  pointerLocked = document.pointerLockElement === canvas;
  pointerHint.classList.toggle('hidden', pointerLocked || !inArenaView);
});

document.addEventListener('mousemove', (e) => {
  if (!pointerLocked || !inArenaView) return;
  local.yaw -= e.movementX * 0.0024;
  local.pitch = Math.max(-0.35, Math.min(0.62, local.pitch + e.movementY * 0.002));
});

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('mousedown', (e) => {
  if (!inArenaView) return;
  if (!pointerLocked) {
    try { canvas.requestPointerLock(); } catch {}
  }

  const me = net ? matchState.players.get(net.myId) : null;
  if (!me || !me.alive) return;

  const now = Date.now();
  if (now < local.staggerUntil) return;

  if (e.button === 0) {
    startLocalSwing(now);
  } else if (e.button === 2) {
    if (!local.swingType) {
      local.guarding = true;
      local.guardStartAt = now;
    }
  }
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 2) {
    local.guarding = false;
  }
});

// ---------- Helpers ----------
function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function getLocalPlayerRecord() {
  return net ? matchState.players.get(net.myId) : null;
}

function spawnLocalAt(spawnIndex) {
  const def = getArenaDef(matchState.arenaId);
  const sp = def.spawns[spawnIndex % def.spawns.length] || { x: 0, y: 0.2, z: 10, yaw: 0 };
  local.pos.x = sp.x;
  local.pos.y = sp.y;
  local.pos.z = sp.z;
  local.vel.x = 0;
  local.vel.y = 0;
  local.vel.z = 0;
  local.yaw = sp.yaw || 0;
  local.energy = 100;
  local.guarding = false;
  local.swingType = null;
  local.staggerUntil = 0;
  local.ringOutSent = false;
}

function startLocalSwing(now) {
  if (local.swingType || now - local.lastSwingAt < SWING_COOLDOWN_MS) return;
  const strafe = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
  local.swingType = chooseSwingType(strafe);
  local.swingStartAt = now;
  local.lastSwingAt = now;
  local.guarding = false;
  local.swingSeq += 1;
  local.hitSentForSwing.clear();
  sfx.playSwing();
}

function pushKillFeed(text, accentColor = '#38bdf8') {
  const item = document.createElement('div');
  item.className = 'kill-item';
  item.style.borderLeft = `3px solid ${accentColor}`;
  item.textContent = text;
  killFeedEl.prepend(item);
  while (killFeedEl.children.length > 5) {
    killFeedEl.lastChild.remove();
  }
  setTimeout(() => item.remove(), 4800);
}

function ensureBotMeshes() {
  if (!net) return;
  const activeIds = new Set(matchState.players.keys());

  for (const [id, mesh] of Array.from(botMeshes.entries())) {
    if (!activeIds.has(id)) {
      scene.remove(mesh.root);
      mesh.dispose();
      botMeshes.delete(id);
      remoteSnapshots.delete(id);
    }
  }

  for (const p of matchState.players.values()) {
    let mesh = botMeshes.get(p.id);
    if (!mesh) {
      mesh = new VoxelBotMesh({
        id: p.id,
        name: p.name,
        color: p.color,
        isLocal: p.id === net.myId
      });
      scene.add(mesh.root);
      botMeshes.set(p.id, mesh);
    } else {
      mesh.setAccentColor(p.color);
    }
  }
}

function updateLobbyUI() {
  if (!net) return;
  const isHost = net.isHost;
  roomCodeDisplay.textContent = net.code;
  btnCopyCode.textContent = `Code: ${net.code}`;

  const players = Array.from(matchState.players.values());
  rosterCount.textContent = String(players.length);
  hudPlayerCount.textContent = `${players.length}/${MAX_PLAYERS}`;

  // Mode & Arena buttons
  for (const btn of modeButtons) {
    btn.classList.toggle('active', btn.dataset.mode === matchState.mode);
    btn.disabled = !isHost;
  }
  for (const btn of arenaButtons) {
    btn.classList.toggle('active', btn.dataset.arena === matchState.arenaId);
    btn.disabled = !isHost;
  }

  teamControls.classList.toggle('hidden', matchState.mode !== MODES.TEAMS);
  btnAutoBalance.classList.toggle('hidden', !isHost || matchState.mode !== MODES.TEAMS);

  // Roster list
  rosterList.innerHTML = '';
  for (const p of players) {
    const row = document.createElement('div');
    row.className = 'roster-item';
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'dot-color';
    dot.style.background = p.color;
    left.appendChild(dot);
    left.appendChild(document.createTextNode(p.name + (p.id === net.myId ? ' (Du)' : '')));

    const right = document.createElement('span');
    right.className = 'muted';
    const tags = [];
    if (p.isHost) tags.push('Host');
    if (matchState.mode === MODES.TEAMS) {
      tags.push(p.team === TEAMS.ORANGE ? 'Team Orange' : 'Team Blau');
    }
    right.textContent = tags.join(' · ') || 'Bereit';

    row.appendChild(left);
    row.appendChild(right);
    rosterList.appendChild(row);
  }

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = players.length < 2;
  if (isHost) {
    roomHint.textContent = players.length < 2
      ? 'Warte auf mindestens 1 weiteren Spieler (Code teilen) oder schon mal aufwärmen!'
      : 'Alle bereit! Du kannst das Match jetzt starten.';
  } else {
    roomHint.textContent = 'Der Host wählt Modus & Arena und startet das Match. Du kannst dich schon aufwärmen!';
  }
}

function updateHUDScoreboard() {
  const sb = matchState.getScoreboard();
  scoreboardBar.innerHTML = '';

  if (sb.mode === MODES.TEAMS) {
    const blue = document.createElement('span');
    blue.className = 'sb-team blue';
    blue.textContent = `BLAU: ${sb.teamScores.blue}`;

    const mid = document.createElement('span');
    mid.className = 'sb-target';
    mid.textContent = `ZIEL ${sb.winScore}`;

    const orange = document.createElement('span');
    orange.className = 'sb-team orange';
    orange.textContent = `ORANGE: ${sb.teamScores.orange}`;

    scoreboardBar.append(blue, mid, orange);
  } else {
    const top = sb.players.slice(0, 4);
    for (const p of top) {
      const chip = document.createElement('span');
      chip.className = 'sb-chip';
      chip.style.borderBottom = `2px solid ${p.color}`;
      chip.textContent = `${p.name}: ${p.kills}`;
      scoreboardBar.appendChild(chip);
    }
    const target = document.createElement('span');
    target.className = 'sb-target';
    target.textContent = `ZIEL ${sb.winScore}`;
    scoreboardBar.appendChild(target);
  }

  hudPhaseBadge.textContent = matchState.phase === 'playing' ? 'DEATHMATCH' : 'AUFWÄRMEN';
}

function renderTabScoreboard() {
  const sb = matchState.getScoreboard();
  tabScoreboardRows.innerHTML = '';
  for (const p of sb.players) {
    const row = document.createElement('div');
    row.className = 'sb-row';
    const left = document.createElement('span');
    left.innerHTML = `<span class="dot-color" style="background:${p.color}"></span>${escapeHtml(p.name)}`;
    const right = document.createElement('span');
    right.textContent = `${p.kills} Kills · ${p.deaths} Aus`;
    row.append(left, right);
    tabScoreboardRows.appendChild(row);
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function updateLimbHUD(limbs) {
  if (!limbs) return;
  let intactCount = 0;
  for (const region of Object.keys(limbBoxes)) {
    const ok = !!limbs[region];
    if (ok) intactCount++;
    limbBoxes[region].classList.toggle('intact', ok);
    limbBoxes[region].classList.toggle('lost', !ok);
  }
  const pct = Math.round((intactCount / 6) * 100);
  limbStatusText.textContent = !limbs.leftLeg || !limbs.rightLeg
    ? '1 Bein (Hüpfen!)'
    : `System: ${pct}%`;
}

function enterArena(phase) {
  inArenaView = true;
  lobbyOverlay.classList.add('hidden');
  victoryOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  pointerHint.classList.toggle('hidden', pointerLocked);

  if (arenaScene.currentArenaId !== matchState.arenaId) {
    arenaScene.build(matchState.arenaId);
  }

  const me = getLocalPlayerRecord();
  spawnLocalAt(me ? me.spawnIndex : 0);
  ensureBotMeshes();
  updateHUDScoreboard();
}

function openLobbyPause() {
  inArenaView = false;
  if (document.pointerLockElement === canvas) {
    try { document.exitPointerLock(); } catch {}
  }
  hud.classList.add('hidden');
  victoryOverlay.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  updateLobbyUI();
}

function showVictoryScreen(winner, scoreboard) {
  inArenaView = false;
  if (document.pointerLockElement === canvas) {
    try { document.exitPointerLock(); } catch {}
  }
  hud.classList.add('hidden');
  lobbyOverlay.classList.add('hidden');
  victoryOverlay.classList.remove('hidden');

  victoryTitle.textContent = winner ? `${winner.label} gewinnt!` : 'Match beendet!';
  victorySubtitle.textContent = `${matchState.winScore} Eliminierungen erreicht`;

  victoryScores.innerHTML = '';
  const list = scoreboard?.players || matchState.getScoreboard().players;
  for (const p of list) {
    const row = document.createElement('div');
    row.className = 'sb-row';
    const left = document.createElement('span');
    left.innerHTML = `<span class="dot-color" style="background:${p.color}"></span>${escapeHtml(p.name)}`;
    const right = document.createElement('span');
    right.textContent = `${p.kills} Kills · ${p.deaths} Aus`;
    row.append(left, right);
    victoryScores.appendChild(row);
  }

  btnRematch.classList.toggle('hidden', !net || !net.isHost);
  sfx.playVictory();
}

// ---------- Authoritative Hit / Event Processing ----------
function markClaimSeen(key) {
  if (seenClaimKeys.has(key)) return false;
  seenClaimKeys.add(key);
  seenClaimOrder.push(key);
  if (seenClaimOrder.length > 400) seenClaimKeys.delete(seenClaimOrder.shift());
  return true;
}

function applyVisualLimbOrShatter(victimId, region, eliminated, impactPoint) {
  const mesh = botMeshes.get(victimId);
  if (mesh) {
    const cubes = mesh.collectVoxelDebris(eliminated ? null : region);
    particles.spawnVoxelBurst(cubes, mesh.root.position, eliminated ? 1.15 : 0.85);
  }
  if (impactPoint) {
    particles.spawnSparks(impactPoint, eliminated ? 0x38bdf8 : 0xfacc15, eliminated ? 24 : 14, 8.5);
  }
  if (eliminated) {
    sfx.playShatter();
    shakeIntensity = Math.max(shakeIntensity, victimId === net?.myId ? 0.35 : 0.16);
  } else {
    sfx.playLimbSlice();
    shakeIntensity = Math.max(shakeIntensity, 0.1);
  }
}

function hostProcessHit(attackerId, victimId, swingId, region, impactPoint) {
  if (!net || !net.isHost) return;
  if (matchState.phase !== 'playing' && matchState.phase !== 'warmup') return;
  if (!markClaimSeen(`${attackerId}:${swingId}:${victimId}`)) return;

  const now = Date.now();
  const attacker = matchState.players.get(attackerId);
  const victim = matchState.players.get(victimId);
  if (!canDamage(attacker, victim, matchState.mode, now)) return;

  const res = applyLimbHit(victim.limbs, region);
  if (res.ignored) return;

  let elimInfo = null;
  if (res.eliminated) {
    elimInfo = matchState.recordElimination(attackerId, victimId, res.reason, now);
  }

  const payload = {
    attackerId,
    attackerName: attacker.name,
    victimId,
    victimName: victim.name,
    region: res.detached,
    eliminated: res.eliminated,
    switchedHand: res.switchedHand,
    reason: res.reason,
    limbMask: encodeLimbMask(victim.limbs),
    impactPoint,
    teamScores: { ...matchState.teamScores },
    scoreboard: matchState.getScoreboard()
  };

  net.sendHitConfirm(payload);
  handleHitConfirmLocal(payload);

  if (elimInfo && elimInfo.matchEnded) {
    net.sendMatchEnd({ winner: elimInfo.winner, scoreboard: payload.scoreboard });
    showVictoryScreen(elimInfo.winner, payload.scoreboard);
  }
}

function hostProcessRingOut(victimId) {
  if (!net || !net.isHost) return;
  if (matchState.phase !== 'playing') return;
  const now = Date.now();
  const victim = matchState.players.get(victimId);
  if (!victim || !victim.alive) return;

  const elimInfo = matchState.recordElimination(null, victimId, 'ringout', now);
  const payload = {
    attackerId: null,
    attackerName: null,
    victimId,
    victimName: victim.name,
    region: 'torso',
    eliminated: true,
    switchedHand: false,
    reason: 'ringout',
    limbMask: 0,
    impactPoint: { x: 0, y: 0, z: 0 },
    teamScores: { ...matchState.teamScores },
    scoreboard: matchState.getScoreboard()
  };

  net.sendHitConfirm(payload);
  handleHitConfirmLocal(payload);

  if (elimInfo && elimInfo.matchEnded) {
    net.sendMatchEnd({ winner: elimInfo.winner, scoreboard: payload.scoreboard });
    showVictoryScreen(elimInfo.winner, payload.scoreboard);
  }
}

function handleHitConfirmLocal(msg) {
  const victim = matchState.players.get(msg.victimId);
  if (victim) {
    victim.limbs = decodeLimbMask(msg.limbMask);
    if (msg.eliminated) {
      victim.alive = false;
      victim.respawnAt = Date.now() + 3000;
    }
  }

  // Sync scoreboard from host snapshot on guests
  if (!net.isHost && msg.scoreboard) {
    matchState.teamScores = { ...msg.scoreboard.teamScores };
    for (const sp of msg.scoreboard.players) {
      const p = matchState.players.get(sp.id);
      if (p) {
        p.kills = sp.kills;
        p.deaths = sp.deaths;
      }
    }
  }

  applyVisualLimbOrShatter(msg.victimId, msg.region, msg.eliminated, msg.impactPoint);
  hitstopUntil = Date.now() + (msg.eliminated ? 55 : 28);

  if (msg.eliminated) {
    const label = msg.attackerName
      ? `${msg.attackerName} ⚔ ${msg.victimName}`
      : `${msg.victimName} ist abgestürzt`;
    const col = matchState.players.get(msg.attackerId)?.color || '#fb923c';
    pushKillFeed(label, col);
  } else if (msg.switchedHand) {
    pushKillFeed(`${msg.victimName}: Schwertarm abgetrennt!`, '#facc15');
  } else if (msg.reason === 'leg_lost') {
    pushKillFeed(`${msg.victimName}: Bein abgetrennt!`, '#facc15');
  }

  updateHUDScoreboard();
}

function handleClashLocal(msg) {
  if (msg.impactPoint) {
    particles.spawnSparks(msg.impactPoint, msg.perfectParry ? 0x38bdf8 : 0xfef08a, 20, 9.0);
  }
  sfx.playClash(!!msg.perfectParry);

  if (net && msg.attackerId === net.myId) {
    // Knock attacker back
    const pushDir = msg.pushDir || { x: 0, z: 1 };
    local.vel.x += pushDir.x * CLASH_KNOCKBACK;
    local.vel.z += pushDir.z * CLASH_KNOCKBACK;
    local.swingType = null;
    if (msg.perfectParry) {
      local.staggerUntil = Date.now() + STAGGER_DURATION_MS;
      pushKillFeed('Pariert! Kurz betäubt!', '#38bdf8');
    }
  }
}

// ---------- Network Connection ----------
function connectRoom({ isHost, code }) {
  clearError();
  const playerName = (inputName.value || '').trim() || 'CyberBot';
  localStorage.setItem('voxelblade_name', playerName);

  if (net) {
    net.close();
    net = null;
  }

  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
  netStatusPill.textContent = 'Verbinde...';

  net = new MultiplayerClient({
    code,
    isHost,
    name: playerName,
    mode: matchState.mode,
    arenaId: matchState.arenaId,
    onStatus: (s) => {
      netStatusPill.textContent = s;
    },
    onError: (err) => {
      if (net) {
        net.close();
        net = null;
      }
      roomView.classList.add('hidden');
      connectView.classList.remove('hidden');
      openLobbyPause();
      showError(err);
    },
    onWelcome: ({ mode, arenaId, phase, players }) => {
      matchState.setConfig({ mode, arenaId });
      matchState.syncRoster(players);
      if (arenaScene.currentArenaId !== matchState.arenaId) {
        arenaScene.build(matchState.arenaId);
      }
      ensureBotMeshes();
      updateLobbyUI();
      if (phase === 'playing' || phase === 'warmup') {
        if (phase === 'playing') matchState.startMatch(Date.now());
        else matchState.startWarmup(Date.now());
        enterArena(phase);
      }
    },
    onRoster: (players) => {
      matchState.syncRoster(players);
      ensureBotMeshes();
      updateLobbyUI();
      updateHUDScoreboard();
    },
    onLobbyConfig: ({ mode, arenaId }) => {
      matchState.setConfig({ mode, arenaId });
      if (arenaScene.currentArenaId !== matchState.arenaId) {
        arenaScene.build(matchState.arenaId);
      }
      ensureBotMeshes();
      updateLobbyUI();
      updateHUDScoreboard();
    },
    onMatchStart: ({ phase, mode, arenaId, players }) => {
      matchState.setConfig({ mode, arenaId });
      if (Array.isArray(players)) matchState.syncRoster(players);
      const now = Date.now();
      if (phase === 'warmup') matchState.startWarmup(now);
      else matchState.startMatch(now);
      enterArena(phase);
    },
    onMatchEnd: ({ winner, scoreboard }) => {
      matchState.phase = 'ended';
      matchState.winner = winner;
      showVictoryScreen(winner, scoreboard);
    },
    onRemoteState: (id, st) => {
      let snap = remoteSnapshots.get(id);
      if (!snap) {
        snap = {
          x: st.x, y: st.y, z: st.z, yaw: st.yaw,
          tx: st.x, ty: st.y, tz: st.z, tyaw: st.yaw,
          vx: 0, vz: 0,
          grounded: true, dashing: false, guarding: false,
          guardStartAt: 0,
          swingType: null, swingProgress: 0,
          limbs: decodeLimbMask(st.mask),
          staggered: false
        };
        remoteSnapshots.set(id, snap);
      }
      snap.tx = st.x;
      snap.ty = st.y;
      snap.tz = st.z;
      snap.tyaw = st.yaw;
      snap.vx = st.vx || 0;
      snap.vz = st.vz || 0;
      snap.grounded = !!st.g;
      snap.dashing = !!st.dash;
      if (st.guard && !snap.guarding) snap.guardStartAt = Date.now();
      snap.guarding = !!st.guard;
      snap.swingType = st.sw || null;
      snap.swingProgress = st.swp || 0;
      snap.staggered = !!st.stag;
      snap.limbs = decodeLimbMask(st.mask);

      const rec = matchState.players.get(id);
      if (rec) rec.limbs = snap.limbs;
    },
    onHitClaim: (attackerId, claim) => {
      hostProcessHit(attackerId, claim.victimId, claim.swingId, claim.region, claim.impactPoint);
    },
    onHitConfirm: (msg) => {
      handleHitConfirmLocal(msg);
    },
    onClashEvent: (msg) => {
      handleClashLocal(msg);
    },
    onRingOut: (victimId) => {
      hostProcessRingOut(victimId);
    },
    onRespawn: (msg) => {
      const p = matchState.players.get(msg.playerId);
      if (p) {
        p.alive = true;
        p.limbs = createLimbState();
        p.respawnAt = 0;
        p.spawnShieldUntil = Date.now() + SPAWN_SHIELD_MS;
        p.spawnIndex = msg.spawnIndex;
      }
      if (msg.playerId === net?.myId) {
        spawnLocalAt(msg.spawnIndex || 0);
      }
    },
    onPlayerLeave: (id) => {
      matchState.players.delete(id);
      ensureBotMeshes();
      updateLobbyUI();
      updateHUDScoreboard();
    },
    onHostPromoted: () => {
      updateLobbyUI();
    }
  });

  matchState.syncRoster(Array.from(net.players.values()));
  ensureBotMeshes();
  updateLobbyUI();
}

// ---------- Lobby Button Bindings ----------
inputName.value = localStorage.getItem('voxelblade_name') || '';

btnCreateRoom.addEventListener('click', () => {
  connectRoom({ isHost: true, code: generateRoomCode() });
});

btnJoinRoom.addEventListener('click', () => {
  const code = inputCode.value.trim().toUpperCase();
  if (code.length !== 5) {
    showError('Bitte einen 5-stelligen Raumcode eingeben.');
    return;
  }
  connectRoom({ isHost: false, code });
});

inputCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') btnJoinRoom.click();
});

for (const btn of modeButtons) {
  btn.addEventListener('click', () => {
    if (!net || !net.isHost) return;
    matchState.setConfig({ mode: btn.dataset.mode });
    net.sendLobbyConfig({ mode: matchState.mode, arenaId: matchState.arenaId });
    ensureBotMeshes();
    updateLobbyUI();
  });
}

for (const btn of arenaButtons) {
  btn.addEventListener('click', () => {
    if (!net || !net.isHost) return;
    matchState.setConfig({ arenaId: btn.dataset.arena });
    arenaScene.build(matchState.arenaId);
    net.sendLobbyConfig({ mode: matchState.mode, arenaId: matchState.arenaId });
    updateLobbyUI();
  });
}

btnJoinBlue.addEventListener('click', () => net?.requestTeamChange(TEAMS.BLUE));
btnJoinOrange.addEventListener('click', () => net?.requestTeamChange(TEAMS.ORANGE));
btnAutoBalance.addEventListener('click', () => net?.requestAutoBalance());

btnWarmup.addEventListener('click', () => {
  if (!net) return;
  if (net.isHost) {
    matchState.startWarmup(Date.now());
    net.sendMatchStart({ phase: 'warmup', mode: matchState.mode, arenaId: matchState.arenaId });
  } else if (matchState.phase === 'lobby') {
    matchState.startWarmup(Date.now());
  }
  enterArena(matchState.phase);
});

btnStartMatch.addEventListener('click', () => {
  if (!net || !net.isHost) return;
  if (matchState.players.size < 2) return;
  matchState.startMatch(Date.now());
  net.sendMatchStart({ phase: 'playing', mode: matchState.mode, arenaId: matchState.arenaId });
  enterArena('playing');
});

btnRematch.addEventListener('click', () => {
  if (!net || !net.isHost) return;
  matchState.startMatch(Date.now());
  net.sendMatchStart({ phase: 'playing', mode: matchState.mode, arenaId: matchState.arenaId });
  enterArena('playing');
});

btnBackLobby.addEventListener('click', openLobbyPause);
btnMenu.addEventListener('click', openLobbyPause);

btnLeaveRoom.addEventListener('click', () => {
  if (net) {
    net.close();
    net = null;
  }
  for (const mesh of botMeshes.values()) {
    scene.remove(mesh.root);
    mesh.dispose();
  }
  botMeshes.clear();
  remoteSnapshots.clear();
  inArenaView = false;
  roomView.classList.add('hidden');
  connectView.classList.remove('hidden');
});

function copyRoomCode() {
  if (!net) return;
  navigator.clipboard?.writeText(net.code).catch(() => {});
  btnCopyLobbyCode.textContent = 'Kopiert!';
  btnCopyCode.textContent = `Kopiert: ${net.code}`;
  setTimeout(() => {
    btnCopyLobbyCode.textContent = 'Kopieren';
    if (net) btnCopyCode.textContent = `Code: ${net.code}`;
  }, 1400);
}

btnCopyLobbyCode.addEventListener('click', copyRoomCode);
btnCopyCode.addEventListener('click', copyRoomCode);

btnMute.addEventListener('click', () => {
  const muted = sfx.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
});

window.addEventListener('pagehide', () => {
  try { net?.close(); } catch {}
});

// ---------- Main Simulation & Render Loop ----------
let prevTime = performance.now();

function stepLocalPlayer(dt, now) {
  const me = getLocalPlayerRecord();
  if (!me) return;

  // Respawn UI
  if (!me.alive) {
    respawnBanner.classList.remove('hidden');
    const rem = Math.max(0, (me.respawnAt - now) / 1000);
    respawnTimerEl.textContent = `Wiedereinstieg in ${rem.toFixed(1)}s...`;
    updateLimbHUD(me.limbs);
    return;
  }
  respawnBanner.classList.add('hidden');

  // Keyboard yaw fallback
  const turnInput = (keys.has('KeyQ') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyE') || keys.has('ArrowRight') ? 1 : 0);
  if (turnInput !== 0) {
    local.yaw += turnInput * 2.5 * dt;
  }

  // Swing progress
  let swingProgress = 0;
  if (local.swingType) {
    swingProgress = (now - local.swingStartAt) / SWING_DURATION_MS;
    if (swingProgress >= 1) {
      local.swingType = null;
      swingProgress = 0;
    }
  }

  const staggered = now < local.staggerUntil;

  // Movement vector from WASD / ArrowUp/Down
  const fwdIn = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0);
  const strIn = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);

  const sinY = Math.sin(local.yaw);
  const cosY = Math.cos(local.yaw);
  let moveX = -sinY * fwdIn + cosY * strIn;
  let moveZ = -cosY * fwdIn - sinY * strIn;
  const moveLen = Math.hypot(moveX, moveZ);
  if (moveLen > 1e-4) {
    moveX /= moveLen;
    moveZ /= moveLen;
  }

  // Jetpack Dash (Shift)
  const wantsDash = (keys.has('ShiftLeft') || keys.has('ShiftRight')) && !staggered && !local.guarding;
  if (wantsDash && local.energy > 6 && (moveLen > 0.1 || !local.grounded)) {
    if (!local.dashing) sfx.playDash();
    local.dashing = true;
    local.energy = Math.max(0, local.energy - 52 * dt);
  } else {
    local.dashing = false;
    local.energy = Math.min(100, local.energy + 24 * dt);
  }

  const limbMult = getMovementMultiplier(me.limbs);
  let targetSpeed = 8.4 * limbMult;
  if (local.dashing) targetSpeed = 16.8 * Math.max(0.75, limbMult);
  else if (local.guarding) targetSpeed *= 0.6;
  if (staggered) targetSpeed *= 0.25;

  const accel = local.grounded ? 14 : 5.5;
  const desiredVx = moveX * targetSpeed;
  const desiredVz = moveZ * targetSpeed;
  local.vel.x += (desiredVx - local.vel.x) * Math.min(1, accel * dt);
  local.vel.z += (desiredVz - local.vel.z) * Math.min(1, accel * dt);

  if (local.dashing && !local.grounded && local.vel.y < 1.5) {
    local.vel.y += 14 * dt;
  }

  if (keys.has('Space') && local.grounded && !staggered) {
    local.vel.y = 11.4;
    local.grounded = false;
  }

  const arenaDef = getArenaDef(matchState.arenaId);
  const phys = resolveArenaPhysics(local.pos, local.vel, PLAYER_RADIUS, PLAYER_HEIGHT, arenaDef, dt);
  local.grounded = phys.grounded;
  if (phys.hitJumpPad) sfx.playJumpPad();

  if (phys.ringOut) {
    if (matchState.phase === 'warmup') {
      spawnLocalAt(me.spawnIndex || 0);
    } else if (!local.ringOutSent) {
      local.ringOutSent = true;
      if (net.isHost) {
        hostProcessRingOut(net.myId);
      } else {
        net.sendRingOut();
      }
    }
  }

  // Update local bot mesh
  const myMesh = botMeshes.get(net.myId);
  if (myMesh) {
    myMesh.root.position.set(local.pos.x, local.pos.y, local.pos.z);
    myMesh.root.rotation.y = local.yaw;
    myMesh.updatePose({
      dt,
      speed: Math.hypot(local.vel.x, local.vel.z),
      grounded: local.grounded,
      dashing: local.dashing,
      limbs: me.limbs,
      swingType: local.swingType,
      swingProgress,
      guarding: local.guarding,
      staggered,
      shielded: now < (me.spawnShieldUntil || 0),
      alive: me.alive
    });

    // Sword slash pixel trail + strike evaluation
    if (local.swingType && !staggered) {
      if (now - local.lastTrailAt > 24) {
        lastTrailAt = now;
        const tip = myMesh.getSwordTipWorldPosition();
        particles.spawnTrailPixel(tip, new THREE.Color(me.color).getHex());
      }

      const attackerState = {
        pos: local.pos,
        yaw: local.yaw,
        limbs: me.limbs,
        guarding: false,
        guardStartAt: 0
      };

      for (const other of matchState.players.values()) {
        if (local.hitSentForSwing.has(other.id)) continue;
        if (!canDamage(me, other, matchState.mode, now)) continue;
        const snap = remoteSnapshots.get(other.id);
        if (!snap) continue;

        const victimState = {
          pos: { x: snap.x, y: snap.y, z: snap.z },
          yaw: snap.yaw,
          limbs: other.limbs,
          guarding: snap.guarding,
          guardStartAt: snap.guardStartAt
        };

        const outcome = evaluateSwordStrike(attackerState, victimState, local.swingType, swingProgress, now);
        if (!outcome) continue;

        local.hitSentForSwing.add(other.id);

        if (outcome.type === 'clash') {
          const dx = local.pos.x - snap.x;
          const dz = local.pos.z - snap.z;
          const len = Math.hypot(dx, dz) || 1;
          const clashMsg = {
            attackerId: net.myId,
            victimId: other.id,
            perfectParry: outcome.perfectParry,
            impactPoint: outcome.impactPoint,
            pushDir: { x: dx / len, z: dz / len }
          };
          net.sendClashEvent(clashMsg);
          handleClashLocal(clashMsg);
        } else if (outcome.type === 'hit') {
          if (net.isHost) {
            hostProcessHit(net.myId, other.id, local.swingSeq, outcome.region, outcome.impactPoint);
          } else {
            net.sendHitClaim({
              swingId: local.swingSeq,
              victimId: other.id,
              region: outcome.region,
              impactPoint: outcome.impactPoint
            });
          }
        }
      }
    }
  }

  // Update HUD bars
  energyFill.style.width = `${Math.round(local.energy)}%`;
  chRing.classList.toggle('guarding', local.guarding);
  chRing.classList.toggle('swinging', !!local.swingType);
  combatStateLabel.textContent = staggered
    ? 'BETÄUBT!'
    : local.guarding
      ? 'BLOCKT'
      : local.swingType
        ? 'ANGRIFF'
        : 'BEREIT';
  updateLimbHUD(me.limbs);

  // Send 20Hz state packet
  if (now - lastStateSentAt >= 50) {
    lastStateSentAt = now;
    net.sendState({
      x: Number(local.pos.x.toFixed(3)),
      y: Number(local.pos.y.toFixed(3)),
      z: Number(local.pos.z.toFixed(3)),
      yaw: Number(local.yaw.toFixed(3)),
      vx: Number(local.vel.x.toFixed(2)),
      vz: Number(local.vel.z.toFixed(2)),
      g: local.grounded ? 1 : 0,
      dash: local.dashing ? 1 : 0,
      guard: local.guarding ? 1 : 0,
      stag: staggered ? 1 : 0,
      sw: local.swingType,
      swp: Number(swingProgress.toFixed(2)),
      mask: encodeLimbMask(me.limbs)
    });
  }
}

function stepRemotePlayers(dt, now) {
  if (!net) return;
  const lerpFactor = Math.min(1, dt * 15);

  for (const p of matchState.players.values()) {
    if (p.id === net.myId) continue;
    const mesh = botMeshes.get(p.id);
    const snap = remoteSnapshots.get(p.id);
    if (!mesh) continue;

    if (!snap) {
      const def = getArenaDef(matchState.arenaId);
      const sp = def.spawns[p.spawnIndex % def.spawns.length] || { x: 0, y: 0.1, z: 0, yaw: 0 };
      mesh.root.position.set(sp.x, sp.y, sp.z);
      mesh.root.rotation.y = sp.yaw || 0;
      mesh.updatePose({ dt, alive: p.alive, limbs: p.limbs });
      continue;
    }

    snap.x += (snap.tx - snap.x) * lerpFactor;
    snap.y += (snap.ty - snap.y) * lerpFactor;
    snap.z += (snap.tz - snap.z) * lerpFactor;

    let dYaw = snap.tyaw - snap.yaw;
    while (dYaw > Math.PI) dYaw -= Math.PI * 2;
    while (dYaw < -Math.PI) dYaw += Math.PI * 2;
    snap.yaw += dYaw * lerpFactor;

    mesh.root.position.set(snap.x, snap.y, snap.z);
    mesh.root.rotation.y = snap.yaw;
    mesh.updatePose({
      dt,
      speed: Math.hypot(snap.vx, snap.vz),
      grounded: snap.grounded,
      dashing: snap.dashing,
      limbs: p.limbs,
      swingType: snap.swingType,
      swingProgress: snap.swingProgress,
      guarding: snap.guarding,
      staggered: snap.staggered,
      shielded: now < (p.spawnShieldUntil || 0),
      alive: p.alive
    });
  }
}

function updateCamera(dt) {
  if (!inArenaView) {
    const t = performance.now() * 0.00025;
    camera.position.set(Math.sin(t) * 24, 15, Math.cos(t) * 24);
    camera.lookAt(0, 1.2, 0);
    return;
  }

  const dist = 4.6;
  const sinY = Math.sin(local.yaw);
  const cosY = Math.cos(local.yaw);
  const camX = local.pos.x + sinY * dist * Math.cos(local.pitch);
  const camZ = local.pos.z + cosY * dist * Math.cos(local.pitch);
  const camY = local.pos.y + 1.9 + Math.sin(local.pitch) * dist * 0.75;

  const shakeX = shakeIntensity > 0.01 ? (Math.random() - 0.5) * shakeIntensity : 0;
  const shakeY = shakeIntensity > 0.01 ? (Math.random() - 0.5) * shakeIntensity : 0;
  shakeIntensity *= Math.max(0, 1 - dt * 10);

  camera.position.set(camX + shakeX, Math.max(0.8, camY + shakeY), camZ);
  camera.lookAt(local.pos.x - sinY * 2.2, local.pos.y + 1.35, local.pos.z - cosY * 2.2);
}

function animate(nowMs) {
  requestAnimationFrame(animate);
  const rawDt = Math.min(0.05, (nowMs - prevTime) / 1000);
  prevTime = nowMs;

  const now = Date.now();
  const simDt = now < hitstopUntil ? rawDt * 0.12 : rawDt;

  arenaScene.update(nowMs * 0.001);
  particles.update(simDt, 0);

  if (net && inArenaView) {
    if (net.isHost) {
      const respawned = matchState.processRespawns(now);
      for (const r of respawned) {
        net.sendRespawn({
          playerId: r.id,
          spawnIndex: r.spawnIndex,
          spawnShieldUntil: r.spawnShieldUntil
        });
        if (r.id === net.myId) {
          spawnLocalAt(r.spawnIndex);
        }
      }
    }

    stepLocalPlayer(simDt, now);
    stepRemotePlayers(simDt, now);
  }

  updateCamera(rawDt);
  renderer.render(scene, camera);
}

requestAnimationFrame(animate);
