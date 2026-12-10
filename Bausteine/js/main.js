import { BRICK_H, BRICK_TYPES } from './bricks.js';
import {
  BLUEPRINTS,
  getBlueprintById,
  getBlueprintTrayItems,
} from './blueprints.js';
import { BausteineEngine } from './engine.js';
import { PolyBridgeCamera } from './camera.js';
import { BrickInteraction } from './interaction.js';
import { BausteineScene } from './scene.js';
import { BausteineAudio } from './audio.js';

const MAX_PLAYERS = 4;
const PROGRESS_INTERVAL_MS = 400;
const HELLO_INTERVAL_MS = 900;

const $ = (id) => document.getElementById(id);

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 5; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

function formatTime(ms) {
  const safe = Math.max(0, Number(ms) || 0);
  const totalTenths = Math.floor(safe / 100);
  const tenths = totalTenths % 10;
  const totalSec = Math.floor(totalTenths / 10);
  const sec = totalSec % 60;
  const min = Math.floor(totalSec / 60);
  return `${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${tenths}`;
}

function sanitizeName(raw, fallback = 'Baumeister') {
  const cleaned = String(raw || '').trim().slice(0, 14);
  return cleaned || fallback;
}

function compactToRenderBricks(compactArr) {
  if (!Array.isArray(compactArr)) return [];
  const out = [];
  for (let i = 0; i < compactArr.length; i++) {
    const item = compactArr[i];
    if (!Array.isArray(item) || item.length < 6) continue;
    out.push({
      id: `insp_${i}`,
      type: item[0],
      color: item[1],
      x: item[2],
      y: item[3],
      z: item[4],
      rot: item[5],
    });
  }
  return out;
}

function blueprintToRenderBricks(bp) {
  if (!bp || !Array.isArray(bp.pieces)) return [];
  return bp.pieces.map((p, i) => ({
    id: `sol_${i}`,
    type: p.type,
    color: p.color,
    x: p.x,
    y: p.y,
    z: p.z,
    rot: p.rot || 0,
  }));
}

function getMaxLayerIndex(bricks) {
  let maxY = 0;
  for (const b of bricks) {
    if (b.y > maxY) maxY = b.y;
  }
  return maxY;
}

// ---------------------------------------------------------------------------
// DOM References
// ---------------------------------------------------------------------------
const dom = {
  canvas: $('game-canvas'),
  hud: $('hud'),
  btnMenu: $('btn-menu'),
  btnMute: $('btn-mute'),
  hudBlueprintName: $('hud-blueprint-name'),
  hudTimer: $('hud-timer'),
  hudProgress: $('hud-progress'),
  hudLeaderboard: $('hud-leaderboard'),
  countdownBanner: $('countdown-banner'),
  btnUndo: $('btn-undo'),
  btnRedo: $('btn-redo'),
  btnCycleStud: $('btn-cycle-stud'),
  cycleStudLabel: $('cycle-stud-label'),
  btnRotate: $('btn-rotate'),
  btnGuideMode: $('btn-guide-mode'),
  btnResetCam: $('btn-reset-cam'),
  partsTray: $('parts-tray'),

  refPreviewWidget: $('ref-preview-widget'),
  refPreviewCanvas: $('ref-preview-canvas'),
  btnPreviewExplode: $('btn-preview-explode'),
  btnPreviewExpand: $('btn-preview-expand'),

  inspectBar: $('inspect-bar'),
  inspectTitle: $('inspect-title'),
  inspectExplode: $('inspect-explode'),
  inspectLayer: $('inspect-layer'),
  inspectViewerSelect: $('inspect-viewer-select'),
  btnNextRound: $('btn-next-round'),
  btnBackLobby: $('btn-back-lobby'),

  lobbyOverlay: $('lobby-overlay'),
  connectStep: $('connect-step'),
  roomStep: $('room-step'),
  inputName: $('input-name'),
  inputCode: $('input-code'),
  btnSolo: $('btn-solo'),
  btnCreate: $('btn-create'),
  btnJoin: $('btn-join'),
  lobbyError: $('lobby-error'),
  roomCode: $('room-code'),
  btnCopyCode: $('btn-copy-code'),
  btnCopyLink: $('btn-copy-link'),
  connStatus: $('conn-status'),
  blueprintSelect: $('blueprint-select'),
  rosterCount: $('roster-count'),
  rosterList: $('roster-list'),
  btnStart: $('btn-start'),
  btnLeave: $('btn-leave'),
  roomHint: $('room-hint'),
};

const hudBottomEl = dom.partsTray ? dom.partsTray.closest('.hud-bottom') : null;
const hudToolsEl = dom.btnUndo ? dom.btnUndo.closest('.hud-tools') : null;

// ---------------------------------------------------------------------------
// Core Subsystems
// ---------------------------------------------------------------------------
const engine = new BausteineEngine();
const audio = new BausteineAudio();
const scene = new BausteineScene(dom.canvas);
const cameraCtrl = new PolyBridgeCamera(scene.camera, dom.canvas, {
  canKeyboardPan: () => !interaction.isHolding(),
  onQuickRightClick: () => {
    if (engine.phase === 'building') {
      interaction.rotateHeld(90);
    }
  },
});

const interaction = new BrickInteraction({
  camera: scene.camera,
  domElement: dom.canvas,
  engine,
  scene,
  onMutate: () => handleBuildMutation(),
  onSfx: (kind) => playSfx(kind),
  onAnchorChange: (idx, total) => {
    if (!dom.cycleStudLabel) return;
    dom.cycleStudLabel.textContent = total > 1 ? `Noppe ${idx + 1}/${total}` : 'Noppe';
  },
});
interaction.setEnabled(false);

// Top-left expandable 3D Reference Preview (same Poly Bridge controls + smooth click-to-explode!)
const previewScene = dom.refPreviewCanvas ? new BausteineScene(dom.refPreviewCanvas) : null;
const previewCam = previewScene
  ? new PolyBridgeCamera(previewScene.camera, dom.refPreviewCanvas, {
      enableKeyboard: false,
      allowLeftOrbit: true,
      onQuickLeftClick: () => {
        if (!previewExpanded) togglePreviewExpand();
        else togglePreviewExplode();
      },
    })
  : null;
let previewSolutionBricks = [];
let previewExplodeTarget = 0;
let previewExplodeCurrent = 0;
let previewExpanded = false;

function loadPreviewBlueprint(bp) {
  if (!previewScene || !bp) return;
  previewSolutionBricks = blueprintToRenderBricks(bp);
  previewExplodeTarget = 0;
  previewExplodeCurrent = 0;
  dom.btnPreviewExplode?.classList.remove('active');
  previewScene.setBlueprintGuide(null);
  previewScene.syncBricks(previewSolutionBricks, { explode: 0, maxLayer: 99 });
  const maxY = getMaxLayerIndex(previewSolutionBricks);
  previewCam?.frameBounds(0, (maxY + 1) * BRICK_H);
  previewScene.resize();
}

function togglePreviewExplode() {
  previewExplodeTarget = previewExplodeTarget > 0.5 ? 0 : 1;
  dom.btnPreviewExplode?.classList.toggle('active', previewExplodeTarget > 0.5);
  playSfx(previewExplodeTarget > 0.5 ? 'pickup' : 'snap');
}

function togglePreviewExpand() {
  if (!dom.refPreviewWidget) return;
  previewExpanded = !previewExpanded;
  dom.refPreviewWidget.classList.toggle('expanded', previewExpanded);
  if (dom.btnPreviewExpand) dom.btnPreviewExpand.textContent = previewExpanded ? '⤡' : '⤢';
  previewScene?.resize();
  setTimeout(() => previewScene?.resize(), 260);
}

// ---------------------------------------------------------------------------
// Application State
// ---------------------------------------------------------------------------
const state = {
  mode: 'none', // 'none' | 'solo' | 'host' | 'guest'
  room: null,
  roomCode: '',
  playerName: 'Baumeister',
  mySeat: 0,
  welcomed: false,
  selectedBlueprintId: BLUEPRINTS[0].id,
  guideMode: 'layer', // Layer-by-layer mode active by default ('layer' | 'full' | 'off')

  // Roster & scores
  // Host maintains full roster; guests receive compact roster/lb updates
  roster: [], // [{ seat, peerId, name, pct, placedCount, doneMs, finished }]
  leaderboard: [], // [{ seat, name, pct, doneMs }]
  finishedBuilds: new Map(), // seat -> { seat, name, doneMs, bricks (compact) }

  // Race timing
  raceStartMs: 0,
  myDoneMs: null,
  countdownTimer: null,
  lastCountdownNum: null,

  // Network timers
  helloTimer: null,
  syncTimer: null,
  lastSentPct: -1,
  lastSentPlaced: -1,

  // Inspection state
  inspectTarget: 'self',
  inspectExplode: 0,
  inspectMaxLayer: 99,

  // Animation loop
  rafId: 0,
  lastFrameTime: performance.now(),
  disposed: false,
};

// Load saved player name
try {
  const saved = localStorage.getItem('bausteine_name');
  if (saved && dom.inputName) {
    dom.inputName.value = saved;
  }
} catch (_) {}

// Show an initial blueprint preview behind the lobby
scene.setBlueprintGuide(getBlueprintById(state.selectedBlueprintId), {
  mode: 'full',
  activeLayer: 0,
});

// ---------------------------------------------------------------------------
// Audio Helper
// ---------------------------------------------------------------------------
function playSfx(kind) {
  switch (kind) {
    case 'snap':
      audio.playSnap();
      break;
    case 'pickup':
      audio.playPickup();
      break;
    case 'rotate':
      audio.playRotate();
      break;
    case 'undo':
      audio.playUndo();
      break;
    case 'redo':
      audio.playRedo();
      break;
    case 'error':
      audio.playError();
      break;
    case 'tick':
      audio.playTick();
      break;
    case 'victory':
      audio.playVictory();
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// Lobby & Connection UI Helpers
// ---------------------------------------------------------------------------
function showLobbyError(msg) {
  if (!dom.lobbyError) return;
  if (!msg) {
    dom.lobbyError.textContent = '';
    dom.lobbyError.classList.add('hidden');
  } else {
    dom.lobbyError.textContent = msg;
    dom.lobbyError.classList.remove('hidden');
  }
}

function setConnStatus(text) {
  if (dom.connStatus) {
    dom.connStatus.textContent = text;
  }
}

function showOverlayStep(step) {
  if (step === 'none') {
    dom.lobbyOverlay.classList.add('hidden');
    dom.hud.classList.remove('hidden');
    return;
  }
  dom.lobbyOverlay.classList.remove('hidden');
  dom.hud.classList.add('hidden');
  if (step === 'connect') {
    dom.connectStep.classList.remove('hidden');
    dom.roomStep.classList.add('hidden');
  } else {
    dom.connectStep.classList.add('hidden');
    dom.roomStep.classList.remove('hidden');
  }
}

function populateBlueprintSelect() {
  if (!dom.blueprintSelect) return;
  dom.blueprintSelect.innerHTML = '';
  for (const bp of BLUEPRINTS) {
    const opt = document.createElement('option');
    opt.value = bp.id;
    opt.textContent = `${bp.name} (${bp.difficulty} · ${bp.pieces.length} Steine)`;
    dom.blueprintSelect.appendChild(opt);
  }
  dom.blueprintSelect.value = state.selectedBlueprintId;
}

function renderRoster() {
  if (!dom.rosterList || !dom.rosterCount) return;
  dom.rosterCount.textContent = String(state.roster.length);
  dom.rosterList.innerHTML = '';

  for (const p of state.roster) {
    const row = document.createElement('div');
    row.className = 'roster-row';

    const nameSpan = document.createElement('span');
    nameSpan.textContent = p.name;

    const tag = document.createElement('span');
    tag.className = 'roster-tag';
    if (p.seat === 0 && state.mode !== 'solo') {
      tag.textContent = p.seat === state.mySeat ? 'Host (Du)' : 'Host';
    } else if (p.seat === state.mySeat) {
      tag.textContent = state.mode === 'solo' ? 'Solo' : 'Du';
    } else {
      tag.textContent = `Spieler ${p.seat + 1}`;
    }

    row.appendChild(nameSpan);
    row.appendChild(tag);
    dom.rosterList.appendChild(row);
  }
}

function updateRoomControls() {
  const isHostOrSolo = state.mode === 'host' || state.mode === 'solo';
  if (dom.blueprintSelect) {
    dom.blueprintSelect.disabled = !isHostOrSolo;
    dom.blueprintSelect.value = state.selectedBlueprintId;
  }
  if (dom.btnStart) {
    dom.btnStart.disabled = !isHostOrSolo;
    dom.btnStart.textContent =
      state.mode === 'solo' ? 'Zeitfahren starten' : 'Bauwettkampf starten';
  }
  if (dom.btnCopyCode) {
    dom.btnCopyCode.disabled = state.mode === 'solo';
  }
  if (dom.btnCopyLink) {
    dom.btnCopyLink.disabled = state.mode === 'solo';
  }
  if (dom.roomHint) {
    if (state.mode === 'solo') {
      dom.roomHint.textContent =
        'Wähle einen Bauplan und starte sofort dein Zeitfahren.';
    } else if (state.mode === 'host') {
      dom.roomHint.textContent =
        'Teile den Raumcode mit Freunden (1–4 Spieler) und starte jederzeit.';
    } else {
      dom.roomHint.textContent = 'Warte darauf, dass der Host den Bauwettkampf startet...';
    }
  }
}

// ---------------------------------------------------------------------------
// Networking (Host & Guest via window.GTRoom)
// ---------------------------------------------------------------------------
function clearNetworkTimers() {
  if (state.helloTimer) {
    clearInterval(state.helloTimer);
    state.helloTimer = null;
  }
  if (state.syncTimer) {
    clearInterval(state.syncTimer);
    state.syncTimer = null;
  }
  if (state.countdownTimer) {
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }
}

function closeRoom() {
  clearNetworkTimers();
  if (state.room) {
    try {
      if (state.mode === 'guest') {
        state.room.send({ type: 'bye' });
      }
      state.room.close();
    } catch (_) {}
    state.room = null;
  }
  state.welcomed = false;
  state.roster = [];
  state.leaderboard = [];
  state.finishedBuilds.clear();
  state.roomCode = '';
  state.mode = 'none';
}

function getCompactRoster() {
  return state.roster.map((p) => ({
    seat: p.seat,
    name: p.name,
  }));
}

function getSortedScores() {
  return state.roster
    .map((p) => ({
      seat: p.seat,
      name: p.name,
      pct: p.pct || 0,
      doneMs: p.doneMs ?? null,
    }))
    .sort((a, b) => {
      if (a.doneMs !== null && b.doneMs !== null) return a.doneMs - b.doneMs;
      if (a.doneMs !== null) return -1;
      if (b.doneMs !== null) return 1;
      if (b.pct !== a.pct) return b.pct - a.pct;
      return a.seat - b.seat;
    });
}

function hostBroadcast(msg, excludePeerId = null) {
  if (state.mode !== 'host' || !state.room) return;
  for (const p of state.roster) {
    if (!p.peerId || p.peerId === excludePeerId) continue;
    state.room.send(msg, p.peerId);
  }
}

function broadcastRoster() {
  if (state.mode !== 'host') return;
  hostBroadcast({
    type: 'roster',
    blueprintId: state.selectedBlueprintId,
    roster: getCompactRoster(),
  });
}

function broadcastLeaderboard() {
  const scores = getSortedScores();
  state.leaderboard = scores;
  renderLeaderboard();
  if (state.mode === 'host') {
    hostBroadcast({ type: 'lb', scores });
  }
}

function handleHostMessage(msg) {
  const peerId = msg.from;
  if (!peerId) return;

  if (msg.type === 'hello') {
    let entry = state.roster.find((p) => p.peerId === peerId);
    if (!entry) {
      if (state.roster.length >= MAX_PLAYERS) {
        state.room.send({ type: 'full' }, peerId);
        return;
      }
      // Find lowest available seat 1..3
      const usedSeats = new Set(state.roster.map((p) => p.seat));
      let seat = 1;
      while (usedSeats.has(seat) && seat < MAX_PLAYERS) seat++;
      entry = {
        seat,
        peerId,
        name: sanitizeName(msg.name, `Spieler ${seat + 1}`),
        pct: 0,
        placedCount: 0,
        doneMs: null,
        finished: false,
      };
      state.roster.push(entry);
      state.roster.sort((a, b) => a.seat - b.seat);
    } else if (msg.name) {
      entry.name = sanitizeName(msg.name, entry.name);
    }

    state.room.send(
      {
        type: 'welcome',
        seat: entry.seat,
        blueprintId: state.selectedBlueprintId,
        roster: getCompactRoster(),
      },
      peerId
    );
    renderRoster();
    broadcastRoster();

    // If a race is already underway, catch the joining guest up immediately
    if (engine.phase === 'countdown' || engine.phase === 'building') {
      state.room.send(
        {
          type: 'start_race',
          blueprintId: state.selectedBlueprintId,
          startAtMs: state.raceStartMs,
        },
        peerId
      );
    }
    return;
  }

  const player = state.roster.find((p) => p.peerId === peerId);
  if (!player) return;

  if (msg.type === 'bye') {
    state.roster = state.roster.filter((p) => p.peerId !== peerId);
    renderRoster();
    broadcastRoster();
    if (engine.phase === 'building' || engine.phase === 'inspect') {
      broadcastLeaderboard();
    }
    return;
  }

  if (msg.type === 'prog') {
    player.pct = Math.max(0, Math.min(100, Number(msg.pct) || 0));
    player.placedCount = Math.max(0, Number(msg.placedCount) || 0);
    if (typeof msg.doneMs === 'number' && msg.doneMs >= 0) {
      player.doneMs = msg.doneMs;
      player.finished = true;
    }
    return;
  }

  if (msg.type === 'finish') {
    const doneMs =
      typeof msg.doneMs === 'number' && msg.doneMs >= 0
        ? msg.doneMs
        : Math.max(0, Date.now() - state.raceStartMs);
    player.pct = 100;
    player.doneMs = doneMs;
    player.finished = true;

    const compact = Array.isArray(msg.bricks) ? msg.bricks : [];
    state.finishedBuilds.set(player.seat, {
      seat: player.seat,
      name: player.name,
      doneMs,
      bricks: compact,
    });

    hostBroadcast(
      {
        type: 'peer_finish',
        seat: player.seat,
        name: player.name,
        doneMs,
        bricks: compact,
      },
      peerId
    );
    broadcastLeaderboard();
    refreshInspectViewerOptions();
  }
}

function handleGuestMessage(msg) {
  if (msg.type === 'full') {
    showLobbyError('Dieser Raum ist bereits voll (max. 4 Spieler).');
    closeRoom();
    showOverlayStep('connect');
    return;
  }

  if (msg.type === 'welcome') {
    state.welcomed = true;
    state.mySeat = Number(msg.seat) || 1;
    if (state.helloTimer) {
      clearInterval(state.helloTimer);
      state.helloTimer = null;
    }
    if (msg.blueprintId) {
      state.selectedBlueprintId = msg.blueprintId;
      scene.setBlueprintGuide(getBlueprintById(state.selectedBlueprintId), {
        mode: 'full',
        activeLayer: 0,
      });
    }
    if (Array.isArray(msg.roster)) {
      state.roster = msg.roster.map((p) => ({
        seat: p.seat,
        name: p.name,
        pct: 0,
        placedCount: 0,
        doneMs: null,
        finished: false,
      }));
    }
    setConnStatus('Verbunden mit Host');
    updateRoomControls();
    renderRoster();
    return;
  }

  if (msg.type === 'roster') {
    if (msg.blueprintId) {
      state.selectedBlueprintId = msg.blueprintId;
      if (dom.blueprintSelect) dom.blueprintSelect.value = msg.blueprintId;
      if (engine.phase === 'lobby') {
        scene.setBlueprintGuide(getBlueprintById(msg.blueprintId), {
          mode: 'full',
          activeLayer: 0,
        });
      }
    }
    if (Array.isArray(msg.roster)) {
      state.roster = msg.roster.map((p) => ({
        seat: p.seat,
        name: p.name,
        pct: 0,
        placedCount: 0,
        doneMs: null,
        finished: false,
      }));
      renderRoster();
    }
    return;
  }

  if (msg.type === 'bp' && msg.blueprintId) {
    state.selectedBlueprintId = msg.blueprintId;
    if (dom.blueprintSelect) dom.blueprintSelect.value = msg.blueprintId;
    if (engine.phase === 'lobby') {
      scene.setBlueprintGuide(getBlueprintById(msg.blueprintId), {
        mode: 'full',
        activeLayer: 0,
      });
    }
    return;
  }

  if (msg.type === 'start_race') {
    const bpId = msg.blueprintId || state.selectedBlueprintId;
    const startAtMs = Number(msg.startAtMs) || Date.now() + 2500;
    startRaceSequence(bpId, startAtMs);
    return;
  }

  if (msg.type === 'lb' && Array.isArray(msg.scores)) {
    state.leaderboard = msg.scores;
    renderLeaderboard();
    return;
  }

  if (msg.type === 'peer_finish') {
    const seat = Number(msg.seat);
    if (!Number.isNaN(seat)) {
      state.finishedBuilds.set(seat, {
        seat,
        name: msg.name || `Spieler ${seat + 1}`,
        doneMs: Number(msg.doneMs) || 0,
        bricks: Array.isArray(msg.bricks) ? msg.bricks : [],
      });
      refreshInspectViewerOptions();
    }
    return;
  }

  if (msg.type === 'back_lobby') {
    returnToRoomLobby();
  }
}

function enterSoloMode() {
  showLobbyError('');
  closeRoom();
  state.mode = 'solo';
  state.playerName = sanitizeName(dom.inputName?.value, 'Architekt');
  try {
    localStorage.setItem('bausteine_name', state.playerName);
  } catch (_) {}

  state.mySeat = 0;
  state.roomCode = 'SOLO';
  state.roster = [
    {
      seat: 0,
      peerId: null,
      name: state.playerName,
      pct: 0,
      placedCount: 0,
      doneMs: null,
      finished: false,
    },
  ];
  if (dom.roomCode) dom.roomCode.textContent = 'SOLO';
  setConnStatus('Lokal · Bereit');
  populateBlueprintSelect();
  updateRoomControls();
  renderRoster();
  showOverlayStep('room');
}

function createOnlineRoom() {
  showLobbyError('');
  if (typeof window.GTRoom === 'undefined') {
    showLobbyError('Netzwerk-Modul (GTRoom) konnte nicht geladen werden.');
    return;
  }
  closeRoom();

  state.mode = 'host';
  state.playerName = sanitizeName(dom.inputName?.value, 'Host');
  try {
    localStorage.setItem('bausteine_name', state.playerName);
  } catch (_) {}

  const code = generateRoomCode();
  state.roomCode = code;
  state.mySeat = 0;
  state.roster = [
    {
      seat: 0,
      peerId: null,
      name: state.playerName,
      pct: 0,
      placedCount: 0,
      doneMs: null,
      finished: false,
    },
  ];

  if (dom.roomCode) dom.roomCode.textContent = code;
  setConnStatus('Verbinde mit Relay...');
  populateBlueprintSelect();
  updateRoomControls();
  renderRoster();
  showOverlayStep('room');

  state.room = window.GTRoom.create({
    game: 'bausteine',
    code,
    isHost: true,
    onMessage: (msg) => handleHostMessage(msg),
    onStatus: (status) => {
      if (status === 'ready') setConnStatus('Raum aktiv · Bereit');
      else if (status === 'lost') setConnStatus('Verbindung unterbrochen...');
      else if (status === 'failed') setConnStatus('Kein Relay erreichbar');
    },
  });
}

function joinOnlineRoom() {
  showLobbyError('');
  if (typeof window.GTRoom === 'undefined') {
    showLobbyError('Netzwerk-Modul (GTRoom) konnte nicht geladen werden.');
    return;
  }

  const rawCode = String(dom.inputCode?.value || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (rawCode.length < 4) {
    showLobbyError('Bitte gib einen gültigen Raumcode ein (z.B. ABCDE).');
    return;
  }

  closeRoom();
  state.mode = 'guest';
  state.playerName = sanitizeName(dom.inputName?.value, 'Gast');
  try {
    localStorage.setItem('bausteine_name', state.playerName);
  } catch (_) {}

  state.roomCode = rawCode;
  state.welcomed = false;
  state.roster = [];

  if (dom.roomCode) dom.roomCode.textContent = rawCode;
  setConnStatus('Suche Host...');
  populateBlueprintSelect();
  updateRoomControls();
  renderRoster();
  showOverlayStep('room');

  state.room = window.GTRoom.create({
    game: 'bausteine',
    code: rawCode,
    isHost: false,
    onMessage: (msg) => handleGuestMessage(msg),
    onStatus: (status) => {
      if (status === 'ready') {
        setConnStatus('Relay bereit · Warte auf Host...');
        if (!state.welcomed) {
          state.room?.send({ type: 'hello', name: state.playerName });
        }
      } else if (status === 'linked') {
        setConnStatus('Verbunden mit Host');
      } else if (status === 'lost') {
        setConnStatus('Verbindung unterbrochen...');
      } else if (status === 'failed') {
        setConnStatus('Host nicht erreichbar');
      }
    },
  });

  state.helloTimer = setInterval(() => {
    if (state.welcomed || !state.room) {
      clearInterval(state.helloTimer);
      state.helloTimer = null;
      return;
    }
    state.room.send({ type: 'hello', name: state.playerName });
  }, HELLO_INTERVAL_MS);
}

// ---------------------------------------------------------------------------
// Race Flow: Countdown -> Building -> Post-Build Inspection
// ---------------------------------------------------------------------------
function startRaceFromLobby() {
  const bpId = dom.blueprintSelect?.value || state.selectedBlueprintId;
  state.selectedBlueprintId = bpId;

  if (state.mode === 'solo') {
    startRaceSequence(bpId, Date.now() + 1800);
    return;
  }

  if (state.mode === 'host') {
    const startAtMs = Date.now() + 3200;
    hostBroadcast({
      type: 'start_race',
      blueprintId: bpId,
      startAtMs,
    });
    startRaceSequence(bpId, startAtMs);
  }
}

function startRaceSequence(blueprintId, startAtMs) {
  if (state.countdownTimer) {
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }
  if (state.syncTimer) {
    clearInterval(state.syncTimer);
    state.syncTimer = null;
  }

  state.selectedBlueprintId = blueprintId;
  state.raceStartMs = startAtMs;
  state.myDoneMs = null;
  state.lastSentPct = -1;
  state.lastSentPlaced = -1;
  state.finishedBuilds.clear();
  state.inspectTarget = 'self';
  state.inspectExplode = 0;
  state.inspectMaxLayer = 99;

  for (const p of state.roster) {
    p.pct = 0;
    p.placedCount = 0;
    p.doneMs = null;
    p.finished = false;
  }

  const bp = engine.loadBlueprint(blueprintId);
  engine.setPhase('countdown');
  interaction.setEnabled(false);

  // Reset UI visibility
  showOverlayStep('none');
  dom.inspectBar.classList.add('hidden');
  if (hudBottomEl) hudBottomEl.classList.remove('hidden');
  if (hudToolsEl) hudToolsEl.classList.remove('hidden');

  if (dom.hudBlueprintName) dom.hudBlueprintName.textContent = bp.name;
  if (dom.hudTimer) dom.hudTimer.textContent = '00:00.0';
  if (dom.hudProgress) dom.hudProgress.textContent = '0%';

  // Reset 3D scene & camera
  scene.syncBricks([], { explode: 0, maxLayer: 99 });
  scene.setGhost(null);
  scene.setSelectedBrick(null);
  updateBlueprintGuideVisual();
  loadPreviewBlueprint(bp);
  cameraCtrl.reset();
  renderPartsTray();
  updateHistoryButtons();

  if (state.mode !== 'solo') {
    state.leaderboard = getSortedScores();
    renderLeaderboard();
  } else if (dom.hudLeaderboard) {
    dom.hudLeaderboard.innerHTML = '';
  }

  // Synchronized countdown
  state.lastCountdownNum = null;
  const tickCountdown = () => {
    const remaining = state.raceStartMs - Date.now();
    if (remaining <= 0) {
      clearInterval(state.countdownTimer);
      state.countdownTimer = null;
      beginBuildingPhase();
      return;
    }
    const sec = Math.ceil(remaining / 1000);
    if (sec !== state.lastCountdownNum) {
      state.lastCountdownNum = sec;
      if (dom.countdownBanner) {
        dom.countdownBanner.textContent = String(sec);
        dom.countdownBanner.classList.remove('hidden');
      }
      playSfx('tick');
    }
  };

  tickCountdown();
  state.countdownTimer = setInterval(tickCountdown, 80);
}

function beginBuildingPhase() {
  engine.setPhase('building');
  engine.startedAt = Date.now();
  state.raceStartMs = Date.now();
  interaction.setEnabled(true);

  if (dom.countdownBanner) {
    dom.countdownBanner.textContent = 'LOS!';
    dom.countdownBanner.classList.remove('hidden');
    setTimeout(() => {
      if (dom.countdownBanner) dom.countdownBanner.classList.add('hidden');
    }, 650);
  }
  playSfx('snap');

  // Start throttled 400ms multiplayer progress / leaderboard sync
  if (state.mode === 'guest' || state.mode === 'host') {
    state.syncTimer = setInterval(syncMultiplayerTick, PROGRESS_INTERVAL_MS);
  }
}

function syncMultiplayerTick() {
  if (engine.phase !== 'building' && engine.phase !== 'inspect') return;

  if (state.mode === 'guest' && state.room) {
    const prog = engine.computeProgress();
    if (
      prog.pct !== state.lastSentPct ||
      prog.placedCount !== state.lastSentPlaced
    ) {
      state.lastSentPct = prog.pct;
      state.lastSentPlaced = prog.placedCount;
      state.room.send({
        type: 'prog',
        pct: prog.pct,
        placedCount: prog.placedCount,
        doneMs: state.myDoneMs,
      });
    }
  } else if (state.mode === 'host') {
    const me = state.roster.find((p) => p.seat === 0);
    if (me) {
      const prog = engine.computeProgress();
      me.pct = state.myDoneMs !== null ? 100 : prog.pct;
      me.placedCount = prog.placedCount;
      me.doneMs = state.myDoneMs;
      me.finished = state.myDoneMs !== null;
    }
    broadcastLeaderboard();
  }
}

// ---------------------------------------------------------------------------
// Build Mutations, Parts Tray, Guide & Completion
// ---------------------------------------------------------------------------
function computeActiveGuideLayer() {
  const bp = engine.blueprint;
  if (!bp) return 0;

  const bricks = engine.getBricks();
  const occupiedByLayer = new Map();
  for (const b of bricks) {
    occupiedByLayer.set(b.y, (occupiedByLayer.get(b.y) || 0) + 1);
  }

  const targetByLayer = new Map();
  let maxY = 0;
  for (const p of bp.pieces) {
    targetByLayer.set(p.y, (targetByLayer.get(p.y) || 0) + 1);
    if (p.y > maxY) maxY = p.y;
  }

  for (let y = 0; y <= maxY; y++) {
    if ((occupiedByLayer.get(y) || 0) < (targetByLayer.get(y) || 0)) {
      return y;
    }
  }
  return maxY;
}

function updateBlueprintGuideVisual() {
  if (!engine.blueprint) return;
  const activeLayer =
    state.guideMode === 'layer' ? computeActiveGuideLayer() : 0;
  scene.setBlueprintGuide(engine.blueprint, {
    mode: state.guideMode,
    activeLayer,
  });

  if (dom.btnGuideMode) {
    const label = dom.btnGuideMode.querySelector('.tool-label');
    if (label) {
      if (state.guideMode === 'full') label.textContent = 'Plan: Voll';
      else if (state.guideMode === 'layer') label.textContent = 'Plan: Ebene';
      else label.textContent = 'Plan: Aus';
    }
  }
}

function renderPartsTray() {
  if (!dom.partsTray || !engine.blueprint) return;
  const items = getBlueprintTrayItems(engine.blueprint);
  const placed = engine.getBricks();

  const placedCounts = new Map();
  for (const b of placed) {
    const key = `${b.type}|${String(b.color).toLowerCase()}`;
    placedCounts.set(key, (placedCounts.get(key) || 0) + 1);
  }

  dom.partsTray.innerHTML = '';

  for (const item of items) {
    const key = `${item.type}|${String(item.color).toLowerCase()}`;
    const used = placedCounts.get(key) || 0;
    const remaining = Math.max(0, item.count - used);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'tray-item' + (remaining === 0 ? ' depleted' : '');
    btn.title = `${BRICK_TYPES[item.type]?.label || item.type} Baustein ziehen`;

    const swatch = document.createElement('span');
    swatch.className = 'tray-swatch';
    swatch.style.background = item.color;

    const label = document.createElement('span');
    label.className = 'tray-label';
    label.textContent = BRICK_TYPES[item.type]?.label || item.type;

    const count = document.createElement('span');
    count.className = 'tray-count';
    count.textContent = remaining > 0 ? `${remaining}×` : '✓';

    btn.appendChild(swatch);
    btn.appendChild(label);
    btn.appendChild(count);

    btn.addEventListener('pointerdown', (e) => {
      if (engine.phase !== 'building') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.preventDefault();
      interaction.startSpawnDrag(item.type, item.color, e);
    });

    dom.partsTray.appendChild(btn);
  }
}

function updateHistoryButtons() {
  if (dom.btnUndo) dom.btnUndo.disabled = !engine.history.canUndo();
  if (dom.btnRedo) dom.btnRedo.disabled = !engine.history.canRedo();
}

function renderLeaderboard() {
  if (!dom.hudLeaderboard) return;
  if (state.mode === 'solo' || state.leaderboard.length === 0) {
    dom.hudLeaderboard.innerHTML = '';
    return;
  }

  dom.hudLeaderboard.innerHTML = '';
  for (let i = 0; i < state.leaderboard.length; i++) {
    const entry = state.leaderboard[i];
    const row = document.createElement('div');
    row.className = 'lb-row';
    if (entry.seat === state.mySeat) row.classList.add('me');
    if (entry.doneMs !== null && entry.doneMs !== undefined) row.classList.add('done');

    const name = document.createElement('span');
    name.className = 'lb-name';
    name.textContent = `${i + 1}. ${entry.name}`;

    const pct = document.createElement('span');
    pct.className = 'lb-pct';
    pct.textContent =
      entry.doneMs !== null && entry.doneMs !== undefined
        ? formatTime(entry.doneMs)
        : `${entry.pct}%`;

    row.appendChild(name);
    row.appendChild(pct);
    dom.hudLeaderboard.appendChild(row);
  }
}

function handleBuildMutation() {
  const bricks = engine.getBricks();
  scene.syncBricks(bricks, { explode: 0, maxLayer: 99 });
  renderPartsTray();
  updateHistoryButtons();

  if (state.guideMode === 'layer') {
    updateBlueprintGuideVisual();
  }

  const prog = engine.computeProgress();
  if (dom.hudProgress) {
    dom.hudProgress.textContent = `${prog.pct}%`;
  }

  if (engine.phase === 'building' && prog.complete) {
    handleBuildComplete();
  }
}

function handleBuildComplete() {
  const doneMs = Math.max(0, Date.now() - state.raceStartMs);
  state.myDoneMs = doneMs;
  if (dom.hudTimer) dom.hudTimer.textContent = formatTime(doneMs);
  if (dom.hudProgress) dom.hudProgress.textContent = '100%';

  playSfx('victory');

  const compactBricks = engine.getCompactBricks();
  state.finishedBuilds.set(state.mySeat, {
    seat: state.mySeat,
    name: state.playerName,
    doneMs,
    bricks: compactBricks,
  });

  if (state.mode === 'guest' && state.room) {
    state.room.send({
      type: 'prog',
      pct: 100,
      placedCount: compactBricks.length,
      doneMs,
    });
    state.room.send({
      type: 'finish',
      doneMs,
      bricks: compactBricks,
    });
  } else if (state.mode === 'host') {
    const me = state.roster.find((p) => p.seat === 0);
    if (me) {
      me.pct = 100;
      me.placedCount = compactBricks.length;
      me.doneMs = doneMs;
      me.finished = true;
    }
    hostBroadcast({
      type: 'peer_finish',
      seat: 0,
      name: state.playerName,
      doneMs,
      bricks: compactBricks,
    });
    broadcastLeaderboard();
  }

  enterInspectionMode(doneMs);
}

// ---------------------------------------------------------------------------
// Post-Build Inspection Mode
// ---------------------------------------------------------------------------
function enterInspectionMode(doneMs) {
  engine.setPhase('inspect');
  interaction.setEnabled(false);
  scene.setGhost(null);
  scene.setSelectedBrick(null);
  scene.setBlueprintGuide(null, { mode: 'off' });

  if (hudBottomEl) hudBottomEl.classList.add('hidden');
  if (hudToolsEl) hudToolsEl.classList.add('hidden');
  dom.inspectBar.classList.remove('hidden');

  const bpName = engine.blueprint ? engine.blueprint.name : 'Modell';
  if (dom.inspectTitle) {
    dom.inspectTitle.textContent = `${bpName} fertig in ${formatTime(doneMs)}!`;
  }

  if (dom.btnNextRound) {
    if (state.mode === 'guest') {
      dom.btnNextRound.disabled = true;
      dom.btnNextRound.textContent = 'Warte auf Host...';
    } else {
      dom.btnNextRound.disabled = false;
      dom.btnNextRound.textContent = 'Nächste Runde';
    }
  }

  state.inspectTarget = 'self';
  state.inspectExplode = 0;

  const myBricks = engine.getBricks();
  const maxLayerIdx = Math.max(0, getMaxLayerIndex(myBricks));
  state.inspectMaxLayer = maxLayerIdx;

  if (dom.inspectExplode) dom.inspectExplode.value = '0';
  if (dom.inspectLayer) {
    dom.inspectLayer.min = '1';
    dom.inspectLayer.max = String(maxLayerIdx + 1);
    dom.inspectLayer.value = String(maxLayerIdx + 1);
  }

  refreshInspectViewerOptions();
  applyInspectionView();
  cameraCtrl.frameBounds(0, (maxLayerIdx + 1) * BRICK_H);
}

function refreshInspectViewerOptions() {
  if (!dom.inspectViewerSelect) return;
  const prev = state.inspectTarget;
  dom.inspectViewerSelect.innerHTML = '';

  const optSelf = document.createElement('option');
  optSelf.value = 'self';
  optSelf.textContent = 'Mein Modell';
  dom.inspectViewerSelect.appendChild(optSelf);

  const optSol = document.createElement('option');
  optSol.value = 'solution';
  optSol.textContent = 'Bauplan-Lösung';
  dom.inspectViewerSelect.appendChild(optSol);

  for (const [seat, entry] of state.finishedBuilds.entries()) {
    if (seat === state.mySeat) continue;
    const opt = document.createElement('option');
    opt.value = `seat:${seat}`;
    opt.textContent = `${entry.name} (${formatTime(entry.doneMs)})`;
    dom.inspectViewerSelect.appendChild(opt);
  }

  const exists = Array.from(dom.inspectViewerSelect.options).some(
    (o) => o.value === prev
  );
  dom.inspectViewerSelect.value = exists ? prev : 'self';
  state.inspectTarget = dom.inspectViewerSelect.value;
}

function getInspectedBricks() {
  if (state.inspectTarget === 'solution') {
    return blueprintToRenderBricks(engine.blueprint);
  }
  if (state.inspectTarget.startsWith('seat:')) {
    const seat = Number(state.inspectTarget.slice(5));
    const entry = state.finishedBuilds.get(seat);
    if (entry) return compactToRenderBricks(entry.bricks);
  }
  return engine.getBricks();
}

function applyInspectionView() {
  if (engine.phase !== 'inspect') return;
  const bricks = getInspectedBricks();
  const maxLayerIdx = Math.max(0, getMaxLayerIndex(bricks));

  if (dom.inspectLayer) {
    const newMax = String(maxLayerIdx + 1);
    if (dom.inspectLayer.max !== newMax) {
      dom.inspectLayer.max = newMax;
      if (Number(dom.inspectLayer.value) > maxLayerIdx + 1) {
        dom.inspectLayer.value = newMax;
      }
    }
    state.inspectMaxLayer = Math.max(0, Number(dom.inspectLayer.value) - 1);
  }

  scene.syncBricks(bricks, {
    explode: state.inspectExplode,
    maxLayer: state.inspectMaxLayer,
  });
}

function returnToRoomLobby() {
  if (state.countdownTimer) {
    clearInterval(state.countdownTimer);
    state.countdownTimer = null;
  }
  if (state.syncTimer) {
    clearInterval(state.syncTimer);
    state.syncTimer = null;
  }

  engine.setPhase('lobby');
  interaction.setEnabled(false);
  scene.setGhost(null);
  scene.setSelectedBrick(null);
  scene.syncBricks([], { explode: 0, maxLayer: 99 });
  scene.setBlueprintGuide(getBlueprintById(state.selectedBlueprintId), {
    mode: 'full',
    activeLayer: 0,
  });

  if (dom.countdownBanner) dom.countdownBanner.classList.add('hidden');
  dom.inspectBar.classList.add('hidden');
  updateRoomControls();
  renderRoster();
  showOverlayStep(state.mode === 'none' ? 'connect' : 'room');
}

function startNextRound() {
  const idx = BLUEPRINTS.findIndex((b) => b.id === state.selectedBlueprintId);
  const nextBp = BLUEPRINTS[(idx + 1) % BLUEPRINTS.length];
  state.selectedBlueprintId = nextBp.id;
  if (dom.blueprintSelect) dom.blueprintSelect.value = nextBp.id;

  if (state.mode === 'solo') {
    startRaceSequence(nextBp.id, Date.now() + 1800);
  } else if (state.mode === 'host') {
    const startAtMs = Date.now() + 3200;
    hostBroadcast({
      type: 'start_race',
      blueprintId: nextBp.id,
      startAtMs,
    });
    startRaceSequence(nextBp.id, startAtMs);
  }
}

// ---------------------------------------------------------------------------
// Actions: Undo / Redo / Rotate / Delete / Guide
// ---------------------------------------------------------------------------
function doUndo() {
  if (engine.phase !== 'building') return;
  const res = engine.undo();
  if (res.changed) {
    playSfx('undo');
    handleBuildMutation();
  }
}

function doRedo() {
  if (engine.phase !== 'building') return;
  const res = engine.redo();
  if (res.changed) {
    playSfx('redo');
    handleBuildMutation();
  }
}

function cycleGuideMode() {
  if (state.guideMode === 'full') state.guideMode = 'layer';
  else if (state.guideMode === 'layer') state.guideMode = 'off';
  else state.guideMode = 'full';
  updateBlueprintGuideVisual();
}

// ---------------------------------------------------------------------------
// Event Wiring
// ---------------------------------------------------------------------------
dom.btnSolo?.addEventListener('click', () => enterSoloMode());
dom.btnCreate?.addEventListener('click', () => createOnlineRoom());
dom.btnJoin?.addEventListener('click', () => joinOnlineRoom());

dom.inputCode?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinOnlineRoom();
});

dom.btnCopyCode?.addEventListener('click', () => {
  if (!state.roomCode || state.roomCode === 'SOLO') return;
  if (window.GTMenu?.copyText) {
    window.GTMenu.copyText(state.roomCode, dom.btnCopyCode, 'Kopiert!');
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(state.roomCode).catch(() => {});
  }
});

dom.blueprintSelect?.addEventListener('change', () => {
  state.selectedBlueprintId = dom.blueprintSelect.value;
  scene.setBlueprintGuide(getBlueprintById(state.selectedBlueprintId), {
    mode: 'full',
    activeLayer: 0,
  });
  if (state.mode === 'host') {
    hostBroadcast({ type: 'bp', blueprintId: state.selectedBlueprintId });
  }
});

dom.btnStart?.addEventListener('click', () => startRaceFromLobby());

dom.btnLeave?.addEventListener('click', () => {
  closeRoom();
  showOverlayStep('connect');
});

dom.btnMenu?.addEventListener('click', () => {
  if (state.mode === 'host') {
    hostBroadcast({ type: 'back_lobby' });
  }
  returnToRoomLobby();
});

dom.btnMute?.addEventListener('click', () => {
  const muted = audio.toggleMute();
  dom.btnMute.textContent = muted ? '🔇' : '🔊';
});

dom.btnUndo?.addEventListener('click', () => doUndo());
dom.btnRedo?.addEventListener('click', () => doRedo());
dom.btnCycleStud?.addEventListener('click', () => {
  if (engine.phase === 'building') interaction.cycleAnchor(1);
});
dom.btnRotate?.addEventListener('click', () => {
  if (engine.phase === 'building') interaction.rotateHeld(90);
});
dom.btnGuideMode?.addEventListener('click', () => cycleGuideMode());
dom.btnResetCam?.addEventListener('click', () => cameraCtrl.reset());
dom.btnPreviewExplode?.addEventListener('click', (e) => {
  e.stopPropagation();
  togglePreviewExplode();
});
dom.btnPreviewExpand?.addEventListener('click', (e) => {
  e.stopPropagation();
  togglePreviewExpand();
});

// Inspection controls
dom.inspectExplode?.addEventListener('input', () => {
  state.inspectExplode = Number(dom.inspectExplode.value) / 100;
  applyInspectionView();
});

dom.inspectLayer?.addEventListener('input', () => {
  state.inspectMaxLayer = Math.max(0, Number(dom.inspectLayer.value) - 1);
  applyInspectionView();
});

dom.inspectViewerSelect?.addEventListener('change', () => {
  state.inspectTarget = dom.inspectViewerSelect.value;
  applyInspectionView();
});

dom.btnNextRound?.addEventListener('click', () => startNextRound());

dom.btnBackLobby?.addEventListener('click', () => {
  if (state.mode === 'host') {
    hostBroadcast({ type: 'back_lobby' });
  }
  returnToRoomLobby();
});

// Keyboard shortcuts
function onKeyDown(e) {
  if (isTypingTarget(e.target)) return;
  if (engine.phase !== 'building') return;

  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === 'z') {
    e.preventDefault();
    if (e.shiftKey) doRedo();
    else doUndo();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && key === 'y') {
    e.preventDefault();
    doRedo();
    return;
  }

  if (key === 'z' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    doUndo();
  } else if (key === 'y' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    doRedo();
  } else if (e.key === 'Tab') {
    if (interaction.isHolding()) {
      e.preventDefault();
      interaction.cycleAnchor(e.shiftKey ? -1 : 1);
    }
  } else if (interaction.isHolding() && !e.ctrlKey && !e.metaKey && !e.altKey && (e.code === 'KeyW' || e.code === 'KeyS' || e.code === 'KeyA' || e.code === 'KeyD')) {
    // Mars First Logistics-style WASD brick control while holding a brick:
    // W / S cycles through all lock-in studs; A / D rotates -90° / +90° in all 4 directions around the locked stud!
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === 'KeyW') interaction.cycleAnchor(1);
    else if (e.code === 'KeyS') interaction.cycleAnchor(-1);
    else if (e.code === 'KeyA') interaction.rotateHeld(-90);
    else if (e.code === 'KeyD') interaction.rotateHeld(90);
  } else if (key === 'r' && !e.ctrlKey && !e.metaKey && !e.altKey) {
    e.preventDefault();
    if (e.repeat) return;
    interaction.rotateHeld(90);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    interaction.cancelOrDeleteHeld();
  } else if (e.key === 'Escape') {
    if (previewExpanded) {
      togglePreviewExpand();
    } else if (interaction._drag) {
      interaction._drag = null;
      scene.setGhost(null);
    }
  }
}

window.addEventListener('keydown', onKeyDown);

// Resize & clean pagehide disposal
function onResize() {
  scene.resize();
  previewScene?.resize();
}

function disposeAll() {
  if (state.disposed) return;
  state.disposed = true;
  if (state.rafId) cancelAnimationFrame(state.rafId);
  closeRoom();
  window.removeEventListener('keydown', onKeyDown);
  window.removeEventListener('resize', onResize);
  interaction.dispose();
  cameraCtrl.dispose();
  scene.dispose();
  previewCam?.dispose();
  previewScene?.dispose();
}

window.addEventListener('resize', onResize);
window.addEventListener('pagehide', disposeAll);

// ---------------------------------------------------------------------------
// Main Render Loop
// ---------------------------------------------------------------------------
function animate(now) {
  if (state.disposed) return;
  state.rafId = requestAnimationFrame(animate);

  const dt = Math.min(0.05, Math.max(0.001, (now - state.lastFrameTime) / 1000));
  state.lastFrameTime = now;

  if (engine.phase === 'building' && dom.hudTimer) {
    dom.hudTimer.textContent = formatTime(Date.now() - state.raceStartMs);
  }

  cameraCtrl.update(dt);
  scene.render();

  if (previewScene && dom.hud && !dom.hud.classList.contains('hidden')) {
    if (Math.abs(previewExplodeTarget - previewExplodeCurrent) > 0.002) {
      previewExplodeCurrent += (previewExplodeTarget - previewExplodeCurrent) * Math.min(1, dt * 7.5);
      if (Math.abs(previewExplodeTarget - previewExplodeCurrent) <= 0.003) {
        previewExplodeCurrent = previewExplodeTarget;
      }
      previewScene.syncBricks(previewSolutionBricks, { explode: previewExplodeCurrent, maxLayer: 99 });
    }
    previewCam?.update(dt);
    previewScene.render();
  }
}

populateBlueprintSelect();
state.rafId = requestAnimationFrame(animate);
