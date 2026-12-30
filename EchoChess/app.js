/* Echo Chess – UI-Controller, Brett-Rendering, KI-Steuerung & Online-Multiplayer */
(function () {
  'use strict';

  const E = window.EchoEngine;
  const P = window.EchoPieces;
  const S = window.EchoSound;

  const $ = (id) => document.getElementById(id);

  // Screens
  const screens = {
    menu: $('screen-menu'),
    host: $('screen-host'),
    wait: $('screen-wait'),
    join: $('screen-join'),
    game: $('screen-game')
  };

  // Game DOM
  const boardEl = $('board');
  const overlayEl = $('board-overlay');
  const statusPill = $('status-pill');
  const btnStasis = $('btn-stasis');
  const stasisLabel = $('stasis-label');
  const modeTag = $('mode-tag');
  const historyList = $('history-list');
  const historyEmpty = $('history-empty');
  const btnRematch = $('btn-rematch');
  const btnResign = $('btn-resign');
  const btnMute = $('btn-mute');

  const promoModal = $('promo-modal');
  const promoGrid = $('promo-grid');
  const endModal = $('end-modal');
  const endTitle = $('end-title');
  const endSub = $('end-sub');

  // App-Zustand
  let mode = 'local'; // 'local' | 'bot' | 'online'
  let state = E.newGame();
  let flipped = false;
  let myColor = null; // null = lokal (beide), 'w' | 'b' = bot/online
  let botDifficulty = 'normal';
  let botTimer = null;

  let selectedSq = null; // { r, c }
  let stasisArmed = false;
  let pendingPromoMove = null; // { kind, from, to }

  // Online-Zustand (GTRoom)
  let room = null;
  let isHost = false;
  let roomCode = '';
  let hostRolePref = 'host-w';
  let guestPeerId = null;
  let actionLog = []; // Liste aller angewandten Aktionen für Sync

  function showScreen(name) {
    Object.keys(screens).forEach((k) => {
      screens[k].classList.toggle('active', k === name);
    });
  }

  function randomCode() {
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let out = '';
    for (let i = 0; i < 5; i++) {
      out += alphabet[Math.floor(Math.random() * alphabet.length)];
    }
    return out;
  }

  function canLocalAct() {
    if (state.status !== 'playing') return false;
    if (mode === 'local') return true;
    return state.turn === myColor;
  }

  // ==================== Spielstart ====================

  function startLocalGame() {
    cleanupNet();
    mode = 'local';
    myColor = null;
    flipped = false;
    resetMatchState();
    modeTag.textContent = 'Lokal (2 Spieler)';
    showScreen('game');
    renderAll();
  }

  function startBotGame() {
    cleanupNet();
    mode = 'bot';
    botDifficulty = $('bot-difficulty').value || 'normal';
    myColor = $('bot-color').value || 'w';
    flipped = myColor === 'b';
    resetMatchState();
    const diffNames = { easy: 'Leicht', normal: 'Mittel', hard: 'Stark' };
    modeTag.textContent = 'KI (' + (diffNames[botDifficulty] || 'Mittel') + ')';
    showScreen('game');
    renderAll();
    maybeTriggerBot();
  }

  function resetMatchState() {
    clearTimeout(botTimer);
    state = E.newGame();
    actionLog = [];
    selectedSq = null;
    stasisArmed = false;
    pendingPromoMove = null;
    promoModal.hidden = true;
    endModal.hidden = true;
    btnRematch.hidden = true;
    btnResign.hidden = false;
  }

  // ==================== Zug-Ausführung ====================

  function commitAction(action, fromRemote) {
    const next = E.applyAction(state, action);
    if (!next) return false;

    state = next;
    actionLog.push(action);
    selectedSq = null;
    stasisArmed = false;

    playActionSound(action, state);

    if (mode === 'online' && !fromRemote && room) {
      sendNet({ type: 'action', seq: actionLog.length, action });
    }

    renderAll();

    if (state.status !== 'playing') {
      onGameOver();
    } else if (mode === 'bot') {
      maybeTriggerBot();
    }
    return true;
  }

  function playActionSound(action, newState) {
    if (newState.status !== 'playing') {
      S.play('gameover');
      return;
    }
    if (action.kind === 'stasis') {
      S.play('stasis');
      return;
    }
    if (newState.inCheck) {
      S.play('check');
      return;
    }
    const lm = newState.lastMove;
    if (!lm) return;
    if (lm.kind === 'echo-strike') S.play('echo-strike');
    else if (lm.kind === 'echo-recall') S.play('echo-recall');
    else if (lm.events && lm.events.includes('echo-crush')) S.play('echo-crush');
    else if (lm.captured) S.play('capture');
    else S.play('move');
  }

  function onGameOver() {
    btnRematch.hidden = false;
    btnResign.hidden = true;

    let title = 'Unentschieden';
    let sub = state.winReason || 'Partie endet remis.';
    if (state.winner === 'w') {
      title = 'Weiß gewinnt!';
      sub = (state.winReason || 'Sieg') + ' nach ' + state.fullMoveNumber + ' Zügen.';
    } else if (state.winner === 'b') {
      title = 'Schwarz gewinnt!';
      sub = (state.winReason || 'Sieg') + ' nach ' + state.fullMoveNumber + ' Zügen.';
    }
    endTitle.textContent = title;
    endSub.textContent = sub;
    endModal.hidden = false;
  }

  function maybeTriggerBot() {
    clearTimeout(botTimer);
    if (mode !== 'bot' || state.status !== 'playing') return;
    if (state.turn === myColor) return;

    botTimer = setTimeout(() => {
      const action = E.chooseBotAction(state, botDifficulty);
      if (action) {
        commitAction(action, false);
      }
    }, 340);
  }

  // ==================== Brett-Interaktion ====================

  function handleSquareClick(r, c) {
    if (!canLocalAct()) return;

    // 1. Stasis-Zielauswahl aktiv
    if (stasisArmed) {
      const targets = E.getStasisTargets(state);
      const hit = targets.find((t) => t.r === r && t.c === c);
      if (hit) {
        commitAction({ kind: 'stasis', target: { r, c } }, false);
        return;
      }
      stasisArmed = false;
      renderAll();
      return;
    }

    const legal = E.getLegalMoves(state);

    // 2. Falls eine Figur ausgewählt ist: prüfen, ob (r, c) ein gültiges Ziel ist
    if (selectedSq) {
      const matching = legal.filter(
        (m) => m.from.r === selectedSq.r && m.from.c === selectedSq.c && m.to.r === r && m.to.c === c
      );
      if (matching.length > 0) {
        // Bauernumwandlung?
        if (matching.some((m) => m.promotion)) {
          openPromotionModal(matching[0]);
          return;
        }
        // Priorität: echo-strike > echo-recall > move (falls je deckungsgleich)
        const chosen = matching.find((m) => m.kind === 'echo-strike')
          || matching.find((m) => m.kind === 'echo-recall')
          || matching[0];
        commitAction({
          kind: chosen.kind,
          from: chosen.from,
          to: chosen.to
        }, false);
        return;
      }
    }

    // 3. Eigene Figur anklicken -> auswählen
    const piece = state.board[r][c];
    if (piece && piece.color === state.turn && !E.isPieceFrozen(state, piece)) {
      if (selectedSq && selectedSq.r === r && selectedSq.c === c) {
        selectedSq = null;
      } else {
        selectedSq = { r, c };
      }
      renderAll();
      return;
    }

    // 4. Eigenes Echo anklicken -> automatisch zugehörige Originalfigur auswählen!
    const myEcho = state.echoes[state.turn];
    if (myEcho && myEcho.r === r && myEcho.c === c) {
      const orig = E.findPieceById(state.board, myEcho.pieceId);
      if (orig && !E.isPieceFrozen(state, orig.piece)) {
        selectedSq = { r: orig.r, c: orig.c };
        renderAll();
        return;
      }
    }

    // Sonst Auswahl aufheben
    if (selectedSq) {
      selectedSq = null;
      renderAll();
    }
  }

  function openPromotionModal(baseMove) {
    pendingPromoMove = baseMove;
    promoGrid.replaceChildren();
    for (const type of ['Q', 'R', 'B', 'N']) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'promo-btn';
      btn.title = P.PIECE_NAMES[type];
      btn.innerHTML = P.getPieceSvg(state.turn, type, false);
      btn.addEventListener('click', () => {
        promoModal.hidden = true;
        if (pendingPromoMove) {
          const mv = pendingPromoMove;
          pendingPromoMove = null;
          commitAction({
            kind: mv.kind,
            from: mv.from,
            to: mv.to,
            promotion: type
          }, false);
        }
      });
      promoGrid.appendChild(btn);
    }
    promoModal.hidden = false;
  }

  // ==================== Rendering ====================

  function viewToBoard(vr, vc) {
    return flipped ? { r: 7 - vr, c: 7 - vc } : { r: vr, c: vc };
  }

  function boardToView(r, c) {
    return flipped ? { vr: 7 - r, vc: 7 - c } : { vr: r, vc: c };
  }

  function renderAll() {
    renderStrips();
    renderStatusAndStasis();
    renderBoard();
    renderOverlay();
    renderHistory();
  }

  function renderStrips() {
    const topColor = flipped ? 'w' : 'b';
    const botColor = flipped ? 'b' : 'w';

    renderOneStrip('top', topColor);
    renderOneStrip('bottom', botColor);
  }

  function renderOneStrip(pos, color) {
    const strip = $('strip-' + pos);
    const swatch = $('swatch-' + pos);
    const nameEl = $('name-' + pos);
    const capEl = $('cap-' + pos);
    const energyEl = $('energy-' + pos);

    strip.classList.toggle('active-turn', state.status === 'playing' && state.turn === color);
    swatch.className = 'player-swatch ' + color;

    let label = color === 'w' ? 'Weiß' : 'Schwarz';
    if (mode === 'bot') {
      label += color === myColor ? ' (Du)' : ' (KI)';
    } else if (mode === 'online') {
      label += color === myColor ? ' (Du)' : ' (Gegner)';
    }
    nameEl.textContent = label;

    // Geschlagene Figuren
    capEl.replaceChildren();
    const caps = state.captured[color] || [];
    const enemyColor = E.opponent(color);
    for (const type of caps) {
      const span = document.createElement('span');
      span.className = 'cap-mini';
      span.innerHTML = P.getPieceSvg(enemyColor, type, false);
      capEl.appendChild(span);
    }

    // Chrono-Energie Pips (0..3)
    energyEl.replaceChildren();
    const cur = state.energy[color] || 0;
    for (let i = 0; i < E.MAX_ENERGY; i++) {
      const pip = document.createElement('span');
      pip.className = 'energy-pip' + (i < cur ? (' filled ' + color) : '');
      energyEl.appendChild(pip);
    }
  }

  function renderStatusAndStasis() {
    statusPill.className = 'status-pill';
    if (state.status !== 'playing') {
      if (state.winner) {
        statusPill.textContent = (state.winner === 'w' ? 'Weiß' : 'Schwarz') + ' gewinnt (' + state.winReason + ')';
      } else {
        statusPill.textContent = 'Unentschieden (' + state.winReason + ')';
      }
    } else if (stasisArmed) {
      statusPill.classList.add('stasis-mode');
      statusPill.textContent = 'Stasis aktiv: Wähle eine gegnerische Figur zum Einfrieren';
    } else {
      const who = state.turn === 'w' ? 'Weiß' : 'Schwarz';
      let txt = who + ' ist am Zug';
      if (state.inCheck) {
        statusPill.classList.add('check');
        txt = who + ' steht im Schach!';
      } else if (mode === 'bot' && state.turn !== myColor) {
        txt = 'Chrono-KI denkt…';
      } else if (mode === 'online' && state.turn !== myColor) {
        txt = 'Warte auf Gegner…';
      }
      statusPill.textContent = txt;
    }

    const stasisTargets = canLocalAct() ? E.getStasisTargets(state) : [];
    const canStasis = stasisTargets.length > 0;
    btnStasis.disabled = !canStasis;
    btnStasis.classList.toggle('armed', stasisArmed && canStasis);
    stasisLabel.textContent = stasisArmed ? 'Stasis abbrechen' : 'Stasis (2 Energie)';
  }

  function renderBoard() {
    const legal = canLocalAct() ? E.getLegalMoves(state) : [];
    const selMoves = selectedSq
      ? legal.filter((m) => m.from.r === selectedSq.r && m.from.c === selectedSq.c)
      : [];
    const stasisTargets = stasisArmed ? E.getStasisTargets(state) : [];
    const checkedKing = state.inCheck ? E.findKing(state.board, state.turn) : null;

    boardEl.replaceChildren();
    const frag = document.createDocumentFragment();

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 8; vc++) {
        const { r, c } = viewToBoard(vr, vc);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'sq ' + ((r + c) % 2 === 0 ? 'light' : 'dark');
        btn.setAttribute('aria-label', E.sqName(r, c));

        if (E.isResonanceSquare(r, c)) btn.classList.add('resonance');

        if (state.lastMove) {
          const lm = state.lastMove;
          if ((lm.from.r === r && lm.from.c === c) || (lm.to.r === r && lm.to.c === c)) {
            btn.classList.add('last-move');
          }
        }

        if (selectedSq && selectedSq.r === r && selectedSq.c === c) {
          btn.classList.add('selected');
        }

        if (checkedKing && checkedKing.r === r && checkedKing.c === c) {
          btn.classList.add('in-check');
        }

        if (stasisTargets.some((t) => t.r === r && t.c === c)) {
          btn.classList.add('stasis-target');
        }

        // Rand-Koordinaten
        if (vc === 0) {
          const rk = document.createElement('span');
          rk.className = 'coord-rank';
          rk.textContent = String(8 - r);
          btn.appendChild(rk);
        }
        if (vr === 7) {
          const fl = document.createElement('span');
          fl.className = 'coord-file';
          fl.textContent = E.FILES[c];
          btn.appendChild(fl);
        }

        // Echos auf diesem Feld (w oder b)
        for (const eColor of ['w', 'b']) {
          const echo = state.echoes[eColor];
          if (echo && echo.r === r && echo.c === c) {
            const ew = document.createElement('div');
            ew.className = 'echo-wrap ' + eColor;
            ew.innerHTML = '<span class="echo-ring"></span>' + P.getPieceSvg(eColor, echo.type, true);
            btn.appendChild(ew);
          }
        }

        // Reguläre Figur
        const piece = state.board[r][c];
        if (piece) {
          const pw = document.createElement('div');
          const isOwn = canLocalAct() && piece.color === state.turn && !E.isPieceFrozen(state, piece);
          const isFrozen = state.frozen && state.frozen.pieceId === piece.id;
          pw.className = 'piece-wrap' + (isOwn ? ' own-piece' : '') + (isFrozen ? ' frozen' : '');
          pw.innerHTML = P.getPieceSvg(piece.color, piece.type, false);
          btn.appendChild(pw);

          if (isFrozen) {
            const fb = document.createElement('span');
            fb.className = 'frozen-badge';
            fb.textContent = '❄';
            fb.title = 'Eingefroren (Stasis)';
            btn.appendChild(fb);
          }
        }

        // Zug-Indikatoren für ausgewählte Figur
        const hits = selMoves.filter((m) => m.to.r === r && m.to.c === c);
        if (hits.length > 0) {
          const hasStrike = hits.some((m) => m.kind === 'echo-strike');
          const hasRecall = hits.some((m) => m.kind === 'echo-recall');
          const hasCapture = hits.some((m) => m.capture);

          const ind = document.createElement('span');
          if (hasStrike) ind.className = 'strike-ring';
          else if (hasRecall) ind.className = 'recall-ring';
          else if (hasCapture) ind.className = 'capture-ring';
          else ind.className = 'move-dot';
          btn.appendChild(ind);
        }

        btn.addEventListener('click', () => handleSquareClick(r, c));
        frag.appendChild(btn);
      }
    }

    boardEl.appendChild(frag);
  }

  /**
   * Zeichnet feine Verbindungslinien zwischen jeder Figur und ihrem aktiven Echo
   * sowie beim Auswählen die Echo-Schlag-Linien.
   */
  function renderOverlay() {
    overlayEl.replaceChildren();
    const ns = 'http://www.w3.org/2000/svg';

    const centerOf = (r, c) => {
      const { vr, vc } = boardToView(r, c);
      return { x: vc * 100 + 50, y: vr * 100 + 50 };
    };

    for (const color of ['w', 'b']) {
      const echo = state.echoes[color];
      if (!echo) continue;
      const orig = E.findPieceById(state.board, echo.pieceId);
      if (!orig) continue;

      const p1 = centerOf(orig.r, orig.c);
      const p2 = centerOf(echo.r, echo.c);
      const isSelectedEcho = selectedSq && selectedSq.r === orig.r && selectedSq.c === orig.c;

      const line = document.createElementNS(ns, 'line');
      line.setAttribute('x1', p1.x);
      line.setAttribute('y1', p1.y);
      line.setAttribute('x2', p2.x);
      line.setAttribute('y2', p2.y);
      line.setAttribute('stroke', color === 'w' ? '#f59e0b' : '#22d3ee');
      line.setAttribute('stroke-width', isSelectedEcho ? '5' : '3');
      line.setAttribute('stroke-dasharray', '10 8');
      line.setAttribute('stroke-linecap', 'round');
      line.setAttribute('opacity', isSelectedEcho ? '0.9' : '0.45');
      overlayEl.appendChild(line);

      // Wenn diese Figur ausgewählt ist, zeige auch Echo-Schlag-Strahlen vom Echo zum Ziel
      if (isSelectedEcho && canLocalAct() && color === state.turn) {
        const legal = E.getLegalMoves(state).filter(
          (m) => m.kind === 'echo-strike' && m.from.r === orig.r && m.from.c === orig.c
        );
        for (const m of legal) {
          const pt = centerOf(m.to.r, m.to.c);
          const sLine = document.createElementNS(ns, 'line');
          sLine.setAttribute('x1', p2.x);
          sLine.setAttribute('y1', p2.y);
          sLine.setAttribute('x2', pt.x);
          sLine.setAttribute('y2', pt.y);
          sLine.setAttribute('stroke', '#fb7185');
          sLine.setAttribute('stroke-width', '4.5');
          sLine.setAttribute('stroke-dasharray', '6 6');
          sLine.setAttribute('stroke-linecap', 'round');
          sLine.setAttribute('opacity', '0.92');
          overlayEl.appendChild(sLine);
        }
      }
    }
  }

  function renderHistory() {
    historyList.replaceChildren();
    if (state.history.length === 0) {
      historyEmpty.hidden = false;
      return;
    }
    historyEmpty.hidden = true;

    const frag = document.createDocumentFragment();
    state.history.forEach((entry, idx) => {
      const li = document.createElement('li');
      li.className = 'hist-item';
      if (entry.kind === 'echo-recall' || entry.kind === 'echo-strike') {
        li.classList.add('echo-move');
      } else if (entry.kind === 'stasis') {
        li.classList.add('stasis-move');
      }
      const num = document.createElement('span');
      num.className = 'hist-num';
      num.textContent = (entry.turn === 'w' ? entry.fullMove + '.' : '…');
      const txt = document.createElement('span');
      txt.textContent = entry.notation;
      li.appendChild(num);
      li.appendChild(txt);
      frag.appendChild(li);
    });
    historyList.appendChild(frag);
    historyList.scrollTop = historyList.scrollHeight;
  }

  // ==================== Online-Multiplayer (GTRoom) ====================

  function cleanupNet() {
    if (room) {
      try { room.close(); } catch (e) {}
      room = null;
    }
    guestPeerId = null;
  }

  function sendNet(msg) {
    if (!room) return;
    if (isHost) {
      if (guestPeerId) room.send(msg, guestPeerId);
    } else {
      room.send(msg);
    }
  }

  function openHostRoom(rolePref) {
    cleanupNet();
    if (!window.GTRoom) {
      alert('Netzwerkmodul konnte nicht geladen werden.');
      return;
    }
    isHost = true;
    hostRolePref = rolePref;
    roomCode = randomCode();
    $('host-code').textContent = roomCode;
    $('wait-status').textContent = 'Verbinde mit Relays…';
    showScreen('wait');

    room = window.GTRoom.create({
      game: 'echochess',
      code: roomCode,
      isHost: true,
      onStatus(st) {
        if (st === 'ready') {
          $('wait-status').textContent = 'Bereit! Warte auf deinen Mitspieler…';
        } else if (st === 'failed') {
          $('wait-status').textContent = 'Verbindung fehlgeschlagen. Bitte erneut versuchen.';
        }
      },
      onMessage(msg) {
        handleNetMessage(msg);
      }
    });
  }

  function joinOnlineRoom(rawCode) {
    const code = String(rawCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    const errEl = $('join-error');
    if (code.length !== 5) {
      errEl.textContent = 'Bitte genau 5 Zeichen eingeben.';
      return;
    }
    if (!window.GTRoom) {
      errEl.textContent = 'Netzwerkmodul nicht verfügbar.';
      return;
    }
    errEl.textContent = 'Verbinde mit Raum ' + code + '…';
    cleanupNet();
    isHost = false;
    roomCode = code;

    room = window.GTRoom.create({
      game: 'echochess',
      code: roomCode,
      isHost: false,
      onStatus(st) {
        if (st === 'ready') {
          room.send({ type: 'hello' });
        } else if (st === 'failed') {
          errEl.textContent = 'Raum „' + code + '“ nicht erreichbar.';
        }
      },
      onMessage(msg) {
        handleNetMessage(msg);
      }
    });
  }

  function handleNetMessage(msg) {
    if (isHost && msg.type === 'hello' && !guestPeerId) {
      guestPeerId = msg.from;
      let hostSide = 'w';
      if (hostRolePref === 'guest-w') hostSide = 'b';
      else if (hostRolePref === 'random') hostSide = Math.random() < 0.5 ? 'w' : 'b';
      const guestSide = E.opponent(hostSide);

      mode = 'online';
      myColor = hostSide;
      flipped = myColor === 'b';
      resetMatchState();
      modeTag.textContent = 'Online · ' + roomCode;
      room.send({ type: 'start', side: guestSide }, guestPeerId);
      showScreen('game');
      renderAll();
      return;
    }

    if (!isHost && msg.type === 'start') {
      mode = 'online';
      myColor = msg.side;
      flipped = myColor === 'b';
      resetMatchState();
      modeTag.textContent = 'Online · ' + roomCode;
      showScreen('game');
      renderAll();
      return;
    }

    if (msg.type === 'action' && msg.action) {
      if (msg.seq === actionLog.length + 1) {
        commitAction(msg.action, true);
      } else if (msg.seq > actionLog.length + 1) {
        sendNet({ type: 'sync-req' });
      }
      return;
    }

    if (msg.type === 'sync-req') {
      sendNet({ type: 'sync', actions: actionLog });
      return;
    }

    if (msg.type === 'sync' && Array.isArray(msg.actions)) {
      let s = E.newGame();
      for (const act of msg.actions) {
        const next = E.applyAction(s, act);
        if (next) s = next;
      }
      state = s;
      actionLog = msg.actions.slice();
      selectedSq = null;
      stasisArmed = false;
      renderAll();
      return;
    }

    if (msg.type === 'rematch') {
      myColor = E.opponent(myColor);
      flipped = myColor === 'b';
      resetMatchState();
      renderAll();
    }
  }

  // ==================== Event-Bindings ====================

  $('btn-local').addEventListener('click', startLocalGame);
  $('btn-bot').addEventListener('click', startBotGame);
  $('btn-host').addEventListener('click', () => showScreen('host'));
  $('btn-join').addEventListener('click', () => {
    $('join-error').textContent = '';
    showScreen('join');
    $('join-code').focus();
  });

  document.querySelectorAll('[data-back]').forEach((b) => {
    b.addEventListener('click', () => showScreen('menu'));
  });

  document.querySelectorAll('[data-leave]').forEach((b) => {
    b.addEventListener('click', () => {
      clearTimeout(botTimer);
      cleanupNet();
      showScreen('menu');
    });
  });

  document.querySelectorAll('#screen-host .role').forEach((b) => {
    b.addEventListener('click', () => openHostRoom(b.dataset.role));
  });

  $('join-go').addEventListener('click', () => joinOnlineRoom($('join-code').value));
  $('join-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') joinOnlineRoom($('join-code').value);
  });

  $('copy-code').addEventListener('click', () => {
    if (navigator.clipboard && roomCode) {
      navigator.clipboard.writeText(roomCode).then(() => {
        $('wait-status').textContent = 'Raumcode kopiert!';
      }).catch(() => {});
    }
  });

  $('copy-link').addEventListener('click', () => {
    const url = location.origin + location.pathname + '?code=' + encodeURIComponent(roomCode);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(url).then(() => {
        $('wait-status').textContent = 'Einladungslink kopiert!';
      }).catch(() => {});
    }
  });

  btnStasis.addEventListener('click', () => {
    if (btnStasis.disabled) return;
    stasisArmed = !stasisArmed;
    selectedSq = null;
    renderAll();
  });

  $('btn-flip').addEventListener('click', () => {
    flipped = !flipped;
    renderAll();
  });

  btnMute.addEventListener('click', () => {
    const muted = S.toggleMute();
    btnMute.textContent = muted ? 'Ton: Aus' : 'Ton: An';
  });

  btnResign.addEventListener('click', () => {
    if (state.status !== 'playing') return;
    const loser = mode === 'local' ? state.turn : myColor;
    if (loser) {
      commitAction({ kind: 'resign', color: loser }, false);
    }
  });

  function triggerRematch() {
    if (mode === 'online') {
      myColor = E.opponent(myColor);
      flipped = myColor === 'b';
      resetMatchState();
      sendNet({ type: 'rematch' });
      renderAll();
    } else if (mode === 'bot') {
      resetMatchState();
      renderAll();
      maybeTriggerBot();
    } else {
      resetMatchState();
      renderAll();
    }
  }

  btnRematch.addEventListener('click', triggerRematch);
  $('end-rematch').addEventListener('click', triggerRematch);
  $('end-close').addEventListener('click', () => { endModal.hidden = true; });

  // Direktbeitritt über ?code=ABCDE
  const urlCode = new URLSearchParams(location.search).get('code');
  if (urlCode) {
    $('join-code').value = urlCode.trim().toUpperCase().slice(0, 5);
    showScreen('join');
    joinOnlineRoom(urlCode);
  }
})();
