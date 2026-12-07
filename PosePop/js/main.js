import { POSE_COUNT, stepPoseIndex, wrapPoseIndex, normalizeAngleDeg } from './poses.js';
import { MODES, PLAYER_COLORS, STARTING_HEARTS, TubeGateEngine, evaluateSurvivalOutcome } from './engine.js';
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
const spectatorBanner = document.getElementById('spectator-banner');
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
const engine = new TubeGateEngine({ mode: MODES.SOLO });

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
  y: 0.56,
  pose: 0,
  angleDeg: 0,
  hearts: STARTING_HEARTS,
  alive: true
};

const remotePlayers = new Map();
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
canvas.addEventListener('mousemove', (e) => {
  if (!inGame || !localPlayer.alive) return;
  const rect = canvas.getBoundingClientRect();
  localPlayer.x = Math.max(0.1, Math.min(0.9, (e.clientX - rect.left) / rect.width));
  localPlayer.y = Math.max(0.14, Math.min(0.88, (e.clientY - rect.top) / rect.height));
});

canvas.addEventListener('touchmove', (e) => {
  if (!inGame || !localPlayer.alive || e.touches.length === 0) return;
  e.preventDefault();
  const t = e.touches[0];
  const rect = canvas.getBoundingClientRect();
  localPlayer.x = Math.max(0.1, Math.min(0.9, (t.clientX - rect.left) / rect.width));
  localPlayer.y = Math.max(0.14, Math.min(0.88, (t.clientY - rect.top) / rect.height));
}, { passive: false });

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (!inGame || !localPlayer.alive) return;
  if (e.button === 0) changeLocalPose(1);
  else if (e.button === 2) changeLocalPose(-1);
});

window.addEventListener('wheel', (e) => {
  if (!inGame || !localPlayer.alive) return;
  e.preventDefault();
  const dir = e.deltaY > 0 ? 1 : -1;
  if (e.shiftKey) {
    localPlayer.angleDeg = normalizeAngleDeg(localPlayer.angleDeg + dir * 15);
  } else {
    changeLocalPose(dir);
  }
}, { passive: false });

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  keys.add(e.code);

  if (!inGame) return;
  if (e.code === 'Escape') {
    openLobby();
    return;
  }
  if (!localPlayer.alive) return;

  if (e.code === 'KeyD' || e.code === 'KeyE') changeLocalPose(1);
  else if (e.code === 'KeyA' || e.code === 'KeyQ') changeLocalPose(-1);
  else if (e.code === 'Digit1' || e.code === 'Numpad1') setLocalPose(0);
  else if (e.code === 'Digit2' || e.code === 'Numpad2') setLocalPose(1);
  else if (e.code === 'Digit3' || e.code === 'Numpad3') setLocalPose(2);
  else if (e.code === 'Digit4' || e.code === 'Numpad4') setLocalPose(3);
  else if (e.code === 'Digit5' || e.code === 'Numpad5') setLocalPose(4);
  else if (e.code === 'KeyR' || e.code === 'ArrowUp') localPlayer.angleDeg = 0;
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.code);
});

wheelCanvas.addEventListener('click', (e) => {
  if (!inGame || !localPlayer.alive) return;
  const rect = wheelCanvas.getBoundingClientRect();
  const cx = rect.width * 0.5;
  const cy = rect.height * 0.5;
  const dx = (e.clientX - rect.left) - cx;
  const dy = (e.clientY - rect.top) - cy;
  if (Math.hypot(dx, dy) < 18) {
    changeLocalPose(1);
    return;
  }
  const step = (Math.PI * 2) / POSE_COUNT;
  let angle = Math.atan2(dy, dx) + Math.PI * 0.5 + step * 0.5;
  while (angle < 0) angle += Math.PI * 2;
  setLocalPose(Math.floor(angle / step) % POSE_COUNT);
});

// ---------- HUD & Match State ----------
function updateHUD() {
  hudScore.textContent = String(engine.score);
  hudLevel.textContent = `Level ${engine.level} · ${Math.floor(engine.distance)}m`;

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

  spectatorBanner.classList.toggle('hidden', localPlayer.alive || !inGame);

  if (net) {
    hudMpBar.classList.remove('hidden');
    btnHudCode.textContent = `Code: ${net.code}`;
    hudPlayersStrip.innerHTML = '';
    for (const p of net.players.values()) {
      const pill = document.createElement('span');
      pill.className = 'player-pill';
      const pal = PLAYER_COLORS[(p.slot || 0) % PLAYER_COLORS.length];
      pill.style.borderColor = pal.shirt;
      const heartsStr = '♥'.repeat(Math.max(0, p.hearts ?? STARTING_HEARTS));
      pill.textContent = `${p.name}: ${p.score || 0} ${heartsStr || '✖'}`;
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
  btnStartMp.disabled = net.mode === MODES.SURVIVAL && players.length < 2;
  roomHint.textContent = net.isHost
    ? (net.mode === MODES.SURVIVAL && players.length < 2
      ? 'Für Survival werden mindestens 2 Spieler benötigt (Code teilen).'
      : 'Bereit! Klicke auf „Spiel starten“.')
    : 'Warte darauf, dass der Host das Spiel startet...';
}

function startRun({ mode, seed, playerCount }) {
  currentMode = mode;
  inGame = true;
  localPlayer.pose = 0;
  localPlayer.angleDeg = 0;
  localPlayer.x = 0.5;
  localPlayer.y = 0.56;
  localPlayer.hearts = STARTING_HEARTS;
  localPlayer.alive = true;

  for (const rp of remotePlayers.values()) {
    rp.hearts = STARTING_HEARTS;
    rp.alive = true;
  }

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

function checkMultiplayerMatchEnd() {
  if (!net || !inGame) return;
  const list = Array.from(net.players.values());

  if (currentMode === MODES.SURVIVAL && list.length >= 2) {
    const res = evaluateSurvivalOutcome(list);
    if (res) {
      let title = 'Runde beendet!';
      if (res.outcome === 'winner' && res.winner) {
        title = `${res.winner.name} gewinnt!`;
      } else if (res.outcome === 'tie') {
        title = 'Unentschieden!';
      } else {
        title = 'Alle ausgeschieden!';
      }
      showGameOver(title);
    }
  } else if (currentMode === MODES.COOP) {
    // In Co-op, match ends once every player is out of hearts
    const anyAlive = list.some((p) => p.alive && (p.hearts ?? 0) > 0);
    if (!anyAlive) {
      showGameOver('Team-Runde beendet!');
    }
  }
}

function showGameOver(customTitle = null) {
  inGame = false;
  engine.running = false;
  audio.playGameOver();
  const best = saveBestScore(engine.score);

  resultTitle.textContent = customTitle || 'Spiel vorbei!';
  resultScore.textContent = String(engine.score);
  resultPopped.textContent = String(engine.passedCount);
  resultCombo.textContent = String(engine.maxCombo);
  resultBest.textContent = String(best);

  if (net) {
    resultMpList.classList.remove('hidden');
    resultMpList.innerHTML = '';
    const sorted = Array.from(net.players.values()).sort(
      (a, b) => (Number(b.alive) - Number(a.alive)) || (b.score || 0) - (a.score || 0)
    );
    sorted.forEach((p, idx) => {
      const row = document.createElement('div');
      row.className = 'roster-row';
      const status = p.alive ? `${'♥'.repeat(Math.max(1, p.hearts || 1))} Überlebt` : 'Aus';
      row.innerHTML = `<span>#${idx + 1} ${p.name}</span><span>${p.score || 0} Pkt · ${status}</span>`;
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
    mode: MODES.SURVIVAL,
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
          hearts: rec?.hearts ?? STARTING_HEARTS,
          alive: rec?.alive ?? true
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
        rp.hearts = rec.hearts;
        rp.alive = rec.alive;
      }
    },
    onPlayerStat: (id, stat) => {
      const rp = remotePlayers.get(id);
      if (rp) {
        rp.hearts = stat.hearts;
        rp.alive = stat.alive;
      }
      if (inGame) {
        updateHUD();
        checkMultiplayerMatchEnd();
      }
    },
    onPlayerLeave: (id) => {
      remotePlayers.delete(id);
      updateLobbyUI();
      if (inGame) {
        updateHUD();
        checkMultiplayerMatchEnd();
      }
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

  if (inGame) {
    // Continuous rotation with Left/Right Arrows
    if (localPlayer.alive) {
      const rotDir = (keys.has('ArrowRight') ? 1 : 0) - (keys.has('ArrowLeft') ? 1 : 0);
      if (rotDir !== 0) {
        localPlayer.angleDeg = normalizeAngleDeg(localPlayer.angleDeg + rotDir * 185 * dt);
      }
    }

    // Interpolate remote homies
    const lerp = Math.min(1, dt * 16);
    for (const rp of remotePlayers.values()) {
      rp.x += (rp.tx - rp.x) * lerp;
      rp.y += (rp.ty - rp.y) * lerp;
      const diff = normalizeAngleDeg(rp.tangle - rp.angleDeg);
      rp.angleDeg = normalizeAngleDeg(rp.angleDeg + diff * lerp);
    }

    const res = engine.step(dt, localPlayer);
    localPlayer.hearts = engine.hearts;
    localPlayer.alive = engine.localAlive;

    for (const pass of res.passed) {
      audio.playPop(pass.combo);
      const label = pass.combo >= 2 ? `PASST! +${pass.gained} (x${pass.combo})` : `PASST! +${pass.gained}`;
      renderer.triggerPassEffect(localPlayer.x, localPlayer.y, label);
      if (net) {
        net.sendPlayerStat({
          score: engine.score,
          hearts: engine.hearts,
          alive: engine.localAlive,
          eliminatedAtGate: engine.eliminatedAtGate
        });
      }
      updateHUD();
    }

    for (const bonk of res.bonked) {
      audio.playMiss();
      renderer.triggerBonkEffect(localPlayer.x, localPlayer.y);
      if (net) {
        net.sendPlayerStat({
          score: engine.score,
          hearts: engine.hearts,
          alive: engine.localAlive,
          eliminatedAtGate: engine.eliminatedAtGate
        });
      }
      updateHUD();
    }

    if (res.localEliminated) {
      if (currentMode === MODES.SOLO) {
        showGameOver('Spiel vorbei!');
      } else {
        updateHUD();
        checkMultiplayerMatchEnd();
      }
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
    ? [localPlayer, ...Array.from(remotePlayers.values())]
    : [];

  renderer.renderFrame({
    timeSec: nowMs * 0.001,
    dt,
    distance: inGame ? engine.distance : nowMs * 0.012,
    gates: inGame ? engine.gates : [],
    nextGate: inGame ? engine.getNextGate() : null,
    players: visiblePlayers,
    localId: localPlayer.id
  });
}

renderer.renderPoseWheel(0);
requestAnimationFrame(animate);
