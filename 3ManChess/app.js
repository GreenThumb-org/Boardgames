/* 3-Player Chess – Hexagonales 96-Felder-SVG-Brett, Vektor-Figuren, Chess.com-Pfeile & 3-Spieler-Online-Sync */
(function () {
  'use strict';

  const E = window.ThreeManChessEngine;
  const Net = window.ThreeManChessNet;
  const SVG_NS = 'http://www.w3.org/2000/svg';

  const BOARD_RADIUS = 324;

  // Chess.com-Farbpalette für Rechtsklick-Pfeile & Feldmarkierungen
  const ARROW_COLORS = {
    orange: '#f8a91f',
    red: '#eb6150',
    green: '#96be46',
    blue: '#52b0dc'
  };

  const $ = id => document.getElementById(id);

  // Screens
  const screens = {
    menu: $('screen-menu'),
    host: $('screen-host'),
    wait: $('screen-wait'),
    join: $('screen-join'),
    game: $('screen-game')
  };

  // UI Elemente
  const boardSvg = $('board-svg');
  const turnText = $('turn-text');
  const countsEl = $('counts');
  const noticeEl = $('notice');
  const roleText = $('role-text');
  const turnBadge = $('turn-badge');
  const historyList = $('history-list');
  const historyEmpty = $('history-empty');
  const btnCoords = $('btn-coords');
  const btnRotate = $('btn-rotate');
  const btnClearArrows = $('btn-clear-arrows');
  const btnResign = $('btn-resign');
  const btnRematch = $('btn-rematch');

  const promoModal = $('promo-modal');
  const endModal = $('end-modal');
  const endTitle = $('end-title');
  const endReason = $('end-reason');
  const endCounts = $('end-counts');
  const endRematch = $('end-rematch');

  // Verbindungs- & Spielzustand
  let netClient = null;
  let isHost = false;
  let localMode = false;
  let hostRoleChoice = 'random';
  let roomCode = '';
  let sessionId = '';
  let roundSeq = 0;
  let mySide = 0; // 0=Weiß, 1=Schwarz, 2=Rot
  let viewOffset = 0; // Zusätzliche manuelle Drehung (0, 1, 2)
  let showCoords = true;
  let guests = [];
  let rolesMap = null;

  let state = null;
  let selected = -1; // Feld-ID 0..95 oder -1
  let legalMoves = [];
  let pendingPromo = null;
  let appliedSeq = 0;
  let moveLog = [];
  let endShown = false;

  // Aktuelle Geometrie-Cache für Hit-Testing & Pfeile
  let currentGeom = null;
  let squareMarkGroup = null;
  let arrowLayerGroup = null;

  // Rechtsklick-Pfeile & Feldmarkierungen (wie auf Chess.com)
  const drawnArrows = new Map(); // "from->to" => { from, to, color }
  const markedSquares = new Map(); // cellId => color
  let arrowDrag = null; // { pointerId, from, to, arrowColor, sqColor }

  function showScreen(name) {
    Object.keys(screens).forEach(k => {
      screens[k].classList.toggle('active', k === name);
    });
  }

  function randomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let s = '';
    for (let i = 0; i < 5; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function randomId(len) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    let s = '';
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function svgEl(tag, attrs) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
    }
    return el;
  }

  function polyPointsAttr(pts) {
    return pts.map(p => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  }

  function activeViewSide() {
    const base = localMode ? 0 : mySide;
    return (base + viewOffset) % 3;
  }

  // ---------- Vektor-Schachfiguren (Staunton / Chess.com-Stil für Weiß, Schwarz & Rot) ----------
  function piecePalette(owner) {
    if (owner === 0) {
      return { fill: '#ffffff', stroke: '#1c1c1c', detail: '#1c1c1c', rim: null };
    }
    if (owner === 1) {
      return { fill: '#171717', stroke: '#080808', detail: '#ececec', rim: 'rgba(255,255,255,0.22)' };
    }
    return { fill: '#cc3535', stroke: '#1a1010', detail: '#1a1010', rim: null };
  }

  function createPieceSvg(type, owner, cx, cy) {
    const pal = piecePalette(owner);
    const g = svgEl('g', {
      transform: `translate(${cx.toFixed(2)} ${cy.toFixed(2)}) scale(0.86)`,
      class: 'piece-icon'
    });

    // Dezenter heller Außenkontur-Schein für schwarze Figuren auf dunklen Feldern
    function addShape(tag, attrs, isDetail) {
      if (!isDetail && pal.rim) {
        const halo = svgEl(tag, Object.assign({}, attrs, {
          fill: 'none',
          stroke: pal.rim,
          'stroke-width': 3.1,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round'
        }));
        g.appendChild(halo);
      }
      const baseAttrs = isDetail
        ? Object.assign({
          fill: 'none',
          stroke: pal.detail,
          'stroke-width': 1.5,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        }, attrs)
        : Object.assign({
          fill: pal.fill,
          stroke: pal.stroke,
          'stroke-width': 1.75,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        }, attrs);
      const el = svgEl(tag, baseAttrs);
      g.appendChild(el);
      return el;
    }

    if (type === 'p') {
      addShape('path', { d: 'M -9.2 12.5 C -9 7.8 -5.2 5.4 -3.8 -3.6 L 3.8 -3.6 C 5.2 5.4 9 7.8 9.2 12.5 Z' });
      addShape('rect', { x: -10.5, y: 11.5, width: 21, height: 3.4, rx: 1.5 });
      addShape('ellipse', { cx: 0, cy: -3.6, rx: 5.2, ry: 1.7 });
      addShape('circle', { cx: 0, cy: -9.4, r: 4.6 });
      if (owner === 1) {
        addShape('line', { x1: -7.5, y1: 11.5, x2: 7.5, y2: 11.5 }, true);
      }
    } else if (type === 'r') {
      addShape('path', {
        d: 'M -9.4 -13.8 L -9.4 -7.6 L 9.4 -7.6 L 9.4 -13.8 L 5.6 -13.8 L 5.6 -10.6 L 2 -10.6 L 2 -13.8 L -2 -13.8 L -2 -10.6 L -5.6 -10.6 L -5.6 -13.8 Z'
      });
      addShape('path', { d: 'M -6.8 -7.6 L -8.4 8.8 L 8.4 8.8 L 6.8 -7.6 Z' });
      addShape('path', { d: 'M -10.6 12.2 L -8.8 8.8 L 8.8 8.8 L 10.6 12.2 Z' });
      addShape('rect', { x: -11.6, y: 11.8, width: 23.2, height: 3.3, rx: 1.3 });
      addShape('line', { x1: -6.6, y1: -7.6, x2: 6.6, y2: -7.6 }, true);
      addShape('line', { x1: -8.2, y1: 8.8, x2: 8.2, y2: 8.8 }, true);
    } else if (type === 'n') {
      addShape('path', {
        d: 'M -8.4 11.2 C -7.4 4.2 -3.4 1.2 -1.2 -1.4 C -4.2 0 -7.6 1.6 -10.2 0.2 C -11.6 -0.6 -11.6 -2.8 -9.8 -4.6 L -4.8 -9.8 L -5.5 -14.6 L -1.2 -11.8 C 4.8 -12.4 9.6 -7.4 9.8 0.6 C 10 5.6 8.4 8.8 8.4 11.2 Z'
      });
      addShape('rect', { x: -11, y: 11, width: 22, height: 3.8, rx: 1.5 });
      addShape('circle', { cx: -3.8, cy: -7.2, r: 1.15, fill: pal.detail, stroke: 'none' }, true);
      addShape('path', { d: 'M 3.4 -8.2 C 6.4 -4.6 6.8 1.5 5.8 8.4' }, true);
      if (owner === 1) {
        addShape('line', { x1: -8, y1: 11, x2: 8, y2: 11 }, true);
      }
    } else if (type === 'b') {
      addShape('path', { d: 'M -10.2 12 L -6.4 5.2 L 6.4 5.2 L 10.2 12 Z' });
      addShape('rect', { x: -11.4, y: 11.6, width: 22.8, height: 3.3, rx: 1.4 });
      addShape('path', { d: 'M 0 -12.8 C -6.8 -8 -7.4 -0.4 -4.8 5.2 L 4.8 5.2 C 7.4 -0.4 6.8 -8 0 -12.8 Z' });
      addShape('circle', { cx: 0, cy: -15, r: 2.1 });
      addShape('line', { x1: 0, y1: -7.2, x2: 0, y2: -2.2 }, true);
      addShape('line', { x1: -2.4, y1: -4.7, x2: 2.4, y2: -4.7 }, true);
      addShape('line', { x1: -5.8, y1: 5.2, x2: 5.8, y2: 5.2 }, true);
    } else if (type === 'q') {
      addShape('path', {
        d: 'M -9 9.2 L -12.8 -9.2 L -7.5 -2.2 L -6 -12 L -2.4 -2.8 L 0 -13.4 L 2.4 -2.8 L 6 -12 L 7.5 -2.2 L 12.8 -9.2 L 9 9.2 Z'
      });
      const pearls = [[-12.8, -10.6], [-6, -13.4], [0, -14.8], [6, -13.4], [12.8, -10.6]];
      for (const [px, py] of pearls) {
        addShape('circle', { cx: px, cy: py, r: 1.75 });
      }
      addShape('rect', { x: -10.2, y: 8.6, width: 20.4, height: 3.1, rx: 1.2 });
      addShape('rect', { x: -11.6, y: 11.6, width: 23.2, height: 3.3, rx: 1.4 });
      addShape('path', { d: 'M -8.2 5.4 Q 0 3.6 8.2 5.4' }, true);
      if (owner === 1) {
        addShape('line', { x1: -8.6, y1: 8.6, x2: 8.6, y2: 8.6 }, true);
      }
    } else if (type === 'k') {
      // Kreuz auf der Krone
      addShape('line', { x1: 0, y1: -18, x2: 0, y2: -12.2, 'stroke-width': 2.2 });
      addShape('line', { x1: -2.9, y1: -15.4, x2: 2.9, y2: -15.4, 'stroke-width': 2.2 });
      addShape('path', {
        d: 'M -8.8 8.8 C -12.4 2.2 -12 -7.2 -5.8 -9.2 C -2.8 -10.2 -0.8 -8.4 0 -6.8 C 0.8 -8.4 2.8 -10.2 5.8 -9.2 C 12 -7.2 12.4 2.2 8.8 8.8 Z'
      });
      addShape('path', { d: 'M 0 -12.2 C -3.2 -12.2 -3.6 -6.8 0 -3.4 C 3.6 -6.8 3.2 -12.2 0 -12.2 Z' });
      addShape('rect', { x: -10.2, y: 8.4, width: 20.4, height: 3.1, rx: 1.2 });
      addShape('rect', { x: -11.6, y: 11.5, width: 23.2, height: 3.4, rx: 1.4 });
      addShape('path', { d: 'M -8 5.2 Q 0 3.5 8 5.2' }, true);
      if (owner === 1) {
        addShape('line', { x1: -8.5, y1: 8.4, x2: 8.5, y2: 8.4 }, true);
        addShape('circle', { cx: -5.2, cy: -3.2, r: 1.0, fill: pal.detail, stroke: 'none' }, true);
        addShape('circle', { cx: 5.2, cy: -3.2, r: 1.0, fill: pal.detail, stroke: 'none' }, true);
      }
    }

    return g;
  }

  // ---------- Rechtsklick-Pfeile & Feldmarkierungen (Chess.com-Stil) ----------
  function pickArrowColor(ev) {
    if (ev.ctrlKey || ev.metaKey) return ARROW_COLORS.red;
    if (ev.altKey) return ARROW_COLORS.blue;
    if (ev.shiftKey) return ARROW_COLORS.green;
    return ARROW_COLORS.orange;
  }

  function pickSquareColor(ev) {
    if (ev.ctrlKey || ev.metaKey) return ARROW_COLORS.orange;
    if (ev.altKey) return ARROW_COLORS.blue;
    if (ev.shiftKey) return ARROW_COLORS.green;
    return ARROW_COLORS.red;
  }

  function clearAnnotations() {
    const hadAny = drawnArrows.size > 0 || markedSquares.size > 0;
    drawnArrows.clear();
    markedSquares.clear();
    arrowDrag = null;
    if (hadAny) renderAnnotations();
    updateClearArrowsButton();
    return hadAny;
  }

  function updateClearArrowsButton() {
    if (btnClearArrows) {
      btnClearArrows.hidden = drawnArrows.size === 0 && markedSquares.size === 0;
    }
  }

  function clientToSvgPoint(clientX, clientY) {
    const ctm = boardSvg.getScreenCTM();
    if (!ctm) return null;
    const pt = boardSvg.createSVGPoint();
    pt.x = clientX;
    pt.y = clientY;
    return pt.matrixTransform(ctm.inverse());
  }

  function pointInQuad(px, py, pts) {
    let hasPos = false;
    let hasNeg = false;
    for (let i = 0; i < 4; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % 4];
      const cross = (b.x - a.x) * (py - a.y) - (b.y - a.y) * (px - a.x);
      if (cross > 1e-5) hasPos = true;
      else if (cross < -1e-5) hasNeg = true;
      if (hasPos && hasNeg) return false;
    }
    return true;
  }

  function hitTestCell(clientX, clientY) {
    if (!currentGeom) return -1;
    const p = clientToSvgPoint(clientX, clientY);
    if (!p) return -1;
    for (let id = 0; id < currentGeom.cells.length; id++) {
      if (pointInQuad(p.x, p.y, currentGeom.cells[id].pts)) {
        return id;
      }
    }
    return -1;
  }

  function buildArrowElement(fromId, toId, color, isPreview) {
    const cFrom = currentGeom.cells[fromId].center;
    const cTo = currentGeom.cells[toId].center;
    const elbowId = E.getKnightElbow(fromId, toId);

    const g = svgEl('g', {
      opacity: isPreview ? '0.68' : '0.84',
      'pointer-events': 'none'
    });

    const headLen = 19;
    const headHalfW = 11.5;
    const shaftWidth = 9.5;

    let pPrev = cFrom;
    const waypoints = [cFrom];
    if (elbowId >= 0) {
      const cElbow = currentGeom.cells[elbowId].center;
      waypoints.push(cElbow);
      pPrev = cElbow;
    }

    const dx = cTo.x - pPrev.x;
    const dy = cTo.y - pPrev.y;
    const segLen = Math.hypot(dx, dy);
    if (segLen < 1) return g;

    const ux = dx / segLen;
    const uy = dy / segLen;
    const nx = -uy;
    const ny = ux;

    // Pfeilspitze endet leicht vor dem Zielmittelpunkt wie auf Chess.com
    const tipOffset = 2;
    const tipX = cTo.x - ux * tipOffset;
    const tipY = cTo.y - uy * tipOffset;
    const baseX = tipX - ux * headLen;
    const baseY = tipY - uy * headLen;

    // Schaft bis kurz in die Pfeilspitze hineinziehen (dank Gruppen-Opacity ohne Überlappungsnaht)
    const shaftEndX = tipX - ux * (headLen * 0.72);
    const shaftEndY = tipY - uy * (headLen * 0.72);

    // Startpunkt leicht vom Ursprungszentrum abrücken
    const firstNext = waypoints.length > 1 ? waypoints[1] : { x: shaftEndX, y: shaftEndY };
    const fdx = firstNext.x - cFrom.x;
    const fdy = firstNext.y - cFrom.y;
    const fLen = Math.hypot(fdx, fdy) || 1;
    const startOffset = Math.min(8, fLen * 0.25);
    const startX = cFrom.x + (fdx / fLen) * startOffset;
    const startY = cFrom.y + (fdy / fLen) * startOffset;

    const pathParts = [`M ${startX.toFixed(2)} ${startY.toFixed(2)}`];
    if (waypoints.length > 1) {
      pathParts.push(`L ${waypoints[1].x.toFixed(2)} ${waypoints[1].y.toFixed(2)}`);
    }
    pathParts.push(`L ${shaftEndX.toFixed(2)} ${shaftEndY.toFixed(2)}`);

    g.appendChild(svgEl('path', {
      d: pathParts.join(' '),
      fill: 'none',
      stroke: color,
      'stroke-width': shaftWidth,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round'
    }));

    const hLeftX = baseX + nx * headHalfW;
    const hLeftY = baseY + ny * headHalfW;
    const hRightX = baseX - nx * headHalfW;
    const hRightY = baseY - ny * headHalfW;

    g.appendChild(svgEl('polygon', {
      points: `${tipX.toFixed(2)},${tipY.toFixed(2)} ${hLeftX.toFixed(2)},${hLeftY.toFixed(2)} ${hRightX.toFixed(2)},${hRightY.toFixed(2)}`,
      fill: color,
      stroke: color,
      'stroke-width': 1.2,
      'stroke-linejoin': 'round'
    }));

    return g;
  }

  function renderAnnotations() {
    if (!currentGeom || !squareMarkGroup || !arrowLayerGroup) return;
    squareMarkGroup.innerHTML = '';
    arrowLayerGroup.innerHTML = '';

    // Rechtsklick-Feldmarkierungen
    for (const [cellId, color] of markedSquares.entries()) {
      const cell = currentGeom.cells[cellId];
      squareMarkGroup.appendChild(svgEl('polygon', {
        points: polyPointsAttr(cell.pts),
        fill: color,
        opacity: '0.72',
        'pointer-events': 'none'
      }));
    }

    // Vorschau für Einzel-Feldmarkierung beim Halten auf demselben Feld
    if (arrowDrag && arrowDrag.from === arrowDrag.to && !markedSquares.has(arrowDrag.from)) {
      const cell = currentGeom.cells[arrowDrag.from];
      squareMarkGroup.appendChild(svgEl('polygon', {
        points: polyPointsAttr(cell.pts),
        fill: arrowDrag.sqColor,
        opacity: '0.45',
        'pointer-events': 'none'
      }));
    }

    // Gespeicherte Pfeile
    for (const arr of drawnArrows.values()) {
      arrowLayerGroup.appendChild(buildArrowElement(arr.from, arr.to, arr.color, false));
    }

    // Live-Vorschau beim Rechtsklick-Ziehen
    if (arrowDrag && arrowDrag.from !== arrowDrag.to) {
      arrowLayerGroup.appendChild(buildArrowElement(arrowDrag.from, arrowDrag.to, arrowDrag.arrowColor, true));
    }

    updateClearArrowsButton();
  }

  // ---------- Brett rendern ----------
  function renderBoard() {
    if (!state) return;
    const viewSide = activeViewSide();
    currentGeom = E.getBoardGeometry(viewSide, BOARD_RADIUS);
    boardSvg.innerHTML = '';

    const legalMap = new Map();
    for (const m of legalMoves) {
      legalMap.set(m.to, m);
    }

    const cellsGroup = svgEl('g');
    squareMarkGroup = svgEl('g', { 'pointer-events': 'none' });
    const checkGroup = svgEl('g', { 'pointer-events': 'none' });
    const coordsGroup = svgEl('g', { 'pointer-events': 'none' });
    const movesGroup = svgEl('g', { 'pointer-events': 'none' });
    const piecesGroup = svgEl('g', { 'pointer-events': 'none' });
    arrowLayerGroup = svgEl('g', { 'pointer-events': 'none' });

    for (const cell of currentGeom.cells) {
      const id = cell.id;
      const isLastMove = !!(state.lastMove && (state.lastMove.from === id || state.lastMove.to === id));
      const isSelected = selected === id;
      const classes = ['hex-cell', cell.isLight ? 'light' : 'dark'];
      if (isLastMove || isSelected) classes.push('hl-yellow');

      const poly = svgEl('polygon', {
        points: polyPointsAttr(cell.pts),
        class: classes.join(' '),
        'data-cell': id
      });
      cellsGroup.appendChild(poly);

      const piece = state.board[id];

      // Schach-Hervorhebung auf dem Königsfeld
      if (piece && piece.type === 'k' && state.inCheck[piece.owner]) {
        checkGroup.appendChild(svgEl('polygon', {
          points: polyPointsAttr(cell.pts),
          class: 'cell-check'
        }));
      }

      // Koordinaten-Beschriftung mittig im Feld (wie im Referenzbild)
      if (showCoords) {
        const lbl = svgEl('text', {
          x: cell.center.x.toFixed(2),
          y: cell.center.y.toFixed(2),
          'text-anchor': 'middle',
          'dominant-baseline': 'central',
          class: `cell-coord ${cell.isLight ? 'on-light' : 'on-dark'}`
        });
        lbl.textContent = cell.coord;
        coordsGroup.appendChild(lbl);
      }

      // Figur zeichnen
      if (piece) {
        piecesGroup.appendChild(createPieceSvg(piece.type, piece.owner, cell.center.x, cell.center.y));
      }

      // Legale Zug-Punkte / Schlag-Ringe (Chess.com-Stil)
      const moveOption = legalMap.get(id);
      if (moveOption) {
        if (moveOption.capture || typeof moveOption.enPassantCapture === 'number') {
          movesGroup.appendChild(svgEl('circle', {
            cx: cell.center.x.toFixed(2),
            cy: cell.center.y.toFixed(2),
            r: 17.5,
            class: 'move-capture'
          }));
        } else {
          movesGroup.appendChild(svgEl('circle', {
            cx: cell.center.x.toFixed(2),
            cy: cell.center.y.toFixed(2),
            r: 10.2,
            class: 'move-dot'
          }));
        }
      }
    }

    boardSvg.appendChild(cellsGroup);
    boardSvg.appendChild(squareMarkGroup);
    boardSvg.appendChild(checkGroup);
    boardSvg.appendChild(coordsGroup);
    boardSvg.appendChild(piecesGroup);
    boardSvg.appendChild(movesGroup);
    boardSvg.appendChild(arrowLayerGroup);

    renderAnnotations();
  }

  function renderStatus() {
    if (!state) return;
    const isOver = state.winner !== null || state.draw;
    const activeTurnName = E.PLAYER_NAMES[state.turn];
    const isMyTurn = !isOver && (localMode || state.turn === mySide);

    turnText.className = 'turn' + (isOver ? ' over' : isMyTurn ? ' mine' : '');
    if (isOver) {
      turnText.textContent = state.draw ? 'Unentschieden!' : `${E.PLAYER_NAMES[state.winner]} gewinnt!`;
    } else if (localMode) {
      turnText.textContent = `${activeTurnName} ist am Zug`;
    } else {
      turnText.textContent = isMyTurn ? 'Du bist am Zug' : `${activeTurnName} ist am Zug`;
    }

    const statusParts = E.PLAYERS.map(p => {
      if (state.eliminated[p]) return `${E.PLAYER_NAMES[p]}: ✕`;
      if (state.inCheck[p]) return `${E.PLAYER_NAMES[p]}: Schach!`;
      return `${E.PLAYER_NAMES[p]}: Aktiv`;
    });
    countsEl.textContent = statusParts.join(' · ');

    if (localMode) {
      roleText.textContent = `Lokaler Modus (Unten: ${E.PLAYER_NAMES[activeViewSide()]})`;
    } else {
      roleText.textContent = `Deine Farbe: ${E.PLAYER_NAMES[mySide]}`;
    }

    turnBadge.textContent = `Runde ${state.fullmoveNumber}`;

    if (!isOver && state.inCheck[state.turn]) {
      noticeEl.textContent = `${E.PLAYER_NAMES[state.turn]} steht im Schach!`;
    } else if (!isOver && !noticeEl.dataset.keep) {
      noticeEl.textContent = '';
    }

    btnResign.hidden = isOver || (!localMode && state.eliminated[mySide]);
    btnRematch.hidden = !(isOver && (localMode || isHost));
    endRematch.hidden = !(isOver && (localMode || isHost));

    if (isOver && !endShown) {
      endShown = true;
      endTitle.textContent = state.draw ? 'Unentschieden' : `${E.PLAYER_NAMES[state.winner]} gewinnt!`;
      endReason.textContent = state.endReason || 'Partie beendet.';
      endCounts.textContent = `Gespielte Züge: ${state.moveHistory.length}`;
      endModal.hidden = false;
    }
  }

  function renderHistory() {
    if (!state) return;
    historyList.innerHTML = '';
    const hist = state.moveHistory;
    historyEmpty.hidden = hist.length > 0;

    hist.forEach((item, idx) => {
      const li = document.createElement('li');
      li.className = 'history-item';

      const num = document.createElement('span');
      num.className = 'history-num';
      num.textContent = `${idx + 1}.`;

      const side = document.createElement('span');
      const sideCls = E.PLAYER_KEYS[item.owner] || 'white';
      side.className = `history-side ${sideCls}`;
      side.textContent = E.PLAYER_NAMES[item.owner];

      const mv = document.createElement('span');
      mv.className = 'history-move';
      mv.textContent = item.notation;

      li.append(num, side, mv);
      historyList.appendChild(li);
    });

    historyList.scrollTop = historyList.scrollHeight;
  }

  function refreshAll() {
    renderBoard();
    renderStatus();
    renderHistory();
  }

  function onSquareLeftClick(cellId) {
    // Linksklick auf das Brett löscht wie auf Chess.com gezeichnete Pfeile & Markierungen
    const clearedAnnotations = clearAnnotations();

    if (!state || state.winner !== null || state.draw) return;
    if (!localMode && state.turn !== mySide) return;
    if (pendingPromo) return;
    if (cellId < 0) return;

    const clickedMove = legalMoves.find(m => m.to === cellId);
    if (clickedMove) {
      if (clickedMove.needsPromo) {
        pendingPromo = { from: clickedMove.from, to: clickedMove.to };
        promoModal.hidden = false;
        return;
      }
      executeLocalMove({
        from: clickedMove.from,
        to: clickedMove.to
      });
      return;
    }

    const piece = state.board[cellId];
    if (piece && piece.owner === state.turn) {
      if (selected === cellId && !clearedAnnotations) {
        selected = -1;
        legalMoves = [];
      } else {
        selected = cellId;
        legalMoves = E.getLegalMovesForSquare(state, cellId);
      }
      renderBoard();
    } else {
      if (selected !== -1) {
        selected = -1;
        legalMoves = [];
        renderBoard();
      }
    }
  }

  // ---------- Pointer-Events für Linksklick & Rechtsklick-Pfeile ----------
  boardSvg.addEventListener('contextmenu', e => {
    e.preventDefault();
  });

  boardSvg.addEventListener('pointerdown', e => {
    if (!state) return;
    if (e.button === 2) {
      e.preventDefault();
      const cellId = hitTestCell(e.clientX, e.clientY);
      if (cellId < 0) return;
      try { boardSvg.setPointerCapture(e.pointerId); } catch (_err) {}
      arrowDrag = {
        pointerId: e.pointerId,
        from: cellId,
        to: cellId,
        arrowColor: pickArrowColor(e),
        sqColor: pickSquareColor(e)
      };
      renderAnnotations();
    } else if (e.button === 0) {
      if (arrowDrag) {
        arrowDrag = null;
        renderAnnotations();
        return;
      }
      const cellId = hitTestCell(e.clientX, e.clientY);
      onSquareLeftClick(cellId);
    }
  });

  boardSvg.addEventListener('pointermove', e => {
    if (!arrowDrag || e.pointerId !== arrowDrag.pointerId) return;
    const cellId = hitTestCell(e.clientX, e.clientY);
    const nextTo = cellId >= 0 ? cellId : arrowDrag.to;
    const nextArrowColor = pickArrowColor(e);
    const nextSqColor = pickSquareColor(e);
    if (
      nextTo !== arrowDrag.to ||
      nextArrowColor !== arrowDrag.arrowColor ||
      nextSqColor !== arrowDrag.sqColor
    ) {
      arrowDrag.to = nextTo;
      arrowDrag.arrowColor = nextArrowColor;
      arrowDrag.sqColor = nextSqColor;
      renderAnnotations();
    }
  });

  function finishArrowDrag(e, commit) {
    if (!arrowDrag || e.pointerId !== arrowDrag.pointerId) return;
    try { boardSvg.releasePointerCapture(e.pointerId); } catch (_err) {}
    if (commit) {
      const hit = hitTestCell(e.clientX, e.clientY);
      const from = arrowDrag.from;
      const to = hit >= 0 ? hit : arrowDrag.to;
      if (from === to) {
        const sqColor = pickSquareColor(e);
        if (markedSquares.get(from) === sqColor) {
          markedSquares.delete(from);
        } else {
          markedSquares.set(from, sqColor);
        }
      } else {
        const arrowColor = pickArrowColor(e);
        const key = `${from}->${to}`;
        const existing = drawnArrows.get(key);
        if (existing && existing.color === arrowColor) {
          drawnArrows.delete(key);
        } else {
          drawnArrows.set(key, { from, to, color: arrowColor });
        }
      }
    }
    arrowDrag = null;
    renderAnnotations();
  }

  boardSvg.addEventListener('pointerup', e => {
    if (e.button === 2) finishArrowDrag(e, true);
  });
  boardSvg.addEventListener('pointercancel', e => {
    finishArrowDrag(e, false);
  });

  function executeLocalMove(moveData) {
    const res = E.applyMove(state, moveData);
    if (!res.ok) return;
    state = res.state;
    selected = -1;
    legalMoves = [];
    clearAnnotations();
    delete noticeEl.dataset.keep;

    if (!localMode && netClient) {
      appliedSeq++;
      const entry = { type: 'move', move: moveData };
      moveLog.push(entry);
      netClient.send({
        type: 'move',
        sessionId,
        roundSeq,
        seq: appliedSeq,
        move: moveData
      });
    }

    refreshAll();
  }

  function applyRemoteEntry(entry) {
    if (entry.type === 'move') {
      const res = E.applyMove(state, entry.move);
      if (res.ok) {
        state = res.state;
        return true;
      }
    } else if (entry.type === 'resign') {
      const res = E.resignPlayer(state, entry.owner);
      if (res.ok) {
        state = res.state;
        return true;
      }
    }
    return false;
  }

  // ---------- Online Multiplayer ----------
  function startNewRoundAsHost() {
    roundSeq++;
    sessionId = sessionId || randomId(8);
    const colors = [0, 1, 2];
    if (hostRoleChoice === 'random') {
      for (let i = colors.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [colors[i], colors[j]] = [colors[j], colors[i]];
      }
    } else {
      const hc = Number(hostRoleChoice);
      const rest = colors.filter(c => c !== hc);
      if (Math.random() < 0.5) [rest[0], rest[1]] = [rest[1], rest[0]];
      colors[0] = hc;
      colors[1] = rest[0];
      colors[2] = rest[1];
    }

    rolesMap = {};
    rolesMap[netClient.myId] = colors[0];
    rolesMap[guests[0].id] = colors[1];
    rolesMap[guests[1].id] = colors[2];

    mySide = colors[0];
    beginMatch();

    netClient.send({
      type: 'start',
      sessionId,
      roundSeq,
      roles: rolesMap
    });
  }

  function beginMatch() {
    state = E.newGame();
    selected = -1;
    legalMoves = [];
    pendingPromo = null;
    appliedSeq = 0;
    moveLog = [];
    viewOffset = 0;
    endShown = false;
    drawnArrows.clear();
    markedSquares.clear();
    arrowDrag = null;
    endModal.hidden = true;
    promoModal.hidden = true;
    delete noticeEl.dataset.keep;
    noticeEl.textContent = '';
    showScreen('game');
    refreshAll();
  }

  function updateWaitSlots() {
    const s2 = $('slot-2');
    const s3 = $('slot-3');
    if (guests.length >= 1) {
      s2.classList.add('filled');
      s2.innerHTML = '<span class="dot"></span>Spieler 2 (verbunden)';
    } else {
      s2.classList.remove('filled');
      s2.innerHTML = '<span class="dot"></span>Spieler 2 (wartet…)';
    }
    if (guests.length >= 2) {
      s3.classList.add('filled');
      s3.innerHTML = '<span class="dot"></span>Spieler 3 (verbunden)';
    } else {
      s3.classList.remove('filled');
      s3.innerHTML = '<span class="dot"></span>Spieler 3 (wartet…)';
    }
  }

  function openHostRoom() {
    cleanupNet();
    isHost = true;
    localMode = false;
    guests = [];
    roomCode = randomCode();
    $('host-code').textContent = roomCode;
    $('wait-status').textContent = 'Verbindung zum Spielserver wird hergestellt…';
    updateWaitSlots();
    showScreen('wait');

    netClient = Net.createRoomClient({
      code: roomCode,
      isHost: true,
      onReady() {
        $('wait-status').textContent = `Warte auf 2 Mitspieler (${guests.length}/2 verbunden)…`;
      },
      onMessage(msg, relayId) {
        if (msg.type === 'hello') {
          if (guests.some(g => g.id === msg.from)) {
            netClient.send({ type: 'joined', to: msg.from, count: guests.length + 1 }, relayId);
            return;
          }
          if (guests.length >= 2) {
            netClient.send({ type: 'full', to: msg.from }, relayId);
            return;
          }
          guests.push({ id: msg.from, relayId });
          netClient.clearTimers();
          updateWaitSlots();
          $('wait-status').textContent = `Warte auf Mitspieler (${guests.length}/2 verbunden)…`;
          netClient.send({ type: 'joined', count: guests.length + 1 });

          if (guests.length === 2) {
            startNewRoundAsHost();
          }
        } else if (msg.type === 'move' || msg.type === 'resign') {
          handleIncomingGameMsg(msg);
        } else if (msg.type === 'sync-req') {
          if (msg.roundSeq === roundSeq) {
            netClient.send({
              type: 'sync',
              to: msg.from,
              sessionId,
              roundSeq,
              moves: moveLog
            });
          }
        } else if (msg.type === 'leave') {
          noticeEl.dataset.keep = '1';
          noticeEl.textContent = 'Ein Mitspieler hat das Spiel verlassen.';
        }
      },
      onStatus(st) {
        if (screens.game.classList.contains('active')) {
          if (st === 'reconnecting') {
            noticeEl.dataset.keep = '1';
            noticeEl.textContent = 'Verbindung unterbrochen – verbinde neu…';
          } else if (st === 'connected') {
            delete noticeEl.dataset.keep;
            noticeEl.textContent = '';
          }
        }
      },
      onError(_type, text) {
        $('wait-status').textContent = text;
      }
    });

    netClient.start();
  }

  function joinRoom(code) {
    cleanupNet();
    isHost = false;
    localMode = false;
    roomCode = code.trim().toUpperCase();
    $('join-error').textContent = '';
    const joinStatus = $('join-status');
    joinStatus.hidden = false;
    joinStatus.textContent = 'Verbinde mit Raum ' + roomCode + '…';

    netClient = Net.createRoomClient({
      code: roomCode,
      isHost: false,
      onMessage(msg, relayId) {
        if (msg.type === 'joined') {
          netClient.lockRelay(relayId);
          joinStatus.textContent = `Verbunden (${msg.count}/3 Spieler). Warte auf weitere Spieler…`;
        } else if (msg.type === 'full') {
          netClient.close();
          joinStatus.hidden = true;
          $('join-error').textContent = 'Dieser Raum ist bereits voll (3/3 Spieler).';
        } else if (msg.type === 'start') {
          netClient.lockRelay(relayId);
          if (msg.roles && typeof msg.roles[netClient.myId] === 'number') {
            sessionId = msg.sessionId;
            roundSeq = msg.roundSeq;
            mySide = msg.roles[netClient.myId];
            joinStatus.hidden = true;
            beginMatch();
          }
        } else if (msg.type === 'move' || msg.type === 'resign') {
          handleIncomingGameMsg(msg);
        } else if (msg.type === 'sync') {
          if (msg.roundSeq === roundSeq && Array.isArray(msg.moves)) {
            state = E.newGame();
            moveLog = [];
            appliedSeq = 0;
            for (const entry of msg.moves) {
              if (applyRemoteEntry(entry)) {
                moveLog.push(entry);
                appliedSeq++;
              }
            }
            selected = -1;
            legalMoves = [];
            refreshAll();
          }
        } else if (msg.type === 'leave') {
          noticeEl.dataset.keep = '1';
          noticeEl.textContent = 'Ein Mitspieler hat das Spiel verlassen.';
        }
      },
      onStatus(st) {
        if (screens.game.classList.contains('active')) {
          if (st === 'reconnecting') {
            noticeEl.dataset.keep = '1';
            noticeEl.textContent = 'Verbindung unterbrochen – verbinde neu…';
          } else if (st === 'connected') {
            delete noticeEl.dataset.keep;
            noticeEl.textContent = '';
            netClient.send({ type: 'sync-req', roundSeq });
          }
        }
      },
      onError(_type, text) {
        joinStatus.hidden = true;
        $('join-error').textContent = text;
      }
    });

    netClient.start();
  }

  function handleIncomingGameMsg(msg) {
    if (msg.roundSeq !== roundSeq) return;
    if (msg.seq <= appliedSeq) return;
    if (msg.seq > appliedSeq + 1) {
      netClient.send({ type: 'sync-req', roundSeq });
      return;
    }
    const entry = msg.type === 'resign'
      ? { type: 'resign', owner: msg.owner }
      : { type: 'move', move: msg.move };
    if (applyRemoteEntry(entry)) {
      appliedSeq = msg.seq;
      moveLog.push(entry);
      selected = -1;
      legalMoves = [];
      refreshAll();
    }
  }

  function cleanupNet() {
    if (netClient) {
      try { netClient.close(); } catch (_e) {}
      netClient = null;
    }
  }

  function leaveGame() {
    if (netClient) {
      netClient.send({ type: 'leave', roundSeq }, null, true);
      cleanupNet();
    }
    state = null;
    localMode = false;
    showScreen('menu');
  }

  // ---------- Event Listeners ----------
  $('btn-host').addEventListener('click', () => showScreen('host'));
  $('btn-join').addEventListener('click', () => {
    $('join-error').textContent = '';
    $('join-status').hidden = true;
    showScreen('join');
    $('join-code').focus();
  });
  $('btn-local').addEventListener('click', () => {
    cleanupNet();
    localMode = true;
    isHost = true;
    mySide = 0;
    beginMatch();
  });

  btnCoords.addEventListener('click', () => {
    showCoords = !showCoords;
    btnCoords.textContent = `Koordinaten: ${showCoords ? 'An' : 'Aus'}`;
    renderBoard();
  });

  btnRotate.addEventListener('click', () => {
    viewOffset = (viewOffset + 1) % 3;
    renderBoard();
    renderStatus();
  });

  btnClearArrows.addEventListener('click', () => {
    clearAnnotations();
  });

  document.querySelectorAll('.role').forEach(btn => {
    btn.addEventListener('click', () => {
      hostRoleChoice = btn.dataset.role;
      openHostRoom();
    });
  });

  document.querySelectorAll('[data-back]').forEach(btn => {
    btn.addEventListener('click', () => showScreen('menu'));
  });
  document.querySelectorAll('[data-leave]').forEach(btn => {
    btn.addEventListener('click', leaveGame);
  });

  $('join-go').addEventListener('click', () => {
    const code = $('join-code').value.trim().toUpperCase();
    if (code.length !== 5) {
      $('join-error').textContent = 'Bitte einen 5-stelligen Code eingeben.';
      return;
    }
    joinRoom(code);
  });
  $('join-code').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('join-go').click();
  });

  $('copy-code').addEventListener('click', () => {
    if (navigator.clipboard) navigator.clipboard.writeText(roomCode).catch(() => {});
  });
  $('copy-link').addEventListener('click', () => {
    const url = new URL(window.location.href);
    url.searchParams.set('code', roomCode);
    if (navigator.clipboard) navigator.clipboard.writeText(url.toString()).catch(() => {});
  });

  document.querySelectorAll('.promo-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!pendingPromo) return;
      const moveData = Object.assign({}, pendingPromo, { promo: btn.dataset.promo });
      pendingPromo = null;
      promoModal.hidden = true;
      executeLocalMove(moveData);
    });
  });

  btnResign.addEventListener('click', () => {
    if (!state || state.winner !== null || state.draw) return;
    const owner = localMode ? state.turn : mySide;
    const res = E.resignPlayer(state, owner);
    if (!res.ok) return;
    state = res.state;
    selected = -1;
    legalMoves = [];
    clearAnnotations();
    if (!localMode && netClient) {
      appliedSeq++;
      const entry = { type: 'resign', owner };
      moveLog.push(entry);
      netClient.send({
        type: 'resign',
        sessionId,
        roundSeq,
        seq: appliedSeq,
        owner
      });
    }
    refreshAll();
  });

  function handleRematch() {
    if (localMode) {
      beginMatch();
    } else if (isHost && netClient && guests.length === 2) {
      startNewRoundAsHost();
    }
  }
  btnRematch.addEventListener('click', handleRematch);
  endRematch.addEventListener('click', handleRematch);
  $('end-inspect').addEventListener('click', () => {
    endModal.hidden = true;
  });

  window.addEventListener('pagehide', () => {
    if (netClient) {
      netClient.send({ type: 'leave', roundSeq }, null, true);
      cleanupNet();
    }
  });

  // Auto-Join über URL ?code=ABCDE
  const params = new URLSearchParams(window.location.search);
  const urlCode = params.get('code');
  if (urlCode && urlCode.trim().length === 5) {
    $('join-code').value = urlCode.trim().toUpperCase();
    showScreen('join');
    joinRoom(urlCode);
  }
})();
