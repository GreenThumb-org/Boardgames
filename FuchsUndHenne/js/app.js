// Fuchs & Henne – Interactive Wooden SVG Board, Online Multiplayer, Solo AI & Local Pass-and-Play

import {
  ALL_NODES,
  HEN,
  FOX,
  isStallCell,
  areConnected,
  createInitialState,
  countPieces,
  getLegalMoves,
  isCaptureForced,
  applyMove
} from './engine.js';
import { chooseAiMove } from './ai.js';
import { FuchsNetClient, generateRoomCode } from './net.js';
import { FuchsAudio } from './audio.js';

const NS = 'http://www.w3.org/2000/svg';
const PAD = 82;
const STEP = 89;

// ---------- DOM ----------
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
const btnSoloHen = document.getElementById('btn-solo-hen');
const btnSoloFox = document.getElementById('btn-solo-fox');

const hostCodeEl = document.getElementById('host-code');
const copyCodeBtn = document.getElementById('copy-code');
const waitStatusEl = document.getElementById('wait-status');
const joinCodeInput = document.getElementById('join-code');
const joinGoBtn = document.getElementById('join-go');
const joinErrorEl = document.getElementById('join-error');

const boardSvg = document.getElementById('board-svg');
const turnBadge = document.getElementById('turn-badge');
const turnTitle = document.getElementById('turn-title');
const turnSub = document.getElementById('turn-sub');
const statHens = document.getElementById('stat-hens');
const statStall = document.getElementById('stat-stall');
const statCaptured = document.getElementById('stat-captured');
const forceBanner = document.getElementById('force-banner');
const btnMute = document.getElementById('btn-mute');
const btnRematch = document.getElementById('btn-rematch');

const endModal = document.getElementById('end-modal');
const endTitle = document.getElementById('end-title');
const endReason = document.getElementById('end-reason');
const endStats = document.getElementById('end-stats');
const endRematch = document.getElementById('end-rematch');
const endInspect = document.getElementById('end-inspect');

// ---------- State ----------
const audio = new FuchsAudio();
let mode = 'local';       // 'local' | 'ai' | 'online'
let mySide = 'hen';       // 'hen' | 'fox' (for 'ai' and 'online')
let names = { hen: 'Hennen', fox: 'Füchse' };
let gameState = createInitialState();
let selected = null;      // [r, c] | null
let net = null;
let aiTimer = null;

inputName.value = localStorage.getItem('gt_fh_name') || '';

function getMyName() {
  const n = (inputName.value || '').trim() || 'Spieler';
  localStorage.setItem('gt_fh_name', n);
  return n;
}

function showScreen(name) {
  Object.entries(screens).forEach(([k, el]) => el.classList.toggle('active', k === name));
}

function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) el.setAttribute(k, String(v));
  }
  return el;
}

function nodeXY(r, c) {
  return [PAD + c * STEP, PAD + r * STEP];
}

function canLocalAct() {
  if (gameState.winner) return false;
  if (mode === 'local') return true;
  return gameState.turn === mySide;
}

function closeNet() {
  clearTimeout(aiTimer);
  if (net) { net.close(); net = null; }
}

// ---------- Game Start & Turn Flow ----------
function startMatch({ nextMode, side, playerNames }) {
  clearTimeout(aiTimer);
  mode = nextMode;
  mySide = side || 'hen';
  names = playerNames || { hen: 'Hennen', fox: 'Füchse' };
  gameState = createInitialState();
  selected = null;
  endModal.classList.add('hidden');
  showScreen('game');
  render();
  maybeScheduleAi();
}

function commitMove(move, broadcast = true) {
  const next = applyMove(gameState, move);
  if (!next) return false;

  const wasJump = Boolean(next.lastMove && next.lastMove.jumped);
  gameState = next;
  selected = gameState.chainFox ? gameState.chainFox.slice() : null;

  if (gameState.winner) {
    audio.playWin();
  } else if (wasJump) {
    audio.playCapture();
  } else {
    audio.playStep();
  }

  if (broadcast && mode === 'online' && net) {
    net.sendMove(move);
  }

  render();

  if (gameState.winner) {
    showEndModal();
  } else {
    maybeScheduleAi();
  }
  return true;
}

function maybeScheduleAi() {
  clearTimeout(aiTimer);
  if (mode !== 'ai' || gameState.winner) return;
  if (gameState.turn === mySide) return;

  const delay = gameState.chainFox ? 420 : 520;
  aiTimer = setTimeout(() => {
    if (mode !== 'ai' || gameState.winner || gameState.turn === mySide) return;
    const move = chooseAiMove(gameState, 3);
    if (move) commitMove(move, false);
  }, delay);
}

function showEndModal() {
  const counts = countPieces(gameState.board);
  endTitle.textContent = gameState.winner === 'hen'
    ? `${names.hen} (Hennen) gewinnen!`
    : `${names.fox} (Füchse) gewinnen!`;
  endReason.textContent = gameState.winReason;
  endStats.textContent = `Züge: ${gameState.moveCount} · Hennen im Stall: ${counts.hensInStall}/9 · Geschlagene Hennen: ${gameState.capturedHens}`;
  endModal.classList.remove('hidden');
}

// ---------- Click Interaction ----------
function handleNodeClick(r, c) {
  if (!canLocalAct()) return;

  const legal = getLegalMoves(gameState);

  // 1. If a piece is selected and clicking a valid destination -> execute move!
  if (selected) {
    const destMove = legal.find(
      (m) => m.from[0] === selected[0] && m.from[1] === selected[1] && m.to[0] === r && m.to[1] === c
    );
    if (destMove) {
      commitMove(destMove, true);
      return;
    }
  }

  // 2. If mid-multi-jump chain, only the chainFox can be selected
  if (gameState.chainFox) {
    selected = gameState.chainFox.slice();
    render();
    return;
  }

  // 3. Select one of the current side's movable pieces
  const hasMoves = legal.some((m) => m.from[0] === r && m.from[1] === c);
  if (hasMoves) {
    selected = [r, c];
    render();
    return;
  }

  // Clicking elsewhere clears selection
  if (selected) {
    selected = null;
    render();
  }
}

// ---------- Classic Wooden SVG Board Renderer ----------
function drawWoodCrossPath() {
  // Outer bevel path of the 7x7 cross shape
  const m = 34;
  const x0 = PAD - m;
  const x2 = PAD + 2 * STEP - m;
  const x4 = PAD + 4 * STEP + m;
  const x6 = PAD + 6 * STEP + m;
  const y0 = PAD - m;
  const y2 = PAD + 2 * STEP - m;
  const y4 = PAD + 4 * STEP + m;
  const y6 = PAD + 6 * STEP + m;

  return `M ${x2} ${y0} H ${x4} V ${y2} H ${x6} V ${y4} H ${x4} V ${y6} H ${x2} V ${y4} H ${x0} V ${y2} H ${x2} Z`;
}

function buildFoxToken(cx, cy, isSelected, isForced) {
  const g = svgEl('g', { class: 'fh-piece', transform: `translate(${cx} ${cy})` });

  if (isForced) {
    g.appendChild(svgEl('circle', {
      r: 32, fill: 'none', stroke: '#fbbf24', 'stroke-width': 4, class: 'fh-pulse-ring'
    }));
  }
  if (isSelected) {
    g.appendChild(svgEl('circle', {
      r: 31, fill: 'none', stroke: '#fef08a', 'stroke-width': 4
    }));
  }

  // Carved wooden disc shadow & body
  g.appendChild(svgEl('circle', { cy: 4, r: 26, fill: 'rgba(28, 12, 4, 0.36)' }));
  g.appendChild(svgEl('circle', { r: 26, fill: 'url(#foxGrad)', stroke: '#6c240c', 'stroke-width': 2.5 }));
  g.appendChild(svgEl('circle', { r: 21, fill: 'none', stroke: 'rgba(255, 224, 190, 0.45)', 'stroke-width': 1.4 }));

  // Minimalist carved Fox head silhouette
  g.appendChild(svgEl('path', {
    d: 'M -13 -12 L -5 -3 L 5 -3 L 13 -12 L 12 3 L 0 13 L -12 3 Z',
    fill: '#fff3e2'
  }));
  // Inner ears & nose
  g.appendChild(svgEl('polygon', { points: '-10,-9 -6,-4 -10,-2', fill: '#b83f18' }));
  g.appendChild(svgEl('polygon', { points: '10,-9 6,-4 10,-2', fill: '#b83f18' }));
  g.appendChild(svgEl('circle', { cx: -5, cy: 1.5, r: 2, fill: '#3d1709' }));
  g.appendChild(svgEl('circle', { cx: 5, cy: 1.5, r: 2, fill: '#3d1709' }));
  g.appendChild(svgEl('polygon', { points: '-3,8 3,8 0,12', fill: '#3d1709' }));

  return g;
}

function buildHenToken(cx, cy, isSelected, inStall) {
  const g = svgEl('g', { class: 'fh-piece', transform: `translate(${cx} ${cy})` });

  if (isSelected) {
    g.appendChild(svgEl('circle', {
      r: 28, fill: 'none', stroke: '#cde291', 'stroke-width': 4
    }));
  }

  // Carved ivory/wood token
  g.appendChild(svgEl('circle', { cy: 3.5, r: 22.5, fill: 'rgba(28, 12, 4, 0.32)' }));
  g.appendChild(svgEl('circle', {
    r: 22.5,
    fill: inStall ? 'url(#henStallGrad)' : 'url(#henGrad)',
    stroke: inStall ? '#7c5d22' : '#7b5b37',
    'stroke-width': 2.2
  }));
  g.appendChild(svgEl('circle', { r: 18, fill: 'none', stroke: 'rgba(255,255,255,0.55)', 'stroke-width': 1.2 }));

  // Minimalist Hen silhouette (body + comb + beak)
  g.appendChild(svgEl('path', {
    d: 'M -11 4 C -11 -3 -5 -6 -1 -6 C 1 -10 5 -11 8 -8 C 10 -6 10 -3 8 -1 C 10 2 9 9 2 10 L -6 10 C -10 10 -12 7 -11 4 Z',
    fill: '#6c4623'
  }));
  // Little red comb & beak
  g.appendChild(svgEl('path', { d: 'M 2 -10 Q 5 -15 8 -10', fill: 'none', stroke: '#c93c28', 'stroke-width': 2.6, 'stroke-linecap': 'round' }));
  g.appendChild(svgEl('polygon', { points: '9,-6 14,-4 9,-2', fill: '#d98a2b' }));
  g.appendChild(svgEl('circle', { cx: 6, cy: -5.5, r: 1.3, fill: '#fff8ec' }));

  return g;
}

function render() {
  const counts = countPieces(gameState.board);
  statHens.textContent = String(counts.hens);
  statStall.textContent = `${counts.hensInStall} / 9`;
  statCaptured.textContent = String(gameState.capturedHens);

  const forced = isCaptureForced(gameState);
  forceBanner.classList.toggle('hidden', !forced);
  if (forced) {
    forceBanner.textContent = gameState.chainFox
      ? 'Mehrfachsprung! Der Fuchs muss weiterschlagen!'
      : 'Schlagzwang! Ein Fuchs muss eine Henne überspringen.';
  }

  // Auto-select single forced Fox on local turn for effortless UX
  const legal = getLegalMoves(gameState);
  if (canLocalAct() && !selected && gameState.turn === 'fox' && forced) {
    const uniqueFroms = new Set(legal.map((m) => `${m.from[0]},${m.from[1]}`));
    if (uniqueFroms.size === 1) {
      selected = legal[0].from.slice();
    }
  }

  // Turn HUD
  turnBadge.className = `fh-turn-dot ${gameState.turn}`;
  if (gameState.winner) {
    turnTitle.textContent = gameState.winner === 'hen' ? 'Hennen gewinnen!' : 'Füchse gewinnen!';
    turnSub.textContent = gameState.winReason;
  } else {
    const activeName = gameState.turn === 'hen' ? names.hen : names.fox;
    const roleWord = gameState.turn === 'hen' ? 'Hennen' : 'Füchse';
    turnTitle.textContent = `${activeName} (${roleWord}) am Zug`;
    if (mode === 'ai' && gameState.turn !== mySide) {
      turnSub.textContent = 'KI überlegt…';
    } else if (mode === 'online' && gameState.turn !== mySide) {
      turnSub.textContent = 'Warte auf Zug des Gegners…';
    } else {
      turnSub.textContent = selected ? 'Ziel-Feld anklicken' : (gameState.turn === 'hen' ? 'Wähle eine Henne' : 'Wähle einen Fuchs');
    }
  }

  // Build SVG Board
  const frag = document.createDocumentFragment();

  // Defs (warm wood & piece gradients)
  const defs = svgEl('defs');
  defs.innerHTML = `
    <linearGradient id="woodFrame" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#7c4e24"/>
      <stop offset="100%" stop-color="#4e2d13"/>
    </linearGradient>
    <linearGradient id="woodSurface" x1="0%" y1="0%" x2="80%" y2="100%">
      <stop offset="0%" stop-color="#d8aa6e"/>
      <stop offset="50%" stop-color="#c38f52"/>
      <stop offset="100%" stop-color="#aa753b"/>
    </linearGradient>
    <linearGradient id="stallFill" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="rgba(255, 232, 163, 0.38)"/>
      <stop offset="100%" stop-color="rgba(218, 165, 72, 0.22)"/>
    </linearGradient>
    <radialGradient id="foxGrad" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#f07e44"/>
      <stop offset="65%" stop-color="#d25320"/>
      <stop offset="100%" stop-color="#9e3610"/>
    </radialGradient>
    <radialGradient id="henGrad" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#fffdf7"/>
      <stop offset="65%" stop-color="#f1dfc0"/>
      <stop offset="100%" stop-color="#d4b483"/>
    </radialGradient>
    <radialGradient id="henStallGrad" cx="35%" cy="30%" r="70%">
      <stop offset="0%" stop-color="#fff9db"/>
      <stop offset="65%" stop-color="#f2d68a"/>
      <stop offset="100%" stop-color="#cfa64f"/>
    </radialGradient>
  `;
  frag.appendChild(defs);

  // Outer walnut border + warm wooden cross surface
  const crossPath = drawWoodCrossPath();
  frag.appendChild(svgEl('path', {
    d: crossPath,
    fill: 'url(#woodFrame)',
    stroke: '#3a200c',
    'stroke-width': 14,
    'stroke-linejoin': 'round'
  }));
  frag.appendChild(svgEl('path', {
    d: crossPath,
    fill: 'url(#woodSurface)',
    stroke: '#5e3818',
    'stroke-width': 3,
    'stroke-linejoin': 'round'
  }));

  // Upper 3x3 Hühnerstall Zone Highlight
  const [sx0, sy0] = nodeXY(0, 2);
  const [sx1, sy1] = nodeXY(2, 4);
  frag.appendChild(svgEl('rect', {
    x: sx0 - 28,
    y: sy0 - 28,
    width: (sx1 - sx0) + 56,
    height: (sy1 - sy0) + 56,
    rx: 16,
    fill: 'url(#stallFill)',
    stroke: '#784819',
    'stroke-width': 2.5,
    'stroke-dasharray': '7 5'
  }));
  const stallLabel = svgEl('text', {
    x: (sx0 + sx1) / 2,
    y: sy0 - 36,
    'text-anchor': 'middle',
    fill: '#4d2b0e',
    'font-size': 13,
    'font-weight': 800,
    'letter-spacing': '0.12em'
  });
  stallLabel.textContent = 'HÜHNERSTALL (9)';
  frag.appendChild(stallLabel);

  // Engraved board lines
  const linesGroup = svgEl('g', { stroke: '#5c3617', 'stroke-width': 3.5, 'stroke-linecap': 'round' });
  const drawnEdges = new Set();
  for (const [r, c] of ALL_NODES) {
    const [x1, y1] = nodeXY(r, c);
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        if (dr === 0 && dc === 0) continue;
        const nr = r + dr, nc = c + dc;
        if (!areConnected(r, c, nr, nc)) continue;
        const a = `${r},${c}`, b = `${nr},${nc}`;
        const ek = a < b ? `${a}-${b}` : `${b}-${a}`;
        if (drawnEdges.has(ek)) continue;
        drawnEdges.add(ek);
        const [x2, y2] = nodeXY(nr, nc);
        linesGroup.appendChild(svgEl('line', { x1, y1, x2, y2 }));
      }
    }
  }
  frag.appendChild(linesGroup);

  // Last move trail
  if (gameState.lastMove) {
    const [fx, fy] = nodeXY(gameState.lastMove.from[0], gameState.lastMove.from[1]);
    const [tx, ty] = nodeXY(gameState.lastMove.to[0], gameState.lastMove.to[1]);
    frag.appendChild(svgEl('line', {
      x1: fx, y1: fy, x2: tx, y2: ty,
      stroke: gameState.lastMove.jumped ? 'rgba(220, 64, 32, 0.55)' : 'rgba(255, 245, 200, 0.5)',
      'stroke-width': 9,
      'stroke-linecap': 'round'
    }));
  }

  // Node sockets
  for (const [r, c] of ALL_NODES) {
    const [cx, cy] = nodeXY(r, c);
    frag.appendChild(svgEl('circle', {
      cx, cy, r: 9.5,
      fill: isStallCell(r, c) ? '#8f5d28' : '#744821',
      stroke: '#4f2f14',
      'stroke-width': 1.8
    }));
  }

  // Legal targets for currently selected piece
  const selectedMoves = (selected && canLocalAct())
    ? legal.filter((m) => m.from[0] === selected[0] && m.from[1] === selected[1])
    : [];

  for (const m of selectedMoves) {
    const [tx, ty] = nodeXY(m.to[0], m.to[1]);
    const dot = svgEl('circle', {
      cx: tx, cy: ty, r: m.isJump ? 18 : 15,
      fill: m.isJump ? 'rgba(239, 68, 68, 0.34)' : 'rgba(110, 231, 183, 0.36)',
      stroke: m.isJump ? '#fca5a5' : '#6ee7b7',
      'stroke-width': 3.2,
      class: 'fh-target-dot'
    });
    dot.addEventListener('click', () => handleNodeClick(m.to[0], m.to[1]));
    frag.appendChild(dot);
  }

  // Movable forced-capture Fox positions
  const forcedFoxKeys = new Set(
    (forced && canLocalAct()) ? legal.map((m) => `${m.from[0]},${m.from[1]}`) : []
  );

  // Pieces + invisible larger click targets on every node
  for (const [r, c] of ALL_NODES) {
    const [cx, cy] = nodeXY(r, c);
    const piece = gameState.board[r][c];
    const isSel = Boolean(selected && selected[0] === r && selected[1] === c);

    if (piece === FOX) {
      const tok = buildFoxToken(cx, cy, isSel, forcedFoxKeys.has(`${r},${c}`));
      tok.addEventListener('click', () => handleNodeClick(r, c));
      frag.appendChild(tok);
    } else if (piece === HEN) {
      const tok = buildHenToken(cx, cy, isSel, isStallCell(r, c));
      tok.addEventListener('click', () => handleNodeClick(r, c));
      frag.appendChild(tok);
    } else {
      const hit = svgEl('circle', { cx, cy, r: 28, fill: 'transparent', class: 'fh-node-hit' });
      hit.addEventListener('click', () => handleNodeClick(r, c));
      frag.appendChild(hit);
    }
  }

  boardSvg.replaceChildren(frag);
}

// ---------- Menu & Networking Events ----------
btnHost.addEventListener('click', () => showScreen('host'));
btnJoin.addEventListener('click', () => {
  joinErrorEl.classList.add('hidden');
  showScreen('join');
  joinCodeInput.focus();
});
btnSolo.addEventListener('click', () => showScreen('solo'));
btnLocal.addEventListener('click', () => {
  closeNet();
  startMatch({ nextMode: 'local', side: 'hen', playerNames: { hen: 'Spieler 1', fox: 'Spieler 2' } });
});

btnSoloHen.addEventListener('click', () => {
  closeNet();
  startMatch({ nextMode: 'ai', side: 'hen', playerNames: { hen: getMyName(), fox: 'Fuchs-KI' } });
});
btnSoloFox.addEventListener('click', () => {
  closeNet();
  startMatch({ nextMode: 'ai', side: 'fox', playerNames: { hen: 'Hennen-KI', fox: getMyName() } });
});

// Host role selection -> create room
document.querySelectorAll('#screen-host [data-role]').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeNet();
    const rolePref = btn.dataset.role || 'random';
    const code = generateRoomCode();
    hostCodeEl.textContent = code;
    waitStatusEl.textContent = 'Verbinde mit Relays…';
    showScreen('wait');

    net = new FuchsNetClient({
      code,
      isHost: true,
      name: getMyName(),
      rolePref,
      onStatus: (s) => { waitStatusEl.textContent = s; },
      onError: (err) => {
        waitStatusEl.textContent = err;
      },
      onStart: ({ mySide: assigned, names: n }) => {
        startMatch({ nextMode: 'online', side: assigned, playerNames: n });
      },
      onMove: (move) => commitMove(move, false),
      onRematch: ({ mySide: assigned, names: n }) => {
        startMatch({ nextMode: 'online', side: assigned, playerNames: n });
      },
      onPeerLeave: () => {
        turnSub.textContent = 'Gegner hat den Raum verlassen.';
      }
    });
  });
});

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

  net = new FuchsNetClient({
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
    onStart: ({ mySide: assigned, names: n }) => {
      joinGoBtn.disabled = false;
      startMatch({ nextMode: 'online', side: assigned, playerNames: n });
    },
    onMove: (move) => commitMove(move, false),
    onRematch: ({ mySide: assigned, names: n }) => {
      startMatch({ nextMode: 'online', side: assigned, playerNames: n });
    },
    onPeerLeave: () => {
      turnSub.textContent = 'Gegner hat den Raum verlassen.';
    }
  });
});

joinCodeInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') joinGoBtn.click();
});

copyCodeBtn.addEventListener('click', () => {
  const txt = hostCodeEl.textContent;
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
  b.addEventListener('click', () => {
    closeNet();
    endModal.classList.add('hidden');
    joinGoBtn.disabled = false;
    showScreen('menu');
  });
});

function triggerRematch() {
  endModal.classList.add('hidden');
  if (mode === 'online' && net) {
    net.requestRematch();
  } else {
    startMatch({ nextMode: mode, side: mySide, playerNames: names });
  }
}

btnRematch.addEventListener('click', triggerRematch);
endRematch.addEventListener('click', triggerRematch);
endInspect.addEventListener('click', () => endModal.classList.add('hidden'));
btnMute.addEventListener('click', () => {
  btnMute.textContent = audio.toggleMute() ? '🔇' : '🔊';
});
