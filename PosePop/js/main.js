import { POSES, POSE_COUNT, stepPoseIndex, wrapPoseIndex, normalizeAngleDeg } from './poses.js';
import { MODES, PLAYER_COLORS, STARTING_HEARTS, PoseGameEngine } from './engine.js';
import { PoseNetClient, generateRoomCode } from './net.js';
import { PosePopRenderer } from './renderer.js';
import { PoseAudio } from './audio.js';

// ---------- DOM ----------
const canvas = document.getElementById('game-canvas');
const wheelCanvas = document.getElementById('pose-wheel-canvas');
const hud = document.getElementById('hud');
const lobbyOverlay = document.getElementById('lobby-overlay');
const gameoverOverlay = document.getElementById('gameover-overlay');

const hudScore = document.getElementById('hud-score');
const hudHearts = document.getElementById('hud-hearts');
const hudLevel = document.getElementById('hud-level');
const hudCombo = document.getElementById('hud-combo');
const hudMpBar = document.getElementById('hud-mp-bar');
const btnHudCode = document.getElementById('btn-hud-code');
const hudPlayersStrip = document.getElementById('hud-players-strip');
const btnMenu = document.getElementById('btn-menu');
const btnMute = document.getElementById('btn-mute');

const connectView = document.getElementById('connect-view');
const roomView = document.getElementById('room-view');
const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnSolo = document.getElementById('btn-solo');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');

const roomCodeDisplay = document.getElementById('room-code-display');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const modeButtons = Array.from(document.querySelectorAll('.mode-switch .seg-btn'));
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnStartMp = document.getElementById('btn-start-mp');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const roomHint = document.getElementById('room-hint');

const resultTitle = document.getElementById('result-title');
const resultScore = document.getElementById('result-score');
const resultPopped = document.getElementById('result-popped');
const resultCombo = document.getElementById('result-combo');
const resultBest = document.getElementById('result-best');
const resultMpList = document.getElementById('result-mp-list');
const btnRetry = document.getElementById('btn-retry');
const btnToLobby = document.getElementById('btn-to-lobby');

// ---------- Systems ----------
const renderer = new PosePopRenderer(canvas, wheelCanvas);
const audio = new PoseAudio();
const engine = new PoseGameEngine({ mode: MODES.SOLO });

renderer.resize();
window.addEventListener('resize', () => renderer.resize());

let net = null;
let inGame = false;
let currentMode = MODES.SOLO;

const localPlayer = {
  id: 'local',
  name: 'Spieler',
  slot: 0,
  x: 0.5,
  y: 0.72,
  pose: 0,
  angleDeg: 0,
  alive: true
};

const remotePlayers = new Map(); // id -> { id, name, slot, x, y, tx, ty, pose, angleDeg, tangle, score, hearts, alive }
const keys = new Set();
let lastStateSentAt = 0;

inputName.value = localStorage.getItem('posepop_name') || '';

function getBestScore() {
  return Number(localStorage.getItem('posepop_best') || 0);
}

function saveBestScore(val) {
  const best = Math.max(getBestScore(), val);
  localStorage.setItem('posepop_best', String(best));
  return best;
}

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function setLocalPose(nextIndex) {
  const wrapped = wrapPoseIndex(nextIndex);
  if (wrapped === localPlayer.pose) return;
  localPlayer.pose = wrapped;
  audio.playPoseSwitch(wrapped);
  renderer.renderPoseWheel(localPlayer.pose);
}

function changeLocalPose(delta) {
  setLocalPose(stepPoseIndex(localPlayer.pose, delta));
}

// ---------- Input Bindings ----------
// Mouse & Touch move
canvas.addEventListener('mousemove', (e) => {
  if (!inGame) return;
  const rect = canvas.getBoundingClientRect();
  localPlayer.x = Math.max(0.05, Math.min(0.95, (e.clientX - rect.left) / rect.width));
  localPlayer.y = Math.max(0.08, Math.min(0.94, (e.clientY - rect.top) / rect.height));
});

canvas.addEventListener('touchmove', (e) => {
  if (!inGame || e.touches.length === 0) return;
  e.preventDefault();
  const t = e.touches[0];
  const rect = canvas.getBoundingClientRect();
  localPlayer.x = Math.max(0.05, Math.min(0.95, (t.clientX - rect.left) / rect.width));
  localPlayer.y = Math.max(0.08, Math.min(0.94, (t.clientY - rect.top) / rect.height));
}, { passive: false });

// Left-click = next pose, Right-click = prev pose
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (!inGame) return;
  if (e.button === 0) changeLocalPose(1);
  else if (e.button === 2) changeLocalPose(-1);
});

// Scroll wheel: Shift+Scroll = rotate character, normal Scroll = switch pose
window.addEventListener('wheel', (e) => {
  if (!inGame) return;
  e.preventDefault();
  const dir = e.deltaY > 0 ? 1 : -1;
  if (e.shiftKey) {
    localPlayer.angleDeg = normalizeAngleDeg(localPlayer.angleDeg + dir * 15);
  } else {
    changeLocalPose(dir);
  }
}, { passive: false });

// Keyboard: A/Q = prev pose, D/E = next pose, 1-5 = direct pose, ArrowLeft/Right = rotate
window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  keys.add(e.code);

  if (!inGame) return;

  if (e.code === 'KeyD' || e.code === 'KeyE') {
    changeLocalPose(1);
  } else if (e.code === 'KeyA' || e.code === 'KeyQ') {
    changeLocalPose(-1);
  } else if (e.code === 'Digit1' || e.code === 'Numpad1') {
    setLocalPose(0);
  } else if (e.code === 'Digit2' || e.code === 'Numpad2') {
    setLocalPose(1);
  } else if (e.code === 'Digit3' || e.code === 'Numpad3') {
    setLocalPose(2);
  } else if (e.code === 'Digit4' || e.code === 'Numpad4') {
    setLocalPose(3);
  } else if (e.code === 'Digit5' || e.code === 'Numpad5') {
    setLocalPose(4);
  } else if (e.code === 'Escape') {
    openLobby();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

// Direct click on the top-right Emote Pose Wheel wedges
wheelCanvas.addEventListener('click', (e) => {
  if (!inGame) return;
  const rect = wheelCanvas.getBoundingClientRect();
  const cx = rect.width * 0.5;
  const cy = rect.height * 0.5;
  const dx = (e.clientX - rect.left) - cx;
  const dy = (e.clientY - rect.top) - cy;
  const dist = Math.hypot(dx, dy);
  if (dist < 18) {
    changeLocalPose(1);
    return;
  }
  const step = (Math.PI * 2) / POSE_COUNT;
  // Angle relative to top (-PI/2) shifted by half wedge
  let angle = Math.atan2(dy, dx) + Math.PI * 0.5 + step * 0.5;
  while (angle < 0) angle += Math.PI * 2;
  const idx = Math.floor(angle / step) % POSE_COUNT;
  setLocalPose(idx);
});

// ---------- HUD Updates ----------
function updateHUD() {
  hudScore.textContent = String(engine.score);
  hudLevel.textContent = `Level ${engine.level}`;

  const heartEls = hudHearts.querySelectorAll('.heart');
  heartEls.forEach((el, idx) => {
    el.classList.toggle('full', idx < engine.hearts);
    el.classList.toggle('empty', idx >= engine.hearts);
  });

  if (engine.combo >= 2) {
    hudCombo.textContent = `Combo x${engine.combo}`;
    hudCombo.classList.remove('hidden');
  } else {
    hudCombo.classList.add('hidden');
  }

  if (net) {
    hudMpBar.classList.remove('hidden');
    btnHudCode.textContent = `Code: ${net.code}`;
    hudPlayersStrip.innerHTML = '';
    for (const p of net.players.values()) {
      const pill = document.createElement('span');
      pill.className = 'player-pill';
      const pal = PLAYER_COLORS[(p.slot || 0) % PLAYER_COLORS.length];
      pill.style.borderColor = pal.shirt;
      if (currentMode === MODES.VERSUS) {
        const heartsStr = '♥'.repeat(Math.max(0, p.hearts ?? STARTING_HEARTS));
        pill.textContent = `${p.name}: ${p.score || 0} ${heartsStr || '✖'}`;
      } else {
        pill.textContent = p.name;
      }
      hudPlayersStrip.appendChild(pill);
    }
  } else {
    hudMpBar.classList.add('hidden');
  }
}

function updateLobbyUI() {
  if (!net) return;
  roomCodeDisplay.textContent = net.code;
  const players = Array.from(net.players.values());
  rosterCount.textContent = String(players.length);

  for (const btn of modeButtons) {
    btn.classList.toggle('active', btn.dataset.mode === net.mode);
    btn.disabled = !net.isHost;
  }

  rosterList.innerHTML = '';
  for (const p of players) {
    const row = document.createElement('div');
    row.className = 'roster-row';
    const pal = PLAYER_COLORS[(p.slot || 0) % PLAYER_COLORS.length];
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'color-dot';
    dot.style.background = pal.shirt;
    left.append(dot, document.createTextNode(p.name + (p.id === net.myId ? ' (Du)' : '')));
    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = p.isHost ? 'Host' : 'Bereit';
    row.append(left, right);
    rosterList.appendChild(row);
  }

  btnStartMp.classList.toggle('hidden', !net.isHost);
  btnStartMp.disabled = net.mode === MODES.VERSUS && players.length < 2;
  roomHint.textContent = net.isHost
    ? (net.mode === MODES.VERSUS && players.length < 2
      ? 'Für Versus werden mindestens 2 Spieler benötigt (Code teilen).'
      : 'Bereit! Klicke auf „Spiel starten“.')
    : 'Warte darauf, dass der Host das Spiel startet...';
}

function startRun({ mode, seed, playerCount }) {
  currentMode = mode;
  inGame = true;
  localPlayer.pose = 0;
  localPlayer.angleDeg = 0;
  localPlayer.alive = true;

  engine.reset({ mode, seed, playerCount });
  lobbyOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hud.classList.remove('hidden');
  renderer.renderPoseWheel(localPlayer.pose);
  updateHUD();
}

function openLobby() {
  inGame = false;
  engine.running = false;
  hud.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  if (net) updateLobbyUI();
}

function showGameOver() {
  inGame = false;
  audio.playGameOver();
  const best = saveBestScore(engine.score);

  resultTitle.textContent = currentMode === MODES.COOP
    ? 'Koop-Runde beendet!'
    : currentMode === MODES.VERSUS
      ? 'Versus-Runde beendet!'
      : 'Spiel vorbei!';
  resultScore.textContent = String(engine.score);
  resultPopped.textContent = String(engine.poppedCount);
  resultCombo.textContent = String(engine.maxCombo);
  resultBest.textContent = String(best);

  if (net && currentMode === MODES.VERSUS) {
    resultMpList.classList.remove('hidden');
    resultMpList.innerHTML = '';
    const sorted = Array.from(net.players.values()).sort((a, b) => (b.score || 0) - (a.score || 0));
    sorted.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'roster-row';
      row.innerHTML = `<span>#${idx + 1} ${p.name}</span><span>${p.score || 0} Pkt</span>`;
      resultMpList.appendChild(row);
    });
  } else {
    resultMpList.classList.add('hidden');
  }

  btnRetry.classList.toggle('hidden', !!net && !net.isHost);
  hud.classList.add('hidden');
  gameoverOverlay.classList.remove('hidden');
}

// ---------- Multiplayer Connection ----------
function connectRoom({ isHost, code }) {
  clearError();
  const playerName = (inputName.value || '').trim() || 'MiiStar';
  localStorage.setItem('posepop_name', playerName);
  localPlayer.name = playerName;

  if (net) { net.close(); net = null; }
  remotePlayers.clear();

  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
  netStatus.textContent = 'Verbinde...';

  net = new PoseNetClient({
    code,
    isHost,
    name: playerName,
    mode: MODES.COOP,
    onStatus: (s) => { netStatus.textContent = s; },
    onError: (err) => {
      if (net) { net.close(); net = null; }
      roomView.classList.add('hidden');
      connectView.classList.remove('hidden');
      openLobby();
      showError(err);
    },
    onWelcome: ({ players }) => {
      syncLocalSlot(players);
      updateLobbyUI();
    },
    onRoster: (players) => {
      syncLocalSlot(players);
      updateLobbyUI();
      if (inGame) updateHUD();
    },
    onModeChange: () => updateLobbyUI(),
    onGameStart: ({ mode, seed, players }) => {
      syncLocalSlot(players);
      startRun({ mode, seed, playerCount: players.length });
    },
    onRemoteState: (id, st) => {
      const rec = net?.players.get(id);
      let rp = remotePlayers.get(id);
      if (!rp) {
        rp = {
          id,
          name: rec?.name || 'Spieler',
          slot: rec?.slot ?? 1,
          x: st.x, y: st.y, tx: st.x, ty: st.y,
          pose: st.p || 0,
          angleDeg: st.a || 0,
          tangle: st.a || 0,
          alive: true
        };
        remotePlayers.set(id, rp);
      }
      rp.tx = st.x;
      rp.ty = st.y;
      rp.pose = st.p || 0;
      rp.tangle = st.a || 0;
      if (rec) {
        rp.name = rec.name;
        rp.slot = rec.slot;
      }
    },
    onCoopPop: (evt) => {
      if (currentMode !== MODES.COOP || !inGame) return;
      const popped = engine.popBubbleById(evt.bubbleId, evt.playerIds || []);
      if (popped) {
        audio.playPop(popped.combo);
        renderer.addPopEffect(popped.x, popped.y, `+${popped.gained}`, '#fef08a');
        updateHUD();
      }
    },
    onCoopMiss: (evt) => {
      if (currentMode !== MODES.COOP || !inGame) return;
      const idx = engine.bubbles.findIndex((b) => b.id === evt.bubbleId);
      if (idx !== -1) engine.bubbles.splice(idx, 1);
      engine.hearts = evt.heartsLeft;
      engine.combo = 0;
      audio.playMiss();
      renderer.addMissEffect(evt.x ?? 0.5, 0.96);
      updateHUD();
      if (engine.hearts <= 0) {
        engine.gameOver = true;
        engine.running = false;
        showGameOver();
      }
    },
    onVersusUpdate: () => {
      if (inGame) updateHUD();
    },
    onPlayerLeave: (id) => {
      remotePlayers.delete(id);
      updateLobbyUI();
      if (inGame) updateHUD();
    }
  });

  localPlayer.id = net.myId;
  localPlayer.slot = 0;
  updateLobbyUI();
}

function syncLocalSlot(players) {
  const me = (players || []).find((p) => p.id === net?.myId);
  if (me) {
    localPlayer.id = me.id;
    localPlayer.slot = me.slot;
    localPlayer.name = me.name;
  }
}

// ---------- Lobby Button Handlers ----------
btnSolo.addEventListener('click', () => {
  if (net) { net.close(); net = null; }
  remotePlayers.clear();
  localPlayer.id = 'local';
  localPlayer.slot = 0;
  localPlayer.name = (inputName.value || '').trim() || 'MiiStar';
  localStorage.setItem('posepop_name', localPlayer.name);
  startRun({ mode: MODES.SOLO, seed: String(Date.now()), playerCount: 1 });
});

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
    net.sendMode(btn.dataset.mode);
    updateLobbyUI();
  });
}

btnStartMp.addEventListener('click', () => {
  if (!net || !net.isHost) return;
  const seed = generateRoomCode() + Date.now();
  net.sendGameStart(seed);
  startRun({ mode: net.mode, seed, playerCount: net.players.size });
});

btnRetry.addEventListener('click', () => {
  if (net && net.isHost) {
    const seed = generateRoomCode() + Date.now();
    net.sendGameStart(seed);
    startRun({ mode: net.mode, seed, playerCount: net.players.size });
  } else if (!net) {
    startRun({ mode: MODES.SOLO, seed: String(Date.now()), playerCount: 1 });
  }
});

btnToLobby.addEventListener('click', openLobby);
btnMenu.addEventListener('click', openLobby);

btnLeaveRoom.addEventListener('click', () => {
  if (net) { net.close(); net = null; }
  remotePlayers.clear();
  roomView.classList.add('hidden');
  connectView.classList.remove('hidden');
});

function copyCode() {
  if (!net) return;
  navigator.clipboard?.writeText(net.code).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  btnHudCode.textContent = `Kopiert: ${net.code}`;
  setTimeout(() => {
    btnCopyCode.textContent = 'Kopieren';
    if (net) btnHudCode.textContent = `Code: ${net.code}`;
  }, 1300);
}

btnCopyCode.addEventListener('click', copyCode);
btnHudCode.addEventListener('click', copyCode);

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

window.addEventListener('pagehide', () => {
  try { net?.close(); } catch {}
});

// ---------- Main Loop ----------
let prevTime = performance.now();

function animate(nowMs) {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (nowMs - prevTime) / 1000);
  prevTime = nowMs;

  // Continuous ArrowLeft / ArrowRight rotation
  if (inGame) {
    const rotDir = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
    if (rotDir !== 0) {
      localPlayer.angleDeg = normalizeAngleDeg(localPlayer.angleDeg + rotDir * 175 * dt);
    }

    // Smooth remote player interpolation
    const lerp = Math.min(1, dt * 16);
    for (const rp of remotePlayers.values()) {
      rp.x += (rp.tx - rp.x) * lerp;
      rp.y += (rp.ty - rp.y) * lerp;
      const diff = normalizeAngleDeg(rp.tangle - rp.angleDeg);
      rp.angleDeg = normalizeAngleDeg(rp.angleDeg + diff * lerp);
    }

    // Active players evaluated against bubbles
    const evalPlayers = currentMode === MODES.COOP
      ? [localPlayer, ...Array.from(remotePlayers.values())]
      : [localPlayer];

    const res = engine.step(dt, evalPlayers);

    for (const pop of res.popped) {
      audio.playPop(pop.combo);
      const label = pop.combo >= 3 ? `+${pop.gained}  x${pop.combo}!` : `+${pop.gained}`;
      renderer.addPopEffect(pop.x, pop.y, label, '#fef08a');
      if (net && currentMode === MODES.COOP) {
        net.sendCoopPop({ bubbleId: pop.id, playerIds: pop.playerIds });
      }
      if (net && currentMode === MODES.VERSUS) {
        net.sendVersusStat({ score: engine.score, hearts: engine.hearts, alive: !engine.gameOver });
      }
      updateHUD();
    }

    for (const miss of res.missed) {
      audio.playMiss();
      renderer.addMissEffect(miss.x, miss.y);
      if (net && currentMode === MODES.COOP && net.isHost) {
        net.sendCoopMiss({ bubbleId: miss.id, x: miss.x, heartsLeft: miss.heartsLeft });
      }
      if (net && currentMode === MODES.VERSUS) {
        net.sendVersusStat({ score: engine.score, hearts: engine.hearts, alive: !engine.gameOver });
      }
      updateHUD();
    }

    if (res.gameOverTriggered) {
      showGameOver();
    }

    // 20 Hz state sync
    const now = Date.now();
    if (net && now - lastStateSentAt >= 50) {
      lastStateSentAt = now;
      net.sendState({
        x: Number(localPlayer.x.toFixed(3)),
        y: Number(localPlayer.y.toFixed(3)),
        p: localPlayer.pose,
        a: Math.round(localPlayer.angleDeg)
      });
    }
  }

  const visiblePlayers = inGame
    ? (currentMode === MODES.COOP ? [localPlayer, ...Array.from(remotePlayers.values())] : [localPlayer])
    : [];

  renderer.renderFrame({
    timeSec: nowMs * 0.001,
    dt,
    bubbles: inGame ? engine.bubbles : [],
    players: visiblePlayers,
    localId: localPlayer.id
  });
}

renderer.renderPoseWheel(0);
requestAnimationFrame(animate);
