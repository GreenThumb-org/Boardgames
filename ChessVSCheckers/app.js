/* Chess vs Checkers – Oberfläche und Online-Verbindung (MQTT over WSS + ntfy.sh Port-443 Fallback) */
(function () {
  'use strict';
  const E = window.CvCEngine;
  const Net = window.CvCNet;
  const CHESS = E.CHESS, CHECKERS = E.CHECKERS;
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const $ = id => document.getElementById(id);
  const screens = ['menu', 'host', 'wait', 'join', 'game'];

  let room = null, peerId = null, sessionId = null;
  let isHost = false, roleChoice = 'random', code = '';
  let mySide = null, lastGuestSide = null;
  let state = null, selected = null;
  let connected = false, reconnecting = false, opponentLeft = false;
  let roundSeq = 0, moveSeq = 0, moveHistory = [];

  const GLYPH = { p: '\u265F', n: '\u265E', b: '\u265D', r: '\u265C', q: '\u265B', k: '\u265A' };
  const SIDE_NAME = { chess: 'Schach (weiß)', checkers: 'Checkers (rot)' };

  function show(name) {
    screens.forEach(s => $('screen-' + s).classList.toggle('active', s === name));
    window.scrollTo(0, 0);
  }

  /* ---------- Verbindung ---------- */
  function cleanup(notifyLeave) {
    if (notifyLeave && room && connected && peerId) {
      room.send({ type: 'leave', to: peerId, sessionId }, null, true);
    }
    connected = false;
    reconnecting = false;
    opponentLeft = false;
    try { if (room) room.close(); } catch (e) {}
    room = null;
    peerId = null;
    sessionId = null;
    state = null;
    selected = null;
    mySide = null;
    lastGuestSide = null;
    roundSeq = 0;
    moveSeq = 0;
    moveHistory = [];
  }

  function randomCode(len) {
    let c = '';
    for (let i = 0; i < (len || 5); i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return c;
  }

  function send(msg) {
    if (room && connected && peerId) {
      room.send(Object.assign({ to: peerId, sessionId }, msg));
    }
  }

  function startHosting() {
    cleanup(false);
    if (!Net) {
      show('wait');
      $('host-code').textContent = '–';
      $('wait-status').textContent = 'Das Netzwerkmodul konnte nicht geladen werden. Bitte Seite neu laden.';
      return;
    }
    isHost = true;
    code = randomCode(5);
    sessionId = randomCode(8);
    $('host-code').textContent = code;
    $('wait-status').textContent = 'Verbinde mit Spielserver…';
    show('wait');

    room = Net.createRoomClient({
      code,
      isHost: true,
      onReady() {
        if (!connected) $('wait-status').textContent = 'Warte auf deinen Freund…';
      },
      onMessage(msg, relayId) {
        if (msg.type === 'hello') {
          if (!peerId) {
            peerId = msg.from;
            connected = true;
            reconnecting = false;
            opponentLeft = false;
            room.lockRelay(relayId);
            beginRound();
          } else if (peerId === msg.from && lastGuestSide) {
            send({ type: 'start', roundSeq, side: lastGuestSide });
          }
          return;
        }
        handleGameMessage(msg);
      },
      onStatus: handleConnStatus,
      onError(_errType, message) {
        if (!connected) $('wait-status').textContent = message;
      }
    });
    room.start();
  }

  function startJoining(inputCode) {
    cleanup(false);
    const c = inputCode.trim().toUpperCase();
    const errEl = $('join-error');
    errEl.textContent = '';
    if (c.length !== 5) { errEl.textContent = 'Der Code hat 5 Zeichen.'; return; }
    if (!Net) { errEl.textContent = 'Das Netzwerkmodul konnte nicht geladen werden. Bitte Seite neu laden.'; return; }
    isHost = false;
    code = c;
    $('join-go').disabled = true;
    errEl.textContent = 'Verbinde…';

    room = Net.createRoomClient({
      code: c,
      isHost: false,
      onMessage(msg, relayId) {
        if (msg.type === 'start' && (!sessionId || msg.sessionId === sessionId)) {
          if (!connected) {
            connected = true;
            reconnecting = false;
            opponentLeft = false;
            peerId = msg.from;
            sessionId = msg.sessionId;
            room.lockRelay(relayId);
            $('join-go').disabled = false;
            errEl.textContent = '';
          }
          if (typeof msg.roundSeq === 'number' && msg.roundSeq > roundSeq) {
            roundSeq = msg.roundSeq;
            startRound(msg.side);
          }
          return;
        }
        handleGameMessage(msg);
      },
      onStatus: handleConnStatus,
      onError(_errType, message) {
        if (!connected) {
          $('join-go').disabled = false;
          errEl.textContent = message;
        }
      }
    });
    room.start();
  }

  function handleConnStatus(status) {
    if (!connected || opponentLeft) return;
    if (status === 'reconnecting') {
      reconnecting = true;
      render();
    } else if (status === 'connected') {
      const wasReconnecting = reconnecting;
      reconnecting = false;
      render();
      if (wasReconnecting && state && !state.winner) {
        send({ type: 'sync-req', roundSeq });
      }
    }
  }

  function handleGameMessage(msg) {
    if (!msg || msg.sessionId !== sessionId || msg.from !== peerId) return;

    if (msg.type === 'leave') {
      opponentLeft = true;
      connected = false;
      reconnecting = false;
      render();
      return;
    }

    if (msg.type === 'move') {
      if (!state || state.winner || msg.roundSeq !== roundSeq) return;
      if (typeof msg.seq !== 'number' || msg.seq <= moveSeq) return;
      if (msg.seq === moveSeq + 1 && state.turn !== mySide) {
        const next = E.applyMove(state, msg.move);
        if (next) {
          state = next;
          moveSeq = msg.seq;
          moveHistory.push({ from: msg.move.from, to: msg.move.to });
          afterMove();
          return;
        }
      }
      send({ type: 'sync-req', roundSeq });
      return;
    }

    if (msg.type === 'sync-req') {
      if (msg.roundSeq === roundSeq) {
        send({ type: 'sync', roundSeq, moves: moveHistory });
      }
      return;
    }

    if (msg.type === 'sync') {
      if (msg.roundSeq !== roundSeq || !Array.isArray(msg.moves)) return;
      if (msg.moves.length <= moveSeq) return;
      let rebuilt = E.newGame();
      for (let i = 0; i < msg.moves.length; i++) {
        rebuilt = E.applyMove(rebuilt, msg.moves[i]);
        if (!rebuilt) return;
      }
      state = rebuilt;
      moveHistory = msg.moves.slice();
      moveSeq = moveHistory.length;
      afterMove();
    }
  }

  /* ---------- Runde starten ---------- */
  function beginRound() {
    let host;
    if (roleChoice === 'host-chess') host = CHESS;
    else if (roleChoice === 'guest-chess') host = CHECKERS;
    else host = Math.random() < 0.5 ? CHESS : CHECKERS;
    const guest = host === CHESS ? CHECKERS : CHESS;
    roundSeq += 1;
    lastGuestSide = guest;
    send({ type: 'start', roundSeq, side: guest });
    startRound(host);
  }

  function startRound(side) {
    mySide = side;
    state = E.newGame();
    selected = null;
    moveSeq = 0;
    moveHistory = [];
    show('game');
    render();
  }

  /* ---------- Spielzüge ---------- */
  function doMove(mv) {
    const next = E.applyMove(state, mv);
    if (!next) return;
    state = next;
    moveSeq += 1;
    const compact = { from: mv.from, to: mv.to };
    moveHistory.push(compact);
    send({ type: 'move', roundSeq, seq: moveSeq, move: compact });
    afterMove();
  }

  function afterMove() {
    selected = (state.chain && state.turn === mySide) ? { x: state.chain.x, y: state.chain.y } : null;
    render();
  }

  function onCell(x, y) {
    if (!state || state.winner || !connected || reconnecting || state.turn !== mySide) return;
    const moves = E.getMoves(state);
    const mv = selected && moves.find(m =>
      m.from.x === selected.x && m.from.y === selected.y && m.to.x === x && m.to.y === y);
    if (mv) { doMove(mv); return; }
    const own = moves.some(m => m.from.x === x && m.from.y === y);
    selected = own ? { x, y } : null;
    render();
  }

  /* ---------- Darstellung ---------- */
  function render() {
    if (!state) return;
    const flip = mySide === CHECKERS; // eigene Seite immer unten
    const board = $('board');
    board.innerHTML = '';

    const myTurn = state.turn === mySide && !state.winner && connected && !reconnecting;
    const moves = myTurn ? E.getMoves(state) : [];
    const forced = myTurn && mySide === CHECKERS && moves.some(m => m.cap);
    const targets = selected ? moves.filter(m => m.from.x === selected.x && m.from.y === selected.y) : [];

    for (let r = 0; r < E.SIZE; r++) {
      for (let c = 0; c < E.SIZE; c++) {
        const x = flip ? 9 - c : c;
        const y = flip ? 9 - r : r;
        const p = state.board[y][x];
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cell ' + (E.isDark(x, y) ? 'dark' : 'light') + (E.isRing(x, y) ? ' ring' : '');
        if (y === 0 && x >= 1 && x <= 8) cell.classList.add('edge-b');
        if (y === 9 && x >= 1 && x <= 8) cell.classList.add('edge-t');
        if (x === 0 && y >= 1 && y <= 8) cell.classList.add('edge-r');
        if (x === 9 && y >= 1 && y <= 8) cell.classList.add('edge-l');

        if (state.last && ((state.last.from.x === x && state.last.from.y === y) ||
                           (state.last.to.x === x && state.last.to.y === y))) cell.classList.add('last');
        if (selected && selected.x === x && selected.y === y) cell.classList.add('selected');
        if (forced && moves.some(m => m.from.x === x && m.from.y === y)) cell.classList.add('must');
        const t = targets.find(m => m.to.x === x && m.to.y === y);
        if (t) {
          cell.classList.add('target');
          if (p || t.cap) cell.classList.add('capture');
        }

        if (p) {
          const el = document.createElement('span');
          if (p.side === CHESS) {
            el.className = 'piece chess';
            el.textContent = GLYPH[p.type] + '\uFE0E';
          } else {
            el.className = 'piece disc';
            el.textContent = p.type === 'king' ? '\u2605' : '';
          }
          cell.appendChild(el);
        }
        cell.setAttribute('aria-label', 'Feld ' + x + ',' + y);
        cell.addEventListener('click', () => onCell(x, y));
        board.appendChild(cell);
      }
    }

    // Statuszeile
    const turn = $('turn-text');
    turn.className = 'turn';
    let text;
    if (opponentLeft) {
      text = 'Verbindung getrennt';
      $('notice').textContent = 'Dein Freund hat das Spiel verlassen.';
    } else if (reconnecting) {
      text = 'Verbindung unterbrochen…';
      $('notice').textContent = 'Verbindung wird wiederhergestellt…';
    } else if (state.winner) {
      turn.classList.add('over');
      if (state.winner === 'draw') text = 'Unentschieden';
      else text = state.winner === mySide ? 'Du hast gewonnen!' : 'Du hast verloren.';
      $('notice').textContent = state.reason;
    } else if (myTurn) {
      turn.classList.add('mine');
      text = 'Du bist am Zug';
      if (state.chain) $('notice').textContent = 'Du musst weiterspringen.';
      else if (forced) $('notice').textContent = 'Schlagzwang: Du musst eine Figur schlagen.';
      else $('notice').textContent = '';
    } else {
      text = connected ? 'Dein Freund ist am Zug' : 'Verbindung getrennt';
      if (connected) $('notice').textContent = '';
    }
    turn.textContent = text;

    $('counts').textContent =
      'Schach: ' + E.countPieces(state, CHESS) + ' Figuren · Checkers: ' + E.countPieces(state, CHECKERS) + ' Steine';
    $('role-text').textContent = 'Du spielst ' + SIDE_NAME[mySide];
    $('btn-rematch').hidden = !(isHost && connected && !reconnecting && state.winner);
  }

  /* ---------- Bedienung ---------- */
  function leave() { cleanup(true); $('join-go').disabled = false; $('join-error').textContent = ''; show('menu'); }

  $('btn-host').addEventListener('click', () => show('host'));
  $('btn-join').addEventListener('click', () => { show('join'); $('join-code').focus(); });
  document.querySelectorAll('[data-role]').forEach(b => b.addEventListener('click', () => {
    roleChoice = b.dataset.role;
    startHosting();
  }));
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => show('menu')));
  document.querySelectorAll('[data-leave]').forEach(b => b.addEventListener('click', leave));
  $('join-go').addEventListener('click', () => startJoining($('join-code').value));
  $('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') startJoining($('join-code').value); });
  $('btn-rematch').addEventListener('click', beginRound);
  window.addEventListener('pagehide', () => cleanup(true));

  function copy(text, btn, label) {
    const done = () => { const old = btn.textContent; btn.textContent = label; setTimeout(() => (btn.textContent = old), 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => window.prompt('Zum Kopieren:', text));
    else window.prompt('Zum Kopieren:', text);
  }
  $('copy-code').addEventListener('click', e => copy(code, e.currentTarget, 'Kopiert!'));
  $('copy-link').addEventListener('click', e =>
    copy(location.origin + location.pathname + '?code=' + code, e.currentTarget, 'Kopiert!'));

  // Beitritt per Link (?code=ABCDE)
  const param = new URLSearchParams(location.search).get('code');
  if (param) { show('join'); $('join-code').value = param.toUpperCase().slice(0, 5); }
})();
