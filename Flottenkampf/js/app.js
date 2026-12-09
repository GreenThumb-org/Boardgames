import {
  MAX_PLAYERS,
  MODES,
  SHIPS,
  TEAM_THEMES,
  getTeamForSeat,
  getDisplayTheme,
  areAllies,
  getTargetBoardIndex,
  getTorpedoCells,
  getSonarCells,
  createMatch,
  applyAction,
  toPublicView
} from './engine.js';
import { NavalAudio } from './audio.js';
import { routeChatMessage } from './chat.js';

// ---------- DOM ----------
const topbarModeLabel = document.getElementById('topbar-mode-label');
const lobbyView = document.getElementById('lobby-view');
const gameView = document.getElementById('game-view');
const connectStep = document.getElementById('connect-step');
const roomStep = document.getElementById('room-step');

const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreate = document.getElementById('btn-create');
const btnJoin = document.getElementById('btn-join');
const lobbyError = document.getElementById('lobby-error');

const roomCodeEl = document.getElementById('room-code');
const btnCopyCode = document.getElementById('btn-copy-code');
const connStatus = document.getElementById('conn-status');
const modeButtons = Array.from(document.querySelectorAll('#mode-group .seg-btn'));
const tacticalButtons = Array.from(document.querySelectorAll('#tactical-group .seg-btn'));
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnStart = document.getElementById('btn-start');
const roomHint = document.getElementById('room-hint');

const btnMute = document.getElementById('btn-mute');
const btnLeave = document.getElementById('btn-leave');

const turnBanner = document.getElementById('turn-banner');
const toolsPanel = document.getElementById('tools-panel');
const toolFire = document.getElementById('tool-fire');
const toolSonar = document.getElementById('tool-sonar');
const toolTorpedo = document.getElementById('tool-torpedo');
const btnRotateTorpedo = document.getElementById('btn-rotate-torpedo');
const playersCards = document.getElementById('players-cards');
const battleLog = document.getElementById('battle-log');
const gameoverBar = document.getElementById('gameover-bar');
const winnerTitle = document.getElementById('winner-title');
const btnRematch = document.getElementById('btn-rematch');
const btnBackLobby = document.getElementById('btn-back-lobby');

const sinkToast = document.getElementById('sink-toast');
const oceanBoardsEl = document.getElementById('ocean-boards');
const chatMessagesEl = document.getElementById('chat-messages');
const chatForm = document.getElementById('chat-form');
const chatInput = document.getElementById('chat-input');
const chatPrefixTeam = document.getElementById('chat-prefix-team');
const chatPrefixMsg = document.getElementById('chat-prefix-msg');

// ---------- State ----------
const audio = new NavalAudio();
let room = null;
let isHost = false;
let roomCode = '';
let mySeat = 0;

let lobbyMode = MODES.FFA;
let lobbyTactical = true;
let roster = [];

let hostState = null;
let publicView = null;

let selectedTool = 'fire'; // 'fire' | 'sonar' | 'torpedo'
let torpedoVertical = false;
let hoveredCell = -1;
let lastAnimatedSunkId = null;
let sinkToastTimer = null;

// Rendered board DOM cache: boardIdx -> { frame, headerTitle, headerSub, cellEls }
let builtBoardSignature = '';
const boardViews = new Map();

inputName.value = localStorage.getItem('flottenkampf_name') || '';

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

// ---------- Dynamic Board DOM Builder (1x 16x16 for FFA OR 2x 12x12 for 2v2) ----------
function ensureBoardsDOM(view) {
  const isTeams = view.mode === MODES.TEAMS;
  const sig = `${view.mode}_${view.boardSize}_${mySeat}`;
  if (builtBoardSignature === sig) return;

  builtBoardSignature = sig;
  boardViews.clear();
  oceanBoardsEl.innerHTML = '';
  oceanBoardsEl.classList.toggle('dual-boards', isTeams);

  const myTeam = getTeamForSeat(mySeat, view.mode);
  const targetBoardIdx = getTargetBoardIndex(view, mySeat);

  // In 2v2: Left = own team board (readonly), Right = enemy team board (clickable target)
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
function renderLobby() {
  roomCodeEl.textContent = roomCode;
  rosterCount.textContent = String(roster.length);

  for (const b of modeButtons) {
    b.classList.toggle('active', b.dataset.mode === lobbyMode);
    b.disabled = !isHost;
  }
  for (const b of tacticalButtons) {
    b.classList.toggle('active', (b.dataset.tactical === '1') === lobbyTactical);
    b.disabled = !isHost;
  }

  rosterList.innerHTML = '';
  roster.forEach((p, idx) => {
    const row = document.createElement('div');
    row.className = 'roster-row';
    const theme = getDisplayTheme(idx, lobbyMode);
    const left = document.createElement('span');
    const dot = document.createElement('span');
    dot.className = 'dot';
    dot.style.background = theme.color;
    left.append(dot, document.createTextNode(p.name + (idx === mySeat ? ' (Du)' : '')));

    const right = document.createElement('span');
    right.className = 'muted';
    right.textContent = `${theme.name}${idx === 0 ? ' · Host' : ''}`;
    row.append(left, right);
    rosterList.appendChild(row);
  });

  btnStart.classList.toggle('hidden', !isHost);
  const canStart = lobbyMode === MODES.TEAMS ? roster.length === 4 : roster.length >= 2;
  btnStart.disabled = !canStart;

  if (isHost) {
    roomHint.textContent = lobbyMode === MODES.TEAMS && roster.length !== 4
      ? 'Für 2v2 Teams werden genau 4 Spieler benötigt (oder wechsle auf Free-For-All).'
      : roster.length < 2
        ? 'Teile den Raumcode – ab 2 Spielern kannst du die Schlacht starten!'
        : 'Alle bereit! Klicke auf „Schlacht starten“.';
  } else {
    roomHint.textContent = 'Warte darauf, dass der Host die Schlacht startet...';
  }
}

// ---------- Host Networking ----------
function hostBroadcastLobby() {
  if (!isHost || !room) return;
  const cleanRoster = roster.map((r, i) => ({ name: r.name, seat: i }));
  for (const r of roster) {
    if (r.peerId) {
      room.send({
        type: 'lobby',
        seat: r.seat,
        mode: lobbyMode,
        tactical: lobbyTactical,
        roster: cleanRoster
      }, r.peerId);
    }
  }
  renderLobby();
}

function hostBroadcastState(sfxEvent = null) {
  if (!isHost || !hostState || !room) return;
  publicView = toPublicView(hostState, 0);
  for (const r of roster) {
    if (r.peerId) {
      room.send({
        type: 'state',
        view: toPublicView(hostState, r.seat),
        sfx: sfxEvent
      }, r.peerId);
    }
  }
  if (sfxEvent) playSfxEvent(sfxEvent);
  renderGame();
}

function playSfxEvent(ev) {
  if (!ev) return;
  if (ev === 'victory') audio.playVictory();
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

  isHost = hostFlag;
  roomCode = code;
  mySeat = 0;
  hostState = null;
  publicView = null;
  lastAnimatedSunkId = null;
  builtBoardSignature = '';
  chatMessagesEl.innerHTML = '';
  roster = isHost ? [{ peerId: null, name, seat: 0 }] : [];

  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  btnLeave.classList.remove('hidden');
  connStatus.textContent = 'Verbinde...';
  renderLobby();

  let joinInterval = null;

  room = window.GTRoom.create({
    game: 'flottenkampf',
    code: roomCode,
    isHost,
    onStatus: (st) => {
      if (st === 'ready') {
        connStatus.textContent = isHost ? 'Bereit (Host)' : 'Suche Host...';
        if (!isHost) {
          room.send({ type: 'hello', name });
          clearInterval(joinInterval);
          joinInterval = setInterval(() => {
            if (!room || room.isLinked()) { clearInterval(joinInterval); return; }
            room.send({ type: 'hello', name });
          }, 1800);
        }
      } else if (st === 'linked') {
        clearInterval(joinInterval);
        connStatus.textContent = 'Verbunden';
      } else if (st === 'lost') {
        connStatus.textContent = 'Verbindung getrennt...';
      } else if (st === 'failed') {
        clearInterval(joinInterval);
        leaveRoom();
        showError('Kein Host im Raum gefunden oder Verbindung fehlgeschlagen.');
      }
    },
    onMessage: (msg) => {
      if (isHost) handleHostMessage(msg);
      else handleGuestMessage(msg);
    }
  });
}

function handleHostMessage(msg) {
  if (msg.type === 'hello') {
    const existing = roster.find((r) => r.peerId === msg.from);
    if (existing) {
      hostBroadcastLobby();
      if (hostState) {
        room.send({ type: 'state', view: toPublicView(hostState, existing.seat) }, existing.peerId);
      }
      return;
    }
    if (roster.length >= MAX_PLAYERS || hostState) {
      room.send({ type: 'reject', reason: hostState ? 'Spiel läuft bereits.' : 'Raum ist voll (max. 4).' }, msg.from);
      return;
    }
    const seat = roster.length;
    roster.push({ peerId: msg.from, name: String(msg.name || `Kapitän ${seat + 1}`).slice(0, 14), seat });
    hostBroadcastLobby();
    return;
  }

  if (msg.type === 'action' && hostState) {
    const sender = roster.find((r) => r.peerId === msg.from);
    if (!sender) return;
    const res = applyAction(hostState, sender.seat, msg.action);
    if (res.ok) {
      hostBroadcastState(deriveSfxFromEvents(res.events, hostState.phase));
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
    const idx = roster.findIndex((r) => r.peerId === msg.from);
    if (idx !== -1 && !hostState) {
      roster.splice(idx, 1);
      roster.forEach((r, i) => { r.seat = i; });
      hostBroadcastLobby();
    }
  }
}

function handleGuestMessage(msg) {
  if (msg.type === 'reject') {
    leaveRoom();
    showError(msg.reason || 'Beitritt abgelehnt.');
    return;
  }

  if (msg.type === 'lobby') {
    mySeat = msg.seat;
    lobbyMode = msg.mode;
    lobbyTactical = !!msg.tactical;
    roster = msg.roster || [];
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
    publicView = msg.view;
    lobbyView.classList.add('hidden');
    gameView.classList.remove('hidden');
    if (msg.sfx) playSfxEvent(msg.sfx);
    renderGame();
  }
}

function leaveRoom() {
  if (room) {
    try { room.send({ type: 'leave' }); } catch {}
    room.close();
    room = null;
  }
  hostState = null;
  publicView = null;
  roster = [];
  builtBoardSignature = '';
  gameView.classList.add('hidden');
  lobbyView.classList.remove('hidden');
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
  btnLeave.classList.add('hidden');
}

// ---------- Tools & Hover ----------
function selectTool(tool) {
  selectedTool = tool;
  toolFire.classList.toggle('active', tool === 'fire');
  toolSonar.classList.toggle('active', tool === 'sonar');
  toolTorpedo.classList.toggle('active', tool === 'torpedo');
  btnRotateTorpedo.classList.toggle('hidden', tool !== 'torpedo');
  updateHoverPreview();
}

function updateHoverPreview() {
  for (const bv of boardViews.values()) {
    for (const el of bv.cellEls) {
      el.classList.remove('preview', 'preview-sonar', 'preview-torpedo');
    }
  }
  if (!publicView || publicView.phase !== 'play' || publicView.turn !== mySeat || hoveredCell < 0) return;

  const targetIdx = getTargetBoardIndex(publicView, mySeat);
  const bv = boardViews.get(targetIdx);
  if (!bv) return;

  if (selectedTool === 'sonar') {
    for (const idx of getSonarCells(hoveredCell, bv.size)) {
      bv.cellEls[idx]?.classList.add('preview-sonar');
    }
  } else if (selectedTool === 'torpedo') {
    for (const idx of getTorpedoCells(hoveredCell, torpedoVertical, bv.size)) {
      bv.cellEls[idx]?.classList.add('preview-torpedo');
    }
  } else {
    bv.cellEls[hoveredCell]?.classList.add('preview');
  }
}

function handleCellClick(cellIdx) {
  if (!publicView || publicView.phase !== 'play') return;
  if (publicView.turn !== mySeat) return;

  const action = selectedTool === 'torpedo'
    ? { type: 'torpedo', cell: cellIdx, vertical: torpedoVertical }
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

function showSinkToast(sunkInfo, view) {
  const shooter = view.players[sunkInfo.by]?.name || 'Kapitän';
  const targetName = view.mode === MODES.TEAMS
    ? TEAM_THEMES[getTeamForSeat(sunkInfo.owner, MODES.TEAMS)].name
    : (view.players[sunkInfo.owner]?.name || 'Gegner');

  sinkToast.textContent = `💥 ${shooter} versenkt ${targetName}s ${sunkInfo.shipName}!`;
  sinkToast.classList.remove('hidden');
  clearTimeout(sinkToastTimer);
  sinkToastTimer = setTimeout(() => {
    sinkToast.classList.add('hidden');
  }, 2400);
}

// ---------- Render Game ----------
function renderGame() {
  if (!publicView) return;
  const v = publicView;
  ensureBoardsDOM(v);

  const me = v.players[mySeat];
  const isMyTurn = v.phase === 'play' && v.turn === mySeat;
  const isTeams = v.mode === MODES.TEAMS;

  topbarModeLabel.textContent = isTeams ? '2v2 Team-Meere (12×12)' : 'Free-For-All (16×16)';
  chatPrefixTeam.classList.toggle('hidden', !isTeams);
  chatInput.placeholder = isTeams
    ? 'Alle… (/team, /party, /msg Name)'
    : 'Alle… (/msg Name Nachricht)';

  // Turn banner
  turnBanner.classList.toggle('my-turn', isMyTurn);
  if (v.phase === 'over') {
    turnBanner.textContent = v.winner ? `🏆 ${v.winner.label} gewinnt!` : 'Schlacht beendet!';
  } else if (isMyTurn) {
    const streakNote = v.streak > 0 ? ` (Treffer-Serie: ${v.streak}!)` : '';
    turnBanner.textContent = `Du bist am Zug!${streakNote}`;
  } else {
    const cur = v.players[v.turn];
    turnBanner.textContent = `${cur ? cur.name : 'Gegner'} ist am Zug...`;
  }

  // Tools
  toolsPanel.classList.toggle('hidden', v.phase === 'over');
  if (me) {
    toolSonar.classList.toggle('hidden', !v.tactical);
    toolTorpedo.classList.toggle('hidden', !v.tactical);
    toolSonar.textContent = `📡 Sonar (${me.sonarLeft})`;
    toolTorpedo.textContent = `🚀 Torpedo (${me.torpedoLeft})`;
    toolFire.disabled = !isMyTurn;
    toolSonar.disabled = !isMyTurn || me.sonarLeft <= 0;
    toolTorpedo.disabled = !isMyTurn || me.torpedoLeft <= 0;
    if ((selectedTool === 'sonar' && me.sonarLeft <= 0) || (selectedTool === 'torpedo' && me.torpedoLeft <= 0)) {
      selectTool('fire');
    }
  }

  // Players cards (in 2v2: strictly 2 team colors!)
  playersCards.innerHTML = '';
  v.players.forEach((p) => {
    const theme = getDisplayTheme(p.seat, v.mode);
    const card = document.createElement('div');
    card.className = 'p-card';
    if (v.phase === 'play' && v.turn === p.seat) card.classList.add('active-turn');
    if (!p.alive) card.classList.add('eliminated');

    const shipsLeft = SHIPS.length - p.sunkShips;
    card.innerHTML = `
      <div class="p-card-top">
        <span><span class="dot" style="background:${theme.color}"></span>${escapeHtml(p.name)}${p.seat === mySeat ? ' (Du)' : ''}</span>
        <span>${p.alive ? `${shipsLeft}/${SHIPS.length} 🚢` : '☠️'}</span>
      </div>
      <div class="p-card-meta">
        <span>${isTeams ? theme.name : theme.name} · Treffer: ${p.hitsScored}</span>
        <span>${v.tactical ? `📡${p.sonarLeft} 🚀${p.torpedoLeft}` : 'Klassisch'}</span>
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

  // Game Over
  gameoverBar.classList.toggle('hidden', v.phase !== 'over');
  if (v.phase === 'over') {
    winnerTitle.textContent = v.winner ? `🏆 ${v.winner.label} gewinnt!` : 'Schlacht beendet!';
    btnRematch.classList.toggle('hidden', !isHost);
  }

  // Detect newly sunk ship for animation
  const triggerSunkAnim = !!(v.lastSunk && v.lastSunk.id !== lastAnimatedSunkId);
  if (triggerSunkAnim) {
    lastAnimatedSunkId = v.lastSunk.id;
    showSinkToast(v.lastSunk, v);
  }

  // Render each board
  for (const [bIdx, bv] of boardViews.entries()) {
    const board = v.boards[bIdx];
    const cellCount = board.size * board.size;

    // Header text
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

    const visibleShipOwner = new Array(cellCount).fill(-1);
    for (const ship of board.ships) {
      if (ship.cells) {
        for (const c of ship.cells) visibleShipOwner[c] = ship.owner;
      }
    }

    const sonarByCenter = new Map();
    for (const ping of board.sonarPings || []) {
      sonarByCenter.set(ping.center, ping);
    }

    const justSunkSet = (triggerSunkAnim && v.lastSunk.boardIdx === bIdx)
      ? new Set(v.lastSunk.cells)
      : null;

    for (let i = 0; i < cellCount; i++) {
      const el = bv.cellEls[i];
      el.className = 'cell' + (bv.isTarget ? '' : ' readonly');
      el.style.removeProperty('--ship-color');
      el.style.removeProperty('--hit-color');
      el.innerHTML = '';

      const shot = board.shots[i];
      const owner = visibleShipOwner[i];

      if (owner !== -1) {
        const theme = getDisplayTheme(owner, v.mode);
        el.style.setProperty('--ship-color', theme.color);
        if (areAllies(mySeat, owner, v.mode)) {
          el.classList.add('ally-ship');
        } else if (!shot) {
          el.classList.add('revealed-ship');
        }
      }

      if (shot) {
        if (shot.type === 'miss') {
          el.classList.add('miss', 'disabled');
        } else if (shot.type === 'hit') {
          const theme = getDisplayTheme(shot.owner, v.mode);
          el.style.setProperty('--hit-color', theme.color);
          el.classList.add('hit', 'disabled');
          if (shot.sunk) el.classList.add('sunk');
        }
      }

      if (justSunkSet && justSunkSet.has(i)) {
        // Force animation replay cleanly
        void el.offsetWidth;
        el.classList.add('just-sunk');
      }

      const ping = sonarByCenter.get(i);
      if (ping && !shot) {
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

for (const b of tacticalButtons) {
  b.addEventListener('click', () => {
    if (!isHost) return;
    lobbyTactical = b.dataset.tactical === '1';
    hostBroadcastLobby();
  });
}

btnStart.addEventListener('click', () => {
  if (!isHost) return;
  if (lobbyMode === MODES.TEAMS && roster.length !== 4) return;
  if (roster.length < 2) return;

  lastAnimatedSunkId = null;
  builtBoardSignature = '';
  hostState = createMatch({
    players: roster,
    mode: lobbyMode,
    tactical: lobbyTactical
  });
  lobbyView.classList.add('hidden');
  gameView.classList.remove('hidden');
  selectTool('fire');
  hostBroadcastState();
});

btnRematch.addEventListener('click', () => {
  if (!isHost) return;
  lastAnimatedSunkId = null;
  builtBoardSignature = '';
  hostState = createMatch({
    players: roster,
    mode: lobbyMode,
    tactical: lobbyTactical
  });
  selectTool('fire');
  hostBroadcastState();
});

btnBackLobby.addEventListener('click', () => {
  if (isHost) {
    hostState = null;
    publicView = null;
    gameView.classList.add('hidden');
    lobbyView.classList.remove('hidden');
    hostBroadcastLobby();
  } else {
    leaveRoom();
  }
});

btnLeave.addEventListener('click', leaveRoom);

btnCopyCode.addEventListener('click', () => {
  navigator.clipboard?.writeText(roomCode).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  setTimeout(() => { btnCopyCode.textContent = 'Kopieren'; }, 1300);
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

toolFire.addEventListener('click', () => selectTool('fire'));
toolSonar.addEventListener('click', () => selectTool('sonar'));
toolTorpedo.addEventListener('click', () => selectTool('torpedo'));

btnRotateTorpedo.addEventListener('click', () => {
  torpedoVertical = !torpedoVertical;
  btnRotateTorpedo.textContent = torpedoVertical ? 'Torpedo drehen (R): Vertikal ↕' : 'Torpedo drehen (R): Horizontal ↔';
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
  const mode = publicView ? publicView.mode : lobbyMode;
  const div = document.createElement('div');
  div.className = `chat-msg ${entry.channel}`;

  const tag = document.createElement('span');
  tag.className = 'chat-tag';

  if (entry.channel === 'team') {
    const theme = getDisplayTheme(entry.fromSeat, MODES.TEAMS);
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
    : roster.map((r, i) => ({ seat: i, name: r.name }));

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
      if (peer && peer.peerId) {
        room?.send({ type: 'chat_msg', entry: routed.entry }, peer.peerId);
      }
    }
  }
}

chatForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = chatInput.value.trim();
  if (!raw) return;
  chatInput.value = '';
  if (isHost) {
    hostHandleChat(0, raw);
  } else if (room) {
    room.send({ type: 'chat', raw });
  }
});

chatPrefixTeam.addEventListener('click', () => {
  chatInput.value = '/team ';
  chatInput.focus();
});

chatPrefixMsg.addEventListener('click', () => {
  chatInput.value = '/msg ';
  chatInput.focus();
});

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  if (e.code === 'KeyR' && selectedTool === 'torpedo') {
    btnRotateTorpedo.click();
  }
});

window.addEventListener('pagehide', () => {
  try { room?.send({ type: 'leave' }); room?.close(); } catch {}
});
