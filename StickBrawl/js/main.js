import { WEAPONS } from './weapons.js';
import { LEVELS } from './levels.js';
import { STICK_COLORS, StickBrawlEngine } from './engine.js';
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

// ---------- Snapshot Serialization for Online Guests ----------
function serializeSnapshot(events) {
  return {
    phase: engine.phase,
    roundNumber: engine.roundNumber,
    winTarget: engine.winTarget,
    levelId: engine.levelDef.id,
    roundTimer: engine.roundTimer,
    lastRoundWinnerId: engine.lastRoundWinnerId,
    matchWinnerId: engine.matchWinnerId,
    players: Array.from(engine.players.values()),
    platforms: engine.platforms.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y), hp: p.hp, destroyed: p.destroyed })),
    projectiles: engine.projectiles,
    beams: engine.beams,
    explosions: engine.explosions,
    drops: engine.drops,
    ragdolls: engine.ragdolls,
    debris: engine.debris,
    events
  };
}

function applyGuestSnapshot(snap) {
  if (!snap) return;
  const lvl = LEVELS.find((l) => l.id === snap.levelId) || LEVELS[0];
  if (engine.levelDef.id !== lvl.id || engine.platforms.length !== snap.platforms.length) {
    engine.levelDef = lvl;
    engine.platforms = lvl.platforms.map((p, idx) => ({ ...p, id: `plat_${idx}`, maxHp: p.hp || 0, hp: p.hp || 0, destroyed: false }));
  }
  snap.platforms.forEach((sp, i) => {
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
  engine.players = new Map((snap.players || []).map((p) => [p.id, p]));
  engine.projectiles = snap.projectiles || [];
  engine.beams = snap.beams || [];
  engine.explosions = snap.explosions || [];
  engine.drops = snap.drops || [];
  engine.ragdolls = snap.ragdolls || [];
  engine.debris = snap.debris || [];

  if (!inGame && (snap.phase === 'fighting' || snap.phase === 'round_over')) {
    enterGame();
  }
  handleSoundAndShake(snap.events || []);
  updateHUD();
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
    onGuestInput: (fromId, inp) => guestInputs.set(fromId, inp),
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

function buildLocalP1Input() {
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
    aimAngle
  };
  pendingJumpP1 = false;
  pendingBlockP1 = false;
  pendingThrowP1 = false;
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
    const p1Inp = buildLocalP1Input();

    if (mode === 'online' && !isHost) {
      if (now - lastNetSentAt >= 33) {
        lastNetSentAt = now;
        net?.sendInput(p1Inp);
      }
    } else {
      const inputs = { [localId]: p1Inp };
      if (mode === 'local2p') inputs.P2 = buildLocalP2Input();
      if (mode === 'online') {
        for (const [gid, ginp] of guestInputs.entries()) {
          inputs[gid] = ginp;
          // Clear one-shot triggers after consuming
          ginp.jump = false;
          ginp.block = false;
          ginp.throwW = false;
        }
      }

      engine.step(dt, inputs, now);
      const events = engine.consumeEvents();
      handleSoundAndShake(events);
      updateHUD();

      if (mode === 'online' && net && now - lastNetSentAt >= 45) {
        lastNetSentAt = now;
        net.broadcastSnapshot(serializeSnapshot(events));
      }
    }
  }

  renderer.render(engine, dt, now);
}

requestAnimationFrame(loop);
