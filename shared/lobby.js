/* GreenThumbGames – Startmenü, Lobby und Synchronisation für 1 bis 4 Spieler
 *
 * Der Host hält den Spielzustand. Gäste schicken nur Aktionen, der Host prüft sie mit der Engine
 * und verteilt danach den neuen Stand. Verlorene Nachrichten werden wiederholt.
 *
 * Engine (ohne Oberfläche, ohne Netzwerk):
 *   newGame(options, seats)          -> state            seats = [0, 1, ...]
 *   apply(state, seat, action, now)  -> neuer state | null (ungültig)
 *   drop(state, seat)                -> state            Spieler hat das Spiel verlassen
 *   tick(state, now)                 -> neuer state | null   (optional, für Zeitlimits)
 *   view(state, now)                 -> Stand, der verschickt wird   (optional)
 *
 * Oberfläche: mount(element, api) -> { update(view, players), destroy() }
 *   api: { me, isHost, gid, act(action), restart() }
 */
(function (global) {
  'use strict';

  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const PING = 3000, SLOW_PING = 30000;

  function randomString(len, chars) {
    let s = '';
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  // Kleiner DOM-Helfer. Namen von Mitspielern werden immer als Text eingesetzt, nie als HTML.
  function h(tag, attrs, ...children) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'class') el.className = v;
      else if (v !== false && v !== null && v !== undefined) el.setAttribute(k, v === true ? '' : v);
    }
    children.flat().forEach(c => {
      if (c !== null && c !== undefined && c !== false) el.append(c);
    });
    return el;
  }

  const store = {
    get(k) { try { return sessionStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { sessionStorage.setItem(k, v); } catch (e) {} }
  };

  const colorOf = seat => 'var(--p' + seat + ')';

  function start(cfg) {
    const root = document.getElementById('app');
    const many = cfg.max > 2;

    let room = null, isHost = false, code = '', myName = store.get('gt-name') || '';
    let screen = 'menu', view = null;           // view: zuletzt dargestellter Spielzustand
    let players = [], me = 0, options = {}, gid = '', rev = 0, phase = 'lobby';
    let game = null;                            // Host: voller Zustand
    let ui = null, uiGid = null;
    let timer = null, lastPing = 0, lastBeat = 0, lastHeard = 0;
    let outbox = [], pid = '', linkLost = false, statusText = '';
    const peers = new Map();                    // Host: peerId -> seat

    const qs = new URLSearchParams(location.search);
    const isPartyMode = qs.get('party') === '1';
    const partyRole = qs.get('role') || '';
    const partyCode = (qs.get('code') || '').trim().toUpperCase().slice(0, 5);
    const partyName = (qs.get('name') || '').trim().slice(0, 16);
    const partyTargetPlayers = Math.max(cfg.min, Math.min(cfg.max, Number(qs.get('players')) || cfg.min));
    if (isPartyMode && partyName) myName = partyName;

    cfg.options.forEach(o => {
      options[o.key] = o.default;
      if (isPartyMode && o.key === 'architect' && o.choices.some(c => c[0] === 'random')) {
        options[o.key] = 'random';
      }
    });

    if (isPartyMode) {
      const style = document.createElement('style');
      style.textContent = '.topbar,.gt-topbar,#btn-lobby,#btn-leave,.field:has(.select),.gt-footer-bar .ghost{display:none!important}';
      document.head.appendChild(style);
    }

    /* ---------- Verbindung ---------- */
    function reset() {
      if (ui) ui.destroy();
      if (room) room.close();
      clearInterval(timer);
      ui = null; uiGid = null; room = null; timer = null; game = null; view = null;
      players = []; outbox = []; peers.clear(); gid = ''; rev = 0; phase = 'lobby';
      linkLost = false; statusText = ''; isHost = false; me = 0;
    }

    function host(forcedCode) {
      reset();
      isHost = true;
      code = (typeof forcedCode === 'string' && forcedCode.length === 5) ? forcedCode : randomString(5, CODE_CHARS);
      players = [{ name: myName || 'Spieler 1', online: true, left: false }];
      statusText = 'Verbinde mit Relays…';
      room = global.GTRoom.create({
        game: cfg.id, code, isHost: true,
        onMessage: onHostMessage,
        onStatus: s => {
          if (s === 'ready') statusText = '';
          if (s === 'failed') statusText = 'Keine Verbindung zu den Servern. Prüfe Internet, VPN oder Firewall.';
          if (screen === 'lobby') showLobby();
        }
      });
      timer = setInterval(hostTick, 500);
      showLobby();
      if (isPartyMode && window.parent && window.parent !== window) {
        try { window.parent.postMessage({ type: 'gt-party-code', code }, '*'); } catch (e) {}
      }
      if (isPartyMode && players.length >= partyTargetPlayers) {
        setTimeout(() => { if (phase === 'lobby') startGame(); }, 350);
      }
    }

    function join(input) {
      const c = input.trim().toUpperCase();
      if (c.length !== 5) { showJoin(c, 'Der Code hat 5 Zeichen.'); return; }
      reset();
      code = c;
      pid = store.get('gt-pid-' + cfg.id + c) || randomString(16, 'abcdefghijklmnopqrstuvwxyz0123456789');
      store.set('gt-pid-' + cfg.id + c, pid);
      room = global.GTRoom.create({
        game: cfg.id, code, isHost: false,
        onMessage: onGuestMessage,
        onStatus: s => {
          if (s === 'lost') { linkLost = true; refresh(); }
          if (s === 'linked') { linkLost = false; sendJoin(); }
          if (s === 'failed') { reset(); showJoin(c, 'Kein Host gefunden. Stimmt der Code, und ist der Host noch auf der Seite?'); }
        }
      });
      timer = setInterval(guestTick, 500);
      showJoin(c, 'Suche den Host…', true);
    }

    /* ---------- Host ---------- */
    function snapshot(seat, peer, ack) {
      room.send({
        type: 'state', phase, gid, rev, you: seat, ack,
        options,
        players: players.map(p => ({ name: p.name, online: p.online, left: p.left })),
        game: game ? (cfg.engine.view ? cfg.engine.view(game, Date.now()) : game) : null
      }, peer);
    }

    function broadcast() {
      rev++;
      peers.forEach((seat, peer) => snapshot(seat, peer, players[seat] && players[seat].ack));
      refresh();
    }

    function findSeat(id) { return players.findIndex(p => p.pid === id); }

    function onHostMessage(m) {
      if (typeof m.pid !== 'string') return;
      let seat = findSeat(m.pid);

      if (m.type === 'join') {
        if (seat < 0) {
          if (phase !== 'lobby') { room.send({ type: 'reject', why: 'Das Spiel läuft bereits.' }, m.from); return; }
          if (players.length >= cfg.max) { room.send({ type: 'reject', why: 'Der Raum ist voll.' }, m.from); return; }
          const name = String(m.name || '').trim().slice(0, 16) || 'Spieler ' + (players.length + 1);
          players.push({ pid: m.pid, name, online: true, left: false, ack: 0 });
          seat = players.length - 1;
        }
      }
      if (seat < 1) return;

      const p = players[seat];
      // alte Verbindung desselben Spielers vergessen (Seite neu geladen)
      peers.forEach((s, peer) => { if (s === seat && peer !== m.from) peers.delete(peer); });
      peers.set(m.from, seat);
      const changed = !p.online || p.left && m.type === 'join';
      p.online = true;
      p.seen = Date.now();
      p.peer = m.from;

      if (m.type === 'leave') { removePlayer(seat); return; }
      if (m.type === 'bye') {                 // Tab geschlossen oder neu geladen
        if (phase === 'lobby') removePlayer(seat);   // in der Lobby einfach austragen
        else { p.online = false; broadcast(); }      // im Spiel den Platz freihalten
        return;
      }
      if (m.type === 'act' && Number.isFinite(m.aid) && m.aid > p.ack) {
        p.ack = m.aid;
        if (m.gid === gid && !p.left && applyAction(seat, m.action)) return;
      }
      if (m.type === 'join' || changed) {
        broadcast();
        if (isPartyMode && isHost && phase === 'lobby' && players.length >= partyTargetPlayers) {
          setTimeout(() => { if (phase === 'lobby' && players.length >= partyTargetPlayers) startGame(); }, 400);
        }
      }
      else snapshot(seat, m.from, p.ack);
    }

    function applyAction(seat, action) {
      if (!game || !action) return false;
      const next = cfg.engine.apply(game, seat, action, Date.now());
      if (!next) return false;
      game = next;
      broadcast();
      return true;
    }

    function removePlayer(seat) {
      const p = players[seat];
      if (!p || seat === 0) return;
      if (phase === 'lobby') {
        peers.delete(p.peer);
        players.splice(seat, 1);
        peers.forEach((s, peer) => { if (s > seat) peers.set(peer, s - 1); });
      } else {
        p.left = true; p.online = false;
        game = cfg.engine.drop(game, seat);
      }
      broadcast();
    }

    function startGame() {
      if (players.length < cfg.min) return;
      // Spieler, die inzwischen weg sind, kommen nicht in die neue Runde
      for (let i = players.length - 1; i > 0; i--) {
        if (!players[i].left) continue;
        peers.delete(players[i].peer);
        players.splice(i, 1);
        peers.forEach((s, peer) => { if (s > i) peers.set(peer, s - 1); });
      }
      if (players.length < cfg.min) { phase = 'lobby'; game = null; broadcast(); return; }
      gid = randomString(8, CODE_CHARS);
      game = cfg.engine.newGame(options, players.map((_, i) => i));
      phase = 'game';
      broadcast();
    }

    function hostTick() {
      const now = Date.now();
      let changed = false;
      peers.forEach((seat, peer) => {
        const p = players[seat];
        if (!p || !p.online) return;
        if (now - p.seen > (room.isSlow(peer) ? SLOW_PING : PING) * 3.5) { p.online = false; changed = true; }
      });
      if (game && cfg.engine.tick) {
        const next = cfg.engine.tick(game, now);
        if (next) { game = next; changed = true; }
      }
      if (changed) broadcast();
    }

    /* ---------- Gast ---------- */
    function sendJoin() { room.send({ type: 'join', pid, name: myName }); }

    function guestTick() {
      const now = Date.now();
      if (!room.isLinked()) {
        if (now - lastPing > 2000) { lastPing = now; sendJoin(); }
        return;
      }
      const every = room.isSlow() ? SLOW_PING : PING;
      if (now - lastPing >= every) {
        lastPing = now;
        if (outbox.length) sendHead();
        else room.send({ type: 'ping', pid });
      }
      const silent = now - lastHeard > every * 3.5;
      if (silent !== linkLost && lastHeard) { linkLost = silent; refresh(); }
    }

    function sendHead() {
      const a = outbox[0];
      room.send({ type: 'act', pid, gid: a.gid, aid: a.aid, action: a.action });
    }

    function onGuestMessage(m) {
      if (m.type === 'reject') { reset(); showJoin(code, String(m.why)); return; }
      if (m.type === 'closed') { reset(); showJoin('', 'Der Host hat das Spiel beendet.'); return; }
      if (m.type !== 'state' || !Array.isArray(m.players)) return;
      lastHeard = Date.now();
      const wasLost = linkLost;
      linkLost = false;
      if (outbox.length && m.ack >= outbox[0].aid) {
        outbox.shift();
        if (outbox.length) sendHead();
      }
      if (m.rev < rev) return;
      const same = m.rev === rev && !wasLost && screen !== 'join';
      rev = m.rev; phase = m.phase; gid = m.gid; me = m.you;
      players = m.players; options = m.options; view = m.game;
      if (!same) refresh();
    }

    /* ---------- gemeinsame Aktionen ---------- */
    let lastAid = 0;
    function act(action) {
      // nie direkt aus update() heraus rekursiv anwenden
      setTimeout(() => {
        if (!room) return;
        if (isHost) { applyAction(0, action); return; }
        lastAid = Math.max(lastAid + 1, Date.now());
        outbox.push({ aid: lastAid, gid, action });
        if (outbox.length === 1) sendHead();
      }, 0);
    }

    function leave() {
      if (room) {
        if (isHost) peers.forEach((_, peer) => room.send({ type: 'closed' }, peer));
        else room.send({ type: 'leave', pid });
      }
      const r = room;
      room = null;
      setTimeout(() => r && r.close(), 300);
      reset();
      showMenu();
    }

    window.addEventListener('pagehide', () => {
      if (!room) return;
      if (isHost) peers.forEach((_, peer) => room.send({ type: 'closed' }, peer));
      else room.send({ type: 'bye', pid });
    });
    window.addEventListener('beforeunload', e => {
      if (isHost && room && phase === 'game' && players.length > 1) { e.preventDefault(); e.returnValue = ''; }
    });

    /* ---------- Bildschirme ---------- */
    function set(name, ...children) {
      if (ui) { ui.destroy(); ui = null; uiGid = null; }
      screen = name;
      root.classList.remove('wide');
      root.replaceChildren(...children.filter(Boolean));
    }

    const title = () => h('h1', { class: 'title' }, cfg.title[0] + ' ', h('span', { class: 'vs' }, cfg.title[1]));

    function nameField() {
      return h('label', { class: 'field' }, h('span', null, 'Dein Name (optional)'),
        h('input', {
          class: 'text-input', id: 'name', maxlength: '16', value: myName, autocomplete: 'nickname',
          oninput: e => { myName = e.target.value.trim(); store.set('gt-name', myName); }
        }));
    }

    const playerBadge = () => h('span', { class: 'gt-pill' },
      'Online · ' + (cfg.min === cfg.max ? (cfg.min + ' Spieler') : (cfg.min + '–' + cfg.max + ' Spieler')));

    function showMenu() {
      const rules = h('ul', { class: 'rules' });
      rules.innerHTML = cfg.rules.map(r => '<li>' + r + '</li>').join('');
      set('menu',
        h('div', { class: 'gt-hero' },
          h('div', { class: 'gt-hero-head' }, title(), playerBadge()),
          h('p', { class: 'lead' }, cfg.lead)),
        h('div', { class: 'gt-menu-grid' },
          h('div', { class: 'panel' },
            h('h2', null, 'Spiel starten'),
            h('p', null, 'Einer erstellt den Raum und teilt Code oder Link – ' + (many ? 'die anderen treten' : 'dein Freund tritt') + ' direkt bei.'),
            nameField(),
            h('div', { class: 'btn-row' },
              h('button', { class: 'btn primary', id: 'btn-host', onclick: host }, 'Spiel erstellen'),
              h('button', { class: 'btn', id: 'btn-join', onclick: () => showJoin('', '') }, 'Spiel beitreten'))),
          h('div', { class: 'panel' }, h('h2', null, 'Regeln'), rules)));
      window.scrollTo(0, 0);
    }

    function showJoin(value, message, busy) {
      const input = h('input', {
        class: 'code-input', id: 'join-code', maxlength: '5', autocomplete: 'off', autocapitalize: 'characters',
        spellcheck: 'false', placeholder: 'ABCDE', 'aria-label': 'Spielcode', value,
        onkeydown: e => { if (e.key === 'Enter' && !busy) join(e.target.value); }
      });
      set('join',
        h('div', { class: 'gt-shell--narrow', style: 'margin:0 auto' },
          h('div', { class: 'gt-hero' },
            h('h1', { class: 'title' }, 'Spiel ', h('span', { class: 'vs' }, 'beitreten')),
            h('p', { class: 'lead' }, 'Gib den 5-stelligen Raumcode ein, den dein Freund dir geschickt hat.')),
          h('div', { class: 'panel' },
            h('label', { class: 'field' }, h('span', null, 'Raumcode'), input),
            nameField(),
            h('p', { class: 'error', role: 'alert' }, message || ''),
            h('div', { class: 'gt-footer-bar' },
              h('button', { class: 'btn ghost', onclick: leave }, 'Zurück'),
              h('button', { class: 'btn primary', id: 'join-go', disabled: !!busy, onclick: () => join(input.value) }, 'Beitreten')))));
    }

    function copy(text, btn) {
      const done = () => { const old = btn.textContent; btn.textContent = 'Kopiert!'; setTimeout(() => (btn.textContent = old), 1500); };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => window.prompt('Zum Kopieren:', text));
      else window.prompt('Zum Kopieren:', text);
    }

    function showLobby() {
      const optionFields = cfg.options.map(o => h('label', { class: 'field' }, h('span', null, o.label),
        h('select', {
          class: 'select', id: 'opt-' + o.key, disabled: !isHost,
          onchange: e => { options[o.key] = o.choices[e.target.selectedIndex][0]; broadcast(); }
        }, o.choices.map(([v, label]) => h('option', { selected: v === options[o.key] }, label)))));
      const missing = cfg.min - players.length;
      set('lobby',
        h('div', { class: 'gt-hero' },
          h('div', { class: 'gt-hero-head' },
            h('h1', { class: 'title' }, isHost ? 'Lobby ' : 'Warteraum ', h('span', { class: 'vs' }, isHost ? 'erstellt' : 'beigetreten')),
            playerBadge()),
          h('p', { class: 'lead' }, isHost
            ? 'Teile den Code oder Einladungslink mit deinen Freunden.'
            : 'Verbunden – warte, bis der Host das Spiel startet.')),
        h('div', { class: 'gt-menu-grid' },
          h('div', { class: 'panel' },
            h('div', { class: 'gt-code-hero' },
              h('span', { class: 'gt-code-hero-label' }, 'Raumcode'),
              h('div', { class: 'gt-code-value', id: 'host-code' }, code),
              h('div', { class: 'gt-copy-row' },
                h('button', { class: 'btn sm', onclick: e => copy(code, e.currentTarget) }, 'Code kopieren'),
                h('button', { class: 'btn sm', onclick: e => copy(location.origin + location.pathname + '?code=' + code, e.currentTarget) }, 'Link kopieren'))),
            statusText ? h('p', { class: 'error' }, statusText) : h('p', { class: 'gt-status' }, isHost ? 'Bereit für Mitspieler.' : 'Mit dem Host verbunden.')),
          h('div', { class: 'panel' },
            h('h2', null, 'Spieler (' + players.length + '/' + cfg.max + ')'),
            h('ul', { class: 'players', id: 'player-list' }, players.map((p, i) => h('li', null,
              h('span', { class: 'dot', style: 'background:' + colorOf(i) }),
              h('span', null, p.name + (i === me ? ' (du)' : '')),
              h('small', null, i === 0 ? 'Host' : (p.online ? '' : 'getrennt'))))),
            optionFields,
            h('div', { class: 'gt-footer-bar' },
              h('button', { class: 'btn ghost', onclick: leave }, isHost ? 'Abbrechen' : 'Verlassen'),
              isHost ? h('button', { class: 'btn primary', id: 'btn-start', disabled: missing > 0, onclick: startGame },
                missing > 0 ? 'Warte auf Mitspieler…' : (players.length === 1 ? 'Allein starten' : 'Spiel starten')) : null))));
    }

    function showGame() {
      const area = h('div', { id: 'game-area' });
      const banner = h('div', { class: 'notice warn', id: 'net-banner' });
      set('game', banner, area,
        h('div', { class: 'game-actions' },
          isHost ? h('button', { class: 'btn', id: 'btn-lobby', onclick: () => { phase = 'lobby'; game = null; view = null; broadcast(); } }, 'Zur Lobby') : null,
          h('button', { class: 'btn ghost', id: 'btn-leave', onclick: leave }, 'Spiel verlassen')));
      root.classList.add('wide');
      uiGid = gid;
      ui = cfg.mount(area, { me, isHost, gid, act, restart: startGame });
      window.scrollTo(0, 0);
    }

    // Anzeige an den aktuellen Stand anpassen
    function refresh() {
      if (!room) return;
      if (phase === 'lobby') { showLobby(); return; }
      const state = isHost ? (cfg.engine.view ? cfg.engine.view(game, Date.now()) : game) : view;
      if (!state) return;
      if (screen !== 'game' || uiGid !== gid) showGame();
      const away = players.filter((p, i) => i !== me && !p.online && !p.left).map(p => p.name);
      const banner = document.getElementById('net-banner');
      banner.textContent = linkLost ? 'Verbindung unterbrochen. Verbinde neu…' : (away.length ? 'Getrennt: ' + away.join(', ') + ' ' : '');
      // Der Host kann getrennte Spieler entfernen, damit das Spiel nicht hängen bleibt
      if (isHost) {
        players.forEach((p, i) => {
          if (i && !p.online && !p.left) banner.append(h('button', { class: 'btn', onclick: () => removePlayer(i) }, p.name + ' entfernen'));
        });
      }
      ui.update(state, players);
    }

    showMenu();
    if (isPartyMode) {
      if (partyRole === 'host') {
        host(partyCode || undefined);
      } else if (partyRole === 'guest' && partyCode.length === 5) {
        join(partyCode);
      }
    } else {
      const param = qs.get('code');
      if (param) showJoin(param.toUpperCase().slice(0, 5), '');
    }
  }

  // Punkteleiste, die alle Spiele benutzen
  function scoreboard(el, players, me, text, turn) {
    el.replaceChildren(...players.map((p, i) => h('div', {
      class: 'chip' + (turn === i ? ' turn-now' : '') + (p.left ? ' gone' : '')
    },
      h('span', { class: 'dot', style: 'background:' + colorOf(i) }),
      h('span', null, p.name + (i === me ? ' (du)' : '') + (p.left ? ' – weg' : '')),
      h('b', null, text(i)))));
  }

  global.GT = { start, h, colorOf, scoreboard, store };
})(window);
