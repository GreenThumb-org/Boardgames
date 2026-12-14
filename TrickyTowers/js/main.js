// Tricky Towers – Main Controller (Solo vs. KI, Local 2P & Online 2–4P)

import { TowerWorld, MODE_DEFAULTS } from './physics.js';
import { SPELL_META } from './spells.js';
import { WizardAI } from './ai.js';
import { TrickyRenderer } from './renderer.js';
import { TrickyAudio } from './audio.js';
import { TrickyNetClient, generateRoomCode, WIZARD_COLORS } from './net.js';

// ---------- DOM ----------
const canvas = document.getElementById('trickytowers-canvas');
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

const soloModeGroup = document.getElementById('solo-mode-group');
const soloMagicToggle = document.getElementById('solo-magic-toggle');
const soloBotsGroup = document.getElementById('solo-bots-group');

const roomCodeText = document.getElementById('room-code-text');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const roomHint = document.getElementById('room-hint');
const roomModeGroup = document.getElementById('room-mode-group');
const roomModeDesc = document.getElementById('room-mode-desc');
const roomMagicToggle = document.getElementById('room-magic-toggle');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const btnStartMatch = document.getElementById('btn-start-match');

const gameHud = document.getElementById('game-hud');
const btnMenu = document.getElementById('btn-menu');
const btnMute = document.getElementById('btn-mute');
const hudRoomCode = document.getElementById('hud-room-code');
const hudModeBadge = document.getElementById('hud-mode-badge');
const spellBar = document.getElementById('spell-bar');
const btnSpellLight = document.getElementById('btn-spell-light');
const spellLightIcon = document.getElementById('spell-light-icon');
const spellLightLabel = document.getElementById('spell-light-label');
const btnSpellDark = document.getElementById('btn-spell-dark');
const spellDarkIcon = document.getElementById('spell-dark-icon');
const spellDarkLabel = document.getElementById('spell-dark-label');

const hudWaitBanner = document.getElementById('hud-wait-banner');
const waitBannerTitle = document.getElementById('wait-banner-title');
const waitBannerSub = document.getElementById('wait-banner-sub');

const touchControls = document.getElementById('touch-controls');
const touchLeft = document.getElementById('touch-left');
const touchRight = document.getElementById('touch-right');
const touchRotate = document.getElementById('touch-rotate');
const touchDrop = document.getElementById('touch-drop');
const touchLight = document.getElementById('touch-light');
const touchDark = document.getElementById('touch-dark');

const gameoverOverlay = document.getElementById('gameover-overlay');
const goBadge = document.getElementById('go-badge');
const goTitle = document.getElementById('go-title');
const goSub = document.getElementById('go-sub');
const goStandings = document.getElementById('go-standings');
const btnRematch = document.getElementById('btn-rematch');
const btnGoLobby = document.getElementById('btn-go-lobby');

// ---------- Constants & State ----------
const MODE_LABELS = {
  race: 'Race',
  survival: 'Survival',
  puzzle: 'Puzzle'
};

const MODE_DESCRIPTIONS = {
  race: 'Rennen bis zur Ziellinie – wer zuerst oben stabil baut, gewinnt!',
  survival: 'Jeder verlorene Stein kostet 1 Herz – der letzte Zauberer gewinnt!',
  puzzle: 'Staple so viele Steine wie möglich unterhalb der Laser-Linie!'
};

const BOT_NAMES = ['Albus', 'Morgana', 'Merlin'];
const AI_DIFFICULTIES = ['medium', 'hard', 'easy'];
const SNAP_INTERVAL_MS = 110; // ~9 Hz network sync
const DAS_MS = 155;
const ARR_MS = 55;

const audio = new TrickyAudio();
const renderer = new TrickyRenderer(canvas);

let net = null;
let isHost = true;
let myId = 'solo';

let playType = 'solo'; // 'solo' | 'local2p' | 'online'
let soloMode = 'race';
let soloMagic = true;
let soloBots = 2;

let lobbyMode = 'race';
let lobbyMagic = true;
let lobbyPlayers = [];

let activeMode = 'race';
let activeMagic = true;
let inGame = false;
let matchFinished = false;

// Live worlds & online mirrors
let worlds = []; // TowerWorld[] (Solo: 1+bots; Local2P: 2; Online: [localWorld] at myIndex)
let aiControllers = []; // { worldIndex, ai }
let onlinePlayers = []; // Ordered player roster for current online match
let remoteSnaps = new Map(); // playerId -> compact snapshot
let myIndex = 0;
let lastSnapSentAt = 0;
let lastWaitNotice = false;
let lastHoldSec = 0;

// Repeat movement timers (keyboard DAS/ARR & touch)
const moveTimers = new Map();

inputName.value = localStorage.getItem('gt_trickytowers_name') || '';

// ---------- Helpers ----------
function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function getMyName() {
  const n = (inputName.value || '').trim().slice(0, 14) || 'Zauberer';
  localStorage.setItem('gt_trickytowers_name', n);
  return n;
}

function buildWorldOptions({ id, name, wizardColor, mode, seed, magicEnabled }) {
  return {
    id,
    name,
    wizardColor,
    mode,
    seed,
    magicEnabled,
    finishHeightCells: MODE_DEFAULTS?.race?.finishHeightCells,
    laserHeightCells: MODE_DEFAULTS?.puzzle?.laserHeightCells,
    survivalTarget: MODE_DEFAULTS?.survival?.targetBricks
  };
}

function getSpellInfo(spellId, fallbackKind) {
  if (!spellId) {
    return fallbackKind === 'dark'
      ? { icon: '⚡', label: 'Dunkel' }
      : { icon: '✨', label: 'Licht' };
  }
  const meta = (SPELL_META && (SPELL_META[spellId] || SPELL_META[fallbackKind]?.[spellId])) || null;
  if (meta) {
    return {
      icon: meta.icon || meta.emoji || (fallbackKind === 'dark' ? '⚡' : '✨'),
      label: meta.name || meta.label || meta.title || spellId
    };
  }
  return {
    icon: fallbackKind === 'dark' ? '⚡' : '✨',
    label: String(spellId)
  };
}

function isTowerWon(snap) {
  return Boolean(snap && (snap.winner || snap.won || snap.isWinner));
}

function isTowerEliminated(snap) {
  if (!snap) return false;
  if (snap.eliminated || snap.isEliminated || snap.alive === false) return true;
  if (typeof snap.hearts === 'number' && snap.hearts <= 0) return true;
  if (typeof snap.lives === 'number' && snap.lives <= 0) return true;
  return false;
}

function isTowerFinished(snap) {
  return Boolean(snap && (snap.finished || snap.isFinished || isTowerWon(snap) || isTowerEliminated(snap)));
}

function getHeightCells(snap) {
  return Number(snap?.heightCells ?? snap?.maxHeightCells ?? snap?.height ?? 0) || 0;
}

function getPlacedCount(snap) {
  if (activeMode === 'puzzle' && typeof snap?.puzzleScore === 'number') {
    return snap.puzzleScore;
  }
  return Number(snap?.bricksPlaced ?? snap?.placedCount ?? snap?.blocksPlaced ?? snap?.score ?? 0) || 0;
}

function getHeartsCount(snap) {
  return Number(snap?.hearts ?? snap?.lives ?? 0) || 0;
}

function getLeaderProgress(snap, mode) {
  if (!snap) return -1;
  if (mode === 'race') return getHeightCells(snap) * 100 + getPlacedCount(snap);
  if (mode === 'survival') return getPlacedCount(snap) * 100 + getHeartsCount(snap) * 50 + getHeightCells(snap);
  return getPlacedCount(snap) * 100 + getHeightCells(snap);
}

function findLeadingRivalIndex(snapshots, fromIdx) {
  let bestIdx = -1;
  let bestScore = -Infinity;
  for (let i = 0; i < snapshots.length; i++) {
    if (i === fromIdx) continue;
    const s = snapshots[i];
    if (!s || isTowerEliminated(s) || isTowerFinished(s)) continue;
    const score = getLeaderProgress(s, activeMode);
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }
  return bestIdx;
}

function computeStandings(snapshots, mode) {
  const ranked = snapshots.map((s, idx) => {
    const won = isTowerWon(s);
    const eliminated = isTowerEliminated(s);
    const height = getHeightCells(s);
    const placed = getPlacedCount(s);
    const hearts = getHeartsCount(s);
    const finishTime = typeof s?.finishTime === 'number' ? s.finishTime : Infinity;

    let primary = 0;
    if (mode === 'race') {
      primary = (won ? 1e7 : 0) + (!eliminated ? 1e5 : 0) + height * 100 + placed;
    } else if (mode === 'survival') {
      primary = (won ? 1e7 : 0) + (!eliminated ? 1e5 : 0) + hearts * 1000 + placed * 20 + height;
    } else {
      primary = (won ? 1e7 : 0) + placed * 100 + height;
    }

    return {
      id: s?.id || `p-${idx}`,
      name: s?.name || `Zauberer ${idx + 1}`,
      color: s?.wizardColor || WIZARD_COLORS[idx % WIZARD_COLORS.length],
      won,
      eliminated,
      height,
      placed,
      hearts,
      finishTime,
      primary
    };
  });

  ranked.sort((a, b) => {
    if (b.primary !== a.primary) return b.primary - a.primary;
    if (a.finishTime !== b.finishTime) return a.finishTime - b.finishTime;
    return b.placed - a.placed;
  });
  return ranked;
}

// ---------- Lobby UI ----------
function syncSoloOptionsUI() {
  for (const btn of soloModeGroup.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === soloMode);
  }
  soloMagicToggle.classList.toggle('active', soloMagic);
  soloMagicToggle.textContent = soloMagic ? 'Magie: An' : 'Pur-Modus';

  for (const btn of soloBotsGroup.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', Number(btn.dataset.bots) === soloBots);
  }
}

function renderRoomLobby() {
  for (const btn of roomModeGroup.querySelectorAll('.seg-btn')) {
    btn.classList.toggle('active', btn.dataset.mode === lobbyMode);
    btn.disabled = !isHost;
  }
  roomModeDesc.textContent = MODE_DESCRIPTIONS[lobbyMode] || '';

  roomMagicToggle.classList.toggle('active', lobbyMagic);
  roomMagicToggle.textContent = lobbyMagic ? 'Magie: An' : 'Pur-Modus';
  roomMagicToggle.disabled = !isHost;

  rosterCount.textContent = String(lobbyPlayers.length);
  rosterList.innerHTML = '';

  lobbyPlayers.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = 'roster-row';
    const isMe = p.id === myId;
    const color = p.color || WIZARD_COLORS[idx % WIZARD_COLORS.length];

    const left = document.createElement('span');
    left.className = 'roster-name';
    left.innerHTML = `<span class="dot" style="background:${color}"></span>${escapeHtml(p.name)}${isMe ? ' (Du)' : ''}${p.isHost ? ' · Host' : ''}`;

    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = p.isHost ? 'Host' : 'Bereit';

    row.appendChild(left);
    row.appendChild(right);
    rosterList.appendChild(row);
  });

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = lobbyPlayers.length < 1;

  if (isHost) {
    roomHint.textContent = lobbyPlayers.length === 1
      ? 'Teile den Raumcode – du kannst auch allein testen oder auf bis zu 3 Freunde warten.'
      : `Bereit mit ${lobbyPlayers.length} Zauberern!`;
  } else {
    roomHint.textContent = 'Warte darauf, dass der Host das Duell startet…';
  }
}

// ---------- Match Setup & Lifecycle ----------
function stopAllMoveRepeats() {
  for (const timer of moveTimers.values()) {
    clearTimeout(timer.das);
    clearInterval(timer.arr);
  }
  moveTimers.clear();
  heldMoveKeys.clear();
  for (const w of worlds) {
    if (w && typeof w.setMoveDir === 'function') w.setMoveDir(0);
    if (w && typeof w.setSoftDrop === 'function') w.setSoftDrop(false);
  }
}

function enterStageUI() {
  document.activeElement?.blur?.();
  lobbyOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudWaitBanner.classList.add('hidden');
  gameHud.classList.remove('hidden');

  const isLocal2P = playType === 'local2p';
  touchControls.classList.toggle('hidden', isLocal2P);

  hudModeBadge.textContent = `${MODE_LABELS[activeMode] || 'Race'} · ${activeMagic ? 'Magie' : 'Pur'}`;

  if (playType === 'online' && net) {
    hudRoomCode.textContent = `Code: ${net.code}`;
    hudRoomCode.classList.remove('hidden');
  } else {
    hudRoomCode.classList.add('hidden');
  }

  spellBar.classList.toggle('hidden', !activeMagic);
  touchLight.classList.toggle('hidden', !activeMagic);
  touchDark.classList.toggle('hidden', !activeMagic);
  lastWaitNotice = false;
  lastHoldSec = 0;
  renderer.resize();
}

function startSoloMatch() {
  clearError();
  disconnectNet();
  stopAllMoveRepeats();

  playType = 'solo';
  activeMode = soloMode;
  activeMagic = soloMagic;
  isHost = true;
  myId = 'solo-p1';
  myIndex = 0;
  inGame = true;
  matchFinished = false;
  worlds = [];
  aiControllers = [];
  onlinePlayers = [];
  remoteSnaps.clear();

  const seed = Math.floor(Math.random() * 1e9);
  const playerWorld = new TowerWorld(buildWorldOptions({
    id: myId,
    name: getMyName(),
    wizardColor: WIZARD_COLORS[0],
    mode: activeMode,
    seed,
    magicEnabled: activeMagic
  }));
  worlds.push(playerWorld);

  for (let i = 1; i <= soloBots; i++) {
    const botWorld = new TowerWorld(buildWorldOptions({
      id: `bot-${i}`,
      name: BOT_NAMES[i - 1] || `Magier ${i}`,
      wizardColor: WIZARD_COLORS[i % WIZARD_COLORS.length],
      mode: activeMode,
      seed,
      magicEnabled: activeMagic
    }));
    worlds.push(botWorld);
    aiControllers.push({
      worldIndex: i,
      ai: new WizardAI(botWorld, AI_DIFFICULTIES[(i - 1) % AI_DIFFICULTIES.length])
    });
  }

  enterStageUI();
}

function startLocal2PMatch() {
  clearError();
  disconnectNet();
  stopAllMoveRepeats();

  playType = 'local2p';
  activeMode = soloMode;
  activeMagic = soloMagic;
  isHost = true;
  myId = 'local-p1';
  myIndex = 0;
  inGame = true;
  matchFinished = false;
  worlds = [];
  aiControllers = [];
  onlinePlayers = [];
  remoteSnaps.clear();

  const seed = Math.floor(Math.random() * 1e9);
  const p1Name = getMyName();

  worlds.push(new TowerWorld(buildWorldOptions({
    id: 'local-p1',
    name: p1Name === 'Zauberer' ? 'Spieler 1' : p1Name,
    wizardColor: WIZARD_COLORS[0],
    mode: activeMode,
    seed,
    magicEnabled: activeMagic
  })));

  worlds.push(new TowerWorld(buildWorldOptions({
    id: 'local-p2',
    name: 'Spieler 2',
    wizardColor: WIZARD_COLORS[1],
    mode: activeMode,
    seed,
    magicEnabled: activeMagic
  })));

  enterStageUI();
}

function startOnlineMatch({ seed, mode, magicEnabled, players }) {
  stopAllMoveRepeats();

  playType = 'online';
  activeMode = MODE_LABELS[mode] ? mode : 'race';
  activeMagic = magicEnabled !== false;
  onlinePlayers = (players && players.length ? players : lobbyPlayers).slice(0, 4);
  if (!onlinePlayers.length) return;

  myIndex = Math.max(0, onlinePlayers.findIndex((p) => p.id === myId));
  const me = onlinePlayers[myIndex];

  inGame = true;
  matchFinished = false;
  worlds = [];
  aiControllers = [];
  remoteSnaps.clear();
  lastSnapSentAt = 0;

  const localWorld = new TowerWorld(buildWorldOptions({
    id: me.id,
    name: me.name,
    wizardColor: me.color || WIZARD_COLORS[myIndex % WIZARD_COLORS.length],
    mode: activeMode,
    seed: Number.isFinite(seed) ? seed : Math.floor(Math.random() * 1e9),
    magicEnabled: activeMagic
  }));
  worlds[0] = localWorld;

  for (let i = 0; i < onlinePlayers.length; i++) {
    const p = onlinePlayers[i];
    if (p.id === myId) continue;
    remoteSnaps.set(p.id, {
      id: p.id,
      name: p.name,
      wizardColor: p.color || WIZARD_COLORS[i % WIZARD_COLORS.length],
      mode: activeMode,
      alive: true,
      heightCells: 0,
      finishHeightCells: MODE_DEFAULTS.race.finishHeightCells,
      laserHeightCells: MODE_DEFAULTS.puzzle.laserHeightCells,
      bricksPlaced: 0,
      hearts: MODE_DEFAULTS?.[activeMode]?.hearts ?? 3,
      maxHearts: MODE_DEFAULTS?.[activeMode]?.hearts ?? 3,
      settledBricks: [],
      ivyLinks: [],
      nextQueue: []
    });
  }

  enterStageUI();
  net?.sendTowerSnap(localWorld.getCompactNetworkSnapshot());
}

// ---------- Game Loop, Events & Spells ----------
function getLocalControlledWorld() {
  return worlds[0] || null;
}

function getAllTowerSnapshots() {
  if (playType !== 'online') {
    return worlds.map((w) => w.getRenderSnapshot());
  }
  const localSnap = worlds[0] ? worlds[0].getRenderSnapshot() : null;
  return onlinePlayers.map((p, idx) => {
    if (p.id === myId && localSnap) return localSnap;
    const remote = remoteSnaps.get(p.id) || {};
    return {
      ...remote,
      id: p.id,
      name: p.name,
      wizardColor: p.color || WIZARD_COLORS[idx % WIZARD_COLORS.length],
      mode: activeMode,
      finishHeightCells: remote.finishHeightCells ?? MODE_DEFAULTS.race.finishHeightCells,
      laserHeightCells: remote.laserHeightCells ?? MODE_DEFAULTS.puzzle.laserHeightCells
    };
  });
}

function handleWorldEvents(events, isPlayerControlled) {
  if (!events || !events.length) return;
  for (const ev of events) {
    const type = typeof ev === 'string' ? ev : ev?.type;
    if (!type) continue;
    if (type === 'collapse' || type === 'fall' || type === 'brickLost') {
      if (isPlayerControlled) audio.playCollapse();
    } else if (type === 'heart_lost' || type === 'heartLost' || type === 'lifeLost') {
      if (isPlayerControlled) audio.playHeartLost();
    } else if (type === 'land' || type === 'drop' || type === 'lock' || type === 'placed' || type === 'settled') {
      if (isPlayerControlled) audio.playDrop();
    } else if (type === 'tick' || type === 'countdown') {
      if (isPlayerControlled) audio.playTick();
    } else if (type === 'lightSpell') {
      if (isPlayerControlled) audio.playLightSpell();
    }
  }
}

function updateSpellHud(snap) {
  if (!snap) return;

  if (activeMode === 'race' && typeof snap.finishHoldTimer === 'number') {
    const holdSec = Math.floor(snap.finishHoldTimer);
    if (holdSec > lastHoldSec && snap.finishHoldTimer > 0 && !snap.finished) {
      audio.playTick();
    }
    lastHoldSec = snap.finishHoldTimer > 0 ? holdSec : 0;
  }

  if (!activeMagic) return;

  const lightId = snap.queuedLightSpell ?? snap.lightSpell ?? snap.readyLightSpell ?? null;
  const darkId = snap.queuedDarkSpell ?? snap.darkSpell ?? snap.readyDarkSpell ?? null;
  const lightCd = Math.ceil(snap.lightCooldown || 0);
  const darkCd = Math.ceil(snap.darkCooldown || 0);
  const untilNext = snap.bricksUntilNextSpell || 9;
  const lightReady = Boolean(lightId) && lightCd <= 0;
  const darkReady = Boolean(darkId) && darkCd <= 0;

  const lMeta = getSpellInfo(lightId, 'light');
  const dMeta = getSpellInfo(darkId, 'dark');

  spellLightIcon.textContent = lightReady ? lMeta.icon : (lightCd > 0 ? '⏳' : '✨');
  spellLightLabel.textContent = lightReady
    ? lMeta.label
    : (lightCd > 0 ? `Licht (${lightCd}s)` : `Licht (in ${untilNext} St.)`);
  btnSpellLight.classList.toggle('ready', lightReady);
  btnSpellLight.title = lightReady
    ? `${lMeta.label} wirken (Q) – stärkt deinen Turm`
    : 'Lichtmagie lädt durch Platzieren von Steinen (Q)';
  touchLight.textContent = lMeta.icon;
  touchLight.classList.toggle('ready', lightReady);

  spellDarkIcon.textContent = darkReady ? dMeta.icon : (darkCd > 0 ? '⏳' : '⚡');
  spellDarkLabel.textContent = darkReady
    ? dMeta.label
    : (darkCd > 0 ? `Dunkel (${darkCd}s)` : `Dunkel (in ${untilNext} St.)`);
  btnSpellDark.classList.toggle('ready', darkReady);
  btnSpellDark.title = darkReady
    ? `${dMeta.label} auf Spitzenreiter wirken (E)`
    : 'Dunkelmagie lädt durch Platzieren von Steinen (E)';
  touchDark.textContent = dMeta.icon;
  touchDark.classList.toggle('ready', darkReady);
}

function triggerHumanLightSpell(worldIdx = 0) {
  if (!inGame || matchFinished || !activeMagic) return;
  const world = worlds[worldIdx];
  if (!world) return;
  const res = world.castLightSpell();
  const spellId = typeof res === 'string'
    ? res
    : (res && (res.spellId || res.id || (res.ok || res.cast ? 'ivy' : null)));
  if (spellId) {
    const targetIdx = playType === 'online' ? myIndex : worldIdx;
    renderer.spawnSpellBolt(targetIdx, targetIdx, spellId);
    audio.playLightSpell();
    if (playType === 'online' && net) {
      net.sendTowerSnap(world.getCompactNetworkSnapshot());
    }
  }
}

function dispatchDarkSpell(fromIdx, spellId) {
  if (!spellId) return;
  const snapshots = getAllTowerSnapshots();
  const targetIdx = findLeadingRivalIndex(snapshots, fromIdx);
  if (targetIdx === -1) return;

  if (playType === 'online') {
    const targetPlayer = onlinePlayers[targetIdx];
    if (targetPlayer && net) {
      net.sendDarkSpell(targetPlayer.id, spellId);
      renderer.spawnSpellBolt(myIndex, targetIdx, spellId);
      audio.playDarkSpell();
    }
    return;
  }

  const targetWorld = worlds[targetIdx];
  if (targetWorld) {
    targetWorld.applyDarkSpell(spellId);
    renderer.spawnSpellBolt(fromIdx, targetIdx, spellId);
    audio.playDarkSpell();
  }
}

function triggerHumanDarkSpell(worldIdx = 0) {
  if (!inGame || matchFinished || !activeMagic) return;
  const world = worlds[worldIdx];
  if (!world) return;
  const res = world.castDarkSpell();
  const spellId = typeof res === 'string'
    ? res
    : (res && (res.spellId || res.id || (res.ok || res.cast ? 'dark' : null)));
  if (!spellId) return;

  const fromIdx = playType === 'online' ? myIndex : worldIdx;
  dispatchDarkSpell(fromIdx, spellId);
  if (playType === 'online' && net) {
    net.sendTowerSnap(world.getCompactNetworkSnapshot());
  }
}

function evaluateMatchEnd(snapshots) {
  if (matchFinished || !snapshots.length) return;

  const total = snapshots.length;
  const anyWon = snapshots.some((s) => isTowerWon(s));
  const aliveCount = snapshots.filter((s) => !isTowerEliminated(s)).length;
  const allFinished = snapshots.every((s) => isTowerFinished(s));

  // Online early-finish wait banner for local player
  if (playType === 'online') {
    const mySnap = snapshots[myIndex];
    const shouldWait = Boolean(mySnap && isTowerFinished(mySnap) && !anyWon && aliveCount > 1 && !allFinished);
    if (shouldWait !== lastWaitNotice) {
      lastWaitNotice = shouldWait;
      hudWaitBanner.classList.toggle('hidden', !shouldWait);
      if (shouldWait) {
        waitBannerTitle.textContent = isTowerEliminated(mySnap) ? 'Turm eingestürzt!' : 'Turm fertig!';
        waitBannerSub.textContent = 'Warte auf die anderen Zauberer…';
      }
    }
  }

  let done = false;
  if (total === 1) {
    done = isTowerFinished(snapshots[0]);
  } else if (activeMode === 'race') {
    const raceFinished = snapshots.some((s) => isTowerWon(s) || (s?.finished && !isTowerEliminated(s)));
    done = raceFinished || aliveCount <= 1;
  } else if (activeMode === 'survival') {
    done = anyWon || aliveCount <= 1;
  } else {
    // Puzzle
    done = anyWon || allFinished;
  }

  if (!done) return;
  if (playType === 'online' && !isHost) return;

  const standings = computeStandings(snapshots, activeMode);
  if (playType === 'online' && net) {
    net.broadcastGameOver(standings);
  }
  showGameOver(standings);
}

function showGameOver(standings) {
  if (matchFinished) return;
  matchFinished = true;
  stopAllMoveRepeats();
  hudWaitBanner.classList.add('hidden');
  touchControls.classList.add('hidden');

  audio.playWin();

  const ranked = Array.isArray(standings) ? standings : [];
  const top = ranked[0];

  goBadge.textContent = `${(MODE_LABELS[activeMode] || 'DUELL').toUpperCase()} BEENDET`;
  goTitle.textContent = top ? `${top.name} gewinnt!` : 'Runde beendet!';

  if (top) {
    if (activeMode === 'race') {
      goSub.textContent = `Spitzenhöhe: ${top.height} Einheiten · ${top.placed} Steine verbaut`;
    } else if (activeMode === 'survival') {
      goSub.textContent = `${top.placed} Steine überlebt · ${top.hearts} ❤️ übrig`;
    } else {
      goSub.textContent = `${top.placed} Steine im Puzzle gestapelt`;
    }
  } else {
    goSub.textContent = '';
  }

  goStandings.innerHTML = '';
  ranked.forEach((rowInfo, idx) => {
    const row = document.createElement('div');
    row.className = 'go-row' + (idx === 0 ? ' winner' : '');

    let stat = `${rowInfo.placed} Steine`;
    if (activeMode === 'race') stat = `${rowInfo.height} Höhe · ${rowInfo.placed} Steine`;
    else if (activeMode === 'survival') stat = `${rowInfo.placed} Steine · ${rowInfo.hearts} ❤️`;

    row.innerHTML = `
      <span class="go-row-left">
        <strong>#${idx + 1}</strong>
        <span class="dot" style="background:${rowInfo.color || '#cde291'}"></span>
        <span>${escapeHtml(rowInfo.name)}</span>
      </span>
      <strong>${stat}</strong>
    `;
    goStandings.appendChild(row);
  });

  const canRematch = playType !== 'online' || isHost;
  btnRematch.classList.toggle('hidden', !canRematch);
  btnRematch.textContent = playType === 'online' ? 'Nächste Runde' : 'Nochmal spielen';
  gameoverOverlay.classList.remove('hidden');
}

// ---------- Main Animation Loop ----------
let lastFrameAt = performance.now();

function loop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastFrameAt) / 1000));
  lastFrameAt = now;

  if (inGame) {
    if (!matchFinished) {
      for (let i = 0; i < worlds.length; i++) {
        const w = worlds[i];
        const stepRes = w.step(dt);
        const events = Array.isArray(stepRes) ? stepRes : (stepRes?.events || []);
        const isHuman = playType === 'local2p' || i === 0;
        handleWorldEvents(events, isHuman);
      }

      for (const entry of aiControllers) {
        const aiRes = entry.ai.update(dt);
        if (aiRes && aiRes.darkSpell) {
          dispatchDarkSpell(entry.worldIndex, aiRes.darkSpell);
        }
      }

      if (playType === 'online' && net && worlds[0] && now - lastSnapSentAt >= SNAP_INTERVAL_MS) {
        lastSnapSentAt = now;
        net.sendTowerSnap(worlds[0].getCompactNetworkSnapshot());
      }
    }

    const snapshots = getAllTowerSnapshots();
    updateSpellHud(snapshots[playType === 'online' ? myIndex : 0]);
    if (!matchFinished) evaluateMatchEnd(snapshots);

    renderer.render({
      towers: snapshots,
      myIndex,
      mode: activeMode,
      dt
    });
  } else {
    try {
      renderer.render({ towers: [], myIndex: 0, mode: lobbyMode || 'race', dt });
    } catch {}
  }

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Smooth Grid-Free Keyboard & Touch Input ----------
const heldMoveKeys = new Map(); // worldIdx -> Set<keyId>

function syncWorldMoveDir(worldIdx) {
  const set = heldMoveKeys.get(worldIdx);
  const world = worlds[worldIdx];
  if (!world || typeof world.setMoveDir !== 'function') return;
  if (!set || set.size === 0) {
    world.setMoveDir(0);
    return;
  }
  let left = false;
  let right = false;
  for (const k of set) {
    if (k.includes('left')) left = true;
    if (k.includes('right')) right = true;
  }
  world.setMoveDir((right ? 1 : 0) - (left ? 1 : 0));
}

function startMoveRepeat(keyId, worldIdx, dx) {
  let set = heldMoveKeys.get(worldIdx);
  if (!set) {
    set = new Set();
    heldMoveKeys.set(worldIdx, set);
  }
  set.add(keyId);
  syncWorldMoveDir(worldIdx);
}

function stopMoveRepeat(keyId) {
  for (const [worldIdx, set] of heldMoveKeys.entries()) {
    if (set.delete(keyId)) {
      syncWorldMoveDir(worldIdx);
    }
  }
}

window.addEventListener('keydown', (e) => {
  if (!inGame || matchFinished) return;
  if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;

  const code = e.code;
  const isLocal2P = playType === 'local2p';

  // Player 1 (and Solo / Online primary WASD)
  if (code === 'KeyA') {
    e.preventDefault();
    if (!e.repeat) startMoveRepeat('p1-left', 0, -1);
    return;
  }
  if (code === 'KeyD') {
    e.preventDefault();
    if (!e.repeat) startMoveRepeat('p1-right', 0, 1);
    return;
  }
  if (code === 'KeyW') {
    e.preventDefault();
    if (!e.repeat) {
      worlds[0]?.rotateActive();
      audio.playRotate();
    }
    return;
  }
  if (code === 'KeyS') {
    e.preventDefault();
    worlds[0]?.setSoftDrop(true);
    return;
  }
  if (code === 'KeyQ') {
    e.preventDefault();
    if (!e.repeat) triggerHumanLightSpell(0);
    return;
  }
  if (code === 'KeyE') {
    e.preventDefault();
    if (!e.repeat) triggerHumanDarkSpell(0);
    return;
  }

  // Arrow keys: P2 in Local 2P, or P1 convenience in Solo/Online
  const arrowTarget = isLocal2P ? 1 : 0;
  if (code === 'ArrowLeft') {
    e.preventDefault();
    if (!e.repeat) startMoveRepeat(`arr-left-${arrowTarget}`, arrowTarget, -1);
    return;
  }
  if (code === 'ArrowRight') {
    e.preventDefault();
    if (!e.repeat) startMoveRepeat(`arr-right-${arrowTarget}`, arrowTarget, 1);
    return;
  }
  if (code === 'ArrowUp' || (!isLocal2P && code === 'Space')) {
    e.preventDefault();
    if (!e.repeat) {
      worlds[arrowTarget]?.rotateActive();
      audio.playRotate();
    }
    return;
  }
  if (code === 'ArrowDown') {
    e.preventDefault();
    worlds[arrowTarget]?.setSoftDrop(true);
    return;
  }

  if (isLocal2P) {
    if (code === 'ShiftLeft' || code === 'ShiftRight') {
      e.preventDefault();
      if (!e.repeat) triggerHumanLightSpell(1);
      return;
    }
    if (code === 'Enter' || code === 'NumpadEnter') {
      e.preventDefault();
      if (!e.repeat) triggerHumanDarkSpell(1);
    }
  }
});

window.addEventListener('keyup', (e) => {
  const code = e.code;
  const arrowTarget = playType === 'local2p' ? 1 : 0;

  if (code === 'KeyA') stopMoveRepeat('p1-left');
  if (code === 'KeyD') stopMoveRepeat('p1-right');
  if (code === 'KeyS') worlds[0]?.setSoftDrop(false);

  if (code === 'ArrowLeft') stopMoveRepeat(`arr-left-${arrowTarget}`);
  if (code === 'ArrowRight') stopMoveRepeat(`arr-right-${arrowTarget}`);
  if (code === 'ArrowDown') worlds[arrowTarget]?.setSoftDrop(false);
});

window.addEventListener('blur', stopAllMoveRepeats);

// Touch controls binding
function bindTouchHold(el, onDown, onUp) {
  if (!el) return;
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    if (!inGame || matchFinished) return;
    onDown();
  });
  const end = (e) => {
    e.preventDefault();
    onUp();
  };
  el.addEventListener('pointerup', end);
  el.addEventListener('pointercancel', end);
  el.addEventListener('pointerleave', end);
}

bindTouchHold(touchLeft, () => startMoveRepeat('touch-left', 0, -1), () => stopMoveRepeat('touch-left'));
bindTouchHold(touchRight, () => startMoveRepeat('touch-right', 0, 1), () => stopMoveRepeat('touch-right'));
bindTouchHold(touchDrop, () => worlds[0]?.setSoftDrop(true), () => worlds[0]?.setSoftDrop(false));

touchRotate.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (!inGame || matchFinished) return;
  worlds[0]?.rotateActive();
  audio.playRotate();
});

touchLight.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  triggerHumanLightSpell(0);
});

touchDark.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  triggerHumanDarkSpell(0);
});

btnSpellLight.addEventListener('click', () => triggerHumanLightSpell(0));
btnSpellDark.addEventListener('click', () => triggerHumanDarkSpell(0));

// ---------- Networking ----------
function disconnectNet() {
  if (net) {
    net.close();
    net = null;
  }
}

function connectOnline(hostFlag, code) {
  clearError();
  disconnectNet();
  const name = getMyName();
  isHost = hostFlag;

  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  roomCodeText.textContent = code;
  netStatus.textContent = 'Verbinde…';

  net = new TrickyNetClient({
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
    onWelcome: ({ myId: assigned }) => {
      myId = assigned;
    },
    onLobby: ({ mode, magicEnabled, players }) => {
      lobbyMode = mode;
      lobbyMagic = magicEnabled;
      lobbyPlayers = players;
      renderRoomLobby();
    },
    onStart: (payload) => startOnlineMatch(payload),
    onTowerSnap: (fromId, snap) => {
      if (!inGame || playType !== 'online' || !snap) return;
      const player = onlinePlayers.find((p) => p.id === fromId);
      if (!player) return;
      remoteSnaps.set(fromId, {
        ...snap,
        id: player.id,
        name: player.name,
        wizardColor: player.color
      });
    },
    onDarkSpell: (fromId, targetId, spellId) => {
      if (!inGame || playType !== 'online' || !spellId) return;
      const fromIdx = onlinePlayers.findIndex((p) => p.id === fromId);
      const toIdx = onlinePlayers.findIndex((p) => p.id === targetId);
      if (fromIdx !== -1 && toIdx !== -1) {
        renderer.spawnSpellBolt(fromIdx, toIdx, spellId);
      }
      if (targetId === myId && worlds[0]) {
        worlds[0].applyDarkSpell(spellId);
        audio.playDarkSpell();
        net?.sendTowerSnap(worlds[0].getCompactNetworkSnapshot());
      }
    },
    onGameOver: (standings) => {
      if (inGame && playType === 'online') {
        showGameOver(standings);
      }
    },
    onBackLobby: () => returnToLobbyView()
  });

  myId = net.myId;
  if (isHost) {
    lobbyMode = net.mode;
    lobbyMagic = net.magicEnabled;
    lobbyPlayers = Array.from(net.players.values());
    renderRoomLobby();
  }
}

function returnToLobbyView() {
  inGame = false;
  matchFinished = false;
  stopAllMoveRepeats();
  worlds = [];
  aiControllers = [];

  gameoverOverlay.classList.add('hidden');
  hudWaitBanner.classList.add('hidden');
  touchControls.classList.add('hidden');
  gameHud.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');

  if (net) {
    connectStep.classList.add('hidden');
    roomStep.classList.remove('hidden');
    renderRoomLobby();
  } else {
    roomStep.classList.add('hidden');
    connectStep.classList.remove('hidden');
  }
}

// ---------- Lobby & HUD Button Listeners ----------
window.addEventListener('resize', () => renderer.resize());

soloModeGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-mode]');
  if (!btn) return;
  soloMode = btn.dataset.mode;
  syncSoloOptionsUI();
});

soloMagicToggle.addEventListener('click', () => {
  soloMagic = !soloMagic;
  syncSoloOptionsUI();
});

soloBotsGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-bots]');
  if (!btn) return;
  soloBots = Math.max(1, Math.min(3, Number(btn.dataset.bots) || 2));
  syncSoloOptionsUI();
});

roomModeGroup.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-mode]');
  if (!btn || !isHost || !net) return;
  net.setMode(btn.dataset.mode);
});

roomMagicToggle.addEventListener('click', () => {
  if (!isHost || !net) return;
  net.setMagicEnabled(!lobbyMagic);
});

btnSolo.addEventListener('click', startSoloMatch);
btnLocal2p.addEventListener('click', startLocal2PMatch);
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
  if (!isHost || !net) return;
  const payload = {
    seed: Math.floor(Math.random() * 1e9),
    mode: lobbyMode,
    magicEnabled: lobbyMagic,
    players: lobbyPlayers
  };
  net.broadcastStart(payload);
  startOnlineMatch(payload);
});

btnLeaveRoom.addEventListener('click', () => {
  disconnectNet();
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
});

btnMenu.addEventListener('click', () => {
  if (net && isHost) net.broadcastBackLobby();
  returnToLobbyView();
});

btnGoLobby.addEventListener('click', () => {
  if (net && isHost) net.broadcastBackLobby();
  returnToLobbyView();
});

btnRematch.addEventListener('click', () => {
  if (playType === 'solo') {
    startSoloMatch();
  } else if (playType === 'local2p') {
    startLocal2PMatch();
  } else if (playType === 'online' && isHost && net) {
    const payload = {
      seed: Math.floor(Math.random() * 1e9),
      mode: lobbyMode,
      magicEnabled: lobbyMagic,
      players: lobbyPlayers
    };
    net.broadcastStart(payload);
    startOnlineMatch(payload);
  }
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

syncSoloOptionsUI();
