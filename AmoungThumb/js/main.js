import { COLORS, HATS, GLASSES, PANTS, canClaimColor, getColorDef, sanitizeWearables } from './cosmetics.js';
import {
  VENTS,
  TASK_STATIONS,
  CONSOLES,
  SECURITY_CAMERAS,
  getRoomAt,
  moveWithCollision
} from './mapData.js';
import {
  MIN_PLAYERS,
  KILL_RANGE,
  REPORT_RANGE,
  AmongGameState
} from './gameState.js';
import { AmongNetClient, generateRoomCode } from './net.js';
import { ShipRenderer, drawCrewmate } from './renderer.js';
import { AmongAudio } from './audio.js';
import {
  openTaskMiniGame,
  openLightsFixPanel,
  openAdminMapPanel,
  openSabotagePanel
} from './tasks.js';

// ---------- DOM ----------
const canvas = document.getElementById('game-canvas');
const hud = document.getElementById('hud');
const lobbyOverlay = document.getElementById('lobby-overlay');
const taskModalOverlay = document.getElementById('task-modal-overlay');
const taskModalCard = document.getElementById('task-modal-card');
const meetingOverlay = document.getElementById('meeting-overlay');
const gameoverOverlay = document.getElementById('gameover-overlay');

const connectView = document.getElementById('connect-view');
const roomView = document.getElementById('room-view');
const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const btnFreeplay = document.getElementById('btn-freeplay');
const lobbyError = document.getElementById('lobby-error');

const wardrobeCanvas = document.getElementById('wardrobe-canvas');
const wCtx = wardrobeCanvas.getContext('2d');
const colorSwatchesEl = document.getElementById('color-swatches');
const hatOptionsEl = document.getElementById('hat-options');
const glassesOptionsEl = document.getElementById('glasses-options');
const pantsOptionsEl = document.getElementById('pants-options');

const roomCodeDisplay = document.getElementById('room-code-display');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const setImpostors = document.getElementById('set-impostors');
const setKillCd = document.getElementById('set-killcd');
const setTasks = document.getElementById('set-tasks');
const setConfirm = document.getElementById('set-confirm');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnStartMatch = document.getElementById('btn-start-match');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const roomHint = document.getElementById('room-hint');

const hudTaskPct = document.getElementById('hud-task-pct');
const hudTaskFill = document.getElementById('hud-task-fill');
const hudRoleBadge = document.getElementById('hud-role-badge');
const btnFreeplayRole = document.getElementById('btn-freeplay-role');
const hudTaskList = document.getElementById('hud-task-list');
const sabotageBanner = document.getElementById('sabotage-banner');
const hudRoomName = document.getElementById('hud-room-name');
const btnHudCode = document.getElementById('btn-hud-code');
const btnMute = document.getElementById('btn-mute');
const btnBackLobby = document.getElementById('btn-back-lobby');

const camBar = document.getElementById('cam-bar');
const btnCamPrev = document.getElementById('btn-cam-prev');
const camLabel = document.getElementById('cam-label');
const btnCamNext = document.getElementById('btn-cam-next');
const btnCamExit = document.getElementById('btn-cam-exit');

const ventBar = document.getElementById('vent-bar');
const ventLinksEl = document.getElementById('vent-links');
const btnVentExit = document.getElementById('btn-vent-exit');

const actSabotage = document.getElementById('act-sabotage');
const actVent = document.getElementById('act-vent');
const actKill = document.getElementById('act-kill');
const killLabel = document.getElementById('kill-label');
const actReport = document.getElementById('act-report');
const actUse = document.getElementById('act-use');
const useLabel = document.getElementById('use-label');

const meetingTitle = document.getElementById('meeting-title');
const meetingSub = document.getElementById('meeting-sub');
const meetingTimerEl = document.getElementById('meeting-timer');
const meetingPlayersEl = document.getElementById('meeting-players');
const btnVoteSkip = document.getElementById('btn-vote-skip');
const meetingVoteStatus = document.getElementById('meeting-vote-status');
const meetingChatLabel = document.getElementById('meeting-chat-label');
const meetingChatLog = document.getElementById('meeting-chat-log');
const meetingChatForm = document.getElementById('meeting-chat-form');
const meetingChatInput = document.getElementById('meeting-chat-input');

const goTitle = document.getElementById('go-title');
const goReason = document.getElementById('go-reason');
const goRoles = document.getElementById('go-roles');
const btnGoRematch = document.getElementById('btn-go-rematch');
const btnGoLobby = document.getElementById('btn-go-lobby');

// ---------- Core Instances ----------
const renderer = new ShipRenderer(canvas);
const audio = new AmongAudio();
const state = new AmongGameState();

renderer.resize();
window.addEventListener('resize', () => renderer.resize());

let net = null;
let localId = 'freeplay_me';
let isHost = true;
let activeModal = null; // null | 'task' | 'lights' | 'admin' | 'sabotage'
let activeCameraIdx = -1;
let lastMoveSentAt = 0;

const keys = new Set();
const walkPhases = new Map();
const remoteTargets = new Map(); // id -> { x, y, facing }

inputName.value = localStorage.getItem('amoungthumb_name') || '';

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function getMe() {
  return state.players.get(localId) || null;
}

function closeModal() {
  activeModal = null;
  taskModalOverlay.classList.add('hidden');
  taskModalCard.innerHTML = '';
}

// ---------- Wardrobe UI ----------
function renderWardrobe() {
  const me = getMe();
  if (!me) return;

  // Live Bean Preview
  wCtx.clearRect(0, 0, wardrobeCanvas.width, wardrobeCanvas.height);
  drawCrewmate(wCtx, {
    x: 64,
    y: 92,
    scale: 1.65,
    colorId: me.color,
    wearables: me.wearables,
    facing: 1
  });

  // 10 Exclusive Color Swatches
  colorSwatchesEl.innerHTML = '';
  for (const c of COLORS) {
    const owner = Array.from(state.players.values()).find((p) => p.color === c.id);
    const isMine = me.color === c.id;
    const isTaken = owner && owner.id !== localId;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch-btn' + (isMine ? ' active' : '') + (isTaken ? ' taken' : '');
    btn.style.background = c.main;
    btn.title = isTaken ? `${c.name} (vergeben an ${owner.name})` : c.name;
    btn.disabled = !!isTaken;
    btn.textContent = isMine ? '✓' : (isTaken ? '🔒' : '');
    btn.addEventListener('click', () => {
      if (!canClaimColor(c.id, localId, state.players)) return;
      if (net) {
        net.requestCosmetic({ color: c.id });
      } else {
        state.claimColor(localId, c.id);
        renderWardrobe();
        renderLobby();
      }
    });
    colorSwatchesEl.appendChild(btn);
  }

  // 15 Mix-and-Match Wearables across 3 slots
  const renderSlot = (el, items, slotKey) => {
    el.innerHTML = '';
    for (const item of items) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'wear-chip' + ((me.wearables?.[slotKey] || 'none') === item.id ? ' active' : '');
      btn.textContent = item.name;
      btn.addEventListener('click', () => {
        const nextW = sanitizeWearables({ ...me.wearables, [slotKey]: item.id });
        if (net) {
          net.requestCosmetic({ wearables: nextW });
        } else {
          state.setWearables(localId, nextW);
          renderWardrobe();
        }
      });
      el.appendChild(btn);
    }
  };

  renderSlot(hatOptionsEl, HATS, 'hat');
  renderSlot(glassesOptionsEl, GLASSES, 'glasses');
  renderSlot(pantsOptionsEl, PANTS, 'pants');
}

function renderLobby() {
  const players = Array.from(state.players.values());
  roomCodeDisplay.textContent = net ? net.code : 'FREE';
  btnHudCode.textContent = net ? `Code: ${net.code}` : 'Freeplay';
  btnHudCode.classList.toggle('hidden', !net);
  rosterCount.textContent = String(players.length);

  // Settings lock for guests
  for (const el of [setImpostors, setKillCd, setTasks, setConfirm]) {
    el.disabled = !isHost;
  }
  setImpostors.value = String(state.settings.impostorCount);
  setKillCd.value = String(state.settings.killCooldownSec);
  setTasks.value = String(state.settings.tasksPerPlayer);
  setConfirm.value = state.settings.confirmEjects ? '1' : '0';

  rosterList.innerHTML = '';
  for (const p of players) {
    const col = getColorDef(p.color);
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="color-dot" style="background:${col.main}"></span>${escapeHtml(p.name)}${p.id === localId ? ' (Du)' : ''}</span>
      <span class="muted">${p.isHost ? 'Host' : col.name}</span>
    `;
    rosterList.appendChild(row);
  }

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = !!net && players.length < MIN_PLAYERS;

  if (!net) {
    roomHint.textContent = 'Freeplay-Modus: Klicke auf „Spiel starten“, um das Raumschiff solo zu erkunden!';
  } else if (isHost) {
    roomHint.textContent = players.length < MIN_PLAYERS
      ? `Warte auf mindestens ${MIN_PLAYERS} Spieler (aktuell ${players.length}/${MIN_PLAYERS}).`
      : 'Alle bereit! Starte die Runde, sobald alle ihr Outfit gewählt haben.';
  } else {
    roomHint.textContent = 'Wähle Farbe & Wearables im Kleiderschrank – der Host startet das Spiel.';
  }

  renderWardrobe();
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ---------- Host Snapshot Broadcast ----------
function serializeFullState() {
  return {
    phase: state.phase,
    freeplay: state.freeplay,
    settings: state.settings,
    players: Array.from(state.players.values()),
    bodies: state.bodies,
    sabotage: state.sabotage,
    meeting: state.meeting,
    ejection: state.ejection,
    winner: state.winner
  };
}

function applySnapshot(snap) {
  if (!snap) return;
  const prevPhase = state.phase;
  state.phase = snap.phase;
  state.freeplay = !!snap.freeplay;
  state.settings = snap.settings || state.settings;
  state.bodies = snap.bodies || [];
  state.sabotage = snap.sabotage || state.sabotage;
  state.meeting = snap.meeting || null;
  state.ejection = snap.ejection || null;
  state.winner = snap.winner || null;

  const incomingIds = new Set();
  for (const p of snap.players || []) {
    incomingIds.add(p.id);
    const prev = state.players.get(p.id);
    // Keep local player's smooth x/y during live movement unless phase just changed
    if (p.id === localId && prev && prevPhase === 'playing' && snap.phase === 'playing') {
      state.players.set(p.id, { ...p, x: prev.x, y: prev.y, facing: prev.facing });
    } else {
      state.players.set(p.id, { ...p });
    }
  }
  for (const id of Array.from(state.players.keys())) {
    if (!incomingIds.has(id)) state.players.delete(id);
  }

  syncUIForPhase();
}

function hostSyncAll(sfx = null) {
  if (net && isHost) {
    net.broadcastEvent({ kind: 'sync', snap: serializeFullState(), sfx });
  }
  if (sfx) playSfx(sfx);
  syncUIForPhase();
}

function playSfx(name) {
  if (name === 'emergency') audio.playEmergency();
  else if (name === 'kill') audio.playKill();
  else if (name === 'task') audio.playTaskDone();
  else if (name === 'vent') audio.playVent();
  else if (name === 'vote') audio.playVote();
}

// ---------- Phase UI Transitions ----------
function syncUIForPhase() {
  const me = getMe();

  lobbyOverlay.classList.toggle('hidden', state.phase !== 'lobby');
  hud.classList.toggle('hidden', state.phase !== 'playing');
  meetingOverlay.classList.toggle('hidden', state.phase !== 'meeting');
  gameoverOverlay.classList.toggle('hidden', state.phase !== 'gameover');

  if (state.phase !== 'playing') {
    closeModal();
    activeCameraIdx = -1;
    camBar.classList.add('hidden');
    ventBar.classList.add('hidden');
  }

  if (state.phase === 'lobby') {
    renderLobby();
  } else if (state.phase === 'playing') {
    updateHUD();
  } else if (state.phase === 'meeting') {
    renderMeetingUI();
  } else if (state.phase === 'gameover') {
    renderGameOverUI();
  }
}

function updateHUD() {
  const me = getMe();
  if (!me) return;

  // Task bar
  const prog = state.getTaskProgress();
  const pct = Math.round(prog.ratio * 100);
  hudTaskPct.textContent = `${pct}%`;
  hudTaskFill.style.width = `${pct}%`;

  // Role badge
  hudRoleBadge.className = 'role-badge ' + (!me.alive ? 'ghost' : (me.role === 'impostor' ? 'impostor' : 'crew'));
  hudRoleBadge.textContent = !me.alive ? 'GEIST' : (me.role === 'impostor' ? 'IMPOSTOR' : 'CREWMATE');
  btnFreeplayRole.classList.toggle('hidden', !state.freeplay);
  btnFreeplayRole.textContent = me.role === 'impostor' ? 'Als Crewmate testen' : 'Als Impostor testen';

  // Task list
  hudTaskList.innerHTML = '';
  for (const t of me.tasks || []) {
    const st = TASK_STATIONS.find((s) => s.id === t.stationId);
    if (!st) continue;
    const li = document.createElement('li');
    li.className = t.done ? 'done' : '';
    li.textContent = `${t.done ? '✓ ' : '• '}${st.name} (${st.roomId.replace('_', ' ')})`;
    hudTaskList.appendChild(li);
  }

  // Impostor buttons visibility
  const canImpAct = me.alive && me.role === 'impostor';
  actKill.classList.toggle('hidden', !canImpAct);
  actVent.classList.toggle('hidden', !canImpAct);
  actSabotage.classList.toggle('hidden', !canImpAct);
  actReport.classList.toggle('hidden', !me.alive);

  // Vent jump bar
  if (me.inVent) {
    const curVent = VENTS.find((v) => v.id === me.inVent);
    ventBar.classList.remove('hidden');
    ventLinksEl.innerHTML = '';
    for (const targetId of curVent?.links || []) {
      const tv = VENTS.find((v) => v.id === targetId);
      if (!tv) continue;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mini-btn';
      b.textContent = `→ ${tv.roomId.replace('_', ' ')}`;
      b.addEventListener('click', () => doVentJump(tv.id));
      ventLinksEl.appendChild(b);
    }
  } else {
    ventBar.classList.add('hidden');
  }
}

// ---------- Nearest Interactables & Action Execution ----------
function findNearestInteractable() {
  const me = getMe();
  if (!me || me.inVent) return null;

  // 1. Lights Fix (if lights sabotaged & alive)
  if (me.alive && state.sabotage.lights && Math.hypot(me.x - CONSOLES.lightsFix.x, me.y - CONSOLES.lightsFix.y) <= CONSOLES.lightsFix.radius) {
    return { kind: 'lights', label: 'Licht (E)' };
  }
  // 2. Reactor Fix pads
  if (me.alive && state.sabotage.reactorDeadline > 0) {
    if (Math.hypot(me.x - CONSOLES.reactorFixTop.x, me.y - CONSOLES.reactorFixTop.y) <= CONSOLES.reactorFixTop.radius) {
      return { kind: 'reactor_top', label: 'Scanner 1 (E)' };
    }
    if (Math.hypot(me.x - CONSOLES.reactorFixBot.x, me.y - CONSOLES.reactorFixBot.y) <= CONSOLES.reactorFixBot.radius) {
      return { kind: 'reactor_bot', label: 'Scanner 2 (E)' };
    }
  }
  // 3. Emergency Button
  if (me.alive && Math.hypot(me.x - CONSOLES.emergency.x, me.y - CONSOLES.emergency.y) <= CONSOLES.emergency.radius) {
    return { kind: 'emergency', label: 'Notfall (E)' };
  }
  // 4. Admin Map
  if (me.alive && Math.hypot(me.x - CONSOLES.adminMap.x, me.y - CONSOLES.adminMap.y) <= CONSOLES.adminMap.radius) {
    return { kind: 'admin', label: 'Admin (E)' };
  }
  // 5. Security Cams
  if (me.alive && Math.hypot(me.x - CONSOLES.securityCams.x, me.y - CONSOLES.securityCams.y) <= CONSOLES.securityCams.radius) {
    return { kind: 'cams', label: 'Kameras (E)' };
  }
  // 6. Pending Task Station (Ghosts CAN finish tasks!)
  for (const t of me.tasks || []) {
    if (t.done) continue;
    const st = TASK_STATIONS.find((s) => s.id === t.stationId);
    if (st && Math.hypot(me.x - st.x, me.y - st.y) <= 58) {
      return { kind: 'task', station: st, label: 'Aufgabe (E)' };
    }
  }
  return null;
}

function findNearestBody() {
  const me = getMe();
  if (!me || !me.alive || me.inVent) return null;
  for (const b of state.bodies) {
    if (Math.hypot(me.x - b.x, me.y - b.y) <= REPORT_RANGE) return b;
  }
  return null;
}

function findNearestKillTarget() {
  const me = getMe();
  if (!me || !me.alive || me.role !== 'impostor' || me.inVent) return null;
  let best = null;
  let bestDist = KILL_RANGE;
  for (const p of state.players.values()) {
    if (p.id === localId || !p.alive || p.role === 'impostor') continue;
    const d = Math.hypot(me.x - p.x, me.y - p.y);
    if (d <= bestDist) { bestDist = d; best = p; }
  }
  return best;
}

function findNearestVent() {
  const me = getMe();
  if (!me || !me.alive || me.role !== 'impostor') return null;
  for (const v of VENTS) {
    if (Math.hypot(me.x - v.x, me.y - v.y) <= 52) return v;
  }
  return null;
}

function sendOrApplyHostCmd(cmd) {
  if (isHost) handleHostCmd(localId, cmd);
  else net?.sendCommand(cmd);
}

function handleHostCmd(senderId, cmd) {
  if (!cmd) return;
  const now = Date.now();

  if (cmd.type === 'task_done') {
    if (state.completeTask(senderId, cmd.stationId)) {
      hostSyncAll('task');
    }
  } else if (cmd.type === 'medscan_start') {
    const p = state.players.get(senderId);
    if (p) { p.scanningUntil = now + 4000; hostSyncAll(); }
  } else if (cmd.type === 'kill') {
    const body = state.performKill(senderId, cmd.victimId, now);
    if (body) hostSyncAll('kill');
  } else if (cmd.type === 'vent_toggle') {
    const p = state.players.get(senderId);
    if (!p || !p.alive || p.role !== 'impostor') return;
    if (p.inVent) {
      p.inVent = null;
    } else {
      const v = VENTS.find((x) => x.id === cmd.ventId);
      if (v) { p.inVent = v.id; p.x = v.x; p.y = v.y; }
    }
    hostSyncAll('vent');
  } else if (cmd.type === 'vent_jump') {
    const p = state.players.get(senderId);
    const v = VENTS.find((x) => x.id === cmd.ventId);
    if (p && p.inVent && v) {
      p.inVent = v.id;
      p.x = v.x;
      p.y = v.y;
      hostSyncAll('vent');
    }
  } else if (cmd.type === 'sabotage') {
    if (state.triggerSabotage(senderId, cmd.kind, cmd.roomId, now)) {
      hostSyncAll('emergency');
    }
  } else if (cmd.type === 'light_switch') {
    const fixed = state.toggleLightSwitch(cmd.index);
    hostSyncAll(fixed ? 'task' : null);
  } else if (cmd.type === 'reactor_hold') {
    const fixed = state.setReactorHold(senderId, cmd.pad, true);
    hostSyncAll(fixed ? 'task' : null);
  } else if (cmd.type === 'meeting') {
    const res = state.startMeeting({ callerId: senderId, reportedBodyId: cmd.bodyId || null, now });
    if (res.ok) hostSyncAll('emergency');
  } else if (cmd.type === 'vote') {
    if (state.castVote(senderId, cmd.target, now)) {
      if (state.allAliveVoted()) {
        state.concludeMeeting(now);
      }
      hostSyncAll('vote');
    }
  } else if (cmd.type === 'chat') {
    if (state.phase !== 'meeting' || !state.meeting) return;
    const sender = state.players.get(senderId);
    const text = String(cmd.text || '').trim().slice(0, 200);
    if (!sender || !text) return;
    const entry = { fromId: sender.id, fromName: sender.name, color: sender.color, text, ghost: !sender.alive };
    if (sender.alive) state.meeting.chat.push(entry);
    else state.meeting.ghostChat.push(entry);
    hostSyncAll();
  }
}

function doUse() {
  if (activeModal || activeCameraIdx >= 0) return;
  const near = findNearestInteractable();
  if (!near) return;

  if (near.kind === 'emergency') {
    sendOrApplyHostCmd({ type: 'meeting', bodyId: null });
  } else if (near.kind === 'reactor_top') {
    sendOrApplyHostCmd({ type: 'reactor_hold', pad: 'top' });
  } else if (near.kind === 'reactor_bot') {
    sendOrApplyHostCmd({ type: 'reactor_hold', pad: 'bot' });
  } else if (near.kind === 'lights') {
    activeModal = 'lights';
    taskModalOverlay.classList.remove('hidden');
    openLightsFixPanel(taskModalCard, state.sabotage.lightSwitches, {
      onToggle: (idx) => {
        sendOrApplyHostCmd({ type: 'light_switch', index: idx });
        if (!state.sabotage.lights) closeModal();
        else openLightsFixPanel(taskModalCard, state.sabotage.lightSwitches, {
          onToggle: (i) => sendOrApplyHostCmd({ type: 'light_switch', index: i }),
          onClose: closeModal
        });
      },
      onClose: closeModal
    });
  } else if (near.kind === 'admin') {
    activeModal = 'admin';
    taskModalOverlay.classList.remove('hidden');
    openAdminMapPanel(taskModalCard, state.players, { onClose: closeModal });
  } else if (near.kind === 'cams') {
    activeCameraIdx = 0;
    camBar.classList.remove('hidden');
    camLabel.textContent = SECURITY_CAMERAS[0].name;
  } else if (near.kind === 'task') {
    activeModal = 'task';
    if (near.station.type === 'medscan') sendOrApplyHostCmd({ type: 'medscan_start' });
    taskModalOverlay.classList.remove('hidden');
    openTaskMiniGame(taskModalCard, near.station, {
      onComplete: () => sendOrApplyHostCmd({ type: 'task_done', stationId: near.station.id }),
      onClose: closeModal
    });
  }
}

function doReport() {
  const b = findNearestBody();
  if (b) sendOrApplyHostCmd({ type: 'meeting', bodyId: b.id });
}

function doKill() {
  const t = findNearestKillTarget();
  if (t) sendOrApplyHostCmd({ type: 'kill', victimId: t.id });
}

function doVentToggle() {
  const me = getMe();
  if (!me || me.role !== 'impostor') return;
  if (me.inVent) {
    sendOrApplyHostCmd({ type: 'vent_toggle', ventId: me.inVent });
  } else {
    const v = findNearestVent();
    if (v) sendOrApplyHostCmd({ type: 'vent_toggle', ventId: v.id });
  }
}

function doVentJump(targetVentId) {
  sendOrApplyHostCmd({ type: 'vent_jump', ventId: targetVentId });
}

function doOpenSabotage() {
  const me = getMe();
  if (!me || me.role !== 'impostor' || activeModal) return;
  activeModal = 'sabotage';
  taskModalOverlay.classList.remove('hidden');
  openSabotagePanel(taskModalCard, {
    onSabotage: (kind, roomId) => sendOrApplyHostCmd({ type: 'sabotage', kind, roomId }),
    onClose: closeModal
  });
}

// ---------- Meeting Tablet UI ----------
function renderMeetingUI() {
  const m = state.meeting;
  const me = getMe();
  if (!m || !me) return;

  meetingTitle.textContent = m.reportedColor ? 'LEICHE GEMELDET!' : 'NOTFALL-MEETING';
  meetingSub.textContent = `Ausgelöst von ${m.callerName}`;

  const now = Date.now();
  const inDiscussion = now < m.discussionEndsAt;
  const myVote = m.votes[localId];
  const canVote = me.alive && !inDiscussion && !myVote;

  btnVoteSkip.disabled = !canVote;
  meetingVoteStatus.textContent = !me.alive
    ? 'Als Geist kannst du nicht abstimmen.'
    : inDiscussion
      ? 'Diskussionsphase – Abstimmung startet gleich...'
      : myVote
        ? 'Deine Stimme wurde gezählt! ✓'
        : 'Klicke auf einen Spieler oder Überspringen.';

  meetingPlayersEl.innerHTML = '';
  for (const p of state.players.values()) {
    const card = document.createElement('div');
    card.className = 'm-player-card' + (!p.alive ? ' dead' : '') + (myVote === p.id ? ' voted' : '');

    const left = document.createElement('div');
    left.className = 'm-player-left';

    const av = document.createElement('canvas');
    av.width = 44;
    av.height = 46;
    drawCrewmate(av.getContext('2d'), {
      x: 22, y: 31, scale: 0.58,
      colorId: p.color, wearables: p.wearables,
      isGhost: !p.alive
    });

    const nameSpan = document.createElement('span');
    nameSpan.textContent = p.name + (!p.alive ? ' ☠️' : '');
    if (me.role === 'impostor' && p.role === 'impostor') nameSpan.style.color = '#f87171';
    left.append(av, nameSpan);

    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = m.votes[p.id] ? '✓ Gewählt' : '';

    card.append(left, right);
    if (canVote && p.alive) {
      card.addEventListener('click', () => sendOrApplyHostCmd({ type: 'vote', target: p.id }));
    }
    meetingPlayersEl.appendChild(card);
  }

  // Chat log (Alive sees alive chat; Ghosts see alive + Ghost Chat!)
  meetingChatLabel.textContent = me.alive ? 'Meeting-Chat (Lebende)' : 'Geister-Chat (nur für Geister sichtbar)';
  meetingChatLog.innerHTML = '';
  const allMsgs = me.alive ? m.chat : [...m.chat, ...m.ghostChat];
  for (const item of allMsgs) {
    const div = document.createElement('div');
    div.className = 'm-chat-item' + (item.ghost ? ' ghost' : '');
    const col = getColorDef(item.color);
    div.innerHTML = `<strong style="color:${col.main}">${item.ghost ? '[Geist] ' : ''}${escapeHtml(item.fromName)}:</strong> ${escapeHtml(item.text)}`;
    meetingChatLog.appendChild(div);
  }
  meetingChatLog.scrollTop = meetingChatLog.scrollHeight;
}

function renderGameOverUI() {
  const w = state.winner;
  goTitle.textContent = w?.team === 'impostor' ? 'IMPOSTORS GEWINNEN!' : 'CREWMATES GEWINNEN!';
  goTitle.style.color = w?.team === 'impostor' ? '#f87171' : '#4ade80';
  goReason.textContent = w?.reason || '';

  goRoles.innerHTML = '';
  for (const p of state.players.values()) {
    const col = getColorDef(p.color);
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="color-dot" style="background:${col.main}"></span>${escapeHtml(p.name)}</span>
      <span style="color:${p.role === 'impostor' ? '#f87171' : '#38bdf8'}">${p.role === 'impostor' ? 'Impostor' : 'Crewmate'}</span>
    `;
    goRoles.appendChild(row);
  }
  btnGoRematch.classList.toggle('hidden', !isHost);
}

// ---------- Networking & Lobby Buttons ----------
function connectOnline({ hostFlag, code }) {
  clearError();
  const name = (inputName.value || '').trim() || 'Thumb';
  localStorage.setItem('amoungthumb_name', name);

  if (net) { net.close(); net = null; }
  state.players.clear();
  state.phase = 'lobby';
  isHost = hostFlag;

  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
  netStatus.textContent = 'Verbinde...';

  net = new AmongNetClient({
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
    onWelcome: ({ players }) => {
      syncRosterToState(players);
      renderLobby();
    },
    onRoster: (players) => {
      syncRosterToState(players);
      if (state.phase === 'lobby') renderLobby();
    },
    onSettings: (settings) => {
      state.updateSettings(settings);
      if (state.phase === 'lobby') renderLobby();
    },
    onRemoteMove: (id, mv) => {
      remoteTargets.set(id, mv);
    },
    onHostCommand: (fromId, cmd) => {
      if (isHost) handleHostCmd(fromId, cmd);
    },
    onGameEvent: (evt) => {
      if (evt.kind === 'sync') {
        applySnapshot(evt.snap);
        if (evt.sfx) playSfx(evt.sfx);
      }
    },
    onPlayerLeave: (id) => {
      state.removePlayer(id);
      remoteTargets.delete(id);
      if (state.phase === 'lobby') renderLobby();
      else if (isHost) { state.checkWinCondition(); hostSyncAll(); }
    }
  });

  localId = net.myId;
  syncRosterToState(Array.from(net.players.values()));
  renderLobby();
}

function syncRosterToState(list) {
  const ids = new Set();
  for (const r of list || []) {
    ids.add(r.id);
    state.addOrUpdatePlayer(r);
  }
  for (const id of Array.from(state.players.keys())) {
    if (!ids.has(id)) state.removePlayer(id);
  }
}

btnCreateRoom.addEventListener('click', () => connectOnline({ hostFlag: true, code: generateRoomCode() }));

btnJoinRoom.addEventListener('click', () => {
  const code = inputCode.value.trim().toUpperCase();
  if (code.length !== 5) { showError('Bitte einen 5-stelligen Raumcode eingeben.'); return; }
  connectOnline({ hostFlag: false, code });
});

inputCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') btnJoinRoom.click(); });

btnFreeplay.addEventListener('click', () => {
  clearError();
  if (net) { net.close(); net = null; }
  const name = (inputName.value || '').trim() || 'Thumb';
  localStorage.setItem('amoungthumb_name', name);
  isHost = true;
  localId = 'freeplay_me';
  state.players.clear();
  state.phase = 'lobby';
  state.addOrUpdatePlayer({ id: localId, name, isHost: true, color: 'green', wearables: { hat: 'sprout', glasses: 'shades', pants: 'none' } });
  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
  netStatus.textContent = 'Freeplay (Offline)';
  renderLobby();
});

for (const sel of [setImpostors, setKillCd, setTasks, setConfirm]) {
  sel.addEventListener('change', () => {
    if (!isHost) return;
    state.updateSettings({
      impostorCount: Number(setImpostors.value),
      killCooldownSec: Number(setKillCd.value),
      tasksPerPlayer: Number(setTasks.value),
      confirmEjects: setConfirm.value === '1'
    });
    net?.broadcastSettings(state.settings);
  });
}

btnStartMatch.addEventListener('click', () => {
  if (!isHost) return;
  const res = state.startMatch({ freeplay: !net });
  if (!res.ok) { roomHint.textContent = res.error; return; }
  hostSyncAll('emergency');
});

btnFreeplayRole.addEventListener('click', () => {
  if (!state.freeplay) return;
  const me = getMe();
  if (!me) return;
  me.role = me.role === 'impostor' ? 'crewmate' : 'impostor';
  me.inVent = null;
  updateHUD();
});

btnLeaveRoom.addEventListener('click', () => {
  if (net) { net.close(); net = null; }
  state.players.clear();
  state.phase = 'lobby';
  roomView.classList.add('hidden');
  connectView.classList.remove('hidden');
});

btnBackLobby.addEventListener('click', () => {
  if (isHost) {
    state.phase = 'lobby';
    hostSyncAll();
  } else {
    btnLeaveRoom.click();
    syncUIForPhase();
  }
});

btnGoRematch.addEventListener('click', () => {
  if (!isHost) return;
  const res = state.startMatch({ freeplay: !net });
  if (res.ok) hostSyncAll('emergency');
});

btnGoLobby.addEventListener('click', () => btnBackLobby.click());

btnCopyCode.addEventListener('click', () => {
  if (!net) return;
  navigator.clipboard?.writeText(net.code).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  setTimeout(() => { btnCopyCode.textContent = 'Kopieren'; }, 1200);
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

actUse.addEventListener('click', doUse);
actReport.addEventListener('click', doReport);
actKill.addEventListener('click', doKill);
actVent.addEventListener('click', doVentToggle);
actSabotage.addEventListener('click', doOpenSabotage);
btnVentExit.addEventListener('click', doVentToggle);

btnCamPrev.addEventListener('click', () => {
  activeCameraIdx = (activeCameraIdx - 1 + SECURITY_CAMERAS.length) % SECURITY_CAMERAS.length;
  camLabel.textContent = SECURITY_CAMERAS[activeCameraIdx].name;
});
btnCamNext.addEventListener('click', () => {
  activeCameraIdx = (activeCameraIdx + 1) % SECURITY_CAMERAS.length;
  camLabel.textContent = SECURITY_CAMERAS[activeCameraIdx].name;
});
btnCamExit.addEventListener('click', () => {
  activeCameraIdx = -1;
  camBar.classList.add('hidden');
});

btnVoteSkip.addEventListener('click', () => sendOrApplyHostCmd({ type: 'vote', target: 'skip' }));

meetingChatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const txt = meetingChatInput.value.trim();
  if (!txt) return;
  meetingChatInput.value = '';
  sendOrApplyHostCmd({ type: 'chat', text: txt });
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT')) return;
  keys.add(e.code);

  if (state.phase !== 'playing') return;
  if (e.code === 'Escape') {
    if (activeModal) closeModal();
    if (activeCameraIdx >= 0) btnCamExit.click();
  } else if (e.code === 'KeyE' || e.code === 'Space') {
    doUse();
  } else if (e.code === 'KeyR') {
    doReport();
  } else if (e.code === 'KeyQ') {
    doKill();
  } else if (e.code === 'KeyV') {
    doVentToggle();
  } else if (e.code === 'KeyS' && e.shiftKey) {
    doOpenSabotage();
  }
});

window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('pagehide', () => { try { net?.close(); } catch {} });

// ---------- Main Simulation & Render Loop ----------
let prevTime = performance.now();

function loop(nowMs) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.05, (nowMs - prevTime) / 1000);
  prevTime = nowMs;
  const now = Date.now();
  const timeSec = nowMs * 0.001;

  if (state.phase === 'ejecting' && state.ejection) {
    renderer.renderEjection(state.ejection, timeSec);
    if (isHost && now >= state.ejection.endsAt) {
      state.finishEjection(now);
      hostSyncAll();
    }
    return;
  }

  if (state.phase === 'meeting' && state.meeting) {
    const inDisc = now < state.meeting.discussionEndsAt;
    const targetMs = inDisc ? state.meeting.discussionEndsAt : state.meeting.votingEndsAt;
    const remSec = Math.max(0, Math.ceil((targetMs - now) / 1000));
    meetingTimerEl.textContent = `${inDisc ? 'Diskussion ' : 'Wahl '}${remSec}s`;

    // Unlock voting automatically when discussion ends
    if (!inDisc && btnVoteSkip.disabled && getMe()?.alive && !state.meeting.votes[localId]) {
      renderMeetingUI();
    }
    if (isHost && now >= state.meeting.votingEndsAt) {
      state.concludeMeeting(now);
      hostSyncAll('vote');
    }
    return;
  }

  if (state.phase === 'playing') {
    const me = getMe();
    const closedDoors = state.getClosedDoorSet(now);

    // Host checks Reactor Meltdown timer
    if (isHost && state.sabotage.reactorDeadline > 0 && now >= state.sabotage.reactorDeadline) {
      state.checkWinCondition(now);
      hostSyncAll('emergency');
    }

    // Local movement
    if (me && !me.inVent && !activeModal && activeCameraIdx < 0) {
      let mx = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0);
      let my = (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0) - (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0);
      if (mx !== 0 || my !== 0) {
        const len = Math.hypot(mx, my);
        const speed = me.alive ? 235 : 275;
        const moved = moveWithCollision(me.x, me.y, (mx / len) * speed * dt, (my / len) * speed * dt, {
          isGhost: !me.alive,
          closedDoorIds: closedDoors
        });
        me.x = moved.x;
        me.y = moved.y;
        if (mx !== 0) me.facing = mx > 0 ? 1 : -1;
        walkPhases.set(localId, (walkPhases.get(localId) || 0) + dt * 13);
      } else {
        walkPhases.set(localId, 0);
      }
    }

    // Smooth remote interpolation
    const lerp = Math.min(1, dt * 15);
    for (const [id, t] of remoteTargets.entries()) {
      const p = state.players.get(id);
      if (!p || id === localId) continue;
      const dist = Math.hypot(t.x - p.x, t.y - p.y);
      p.x += (t.x - p.x) * lerp;
      p.y += (t.y - p.y) * lerp;
      if (t.f) p.facing = t.f;
      walkPhases.set(id, dist > 1.5 ? (walkPhases.get(id) || 0) + dt * 13 : 0);
    }

    // 20Hz position broadcast
    if (net && me && now - lastMoveSentAt >= 50) {
      lastMoveSentAt = now;
      net.sendMove({ x: Math.round(me.x), y: Math.round(me.y), f: me.facing });
    }

    // Update live HUD prompts
    if (me) {
      const room = getRoomAt(me.x, me.y);
      hudRoomName.textContent = room ? room.name : 'Korridor';

      const near = findNearestInteractable();
      actUse.disabled = !near;
      useLabel.textContent = near ? near.label : 'Nutzen (E)';

      const body = findNearestBody();
      actReport.disabled = !body;

      if (me.role === 'impostor' && me.alive) {
        const cdLeft = Math.max(0, Math.ceil((me.lastKillAt + state.settings.killCooldownSec * 1000 - now) / 1000));
        const target = findNearestKillTarget();
        actKill.disabled = cdLeft > 0 || !target;
        killLabel.textContent = cdLeft > 0 ? `Kill (${cdLeft}s)` : 'Kill (Q)';

        const vent = findNearestVent();
        actVent.disabled = !me.inVent && !vent;
      }

      if (state.sabotage.reactorDeadline > 0) {
        const rem = Math.max(0, Math.ceil((state.sabotage.reactorDeadline - now) / 1000));
        sabotageBanner.textContent = `☢️ REAKTOR-KERNSCHMELZE IN ${rem}s! (2 Scanner im Reaktor)`;
        sabotageBanner.classList.remove('hidden');
      } else if (state.sabotage.lights) {
        sabotageBanner.textContent = '⚡ LICHT SABOTIERT! (Sicherungskasten in Elektrik)';
        sabotageBanner.classList.remove('hidden');
      } else {
        sabotageBanner.classList.add('hidden');
      }
    }

    const camTarget = activeCameraIdx >= 0 ? SECURITY_CAMERAS[activeCameraIdx] : (me || { x: 1188, y: 286 });
    renderer.renderWorld({
      state,
      localId,
      camX: camTarget.x,
      camY: camTarget.y,
      zoom: activeCameraIdx >= 0 ? 0.95 : 1.15,
      walkPhases,
      timeSec,
      closedDoors,
      activeCameraIdx
    });
  }
}

requestAnimationFrame(loop);
