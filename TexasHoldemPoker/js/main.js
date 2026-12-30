// TexasHoldemPoker – Private Emerald Lounge Client, Bespoke Vector Cards & Spatial Animations
import {
  PokerHostEngine,
  STARTING_CHIPS,
  MAX_PLAYERS
} from './engine.js';
import {
  HAND_CATEGORIES,
  RANK_DISPLAY,
  evaluateHand,
  parseCard
} from './evaluator.js';
import {
  PokerNet,
  generateRoomCode
} from './net.js';
import { audio } from './audio.js';

const SEAT_COLORS = ['#cde291', '#7fd8be', '#e6b877', '#89c4e1', '#e29587', '#c6a9e4'];
const NAME_STORAGE_KEY = 'gt-name';
const FOUR_COLOR_KEY = 'gt_poker_4color_v1';

// Balanced seat coordinates anchored to #poker-table (relIdx 0 is always Hero at bottom-center)
const SEAT_LAYOUTS = {
  1: [
    { sx: '50%', sy: '99%', bx: '0px', by: '-82px' }
  ],
  2: [
    { sx: '50%', sy: '99%', bx: '0px', by: '-82px' },
    { sx: '50%', sy: '1%',  bx: '0px', by: '76px' }
  ],
  3: [
    { sx: '50%', sy: '99%', bx: '0px',   by: '-82px' },
    { sx: '14%', sy: '14%', bx: '72px',  by: '62px' },
    { sx: '86%', sy: '14%', bx: '-72px', by: '62px' }
  ],
  4: [
    { sx: '50%', sy: '99%', bx: '0px',   by: '-82px' },
    { sx: '3%',  sy: '50%', bx: '96px',  by: '0px' },
    { sx: '50%', sy: '1%',  bx: '0px',   by: '76px' },
    { sx: '97%', sy: '50%', bx: '-96px', by: '0px' }
  ],
  5: [
    { sx: '50%', sy: '99%', bx: '0px',   by: '-82px' },
    { sx: '6%',  sy: '73%', bx: '92px',  by: '-30px' },
    { sx: '20%', sy: '3%',  bx: '54px',  by: '74px' },
    { sx: '80%', sy: '3%',  bx: '-54px', by: '74px' },
    { sx: '94%', sy: '73%', bx: '-92px', by: '-30px' }
  ],
  6: [
    { sx: '50%', sy: '99%', bx: '0px',   by: '-82px' },
    { sx: '7%',  sy: '76%', bx: '88px',  by: '-32px' },
    { sx: '7%',  sy: '24%', bx: '88px',  by: '36px' },
    { sx: '50%', sy: '1%',  bx: '0px',   by: '76px' },
    { sx: '93%', sy: '24%', bx: '-88px', by: '36px' },
    { sx: '93%', sy: '76%', bx: '-88px', by: '-32px' }
  ]
};

// Crisp geometric vector SVG suit paths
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

function initialsOf(name) {
  const clean = String(name || '').trim();
  if (!clean) return 'P';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return clean.slice(0, 2).toUpperCase();
}

function buildChipTowerHtml(amount) {
  const amt = Math.max(0, Math.floor(Number(amount) || 0));
  if (amt <= 0) return '';
  const colors = [];
  let rem = amt;
  const denoms = [
    [500, 'c-black'],
    [200, 'c-gold'],
    [100, 'c-red'],
    [25,  'c-green'],
    [1,   'c-white']
  ];
  for (const [val, cls] of denoms) {
    while (rem >= val && colors.length < 5) {
      colors.push(cls);
      rem -= val;
    }
  }
  if (colors.length === 0) colors.push('c-white');
  return colors
    .map((cls, idx) => `<span class="pk-chip-disc ${cls}" style="bottom:${idx * 3}px"></span>`)
    .join('');
}

function renderCardFaceHtml(parsed) {
  const rText = RANK_DISPLAY[parsed.rank];
  const pipSm = suitSvg(parsed.suit, 'pk-card-pip-sm');
  let centerHtml = suitSvg(parsed.suit, 'pk-card-pip-lg');
  if (parsed.rank >= 11 && parsed.rank <= 13) {
    centerHtml = `
      <div class="pk-card-court-frame">
        <span class="pk-card-court-letter">${rText}</span>
        ${suitSvg(parsed.suit, 'pk-card-pip-sm')}
      </div>`;
  }
  return `
    <div class="pk-card-face suit-${parsed.suit}">
      <div class="pk-card-corner top">
        <span class="pk-card-rank">${rText}</span>
        ${pipSm}
      </div>
      <div class="pk-card-center">${centerHtml}</div>
      <div class="pk-card-corner btm">
        <span class="pk-card-rank">${rText}</span>
        ${pipSm}
      </div>
    </div>
    <div class="pk-card-back">
      <div class="pk-card-back-inner">
        <div class="pk-card-back-medallion"><i class="fa-solid fa-seedling"></i></div>
      </div>
    </div>`;
}

function renderCardBackOnlyHtml() {
  return `
    <div class="pk-card-face suit-s"></div>
    <div class="pk-card-back">
      <div class="pk-card-back-inner">
        <div class="pk-card-back-medallion"><i class="fa-solid fa-seedling"></i></div>
      </div>
    </div>`;
}

// ============================================================================
// Application State
// ============================================================================
let net = null;
let hostEngine = null;
let isHost = false;
let roomCode = '';
let myId = '';
let currentView = null;
let prevView = null;
let hostTickTimer = null;
let countdownRaf = null;
let lastCountdownServerTs = 0;
let lastCountdownMs = 0;

let selectedTransferTargetId = '';
let lastTurnAlertKey = '';
let toastTimer = null;
let partyResultPostedForMatch = '';

const $ = (id) => document.getElementById(id);

const els = {
  viewLobby: $('view-lobby'),
  viewGame: $('view-game'),
  connectStep: $('connect-step'),
  roomStep: $('room-step'),
  inputName: $('input-name'),
  inputCode: $('input-code'),
  btnCreateRoom: $('btn-create-room'),
  btnJoinRoom: $('btn-join-room'),
  lobbyError: $('lobby-error'),
  roomCodeDisplay: $('room-code-display'),
  btnCopyCode: $('btn-copy-code'),
  btnCopyLink: $('btn-copy-link'),
  netStatus: $('net-status'),
  rosterCount: $('roster-count'),
  lobbyRoster: $('lobby-roster'),
  lobbyWaitHint: $('lobby-wait-hint'),
  btnLeaveLobby: $('btn-leave-lobby'),
  btnStartMatch: $('btn-start-match'),
  btnStartLabel: $('btn-start-label'),

  // Topbar
  btnTopCode: $('btn-top-code'),
  topCodeLabel: $('top-code-label'),
  btnDeckColors: $('btn-deck-colors'),
  deckColorsLabel: $('deck-colors-label'),
  btnMute: $('btn-mute'),
  iconMute: $('icon-mute'),
  btnTopLeave: $('btn-top-leave'),

  // Salon HUD
  hudHandNum: $('hud-hand-num'),
  hudBlindPill: $('hud-blind-pill'),
  hudBlindLvl: $('hud-blind-lvl'),
  hudBlindVals: $('hud-blind-vals'),
  hudNextBlind: $('hud-next-blind'),
  hudLastHandFlag: $('hud-last-hand-flag'),
  btnOpenTransfer: $('btn-open-transfer'),
  btnOpenRankings: $('btn-open-rankings'),
  btnToggleLog: $('btn-toggle-log'),
  btnOpenAbort: $('btn-open-abort'),

  // Table & Felt
  fxLayer: $('fx-layer'),
  pokerTable: $('poker-table'),
  dealerShoe: $('dealer-shoe'),
  potCluster: $('pot-cluster'),
  potChipsVisual: $('pot-chips-visual'),
  potTotalVal: $('pot-total-val'),
  sidePotsRow: $('side-pots-row'),
  communityRow: $('community-row'),
  showdownBanner: $('showdown-banner'),
  showdownHeadline: $('showdown-headline'),
  showdownSubline: $('showdown-subline'),
  seatsLayer: $('seats-layer'),
  salonToast: $('salon-toast'),

  // Action Dock
  dockHandEnd: $('dock-hand-end'),
  handendStatusText: $('handend-status-text'),
  revealBtns: $('reveal-btns'),
  btnRevealCard0: $('btn-reveal-card0'),
  btnRevealCard1: $('btn-reveal-card1'),
  btnRevealBoth: $('btn-reveal-both'),
  btnPauseHand: $('btn-pause-hand'),
  iconPauseHand: $('icon-pause-hand'),
  labelPauseHand: $('label-pause-hand'),
  btnNextHandNow: $('btn-next-hand-now'),
  nextHandBar: $('next-hand-bar'),

  dockWaiting: $('dock-waiting'),
  waitingText: $('waiting-text'),
  heroHandPillIdle: $('hero-hand-pill-idle'),
  btnHostSkip: $('btn-host-skip'),

  dockControls: $('dock-controls'),
  heroHandPillActive: $('hero-hand-pill-active'),
  raiseComposer: $('raise-composer'),
  btnRaiseMinus: $('btn-raise-minus'),
  btnRaisePlus: $('btn-raise-plus'),
  raiseSlider: $('raise-slider'),
  raiseInput: $('raise-input'),
  btnActFold: $('btn-act-fold'),
  btnActCheckCall: $('btn-act-checkcall'),
  labelActCheckCall: $('label-act-checkcall'),
  btnActRaise: $('btn-act-raise'),
  labelActRaise: $('label-act-raise'),

  // Drawers
  drawerLog: $('drawer-log'),
  btnCloseLog: $('btn-close-log'),
  logList: $('log-list'),
  drawerRankings: $('drawer-rankings'),
  btnCloseRankings: $('btn-close-rankings'),
  rankingsList: $('rankings-list'),

  // Modals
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

  modalAbort: $('modal-abort'),
  btnCloseAbort: $('btn-close-abort'),
  btnAbortAfterHand: $('btn-abort-after-hand'),
  btnAbortNow: $('btn-abort-now'),

  modalFinale: $('modal-finale'),
  finaleTitle: $('finale-title'),
  finaleSubtitle: $('finale-subtitle'),
  finaleTbody: $('finale-tbody'),
  btnFinaleLobby: $('btn-finale-lobby'),
  btnFinaleRematch: $('btn-finale-rematch')
};

// ============================================================================
// Setup & Preferences
// ============================================================================
function loadPreferences() {
  try {
    const savedName = sessionStorage.getItem(NAME_STORAGE_KEY) || localStorage.getItem(NAME_STORAGE_KEY) || '';
    if (savedName && els.inputName) els.inputName.value = savedName;
  } catch {}

  let fourColor = false;
  try {
    fourColor = localStorage.getItem(FOUR_COLOR_KEY) === '1';
  } catch {}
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
  return val || 'Spieler';
}

function applyFourColorDeck(enabled) {
  document.body.classList.toggle('four-color-deck', !!enabled);
  if (els.deckColorsLabel) {
    els.deckColorsLabel.textContent = enabled ? '4 Farben' : '2 Farben';
  }
  try {
    localStorage.setItem(FOUR_COLOR_KEY, enabled ? '1' : '0');
  } catch {}
}

function syncMuteIcon() {
  if (!els.iconMute) return;
  els.iconMute.className = audio.muted ? 'fa-solid fa-volume-xmark' : 'fa-solid fa-volume-high';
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

function showToast(text, durationMs = 3400) {
  if (!els.salonToast || !text) return;
  els.salonToast.textContent = text;
  els.salonToast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.salonToast.classList.add('hidden');
  }, durationMs);
}

// ============================================================================
// Session Lifecycle (Host & Guest)
// ============================================================================
function cleanupSession() {
  clearInterval(hostTickTimer);
  hostTickTimer = null;
  cancelAnimationFrame(countdownRaf);
  countdownRaf = null;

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

  els.viewGame.classList.add('hidden');
  els.viewLobby.classList.remove('hidden');
  els.connectStep.classList.remove('hidden');
  els.roomStep.classList.add('hidden');
  els.btnTopCode.classList.add('hidden');
  els.btnDeckColors.classList.add('hidden');
  els.btnTopLeave.classList.add('hidden');
  els.modalFinale.classList.add('hidden');
  els.modalAbort.classList.add('hidden');
  els.modalTransfer.classList.add('hidden');
  els.seatsLayer.replaceChildren();
}

function startHostRoom() {
  cleanupSession();
  showLobbyError('');
  isHost = true;
  roomCode = generateRoomCode();
  const name = getPlayerName();

  net = new PokerNet({
    code: roomCode,
    isHost: true,
    name,
    onStatus: (txt) => { if (els.netStatus) els.netStatus.textContent = txt; },
    onError: (err) => showLobbyError(err),
    onMessage: (type, payload, senderId) => handleHostIncoming(type, payload, senderId),
    onPeerOffline: (peerId) => {
      if (hostEngine && hostEngine.markOffline(peerId)) {
        hostBroadcastViews();
      }
    }
  });

  myId = net.myId;
  hostEngine = new PokerHostEngine({ id: myId, name });

  enterLobbyRoomStep();
  if (window.GTMenu?.announceRoom) {
    window.GTMenu.announceRoom(roomCode, 'TexasHoldemPoker');
  }

  hostTickTimer = setInterval(() => {
    if (!hostEngine) return;
    if (hostEngine.tick(Date.now())) {
      hostBroadcastViews();
    }
  }, 350);

  hostBroadcastViews();
}

function startGuestRoom(rawCode) {
  const clean = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (clean.length !== 5) {
    showLobbyError('Bitte einen gültigen 5-stelligen Raumcode eingeben.');
    return;
  }

  cleanupSession();
  showLobbyError('');
  isHost = false;
  roomCode = clean;
  const name = getPlayerName();

  net = new PokerNet({
    code: roomCode,
    isHost: false,
    name,
    onStatus: (txt) => { if (els.netStatus) els.netStatus.textContent = txt; },
    onError: (err) => {
      cleanupSession();
      showLobbyError(err);
    },
    onMessage: (type, payload) => handleGuestIncoming(type, payload)
  });

  myId = net.myId;
  enterLobbyRoomStep();
}

function enterLobbyRoomStep() {
  els.connectStep.classList.add('hidden');
  els.roomStep.classList.remove('hidden');
  els.roomCodeDisplay.textContent = roomCode;
  els.topCodeLabel.textContent = roomCode;
  els.btnTopCode.classList.remove('hidden');
  els.btnTopLeave.classList.remove('hidden');
}

// ============================================================================
// Host Authoritative Message Router
// ============================================================================
function hostBroadcastViews() {
  if (!isHost || !hostEngine || !net) return;
  const now = Date.now();

  for (const p of hostEngine.players) {
    if (p.id === myId || p.left) continue;
    net.sendToPeer(p.id, 'state', hostEngine.getViewForPlayer(p.id, now));
  }

  const myView = hostEngine.getViewForPlayer(myId, now);
  applyIncomingView(myView);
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

  if (type === 'act') {
    const res = hostEngine.applyPlayerAction(senderId, payload, now);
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

  if (type === 'reveal') {
    const res = hostEngine.revealHoleCards(senderId, payload?.mask);
    if (res.ok) hostBroadcastViews();
    return;
  }

  if (type === 'pause_hand') {
    const res = hostEngine.toggleHandPause(payload?.paused);
    if (res.ok) hostBroadcastViews();
    return;
  }
}

function handleGuestIncoming(type, payload) {
  if (type === 'reject') {
    const msg = payload?.reason || 'Beitritt abgelehnt.';
    cleanupSession();
    showLobbyError(msg);
    return;
  }
  if (type === 'closed') {
    cleanupSession();
    showLobbyError('Der Host hat den Pokertisch geschlossen.');
    return;
  }
  if (type === 'toast') {
    showToast(payload?.text || '');
    return;
  }
  if (type === 'transfer_err') {
    if (els.transferError) {
      els.transferError.textContent = payload?.reason || 'Transfer fehlgeschlagen.';
      els.transferError.classList.remove('hidden');
    }
    return;
  }
  if (type === 'state' && payload) {
    applyIncomingView(payload);
  }
}

function sendPlayerCommand(type, payload = {}) {
  if (!net) return;
  if (isHost && hostEngine) {
    const now = Date.now();
    if (type === 'act') {
      const r = hostEngine.applyPlayerAction(myId, payload, now);
      if (r.ok) hostBroadcastViews();
      else showToast(r.reason);
    } else if (type === 'transfer') {
      const r = hostEngine.transferChips(myId, payload.toId, payload.amount, now);
      if (r.ok) {
        els.modalTransfer.classList.add('hidden');
        hostBroadcastViews();
      } else if (els.transferError) {
        els.transferError.textContent = r.reason;
        els.transferError.classList.remove('hidden');
      }
    } else if (type === 'reveal') {
      if (hostEngine.revealHoleCards(myId, payload.mask).ok) hostBroadcastViews();
    } else if (type === 'pause_hand') {
      if (hostEngine.toggleHandPause(payload.paused).ok) hostBroadcastViews();
    }
  } else {
    net.sendToHost(type, payload);
    if (type === 'transfer') {
      els.modalTransfer.classList.add('hidden');
    }
  }
}

// ============================================================================
// View Diffing, Sound Triggers & Spatial Animations
// ============================================================================
function applyIncomingView(view) {
  const old = currentView;
  prevView = old;
  currentView = view;

  if (view.phase === 'lobby') {
    els.viewGame.classList.add('hidden');
    els.viewLobby.classList.remove('hidden');
    els.btnDeckColors.classList.add('hidden');
    els.modalFinale.classList.add('hidden');
    renderLobbyView(view);
    return;
  }

  // In Salon (playing | hand_end | match_over)
  els.viewLobby.classList.add('hidden');
  els.viewGame.classList.remove('hidden');
  els.btnDeckColors.classList.remove('hidden');

  renderSalonHud(view, old);
  renderSeats(view, old);
  renderBoardAndPot(view, old);
  renderActionDock(view, old);
  renderDrawers(view);
  renderFinaleModal(view);

  triggerAnimationsAndAudio(view, old);
}

function renderLobbyView(view) {
  const players = view.players || [];
  els.rosterCount.textContent = String(players.length);

  const frag = document.createDocumentFragment();
  for (let i = 0; i < MAX_PLAYERS; i++) {
    const p = players[i];
    const li = document.createElement('li');
    if (p) {
      li.className = 'pk-roster-item';
      const dot = document.createElement('span');
      dot.className = 'pk-seat-dot';
      dot.style.background = SEAT_COLORS[i % SEAT_COLORS.length];

      const nm = document.createElement('strong');
      nm.textContent = p.name + (p.id === myId ? ' (Du)' : '');

      const role = document.createElement('span');
      role.className = 'pk-roster-role';
      role.textContent = p.isHost ? 'Host · 1.500 Chips' : (p.online ? '1.500 Chips' : 'Getrennt');

      li.append(dot, nm, role);
    } else {
      li.className = 'pk-roster-item empty';
      const dot = document.createElement('span');
      dot.className = 'pk-seat-dot';
      dot.style.background = 'rgba(173, 214, 189, 0.25)';
      const txt = document.createElement('span');
      txt.textContent = `Sitzplatz ${i + 1} – frei`;
      li.append(dot, txt);
    }
    frag.appendChild(li);
  }
  els.lobbyRoster.replaceChildren(frag);

  const ready = players.length >= 2;
  els.lobbyWaitHint.textContent = ready
    ? `${players.length} Spieler am Tisch – bereit für den Turnierstart!`
    : 'Mindestens 2 Spieler werden für den Turnierstart benötigt.';

  if (isHost) {
    els.btnStartMatch.classList.remove('hidden');
    els.btnStartMatch.disabled = !ready;
    els.btnStartLabel.textContent = ready ? 'Turnier starten (1.500 Chips)' : 'Warte auf Mitspieler…';
  } else {
    els.btnStartMatch.classList.add('hidden');
    els.lobbyWaitHint.textContent = 'Verbunden – warte darauf, dass der Host das Turnier eröffnet.';
  }
}

function renderSalonHud(view, old) {
  els.hudHandNum.textContent = `#${Math.max(1, view.handNumber)}`;
  const bi = view.blindInfo;
  els.hudBlindLvl.textContent = String(bi.level);
  els.hudBlindVals.textContent = `${fmtChips(bi.smallBlind)} / ${fmtChips(bi.bigBlind)}`;

  if (bi.nextSmallBlind) {
    const hTxt = bi.handsUntilNext === 1 ? '1 Hand' : `${bi.handsUntilNext} Händen`;
    els.hudNextBlind.textContent = `Nächstes Level (${bi.nextSmallBlind}/${bi.nextBigBlind}) in ${hTxt}`;
  } else {
    els.hudNextBlind.textContent = 'Maximales Blind-Level erreicht';
  }

  if (old && old.blindInfo && bi.level > old.blindInfo.level) {
    els.hudBlindPill.classList.add('blind-flash');
    setTimeout(() => els.hudBlindPill.classList.remove('blind-flash'), 2400);
    showToast(`Blind-Level ${bi.level}: Blinds steigen auf ${bi.smallBlind} / ${bi.bigBlind}`);
    audio.playBlindUp();
  }

  els.hudLastHandFlag.classList.toggle('hidden', !view.endAfterHand);
  els.btnOpenAbort.classList.toggle('hidden', !isHost || view.phase === 'match_over');
  els.btnOpenTransfer.disabled = view.maxTransferable <= 0;
}

// ============================================================================
// Seats & Cards Rendering (In-Place DOM Updates for Smooth 3D Flips)
// ============================================================================
function getSeatLayout(totalSeats, seatIndex, mySeat) {
  const n = Math.max(1, Math.min(6, totalSeats));
  const anchor = mySeat >= 0 ? mySeat : 0;
  const rel = (seatIndex - anchor + n) % n;
  const table = SEAT_LAYOUTS[n] || SEAT_LAYOUTS[6];
  return table[rel] || table[0];
}

function syncCardInContainer(container, cardCode, winningSet, isShowdown, enterDelayMs = 0) {
  let cardEl = container.querySelector('.pk-card');
  if (!cardCode) {
    container.replaceChildren();
    return;
  }

  const isFaceDown = cardCode === '??';
  const prevCode = cardEl ? cardEl.dataset.code : null;

  if (!cardEl) {
    cardEl = document.createElement('div');
    cardEl.className = 'pk-card' + (isFaceDown ? ' flipped-down' : ' card-enter');
    if (enterDelayMs > 0 && !isFaceDown && !prefersReducedMotion()) {
      cardEl.style.animationDelay = `${enterDelayMs}ms`;
    }
    cardEl.dataset.code = cardCode;
    cardEl.innerHTML = isFaceDown ? renderCardBackOnlyHtml() : renderCardFaceHtml(parseCard(cardCode));
    container.replaceChildren(cardEl);
  } else if (prevCode !== cardCode) {
    cardEl.dataset.code = cardCode;
    if (isFaceDown) {
      cardEl.classList.remove('card-enter', 'winning-card', 'dimmed-card');
      cardEl.classList.add('flipped-down');
      cardEl.innerHTML = renderCardBackOnlyHtml();
    } else {
      const parsed = parseCard(cardCode);
      cardEl.innerHTML = renderCardFaceHtml(parsed);
      if (prevCode === '??') {
        // Real 3D flip from back to front!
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

  // Winning 5-card elevation at Showdown
  if (isShowdown && winningSet.size > 0 && !isFaceDown) {
    const isWin = winningSet.has(cardCode);
    cardEl.classList.toggle('winning-card', isWin);
    cardEl.classList.toggle('dimmed-card', !isWin);
  } else {
    cardEl.classList.remove('winning-card', 'dimmed-card');
  }
}

function renderSeats(view, old) {
  const players = view.players || [];
  const n = players.length;
  const isNewHand = !old || old.handNumber !== view.handNumber;
  const isShowdown = view.phase === 'hand_end' && view.lastShowdown?.type === 'showdown';
  const winningSet = new Set(view.lastShowdown?.winningCards || []);
  const winnerSeats = new Set((view.lastShowdown?.payouts || []).map(w => w.seat));

  // Remove stale seat nodes if roster changed
  const existingNodes = Array.from(els.seatsLayer.querySelectorAll('.pk-seat'));
  if (existingNodes.length !== n || isNewHand) {
    // Keep nodes if same count unless player IDs changed
    const sameIds = existingNodes.length === n && existingNodes.every((el, idx) => el.dataset.pid === players[idx].id);
    if (!sameIds) {
      els.seatsLayer.replaceChildren();
    }
  }

  players.forEach((p, idx) => {
    const pos = getSeatLayout(n, p.seat, view.mySeat);
    let seatEl = els.seatsLayer.querySelector(`.pk-seat[data-seat="${p.seat}"]`);

    if (!seatEl) {
      seatEl = document.createElement('div');
      seatEl.className = 'pk-seat';
      seatEl.dataset.seat = String(p.seat);
      seatEl.dataset.pid = p.id;
      seatEl.innerHTML = `
        <div class="pk-hole-cards">
          <div class="pk-hole-card-wrap" data-cidx="0"></div>
          <div class="pk-hole-card-wrap" data-cidx="1"></div>
        </div>
        <div class="pk-seat-plaque">
          <div class="pk-avatar">
            <span class="pk-avatar-txt"></span>
            <span class="pk-online-dot"></span>
          </div>
          <div class="pk-seat-meta">
            <div class="pk-seat-name-row">
              <span class="pk-seat-name"></span>
            </div>
            <div class="pk-seat-stack">
              <span class="pk-stack-val"></span>
              <span class="pk-pending-badge hidden"></span>
            </div>
          </div>
          <button class="pk-seat-gift-btn hidden" type="button" title="Diesem Spieler Chips geben">
            <i class="fa-solid fa-coins" aria-hidden="true"></i>
          </button>
        </div>
        <div class="pk-seat-badges"></div>
        <div class="pk-seat-bet hidden">
          <span class="pk-chip-tower"></span>
          <span class="pk-bet-val"></span>
        </div>
      `;
      const giftBtn = seatEl.querySelector('.pk-seat-gift-btn');
      giftBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        openTransferModal(p.id);
      });
      els.seatsLayer.appendChild(seatEl);
    }

    const isHero = p.seat === view.mySeat;
    seatEl.style.setProperty('--sx', pos.sx);
    seatEl.style.setProperty('--sy', pos.sy);
    seatEl.style.setProperty('--bx', pos.bx);
    seatEl.style.setProperty('--by', pos.by);
    seatEl.style.setProperty('--seat-accent', SEAT_COLORS[idx % SEAT_COLORS.length]);

    seatEl.classList.toggle('is-hero', isHero);
    seatEl.classList.toggle('is-acting', view.phase === 'playing' && view.actingSeat === p.seat);
    seatEl.classList.toggle('is-folded', p.folded);
    seatEl.classList.toggle('is-busted', !p.inHand && p.chips === 0);
    seatEl.classList.toggle('is-winner', view.phase === 'hand_end' && winnerSeats.has(p.seat));

    seatEl.querySelector('.pk-avatar-txt').textContent = initialsOf(p.name);
    const dotEl = seatEl.querySelector('.pk-online-dot');
    dotEl.classList.toggle('offline', !p.online);

    seatEl.querySelector('.pk-seat-name').textContent = p.name + (isHero ? ' (Du)' : '');
    seatEl.querySelector('.pk-stack-val').textContent = fmtChips(p.chips);

    const pendingEl = seatEl.querySelector('.pk-pending-badge');
    if (p.pendingChips > 0) {
      pendingEl.textContent = `+${fmtChips(p.pendingChips)}`;
      pendingEl.title = `${fmtChips(p.pendingChips)} Chips ab nächster Hand verfügbar`;
      pendingEl.classList.remove('hidden');
    } else {
      pendingEl.classList.add('hidden');
    }

    // Gift button on opponents
    const giftBtn = seatEl.querySelector('.pk-seat-gift-btn');
    const canGiftToThis = !isHero && !p.left && view.maxTransferable > 0 && (view.phase === 'playing' || view.phase === 'hand_end');
    giftBtn.classList.toggle('hidden', !canGiftToThis);
    giftBtn.title = `Chips an ${p.name} übergeben`;

    // Hole cards
    const wraps = seatEl.querySelectorAll('.pk-hole-card-wrap');
    if (isNewHand) {
      wraps[0].replaceChildren();
      wraps[1].replaceChildren();
    }
    const c0 = p.cards?.[0] || null;
    const c1 = p.cards?.[1] || null;
    seatEl.querySelector('.pk-hole-cards').classList.toggle('hidden', !c0 && !c1);
    syncCardInContainer(wraps[0], c0, winningSet, isShowdown, 40);
    syncCardInContainer(wraps[1], c1, winningSet, isShowdown, 110);

    // Position Pucks (D / SB / BB) + Last Action
    const badgesEl = seatEl.querySelector('.pk-seat-badges');
    const pills = [];
    if (view.dealerSeat === p.seat) pills.push('<span class="pk-puck dealer" title="Dealer Button">D</span>');
    if (view.sbSeat === p.seat) pills.push('<span class="pk-puck sb" title="Small Blind">SB</span>');
    if (view.bbSeat === p.seat) pills.push('<span class="pk-puck bb" title="Big Blind">BB</span>');
    if (p.lastAction) {
      const cls = p.allIn ? 'allin' : (p.lastAction.startsWith('Gewinnt') ? 'win' : '');
      const safeSpan = document.createElement('span');
      safeSpan.className = `pk-action-tag ${cls}`.trim();
      safeSpan.textContent = p.lastAction;
      pills.push(safeSpan.outerHTML);
    }
    badgesEl.innerHTML = pills.join('');

    // Street Bet Chip Pile
    const betEl = seatEl.querySelector('.pk-seat-bet');
    if (p.streetBet > 0 && view.phase === 'playing') {
      betEl.classList.remove('hidden');
      betEl.querySelector('.pk-chip-tower').innerHTML = buildChipTowerHtml(p.streetBet);
      betEl.querySelector('.pk-bet-val').textContent = fmtChips(p.streetBet);
    } else {
      betEl.classList.add('hidden');
    }
  });
}

function renderBoardAndPot(view, old) {
  const isNewHand = !old || old.handNumber !== view.handNumber;
  const totalPot = view.totalPot || 0;
  els.potTotalVal.textContent = fmtChips(totalPot);
  els.potChipsVisual.innerHTML = buildChipTowerHtml(totalPot);

  // Side Pots display (when > 1 pot exists)
  const pots = view.pots || [];
  if (pots.length > 1) {
    els.sidePotsRow.innerHTML = pots
      .map(pt => `<span class="pk-side-pot-pill">${pt.label}: ${fmtChips(pt.amount)}</span>`)
      .join('');
  } else {
    els.sidePotsRow.innerHTML = '';
  }

  // 5 Community Cards with Dramatic Stagger on Flop / All-In Runout
  const slots = els.communityRow.querySelectorAll('.pk-card-slot');
  if (isNewHand) {
    slots.forEach(s => s.replaceChildren());
  }

  const prevCount = isNewHand ? 0 : (old?.communityCards?.length || 0);
  const cards = view.communityCards || [];
  const isShowdown = view.phase === 'hand_end' && view.lastShowdown?.type === 'showdown';
  const winningSet = new Set(view.lastShowdown?.winningCards || []);
  const wasRunout = view.phase === 'hand_end' && !!view.lastShowdown?.runoutStartStreet && cards.length > prevCount + 1;

  slots.forEach((slot, idx) => {
    const code = cards[idx] || null;
    let delayMs = 0;
    if (code && idx >= prevCount) {
      if (wasRunout) {
        // Dramatic street-by-street All-In Runout timing!
        if (idx < 3) delayMs = 120 + idx * 115;
        else if (idx === 3) delayMs = 960;
        else delayMs = 1720;
      } else {
        delayMs = (idx - prevCount) * 115;
      }
    }
    syncCardInContainer(slot, code, winningSet, isShowdown, delayMs);
  });

  // Showdown Felt Ribbon
  if (view.phase === 'hand_end' && view.lastShowdown) {
    const sd = view.lastShowdown;
    els.showdownBanner.classList.remove('hidden');
    if (sd.payouts.length === 1) {
      const w = sd.payouts[0];
      els.showdownHeadline.textContent = `${w.name} gewinnt +${fmtChips(w.amount)} Chips`;
      els.showdownSubline.textContent = w.handLabel ? `· ${w.handLabel}` : '';
    } else if (sd.payouts.length > 1) {
      els.showdownHeadline.textContent = 'Split Pot';
      els.showdownSubline.textContent = sd.payouts.map(w => `${w.name} (+${fmtChips(w.amount)})`).join(' · ');
    }
  } else {
    els.showdownBanner.classList.add('hidden');
  }
}

// ============================================================================
// Bottom Action Command Dock & Countdown Loop
// ============================================================================
function renderActionDock(view, old) {
  const me = (view.players || []).find(p => p.seat === view.mySeat) || null;

  // Live hand strength badge for Hero
  const liveLabel = me?.liveHandLabel || '';
  [els.heroHandPillIdle, els.heroHandPillActive].forEach(el => {
    if (liveLabel && me && !me.folded) {
      el.textContent = liveLabel;
      el.classList.remove('hidden');
    } else {
      el.classList.add('hidden');
    }
  });

  // Case 1: Inter-Hand / Showdown Pause
  if (view.phase === 'hand_end') {
    els.dockControls.classList.add('hidden');
    els.dockWaiting.classList.add('hidden');
    els.dockHandEnd.classList.remove('hidden');

    // Voluntary card reveal buttons (if Hero has unrevealed hole cards!)
    const hasCards = me && me.cards && me.cards.length === 2;
    const rev0 = me?.revealedMask?.[0];
    const rev1 = me?.revealedMask?.[1];
    if (hasCards && (!rev0 || !rev1)) {
      els.revealBtns.classList.remove('hidden');
      els.btnRevealCard0.classList.toggle('hidden', !!rev0);
      els.btnRevealCard1.classList.toggle('hidden', !!rev1);
      els.btnRevealBoth.classList.toggle('hidden', !!(rev0 || rev1));
    } else {
      els.revealBtns.classList.add('hidden');
    }

    if (view.handEndPaused) {
      els.iconPauseHand.className = 'fa-solid fa-play';
      els.labelPauseHand.textContent = 'Weiterlaufen lassen';
      els.handendStatusText.textContent = 'Pausiert für Chip-Übergaben – klicke auf „Weiterlaufen lassen“ oder „Nächste Hand“.';
      els.nextHandBar.style.width = '100%';
      cancelAnimationFrame(countdownRaf);
    } else {
      els.iconPauseHand.className = 'fa-solid fa-pause';
      els.labelPauseHand.textContent = 'Pause für Chip-Tausch';
      startInterHandCountdownBar(view.nextHandRemainingMs || 7000);
    }

    els.btnNextHandNow.classList.toggle('hidden', !isHost);
    return;
  }

  cancelAnimationFrame(countdownRaf);
  els.dockHandEnd.classList.add('hidden');

  // Case 2: Hero's Turn to Act!
  const legal = view.legalActions;
  if (view.phase === 'playing' && legal && view.actingSeat === view.mySeat) {
    els.dockWaiting.classList.add('hidden');
    els.dockControls.classList.remove('hidden');

    const turnKey = `${view.handNumber}_${view.street}_${view.actionSeq}_${view.mySeat}`;
    if (lastTurnAlertKey !== turnKey) {
      lastTurnAlertKey = turnKey;
      audio.playTurnChime();
    }

    // Check vs Call button
    if (legal.canCheck) {
      els.labelActCheckCall.textContent = 'Check';
    } else {
      const isAllInCall = me && legal.callAmount >= me.chips;
      els.labelActCheckCall.textContent = isAllInCall
        ? `All-In Call (${fmtChips(legal.callAmount)})`
        : `Mitgehen (${fmtChips(legal.callAmount)})`;
    }

    // Bet / Raise composer
    if (legal.canRaise) {
      els.raiseComposer.classList.remove('hidden');
      els.btnActRaise.classList.remove('hidden');
      const step = Math.max(5, view.blindInfo?.smallBlind || 10);

      const rangeChanged = !old?.legalActions ||
        old.legalActions.minTotalBet !== legal.minTotalBet ||
        old.legalActions.maxTotalBet !== legal.maxTotalBet ||
        old.actionSeq !== view.actionSeq;

      els.raiseSlider.min = String(legal.minTotalBet);
      els.raiseSlider.max = String(legal.maxTotalBet);
      els.raiseSlider.step = String(step);
      els.raiseInput.min = String(legal.minTotalBet);
      els.raiseInput.max = String(legal.maxTotalBet);
      els.raiseInput.step = String(step);

      if (rangeChanged) {
        setRaiseValue(legal.minTotalBet);
      } else {
        setRaiseValue(Number(els.raiseInput.value) || legal.minTotalBet);
      }
    } else {
      els.raiseComposer.classList.add('hidden');
      els.btnActRaise.classList.add('hidden');
    }
    return;
  }

  // Case 3: Waiting for another player (or match_over)
  els.dockControls.classList.add('hidden');
  els.dockWaiting.classList.remove('hidden');

  const actor = (view.players || []).find(p => p.seat === view.actingSeat);
  if (view.phase === 'playing' && actor) {
    els.waitingText.textContent = `${actor.name} überlegt…`;
    els.btnHostSkip.classList.toggle('hidden', !isHost || actor.seat === view.mySeat);
  } else if (view.phase === 'match_over') {
    els.waitingText.textContent = 'Turnier beendet – Endabrechnung geöffnet.';
    els.btnHostSkip.classList.add('hidden');
  } else {
    els.waitingText.textContent = 'Bereit am Tisch…';
    els.btnHostSkip.classList.add('hidden');
  }
}

function setRaiseValue(raw) {
  if (!currentView?.legalActions) return;
  const legal = currentView.legalActions;
  const clamped = Math.max(legal.minTotalBet, Math.min(legal.maxTotalBet, Math.floor(Number(raw) || legal.minTotalBet)));
  els.raiseSlider.value = String(clamped);
  els.raiseInput.value = String(clamped);

  if (clamped >= legal.maxTotalBet) {
    els.labelActRaise.textContent = `All-In (${fmtChips(clamped)})`;
  } else if (legal.isBet) {
    els.labelActRaise.textContent = `Setzen (${fmtChips(clamped)})`;
  } else {
    els.labelActRaise.textContent = `Erhöhen auf ${fmtChips(clamped)}`;
  }
}

function startInterHandCountdownBar(remainingMs) {
  cancelAnimationFrame(countdownRaf);
  lastCountdownServerTs = performance.now();
  lastCountdownMs = Math.max(500, remainingMs);
  const totalRef = Math.max(7500, lastCountdownMs);

  const step = (nowPerf) => {
    const elapsed = nowPerf - lastCountdownServerTs;
    const left = Math.max(0, lastCountdownMs - elapsed);
    const secs = Math.ceil(left / 1000);
    els.handendStatusText.textContent = `Nächste Hand startet automatisch in ${secs} Sek.…`;
    els.nextHandBar.style.width = `${Math.min(100, (left / totalRef) * 100)}%`;
    if (left > 0 && currentView?.phase === 'hand_end' && !currentView?.handEndPaused) {
      countdownRaf = requestAnimationFrame(step);
    }
  };
  countdownRaf = requestAnimationFrame(step);
}

// ============================================================================
// Drawers, Chip Transfer Modal & Grand Finale Standings
// ============================================================================
function renderDrawers(view) {
  // 1. Chronicle Log
  const logs = (view.logs || []).slice().reverse();
  els.logList.innerHTML = logs
    .map(item => {
      const li = document.createElement('li');
      li.className = `pk-log-item ${item.kind || ''}`.trim();
      li.textContent = item.text;
      return li.outerHTML;
    })
    .join('');

  // 2. Hand Rankings Cheat Sheet (highlight Hero's active category!)
  const me = (view.players || []).find(p => p.seat === view.mySeat);
  let myCat = -1;
  if (me && !me.folded && me.cards && me.cards.length === 2 && !me.cards.includes('??')) {
    const ev = evaluateHand([...me.cards, ...(view.communityCards || [])]);
    if (ev && (view.communityCards?.length >= 3 || ev.category >= 1)) {
      myCat = ev.category;
    }
  }

  els.rankingsList.innerHTML = HAND_CATEGORIES
    .slice()
    .reverse()
    .map(cat => `
      <li class="pk-rank-row ${cat.id === myCat ? 'current' : ''}">
        <div>
          <strong>${cat.name}</strong>
          <small style="color:var(--pk-muted)">${cat.en}</small>
        </div>
        <span class="pk-rank-sample">${cat.example}</span>
      </li>
    `)
    .join('');
}

function openTransferModal(preselectPlayerId = '') {
  if (!currentView) return;
  const others = (currentView.players || []).filter(p => p.seat !== currentView.mySeat && !p.left);
  if (others.length === 0) {
    showToast('Keine anderen Spieler am Tisch.');
    return;
  }

  const maxAvail = currentView.maxTransferable || 0;
  if (maxAvail <= 0) {
    showToast('Du hast aktuell keine frei übertragbaren Chips.');
    return;
  }

  // If between hands and not paused yet, offer smooth time by auto-pausing countdown while transferring!
  if (currentView.phase === 'hand_end' && !currentView.handEndPaused) {
    sendPlayerCommand('pause_hand', { paused: true });
  }

  if (preselectPlayerId && others.some(o => o.id === preselectPlayerId)) {
    selectedTransferTargetId = preselectPlayerId;
  } else if (!others.some(o => o.id === selectedTransferTargetId)) {
    // Prefer a 0-chip busted friend first if someone needs a rescue!
    const busted = others.find(o => o.chips === 0);
    selectedTransferTargetId = busted ? busted.id : others[0].id;
  }

  els.transferTimingNote.textContent = currentView.phase === 'hand_end'
    ? 'Zwischen zwei Händen: Die Chips werden sofort dem Stack gutgeschrieben (holt auch Spieler mit 0 Chips direkt zurück!).'
    : 'Laufende Hand: Die Chips werden sofort reserviert und dem Empfänger automatisch zum Start der nächsten Hand gutgeschrieben.';

  renderTransferTargets(others);

  els.transferMaxLabel.textContent = fmtChips(maxAvail);
  els.transferSlider.min = '1';
  els.transferSlider.max = String(maxAvail);
  els.transferSlider.step = maxAvail >= 50 ? '5' : '1';
  els.transferInput.min = '1';
  els.transferInput.max = String(maxAvail);

  const defaultAmt = Math.min(maxAvail, Math.max(1, Math.min(200, Math.floor(maxAvail / 4) || 50)));
  els.transferSlider.value = String(defaultAmt);
  els.transferInput.value = String(defaultAmt);
  els.transferError.classList.add('hidden');
  els.modalTransfer.classList.remove('hidden');
}

function renderTransferTargets(others) {
  els.transferTargets.replaceChildren();
  for (const p of others) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'pk-target-btn' + (p.id === selectedTransferTargetId ? ' selected' : '');
    const nm = document.createElement('strong');
    nm.textContent = p.name;
    const st = document.createElement('small');
    st.textContent = p.chips === 0
      ? '0 Chips (Rettung möglich!)'
      : `${fmtChips(p.chips)} Chips` + (p.pendingChips > 0 ? ` (+${fmtChips(p.pendingChips)})` : '');
    btn.append(nm, st);
    btn.addEventListener('click', () => {
      selectedTransferTargetId = p.id;
      renderTransferTargets(others);
    });
    els.transferTargets.appendChild(btn);
  }
}

function renderFinaleModal(view) {
  if (view.phase !== 'match_over' || !view.matchSummary) {
    els.modalFinale.classList.add('hidden');
    return;
  }

  const sum = view.matchSummary;
  els.modalFinale.classList.remove('hidden');

  if (sum.reason === 'last_standing') {
    els.finaleTitle.textContent = `${sum.winnerName} gewinnt den gesamten Tisch!`;
    els.finaleSubtitle.textContent = `Nach ${sum.handsPlayed} gespielten Händen hält ${sum.winnerName} alle Chips im Salon.`;
  } else {
    els.finaleTitle.textContent = `Endabrechnung · ${sum.winnerName} führt nach Chips`;
    els.finaleSubtitle.textContent = `Manuell beendet nach ${sum.handsPlayed} Händen – offizielle Wertung nach Chip-Stand.`;
  }

  els.finaleTbody.replaceChildren();
  for (const row of sum.standings) {
    const tr = document.createElement('tr');

    const tdRank = document.createElement('td');
    tdRank.innerHTML = `<span class="pk-rank-medal ${row.rank === 1 ? 'r1' : ''}">${row.rank}</span>`;

    const tdName = document.createElement('td');
    const b = document.createElement('strong');
    b.textContent = row.name + (row.id === myId ? ' (Du)' : '') + (row.left ? ' – verlassen' : '');
    tdName.appendChild(b);

    const tdChips = document.createElement('td');
    tdChips.className = 'num';
    tdChips.innerHTML = `<strong>${fmtChips(row.chips)}</strong>`;

    const tdDiff = document.createElement('td');
    tdDiff.className = 'num ' + (row.netDiff >= 0 ? 'pk-diff-pos' : 'pk-diff-neg');
    tdDiff.textContent = (row.netDiff >= 0 ? '+' : '') + row.netDiff.toLocaleString('de-DE');

    const tdHands = document.createElement('td');
    tdHands.className = 'num';
    tdHands.textContent = String(row.handsWon);

    const tdTrans = document.createElement('td');
    tdTrans.className = 'num';
    if (row.chipsGiven > 0 || row.chipsReceived > 0) {
      tdTrans.textContent = `-${fmtChips(row.chipsGiven)} / +${fmtChips(row.chipsReceived)}`;
    } else {
      tdTrans.textContent = '–';
    }

    tr.append(tdRank, tdName, tdChips, tdDiff, tdHands, tdTrans);
    els.finaleTbody.appendChild(tr);
  }

  els.btnFinaleRematch.classList.toggle('hidden', !isHost);

  // ThumbParty (?party=1) result bridge
  if (partyResultPostedForMatch !== view.matchId && window.parent && window.parent !== window) {
    partyResultPostedForMatch = view.matchId;
    try {
      window.parent.postMessage({
        type: 'gt-party-result',
        winnerName: sum.winnerName,
        rankings: sum.standings.map(s => ({ name: s.name, score: s.chips }))
      }, '*');
    } catch {}
  }
}

// ============================================================================
// Spatial Flights & Sound Choreography
// ============================================================================
function centerOfElement(el) {
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width === 0 && r.height === 0) return null;
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function flyToken(cls, fromPt, toPt, opts = {}) {
  if (!fromPt || !toPt || prefersReducedMotion() || !els.fxLayer) return;
  const count = opts.count || 1;
  const duration = opts.duration || 460;
  const baseDelay = opts.delay || 0;
  const stagger = opts.stagger || 55;

  for (let i = 0; i < count; i++) {
    const token = document.createElement('div');
    token.className = cls;
    token.style.left = `${fromPt.x}px`;
    token.style.top = `${fromPt.y}px`;
    els.fxLayer.appendChild(token);

    const dx = toPt.x - fromPt.x;
    const dy = toPt.y - fromPt.y;
    const arcY = opts.arc ? -Math.min(48, Math.hypot(dx, dy) * 0.14) : 0;

    const anim = token.animate(
      [
        { transform: 'translate(0px, 0px) scale(0.85)', opacity: 0.95 },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 + arcY}px) scale(1.06)`, opacity: 1, offset: 0.5 },
        { transform: `translate(${dx}px, ${dy}px) scale(0.92)`, opacity: 0.2 }
      ],
      {
        duration,
        delay: baseDelay + i * stagger,
        easing: 'cubic-bezier(0.16, 1, 0.3, 1)',
        fill: 'forwards'
      }
    );
    anim.onfinish = () => token.remove();
  }
}

function seatPlaquePoint(seat) {
  const el = els.seatsLayer.querySelector(`.pk-seat[data-seat="${seat}"] .pk-seat-plaque`);
  return centerOfElement(el);
}

function seatBetPoint(seat) {
  const seatEl = els.seatsLayer.querySelector(`.pk-seat[data-seat="${seat}"]`);
  if (!seatEl) return null;
  const betEl = seatEl.querySelector('.pk-seat-bet');
  const pt = centerOfElement(betEl);
  if (pt) return pt;
  return centerOfElement(seatEl.querySelector('.pk-seat-plaque'));
}

function triggerAnimationsAndAudio(view, old) {
  const potPt = centerOfElement(els.potCluster);
  const shoePt = centerOfElement(els.dealerShoe) || potPt;

  // 1. New Hand Dealt -> Deal cards from shoe to every active seat!
  if ((!old || old.handNumber !== view.handNumber) && view.phase === 'playing') {
    const active = (view.players || []).filter(p => p.inHand);
    active.forEach((p, idx) => {
      const target = centerOfElement(els.seatsLayer.querySelector(`.pk-seat[data-seat="${p.seat}"] .pk-hole-cards`)) || seatPlaquePoint(p.seat);
      flyToken('pk-fly-card', shoePt, target, { count: 2, duration: 420, delay: idx * 70, stagger: 90 });
      audio.playCardDeal(idx * 0.075);
    });
  }

  // 2. Player Actions on Same Hand (Bet/Call chip clink, Check knock, Fold brush)
  if (old && old.handNumber === view.handNumber) {
    (view.players || []).forEach(p => {
      const prevP = (old.players || []).find(x => x.seat === p.seat);
      if (!prevP) return;

      if (p.streetBet > prevP.streetBet && view.street === old.street) {
        flyToken('pk-fly-chip', seatPlaquePoint(p.seat), seatBetPoint(p.seat), { count: 2, duration: 320 });
        audio.playChipClink(2);
      } else if (!prevP.folded && p.folded) {
        audio.playFold();
      } else if (p.lastAction === 'Check' && prevP.lastAction !== 'Check') {
        audio.playCheckKnock();
      }
    });

    // Street transition -> sweep previous street bets into center pot + card flip sound!
    if (view.street !== old.street) {
      (old.players || []).forEach(prevP => {
        if (prevP.streetBet > 0) {
          flyToken('pk-fly-chip', seatPlaquePoint(prevP.seat), potPt, { count: 2, duration: 420, arc: true });
        }
      });
      if ((view.communityCards?.length || 0) > (old.communityCards?.length || 0)) {
        const added = view.communityCards.length - (old.communityCards?.length || 0);
        for (let i = 0; i < added; i++) {
          audio.playCardFlip(i * 0.12);
        }
      }
    }
  }

  // 3. Pot Payout Flight to Winner(s)
  if (view.phase === 'hand_end' && old?.phase !== 'hand_end' && view.lastShowdown?.payouts) {
    const wasRunout = !!view.lastShowdown.runoutStartStreet;
    const payoutDelay = wasRunout ? 1600 : 180;
    view.lastShowdown.payouts.forEach(w => {
      flyToken('pk-fly-chip', potPt, seatPlaquePoint(w.seat), {
        count: 4,
        duration: 560,
        delay: payoutDelay,
        stagger: 65,
        arc: true
      });
    });
    setTimeout(() => audio.playPotWin(), payoutDelay);
  }

  // 4. Player-to-Player Chip Transfer Flight!
  if (view.recentTransfer && view.recentTransfer.seq !== old?.recentTransfer?.seq) {
    const tr = view.recentTransfer;
    const fromPt = seatPlaquePoint(tr.fromSeat);
    const toPt = seatPlaquePoint(tr.toSeat);
    flyToken('pk-fly-chip', fromPt, toPt, { count: 4, duration: 580, stagger: 60, arc: true });
    audio.playChipClink(4);
    const timingSuffix = tr.immediate ? '' : ' (ab nächster Hand)';
    showToast(`${tr.fromName} übergibt ${fmtChips(tr.amount)} Chips an ${tr.toName}${timingSuffix}`);
  }
}

// ============================================================================
// Event Listeners & Bindings
// ============================================================================
function bindEvents() {
  els.btnCreateRoom.addEventListener('click', () => startHostRoom());
  els.btnJoinRoom.addEventListener('click', () => startGuestRoom(els.inputCode.value));
  els.inputCode.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') startGuestRoom(els.inputCode.value);
  });

  // Copy Room Code & Invite Link
  const copyCodeHandler = (btn) => {
    if (!roomCode) return;
    window.GTMenu?.copyText(roomCode, btn, 'Kopiert!');
  };
  els.btnCopyCode.addEventListener('click', () => copyCodeHandler(els.btnCopyCode));
  els.btnTopCode.addEventListener('click', () => copyCodeHandler(els.btnTopCode));
  window.GTMenu?.bindCopyLink(els.btnCopyLink, () => roomCode);

  const leaveHandler = () => {
    if (net) {
      if (isHost) net.broadcast('closed', {});
      else net.sendToHost('leave', {});
    }
    setTimeout(() => cleanupSession(), 120);
  };
  els.btnLeaveLobby.addEventListener('click', leaveHandler);
  els.btnTopLeave.addEventListener('click', leaveHandler);

  window.addEventListener('pagehide', () => {
    if (!net) return;
    if (isHost) net.broadcast('closed', {});
    else net.sendToHost('leave', {});
  });

  els.btnStartMatch.addEventListener('click', () => {
    if (!isHost || !hostEngine) return;
    const res = hostEngine.startMatch(Date.now());
    if (res.ok) hostBroadcastViews();
    else showLobbyError(res.reason);
  });

  // Topbar utilities
  els.btnMute.addEventListener('click', () => {
    audio.toggleMute();
    syncMuteIcon();
  });

  els.btnDeckColors.addEventListener('click', () => {
    const next = !document.body.classList.contains('four-color-deck');
    applyFourColorDeck(next);
  });

  // Drawers
  els.btnToggleLog.addEventListener('click', () => {
    els.drawerRankings.classList.add('hidden');
    els.btnOpenRankings.classList.remove('active');
    const hidden = els.drawerLog.classList.toggle('hidden');
    els.btnToggleLog.classList.toggle('active', !hidden);
  });
  els.btnCloseLog.addEventListener('click', () => {
    els.drawerLog.classList.add('hidden');
    els.btnToggleLog.classList.remove('active');
  });

  els.btnOpenRankings.addEventListener('click', () => {
    els.drawerLog.classList.add('hidden');
    els.btnToggleLog.classList.remove('active');
    const hidden = els.drawerRankings.classList.toggle('hidden');
    els.btnOpenRankings.classList.toggle('active', !hidden);
  });
  els.btnCloseRankings.addEventListener('click', () => {
    els.drawerRankings.classList.add('hidden');
    els.btnOpenRankings.classList.remove('active');
  });

  // Betting Controls
  els.raiseSlider.addEventListener('input', () => setRaiseValue(els.raiseSlider.value));
  els.raiseInput.addEventListener('change', () => setRaiseValue(els.raiseInput.value));
  els.btnRaiseMinus.addEventListener('click', () => {
    const step = Number(els.raiseSlider.step) || 10;
    setRaiseValue((Number(els.raiseInput.value) || 0) - step);
  });
  els.btnRaisePlus.addEventListener('click', () => {
    const step = Number(els.raiseSlider.step) || 10;
    setRaiseValue((Number(els.raiseInput.value) || 0) + step);
  });

  document.querySelectorAll('.pk-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!currentView?.legalActions) return;
      const legal = currentView.legalActions;
      const pot = currentView.totalPot || 0;
      const toCall = legal.callAmount || 0;
      const p = btn.dataset.preset;
      if (p === 'min') setRaiseValue(legal.minTotalBet);
      else if (p === 'half') setRaiseValue(legal.currentStreetBet + toCall + Math.round((pot + toCall) * 0.5));
      else if (p === 'threequarter') setRaiseValue(legal.currentStreetBet + toCall + Math.round((pot + toCall) * 0.75));
      else if (p === 'pot') setRaiseValue(legal.currentStreetBet + toCall + (pot + toCall));
      else if (p === 'max') setRaiseValue(legal.maxTotalBet);
    });
  });

  els.btnActFold.addEventListener('click', () => sendPlayerCommand('act', { type: 'fold' }));
  els.btnActCheckCall.addEventListener('click', () => {
    const legal = currentView?.legalActions;
    if (!legal) return;
    sendPlayerCommand('act', { type: legal.canCheck ? 'check' : 'call' });
  });
  els.btnActRaise.addEventListener('click', () => {
    const legal = currentView?.legalActions;
    if (!legal) return;
    const amt = Number(els.raiseInput.value) || legal.minTotalBet;
    sendPlayerCommand('act', { type: legal.isBet ? 'bet' : 'raise', amount: amt });
  });

  els.btnHostSkip.addEventListener('click', () => {
    if (!isHost || !hostEngine) return;
    if (hostEngine.hostSkipInactiveTurn(Date.now()).ok) {
      hostBroadcastViews();
    }
  });

  // Inter-Hand Controls
  els.btnPauseHand.addEventListener('click', () => {
    sendPlayerCommand('pause_hand', { paused: !currentView?.handEndPaused });
  });
  els.btnNextHandNow.addEventListener('click', () => {
    if (!isHost || !hostEngine) return;
    if (hostEngine.startNextHand(Date.now()).ok) hostBroadcastViews();
  });
  els.btnRevealCard0.addEventListener('click', () => sendPlayerCommand('reveal', { mask: [true, false] }));
  els.btnRevealCard1.addEventListener('click', () => sendPlayerCommand('reveal', { mask: [false, true] }));
  els.btnRevealBoth.addEventListener('click', () => sendPlayerCommand('reveal', { mask: [true, true] }));

  // Chip Transfer Modal
  els.btnOpenTransfer.addEventListener('click', () => openTransferModal(''));
  const closeTransfer = () => els.modalTransfer.classList.add('hidden');
  els.btnCloseTransfer.addEventListener('click', closeTransfer);
  els.btnCancelTransfer.addEventListener('click', closeTransfer);

  els.transferSlider.addEventListener('input', () => {
    els.transferInput.value = els.transferSlider.value;
  });
  els.transferInput.addEventListener('change', () => {
    const maxAvail = currentView?.maxTransferable || 1;
    const v = Math.max(1, Math.min(maxAvail, Math.floor(Number(els.transferInput.value) || 1)));
    els.transferInput.value = String(v);
    els.transferSlider.value = String(v);
  });

  document.querySelectorAll('.pk-chip-add').forEach(btn => {
    btn.addEventListener('click', () => {
      const maxAvail = currentView?.maxTransferable || 1;
      if (btn.dataset.set === 'reset') {
        const minVal = Math.min(25, maxAvail);
        els.transferInput.value = String(minVal);
        els.transferSlider.value = String(minVal);
        return;
      }
      const add = Number(btn.dataset.add) || 0;
      const next = Math.max(1, Math.min(maxAvail, (Number(els.transferInput.value) || 0) + add));
      els.transferInput.value = String(next);
      els.transferSlider.value = String(next);
    });
  });

  els.btnConfirmTransfer.addEventListener('click', () => {
    const amt = Math.floor(Number(els.transferInput.value) || 0);
    if (!selectedTransferTargetId || amt <= 0) return;
    sendPlayerCommand('transfer', { toId: selectedTransferTargetId, amount: amt });
  });

  // Host Manual Abort Modal
  els.btnOpenAbort.addEventListener('click', () => {
    if (!isHost || !currentView) return;
    els.btnAbortAfterHand.classList.toggle('hidden', currentView.phase !== 'playing');
    els.modalAbort.classList.remove('hidden');
  });
  els.btnCloseAbort.addEventListener('click', () => els.modalAbort.classList.add('hidden'));
  els.btnAbortAfterHand.addEventListener('click', () => {
    els.modalAbort.classList.add('hidden');
    if (isHost && hostEngine && hostEngine.abortMatch('after_hand', Date.now()).ok) {
      hostBroadcastViews();
    }
  });
  els.btnAbortNow.addEventListener('click', () => {
    els.modalAbort.classList.add('hidden');
    if (isHost && hostEngine && hostEngine.abortMatch('immediate', Date.now()).ok) {
      hostBroadcastViews();
    }
  });

  // Finale Actions
  els.btnFinaleLobby.addEventListener('click', () => {
    if (isHost && hostEngine) {
      hostEngine.returnToLobby();
      hostBroadcastViews();
    } else {
      leaveHandler();
    }
  });
  els.btnFinaleRematch.addEventListener('click', () => {
    if (isHost && hostEngine && hostEngine.startMatch(Date.now()).ok) {
      hostBroadcastViews();
    }
  });

  // Escape key closes modals/drawers
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.modalTransfer.classList.add('hidden');
      els.modalAbort.classList.add('hidden');
      els.drawerLog.classList.add('hidden');
      els.drawerRankings.classList.add('hidden');
      els.btnToggleLog.classList.remove('active');
      els.btnOpenRankings.classList.remove('active');
    }
  });

  // Auto-prefill ?code=XXXXX from invite URL
  const qs = new URLSearchParams(window.location.search);
  if (qs.get('party') !== '1' && window.GTMenu?.prefillCodeFromUrl) {
    window.GTMenu.prefillCodeFromUrl(els.inputCode);
  }
}

loadPreferences();
bindEvents();
