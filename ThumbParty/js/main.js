import { getMinigameById } from './catalog.js';
import { MAX_PLAYERS, PLAYER_PALETTES, PartyTournament } from './partyState.js';
import { PartyNetClient, generateRoomCode } from './net.js';
import { mountMinigame, simulateBotScore } from './minigames.js';
import { PartyAudio } from './audio.js';

// ---------- DOM ----------
const hudRoundPill = document.getElementById('hud-round-pill');
const btnMute = document.getElementById('btn-mute');
const btnLeave = document.getElementById('btn-leave');

const viewLobby = document.getElementById('view-lobby');
const viewVote = document.getElementById('view-vote');
const viewGame = document.getElementById('view-game');
const viewResults = document.getElementById('view-results');
const viewPodium = document.getElementById('view-podium');

const connectStep = document.getElementById('connect-step');
const roomStep = document.getElementById('room-step');
const inputName = document.getElementById('input-name');
const inputCode = document.getElementById('input-code');
const btnSoloParty = document.getElementById('btn-solo-party');
const btnCreateRoom = document.getElementById('btn-create-room');
const btnJoinRoom = document.getElementById('btn-join-room');
const lobbyError = document.getElementById('lobby-error');

const roomCodeText = document.getElementById('room-code-text');
const btnCopyCode = document.getElementById('btn-copy-code');
const netStatus = document.getElementById('net-status');
const roundBtns = Array.from(document.querySelectorAll('#rounds-group .seg-btn'));
const botBtns = Array.from(document.querySelectorAll('#bots-group .seg-btn'));
const rosterCount = document.getElementById('roster-count');
const rosterList = document.getElementById('roster-list');
const btnStartParty = document.getElementById('btn-start-party');
const roomHint = document.getElementById('room-hint');

const voteRoundBadge = document.getElementById('vote-round-badge');
const voteTitle = document.getElementById('vote-title');
const voteStatusPill = document.getElementById('vote-status-pill');
const voteCardsEl = document.getElementById('vote-cards');
const voteHint = document.getElementById('vote-hint');

const mgBadge = document.getElementById('mg-badge');
const mgTitle = document.getElementById('mg-title');
const mgDesc = document.getElementById('mg-desc');
const mgScoreStrip = document.getElementById('mg-scoreboard-strip');
const mgStage = document.getElementById('mg-stage');
const mgWaitMsg = document.getElementById('mg-wait-msg');

const resBadge = document.getElementById('res-badge');
const resTitle = document.getElementById('res-title');
const resRoundList = document.getElementById('res-round-list');
const resTotalList = document.getElementById('res-total-list');
const btnNextRound = document.getElementById('btn-next-round');
const resWaitHint = document.getElementById('res-wait-hint');

const podiumWinnerTitle = document.getElementById('podium-winner-title');
const podiumBars = document.getElementById('podium-bars');
const btnPodiumRematch = document.getElementById('btn-podium-rematch');
const btnPodiumLobby = document.getElementById('btn-podium-lobby');

// ---------- State ----------
const audio = new PartyAudio();
const tournament = new PartyTournament({ totalRounds: 5 });

let net = null;
let isHost = true;
let localId = 'solo_me';
let selectedRounds = 5;
let fillWithBots = true;

let activeCleanup = null;
let mountedRoundKey = '';
let rouletteTimer = null;
let voteCountdownTimer = null;

inputName.value = localStorage.getItem('thumbparty_name') || '';

function showError(msg) {
  lobbyError.textContent = msg;
  lobbyError.classList.remove('hidden');
}

function clearError() {
  lobbyError.textContent = '';
  lobbyError.classList.add('hidden');
}

function showOnlyView(viewEl) {
  for (const v of [viewLobby, viewVote, viewGame, viewResults, viewPodium]) {
    v.classList.toggle('hidden', v !== viewEl);
  }
}

function serializeTournament() {
  return {
    phase: tournament.phase,
    totalRounds: tournament.totalRounds,
    currentRound: tournament.currentRound,
    players: Array.from(tournament.players.values()),
    playedGameIds: Array.from(tournament.playedGameIds),
    voteOptions: tournament.voteOptions,
    votes: tournament.votes,
    activeGameId: tournament.activeGameId,
    lastVoteResult: tournament.lastVoteResult,
    lastRoundRanking: tournament.lastRoundRanking,
    selectedRounds,
    fillWithBots
  };
}

function applySyncSnapshot(snap) {
  tournament.phase = snap.phase;
  tournament.totalRounds = snap.totalRounds;
  tournament.currentRound = snap.currentRound;
  tournament.players = new Map((snap.players || []).map((p) => [p.id, p]));
  tournament.playedGameIds = new Set(snap.playedGameIds || []);
  tournament.voteOptions = snap.voteOptions || [];
  tournament.votes = snap.votes || {};
  tournament.activeGameId = snap.activeGameId || null;
  tournament.lastVoteResult = snap.lastVoteResult || null;
  tournament.lastRoundRanking = snap.lastRoundRanking || [];
  selectedRounds = snap.selectedRounds ?? selectedRounds;
  fillWithBots = snap.fillWithBots ?? fillWithBots;
  renderCurrentPhase();
}

function hostBroadcast() {
  if (net && isHost) net.broadcastSync(serializeTournament());
  renderCurrentPhase();
}

function buildEffectiveRoster() {
  const base = net
    ? Array.from(net.players.values()).filter((p) => !p.isBot)
    : [{ id: localId, name: (inputName.value || '').trim() || 'PartyStar', slot: 0, isHost: true, isBot: false }];

  const list = base.map((p, idx) => ({ ...p, slot: idx, isBot: false }));
  if (fillWithBots) {
    const botNames = ['Bot Mario', 'Bot Peach', 'Bot Luigi', 'Bot Toad'];
    let b = 0;
    while (list.length < MAX_PLAYERS) {
      list.push({
        id: `BOT_${list.length}`,
        name: botNames[b++ % botNames.length],
        slot: list.length,
        isHost: false,
        isBot: true
      });
    }
  }
  tournament.syncPlayers(list);
}

// ---------- Phase Rendering ----------
function renderCurrentPhase() {
  const inTournament = tournament.phase !== 'lobby';
  hudRoundPill.classList.toggle('hidden', !inTournament);
  hudRoundPill.textContent = `Runde ${tournament.currentRound} / ${tournament.totalRounds}`;
  btnLeave.classList.toggle('hidden', !net && !inTournament && connectStep.classList.contains('hidden') === false);

  if (tournament.phase !== 'playing' && activeCleanup) {
    activeCleanup();
    activeCleanup = null;
    mountedRoundKey = '';
  }

  if (tournament.phase === 'lobby') {
    showOnlyView(viewLobby);
    renderLobby();
  } else if (tournament.phase === 'voting') {
    showOnlyView(viewVote);
    renderVoteScreen(false);
  } else if (tournament.phase === 'roulette') {
    showOnlyView(viewVote);
    renderVoteScreen(true);
  } else if (tournament.phase === 'playing') {
    showOnlyView(viewGame);
    renderMinigameStage();
  } else if (tournament.phase === 'round_results') {
    showOnlyView(viewResults);
    renderRoundResults();
  } else if (tournament.phase === 'podium') {
    showOnlyView(viewPodium);
    renderPodium();
  }
}

function renderLobby() {
  roomCodeText.textContent = net ? net.code : 'SOLO';
  const players = Array.from(tournament.players.values());
  rosterCount.textContent = String(players.length);

  for (const b of roundBtns) {
    b.classList.toggle('active', Number(b.dataset.rounds) === selectedRounds);
    b.disabled = !isHost;
  }
  for (const b of botBtns) {
    b.classList.toggle('active', (b.dataset.bots === '1') === fillWithBots);
    b.disabled = !isHost;
  }

  rosterList.innerHTML = '';
  players.forEach((p, idx) => {
    const pal = PLAYER_PALETTES[idx % PLAYER_PALETTES.length];
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="dot" style="background:${pal.color}"></span>${escapeHtml(p.name)}${p.id === localId ? ' (Du)' : ''}</span>
      <span class="muted">${p.isBot ? 'KI-Bot' : (p.isHost ? 'Host' : 'Bereit')}</span>
    `;
    rosterList.appendChild(row);
  });

  btnStartParty.classList.toggle('hidden', !isHost);
  btnStartParty.disabled = players.length < 2;
  roomHint.textContent = isHost
    ? (players.length < 2 ? 'Aktiviere „Mit Bots auffüllen“ oder warte auf einen Freund!' : `Bereit für ${selectedRounds} Minispiele mit ${players.length} Teilnehmern!`)
    : 'Warte darauf, dass der Host die Party startet...';
}

// ---------- 3-Game Voting + Roulette Tie-Breaker Animation ----------
let lastRouletteRound = -1;

function renderVoteScreen(isRoulette) {
  voteRoundBadge.textContent = `RUNDE ${tournament.currentRound} VON ${tournament.totalRounds}`;
  voteTitle.textContent = isRoulette
    ? '🎲 Gleichstand! Zufalls-Roulette läuft...'
    : 'Wählt das nächste Minispiel!';
  voteStatusPill.textContent = isRoulette ? 'Zufallsauswahl!' : '1 aus 3 wählen';

  voteCardsEl.innerHTML = '';
  const myVote = tournament.votes[localId];
  const cardEls = new Map();

  for (const gId of tournament.voteOptions) {
    const g = getMinigameById(gId);
    if (!g) continue;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'vote-card' + (myVote === g.id ? ' my-vote' : '');
    btn.style.setProperty('--card-col', g.color);
    btn.disabled = isRoulette;

    // Voter chips
    const votersHtml = Array.from(tournament.players.values())
      .filter((p) => tournament.votes[p.id] === g.id)
      .map((p) => {
        const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
        return `<span class="voter-chip" style="background:${pal.color}">${escapeHtml(p.name)}</span>`;
      })
      .join('');

    btn.innerHTML = `
      <div class="vc-icon">${g.icon}</div>
      <div class="vc-title">${g.title}</div>
      <div class="vc-desc">${g.desc}</div>
      <div class="vc-voters">${votersHtml}</div>
    `;

    btn.addEventListener('click', () => {
      if (tournament.phase !== 'voting') return;
      audio.playTick(680);
      if (isHost) handleHostCmd(localId, { type: 'vote', gameId: g.id });
      else net?.sendCmd({ type: 'vote', gameId: g.id });
    });

    voteCardsEl.appendChild(btn);
    cardEls.set(g.id, btn);
  }

  // Trigger animated Roulette highlight sequence on tie!
  if (isRoulette && tournament.lastVoteResult && lastRouletteRound !== tournament.currentRound) {
    lastRouletteRound = tournament.currentRound;
    runRouletteAnimation(cardEls, tournament.lastVoteResult.tiedIds, tournament.lastVoteResult.chosenId);
  }
}

function runRouletteAnimation(cardEls, tiedIds, winnerId) {
  clearTimeout(rouletteTimer);
  const pool = tiedIds.length > 0 ? tiedIds : tournament.voteOptions;
  let step = 0;
  const totalSteps = 14 + pool.indexOf(winnerId);

  const advance = () => {
    for (const el of cardEls.values()) el.classList.remove('roulette-active', 'roulette-winner');
    const curId = pool[step % pool.length];
    const curEl = cardEls.get(curId);

    if (step >= totalSteps && curId === winnerId) {
      curEl?.classList.add('roulette-winner');
      audio.playPickWinner();
      voteTitle.textContent = `🎉 Gewählt: ${getMinigameById(winnerId)?.title || ''}!`;
      if (isHost) {
        rouletteTimer = setTimeout(() => {
          tournament.startActiveMinigame();
          hostBroadcast();
        }, 1200);
      }
      return;
    }

    curEl?.classList.add('roulette-active');
    audio.playTick(520 + step * 18);
    step++;
    const delay = 75 + Math.pow(step / totalSteps, 2) * 230;
    rouletteTimer = setTimeout(advance, delay);
  };
  advance();
}

// ---------- Minigame Stage ----------
function renderMinigameStage() {
  const g = getMinigameById(tournament.activeGameId);
  if (!g) return;

  mgBadge.textContent = `MINISPIEL ${tournament.currentRound} / ${tournament.totalRounds}`;
  mgTitle.textContent = `${g.icon} ${g.title}`;
  mgDesc.textContent = g.desc;

  mgScoreStrip.innerHTML = '';
  for (const p of tournament.getStandings()) {
    const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
    const sp = document.createElement('span');
    sp.className = 'score-chip';
    sp.style.borderColor = pal.color;
    sp.textContent = `${p.name}: ${p.totalPoints} Pkt`;
    mgScoreStrip.appendChild(sp);
  }

  const key = `${tournament.currentRound}_${g.id}`;
  if (mountedRoundKey === key) return;
  mountedRoundKey = key;
  mgWaitMsg.classList.add('hidden');

  // If Host, simulate bot scores cleanly
  if (isHost) {
    for (const p of tournament.players.values()) {
      if (p.isBot) {
        tournament.submitMinigameScore(p.id, simulateBotScore(g.id));
      }
    }
  }

  activeCleanup = mountMinigame(mgStage, g.id, {
    audio,
    onFinish: (rawScore, summary) => {
      mgWaitMsg.textContent = `Dein Ergebnis: ${summary} (${rawScore}) – Warte auf Auswertung...`;
      mgWaitMsg.classList.remove('hidden');
      if (isHost) handleHostCmd(localId, { type: 'score', rawScore });
      else net?.sendCmd({ type: 'score', rawScore });
    }
  });
}

// ---------- Round Results & Podium ----------
function renderRoundResults() {
  const g = getMinigameById(tournament.activeGameId);
  resBadge.textContent = `RUNDE ${tournament.currentRound} VON ${tournament.totalRounds}`;
  resTitle.textContent = g ? `${g.icon} ${g.title} – Ergebnis` : 'Ergebnis';

  const medals = ['🥇 1.', '🥈 2.', '🥉 3.', '4.'];
  resRoundList.innerHTML = '';
  for (const r of tournament.lastRoundRanking) {
    const p = tournament.players.get(r.id);
    if (!p) continue;
    const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span>${medals[r.rank - 1] || `${r.rank}.`} <span class="dot" style="background:${pal.color}"></span>${escapeHtml(p.name)}</span>
      <span><strong style="color:#0284c7">+${r.points} Pkt</strong> <span class="muted">(Score: ${r.rawScore})</span></span>
    `;
    resRoundList.appendChild(row);
  }

  resTotalList.innerHTML = '';
  tournament.getStandings().forEach((p, idx) => {
    const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span>#${idx + 1} <span class="dot" style="background:${pal.color}"></span>${escapeHtml(p.name)}</span>
      <strong>${p.totalPoints} Pkt</strong>
    `;
    resTotalList.appendChild(row);
  });

  const isLast = tournament.currentRound >= tournament.totalRounds;
  btnNextRound.textContent = isLast ? 'Zur Siegerehrung 🏆' : 'Nächste Abstimmung →';
  btnNextRound.classList.toggle('hidden', !isHost);
  resWaitHint.classList.toggle('hidden', isHost);
}

function renderPodium() {
  audio.playFanfare();
  const standings = tournament.getStandings();
  const champ = standings[0];
  podiumWinnerTitle.textContent = champ ? `🏆 ${champ.name} gewinnt die Party!` : 'Party beendet!';

  podiumBars.innerHTML = '';
  const heights = [175, 130, 95, 68];
  const order = standings.length >= 3 ? [standings[1], standings[0], standings[2], ...standings.slice(3)] : standings;

  order.forEach((p) => {
    if (!p) return;
    const rank = standings.indexOf(p);
    const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
    const col = document.createElement('div');
    col.className = 'podium-col';
    col.innerHTML = `
      <div class="podium-name">${escapeHtml(p.name)}</div>
      <div class="podium-pts">${p.totalPoints} Pkt</div>
      <div class="podium-block" style="height:${heights[rank] || 64}px; background:${pal.color}">${rank + 1}.</div>
    `;
    podiumBars.appendChild(col);
  });

  btnPodiumRematch.classList.toggle('hidden', !isHost);
}

// ---------- Host Command Processing ----------
function handleHostCmd(senderId, cmd) {
  if (!isHost || !cmd) return;

  if (cmd.type === 'vote' && tournament.phase === 'voting') {
    if (tournament.castVote(senderId, cmd.gameId)) {
      // Bots also cast random votes once first human votes
      for (const p of tournament.players.values()) {
        if (p.isBot && !tournament.votes[p.id]) {
          const pick = tournament.voteOptions[Math.floor(Math.random() * tournament.voteOptions.length)];
          tournament.castVote(p.id, pick);
        }
      }
      if (tournament.allHumansVoted()) {
        clearTimeout(voteCountdownTimer);
        tournament.finalizeVote();
      }
      hostBroadcast();
    }
  } else if (cmd.type === 'score' && tournament.phase === 'playing') {
    tournament.submitMinigameScore(senderId, cmd.rawScore);
    if (tournament.allSubmittedScores()) {
      tournament.finalizeRound();
      hostBroadcast();
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

// ---------- Room & Button Handlers ----------
function connectOnline(hostFlag, code) {
  clearError();
  const name = (inputName.value || '').trim() || 'PartyStar';
  localStorage.setItem('thumbparty_name', name);

  if (net) { net.close(); net = null; }
  isHost = hostFlag;
  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  btnLeave.classList.remove('hidden');
  netStatus.textContent = 'Verbinde...';

  net = new PartyNetClient({
    code,
    isHost: hostFlag,
    name,
    onStatus: (s) => { netStatus.textContent = s; },
    onError: (err) => {
      if (net) { net.close(); net = null; }
      roomStep.classList.add('hidden');
      connectStep.classList.remove('hidden');
      showError(err);
    },
    onWelcome: (list) => {
      tournament.syncPlayers(list);
      renderCurrentPhase();
    },
    onRoster: () => {
      if (isHost) {
        buildEffectiveRoster();
        hostBroadcast();
      } else {
        tournament.syncPlayers(Array.from(net.players.values()));
        renderCurrentPhase();
      }
    },
    onHostCmd: (fromId, cmd) => handleHostCmd(fromId, cmd),
    onSync: (snap) => applySyncSnapshot(snap),
    onPlayerLeave: () => {
      if (isHost) {
        buildEffectiveRoster();
        hostBroadcast();
      }
    }
  });

  localId = net.myId;
  if (isHost) buildEffectiveRoster();
  renderCurrentPhase();
}

btnSoloParty.addEventListener('click', () => {
  clearError();
  if (net) { net.close(); net = null; }
  isHost = true;
  localId = 'solo_me';
  fillWithBots = true;
  localStorage.setItem('thumbparty_name', (inputName.value || '').trim() || 'PartyStar');
  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  btnLeave.classList.remove('hidden');
  netStatus.textContent = 'Solo + 3 Bots';
  buildEffectiveRoster();
  renderCurrentPhase();
});

btnCreateRoom.addEventListener('click', () => connectOnline(true, generateRoomCode()));

btnJoinRoom.addEventListener('click', () => {
  const code = inputCode.value.trim().toUpperCase();
  if (code.length !== 5) { showError('Bitte einen 5-stelligen Raumcode eingeben.'); return; }
  connectOnline(false, code);
});

inputCode.addEventListener('keydown', (e) => { if (e.key === 'Enter') btnJoinRoom.click(); });

for (const b of roundBtns) {
  b.addEventListener('click', () => {
    if (!isHost) return;
    selectedRounds = Number(b.dataset.rounds) || 5;
    hostBroadcast();
  });
}

for (const b of botBtns) {
  b.addEventListener('click', () => {
    if (!isHost) return;
    fillWithBots = b.dataset.bots === '1';
    buildEffectiveRoster();
    hostBroadcast();
  });
}

btnStartParty.addEventListener('click', () => {
  if (!isHost) return;
  buildEffectiveRoster();
  lastRouletteRound = -1;
  tournament.startTournament(selectedRounds);
  hostBroadcast();
});

btnNextRound.addEventListener('click', () => {
  if (!isHost) return;
  lastRouletteRound = -1;
  tournament.beginNextVote();
  hostBroadcast();
});

btnPodiumRematch.addEventListener('click', () => {
  if (!isHost) return;
  lastRouletteRound = -1;
  tournament.startTournament(selectedRounds);
  hostBroadcast();
});

btnPodiumLobby.addEventListener('click', () => {
  if (isHost) {
    tournament.phase = 'lobby';
    hostBroadcast();
  } else {
    btnLeave.click();
  }
});

btnLeave.addEventListener('click', () => {
  if (activeCleanup) { activeCleanup(); activeCleanup = null; }
  if (net) { net.close(); net = null; }
  tournament.phase = 'lobby';
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
  btnLeave.classList.add('hidden');
  showOnlyView(viewLobby);
});

btnCopyCode.addEventListener('click', () => {
  if (!net) return;
  navigator.clipboard?.writeText(net.code).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  setTimeout(() => { btnCopyCode.textContent = 'Kopieren'; }, 1200);
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

window.addEventListener('pagehide', () => { try { net?.close(); } catch {} });
