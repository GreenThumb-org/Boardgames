/* Mensch ärgere Dich nicht – SVG-Grafiken (Brett, Pöppel, Würfel)
 * Exportiert window.MadnGraphics:
 *   PALETTE, NEUTRAL, gridToSvg(col,row), renderBoard(state, opts), renderDice(value, opts),
 *   renderPawnIcon(seat, opts), pieceXY(state, seat, piece)
 * Benötigt (optional) window.MadnEngine.TRACK / CORNERS – sonst eingebaute Kopie.
 */
(function (global) {
  'use strict';

  var NS = 'http://www.w3.org/2000/svg';
  var FONT = "Inter, system-ui, 'Segoe UI', sans-serif";

  var PALETTE = [
    { main: '#ef5350', light: '#ff8a80', dark: '#b71c1c', ring: '#ffcdd2', name: 'Rot' },
    { main: '#42a5f5', light: '#90caf9', dark: '#0d47a1', ring: '#bbdefb', name: 'Blau' },
    { main: '#66bb6a', light: '#a5d6a7', dark: '#1b5e20', ring: '#c8e6c9', name: 'Grün' },
    { main: '#ffca28', light: '#ffe082', dark: '#e65100', ring: '#ffecb3', name: 'Gelb' }
  ];
  var NEUTRAL = { main: '#b9a888', light: '#ddd0b6', dark: '#7d6a4c', ring: '#ebe1cc', name: 'Frei' };

  /* ---------- Geometrie (Fallback, identisch zur Engine) ---------- */
  var FALLBACK_TRACK = [
    [4, 10], [4, 9], [4, 8], [4, 7], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6], [0, 5],
    [0, 4], [1, 4], [2, 4], [3, 4], [4, 4], [4, 3], [4, 2], [4, 1], [4, 0], [5, 0],
    [6, 0], [6, 1], [6, 2], [6, 3], [6, 4], [7, 4], [8, 4], [9, 4], [10, 4], [10, 5],
    [10, 6], [9, 6], [8, 6], [7, 6], [6, 6], [6, 7], [6, 8], [6, 9], [6, 10], [5, 10]
  ];
  var FALLBACK_CORNERS = [
    { startTrack: 0, arrowDir: [0, -1], homeSlots: [[0.85, 7.85], [2.15, 7.85], [0.85, 9.15], [2.15, 9.15]], goalCells: [[5, 9], [5, 8], [5, 7], [5, 6]] },
    { startTrack: 10, arrowDir: [1, 0], homeSlots: [[0.85, 0.85], [2.15, 0.85], [0.85, 2.15], [2.15, 2.15]], goalCells: [[1, 5], [2, 5], [3, 5], [4, 5]] },
    { startTrack: 20, arrowDir: [0, 1], homeSlots: [[7.85, 0.85], [9.15, 0.85], [7.85, 2.15], [9.15, 2.15]], goalCells: [[5, 1], [5, 2], [5, 3], [5, 4]] },
    { startTrack: 30, arrowDir: [-1, 0], homeSlots: [[7.85, 7.85], [9.15, 7.85], [7.85, 9.15], [9.15, 9.15]], goalCells: [[9, 5], [8, 5], [7, 5], [6, 5]] }
  ];
  function geo() {
    var E = global.MadnEngine;
    return {
      TRACK: (E && E.TRACK && E.TRACK.length === 40) ? E.TRACK : FALLBACK_TRACK,
      CORNERS: (E && E.CORNERS && E.CORNERS.length === 4) ? E.CORNERS : FALLBACK_CORNERS
    };
  }

  function gridToSvg(col, row) {
    if (Array.isArray(col)) { row = col[1]; col = col[0]; }
    return { x: 60 + col * 64, y: 60 + row * 64 };
  }

  /* ---------- kleine DOM-Helfer ---------- */
  var uidSeq = 0;
  function el(tag, attrs, parent) {
    var n = document.createElementNS(NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
        var v = attrs[k];
        if (v === undefined || v === null || v === false) continue;
        n.setAttribute(k, String(v));
      }
    }
    if (parent) parent.appendChild(n);
    return n;
  }
  function txt(parent, x, y, s, attrs) {
    var a = { x: x, y: y, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-family': FONT, 'font-weight': 800, 'pointer-events': 'none' };
    for (var k in attrs) a[k] = attrs[k];
    var t = el('text', a, parent);
    t.textContent = s;
    return t;
  }
  function grad(defs, type, id, stops, attrs) {
    var a = { id: id };
    for (var k in attrs) a[k] = attrs[k];
    var g = el(type, a, defs);
    stops.forEach(function (s) {
      el('stop', { offset: s[0], 'stop-color': s[1], 'stop-opacity': s[2] == null ? 1 : s[2] }, g);
    });
    return 'url(#' + id + ')';
  }
  function blurFilter(defs, id, sd) {
    var f = el('filter', { id: id, x: '-50%', y: '-50%', width: '200%', height: '200%' }, defs);
    el('feGaussianBlur', { stdDeviation: sd }, f);
    return 'url(#' + id + ')';
  }
  function call(fn, arg) { if (typeof fn === 'function') { try { fn(arg); } catch (e) { setTimeout(function () { throw e; }); } } }
  function r1(n) { return Math.round(n * 10) / 10; }

  /* ---------- Styles (einmalig) ---------- */
  function ensureStyles() {
    if (typeof document === 'undefined' || document.getElementById('madn-gfx-styles')) return;
    var css = [
      '.madn-board{display:block;width:100%;height:auto;max-width:100%;user-select:none;-webkit-user-select:none;-webkit-tap-highlight-color:transparent;touch-action:manipulation}',
      '.madn-board .madn-pawn{outline:none}',
      '.madn-board .madn-pawn.movable,.madn-board .madn-target{cursor:pointer}',
      '.madn-board .madn-pawn-body{transition:transform .18s ease;transform-box:fill-box;transform-origin:50% 100%}',
      '.madn-board .madn-pawn.movable:hover .madn-pawn-body,.madn-board .madn-pawn.movable:focus-visible .madn-pawn-body,.madn-board .madn-pawn.is-active .madn-pawn-body{transform:translateY(-7px)}',
      '.madn-board .madn-focus-ring{opacity:0;transition:opacity .15s}',
      '.madn-board .madn-pawn:focus-visible .madn-focus-ring{opacity:1}',
      '.madn-board .madn-halo,.madn-board .madn-dest-ring,.madn-board .madn-win-glow{transform-box:fill-box;transform-origin:50% 50%;animation:madn-pulse 1.6s ease-in-out infinite}',
      '.madn-board .madn-dest-ring{animation-duration:1.1s}',
      '.madn-board .madn-capture-ring{transform-box:fill-box;transform-origin:50% 50%;animation:madn-spin 5s linear infinite}',
      '.madn-board .madn-turn-glow{animation:madn-glow 2s ease-in-out infinite}',
      '.madn-board .madn-route{animation:madn-dash .8s linear infinite}',
      '.madn-board .madn-ghost{pointer-events:none}',
      '@keyframes madn-pulse{0%,100%{opacity:.45;transform:scale(.93)}50%{opacity:1;transform:scale(1.07)}}',
      '@keyframes madn-spin{to{transform:rotate(360deg)}}',
      '@keyframes madn-glow{0%,100%{stroke-opacity:.35}50%{stroke-opacity:.95}}',
      '@keyframes madn-dash{to{stroke-dashoffset:-18}}',
      '.madn-dice{display:block;width:100%;height:auto;overflow:visible}',
      '.madn-dice .madn-die{transform-box:fill-box;transform-origin:50% 50%}',
      '.madn-dice .madn-die-shadow{transform-box:fill-box;transform-origin:50% 50%}',
      '.madn-dice.rolling .madn-die{animation:madn-roll .5s cubic-bezier(.45,.05,.55,.95) infinite}',
      '.madn-dice.rolling .madn-die-shadow{animation:madn-roll-shadow .5s cubic-bezier(.45,.05,.55,.95) infinite}',
      '.madn-dice.idle .madn-die{animation:madn-idle 2.4s ease-in-out infinite}',
      '@keyframes madn-roll{0%{transform:translate(0,0) rotate(0) scale(1)}25%{transform:translate(-5px,-12px) rotate(-95deg) scale(.92)}50%{transform:translate(3px,-3px) rotate(-180deg) scale(1)}75%{transform:translate(5px,-11px) rotate(-275deg) scale(.92)}100%{transform:translate(0,0) rotate(-360deg) scale(1)}}',
      '@keyframes madn-roll-shadow{0%,50%,100%{transform:scale(1);opacity:1}25%,75%{transform:scale(.7);opacity:.55}}',
      '@keyframes madn-idle{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}',
      '.madn-pawn-icon{display:inline-block;vertical-align:middle}',
      '@media (prefers-reduced-motion:reduce){.madn-board *,.madn-dice *{animation:none!important;transition:none!important}}'
    ].join('\n');
    var st = document.createElement('style');
    st.id = 'madn-gfx-styles';
    st.textContent = css;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------- Holzmaserung (deterministisch, gecacht) ---------- */
  var grainCache = null;
  function grainPaths() {
    if (grainCache) return grainCache;
    var seed = 1337;
    function rnd() { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }
    var a = [], b = [];
    for (var y = 10; y < 760; y += 7 + rnd() * 10) {
      var d = 'M0 ' + r1(y), x = 0, yy = y;
      while (x < 760) {
        var nx = x + 50 + rnd() * 90, ny = y + (rnd() - 0.5) * 7;
        d += ' Q' + r1((x + nx) / 2) + ' ' + r1(yy + (rnd() - 0.5) * 12) + ' ' + r1(nx) + ' ' + r1(ny);
        x = nx; yy = ny;
      }
      (rnd() < 0.5 ? a : b).push(d);
    }
    grainCache = { a: a.join(' '), b: b.join(' ') };
    return grainCache;
  }

  /* ---------- Positionen ---------- */
  function cornerOf(state, seat) {
    return (state && state.corners && state.corners[seat] != null) ? state.corners[seat] : seat;
  }
  function cellFor(state, seat, pos, piece) {
    var G = geo(), c = G.CORNERS[cornerOf(state, seat)] || G.CORNERS[0];
    if (pos == null || pos < 0) return c.homeSlots[(piece || 0) % 4];
    if (pos < 40) return G.TRACK[(c.startTrack + pos) % 40];
    return c.goalCells[Math.min(3, pos - 40)];
  }
  function pieceXY(state, seat, piece) {
    var pos = state && state.pieces && state.pieces[seat] ? state.pieces[seat][piece] : -1;
    return gridToSvg(cellFor(state, seat, pos, piece));
  }
  function routePoints(state, seat, piece, from, to) {
    var pts = [];
    if (from == null || to == null) return pts;
    if (from < 0) {
      pts.push(gridToSvg(cellFor(state, seat, -1, piece)));
      pts.push(gridToSvg(cellFor(state, seat, 0, piece)));
      return pts;
    }
    if (to < from) return [gridToSvg(cellFor(state, seat, from, piece)), gridToSvg(cellFor(state, seat, to, piece))];
    for (var p = from; p <= to; p++) pts.push(gridToSvg(cellFor(state, seat, p, piece)));
    return pts;
  }
  function posText(pos) {
    if (pos == null || pos < 0) return 'im Haus';
    if (pos === 0) return 'auf dem Startfeld';
    if (pos < 40) return 'auf Feld ' + (pos + 1);
    return 'im Ziel ' + 'abcd'.charAt(pos - 40);
  }
  function destText(pos) {
    if (pos === 0) return 'auf das Startfeld';
    if (pos < 40) return 'auf Feld ' + (pos + 1);
    return 'ins Ziel ' + 'abcd'.charAt(pos - 40);
  }

  /* ---------- Pöppel ---------- */
  function pawnDefs(defs, P, key, pal) {
    var ids = { body: P + 'pb' + key, head: P + 'ph' + key, top: P + 'pt' + key };
    grad(defs, 'linearGradient', ids.body, [[0, pal.light], [0.32, pal.main], [0.72, pal.main], [1, pal.dark]], { x1: 0, y1: 0, x2: 1, y2: 0 });
    grad(defs, 'radialGradient', ids.head, [[0, '#ffffff', 0.95], [0.2, pal.light], [0.62, pal.main], [1, pal.dark]], { cx: 0.38, cy: 0.32, r: 0.78, fx: 0.32, fy: 0.26 });
    grad(defs, 'radialGradient', ids.top, [[0, pal.light], [0.7, pal.main], [1, pal.dark]], { cx: 0.4, cy: 0.35, r: 0.8 });
    return ids;
  }
  function drawPawn(parent, pal, ids, blur, o) {
    o = o || {};
    var g = el('g', null, parent);
    if (!o.ghost && blur) el('ellipse', { cx: 3, cy: 1.5, rx: 20, ry: 7.5, fill: '#1a0d03', opacity: 0.45, filter: blur }, g);
    if (o.halo) el('circle', { class: 'madn-halo', cx: 0, cy: -12, r: 28, fill: pal.light, 'fill-opacity': 0.18, stroke: o.active ? '#ffffff' : pal.light, 'stroke-width': o.active ? 4 : 3.5 }, g);
    if (o.focus) el('circle', { class: 'madn-focus-ring', cx: 0, cy: -12, r: 32, fill: 'none', stroke: '#ffffff', 'stroke-width': 2.5, 'stroke-dasharray': '6 5' }, g);
    var b = el('g', { class: 'madn-pawn-body' }, g);
    var sw = { stroke: pal.dark, 'stroke-opacity': 0.45, 'stroke-width': 0.9 };
    function s(a) { for (var k in sw) a[k] = sw[k]; return a; }
    // Sockel
    el('ellipse', { cx: 0, cy: 0, rx: 17, ry: 6.5, fill: pal.dark }, b);
    el('rect', { x: -17, y: -6.5, width: 34, height: 6.5, fill: 'url(#' + ids.body + ')' }, b);
    el('ellipse', s({ cx: 0, cy: -6.5, rx: 17, ry: 6.5, fill: 'url(#' + ids.top + ')' }), b);
    // Körper (verjüngt)
    el('path', s({ d: 'M-12.5 -8.5 C-11.5 -15 -6.6 -22 -5 -30 L5 -30 C6.6 -22 11.5 -15 12.5 -8.5 C6 -4.8 -6 -4.8 -12.5 -8.5 Z', fill: 'url(#' + ids.body + ')' }), b);
    el('path', { d: 'M-8.6 -10.5 C-7.6 -16 -5 -22 -3.7 -27.5', fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.38, 'stroke-width': 2.2, 'stroke-linecap': 'round' }, b);
    // Kragen
    el('ellipse', s({ cx: 0, cy: -30.5, rx: 7.8, ry: 2.9, fill: pal.main }), b);
    // Kopf
    el('circle', s({ cx: 0, cy: -40.5, r: 10.5, fill: 'url(#' + ids.head + ')' }), b);
    el('ellipse', { cx: -3.6, cy: -44.5, rx: 3.9, ry: 2.5, fill: '#ffffff', opacity: 0.85, transform: 'rotate(-28 -3.6 -44.5)' }, b);
    return g;
  }

  /* ---------- Brett ---------- */
  function renderBoard(state, opts) {
    ensureStyles();
    state = state || {};
    opts = opts || {};
    var G = geo(), TRACK = G.TRACK, CORNERS = G.CORNERS;
    var P = 'madn' + (++uidSeq) + '-';
    var corners = state.corners || [0, 1, 2, 3];
    var pieces = state.pieces || [];
    var active = state.active || corners.map(function (_, i) { return i; });
    var FR = 23;

    var svg = el('svg', { xmlns: NS, viewBox: '0 0 760 760', class: 'madn-board', role: 'group', 'aria-label': 'Spielbrett Mensch ärgere Dich nicht' });
    var defs = el('defs', null, svg);

    // Ecke -> Sitz
    var cornerSeat = [null, null, null, null];
    corners.forEach(function (c, seat) { if (c != null && c >= 0 && c < 4) cornerSeat[c] = seat; });
    function cornerPal(c) { var s = cornerSeat[c]; return s != null ? (PALETTE[s] || NEUTRAL) : NEUTRAL; }
    function cornerLive(c) { var s = cornerSeat[c]; return s != null && active.indexOf(s) !== -1; }

    /* Defs */
    var frameFill = grad(defs, 'linearGradient', P + 'frame', [[0, '#8f5d34'], [0.45, '#5e361a'], [1, '#2c180a']], { x1: 0, y1: 0, x2: 1, y2: 1 });
    var paperFill = grad(defs, 'radialGradient', P + 'paper', [[0, '#f5e6c4'], [0.65, '#e6cb96'], [1, '#c9a265']], { cx: 0.5, cy: 0.45, r: 0.78 });
    var vignette = grad(defs, 'radialGradient', P + 'vig', [[0.55, '#6b3f12', 0], [1, '#5a320c', 0.28]], { cx: 0.5, cy: 0.5, r: 0.72 });
    var fieldFill = grad(defs, 'radialGradient', P + 'field', [[0, '#fffdf7'], [0.72, '#f5ead2'], [1, '#e2cfa8']], { cx: 0.42, cy: 0.36, r: 0.7 });
    var brass = grad(defs, 'radialGradient', P + 'brass', [[0, '#fff1bf'], [0.5, '#d9a93f'], [1, '#7a5413']], { cx: 0.35, cy: 0.3, r: 0.8 });
    var blur = blurFilter(defs, P + 'blur', 2.2);
    var cornerFills = [0, 1, 2, 3].map(function (c) {
      var pal = cornerPal(c);
      return {
        solid: grad(defs, 'radialGradient', P + 'cs' + c, [[0, pal.light], [0.68, pal.main], [1, pal.dark]], { cx: 0.4, cy: 0.35, r: 0.75 }),
        soft: grad(defs, 'radialGradient', P + 'cf' + c, [[0, '#ffffff'], [0.55, pal.ring], [1, pal.light]], { cx: 0.42, cy: 0.36, r: 0.75 })
      };
    });
    var frameClip = el('clipPath', { id: P + 'fclip' }, defs);
    el('rect', { x: 6, y: 6, width: 748, height: 748, rx: 44 }, frameClip);
    var paperClip = el('clipPath', { id: P + 'pclip' }, defs);
    el('rect', { x: 30, y: 31, width: 700, height: 700, rx: 25 }, paperClip);

    /* Rahmen */
    var gr = grainPaths();
    el('rect', { x: 6, y: 10, width: 748, height: 748, rx: 44, fill: '#000', opacity: 0.35 }, svg);
    el('rect', { x: 6, y: 6, width: 748, height: 748, rx: 44, fill: frameFill }, svg);
    var fg = el('g', { 'clip-path': 'url(#' + P + 'fclip)', fill: 'none' }, svg);
    el('path', { d: gr.a, stroke: '#1f0f04', 'stroke-opacity': 0.28, 'stroke-width': 1.4 }, fg);
    el('path', { d: gr.b, stroke: '#ffcf9a', 'stroke-opacity': 0.07, 'stroke-width': 1.2 }, fg);
    el('rect', { x: 8, y: 8, width: 744, height: 744, rx: 42, fill: 'none', stroke: '#ffd9a8', 'stroke-opacity': 0.25, 'stroke-width': 2 }, svg);
    [[19, 19], [741, 19], [19, 741], [741, 741]].forEach(function (p) {
      el('circle', { cx: p[0], cy: p[1] + 1, r: 5.5, fill: '#120800', opacity: 0.5 }, svg);
      el('circle', { cx: p[0], cy: p[1], r: 5, fill: brass }, svg);
    });

    /* Spielfläche (Pergament) */
    el('rect', { x: 26, y: 27, width: 708, height: 708, rx: 29, fill: '#1b0e05', opacity: 0.6 }, svg);
    el('rect', { x: 30, y: 31, width: 700, height: 700, rx: 25, fill: paperFill }, svg);
    var pg = el('g', { 'clip-path': 'url(#' + P + 'pclip)', fill: 'none' }, svg);
    el('path', { d: gr.a, stroke: '#8a5a2b', 'stroke-opacity': 0.09, 'stroke-width': 1.1 }, pg);
    el('path', { d: gr.b, stroke: '#fff8e6', 'stroke-opacity': 0.22, 'stroke-width': 1 }, pg);
    el('rect', { x: 30, y: 31, width: 700, height: 700, rx: 25, fill: vignette }, svg);
    el('rect', { x: 31.5, y: 32.5, width: 697, height: 697, rx: 24, fill: 'none', stroke: '#2a1606', 'stroke-opacity': 0.45, 'stroke-width': 3 }, svg);
    el('rect', { x: 34, y: 35, width: 692, height: 692, rx: 22, fill: 'none', stroke: '#fff4dc', 'stroke-opacity': 0.4, 'stroke-width': 1.2 }, svg);

    /* Eck-Felder (Häuser) */
    var cornerLayer = el('g', { class: 'madn-corners' }, svg);
    for (var c = 0; c < 4; c++) {
      var pal = cornerPal(c), live = cornerLive(c), slots = CORNERS[c].homeSlots;
      var mc = 0, mr = 0;
      slots.forEach(function (s) { mc += s[0] / 4; mr += s[1] / 4; });
      var m = gridToSvg(mc, mr);
      el('rect', { x: m.x - 84, y: m.y - 84, width: 168, height: 168, rx: 46, fill: pal.main, 'fill-opacity': live ? 0.2 : 0.1, stroke: pal.dark, 'stroke-opacity': live ? 0.45 : 0.22, 'stroke-width': 2.5 }, cornerLayer);
      el('rect', { x: m.x - 78, y: m.y - 78, width: 156, height: 156, rx: 41, fill: 'none', stroke: '#fff8e6', 'stroke-opacity': 0.35, 'stroke-width': 1.2, 'stroke-dasharray': '3 5' }, cornerLayer);
      if (live && !state.over && state.turn === cornerSeat[c]) {
        el('rect', { class: 'madn-turn-glow', x: m.x - 88, y: m.y - 88, width: 176, height: 176, rx: 50, fill: 'none', stroke: pal.main, 'stroke-width': 5 }, cornerLayer);
      }
    }

    /* Verbindungslinien */
    var lines = el('g', { class: 'madn-lines', fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, svg);
    var trackPts = TRACK.map(function (t) { var p = gridToSvg(t); return p.x + ',' + p.y; }).join(' ');
    el('polygon', { points: trackPts, stroke: '#5a3d1e', 'stroke-opacity': 0.55, 'stroke-width': 9 }, lines);
    el('polygon', { points: trackPts, stroke: '#fbeed2', 'stroke-opacity': 0.55, 'stroke-width': 2.5 }, lines);
    for (c = 0; c < 4; c++) {
      var cp = cornerPal(c), cn = CORNERS[c];
      var lanePts = [gridToSvg(TRACK[(cn.startTrack + 39) % 40])].concat(cn.goalCells.map(function (g) { return gridToSvg(g); }));
      el('polyline', { points: lanePts.map(function (p) { return p.x + ',' + p.y; }).join(' '), stroke: cp.main, 'stroke-opacity': cornerLive(c) ? 0.6 : 0.3, 'stroke-width': 9 }, lines);
    }

    /* Windrose in der Mitte */
    drawRose(svg, cornerPal, cornerLive, brass);

    /* Felder */
    var fields = el('g', { class: 'madn-fields' }, svg);
    function field(p, fill, stroke, sw) {
      el('circle', { cx: p.x, cy: p.y + 2.5, r: FR + 0.5, fill: '#3b2410', opacity: 0.3 }, fields);
      el('circle', { cx: p.x, cy: p.y, r: FR, fill: fill, stroke: stroke, 'stroke-width': sw }, fields);
    }
    var startIdx = {};
    for (c = 0; c < 4; c++) startIdx[CORNERS[c].startTrack] = c;
    TRACK.forEach(function (t, i) {
      var p = gridToSvg(t);
      if (startIdx[i] != null) {
        var sc = startIdx[i], spal = cornerPal(sc);
        field(p, cornerFills[sc].solid, spal.dark, 3);
        el('circle', { cx: p.x, cy: p.y, r: FR - 5, fill: 'none', stroke: '#ffffff', 'stroke-opacity': 0.45, 'stroke-width': 1.5 }, fields);
        txt(fields, p.x, p.y + 1, 'A', { 'font-size': 20, fill: '#ffffff', stroke: spal.dark, 'stroke-width': 0.8, 'paint-order': 'stroke' });
      } else {
        field(p, fieldFill, '#6b4a2a', 2.6);
        el('circle', { cx: p.x, cy: p.y, r: FR - 6, fill: 'none', stroke: '#6b4a2a', 'stroke-opacity': 0.13, 'stroke-width': 1.2 }, fields);
      }
    });
    for (c = 0; c < 4; c++) {
      var pl = cornerPal(c), cr = CORNERS[c], lv = cornerLive(c);
      cr.homeSlots.forEach(function (s) {
        var p = gridToSvg(s);
        field(p, cornerFills[c].soft, pl.dark, 2.6);
        txt(fields, p.x, p.y + 1, 'B', { 'font-size': 15, fill: pl.dark, 'fill-opacity': lv ? 0.4 : 0.28 });
      });
      cr.goalCells.forEach(function (g, gi) {
        var p = gridToSvg(g);
        field(p, cornerFills[c].soft, pl.main, 3.2);
        el('circle', { cx: p.x, cy: p.y, r: FR - 7, fill: pl.light, 'fill-opacity': 0.45, stroke: pl.main, 'stroke-opacity': 0.5, 'stroke-width': 1.2 }, fields);
        txt(fields, p.x, p.y + 1, 'abcd'.charAt(gi), { 'font-size': 16, fill: pl.dark, 'fill-opacity': lv ? 0.7 : 0.4 });
      });
      // Richtungspfeil am Startfeld
      var sp = gridToSvg(TRACK[cr.startTrack]), d = cr.arrowDir || [0, -1];
      var mx = sp.x + d[0] * 32, my = sp.y + d[1] * 32, px = -d[1], py = d[0];
      var tri = [
        [mx + d[0] * 7, my + d[1] * 7],
        [mx - d[0] * 5 + px * 7.5, my - d[1] * 5 + py * 7.5],
        [mx - d[0] * 5 - px * 7.5, my - d[1] * 5 - py * 7.5]
      ].map(function (q) { return r1(q[0]) + ',' + r1(q[1]); }).join(' ');
      el('polygon', { points: tri, fill: pl.main, stroke: pl.dark, 'stroke-width': 1.6, 'stroke-linejoin': 'round' }, fields);
    }

    /* Siegerglanz */
    if (state.over && state.winner != null && PALETTE[state.winner]) {
      CORNERS[cornerOf(state, state.winner)].goalCells.forEach(function (g) {
        var p = gridToSvg(g);
        el('circle', { class: 'madn-win-glow', cx: p.x, cy: p.y, r: FR + 6, fill: 'none', stroke: '#ffd54f', 'stroke-width': 4 }, fields);
      });
    }

    /* Letzter Zug */
    var trailLayer = el('g', { class: 'madn-trail', 'pointer-events': 'none' }, svg);
    var ev = state.lastEvent;
    if (ev && ev.seat != null && ev.from != null && ev.to != null && ev.piece != null && PALETTE[ev.seat] &&
        (ev.type === 'move' || ev.type === 'capture' || ev.type === 'goal' || ev.type === 'win')) {
      var tpal = PALETTE[ev.seat];
      var tp = routePoints(state, ev.seat, ev.piece, ev.from, ev.to);
      if (tp.length > 1) {
        var td = tp.map(function (p, i) { return (i ? 'L' : 'M') + p.x + ' ' + p.y; }).join(' ');
        el('path', { d: td, fill: 'none', stroke: tpal.dark, 'stroke-opacity': 0.25, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, trailLayer);
        el('path', { d: td, fill: 'none', stroke: tpal.main, 'stroke-opacity': 0.85, 'stroke-width': 5, 'stroke-dasharray': '0.1 11', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, trailLayer);
        el('circle', { cx: tp[0].x, cy: tp[0].y, r: FR - 3, fill: 'none', stroke: tpal.main, 'stroke-opacity': 0.8, 'stroke-width': 2.5, 'stroke-dasharray': '4 4' }, trailLayer);
      }
      if (ev.type === 'capture' && tp.length) drawBurst(trailLayer, tp[tp.length - 1], ev.capturedSeat);
    }

    /* Bewegliche Figuren / Vorschau */
    var mySeat = opts.mySeat;
    var turnSeat = state.turn;
    var canAct = !!opts.interactive && !state.over && state.turnPhase === 'move' && mySeat != null && turnSeat === mySeat;
    var legal = Array.isArray(state.legalMoves) ? state.legalMoves : [];
    var movable = {};
    if (canAct) legal.forEach(function (mv) { movable[mv.piece] = mv; });
    var previewPiece = opts.hoverPiece != null ? opts.hoverPiece : opts.selectedPiece;
    var preview = null;
    if (state.turnPhase === 'move' && previewPiece != null && !state.over) {
      for (var li = 0; li < legal.length; li++) if (legal[li].piece === previewPiece) { preview = legal[li]; break; }
    }

    // Pöppel-Gradienten je Sitz
    var pawnIds = {};
    var neutralIds = null;
    function idsFor(seat) {
      if (PALETTE[seat]) { if (!pawnIds[seat]) pawnIds[seat] = pawnDefs(defs, P, seat, PALETTE[seat]); return pawnIds[seat]; }
      if (!neutralIds) neutralIds = pawnDefs(defs, P, 'n', NEUTRAL);
      return neutralIds;
    }

    var previewLayer = el('g', { class: 'madn-preview', 'pointer-events': 'none' }, svg);
    var destPt = null, ppal = PALETTE[turnSeat] || NEUTRAL;
    if (preview) {
      var rp = routePoints(state, turnSeat, preview.piece, preview.from, preview.to);
      if (!rp.length && preview.toCoord) rp = [gridToSvg(preview.toCoord)];
      if (rp.length) {
        destPt = rp[rp.length - 1];
        if (rp.length > 1) {
          var rd = rp.map(function (p, i) { return (i ? 'L' : 'M') + p.x + ' ' + p.y; }).join(' ');
          el('path', { d: rd, fill: 'none', stroke: ppal.dark, 'stroke-opacity': 0.35, 'stroke-width': 9, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, previewLayer);
          el('path', { class: 'madn-route', d: rd, fill: 'none', stroke: ppal.light, 'stroke-width': 5, 'stroke-dasharray': '10 8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }, previewLayer);
          for (var ri = 1; ri < rp.length - 1; ri++) el('circle', { cx: rp[ri].x, cy: rp[ri].y, r: 4.5, fill: ppal.main, stroke: '#fff', 'stroke-width': 1.5 }, previewLayer);
        }
        el('circle', { class: 'madn-dest-ring', cx: destPt.x, cy: destPt.y, r: FR + 4, fill: ppal.light, 'fill-opacity': 0.3, stroke: ppal.main, 'stroke-width': 4 }, previewLayer);
        if (preview.captures) {
          el('circle', { class: 'madn-capture-ring', cx: destPt.x, cy: destPt.y, r: FR + 9, fill: 'none', stroke: '#ff3b30', 'stroke-width': 4, 'stroke-dasharray': '9 6' }, previewLayer);
        } else {
          var gh = el('g', { class: 'madn-ghost', opacity: 0.5, transform: 'translate(' + destPt.x + ' ' + (destPt.y + 12) + ')' }, previewLayer);
          drawPawn(gh, ppal, idsFor(turnSeat), null, { ghost: true });
        }
      }
    }

    /* Pöppel */
    var pawnLayer = el('g', { class: 'madn-pawns' }, svg);
    var list = [];
    pieces.forEach(function (arr, seat) {
      if (!Array.isArray(arr)) return;
      arr.forEach(function (pos, i) {
        var p = gridToSvg(cellFor(state, seat, pos, i));
        list.push({ seat: seat, piece: i, pos: pos, x: p.x, y: p.y });
      });
    });
    list.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var focusTarget = null;
    list.forEach(function (it) {
      var pal = PALETTE[it.seat] || NEUTRAL;
      var mv = (it.seat === mySeat) ? movable[it.piece] : null;
      var isActive = !!mv && previewPiece === it.piece;
      var name = pal.name;
      var label = 'Figur ' + (it.piece + 1) + ' (' + name + ') ' + posText(it.pos);
      if (mv) label += ' – ziehen ' + destText(mv.to) + (mv.captures ? ', schlägt ' + ((PALETTE[mv.captures.seat] || NEUTRAL).name) : '');
      var g = el('g', {
        class: 'madn-pawn' + (mv ? ' movable' : '') + (isActive ? ' is-active' : ''),
        transform: 'translate(' + it.x + ' ' + (it.y + 12) + ')',
        'data-seat': it.seat, 'data-piece': it.piece,
        role: mv ? 'button' : 'img', tabindex: mv ? 0 : null,
        'aria-label': label,
        opacity: active.indexOf(it.seat) === -1 ? 0.5 : null
      }, pawnLayer);
      drawPawn(g, pal, idsFor(it.seat), blur, { halo: !!mv, active: isActive, focus: !!mv });
      if (mv) {
        el('rect', { x: -22, y: -56, width: 44, height: 66, rx: 12, fill: '#000', 'fill-opacity': 0 }, g);
        bindPawn(g, it.piece, opts);
        if (focusMemo && focusMemo.piece === it.piece) focusTarget = g;
      }
    });

    /* Schlag-Warnung + Klickziel */
    if (preview && destPt) {
      if (preview.captures) {
        var bx = destPt.x + 21, by = destPt.y - 36;
        var badge = el('g', { 'pointer-events': 'none' }, svg);
        el('circle', { cx: bx, cy: by + 1.5, r: 11.5, fill: '#000', opacity: 0.35 }, badge);
        el('circle', { cx: bx, cy: by, r: 11.5, fill: '#e53935', stroke: '#ffffff', 'stroke-width': 2.2 }, badge);
        txt(badge, bx, by + 0.5, '!', { 'font-size': 16, fill: '#ffffff' });
      }
      if (canAct && movable[preview.piece]) {
        var tg = el('circle', { class: 'madn-target', cx: destPt.x, cy: destPt.y, r: FR + 8, fill: '#000', 'fill-opacity': 0, 'aria-hidden': 'true' }, svg);
        var pcs = preview.piece;
        tg.addEventListener('click', function (e) { e.stopPropagation(); call(opts.onSelectMove, pcs); });
        tg.addEventListener('mouseenter', function () { call(opts.onHoverPiece, pcs); });
        tg.addEventListener('mouseleave', function () { call(opts.onHoverPiece, null); });
      }
    }

    // Tastaturfokus nach Neuzeichnen wiederherstellen
    if (focusTarget) {
      var ft = focusTarget;
      var restore = function () {
        var ae = document.activeElement;
        if (!ft.isConnected || (ae && ae !== document.body && ae.isConnected)) return;
        restoringFocus = true;
        try { ft.focus({ preventScroll: true }); } catch (e) { /* ignore */ }
        restoringFocus = false;
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(restore); else setTimeout(restore, 0);
    } else if (focusMemo && !canAct) {
      focusMemo = null;
    }

    return svg;
  }

  var focusMemo = null, restoringFocus = false;
  function bindPawn(g, piece, opts) {
    g.addEventListener('click', function (e) { e.stopPropagation(); call(opts.onSelectMove, piece); });
    g.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ' || e.key === 'Spacebar') { e.preventDefault(); call(opts.onSelectMove, piece); }
    });
    g.addEventListener('mouseenter', function () { call(opts.onHoverPiece, piece); });
    g.addEventListener('mouseleave', function () { call(opts.onHoverPiece, null); });
    g.addEventListener('focus', function () {
      focusMemo = { piece: piece };
      if (!restoringFocus) call(opts.onHoverPiece, piece);
    });
    g.addEventListener('blur', function () {
      setTimeout(function () {
        if (!g.isConnected) return;              // durch Neuzeichnen ersetzt
        if (focusMemo && focusMemo.piece !== piece) return; // Fokus ging an andere Figur
        focusMemo = null;
        call(opts.onHoverPiece, null);
      }, 0);
    });
  }

  function drawRose(svg, cornerPal, cornerLive, brass) {
    var cx = 380, cy = 380;
    var g = el('g', { class: 'madn-rose', 'pointer-events': 'none' }, svg);
    el('circle', { cx: cx, cy: cy + 2, r: 36, fill: '#3b2410', opacity: 0.18 }, g);
    el('circle', { cx: cx, cy: cy, r: 36, fill: '#efdcb3', stroke: '#7b5832', 'stroke-opacity': 0.7, 'stroke-width': 2 }, g);
    el('circle', { cx: cx, cy: cy, r: 30, fill: 'none', stroke: '#7b5832', 'stroke-opacity': 0.45, 'stroke-width': 1.2, 'stroke-dasharray': '2 3' }, g);
    function kite(dx, dy, len, w, base, c1, c2, op) {
      var n = Math.sqrt(dx * dx + dy * dy); dx /= n; dy /= n;
      var px = -dy, py = dx;
      var tip = [cx + dx * len, cy + dy * len], mid = [cx + dx * base, cy + dy * base];
      var s1 = [mid[0] + px * w, mid[1] + py * w], s2 = [mid[0] - px * w, mid[1] - py * w];
      var f = function (q) { return r1(q[0]) + ' ' + r1(q[1]); };
      el('path', { d: 'M' + cx + ' ' + cy + ' L' + f(s1) + ' L' + f(tip) + ' Z', fill: c1, 'fill-opacity': op }, g);
      el('path', { d: 'M' + cx + ' ' + cy + ' L' + f(s2) + ' L' + f(tip) + ' Z', fill: c2, 'fill-opacity': op }, g);
      el('path', { d: 'M' + cx + ' ' + cy + ' L' + f(s1) + ' L' + f(tip) + ' L' + f(s2) + ' Z', fill: 'none', stroke: '#3b2410', 'stroke-opacity': 0.35, 'stroke-width': 1, 'stroke-linejoin': 'round' }, g);
    }
    // Diagonale Blätter in Eckfarben (0 unten-links, 1 oben-links, 2 oben-rechts, 3 unten-rechts)
    var diag = [[-1, 1], [-1, -1], [1, -1], [1, 1]];
    for (var c = 0; c < 4; c++) {
      var pal = cornerPal(c);
      kite(diag[c][0], diag[c][1], 60, 10, 20, pal.main, pal.dark, cornerLive(c) ? 0.95 : 0.55);
    }
    [[0, -1], [1, 0], [0, 1], [-1, 0]].forEach(function (d) { kite(d[0], d[1], 33, 7, 12, '#9a7444', '#5c3d1e', 0.95); });
    el('circle', { cx: cx, cy: cy, r: 9.5, fill: brass, stroke: '#6b4a2a', 'stroke-width': 1.4 }, g);
    el('circle', { cx: cx - 2.5, cy: cy - 3, r: 2.5, fill: '#fffbe8', opacity: 0.85 }, g);
  }

  function drawBurst(layer, p, capturedSeat) {
    var pts = [];
    for (var i = 0; i < 16; i++) {
      var a = (i / 16) * Math.PI * 2, r = i % 2 ? 22 : 36;
      pts.push(r1(p.x + Math.cos(a) * r) + ',' + r1(p.y + Math.sin(a) * r));
    }
    el('polygon', { points: pts.join(' '), fill: '#ff7043', 'fill-opacity': 0.35, stroke: '#e53935', 'stroke-opacity': 0.75, 'stroke-width': 2, 'stroke-linejoin': 'round' }, layer);
    var cp = PALETTE[capturedSeat];
    if (cp) el('circle', { cx: p.x, cy: p.y, r: FR_SMALL, fill: 'none', stroke: cp.main, 'stroke-width': 3, 'stroke-dasharray': '3 4' }, layer);
  }
  var FR_SMALL = 17;

  /* ---------- Würfel ---------- */
  var PIP_LAYOUT = {
    1: [[0, 0]],
    2: [[-1, -1], [1, 1]],
    3: [[-1, -1], [0, 0], [1, 1]],
    4: [[-1, -1], [1, -1], [-1, 1], [1, 1]],
    5: [[-1, -1], [1, -1], [0, 0], [-1, 1], [1, 1]],
    6: [[-1, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]
  };
  function renderDice(value, opts) {
    ensureStyles();
    opts = opts || {};
    var pal = PALETTE[opts.seat] || NEUTRAL;
    var rolling = opts.rolling === true;
    var v = Number(value);
    v = (value != null && v >= 1 && v <= 6) ? Math.round(v) : null;
    var shown = v;
    if (rolling && shown == null) shown = 1 + Math.floor(Math.random() * 6);
    var P = 'madnd' + (++uidSeq) + '-';
    var svg = el('svg', {
      xmlns: NS, viewBox: '0 0 120 120',
      class: 'madn-dice' + (rolling ? ' rolling' : '') + (v == null && !rolling ? ' idle' : ''),
      role: 'img', 'data-value': v == null ? '' : v,
      'aria-label': rolling ? 'Würfel rollt' : (v == null ? 'Würfel: noch nicht geworfen' : 'Würfel: ' + v)
    });
    var defs = el('defs', null, svg);
    var face = grad(defs, 'linearGradient', P + 'face', [[0, '#ffffff'], [0.55, '#f7f1e6'], [1, '#e6dac4']], { x1: 0, y1: 0, x2: 1, y2: 1 });
    var side = grad(defs, 'linearGradient', P + 'side', [[0, pal.main], [1, pal.dark]], { x1: 0, y1: 0, x2: 1, y2: 1 });
    var gloss = grad(defs, 'linearGradient', P + 'gloss', [[0, '#ffffff', 0.85], [1, '#ffffff', 0]], { x1: 0, y1: 0, x2: 0, y2: 1 });
    var pip = grad(defs, 'radialGradient', P + 'pip', [[0, '#5b4838'], [0.7, '#241a12'], [1, '#0f0905']], { cx: 0.4, cy: 0.35, r: 0.7 });
    var pipOne = grad(defs, 'radialGradient', P + 'pip1', [[0, pal.light], [0.6, pal.main], [1, pal.dark]], { cx: 0.38, cy: 0.32, r: 0.75 });
    var blur = blurFilter(defs, P + 'blur', 3);

    el('ellipse', { class: 'madn-die-shadow', cx: 60, cy: 109, rx: 40, ry: 7, fill: '#000', opacity: 0.45, filter: blur }, svg);
    var g = el('g', { class: 'madn-die' }, svg);
    el('rect', { x: 15, y: 17, width: 92, height: 92, rx: 22, fill: side }, g);
    el('rect', { x: 10, y: 10, width: 90, height: 90, rx: 22, fill: face, stroke: pal.main, 'stroke-width': 3.5 }, g);
    el('path', { d: 'M32 13.5 H78 C88 13.5 96.5 22 96.5 32 V40 C70 34 40 34 13.5 44 V32 C13.5 22 22 13.5 32 13.5 Z', fill: gloss, opacity: 0.7 }, g);
    el('rect', { x: 17, y: 17, width: 76, height: 76, rx: 16, fill: 'none', stroke: '#5a4030', 'stroke-opacity': 0.08, 'stroke-width': 1.5 }, g);

    var cx = 55, cy = 55, off = 22;
    if (shown == null) {
      txt(g, cx, cy + 2, '?', { 'font-size': 50, fill: pal.main, 'fill-opacity': 0.9, stroke: pal.dark, 'stroke-width': 1, 'stroke-opacity': 0.5, 'paint-order': 'stroke' });
    } else {
      PIP_LAYOUT[shown].forEach(function (q) {
        var x = cx + q[0] * off, y = cy + q[1] * off, r = shown === 1 ? 11.5 : 8.6;
        el('circle', { cx: x, cy: y + 1.3, r: r, fill: '#ffffff', opacity: 0.9 }, g);
        el('circle', { cx: x, cy: y, r: r, fill: shown === 1 ? pipOne : pip }, g);
        el('circle', { cx: x - r * 0.3, cy: y - r * 0.35, r: r * 0.28, fill: '#ffffff', opacity: 0.22 }, g);
      });
    }
    return svg;
  }

  /* ---------- kleines Pöppel-Icon (Legende / Spielerliste) ---------- */
  function renderPawnIcon(seat, opts) {
    ensureStyles();
    opts = opts || {};
    var pal = PALETTE[seat] || NEUTRAL;
    var P = 'madni' + (++uidSeq) + '-';
    var size = opts.size || 28;
    var svg = el('svg', { xmlns: NS, viewBox: '-26 -56 52 66', width: size, height: Math.round(size * 66 / 52), class: 'madn-pawn-icon', 'aria-hidden': 'true', focusable: 'false' });
    var defs = el('defs', null, svg);
    drawPawn(svg, pal, pawnDefs(defs, P, 'x', pal), blurFilter(defs, P + 'b', 1.8), {});
    return svg;
  }

  global.MadnGraphics = {
    PALETTE: PALETTE,
    NEUTRAL: NEUTRAL,
    gridToSvg: gridToSvg,
    renderBoard: renderBoard,
    renderDice: renderDice,
    renderPawnIcon: renderPawnIcon,
    pieceXY: pieceXY
  };
})(typeof window !== 'undefined' ? window : this);
