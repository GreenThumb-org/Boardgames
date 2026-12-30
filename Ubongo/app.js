/* Ubongo – Oberfläche und Steuerung (Maus, Mausrad, Tastatur, Touch) */
(function () {
  'use strict';
  const E = window.UbongoEngine;
  const { h, scoreboard } = window.GT;
  const NS = 'http://www.w3.org/2000/svg';
  const COLORS = ['#e8604c', '#4aa8e0', '#e4b94a', '#8ccf5a', '#b98be8'];

  // Zwei Anordnungen in Kästchen-Einheiten: breit (Ablage rechts) und schmal (Ablage unten)
  const LAYOUTS = {
    wide: { w: 22.8, h: 9.8, board: { x: 0, y: 0, w: 8.8, h: 9.8 }, tray: { x: 9.2, y: 0, cols: 3, sw: 4.5, sh: 4.9 } },
    narrow: { w: 13.8, h: 18.2, board: { x: 0, y: 0, w: 13.8, h: 8 }, tray: { x: .15, y: 8.4, cols: 3, sw: 4.5, sh: 4.9 } }
  };

  function svg(tag, attrs) {
    const el = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    return el;
  }

  const clock = ms => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  };
  const secs = ms => (ms / 1000).toFixed(1).replace('.', ',') + ' s';

  function mount(el, api) {
    let state = null, players = [], round = 0;
    let pieces = [];          // { base, rot, placed: {x, y} | null }  Brett-Koordinaten relativ zur Zielfigur
    let held = null;          // { i, x, y (linke obere Ecke in Welt-Einheiten), grab: [dx, dy], mode }
    let hover = null;         // Teil unter dem Mauszeiger
    let startAt = 0, solvedMs = null, message = '';
    let layout = LAYOUTS.wide, origin = [0, 0];
    let pointer = null, down = null, wheelSum = 0, lastTurn = 0;

    const scores = h('div', { class: 'scores' });
    const head = h('div', { class: 'ub-head' });
    const roundText = h('span');
    const timeText = h('span', { class: 'ub-time', id: 'ub-time' });
    const levelText = h('span');
    head.append(roundText, timeText, levelText);
    const notice = h('div', { class: 'notice', id: 'ub-notice' });
    const board = svg('svg', { class: 'ub', id: 'ub-svg', tabindex: '0', role: 'application', 'aria-label': 'Ubongo Spielfeld' });
    const cover = h('div', { class: 'ub-cover' });
    const stage = h('div', { class: 'ub-stage' }, board, cover);
    const touch = h('div', { class: 'game-actions ub-touch' },
      h('button', { class: 'btn', onclick: () => turnPiece(-1) }, '↺ Links drehen'),
      h('button', { class: 'btn', onclick: () => turnPiece(1) }, '↻ Rechts drehen'),
      h('button', { class: 'btn', onclick: resetPieces }, 'Alle zurücklegen'));
    const help = h('p', { class: 'ub-help' });
    help.innerHTML = '<b>Maus:</b> Teil anklicken oder ziehen, <b>Mausrad</b> dreht, Rechtsklick legt zurück.<br>' +
      '<b>Tastatur:</b> <kbd>1</kbd>–<kbd>5</kbd> oder <kbd>Tab</kbd> Teil wählen, <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> / Pfeile bewegen, ' +
      '<kbd>Q</kbd> <kbd>E</kbd> drehen, <kbd>Leertaste</kbd>/<kbd>Enter</kbd> ablegen, <kbd>Esc</kbd> zurücklegen.';
    el.append(scores, head, notice, stage, touch, help);

    const playing = () => state && state.phase === 'play' && solvedMs === null &&
      !(api.me in state.times) && Date.now() >= startAt && Date.now() < startAt + state.limit;

    const shapeOf = i => E.rotate(pieces[i].base, pieces[i].rot);

    /* ---------- Geometrie ---------- */
    function computeOrigin() {
      const [tw, th] = E.size(state.puzzle.target);
      const b = layout.board;
      origin = [b.x + (b.w - tw) / 2, b.y + (b.h - th) / 2];
    }

    function trayPos(i) {
      const t = layout.tray, [w, ht] = E.size(shapeOf(i));
      return [t.x + (i % t.cols) * t.sw + (t.sw - w) / 2, t.y + Math.floor(i / t.cols) * t.sh + (t.sh - ht) / 2];
    }

    function worldPos(i) {
      if (held && held.i === i) return [held.x, held.y];
      const p = pieces[i].placed;
      return p ? [origin[0] + p.x, origin[1] + p.y] : trayPos(i);
    }

    // Wohin würde das gehaltene Teil einrasten, und passt es dort?
    function snap() {
      const x = Math.round(held.x - origin[0]), y = Math.round(held.y - origin[1]);
      const target = new Set(state.puzzle.target.map(c => c.join()));
      const used = new Set();
      pieces.forEach((p, i) => {
        if (i !== held.i && p.placed) shapeOf(i).forEach(([cx, cy]) => used.add((cx + p.placed.x) + ',' + (cy + p.placed.y)));
      });
      const cells = shapeOf(held.i).map(([cx, cy]) => [cx + x, cy + y]);
      return {
        x, y, cells,
        ok: cells.every(c => target.has(c.join()) && !used.has(c.join())),
        near: cells.some(c => target.has(c.join()))
      };
    }

    /* ---------- Aktionen ---------- */
    function pick(i, mode, grabWorld) {
      if (!playing()) return;
      if (held && held.i !== i) release();
      const [x, y] = worldPos(i);
      const shape = shapeOf(i);
      let grab;
      if (grabWorld) grab = [grabWorld[0] - x, grabWorld[1] - y];
      else grab = [shape[0][0] + .5, shape[0][1] + .5];
      held = { i, x, y, grab, mode };
      if (mode === 'keys') {
        // auf das Raster der Zielfigur setzen; Teile aus der Ablage starten in der Mitte
        const placed = pieces[i].placed;
        const [tw, th] = E.size(state.puzzle.target), [w, ht] = E.size(shape);
        held.x = origin[0] + (placed ? placed.x : Math.round((tw - w) / 2));
        held.y = origin[1] + (placed ? placed.y : Math.round((th - ht) / 2));
      }
      pieces[i].placed = null;
      message = '';
      draw();
    }

    // ablegen; gibt true zurück, wenn das Teil auf dem Brett liegt
    function drop() {
      if (!held) return false;
      const s = snap();
      if (!s.ok) return false;
      pieces[held.i].placed = { x: s.x, y: s.y };
      held = null;
      checkSolved();
      draw();
      return true;
    }

    function release() { held = null; draw(); }

    function turnPiece(dir) {
      if (!playing()) return;
      const i = held ? held.i : hover;
      if (i === null || i === undefined) return;
      if (!held) {
        // Teil unter dem Zeiger drehen; liegt es auf dem Brett, wandert es zurück in die Ablage
        pieces[i].rot = (pieces[i].rot + dir + 4) % 4;
        pieces[i].placed = null;
        draw();
        return;
      }
      const [w, ht] = E.size(shapeOf(i));
      const [gx, gy] = held.grab;
      // um den Greifpunkt drehen, damit das Teil am Cursor bleibt
      const grab = dir > 0 ? [ht - gy, gx] : [gy, w - gx];
      pieces[i].rot = (pieces[i].rot + dir + 4) % 4;
      held.x += gx - grab[0];
      held.y += gy - grab[1];
      held.grab = grab;
      if (held.mode === 'keys') {
        held.x = origin[0] + Math.round(held.x - origin[0]);
        held.y = origin[1] + Math.round(held.y - origin[1]);
        clampHeld();
      }
      draw();
    }

    function clampHeld() {
      const [w, ht] = E.size(shapeOf(held.i));
      held.x = Math.min(Math.max(held.x, -.5), layout.w - w + .5);
      held.y = Math.min(Math.max(held.y, -.5), layout.h - ht + .5);
    }

    function move(dx, dy) {
      if (!playing() || !held) return;
      // beim ersten Tastendruck nach der Maus aufs Raster einrasten
      held.x = origin[0] + Math.round(held.x - origin[0]) + dx;
      held.y = origin[1] + Math.round(held.y - origin[1]) + dy;
      held.mode = 'keys';
      clampHeld();
      draw();
    }

    function resetPieces() {
      if (!playing()) return;
      pieces.forEach(p => (p.placed = null));
      held = null;
      draw();
    }

    function checkSolved() {
      if (!pieces.every(p => p.placed)) return;
      const placements = pieces.map(p => ({ x: p.placed.x, y: p.placed.y, rot: p.rot }));
      if (!E.isSolved(state.puzzle, placements)) return;
      solvedMs = Date.now() - startAt;
      api.act({ t: 'solve', round: state.round, ms: solvedMs, placements });
      status();
    }

    /* ---------- Maus / Touch ---------- */
    function toWorld(e) {
      const p = board.createSVGPoint();
      p.x = e.clientX; p.y = e.clientY;
      const q = p.matrixTransform(board.getScreenCTM().inverse());
      return [q.x, q.y];
    }
    const pieceAt = target => (target && target.dataset && target.dataset.piece !== undefined ? +target.dataset.piece : null);

    board.addEventListener('pointerdown', e => {
      if (e.button !== 0 || !playing()) return;
      e.preventDefault();
      board.focus({ preventScroll: true });
      pointer = toWorld(e);
      if (held) {
        // zweiter Klick: ablegen
        held.mode = 'mouse';
        follow();
        if (!drop()) {
          if (!snap().near) release();
          else { message = 'Hier passt das Teil nicht.'; draw(); }
        }
        return;
      }
      const i = pieceAt(e.target);
      if (i === null) return;
      down = { at: pointer, moved: false };
      pick(i, 'mouse', pointer);
    });

    function follow() {
      held.x = pointer[0] - held.grab[0];
      held.y = pointer[1] - held.grab[1];
    }

    const onMove = e => {
      if (!state || !board.getScreenCTM()) return;
      pointer = toWorld(e);
      if (!held || !playing()) return;
      if (down && Math.hypot(pointer[0] - down.at[0], pointer[1] - down.at[1]) > .25) down.moved = true;
      // Tastaturteil erst wieder an den Zeiger hängen, wenn die Maus bewegt wird
      held.mode = 'mouse';
      follow();
      draw();
    };

    const onUp = () => {
      if (down && down.moved && held) {   // gezogen: beim Loslassen ablegen
        if (!drop()) release();
      }
      down = null;                        // nur geklickt: Teil bleibt in der Hand
    };

    board.addEventListener('pointerover', e => { hover = pieceAt(e.target); });
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);

    board.addEventListener('wheel', e => {
      if (!playing() || (!held && pieceAt(e.target) === null)) return;
      e.preventDefault();
      if (!held) hover = pieceAt(e.target);
      // Trackpads liefern viele kleine Werte: sammeln und höchstens alle 90 ms drehen
      wheelSum += e.deltaMode === 1 ? e.deltaY * 30 : (e.deltaY || e.deltaX);
      if (Math.abs(wheelSum) < 30 || Date.now() - lastTurn < 90) return;
      lastTurn = Date.now();
      turnPiece(wheelSum > 0 ? 1 : -1);
      wheelSum = 0;
    }, { passive: false });

    board.addEventListener('contextmenu', e => {
      e.preventDefault();
      if (!playing()) return;
      const i = pieceAt(e.target);
      if (held) release();
      else if (i !== null) { pieces[i].placed = null; draw(); }
    });

    /* ---------- Tastatur ---------- */
    const MOVES = {
      w: [0, -1], a: [-1, 0], s: [0, 1], d: [1, 0],
      arrowup: [0, -1], arrowleft: [-1, 0], arrowdown: [0, 1], arrowright: [1, 0]
    };

    const onKey = e => {
      if (e.ctrlKey || e.metaKey || e.altKey || !playing()) return;
      const k = e.key.toLowerCase();
      const onButton = e.target.tagName === 'BUTTON';
      if (MOVES[k]) {
        e.preventDefault();
        if (held) move(...MOVES[k]);
      } else if (k === 'q' || k === 'e') {
        e.preventDefault();
        turnPiece(k === 'q' ? -1 : 1);
      } else if (/^[1-9]$/.test(k) && +k <= pieces.length) {
        e.preventDefault();
        pick(+k - 1, 'keys');
      } else if (k === 'tab') {
        // Tab wählt das nächste noch nicht abgelegte Teil
        const free = pieces.map((p, i) => i).filter(i => !pieces[i].placed);
        if (!free.length || (!held && document.activeElement !== board && document.activeElement !== document.body)) return;
        e.preventDefault();
        const from = held ? held.i : (e.shiftKey ? 0 : -1);
        const n = pieces.length;
        for (let step = 1; step <= n; step++) {
          const i = (from + (e.shiftKey ? -step : step) + 2 * n) % n;
          if (free.includes(i)) { pick(i, 'keys'); break; }
        }
      } else if ((k === ' ' || k === 'enter') && !onButton) {
        e.preventDefault();
        if (held && !drop()) { message = 'Hier passt das Teil nicht.'; draw(); }
      } else if (k === 'escape' || k === 'backspace') {
        e.preventDefault();
        if (held) release();
      }
    };
    window.addEventListener('keydown', onKey);

    const media = window.matchMedia('(max-width: 700px)');
    function onLayout() {
      layout = media.matches ? LAYOUTS.narrow : LAYOUTS.wide;
      held = null;
      if (state) { computeOrigin(); draw(); }
    }
    media.addEventListener('change', onLayout);

    /* ---------- Zeichnen ---------- */
    function cellRect(x, y, attrs) {
      return svg('rect', Object.assign({ x: x + .03, y: y + .03, width: .94, height: .94, rx: .12 }, attrs));
    }

    function drawPiece(i) {
      const [x, y] = worldPos(i);
      const isHeld = held && held.i === i;
      const g = svg('g', { class: 'piece' + (isHeld ? ' held' : '') + (pieces[i].placed ? ' placed' : '') });
      for (const [cx, cy] of shapeOf(i)) g.append(cellRect(x + cx, y + cy, { fill: COLORS[i], 'data-piece': i }));
      return g;
    }

    function draw() {
      if (!state) return;
      // schmale Ansicht: bei nur 3 Teilen reicht eine Ablagereihe
      const height = layout === LAYOUTS.narrow ? layout.tray.y + Math.ceil(pieces.length / layout.tray.cols) * layout.tray.sh : layout.h;
      board.setAttribute('viewBox', `0 0 ${layout.w} ${height}`);
      board.classList.toggle('holding', !!held);
      const parts = [];
      const b = layout.board;
      parts.push(svg('rect', { x: b.x, y: b.y, width: b.w, height: b.h, rx: .3, class: 'zone' }));
      const t = layout.tray;
      pieces.forEach((p, i) => {
        const x = t.x + (i % t.cols) * t.sw, y = t.y + Math.floor(i / t.cols) * t.sh;
        const isOut = Boolean(p.placed || (held && held.i === i));
        parts.push(svg('rect', {
          x: x + .1, y: y + .1, width: t.sw - .2, height: t.sh - .2, rx: .3,
          class: 'slot' + (isOut ? ' empty' : ''),
          style: isOut ? `stroke:${COLORS[i]};stroke-opacity:0.42;fill:${COLORS[i]};fill-opacity:0.06` : ''
        }));
        const label = svg('text', { x: x + .45, y: y + .75, class: 'slot-label' });
        label.textContent = i + 1;
        parts.push(label);
        if (isOut) {
          const [gx, gy] = trayPos(i);
          const ghostGroup = svg('g', { class: 'tray-ghost' });
          for (const [cx, cy] of shapeOf(i)) {
            ghostGroup.append(cellRect(gx + cx, gy + cy, {
              fill: COLORS[i],
              'fill-opacity': '0.18',
              stroke: COLORS[i],
              'stroke-opacity': '0.62'
            }));
          }
          parts.push(ghostGroup);
        }
      });
      for (const [x, y] of state.puzzle.target) parts.push(cellRect(origin[0] + x, origin[1] + y, { class: 'target' }));
      if (held) {
        const s = snap();
        if (s.near) s.cells.forEach(([x, y]) => parts.push(cellRect(origin[0] + x, origin[1] + y, { class: s.ok ? 'ghost' : 'ghost bad' })));
      }
      pieces.forEach((_, i) => { if (!held || held.i !== i) parts.push(drawPiece(i)); });
      if (held) parts.push(drawPiece(held.i));
      board.replaceChildren(...parts);
      status();
    }

    /* ---------- Status, Uhr, Rundenende ---------- */
    function status() {
      if (!state) return;
      const done = Object.keys(state.times).length;
      let text = message;
      if (state.phase === 'play') {
        const mine = api.me in state.times ? state.times[api.me] : solvedMs;
        if (mine !== null) text = 'Ubongo! Gelöst in ' + secs(mine) + '. Warte auf die anderen (' + done + '/' + state.active.length + ').';
        else if (Date.now() >= startAt + state.limit) text = 'Zeit abgelaufen.';
        else if (!text && done) text = done + (done === 1 ? ' Spieler ist' : ' Spieler sind') + ' schon fertig!';
      } else text = '';
      if (notice.textContent !== text) notice.textContent = text;
    }

    function ranking() {
      return players.map((p, i) => i).sort((a, b) => state.points[b] - state.points[a] || state.total[a] - state.total[b]);
    }

    function buildSolutionSvg(placements) {
      const [tw, th] = E.size(state.puzzle.target);
      const pad = 0.35;
      const box = svg('svg', {
        class: 'sol-svg',
        viewBox: `${-pad} ${-pad} ${tw + pad * 2} ${th + pad * 2}`,
        'aria-label': 'Rätsel-Lösung'
      });
      for (const [tx, ty] of state.puzzle.target) {
        box.append(cellRect(tx, ty, { class: 'target' }));
      }
      placements.forEach((p, i) => {
        const cells = E.rotate(state.puzzle.pieces[i], p.rot);
        for (const [cx, cy] of cells) {
          box.append(cellRect(p.x + cx, p.y + cy, {
            fill: COLORS[i],
            stroke: 'rgba(0,0,0,0.42)',
            'stroke-width': '0.06'
          }));
        }
      });
      return box;
    }

    function buildSolutionPanel() {
      const all = E.findSolutions ? E.findSolutions(state.puzzle, 12) : [];
      const solutions = all.length ? all : (state.solution ? [state.solution] : []);
      if (!solutions.length) return null;

      let idx = 0;
      const svgWrap = h('div', { class: 'sol-svg-wrap' });
      const counter = h('span', { class: 'sol-counter' });
      const prevBtn = h('button', { class: 'sol-nav', type: 'button', title: 'Vorherige Lösung', onclick: () => { idx = (idx - 1 + solutions.length) % solutions.length; render(); } }, '‹');
      const nextBtn = h('button', { class: 'sol-nav', type: 'button', title: 'Nächste Lösung', onclick: () => { idx = (idx + 1) % solutions.length; render(); } }, '›');

      function render() {
        svgWrap.replaceChildren(buildSolutionSvg(solutions[idx]));
        counter.textContent = solutions.length > 1
          ? `Lösung ${idx + 1} von ${solutions.length}`
          : 'Lösung';
      }
      render();

      const header = h('div', { class: 'sol-head' },
        solutions.length > 1 ? prevBtn : null,
        counter,
        solutions.length > 1 ? nextBtn : null
      );
      return h('div', { class: 'sol-box' }, header, svgWrap);
    }

    function drawCover() {
      const wait = startAt - Date.now();
      if (state.phase === 'play') {
        // vor dem Start ist das Rätsel verdeckt
        const hidden = wait > 0;
        cover.className = 'ub-cover' + (hidden ? ' show solid' : '');
        if (hidden) {
          const n = String(Math.ceil(wait / 1000));
          if (cover.textContent !== n) cover.replaceChildren(h('div', { class: 'count' }, n));
        } else cover.replaceChildren();
        return;
      }
      cover.className = 'ub-cover show';
      const stamp = state.phase + state.round + state.points.join() + players.map(p => p.name + p.left).join();
      if (cover.dataset.stamp === stamp && cover.querySelector('.result')) return;
      cover.dataset.stamp = stamp;
      const over = state.phase === 'over';
      const order = ranking();
      const solo = players.length === 1;
      const didSolve = api.me in state.times;
      const title = !over ? 'Runde ' + state.round + ' beendet'
        : solo ? 'Fertig!'
          : order[0] === api.me ? 'Du hast gewonnen!' : players[order[0]].name + ' gewinnt!';
      const solutionPanel = !didSolve ? buildSolutionPanel() : null;
      cover.replaceChildren(h('div', { class: 'result' },
        h('h2', null, title),
        h('table', null,
          h('tr', null, h('th', null, 'Spieler'), h('th', null, 'Diese Runde'), h('th', null, 'Punkte')),
          order.map(i => h('tr', null,
            h('td', null, players[i].name),
            h('td', null, i in state.times ? secs(state.times[i]) + ' (+' + state.gained[i] + ')' : 'nicht gelöst'),
            h('td', null, String(state.points[i]))))),
        solutionPanel,
        api.isHost
          ? h('button', {
            class: 'btn primary', id: over ? 'btn-again' : 'btn-next',
            onclick: () => (over ? api.restart() : api.act({ t: 'next', round: state.round }))
          }, over ? 'Neues Spiel' : 'Nächste Runde')
          : h('p', null, over ? 'Der Host kann ein neues Spiel starten.' : 'Der Host startet die nächste Runde.')));
    }

    function tick() {
      if (!state) return;
      const left = state.phase === 'play' ? Math.min(state.limit, startAt + state.limit - Date.now()) : 0;
      timeText.textContent = state.phase === 'play' ? clock(left) : '–';
      timeText.classList.toggle('low', state.phase === 'play' && left < 15000);
      if (held && !playing()) release();
      drawCover();
      status();
    }
    const interval = setInterval(tick, 200);

    function update(s, list) {
      players = list;
      const fresh = s.round !== round;
      state = s;
      if (fresh) {
        round = s.round;
        pieces = s.puzzle.pieces.map((base, i) => ({ base, rot: s.puzzle.start[i], placed: null }));
        held = null; hover = null; down = null; solvedMs = null; message = '';
        startAt = Date.now() + s.timeLeft - s.limit;
        layout = media.matches ? LAYOUTS.narrow : LAYOUTS.wide;
        computeOrigin();
        board.focus({ preventScroll: true });
      }
      if (s.phase !== 'play') held = null;
      scoreboard(scores, players, api.me, i => state.points[i] + (i in state.times && state.phase === 'play' ? ' ✓' : ''), null);
      roundText.textContent = 'Runde ' + s.round + ' / ' + s.rounds;
      levelText.textContent = E.LEVELS[s.difficulty].name;
      if (fresh || s.phase !== 'play') draw();
      tick();
    }

    return {
      update,
      destroy() {
        clearInterval(interval);
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        window.removeEventListener('keydown', onKey);
        media.removeEventListener('change', onLayout);
      }
    };
  }

  window.GT.start({
    id: 'ubongo',
    title: ['Ubon', 'go'],
    lead: 'Legt die Teile so, dass die Figur genau ausgefüllt ist, und zwar schneller als die anderen. 1 bis 4 Spieler.',
    rules: [
      'Alle bekommen <b>dasselbe Rätsel</b>: eine Figur und die passenden Teile. <b>Alle Teile</b> müssen hinein.',
      'Teile dürfen <b>gedreht</b>, aber nicht gespiegelt werden.',
      'Punkte pro Runde: Schnellster <b>4</b>, dann <b>3, 2, 1</b>. Wer es in der Zeit nicht schafft, bekommt nichts.',
      '<b>Leicht:</b> 3 Teile, 90 s. <b>Mittel:</b> 4 Teile, 2 min. <b>Schwer:</b> 5 Teile, 3 min.',
      'Nach der letzten Runde gewinnt, wer die meisten Punkte hat (bei Gleichstand die kürzere Gesamtzeit).'
    ],
    min: 1, max: 4,
    options: [
      { key: 'rounds', label: 'Runden', default: 5, choices: [1, 3, 5, 7, 9, 12, 15].map(n => [n, n + (n === 1 ? ' Runde' : ' Runden')]) },
      { key: 'difficulty', label: 'Schwierigkeit', default: 'easy', choices: [['easy', 'Leicht (3 Teile)'], ['medium', 'Mittel (4 Teile)'], ['hard', 'Schwer (5 Teile)']] }
    ],
    engine: E,
    mount
  });
})();
