/* Architekt vs. Läufer – Oberfläche */
(function () {
  'use strict';
  const E = window.AvREngine;
  const { h, scoreboard, colorOf } = window.GT;
  const NS = 'http://www.w3.org/2000/svg';
  const CELL = 52;
  const PAD = 12;

  function svg(tag, attrs, ...children) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    children.flat().forEach(c => { if (c) el.append(c); });
    return el;
  }

  function renderMiniShape(shapeId, rot) {
    const meta = E.shapeMeta(shapeId);
    const cells = E.shapeCells(shapeId, rot);
    const maxX = Math.max(...cells.map(c => c[0])) + 1;
    const maxY = Math.max(...cells.map(c => c[1])) + 1;
    const s = svg('svg', { viewBox: '-0.3 -0.3 4.6 4.6', 'aria-hidden': 'true' });
    const ox = (4 - maxX) / 2;
    const oy = (4 - maxY) / 2;
    cells.forEach(([cx, cy]) => {
      s.append(svg('rect', {
        x: ox + cx + 0.08, y: oy + cy + 0.08, width: 0.84, height: 0.84, rx: 0.18,
        fill: meta.color, stroke: 'rgba(0,0,0,.35)', 'stroke-width': 0.08
      }));
    });
    return s;
  }

  function mount(el, api) {
    let state = null, players = [];
    let selectedHand = 0, rot = 0, hoverCell = null;

    const scores = h('div', { class: 'scores' });
    const turn = h('div', { class: 'turn' });
    const notice = h('div', { class: 'notice' });
    const meta = h('div', { class: 'avr-meta' });
    const boardBox = h('div', { class: 'avr-board-box' });
    const side = h('div', { class: 'avr-side' });
    const wrap = h('div', { class: 'avr-wrap' }, boardBox, side);
    el.append(scores, turn, notice, meta, wrap);

    function rotate(delta) {
      rot = (rot + delta + 4) % 4;
      draw();
    }

    function onKey(e) {
      if (!state || state.over || state.turn !== api.me || api.me !== state.architect) return;
      if (e.key === 'r' || e.key === 'R' || e.key === 'e' || e.key === 'E') { e.preventDefault(); rotate(1); }
      else if (e.key === 'q' || e.key === 'Q') { e.preventDefault(); rotate(-1); }
      else if (e.key === '1' || e.key === '2' || e.key === '3') {
        selectedHand = Number(e.key) - 1;
        draw();
      }
    }
    window.addEventListener('keydown', onKey);

    function draw() {
      if (!state) return;
      const n = state.size;
      const mine = !state.over && state.turn === api.me;
      const isArch = api.me === state.architect;
      const exitOpen = E.allRelicsCollected(state);
      const relicsLeft = state.relics.filter(r => !r.got).length;
      const roundsLeft = Math.max(0, state.maxRounds - state.round + 1);

      // Punkteleiste
      scoreboard(scores, players, api.me, i => {
        if (i === state.architect) return 'Architekt';
        const r = state.runners[i];
        if (!r) return '';
        if (r.trapped) return 'Eingeschlossen';
        return '💣 ' + r.blasts;
      }, state.over ? -1 : state.turn);

      // Zug-Kopfzeile
      if (state.over) {
        const winText = state.winner === 'runners' ? 'Die Läufer gewinnen!' : 'Der Architekt gewinnt!';
        turn.textContent = winText;
        turn.className = 'turn mine';
        notice.textContent = state.winReason;
      } else {
        const curName = players[state.turn] ? players[state.turn].name : ('Spieler ' + (state.turn + 1));
        const roleTag = state.turn === state.architect ? 'Architekt' : ('Läufer · ' + state.ap + ' AP');
        turn.textContent = mine ? ('Du bist dran (' + roleTag + ')') : (curName + ' ist dran (' + roleTag + ')');
        turn.className = 'turn' + (mine ? ' mine' : '');
        notice.textContent = state.lastEvent || '';
      }

      // Status-Pills
      meta.replaceChildren(
        h('span', { class: 'avr-pill' + (roundsLeft <= 4 ? ' urgent' : '') },
          'Einsturz in ', h('b', null, roundsLeft + (roundsLeft === 1 ? ' Runde' : ' Runden'))),
        h('span', { class: 'avr-pill' + (exitOpen ? ' open' : '') },
          exitOpen ? 'Ausgang: OFFEN!' : ('Relikte: ' + (3 - relicsLeft) + ' / 3'))
      );

      // SVG-Spielfeld
      const dim = n * CELL + PAD * 2;
      const board = svg('svg', {
        viewBox: `0 0 ${dim} ${dim}`,
        class: 'avr-svg' + (mine ? ' interactive' : ''),
        role: 'application',
        'aria-label': 'Architekt gegen Läufer Spielfeld'
      });

      board.addEventListener('mouseleave', () => {
        if (hoverCell) { hoverCell = null; draw(); }
      });
      board.addEventListener('contextmenu', e => {
        if (mine && isArch) { e.preventDefault(); rotate(1); }
      });
      board.addEventListener('wheel', e => {
        if (mine && isArch) { e.preventDefault(); rotate(e.deltaY > 0 ? 1 : -1); }
      }, { passive: false });

      // Zellen
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const px = PAD + x * CELL;
          const py = PAD + y * CELL;
          const val = state.grid[y * n + x];
          let fill = (x + y) % 2 === 0 ? '#15271e' : '#12221a';
          let stroke = '#213a2c';

          if (val === 1) {
            fill = '#394b42';
            stroke = '#566d61';
          } else if (val >= 2) {
            const sh = E.SHAPES[val - 2] || E.SHAPES[0];
            fill = sh.color;
            stroke = 'rgba(0,0,0,.35)';
          }

          const cellRect = svg('rect', {
            x: px + 1.5, y: py + 1.5, width: CELL - 3, height: CELL - 3, rx: val >= 1 ? 7 : 5,
            fill, stroke, 'stroke-width': val >= 1 ? 1.5 : 1,
            class: 'avr-cell'
          });

          if (mine && isArch) {
            cellRect.addEventListener('mouseenter', () => {
              if (!hoverCell || hoverCell.x !== x || hoverCell.y !== y) {
                hoverCell = { x, y };
                draw();
              }
            });
            cellRect.addEventListener('click', () => {
              const check = E.canPlacePiece(state, selectedHand, rot, x, y);
              if (check.ok) {
                hoverCell = null;
                api.act({ type: 'place', handIndex: selectedHand, rot, x, y });
              } else {
                notice.textContent = check.reason;
              }
            });
          }
          board.append(cellRect);

          // Dekor für unzerstörbare Pfeiler
          if (val === 1) {
            board.append(svg('path', {
              d: `M${px + 14} ${py + 14} L${px + CELL - 14} ${py + CELL - 14} M${px + CELL - 14} ${py + 14} L${px + 14} ${py + CELL - 14}`,
              stroke: '#24322b', 'stroke-width': 3, 'stroke-linecap': 'round', 'pointer-events': 'none'
            }));
          } else if (val >= 2) {
            // Kleiner Stein-Glanz auf Architekten-Mauern
            board.append(svg('rect', {
              x: px + 6, y: py + 6, width: CELL - 12, height: 6, rx: 3,
              fill: '#fff', opacity: 0.22, 'pointer-events': 'none'
            }));
          }
        }
      }

      // Letzte Aktion leicht umranden
      (state.lastCells || []).forEach(([lx, ly]) => {
        board.append(svg('rect', {
          x: PAD + lx * CELL + 2, y: PAD + ly * CELL + 2, width: CELL - 4, height: CELL - 4, rx: 7,
          class: 'avr-last'
        }));
      });

      // Ausgang
      {
        const ex = PAD + state.exit.x * CELL + CELL / 2;
        const ey = PAD + state.exit.y * CELL + CELL / 2;
        board.append(svg('circle', {
          cx: ex, cy: ey, r: 17,
          fill: exitOpen ? 'rgba(110, 231, 183, .28)' : 'rgba(155, 179, 164, .12)',
          stroke: exitOpen ? '#6ee7b7' : '#6c8477',
          'stroke-width': exitOpen ? 3 : 2,
          'stroke-dasharray': exitOpen ? 'none' : '4 3',
          'pointer-events': 'none'
        }));
        const txt = svg('text', {
          x: ex, y: ey + 1, 'text-anchor': 'middle', 'dominant-baseline': 'central',
          fill: exitOpen ? '#a7f3d0' : '#9bb3a4',
          'font-size': 15, 'font-weight': 700, 'pointer-events': 'none'
        });
        txt.textContent = exitOpen ? '★' : '🔒';
        board.append(txt);
      }

      // Relikte
      state.relics.forEach(rel => {
        if (rel.got) return;
        const rx = PAD + rel.x * CELL + CELL / 2;
        const ry = PAD + rel.y * CELL + CELL / 2;
        board.append(svg('polygon', {
          points: `${rx},${ry - 14} ${rx + 12},${ry} ${rx},${ry + 14} ${rx - 12},${ry}`,
          fill: '#ffd166', stroke: '#fff3c4', 'stroke-width': 2, 'pointer-events': 'none'
        }));
        board.append(svg('circle', {
          cx: rx, cy: ry, r: 3.5, fill: '#fffaf0', 'pointer-events': 'none'
        }));
      });

      // Legale Züge für den aktiven Läufer hervorheben
      if (mine && !isArch) {
        const legal = E.runnerMoves(state, api.me);
        legal.steps.forEach(m => {
          const r = svg('rect', {
            x: PAD + m.x * CELL + 4, y: PAD + m.y * CELL + 4, width: CELL - 8, height: CELL - 8, rx: 8,
            class: 'avr-step-hl'
          });
          r.addEventListener('click', () => api.act({ type: 'step', x: m.x, y: m.y }));
          board.append(r);
        });
        legal.vaults.forEach(m => {
          const r = svg('rect', {
            x: PAD + m.x * CELL + 4, y: PAD + m.y * CELL + 4, width: CELL - 8, height: CELL - 8, rx: 8,
            class: 'avr-vault-hl'
          });
          r.addEventListener('click', () => api.act({ type: 'vault', x: m.x, y: m.y }));
          board.append(r);
        });
        legal.blasts.forEach(m => {
          const g = svg('g', { style: 'cursor:pointer' });
          const r = svg('rect', {
            x: PAD + m.x * CELL + 4, y: PAD + m.y * CELL + 4, width: CELL - 8, height: CELL - 8, rx: 8,
            class: 'avr-blast-hl'
          });
          const t = svg('text', {
            x: PAD + m.x * CELL + CELL / 2, y: PAD + m.y * CELL + CELL / 2 + 1,
            'text-anchor': 'middle', 'dominant-baseline': 'central',
            'font-size': 18, 'pointer-events': 'none'
          });
          t.textContent = '💥';
          g.append(r, t);
          g.addEventListener('click', () => api.act({ type: 'blast', x: m.x, y: m.y }));
          board.append(g);
        });
      }

      // Läufer-Figuren
      state.runnerSeats.forEach(seat => {
        const r = state.runners[seat];
        if (!r || r.left) return;
        const cx = PAD + r.x * CELL + CELL / 2;
        const cy = PAD + r.y * CELL + CELL / 2;
        const col = colorOf(seat);
        const isCurrent = !state.over && state.turn === seat;

        if (isCurrent) {
          board.append(svg('circle', {
            cx, cy, r: 20, fill: 'none', stroke: '#e4b94a', 'stroke-width': 2.5,
            'stroke-dasharray': '5 3', 'pointer-events': 'none'
          }));
        }
        board.append(svg('circle', {
          cx, cy: cy + 2, r: 15, fill: 'rgba(0,0,0,.45)', 'pointer-events': 'none'
        }));
        board.append(svg('circle', {
          cx, cy, r: 15, fill: col, stroke: '#0f1d17', 'stroke-width': 2.5,
          opacity: r.trapped ? 0.45 : 1, 'pointer-events': 'none'
        }));
        const label = svg('text', {
          x: cx, y: cy + 1, 'text-anchor': 'middle', 'dominant-baseline': 'central',
          fill: '#0f1d17', 'font-size': 13, 'font-weight': 800, 'pointer-events': 'none'
        });
        const nm = players[seat] ? players[seat].name : String(seat + 1);
        label.textContent = r.trapped ? '✕' : nm.slice(0, 1).toUpperCase();
        board.append(label);
      });

      // Architekten-Vorschau (Ghost)
      if (mine && isArch && hoverCell) {
        const check = E.canPlacePiece(state, selectedHand, rot, hoverCell.x, hoverCell.y);
        const cells = E.shapeCells(state.hand[selectedHand], rot).map(([cx, cy]) => [hoverCell.x + cx, hoverCell.y + cy]);
        cells.forEach(([gx, gy]) => {
          if (gx < 0 || gy < 0 || gx >= n || gy >= n) return;
          board.append(svg('rect', {
            x: PAD + gx * CELL + 3, y: PAD + gy * CELL + 3, width: CELL - 6, height: CELL - 6, rx: 7,
            class: check.ok ? 'avr-ghost-ok' : 'avr-ghost-bad'
          }));
        });
      }

      boardBox.replaceChildren(board);

      // Seitenpanel
      const sideNodes = [];
      if (state.over) {
        sideNodes.push(h('div', { class: 'avr-win-box' },
          h('h3', null, state.winner === 'runners' ? 'Läufer siegen!' : 'Architekt siegt!'),
          h('p', null, state.winReason),
          api.isHost ? h('button', { class: 'btn primary', onclick: api.restart }, 'Neue Runde') : null
        ));
      }

      if (isArch) {
        sideNodes.push(h('h3', null, 'Deine Bauteile'));
        const handEl = h('div', { class: 'avr-hand' }, state.hand.map((shapeId, i) =>
          h('button', {
            class: 'avr-piece-btn' + (selectedHand === i ? ' selected' : ''),
            onclick: () => { selectedHand = i; draw(); }
          }, renderMiniShape(shapeId, selectedHand === i ? rot : 0), h('span', null, E.shapeMeta(shapeId).name))
        ));
        sideNodes.push(handEl);
        sideNodes.push(h('div', { class: 'avr-rot-row' },
          h('button', { class: 'btn', onclick: () => rotate(-1) }, '↺ Links'),
          h('button', { class: 'btn', onclick: () => rotate(1) }, '↻ Rechts')
        ));
        sideNodes.push(h('ul', { class: 'avr-legend' },
          h('li', null, h('b', null, 'Platzieren: '), 'Teil wählen, mit ', h('b', null, 'R / Mausrad / Rechtsklick'), ' drehen und aufs Feld klicken.'),
          h('li', null, h('b', null, 'Fair-Play: '), 'Relikte und Ausgang müssen immer mind. 1 freien Nachbarn behalten.'),
          h('li', null, h('b', null, 'Tipp: '), '2 Felder dicke Mauern verhindern Sprünge!')
        ));
      } else {
        const myR = state.runners[api.me];
        sideNodes.push(h('h3', null, 'Deine Läufer-Aktionen'));
        sideNodes.push(h('p', { style: 'margin:0;color:var(--muted);font-size:13.5px' },
          'Sprengladungen: ', h('b', { style: 'color:var(--text)' }, myR ? ('💣 ' + myR.blasts) : '–')));
        if (mine) {
          sideNodes.push(h('button', { class: 'btn', onclick: () => api.act({ type: 'end' }) }, 'Zug früh beenden'));
        }
        sideNodes.push(h('ul', { class: 'avr-legend' },
          h('li', null, h('b', { style: 'color:#6ee7b7' }, 'Grün (1 AP): '), 'Normaler Schritt.'),
          h('li', null, h('b', { style: 'color:#7fd4e8' }, 'Blau gestrichelt (2 AP): '), 'Sprung über eine 1 Feld dicke Mauer.'),
          h('li', null, h('b', { style: 'color:#ff8a80' }, 'Rot 💥 (1 AP): '), 'Angrenzende Architekten-Mauer sprengen.'),
          h('li', null, h('b', { style: 'color:#ffd166' }, 'Relikte: '), 'Jedes Relikt gibt +1 Sprengladung. Alle 3 öffnen den Ausgang!')
        ));
      }

      side.replaceChildren(...sideNodes);
    }

    return {
      update(s, p) { state = s; players = p; draw(); },
      destroy() { window.removeEventListener('keydown', onKey); }
    };
  }

  window.GT.start({
    id: 'avr',
    title: ['Architekt', 'vs. Läufer'],
    lead: 'Labyrinth vs. Tetris: Ein Architekt baut Polyomino-Mauern, während 1 bis 3 Läufer Relikte sammeln und zum Ausgang fliehen.',
    rules: [
      '<b>1 Architekt gegen 1–3 Läufer:</b> Alle Läufer spielen als Team zusammen.',
      '<b>Architekt:</b> Wählt jede Runde ein Polyomino-Bauteil aus seiner Hand, dreht es und platziert es als Mauer. Relikte und Ausgang dürfen nicht komplett zugemauert werden.',
      '<b>Läufer:</b> Haben pro Zug <b>2 AP</b> (bei 1 Läufer: <b>3 AP</b>) für Schritte (1 AP), <b>Sprünge über 1-Feld-Mauern</b> (2 AP) und <b>Sprengladungen</b> (1 AP).',
      '<b>Ziel der Läufer:</b> Alle <b>3 goldenen Relikte</b> einsammeln (jedes gibt +1 Sprengladung) und mit mindestens einem Läufer den geöffneten <b>Ausgang</b> erreichen.',
      '<b>Ziel des Architekten:</b> Alle Läufer bewegungsunfähig einschließen oder sie aufhalten, bis das Labyrinth nach der Rundenzeit einstürzt.'
    ],
    min: 2, max: 4,
    options: [
      { key: 'size', label: 'Feldgröße', default: 11, choices: [[9, 'Kompakt (9×9)'], [11, 'Standard (11×11)']] },
      { key: 'turns', label: 'Einsturz-Timer', default: 18, choices: [[14, 'Schnell (14 Runden)'], [18, 'Standard (18 Runden)'], [24, 'Lang (24 Runden)']] },
      { key: 'architect', label: 'Architekt', default: 'host', choices: [['host', 'Host ist Architekt'], ['random', 'Zufällig auslosen']] }
    ],
    engine: E,
    mount
  });
})();
