// Stack – Main Controller (Solo 1-to-1 Ketchapp Clone, FFA Tower Battle & Team-Turm Mode)

import {
  PLAYER_COLORS,
  TEAM_META,
  createTower,
  stepTower,
  dropBlock,
  canPlayerDrop,
  getActiveTurnMember,
  serializeTowerSummary,
  computeStandings
} from './engine.js';
import { StackAudio } from './audio.js';
import { StackRenderer } from './renderer.js';
import { StackNetClient, generateRoomCode } from './net.js';

// ---------- DOM ----------
const canvas = document.getElementById('stack-canvas');
const lobbyOverlay = document.getElementById('lobby-overlay');
const connectStep = document.getElementById('connect-step');
const roomStep = document.getElementById('room-step');

const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnSolo = document.getElementById('btn-solo');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');

const roomCodeText = document.getElementById('room-code-text');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const roomHint = document.getElementById('room-hint');
const btnModeFfa = document.getElementById('btn-mode-ffa');
const btnModeTeam = document.getElementById('btn-mode-team');
const modeDesc = document.getElementById('mode-desc');
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const teamHelpHint = document.getElementById('team-help-hint');
const btnLeaveRoom = document.getElementById('btn-leave-room');
const btnStartMatch = document.getElementById('btn-start-match');

const gameHud = document.getElementById('game-hud');
const btnMenu = document.getElementById('btn-menu');
const btnMute = document.getElementById('btn-mute');
const hudRoomCode = document.getElementById('hud-room-code');
const hudScore = document.getElementById('hud-score');
const hudCombo = document.getElementById('hud-combo');
const hudBest = document.getElementById('hud-best');
const hudTurnBanner = document.getElementById('hud-turn-banner');
const hudWaitBanner = document.getElementById('hud-wait-banner');
const waitBannerTitle = document.getElementById('wait-banner-title');
const waitBannerSub = document.getElementById('wait-banner-sub');

const gameoverOverlay = document.getElementById('gameover-overlay');
const goBadge = document.getElementById('go-badge');
const goTitle = document.getElementById('go-title');
const goSub = document.getElementById('go-sub');
const goStandings = document.getElementById('go-standings');
const btnRematch = document.getElementById('btn-rematch');
const btnGoLobby = document.getElementById('btn-go-lobby');

// ---------- State ----------
const audio = new StackAudio();
const renderer = new StackRenderer(canvas);

let net = null;
let isHost = true;
let myId = 'solo';
let gameMode = 'solo'; // 'solo' | 'ffa' | 'team'
let lobbyMode = 'ffa'; // 'ffa' | 'team'
let lobbyPlayers = [];
let inGame = false;
let matchFinished = false;

let localTower = null; // Main tower rendered in center (my tower in Solo/FFA, or my team's tower in Team Mode)
let hostTeamTowers = new Map(); // Host authoritative towers in Team Mode: teamId -> TowerState
let remoteTowers = new Map(); // Other players' or teams' latest summaries: id -> TowerSummary
let myTeamId = 'blue';
let lastSyncAt = 0;
let personalBest = Number(localStorage.getItem('gt_stack_best') || '0') || 0;

inputName.value = localStorage.getItem('gt_stack_name') || '';

function escapeHtml(s) {
  return String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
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
  const n = (inputName.value || '').trim() || 'Spieler';
  localStorage.setItem('gt_stack_name', n);
  return n;
}

// ---------- Lobby Rendering ----------
function renderLobby() {
  const isTeam = lobbyMode === 'team';
  btnModeFfa.classList.toggle('active', !isTeam);
  btnModeTeam.classList.toggle('active', isTeam);
  btnModeFfa.disabled = !isHost;
  btnModeTeam.disabled = !isHost;
  modeDesc.textContent = isTeam
    ? 'Teammitglieder stapeln abwechselnd am selben Team-Turm! (2 Teams = Team-Duell, 1 Team = Co-op)'
    : 'Jeder baut gleichzeitig seinen eigenen Turm – der höchste Turm gewinnt!';

  teamHelpHint.classList.toggle('hidden', !isTeam);
  rosterCount.textContent = String(lobbyPlayers.length);
  rosterList.innerHTML = '';

  for (const p of lobbyPlayers) {
    const row = document.createElement('div');
    row.className = 'roster-row';
    const isMe = p.id === myId;
    const canEditTeam = isTeam && (isHost || isMe);

    const left = document.createElement('span');
    left.className = 'roster-name';
    left.innerHTML = `<span class="dot" style="background:${p.color || '#38bdf8'}"></span>${escapeHtml(p.name)}${isMe ? ' (Du)' : ''}${p.isHost ? ' · Host' : ''}`;
    row.appendChild(left);

    if (isTeam) {
      const pills = document.createElement('div');
      pills.className = 'team-pills';
      for (const tId of ['blue', 'orange']) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = `team-pill ${tId}` + (p.team === tId ? ' active' : '');
        b.textContent = tId === 'blue' ? 'Blau' : 'Orange';
        b.disabled = !canEditTeam;
        if (canEditTeam) {
          b.addEventListener('click', () => {
            if (isHost) net?.setPlayerTeam(p.id, tId);
            else if (isMe) net?.requestSwitchTeam(tId);
          });
        }
        pills.appendChild(b);
      }
      row.appendChild(pills);
    } else {
      const tag = document.createElement('span');
      tag.className = 'muted';
      tag.textContent = p.isHost ? 'Host' : 'Bereit';
      row.appendChild(tag);
    }
    rosterList.appendChild(row);
  }

  btnStartMatch.classList.toggle('hidden', !isHost);
  btnStartMatch.disabled = lobbyPlayers.length < 1;
  if (isHost) {
    if (lobbyPlayers.length === 1) {
      roomHint.textContent = 'Teile den Raumcode – du kannst auch allein testen oder auf Freunde warten.';
    } else {
      roomHint.textContent = `Bereit mit ${lobbyPlayers.length} Spielern!`;
    }
  } else {
    roomHint.textContent = 'Warte darauf, dass der Host das Spiel startet…';
  }
}

// ---------- Match Lifecycle ----------
function startSoloGame() {
  clearError();
  disconnectNet();
  gameMode = 'solo';
  myId = 'solo';
  isHost = true;
  inGame = true;
  matchFinished = false;
  remoteTowers.clear();
  hostTeamTowers.clear();

  const hueStart = Math.floor(Math.random() * 360);
  localTower = createTower({
    id: 'solo',
    label: getMyName(),
    accentColor: PLAYER_COLORS[0],
    hueStart
  });
  renderer.resetCamera(hueStart);

  lobbyOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudWaitBanner.classList.add('hidden');
  gameHud.classList.remove('hidden');
  hudRoomCode.classList.add('hidden');
  hudBest.classList.remove('hidden');
  hudBest.textContent = `Rekord: ${personalBest}`;
  updateHud();
}

function beginMultiplayerMatch({ mode, seedHue, players }) {
  gameMode = mode === 'team' ? 'team' : 'ffa';
  lobbyPlayers = players || lobbyPlayers;
  inGame = true;
  matchFinished = false;
  remoteTowers.clear();
  hostTeamTowers.clear();

  const me = lobbyPlayers.find((p) => p.id === myId) || lobbyPlayers[0];
  myTeamId = me?.team || 'blue';

  if (gameMode === 'ffa') {
    for (const p of lobbyPlayers) {
      const t = createTower({
        id: p.id,
        label: p.name,
        accentColor: p.color || PLAYER_COLORS[0],
        hueStart: seedHue
      });
      if (p.id === myId) localTower = t;
      else remoteTowers.set(p.id, serializeTowerSummary(t));
    }
  } else {
    // Team Mode: build 1 shared tower per populated team
    const byTeam = { blue: [], orange: [] };
    for (const p of lobbyPlayers) {
      const tid = p.team === 'orange' ? 'orange' : 'blue';
      byTeam[tid].push({ id: p.id, name: p.name });
    }
    for (const tid of ['blue', 'orange']) {
      if (byTeam[tid].length === 0) continue;
      const meta = TEAM_META[tid];
      const t = createTower({
        id: tid,
        label: meta.name,
        accentColor: meta.color,
        hueStart: (seedHue + (tid === 'orange' ? 140 : 0)) % 360,
        members: byTeam[tid],
        teamId: tid
      });
      if (isHost) hostTeamTowers.set(tid, t);
      if (tid === myTeamId) localTower = t;
      else remoteTowers.set(tid, serializeTowerSummary(t));
    }
  }

  renderer.resetCamera(localTower ? localTower.hueStart : seedHue);
  lobbyOverlay.classList.add('hidden');
  gameoverOverlay.classList.add('hidden');
  hudWaitBanner.classList.add('hidden');
  gameHud.classList.remove('hidden');
  hudBest.classList.add('hidden');
  if (net) {
    hudRoomCode.textContent = `Code: ${net.code}`;
    hudRoomCode.classList.remove('hidden');
  }
  updateHud();
}

function updateHud() {
  if (!localTower) return;
  hudScore.textContent = String(localTower.score);

  if (localTower.combo >= 2 && localTower.alive) {
    hudCombo.classList.remove('hidden');
    const grown = localTower.combo >= 8;
    hudCombo.classList.toggle('grow', grown);
    hudCombo.textContent = grown ? `Wächst! ×${localTower.combo}` : `Perfekt ×${localTower.combo}`;
  } else {
    hudCombo.classList.add('hidden');
  }

  // Turn / tap banner
  if (!localTower.alive) {
    hudTurnBanner.classList.add('hidden');
  } else if (gameMode === 'team') {
    const active = getActiveTurnMember(localTower);
    const mine = active && active.id === myId;
    hudTurnBanner.classList.remove('hidden');
    hudTurnBanner.classList.toggle('my-turn', !!mine);
    hudTurnBanner.textContent = mine
      ? 'DEIN ZUG — Tippen oder Leertaste!'
      : `Team-Zug: ${active ? active.name : 'Mitspieler'}…`;
  } else if (localTower.score === 0) {
    hudTurnBanner.classList.remove('hidden');
    hudTurnBanner.classList.add('my-turn');
    hudTurnBanner.textContent = 'Tippen oder Leertaste zum Stapeln';
  } else {
    hudTurnBanner.classList.add('hidden');
  }
}

function popScoreAnim() {
  hudScore.classList.remove('pop');
  void hudScore.offsetWidth;
  hudScore.classList.add('pop');
  setTimeout(() => hudScore.classList.remove('pop'), 130);
}

// ---------- Drop Handling ----------
function handleDropResultEffects(res) {
  if (!res || res.result === 'ignored') return;
  if (res.result === 'perfect' || res.result === 'grow') {
    audio.playPerfect(res.combo, res.result === 'grow');
    renderer.triggerPerfectFlash(res.result === 'grow');
    popScoreAnim();
  } else if (res.result === 'slice') {
    audio.playSlice(res.height);
    popScoreAnim();
  } else if (res.result === 'miss') {
    audio.playMiss();
  }
}

function triggerLocalDrop() {
  if (!inGame || matchFinished || !localTower || !localTower.alive) return;

  if (gameMode === 'solo' || gameMode === 'ffa') {
    const res = dropBlock(localTower, getMyName());
    handleDropResultEffects(res);
    updateHud();

    if (gameMode === 'solo') {
      if (localTower.score > personalBest) {
        personalBest = localTower.score;
        localStorage.setItem('gt_stack_best', String(personalBest));
        hudBest.textContent = `Rekord: ${personalBest}`;
      }
      if (!localTower.alive) showSoloGameOver();
    } else if (gameMode === 'ffa') {
      net?.broadcastTower(serializeTowerSummary(localTower));
      checkMultiplayerFinish();
    }
    return;
  }

  // Team Mode: only active teammate can drop
  if (gameMode === 'team') {
    if (!canPlayerDrop(localTower, myId)) return;
    const m = localTower.moving;
    const pos = m[m.axis];

    if (isHost) {
      const teamTower = hostTeamTowers.get(myTeamId);
      if (!teamTower || !teamTower.moving) return;
      teamTower.moving[teamTower.moving.axis] = pos;
      const res = dropBlock(teamTower, getMyName());
      localTower = teamTower;
      handleDropResultEffects(res);
      updateHud();
      net?.broadcastTower(serializeTowerSummary(teamTower));
      checkMultiplayerFinish();
    } else {
      // Optimistically send exact visual position to Host so there is zero latency unfairness
      net?.sendTeamDrop(myTeamId, pos, m.dir, m.level);
      // Local feedback immediately; Host broadcast will confirm exact state
      const res = dropBlock(localTower, getMyName());
      handleDropResultEffects(res);
      updateHud();
    }
  }
}

function handleHostTeamDrop(senderId, msg) {
  if (!isHost || !inGame || gameMode !== 'team') return;
  const teamTower = hostTeamTowers.get(msg.teamId);
  if (!teamTower || !teamTower.alive || !teamTower.moving) return;
  if (!canPlayerDrop(teamTower, senderId)) return;
  if (typeof msg.level === 'number' && msg.level !== teamTower.moving.level) return;

  if (typeof msg.pos === 'number' && Number.isFinite(msg.pos)) {
    const m = teamTower.moving;
    m[m.axis] = Math.max(m.minBound, Math.min(m.maxBound, msg.pos));
  }
  const actor = lobbyPlayers.find((p) => p.id === senderId);
  const res = dropBlock(teamTower, actor ? actor.name : 'Mitspieler');

  if (msg.teamId === myTeamId) {
    localTower = teamTower;
    handleDropResultEffects(res);
    updateHud();
  } else {
    remoteTowers.set(msg.teamId, serializeTowerSummary(teamTower));
  }
  net?.broadcastTower(serializeTowerSummary(teamTower));
  checkMultiplayerFinish();
}

function applyRemoteTowerUpdate(summary) {
  if (!inGame || !summary || !summary.id) return;

  if (gameMode === 'team' && summary.id === myTeamId) {
    // Sync my team's shared tower from Host
    const prevScore = localTower ? localTower.score : 0;
    const prevAlive = localTower ? localTower.alive : true;
    localTower = {
      ...localTower,
      ...summary,
      debris: localTower ? localTower.debris : [],
      pulses: localTower ? localTower.pulses : []
    };
    if (summary.score > prevScore) {
      if (summary.lastDropType === 'perfect' || summary.lastDropType === 'grow') {
        audio.playPerfect(summary.combo, summary.lastDropType === 'grow');
        renderer.triggerPerfectFlash(summary.lastDropType === 'grow');
      } else {
        audio.playSlice(summary.score);
      }
      popScoreAnim();
    } else if (prevAlive && !summary.alive) {
      audio.playMiss();
    }
    updateHud();
  } else if (summary.id !== (localTower && localTower.id)) {
    remoteTowers.set(summary.id, summary);
  }

  checkMultiplayerFinish();
}

function getAllActiveTowers() {
  const list = [];
  if (localTower) list.push(localTower);
  for (const t of remoteTowers.values()) {
    if (!localTower || t.id !== localTower.id) list.push(t);
  }
  return list;
}

function checkMultiplayerFinish() {
  if (!inGame || gameMode === 'solo' || matchFinished) return;
  const all = getAllActiveTowers();
  const anyAlive = all.some((t) => t.alive);

  if (localTower && !localTower.alive && anyAlive) {
    hudWaitBanner.classList.remove('hidden');
    waitBannerTitle.textContent = `${gameMode === 'team' ? localTower.label : 'Dein Turm'}: ${localTower.score}`;
    const aliveCount = all.filter((t) => t.alive).length;
    waitBannerSub.textContent = `Noch ${aliveCount} ${aliveCount === 1 ? 'Turm' : 'Türme'} im Rennen…`;
    return;
  }

  if (!anyAlive && all.length > 0) {
    matchFinished = true;
    hudWaitBanner.classList.add('hidden');
    showMultiplayerGameOver(all);
  }
}

function showSoloGameOver() {
  matchFinished = true;
  goBadge.textContent = localTower.score >= personalBest && localTower.score > 0 ? 'NEUER REKORD!' : 'SOLO BEENDET';
  goTitle.textContent = `Turm-Höhe: ${localTower.score}`;
  goSub.textContent = `Perfekte Drops: ${localTower.perfectCount} · Beste Serie: ${localTower.bestCombo} · Rekord: ${personalBest}`;
  goStandings.classList.add('hidden');
  btnRematch.classList.remove('hidden');
  btnRematch.textContent = 'Nochmal spielen';
  gameoverOverlay.classList.remove('hidden');
}

function showMultiplayerGameOver(allTowers) {
  audio.playVictory();
  const ranked = computeStandings(allTowers);
  const top = ranked[0];
  const isCoopSingleTeam = gameMode === 'team' && ranked.length === 1;

  goBadge.textContent = isCoopSingleTeam ? 'CO-OP TURM BEENDET' : (gameMode === 'team' ? 'TEAM-DUELL BEENDET' : 'TURM-DUELL BEENDET');
  goTitle.textContent = isCoopSingleTeam
    ? `Team-Höhe: ${top.score}`
    : `${top.label} gewinnt!`;
  goSub.textContent = isCoopSingleTeam
    ? `Perfekte Drops: ${top.perfectCount} · Beste Serie: ${top.bestCombo}`
    : `Sieger-Höhe: ${top.score} Blöcke (${top.perfectCount} Perfekt)`;

  goStandings.innerHTML = '';
  ranked.forEach((t, idx) => {
    const row = document.createElement('div');
    row.className = 'go-row' + (idx === 0 ? ' winner' : '');
    row.innerHTML = `
      <span>#${idx + 1} <span class="dot" style="display:inline-block;margin:0 6px;background:${t.accentColor || '#cde291'}"></span>${escapeHtml(t.label)}</span>
      <strong>${t.score} Blöcke</strong>
    `;
    goStandings.appendChild(row);
  });
  goStandings.classList.remove('hidden');

  btnRematch.classList.toggle('hidden', !isHost);
  btnRematch.textContent = 'Nächste Runde';
  gameoverOverlay.classList.remove('hidden');
}

// ---------- Networking ----------
function disconnectNet() {
  if (net) { net.close(); net = null; }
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

  net = new StackNetClient({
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
    onWelcome: ({ myId: assigned }) => { myId = assigned; },
    onLobby: ({ mode, players }) => {
      lobbyMode = mode;
      lobbyPlayers = players;
      renderLobby();
    },
    onStart: (payload) => beginMultiplayerMatch(payload),
    onTower: (_from, towerSummary) => applyRemoteTowerUpdate(towerSummary),
    onTeamDrop: (senderId, msg) => handleHostTeamDrop(senderId, msg),
    onRematch: (payload) => beginMultiplayerMatch(payload),
    onBackLobby: () => returnToLobbyView()
  });

  myId = net.myId;
  if (isHost) {
    lobbyPlayers = Array.from(net.players.values());
    renderLobby();
  }
}

function returnToLobbyView() {
  inGame = false;
  matchFinished = false;
  gameoverOverlay.classList.add('hidden');
  hudWaitBanner.classList.add('hidden');
  gameHud.classList.add('hidden');
  hudTurnBanner.classList.add('hidden');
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

// ---------- Main Loop (60fps) ----------
let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  if (inGame) {
    if (gameMode === 'team' && isHost) {
      for (const t of hostTeamTowers.values()) {
        stepTower(t, dt);
        if (t.id !== myTeamId) {
          // Keep local copy of rival team summary moving smoothly
          remoteTowers.set(t.id, serializeTowerSummary(t));
        }
      }
      localTower = hostTeamTowers.get(myTeamId) || localTower;
    } else if (localTower) {
      stepTower(localTower, dt);
    }

    // Smoothly step remote mini-towers' moving blocks locally between network updates
    for (const rt of remoteTowers.values()) {
      if (rt.alive && rt.moving) {
        const m = rt.moving;
        const pos = m[m.axis] + m.dir * m.speed * dt;
        if (pos >= m.maxBound) { m[m.axis] = m.maxBound; m.dir = -1; }
        else if (pos <= m.minBound) { m[m.axis] = m.minBound; m.dir = 1; }
        else { m[m.axis] = pos; }
      }
    }

    // Periodic lightweight moving-block sync (every 320ms) so rivals see live movement
    if (net && !matchFinished && now - lastSyncAt > 320) {
      lastSyncAt = now;
      if (gameMode === 'ffa' && localTower && localTower.alive) {
        net.broadcastTower(serializeTowerSummary(localTower));
      } else if (gameMode === 'team' && isHost) {
        for (const t of hostTeamTowers.values()) {
          if (t.alive) net.broadcastTower(serializeTowerSummary(t));
        }
      }
    }

    const rivals = Array.from(remoteTowers.values()).filter((t) => !localTower || t.id !== localTower.id);
    const myTurn = gameMode === 'team' ? canPlayerDrop(localTower, myId) : true;
    renderer.render({
      mainTower: localTower,
      rivalTowers: rivals,
      dt,
      isMyTurn: myTurn,
      isTeamMode: gameMode === 'team'
    });
  } else {
    // Subtle animated background tower behind lobby
    renderer.render({ mainTower: null, rivalTowers: [], dt });
  }

  requestAnimationFrame(loop);
}
requestAnimationFrame(loop);

// ---------- Input & UI Events ----------
window.addEventListener('resize', () => renderer.resize());

canvas.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 && e.pointerType === 'mouse') return;
  e.preventDefault();
  triggerLocalDrop();
});

window.addEventListener('keydown', (e) => {
  if (!inGame) return;
  if (e.code === 'Space' || e.code === 'Enter' || e.code === 'ArrowDown') {
    if (document.activeElement && ['INPUT', 'TEXTAREA'].includes(document.activeElement.tagName)) return;
    e.preventDefault();
    if (matchFinished && gameMode === 'solo') {
      startSoloGame();
    } else {
      triggerLocalDrop();
    }
  }
});

btnSolo.addEventListener('click', startSoloGame);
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

btnModeFfa.addEventListener('click', () => net?.setMode('ffa'));
btnModeTeam.addEventListener('click', () => net?.setMode('team'));

btnStartMatch.addEventListener('click', () => {
  if (!isHost || !net) return;
  const payload = {
    mode: lobbyMode,
    seedHue: Math.floor(Math.random() * 360),
    players: lobbyPlayers
  };
  net.broadcastStart(payload);
  beginMultiplayerMatch(payload);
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
  if (gameMode === 'solo') {
    startSoloGame();
  } else if (isHost && net) {
    const payload = {
      mode: lobbyMode,
      seedHue: Math.floor(Math.random() * 360),
      players: lobbyPlayers
    };
    net.broadcastRematch(payload);
    beginMultiplayerMatch(payload);
  }
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});
