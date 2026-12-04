/* Ultimate Tic Tac Toe – Oberfläche und Online-Verbindung (MQTT über WSS + ntfy.sh-Fallback, siehe net.js) */
(function () {
  'use strict';
  const E = window.UTTTEngine;
  const N = window.UTTTNet;
  const X = E.X, O = E.O;
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const $ = id => document.getElementById(id);
  const screens = ['menu', 'host', 'wait', 'join', 'game'];

  let net = null;
  let isHost = false, roleChoice = 'random', code = '';
  let mySide = null, guestSide = null, state = null, history = [];
  let sessionId = '', roundSeq = 0;
  let linked = false, peerLeft = false, wasLost = false, lastSyncReq = 0;

  const isConnected = () => linked && !peerLeft;

  function show(name) {
    screens.forEach(s => $('screen-' + s).classList.toggle('active', s === name));
    window.scrollTo(0, 0);
  }

  /* ---------- Verbindung ---------- */
  function cleanup() {
    if (net) { try { net.close(true); } catch (e) {} }
    net = null; state = null; mySide = null; guestSide = null; history = [];
    sessionId = ''; roundSeq = 0; linked = false; peerLeft = false; wasLost = false;
  }

  function randomString(len, chars) {
    let s = '';
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  // Spielnachricht mit Session- und Rundenkennung senden
  function gsend(msg) {
    if (net) net.send(Object.assign({ sessionId, roundSeq }, msg));
  }

  function startHosting() {
    isHost = true;
    code = randomString(5, CODE_CHARS);
    sessionId = randomString(8, 'abcdefghijklmnopqrstuvwxyz0123456789');
    roundSeq = 0;
    $('host-code').textContent = code;
    $('wait-status').textContent = 'Verbinde mit Relays…';
    show('wait');
    net = N.createRoomClient({ code, isHost: true, onMessage: onNetMessage, onState: onNetState });
  }

  function startJoining(inputCode) {
    const c = inputCode.trim().toUpperCase();
    const errEl = $('join-error');
    errEl.textContent = '';
    if (c.length !== 5) { errEl.textContent = 'Der Code hat 5 Zeichen.'; return; }
    isHost = false;
    $('join-go').disabled = true;
    errEl.textContent = 'Verbinde…';
    net = N.createRoomClient({ code: c, isHost: false, onMessage: onNetMessage, onState: onNetState });
  }

  function onNetState(s, why) {
    if (s === 'ready') {
      if (!linked) {
        if (isHost) $('wait-status').textContent = 'Warte auf deinen Freund…';
        else $('join-error').textContent = 'Suche den Host…';
      }
    } else if (s === 'linked') {
      const recovered = wasLost;
      linked = true; wasLost = false;
      if (state) {
        if (recovered) requestSync();
        render();
      }
    } else if (s === 'lost') {
      linked = false; wasLost = true;
      if (state) render();
    } else if (s === 'failed') {
      if (isHost) {
        $('wait-status').textContent = 'Keine Verbindung zu den Servern. Prüfe Internet/VPN/Firewall und lade die Seite neu.';
      } else {
        net = null;
        $('join-go').disabled = false;
        $('join-error').textContent = 'Keine Verbindung zum Host. Stimmt der Code und bleibt der Host auf der Warteseite?';
      }
    }
  }

  function onNetMessage(msg) {
    switch (msg.type) {
      case 'hello': if (isHost) handleHello(); break;
      case 'start': if (!isHost) handleStart(msg); break;
      case 'move': handleMove(msg); break;
      case 'sync-req': handleSyncReq(msg); break;
      case 'sync': handleSync(msg); break;
      case 'leave': handleLeave(); break;
    }
  }

  const sameRound = msg => !!state && msg.sessionId === sessionId && msg.roundSeq === roundSeq;

  /* ---------- Runde starten ---------- */
  function handleHello() {
    peerLeft = false;
    if (!state) beginRound();
    else sendStart(); // Gast hat nochmal angeklopft: aktuellen Stand erneut schicken
  }

  function beginRound() {
    let host;
    if (roleChoice === 'host-x') host = X;
    else if (roleChoice === 'guest-x') host = O;
    else host = Math.random() < 0.5 ? X : O;
    guestSide = host === X ? O : X;
    roundSeq += 1;
    startRound(host);
    sendStart();
  }

  function sendStart() {
    gsend({ type: 'start', side: guestSide, history: history.slice() });
  }

  function handleStart(msg) {
    if (msg.side !== X && msg.side !== O) return;
    if (typeof msg.sessionId !== 'string' || !Number.isInteger(msg.roundSeq)) return;
    if (state && msg.sessionId === sessionId && msg.roundSeq === roundSeq) {
      applyHistory(0, msg.history); // gleiche Runde: nur aufholen
      return;
    }
    if (state && msg.sessionId === sessionId && msg.roundSeq < roundSeq) return; // veraltet
    sessionId = msg.sessionId;
    roundSeq = msg.roundSeq;
    peerLeft = false;
    startRound(msg.side);
    applyHistory(0, msg.history);
  }

  function startRound(side) {
    mySide = side;
    state = E.newGame();
    history = [];
    show('game');
    render();
  }

  /* ---------- Spielzüge ---------- */
  function onCell(index) {
    if (!state || state.winner || !isConnected() || state.turn !== mySide) return;
    const next = E.applyMove(state, index);
    if (!next) return;
    state = next;
    history.push(index);
    gsend({ type: 'move', seq: history.length, move: index });
    render();
  }

  function handleMove(msg) {
    if (!sameRound(msg) || state.winner) return;
    if (!Number.isInteger(msg.seq)) return;
    const expected = history.length + 1;
    if (msg.seq < expected) return;                    // schon bekannt
    if (msg.seq > expected) { requestSync(); return; } // Zug verpasst
    if (state.turn === mySide) return;                 // gar nicht der Gegner dran
    const next = E.applyMove(state, msg.move);
    if (!next) { requestSync(); return; }
    state = next;
    history.push(msg.move);
    render();
  }

  /* ---------- Wiederherstellung ---------- */
  function requestSync() {
    const now = Date.now();
    if (!net || !state || now - lastSyncReq < 1000) return;
    lastSyncReq = now;
    gsend({ type: 'sync-req', have: history.length });
  }

  function handleSyncReq(msg) {
    if (!sameRound(msg) || !Number.isInteger(msg.have) || msg.have < 0) return;
    if (msg.have < history.length) gsend({ type: 'sync', start: msg.have, moves: history.slice(msg.have) });
    else if (msg.have > history.length) requestSync(); // der andere weiß mehr als ich
  }

  function handleSync(msg) {
    if (!sameRound(msg) || !Number.isInteger(msg.start)) return;
    applyHistory(msg.start, msg.moves);
  }

  // Spielt fehlende Züge deterministisch nach; jeder Zug wird von der Engine geprüft
  function applyHistory(start, moves) {
    if (!state || !Array.isArray(moves)) return;
    let changed = false;
    for (let i = 0; i < moves.length; i++) {
      const pos = start + i;
      if (pos < history.length) continue;
      if (pos > history.length) break;
      const next = E.applyMove(state, moves[i]);
      if (!next) break;
      state = next;
      history.push(moves[i]);
      changed = true;
    }
    if (changed) render();
  }

  function handleLeave() {
    peerLeft = true;
    if (state) render();
  }

  /* ---------- Darstellung ---------- */
  const MARK = { X: '\u2715', O: '' }; // X als Zeichen, O wird per CSS als Ring gezeichnet

  function render() {
    if (!state) return;
    const connected = isConnected();
    const board = $('board');
    board.innerHTML = '';

    const myTurn = state.turn === mySide && !state.winner && connected;
    const legal = new Set(myTurn ? E.getMoves(state) : []);
    // Felder, in denen der aktuell ziehende Spieler spielen darf (auch für den Gegner sichtbar)
    const playableBoards = new Set(state.winner ? [] : E.getMoves(state).map(i => Math.floor(i / 9)));

    for (let b = 0; b < 9; b++) {
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.setAttribute('role', 'group');
      sub.setAttribute('aria-label', 'Feld ' + (b + 1));
      const result = state.boards[b];
      if (result === X || result === O) sub.classList.add('won', 'won-' + result);
      else if (result === E.DRAW) sub.classList.add('tied');
      if (playableBoards.has(b)) sub.classList.add(myTurn ? 'active' : 'waiting');

      for (let c = 0; c < 9; c++) {
        const index = b * 9 + c;
        const v = state.cells[index];
        const cell = document.createElement('button');
        cell.type = 'button';
        cell.className = 'cell';
        if (v) {
          cell.classList.add('mark-' + v);
          cell.textContent = MARK[v];
        }
        if (state.last === index) cell.classList.add('last');
        if (legal.has(index)) cell.classList.add('legal');
        cell.disabled = !legal.has(index);
        cell.setAttribute('aria-label', 'Feld ' + (b + 1) + ', Zelle ' + (c + 1) + (v ? ', ' + v : ''));
        cell.addEventListener('click', () => onCell(index));
        sub.appendChild(cell);
      }

      if (result === X || result === O) {
        const big = document.createElement('div');
        big.className = 'big mark-' + result;
        big.textContent = MARK[result];
        sub.appendChild(big);
      }
      board.appendChild(sub);
    }

    // Statuszeile
    const turn = $('turn-text');
    const notice = $('notice');
    turn.className = 'turn';
    let text;
    if (state.winner) {
      turn.classList.add('over');
      if (state.winner === 'draw') text = 'Unentschieden';
      else text = state.winner === mySide ? 'Du hast gewonnen!' : 'Du hast verloren.';
      notice.textContent = peerLeft ? 'Dein Freund hat das Spiel verlassen.' : state.reason;
    } else if (!connected) {
      text = peerLeft ? 'Dein Freund ist weg' : 'Verbindung unterbrochen';
      notice.textContent = peerLeft ? 'Dein Freund hat das Spiel verlassen.' : 'Verbinde neu… Das Spiel läuft danach weiter.';
    } else if (myTurn) {
      turn.classList.add('mine');
      text = 'Du bist am Zug';
      notice.textContent = state.next !== null
        ? 'Du musst im markierten Feld spielen.'
        : (state.last === null ? 'Du beginnst: Wähle ein beliebiges Feld.' : 'Freie Wahl: Du darfst in jedem markierten Feld spielen.');
    } else {
      text = 'Dein Freund ist am Zug';
      notice.textContent = '';
    }
    turn.textContent = text;

    $('counts').textContent = 'Felder: X ' + E.countBoards(state, X) + ' · O ' + E.countBoards(state, O);
    $('role-text').textContent = 'Du spielst ' + mySide;
    $('btn-rematch').hidden = !(isHost && connected && state.winner);
  }

  /* ---------- Bedienung ---------- */
  function leave() { cleanup(); $('join-go').disabled = false; $('join-error').textContent = ''; show('menu'); }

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

  // Dem Gegenüber Bescheid sagen, wenn der Tab geschlossen wird
  window.addEventListener('pagehide', () => { if (net) net.close(true); });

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
