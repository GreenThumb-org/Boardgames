import {
  discoverRepoGames,
  getAllGames,
  getMinigameById,
  getEligibleMinigames,
  isGameEligibleForCount
} from './catalog.js';
import { PLAYER_PALETTES, PartyTournament } from './partyState.js';
import { PartyNetClient, generateRoomCode } from './net.js';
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
const poolSummary = document.getElementById('pool-summary');
const poolBulkActions = document.getElementById('pool-bulk-actions');
const btnPoolAll = document.getElementById('btn-pool-all');
const btnPoolNone = document.getElementById('btn-pool-none');
const gamePoolList = document.getElementById('game-pool-list');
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
const partyFinishBar = document.getElementById('party-finish-bar');
const partyWinnerPicks = document.getElementById('party-winner-picks');
const btnReloadGame = document.getElementById('btn-reload-game');
const btnRoundDraw = document.getElementById('btn-round-draw');
const btnConfirmRound = document.getElementById('btn-confirm-round');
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
let catalogReady = false;

let mountedRoundKey = '';
let selectedRoundWinners = new Set();
let rouletteTimer = null;
let voteCountdownTimer = null;
let lastRouletteRound = -1;

inputName.value = localStorage.getItem('thumbparty_name') || '';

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
    disabledGameIds: Array.from(tournament.disabledGameIds),
    voteOptions: tournament.voteOptions,
    votes: tournament.votes,
    activeGameId: tournament.activeGameId,
    roundGameCode: tournament.roundGameCode,
    lastVoteResult: tournament.lastVoteResult,
    lastRoundRanking: tournament.lastRoundRanking,
    selectedRounds
  };
}

function applySyncSnapshot(snap) {
  tournament.phase = snap.phase;
  tournament.totalRounds = snap.totalRounds;
  tournament.currentRound = snap.currentRound;
  tournament.players = new Map((snap.players || []).map((p) => [p.id, p]));
  tournament.playedGameIds = new Set(snap.playedGameIds || []);
  tournament.setDisabledGames(snap.disabledGameIds || []);
  tournament.voteOptions = snap.voteOptions || [];
  tournament.votes = snap.votes || {};
  tournament.activeGameId = snap.activeGameId || null;
  tournament.roundGameCode = snap.roundGameCode || '';
  tournament.lastVoteResult = snap.lastVoteResult || null;
  tournament.lastRoundRanking = snap.lastRoundRanking || [];
  selectedRounds = snap.selectedRounds ?? selectedRounds;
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
  tournament.syncPlayers(list);
}

// Listen for embedded repo game reporting its generated 5-char room code
window.addEventListener('message', (e) => {
  const d = e.data;
  if (!d || d.type !== 'gt-party-code' || typeof d.code !== 'string') return;
  const clean = d.code.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
  if (clean.length !== 5) return;
  if (isHost && tournament.phase === 'playing' && tournament.roundGameCode !== clean) {
    tournament.roundGameCode = clean;
    hostBroadcast();
  }
});

// ---------- Phase Rendering ----------
function renderCurrentPhase() {
  const inTournament = tournament.phase !== 'lobby';
  hudRoundPill.classList.toggle('hidden', !inTournament);
  hudRoundPill.textContent = `Runde ${tournament.currentRound} / ${tournament.totalRounds}`;
  btnLeave.classList.toggle('hidden', !net && !inTournament && connectStep.classList.contains('hidden') === false);

  if (tournament.phase !== 'playing') {
    mountedRoundKey = '';
    mgStage.innerHTML = '';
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
    renderEmbeddedGameStage();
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
  const pCount = Math.max(1, players.length);
  rosterCount.textContent = String(players.length);

  for (const b of roundBtns) {
    b.classList.toggle('active', Number(b.dataset.rounds) === selectedRounds);
    b.disabled = !isHost;
  }

  // Render dynamic repo-game pool (with enable/disable toggles for Host)
  const allGames = getAllGames();
  const eligibleGames = getEligibleMinigames(pCount, new Set(), tournament.disabledGameIds);
  poolBulkActions.classList.toggle('hidden', !isHost);
  poolSummary.textContent = catalogReady
    ? `${eligibleGames.length} passend für ${pCount} Sp.`
    : 'suche Repo-Spiele…';

  gamePoolList.innerHTML = '';
  for (const g of allGames) {
    const disabled = tournament.disabledGameIds.has(g.id);
    const fitsCount = isGameEligibleForCount(g, pCount);
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'pool-chip' + (disabled ? ' is-disabled' : '') + (!fitsCount ? ' is-mismatch' : '');
    item.disabled = !isHost;
    const rangeLabel = g.minPlayers === g.maxPlayers ? `${g.minPlayers} Sp.` : `${g.minPlayers}–${g.maxPlayers} Sp.`;
    item.innerHTML = `
      <span class="pool-dot" style="background:${disabled ? 'transparent' : g.color};border-color:${g.color}"></span>
      <span class="pool-name">${escapeHtml(g.title)}</span>
      <span class="pool-range">${rangeLabel}</span>
    `;
    item.title = fitsCount
      ? (disabled ? 'Deaktiviert – klicken zum Aktivieren' : 'Aktiv – klicken zum Deaktivieren')
      : `Benötigt ${rangeLabel} (aktuell ${pCount})`;
    if (isHost) {
      item.addEventListener('click', () => {
        tournament.toggleGameDisabled(g.id);
        hostBroadcast();
      });
    }
    gamePoolList.appendChild(item);
  }

  rosterList.innerHTML = '';
  players.forEach((p, idx) => {
    const pal = PLAYER_PALETTES[idx % PLAYER_PALETTES.length];
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><span class="dot" style="background:${pal.color}"></span>${escapeHtml(p.name)}${p.id === localId ? ' (Du)' : ''}</span>
      <span class="muted">${p.isHost ? 'Host' : 'Bereit'}</span>
    `;
    rosterList.appendChild(row);
  });

  btnStartParty.classList.toggle('hidden', !isHost);
  btnStartParty.disabled = !catalogReady || eligibleGames.length === 0;
  if (!catalogReady) {
    roomHint.textContent = 'Suche Spiele im Repository…';
  } else if (eligibleGames.length === 0) {
    roomHint.textContent = `Keine aktivierten Spiele für ${pCount} Spieler! Aktiviere oben Spiele oder lade mehr Freunde ein.`;
  } else if (isHost) {
    const roundsToPlay = Math.min(selectedRounds, eligibleGames.length);
    roomHint.textContent = `Bereit für ${roundsToPlay} Runden aus ${eligibleGames.length} passenden Repo-Spielen!`;
  } else {
    roomHint.textContent = 'Warte darauf, dass der Host die Party startet…';
  }
}

// ---------- 3-Game Voting + Roulette ----------
function renderVoteScreen(isRoulette) {
  voteRoundBadge.textContent = `RUNDE ${tournament.currentRound} VON ${tournament.totalRounds}`;
  voteTitle.textContent = isRoulette
    ? 'Gleichstand! Zufalls-Roulette läuft…'
    : 'Wählt das nächste Spiel!';
  voteStatusPill.textContent = isRoulette ? 'Zufallsauswahl!' : `1 aus ${tournament.voteOptions.length} wählen`;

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

    const votersHtml = Array.from(tournament.players.values())
      .filter((p) => tournament.votes[p.id] === g.id)
      .map((p) => {
        const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
        return `<span class="voter-chip" style="background:${pal.color}">${escapeHtml(p.name)}</span>`;
      })
      .join('');

    btn.innerHTML = `
      <div class="vc-icon"><i class="${escapeHtml(g.icon)}"></i></div>
      <div class="vc-title">${escapeHtml(g.title)}</div>
      <div class="vc-desc">${escapeHtml(g.desc)}</div>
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

  if (isRoulette && tournament.lastVoteResult && lastRouletteRound !== tournament.currentRound) {
    lastRouletteRound = tournament.currentRound;
    runRouletteAnimation(cardEls, tournament.lastVoteResult.tiedIds, tournament.lastVoteResult.chosenId);
  }
}

function runRouletteAnimation(cardEls, tiedIds, winnerId) {
  clearTimeout(rouletteTimer);
  const pool = tiedIds.length > 0 ? tiedIds : tournament.voteOptions;
  let step = 0;
  const totalSteps = 14 + Math.max(0, pool.indexOf(winnerId));

  const advance = () => {
    for (const el of cardEls.values()) el.classList.remove('roulette-active', 'roulette-winner');
    const curId = pool[step % pool.length];
    const curEl = cardEls.get(curId);

    if (step >= totalSteps && curId === winnerId) {
      curEl?.classList.add('roulette-winner');
      audio.playPickWinner();
      voteTitle.textContent = `Gewählt: ${getMinigameById(winnerId)?.title || ''}!`;
      if (isHost) {
        rouletteTimer = setTimeout(() => {
          tournament.startActiveMinigame();
          tournament.roundGameCode = generateRoomCode();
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

// ---------- Embedded Repo-Game Stage ----------
function buildGameIframeUrl(game, role, code) {
  const me = tournament.players.get(localId);
  const myName = me ? me.name : ((inputName.value || '').trim() || 'Spieler');
  const pCount = Math.max(1, tournament.players.size);
  const params = new URLSearchParams({
    party: '1',
    role,
    name: myName,
    players: String(pCount)
  });
  if (code) params.set('code', code);
  return `${game.href}?${params.toString()}`;
}

function renderWinnerPicker() {
  partyWinnerPicks.innerHTML = '';
  const players = Array.from(tournament.players.values());
  players.forEach((p, idx) => {
    const pal = PLAYER_PALETTES[idx % PLAYER_PALETTES.length];
    const selected = selectedRoundWinners.has(p.id);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'winner-pick-btn' + (selected ? ' selected' : '');
    btn.innerHTML = `<span class="dot" style="background:${pal.color}"></span>${escapeHtml(p.name)}`;
    btn.addEventListener('click', () => {
      if (selectedRoundWinners.has(p.id)) selectedRoundWinners.delete(p.id);
      else selectedRoundWinners.add(p.id);
      renderWinnerPicker();
    });
    partyWinnerPicks.appendChild(btn);
  });
  btnConfirmRound.disabled = selectedRoundWinners.size === 0;
}

function mountGameIframe(game) {
  mgStage.innerHTML = '';
  if (!isHost && !tournament.roundGameCode) {
    mgStage.innerHTML = '<div class="party-loading">Starte Spiel beim Host… verbinde automatisch…</div>';
    return;
  }
  const role = isHost ? 'host' : 'guest';
  const url = buildGameIframeUrl(game, role, tournament.roundGameCode);
  const iframe = document.createElement('iframe');
  iframe.className = 'party-iframe';
  iframe.src = url;
  iframe.title = game.title;
  iframe.setAttribute('allow', 'autoplay; fullscreen');
  mgStage.appendChild(iframe);
}

function renderEmbeddedGameStage() {
  const g = getMinigameById(tournament.activeGameId);
  if (!g) return;

  mgBadge.textContent = `RUNDE ${tournament.currentRound} / ${tournament.totalRounds}`;
  mgTitle.textContent = g.title;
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

  partyFinishBar.classList.toggle('hidden', !isHost);
  mgWaitMsg.classList.toggle('hidden', isHost);

  const key = `${tournament.currentRound}_${g.id}_${isHost ? 'H' : (tournament.roundGameCode || 'WAIT')}`;
  if (mountedRoundKey !== key) {
    mountedRoundKey = key;
    if (isHost) {
      selectedRoundWinners = new Set();
      renderWinnerPicker();
    }
    mountGameIframe(g);
  }
}

// ---------- Round Results & Podium ----------
function renderRoundResults() {
  const g = getMinigameById(tournament.activeGameId);
  resBadge.textContent = `RUNDE ${tournament.currentRound} VON ${tournament.totalRounds}`;
  resTitle.textContent = g ? `${g.title} – Ergebnis` : 'Ergebnis';

  const medals = ['1.', '2.', '3.', '4.'];
  resRoundList.innerHTML = '';
  for (const r of tournament.lastRoundRanking) {
    const p = tournament.players.get(r.id);
    if (!p) continue;
    const pal = PLAYER_PALETTES[(p.slot || 0) % PLAYER_PALETTES.length];
    const row = document.createElement('div');
    row.className = 'roster-row';
    row.innerHTML = `
      <span><strong>${medals[r.rank - 1] || `${r.rank}.`}</strong> <span class="dot" style="background:${pal.color}"></span>${escapeHtml(p.name)}</span>
      <span><strong style="color:var(--gt-gold)">+${r.points} Pkt</strong></span>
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
  btnNextRound.textContent = isLast ? 'Zur Siegerehrung' : 'Nächste Abstimmung →';
  btnNextRound.classList.toggle('hidden', !isHost);
  resWaitHint.classList.toggle('hidden', isHost);
}

function renderPodium() {
  audio.playFanfare();
  const standings = tournament.getStandings();
  const champ = standings[0];
  podiumWinnerTitle.textContent = champ ? `${champ.name} gewinnt die Party!` : 'Party beendet!';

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
  btnPodiumLobby.classList.toggle('hidden', !isHost);
}

// ---------- Host Command Handling ----------
function handleHostCmd(senderId, cmd) {
  if (!isHost || !cmd) return;

  if (cmd.type === 'vote' && tournament.phase === 'voting') {
    if (tournament.castVote(senderId, cmd.gameId)) {
      hostBroadcast();
      if (tournament.allHumansVoted()) {
        clearTimeout(voteCountdownTimer);
        voteCountdownTimer = setTimeout(() => {
          if (tournament.phase !== 'voting') return;
          const res = tournament.finalizeVote();
          if (res && !res.wasTie) {
            tournament.roundGameCode = generateRoomCode();
          }
          hostBroadcast();
        }, 450);
      }
    }
  }
}

function finishRoundWithWinners(winnerIds) {
  if (!isHost || tournament.phase !== 'playing') return;
  const winSet = new Set(winnerIds);
  for (const p of tournament.players.values()) {
    tournament.submitMinigameScore(p.id, winSet.has(p.id) ? 100 : 10);
  }
  tournament.finalizeRound();
  hostBroadcast();
}

// ---------- Networking & Mode Transitions ----------
function disconnectNet() {
  clearTimeout(rouletteTimer);
  clearTimeout(voteCountdownTimer);
  if (net) { net.close(); net = null; }
  tournament.phase = 'lobby';
  mountedRoundKey = '';
  mgStage.innerHTML = '';
}

function startSoloLobby() {
  clearError();
  disconnectNet();
  const name = (inputName.value || '').trim() || 'PartyStar';
  localStorage.setItem('thumbparty_name', name);
  isHost = true;
  localId = 'solo_me';
  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  netStatus.textContent = 'Solo-Turnier';
  buildEffectiveRoster();
  renderCurrentPhase();
}

function connectOnline(hostFlag, code) {
  clearError();
  disconnectNet();
  const name = (inputName.value || '').trim() || 'PartyStar';
  localStorage.setItem('thumbparty_name', name);
  isHost = hostFlag;

  connectStep.classList.add('hidden');
  roomStep.classList.remove('hidden');
  roomCodeText.textContent = code;
  netStatus.textContent = 'Verbinde…';

  net = new PartyNetClient({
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
    onWelcome: ({ myId }) => { localId = myId; },
    onRoster: () => {
      if (isHost && tournament.phase === 'lobby') {
        buildEffectiveRoster();
        hostBroadcast();
      }
    },
    onCmd: (senderId, cmd) => handleHostCmd(senderId, cmd),
    onSync: (snap) => applySyncSnapshot(snap)
  });

  localId = net.myId;
  if (isHost) {
    buildEffectiveRoster();
    renderCurrentPhase();
  }
}

// ---------- Event Listeners ----------
btnSoloParty.addEventListener('click', startSoloLobby);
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
  if (!txt || txt === '-----' || txt === 'SOLO') return;
  navigator.clipboard?.writeText(txt).catch(() => {});
  btnCopyCode.textContent = 'Kopiert!';
  setTimeout(() => { btnCopyCode.textContent = 'Code kopieren'; }, 1300);
});

for (const b of roundBtns) {
  b.addEventListener('click', () => {
    if (!isHost) return;
    selectedRounds = Number(b.dataset.rounds) || 5;
    hostBroadcast();
  });
}

btnPoolAll.addEventListener('click', () => {
  if (!isHost) return;
  tournament.setDisabledGames([]);
  hostBroadcast();
});

btnPoolNone.addEventListener('click', () => {
  if (!isHost) return;
  tournament.setDisabledGames(getAllGames().map((g) => g.id));
  hostBroadcast();
});

btnStartParty.addEventListener('click', () => {
  if (!isHost) return;
  buildEffectiveRoster();
  const res = tournament.startTournament(selectedRounds);
  if (res && res.error) {
    roomHint.textContent = res.error;
    return;
  }
  lastRouletteRound = -1;
  hostBroadcast();
});

btnReloadGame.addEventListener('click', () => {
  const g = getMinigameById(tournament.activeGameId);
  if (g) mountGameIframe(g);
});

btnRoundDraw.addEventListener('click', () => {
  finishRoundWithWinners(Array.from(tournament.players.keys()));
});

btnConfirmRound.addEventListener('click', () => {
  if (selectedRoundWinners.size === 0) return;
  finishRoundWithWinners(Array.from(selectedRoundWinners));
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
  if (!isHost) return;
  tournament.phase = 'lobby';
  hostBroadcast();
});

btnLeave.addEventListener('click', () => {
  disconnectNet();
  roomStep.classList.add('hidden');
  connectStep.classList.remove('hidden');
  showOnlyView(viewLobby);
  hudRoundPill.classList.add('hidden');
  btnLeave.classList.add('hidden');
});

btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});

// Boot: dynamically discover all repo games!
discoverRepoGames().then(() => {
  catalogReady = true;
  if (tournament.phase === 'lobby') renderLobby();
});
