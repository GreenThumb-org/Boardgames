// Ultimate GreenThumb – Main Orchestrator (Lobby, 1–6P Input/Gamepads, Online Sync & Map-Editor)

import {
  MAX_PLAYERS,
  PLAYER_SLOT_COLORS,
  CHARACTERS,
  BIOMES
} from './catalog.js';
import {
  PREDEFINED_MAPS,
  cloneMapData,
  normalizeMapData
} from './maps.js';
import {
  detectRepoConfig,
  saveRepoOverride,
  getSavedGitHubToken,
  setSavedGitHubToken,
  loadLocalMaps,
  saveLocalMap,
  deleteLocalMap,
  fetchGitHubMaps,
  commitMapToGitHub,
  buildGitHubWebCreateUrl
} from './github-maps.js';
import { UltimateGreenThumbEngine } from './engine.js';
import { BotController } from './ai.js';
import { UGTRenderer } from './renderer.js';
import { GameAudio } from './audio.js';
import { UGTNetClient, generateRoomCode } from './net.js';
import { MapEditorController, getEditorPaletteParts } from './editor.js';

// ---------- DOM References ----------
const $ = (id) => document.getElementById(id);

const canvas = $('game-canvas');
const hud = $('hud');
const lobbyOverlay = $('lobby-overlay');
const connectView = $('connect-view');
const roomView = $('room-view');
const editorUi = $('editor-ui');
const githubModal = $('github-modal');
const gameoverOverlay = $('gameover-overlay');

const inputName = $('input-name');
const inputCode = $('input-code');
const lobbyError = $('lobby-error');
const charPickerEl = $('char-picker');
const mapListEl = $('map-list');

// ---------- Core Instances ----------
const renderer = new UGTRenderer(canvas);
const audio = new GameAudio();
const engine = new UltimateGreenThumbEngine({ winScore: 12 });
const bots = new BotController();

renderer.resize();
window.addEventListener('resize', () => renderer.resize());

// ---------- App State ----------
let appScreen = 'lobby'; // 'lobby' | 'game' | 'editor'
let gameMode = 'solo';   // 'solo' | 'local' | 'online' | 'editor_test'
let isHost = true;
let net = null;

let myCharId = localStorage.getItem('ugt_char_id') || CHARACTERS[0].id;
let localHumansCount = 2;
let botCount = 3;
let winScore = 12;

let mapTab = 'all';
let githubMaps = [];
let localMaps = loadLocalMaps();
let selectedMapId = PREDEFINED_MAPS[0].id;

let localPlayerIds = ['P1'];
let myOnlineId = 'P1';
let lastMatchMap = null;
let lastMatchRoster = null;

let hostSnapSeq = 0;
let lastAppliedSnapSeq = 0;
let lastSnapSentAt = 0;
let lastSentPartsVersion = -1;
let lastInputSentAt = 0;
let lastInputSig = '';
let lastGuestCriticalSig = '';
let lastHudSig = '';

// ---------- Editor Instance ----------
const editor = new MapEditorController({
  renderer,
  onStartTestRun(testMap) {
    gameMode = 'editor_test';
    localPlayerIds = ['TEST'];
    engine.startEditorTestRun(testMap, myCharId);
    $('editor-sidebar').classList.add('hidden');
    $('btn-editor-test').innerHTML = '<i class="fa-solid fa-stop" aria-hidden="true"></i> <span>Test beenden (Esc)</span>';
    $('editor-footer-hint').textContent = 'LIVE-TESTLAUF: WASD / Pfeile = Laufen · Leertaste = Sprung / Wandsprung · Shift = Sprint · Esc = Zurück zum Editor';
  },
  onStopTestRun() {
    engine.testMode = false;
    engine.phase = 'idle';
    $('editor-sidebar').classList.remove('hidden');
    $('btn-editor-test').innerHTML = '<i class="fa-solid fa-play" aria-hidden="true"></i> <span>Live testen</span>';
    $('editor-footer-hint').textContent = 'Linksklick / Ziehen: Platzieren · Rechtsklick: Löschen · R: Drehen · F: Spiegeln · Strg+Z: Rückgängig';
  }
});

// ============================================================================
// MAP LIBRARY & LOBBY UI
// ============================================================================

function getAllMaps() {
  return [...PREDEFINED_MAPS, ...githubMaps, ...localMaps];
}

function getSelectedMap() {
  return getAllMaps().find((m) => m.id === selectedMapId) || PREDEFINED_MAPS[0];
}

function renderCharacterPicker() {
  charPickerEl.replaceChildren();
  for (const ch of CHARACTERS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'char-card' + (ch.id === myCharId ? ' active' : '');
    const sw = document.createElement('span');
    sw.className = 'char-swatch';
    sw.style.background = ch.bodyColor;
    sw.style.borderColor = ch.accentColor;
    const lbl = document.createElement('span');
    lbl.textContent = ch.short;
    btn.append(sw, lbl);
    btn.title = `${ch.name} – ${ch.desc}`;
    btn.addEventListener('click', () => {
      myCharId = ch.id;
      try { localStorage.setItem('ugt_char_id', myCharId); } catch (_) {}
      renderCharacterPicker();
      if (net) net.selectCharacter(myCharId);
    });
    charPickerEl.appendChild(btn);
  }
}

function renderMapList() {
  localMaps = loadLocalMaps();
  const all = getAllMaps();
  if (!all.some((m) => m.id === selectedMapId)) {
    selectedMapId = PREDEFINED_MAPS[0].id;
  }

  const filtered = all.filter((m) => {
    if (mapTab === 'all') return true;
    return m.source === mapTab;
  });

  mapListEl.replaceChildren();
  if (filtered.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'gh-note';
    empty.style.padding = '14px';
    empty.textContent = mapTab === 'local'
      ? 'Noch keine eigenen Entwürfe gespeichert. Klicke oben auf „Neue Map bauen“!'
      : 'Keine Maps in dieser Kategorie gefunden.';
    mapListEl.appendChild(empty);
    return;
  }

  for (const m of filtered) {
    const row = document.createElement('div');
    row.className = 'map-item' + (m.id === selectedMapId ? ' selected' : '');

    const main = document.createElement('div');
    main.className = 'map-item-main';

    const titleRow = document.createElement('div');
    titleRow.className = 'map-item-title-row';

    const title = document.createElement('span');
    title.className = 'map-item-title';
    title.textContent = m.name;

    const pill = document.createElement('span');
    pill.className = 'map-source-pill ' + (m.source === 'github' ? 'github' : m.source === 'local' ? 'local' : '');
    pill.textContent = m.source === 'predefined' ? 'Offiziell' : m.source === 'github' ? 'GitHub' : 'Lokal';

    const meta = document.createElement('span');
    meta.className = 'gh-note';
    const biomeName = BIOMES[m.biome]?.name || m.biome;
    meta.textContent = `${biomeName} · ${m.difficulty} · von ${m.author}`;

    titleRow.append(title, pill);
    const desc = document.createElement('div');
    desc.className = 'map-item-desc';
    desc.textContent = m.description || `${biomeName} (${m.cols}×${m.rows})`;

    main.append(titleRow, meta, desc);

    const actions = document.createElement('div');
    actions.className = 'map-item-actions';

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'map-edit-btn';
    editBtn.title = 'Im Map-Editor öffnen / anpassen';
    editBtn.innerHTML = '<i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>';
    editBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      openMapEditor(m);
    });
    actions.appendChild(editBtn);

    if (m.source === 'local') {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'map-edit-btn';
      delBtn.title = 'Lokalen Entwurf löschen';
      delBtn.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i>';
      delBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        deleteLocalMap(m.id);
        renderMapList();
      });
      actions.appendChild(delBtn);
    }

    row.append(main, actions);
    row.addEventListener('click', () => {
      selectedMapId = m.id;
      renderMapList();
      if (net && isHost) {
        net.setHostSettings({ mapId: m.id, mapName: m.name });
        $('room-map-name').textContent = m.name;
      }
    });

    mapListEl.appendChild(row);
  }
}

async function refreshCommunityMaps(showFeedback = false) {
  const btn = $('btn-refresh-github');
  if (showFeedback && btn) {
    btn.disabled = true;
    btn.innerHTML = '<i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Lädt…';
  }
  try {
    githubMaps = await fetchGitHubMaps();
  } catch (_) {}
  if (showFeedback && btn) {
    btn.disabled = false;
    btn.innerHTML = '<i class="fa-brands fa-github" aria-hidden="true"></i> Aktualisieren';
  }
  renderMapList();
}

function showLobbyError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearLobbyError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function getPlayerName() {
  const val = (inputName.value || '').trim().slice(0, 16) || 'Gärtner';
  try { localStorage.setItem('ugt_player_name', val); } catch (_) {}
  return val;
}

inputName.value = localStorage.getItem('ugt_player_name') || '';

// Segment toggles in Lobby
document.querySelectorAll('#local-players-group .seg-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    localHumansCount = Number(btn.dataset.lp) || 2;
    document.querySelectorAll('#local-players-group .seg-chip').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('#bots-group .seg-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    botCount = Number(btn.dataset.bots) || 0;
    document.querySelectorAll('#bots-group .seg-chip').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('#wins-group .seg-chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    winScore = Number(btn.dataset.score) || 12;
    document.querySelectorAll('#wins-group .seg-chip').forEach((b) => b.classList.toggle('active', b === btn));
  });
});

document.querySelectorAll('#map-filter-tabs .map-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    mapTab = tab.dataset.tab || 'all';
    document.querySelectorAll('#map-filter-tabs .map-tab').forEach((t) => t.classList.toggle('active', t === tab));
    renderMapList();
  });
});

$('btn-refresh-github').addEventListener('click', () => refreshCommunityMaps(true));

// ============================================================================
// MATCH LAUNCHERS (SOLO, LOCAL 2–6P, ONLINE 2–6P)
// ============================================================================

const BOT_NAMES = ['Bot Kaktus', 'Bot Huhn', 'Bot Spross', 'Bot Waschbär', 'Bot Frosch'];

function buildLocalOrSoloRoster(humanCount, extraBots) {
  const name = getPlayerName();
  const roster = [];
  const usedChars = [myCharId];

  for (let i = 0; i < humanCount && roster.length < MAX_PLAYERS; i++) {
    const ch = i === 0
      ? myCharId
      : (CHARACTERS.find((c) => !usedChars.includes(c.id))?.id || CHARACTERS[i % CHARACTERS.length].id);
    usedChars.push(ch);
    roster.push({
      id: `P${i + 1}`,
      name: i === 0 ? name : `Spieler ${i + 1}`,
      slot: i,
      charId: ch,
      color: PLAYER_SLOT_COLORS[i % PLAYER_SLOT_COLORS.length],
      isBot: false,
      localIndex: i
    });
  }

  for (let b = 0; b < extraBots && roster.length < MAX_PLAYERS; b++) {
    const slot = roster.length;
    const ch = CHARACTERS.find((c) => !usedChars.includes(c.id))?.id || CHARACTERS[slot % CHARACTERS.length].id;
    usedChars.push(ch);
    roster.push({
      id: `BOT_${b + 1}`,
      name: BOT_NAMES[b % BOT_NAMES.length],
      slot,
      charId: ch,
      color: PLAYER_SLOT_COLORS[slot % PLAYER_SLOT_COLORS.length],
      isBot: true,
      localIndex: -1
    });
  }
  return roster;
}

function enterGameScreen(mapData, roster, mode) {
  appScreen = 'game';
  gameMode = mode;
  engine.testMode = false;
  engine.setConfig({ winScore });

  lastMatchMap = cloneMapData(mapData);
  lastMatchRoster = roster.map((r) => ({ ...r }));

  localPlayerIds = roster.filter((r) => !r.isBot && r.localIndex >= 0).map((r) => r.id);
  if (mode === 'online') {
    localPlayerIds = [myOnlineId];
  }

  lobbyOverlay.classList.add('hidden');
  editorUi.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hud.classList.remove('hidden');

  $('hud-map-pill').textContent = mapData.name;
  $('lbl-hud-menu').textContent = mode === 'online' ? 'Raum' : 'Lobby';
  if (mode === 'online' && net) {
    $('btn-hud-code').classList.remove('hidden');
    $('lbl-hud-code').textContent = net.code;
  } else {
    $('btn-hud-code').classList.add('hidden');
  }

  engine.startMatch(mapData, roster);
  updateHudBar();
}

$('btn-start-solo').addEventListener('click', () => {
  clearLobbyError();
  isHost = true;
  const botsToUse = Math.max(1, Math.min(5, botCount || 3));
  const roster = buildLocalOrSoloRoster(1, botsToUse);
  enterGameScreen(getSelectedMap(), roster, 'solo');
});

$('btn-start-local').addEventListener('click', () => {
  clearLobbyError();
  isHost = true;
  const humans = Math.max(2, Math.min(MAX_PLAYERS, localHumansCount));
  const botsToAdd = Math.max(0, Math.min(MAX_PLAYERS - humans, botCount));
  const roster = buildLocalOrSoloRoster(humans, botsToAdd);
  enterGameScreen(getSelectedMap(), roster, 'local');
});

// ============================================================================
// ONLINE MULTIPLAYER (1–6 PLAYERS VIA UGTNetClient)
// ============================================================================

function openOnlineRoom(hostFlag, code) {
  clearLobbyError();
  if (net) { net.close(); net = null; }
  isHost = hostFlag;

  const selectedMap = getSelectedMap();
  net = new UGTNetClient({
    code,
    isHost: hostFlag,
    name: getPlayerName(),
    charId: myCharId,
    onStatus(_state, text) {
      $('net-status').textContent = text;
    },
    onError(errMsg) {
      leaveOnlineRoom();
      showLobbyError(errMsg);
    },
    onWelcome(msg) {
      if (msg.settings) applyRoomSettingsToUi(msg.settings);
    },
    onLobby(playersList, settings) {
      renderRoomRoster(playersList, settings);
    },
    onStart(payload) {
      winScore = Number(payload.winScore) || 12;
      myOnlineId = net.myId;
      hostSnapSeq = 0;
      lastAppliedSnapSeq = 0;
      lastSentPartsVersion = -1;
      lastGuestCriticalSig = '';
      lastHudSig = '';
      const syncedMap = normalizeMapData(payload.map, payload.map?.source || 'custom');
      enterGameScreen(syncedMap, payload.roster, 'online');
    },
    onSnapshot(snap, seq, events) {
      if (seq && seq < lastAppliedSnapSeq) return;
      if (seq) lastAppliedSnapSeq = seq;
      engine.applySnapshot(snap, myOnlineId);
      if (Array.isArray(events)) {
        const localSelfSounds = new Set(['jump', 'walljump', 'spring', 'coin', 'death', 'goal', 'postmortem']);
        for (const ev of events) {
          if (ev.playerId === myOnlineId && localSelfSounds.has(ev.type)) continue;
          audio.playEvent(ev);
        }
      }
      if (engine.phase === 'gameover') {
        showGameOverModal();
      }
      updateHudBar();
    },
    onGuestInput(guestId, inp) {
      if (!isHost || appScreen !== 'game') return;
      const p = engine.players.find((x) => x.id === guestId);
      if (!p || !inp) return;
      p.input.left = !!inp.l;
      p.input.right = !!inp.r;
      p.input.up = !!inp.u;
      p.input.down = !!inp.d;
      if (inp.jp) p.input.jumpPressed = true;
      p.input.jump = !!inp.j;
      p.input.sprint = !!inp.s;
      if (typeof inp.cx === 'number') p.boxCursorX = inp.cx;
      if (typeof inp.cy === 'number') p.boxCursorY = inp.cy;
      if (Number.isInteger(inp.gx)) p.placeGx = inp.gx;
      if (Number.isInteger(inp.gy)) p.placeGy = inp.gy;
      if (Number.isInteger(inp.ro)) p.placeRot = inp.ro;
      if (typeof inp.fl === 'boolean') p.placeFlipX = inp.fl;
    },
    onGuestState(guestId, st) {
      if (!isHost || appScreen !== 'game') return;
      engine.applyGuestRunnerState(guestId, st);
    },
    onGuestAction(guestId, act) {
      if (!isHost || appScreen !== 'game' || !act) return;
      if (Number.isInteger(act.rd) && act.rd !== engine.round) return;
      const p = engine.players.find((x) => x.id === guestId);
      if (!p) return;
      if (act.kind === 'grab') {
        if (typeof act.cx === 'number') p.boxCursorX = act.cx;
        if (typeof act.cy === 'number') p.boxCursorY = act.cy;
        engine.tryGrabPartyBoxItem(p, Number.isInteger(act.idx) && act.idx >= 0 ? act.idx : null);
      } else if (act.kind === 'place') {
        engine.tryPlacePlayerPart(p, {
          gx: act.gx,
          gy: act.gy,
          rot: act.rot,
          flipX: !!act.flipX
        });
      }
    },
    onBackLobby() {
      returnToOnlineWaitingRoom();
    }
  });

  myOnlineId = net.myId;
  if (hostFlag) {
    net.settings.mapId = selectedMap.id;
    net.settings.mapName = selectedMap.name;
    net.settings.winScore = winScore;
    net.settings.botCount = Number($('sel-room-bots').value) || 0;
  }

  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
  $('room-code-display').textContent = code;
  $('room-map-name').textContent = selectedMap.name;
  $('host-room-controls').classList.toggle('hidden', !hostFlag);
  $('btn-start-online').classList.toggle('hidden', !hostFlag);
  $('room-guest-hint').classList.toggle('hidden', hostFlag);

  net.connect();
}

function renderRoomRoster(playersList, settings) {
  $('roster-count').textContent = String(playersList.length);
  if (settings) applyRoomSettingsToUi(settings);

  const container = $('roster-list');
  container.replaceChildren();
  for (const p of playersList) {
    const card = document.createElement('div');
    card.className = 'roster-slot';
    const dot = document.createElement('span');
    dot.className = 'roster-dot';
    dot.style.background = p.color || '#cde291';
    const ch = CHARACTERS.find((c) => c.id === p.charId) || CHARACTERS[0];
    const info = document.createElement('div');
    const title = document.createElement('div');
    title.style.fontWeight = '800';
    title.style.fontSize = '13.5px';
    title.textContent = p.name + (p.isHost ? ' (Host)' : '') + (p.id === net?.myId ? ' · Du' : '');
    const sub = document.createElement('div');
    sub.className = 'gh-note';
    sub.textContent = ch.name;
    info.append(title, sub);
    card.append(dot, info);
    container.appendChild(card);
  }
}

function applyRoomSettingsToUi(settings) {
  if (settings.mapName) $('room-map-name').textContent = settings.mapName;
  if (settings.winScore) $('sel-room-score').value = String(settings.winScore);
  if (typeof settings.botCount === 'number') $('sel-room-bots').value = String(settings.botCount);
}

function leaveOnlineRoom() {
  if (net) {
    net.close();
    net = null;
  }
  appScreen = 'lobby';
  hud.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  roomView.classList.add('hidden');
  connectView.classList.remove('hidden');
}

function returnToOnlineWaitingRoom() {
  appScreen = 'lobby';
  hud.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  connectView.classList.add('hidden');
  roomView.classList.remove('hidden');
}

$('btn-create-room').addEventListener('click', () => {
  openOnlineRoom(true, generateRoomCode());
});

$('btn-join-room').addEventListener('click', () => {
  const code = (inputCode.value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (code.length !== 5) {
    showLobbyError('Bitte einen 5-stelligen Raumcode eingeben.');
    return;
  }
  openOnlineRoom(false, code);
});

inputCode.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') $('btn-join-room').click();
});

$('sel-room-bots').addEventListener('change', () => {
  if (net && isHost) net.setHostSettings({ botCount: Number($('sel-room-bots').value) || 0 });
});

$('sel-room-score').addEventListener('change', () => {
  if (net && isHost) {
    winScore = Number($('sel-room-score').value) || 12;
    net.setHostSettings({ winScore });
  }
});

$('btn-start-online').addEventListener('click', () => {
  if (!net || !isHost) return;
  const humans = net.getRosterArray().map((p) => ({
    id: p.id,
    name: p.name,
    slot: p.slot,
    charId: p.charId,
    color: p.color,
    isBot: false,
    localIndex: p.id === net.myId ? 0 : -1
  }));
  const extraBots = Math.max(0, Math.min(MAX_PLAYERS - humans.length, Number($('sel-room-bots').value) || 0));
  const roster = [...humans];
  for (let b = 0; b < extraBots && roster.length < MAX_PLAYERS; b++) {
    const slot = roster.length;
    roster.push({
      id: `BOT_${b + 1}`,
      name: BOT_NAMES[b % BOT_NAMES.length],
      slot,
      charId: CHARACTERS[slot % CHARACTERS.length].id,
      color: PLAYER_SLOT_COLORS[slot % PLAYER_SLOT_COLORS.length],
      isBot: true,
      localIndex: -1
    });
  }
  // If host plays alone in online room without guests or bots, add 1 bot so UCH scoring works properly
  if (roster.length < 2) {
    roster.push({
      id: 'BOT_1',
      name: BOT_NAMES[0],
      slot: 1,
      charId: CHARACTERS[1].id,
      color: PLAYER_SLOT_COLORS[1],
      isBot: true,
      localIndex: -1
    });
  }

  winScore = Number($('sel-room-score').value) || 12;
  const mapToPlay = cloneMapData(getSelectedMap());
  hostSnapSeq = 0;
  net.broadcastStart({
    map: mapToPlay,
    roster,
    winScore
  });
  enterGameScreen(mapToPlay, roster, 'online');
});

$('btn-leave-room').addEventListener('click', leaveOnlineRoom);

$('btn-copy-code').addEventListener('click', () => {
  if (net && window.GTMenu?.copyText) {
    window.GTMenu.copyText(net.code, $('btn-copy-code'), 'Code kopiert!');
  }
});
if (window.GTMenu?.bindCopyLink) {
  window.GTMenu.bindCopyLink('btn-copy-link', () => net?.code || '');
}
$('btn-hud-code').addEventListener('click', () => {
  if (net && window.GTMenu?.copyText) {
    window.GTMenu.copyText(net.code, $('btn-hud-code'), 'Kopiert!');
  }
});

// ============================================================================
// HUD & GAME OVER CONTROLS
// ============================================================================

function updateMuteIcon() {
  $('icon-hud-mute').className = audio.muted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
}
updateMuteIcon();

$('btn-hud-mute').addEventListener('click', () => {
  audio.toggleMute();
  updateMuteIcon();
});

$('btn-hud-menu').addEventListener('click', () => {
  if (gameMode === 'online' && net) {
    if (isHost) {
      net.broadcastBackToLobby();
      returnToOnlineWaitingRoom();
    } else {
      leaveOnlineRoom();
    }
    return;
  }
  appScreen = 'lobby';
  hud.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
});

function updateHudBar() {
  const sig = `${engine.round}|${engine.phase}|${engine.winScore}|` + engine.players.map((p) => `${p.id}:${p.score}`).join(',');
  if (sig === lastHudSig) return;
  lastHudSig = sig;

  const phaseNames = {
    partybox: 'Party-Box',
    place: 'Bauphase',
    countdown: 'Bereit…',
    run: 'Sprint zum Ziel!',
    score: 'Abrechnung',
    gameover: 'Match beendet'
  };
  $('hud-phase-pill').textContent = `Runde ${engine.round} · ${phaseNames[engine.phase] || ''} · Ziel: ${engine.winScore}`;

  const scEl = $('hud-scores');
  scEl.replaceChildren();
  for (const p of engine.players) {
    const chip = document.createElement('span');
    chip.className = 'score-chip';
    const dot = document.createElement('span');
    dot.className = 'score-dot';
    dot.style.background = p.color;
    const txt = document.createElement('span');
    txt.textContent = `${p.name}: ${p.score}`;
    chip.append(dot, txt);
    scEl.appendChild(chip);
  }
}

function showGameOverModal() {
  if (!gameoverOverlay.classList.contains('hidden')) return;
  gameoverOverlay.classList.remove('hidden');

  const sorted = [...engine.players].sort((a, b) => b.score - a.score);
  const winners = engine.players.filter((p) => engine.winnerIds.includes(p.id));
  $('go-winner-title').textContent = winners.length > 1
    ? `Unentschieden: ${winners.map((w) => w.name).join(' & ')}!`
    : `${winners[0]?.name || sorted[0]?.name || 'Sieger'} gewinnt das Match!`;

  const list = $('go-standings');
  list.replaceChildren();
  sorted.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = 'standing-row';
    const left = document.createElement('span');
    left.style.color = p.color;
    left.textContent = `${idx + 1}. ${p.name}`;
    const right = document.createElement('span');
    right.textContent = `${p.score} Punkte`;
    row.append(left, right);
    list.appendChild(row);
  });

  $('btn-go-rematch').classList.toggle('hidden', gameMode === 'online' && !isHost);
}

$('btn-go-rematch').addEventListener('click', () => {
  gameoverOverlay.classList.add('hidden');
  if (gameMode === 'online' && net && isHost) {
    const cleanMap = cloneMapData(getSelectedMap());
    hostSnapSeq = 0;
    net.broadcastStart({ map: cleanMap, roster: lastMatchRoster, winScore });
    enterGameScreen(cleanMap, lastMatchRoster, 'online');
  } else if (lastMatchMap && lastMatchRoster) {
    enterGameScreen(cloneMapData(lastMatchMap), lastMatchRoster, gameMode);
  }
});

$('btn-go-lobby').addEventListener('click', () => {
  $('btn-hud-menu').click();
});

// ============================================================================
// MAP EDITOR & GITHUB SAVE MODAL
// ============================================================================

function buildEditorPaletteDom() {
  const pal = $('ed-parts-palette');
  pal.replaceChildren();
  for (const part of getEditorPaletteParts()) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ed-part-btn' + (editor.state.tool === 'part' && editor.state.selectedPart === part.id ? ' active' : '');
    btn.dataset.part = part.id;
    btn.title = part.desc;
    const dot = document.createElement('span');
    dot.className = 'ed-part-dot';
    dot.style.background = part.color;
    const lbl = document.createElement('span');
    lbl.textContent = part.name;
    btn.append(dot, lbl);
    btn.addEventListener('click', () => {
      editor.state.tool = 'part';
      editor.state.selectedPart = part.id;
      syncEditorToolbarActiveStates();
    });
    pal.appendChild(btn);
  }
}

function syncEditorToolbarActiveStates() {
  document.querySelectorAll('#ed-core-tools .ed-tool-btn').forEach((btn) => {
    btn.classList.toggle('active', editor.state.tool === btn.dataset.tool);
  });
  document.querySelectorAll('#ed-parts-palette .ed-part-btn').forEach((btn) => {
    btn.classList.toggle('active', editor.state.tool === 'part' && editor.state.selectedPart === btn.dataset.part);
  });
  $('editor-map-title').value = editor.state.map.name;
  $('sel-ed-biome').value = editor.state.map.biome;
  $('sel-ed-size').value = editor.state.map.size;
  $('sel-ed-hazard').value = editor.state.map.gimmicks.floorHazard;
  $('chk-ed-wind').checked = !!editor.state.map.gimmicks.frostWind;
  $('chk-ed-wheel').checked = !!editor.state.map.gimmicks.waterwheel.enabled;
  $('chk-ed-pendulum').checked = !!editor.state.map.gimmicks.pendulum.enabled;
  $('chk-ed-indestructible').checked = !!editor.state.indestructible;
}

function openMapEditor(templateMap = null) {
  appScreen = 'editor';
  lobbyOverlay.classList.add('hidden');
  hud.classList.add('hidden');
  editorUi.classList.remove('hidden');
  editor.openWithMap(templateMap);
  buildEditorPaletteDom();
  syncEditorToolbarActiveStates();
}

$('btn-top-editor').addEventListener('click', () => openMapEditor(null));
$('btn-open-editor').addEventListener('click', () => openMapEditor(null));

$('btn-editor-exit').addEventListener('click', () => {
  if (editor.testing) editor.toggleTestRun();
  editor.close();
  appScreen = 'lobby';
  editorUi.classList.add('hidden');
  lobbyOverlay.classList.remove('hidden');
  renderMapList();
});

$('editor-map-title').addEventListener('input', (e) => {
  editor.state.map.name = e.target.value;
});

document.querySelectorAll('#ed-core-tools .ed-tool-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    editor.state.tool = btn.dataset.tool;
    syncEditorToolbarActiveStates();
  });
});

$('btn-ed-rot').addEventListener('click', () => editor.rotateSelection());
$('btn-ed-flip').addEventListener('click', () => editor.flipSelection());
$('chk-ed-indestructible').addEventListener('change', (e) => {
  editor.state.indestructible = e.target.checked;
});

$('sel-ed-biome').addEventListener('change', (e) => editor.setBiome(e.target.value));
$('sel-ed-size').addEventListener('change', (e) => editor.setSize(e.target.value));
$('sel-ed-hazard').addEventListener('change', (e) => editor.setFloorHazard(e.target.value));
$('chk-ed-wind').addEventListener('change', (e) => editor.setFrostWind(e.target.checked));
$('chk-ed-wheel').addEventListener('change', (e) => {
  editor.toggleWaterwheel(e.target.checked);
  syncEditorToolbarActiveStates();
});
$('chk-ed-pendulum').addEventListener('change', (e) => {
  editor.togglePendulum(e.target.checked);
  syncEditorToolbarActiveStates();
});

$('btn-editor-undo').addEventListener('click', () => {
  if (editor.undo()) syncEditorToolbarActiveStates();
});
$('btn-editor-redo').addEventListener('click', () => {
  if (editor.redo()) syncEditorToolbarActiveStates();
});
$('btn-editor-test').addEventListener('click', () => editor.toggleTestRun());

$('btn-editor-play-now').addEventListener('click', () => {
  if (editor.testing) editor.toggleTestRun();
  editor.state.map.name = ($('editor-map-title').value || 'Meine Garten-Arena').trim();
  const saved = saveLocalMap(editor.state.map);
  selectedMapId = saved.id;
  editor.close();
  const botsToUse = Math.max(1, Math.min(5, botCount || 3));
  const roster = buildLocalOrSoloRoster(1, botsToUse);
  enterGameScreen(saved, roster, 'solo');
});

$('btn-ed-clear').addEventListener('click', () => editor.clearMap());
$('btn-ed-import').addEventListener('click', () => $('file-ed-import').click());
$('file-ed-import').addEventListener('change', (ev) => {
  const file = ev.target.files?.[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      editor.openWithMap(normalizeMapData(parsed, 'local'));
      syncEditorToolbarActiveStates();
    } catch (_) {
      alert('Die gewählte Datei ist keine gültige Map-JSON.');
    }
  };
  reader.readAsText(file);
  ev.target.value = '';
});

// ---- GitHub Publish Modal ----

function showGhStatus(htmlOrText, isError = false, asHtml = false) {
  const el = $('gh-status-msg');
  el.classList.remove('hidden');
  el.classList.toggle('error', isError);
  if (asHtml) el.innerHTML = htmlOrText;
  else el.textContent = htmlOrText;
}

function collectMetadataIntoEditorMap() {
  editor.state.map.name = ($('gh-map-name').value || 'Meine Garten-Arena').trim().slice(0, 40);
  editor.state.map.author = ($('gh-map-author').value || getPlayerName()).trim().slice(0, 24);
  editor.state.map.description = ($('gh-map-desc').value || '').trim().slice(0, 140);
  editor.state.map.difficulty = $('gh-map-diff').value || 'Mittel';
  $('editor-map-title').value = editor.state.map.name;
}

function getModalRepoConfig() {
  const owner = ($('gh-repo-owner').value || 'GreenThumb-org').trim();
  const repo = ($('gh-repo-name').value || 'Boardgames').trim();
  const branch = ($('gh-repo-branch').value || 'main').trim();
  saveRepoOverride({ owner, repo, branch });
  $('gh-target-path').textContent = `${owner}/${repo}/UltimateGreenThumb/maps/`;
  return { owner, repo, branch, mapsDir: 'UltimateGreenThumb/maps' };
}

$('btn-editor-github-modal').addEventListener('click', () => {
  if (editor.testing) editor.toggleTestRun();
  const cfg = detectRepoConfig();
  $('gh-map-name').value = ($('editor-map-title').value || editor.state.map.name || '').trim();
  $('gh-map-author').value = editor.state.map.author || getPlayerName();
  $('gh-map-desc').value = editor.state.map.description || '';
  $('gh-map-diff').value = editor.state.map.difficulty || 'Mittel';
  $('gh-repo-owner').value = cfg.owner;
  $('gh-repo-name').value = cfg.repo;
  $('gh-repo-branch').value = cfg.branch;
  $('gh-target-path').textContent = `${cfg.owner}/${cfg.repo}/${cfg.mapsDir}/`;
  $('gh-pat-input').value = getSavedGitHubToken();
  $('gh-status-msg').classList.add('hidden');
  githubModal.classList.remove('hidden');
});

$('btn-gh-close').addEventListener('click', () => githubModal.classList.add('hidden'));
githubModal.addEventListener('click', (e) => {
  if (e.target === githubModal) githubModal.classList.add('hidden');
});

['gh-repo-owner', 'gh-repo-name', 'gh-repo-branch'].forEach((id) => {
  $(id).addEventListener('input', getModalRepoConfig);
});

$('btn-gh-save-local').addEventListener('click', () => {
  collectMetadataIntoEditorMap();
  const saved = saveLocalMap(editor.state.map);
  selectedMapId = saved.id;
  renderMapList();
  showGhStatus(`Lokal im Browser gespeichert als „${saved.name}“! Sofort in allen Modi spielbar.`);
});

$('btn-gh-download-json').addEventListener('click', () => {
  collectMetadataIntoEditorMap();
  editor.exportJsonFile();
  showGhStatus('JSON-Datei heruntergeladen.');
});

$('btn-gh-api-push').addEventListener('click', async () => {
  collectMetadataIntoEditorMap();
  const repoConfig = getModalRepoConfig();
  const pat = ($('gh-pat-input').value || '').trim();
  setSavedGitHubToken(pat);
  saveLocalMap(editor.state.map);

  const btn = $('btn-gh-api-push');
  btn.disabled = true;
  showGhStatus('Sende Map an die GitHub API…');

  try {
    const res = await commitMapToGitHub(editor.state.map, { token: pat, repoConfig });
    selectedMapId = res.map.id;
    await refreshCommunityMaps(false);
    const safeUrl = res.htmlUrl.replace(/"/g, '&quot;');
    showGhStatus(
      `Erfolgreich auf GitHub gespeichert (<a href="${safeUrl}" target="_blank" rel="noopener">${res.filename} öffnen</a>)! Die Map ist ab sofort in „GitHub Community“ verfügbar.`,
      false,
      true
    );
  } catch (err) {
    showGhStatus(err.message || 'GitHub-Upload fehlgeschlagen.', true);
  } finally {
    btn.disabled = false;
  }
});

$('btn-gh-web-commit').addEventListener('click', () => {
  collectMetadataIntoEditorMap();
  const repoConfig = getModalRepoConfig();
  saveLocalMap(editor.state.map);
  const info = buildGitHubWebCreateUrl(editor.state.map, repoConfig);
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(info.jsonText).catch(() => {});
  }
  window.open(info.url, '_blank', 'noopener');
  showGhStatus(
    info.usedClipboardOnly
      ? `GitHub wurde geöffnet und das Map-JSON in deine Zwischenablage kopiert – füge es dort ein und klicke auf „Commit changes“!`
      : `GitHub „Neue Datei erstellen“ (${info.filename}) wurde vorbefüllt geöffnet – einfach auf „Commit changes“ klicken!`
  );
});

// ============================================================================
// UNIFIED INPUT: MOUSE, KEYBOARD (UP TO 6 LOCAL PLAYERS) & HTML5 GAMEPADS
// ============================================================================

const heldKeys = new Set();

// Local keyboard bindings for up to 6 couch players
const KEY_PRESETS = [
  // P1: WASD + Space, R/F, ShiftLeft
  { left: 'KeyA', right: 'KeyD', up: 'KeyW', down: 'KeyS', jump: 'Space', altJump: 'KeyW', rot: 'KeyR', flip: 'KeyF', sprint: 'ShiftLeft' },
  // P2: Arrows + Enter, Period/Comma, ShiftRight
  { left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp', down: 'ArrowDown', jump: 'Enter', altJump: 'ArrowUp', rot: 'Period', flip: 'Comma', sprint: 'ShiftRight' },
  // P3: IJKL + U, O/P
  { left: 'KeyJ', right: 'KeyL', up: 'KeyI', down: 'KeyK', jump: 'KeyU', altJump: 'KeyI', rot: 'KeyO', flip: 'KeyP', sprint: 'KeyH' },
  // P4: Numpad 8456 + Numpad0, Numpad7/Numpad9
  { left: 'Numpad4', right: 'Numpad6', up: 'Numpad8', down: 'Numpad5', jump: 'Numpad0', altJump: 'Numpad8', rot: 'Numpad7', flip: 'Numpad9', sprint: 'NumpadAdd' },
  // P5: TFGH + Y/Z (German QWERTZ friendly)
  { left: 'KeyF', right: 'KeyH', up: 'KeyT', down: 'KeyG', jump: 'KeyZ', altJump: 'KeyT', rot: 'KeyV', flip: 'KeyB', sprint: 'KeyC' },
  // P6: Home/End/Delete/PageDown cluster
  { left: 'Delete', right: 'PageDown', up: 'Home', down: 'End', jump: 'Insert', altJump: 'Home', rot: 'PageUp', flip: 'Backslash', sprint: 'RightControl' }
];

function findLocalControlledPlayer(localIndex) {
  if (gameMode === 'online') {
    return localIndex === 0 ? engine.players.find((p) => p.id === myOnlineId) : null;
  }
  return engine.players.find((p) => p.localIndex === localIndex);
}

window.addEventListener('keydown', (e) => {
  // Ignore shortcuts when typing in an input field
  const tag = document.activeElement?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

  if (appScreen === 'editor') {
    if (e.key === 'Escape' && editor.testing) {
      editor.toggleTestRun();
      return;
    }
    if (!editor.testing) {
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') {
        e.preventDefault();
        if (editor.undo()) syncEditorToolbarActiveStates();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.code === 'KeyY') {
        e.preventDefault();
        if (editor.redo()) syncEditorToolbarActiveStates();
        return;
      }
      if (e.code === 'KeyR') { editor.rotateSelection(); return; }
      if (e.code === 'KeyF') { editor.flipSelection(); return; }
      return;
    }
  }

  if (appScreen !== 'game' && !(appScreen === 'editor' && editor.testing)) return;

  const fresh = !heldKeys.has(e.code);
  heldKeys.add(e.code);

  const maxActiveLocal = (gameMode === 'local') ? localHumansCount : 1;
  for (let idx = 0; idx < maxActiveLocal; idx++) {
    const preset = KEY_PRESETS[idx];
    const p = findLocalControlledPlayer(idx);
    if (!p || !preset) continue;

    // Also allow Arrow keys for P1 when playing solo or online!
    const soloArrows = maxActiveLocal === 1;
    if (fresh) {
      if (e.code === preset.jump || e.code === preset.altJump || (soloArrows && (e.code === 'ArrowUp' || e.code === 'Enter'))) {
        if (engine.phase === 'run') {
          p.input.jumpPressed = true;
        } else if (engine.phase === 'partybox' && !p.pickedPart) {
          if (gameMode === 'online' && !isHost && net) {
            net.sendAction({ kind: 'grab', rd: engine.round, cx: p.boxCursorX, cy: p.boxCursorY });
          } else {
            p.input.actionPressed = true;
          }
        } else if (engine.phase === 'place' && !p.placed) {
          if (gameMode === 'online' && !isHost && net) {
            net.sendAction({ kind: 'place', rd: engine.round, gx: p.placeGx, gy: p.placeGy, rot: p.placeRot, flipX: p.placeFlipX });
          } else {
            p.input.actionPressed = true;
          }
        }
      }
      if (e.code === preset.rot) {
        if (engine.phase === 'place') {
          p.placeRot = (p.placeRot + 1) % 4;
        }
      }
      if (e.code === preset.flip) {
        if (engine.phase === 'place') {
          p.placeFlipX = !p.placeFlipX;
        }
      }
      // Grid cursor step in place phase via keyboard
      if (engine.phase === 'place' && !p.placed) {
        if (e.code === preset.left || (soloArrows && e.code === 'ArrowLeft')) p.placeGx = Math.max(0, p.placeGx - 1);
        if (e.code === preset.right || (soloArrows && e.code === 'ArrowRight')) p.placeGx = Math.min(engine.map.cols - 1, p.placeGx + 1);
        if (e.code === preset.up || (soloArrows && e.code === 'ArrowUp')) p.placeGy = Math.max(0, p.placeGy - 1);
        if (e.code === preset.down || (soloArrows && e.code === 'ArrowDown')) p.placeGy = Math.min(engine.map.rows - 1, p.placeGy + 1);
      }
    }
  }

  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
    e.preventDefault();
  }
});

window.addEventListener('keyup', (e) => {
  heldKeys.delete(e.code);
});

// Continuous keyboard & Gamepad polling for up to 6 players
const prevPadButtons = new Map();

function pollLocalInputs() {
  const maxActiveLocal = (gameMode === 'local') ? localHumansCount : 1;
  const soloArrows = maxActiveLocal === 1;

  for (let idx = 0; idx < maxActiveLocal; idx++) {
    const p = findLocalControlledPlayer(idx);
    const preset = KEY_PRESETS[idx];
    if (!p || !preset) continue;

    p.input.left = heldKeys.has(preset.left) || (soloArrows && heldKeys.has('ArrowLeft'));
    p.input.right = heldKeys.has(preset.right) || (soloArrows && heldKeys.has('ArrowRight'));
    p.input.up = heldKeys.has(preset.up) || (soloArrows && heldKeys.has('ArrowUp'));
    p.input.down = heldKeys.has(preset.down) || (soloArrows && heldKeys.has('ArrowDown'));
    p.input.jump = heldKeys.has(preset.jump) || heldKeys.has(preset.altJump) || (soloArrows && heldKeys.has('ArrowUp'));
    p.input.sprint = heldKeys.has(preset.sprint) || (soloArrows && heldKeys.has('ShiftRight'));
  }

  // HTML5 Gamepads (supports 1–6 gamepads mapped to local slots!)
  if (typeof navigator.getGamepads === 'function') {
    const pads = navigator.getGamepads() || [];
    for (let gi = 0; gi < pads.length && gi < maxActiveLocal; gi++) {
      const gp = pads[gi];
      if (!gp) continue;
      const p = findLocalControlledPlayer(gi);
      if (!p) continue;

      const prev = prevPadButtons.get(gp.index) || {};
      const axX = gp.axes[0] || 0;
      const axY = gp.axes[1] || 0;
      const dLeft = gp.buttons[14]?.pressed || axX < -0.38;
      const dRight = gp.buttons[15]?.pressed || axX > 0.38;
      const dUp = gp.buttons[12]?.pressed || axY < -0.38;
      const dDown = gp.buttons[13]?.pressed || axY > 0.38;
      const btnA = !!gp.buttons[0]?.pressed;
      const btnX = !!(gp.buttons[2]?.pressed || gp.buttons[5]?.pressed);
      const btnY = !!(gp.buttons[3]?.pressed || gp.buttons[4]?.pressed);
      const btnSprint = !!(gp.buttons[1]?.pressed || gp.buttons[7]?.pressed);

      if (dLeft) p.input.left = true;
      if (dRight) p.input.right = true;
      if (dUp) p.input.up = true;
      if (dDown) p.input.down = true;
      if (btnA) p.input.jump = true;
      if (btnSprint) p.input.sprint = true;

      if (btnA && !prev.a) {
        if (engine.phase === 'run') {
          p.input.jumpPressed = true;
        } else if (engine.phase === 'partybox' && !p.pickedPart) {
          if (gameMode === 'online' && !isHost && net) {
            net.sendAction({ kind: 'grab', rd: engine.round, cx: p.boxCursorX, cy: p.boxCursorY });
          } else {
            p.input.actionPressed = true;
          }
        } else if (engine.phase === 'place' && !p.placed) {
          if (gameMode === 'online' && !isHost && net) {
            net.sendAction({ kind: 'place', rd: engine.round, gx: p.placeGx, gy: p.placeGy, rot: p.placeRot, flipX: p.placeFlipX });
          } else {
            p.input.actionPressed = true;
          }
        }
      }
      if (btnX && !prev.x && engine.phase === 'place') p.placeRot = (p.placeRot + 1) % 4;
      if (btnY && !prev.y && engine.phase === 'place') p.placeFlipX = !p.placeFlipX;

      if (engine.phase === 'place' && !p.placed) {
        if (dLeft && !prev.dl) p.placeGx = Math.max(0, p.placeGx - 1);
        if (dRight && !prev.dr) p.placeGx = Math.min(engine.map.cols - 1, p.placeGx + 1);
        if (dUp && !prev.du) p.placeGy = Math.max(0, p.placeGy - 1);
        if (dDown && !prev.dd) p.placeGy = Math.min(engine.map.rows - 1, p.placeGy + 1);
      }

      prevPadButtons.set(gp.index, { a: btnA, x: btnX, y: btnY, dl: dLeft, dr: dRight, du: dUp, dd: dDown });
    }
  }
}

// ---- Canvas Mouse Interaction (Editor + Party-Box Grab + Placement) ----

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('pointermove', (e) => {
  if (appScreen === 'editor' && !editor.testing) {
    editor.handlePointerMove(e.clientX, e.clientY);
    return;
  }
  if (appScreen !== 'game') return;
  const p = findLocalControlledPlayer(0);
  if (!p) return;

  if (engine.phase === 'partybox' && !p.pickedPart) {
    const pos = renderer.screenToPartyBox(e.clientX, e.clientY);
    p.boxCursorX = pos.nx;
    p.boxCursorY = pos.ny;
  } else if (engine.phase === 'place' && !p.placed) {
    const g = renderer.screenToGrid(e.clientX, e.clientY);
    if (g.gx >= 0 && g.gx < engine.map.cols && g.gy >= 0 && g.gy < engine.map.rows) {
      p.placeGx = g.gx;
      p.placeGy = g.gy;
    }
  }
});

canvas.addEventListener('pointerdown', (e) => {
  audio.ensure();
  if (appScreen === 'editor' && !editor.testing) {
    editor.handlePointerDown(e.clientX, e.clientY, e.button);
    return;
  }
  if (appScreen !== 'game') return;
  const p = findLocalControlledPlayer(0);
  if (!p) return;

  if (engine.phase === 'partybox' && e.button === 0 && !p.pickedPart) {
    const pos = renderer.screenToPartyBox(e.clientX, e.clientY);
    p.boxCursorX = pos.nx;
    p.boxCursorY = pos.ny;
    const hitIdx = renderer.hitTestPartyBoxItem(e.clientX, e.clientY, engine.partyBoxItems);
    if (gameMode === 'online' && !isHost && net) {
      net.sendAction({ kind: 'grab', rd: engine.round, idx: hitIdx, cx: p.boxCursorX, cy: p.boxCursorY });
    } else {
      engine.tryGrabPartyBoxItem(p, hitIdx >= 0 ? hitIdx : null);
    }
  } else if (engine.phase === 'place' && !p.placed) {
    if (e.button === 2) {
      p.placeRot = (p.placeRot + 1) % 4;
    } else if (e.button === 1) {
      p.placeFlipX = !p.placeFlipX;
    } else if (e.button === 0) {
      const g = renderer.screenToGrid(e.clientX, e.clientY);
      if (g.gx >= 0 && g.gx < engine.map.cols && g.gy >= 0 && g.gy < engine.map.rows) {
        p.placeGx = g.gx;
        p.placeGy = g.gy;
      }
      if (gameMode === 'online' && !isHost && net) {
        net.sendAction({
          kind: 'place',
          rd: engine.round,
          gx: p.placeGx,
          gy: p.placeGy,
          rot: p.placeRot,
          flipX: p.placeFlipX
        });
      } else {
        engine.tryPlacePlayerPart(p);
      }
    }
  }
});

window.addEventListener('pointerup', () => {
  if (appScreen === 'editor') editor.handlePointerUp();
});

canvas.addEventListener('wheel', (e) => {
  if (appScreen === 'editor' && !editor.testing) {
    editor.rotateSelection();
    return;
  }
  if (appScreen === 'game' && engine.phase === 'place') {
    const p = findLocalControlledPlayer(0);
    if (p && !p.placed) {
      p.placeRot = (p.placeRot + (e.deltaY > 0 ? 1 : 3)) % 4;
    }
  }
}, { passive: true });

// ============================================================================
// MAIN 60HZ GAME & RENDER LOOP
// ============================================================================

let previewMapId = '';
let lastTime = performance.now();
let accumulator = 0;
const FIXED_DT = 1 / 60;

function frame(now) {
  const frameDt = Math.min(0.1, (now - lastTime) / 1000);
  lastTime = now;

  if (appScreen === 'editor' && !editor.testing) {
    renderer.renderEditor(editor.state);
    requestAnimationFrame(frame);
    return;
  }

  if (appScreen === 'game' || (appScreen === 'editor' && editor.testing)) {
    pollLocalInputs();

    if (gameMode === 'online' && !isHost && net) {
      // Full 60Hz local physics for our own character + smooth 60Hz interpolation for all remote players!
      accumulator += frameDt;
      let subSteps = 0;
      while (accumulator >= FIXED_DT && subSteps < 4) {
        engine.stepLocalClient(FIXED_DT, myOnlineId);
        accumulator -= FIXED_DT;
        subSteps += 1;
      }

      // Immediate zero-latency local sound effects for our own jumps, springs, coins, death & goal
      const localEvs = engine.drainEvents();
      for (const ev of localEvs) audio.playEvent(ev);

      const me = findLocalControlledPlayer(0);
      if (me) {
        if (engine.phase === 'run') {
          const statePacket = {
            x: Number(me.x.toFixed(1)),
            y: Number(me.y.toFixed(1)),
            vx: Math.round(me.vx),
            vy: Math.round(me.vy),
            fc: me.facing,
            og: me.onGround ? 1 : 0,
            wd: me.wallDir,
            al: me.alive ? 1 : 0,
            fn: me.finished ? 1 : 0,
            pm: me.postMortem ? 1 : 0,
            ch: me.coinsHeld,
            ko: me.killedByOwnerId || undefined,
            kr: me.killedByReason || undefined
          };
          const critSig = `${statePacket.al}|${statePacket.fn}|${statePacket.pm}|${statePacket.ch}`;
          const isCritical = critSig !== lastGuestCriticalSig;
          if (isCritical || now - lastInputSentAt >= 36) {
            net.sendGuestState(statePacket, isCritical);
            lastGuestCriticalSig = critSig;
            lastInputSentAt = now;
          }
        } else if (engine.phase === 'partybox' || engine.phase === 'place') {
          lastGuestCriticalSig = '';
          const cursorPacket = {
            cx: Number(me.boxCursorX.toFixed(3)),
            cy: Number(me.boxCursorY.toFixed(3)),
            gx: me.placeGx,
            gy: me.placeGy,
            ro: me.placeRot,
            fl: me.placeFlipX
          };
          const sig = JSON.stringify(cursorPacket);
          if (sig !== lastInputSig && now - lastInputSentAt >= 55) {
            net.sendInput(cursorPacket);
            lastInputSig = sig;
            lastInputSentAt = now;
          }
        }
      }
    } else {
      // Host / Solo / Local / Editor Test steps fixed 60Hz simulation
      accumulator += frameDt;
      let subSteps = 0;
      while (accumulator >= FIXED_DT && subSteps < 4) {
        if (!editor.testing) bots.updateBots(engine, FIXED_DT);
        engine.step(FIXED_DT);
        accumulator -= FIXED_DT;
        subSteps += 1;
      }

      const evs = engine.drainEvents();
      for (const ev of evs) audio.playEvent(ev);

      if (gameMode === 'online' && isHost && net) {
        const partsDirty = engine.partsVersion !== lastSentPartsVersion || engine.phase === 'place' || engine.phase === 'countdown';
        if (evs.length > 0 || now - lastSnapSentAt >= 40) {
          hostSnapSeq += 1;
          net.broadcastSnapshot(engine.exportSnapshot(partsDirty), hostSnapSeq, evs);
          lastSentPartsVersion = engine.partsVersion;
          lastSnapSentAt = now;
        }
      }

      if (evNeedsHudRefresh(evs)) updateHudBar();
      if (engine.phase === 'gameover') showGameOverModal();
    }

    renderer.renderGame(engine, localPlayerIds);
  } else {
    // Subtle animated background preview behind Lobby!
    engine.runTime += frameDt * 0.5;
    if (previewMapId !== selectedMapId || engine.phase !== 'idle') {
      previewMapId = selectedMapId;
      engine.phase = 'idle';
      engine.players = [];
      engine.loadMap(getSelectedMap());
    }
    renderer.renderGame(engine, []);
  }

  requestAnimationFrame(frame);
}

function evNeedsHudRefresh(evs) {
  return evs.some((e) => e.type === 'phase' || e.type === 'score' || e.type === 'gameover');
}

// ============================================================================
// INIT, URL ROOM CODE & THUMBPARTY AUTO-JOIN
// ============================================================================

renderCharacterPicker();
renderMapList();
refreshCommunityMaps(false);

(function handleUrlJoinAndPartyMode() {
  const qs = new URLSearchParams(window.location.search);
  const isParty = qs.get('party') === '1';
  const role = qs.get('role') || '';
  const partyName = (qs.get('name') || '').trim().slice(0, 16);
  const targetPlayers = Math.max(2, Math.min(MAX_PLAYERS, Number(qs.get('players')) || 2));

  if (partyName) {
    inputName.value = partyName;
  }

  if (isParty && qs.get('code')) {
    const code = qs.get('code').trim().toUpperCase().slice(0, 5);
    openOnlineRoom(role === 'host', code);
    if (role === 'host') {
      const checkReady = setInterval(() => {
        if (!net || appScreen === 'game') { clearInterval(checkReady); return; }
        if (net.getRosterArray().length >= targetPlayers) {
          clearInterval(checkReady);
          $('btn-start-online').click();
        }
      }, 600);
    }
    return;
  }

  if (window.GTMenu?.prefillCodeFromUrl) {
    window.GTMenu.prefillCodeFromUrl(inputCode, (code) => {
      if (code && code.length === 5) {
        openOnlineRoom(false, code);
      }
    });
  }
})();

requestAnimationFrame(frame);
