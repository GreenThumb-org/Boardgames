// Table Hockey – Main Controller (Solo vs AI, Local 2P & Online 2P)

import {
  RINK_W,
  RINK_H,
  createMatchState,
  clampMalletTarget,
  updateAiTarget,
  stepMatch
} from './engine.js';
import { HockeyRenderer } from './renderer.js';
import { HockeyAudio } from './audio.js';
import { HockeyNetClient, generateRoomCode } from './net.js';

// ---------- DOM ----------
const canvas = document.getElementById('hockey-canvas');
const lobbyOverlay = document.getElementById('lobby-overlay');
const connectStep = document.getElementById('connect-step');
const roomStep = document.getElementById('room-step');

const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnSolo = document.getElementById('btn-solo');
const btnLocal2p = document.getElementById('btn-local2p');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');
const aiBtns = Array.from(document.querySelectorAll('#ai-group .seg-btn'));
const goalBtns = Array.from(document.querySelectorAll('#goals-group .seg-btn'));

const roomCodeText = document.getElementById('room-code-text');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const roomHint = document.getElementById('room-hint');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const btnStartMatch = document.getElementById('btn-start-match');

const gameHud = document.getElementById('game-hud');
const btnMenu = document.getElementById('btn-menu');
const btnMute = document.getElementById('btn-mute');
const hudRoomCode = document.getElementById('hud-room-code');
const hudName0 = document.getElementById('hud-name-0');
const hudName1 = document.getElementById('hud-name-1');
const hudScore0 = document.getElementById('hud-score-0');
const hudScore1 = document.getElementById('hud-score-1');
const hudTargetPill = document.getElementById('hud-target-pill');
const goalBanner = document.getElementById('goal-banner');

const gameoverOverlay = document.getElementById('gameover-overlay');
const goTitle = document.getElementById('go-title');
const goSub = document.getElementById('go-sub');
const btnRematch = document.getElementById('btn-rematch');
const btnGoLobby = document.getElementById('btn-go-lobby');

// ---------- State ----------
const renderer = new HockeyRenderer(canvas);
const audio = new HockeyAudio();

let net = null;
let isHost = true;
let gameMode = 'solo'; // 'solo' | 'local' | 'online'
let aiLevel = 'medium';
let targetScore = 7;
let lobbyPlayers = [];
let playerNames = ['Blau', 'Rot'];
let match = null;
let inGame = false;
let goalBannerTimer = null;
let lastNetSend = 0;

// Keyboard state for WASD + Arrow controls
const keys = new Set();

inputName.value = localStorage.getItem('gt_th_name') || '';

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getMyName() {
  const n = (inputName.value || '').trim() || 'Spieler';
  localStorage.setItem('gt_th_name', n);
  return n;
}

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function disconnectNet() {
  if (net) { net.close(); net = null; }
}

// ---------- Lobby UI ----------
function renderLobby() {
  rosterCount.textContent = String(lobbyPlayers.length);
  rosterList.innerHTML = '';
  lobbyPlayers.forEach((p, idx) => {
    const col = idx === 0 ? '#38bdf8' : '#fb7185';
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="dot" style="background:${col}"></span>${escapeHtml(p.name)}${p.isHost ? ' · Host' : ''}</span>
      <span class="muted">${idx === 0 ? 'Blau (Links)' : 'Rot (Rechts)'}</span>
    `;
    rosterList.appendChild(row);
  });

  goalBtns.forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.goals) === targetScore);
    b.disabled = !isHost;
  });

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = lobbyPlayers.length < 2;
  roomHint.textContent = isHost
    ? (lobbyPlayers.length < 2 ? 'Teile den Raumcode – sobald dein Gegner beitritt, kannst du starten!' : 'Beide Spieler bereit!')
    : 'Warte darauf, dass der Host das Match startet…';
}

// ---------- Match Lifecycle ----------
function startMatch({ nextMode, goals, names }) {
  gameMode = nextMode;
  targetScore = goals || targetScore;
  playerNames = names || ['Blau', 'Rot'];
  match = createMatchState({ targetScore, aiLevel });
  inGame = true;
  renderer.resetEffects();

  hudName0.textContent = playerNames[0];
  hudName1.textContent = playerNames[1];
  hudScore0.textContent = '0';
  hudScore1.textContent = '0';
  hudTargetPill.textContent = `Bis ${targetScore}`;
  if (gameMode === 'online' && net) {
    hudRoomCode.textContent = `Code: ${net.code}`;
    hudRoomCode.classList.remove('hidden');
  } else {
    hudRoomCode.classList.add('hidden');
  }

  lobbyOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  goalBanner.classList.add('hidden');
  gameHud.classList.remove('hidden');
  renderer.resize();
}

function showGoalFlashBanner(scorer) {
  clearTimeout(goalBannerTimer);
  goalBanner.textContent = `TOR FÜR ${playerNames[scorer].toUpperCase()}!`;
  goalBanner.classList.remove('hidden');
  goalBannerTimer = setTimeout(() => goalBanner.classList.add('hidden'), 950);
}

function showGameOver(winner) {
  audio.playWin();
  goTitle.textContent = `${playerNames[winner]} gewinnt!`;
  goSub.textContent = `Endstand: ${match.scores[0]} : ${match.scores[1]}`;
  btnRematch.classList.toggle('hidden', gameMode === 'online' && !isHost);
  gameoverOverlay.classList.remove('hidden');
}

function processEvents(events) {
  for (const ev of events) {
    if (ev.type === 'hit') {
      audio.playHit(ev.speed);
      if (ev.speed > 320) {
        renderer.spawnSparks(ev.x, ev.y, ev.side === 0 ? '#7dd3fc' : '#fda4af', 9, Math.min(340, ev.speed * 0.45));
      }
    } else if (ev.type === 'wall') {
      if (ev.speed > 120) audio.playWall(ev.speed);
    } else if (ev.type === 'post') {
      audio.playPost();
      renderer.spawnSparks(ev.x, ev.y, '#f8fafc', 12, 260);
    } else if (ev.type === 'goal') {
      audio.playGoal();
      renderer.triggerGoalFlash(ev.scorer);
      hudScore0.textContent = String(ev.scores[0]);
      hudScore1.textContent = String(ev.scores[1]);
      showGoalFlashBanner(ev.scorer);
    } else if (ev.type === 'win') {
      showGameOver(ev.winner);
    }
  }
}

function returnToLobby() {
  inGame = false;
  clearTimeout(goalBannerTimer);
  gameoverOverlay.classList.add('hidden');
  goalBanner.classList.add('hidden');
  gameHud.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  if (net) {
    connectStep.classList.add('hidden');
    roomStep.classList.remove('hidden');
    renderLobby();
  } else {
    roomStep.classList.add('hidden');
    connectStep.classList.remove('hidden');
  }
}

// ---------- Keyboard Movement ----------
function applyKeyboardTargets(dt) {
  if (!match || !inGame) return;
  const spd = 760 * dt;

  const moveSide = (side, up, down, left, right) => {
    let dx = 0, dy = 0;
    if (up) dy -= 1;
    if (down) dy += 1;
    if (left) dx -= 1;
    if (right) dx += 1;
    if (dx === 0 && dy === 0) return;
    const len = Math.hypot(dx, dy);
    const m = match.mallets[side];
    const next = clampMalletTarget(side, m.tx + (dx / len) * spd, m.ty + (dy / len) * spd);
    m.tx = next.x;
    m.ty = next.y;
  };

  const w = keys.has('KeyW'), s = keys.has('KeyS'), a = keys.has('KeyA'), d = keys.has('KeyD');
  const au = keys.has('ArrowUp'), ad = keys.has('ArrowDown'), al = keys.has('ArrowLeft'), ar = keys.has('ArrowRight');

  if (gameMode === 'local') {
    moveSide(0, w, s, a, d);
    moveSide(1, au, ad, al, ar);
  } else if (gameMode === 'solo' || (gameMode === 'online' && isHost)) {
    moveSide(0, w || au, s || ad, a || al, d || ar);
  } else if (gameMode === 'online' && !isHost) {
    moveSide(1, w || au, s || ad, a || al, d || ar);
  }
}

// ---------- Pointer / Multi-Touch Controls ----------
function handlePointerMove(e) {
  if (!inGame || !match || match.winner !== null) return;
  const pt = renderer.clientToRink(e.clientX, e.clientY);

  if (gameMode === 'solo') {
    const c = clampMalletTarget(0, pt.x, pt.y);
    match.mallets[0].tx = c.x;
    match.mallets[0].ty = c.y;
  } else if (gameMode === 'local') {
    const side = pt.x < RINK_W / 2 ? 0 : 1;
    const c = clampMalletTarget(side, pt.x, pt.y);
    match.mallets[side].tx = c.x;
    match.mallets[side].ty = c.y;
  } else if (gameMode === 'online') {
    const side = isHost ? 0 : 1;
    const c = clampMalletTarget(side, pt.x, pt.y);
    match.mallets[side].tx = c.x;
    match.mallets[side].ty = c.y;
  }
}

canvas.addEventListener('pointermove', handlePointerMove);
canvas.addEventListener('pointerdown', handlePointerMove);

window.addEventListener('keydown', (e) => {
  if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    keys.add(e.code);
    if (inGame) e.preventDefault();
  }
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => keys.clear());
window.addEventListener('resize', () => renderer.resize());

// ---------- Networking ----------
function connectOnline(hostFlag, code) {
  clearError();
  disconnectNet();
  const name = getMyName();
  isHost = hostFlag;

  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  roomCodeText.textContent = code;
  netStatus.textContent = 'Verbinde…';

  net = new HockeyNetClient({
    code,
    isHost,
    name,
    onStatus: (s) => { netStatus.textContent = s; },
    onError: (err) => {
      disconnectNet();
      roomStep.classList.add('hidden');
      connectStep.classList.remove('hidden');
      showError(err);
    },
    onRoster: ({ players, targetScore: ts }) => {
      lobbyPlayers = players;
      targetScore = ts;
      renderLobby();
    },
    onStart: ({ goals, names }) => {
      startMatch({ nextMode: 'online', goals, names });
    },
    onGuestTarget: (x, y) => {
      if (!match || !isHost) return;
      const c = clampMalletTarget(1, x, y);
      match.mallets[1].tx = c.x;
      match.mallets[1].ty = c.y;
    },
    onSnapshot: (snap) => {
      if (!match || isHost) return;
      const prevS0 = match.scores[0], prevS1 = match.scores[1];
      match.puck.x = snap.px;
      match.puck.y = snap.py;
      match.puck.vx = snap.vx;
      match.puck.vy = snap.vy;
      match.mallets[0].x = snap.m0x;
      match.mallets[0].y = snap.m0y;
      match.mallets[1].x += (snap.m1x - match.mallets[1].x) * 0.55;
      match.mallets[1].y += (snap.m1y - match.mallets[1].y) * 0.55;
      match.scores[0] = snap.s0;
      match.scores[1] = snap.s1;
      match.pauseTimer = snap.pt || 0;

      if (snap.s0 > prevS0) {
        audio.playGoal();
        renderer.triggerGoalFlash(0);
        hudScore0.textContent = String(snap.s0);
        showGoalFlashBanner(0);
      } else if (snap.s1 > prevS1) {
        audio.playGoal();
        renderer.triggerGoalFlash(1);
        hudScore1.textContent = String(snap.s1);
        showGoalFlashBanner(1);
      }

      if (snap.w !== null && snap.w !== undefined && match.winner === null) {
        match.winner = snap.w;
        showGameOver(snap.w);
      }
    },
    onBackLobby: () => returnToLobby()
  });

  if (isHost) {
    lobbyPlayers = net.players;
    renderLobby();
  }
}

// ---------- Main Loop (60fps) ----------
let lastTs = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
  lastTs = now;

  if (inGame && match) {
    applyKeyboardTargets(dt);

    if (gameMode === 'solo') {
      updateAiTarget(match, dt);
      const events = stepMatch(match, dt);
      processEvents(events);
    } else if (gameMode === 'local') {
      const events = stepMatch(match, dt);
      processEvents(events);
    } else if (gameMode === 'online' && isHost) {
      const events = stepMatch(match, dt);
      processEvents(events);
      const interval = net?.isUsingNtfyOnly() ? 140 : 38;
      if (net && (now - lastNetSend >= interval || events.some((e) => e.type === 'goal' || e.type === 'win'))) {
        lastNetSend = now;
        net.sendSnapshot({
          px: Math.round(match.puck.x),
          py: Math.round(match.puck.y),
          vx: Math.round(match.puck.vx),
          vy: Math.round(match.puck.vy),
          m0x: Math.round(match.mallets[0].x),
          m0y: Math.round(match.mallets[0].y),
          m1x: Math.round(match.mallets[1].x),
          m1y: Math.round(match.mallets[1].y),
          s0: match.scores[0],
          s1: match.scores[1],
          pt: Number(match.pauseTimer.toFixed(2)),
          w: match.winner
        });
      }
    } else if (gameMode === 'online' && !isHost) {
      // Guest smoothly moves local right mallet & streams target to Host
      const m1 = match.mallets[1];
      const clamped = clampMalletTarget(1, m1.tx, m1.ty);
      m1.x += (clamped.x - m1.x) * Math.min(1, dt * 32);
      m1.y += (clamped.y - m1.y) * Math.min(1, dt * 32);
      // Light client-side puck prediction between snapshots
      if (match.pauseTimer <= 0 && match.winner === null) {
        match.puck.x = Math.max(21, Math.min(RINK_W - 21, match.puck.x + match.puck.vx * dt * 0.45));
        match.puck.y = Math.max(21, Math.min(RINK_H - 21, match.puck.y + match.puck.vy * dt * 0.45));
      }
      const interval = net?.isUsingNtfyOnly() ? 140 : 40;
      if (net && now - lastNetSend >= interval) {
        lastNetSend = now;
        net.sendGuestTarget(m1.tx, m1.ty);
      }
    }

    renderer.render(match, dt);
  } else {
    renderer.render(null, dt);
  }

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Button Bindings ----------
aiBtns.forEach((b) => {
  b.addEventListener('click', () => {
    aiLevel = b.dataset.ai || 'medium';
    aiBtns.forEach((x) => x.classList.toggle('active', x === b));
  });
});

goalBtns.forEach((b) => {
  b.addEventListener('click', () => {
    if (!isHost) return;
    targetScore = Number(b.dataset.goals) || 7;
    net?.setTargetScore(targetScore);
  });
});

btnSolo.addEventListener('click', () => {
  clearError();
  disconnectNet();
  const aiName = aiLevel === 'easy' ? 'KI (Leicht)' : (aiLevel === 'hard' ? 'KI (Schwer)' : 'KI (Mittel)');
  startMatch({ nextMode: 'solo', goals: targetScore, names: [getMyName(), aiName] });
});

btnLocal2p.addEventListener('click', () => {
  clearError();
  disconnectNet();
  startMatch({ nextMode: 'local', goals: targetScore, names: ['Blau (WASD)', 'Rot (Pfeile)'] });
});

btnCreateRoom.addEventListener('click', () => connectOnline(true, generateRoomCode()));

btnJoinRoom.addEventListener('click', () => {
  const code = inputCode.value.trim().toUpperCase();
  if (code.length !== 5) {
    showError('Bitte einen 5-stelligen Raumcode eingeben.');
    return;
  }
  connectOnline(false, code);
});

inputCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') btnJoinRoom.click();
});

btnCopyCode.addEventListener('click', () => {
  const txt = roomCodeText.textContent;
  if (!txt || txt === '-----') return;
  window.GTMenu?.copyText(txt, btnCopyCode, 'Kopiert!');
});

btnStartMatch.addEventListener('click', () => {
  if (!isHost || !net || lobbyPlayers.length < 2) return;
  const names = [lobbyPlayers[0].name, lobbyPlayers[1].name];
  const payload = { goals: targetScore, names };
  net.broadcastStart(payload);
  startMatch({ nextMode: 'online', ...payload });
});

btnLeaveRoom.addEventListener('click', () => {
  disconnectNet();
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
});

btnMenu.addEventListener('click', () => {
  if (gameMode === 'online' && net && isHost) net.broadcastBackLobby();
  returnToLobby();
});

btnGoLobby.addEventListener('click', () => {
  if (gameMode === 'online' && net && isHost) net.broadcastBackLobby();
  returnToLobby();
});

btnRematch.addEventListener('click', () => {
  if (gameMode === 'online') {
    if (!isHost || !net) return;
    const payload = { goals: targetScore, names: playerNames };
    net.broadcastStart(payload);
    startMatch({ nextMode: 'online', ...payload });
  } else {
    startMatch({ nextMode: gameMode, goals: targetScore, names: playerNames });
  }
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});
