// Pascheln – Main Controller (Interactive Shake-and-Throw Dice Cup, Solo AI, Local & Online 2–6P)

import {
  PLAYER_COLORS,
  evaluateRoll,
  createMatchState,
  getActivePlayer,
  canRollNow,
  toggleDieLock,
  applyRollResult,
  finishPlayerTurn,
  startNextRound,
  decideBotAction
} from './engine.js';
import { PaschelnAudio } from './audio.js';
import { DiceTableCanvas } from './table.js';
import { PaschelnNetClient, generateRoomCode } from './net.js';

// ---------- DOM ----------
const lobbyOverlay = document.getElementById('lobby-overlay');
const connectStep = document.getElementById('connect-step');
const roomStep = document.getElementById('room-step');
const gameScreen = document.getElementById('screen-game');

const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnSolo = document.getElementById('btn-solo');
const btnLocal = document.getElementById('btn-local');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');
const livesBtns = Array.from(document.querySelectorAll('#lives-group .seg-btn'));

const roomCodeText = document.getElementById('room-code-text');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const roomHint = document.getElementById('room-hint');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const btnStartMatch = document.getElementById('btn-start-match');

const canvas = document.getElementById('dice-canvas');
const hudRound = document.getElementById('hud-round');
const hudTurn = document.getElementById('hud-turn');
const hudRolls = document.getElementById('hud-rolls');
const hudHand = document.getElementById('hud-hand');
const playersStrip = document.getElementById('players-strip');
const btnQuickRoll = document.getElementById('btn-quick-roll');
const btnStand = document.getElementById('btn-stand');
const btnMute = document.getElementById('btn-mute');
const btnMenu = document.getElementById('btn-menu');

const roundModal = document.getElementById('round-modal');
const rmBadge = document.getElementById('rm-badge');
const rmTitle = document.getElementById('rm-title');
const rmSub = document.getElementById('rm-sub');
const rmList = document.getElementById('rm-list');
const btnNextRound = document.getElementById('btn-next-round');
const btnModalLobby = document.getElementById('btn-modal-lobby');

// ---------- State ----------
const audio = new PaschelnAudio();
let net = null;
let isHost = true;
let myId = 'local_0';
let gameMode = 'solo'; // 'solo' | 'local' | 'online'
let startLives = 3;
let lobbyPlayers = [];
let state = null;
let botTimer = null;
let isRollingAnim = false;

inputName.value = localStorage.getItem('gt_pa_name') || '';

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function getMyName() {
  const n = (inputName.value || '').trim() || 'Würfler';
  localStorage.setItem('gt_pa_name', n);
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
  clearTimeout(botTimer);
  if (net) { net.close(); net = null; }
}

function isMyTurnNow() {
  if (!state || state.phase !== 'playing') return false;
  const active = getActivePlayer(state);
  if (!active || active.isBot) return false;
  if (gameMode === 'local') return true;
  return active.id === myId;
}

// ---------- Interactive Dice Table ----------
const table = new DiceTableCanvas(canvas, {
  audio,
  onThrowStart: (rolledDice) => {
    isRollingAnim = true;
    updateControls();
    if (gameMode === 'online' && net && isMyTurnNow()) {
      net.sendAction({ type: 'roll', dice: rolledDice, locked: state.locked.slice() });
    }
  },
  onRollSettled: (finalDice) => {
    isRollingAnim = false;
    if (!state || state.phase !== 'playing') return;

    const ev = applyRollResult(state, finalDice);
    if (ev && ev.category >= 3) audio.playPaschFanfare();
    renderHud();

    // Auto-stand if active player used all allowed rolls for this round!
    if (state.rollsUsed >= state.maxRollsThisRound) {
      const active = getActivePlayer(state);
      const shouldAutoStand = active && (active.isBot || gameMode === 'local' || active.id === myId);
      if (shouldAutoStand) {
        clearTimeout(botTimer);
        botTimer = setTimeout(() => {
          if (state && state.phase === 'playing' && state.rollsUsed >= state.maxRollsThisRound) {
            performStand(gameMode === 'online' && active.id === myId);
          }
        }, 950);
      }
    } else {
      maybeScheduleBot();
    }
  },
  onDieClick: (dieIdx) => {
    if (!isMyTurnNow() || isRollingAnim || !state || state.rollsUsed === 0) return;
    if (toggleDieLock(state, dieIdx)) {
      audio.playLock(state.locked[dieIdx]);
      if (gameMode === 'online' && net) {
        net.sendAction({ type: 'lock', idx: dieIdx, val: state.locked[dieIdx] });
      }
      renderHud();
    }
  }
});

// ---------- Game Loop (60fps) ----------
let lastTs = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
  lastTs = now;
  table.step(dt);
  table.render();
  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Lobby Rendering ----------
function renderLobby() {
  rosterCount.textContent = String(lobbyPlayers.length);
  rosterList.innerHTML = '';
  lobbyPlayers.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}${p.isHost ? ' · Host' : ''}</span>
      <span class="muted">Bereit</span>
    `;
    rosterList.appendChild(row);
  });

  livesBtns.forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.lives) === startLives);
    b.disabled = !isHost;
  });

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = lobbyPlayers.length < 2;
  roomHint.textContent = isHost
    ? (lobbyPlayers.length < 2 ? 'Teile den Raumcode – ab 2 Spielern kannst du starten!' : `Bereit mit ${lobbyPlayers.length} Spielern!`)
    : 'Warte darauf, dass der Host startet…';
}

// ---------- Match Flow ----------
function beginMatch({ nextMode, players, lives }) {
  clearTimeout(botTimer);
  gameMode = nextMode;
  startLives = lives || startLives;
  state = createMatchState(players, { startLives });
  isRollingAnim = false;

  lobbyOverlay.classList.add('hidden');
  roundModal.classList.add('hidden');
  gameScreen.classList.remove('hidden');
  table.resize();
  table.prepareNextRoll([false, false, false]);
  renderHud();
  maybeScheduleBot();
}

function performStand(broadcast = true) {
  if (!state || state.phase !== 'playing' || state.rollsUsed === 0 || isRollingAnim) return;
  if (broadcast && gameMode === 'online' && net) {
    net.sendAction({ type: 'stand' });
  }
  const res = finishPlayerTurn(state);
  if (!res) return;

  if (res.phase === 'playing') {
    table.prepareNextRoll([false, false, false]);
    renderHud();
    maybeScheduleBot();
  } else {
    renderHud();
    showRoundModal(res.phase === 'game_over');
  }
}

function maybeScheduleBot() {
  clearTimeout(botTimer);
  if (!state || state.phase !== 'playing' || isRollingAnim) return;
  const active = getActivePlayer(state);
  if (!active || !active.isBot) return;

  botTimer = setTimeout(() => {
    if (!state || state.phase !== 'playing' || isRollingAnim) return;
    const dec = decideBotAction(state);
    if (dec.action === 'stand') {
      performStand(false);
    } else {
      state.locked = dec.lock.slice();
      renderHud();
      table.triggerAutomatedRoll(null, state.locked);
    }
  }, 680);
}

function handleRemoteAction(_actorId, action) {
  if (!state || !action) return;
  if (action.type === 'lock') {
    state.locked[action.idx] = !!action.val;
    audio.playLock(state.locked[action.idx]);
    renderHud();
  } else if (action.type === 'roll') {
    state.locked = Array.isArray(action.locked) ? action.locked.slice() : [false, false, false];
    table.triggerAutomatedRoll(action.dice, state.locked);
  } else if (action.type === 'stand') {
    performStand(false);
  } else if (action.type === 'next_round') {
    if (startNextRound(state)) {
      roundModal.classList.add('hidden');
      table.prepareNextRoll([false, false, false]);
      renderHud();
    }
  }
}

function updateControls() {
  if (!state) return;
  const myTurn = isMyTurnNow();
  const canRoll = myTurn && !isRollingAnim && canRollNow(state);
  const canStand = myTurn && !isRollingAnim && state.rollsUsed > 0;
  btnQuickRoll.disabled = !canRoll;
  btnStand.disabled = !canStand;
}

function renderHud() {
  if (!state) return;
  const active = getActivePlayer(state);
  const myTurn = isMyTurnNow();

  hudRound.textContent = `Runde ${state.round}`;
  hudTurn.textContent = active ? `${active.name}${active.id === myId ? ' (Du)' : ''} ist dran` : '-';
  const isVorleger = state.turnPos === 0;
  hudRolls.textContent = isVorleger
    ? `Wurf ${state.rollsUsed} / 3 (Vorleger)`
    : `Wurf ${state.rollsUsed} / ${state.maxRollsThisRound}`;

  if (state.rollsUsed > 0) {
    const ev = evaluateRoll(state.dice);
    hudHand.textContent = ev.label;
    hudHand.classList.remove('hidden');
  } else {
    hudHand.textContent = 'Schüttle den Becher!';
    hudHand.classList.remove('hidden');
  }

  // Players strip with hearts & finalized round roll
  playersStrip.innerHTML = '';
  state.players.forEach((p, idx) => {
    const isAct = state.phase === 'playing' && state.turnOrder[state.turnPos] === idx;
    const card = document.createElement('div');
    card.className = 'p-chip' + (isAct ? ' active' : '') + (p.eliminated ? ' dead' : '');
    const hearts = '♥'.repeat(p.lives) + '♡'.repeat(Math.max(0, startLives - p.lives));
    const rollStr = p.roundEval ? p.roundEval.shortLabel : (p.eliminated ? 'Raus' : (isAct ? 'Würfelt…' : 'Wartet'));
    card.innerHTML = `
      <div class="p-chip-top">
        <span><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}</span>
        <span class="p-hearts">${hearts}</span>
      </div>
      <div class="p-chip-roll">${escapeHtml(rollStr)}</div>
    `;
    playersStrip.appendChild(card);
  });

  table.syncFromEngine(state.dice, state.locked, {
    showCup: state.rollsUsed === 0,
    canInteract: myTurn && !isRollingAnim && canRollNow(state),
    canLock: myTurn && !isRollingAnim && state.rollsUsed > 0 && state.rollsUsed < state.maxRollsThisRound
  });
  updateControls();
}

function showRoundModal(isGameOver) {
  const sum = state.lastRoundSummary;
  if (!sum) return;

  if (sum.losers.length > 0) audio.playLoseLife();
  else audio.playPaschFanfare();

  rmBadge.textContent = isGameOver ? 'SPIEL BEENDET' : `RUNDE ${sum.round} ERGEBNIS`;
  if (isGameOver) {
    const champ = state.players.find((p) => p.id === state.winnerId);
    rmTitle.textContent = champ ? `${champ.name} gewinnt!` : 'Spiel beendet!';
    rmSub.textContent = sum.losers.length ? `Letzter Verlust: ${sum.losers.join(', ')}` : 'Spannendes Finale!';
  } else {
    rmTitle.textContent = sum.isFullTie
      ? 'Gleichstand – niemand verliert ein Leben!'
      : `${sum.losers.join(' & ')} verliert 1 Leben!`;
    rmSub.textContent = `Bester Wurf: ${sum.winners.join(', ')}`;
  }

  rmList.innerHTML = '';
  for (const r of sum.rolls) {
    const row = document.createElement('div');
    row.className = 'rm-row' + (r.lostLife ? ' loser' : '');
    row.innerHTML = `
      <span><span class="dot" style="background:${r.color}"></span>${escapeHtml(r.name)}</span>
      <strong>${escapeHtml(r.label)}</strong>
      <span class="p-hearts">${'♥'.repeat(r.lives)}${r.lostLife ? ' (-1)' : ''}</span>
    `;
    rmList.appendChild(row);
  }

  const canAdvance = gameMode !== 'online' || isHost;
  btnNextRound.classList.toggle('hidden', !canAdvance);
  btnNextRound.textContent = isGameOver ? 'Nochmal spielen' : 'Nächste Runde →';
  roundModal.classList.remove('hidden');
}

function returnToLobby() {
  clearTimeout(botTimer);
  roundModal.classList.add('hidden');
  gameScreen.classList.add('hidden');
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

  net = new PaschelnNetClient({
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
    onLobby: ({ players, startLives: sl }) => {
      lobbyPlayers = players;
      startLives = sl;
      renderLobby();
    },
    onStart: ({ players, lives }) => {
      beginMatch({ nextMode: 'online', players, lives });
    },
    onAction: (actorId, action) => handleRemoteAction(actorId, action),
    onBackLobby: () => returnToLobby()
  });

  myId = net.myId;
  if (isHost) {
    lobbyPlayers = net.players;
    renderLobby();
  }
}

// ---------- Events ----------
window.addEventListener('resize', () => table.resize());

window.addEventListener('keydown', (e) => {
  if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
  if (e.code === 'Space' && !e.repeat && state && state.phase === 'playing' && isMyTurnNow()) {
    e.preventDefault();
    table.startSpaceShake();
  }
});

window.addEventListener('keyup', (e) => {
  if (e.code === 'Space') {
    table.releaseSpaceShake();
  }
});

livesBtns.forEach((b) => {
  b.addEventListener('click', () => {
    if (!isHost) return;
    startLives = Number(b.dataset.lives) || 3;
    net?.setStartLives(startLives);
  });
});

btnSolo.addEventListener('click', () => {
  clearError();
  disconnectNet();
  isHost = true;
  myId = 'solo_me';
  const players = [
    { id: 'solo_me', name: getMyName(), color: PLAYER_COLORS[0], isBot: false },
    { id: 'bot_1', name: 'Wirt Sepp (KI)', color: PLAYER_COLORS[1], isBot: true },
    { id: 'bot_2', name: 'Anna (KI)', color: PLAYER_COLORS[2], isBot: true }
  ];
  beginMatch({ nextMode: 'solo', players, lives: startLives });
});

btnLocal.addEventListener('click', () => {
  clearError();
  disconnectNet();
  isHost = true;
  myId = 'local_0';
  const players = [
    { id: 'local_0', name: 'Spieler 1', color: PLAYER_COLORS[0], isBot: false },
    { id: 'local_1', name: 'Spieler 2', color: PLAYER_COLORS[1], isBot: false }
  ];
  beginMatch({ nextMode: 'local', players, lives: startLives });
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
  const payload = { players: lobbyPlayers, lives: startLives };
  net.broadcastStart(payload);
  beginMatch({ nextMode: 'online', ...payload });
});

btnLeaveRoom.addEventListener('click', () => {
  disconnectNet();
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
});

btnQuickRoll.addEventListener('click', () => {
  if (!isMyTurnNow() || isRollingAnim || !canRollNow(state)) return;
  table.triggerAutomatedRoll(null, state.locked);
});

btnStand.addEventListener('click', () => {
  if (!isMyTurnNow() || isRollingAnim || !state || state.rollsUsed === 0) return;
  performStand(true);
});

btnNextRound.addEventListener('click', () => {
  if (!state) return;
  if (state.phase === 'game_over') {
    if (gameMode === 'online' && isHost && net) {
      const payload = { players: lobbyPlayers, lives: startLives };
      net.broadcastStart(payload);
      beginMatch({ nextMode: 'online', ...payload });
    } else {
      beginMatch({ nextMode: gameMode, players: state.players, lives: startLives });
    }
    return;
  }
  if (startNextRound(state)) {
    if (gameMode === 'online' && isHost && net) {
      net.sendAction({ type: 'next_round' });
    }
    roundModal.classList.add('hidden');
    table.prepareNextRoll([false, false, false]);
    renderHud();
    maybeScheduleBot();
  }
});

btnMenu.addEventListener('click', () => {
  if (gameMode === 'online' && isHost && net) net.broadcastBackLobby();
  returnToLobby();
});

btnModalLobby.addEventListener('click', () => {
  if (gameMode === 'online' && isHost && net) net.broadcastBackLobby();
  returnToLobby();
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});
