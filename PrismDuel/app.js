/* Spiegel-Duell (Prism Duel) – Oberfläche & SVG-Laser-Animation */
(function () {
  'use strict';
  const E = window.PrismEngine;
  const { h, scoreboard } = window.GT;
  const NS = 'http://www.w3.org/2000/svg';
  const CELL = 58;
  const PAD = 14;
  const SEAT_COLORS = ['#ff8f7e', '#7fd4e8', '#b6e36b', '#d3a6ff'];
  const NEUTRAL_COLOR = '#8fa399';

  const PIECE_NAMES = {
    cannon: 'Laserkanone',
    core: 'Kern (Lebenspunkt)',
    mirror: 'Winkelspiegel',
    shield: 'Schild',
    prism: 'Doppelspiegel-Prisma',
    splitter: 'Strahlteiler'
  };

  function svg(tag, attrs, ...children) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    children.flat().forEach(c => { if (c) el.append(c); });
    return el;
  }

  function seatColor(owner) {
    return owner >= 0 ? SEAT_COLORS[owner % SEAT_COLORS.length] : NEUTRAL_COLOR;
  }

  function renderPieceGlyph(p, cx, cy) {
    const col = seatColor(p.owner);
    const angle = p.dir * 90;
    const g = svg('g', { transform: `translate(${cx} ${cy}) rotate(${angle})` });

    if (p.type === 'cannon') {
      // Kanone zeigt bei dir=0 nach Norden (-y)
      g.append(
        svg('rect', { x: -18, y: -14, width: 36, height: 30, rx: 8, fill: '#1a2d23', stroke: col, 'stroke-width': 2.5 }),
        svg('rect', { x: -6, y: -25, width: 12, height: 15, rx: 3, fill: col }),
        svg('circle', { cx: 0, cy: 1, r: 7, fill: col, opacity: 0.9 }),
        svg('circle', { cx: 0, cy: 1, r: 3, fill: '#fff' })
      );
      return g;
    }

    if (p.type === 'core') {
      // Unrotierter Kern (Kristall-Herz)
      const cg = svg('g', { transform: `translate(${cx} ${cy})` });
      cg.append(
        svg('polygon', {
          points: '0,-21 18,-10 18,10 0,21 -18,10 -18,-10',
          fill: '#1b2d24', stroke: col, 'stroke-width': 3
        }),
        svg('polygon', {
          points: '0,-13 11,0 0,13 -11,0',
          fill: col
        }),
        svg('circle', { cx: 0, cy: 0, r: 4, fill: '#fff' })
      );
      return cg;
    }

    if (p.type === 'mirror') {
      // dir=0 reflektiert N & E: dunkle Rückseite ist SW-Dreieck, Spiegelfläche NW->SE
      g.append(
        svg('polygon', {
          points: '-18,-18 -18,18 18,18',
          fill: '#1d3127', stroke: col, 'stroke-width': 2.2, 'stroke-linejoin': 'round'
        }),
        svg('line', {
          x1: -18, y1: -18, x2: 18, y2: 18,
          stroke: '#ffffff', 'stroke-width': 4.5, 'stroke-linecap': 'round'
        }),
        svg('line', {
          x1: -16, y1: -16, x2: 16, y2: 16,
          stroke: col, 'stroke-width': 2, 'stroke-linecap': 'round'
        })
      );
      return g;
    }

    if (p.type === 'shield') {
      // dir=0: starker Energieschild im Norden (-y), dunkler Körper dahinter
      g.append(
        svg('rect', {
          x: -16, y: -12, width: 32, height: 28, rx: 6,
          fill: '#1d3127', stroke: col, 'stroke-width': 2
        }),
        svg('path', {
          d: 'M-19 -14 Q0 -23 19 -14',
          fill: 'none', stroke: '#ffffff', 'stroke-width': 5.5, 'stroke-linecap': 'round'
        }),
        svg('path', {
          d: 'M-18 -14 Q0 -22 18 -14',
          fill: 'none', stroke: col, 'stroke-width': 2.5, 'stroke-linecap': 'round'
        })
      );
      return g;
    }

    if (p.type === 'prism') {
      // Doppelspiegel (NW->SE bei dir=0, unzerstörbar, tauscht Plätze)
      g.append(
        svg('circle', { cx: 0, cy: 0, r: 17, fill: 'rgba(255,255,255,.06)', stroke: col, 'stroke-width': 1.8, 'stroke-dasharray': '3 3' }),
        svg('line', { x1: -18, y1: -18, x2: 18, y2: 18, stroke: col, 'stroke-width': 8, 'stroke-linecap': 'round', opacity: 0.55 }),
        svg('line', { x1: -18, y1: -18, x2: 18, y2: 18, stroke: '#ffffff', 'stroke-width': 3.5, 'stroke-linecap': 'round' }),
        svg('circle', { cx: 0, cy: 0, r: 4.5, fill: col, stroke: '#fff', 'stroke-width': 1.5 })
      );
      return g;
    }

    if (p.type === 'splitter') {
      // Strahlteiler zeigt bei dir=0 nach Norden (-y)
      g.append(
        svg('polygon', {
          points: '0,-19 18,8 12,16 -12,16 -18,8',
          fill: '#1d3127', stroke: col, 'stroke-width': 2.2, 'stroke-linejoin': 'round'
        }),
        svg('polyline', {
          points: '-17,7 0,-18 17,7',
          fill: 'none', stroke: '#ffffff', 'stroke-width': 3.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round'
        }),
        svg('circle', { cx: 0, cy: -2, r: 4, fill: col })
      );
      return g;
    }

    return g;
  }

  function mount(el, api) {
    let state = null, players = [];
    let selectedId = null;

    const scores = h('div', { class: 'scores' });
    const turn = h('div', { class: 'turn' });
    const notice = h('div', { class: 'notice' });
    const boardBox = h('div', { class: 'pd-board-box' });
    const side = h('div', { class: 'pd-side' });
    const wrap = h('div', { class: 'pd-wrap' }, boardBox, side);
    el.append(scores, turn, notice, wrap);

    function selectedPiece() {
      if (!state || selectedId === null) return null;
      return state.pieces.find(p => p.id === selectedId && p.owner === api.me) || null;
    }

    function doRotate(delta) {
      const p = selectedPiece();
      if (!p || state.over || state.turn !== api.me || p.type === 'core') return;
      api.act({ type: 'rotate', pieceId: p.id, delta });
    }

    function onKey(e) {
      if (!state || state.over || state.turn !== api.me) return;
      if (e.key === 'q' || e.key === 'Q') { e.preventDefault(); doRotate(-1); }
      else if (e.key === 'e' || e.key === 'E' || e.key === 'r' || e.key === 'R') { e.preventDefault(); doRotate(1); }
      else if (e.key === 'Escape') { selectedId = null; draw(); }
    }
    window.addEventListener('keydown', onKey);

    function draw() {
      if (!state) return;
      const n = state.size;
      const mine = !state.over && state.turn === api.me;
      const sel = mine ? selectedPiece() : null;
      if (!sel) selectedId = null;

      // Punkteleiste
      scoreboard(scores, players, api.me, i => {
        if (!state.alive[i]) return 'Aus';
        const cnt = state.pieces.filter(p => p.owner === i && p.type !== 'cannon').length;
        return cnt + ' Fig.';
      }, state.over ? -1 : state.turn);

      if (state.over) {
        if (state.winner === -1) {
          turn.textContent = 'Unentschieden!';
        } else {
          const wName = players[state.winner] ? players[state.winner].name : ('Spieler ' + (state.winner + 1));
          turn.textContent = state.winner === api.me ? 'Du hast gewonnen!' : (wName + ' gewinnt!');
        }
        turn.className = 'turn mine';
        notice.textContent = state.lastEvent || '';
      } else {
        const curName = players[state.turn] ? players[state.turn].name : ('Spieler ' + (state.turn + 1));
        turn.textContent = mine ? 'Du bist dran' : (curName + ' ist dran');
        turn.className = 'turn' + (mine ? ' mine' : '');
        notice.textContent = state.lastEvent || '';
      }

      const dim = n * CELL + PAD * 2;
      const board = svg('svg', {
        viewBox: `0 0 ${dim} ${dim}`,
        class: 'pd-svg',
        role: 'application',
        'aria-label': 'Spiegel-Duell Spielfeld'
      });

      // Spielfeld-Raster
      for (let y = 0; y < n; y++) {
        for (let x = 0; x < n; x++) {
          const px = PAD + x * CELL;
          const py = PAD + y * CELL;
          const isCenter = x === 4 && y === 4;
          board.append(svg('rect', {
            x: px + 1.5, y: py + 1.5, width: CELL - 3, height: CELL - 3, rx: 7,
            fill: isCenter ? '#1b3126' : ((x + y) % 2 === 0 ? '#15271e' : '#12221a'),
            stroke: isCenter ? '#3c614d' : '#213a2c',
            'stroke-width': isCenter ? 1.5 : 1
          }));
        }
      }

      // Ecken der Spieler farbig kennzeichnen
      state.seats.forEach(seat => {
        if (!state.alive[seat]) return;
        const c = E.CORNERS[state.cornerMap[seat]];
        board.append(svg('rect', {
          x: PAD + c.x * CELL + 2.5, y: PAD + c.y * CELL + 2.5, width: CELL - 5, height: CELL - 5, rx: 7,
          fill: seatColor(seat), opacity: 0.12, 'pointer-events': 'none'
        }));
      });

      // Legale Bewegungen / Tauschfelder der gewählten Figur
      const legalMoves = sel ? E.legalMovesFor(state, sel.id) : [];
      const moveMap = new Map(legalMoves.map(m => [m.x + ',' + m.y, m]));

      // Leere Zielfelder zuerst unter den Figuren
      legalMoves.forEach(m => {
        if (m.swap) return;
        const r = svg('rect', {
          x: PAD + m.x * CELL + 4, y: PAD + m.y * CELL + 4, width: CELL - 8, height: CELL - 8, rx: 8,
          class: 'pd-move-hl'
        });
        r.addEventListener('click', () => {
          selectedId = null;
          api.act({ type: 'move', pieceId: sel.id, x: m.x, y: m.y });
        });
        board.append(r);
      });

      // Figuren zeichnen
      state.pieces.forEach(p => {
        const cx = PAD + p.x * CELL + CELL / 2;
        const cy = PAD + p.y * CELL + CELL / 2;
        const isMine = mine && p.owner === api.me;
        const isSel = sel && sel.id === p.id;
        const swapMove = moveMap.get(p.x + ',' + p.y);

        const g = svg('g', {
          class: 'pd-piece' + (isMine ? ' mine' : '') + (isSel ? ' selected' : '')
        });

        g.append(svg('rect', {
          x: PAD + p.x * CELL + 3, y: PAD + p.y * CELL + 3, width: CELL - 6, height: CELL - 6, rx: 8,
          fill: 'transparent', class: 'pd-sel-ring'
        }));
        g.append(renderPieceGlyph(p, cx, cy));

        if (swapMove && swapMove.swap) {
          const sr = svg('rect', {
            x: PAD + p.x * CELL + 3, y: PAD + p.y * CELL + 3, width: CELL - 6, height: CELL - 6, rx: 8,
            class: 'pd-swap-hl'
          });
          sr.addEventListener('click', e => {
            e.stopPropagation();
            selectedId = null;
            api.act({ type: 'move', pieceId: sel.id, x: p.x, y: p.y });
          });
          g.append(sr);
        } else if (isMine) {
          g.addEventListener('click', () => {
            selectedId = (selectedId === p.id) ? null : p.id;
            draw();
          });
        }

        board.append(g);
      });

      // Letzten Laserstrahl zeichnen (mit Animation pro shotSeq)
      if (state.lastShot && state.lastShot.segments && state.lastShot.segments.length > 0) {
        const lCol = seatColor(state.lastShot.shooter);
        const beamG = svg('g', { class: 'pd-beam-group', 'data-seq': state.shotSeq });
        state.lastShot.segments.forEach(seg => {
          const x1 = PAD + seg.x1 * CELL + CELL / 2;
          const y1 = PAD + seg.y1 * CELL + CELL / 2;
          const x2 = PAD + seg.x2 * CELL + CELL / 2;
          const y2 = PAD + seg.y2 * CELL + CELL / 2;
          beamG.append(
            svg('line', { x1, y1, x2, y2, stroke: lCol, class: 'pd-laser-glow' }),
            svg('line', { x1, y1, x2, y2, stroke: '#ffffff', class: 'pd-laser-core' })
          );
        });
        (state.lastShot.hits || []).forEach(hit => {
          const hx = PAD + hit.x * CELL + CELL / 2;
          const hy = PAD + hit.y * CELL + CELL / 2;
          beamG.append(svg('circle', {
            cx: hx, cy: hy, r: hit.destroyed ? 20 : 14,
            fill: 'none', stroke: hit.destroyed ? '#ff6b6b' : '#a7f3d0',
            'stroke-width': 3.5, class: 'pd-hit-ring'
          }));
        });
        board.append(beamG);
      }

      boardBox.replaceChildren(board);

      // Seitenpanel
      const sideNodes = [];
      if (state.over) {
        const titleTxt = state.winner === -1
          ? 'Unentschieden!'
          : (state.winner === api.me ? 'Sieg!' : 'Runde vorbei');
        sideNodes.push(h('div', { class: 'pd-win-box' },
          h('h3', null, titleTxt),
          h('p', null, state.lastEvent),
          api.isHost ? h('button', { class: 'btn primary', onclick: api.restart }, 'Neue Runde') : null
        ));
      }

      sideNodes.push(h('h3', null, sel ? PIECE_NAMES[sel.type] : 'Steuerung'));

      if (sel) {
        const ctrl = h('div', { class: 'pd-controls' });
        if (sel.type === 'cannon') {
          ctrl.append(h('button', { class: 'btn primary', onclick: () => doRotate(1) }, '↻ Kanone schwenken & feuern'));
        } else if (sel.type === 'core') {
          ctrl.append(h('p', { style: 'margin:0;color:var(--muted);font-size:13px' }, 'Klicke ein grün markiertes Feld, um den Kern zu bewegen.'));
        } else {
          ctrl.append(
            h('div', { class: 'pd-rot-row' },
              h('button', { class: 'btn primary', onclick: () => doRotate(-1) }, '↺ Links (Q)'),
              h('button', { class: 'btn primary', onclick: () => doRotate(1) }, '↻ Rechts (E)')
            ),
            h('p', { style: 'margin:0;color:var(--muted);font-size:12.5px' },
              sel.type === 'prism'
                ? 'Oder ziehe auf ein grünes Feld bzw. tausche mit einem violetten Nachbarn.'
                : 'Oder klicke ein grün markiertes Nachbarfeld zum Ziehen.')
          );
        }
        sideNodes.push(ctrl);
      } else {
        sideNodes.push(h('p', { style: 'margin:0;color:var(--muted);font-size:13px' },
          mine
            ? 'Klicke eine deiner Figuren an, um sie zu bewegen oder zu drehen.'
            : 'Warte auf den Zug und Laserschuss der Mitspieler.'));
      }

      sideNodes.push(h('h3', null, 'Optik-Figuren'));
      sideNodes.push(h('ul', { class: 'pd-legend' },
        h('li', null, h('b', null, 'Kern: '), 'Dein Lebenspunkt. Von jeder Seite zerstörbar!'),
        h('li', null, h('b', null, 'Winkelspiegel: '), 'Weiße Seite reflektiert 90°, dunkle Rückseite ist verwundbar.'),
        h('li', null, h('b', null, 'Schild: '), 'Blockt Laser von vorn, verwundbar von Seite & hinten.'),
        h('li', null, h('b', null, 'Prisma: '), 'Doppelspiegel – unzerstörbar & darf mit Nachbarn tauschen!'),
        h('li', null, h('b', null, 'Strahlteiler: '), 'Teilt frontale Strahlen in 2 Strahlen (90° links & rechts).')
      ));

      side.replaceChildren(...sideNodes);
    }

    return {
      update(s, p) { state = s; players = p; draw(); },
      destroy() { window.removeEventListener('keydown', onKey); }
    };
  }

  window.GT.start({
    id: 'prismduel',
    title: ['Spiegel', '-Duell'],
    lead: 'Laser-Optik-Taktik für 2 bis 4 Spieler: Bewege oder drehe eine Figur – am Ende jedes Zuges feuert deine Eck-Kanone!',
    rules: [
      '<b>1 Aktion pro Zug:</b> Eine eigene Figur um 1 Feld (auch diagonal) ziehen <b>oder</b> um 90° drehen (die Eck-Kanone kann zwischen ihren 2 Richtungen schwenken).',
      '<b>Automatischer Laserschuss:</b> Direkt nach deinem Zug feuert deine Kanone. Der Strahl prallt an Spiegeln ab und zerstört die erste ungeschützte Flanke – <b>auch eigene Figuren!</b>',
      '<b>Doppelspiegel-Prisma:</b> Reflektiert auf beiden Seiten, ist unzerstörbar und darf mit benachbarten Spiegeln/Schilden/Splittern den Platz tauschen.',
      '<b>Strahlteiler:</b> Ein frontaler Laser wird in <b>zwei Strahlen</b> nach links und rechts aufgespalten.',
      '<b>Sieg:</b> Triff die gegnerischen <b>Kerne</b>. Im 3–4-Spieler-Modus gewinnt, wer als Letzter übrig bleibt!'
    ],
    min: 2, max: 4,
    options: [
      { key: 'preset', label: 'Arena', default: 'classic', choices: [['classic', 'Klassisch'], ['prism', 'Kristall-Arena (mit Strahlteilern)']] }
    ],
    engine: E,
    mount
  });
})();
