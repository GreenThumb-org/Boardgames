/* Käsekästchen – Oberfläche */
(function () {
  'use strict';
  const E = window.DotsEngine;
  const { h, colorOf, scoreboard } = window.GT;
  const NS = 'http://www.w3.org/2000/svg';

  function svg(tag, attrs) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }

  function mount(el, api) {
    const turn = h('div', { class: 'turn' });
    const notice = h('div', { class: 'notice' });
    const scores = h('div', { class: 'scores' });
    const holder = h('div', { class: 'dots-holder' });
    const again = h('button', { class: 'btn primary', id: 'btn-again', onclick: api.restart }, 'Neues Spiel');
    el.append(scores, turn, notice, holder, h('div', { class: 'game-actions' }, again));
    let focused = null;

    function update(s, players) {
      const mine = !s.over && s.turn === api.me;
      scoreboard(scores, players, api.me, i => E.score(s, i), s.over ? null : s.turn);

      const n = s.size, U = 100, pad = 24;
      const board = svg('svg', { viewBox: `${-pad} ${-pad} ${n * U + 2 * pad} ${n * U + 2 * pad}`, class: 'dots' + (mine ? ' mine' : '') });

      for (let b = 0; b < n * n; b++) {
        if (s.boxes[b] === '.') continue;
        const owner = +s.boxes[b], x = (b % n) * U, y = Math.floor(b / n) * U;
        board.append(svg('rect', { x: x + 8, y: y + 8, width: U - 16, height: U - 16, rx: 10, fill: colorOf(owner), opacity: .32 }));
        const t = svg('text', { x: x + U / 2, y: y + U / 2, class: 'initial', fill: colorOf(owner) });
        t.textContent = (players[owner] ? players[owner].name : '?').slice(0, 1).toUpperCase();
        board.append(t);
      }

      const H = E.hCount(n);
      for (let i = 0; i < s.lines.length; i++) {
        const horizontal = i < H;
        const j = horizontal ? i : i - H;
        const w = horizontal ? n : n + 1;
        const x = (j % w) * U, y = Math.floor(j / w) * U;
        const pos = { x1: x, y1: y, x2: horizontal ? x + U : x, y2: horizontal ? y : y + U };
        const taken = s.lines[i] !== '.';
        const g = svg('g', { class: 'edge' + (taken ? ' taken' : '') + (s.last === i ? ' last' : '') });
        const line = svg('line', Object.assign({ class: 'stroke' }, pos));
        if (taken) line.style.stroke = colorOf(+s.lines[i]);
        g.append(line);
        if (!taken) {
          // breite unsichtbare Fläche zum Anklicken
          const hit = svg('rect', horizontal
            ? { x: x + 14, y: y - 22, width: U - 28, height: 44, class: 'hit' }
            : { x: x - 22, y: y + 14, width: 44, height: U - 28, class: 'hit' });
          g.append(hit);
          if (mine) {
            g.setAttribute('tabindex', '0');
            g.setAttribute('role', 'button');
            g.setAttribute('aria-label', (horizontal ? 'Waagrechter' : 'Senkrechter') + ' Strich, Zeile ' + (Math.floor(j / w) + 1) + ', Spalte ' + (j % w + 1));
            g.dataset.i = i;
            const play = () => { focused = i; api.act({ t: 'line', i }); };
            g.addEventListener('click', play);
            g.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); play(); } });
          }
        }
        board.append(g);
      }

      for (let r = 0; r <= n; r++) {
        for (let c = 0; c <= n; c++) board.append(svg('circle', { cx: c * U, cy: r * U, r: 9, class: 'pin' }));
      }
      holder.replaceChildren(board);
      if (focused !== null && mine) {
        const next = board.querySelector('.edge[tabindex]');
        if (next && document.activeElement === document.body) next.focus({ preventScroll: true });
        focused = null;
      }

      turn.className = 'turn' + (mine ? ' mine' : '');
      if (s.over) {
        const best = Math.max(...s.active.map(i => E.score(s, i)));
        const winners = s.active.filter(i => E.score(s, i) === best);
        turn.textContent = winners.length > 1
          ? 'Unentschieden: ' + winners.map(i => players[i].name).join(' & ')
          : (winners[0] === api.me ? 'Du hast gewonnen!' : players[winners[0]].name + ' hat gewonnen.');
        notice.textContent = '';
      } else {
        turn.textContent = mine ? 'Du bist am Zug' : players[s.turn].name + ' ist am Zug';
        notice.textContent = mine ? 'Zieh einen Strich. Wer ein Kästchen schließt, darf nochmal.' : '';
      }
      again.hidden = !(api.isHost && s.over);
    }

    return { update, destroy() {} };
  }

  window.GT.start({
    id: 'dots',
    title: ['Käse', 'kästchen'],
    lead: 'Dots and Boxes: Zieht abwechselnd Striche und schnappt euch die meisten Kästchen. 2 bis 4 Spieler.',
    rules: [
      'Reihum zieht jeder <b>einen Strich</b> zwischen zwei benachbarten Punkten.',
      'Wer die <b>vierte Seite</b> eines Kästchens zieht, bekommt es und ist <b>nochmal dran</b>.',
      'Das Spiel endet, wenn alle Kästchen vergeben sind. Die meisten Kästchen gewinnen.'
    ],
    min: 2, max: 4,
    options: [{ key: 'size', label: 'Spielfeldgröße', default: 5, choices: [[3, 'Klein (3 × 3)'], [5, 'Mittel (5 × 5)'], [7, 'Groß (7 × 7)']] }],
    engine: E,
    mount
  });
})();
