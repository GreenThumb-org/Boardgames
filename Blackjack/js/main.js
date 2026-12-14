// Blackjack – Private Emerald Salon UI, Live Open-Tables Browser, Vector Cards & Animations
import {
  BlackjackHostEngine,
  MAX_PLAYERS,
  MIN_BET,
  RANK_DISPLAY,
  parseCard
} from './engine.js';
import {
  BlackjackNet,
  BlackjackTableDirectory,
  generateRoomCode
} from './net.js';
import { audio } from './audio.js';

const NAME_STORAGE_KEY = 'gt-name';
const FOUR_COLOR_KEY = 'gt_poker_4color_v1';

const SUIT_SVG_PATHS = {
  s: '<path fill="currentColor" d="M12 2C9 6.2 4 10.1 4 14.2c0 2.6 2 4.5 4.4 4.5 1.3 0 2.4-.6 3.1-1.5-.2 1.8-.9 3.3-2.2 4.3h5.4c-1.3-1-2-2.5-2.2-4.3.7.9 1.8 1.5 3.1 1.5 2.4 0 4.4-1.9 4.4-4.5C20 10.1 15 6.2 12 2z"/>',
  h: '<path fill="currentColor" d="M12 21.2C10.6 20 3.5 14.4 3.5 8.8 3.5 5.8 5.8 3.5 8.7 3.5c1.6 0 2.7.8 3.3 1.9.6-1.1 1.7-1.9 3.3-1.9 2.9 0 5.2 2.3 5.2 5.3 0 5.6-7.1 11.2-8.5 12.4z"/>',
  d: '<path fill="currentColor" d="M12 2.2L20.4 12 12 21.8 3.6 12 12 2.2z"/>',
  c: '<path fill="currentColor" d="M12 3.2a3.9 3.9 0 0 0-3.9 3.9c0 1 .4 1.9 1 2.6-.5-.2-1.1-.3-1.7-.3a3.9 3.9 0 1 0 3.5 5.6c-.2 1.8-.9 3.4-2.1 4.5h6.4c-1.2-1.1-1.9-2.7-2.1-4.5a3.9 3.9 0 1 0 3.5-5.6c-.6 0-1.2.1-1.7.3.6-.7 1-1.6 1-2.6A3.9 3.9 0 0 0 12 3.2z"/>'
};

function suitSvg(suit, cls = '') {
  return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${SUIT_SVG_PATHS[suit] || SUIT_SVG_PATHS.s}</svg>`;
}

function fmtChips(n) {
  return Math.max(0, Math.floor(Number(n) || 0)).toLocaleString('de-DE');
}

function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function buildChipStackHtml(amount) {
  const amt = Math.max(0, Math.floor(Number(amount) || 0));
  if (amt <= 0) return '';
  const discs = [];
  let rem = amt;
  const denoms = [
    [500, 'c500'],
    [250, 'c250'],
    [100, 'c100'],
    [50,  'c50'],
    [25,  'c25'],
    [1,   'c10']
  ];
  for (const [val, cls] of denoms) {
    while (rem >= val && discs.length < 5) {
      discs.push(cls);
      rem -= val;
    }
  }
  if (discs.length === 0) discs.push('c10');
  return `<span class="bj-chip-stack">${discs.map((cls, i) => `<span class="bj-chip-disc ${cls}" style="bottom:${i * 3}px"></span>`).join('')}</span>`;
}

function renderCardFaceHtml(parsed) {
  const rTxt = RANK_DISPLAY[parsed.rank] || parsed.rank;
  const pipSm = suitSvg(parsed.suit, 'bj-pip-sm');
  let center = suitSvg(parsed.suit, 'bj-pip-lg');
  if (['J', 'Q', 'K'].includes(parsed.rank)) {
    center = `<div class="bj-court-box"><span>${rTxt}</span>${suitSvg(parsed.suit, 'bj-pip-sm')}</div>`;
  }
  return `
    <div class="bj-card-face suit-${parsed.suit}">
      <div class="bj-card-corner top">
        <span class="bj-card-rank">${rTxt}</span>
        ${pipSm}
      </div>
      <div class="bj-card-center">${center}</div>
      <div class="bj-card-corner btm">
        <span class="bj-card-rank">${rTxt}</span>
        ${pipSm}
      </div>
    </div>
    <div class="bj-card-back"><div class="bj-card-back-inner"></div></div>
  `;
}

function renderCardBackHtml() {
  return `
    <div class="bj-card-face suit-s"></div>
    <div class="bj-card-back"><div class="bj-card-back-inner"></div></div>
  `;
}

function outcomeLabelDe(hand) {
  switch (hand.outcome) {
    case 'blackjack': return `BLACKJACK +${fmtChips(hand.payout - hand.bet)}`;
    case 'win':       return `GEWONNEN +${fmtChips(hand.payout - hand.bet)}`;
    case 'push':      return 'PUSH';
    case 'surrender': return 'AUFGEGEBEN';
    case 'bust':      return 'ÜBERKAUFT';
    case 'lose':      return 'VERLOREN';
    default:          return '';
  }
}

function phaseLabelDe(phase) {
  switch (phase) {
    case 'betting':      return 'Einsatzphase';
    case 'insurance':    return 'Versicherung';
    case 'player_turns': return 'Runde läuft';
    case 'dealer_turn':  return 'Dealer zieht';
    case 'round_end':    return 'Abrechnung';
    default:             return 'Offen';
  }
}

// ============================================================================
// App State
// ============================================================================
let dirWatcher = null;
let net = null;
let hostEngine = null;
let isHost = false;
let createPublicSelected = true;
let roomCode = '';
let myId = '';
let currentView = null;
let prevView = null;
let hostTickTimer = null;

let roundCountdownRaf = null;
let roundCountdownStartPerf = 0;
let roundCountdownMs = 0;

let betCountdownRaf = null;
let betCountdownStartPerf = 0;
let betCountdownMs = 0;

let selectedTransferTargetId = '';
let lastTurnAlertKey = '';
let toastTimer = null;
let partyResultPosted = false;

const $ = (id) => document.getElementById(id);

const els = {
  viewLobby: $('view-lobby'),
  viewGame: $('view-game'),
  inputName: $('input-name'),
  inputTableName: $('input-table-name'),
  visPublic: $('vis-public'),
  visPrivate: $('vis-private'),
  btnCreateRoom: $('btn-create-room'),
  inputCode: $('input-code'),
  btnJoinRoom: $('btn-join-room'),
  lobbyError: $('lobby-error'),
  openTablesCount: $('open-tables-count'),
  openTablesList: $('open-tables-list'),

  // Topbar
  btnTopCode: $('btn-top-code'),
  topCodeLabel: $('hud-room-code'),
  btnTopLink: $('btn-top-link'),
  btnTogglePublic: $('btn-toggle-public'),
  iconPublic: $('icon-public'),
  labelPublic: $('label-public'),
  btnDeckColors: $('btn-deck-colors'),
  deckColorsLabel: $('deck-colors-label'),
  btnMute: $('btn-mute'),
  iconMute: $('icon-mute'),
  btnTopLeave: $('btn-top-leave'),

  // HUD
  hudRoundNum: $('hud-round-num'),
  hudShoeCount: $('hud-shoe-count'),
  hudSeatCount: $('hud-seat-count'),
  hudNetPill: $('hud-net-pill'),
  btnOpenTransfer: $('btn-open-transfer'),
  btnOpenRules: $('btn-open-rules'),
  btnToggleLog: $('btn-toggle-log'),
  btnEndSession: $('btn-end-session'),

  // Table
  fxLayer: $('fx-layer'),
  cardShoe: $('card-shoe'),
  dealerTotalPill: $('dealer-total-pill'),
  dealerCards: $('dealer-cards'),
  dealerStatusLine: $('dealer-status-line'),
  boxesArc: $('boxes-arc'),
  salonToast: $('salon-toast'),

  // Dock
  dockBetting: $('dock-betting'),
  betPromptLabel: $('bet-prompt-label'),
  betStagedReadout: $('bet-staged-readout'),
  betTimerPill: $('bet-timer-pill'),
  chipTray: $('chip-tray'),
  btnBetClear: $('btn-bet-clear'),
  btnBetRebet: $('btn-bet-rebet'),
  btnBetDouble: $('btn-bet-double'),
  btnRefillSolo: $('btn-refill-solo'),
  btnBetConfirm: $('btn-bet-confirm'),
  labelBetConfirm: $('label-bet-confirm'),

  dockInsurance: $('dock-insurance'),
  insurancePromptText: $('insurance-prompt-text'),
  btnInsDecline: $('btn-ins-decline'),
  btnInsAccept: $('btn-ins-accept'),
  labelInsAccept: $('label-ins-accept'),

  dockTurn: $('dock-turn'),
  turnHandLabel: $('turn-hand-label'),
  btnActHit: $('btn-act-hit'),
  btnActStand: $('btn-act-stand'),
  btnActDouble: $('btn-act-double'),
  btnActSplit: $('btn-act-split'),
  btnActSurrender: $('btn-act-surrender'),

  dockWaiting: $('dock-waiting'),
  waitingStatusText: $('waiting-status-text'),
  btnHostDealNow: $('btn-host-deal-now'),
  btnHostSkip: $('btn-host-skip'),

  dockRoundEnd: $('dock-round-end'),
  roundendText: $('roundend-text'),
  btnPauseRound: $('btn-pause-round'),
  iconPauseRound: $('icon-pause-round'),
  labelPauseRound: $('label-pause-round'),
  btnNextRoundNow: $('btn-next-round-now'),
  nextRoundBar: $('next-round-bar'),

  // Drawers
  drawerRules: $('drawer-rules'),
  btnCloseRules: $('btn-close-rules'),
  drawerLog: $('drawer-log'),
  btnCloseLog: $('btn-close-log'),
  logList: $('log-list'),

  // Transfer Modal
  modalTransfer: $('modal-transfer'),
  btnCloseTransfer: $('btn-close-transfer'),
  btnCancelTransfer: $('btn-cancel-transfer'),
  btnConfirmTransfer: $('btn-confirm-transfer'),
  transferTimingNote: $('transfer-timing-note'),
  transferTargets: $('transfer-targets'),
  transferMaxLabel: $('transfer-max-label'),
  transferSlider: $('transfer-slider'),
  transferInput: $('transfer-input'),
  transferError: $('transfer-error'),

  // Finale Modal
  modalFinale: $('modal-finale'),
  finaleTitle: $('finale-title'),
  finaleSubtitle: $('finale-subtitle'),
  finaleTbody: $('finale-tbody'),
  btnFinaleLeave: $('btn-finale-leave'),
  btnFinaleRematch: $('btn-finale-rematch')
};

// ============================================================================
// Preferences & Live Open-Tables Browser
// ============================================================================
function loadPreferences() {
  try {
    const saved = sessionStorage.getItem(NAME_STORAGE_KEY) || localStorage.getItem(NAME_STORAGE_KEY) || '';
    if (saved && els.inputName) els.inputName.value = saved;
  } catch {}

  let fourColor = false;
  try { fourColor = localStorage.getItem(FOUR_COLOR_KEY) === '1'; } catch {}
  applyFourColorDeck(fourColor);
  syncMuteIcon();
}

function getPlayerName() {
  const val = String(els.inputName?.value || '').trim().slice(0, 18);
  if (val) {
    try {
      sessionStorage.setItem(NAME_STORAGE_KEY, val);
      localStorage.setItem(NAME_STORAGE_KEY, val);
    } catch {}
  }
  return val || 'Gast';
}

function applyFourColorDeck(enabled) {
  document.body.classList.toggle('four-color-deck', !!enabled);
  if (els.deckColorsLabel) {
    els.deckColorsLabel.textContent = enabled ? '4 Farben' : '2 Farben';
  }
  try { localStorage.setItem(FOUR_COLOR_KEY, enabled ? '1' : '0'); } catch {}
}

function syncMuteIcon() {
  if (els.iconMute) {
    els.iconMute.className = audio.muted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
  }
}

function showLobbyError(msg) {
  if (!els.lobbyError) return;
  if (!msg) {
    els.lobbyError.textContent = '';
    els.lobbyError.classList.add('hidden');
  } else {
    els.lobbyError.textContent = msg;
    els.lobbyError.classList.remove('hidden');
  }
}

function showToast(text, durationMs = 3200) {
  if (!els.salonToast || !text) return;
  els.salonToast.textContent = text;
  els.salonToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.salonToast.classList.add('hidden'), durationMs);
}

function startDirectoryWatcher() {
  if (dirWatcher) return;
  dirWatcher = new BlackjackTableDirectory({
    onUpdate: (tables) => renderOpenTablesDirectory(tables)
  });
}

function stopDirectoryWatcher() {
  if (!dirWatcher) return;
  dirWatcher.destroy();
  dirWatcher = null;
}

function renderOpenTablesDirectory(tables) {
  if (!els.openTablesList) return;
  const count = tables.length;
  els.openTablesCount.textContent = count === 0
    ? 'Live'
    : (count === 1 ? '1 Tisch offen' : `${count} Tische offen`);

  if (count === 0) {
    els.openTablesList.innerHTML = `
      <div class="bj-open-empty">
        <i class="fa-solid fa-chair" aria-hidden="true"></i>
        <span>Aktuell kein offener Tisch aktiv – eröffne links direkt den ersten Tisch!</span>
      </div>`;
    return;
  }

  const frag = document.createDocumentFragment();
  for (const t of tables) {
    const row = document.createElement('div');
    row.className = 'bj-open-row';

    const meta = document.createElement('div');
    meta.className = 'bj-open-meta';

    const title = document.createElement('div');
    title.className = 'bj-open-title';
    title.textContent = t.tableName;

    const pipsHtml = Array.from({ length: t.maxPlayers }, (_, idx) =>
      `<span class="bj-seat-pip ${idx < t.playerCount ? 'filled' : ''}"></span>`
    ).join('');

    const sub = document.createElement('div');
    sub.className = 'bj-open-sub';
    const hostSpan = document.createElement('span');
    hostSpan.textContent = `Host: ${t.hostName}`;
    const seatSpan = document.createElement('span');
    seatSpan.innerHTML = `${pipsHtml} <b>${t.playerCount}/${t.maxPlayers}</b>`;
    const phaseSpan = document.createElement('span');
    phaseSpan.textContent = `${phaseLabelDe(t.phase)} · #${t.roundNumber}`;

    sub.append(hostSpan, seatSpan, phaseSpan);
    meta.append(title, sub);

    const joinBtn = document.createElement('button');
    joinBtn.type = 'button';
    joinBtn.className = 'gt-btn primary sm';
    joinBtn.innerHTML = '<i class="fa-solid fa-right-to-bracket" aria-hidden="true"></i><span>Platz nehmen</span>';
    joinBtn.addEventListener('click', () => startGuestRoom(t.code));

    row.append(meta, joinBtn);
    frag.appendChild(row);
  }
  els.openTablesList.replaceChildren(frag);
}

// ============================================================================
// Session Lifecycle (Host & Free-Join Guest)
// ============================================================================
function cleanupSession() {
  clearInterval(hostTickTimer);
  hostTickTimer = null;
  cancelAnimationFrame(roundCountdownRaf);
  cancelAnimationFrame(betCountdownRaf);

  if (net) {
    net.destroy();
    net = null;
  }
  if (window.GTMenu?.clearRoomAnnouncement) {
    window.GTMenu.clearRoomAnnouncement();
  }

  hostEngine = null;
  isHost = false;
  roomCode = '';
  myId = '';
  currentView = null;
  prevView = null;
  lastTurnAlertKey = '';
  partyResultPosted = false;

  els.viewGame.classList.add('hidden');
  els.viewLobby.classList.remove('hidden');
  els.btnTopCode.classList.add('hidden');
  els.btnTopLink.classList.add('hidden');
  els.btnTogglePublic.classList.add('hidden');
  els.btnDeckColors.classList.add('hidden');
  els.btnTopLeave.classList.add('hidden');
  els.modalFinale.classList.add('hidden');
  els.modalTransfer.classList.add('hidden');

  startDirectoryWatcher();
}

function startHostRoom() {
  stopDirectoryWatcher();
  cleanupSession();
  stopDirectoryWatcher();
  showLobbyError('');

  isHost = true;
  roomCode = generateRoomCode();
  const name = getPlayerName();
  const tableName = String(els.inputTableName?.value || '').trim().slice(0, 26) || `${name}s Salon`;

  net = new BlackjackNet({
    code: roomCode,
    isHost: true,
    name,
    getDirectorySummary: () => (hostEngine ? hostEngine.getPublicListingSummary(roomCode) : null),
    onStatus: (txt) => { if (els.hudNetPill) els.hudNetPill.textContent = txt; },
    onError: (err) => showLobbyError(err),
    onMessage: (type, payload, senderId) => handleHostIncoming(type, payload, senderId),
    onPeerOffline: (peerId) => {
      if (hostEngine && hostEngine.markOffline(peerId)) {
        hostBroadcastViews();
      }
    }
  });

  myId = net.myId;
  hostEngine = new BlackjackHostEngine(
    { id: myId, name },
    { isPublic: createPublicSelected, tableName }
  );

  enterSalonChrome();
  if (window.GTMenu?.announceRoom) {
    window.GTMenu.announceRoom(roomCode, 'Blackjack');
  }

  hostTickTimer = setInterval(() => {
    if (!hostEngine) return;
    if (hostEngine.tick(Date.now())) {
      hostBroadcastViews();
    }
  }, 260);

  hostBroadcastViews();
}

function startGuestRoom(rawCode) {
  const clean = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 5) {
    showLobbyError('Bitte einen gültigen 5-stelligen Raumcode eingeben.');
    return;
  }

  stopDirectoryWatcher();
  cleanupSession();
  stopDirectoryWatcher();
  showLobbyError('');

  isHost = false;
  roomCode = clean;
  const name = getPlayerName();

  net = new BlackjackNet({
    code: roomCode,
    isHost: false,
    name,
    onStatus: (txt) => { if (els.hudNetPill) els.hudNetPill.textContent = txt; },
    onError: (err) => {
      cleanupSession();
      showLobbyError(err);
    },
    onMessage: (type, payload) => handleGuestIncoming(type, payload)
  });

  myId = net.myId;
  showLobbyError('Verbinde mit Blackjack-Tisch ' + roomCode + '…');
}

function enterSalonChrome() {
  els.viewLobby.classList.add('hidden');
  els.viewGame.classList.remove('hidden');
  els.topCodeLabel.textContent = roomCode;
  els.btnTopCode.classList.remove('hidden');
  els.btnTopLink.classList.remove('hidden');
  els.btnDeckColors.classList.remove('hidden');
  els.btnTopLeave.classList.remove('hidden');
  els.btnTogglePublic.classList.toggle('hidden', !isHost);
}

// ============================================================================
// Host & Guest Message Handling
// ============================================================================
function hostBroadcastViews() {
  if (!isHost || !hostEngine || !net) return;
  const now = Date.now();
  net.publishTableListing();

  for (const p of hostEngine.players) {
    if (p.id === myId) continue;
    net.sendToPeer(p.id, 'state', hostEngine.getViewForPlayer(p.id, now));
  }

  applyIncomingView(hostEngine.getViewForPlayer(myId, now));
}

function handleHostIncoming(type, payload, senderId) {
  if (!hostEngine || !net) return;
  const now = Date.now();

  if (type === 'join') {
    const res = hostEngine.addOrReconnectPlayer({ id: senderId, name: payload?.name }, false);
    if (!res.ok) {
      net.sendToPeer(senderId, 'reject', { reason: res.reason });
      return;
    }
    hostBroadcastViews();
    return;
  }

  if (type === 'leave') {
    hostEngine.removePlayer(senderId, now);
    hostBroadcastViews();
    return;
  }

  if (type === 'stage_bet') {
    const res = hostEngine.stageBet(senderId, payload?.amount, !!payload?.confirm, now);
    if (res.ok) hostBroadcastViews();
    else net.sendToPeer(senderId, 'toast', { text: res.reason });
    return;
  }

  if (type === 'insurance') {
    const res = hostEngine.decideInsurance(senderId, !!payload?.take, now);
    if (res.ok) hostBroadcastViews();
    return;
  }

  if (type === 'act') {
    const res = hostEngine.applyAction(senderId, payload?.action, now);
    if (res.ok) hostBroadcastViews();
    else net.sendToPeer(senderId, 'toast', { text: res.reason });
    return;
  }

  if (type === 'transfer') {
    const res = hostEngine.transferChips(senderId, payload?.toId, payload?.amount, now);
    if (res.ok) hostBroadcastViews();
    else net.sendToPeer(senderId, 'transfer_err', { reason: res.reason });
    return;
  }

  if (type === 'refill') {
    if (hostEngine.refillBustedPlayer(senderId).ok) hostBroadcastViews();
    return;
  }

  if (type === 'pause_round') {
    if (hostEngine.toggleRoundPause(payload?.paused).ok) hostBroadcastViews();
  }
}

function handleGuestIncoming(type, payload) {
  if (type === 'reject') {
    const reason = payload?.reason || 'Tisch voll oder nicht verfügbar.';
    cleanupSession();
    showLobbyError(reason);
    return;
  }
  if (type === 'closed') {
    cleanupSession();
    showLobbyError('Der Host hat den Blackjack-Tisch geschlossen.');
    return;
  }
  if (type === 'toast') {
    showToast(payload?.text || '');
    return;
  }
  if (type === 'transfer_err') {
    els.transferError.textContent = payload?.reason || 'Transfer fehlgeschlagen.';
    els.transferError.classList.remove('hidden');
    return;
  }
  if (type === 'state' && payload) {
    showLobbyError('');
    enterSalonChrome();
    applyIncomingView(payload);
  }
}

function sendCommand(type, payload = {}) {
  if (!net) return;
  if (isHost && hostEngine) {
    const now = Date.now();
    if (type === 'stage_bet') {
      const r = hostEngine.stageBet(myId, payload.amount, !!payload.confirm, now);
      if (r.ok) hostBroadcastViews();
      else showToast(r.reason);
    } else if (type === 'insurance') {
      if (hostEngine.decideInsurance(myId, !!payload.take, now).ok) hostBroadcastViews();
    } else if (type === 'act') {
      const r = hostEngine.applyAction(myId, payload.action, now);
      if (r.ok) hostBroadcastViews();
      else showToast(r.reason);
    } else if (type === 'transfer') {
      const r = hostEngine.transferChips(myId, payload.toId, payload.amount, now);
      if (r.ok) {
        els.modalTransfer.classList.add('hidden');
        hostBroadcastViews();
      } else {
        els.transferError.textContent = r.reason;
        els.transferError.classList.remove('hidden');
      }
    } else if (type === 'refill') {
      if (hostEngine.refillBustedPlayer(myId).ok) hostBroadcastViews();
    } else if (type === 'pause_round') {
      if (hostEngine.toggleRoundPause(payload.paused).ok) hostBroadcastViews();
    }
  } else {
    net.sendToHost(type, payload);
    if (type === 'transfer') els.modalTransfer.classList.add('hidden');
  }
}

// ============================================================================
// Rendering: HUD, Bot Dealer, 6 Semicircular Boxes & Command Console
// ============================================================================
function applyIncomingView(view) {
  const old = currentView;
  prevView = old;
  currentView = view;

  renderHud(view);
  renderDealer(view, old);
  renderBoxes(view, old);
  renderDock(view);
  renderLog(view);
  renderFinale(view);

  triggerSpatialAnimations(view, old);
}

function renderHud(view) {
  els.hudRoundNum.textContent = `#${view.roundNumber}`;
  els.hudShoeCount.textContent = `${view.shoeRemaining} / ${view.shoeTotal}`;
  els.hudSeatCount.textContent = `${view.players.length} / ${MAX_PLAYERS}`;

  if (isHost) {
    els.iconPublic.className = view.isPublic ? 'fa-solid fa-earth-europe' : 'fa-solid fa-lock';
    els.labelPublic.textContent = view.isPublic ? 'Öffentlich' : 'Privat';
    els.btnEndSession.classList.toggle('hidden', view.phase === 'session_over');
  } else {
    els.btnEndSession.classList.add('hidden');
  }

  const othersExist = view.players.length > 1;
  els.btnOpenTransfer.disabled = !othersExist || view.maxTransferable <= 0;
}

function syncCardSlot(slotEl, code, delayMs = 0) {
  let cardEl = slotEl.querySelector('.bj-card');
  if (!code) {
    slotEl.replaceChildren();
    return;
  }

  const isDown = code === '??';
  const prev = cardEl ? cardEl.dataset.code : null;

  if (!cardEl) {
    cardEl = document.createElement('div');
    cardEl.className = 'bj-card' + (isDown ? ' flipped-down' : ' card-enter');
    if (delayMs > 0 && !isDown && !prefersReducedMotion()) {
      cardEl.style.animationDelay = `${delayMs}ms`;
    }
    cardEl.dataset.code = code;
    cardEl.innerHTML = isDown ? renderCardBackHtml() : renderCardFaceHtml(parseCard(code));
    slotEl.replaceChildren(cardEl);
  } else if (prev !== code) {
    cardEl.dataset.code = code;
    if (isDown) {
      cardEl.classList.add('flipped-down');
      cardEl.innerHTML = renderCardBackHtml();
    } else {
      cardEl.innerHTML = renderCardFaceHtml(parseCard(code));
      if (prev === '??') {
        // Real 3D hole-card flip!
        cardEl.classList.add('flipped-down');
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            cardEl.classList.remove('flipped-down');
          });
        });
      } else {
        cardEl.classList.remove('flipped-down');
      }
    }
  }
}

function renderDealer(view, old) {
  const dCards = view.dealer?.cards || [];
  const isFreshBetting = view.phase === 'betting';

  if (isFreshBetting || dCards.length === 0) {
    els.dealerCards.replaceChildren();
    els.dealerTotalPill.classList.add('hidden');
    els.dealerStatusLine.textContent = 'Bereit zum Austeilen';
    return;
  }

  // Ensure exact number of card slots for in-place 3D flip continuity
  while (els.dealerCards.children.length > dCards.length) {
    els.dealerCards.lastElementChild.remove();
  }
  while (els.dealerCards.children.length < dCards.length) {
    const slot = document.createElement('div');
    slot.className = 'bj-dealer-card-slot';
    els.dealerCards.appendChild(slot);
  }

  const prevCount = (old && old.roundNumber === view.roundNumber) ? (old.dealer?.cards?.length || 0) : 0;
  dCards.forEach((code, idx) => {
    const delay = idx >= prevCount ? (idx - prevCount) * 110 : 0;
    syncCardSlot(els.dealerCards.children[idx], code, delay);
  });

  if (view.dealer.totalLabel) {
    els.dealerTotalPill.textContent = view.dealer.totalLabel;
    els.dealerTotalPill.classList.remove('hidden');
    els.dealerTotalPill.classList.toggle('bust', view.dealer.totalLabel.includes('Überkauft'));
    els.dealerTotalPill.classList.toggle('bj', view.dealer.totalLabel.includes('Blackjack'));
  } else {
    els.dealerTotalPill.classList.add('hidden');
  }

  els.dealerStatusLine.textContent = view.phase === 'dealer_turn'
    ? 'Bot-Dealer zieht bis 16 und hält ab 17…'
    : (view.dealer.status || '');
}

function renderBoxes(view, old) {
  const bySeat = new Map((view.players || []).map(p => [p.seat, p]));

  // Initialize 6 permanent casino boxes once
  if (els.boxesArc.children.length !== MAX_PLAYERS) {
    els.boxesArc.replaceChildren();
    for (let s = 0; s < MAX_PLAYERS; s++) {
      const box = document.createElement('div');
      box.className = 'bj-box empty-box';
      box.dataset.seat = String(s);
      box.innerHTML = `
        <div class="bj-hands-wrap"></div>
        <div class="bj-bet-circle">
          <div class="bj-circle-chips"></div>
          <span class="bj-circle-amt hidden"></span>
          <span class="bj-circle-empty-lbl">Platz ${s + 1}</span>
        </div>
        <div class="bj-seat-plaque">
          <div class="bj-seat-info">
            <span class="bj-seat-name">Frei</span>
            <span class="bj-seat-chips">Offen</span>
          </div>
          <button class="bj-gift-mini hidden" type="button" title="Chips übergeben">
            <i class="fa-solid fa-coins" aria-hidden="true"></i>
          </button>
        </div>
      `;
      els.boxesArc.appendChild(box);
    }
  }

  for (let s = 0; s < MAX_PLAYERS; s++) {
    const box = els.boxesArc.children[s];
    const p = bySeat.get(s) || null;
    const handsWrap = box.querySelector('.bj-hands-wrap');
    const circleChips = box.querySelector('.bj-circle-chips');
    const circleAmt = box.querySelector('.bj-circle-amt');
    const circleEmpty = box.querySelector('.bj-circle-empty-lbl');
    const nameEl = box.querySelector('.bj-seat-name');
    const chipsEl = box.querySelector('.bj-seat-chips');
    const giftBtn = box.querySelector('.bj-gift-mini');

    if (!p) {
      box.className = 'bj-box empty-box';
      handsWrap.replaceChildren();
      circleChips.innerHTML = '';
      circleAmt.classList.add('hidden');
      circleEmpty.textContent = `Platz ${s + 1}`;
      circleEmpty.classList.remove('hidden');
      nameEl.textContent = 'Freier Platz';
      chipsEl.textContent = 'Free Join';
      giftBtn.classList.add('hidden');
      continue;
    }

    const isHero = p.id === myId;
    const isActing = view.phase === 'player_turns' && view.actingSeat === s;
    box.className = 'bj-box' + (isHero ? ' is-hero' : '') + (isActing ? ' is-acting' : '');

    nameEl.textContent = p.name + (isHero ? ' (Du)' : '');
    chipsEl.innerHTML = `${fmtChips(p.chips)}` +
      (p.pendingChips > 0 ? ` <span class="bj-pending-pill">+${fmtChips(p.pendingChips)}</span>` : '');

    const canGift = !isHero && view.maxTransferable > 0 && view.phase !== 'session_over';
    giftBtn.classList.toggle('hidden', !canGift);
    giftBtn.onclick = () => openTransferModal(p.id);

    // Betting Circle amount (stagedBet during betting, or sum of active hand bets during round)
    const totalBetOnFelt = view.phase === 'betting'
      ? p.stagedBet
      : p.hands.reduce((sum, h) => sum + h.bet, 0);

    if (totalBetOnFelt > 0) {
      circleChips.innerHTML = buildChipStackHtml(totalBetOnFelt);
      circleAmt.textContent = fmtChips(totalBetOnFelt) + (p.betConfirmed && view.phase === 'betting' ? ' ✓' : '');
      circleAmt.classList.remove('hidden');
      circleEmpty.classList.add('hidden');
    } else {
      circleChips.innerHTML = '';
      circleAmt.classList.add('hidden');
      circleEmpty.textContent = isHero ? 'Setzen' : `Box ${s + 1}`;
      circleEmpty.classList.remove('hidden');
    }

    // Hands Rendering (1 hand normally, multiple on Split!)
    if (!p.participating || p.hands.length === 0) {
      handsWrap.replaceChildren();
      continue;
    }

    const prevPlayer = (old && old.roundNumber === view.roundNumber)
      ? (old.players || []).find(x => x.id === p.id)
      : null;

    // Ensure matching number of `.bj-hand-unit` containers
    while (handsWrap.children.length > p.hands.length) {
      handsWrap.lastElementChild.remove();
    }
    while (handsWrap.children.length < p.hands.length) {
      const unit = document.createElement('div');
      unit.className = 'bj-hand-unit';
      unit.innerHTML = `<div class="bj-hand-cards"></div><div class="bj-hand-badges"></div>`;
      handsWrap.appendChild(unit);
    }

    p.hands.forEach((h, hIdx) => {
      const unit = handsWrap.children[hIdx];
      const isThisHandActing = isActing && view.actingHandIndex === hIdx;
      unit.classList.toggle('active-hand', isThisHandActing);

      const cardsRow = unit.querySelector('.bj-hand-cards');
      while (cardsRow.children.length > h.cards.length) {
        cardsRow.lastElementChild.remove();
      }
      while (cardsRow.children.length < h.cards.length) {
        const cSlot = document.createElement('div');
        cSlot.className = 'bj-hand-card-slot';
        cardsRow.appendChild(cSlot);
      }

      const prevHandCards = prevPlayer?.hands?.[hIdx]?.cards?.length || 0;
      h.cards.forEach((code, cIdx) => {
        const delay = cIdx >= prevHandCards ? (cIdx - prevHandCards) * 95 : 0;
        syncCardSlot(cardsRow.children[cIdx], code, delay);
      });

      const badgesRow = unit.querySelector('.bj-hand-badges');
      const valCls = h.isBust ? 'bust' : (h.isBlackjack ? 'bj' : '');
      let badgesHtml = `<span class="bj-value-pill ${valCls}">${h.evalLabel}</span>`;
      if (h.outcome) {
        badgesHtml += `<span class="bj-outcome-tag ${h.outcome}">${outcomeLabelDe(h)}</span>`;
      }
      badgesRow.innerHTML = badgesHtml;
    });
  }
}

function renderDock(view) {
  const me = (view.players || []).find(p => p.id === myId) || null;

  els.dockBetting.classList.add('hidden');
  els.dockInsurance.classList.add('hidden');
  els.dockTurn.classList.add('hidden');
  els.dockWaiting.classList.add('hidden');
  els.dockRoundEnd.classList.add('hidden');

  cancelAnimationFrame(betCountdownRaf);
  cancelAnimationFrame(roundCountdownRaf);

  // 1. Betting Phase
  if (view.phase === 'betting' && me) {
    els.dockBetting.classList.remove('hidden');
    const totalAvail = me.chips + me.stagedBet;
    const busted = totalAvail < MIN_BET;

    els.betStagedReadout.textContent = `${fmtChips(me.stagedBet)} Chips`;
    els.betPromptLabel.textContent = busted
      ? 'Keine Chips mehr für Mindesteinsatz (10):'
      : (me.betConfirmed ? 'Einsatz bestätigt – warte auf Tisch:' : 'Chips antippen zum Setzen:');

    els.chipTray.querySelectorAll('.bj-tray-chip').forEach(btn => {
      const val = Number(btn.dataset.chip) || 10;
      btn.disabled = me.betConfirmed || me.chips < val;
    });

    els.btnBetClear.disabled = me.betConfirmed || me.stagedBet <= 0;
    els.btnBetRebet.disabled = me.betConfirmed || totalAvail < MIN_BET;
    els.btnBetDouble.disabled = me.betConfirmed || me.stagedBet <= 0 || me.chips < MIN_BET;

    // Show fresh stack button if player hit 0 chips (and nobody else can gift, or solo!)
    const canRefill = busted && (view.players.length === 1 || view.players.every(pl => pl.chips < MIN_BET));
    els.btnRefillSolo.classList.toggle('hidden', !canRefill);

    els.btnBetConfirm.disabled = me.betConfirmed || me.stagedBet < MIN_BET;
    els.labelBetConfirm.textContent = me.betConfirmed
      ? 'Bereit ✓'
      : (view.players.length === 1 ? 'Karten geben' : 'Einsatz bestätigen');

    if (view.bettingRemainingMs > 0) {
      els.betTimerPill.classList.remove('hidden');
      startBettingTimerLoop(view.bettingRemainingMs);
    } else {
      els.betTimerPill.classList.add('hidden');
    }
    return;
  }

  // 2. Insurance Phase
  if (view.phase === 'insurance' && me && me.participating && !me.insuranceDecided) {
    els.dockInsurance.classList.remove('hidden');
    const cost = Math.floor((me.hands[0]?.bet || 0) / 2);
    els.labelInsAccept.textContent = `Versichern (${fmtChips(cost)} Chips)`;
    els.btnInsAccept.disabled = cost <= 0 || me.chips < cost;
    return;
  }

  // 3. Hero's Active Turn!
  const legal = view.legalActions;
  if (view.phase === 'player_turns' && legal && me && view.actingSeat === me.seat) {
    els.dockTurn.classList.remove('hidden');
    const activeHand = me.hands[view.actingHandIndex];
    const splitPrefix = me.hands.length > 1 ? `Hand ${view.actingHandIndex + 1}/${me.hands.length}: ` : 'Deine Hand: ';
    els.turnHandLabel.textContent = `${splitPrefix}${activeHand ? activeHand.evalLabel : ''}`;

    const turnKey = `${view.roundNumber}_${view.actingSeat}_${view.actingHandIndex}_${view.actionSeq}`;
    if (lastTurnAlertKey !== turnKey) {
      lastTurnAlertKey = turnKey;
      audio.playTurnChime();
    }

    els.btnActHit.disabled = !legal.canHit;
    els.btnActStand.disabled = !legal.canStand;
    els.btnActDouble.disabled = !legal.canDouble;
    els.btnActSplit.disabled = !legal.canSplit;
    els.btnActSurrender.disabled = !legal.canSurrender;
    return;
  }

  // 4. Round End
  if (view.phase === 'round_end') {
    els.dockRoundEnd.classList.remove('hidden');
    els.btnNextRoundNow.classList.toggle('hidden', !isHost);
    if (view.roundEndPaused) {
      els.iconPauseRound.className = 'fa-solid fa-play';
      els.labelPauseRound.textContent = 'Weiterlaufen lassen';
      els.roundendText.textContent = 'Pausiert für Chip-Übergaben.';
      els.nextRoundBar.style.width = '100%';
    } else {
      els.iconPauseRound.className = 'fa-solid fa-pause';
      els.labelPauseRound.textContent = 'Pause für Chip-Tausch';
      startRoundEndLoop(view.nextRoundRemainingMs || 5500);
    }
    return;
  }

  // 5. Waiting (Mid-round Free-Join observer, waiting on another player, or Bot Dealer drawing!)
  els.dockWaiting.classList.remove('hidden');
  const anyConfirmed = (view.players || []).some(p => p.betConfirmed);
  els.btnHostDealNow.classList.toggle('hidden', !(isHost && view.phase === 'betting' && anyConfirmed));
  els.btnHostSkip.classList.toggle(
    'hidden',
    !(isHost && (view.phase === 'player_turns' || view.phase === 'insurance'))
  );

  if (view.phase === 'dealer_turn') {
    els.waitingStatusText.textContent = 'Bot-Dealer spielt seine Hand (zieht bis 16, steht ab 17)…';
  } else if (view.phase === 'player_turns') {
    const actor = (view.players || []).find(p => p.seat === view.actingSeat);
    els.waitingStatusText.textContent = actor
      ? `${actor.name} ist am Zug (Platz ${actor.seat + 1})…`
      : 'Runde läuft…';
  } else if (view.phase === 'insurance') {
    els.waitingStatusText.textContent = 'Warte auf Versicherungs-Entscheidung der Mitspieler…';
  } else if (me && !me.participating) {
    els.waitingStatusText.textContent = 'Du sitzt am Tisch – in der nächsten Einsatzrunde bist du direkt dabei!';
  } else {
    els.waitingStatusText.textContent = 'Bereit am Tisch…';
  }
}

function startBettingTimerLoop(remMs) {
  cancelAnimationFrame(betCountdownRaf);
  betCountdownStartPerf = performance.now();
  betCountdownMs = remMs;
  const tick = (now) => {
    const left = Math.max(0, betCountdownMs - (now - betCountdownStartPerf));
    els.betTimerPill.textContent = `Austeilen in ${Math.ceil(left / 1000)}s`;
    if (left > 0 && currentView?.phase === 'betting') {
      betCountdownRaf = requestAnimationFrame(tick);
    }
  };
  betCountdownRaf = requestAnimationFrame(tick);
}

function startRoundEndLoop(remMs) {
  cancelAnimationFrame(roundCountdownRaf);
  roundCountdownStartPerf = performance.now();
  roundCountdownMs = Math.max(500, remMs);
  const total = Math.max(6000, roundCountdownMs);

  const tick = (now) => {
    const left = Math.max(0, roundCountdownMs - (now - roundCountdownStartPerf));
    els.roundendText.textContent = `Nächste Einsatzrunde in ${Math.ceil(left / 1000)} Sek.…`;
    els.nextRoundBar.style.width = `${Math.min(100, (left / total) * 100)}%`;
    if (left > 0 && currentView?.phase === 'round_end' && !currentView?.roundEndPaused) {
      roundCountdownRaf = requestAnimationFrame(tick);
    }
  };
  roundCountdownRaf = requestAnimationFrame(tick);
}

function renderLog(view) {
  const logs = (view.logs || []).slice().reverse();
  els.logList.innerHTML = logs
    .map(item => {
      const li = document.createElement('li');
      li.className = `bj-log-item ${item.kind || ''}`.trim();
      li.textContent = item.text;
      return li.outerHTML;
    })
    .join('');
}

function renderFinale(view) {
  if (view.phase !== 'session_over' || !view.sessionSummary) {
    els.modalFinale.classList.add('hidden');
    return;
  }

  const sum = view.sessionSummary;
  els.modalFinale.classList.remove('hidden');
  els.finaleTitle.textContent = `Endabrechnung · ${sum.leaderName} führt den Tisch an`;
  els.finaleSubtitle.textContent = `${sum.roundsPlayed} gespielte Blackjack-Runden gegen den Bot-Dealer.`;

  els.finaleTbody.replaceChildren();
  for (const row of sum.standings) {
    const tr = document.createElement('tr');
    tr.innerHTML = `
      <td><strong>#${row.rank}</strong></td>
      <td></td>
      <td class="num"><strong>${fmtChips(row.chips)}</strong></td>
      <td class="num ${row.netDiff >= 0 ? 'bj-diff-pos' : 'bj-diff-neg'}">${row.netDiff >= 0 ? '+' : ''}${row.netDiff.toLocaleString('de-DE')}</td>
      <td class="num">${row.roundsWon}</td>
      <td class="num">${row.blackjacks}</td>
    `;
    const b = document.createElement('strong');
    b.textContent = row.name + (row.id === myId ? ' (Du)' : '');
    tr.children[1].appendChild(b);
    els.finaleTbody.appendChild(tr);
  }

  els.btnFinaleRematch.classList.toggle('hidden', !isHost);

  if (!partyResultPosted && window.parent && window.parent !== window) {
    partyResultPosted = true;
    try {
      window.parent.postMessage({
        type: 'gt-party-result',
        winnerName: sum.leaderName,
        rankings: sum.standings.map(s => ({ name: s.name, score: s.chips }))
      }, '*');
    } catch {}
  }
}

// ============================================================================
// Spatial Flights (Shoe Card Deals, Chip Tray Bets, Payouts & Transfers)
// ============================================================================
function centerOf(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function flyToken(cls, fromPt, toPt, opts = {}) {
  if (!fromPt || !toPt || prefersReducedMotion() || !els.fxLayer) return;
  const count = opts.count || 1;
  const duration = opts.duration || 430;
  const delay = opts.delay || 0;
  const stagger = opts.stagger || 60;

  for (let i = 0; i < count; i++) {
    const el = document.createElement('div');
    el.className = cls;
    el.style.left = `${fromPt.x}px`;
    el.style.top = `${fromPt.y}px`;
    els.fxLayer.appendChild(el);

    const dx = toPt.x - fromPt.x;
    const dy = toPt.y - fromPt.y;
    const arc = opts.arc ? -Math.min(44, Math.hypot(dx, dy) * 0.14) : 0;

    const anim = el.animate(
      [
        { transform: 'translate(0, 0) scale(0.86)', opacity: 0.95 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 + arc}px) scale(1.06)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.92)`, opacity: 0.2 }
      ],
      {
        duration,
        delay: delay + i * stagger,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards'
      }
    );
    anim.onfinish = () => el.remove();
  }
}

function boxCirclePoint(seat) {
  return centerOf(els.boxesArc.querySelector(`.bj-box[data-seat="${seat}"] .bj-bet-circle`));
}

function boxPlaquePoint(seat) {
  return centerOf(els.boxesArc.querySelector(`.bj-box[data-seat="${seat}"] .bj-seat-plaque`));
}

function triggerSpatialAnimations(view, old) {
  const shoePt = centerOf(els.cardShoe) || centerOf(els.dealerCards);
  const dealerPt = centerOf(els.dealerCards);

  // 1. Initial Round Deal out of 6-Deck Brass Shoe
  if (old && old.phase === 'betting' && view.phase !== 'betting') {
    const active = (view.players || []).filter(p => p.participating);
    active.forEach((p, idx) => {
      flyToken('bj-fly-card', shoePt, boxCirclePoint(p.seat), {
        count: 2,
        duration: 390,
        delay: idx * 75,
        stagger: 95
      });
      audio.playCardSlide(idx * 0.08);
    });
    if (dealerPt) {
      flyToken('bj-fly-card', shoePt, dealerPt, { count: 2, duration: 390, delay: active.length * 75 });
    }
  }

  // 2. Hit / Double / Split or Bot-Dealer Card Draw
  if (old && old.roundNumber === view.roundNumber && old.phase !== 'betting') {
    const prevDCards = old.dealer?.cards?.length || 0;
    const curDCards = view.dealer?.cards?.length || 0;
    if (!old.dealer?.holeRevealed && view.dealer?.holeRevealed) {
      audio.playCardFlip();
    }
    if (curDCards > prevDCards && prevDCards >= 2) {
      flyToken('bj-fly-card', shoePt, dealerPt, { count: 1, duration: 360 });
      audio.playCardSlide();
    }

    (view.players || []).forEach(p => {
      const prevP = (old.players || []).find(x => x.id === p.id);
      if (!prevP) return;
      const prevTotalCards = (prevP.hands || []).reduce((s, h) => s + h.cards.length, 0);
      const curTotalCards = (p.hands || []).reduce((s, h) => s + h.cards.length, 0);
      if (curTotalCards > prevTotalCards && prevTotalCards >= 2) {
        flyToken('bj-fly-card', shoePt, boxCirclePoint(p.seat), { count: curTotalCards - prevTotalCards, duration: 350 });
        audio.playCardSlide();
      }
    });
  }

  // 3. Round Settlement -> Payout Chip Flights from Dealer Bank to Winning Players!
  if (view.phase === 'round_end' && old && old.phase !== 'round_end') {
    let anyHeroOrTableWin = false;
    (view.players || []).forEach(p => {
      const won = (p.hands || []).some(h => h.outcome === 'win' || h.outcome === 'blackjack');
      if (won) {
        anyHeroOrTableWin = true;
        flyToken('bj-fly-chip', dealerPt, boxPlaquePoint(p.seat), {
          count: 4,
          duration: 540,
          stagger: 60,
          arc: true
        });
      }
    });
    if (anyHeroOrTableWin) audio.playWin();
  }

  // 4. Player-to-Player Chip Transfer Flight
  if (view.recentTransfer && view.recentTransfer.seq !== old?.recentTransfer?.seq) {
    const tr = view.recentTransfer;
    flyToken('bj-fly-chip', boxPlaquePoint(tr.fromSeat), boxPlaquePoint(tr.toSeat), {
      count: 4,
      duration: 560,
      stagger: 60,
      arc: true
    });
    audio.playChipClink(4);
    showToast(`${tr.fromName} übergibt ${fmtChips(tr.amount)} Chips an ${tr.toName}`);
  }
}

// ============================================================================
// Transfer Modal
// ============================================================================
function openTransferModal(preselectId = '') {
  if (!currentView) return;
  const others = (currentView.players || []).filter(p => p.id !== myId);
  if (others.length === 0) {
    showToast('Noch keine weiteren Mitspieler am Tisch.');
    return;
  }
  const maxAvail = currentView.maxTransferable || 0;
  if (maxAvail <= 0) {
    showToast('Keine frei übertragbaren Chips verfügbar.');
    return;
  }

  if (preselectId && others.some(o => o.id === preselectId)) {
    selectedTransferTargetId = preselectId;
  } else if (!others.some(o => o.id === selectedTransferTargetId)) {
    const busted = others.find(o => o.chips < MIN_BET);
    selectedTransferTargetId = busted ? busted.id : others[0].id;
  }

  renderTransferTargets(others);
  els.transferMaxLabel.textContent = fmtChips(maxAvail);
  els.transferSlider.max = String(maxAvail);
  els.transferInput.max = String(maxAvail);

  const def = Math.min(maxAvail, Math.max(10, Math.min(200, Math.floor(maxAvail / 4) || 50)));
  els.transferSlider.value = String(def);
  els.transferInput.value = String(def);
  els.transferError.classList.add('hidden');
  els.modalTransfer.classList.remove('hidden');
}

function renderTransferTargets(others) {
  els.transferTargets.replaceChildren();
  for (const p of others) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'bj-target-btn' + (p.id === selectedTransferTargetId ? ' selected' : '');
    const nm = document.createElement('strong');
    nm.textContent = p.name;
    const sm = document.createElement('small');
    sm.textContent = `${fmtChips(p.chips)} Chips (Platz ${p.seat + 1})`;
    btn.append(nm, sm);
    btn.addEventListener('click', () => {
      selectedTransferTargetId = p.id;
      renderTransferTargets(others);
    });
    els.transferTargets.appendChild(btn);
  }
}

// ============================================================================
// Event Bindings
// ============================================================================
function bindEvents() {
  els.visPublic.addEventListener('click', () => {
    createPublicSelected = true;
    els.visPublic.classList.add('active');
    els.visPrivate.classList.remove('active');
  });
  els.visPrivate.addEventListener('click', () => {
    createPublicSelected = false;
    els.visPrivate.classList.add('active');
    els.visPublic.classList.remove('active');
  });

  els.btnCreateRoom.addEventListener('click', () => startHostRoom());
  els.btnJoinRoom.addEventListener('click', () => startGuestRoom(els.inputCode.value));
  els.inputCode.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startGuestRoom(els.inputCode.value);
  });

  // Topbar actions
  els.btnTopCode.addEventListener('click', () => {
    if (roomCode) window.GTMenu?.copyText(roomCode, els.btnTopCode, 'Kopiert!');
  });
  window.GTMenu?.bindCopyLink(els.btnTopLink, () => roomCode);

  els.btnTogglePublic.addEventListener('click', () => {
    if (!isHost || !hostEngine) return;
    const next = hostEngine.setPublicVisibility(!hostEngine.isPublic);
    hostBroadcastViews();
    showToast(next ? 'Tisch ist nun öffentlich in „Offene Tische“ sichtbar.' : 'Tisch auf privat gestellt (nur per Code).');
  });

  els.btnDeckColors.addEventListener('click', () => {
    applyFourColorDeck(!document.body.classList.contains('four-color-deck'));
  });

  els.btnMute.addEventListener('click', () => {
    audio.toggleMute();
    syncMuteIcon();
  });

  const leaveTable = () => {
    if (net) {
      if (isHost) net.broadcast('closed', {});
      else net.sendToHost('leave', {});
    }
    setTimeout(() => cleanupSession(), 120);
  };
  els.btnTopLeave.addEventListener('click', leaveTable);

  window.addEventListener('pagehide', () => {
    if (!net) return;
    if (isHost) {
      net.clearTableListing();
      net.broadcast('closed', {});
    } else {
      net.sendToHost('leave', {});
    }
  });

  // Betting Chip Tray Clicks
  els.chipTray.querySelectorAll('.bj-tray-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const me = (currentView?.players || []).find(p => p.id === myId);
      if (!me || me.betConfirmed || currentView?.phase !== 'betting') return;
      const addVal = Number(btn.dataset.chip) || 10;
      const nextBet = Math.min(me.chips + me.stagedBet, me.stagedBet + addVal);
      flyToken('bj-fly-chip', centerOf(btn), boxCirclePoint(me.seat), { count: 1, duration: 310, arc: true });
      audio.playChipClink(1);
      sendCommand('stage_bet', { amount: nextBet, confirm: false });
    });
  });

  els.btnBetClear.addEventListener('click', () => sendCommand('stage_bet', { amount: 0, confirm: false }));
  els.btnBetRebet.addEventListener('click', () => {
    const me = (currentView?.players || []).find(p => p.id === myId);
    if (!me) return;
    const target = Math.min(me.chips + me.stagedBet, Math.max(MIN_BET, me.lastBet || 50));
    audio.playChipClink(2);
    sendCommand('stage_bet', { amount: target, confirm: false });
  });
  els.btnBetDouble.addEventListener('click', () => {
    const me = (currentView?.players || []).find(p => p.id === myId);
    if (!me || me.stagedBet <= 0) return;
    const target = Math.min(me.chips + me.stagedBet, me.stagedBet * 2);
    audio.playChipClink(2);
    sendCommand('stage_bet', { amount: target, confirm: false });
  });
  els.btnBetConfirm.addEventListener('click', () => {
    const me = (currentView?.players || []).find(p => p.id === myId);
    if (!me || me.stagedBet < MIN_BET) return;
    sendCommand('stage_bet', { amount: me.stagedBet, confirm: true });
  });
  els.btnRefillSolo.addEventListener('click', () => sendCommand('refill', {}));

  // Insurance
  els.btnInsAccept.addEventListener('click', () => sendCommand('insurance', { take: true }));
  els.btnInsDecline.addEventListener('click', () => sendCommand('insurance', { take: false }));

  // Player Turn Actions
  els.btnActHit.addEventListener('click', () => sendCommand('act', { action: 'hit' }));
  els.btnActStand.addEventListener('click', () => sendCommand('act', { action: 'stand' }));
  els.btnActDouble.addEventListener('click', () => {
    audio.playChipClink(2);
    sendCommand('act', { action: 'double' });
  });
  els.btnActSplit.addEventListener('click', () => {
    audio.playChipClink(2);
    sendCommand('act', { action: 'split' });
  });
  els.btnActSurrender.addEventListener('click', () => sendCommand('act', { action: 'surrender' }));

  // Host utilities
  els.btnHostDealNow.addEventListener('click', () => {
    if (isHost && hostEngine && hostEngine.dealRound(Date.now()).ok) {
      hostBroadcastViews();
    }
  });
  els.btnHostSkip.addEventListener('click', () => {
    if (isHost && hostEngine && hostEngine.hostSkipInactiveTurn(Date.now()).ok) {
      hostBroadcastViews();
    }
  });
  els.btnPauseRound.addEventListener('click', () => {
    sendCommand('pause_round', { paused: !currentView?.roundEndPaused });
  });
  els.btnNextRoundNow.addEventListener('click', () => {
    if (isHost && hostEngine && hostEngine.startNextBettingRound().ok) {
      hostBroadcastViews();
    }
  });
  els.btnEndSession.addEventListener('click', () => {
    if (isHost && hostEngine && hostEngine.endSession(Date.now()).ok) {
      hostBroadcastViews();
    }
  });

  // Drawers
  els.btnOpenRules.addEventListener('click', () => {
    els.drawerLog.classList.add('hidden');
    els.btnToggleLog.classList.remove('active');
    const hid = els.drawerRules.classList.toggle('hidden');
    els.btnOpenRules.classList.toggle('active', !hid);
  });
  els.btnCloseRules.addEventListener('click', () => {
    els.drawerRules.classList.add('hidden');
    els.btnOpenRules.classList.remove('active');
  });

  els.btnToggleLog.addEventListener('click', () => {
    els.drawerRules.classList.add('hidden');
    els.btnOpenRules.classList.remove('active');
    const hid = els.drawerLog.classList.toggle('hidden');
    els.btnToggleLog.classList.toggle('active', !hid);
  });
  els.btnCloseLog.addEventListener('click', () => {
    els.drawerLog.classList.add('hidden');
    els.btnToggleLog.classList.remove('active');
  });

  // Transfer Modal
  els.btnOpenTransfer.addEventListener('click', () => openTransferModal(''));
  els.btnCloseTransfer.addEventListener('click', () => els.modalTransfer.classList.add('hidden'));
  els.btnCancelTransfer.addEventListener('click', () => els.modalTransfer.classList.add('hidden'));
  els.transferSlider.addEventListener('input', () => { els.transferInput.value = els.transferSlider.value; });
  els.transferInput.addEventListener('change', () => {
    const maxAvail = currentView?.maxTransferable || 1;
    const v = Math.max(1, Math.min(maxAvail, Math.floor(Number(els.transferInput.value) || 1)));
    els.transferInput.value = String(v);
    els.transferSlider.value = String(v);
  });

  document.querySelectorAll('.bj-chip-add').forEach(btn => {
    btn.addEventListener('click', () => {
      const maxAvail = currentView?.maxTransferable || 1;
      if (btn.dataset.set === 'reset') {
        const v = Math.min(25, maxAvail);
        els.transferInput.value = String(v);
        els.transferSlider.value = String(v);
        return;
      }
      const next = Math.max(1, Math.min(maxAvail, (Number(els.transferInput.value) || 0) + (Number(btn.dataset.add) || 0)));
      els.transferInput.value = String(next);
      els.transferSlider.value = String(next);
    });
  });

  els.btnConfirmTransfer.addEventListener('click', () => {
    const amt = Math.floor(Number(els.transferInput.value) || 0);
    if (selectedTransferTargetId && amt > 0) {
      sendCommand('transfer', { toId: selectedTransferTargetId, amount: amt });
    }
  });

  // Finale
  els.btnFinaleLeave.addEventListener('click', leaveTable);
  els.btnFinaleRematch.addEventListener('click', () => {
    if (isHost && hostEngine && hostEngine.resetSession().ok) {
      hostBroadcastViews();
    }
  });

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.modalTransfer.classList.add('hidden');
      els.drawerLog.classList.add('hidden');
      els.drawerRules.classList.add('hidden');
      els.btnToggleLog.classList.remove('active');
      els.btnOpenRules.classList.remove('active');
    }
  });

  // URL ?code=ABCDE (& optional ?join=1 for instant 1-click Free Join from Main Hub!)
  const qs = new URLSearchParams(window.location.search);
  if (qs.get('party') !== '1') {
    const urlCode = window.GTMenu?.readUrlCode ? window.GTMenu.readUrlCode() : '';
    if (urlCode) {
      els.inputCode.value = urlCode;
      if (qs.get('join') === '1') {
        startGuestRoom(urlCode);
        return;
      }
    }
  }

  startDirectoryWatcher();
}

loadPreferences();
bindEvents();
