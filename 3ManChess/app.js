/* 3-Man Chess – UI, rundes SVG-Schachbrett & 3-Spieler-Online-Synchronisation */
(function () {
  'use strict';

  const E = window.ThreeManChessEngine;
  const Net = window.ThreeManChessNet;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const PIECE_GLYPH = {
    k: '\u265A\uFE0E',
    q: '\u265B\uFE0E',
    r: '\u265C\uFE0E',
    b: '\u265D\uFE0E',
    n: '\u265E\uFE0E',
    p: '\u265F\uFE0E'
  };

  const R_OUT = 312;
  const R_IN = 72;
  const RING_W = (R_OUT - R_IN) / E.RANKS; // 40px pro Ring

  const $ = id => document.getElementById(id);

  // Screens
  const screens = {
    menu: $('screen-menu'),
    host: $('screen-host'),
    wait: $('screen-wait'),
    join: $('screen-join'),
    game: $('screen-game')
  };

  // UI Elemente
  const boardSvg = $('board-svg');
  const turnText = $('turn-text');
  const countsEl = $('counts');
  const noticeEl = $('notice');
  const roleText = $('role-text');
  const turnBadge = $('turn-badge');
  const historyList = $('history-list');
  const historyEmpty = $('history-empty');
  const btnResign = $('btn-resign');
  const btnRematch = $('btn-rematch');

  const promoModal = $('promo-modal');
  const endModal = $('end-modal');
  const endTitle = $('end-title');
  const endReason = $('end-reason');
  const endCounts = $('end-counts');
  const endRematch = $('end-rematch');

  // Verbindungs- & Spielzustand
  let netClient = null;
  let isHost = false;
  let localMode = false;
  let hostRoleChoice = 'random';
  let roomCode = '';
  let sessionId = '';
  let roundSeq = 0;
  let mySide = 0; // 0=Weiß, 1=Grau, 2=Schwarz
  let guests = []; // Host-Liste der verbundenen Gäste: [{ id, relayId }]
  let rolesMap = null; // { [clientId]: 0|1|2 }

  let state = null;
  let selected = null; // { r, f }
  let legalMoves = [];
  let pendingPromo = null;
  let appliedSeq = 0;
  let moveLog = []; // Liste der ausgeführten Züge für Resync: [{ type:'move'|'resign', ... }]
  let endShown = false;

  function showScreen(name) {
    Object.keys(screens).forEach(k => {
      screens[k].classList.toggle('active', k === name);
    });
  }

  function randomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function randomId(len) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    }
    return el;
  }

  // Winkel für File f (in Radiant).
  // Spieler 0 (f=0..7) sitzt unten (150° bis 30°, f steigt gegen den Uhrzeigersinn, also links->rechts).
  // Durch Rotation um viewOffset * 120° sitzt der eigene Spieler immer unten.
  function fileAngles(f, viewSide) {
    const step = (2 * Math.PI) / E.FILES;
    const baseDeg = 150 + viewSide * 120;
    const a0 = (baseDeg * Math.PI) / 180 - f * step;
    const a1 = a0 - step;
    return { a0, a1, mid: (a0 + a1) / 2 };
  }

  function polar(r, angle) {
    return {
      x: r * Math.cos(angle),
      y: r * Math.sin(angle)
    };
  }

  function sectorPath(rInner, rOuter, a0, a1) {
    const p1 = polar(rOuter, a0);
    const p2 = polar(rOuter, a1);
    const p3 = polar(rInner, a1);
    const p4 = polar(rInner, a0);
    // a1 < a0 -> sweepFlag 0 für äußeren Bogen (gegen Uhrzeigersinn in SVG), 1 für inneren Bogen
    return [
      `M ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`,
      `A ${rOuter} ${rOuter} 0 0 0 ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`,
      `L ${p3.x.toFixed(2)} ${p3.y.toFixed(2)}`,
      `A ${rInner} ${rInner} 0 0 1 ${p4.x.toFixed(2)} ${p4.y.toFixed(2)}`,
      'Z'
    ].join(' ');
  }

  function renderBoard() {
    if (!state) return;
    const viewSide = localMode ? 0 : mySide;
    boardSvg.innerHTML = '';

    // Hintergrundring
    boardSvg.appendChild(svgEl('circle', {
      cx: 0, cy: 0, r: R_OUT + 22,
      fill: '#0b1610', stroke: '#2a4435', 'stroke-width': 2
    }));

    // Offenes Zentrum (Void) mit Rosetten-Hilfslinien
    const voidGroup = svgEl('g', { class: 'center-void' });
    voidGroup.appendChild(svgEl('circle', {
      cx: 0, cy: 0, r: R_IN,
      fill: '#0d1912', stroke: '#2a4435', 'stroke-width': 1.5
    }));

    // Orthogonale & diagonale Hilfslinien durch das Zentrum
    for (let f = 0; f < 12; f++) {
      const ang1 = fileAngles(f, viewSide).mid;
      const ang2 = fileAngles((f + 12) % 24, viewSide).mid;
      const p1 = polar(R_IN, ang1);
      const p2 = polar(R_IN, ang2);
      voidGroup.appendChild(svgEl('line', {
        x1: p1.x.toFixed(1), y1: p1.y.toFixed(1),
        x2: p2.x.toFixed(1), y2: p2.y.toFixed(1),
        stroke: 'rgba(155, 179, 164, 0.16)', 'stroke-width': 1
      }));
    }
    for (let f = 0; f < 24; f++) {
      const ang1 = fileAngles(f, viewSide).mid;
      const ang2 = fileAngles((f + 10) % 24, viewSide).mid;
      const p1 = polar(R_IN, ang1);
      const p2 = polar(R_IN, ang2);
      const midAngle = (ang1 + ang2) / 2;
      const ctrl = polar(18, midAngle);
      voidGroup.appendChild(svgEl('path', {
        d: `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} Q ${ctrl.x.toFixed(1)} ${ctrl.y.toFixed(1)} ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`,
        fill: 'none', stroke: 'rgba(228, 185, 74, 0.14)', 'stroke-width': 1
      }));
    }
    boardSvg.appendChild(voidGroup);

    const legalMap = new Map();
    for (const m of legalMoves) {
      legalMap.set(m.toR * E.FILES + m.toF, m);
    }

    // Felder zeichnen
    const cellsGroup = svgEl('g');
    const overlaysGroup = svgEl('g', { 'pointer-events': 'none' });
    const piecesGroup = svgEl('g', { 'pointer-events': 'none' });

    for (let r = 0; r < E.RANKS; r++) {
      const rOuter = R_OUT - r * RING_W;
      const rInner = rOuter - RING_W;
      const rMid = (rOuter + rInner) / 2;

      for (let f = 0; f < E.FILES; f++) {
        const { a0, a1, mid } = fileAngles(f, viewSide);
        const isLight = (r + f) % 2 === 1;
        const d = sectorPath(rInner, rOuter, a0, a1);

        const cell = svgEl('path', {
          d,
          class: `sector ${isLight ? 'light' : 'dark'}`
        });

        cell.addEventListener('click', () => onSquareClick(r, f));
        cellsGroup.appendChild(cell);

        // Letzter Zug Highlight
        if (state.lastMove && (
          (state.lastMove.fromR === r && state.lastMove.fromF === f) ||
          (state.lastMove.toR === r && state.lastMove.toF === f)
        )) {
          overlaysGroup.appendChild(svgEl('path', { d, class: 'sector-last' }));
        }

        // Ausgewähltes Feld
        if (selected && selected.r === r && selected.f === f) {
          overlaysGroup.appendChild(svgEl('path', { d, class: 'sector-selected' }));
        }

        const piece = state.board[r][f];
        // König im Schach hervorheben
        if (piece && piece.type === 'k' && state.inCheck[piece.owner]) {
          overlaysGroup.appendChild(svgEl('path', { d, class: 'sector-check' }));
        }

        // Erlaubte Ziel-Markierung
        const moveOption = legalMap.get(r * E.FILES + f);
        if (moveOption) {
          const center = polar(rMid, mid);
          if (moveOption.capture || moveOption.enPassantCapture) {
            overlaysGroup.appendChild(svgEl('circle', {
              cx: center.x.toFixed(1), cy: center.y.toFixed(1), r: 15,
              class: 'move-capture'
            }));
          } else {
            overlaysGroup.appendChild(svgEl('circle', {
              cx: center.x.toFixed(1), cy: center.y.toFixed(1), r: 6.5,
              class: 'move-dot'
            }));
          }
        }

        // Figur zeichnen
        if (piece) {
          const center = polar(rMid, mid);
          const ownerClass = piece.owner === 0 ? 'p-white' : (piece.owner === 1 ? 'p-gray' : 'p-black');
          const txt = svgEl('text', {
            x: center.x.toFixed(1),
            y: (center.y + 1).toFixed(1),
            'text-anchor': 'middle',
            'dominant-baseline': 'central',
            class: `svg-piece ${ownerClass}`
          });
          txt.textContent = PIECE_GLYPH[piece.type];
          piecesGroup.appendChild(txt);
        }
      }
    }

    boardSvg.appendChild(cellsGroup);
    boardSvg.appendChild(overlaysGroup);

    // Gräben (Moats) und Bäche (Creeks) zeichnen
    const bordersGroup = svgEl('g', { 'pointer-events': 'none' });
    E.MOAT_PAIRS.forEach(([f1, f2], idx) => {
      // Grenze zwischen f1 und f2 ist a1 von f1 (bzw. a0 von f2)
      const boundaryAng = fileAngles(f1, viewSide).a1;
      const bridged = state.moatsBridged[idx];

      // Graben auf Rang 1 (r = 0 -> R_OUT bis R_OUT - RING_W)
      const mOut = polar(R_OUT, boundaryAng);
      const mIn = polar(R_OUT - RING_W, boundaryAng);
      bordersGroup.appendChild(svgEl('line', {
        x1: mOut.x.toFixed(1), y1: mOut.y.toFixed(1),
        x2: mIn.x.toFixed(1), y2: mIn.y.toFixed(1),
        class: bridged ? 'moat-bridged' : 'moat-closed'
      }));

      // Bach (Creek) auf Rang 2 & 3 (r = 1 & 2 -> R_OUT - RING_W bis R_OUT - 3*RING_W)
      const cOut = polar(R_OUT - RING_W, boundaryAng);
      const cIn = polar(R_OUT - 3 * RING_W, boundaryAng);
      bordersGroup.appendChild(svgEl('line', {
        x1: cOut.x.toFixed(1), y1: cOut.y.toFixed(1),
        x2: cIn.x.toFixed(1), y2: cIn.y.toFixed(1),
        class: 'creek-line'
      }));
    });
    boardSvg.appendChild(bordersGroup);

    // Außenbeschriftung A..X
    const labelsGroup = svgEl('g', { 'pointer-events': 'none' });
    for (let f = 0; f < E.FILES; f++) {
      const { mid } = fileAngles(f, viewSide);
      const pos = polar(R_OUT + 12, mid);
      const lbl = svgEl('text', {
        x: pos.x.toFixed(1), y: pos.y.toFixed(1),
        'text-anchor': 'middle', 'dominant-baseline': 'central',
        class: 'rim-label'
      });
      lbl.textContent = E.FILE_LABELS[f];
      labelsGroup.appendChild(lbl);
    }
    boardSvg.appendChild(labelsGroup);
    boardSvg.appendChild(piecesGroup);
  }

  function renderStatus() {
    if (!state) return;
    const isOver = state.winner !== null || state.draw;
    const activeTurnName = E.PLAYER_NAMES[state.turn];
    const isMyTurn = !isOver && (localMode || state.turn === mySide);

    turnText.className = 'turn' + (isOver ? ' over' : isMyTurn ? ' mine' : '');
    if (isOver) {
      turnText.textContent = state.draw ? 'Unentschieden!' : `${E.PLAYER_NAMES[state.winner]} gewinnt!`;
    } else if (localMode) {
      turnText.textContent = `${activeTurnName} ist am Zug`;
    } else {
      turnText.textContent = isMyTurn ? 'Du bist am Zug' : `${activeTurnName} ist am Zug`;
    }

    // Spielerstatus (Aktiv / Schach / Ausgeschieden)
    const statusParts = E.PLAYERS.map(p => {
      if (state.eliminated[p]) return `${E.PLAYER_NAMES[p]}: ✕`;
      if (state.inCheck[p]) return `${E.PLAYER_NAMES[p]}: Schach!`;
      return `${E.PLAYER_NAMES[p]}: Aktiv`;
    });
    countsEl.textContent = statusParts.join(' · ');

    if (localMode) {
      roleText.textContent = 'Lokaler Modus (3 Spieler)';
    } else {
      roleText.textContent = `Deine Farbe: ${E.PLAYER_NAMES[mySide]}`;
    }

    turnBadge.textContent = `Runde ${state.fullmoveNumber}`;

    if (!isOver && state.inCheck[state.turn]) {
      noticeEl.textContent = `${E.PLAYER_NAMES[state.turn]} steht im Schach!`;
    } else if (!isOver && !noticeEl.dataset.keep) {
      noticeEl.textContent = '';
    }

    btnResign.hidden = isOver || (!localMode && state.eliminated[mySide]);
    btnRematch.hidden = !(isOver && (localMode || isHost));
    endRematch.hidden = !(isOver && (localMode || isHost));

    if (isOver && !endShown) {
      endShown = true;
      endTitle.textContent = state.draw ? 'Unentschieden' : `${E.PLAYER_NAMES[state.winner]} gewinnt!`;
      endReason.textContent = state.endReason || 'Partie beendet.';
      endCounts.textContent = `Gespielte Züge: ${state.moveHistory.length}`;
      endModal.hidden = false;
    }
  }

  function renderHistory() {
    if (!state) return;
    historyList.innerHTML = '';
    const hist = state.moveHistory;
    historyEmpty.hidden = hist.length > 0;

    hist.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'history-item';

      const num = document.createElement('span');
      num.className = 'history-num';
      num.textContent = `${idx + 1}.`;

      const side = document.createElement('span');
      const sideCls = item.owner === 0 ? 'white' : (item.owner === 1 ? 'gray' : 'black');
      side.className = `history-side ${sideCls}`;
      side.textContent = E.PLAYER_NAMES[item.owner];

      const mv = document.createElement('span');
      mv.className = 'history-move';
      mv.textContent = item.notation;

      li.append(num, side, mv);
      historyList.appendChild(li);
    });

    historyList.scrollTop = historyList.scrollHeight;
  }

  function refreshAll() {
    renderBoard();
    renderStatus();
    renderHistory();
  }

  function onSquareClick(r, f) {
    if (!state || state.winner !== null || state.draw) return;
    if (!localMode && state.turn !== mySide) return;
    if (pendingPromo) return;

    const clickedMove = legalMoves.find(m => m.toR === r && m.toF === f);
    if (clickedMove) {
      if (clickedMove.needsPromo) {
        pendingPromo = { fromR: clickedMove.fromR, fromF: clickedMove.fromF, toR: clickedMove.toR, toF: clickedMove.toF };
        promoModal.hidden = false;
        return;
      }
      executeLocalMove({
        fromR: clickedMove.fromR,
        fromF: clickedMove.fromF,
        toR: clickedMove.toR,
        toF: clickedMove.toF
      });
      return;
    }

    const piece = state.board[r][f];
    if (piece && piece.owner === state.turn) {
      if (selected && selected.r === r && selected.f === f) {
        selected = null;
        legalMoves = [];
      } else {
        selected = { r, f };
        legalMoves = E.getLegalMovesForSquare(state, r, f);
      }
      renderBoard();
    } else {
      selected = null;
      legalMoves = [];
      renderBoard();
    }
  }

  function executeLocalMove(moveData) {
    const res = E.applyMove(state, moveData);
    if (!res.ok) return;
    state = res.state;
    selected = null;
    legalMoves = [];
    delete noticeEl.dataset.keep;

    if (!localMode && netClient) {
      appliedSeq++;
      const entry = { type: 'move', move: moveData };
      moveLog.push(entry);
      netClient.send({
        type: 'move',
        sessionId,
        roundSeq,
        seq: appliedSeq,
        move: moveData
      });
    }

    refreshAll();
  }

  function applyRemoteEntry(entry) {
    if (entry.type === 'move') {
      const res = E.applyMove(state, entry.move);
      if (res.ok) {
        state = res.state;
        return true;
      }
    } else if (entry.type === 'resign') {
      const res = E.resignPlayer(state, entry.owner);
      if (res.ok) {
        state = res.state;
        return true;
      }
    }
    return false;
  }

  // ---------- Online Multiplayer ----------
  function startNewRoundAsHost() {
    roundSeq++;
    sessionId = sessionId || randomId(8);
    const colors = [0, 1, 2];
    if (hostRoleChoice === 'random') {
      for (let i = colors.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [colors[i], colors[j]] = [colors[j], colors[i]];
      }
    } else {
      const hc = Number(hostRoleChoice);
      const rest = colors.filter(c => c !== hc);
      if (Math.random() < 0.5) [rest[0], rest[1]] = [rest[1], rest[0]];
      colors[0] = hc;
      colors[1] = rest[0];
      colors[2] = rest[1];
    }

    rolesMap = {};
    rolesMap[netClient.myId] = colors[0];
    rolesMap[guests[0].id] = colors[1];
    rolesMap[guests[1].id] = colors[2];

    mySide = colors[0];
    beginMatch();

    netClient.send({
      type: 'start',
      sessionId,
      roundSeq,
      roles: rolesMap
    });
  }

  function beginMatch() {
    state = E.newGame();
    selected = null;
    legalMoves = [];
    pendingPromo = null;
    appliedSeq = 0;
    moveLog = [];
    endShown = false;
    endModal.hidden = true;
    promoModal.hidden = true;
    delete noticeEl.dataset.keep;
    noticeEl.textContent = '';
    showScreen('game');
    refreshAll();
  }

  function updateWaitSlots() {
    const s2 = $('slot-2');
    const s3 = $('slot-3');
    if (guests.length >= 1) {
      s2.classList.add('filled');
      s2.innerHTML = '<span class="dot"></span>Spieler 2 (verbunden)';
    } else {
      s2.classList.remove('filled');
      s2.innerHTML = '<span class="dot"></span>Spieler 2 (wartet…)';
    }
    if (guests.length >= 2) {
      s3.classList.add('filled');
      s3.innerHTML = '<span class="dot"></span>Spieler 3 (verbunden)';
    } else {
      s3.classList.remove('filled');
      s3.innerHTML = '<span class="dot"></span>Spieler 3 (wartet…)';
    }
  }

  function openHostRoom() {
    cleanupNet();
    isHost = true;
    localMode = false;
    guests = [];
    roomCode = randomCode();
    $('host-code').textContent = roomCode;
    $('wait-status').textContent = 'Verbindung zum Spielserver wird hergestellt…';
    updateWaitSlots();
    showScreen('wait');

    netClient = Net.createRoomClient({
      code: roomCode,
      isHost: true,
      onReady() {
        $('wait-status').textContent = `Warte auf 2 Mitspieler (${guests.length}/2 verbunden)…`;
      },
      onMessage(msg, relayId) {
        if (msg.type === 'hello') {
          if (guests.some(g => g.id === msg.from)) {
            netClient.send({ type: 'joined', to: msg.from, count: guests.length + 1 }, relayId);
            return;
          }
          if (guests.length >= 2) {
            netClient.send({ type: 'full', to: msg.from }, relayId);
            return;
          }
          guests.push({ id: msg.from, relayId });
          netClient.clearTimers();
          updateWaitSlots();
          $('wait-status').textContent = `Warte auf Mitspieler (${guests.length}/2 verbunden)…`;
          netClient.send({ type: 'joined', count: guests.length + 1 });

          if (guests.length === 2) {
            startNewRoundAsHost();
          }
        } else if (msg.type === 'move' || msg.type === 'resign') {
          handleIncomingGameMsg(msg);
        } else if (msg.type === 'sync-req') {
          if (msg.roundSeq === roundSeq) {
            netClient.send({
              type: 'sync',
              to: msg.from,
              sessionId,
              roundSeq,
              moves: moveLog
            });
          }
        } else if (msg.type === 'leave') {
          noticeEl.dataset.keep = '1';
          noticeEl.textContent = 'Ein Mitspieler hat das Spiel verlassen.';
        }
      },
      onStatus(st) {
        if (screens.game.classList.contains('active')) {
          if (st === 'reconnecting') {
            noticeEl.dataset.keep = '1';
            noticeEl.textContent = 'Verbindung unterbrochen – verbinde neu…';
          } else if (st === 'connected') {
            delete noticeEl.dataset.keep;
            noticeEl.textContent = '';
          }
        }
      },
      onError(_type, text) {
        $('wait-status').textContent = text;
      }
    });

    netClient.start();
  }

  function joinRoom(code) {
    cleanupNet();
    isHost = false;
    localMode = false;
    roomCode = code.trim().toUpperCase();
    $('join-error').textContent = '';
    const joinStatus = $('join-status');
    joinStatus.hidden = false;
    joinStatus.textContent = 'Verbinde mit Raum ' + roomCode + '…';

    netClient = Net.createRoomClient({
      code: roomCode,
      isHost: false,
      onMessage(msg, relayId) {
        if (msg.type === 'joined') {
          netClient.lockRelay(relayId);
          joinStatus.textContent = `Verbunden (${msg.count}/3 Spieler). Warte auf weitere Spieler…`;
        } else if (msg.type === 'full') {
          netClient.close();
          joinStatus.hidden = true;
          $('join-error').textContent = 'Dieser Raum ist bereits voll (3/3 Spieler).';
        } else if (msg.type === 'start') {
          netClient.lockRelay(relayId);
          if (msg.roles && typeof msg.roles[netClient.myId] === 'number') {
            sessionId = msg.sessionId;
            roundSeq = msg.roundSeq;
            mySide = msg.roles[netClient.myId];
            joinStatus.hidden = true;
            beginMatch();
          }
        } else if (msg.type === 'move' || msg.type === 'resign') {
          handleIncomingGameMsg(msg);
        } else if (msg.type === 'sync') {
          if (msg.roundSeq === roundSeq && Array.isArray(msg.moves)) {
            state = E.newGame();
            moveLog = [];
            appliedSeq = 0;
            for (const entry of msg.moves) {
              if (applyRemoteEntry(entry)) {
                moveLog.push(entry);
                appliedSeq++;
              }
            }
            selected = null;
            legalMoves = [];
            refreshAll();
          }
        } else if (msg.type === 'leave') {
          noticeEl.dataset.keep = '1';
          noticeEl.textContent = 'Ein Mitspieler hat das Spiel verlassen.';
        }
      },
      onStatus(st) {
        if (screens.game.classList.contains('active')) {
          if (st === 'reconnecting') {
            noticeEl.dataset.keep = '1';
            noticeEl.textContent = 'Verbindung unterbrochen – verbinde neu…';
          } else if (st === 'connected') {
            delete noticeEl.dataset.keep;
            noticeEl.textContent = '';
            netClient.send({ type: 'sync-req', roundSeq });
          }
        }
      },
      onError(_type, text) {
        joinStatus.hidden = true;
        $('join-error').textContent = text;
      }
    });

    netClient.start();
  }

  function handleIncomingGameMsg(msg) {
    if (msg.roundSeq !== roundSeq) return;
    if (msg.seq <= appliedSeq) return;
    if (msg.seq > appliedSeq + 1) {
      netClient.send({ type: 'sync-req', roundSeq });
      return;
    }
    const entry = msg.type === 'resign'
      ? { type: 'resign', owner: msg.owner }
      : { type: 'move', move: msg.move };
    if (applyRemoteEntry(entry)) {
      appliedSeq = msg.seq;
      moveLog.push(entry);
      selected = null;
      legalMoves = [];
      refreshAll();
    }
  }

  function cleanupNet() {
    if (netClient) {
      try { netClient.close(); } catch (e) {}
      netClient = null;
    }
  }

  function leaveGame() {
    if (netClient) {
      netClient.send({ type: 'leave', roundSeq }, null, true);
      cleanupNet();
    }
    state = null;
    localMode = false;
    showScreen('menu');
  }

  // ---------- Event Listeners ----------
  $('btn-host').addEventListener('click', () => showScreen('host'));
  $('btn-join').addEventListener('click', () => {
    $('join-error').textContent = '';
    $('join-status').hidden = true;
    showScreen('join');
    $('join-code').focus();
  });
  $('btn-local').addEventListener('click', () => {
    cleanupNet();
    localMode = true;
    isHost = true;
    mySide = 0;
    beginMatch();
  });

  document.querySelectorAll('.role').forEach(btn => {
    btn.addEventListener('click', () => {
      hostRoleChoice = btn.dataset.role;
      openHostRoom();
    });
  });

  document.querySelectorAll('[data-back]').forEach(btn => {
    btn.addEventListener('click', () => showScreen('menu'));
  });
  document.querySelectorAll('[data-leave]').forEach(btn => {
    btn.addEventListener('click', leaveGame);
  });

  $('join-go').addEventListener('click', () => {
    const code = $('join-code').value.trim().toUpperCase();
    if (code.length !== 5) {
      $('join-error').textContent = 'Bitte einen 5-stelligen Code eingeben.';
      return;
    }
    joinRoom(code);
  });
  $('join-code').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('join-go').click();
  });

  $('copy-code').addEventListener('click', () => {
    if (navigator.clipboard) navigator.clipboard.writeText(roomCode).catch(() => {});
  });
  $('copy-link').addEventListener('click', () => {
    const url = new URL(window.location.href);
    url.searchParams.set('code', roomCode);
    if (navigator.clipboard) navigator.clipboard.writeText(url.toString()).catch(() => {});
  });

  document.querySelectorAll('.promo-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!pendingPromo) return;
      const moveData = Object.assign({}, pendingPromo, { promo: btn.dataset.promo });
      pendingPromo = null;
      promoModal.hidden = true;
      executeLocalMove(moveData);
    });
  });

  btnResign.addEventListener('click', () => {
    if (!state || state.winner !== null || state.draw) return;
    const owner = localMode ? state.turn : mySide;
    const res = E.resignPlayer(state, owner);
    if (!res.ok) return;
    state = res.state;
    selected = null;
    legalMoves = [];
    if (!localMode && netClient) {
      appliedSeq++;
      const entry = { type: 'resign', owner };
      moveLog.push(entry);
      netClient.send({
        type: 'resign',
        sessionId,
        roundSeq,
        seq: appliedSeq,
        owner
      });
    }
    refreshAll();
  });

  function handleRematch() {
    if (localMode) {
      beginMatch();
    } else if (isHost && netClient && guests.length === 2) {
      startNewRoundAsHost();
    }
  }
  btnRematch.addEventListener('click', handleRematch);
  endRematch.addEventListener('click', handleRematch);
  $('end-inspect').addEventListener('click', () => {
    endModal.hidden = true;
  });

  window.addEventListener('pagehide', () => {
    if (netClient) {
      netClient.send({ type: 'leave', roundSeq }, null, true);
      cleanupNet();
    }
  });

  // Auto-Join über URL ?code=ABCDE
  const params = new URLSearchParams(window.location.search);
  const urlCode = params.get('code');
  if (urlCode && urlCode.trim().length === 5) {
    $('join-code').value = urlCode.trim().toUpperCase();
    showScreen('join');
    joinRoom(urlCode);
  }
})();
