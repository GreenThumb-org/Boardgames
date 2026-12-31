// Mega Chess – Interactive 8x8 Armored Board, Simultaneous/Turn Draft, Online MQTT, Solo AI & Local 2P

import {
  SIZE,
  MEGA_ELIGIBLE,
  getPieceCells,
  createInitialState,
  getMegaFootprintForPiece,
  applyMegaDraftPick,
  getLegalMoves,
  applyMove,
  isKingThreatened
} from './engine.js';
import { chooseAiDraftPick, chooseAiMove } from './ai.js';
import { MegaAudio } from './audio.js';
import { MegaNetClient, generateRoomCode } from './net.js';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
const PIECE_NAMES_DE = {
  P: 'Bauer',
  N: 'Springer',
  B: 'Läufer',
  R: 'Turm',
  Q: 'Dame',
  K: 'König'
};

// ---------- Crisp Inline SVG Chess Pieces (scales cleanly at 1×1 and 2×2 Mega) ----------
function pieceSvg(type, color) {
  const isW = color === 'w';
  const fill = isW ? '#fff7e6' : '#1e1b18';
  const stroke = isW ? '#2a2118' : '#efe3cb';
  const detail = isW ? '#2a2118' : '#efe3cb';
  const accent = isW ? '#e5d1b0' : '#3a342e';

  const body = (() => {
    switch (type) {
      case 'P':
        return `
          <circle cx="22.5" cy="12.5" r="5.5" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M17.5 18.2 C16 21.5 16.5 24 14 27.5 C12.5 29.5 12 31.5 12 33 L33 33 C33 31.5 32.5 29.5 31 27.5 C28.5 24 29 21.5 27.5 18.2 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M10.5 36.5 L34.5 36.5 C35 34.5 34 33 32.2 33 L12.8 33 C11 33 10 34.5 10.5 36.5 Z" fill="${accent}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <rect x="9.5" y="36.5" width="26" height="3.2" rx="1.4" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
          <path d="M16.5 20.5 Q22.5 22.3 28.5 20.5" fill="none" stroke="${detail}" stroke-width="1.4" stroke-linecap="round"/>
        `;
      case 'R':
        return `
          <path d="M10 15.5 L10 9.5 L15 9.5 L15 12.5 L19.5 12.5 L19.5 9.5 L25.5 9.5 L25.5 12.5 L30 12.5 L30 9.5 L35 9.5 L35 15.5 L31.5 18.8 L13.5 18.8 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M14 18.8 L12.8 32.5 L32.2 32.5 L31 18.8 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M11 32.5 L34 32.5 L35.2 36 L9.8 36 Z" fill="${accent}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <rect x="8.5" y="36" width="28" height="3.6" rx="1.4" fill="${fill}" stroke="${stroke}" stroke-width="2"/>
          <line x1="13.5" y1="15.8" x2="31.5" y2="15.8" stroke="${detail}" stroke-width="1.5" stroke-linecap="round"/>
          <line x1="13.5" y1="30" x2="31.5" y2="30" stroke="${detail}" stroke-width="1.3" stroke-linecap="round"/>
        `;
      case 'N':
        return `
          <path d="M12.5 34.5 L34.5 34.5 L34.5 31.2 C34.5 23.5 31.8 14 25.2 10.5 L22.5 6.8 L19.8 10.2 C16.6 10.8 13.8 13 11.4 17.5 L9.2 22 C8.5 23.5 9.5 25.4 11.2 25.7 L14.5 25.2 C16.2 24.9 18 23.8 19.6 22.3 C19.8 25.2 17.5 28.2 14 30.8 C13 31.6 12.5 32.8 12.5 34.5 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M10.5 34.5 L35.5 34.5 L36.5 39.2 L9.5 39.2 Z" fill="${accent}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M25.2 12 C29.2 15.8 31 22.8 31.3 31" fill="none" stroke="${detail}" stroke-width="1.6" stroke-linecap="round"/>
          <circle cx="17.8" cy="15.3" r="1.45" fill="${detail}"/>
          <circle cx="12.2" cy="22.8" r="1.05" fill="${detail}"/>
        `;
      case 'B':
        return `
          <circle cx="22.5" cy="7.5" r="2.8" fill="${fill}" stroke="${stroke}" stroke-width="1.9"/>
          <path d="M22.5 10.3 C16.5 14 14 20.5 15.8 26.5 C16.6 29.2 18 30.8 18 30.8 L27 30.8 C27 30.8 28.4 29.2 29.2 26.5 C31 20.5 28.5 14 22.5 10.3 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M14.5 34.2 L30.5 34.2 C30.5 32.2 29.2 30.8 27 30.8 L18 30.8 C15.8 30.8 14.5 32.2 14.5 34.2 Z" fill="${accent}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M8.8 39.2 C13.5 35.8 18 35.4 22.5 38 C27 35.4 31.5 35.8 36.2 39.2" fill="none" stroke="${stroke}" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>
          <line x1="22.5" y1="16.5" x2="22.5" y2="25.5" stroke="${detail}" stroke-width="1.8" stroke-linecap="round"/>
          <line x1="18.5" y1="20.8" x2="26.5" y2="20.8" stroke="${detail}" stroke-width="1.8" stroke-linecap="round"/>
          <path d="M17.5 27.6 Q22.5 29.2 27.5 27.6" fill="none" stroke="${detail}" stroke-width="1.3" stroke-linecap="round"/>
        `;
      case 'Q':
        return `
          <path d="M11 30.5 L6.8 15.5 L15.5 23 L22.5 11 L29.5 23 L38.2 15.5 L34 30.5 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="6.5" cy="14" r="2.3" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <circle cx="14.2" cy="11.5" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <circle cx="22.5" cy="9.2" r="2.4" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <circle cx="30.8" cy="11.5" r="2.1" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <circle cx="38.5" cy="14" r="2.3" fill="${fill}" stroke="${stroke}" stroke-width="1.8"/>
          <path d="M11 30.5 C16.5 28.4 28.5 28.4 34 30.5 L35.2 35.8 C29 33.8 16 33.8 9.8 35.8 Z" fill="${accent}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M9.8 35.8 C16 34 29 34 35.2 35.8 L34.6 39 C28.5 37.3 16.5 37.3 10.4 39 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M12.2 32.8 C17.5 31.2 27.5 31.2 32.8 32.8" fill="none" stroke="${detail}" stroke-width="1.35" stroke-linecap="round"/>
        `;
      case 'K':
        return `
          <line x1="22.5" y1="5.2" x2="22.5" y2="14.5" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round"/>
          <line x1="18" y1="9.2" x2="27" y2="9.2" stroke="${stroke}" stroke-width="2.6" stroke-linecap="round"/>
          <path d="M22.5 16.5 C18 11 8.5 13.5 8.5 22.5 C8.5 27.2 12 30.5 13.5 32.5 L31.5 32.5 C33 30.5 36.5 27.2 36.5 22.5 C36.5 13.5 27 11 22.5 16.5 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M22.5 16.5 C20 19.5 19.5 24 22.5 28.5 C25.5 24 25 19.5 22.5 16.5 Z" fill="${accent}" stroke="${detail}" stroke-width="1.5" stroke-linejoin="round"/>
          <path d="M11.5 32.5 C17 30.6 28 30.6 33.5 32.5 L34.2 36.2 C28.5 34.4 16.5 34.4 10.8 36.2 Z" fill="${accent}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M10.8 36.2 C16.5 34.4 28.5 34.4 34.2 36.2 L33.5 39.2 C28 37.6 17 37.6 11.5 39.2 Z" fill="${fill}" stroke="${stroke}" stroke-width="2" stroke-linejoin="round"/>
        `;
      default:
        return '';
    }
  })();

  return `<svg viewBox="0 0 45 45" aria-hidden="true">${body}</svg>`;
}

function crackOverlaySvg() {
  return `
    <svg class="mc-crack-overlay" viewBox="0 0 100 100" aria-hidden="true">
      <path d="M22 4 L34 26 L26 42 L44 58 L38 78 L54 96" fill="none" stroke="#1b0a0a" stroke-width="4.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M22 4 L34 26 L26 42 L44 58 L38 78 L54 96" fill="none" stroke="#ffd8b5" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" opacity="0.9"/>
      <path d="M34 26 L56 32 L68 20" fill="none" stroke="#1b0a0a" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M34 26 L56 32 L68 20" fill="none" stroke="#fca5a5" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>
      <path d="M44 58 L70 64 L84 78" fill="none" stroke="#1b0a0a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>
      <path d="M44 58 L70 64 L84 78" fill="none" stroke="#fca5a5" stroke-width="1.1" stroke-linecap="round" stroke-linejoin="round" opacity="0.8"/>
    </svg>
  `;
}

// ---------- DOM References ----------
const screens = {
  menu: document.getElementById('screen-menu'),
  host: document.getElementById('screen-host'),
  solo: document.getElementById('screen-solo'),
  wait: document.getElementById('screen-wait'),
  join: document.getElementById('screen-join'),
  game: document.getElementById('screen-game')
};

const inputName = document.getElementById('input-name');
const btnHost = document.getElementById('btn-host');
const btnJoin = document.getElementById('btn-join');
const btnSolo = document.getElementById('btn-solo');
const btnLocal = document.getElementById('btn-local');

const hostCodeEl = document.getElementById('host-code');
const copyCodeBtn = document.getElementById('copy-code');
const waitStatusEl = document.getElementById('wait-status');
const joinCodeInput = document.getElementById('join-code');
const joinGoBtn = document.getElementById('join-go');
const joinErrorEl = document.getElementById('join-error');

const boardEl = document.getElementById('board');
const piecesLayerEl = document.getElementById('pieces-layer');
const turnDotEl = document.getElementById('turn-dot');
const turnTitleEl = document.getElementById('turn-title');
const turnSubEl = document.getElementById('turn-sub');
const statWEl = document.getElementById('stat-w');
const statBEl = document.getElementById('stat-b');
const statMovesEl = document.getElementById('stat-moves');
const statusBannerEl = document.getElementById('status-banner');
const btnMute = document.getElementById('btn-mute');
const btnRematch = document.getElementById('btn-rematch');

const endModal = document.getElementById('end-modal');
const endBadge = document.getElementById('end-badge');
const endTitle = document.getElementById('end-title');
const endReason = document.getElementById('end-reason');
const endStats = document.getElementById('end-stats');
const endRematch = document.getElementById('end-rematch');
const endInspect = document.getElementById('end-inspect');

// ---------- State ----------
const audio = new MegaAudio();
let mode = 'local'; // 'local' | 'solo' | 'online'
let myColor = 'w';  // 'w' | 'b'
let names = { w: 'Weiß', b: 'Schwarz' };
let gameState = createInitialState();
let selectedPieceId = null;
let selectedMoves = [];
let hoverDraftPieceId = null;
let hoverMove = null;
let net = null;
let aiTimer = null;
let partyReported = false;

inputName.value = localStorage.getItem('gt_mc_name') || '';

function getMyName() {
  const n = (inputName.value || '').trim() || 'Spieler';
  localStorage.setItem('gt_mc_name', n);
  return n;
}

function showScreen(name) {
  Object.entries(screens).forEach(([k, el]) => {
    if (el) el.classList.toggle('active', k === name);
  });
}

function isFlipped() {
  return (mode === 'solo' || mode === 'online') && myColor === 'b';
}

function colorLabel(color) {
  return color === 'w' ? 'Weiß' : 'Schwarz';
}

function playerDisplayName(color) {
  const custom = names[color];
  if (custom && custom !== colorLabel(color)) {
    return `${custom} (${colorLabel(color)})`;
  }
  return colorLabel(color);
}

function closeNet() {
  clearTimeout(aiTimer);
  aiTimer = null;
  if (net) {
    net.close();
    net = null;
  }
}

function getActiveDraftColor() {
  if (gameState.phase !== 'draft') return null;
  if (mode === 'local') {
    if (!gameState.draftPicks.w) return 'w';
    if (!gameState.draftPicks.b) return 'b';
    return null;
  }
  if (!gameState.draftPicks[myColor]) return myColor;
  return null;
}

function canLocalMove() {
  if (gameState.phase !== 'playing' || gameState.winner) return false;
  if (mode === 'local') return true;
  return gameState.turn === myColor;
}

function triggerBoardShake() {
  boardEl.classList.remove('shake');
  // Force reflow so rapid consecutive slams replay the animation
  void boardEl.offsetWidth;
  boardEl.classList.add('shake');
}

function spawnShockwaveAt(anchorR, anchorC, isMega = true) {
  const topLeftR = isFlipped() ? SIZE - (isMega ? 2 : 1) - anchorR : anchorR;
  const topLeftC = isFlipped() ? SIZE - (isMega ? 2 : 1) - anchorC : anchorC;
  const centerX = isMega ? (topLeftC + 1) * 12.5 : (topLeftC + 0.5) * 12.5;
  const centerY = isMega ? (topLeftR + 1) * 12.5 : (topLeftR + 0.5) * 12.5;

  const wave = document.createElement('div');
  wave.className = 'mc-shockwave';
  wave.style.left = `${centerX}%`;
  wave.style.top = `${centerY}%`;
  wave.style.width = isMega ? '30%' : '18%';
  wave.style.height = isMega ? '30%' : '18%';
  piecesLayerEl.appendChild(wave);
  wave.addEventListener('animationend', () => wave.remove(), { once: true });
  setTimeout(() => wave.remove(), 700);
}

function triggerEvolutionEffects() {
  audio.playEvolve();
  triggerBoardShake();
  for (const p of gameState.pieces) {
    if (p.size === 2) {
      spawnShockwaveAt(p.r, p.c, true);
    }
  }
}

// ---------- Match Lifecycle ----------
function startMatch({ nextMode, assignedColor, playerNames }) {
  clearTimeout(aiTimer);
  aiTimer = null;
  mode = nextMode;
  myColor = assignedColor || 'w';
  names = playerNames || { w: 'Weiß', b: 'Schwarz' };
  gameState = createInitialState();
  selectedPieceId = null;
  selectedMoves = [];
  hoverDraftPieceId = null;
  hoverMove = null;
  partyReported = false;
  endModal.classList.add('hidden');
  showScreen('game');
  render();

  if (mode === 'solo' && myColor === 'b') {
    scheduleAiDraftPick(480);
  }
}

function scheduleAiDraftPick(delay = 420) {
  clearTimeout(aiTimer);
  if (mode !== 'solo' || gameState.phase !== 'draft') return;
  const aiColor = myColor === 'w' ? 'b' : 'w';
  if (gameState.draftPicks[aiColor]) return;

  aiTimer = setTimeout(() => {
    if (mode !== 'solo' || gameState.phase !== 'draft') return;
    if (gameState.draftPicks[aiColor]) return;
    const aiPickId = chooseAiDraftPick(gameState, aiColor);
    if (!aiPickId) return;
    commitDraftPick(aiColor, aiPickId, false);
  }, delay);
}

function scheduleAiMove(delay = 520) {
  clearTimeout(aiTimer);
  if (mode !== 'solo' || gameState.phase !== 'playing' || gameState.winner) return;
  const aiColor = myColor === 'w' ? 'b' : 'w';
  if (gameState.turn !== aiColor) return;

  aiTimer = setTimeout(() => {
    if (mode !== 'solo' || gameState.phase !== 'playing' || gameState.winner) return;
    if (gameState.turn !== aiColor) return;
    const move = chooseAiMove(gameState, 2);
    if (!move) return;
    commitMove(move, false);
  }, delay);
}

function commitDraftPick(color, pieceId, broadcast = true) {
  const next = applyMegaDraftPick(gameState, color, pieceId);
  if (!next) return false;

  const evolvedNow = gameState.phase === 'draft' && next.phase === 'playing';
  gameState = next;
  hoverDraftPieceId = null;
  selectedPieceId = null;
  selectedMoves = [];

  if (broadcast && mode === 'online' && net) {
    net.sendDraftPick(color, pieceId);
  }

  render();

  if (evolvedNow) {
    triggerEvolutionEffects();
    if (mode === 'solo') {
      scheduleAiMove(650);
    }
  } else {
    audio.playMove();
    if (mode === 'solo') {
      scheduleAiDraftPick(420);
    }
  }
  return true;
}

function commitMove(move, broadcast = true) {
  const moverBefore = gameState.pieces.find((p) => p.id === move.pieceId);
  const next = applyMove(gameState, move);
  if (!next) return false;

  const lm = next.lastMove;
  const isMegaSlam = Boolean(moverBefore && moverBefore.size === 2 && lm && lm.captures.length > 0);
  const isArmorCrack = Boolean(lm && lm.armorHit);
  const isCapture = Boolean(lm && lm.captures.length > 0);

  gameState = next;
  selectedPieceId = null;
  selectedMoves = [];
  hoverMove = null;

  if (broadcast && mode === 'online' && net) {
    net.sendMove({
      pieceId: lm.pieceId,
      toR: lm.toR,
      toC: lm.toC,
      armorHit: lm.armorHit,
      targetId: lm.targetId,
      castling: lm.castling
    });
  }

  render();

  if (gameState.winner) {
    if (isMegaSlam) {
      spawnShockwaveAt(lm.toR, lm.toC, true);
      triggerBoardShake();
    } else if (isArmorCrack) {
      triggerBoardShake();
    }
    audio.playWin();
    showEndModal();
  } else if (isMegaSlam) {
    audio.playMegaSlam();
    spawnShockwaveAt(lm.toR, lm.toC, true);
    triggerBoardShake();
    if (mode === 'solo') scheduleAiMove(640);
  } else if (isArmorCrack) {
    audio.playArmorCrack();
    triggerBoardShake();
    if (mode === 'solo') scheduleAiMove(580);
  } else if (isCapture) {
    audio.playCapture();
    if (mode === 'solo') scheduleAiMove(540);
  } else {
    audio.playMove();
    if (mode === 'solo') scheduleAiMove(480);
  }
  return true;
}

// ---------- End Modal ----------
function showEndModal() {
  const winner = gameState.winner;
  const winnerName = playerDisplayName(winner);
  const loserLabel = colorLabel(winner === 'w' ? 'b' : 'w');

  let badgeText = 'PARTIE BEENDET';
  if (mode === 'online' || mode === 'solo') {
    badgeText = winner === myColor ? 'SIEG!' : 'NIEDERLAGE';
  }

  endBadge.textContent = badgeText;
  endTitle.textContent = `${winnerName} gewinnt!`;
  endReason.textContent = `${colorLabel(winner)} hat den König von ${loserLabel} geschlagen!`;

  const wCount = gameState.pieces.filter((p) => p.color === 'w').length;
  const bCount = gameState.pieces.filter((p) => p.color === 'b').length;
  endStats.textContent = `Züge: ${gameState.moveCount} · Verbleibend — Weiß: ${wCount} · Schwarz: ${bCount}`;
  endModal.classList.remove('hidden');

  if (!partyReported && window.parent && window.parent !== window && new URLSearchParams(location.search).get('party') === '1') {
    partyReported = true;
    try {
      window.parent.postMessage({
        type: 'gt-party-result',
        winner: winner === myColor ? 'me' : 'peer',
        winnerName: names[winner] || colorLabel(winner)
      }, '*');
    } catch {}
  }
}

// ---------- Rendering ----------
function updateHud() {
  const wPieces = gameState.pieces.filter((p) => p.color === 'w');
  const bPieces = gameState.pieces.filter((p) => p.color === 'b');
  const wMega = wPieces.find((p) => p.size === 2);
  const bMega = bPieces.find((p) => p.size === 2);

  statWEl.textContent = wMega ? `${wPieces.length} (★${wMega.hp})` : String(wPieces.length);
  statBEl.textContent = bMega ? `${bPieces.length} (★${bMega.hp})` : String(bPieces.length);
  statMovesEl.textContent = String(gameState.moveCount);

  if (gameState.phase === 'draft') {
    const draftColor = getActiveDraftColor();
    turnDotEl.className = `mc-turn-dot ${draftColor || myColor}`;

    if (mode === 'local') {
      turnTitleEl.textContent = `Mega-Draft · ${colorLabel(draftColor)}`;
      turnSubEl.textContent = `Wähle eine Figur (außer Dame)`;
      statusBannerEl.className = 'mc-banner draft';
      statusBannerEl.textContent = `Mega-Draft: ${colorLabel(draftColor)} wählt eine eigene Figur (außer Dame) für die 2×2-Evolution!`;
    } else if (draftColor) {
      turnTitleEl.textContent = `Mega-Draft · ${playerDisplayName(myColor)}`;
      turnSubEl.textContent = 'Wähle eine Figur zur 2×2-Evolution';
      statusBannerEl.className = 'mc-banner draft';
      statusBannerEl.textContent = mode === 'online'
        ? 'Mega-Draft: Beide wählen gleichzeitig! Klicke eine eigene Figur (außer Dame) für deine 2×2-Evolution.'
        : 'Mega-Draft: Wähle eine eigene Figur (außer Dame) für deine 2×2-Evolution!';
    } else {
      turnTitleEl.textContent = 'Mega-Draft läuft…';
      turnSubEl.textContent = mode === 'online' ? 'Warte auf Wahl des Gegners' : 'KI wählt ihre Mega-Figur…';
      statusBannerEl.className = 'mc-banner info';
      const myPick = gameState.pieces.find((p) => p.id === gameState.draftPicks[myColor]);
      const pickName = myPick ? PIECE_NAMES_DE[myPick.type] : 'Figur';
      statusBannerEl.textContent = mode === 'online'
        ? `Du hast ${pickName} gewählt! Warte auf die Mega-Wahl deines Gegners…`
        : `Du hast ${pickName} gewählt! Die KI wählt gleich ihre Mega-Figur…`;
    }
    return;
  }

  if (gameState.phase === 'over' && gameState.winner) {
    turnDotEl.className = `mc-turn-dot ${gameState.winner}`;
    turnTitleEl.textContent = `${playerDisplayName(gameState.winner)} gewinnt!`;
    turnSubEl.textContent = 'König wurde geschlagen';
    statusBannerEl.className = 'mc-banner info';
    statusBannerEl.textContent = `Partie beendet! ${colorLabel(gameState.winner)} hat den gegnerischen König geschlagen.`;
    return;
  }

  // Playing phase
  const turn = gameState.turn;
  turnDotEl.className = `mc-turn-dot ${turn}`;
  turnTitleEl.textContent = `${playerDisplayName(turn)} am Zug`;

  const threatened = isKingThreatened(gameState, turn);
  if (mode === 'local') {
    turnSubEl.textContent = selectedPieceId ? 'Wähle ein Zielfeld' : 'Wähle eine Figur';
  } else if (turn === myColor) {
    turnSubEl.textContent = selectedPieceId ? 'Wähle ein Zielfeld' : 'Du bist am Zug';
  } else {
    turnSubEl.textContent = mode === 'solo' ? 'KI überlegt…' : 'Warte auf Gegner…';
  }

  if (threatened) {
    statusBannerEl.className = 'mc-banner danger';
    statusBannerEl.textContent = `Achtung! Der König von ${colorLabel(turn)} ist bedroht – schütze ihn oder schlage den gegnerischen König!`;
  } else if (gameState.lastMove && gameState.lastMove.armorHit) {
    statusBannerEl.className = 'mc-banner danger';
    statusBannerEl.textContent = 'Panzerung gebrochen! Die gegnerische Mega-Figur hat nur noch 1/2 HP!';
  } else if (gameState.lastMove && gameState.lastMove.captures.length >= 2) {
    statusBannerEl.className = 'mc-banner draft';
    statusBannerEl.textContent = `MEGA-CRUSH! ${gameState.lastMove.captures.length} Figuren auf einmal zerquetscht!`;
  } else {
    statusBannerEl.className = 'mc-banner info';
    const moverTxt = canLocalMove()
      ? (selectedPieceId ? 'Klicke ein markiertes Zielfeld (bei Mega-Figuren siehst du die gesamte 2×2-Landezone).' : 'Tipp: Wähle eine Figur – ein Treffer knackt 2/2-Panzerung, 2×2-Landung zerquetscht alle Feinde!')
      : (mode === 'solo' ? 'KI berechnet ihren nächsten Zug…' : `Warte auf den Zug von ${playerDisplayName(turn)}…`);
    statusBannerEl.textContent = moverTxt;
  }
}

function computeVisualOverlays() {
  const draftPreviewSet = new Set();
  const draftAbsorbSet = new Set();
  const crushWarningIds = new Set();
  const lastMoveSet = new Set();
  const selectedSqSet = new Set();
  const moveTargetMap = new Map(); // "r,c" -> move

  if (gameState.lastMove) {
    const lm = gameState.lastMove;
    const prevPiece = gameState.pieces.find((p) => p.id === lm.pieceId);
    const sz = prevPiece ? prevPiece.size : 1;
    for (let dr = 0; dr < sz; dr++) {
      for (let dc = 0; dc < sz; dc++) {
        lastMoveSet.add(`${lm.fromR + dr},${lm.fromC + dc}`);
        if (!lm.armorHit) {
          lastMoveSet.add(`${lm.toR + dr},${lm.toC + dc}`);
        }
      }
    }
    if (lm.armorHit) {
      lastMoveSet.add(`${lm.toR},${lm.toC}`);
    }
  }

  if (gameState.phase === 'draft') {
    const activeColor = getActiveDraftColor();
    // Show pending local/White pick footprint subtly
    for (const c of ['w', 'b']) {
      const pickedId = gameState.draftPicks[c];
      if (!pickedId) continue;
      // Only show opponent's pending pick in local mode (in online/solo, keep secret or show own)
      if (mode === 'online' && c !== myColor) continue;
      const fp = getMegaFootprintForPiece(gameState, pickedId);
      if (!fp) continue;
      for (const [r, col] of fp.cells) {
        draftPreviewSet.add(`${r},${col}`);
      }
      for (const aid of fp.absorbedIds) {
        const ap = gameState.pieces.find((p) => p.id === aid);
        if (ap) draftAbsorbSet.add(`${ap.r},${ap.c}`);
      }
    }

    if (activeColor && hoverDraftPieceId) {
      const hp = gameState.pieces.find((p) => p.id === hoverDraftPieceId);
      if (hp && hp.color === activeColor && MEGA_ELIGIBLE.has(hp.type)) {
        const fp = getMegaFootprintForPiece(gameState, hp.id);
        if (fp) {
          for (const [r, c] of fp.cells) {
            draftPreviewSet.add(`${r},${c}`);
          }
          for (const aid of fp.absorbedIds) {
            const ap = gameState.pieces.find((p) => p.id === aid);
            if (ap) draftAbsorbSet.add(`${ap.r},${ap.c}`);
          }
        }
      }
    }
  } else if (gameState.phase === 'playing' && selectedPieceId) {
    const sel = gameState.pieces.find((p) => p.id === selectedPieceId);
    if (sel) {
      for (const [r, c] of getPieceCells(sel)) {
        selectedSqSet.add(`${r},${c}`);
      }
      for (const m of selectedMoves) {
        moveTargetMap.set(`${m.toR},${m.toC}`, m);
      }

      // Hovering a Mega piece's destination highlights full 2×2 landing zone + crush-warning enemies!
      if (sel.size === 2 && hoverMove && hoverMove.pieceId === sel.id) {
        for (let dr = 0; dr < 2; dr++) {
          for (let dc = 0; dc < 2; dc++) {
            draftPreviewSet.add(`${hoverMove.toR + dr},${hoverMove.toC + dc}`);
          }
        }
        for (const cid of hoverMove.captures) {
          crushWarningIds.add(cid);
        }
      } else if (sel.size === 1 && hoverMove && hoverMove.pieceId === sel.id && hoverMove.targetId) {
        crushWarningIds.add(hoverMove.targetId);
      }
    }
  }

  return {
    draftPreviewSet,
    draftAbsorbSet,
    crushWarningIds,
    lastMoveSet,
    selectedSqSet,
    moveTargetMap
  };
}

function handleSquareClick(r, c) {
  if (gameState.phase === 'draft') {
    const activeColor = getActiveDraftColor();
    if (!activeColor) return;
    const clickedPiece = gameState.pieces.find((p) => p.r === r && p.c === c);
    if (clickedPiece && clickedPiece.color === activeColor && MEGA_ELIGIBLE.has(clickedPiece.type)) {
      commitDraftPick(activeColor, clickedPiece.id, true);
    }
    return;
  }

  if (gameState.phase !== 'playing' || !canLocalMove()) return;

  // Check if clicking a legal destination of the currently selected piece
  if (selectedPieceId) {
    const move = selectedMoves.find((m) => m.toR === r && m.toC === c);
    if (move) {
      commitMove(move, true);
      return;
    }
  }

  // Otherwise try selecting a friendly piece covering (r, c)
  const piece = gameState.pieces.find((p) => (
    getPieceCells(p).some(([pr, pc]) => pr === r && pc === c)
  ));

  if (piece && piece.color === gameState.turn) {
    if (piece.id === selectedPieceId) {
      selectedPieceId = null;
      selectedMoves = [];
      hoverMove = null;
    } else {
      selectedPieceId = piece.id;
      selectedMoves = getLegalMoves(gameState, piece.id);
      hoverMove = null;
    }
    render();
    return;
  }

  // Empty or non-target square clears selection
  if (selectedPieceId) {
    selectedPieceId = null;
    selectedMoves = [];
    hoverMove = null;
    render();
  }
}

function handlePieceClick(piece) {
  if (gameState.phase === 'draft') {
    const activeColor = getActiveDraftColor();
    if (!activeColor) return;
    if (piece.color !== activeColor) return;
    if (!MEGA_ELIGIBLE.has(piece.type)) return;
    commitDraftPick(activeColor, piece.id, true);
    return;
  }

  if (gameState.phase !== 'playing' || !canLocalMove()) return;

  // Clicking an enemy piece that is a target of the currently selected piece (including clicking any cell of a 2×2 Mega enemy!)
  if (selectedPieceId && piece.color !== gameState.turn) {
    const cells = getPieceCells(piece);
    const directMove = selectedMoves.find((m) => (
      m.targetId === piece.id ||
      m.captures.includes(piece.id) && cells.some(([pr, pc]) => pr === m.toR && pc === m.toC)
    ));
    if (directMove) {
      commitMove(directMove, true);
      return;
    }
  }

  // Selecting/deselecting own piece
  if (piece.color === gameState.turn) {
    if (piece.id === selectedPieceId) {
      selectedPieceId = null;
      selectedMoves = [];
      hoverMove = null;
    } else {
      selectedPieceId = piece.id;
      selectedMoves = getLegalMoves(gameState, piece.id);
      hoverMove = null;
    }
    render();
  }
}

function updateHoverClassesOnly() {
  const overlays = computeVisualOverlays();

  boardEl.querySelectorAll('.mc-square').forEach((sq) => {
    const key = `${sq.dataset.r},${sq.dataset.c}`;
    sq.classList.toggle('draft-preview', overlays.draftPreviewSet.has(key));
    sq.classList.toggle('draft-absorb', overlays.draftAbsorbSet.has(key));
  });

  piecesLayerEl.querySelectorAll('.mc-piece').forEach((el) => {
    el.classList.toggle('crush-warning', overlays.crushWarningIds.has(el.dataset.id));
  });
}

function render() {
  updateHud();
  const overlays = computeVisualOverlays();
  const flipped = isFlipped();
  const activeDraftColor = getActiveDraftColor();

  // Preserve any active shockwaves while rebuilding pieces layer
  const existingWaves = Array.from(piecesLayerEl.querySelectorAll('.mc-shockwave'));

  // 1. Render 8×8 squares
  boardEl.innerHTML = '';
  for (let vr = 0; vr < SIZE; vr++) {
    for (let vc = 0; vc < SIZE; vc++) {
      const r = flipped ? SIZE - 1 - vr : vr;
      const c = flipped ? SIZE - 1 - vc : vc;
      const key = `${r},${c}`;
      const isLight = (r + c) % 2 === 0;

      const sq = document.createElement('div');
      sq.className = `mc-square ${isLight ? 'light' : 'dark'}`;
      sq.dataset.r = String(r);
      sq.dataset.c = String(c);

      if (overlays.lastMoveSet.has(key)) sq.classList.add('last-move');
      if (overlays.selectedSqSet.has(key)) sq.classList.add('selected-sq');
      if (overlays.draftPreviewSet.has(key)) sq.classList.add('draft-preview');
      if (overlays.draftAbsorbSet.has(key)) sq.classList.add('draft-absorb');

      const move = overlays.moveTargetMap.get(key);
      if (move) {
        if (move.armorHit) {
          sq.classList.add('armor-hit-target');
        } else if (move.captures.length > 0) {
          sq.classList.add('crush-target');
        } else {
          sq.classList.add('move-target');
        }
      }

      if (vc === 0) {
        const rank = document.createElement('span');
        rank.className = 'mc-coord rank';
        rank.textContent = String(SIZE - r);
        sq.appendChild(rank);
      }
      if (vr === SIZE - 1) {
        const file = document.createElement('span');
        file.className = 'mc-coord file';
        file.textContent = FILES[c];
        sq.appendChild(file);
      }

      sq.addEventListener('click', () => handleSquareClick(r, c));
      sq.addEventListener('mouseenter', () => {
        if (gameState.phase === 'playing' && selectedPieceId && move) {
          hoverMove = move;
          updateHoverClassesOnly();
        }
      });
      sq.addEventListener('mouseleave', () => {
        if (hoverMove) {
          hoverMove = null;
          updateHoverClassesOnly();
        }
      });

      boardEl.appendChild(sq);
    }
  }

  // 2. Render pieces layer (1×1 and 2×2 Mega pieces)
  piecesLayerEl.innerHTML = '';
  for (const piece of gameState.pieces) {
    const isMega = piece.size === 2;
    const isCracked = isMega && piece.hp < piece.maxHp;

    const el = document.createElement('div');
    el.className = `mc-piece ${piece.color === 'w' ? 'white' : 'black'}`;
    el.dataset.id = piece.id;

    if (isMega) el.classList.add('mega');
    if (isCracked) el.classList.add('cracked');
    if (selectedPieceId === piece.id) el.classList.add('selected');
    if (overlays.crushWarningIds.has(piece.id)) el.classList.add('crush-warning');

    if (gameState.phase === 'draft') {
      if (activeDraftColor && piece.color === activeDraftColor) {
        if (MEGA_ELIGIBLE.has(piece.type)) {
          el.classList.add('draft-eligible');
          el.title = `${PIECE_NAMES_DE[piece.type]} zur 2×2-Mega-Figur entwickeln`;
        } else {
          el.classList.add('locked');
          el.title = 'Dame kann nicht zur Mega-Figur werden';
        }
      } else if (!activeDraftColor && piece.id === gameState.draftPicks[myColor]) {
        el.classList.add('selected');
        el.title = 'Deine gewählte Mega-Figur';
      }
    } else {
      const hpSuffix = isMega ? (piece.type === 'K' ? ' · Mega-König' : ` · Panzerung ${piece.hp}/${piece.maxHp}`) : '';
      el.title = `${colorLabel(piece.color)} ${PIECE_NAMES_DE[piece.type]}${hpSuffix}`;
    }

    // Position (accounting for board flip on 1×1 and 2×2 pieces)
    const topR = isMega ? (flipped ? SIZE - 2 - piece.r : piece.r) : (flipped ? SIZE - 1 - piece.r : piece.r);
    const leftC = isMega ? (flipped ? SIZE - 2 - piece.c : piece.c) : (flipped ? SIZE - 1 - piece.c : piece.c);
    el.style.top = `${topR * 12.5}%`;
    el.style.left = `${leftC * 12.5}%`;

    // SVG icon
    el.innerHTML = pieceSvg(piece.type, piece.color);

    // Mega armor crack SVG overlay & HP badge
    if (isMega) {
      if (isCracked) {
        el.insertAdjacentHTML('beforeend', crackOverlaySvg());
      }
      const badge = document.createElement('span');
      badge.className = `mc-hp-badge${isCracked ? ' cracked' : ''}`;
      badge.textContent = piece.type === 'K' ? 'K' : `${piece.hp}/${piece.maxHp}`;
      el.appendChild(badge);
    }

    el.addEventListener('click', (e) => {
      e.stopPropagation();
      handlePieceClick(piece);
    });

    el.addEventListener('mouseenter', () => {
      if (gameState.phase === 'draft' && activeDraftColor && piece.color === activeDraftColor && MEGA_ELIGIBLE.has(piece.type)) {
        hoverDraftPieceId = piece.id;
        updateHoverClassesOnly();
        return;
      }
      if (gameState.phase === 'playing' && selectedPieceId && piece.color !== gameState.turn) {
        const matchMove = selectedMoves.find((m) => (
          m.targetId === piece.id || m.captures.includes(piece.id)
        ));
        if (matchMove) {
          hoverMove = matchMove;
          updateHoverClassesOnly();
        }
      }
    });

    el.addEventListener('mouseleave', () => {
      if (gameState.phase === 'draft' && hoverDraftPieceId === piece.id) {
        hoverDraftPieceId = null;
        updateHoverClassesOnly();
        return;
      }
      if (hoverMove) {
        hoverMove = null;
        updateHoverClassesOnly();
      }
    });

    piecesLayerEl.appendChild(el);
  }

  // Re-attach still-animating shockwaves on top
  for (const w of existingWaves) {
    piecesLayerEl.appendChild(w);
  }
}

// ---------- Menu & Lobby Event Handlers ----------
btnHost.addEventListener('click', () => {
  getMyName();
  showScreen('host');
});

btnJoin.addEventListener('click', () => {
  getMyName();
  joinErrorEl.classList.add('hidden');
  showScreen('join');
  joinCodeInput.focus();
});

btnSolo.addEventListener('click', () => {
  getMyName();
  showScreen('solo');
});

btnLocal.addEventListener('click', () => {
  closeNet();
  startMatch({
    nextMode: 'local',
    assignedColor: 'w',
    playerNames: { w: 'Weiß', b: 'Schwarz' }
  });
});

// Host color selection -> create room & wait
document.querySelectorAll('#screen-host [data-role]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const rolePref = btn.dataset.role || 'random';
    const myName = getMyName();
    closeNet();

    const code = generateRoomCode();
    hostCodeEl.textContent = code;
    waitStatusEl.textContent = 'Verbinde mit Relays…';
    showScreen('wait');

    net = new MegaNetClient({
      code,
      isHost: true,
      name: myName,
      hostRolePref: rolePref,
      onStatus: (txt) => { waitStatusEl.textContent = txt; },
      onError: (err) => { waitStatusEl.textContent = err; },
      onStart: ({ myColor: assigned, names: playerNames }) => {
        startMatch({ nextMode: 'online', assignedColor: assigned, playerNames });
      },
      onDraftPick: ({ color, pieceId }) => {
        commitDraftPick(color, pieceId, false);
      },
      onMove: (move) => {
        commitMove(move, false);
      },
      onRematch: ({ myColor: assigned, names: playerNames }) => {
        startMatch({ nextMode: 'online', assignedColor: assigned, playerNames });
      },
      onPeerLeave: () => {
        statusBannerEl.className = 'mc-banner danger';
        statusBannerEl.textContent = 'Dein Gegner hat die Partie verlassen.';
      }
    });
  });
});

// Solo AI color selection
document.querySelectorAll('#screen-solo [data-solo-color]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const choice = btn.dataset.soloColor || 'random';
    const assigned = choice === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : choice;
    const myName = getMyName();
    closeNet();
    startMatch({
      nextMode: 'solo',
      assignedColor: assigned,
      playerNames: {
        w: assigned === 'w' ? myName : 'KI',
        b: assigned === 'b' ? myName : 'KI'
      }
    });
  });
});

// Copy code button
copyCodeBtn.addEventListener('click', () => {
  const code = (hostCodeEl.textContent || '').trim();
  if (!code || code === '-----') return;
  if (window.GTMenu?.copyText) {
    window.GTMenu.copyText(code, copyCodeBtn, 'Kopiert!');
  } else if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(code).catch(() => {});
  }
});

// Guest join
function attemptJoin() {
  const code = (joinCodeInput.value || '').trim().toUpperCase();
  if (code.length !== 5) {
    joinErrorEl.textContent = 'Bitte gib einen 5-stelligen Raumcode ein.';
    joinErrorEl.classList.remove('hidden');
    return;
  }
  const myName = getMyName();
  joinErrorEl.textContent = 'Verbinde mit Raum ' + code + '…';
  joinErrorEl.classList.remove('hidden');
  closeNet();

  net = new MegaNetClient({
    code,
    isHost: false,
    name: myName,
    onStatus: (txt) => {
      joinErrorEl.textContent = txt;
      joinErrorEl.classList.remove('hidden');
    },
    onError: (err) => {
      joinErrorEl.textContent = err;
      joinErrorEl.classList.remove('hidden');
    },
    onStart: ({ myColor: assigned, names: playerNames }) => {
      joinErrorEl.classList.add('hidden');
      startMatch({ nextMode: 'online', assignedColor: assigned, playerNames });
    },
    onDraftPick: ({ color, pieceId }) => {
      commitDraftPick(color, pieceId, false);
    },
    onMove: (move) => {
      commitMove(move, false);
    },
    onRematch: ({ myColor: assigned, names: playerNames }) => {
      startMatch({ nextMode: 'online', assignedColor: assigned, playerNames });
    },
    onPeerLeave: () => {
      statusBannerEl.className = 'mc-banner danger';
      statusBannerEl.textContent = 'Dein Gegner hat die Partie verlassen.';
    }
  });
}

joinGoBtn.addEventListener('click', attemptJoin);
joinCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') attemptJoin();
});

// Back / Leave buttons
document.querySelectorAll('[data-back]').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeNet();
    showScreen('menu');
  });
});

document.querySelectorAll('[data-leave]').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeNet();
    endModal.classList.add('hidden');
    showScreen('menu');
  });
});

// In-game controls
btnMute.addEventListener('click', () => {
  const muted = audio.toggleMute();
  btnMute.textContent = muted ? '🔇' : '🔊';
});

function triggerRematch() {
  if (mode === 'online' && net) {
    net.requestRematch();
    return;
  }
  const nextColor = mode === 'solo' ? (myColor === 'w' ? 'b' : 'w') : 'w';
  const myName = getMyName();
  startMatch({
    nextMode: mode,
    assignedColor: nextColor,
    playerNames: mode === 'solo'
      ? { w: nextColor === 'w' ? myName : 'KI', b: nextColor === 'b' ? myName : 'KI' }
      : { w: 'Weiß', b: 'Schwarz' }
  });
}

btnRematch.addEventListener('click', triggerRematch);
endRematch.addEventListener('click', triggerRematch);
endInspect.addEventListener('click', () => {
  endModal.classList.add('hidden');
});
