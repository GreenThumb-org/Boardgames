// 3D Vier Gewinnt – Game Orchestration (Solo AI, Local 2P, Online 2P & Live 3D Lobby)

import {
  SIZE,
  EMPTY,
  LIGHT,
  DARK,
  createInitialState,
  getPegHeight,
  canDrop,
  applyDrop,
  undoLastMove
} from './engine.js';
import { AI_LEVELS, chooseAiMove } from './ai.js';
import { VierGewinntScene } from './scene.js?v=20261222b';
import { WoodAudio } from './audio.js';
import { VierGewinntNetClient, generateRoomCode } from './net.js';

const COLS = ['A', 'B', 'C', 'D'];
const AI_DELAY_MS = 480;
const WIN_AUDIO_DELAY_MS = 340;
const END_MODAL_DELAY_MS = 520;
const NAME_STORAGE_KEY = 'gt_vg3d_name';
const DIFF_STORAGE_KEY = 'gt_vg3d_diff';

// ---------- DOM ----------
const canvas = document.getElementById('game-canvas');
const lobbyOverlay = document.getElementById('lobby-overlay');
const hud = document.getElementById('hud');

const screens = {
  menu: document.getElementById('screen-menu'),
  host: document.getElementById('screen-host'),
  solo: document.getElementById('screen-solo'),
  wait: document.getElementById('screen-wait'),
  join: document.getElementById('screen-join')
};

const inputName = document.getElementById('input-name');
const btnHost = document.getElementById('btn-host');
const btnJoin = document.getElementById('btn-join');
const btnSolo = document.getElementById('btn-solo');
const btnLocal = document.getElementById('btn-local');

const soloDiffButtons = Array.from(document.querySelectorAll('#solo-diff-group [data-diff]'));
const hostCodeEl = document.getElementById('host-code');
const copyCodeBtn = document.getElementById('copy-code');
const waitStatusEl = document.getElementById('wait-status');
const joinCodeInput = document.getElementById('join-code');
const joinGoBtn = document.getElementById('join-go');
const joinErrorEl = document.getElementById('join-error');

const hudTurnDot = document.getElementById('hud-turn-dot');
const hudTurnName = document.getElementById('hud-turn-name');
const hudTurnSub = document.getElementById('hud-turn-sub');
const hudMoveCount = document.getElementById('hud-move-count');
const hudHover = document.getElementById('hud-hover');

const btnExplode = document.getElementById('btn-explode');
const btnCamIso = document.getElementById('btn-cam-iso');
const btnCamTop = document.getElementById('btn-cam-top');
const btnCamReset = document.getElementById('btn-cam-reset');
const btnUndo = document.getElementById('btn-undo');
const undoSep = document.getElementById('undo-sep');
const btnMute = document.getElementById('btn-mute');
const btnRematch = document.getElementById('btn-rematch');

const endModal = document.getElementById('end-modal');
const endBadge = document.getElementById('end-badge');
const endTitle = document.getElementById('end-title');
const endReason = document.getElementById('end-reason');
const endStats = document.getElementById('end-stats');
const endRematch = document.getElementById('end-rematch');
const endInspect = document.getElementById('end-inspect');

// ---------- Audio & State ----------
const audio = new WoodAudio();

let mode = 'lobby'; // 'lobby' | 'solo' | 'local' | 'online'
let mySide = LIGHT; // LIGHT | DARK
let aiDifficulty = loadDifficulty();
let names = { [LIGHT]: 'Naturholz', [DARK]: 'Ebenholz' };
let gameState = createPreviewState();
let net = null;
let aiTimer = null;
let winTimer = null;
let endModalTimer = null;
let matchToken = 0;
let exploded = false;
let activeCamPreset = 'iso';
let lastHoveredPegKey = null;
let peerLeft = false;

inputName.value = localStorage.getItem(NAME_STORAGE_KEY) || '';
syncDifficultyButtons();

// ---------- 3D Scene ----------
const scene = new VierGewinntScene(canvas, {
  onPegClick: (a, b) => {
    const peg = parsePegArgs(a, b);
    if (!peg) return;
    handlePegClick(peg.x, peg.z);
  },
  onPegHover: (a, b) => {
    const peg = parsePegArgs(a, b);
    handlePegHover(peg);
  }
});

// Show decorative wooden board immediately behind the lobby
scene.syncState(gameState, { animateLastMove: false, interactive: false });

// ---------- Helpers ----------
function loadDifficulty() {
  const saved = localStorage.getItem(DIFF_STORAGE_KEY);
  return saved && AI_LEVELS[saved] ? saved : 'medium';
}

function getMyName() {
  const n = (inputName.value || '').trim().slice(0, 14) || 'Spieler';
  localStorage.setItem(NAME_STORAGE_KEY, n);
  return n;
}

function sideToPlayer(side) {
  return side === 'dark' ? DARK : LIGHT;
}

function playerToSide(player) {
  return player === DARK ? 'dark' : 'light';
}

function woodLabel(player) {
  return player === DARK ? 'Ebenholz' : 'Naturholz';
}

function parsePegArgs(x, z) {
  if (x === null || x === undefined) return null;
  if (Number.isInteger(x) && Number.isInteger(z)) return { x, z };
  if (typeof x === 'object' && Number.isInteger(x.x) && Number.isInteger(x.z)) {
    return { x: x.x, z: x.z };
  }
  return null;
}

function createPreviewState() {
  // Balanced decorative arrangement showcasing depth across all 4×4 pegs (no winner)
  const drops = [
    [1, 1], [2, 2],
    [1, 2], [2, 1],
    [1, 1], [1, 2],
    [0, 3], [2, 2],
    [3, 0], [1, 1],
    [2, 1]
  ];
  let st = createInitialState();
  for (const [x, z] of drops) {
    const next = applyDrop(st, x, z);
    if (next && !next.winner && !next.draw) st = next;
  }
  return st;
}

function clearTimers() {
  clearTimeout(aiTimer);
  clearTimeout(winTimer);
  clearTimeout(endModalTimer);
  aiTimer = null;
  winTimer = null;
  endModalTimer = null;
}

function closeNet() {
  clearTimers();
  if (net) {
    net.close();
    net = null;
  }
}

function showScreen(name) {
  Object.entries(screens).forEach(([key, el]) => {
    el.classList.toggle('active', key === name);
  });
}

function setExplodeState(next) {
  exploded = Boolean(next);
  scene.setExplode(exploded);
  btnExplode.classList.toggle('active', exploded);
  btnExplode.setAttribute('aria-pressed', String(exploded));
}

function setCamPreset(preset) {
  activeCamPreset = preset;
  btnCamIso.classList.toggle('active', preset === 'iso');
  btnCamTop.classList.toggle('active', preset === 'top');
  if (preset === 'iso') {
    scene.setCameraPreset('iso');
  } else if (preset === 'top') {
    scene.setCameraPreset('top');
  }
}

function resetCameraView() {
  activeCamPreset = 'iso';
  btnCamIso.classList.add('active');
  btnCamTop.classList.remove('active');
  scene.resetCamera();
}

function canLocalAct() {
  if (mode === 'lobby') return false;
  if (gameState.winner || gameState.draw) return false;
  if (mode === 'local') return true;
  return gameState.turn === mySide;
}

function syncDifficultyButtons() {
  for (const btn of soloDiffButtons) {
    const active = btn.dataset.diff === aiDifficulty;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  }
}

function describeWinLine(winLine) {
  if (!Array.isArray(winLine) || winLine.length < 4) {
    return 'Vier Kugeln in einer geraden Linie.';
  }
  const [a, , , d] = winLine;
  const dx = Math.abs(d[0] - a[0]);
  const dy = Math.abs(d[1] - a[1]);
  const dz = Math.abs(d[2] - a[2]);

  if (dx === 0 && dz === 0 && dy > 0) {
    return `Senkrechte Viererreihe auf Stab ${COLS[a[0]]}${a[2] + 1}.`;
  }
  if (dx > 0 && dy > 0 && dz > 0) {
    return 'Spektakuläre 3D-Raumdiagonale quer durch alle 4 Ebenen!';
  }
  if (dx > 0 && dz > 0 && dy === 0) {
    return `Diagonale Viererreihe auf Ebene ${a[1] + 1}.`;
  }
  if ((dx > 0 || dz > 0) && dy > 0) {
    return 'Räumliche Diagonale schräg über alle 4 Ebenen.';
  }
  if (dx > 0 && dy === 0 && dz === 0) {
    return `Waagerechte Reihe auf Ebene ${a[1] + 1}.`;
  }
  return `Tiefenreihe auf Ebene ${a[1] + 1}.`;
}

// ---------- HUD ----------
function updateHoverPill(peg) {
  if (mode === 'lobby') return;
  if (!peg) {
    lastHoveredPegKey = null;
    canvas.classList.remove('is-hovering-peg');
    hudHover.classList.add('is-idle');
    hudHover.textContent = gameState.winner || gameState.draw ? '3D-Ansicht drehen' : 'Stab wählen';
    return;
  }

  const { x, z } = peg;
  const height = getPegHeight(gameState, x, z);
  const label = `Stab ${COLS[x]}${z + 1}`;
  const valid = canLocalAct() && canDrop(gameState, x, z);
  canvas.classList.toggle('is-hovering-peg', valid);

  if (height >= SIZE) {
    hudHover.classList.add('is-idle');
    hudHover.textContent = `${label} · Voll`;
  } else {
    hudHover.classList.toggle('is-idle', !valid);
    hudHover.textContent = `${label} · Ebene ${height + 1}`;
  }

  const key = `${x},${z}`;
  if (key !== lastHoveredPegKey) {
    lastHoveredPegKey = key;
    if (valid) {
      audio.playHover();
    }
  }
}

function updateHud() {
  const isOnline = mode === 'online';
  btnUndo.classList.toggle('hidden', isOnline);
  undoSep.classList.toggle('hidden', isOnline);
  btnUndo.disabled = isOnline || !gameState.history || gameState.history.length === 0;

  hudMoveCount.textContent = `Zug ${gameState.moveCount}`;

  if (gameState.winner) {
    const winSide = playerToSide(gameState.winner);
    hudTurnDot.className = `bead-dot ${winSide}`;
    hudTurnName.textContent = `${names[gameState.winner]} gewinnt!`;
    hudTurnSub.textContent = woodLabel(gameState.winner);
    return;
  }

  if (gameState.draw) {
    hudTurnDot.className = 'bead-dot split';
    hudTurnName.textContent = 'Unentschieden';
    hudTurnSub.textContent = 'Alle 64 Plätze belegt';
    return;
  }

  const activePlayer = gameState.turn;
  const activeSide = playerToSide(activePlayer);
  hudTurnDot.className = `bead-dot ${activeSide}`;
  hudTurnName.textContent = `${names[activePlayer]} (${woodLabel(activePlayer)})`;

  if (peerLeft && isOnline) {
    hudTurnSub.textContent = 'Gegner hat verlassen';
  } else if (mode === 'solo' && activePlayer !== mySide) {
    hudTurnSub.textContent = 'KI überlegt…';
  } else if (isOnline && activePlayer !== mySide) {
    hudTurnSub.textContent = 'Warte auf Gegner…';
  } else {
    hudTurnSub.textContent = 'Stab anklicken';
  }
}

// ---------- Game Flow ----------
function startMatch({ nextMode, side, playerNames }) {
  matchToken += 1;
  clearTimers();
  mode = nextMode;
  mySide = side || LIGHT;
  peerLeft = false;
  names = playerNames || { [LIGHT]: 'Naturholz', [DARK]: 'Ebenholz' };
  gameState = createInitialState();
  lastHoveredPegKey = null;

  lobbyOverlay.classList.add('hidden');
  endModal.classList.add('hidden');
  hud.classList.remove('hidden');

  setExplodeState(false);
  resetCameraView();
  updateHoverPill(null);
  updateHud();
  scene.syncState(gameState, { animateLastMove: false, interactive: canLocalAct() });

  maybeScheduleAi();
}

function leaveToMenu() {
  matchToken += 1;
  closeNet();
  mode = 'lobby';
  peerLeft = false;
  joinGoBtn.disabled = false;
  endModal.classList.add('hidden');
  hud.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  showScreen('menu');

  setExplodeState(false);
  resetCameraView();
  gameState = createPreviewState();
  lastHoveredPegKey = null;
  canvas.classList.remove('is-hovering-peg');
  scene.syncState(gameState, { animateLastMove: false, interactive: false });
}

function showEndModal() {
  if (mode === 'lobby') return;
  if (gameState.winner) {
    const winPlayer = gameState.winner;
    const isPersonal = mode !== 'local';
    if (isPersonal) {
      endBadge.textContent = winPlayer === mySide ? 'SIEG' : 'NIEDERLAGE';
    } else {
      endBadge.textContent = 'PARTIE BEENDET';
    }
    endTitle.textContent = `${names[winPlayer]} gewinnt!`;
    endReason.textContent = describeWinLine(gameState.winLine);
  } else if (gameState.draw) {
    endBadge.textContent = 'UNENTSCHIEDEN';
    endTitle.textContent = 'Kein Sieger';
    endReason.textContent = 'Alle 64 Plätze auf den 16 Holzstäben sind vollständig belegt.';
  } else {
    return;
  }

  const modeLabel = mode === 'solo'
    ? `KI: ${(AI_LEVELS[aiDifficulty] || AI_LEVELS.medium).label}`
    : (mode === 'online' ? 'Online-Partie' : 'Lokal (2 Spieler)');
  endStats.textContent = `Züge: ${gameState.moveCount} · ${modeLabel}`;
  endModal.classList.remove('hidden');
}

function commitDrop(x, z, broadcast = true) {
  const next = applyDrop(gameState, x, z);
  if (!next) return false;

  gameState = next;
  const layerY = gameState.lastMove ? gameState.lastMove.y : 0;
  audio.playDrop(layerY);

  if (broadcast && mode === 'online' && net) {
    net.sendMove(x, z);
  }

  scene.syncState(gameState, { animateLastMove: true, interactive: canLocalAct() });
  updateHud();
  updateHoverPill(null);

  const token = matchToken;
  if (gameState.winner) {
    winTimer = setTimeout(() => {
      if (token !== matchToken) return;
      audio.playWin();
    }, WIN_AUDIO_DELAY_MS);
    endModalTimer = setTimeout(() => {
      if (token !== matchToken) return;
      showEndModal();
    }, END_MODAL_DELAY_MS);
  } else if (gameState.draw) {
    winTimer = setTimeout(() => {
      if (token !== matchToken) return;
      audio.playDraw();
    }, WIN_AUDIO_DELAY_MS);
    endModalTimer = setTimeout(() => {
      if (token !== matchToken) return;
      showEndModal();
    }, END_MODAL_DELAY_MS);
  } else {
    maybeScheduleAi();
  }

  return true;
}

function maybeScheduleAi() {
  clearTimeout(aiTimer);
  if (mode !== 'solo' || gameState.winner || gameState.draw) return;
  if (gameState.turn === mySide) return;

  const token = matchToken;
  aiTimer = setTimeout(() => {
    if (token !== matchToken) return;
    if (mode !== 'solo' || gameState.winner || gameState.draw) return;
    if (gameState.turn === mySide) return;

    const move = chooseAiMove(gameState, aiDifficulty);
    if (Array.isArray(move) && move.length === 2) {
      commitDrop(move[0], move[1], false);
    }
  }, AI_DELAY_MS);
}

function handlePegClick(x, z) {
  if (!canLocalAct()) return;
  if (!canDrop(gameState, x, z)) return;
  commitDrop(x, z, true);
}

function handlePegHover(peg) {
  updateHoverPill(peg);
}

function handleUndo() {
  if (mode !== 'solo' && mode !== 'local') return;
  if (!gameState.history || gameState.history.length === 0) return;

  matchToken += 1;
  clearTimers();
  endModal.classList.add('hidden');

  let steps = 1;
  if (mode === 'solo') {
    const isHumanTurnNow = !gameState.winner && !gameState.draw && gameState.turn === mySide;
    const aiJustEndedGame = (gameState.winner && gameState.winner !== mySide) || (gameState.draw && gameState.lastMove?.player !== mySide);
    if ((isHumanTurnNow || aiJustEndedGame) && gameState.history.length >= 2) {
      steps = 2;
    }
  }

  let next = gameState;
  for (let i = 0; i < steps; i++) {
    const prev = undoLastMove(next);
    if (!prev) break;
    next = prev;
  }

  gameState = next;
  lastHoveredPegKey = null;
  scene.syncState(gameState, { animateLastMove: false, interactive: canLocalAct() });
  updateHud();
  updateHoverPill(null);
  maybeScheduleAi();
}

function triggerRematch() {
  endModal.classList.add('hidden');
  if (mode === 'online' && net) {
    net.requestRematch();
  } else if (mode === 'solo' || mode === 'local') {
    startMatch({ nextMode: mode, side: mySide, playerNames: names });
  }
}

// ---------- Lobby Events ----------
btnHost.addEventListener('click', () => showScreen('host'));

btnJoin.addEventListener('click', () => {
  joinErrorEl.classList.add('hidden');
  showScreen('join');
  joinCodeInput.focus();
});

btnSolo.addEventListener('click', () => {
  syncDifficultyButtons();
  showScreen('solo');
});

btnLocal.addEventListener('click', () => {
  closeNet();
  startMatch({
    nextMode: 'local',
    side: LIGHT,
    playerNames: { [LIGHT]: 'Spieler 1', [DARK]: 'Spieler 2' }
  });
});

// Solo difficulty pills
for (const btn of soloDiffButtons) {
  btn.addEventListener('click', () => {
    const diff = btn.dataset.diff;
    if (!AI_LEVELS[diff]) return;
    aiDifficulty = diff;
    localStorage.setItem(DIFF_STORAGE_KEY, diff);
    syncDifficultyButtons();
  });
}

// Solo side picker -> launch game
document.querySelectorAll('#screen-solo [data-solo-side]').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeNet();
    const pref = btn.dataset.soloSide || 'random';
    const humanSide = pref === 'light'
      ? LIGHT
      : (pref === 'dark' ? DARK : (Math.random() < 0.5 ? LIGHT : DARK));
    const aiLabel = `KI (${(AI_LEVELS[aiDifficulty] || AI_LEVELS.medium).label})`;
    const playerNames = {
      [LIGHT]: humanSide === LIGHT ? getMyName() : aiLabel,
      [DARK]: humanSide === DARK ? getMyName() : aiLabel
    };
    startMatch({ nextMode: 'solo', side: humanSide, playerNames });
  });
});

// Host role picker -> open room
document.querySelectorAll('#screen-host [data-role]').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeNet();
    const hostRolePref = btn.dataset.role || 'random';
    const code = generateRoomCode();
    hostCodeEl.textContent = code;
    waitStatusEl.textContent = 'Verbinde mit Relays…';
    showScreen('wait');

    net = new VierGewinntNetClient({
      code,
      isHost: true,
      name: getMyName(),
      hostRolePref,
      onStatus: (s) => { waitStatusEl.textContent = s; },
      onError: (err) => { waitStatusEl.textContent = err; },
      onStart: ({ mySide: assignedSide, names: n }) => {
        startMatch({
          nextMode: 'online',
          side: sideToPlayer(assignedSide),
          playerNames: { [LIGHT]: n.light, [DARK]: n.dark }
        });
      },
      onMove: ({ x, z }) => {
        if (mode === 'online') commitDrop(x, z, false);
      },
      onRematch: ({ mySide: assignedSide, names: n }) => {
        startMatch({
          nextMode: 'online',
          side: sideToPlayer(assignedSide),
          playerNames: { [LIGHT]: n.light, [DARK]: n.dark }
        });
      },
      onPeerLeave: () => {
        peerLeft = true;
        updateHud();
      }
    });
  });
});

// Guest join
joinGoBtn.addEventListener('click', () => {
  const code = joinCodeInput.value.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 5) {
    joinErrorEl.textContent = 'Bitte einen 5-stelligen Raumcode eingeben.';
    joinErrorEl.classList.remove('hidden');
    return;
  }

  joinErrorEl.classList.add('hidden');
  closeNet();
  joinGoBtn.disabled = true;

  net = new VierGewinntNetClient({
    code,
    isHost: false,
    name: getMyName(),
    onStatus: (s) => {
      joinErrorEl.textContent = s;
      joinErrorEl.classList.remove('hidden');
    },
    onError: (err) => {
      joinGoBtn.disabled = false;
      joinErrorEl.textContent = err;
      joinErrorEl.classList.remove('hidden');
    },
    onStart: ({ mySide: assignedSide, names: n }) => {
      joinGoBtn.disabled = false;
      startMatch({
        nextMode: 'online',
        side: sideToPlayer(assignedSide),
        playerNames: { [LIGHT]: n.light, [DARK]: n.dark }
      });
    },
    onMove: ({ x, z }) => {
      if (mode === 'online') commitDrop(x, z, false);
    },
    onRematch: ({ mySide: assignedSide, names: n }) => {
      startMatch({
        nextMode: 'online',
        side: sideToPlayer(assignedSide),
        playerNames: { [LIGHT]: n.light, [DARK]: n.dark }
      });
    },
    onPeerLeave: () => {
      peerLeft = true;
      updateHud();
    }
  });
});

joinCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinGoBtn.click();
});

copyCodeBtn.addEventListener('click', () => {
  const txt = (hostCodeEl.textContent || '').trim();
  if (!txt || txt === '-----') return;
  window.GTMenu?.copyText(txt, copyCodeBtn, 'Kopiert!');
});

document.querySelectorAll('[data-back]').forEach((b) => {
  b.addEventListener('click', () => {
    closeNet();
    joinGoBtn.disabled = false;
    showScreen('menu');
  });
});

document.querySelectorAll('[data-leave]').forEach((b) => {
  b.addEventListener('click', leaveToMenu);
});

// ---------- HUD & Tool Controls ----------
btnExplode.addEventListener('click', () => {
  setExplodeState(!exploded);
});

btnCamIso.addEventListener('click', () => setCamPreset('iso'));
btnCamTop.addEventListener('click', () => setCamPreset('top'));
btnCamReset.addEventListener('click', resetCameraView);
btnUndo.addEventListener('click', handleUndo);

btnMute.addEventListener('click', () => {
  const muted = audio.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
  btnMute.setAttribute('aria-pressed', String(muted));
});

btnRematch.addEventListener('click', triggerRematch);
endRematch.addEventListener('click', triggerRematch);
endInspect.addEventListener('click', () => {
  endModal.classList.add('hidden');
  updateHoverPill(null);
});

// ---------- Keyboard Shortcuts ----------
window.addEventListener('keydown', (e) => {
  const tag = (e.target && e.target.tagName) ? e.target.tagName.toLowerCase() : '';
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
  if (mode === 'lobby') return;

  if (e.code === 'Space') {
    e.preventDefault();
    setExplodeState(!exploded);
    return;
  }

  const key = e.key.toLowerCase();
  if (key === 'r' && !e.ctrlKey && !e.metaKey) {
    resetCameraView();
    return;
  }

  if (key === 'z' && !e.altKey) {
    if (mode === 'solo' || mode === 'local') {
      e.preventDefault();
      handleUndo();
    }
  }
});

// ---------- Resize & Lifecycle ----------
window.addEventListener('resize', () => {
  scene.resize();
});

window.addEventListener('beforeunload', () => {
  closeNet();
  scene.dispose?.();
});
