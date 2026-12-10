import {
  MAX_PLAYERS,
  MODES,
  SHIPS,
  TEAM_THEMES,
  ABILITY_DEFS,
  DEFAULT_ABILITY_CONFIG,
  TURN_TIMEOUT_SEC,
  normalizeAbilityConfig,
  coordLabel,
  getTeamForSeat,
  areTeamsBalanced,
  getDisplayTheme,
  areAllies,
  getTargetBoardIndex,
  getTorpedoCells,
  getAirstrikeCells,
  getClusterCells,
  getSonarCells,
  createMatch,
  applyAction,
  applyAutoTurnShot,
  toPublicView,
  packPublicView,
  unpackPublicView
} from './engine.js';
import { resolveGuestHello, resolveGuestLeave } from './rejoin.js';
import { EndgameFX } from './endgame-fx.js';
import { NavalAudio } from './audio.js';
import { routeChatMessage, getWhisperAutofill } from './chat.js';

// ---------- DOM ----------
const topbarModeLabel = document.getElementById('topbar-mode-label');
const lobbyView = document.getElementById('lobby-view');
const gameView = document.getElementById('game-view');
const connectStep = document.getElementById('connect-step');
const roomStep = document.getElementById('room-step');

const rejoinBanner = document.getElementById('rejoin-banner');
const rejoinTitle = document.getElementById('rejoin-title');
const btnRejoin = document.getElementById('btn-rejoin');
const btnRejoinDismiss = document.getElementById('btn-rejoin-dismiss');

const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreate = document.getElementById('btn-create');
const btnJoin = document.getElementById('btn-join');
const lobbyError = document.getElementById('lobby-error');

const roomCodeEl = document.getElementById('room-code');
const btnCopyCode = document.getElementById('btn-copy-code');
const connStatus = document.getElementById('conn-status');
const modeButtons = Array.from(document.querySelectorAll('#mode-group .seg-btn'));
const lobbyPresetsEl = document.getElementById('lobby-presets');
const lobbyAbilityConfigEl = document.getElementById('lobby-ability-config');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnStart = document.getElementById('btn-start');
const roomHint = document.getElementById('room-hint');

const btnMute = document.getElementById('btn-mute');
const btnLeave = document.getElementById('btn-leave');

const turnBanner = document.getElementById('turn-banner');
const turnText = document.getElementById('turn-text');
const turnTimerEl = document.getElementById('turn-timer');
const toolsPanel = document.getElementById('tools-panel');
const toolGridEl = document.getElementById('tool-grid');
const btnRotateTool = document.getElementById('btn-rotate-tool');
const toolHintEl = document.getElementById('tool-hint');
const playersCards = document.getElementById('players-cards');
const battleLog = document.getElementById('battle-log');
const gameoverBar = document.getElementById('gameover-bar');
const winnerTitle = document.getElementById('winner-title');
const rematchConfigWrap = document.getElementById('rematch-config-wrap');
const rematchPresetsEl = document.getElementById('rematch-presets');
const rematchAbilityConfigEl = document.getElementById('rematch-ability-config');
const btnRematch = document.getElementById('btn-rematch');
const btnBackLobby = document.getElementById('btn-back-lobby');

const sinkToast = document.getElementById('sink-toast');
const endgameFxEl = document.getElementById('endgame-fx');
const endgameCanvas = document.getElementById('endgame-canvas');
const endgameCard = document.getElementById('endgame-card');
const btnEndgameClose = document.getElementById('btn-endgame-close');
const oceanBoardsEl = document.getElementById('ocean-boards');
const chatMessagesEl = document.getElementById('chat-messages');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatPrefixTeam = document.getElementById('chat-prefix-team');
const chatPrefixMsg = document.getElementById('chat-prefix-msg');

// ---------- Per-Tab Persistent Identity & Session (for Rejoin without multi-tab collisions!) ----------
function getOrCreatePlayerToken() {
  try {
    let tok = sessionStorage.getItem('flottenkampf_token');
    if (!tok) {
      tok = 'fk_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
      sessionStorage.setItem('flottenkampf_token', tok);
    }
    return tok;
  } catch {
    return 'fk_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);
  }
}

const playerToken = getOrCreatePlayerToken();

function saveActiveSession(code, name, hostFlag) {
  try {
    sessionStorage.setItem('flottenkampf_session', JSON.stringify({ code, name, isHost: !!hostFlag }));
  } catch {}
}

function loadActiveSession() {
  try {
    const raw = sessionStorage.getItem('flottenkampf_session');
    if (!raw) return null;
    const obj = JSON.parse(raw);
    if (obj && typeof obj.code === 'string' && obj.code.length === 5) return obj;
  } catch {}
  return null;
}

function clearActiveSession() {
  try { sessionStorage.removeItem('flottenkampf_session'); } catch {}
}

// ---------- State ----------
const audio = new NavalAudio();
const endgameFx = new EndgameFX(endgameFxEl, endgameCanvas, endgameCard);
let room = null;
let isHost = false;
let roomCode = '';
let mySeat = 0;

let lobbyMode = MODES.FFA;
let lobbyAbilities = { ...DEFAULT_ABILITY_CONFIG };
let roster = []; // [{ peerId, token, name, seat, connected }]

let hostState = null;
let publicView = null;

// Turn timer state
let turnDeadlineAt = 0;
let lastTrackedTurnSeq = -1;
let hostTurnTickInterval = null;
let uiTimerInterval = null;
let guestJoinInterval = null;

let selectedTool = 'fire'; // 'fire' | 'sonar' | 'torpedo' | 'cluster' | 'airstrike'
let toolVertical = false;
let hoveredCell = -1;
let lastAnimatedSunkId = null;
let lastShownHitId = null;
let endgameFxPlayed = false;
let toastTimer = null;

// Rendered board DOM cache: boardIdx -> { frame, headerTitle, headerSub, cellEls }
let builtBoardSignature = '';
const boardViews = new Map();

inputName.value = localStorage.getItem('flottenkampf_name') || '';

function refreshRejoinBanner() {
  const sess = loadActiveSession();
  if (sess && !sess.isHost && !room) {
    rejoinTitle.textContent = `Raum ${sess.code} (${sess.name})`;
    inputCode.value = sess.code;
    if (!inputName.value.trim()) inputName.value = sess.name;
    rejoinBanner.classList.remove('hidden');
  } else {
    rejoinBanner.classList.add('hidden');
  }
}
refreshRejoinBanner();

function generateCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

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

// ---------- Leader Ability Customizer Renderer ----------
function applyAbilityPreset(preset) {
  if (!isHost) return;
  const next = {};
  for (const def of ABILITY_DEFS) {
    if (preset === 'classic') next[def.id] = 0;
    else if (preset === 'chaos') next[def.id] = 2;
    else next[def.id] = def.defaultCount;
  }
  lobbyAbilities = normalizeAbilityConfig(next, true);
  renderAbilityConfigGrid(lobbyAbilityConfigEl, isHost);
  renderAbilityConfigGrid(rematchAbilityConfigEl, isHost);
  hostBroadcastLobby();
}

function renderAbilityConfigGrid(containerEl, editable) {
  if (!containerEl) return;
  containerEl.innerHTML = '';
  for (const def of ABILITY_DEFS) {
    const val = lobbyAbilities[def.id] ?? 0;
    const row = document.createElement('div');
    row.className = 'ability-cfg-row';
    row.title = def.desc;

    const nameEl = document.createElement('span');
    nameEl.className = 'ability-cfg-name';
    nameEl.textContent = `${def.icon} ${def.name}`;

    const stepper = document.createElement('div');
    stepper.className = 'ability-stepper';

    const btnMinus = document.createElement('button');
    btnMinus.type = 'button';
    btnMinus.className = 'step-btn';
    btnMinus.textContent = '−';
    btnMinus.disabled = !editable || val <= 0;
    btnMinus.addEventListener('click', () => {
      if (!isHost) return;
      lobbyAbilities[def.id] = Math.max(0, (lobbyAbilities[def.id] || 0) - 1);
      renderAbilityConfigGrid(lobbyAbilityConfigEl, isHost);
      renderAbilityConfigGrid(rematchAbilityConfigEl, isHost);
      if (!hostState) hostBroadcastLobby();
    });

    const valEl = document.createElement('span');
    valEl.className = 'step-val' + (val === 0 ? ' zero' : '');
    valEl.textContent = String(val);

    const btnPlus = document.createElement('button');
    btnPlus.type = 'button';
    btnPlus.className = 'step-btn';
    btnPlus.textContent = '+';
    btnPlus.disabled = !editable || val >= def.maxCount;
    btnPlus.addEventListener('click', () => {
      if (!isHost) return;
      lobbyAbilities[def.id] = Math.min(def.maxCount, (lobbyAbilities[def.id] || 0) + 1);
      renderAbilityConfigGrid(lobbyAbilityConfigEl, isHost);
      renderAbilityConfigGrid(rematchAbilityConfigEl, isHost);
      if (!hostState) hostBroadcastLobby();
    });

    stepper.append(btnMinus, valEl, btnPlus);
    row.append(nameEl, stepper);
    containerEl.appendChild(row);
  }
}

// ---------- Turn Timer (30s Auto-Shot) ----------
function resetTurnDeadline(remainingMs = TURN_TIMEOUT_SEC * 1000) {
  turnDeadlineAt = Date.now() + Math.max(0, remainingMs);
  updateTurnTimerDisplay();
}

function stopTurnTimers() {
  clearInterval(hostTurnTickInterval);
  hostTurnTickInterval = null;
  clearInterval(uiTimerInterval);
  uiTimerInterval = null;
}

function startTurnTimers() {
  stopTurnTimers();
  uiTimerInterval = setInterval(updateTurnTimerDisplay, 250);
  if (isHost) {
    hostTurnTickInterval = setInterval(() => {
      if (!isHost || !hostState || hostState.phase !== 'play') return;
      if (turnDeadlineAt > 0 && Date.now() >= turnDeadlineAt) {
        const res = applyAutoTurnShot(hostState);
        if (res.ok) {
          hostBroadcastState(deriveSfxFromEvents(res.events, hostState.phase));
        }
      }
    }, 250);
  }
}

function updateTurnTimerDisplay() {
  if (!publicView || publicView.phase !== 'play' || turnDeadlineAt <= 0) {
    turnTimerEl.classList.add('hidden');
    return;
  }
  const remSec = Math.max(0, Math.ceil((turnDeadlineAt - Date.now()) / 1000));
  turnTimerEl.classList.remove('hidden');
  turnTimerEl.textContent = `⏱️ ${remSec}s`;
  turnTimerEl.classList.toggle('warn', remSec <= 10 && remSec > 5);
  turnTimerEl.classList.toggle('urgent', remSec <= 5);
}

// ---------- Dynamic Board DOM Builder (1x 16x16 for FFA OR 2x 12x12 for 2v2) ----------
function ensureBoardsDOM(view) {
  const isTeams = view.mode === MODES.TEAMS;
  const sig = `${view.mode}_${view.boardSize}_${mySeat}`;
  if (builtBoardSignature === sig) return;

  builtBoardSignature = sig;
  boardViews.clear();
  oceanBoardsEl.innerHTML = '';
  oceanBoardsEl.classList.toggle('dual-boards', isTeams);

  const myTeam = getTeamForSeat(mySeat, view.mode, view);
  const targetBoardIdx = getTargetBoardIndex(view, mySeat);

  const order = isTeams ? [myTeam, targetBoardIdx] : [0];

  for (const bIdx of order) {
    const isTarget = bIdx === targetBoardIdx;
    const size = view.boards[bIdx].size;
    const cellCount = size * size;

    const frame = document.createElement('div');
    frame.className = 'ocean-frame' + (isTarget ? ' target-board' : '');
    frame.style.setProperty('--grid-n', String(size));

    if (isTeams) {
      const theme = TEAM_THEMES[bIdx];
      frame.style.setProperty('--board-accent', theme.color);
    }

    const header = document.createElement('div');
    header.className = 'board-header';
    const titleSpan = document.createElement('span');
    const subSpan = document.createElement('small');
    header.append(titleSpan, subSpan);
    frame.appendChild(header);

    const colHeaders = document.createElement('div');
    colHeaders.className = 'col-headers';
    colHeaders.innerHTML = '<span></span>';
    for (let c = 0; c < size; c++) {
      const sp = document.createElement('span');
      sp.textContent = String.fromCharCode(65 + c);
      colHeaders.appendChild(sp);
    }
    frame.appendChild(colHeaders);

    const body = document.createElement('div');
    body.className = 'ocean-body';

    const rowHeaders = document.createElement('div');
    rowHeaders.className = 'row-headers';
    for (let r = 0; r < size; r++) {
      const sp = document.createElement('span');
      sp.textContent = String(r + 1);
      rowHeaders.appendChild(sp);
    }

    const grid = document.createElement('div');
    grid.className = 'ocean-grid';

    const cellEls = [];
    for (let i = 0; i < cellCount; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cell' + (isTarget ? '' : ' readonly');
      if (isTarget) {
        btn.addEventListener('mouseenter', () => {
          hoveredCell = i;
          updateHoverPreview();
        });
        btn.addEventListener('mouseleave', () => {
          if (hoveredCell === i) hoveredCell = -1;
          updateHoverPreview();
        });
        btn.addEventListener('click', () => handleCellClick(i));
      }
      grid.appendChild(btn);
      cellEls.push(btn);
    }

    body.append(rowHeaders, grid);
    frame.appendChild(body);
    oceanBoardsEl.appendChild(frame);

    boardViews.set(bIdx, {
      boardIdx: bIdx,
      isTarget,
      size,
      frame,
      headerTitle: titleSpan,
      headerSub: subSpan,
      cellEls
    });
  }
}

// ---------- Lobby UI ----------
function ensureRosterTeams() {
  for (let i = 0; i < roster.length; i++) {
    if (roster[i].team !== 0 && roster[i].team !== 1) {
      const b0 = roster.filter((r, k) => k < i && r.team === 0).length;
      const b1 = roster.filter((r, k) => k < i && r.team === 1).length;
      roster[i].team = b0 <= b1 ? 0 : 1;
    }
  }
}

function setPlayerTeam(seatIdx, teamIdx) {
  if (!isHost || !roster[seatIdx]) return;
  roster[seatIdx].team = teamIdx === 1 ? 1 : 0;
  hostBroadcastLobby();
}

function renderLobby() {
  ensureRosterTeams();
  roomCodeEl.textContent = roomCode;
  rosterCount.textContent = String(roster.length);

  for (const b of modeButtons) {
    b.classList.toggle('active', b.dataset.mode === lobbyMode);
    b.disabled = !isHost;
  }
  lobbyPresetsEl.classList.toggle('hidden', !isHost);
  renderAbilityConfigGrid(lobbyAbilityConfigEl, isHost);

  const isTeams = lobbyMode === MODES.TEAMS;

  rosterList.innerHTML = '';
  roster.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = 'roster-row';
  const curTeam = getTeamForSeat(idx, MODES.TEAMS, roster);
    const theme = getDisplayTheme(idx, lobbyMode, roster);
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = theme.color;
    left.append(dot, document.createTextNode(p.name + (idx === mySeat ? ' (Du)' : '') + (idx === 0 ? ' · Leader' : '')));
    if (p.connected === false) {
      const off = document.createElement('span');
      off.className = 'disconnected-tag';
      off.textContent = 'Offline';
      left.appendChild(off);
    }

    const right = document.createElement('span');
  if (isTeams) {
    right.className = 'team-picker';
    const canEditRow = isHost || idx === mySeat;
    for (const tIdx of [0, 1]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `team-pick-btn team-${tIdx}` + (curTeam === tIdx ? ' active' : '');
      btn.textContent = tIdx === 0 ? 'Blau' : 'Orange';
      btn.disabled = !canEditRow;
      btn.addEventListener('click', () => {
        if (isHost) {
          roster[idx].team = tIdx;
          hostBroadcastLobby();
        } else if (idx === mySeat && room) {
          room.send({ type: 'set_team', team: tIdx });
        }
      });
      right.appendChild(btn);
    }
    } else {
      right.className = 'muted';
      right.textContent = theme.name;
    }

    row.append(left, right);
    rosterList.appendChild(row);
  });

  const t0Count = roster.filter((r, i) => getTeamForSeat(i, MODES.TEAMS, roster) === 0).length;
  const t1Count = roster.length - t0Count;
  const balanced = areTeamsBalanced(roster);

  btnStart.classList.toggle('hidden', !isHost);
  const canStart = isTeams ? (roster.length === 4 && balanced) : roster.length >= 2;
  btnStart.disabled = !canStart;

  if (isHost) {
    roomHint.textContent = isTeams
      ? (roster.length !== 4
        ? `Für 2v2 Teams werden 4 Spieler benötigt (aktuell ${roster.length}/4). Klicke Blau/Orange zum Team-Wechsel!`
        : (!balanced
          ? `Teams müssen 2 gegen 2 sein (aktuell Blau: ${t0Count}, Orange: ${t1Count})!`
          : '2v2 Teams bereit (Blau 2 vs. Orange 2)! Klicke auf „Schlacht starten“.'))
      : (roster.length < 2
        ? 'Teile den Raumcode – ab 2 Spielern kannst du die Schlacht starten!'
        : 'Alle bereit! Passe oben deine Fähigkeiten an und starte die Schlacht.');
  } else {
    roomHint.textContent = isTeams
      ? `Wähle dein Team (Blau: ${t0Count}/2 · Orange: ${t1Count}/2) – warte auf den Leader...`
      : 'Warte darauf, dass der Leader die Schlacht startet...';
  }
}

// ---------- Host Networking ----------
function hostBroadcastLobby() {
  if (!isHost || !room) return;
  ensureRosterTeams();
  const cleanRoster = roster.map((r, i) => ({
    name: r.name,
    seat: i,
    team: (r.team === 0 || r.team === 1) ? r.team : (i % 2),
    connected: r.connected !== false
  }));
  for (const r of roster) {
    if (r.peerId && r.connected !== false) {
      room.send({
        type: 'lobby',
        seat: r.seat,
        mode: lobbyMode,
        abilities: { ...lobbyAbilities },
        roster: cleanRoster
      }, r.peerId);
    }
  }
  renderLobby();
}

function hostBroadcastState(sfxEvent = null, rejoinSeat = -1) {
  if (!isHost || !hostState || !room) return;

  if (hostState.phase === 'play' && hostState.turnSeq !== lastTrackedTurnSeq) {
    lastTrackedTurnSeq = hostState.turnSeq;
    resetTurnDeadline(TURN_TIMEOUT_SEC * 1000);
  }
  const turnRemainingMs = hostState.phase === 'play'
    ? Math.max(0, turnDeadlineAt - Date.now())
    : 0;
  const connMap = roster.map((r) => r.connected !== false);

  publicView = toPublicView(hostState, 0);
  publicView.connectedSeats = connMap;
  for (const r of roster) {
    if (r.peerId && r.connected !== false) {
      const view = toPublicView(hostState, r.seat);
      view.connectedSeats = connMap;
      room.send({
        type: 'state',
        seat: r.seat,
        view: packPublicView(view),
        turnRemainingMs,
        isRejoin: r.seat === rejoinSeat,
        sfx: r.seat === rejoinSeat ? null : sfxEvent
      }, r.peerId);
    }
  }
  if (sfxEvent) playSfxEvent(sfxEvent);
  renderGame();
}

function isLocalPlayerWinner(view) {
  if (!view || !view.winner) return false;
  if (view.winner.type === 'team') {
    return view.winner.team === getTeamForSeat(mySeat, MODES.TEAMS, view);
  }
  return view.winner.seat === mySeat;
}

function playSfxEvent(ev) {
  if (!ev) return;
  if (ev === 'victory') {
    if (publicView && !isLocalPlayerWinner(publicView)) audio.playDefeat();
    else audio.playVictory();
  }
  else if (ev === 'sunk') audio.playSunk();
  else if (ev === 'hit') audio.playHit();
  else if (ev === 'sonar') audio.playSonar();
  else if (ev === 'miss') audio.playMiss();
}

function deriveSfxFromEvents(events, phase) {
  if (phase === 'over') return 'victory';
  if (!events || events.length === 0) return null;
  if (events.some((e) => e.type === 'sunk')) return 'sunk';
  if (events.some((e) => e.type === 'hit')) return 'hit';
  if (events.some((e) => e.type === 'sonar')) return 'sonar';
  return 'miss';
}

function connectRoom(hostFlag, code) {
  clearError();
  const name = (inputName.value || '').trim() || 'Kapitän';
  localStorage.setItem('flottenkampf_name', name);

  if (room) { room.close(); room = null; }
  clearInterval(guestJoinInterval);
  guestJoinInterval = null;
  stopTurnTimers();

  isHost = hostFlag;
  roomCode = code;
  mySeat = 0;
  hostState = null;
  publicView = null;
  lastAnimatedSunkId = null;
  lastShownHitId = null;
  endgameFxPlayed = false;
  endgameFx.stop();
  lastTrackedTurnSeq = -1;
  turnDeadlineAt = 0;
  builtBoardSignature = '';
  chatMessagesEl.innerHTML = '';
  roster = isHost ? [{ peerId: null, token: playerToken, name, seat: 0, team: 0, connected: true }] : [];

  saveActiveSession(roomCode, name, isHost);
  rejoinBanner.classList.add('hidden');
  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  btnLeave.classList.remove('hidden');
  connStatus.textContent = 'Verbinde...';
  renderLobby();

  let wasLost = false;
  const sendHello = () => room?.send({ type: 'hello', name, token: playerToken });

  room = window.GTRoom.create({
    game: 'flottenkampf',
    code: roomCode,
    isHost,
    onStatus: (st) => {
      if (st === 'ready') {
        connStatus.textContent = isHost ? 'Bereit (Leader)' : 'Suche Leader...';
        if (!isHost) {
          sendHello();
          clearInterval(guestJoinInterval);
          guestJoinInterval = setInterval(() => {
            if (!room || room.isLinked()) { clearInterval(guestJoinInterval); guestJoinInterval = null; return; }
            sendHello();
          }, 1800);
        }
      } else if (st === 'linked') {
        clearInterval(guestJoinInterval);
        guestJoinInterval = null;
        connStatus.textContent = 'Verbunden';
        if (!isHost && wasLost) {
          wasLost = false;
          sendHello();
        }
      } else if (st === 'lost') {
        wasLost = true;
        connStatus.textContent = 'Verbindung getrennt – Rejoin läuft...';
        if (!isHost) {
          clearInterval(guestJoinInterval);
          guestJoinInterval = setInterval(() => {
            if (!room) { clearInterval(guestJoinInterval); guestJoinInterval = null; return; }
            sendHello();
          }, 2200);
        }
      } else if (st === 'failed') {
        clearInterval(guestJoinInterval);
        guestJoinInterval = null;
        leaveRoom(false);
        showError('Kein Host im Raum gefunden oder Verbindung fehlgeschlagen. Du kannst jederzeit neu beitreten.');
      }
    },
    onMessage: (msg) => {
      if (isHost) handleHostMessage(msg);
      else handleGuestMessage(msg);
    }
  });
}

function broadcastSystemChat(text) {
  if (!isHost) return;
  appendSystemChat(text);
  for (const r of roster) {
    if (r.peerId && r.connected !== false) {
      room?.send({ type: 'chat_err', error: text }, r.peerId);
    }
  }
}

function handleHostMessage(msg) {
  if (msg.type === 'hello') {
    const res = resolveGuestHello(roster, {
      peerId: msg.from,
      token: msg.token,
      name: msg.name
    }, !!hostState);

    if (res.action === 'reject') {
      room.send({ type: 'reject', reason: res.reason }, msg.from);
      return;
    }

    if (res.action === 'rejoin') {
      if (hostState) {
        broadcastSystemChat(`🔄 ${res.entry.name} ist der Schlacht wieder beigetreten!`);
        hostBroadcastState(null, res.entry.seat);
      } else {
        hostBroadcastLobby();
      }
      return;
    }

    // New join in lobby
    hostBroadcastLobby();
    return;
  }

  if (msg.type === 'set_team' && !hostState) {
    const sender = roster.find((r) => r.peerId === msg.from);
    if (!sender) return;
    sender.team = msg.team === 1 ? 1 : 0;
    hostBroadcastLobby();
    return;
  }

  if (msg.type === 'action' && hostState) {
    const sender = roster.find((r) => r.peerId === msg.from);
    if (!sender) return;
    const res = applyAction(hostState, sender.seat, msg.action);
    if (res.ok) {
      hostBroadcastState(deriveSfxFromEvents(res.events, hostState.phase));
    } else if (res.error) {
      room.send({ type: 'chat_err', error: res.error }, msg.from);
    }
    return;
  }

  if (msg.type === 'chat') {
    const sender = roster.find((r) => r.peerId === msg.from);
    if (!sender) return;
    hostHandleChat(sender.seat, msg.raw);
    return;
  }

  if (msg.type === 'leave') {
    const res = resolveGuestLeave(roster, msg.from, !!hostState);
    if (!res.changed) return;
    if (res.keptSeat) {
      broadcastSystemChat(`⚠️ ${res.entry.name} hat die Verbindung verloren (Platz bleibt zum Rejoin frei).`);
      hostBroadcastState();
    } else {
      hostBroadcastLobby();
    }
  }
}

function handleGuestMessage(msg) {
  if (msg.type === 'reject') {
    leaveRoom(true);
    showError(msg.reason || 'Beitritt abgelehnt.');
    return;
  }

  if (msg.type === 'lobby') {
    mySeat = msg.seat;
    lobbyMode = msg.mode;
    lobbyAbilities = normalizeAbilityConfig(msg.abilities, true);
    roster = msg.roster || [];
    stopTurnTimers();
    endgameFx.stop();
    endgameFxPlayed = false;
    document.body.classList.remove('in-game');
    gameView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    renderLobby();
    return;
  }

  if (msg.type === 'chat_msg' && msg.entry) {
    appendChatEntry(msg.entry);
    return;
  }

  if (msg.type === 'chat_err' && msg.error) {
    appendSystemChat(msg.error);
    return;
  }

  if (msg.type === 'state' && msg.view) {
    if (typeof msg.seat === 'number') mySeat = msg.seat;
    publicView = unpackPublicView(msg.view);
    if (msg.isRejoin) {
      lastShownHitId = publicView.lastHit?.id || null;
      lastAnimatedSunkId = publicView.lastSunk?.id || null;
      if (publicView.phase === 'over') endgameFxPlayed = true;
    } else if (publicView.phase === 'play') {
      endgameFxPlayed = false;
      endgameFx.stop();
    }
    if (typeof msg.turnRemainingMs === 'number' && publicView.phase === 'play') {
      resetTurnDeadline(msg.turnRemainingMs);
      if (!uiTimerInterval) startTurnTimers();
    } else if (publicView.phase !== 'play') {
      stopTurnTimers();
      turnDeadlineAt = 0;
    }
    document.body.classList.add('in-game');
    lobbyView.classList.add('hidden');
    gameView.classList.remove('hidden');
    if (msg.sfx) playSfxEvent(msg.sfx);
    renderGame();
  }
}

function leaveRoom(clearSession = true) {
  clearInterval(guestJoinInterval);
  guestJoinInterval = null;
  stopTurnTimers();
  endgameFx.stop();
  endgameFxPlayed = false;
  if (room) {
    try { room.send({ type: 'leave' }); } catch {}
    room.close();
    room = null;
  }
  if (clearSession) clearActiveSession();
  hostState = null;
  publicView = null;
  roster = [];
  builtBoardSignature = '';
  turnDeadlineAt = 0;
  document.body.classList.remove('in-game');
  gameView.classList.add('hidden');
  lobbyView.classList.remove('hidden');
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
  btnLeave.classList.add('hidden');
  refreshRejoinBanner();
}

// ---------- Tools & Hover ----------
function isToolRotatable(tool) {
  return tool === 'torpedo' || tool === 'airstrike';
}

function selectTool(tool) {
  selectedTool = tool;
  for (const btn of toolGridEl.querySelectorAll('.tool-btn')) {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  }
  const rot = isToolRotatable(tool);
  btnRotateTool.classList.toggle('hidden', !rot);
  if (rot) {
    btnRotateTool.textContent = toolVertical
      ? 'Ausrichtung drehen (R): Vertikal ↕'
      : 'Ausrichtung drehen (R): Horizontal ↔';
  }
  const def = ABILITY_DEFS.find((a) => a.id === tool);
  toolHintEl.textContent = def ? def.desc : 'Einzelnes Feld beschießen (Treffer = Nochmal!).';
  updateHoverPreview();
}

function triggerInstantAbility(abilityId) {
  if (!publicView || publicView.phase !== 'play' || publicView.turn !== mySeat) return;
  const action = { type: abilityId };
  if (isHost && hostState) {
    const res = applyAction(hostState, mySeat, action);
    if (res.ok) {
      selectTool('fire');
      hostBroadcastState(deriveSfxFromEvents(res.events, hostState.phase));
    } else if (res.error) {
      appendSystemChat(res.error);
    }
  } else if (room) {
    room.send({ type: 'action', action });
    selectTool('fire');
  }
}

function updateHoverPreview() {
  for (const bv of boardViews.values()) {
    for (const el of bv.cellEls) {
      el.classList.remove('preview', 'preview-sonar', 'preview-torpedo', 'preview-cluster', 'preview-airstrike');
    }
  }
  if (!publicView || publicView.phase !== 'play' || publicView.turn !== mySeat || hoveredCell < 0) return;

  const targetIdx = getTargetBoardIndex(publicView, mySeat);
  const bv = boardViews.get(targetIdx);
  if (!bv) return;

  if (selectedTool === 'sonar') {
    for (const idx of getSonarCells(hoveredCell, bv.size)) bv.cellEls[idx]?.classList.add('preview-sonar');
  } else if (selectedTool === 'torpedo') {
    for (const idx of getTorpedoCells(hoveredCell, toolVertical, bv.size)) bv.cellEls[idx]?.classList.add('preview-torpedo');
  } else if (selectedTool === 'cluster') {
    for (const idx of getClusterCells(hoveredCell, bv.size)) bv.cellEls[idx]?.classList.add('preview-cluster');
  } else if (selectedTool === 'airstrike') {
    for (const idx of getAirstrikeCells(hoveredCell, toolVertical, bv.size)) bv.cellEls[idx]?.classList.add('preview-airstrike');
  } else {
    bv.cellEls[hoveredCell]?.classList.add('preview');
  }
}

function handleCellClick(cellIdx) {
  if (!publicView || publicView.phase !== 'play') return;
  if (publicView.turn !== mySeat) return;

  const action = isToolRotatable(selectedTool)
    ? { type: selectedTool, cell: cellIdx, vertical: toolVertical }
    : { type: selectedTool, cell: cellIdx };

  if (isHost && hostState) {
    const res = applyAction(hostState, mySeat, action);
    if (res.ok) {
      if (selectedTool !== 'fire') selectTool('fire');
      hostBroadcastState(deriveSfxFromEvents(res.events, hostState.phase));
    }
  } else if (room) {
    room.send({ type: 'action', action });
    if (selectedTool !== 'fire') selectTool('fire');
  }
}

// ---------- Bottom Battle Popup (Hits & Sinks pop up at BOTTOM!) ----------
function showBottomBattleToast(hitInfo, view) {
  const shooter = view.players[hitInfo.by]?.name || 'Kapitän';
  const targetName = view.mode === MODES.TEAMS
    ? TEAM_THEMES[getTeamForSeat(hitInfo.owner, MODES.TEAMS, view)].name
    : (view.players[hitInfo.owner]?.name || 'Gegner');
  const boardSize = view.boards[hitInfo.boardIdx]?.size || view.boardSize;
  const coord = coordLabel(hitInfo.cell, boardSize);
  const isSunk = hitInfo.type === 'sunk';

  sinkToast.textContent = isSunk
    ? `💥 ${shooter} versenkt ${targetName}s ${hitInfo.shipName}!`
    : `🔥 ${shooter} trifft ${targetName}s Schiff auf ${coord}!`;
  sinkToast.classList.toggle('hit-toast', !isSunk);

  // Replay pop-up animation cleanly from the bottom
  sinkToast.classList.add('hidden');
  void sinkToast.offsetWidth;
  sinkToast.classList.remove('hidden');

  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    sinkToast.classList.add('hidden');
  }, isSunk ? 2600 : 1900);
}

// ---------- Render Tools Panel ----------
function renderToolsPanel(view, me, isMyTurn) {
  toolsPanel.classList.toggle('hidden', view.phase === 'over');
  if (!me || view.phase === 'over') return;

  toolGridEl.innerHTML = '';

  const fireBtn = document.createElement('button');
  fireBtn.type = 'button';
  fireBtn.className = 'tool-btn' + (selectedTool === 'fire' ? ' active' : '');
  fireBtn.dataset.tool = 'fire';
  fireBtn.textContent = '🎯 Schuss';
  fireBtn.disabled = !isMyTurn;
  fireBtn.addEventListener('click', () => selectTool('fire'));
  toolGridEl.appendChild(fireBtn);

  const cfg = view.abilitiesConfig || {};
  const ab = me.abilities || {};
  for (const def of ABILITY_DEFS) {
    const maxForRound = cfg[def.id] ?? 0;
    const left = ab[def.id] ?? 0;
    if (maxForRound <= 0 && left <= 0) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tool-btn' + (selectedTool === def.id ? ' active' : '');
    btn.dataset.tool = def.id;
    btn.title = def.desc;
    btn.textContent = `${def.icon} ${def.name} (${left})`;
    btn.disabled = !isMyTurn || left <= 0;
    btn.addEventListener('click', () => {
      if (def.needsCell) selectTool(def.id);
      else triggerInstantAbility(def.id);
    });
    toolGridEl.appendChild(btn);
  }

  if (selectedTool !== 'fire' && ((ab[selectedTool] || 0) <= 0 || !isMyTurn)) {
    selectTool('fire');
  } else {
    const def = ABILITY_DEFS.find((a) => a.id === selectedTool);
    toolHintEl.textContent = def ? def.desc : 'Einzelnes Feld beschießen (Treffer = Nochmal!).';
  }
}

// ---------- Render Game ----------
function renderGame() {
  if (!publicView) return;
  const v = publicView;
  ensureBoardsDOM(v);

  const me = v.players[mySeat];
  const isMyTurn = v.phase === 'play' && v.turn === mySeat;
  const isTeams = v.mode === MODES.TEAMS;

  if (topbarModeLabel) {
    topbarModeLabel.textContent = isTeams ? '2v2 Team-Meere (12×12)' : 'Free-For-All (16×16)';
  }
  chatPrefixTeam.classList.toggle('hidden', !isTeams);
  chatInput.placeholder = isTeams
    ? 'Alle… (/team, /party, /msg Name)'
    : 'Alle… (/msg Name Nachricht)';

  // Turn banner + 30s Timer
  turnBanner.classList.toggle('my-turn', isMyTurn);
  if (v.phase === 'over') {
    turnText.textContent = v.winner ? `🏆 ${v.winner.label} gewinnt!` : 'Schlacht beendet!';
  } else if (isMyTurn) {
    const streakNote = v.streak > 0 ? ` (Serie: ${v.streak}!)` : '';
    turnText.textContent = `Du bist am Zug!${streakNote}`;
  } else {
    const cur = v.players[v.turn];
    turnText.textContent = `${cur ? cur.name : 'Gegner'} ist am Zug...`;
  }
  updateTurnTimerDisplay();

  // Tools
  renderToolsPanel(v, me, isMyTurn);

  // Players cards (in 2v2: strictly 2 team colors!)
  playersCards.innerHTML = '';
  v.players.forEach((p) => {
    const theme = getDisplayTheme(p.seat, v.mode, v);
    const card = document.createElement('div');
    card.className = 'p-card';
    if (v.phase === 'play' && v.turn === p.seat) card.classList.add('active-turn');
    if (!p.alive) card.classList.add('eliminated');

    const isOffline = Array.isArray(v.connectedSeats) && v.connectedSeats[p.seat] === false;
    const shipsLeft = SHIPS.length - p.sunkShips;
    const abTotal = Object.values(p.abilities || {}).reduce((acc, n) => acc + (n || 0), 0);

    card.innerHTML = `
      <div class="p-card-top">
        <span><span class="dot" style="background:${theme.color}"></span>${escapeHtml(p.name)}${p.seat === mySeat ? ' (Du)' : ''}${isOffline ? '<span class="disconnected-tag">Offline</span>' : ''}</span>
        <span>${p.alive ? `${shipsLeft}/${SHIPS.length} 🚢` : '☠️'}</span>
      </div>
      <div class="p-card-meta">
        <span>${theme.name} · Treffer: ${p.hitsScored}</span>
        <span>${v.tactical ? `⚡ ${abTotal} Fähigk.` : 'Klassisch'}</span>
      </div>
    `;
    playersCards.appendChild(card);
  });

  // Battle Log
  battleLog.innerHTML = '';
  for (const entry of v.log) {
    const div = document.createElement('div');
    div.className = `log-entry ${entry.tone || 'info'}`;
    div.textContent = entry.text;
    battleLog.appendChild(div);
  }

  // Game Over + Leader Next-Round Ability Customizer + Winner/Loser Fullscreen FX
  gameoverBar.classList.toggle('hidden', v.phase !== 'over');
  if (v.phase === 'over') {
    winnerTitle.textContent = v.winner ? `🏆 ${v.winner.label} gewinnt!` : 'Schlacht beendet!';
    btnRematch.classList.toggle('hidden', !isHost);
    rematchConfigWrap.classList.toggle('hidden', !isHost);
    if (isHost) renderAbilityConfigGrid(rematchAbilityConfigEl, true);

    if (!endgameFxPlayed && v.winner) {
      endgameFxPlayed = true;
      const won = isLocalPlayerWinner(v);
      const myHits = me ? me.hitsScored : 0;
      const myShipsLeft = me ? Math.max(0, SHIPS.length - me.sunkShips) : 0;
      endgameFx.play({
        isWinner: won,
        title: won ? 'SIEG!' : 'NIEDERLAGE!',
        subtitle: won
          ? (v.winner.type === 'team' ? `${v.winner.label} beherrscht die Meere!` : 'Deine Flotte hat die Schlacht gewonnen!')
          : `${v.winner.label} hat deine Flotte versenkt!`,
        statsText: `Deine Treffer: ${myHits} · Eigene Schiffe übrig: ${myShipsLeft}/${SHIPS.length}`
      });
    }
  }

  // Detect newly hit or sunk ship -> Bottom popup + sink burst animation!
  const triggerSunkAnim = !!(v.lastSunk && v.lastSunk.id !== lastAnimatedSunkId);
  if (triggerSunkAnim) {
    lastAnimatedSunkId = v.lastSunk.id;
  }
  if (v.lastHit && v.lastHit.id !== lastShownHitId) {
    lastShownHitId = v.lastHit.id;
    showBottomBattleToast(v.lastHit, v);
  }

  // Render each board
  for (const [bIdx, bv] of boardViews.entries()) {
    const board = v.boards[bIdx];
    const cellCount = board.size * board.size;

    if (isTeams) {
      const tTheme = TEAM_THEMES[bIdx];
      const remaining = board.ships.filter((s) => !s.sunk).length;
      bv.headerTitle.textContent = bv.isTarget
        ? `Gegner-Meer (${tTheme.name})`
        : `Euer Team-Meer (${tTheme.name})`;
      bv.headerSub.textContent = `${remaining}/${board.ships.length} Schiffe aktiv${bv.isTarget ? ' · Hier feuern!' : ''}`;
    } else {
      bv.headerTitle.textContent = 'Gemeinsamer 16×16 Ozean';
      bv.headerSub.textContent = 'Alle Flotten im Nebel des Krieges';
    }

    const visibleShipInfo = new Array(cellCount).fill(null);
    for (const ship of board.ships) {
      if (ship.cells && ship.cells.length > 0) {
        const cellSet = new Set(ship.cells);
        for (const c of ship.cells) {
          const r = Math.floor(c / board.size);
          const col = c % board.size;
          visibleShipInfo[c] = {
            owner: ship.owner,
            name: ship.name,
            len: ship.len,
            sunk: ship.sunk,
            connT: r > 0 && cellSet.has(c - board.size),
            connB: r < board.size - 1 && cellSet.has(c + board.size),
            connL: col > 0 && cellSet.has(c - 1),
            connR: col < board.size - 1 && cellSet.has(c + 1)
          };
        }
      }
    }

    const sonarByCenter = new Map();
    for (const ping of board.sonarPings || []) {
      sonarByCenter.set(ping.center, ping);
    }

    const radarSet = new Set((board.radarReveals || []).map((r) => r.cell));

    // Precompute connected-hull classes for every completely sunk ship!
    const sunkConn = new Map(); // cellIdx -> ['sunk-l', 'sunk-r', 'sunk-t', 'sunk-b', 'sunk-mid']
    for (const ship of board.ships) {
      if (!ship.sunk || !Array.isArray(ship.cells) || ship.cells.length === 0) continue;
      const sorted = ship.cells.slice().sort((a, b) => a - b);
      const cellSet = new Set(sorted);
      const midCell = sorted[Math.floor(sorted.length / 2)];
      for (const c of sorted) {
        const r = Math.floor(c / board.size);
        const col = c % board.size;
        const cls = [];
        if (col > 0 && cellSet.has(c - 1)) cls.push('sunk-l');
        if (col + 1 < board.size && cellSet.has(c + 1)) cls.push('sunk-r');
        if (r > 0 && cellSet.has(c - board.size)) cls.push('sunk-t');
        if (r + 1 < board.size && cellSet.has(c + board.size)) cls.push('sunk-b');
        if (c === midCell) cls.push('sunk-mid');
        sunkConn.set(c, cls);
      }
    }

    const justSunkSet = (triggerSunkAnim && v.lastSunk.boardIdx === bIdx)
      ? new Set(v.lastSunk.cells)
      : null;

    for (let i = 0; i < cellCount; i++) {
      const el = bv.cellEls[i];
      el.className = 'cell' + (bv.isTarget ? '' : ' readonly');
      el.style.removeProperty('--ship-color');
      el.style.removeProperty('--hit-color');
      el.title = '';
      el.innerHTML = '';

      const shot = board.shots[i];
      const shipInfo = visibleShipInfo[i];

      if (shipInfo) {
        const theme = getDisplayTheme(shipInfo.owner, v.mode, v);
        el.style.setProperty('--ship-color', theme.color);
        el.classList.add('ship-part');
        if (shipInfo.connT) el.classList.add('conn-t');
        if (shipInfo.connB) el.classList.add('conn-b');
        if (shipInfo.connL) el.classList.add('conn-l');
        if (shipInfo.connR) el.classList.add('conn-r');
        el.title = `${shipInfo.name} (${shipInfo.len})`;
        if (areAllies(mySeat, shipInfo.owner, v.mode, v)) {
          el.classList.add('ally-ship');
        } else if (!shot) {
          el.classList.add('revealed-ship');
        }
      }

      if (shot) {
        if (shot.type === 'miss') {
          el.classList.add('miss', 'disabled');
        } else if (shot.type === 'hit') {
          const theme = getDisplayTheme(shot.owner, v.mode, v);
          el.style.setProperty('--hit-color', theme.color);
          el.classList.add('hit', 'disabled');
          if (shot.sunk) {
            el.classList.add('sunk');
            const connClasses = sunkConn.get(i);
            if (connClasses && connClasses.length > 0) el.classList.add(...connClasses);
          }
        }
      } else if (radarSet.has(i)) {
        el.classList.add('radar-revealed');
        const icon = document.createElement('span');
        icon.className = 'radar-ping-icon';
        icon.textContent = '🛰️';
        icon.title = 'Satellit: Gegner-Schiff geortet!';
        el.appendChild(icon);
      }

      if (justSunkSet && justSunkSet.has(i)) {
        void el.offsetWidth;
        el.classList.add('just-sunk');
      }

      const ping = sonarByCenter.get(i);
      if (ping && !shot && !radarSet.has(i)) {
        const badge = document.createElement('span');
        badge.className = 'sonar-badge';
        badge.textContent = String(ping.count);
        badge.title = `Sonar 3×3: ${ping.count} unentdeckte Gegner-Felder`;
        el.appendChild(badge);
      }
    }
  }

  updateHoverPreview();
}

// ---------- Start / Rematch Helper ----------
function hostStartNewRound() {
  lastAnimatedSunkId = null;
  lastShownHitId = null;
  endgameFxPlayed = false;
  endgameFx.stop();
  lastTrackedTurnSeq = -1;
  builtBoardSignature = '';
  hostState = createMatch({
    players: roster,
    mode: lobbyMode,
    abilities: { ...lobbyAbilities }
  });
  document.body.classList.add('in-game');
  lobbyView.classList.add('hidden');
  gameView.classList.remove('hidden');
  selectTool('fire');
  startTurnTimers();
  hostBroadcastState();
}

// ---------- Event Listeners ----------
btnCreate.addEventListener('click', () => connectRoom(true, generateCode()));

btnJoin.addEventListener('click', () => {
  const code = inputCode.value.trim().toUpperCase();
  if (code.length !== 5) {
    showError('Bitte einen 5-stelligen Raumcode eingeben.');
    return;
  }
  connectRoom(false, code);
});

btnRejoin.addEventListener('click', () => {
  const sess = loadActiveSession();
  if (!sess) return;
  inputName.value = sess.name || inputName.value;
  inputCode.value = sess.code;
  connectRoom(false, sess.code);
});

btnRejoinDismiss.addEventListener('click', () => {
  clearActiveSession();
  refreshRejoinBanner();
});

inputCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') btnJoin.click();
});

for (const b of modeButtons) {
  b.addEventListener('click', () => {
    if (!isHost) return;
    lobbyMode = b.dataset.mode === MODES.TEAMS ? MODES.TEAMS : MODES.FFA;
    hostBroadcastLobby();
  });
}

for (const presetBtn of document.querySelectorAll('#lobby-presets [data-preset], #rematch-presets [data-preset]')) {
  presetBtn.addEventListener('click', () => applyAbilityPreset(presetBtn.dataset.preset));
}

btnStart.addEventListener('click', () => {
  if (!isHost) return;
  if (lobbyMode === MODES.TEAMS && (roster.length !== 4 || !areTeamsBalanced(roster))) return;
  if (roster.length < 2) return;
  hostStartNewRound();
});

btnRematch.addEventListener('click', () => {
  if (!isHost) return;
  hostStartNewRound();
});

btnBackLobby.addEventListener('click', () => {
  if (isHost) {
    stopTurnTimers();
    endgameFx.stop();
    endgameFxPlayed = false;
    hostState = null;
    publicView = null;
    document.body.classList.remove('in-game');
    gameView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    hostBroadcastLobby();
  } else {
    leaveRoom(true);
  }
});

btnEndgameClose.addEventListener('click', () => endgameFx.stop());
endgameFxEl.addEventListener('click', (e) => {
  if (e.target === endgameFxEl) endgameFx.stop();
});

btnLeave.addEventListener('click', () => leaveRoom(true));

btnCopyCode.addEventListener('click', () => {
  navigator.clipboard?.writeText(roomCode).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  setTimeout(() => { btnCopyCode.textContent = 'Kopieren'; }, 1300);
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

btnRotateTool.addEventListener('click', () => {
  toolVertical = !toolVertical;
  btnRotateTool.textContent = toolVertical
    ? 'Ausrichtung drehen (R): Vertikal ↕'
    : 'Ausrichtung drehen (R): Horizontal ↔';
  updateHoverPreview();
});

// ---------- Chat Helpers ----------
function appendSystemChat(text) {
  if (!text) return;
  const div = document.createElement('div');
  div.className = 'chat-msg system';
  div.textContent = text;
  chatMessagesEl.appendChild(div);
  while (chatMessagesEl.children.length > 60) chatMessagesEl.firstChild.remove();
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function appendChatEntry(entry) {
  const div = document.createElement('div');
  div.className = `chat-msg ${entry.channel}`;

  const tag = document.createElement('span');
  tag.className = 'chat-tag';

  if (entry.channel === 'team') {
    const teamIdx = (entry.fromTeam === 0 || entry.fromTeam === 1)
      ? entry.fromTeam
      : getTeamForSeat(entry.fromSeat, MODES.TEAMS, publicView || roster);
    const theme = TEAM_THEMES[teamIdx % 2];
    div.style.setProperty('--team-color', theme.color);
    tag.textContent = `[Team] ${entry.fromName}:`;
  } else if (entry.channel === 'whisper') {
    if (entry.fromSeat === mySeat) {
      tag.textContent = `[An ${entry.toName}]:`;
    } else {
      tag.textContent = `[Privat von ${entry.fromName}]:`;
    }
  } else {
    tag.textContent = `${entry.fromName}:`;
  }

  div.append(tag, document.createTextNode(' ' + entry.text));
  chatMessagesEl.appendChild(div);
  while (chatMessagesEl.children.length > 60) chatMessagesEl.firstChild.remove();
  chatMessagesEl.scrollTop = chatMessagesEl.scrollHeight;
}

function hostHandleChat(senderSeat, raw) {
  const activeMode = hostState ? hostState.mode : lobbyMode;
  const activePlayers = hostState
    ? hostState.players
    : roster.map((r, i) => ({ seat: i, name: r.name, team: (r.team === 0 || r.team === 1) ? r.team : (i % 2) }));

  const routed = routeChatMessage(raw, senderSeat, activePlayers, activeMode);
  if (!routed.ok) {
    if (!routed.error) return;
    if (senderSeat === 0) {
      appendSystemChat(routed.error);
    } else {
      const peer = roster.find((r) => r.seat === senderSeat);
      if (peer && peer.peerId) room?.send({ type: 'chat_err', error: routed.error }, peer.peerId);
    }
    return;
  }

  for (const seat of routed.recipients) {
    if (seat === 0) {
      appendChatEntry(routed.entry);
    } else {
      const peer = roster.find((r) => r.seat === seat);
      if (peer && peer.peerId && peer.connected !== false) {
        room?.send({ type: 'chat_msg', entry: routed.entry }, peer.peerId);
      }
    }
  }
}

// ---------- Chat Autofill (/msg) & Up/Down History ----------
const chatHistory = [];
let chatHistoryIdx = -1;
let chatDraft = '';

const chatAutofillEl = document.createElement('div');
chatAutofillEl.className = 'chat-autofill hidden';
chatForm.parentElement?.insertBefore(chatAutofillEl, chatForm);

function getChatPlayers() {
  if (publicView && Array.isArray(publicView.players)) return publicView.players;
  return roster.map((r, i) => ({ seat: i, name: r.name, team: r.team }));
}

function updateChatAutofill() {
  const res = getWhisperAutofill(chatInput.value, getChatPlayers(), mySeat);
  if (!res || res.matches.length === 0) {
    chatAutofillEl.classList.add('hidden');
    chatAutofillEl.innerHTML = '';
    return null;
  }
  chatAutofillEl.innerHTML = '';
  res.matches.forEach((m, idx) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'chat-suggest-btn' + (idx === 0 ? ' primary-match' : '');
    btn.textContent = idx === 0 ? `${m.name} (Tab)` : m.name;
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault();
      chatInput.value = m.insertText;
      chatAutofillEl.classList.add('hidden');
      chatInput.focus();
    });
    chatAutofillEl.appendChild(btn);
  });
  chatAutofillEl.classList.remove('hidden');
  return res;
}

chatInput.addEventListener('input', () => {
  chatHistoryIdx = -1;
  updateChatAutofill();
});

chatInput.addEventListener('blur', () => {
  setTimeout(() => chatAutofillEl.classList.add('hidden'), 120);
});

chatInput.addEventListener('keydown', (e) => {
  if (e.key === 'Tab') {
    const res = getWhisperAutofill(chatInput.value, getChatPlayers(), mySeat);
    if (res && res.matches.length > 0) {
      e.preventDefault();
      chatInput.value = res.matches[0].insertText;
      chatAutofillEl.classList.add('hidden');
    }
    return;
  }
  if (e.key === 'Escape') {
    chatAutofillEl.classList.add('hidden');
    return;
  }
  if (e.key === 'ArrowUp') {
    if (chatHistory.length === 0) return;
    e.preventDefault();
    if (chatHistoryIdx === -1) {
      chatDraft = chatInput.value;
      chatHistoryIdx = chatHistory.length - 1;
    } else if (chatHistoryIdx > 0) {
      chatHistoryIdx -= 1;
    }
    chatInput.value = chatHistory[chatHistoryIdx];
    updateChatAutofill();
    return;
  }
  if (e.key === 'ArrowDown') {
    if (chatHistoryIdx === -1) return;
    e.preventDefault();
    if (chatHistoryIdx < chatHistory.length - 1) {
      chatHistoryIdx += 1;
      chatInput.value = chatHistory[chatHistoryIdx];
    } else {
      chatHistoryIdx = -1;
      chatInput.value = chatDraft;
    }
    updateChatAutofill();
  }
});

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = chatInput.value.trim();
  if (!raw) return;
  if (chatHistory[chatHistory.length - 1] !== raw) {
    chatHistory.push(raw);
    if (chatHistory.length > 30) chatHistory.shift();
  }
  chatHistoryIdx = -1;
  chatDraft = '';
  chatInput.value = '';
  chatAutofillEl.classList.add('hidden');
  if (isHost) {
    hostHandleChat(0, raw);
  } else if (room) {
    room.send({ type: 'chat', raw });
  }
});

chatPrefixTeam.addEventListener('click', () => {
  chatInput.value = '/team ';
  chatInput.focus();
  updateChatAutofill();
});

chatPrefixMsg.addEventListener('click', () => {
  chatInput.value = '/msg ';
  chatInput.focus();
  updateChatAutofill();
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.code === 'KeyR' && isToolRotatable(selectedTool)) {
    btnRotateTool.click();
  }
});

// Note: on pagehide (disconnect/reload), we notify host (`leave`) so seat is marked offline
// while KEEPING sessionStorage intact so the player can immediately Rejoin!
window.addEventListener('pagehide', () => {
  try { room?.send({ type: 'leave' }); room?.close(); } catch {}
});
