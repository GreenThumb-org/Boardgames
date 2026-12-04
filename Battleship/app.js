/* Schiffe versenken – Oberfläche */
(function () {
  'use strict';
  const E = window.BattleshipEngine;
  const { h, scoreboard, store } = window.GT;
  const COLS = 'ABCDEFGHIJ';
  const coord = c => COLS[c % 10] + (Math.floor(c / 10) + 1);

  function mount(el, api) {
    const key = 'gt-fleet-' + api.gid + '-' + api.me;
    let fleet = [];                 // eigene Schiffe, bleiben nur in diesem Browser
    try { fleet = JSON.parse(store.get(key)) || []; } catch (e) {}
    let selected = 0, vertical = false, hover = null;
    let state = null, players = [], answered = '', revealed = false, sentReady = false;

    const scores = h('div', { class: 'scores' });
    const turn = h('div', { class: 'turn' });
    const notice = h('div', { class: 'notice' });
    const tools = h('div', { class: 'tools' });
    const seas = h('div', { class: 'seas' });
    const again = h('button', { class: 'btn primary', id: 'btn-again', onclick: api.restart }, 'Neues Spiel');
    el.append(scores, turn, notice, tools, seas, h('div', { class: 'game-actions' }, again));

    function makeSea(title, onClick) {
      const grid = h('div', { class: 'sea', role: 'grid', 'aria-label': title });
      const cells = [];
      grid.append(h('span'));
      for (let c = 0; c < 10; c++) grid.append(h('span', { class: 'label' }, COLS[c]));
      for (let i = 0; i < 100; i++) {
        if (i % 10 === 0) grid.append(h('span', { class: 'label' }, String(i / 10 + 1)));
        const b = h('button', { type: 'button', class: 'water', 'data-cell': i, onclick: () => onClick(i) });
        cells.push(b);
        grid.append(b);
      }
      const caption = h('h2', null, title);
      return { box: h('div', { class: 'sea-box' }, caption, grid), grid, cells, caption };
    }

    const own = makeSea('Deine Flotte', placeAt);
    const enemy = makeSea('Gegner', shoot);
    seas.append(enemy.box, own.box);

    const inSetup = () => state && state.phase === 'setup' && !state.ready[api.me] && !sentReady;
    const complete = () => E.SHIPS.every((_, i) => fleet[i]);
    const save = () => store.set(key, JSON.stringify(fleet));

    function preview(cell) {
      const len = E.SHIPS[selected].len;
      const row = Math.floor(cell / 10), col = cell % 10;
      // am Rand hereinschieben, damit das Schiff ins Feld passt
      return E.shipCells(vertical ? Math.min(row, 10 - len) : row, vertical ? col : Math.min(col, 10 - len), len, vertical);
    }

    function placeAt(cell) {
      if (!inSetup()) return;
      const hit = fleet.findIndex(s => s && s.cells.includes(cell));
      if (hit >= 0) {              // gesetztes Schiff wieder aufnehmen
        selected = hit;
        vertical = fleet[hit].cells[1] - fleet[hit].cells[0] === 10;
        fleet[hit] = null;
      } else {
        const cells = preview(cell);
        if (selected === null || !E.fits(fleet, cells)) return;
        fleet[selected] = { cells };
        const next = E.SHIPS.findIndex((_, i) => !fleet[i]);
        selected = next < 0 ? null : next;
      }
      save();
      render();
    }

    function rotate() { vertical = !vertical; drawOwn(); drawTools(); }

    function shoot(cell) {
      if (!state || state.phase !== 'play' || state.pending || state.turn !== api.me) return;
      if (state.shots[1 - api.me][cell] !== '.') return;
      api.act({ t: 'shot', cell });
    }

    own.grid.addEventListener('pointerover', e => {
      if (e.target.dataset.cell === undefined) return;
      hover = +e.target.dataset.cell;
      drawOwn();
    });
    own.grid.addEventListener('focusin', e => {
      if (e.target.dataset.cell === undefined) return;
      hover = +e.target.dataset.cell;
      drawOwn();
    });
    own.grid.addEventListener('pointerleave', () => { hover = null; drawOwn(); });
    let lastWheel = 0;
    own.grid.addEventListener('wheel', e => {
      if (!inSetup()) return;
      e.preventDefault();
      if (Date.now() - lastWheel > 150) { lastWheel = Date.now(); rotate(); }
    }, { passive: false });
    own.grid.addEventListener('contextmenu', e => { if (inSetup()) { e.preventDefault(); rotate(); } });
    const onKey = e => {
      if (inSetup() && ['r', 'q', 'e'].includes(e.key.toLowerCase()) && e.target.tagName !== 'INPUT' && !e.ctrlKey && !e.metaKey) rotate();
    };
    window.addEventListener('keydown', onKey);

    function drawTools() {
      tools.hidden = !inSetup();
      if (tools.hidden) return;
      tools.replaceChildren(
        ...E.SHIPS.map((s, i) => h('button', {
          class: 'btn ship-btn' + (selected === i ? ' primary' : '') + (fleet[i] ? ' placed' : ''),
          onclick: () => { selected = i; fleet[i] = null; save(); render(); }
        }, s.name + ' (' + s.len + ')')),
        h('span', { class: 'break' }),
        h('button', { class: 'btn', onclick: rotate }, 'Drehen: ' + (vertical ? 'senkrecht' : 'waagrecht')),
        h('button', { class: 'btn', id: 'btn-random', onclick: () => { fleet = E.randomFleet(); selected = null; save(); render(); } }, 'Zufällig'),
        h('button', { class: 'btn', onclick: () => { fleet = []; selected = 0; save(); render(); } }, 'Leeren'),
        h('button', {
          class: 'btn primary', id: 'btn-ready', disabled: !complete(),
          onclick: () => { sentReady = true; api.act({ t: 'ready' }); render(); }
        }, 'Bereit')
      );
    }

    function drawOwn() {
      if (!state) return;
      const shots = state.shots[api.me];
      const ghost = inSetup() && selected !== null && !fleet[selected] && hover !== null &&
        !fleet.some(s => s && s.cells.includes(hover)) ? preview(hover) : null;
      const ok = ghost && E.fits(fleet, ghost);
      own.cells.forEach((b, i) => {
        let cls = 'water';
        if (fleet.some(s => s && s.cells.includes(i))) cls += ' ship';
        if (shots[i] !== '.') cls += ' shot-' + shots[i];
        if (ghost && ghost.includes(i)) cls += ok ? ' ghost' : ' ghost bad';
        if (state.last && state.last.by !== api.me && state.last.cell === i) cls += ' last';
        if (state.pending && state.pending.by !== api.me && state.pending.cell === i) cls += ' pending';
        b.className = cls;
        b.disabled = !inSetup();
        b.setAttribute('aria-label', coord(i));
      });
    }

    function drawEnemy() {
      const other = 1 - api.me;
      enemy.box.hidden = state.phase === 'setup';
      enemy.caption.textContent = 'Flotte von ' + (players[other] ? players[other].name : 'Gegner');
      const shots = state.shots[other];
      const reveal = state.reveal[other];
      const mine = state.phase === 'play' && !state.pending && state.turn === api.me;
      enemy.grid.classList.toggle('aim', mine);
      enemy.cells.forEach((b, i) => {
        let cls = 'water';
        if (reveal && reveal.some(c => c.includes(i))) cls += ' ship';
        if (shots[i] !== '.') cls += ' shot-' + shots[i];
        if (state.last && state.last.by === api.me && state.last.cell === i) cls += ' last';
        if (state.pending && state.pending.by === api.me && state.pending.cell === i) cls += ' pending';
        b.className = cls;
        b.disabled = !(mine && shots[i] === '.');
        b.setAttribute('aria-label', coord(i) + (shots[i] === 'm' ? ', Wasser' : shots[i] === '.' ? '' : ', Treffer'));
      });
    }

    function drawStatus() {
      scoreboard(scores, players, api.me, i => (E.SHIPS.length - state.sunk[i]) + ' Schiffe', state.phase === 'play' ? state.turn : null);
      const other = players[1 - api.me] ? players[1 - api.me].name : 'Gegner';
      let t = '', n = '';
      turn.className = 'turn';
      if (state.phase === 'setup') {
        if (inSetup()) { t = 'Stell deine Flotte auf'; n = 'Feld anklicken zum Setzen. Drehen mit Mausrad, Rechtsklick oder Q / E / R.'; }
        else { t = 'Warte auf ' + other + '…'; }
      } else if (state.phase === 'play') {
        const mine = state.turn === api.me;
        if (mine) turn.classList.add('mine');
        t = mine ? 'Du schießt' : other + ' schießt';
        const l = state.last;
        if (l) {
          const what = l.res === 'm' ? 'Wasser.' : l.res === 'h' ? 'Treffer!' : 'Versenkt!';
          n = (l.by === api.me ? 'Du: ' : other + ': ') + coord(l.cell) + ' – ' + what;
        } else n = mine ? 'Du beginnst. Wähle ein Feld beim Gegner.' : '';
        if (!fleet.length) n = 'Deine Aufstellung ging verloren. Bitte den Host, neu zu starten.';
      } else if (state.aborted) {
        t = 'Spiel abgebrochen'; n = 'Ein Spieler hat das Spiel verlassen.';
      } else {
        t = state.winner === api.me ? 'Du hast gewonnen!' : 'Du hast verloren.';
        n = 'Alle Schiffe versenkt.';
      }
      turn.textContent = t;
      notice.textContent = n;
      again.hidden = !(api.isHost && state.phase === 'over' && !state.aborted);
    }

    function render() {
      if (!state) return;
      drawStatus();
      drawTools();
      drawOwn();
      drawEnemy();
    }

    function update(s, list) {
      state = s;
      players = list;
      // als Verteidiger automatisch antworten
      const p = s.pending;
      if (p && p.by !== api.me && fleet.length && answered !== p.by + ':' + p.cell) {
        answered = p.by + ':' + p.cell;
        api.act(E.answerFor(fleet, s.shots[api.me], p.cell));
      }
      if (s.phase === 'over' && !revealed && !s.reveal[api.me] && complete()) {
        revealed = true;
        api.act({ t: 'reveal', fleet: fleet.map(sh => sh.cells) });
      }
      render();
    }

    return { update, destroy() { window.removeEventListener('keydown', onKey); } };
  }

  window.GT.start({
    id: 'battleship',
    title: ['Schiffe', 'versenken'],
    lead: 'Battleship: Verstecke deine Flotte und finde die deines Gegners, bevor er deine findet.',
    rules: [
      'Jeder stellt <b>5 Schiffe</b> (Länge 5, 4, 3, 3, 2) waagrecht oder senkrecht auf. Sie dürfen sich berühren, aber nicht überlappen.',
      'Abwechselnd wird auf ein Feld des Gegners geschossen. Wer beginnt, wird gelost.',
      'Bei einem <b>Treffer</b> darf man gleich nochmal schießen.',
      'Wer zuerst <b>alle Schiffe</b> des Gegners versenkt, gewinnt.'
    ],
    min: 2, max: 2,
    options: [],
    engine: E,
    mount
  });
})();
