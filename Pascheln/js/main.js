// Pascheln – Main Controller (5-Dice Yahtzee / Kniffel Rules, Interactive Dice Cup & Spielblock)

import {
  DICE_COUNT,
  MAX_ROLLS,
  TOTAL_ROUNDS,
  UPPER_BONUS_THRESHOLD,
  PLAYER_COLORS,
  CATEGORIES,
  createMatchState,
  getActivePlayerIndex,
  getActivePlayer,
  canRollNow,
  toggleDieLock,
  applyRollResult,
  chooseCategory,
  describeRoll,
  computeSheetTotals,
  evaluateAllCategories,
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
const hudActionHint = document.getElementById('hud-action-hint');
const btnQuickRoll = document.getElementById('btn-quick-roll');
const btnMute = document.getElementById('btn-mute');
const btnMenu = document.getElementById('btn-menu');

const blockSub = document.getElementById('block-sub');
const scorecardHead = document.getElementById('scorecard-head');
const scorecardBody = document.getElementById('scorecard-body');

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
let lobbyPlayers = [];
let state = null;
let botTimer = null;
let isRollingAnim = false;

inputName.value = localStorage.getItem('gt_pa_name') || '';

function emptyLocks() {
  return Array(DICE_COUNT).fill(false);
}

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
    if (ev && ev.isYahtzee) audio.playPaschFanfare();
    renderAll();
    maybeScheduleBot();
  },
  onDieClick: (dieIdx) => {
    if (!isMyTurnNow() || isRollingAnim || !state || state.rollsUsed === 0 || state.rollsUsed >= MAX_ROLLS) return;
    if (toggleDieLock(state, dieIdx)) {
      audio.playLock(state.locked[dieIdx]);
      if (gameMode === 'online' && net) {
        net.sendAction({ type: 'lock', idx: dieIdx, val: state.locked[dieIdx] });
      }
      renderAll();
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

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = lobbyPlayers.length < 2;
  roomHint.textContent = isHost
    ? (lobbyPlayers.length < 2 ? 'Teile den Raumcode – ab 2 Spielern kannst du starten!' : `Bereit mit ${lobbyPlayers.length} Spielern!`)
    : 'Warte darauf, dass der Host startet…';
}

// ---------- Match Flow ----------
function beginMatch({ nextMode, players }) {
  clearTimeout(botTimer);
  gameMode = nextMode;
  state = createMatchState(players);
  isRollingAnim = false;

  lobbyOverlay.classList.add('hidden');
  roundModal.classList.add('hidden');
  gameScreen.classList.remove('hidden');
  table.resize();
  table.prepareNextRoll(emptyLocks());
  renderAll();
  maybeScheduleBot();
}

function performScoreCategory(categoryId, broadcast = true) {
  if (!state || state.phase !== 'playing' || state.rollsUsed === 0 || isRollingAnim) return;
  const res = chooseCategory(state, categoryId);
  if (!res) return;

  if (broadcast && gameMode === 'online' && net) {
    net.sendAction({ type: 'score', categoryId });
  }

  if (res.bonusAwarded || res.points >= 30) {
    audio.playPaschFanfare();
  } else {
    audio.playLock(res.points > 0);
  }

  if (res.phase === 'game_over') {
    renderAll();
    showGameOverModal();
  } else {
    table.prepareNextRoll(emptyLocks());
    renderAll();
    maybeScheduleBot();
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
    if (dec.action === 'score' && dec.categoryId) {
      performScoreCategory(dec.categoryId, false);
    } else {
      state.locked = dec.lock.slice();
      renderAll();
      table.triggerAutomatedRoll(null, state.locked);
    }
  }, 660);
}

function handleRemoteAction(_actorId, action) {
  if (!state || !action) return;
  if (action.type === 'lock') {
    state.locked[action.idx] = !!action.val;
    audio.playLock(state.locked[action.idx]);
    renderAll();
  } else if (action.type === 'roll') {
    state.locked = Array.isArray(action.locked) && action.locked.length === DICE_COUNT
      ? action.locked.slice()
      : emptyLocks();
    table.triggerAutomatedRoll(action.dice, state.locked);
  } else if (action.type === 'score' && action.categoryId) {
    performScoreCategory(action.categoryId, false);
  }
}

function updateControls() {
  if (!state) return;
  const myTurn = isMyTurnNow();
  const canRoll = myTurn && !isRollingAnim && canRollNow(state);
  btnQuickRoll.disabled = !canRoll;

  if (myTurn && state.rollsUsed >= MAX_ROLLS) {
    hudActionHint.textContent = 'Feld im Block anklicken!';
    hudActionHint.classList.add('highlight');
  } else if (myTurn && state.rollsUsed > 0) {
    hudActionHint.textContent = 'Würfel behalten oder eintragen';
    hudActionHint.classList.remove('highlight');
  } else if (myTurn) {
    hudActionHint.textContent = 'Becher schütteln / Leertaste';
    hudActionHint.classList.remove('highlight');
  } else {
    const active = getActivePlayer(state);
    hudActionHint.textContent = active ? `${active.name} würfelt…` : 'Warten…';
    hudActionHint.classList.remove('highlight');
  }
}

function renderScorecard() {
  if (!state) return;
  const activeIdx = getActivePlayerIndex(state);
  const myTurn = isMyTurnNow();
  const canPick = myTurn && !isRollingAnim && state.rollsUsed > 0 && state.phase === 'playing';

  const activePlayer = state.players[activeIdx];
  const previews = (canPick && activePlayer)
    ? evaluateAllCategories(state.dice, activePlayer.sheet)
    : {};

  blockSub.textContent = canPick
    ? 'Klicke ein freies Feld zum Eintragen'
    : (state.rollsUsed === 0 ? 'Erst würfeln, dann eintragen' : `${activePlayer?.name || ''} überlegt…`);

  // Header row (Category + 1 column per player)
  let headHtml = '<tr><th class="pa-col-cat">Kategorie</th>';
  state.players.forEach((p, idx) => {
    const isAct = state.phase === 'playing' && idx === activeIdx;
    headHtml += `<th class="${isAct ? 'active-col' : ''}" title="${escapeHtml(p.name)}">
      <span class="pa-p-head"><span class="dot" style="background:${p.color}"></span>${escapeHtml(p.name)}</span>
    </th>`;
  });
  headHtml += '</tr>';
  scorecardHead.innerHTML = headHtml;

  const totalsByPlayer = state.players.map((p) => computeSheetTotals(p.sheet, p.yahtzeeBonuses));
  const anyYahtzeeBonus = state.players.some((p) => p.yahtzeeBonuses > 0);

  const renderCategoryRow = (cat) => {
    let html = `<tr><td class="pa-col-cat"><span class="pa-cat-label">${escapeHtml(cat.label)}</span><span class="pa-cat-hint">${escapeHtml(cat.hint)}</span></td>`;
    state.players.forEach((p, idx) => {
      const isAct = state.phase === 'playing' && idx === activeIdx;
      const val = p.sheet[cat.id];
      const cls = isAct ? 'pa-cell-active-col' : '';

      if (val !== null && val !== undefined) {
        const isJust = p.lastScored && p.lastScored.categoryId === cat.id;
        html += `<td class="${cls} pa-cell-filled${val === 0 ? ' zero' : ''}${isJust ? ' just-scored' : ''}">${val}</td>`;
      } else if (isAct && canPick) {
        const pts = previews[cat.id] ?? 0;
        html += `<td class="${cls}"><button class="pa-pick-btn${pts === 0 ? ' zero' : ''}" type="button" data-cat="${cat.id}" title="${pts === 0 ? 'Streichen (0 Punkte)' : `+${pts} Punkte eintragen`}">${pts === 0 ? '0' : `+${pts}`}</button></td>`;
      } else {
        html += `<td class="${cls} pa-cell-empty">&ndash;</td>`;
      }
    });
    html += '</tr>';
    return html;
  };

  let bodyHtml = '';

  // Upper 6 categories
  CATEGORIES.filter((c) => c.section === 'upper').forEach((cat) => {
    bodyHtml += renderCategoryRow(cat);
  });

  // Upper sum row
  bodyHtml += '<tr class="pa-row-summary"><td class="pa-col-cat">Summe Oben</td>';
  totalsByPlayer.forEach((t) => {
    bodyHtml += `<td>${t.upperSum} <span class="pa-bonus-prog">/ ${UPPER_BONUS_THRESHOLD}</span></td>`;
  });
  bodyHtml += '</tr>';

  // Upper Bonus (+35) row
  bodyHtml += '<tr class="pa-row-bonus"><td class="pa-col-cat">Bonus (+35 ab 63)</td>';
  totalsByPlayer.forEach((t) => {
    if (t.upperBonus > 0) {
      bodyHtml += `<td><span class="pa-bonus-hit">+${t.upperBonus}</span></td>`;
    } else {
      bodyHtml += `<td><span class="pa-bonus-prog">noch ${t.upperRemaining}</span></td>`;
    }
  });
  bodyHtml += '</tr>';

  // Lower 7 categories
  CATEGORIES.filter((c) => c.section === 'lower').forEach((cat) => {
    bodyHtml += renderCategoryRow(cat);
  });

  // Optional Extra-Pasch Bonus row (shown when someone earns a +100 Yahtzee bonus)
  if (anyYahtzeeBonus) {
    bodyHtml += '<tr class="pa-row-bonus"><td class="pa-col-cat">Extra-Pasch (+100)</td>';
    totalsByPlayer.forEach((t) => {
      bodyHtml += `<td>${t.yahtzeeBonus > 0 ? `<span class="pa-bonus-hit">+${t.yahtzeeBonus}</span>` : '&ndash;'}</td>`;
    });
    bodyHtml += '</tr>';
  }

  // Grand Total row
  bodyHtml += '<tr class="pa-row-total"><td class="pa-col-cat">Gesamt</td>';
  totalsByPlayer.forEach((t) => {
    bodyHtml += `<td>${t.grandTotal}</td>`;
  });
  bodyHtml += '</tr>';

  scorecardBody.innerHTML = bodyHtml;
}

function renderAll() {
  if (!state) return;
  const active = getActivePlayer(state);
  const myTurn = isMyTurnNow();

  hudRound.textContent = `Runde ${Math.min(state.round, TOTAL_ROUNDS)} / ${TOTAL_ROUNDS}`;
  hudTurn.textContent = active ? `${active.name}${active.id === myId && gameMode !== 'local' ? ' (Du)' : ''} ist dran` : '-';
  hudRolls.textContent = `Wurf ${state.rollsUsed} / ${MAX_ROLLS}`;

  if (state.rollsUsed > 0) {
    hudHand.textContent = describeRoll(state.dice);
  } else {
    hudHand.textContent = 'Schüttle den Becher!';
  }

  renderScorecard();

  table.syncFromEngine(state.dice, state.locked, {
    showCup: state.rollsUsed === 0,
    canInteract: myTurn && !isRollingAnim && canRollNow(state),
    canLock: myTurn && !isRollingAnim && state.rollsUsed > 0 && state.rollsUsed < MAX_ROLLS
  });
  updateControls();
}

function showGameOverModal() {
  const standings = state.standings || [];
  audio.playPaschFanfare();

  rmBadge.textContent = 'SPIEL BEENDET · 13 RUNDEN';
  const champ = standings[0];
  rmTitle.textContent = champ ? `${champ.name} gewinnt!` : 'Spiel beendet!';
  rmSub.textContent = champ ? `Sieger mit ${champ.grandTotal} Punkten` : 'Alle Felder ausgefüllt!';

  rmList.innerHTML = '';
  standings.forEach((r, idx) => {
    const row = document.createElement('div');
    row.className = 'rm-row' + (idx === 0 ? ' winner' : '');
    const bonusTxt = r.upperBonus > 0 ? ` · Bonus +${r.upperBonus}` : '';
    const yBonusTxt = r.yahtzeeBonus > 0 ? ` · Extra-Pasch +${r.yahtzeeBonus}` : '';
    row.innerHTML = `
      <span class="rm-rank">#${idx + 1}</span>
      <div>
        <strong><span class="dot" style="background:${r.color}"></span>${escapeHtml(r.name)}</strong>
        <span class="rm-detail">Oben ${r.upperSum}${bonusTxt} · Unten ${r.lowerSum}${yBonusTxt}</span>
      </div>
      <span class="rm-pts">${r.grandTotal} Pkt.</span>
    `;
    rmList.appendChild(row);
  });

  const canRestart = gameMode !== 'online' || isHost;
  btnNextRound.classList.toggle('hidden', !canRestart);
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
    onLobby: ({ players }) => {
      lobbyPlayers = players;
      renderLobby();
    },
    onStart: ({ players }) => {
      beginMatch({ nextMode: 'online', players });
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

// Delegated click handler on Spielblock buttons
scorecardBody.addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-cat]');
  if (!btn) return;
  if (!isMyTurnNow() || isRollingAnim || !state || state.rollsUsed === 0) return;
  performScoreCategory(btn.dataset.cat, true);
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
  beginMatch({ nextMode: 'solo', players });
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
  beginMatch({ nextMode: 'local', players });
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
  const payload = { players: lobbyPlayers };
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

btnNextRound.addEventListener('click', () => {
  if (!state) return;
  if (gameMode === 'online' && isHost && net) {
    const payload = { players: lobbyPlayers };
    net.broadcastStart(payload);
    beginMatch({ nextMode: 'online', ...payload });
  } else {
    beginMatch({ nextMode: gameMode, players: state.players });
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
