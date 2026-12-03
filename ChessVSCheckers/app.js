/* Chess vs Checkers – Oberfläche und Online-Verbindung (PeerJS / WebRTC, kein eigener Server nötig) */
(function () {
  'use strict';
  const E = window.CvCEngine;
  const CHESS = E.CHESS, CHECKERS = E.CHECKERS;
  const PREFIX = 'greenthumb-cvc-';
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const $ = id => document.getElementById(id);
  const screens = ['menu', 'host', 'wait', 'join', 'game'];

  let peer = null, conn = null;
  let isHost = false, roleChoice = 'random', code = '';
  let mySide = null, state = null, selected = null, connected = false;

  function peerOptions() {
    return {
      secure: true,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
          {
             urls: 'turn:openrelay.metered.ca:80',
             username: 'openrelayproject',
             credential: 'openrelayproject'
           },
           {
             urls: 'turn:openrelay.metered.ca:443',
             username: 'openrelayproject',
             credential: 'openrelayproject'
           },
           {
             urls: 'turns:openrelay.metered.ca:443?transport=tcp',
             username: 'openrelayproject',
             credential: 'openrelayproject'
           }
        ]
      }
    };
  }

  const GLYPH = { p: '\u265F', n: '\u265E', b: '\u265D', r: '\u265C', q: '\u265B', k: '\u265A' };
  const SIDE_NAME = { chess: 'Schach (weiß)', checkers: 'Checkers (rot)' };

  function show(name) {
    screens.forEach(s => $('screen-' + s).classList.toggle('active', s === name));
    window.scrollTo(0, 0);
  }

  /* ---------- Verbindung ---------- */
  function cleanup() {
    connected = false;
    try { if (conn) conn.close(); } catch (e) {}
    try { if (peer) peer.destroy(); } catch (e) {}
    conn = null; peer = null; state = null; selected = null; mySide = null;
  }

  function randomCode() {
    let c = '';
    for (let i = 0; i < 5; i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return c;
  }

  function startHosting() {
    if (typeof Peer === 'undefined') {
      show('wait');
      $('host-code').textContent = '–';
      $('wait-status').textContent = 'Die Online-Bibliothek konnte nicht geladen werden. Bitte Internetverbindung prüfen und Seite neu laden.';
      return;
    }
    isHost = true;
    code = randomCode();
    $('host-code').textContent = code;
    $('wait-status').textContent = 'Code wird erstellt…';
    show('wait');

    peer = new Peer(PREFIX + code, peerOptions());
    peer.on('open', () => { $('wait-status').textContent = 'Warte auf deinen Freund…'; });
    peer.on('connection', c => {
      if (conn) { c.on('open', () => c.close()); return; }
      conn = c;
      bindConn();
    });
    peer.on('error', err => {
      if (err.type === 'unavailable-id') { cleanup(); startHosting(); return; }
      $('wait-status').textContent = 'Verbindungsfehler: ' + err.type;
    });
  }

  function startJoining(inputCode) {
    const c = inputCode.trim().toUpperCase();
    const errEl = $('join-error');
    errEl.textContent = '';
    if (c.length !== 5) { errEl.textContent = 'Der Code hat 5 Zeichen.'; return; }
    if (typeof Peer === 'undefined') { errEl.textContent = 'Die Online-Bibliothek konnte nicht geladen werden. Bitte Seite neu laden.'; return; }
    isHost = false;
    $('join-go').disabled = true;
    errEl.textContent = 'Verbinde…';

    peer = new Peer(undefined, peerOptions());
    peer.on('open', () => {
      conn = peer.connect(PREFIX + c, { reliable: true });
      bindConn();
      setTimeout(() => {
        if (!connected && $('screen-join').classList.contains('active')) {
          errEl.textContent = 'Keine Verbindung. Bleibt der Host auf der Warteseite? Prüfe VPN/Firewall und versuche es erneut.';
          $('join-go').disabled = false;
        }
      }, 20000);
    });
    peer.on('error', err => {
      $('join-go').disabled = false;
      errEl.textContent = err.type === 'peer-unavailable'
        ? 'Diesen Code gibt es nicht. Bitte prüfen.'
        : 'Verbindungsfehler: ' + err.type;
    });
  }

  function bindConn() {
    const onOpen = () => {
      if (connected) return;
      connected = true;
      if (isHost) beginRound();
    };
    conn.on('open', onOpen);
    if (conn.open) onOpen();
    conn.on('data', onData);
    conn.on('close', () => {
      if (!connected) return;
      connected = false;
      $('notice').textContent = 'Die Verbindung wurde getrennt.';
      $('btn-rematch').hidden = true;
      render();
    });
  }

  function send(msg) { if (conn && connected) conn.send(msg); }

  function onData(msg) {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'start') {
      startRound(msg.side);
    } else if (msg.type === 'move' && state && !state.winner && state.turn !== mySide) {
      const next = E.applyMove(state, msg.move);
      if (next) { state = next; afterMove(); }
    }
  }

  /* ---------- Runde starten ---------- */
  function beginRound() {
    let host;
    if (roleChoice === 'host-chess') host = CHESS;
    else if (roleChoice === 'guest-chess') host = CHECKERS;
    else host = Math.random() < 0.5 ? CHESS : CHECKERS;
    const guest = host === CHESS ? CHECKERS : CHESS;
    send({ type: 'start', side: guest });
    startRound(host);
  }

  function startRound(side) {
    mySide = side;
    state = E.newGame();
    selected = null;
    show('game');
    render();
  }

  /* ---------- Spielzüge ---------- */
  function doMove(mv) {
    const next = E.applyMove(state, mv);
    if (!next) return;
    state = next;
    send({ type: 'move', move: { from: mv.from, to: mv.to } });
    afterMove();
  }

  function afterMove() {
    selected = (state.chain && state.turn === mySide) ? { x: state.chain.x, y: state.chain.y } : null;
    render();
  }

  function onCell(x, y) {
    if (!state || state.winner || !connected || state.turn !== mySide) return;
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

    const myTurn = state.turn === mySide && !state.winner && connected;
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
    if (state.winner) {
      turn.classList.add('over');
      if (state.winner === 'draw') text = 'Unentschieden';
      else text = state.winner === mySide ? 'Du hast gewonnen!' : 'Du hast verloren.';
      $('notice').textContent = state.reason;
    } else if (myTurn) {
      turn.classList.add('mine');
      text = 'Du bist am Zug';
      if (state.chain) $('notice').textContent = 'Du musst weiterspringen.';
      else if (forced) $('notice').textContent = 'Schlagzwang: Du musst eine Figur schlagen.';
      else if (connected) $('notice').textContent = '';
    } else {
      text = connected ? 'Dein Freund ist am Zug' : 'Verbindung getrennt';
      if (connected) $('notice').textContent = '';
    }
    turn.textContent = text;

    $('counts').textContent =
      'Schach: ' + E.countPieces(state, CHESS) + ' Figuren · Checkers: ' + E.countPieces(state, CHECKERS) + ' Steine';
    $('role-text').textContent = 'Du spielst ' + SIDE_NAME[mySide];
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
