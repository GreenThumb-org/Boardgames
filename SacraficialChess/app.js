/* SacraficialChess – UI, P-Zeichenstudio, Pillar-Fluganimation, Lokal- & Online-Multiplayer */
(function () {
  'use strict';

  const E = window.SCEngine;
  const Net = window.SCNet;
  const WHITE = E.WHITE;
  const BLACK = E.BLACK;
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

  const $ = id => document.getElementById(id);
  const screens = ['menu', 'host', 'wait', 'join', 'game'];

  let mode = 'online'; // 'online' | 'local'
  let room = null, peerId = null, sessionId = null;
  let isHost = false, roleChoice = 'random', code = '';
  let mySide = WHITE, lastGuestSide = null;
  let flipped = false;

  let state = null;
  let selected = null;
  let hoverLaunchDir = null;
  let connected = false, reconnecting = false, opponentLeft = false;
  let roundSeq = 0, moveSeq = 0, moveHistory = [];
  let pendingPromo = null, endModalDismissed = false;
  let drag = null, suppressClick = false;
  let activeFlightAnim = null;

  // Selbst gezeichnete P-Figuren: bleiben über alle Rematches der Sitzung gespeichert!
  // Online: myDrawing gehört mir, peerDrawing gehört dem Mitspieler (wandert bei Farbwechsel im Rematch mit dem Spieler mit).
  // Lokal: localDrawings.w und localDrawings.b bleiben für alle lokalen Rematches erhalten.
  let myDrawing = null;
  let peerDrawing = null;
  let localDrawings = { w: null, b: null };
  let drawStageSide = WHITE; // Für lokales Nacheinander-Zeichnen (erst w, dann b)

  /* ---------- SVG-Grafiken für klassische & Spezial-Figuren ---------- */
  function pieceSvg(piece) {
    const isW = piece.side === WHITE;
    const fill = isW ? '#ffffff' : '#141619';
    const stroke = isW ? '#141619' : '#141619';
    const detail = isW ? '#141619' : '#f3f4f6';
    const outerRing = isW ? '' : 'stroke="#f3f4f6" stroke-width="1.2"';

    switch (piece.type) {
      case 'p':
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <path d="M22.5 9c-3.6 0-6.5 2.9-6.5 6.5 0 2.3 1.2 4.3 3 5.5-3.4 1.8-5.5 5.3-5.5 9.5h18c0-4.2-2.1-7.7-5.5-9.5 1.8-1.2 3-3.2 3-5.5 0-3.6-2.9-6.5-6.5-6.5zM11 33.5c-1 1.5-1 3.5-1 5h25c0-1.5 0-3.5-1-5H11z"
            fill="${fill}" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2" stroke-linejoin="round"/>
          <line x1="13" y1="33.5" x2="32" y2="33.5" stroke="${detail}" stroke-width="1.6"/>
        </svg>`;

      case 'r':
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <g fill="${fill}" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2" stroke-linejoin="round">
            <path d="M9 39h27v-3H9v3zM12 36v-4h21v4H12zM14 32l1-15h15l1 15H14zM11 17V9h4v3h5V9h5v3h5V9h4v8H11z"/>
          </g>
          <line x1="14" y1="17" x2="31" y2="17" stroke="${detail}" stroke-width="1.6"/>
          <line x1="14" y1="31.5" x2="31" y2="31.5" stroke="${detail}" stroke-width="1.6"/>
        </svg>`;

      case 'n':
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <path d="M22 10c10.5 1 16.5 8 16 29H15c0-9 10-6.5 8-21-3 1-5.5 4-8.5 4-2.5 0-4-1.5-3.5-4 1-3 5-6 7-8l1-3 3 3z"
            fill="${fill}" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2" stroke-linejoin="round"/>
          <circle cx="17.5" cy="15.5" r="1.5" fill="${detail}"/>
          <path d="M9.5 39h27" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2.5" stroke-linecap="round"/>
        </svg>`;

      case 'b':
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <g fill="${fill}" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2" stroke-linejoin="round">
            <circle cx="22.5" cy="8" r="2.6"/>
            <path d="M15 32c2.5 2.5 12.5 2.5 15 0 .5-1.5 0-2 0-2 0-2.5-2.5-4-2.5-4 5.5-1.5 6-11.5-5-15.5-11 4-10.5 14-5 15.5 0 0-2.5 1.5-2.5 4 0 0-.5.5 0 2z"/>
            <path d="M9 39c3.4-1.5 10.1-1 13.5-2.5 3.4 1.5 10.1 1 13.5 2.5v-3c-3.4-1-10.1-.5-13.5-2-3.4 1.5-10.1 1-13.5 2v3z"/>
          </g>
          <path d="M20 17h5M22.5 14.5v5" stroke="${detail}" stroke-width="1.9" stroke-linecap="round"/>
        </svg>`;

      case 'q':
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <g fill="${fill}" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2" stroke-linejoin="round">
            <path d="M9 26c8.5-1.5 21-1.5 27 0l2-12-7 11V11l-5.5 13.5-3-15-3 15-5.5-14V25L7 14l2 12z"/>
            <path d="M9 26c0 2 1.5 2 2.5 4 1 1.5 1 1 .5 3.5-1.5 1-1.5 2.5-1.5 2.5-1.5 1.5.5 2.5.5 2.5 6.5 1 16.5 1 23 0 0 0 1.5-1 0-2.5 0 0 .5-1.5-1-2.5-.5-2.5-.5-2 .5-3.5 1-2 2.5-2 2.5-4-8.5-1.5-18.5-1.5-27 0z"/>
            <circle cx="6" cy="12" r="2"/><circle cx="14" cy="9" r="2"/><circle cx="22.5" cy="8" r="2"/><circle cx="31" cy="9" r="2"/><circle cx="39" cy="12" r="2"/>
          </g>
          <path d="M12 33.5c6-1 15-1 21 0" fill="none" stroke="${detail}" stroke-width="1.6"/>
        </svg>`;

      case 'k':
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <path d="M22.5 11.6V6M20 8h5" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2.3" stroke-linecap="round"/>
          <g fill="${fill}" stroke="${isW ? stroke : '#f3f4f6'}" stroke-width="2" stroke-linejoin="round">
            <path d="M22.5 25s4.5-7.5 3-10.5c0 0-1-2.5-3-2.5s-3 2.5-3 2.5c-1.5 3 3 10.5 3 10.5"/>
            <path d="M11.5 37c5.5 3.5 15.5 3.5 21 0v-7s9-4.5 6-10.5c-4-6.5-13.5-3.5-16 4V27v-3.5c-3.5-7.5-13-10.5-16-4-3 6 5 10 5 10V37z"/>
          </g>
          <path d="M11.5 30c5.5-3 15.5-3 21 0M11.5 33.5c5.5-3 15.5-3 21 0" fill="none" stroke="${detail}" stroke-width="1.6"/>
        </svg>`;

      case 'tq': {
        // Temporäre Dame: Kristall-/Arkan-Krone mit Schild-Rand (Wand für Pillars!)
        const cMain = isW ? '#f5d0fe' : '#581c87';
        const cStroke = isW ? '#4a044e' : '#f0abfc';
        const cGem = '#38bdf8';
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <circle cx="22.5" cy="23" r="19" fill="rgba(168,85,247,0.24)" stroke="#c084fc" stroke-width="1.5" stroke-dasharray="3 2"/>
          <g fill="${cMain}" stroke="${cStroke}" stroke-width="2" stroke-linejoin="round">
            <path d="M9 27c8.5-1.5 21-1.5 27 0l2-12-7 10.5V12l-5.5 13-3-14.5-3 14.5-5.5-13V25.5L7 15l2 12z"/>
            <path d="M10.5 27c1 3 1.5 5 0 8 6.5 1.5 17.5 1.5 24 0-1.5-3-1-5 0-8-8-1.5-16-1.5-24 0z"/>
          </g>
          <circle cx="22.5" cy="9.5" r="2.4" fill="${cGem}" stroke="${cStroke}" stroke-width="1.2"/>
          <circle cx="14" cy="11" r="2" fill="${cGem}" stroke="${cStroke}" stroke-width="1.2"/>
          <circle cx="31" cy="11" r="2" fill="${cGem}" stroke="${cStroke}" stroke-width="1.2"/>
        </svg>`;
      }

      case 'tk': {
        // Temporärer König: Flammender Opfer-König (Dame + Springer vereint)
        const cMain = isW ? '#fef08a' : '#7f1d1d';
        const cStroke = isW ? '#7c2d12' : '#fde047';
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <circle cx="22.5" cy="23" r="19.5" fill="rgba(239,68,68,0.28)" stroke="#f59e0b" stroke-width="1.8"/>
          <path d="M22.5 4v7M19 7.5h7" stroke="${cStroke}" stroke-width="2.5" stroke-linecap="round"/>
          <path d="M8 29l3-13 6.5 7 5-10 5 10 6.5-7 3 13c-7 3-22 3-29 0z" fill="${cMain}" stroke="${cStroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M11 33h23v4.5c-7 2-16 2-23 0V33z" fill="${cMain}" stroke="${cStroke}" stroke-width="2" stroke-linejoin="round"/>
          <path d="M18.5 24l4-5 4 5-4 3z" fill="#ef4444" ${outerRing}/>
        </svg>`;
      }

      case 'pil': {
        // Pillar: Antike Säule mit Richtungs-Pfeilspitze (zeigt Vorwärtsmarschrichtung)
        const pFill = isW ? '#f8fafc' : '#1e293b';
        const pTrim = isW ? '#0f172a' : '#f8fafc';
        const pAccent = isW ? '#eab308' : '#38bdf8';
        // Pfeil im Pillar zeigt in Marschrichtung (unter Berücksichtigung einer gedrehten Ansicht!)
        const pointsUpOnScreen = (isW && !flipped) || (!isW && flipped);
        const arrowPath = pointsUpOnScreen ? 'M18.5 25l4-5 4 5' : 'M18.5 20l4 5 4-5';
        return `<svg viewBox="0 0 45 45" aria-hidden="true">
          <g fill="${pFill}" stroke="${pTrim}" stroke-width="2" stroke-linejoin="round">
            <rect x="10" y="7" width="25" height="5" rx="1.5"/>
            <rect x="12.5" y="12" width="20" height="3"/>
            <rect x="14.5" y="15" width="16" height="15"/>
            <rect x="12.5" y="30" width="20" height="3"/>
            <rect x="10" y="33" width="25" height="5" rx="1.5"/>
          </g>
          <line x1="18" y1="15.5" x2="18" y2="29.5" stroke="${pTrim}" stroke-width="1.2" opacity="0.45"/>
          <line x1="27" y1="15.5" x2="27" y2="29.5" stroke="${pTrim}" stroke-width="1.2" opacity="0.45"/>
          <path d="${arrowPath}" fill="none" stroke="${pAccent}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>`;
      }

      case 'P':
        return renderPDrawingSvg(piece.side);

      default:
        return '';
    }
  }

  /* Rendert das vom Spieler gezeichnete Vektor-P als scharfes SVG (inkl. Radierer-Maske) */
  function getDrawingForSide(side) {
    if (mode === 'local') return localDrawings[side];
    return side === mySide ? myDrawing : peerDrawing;
  }

  function renderPDrawingSvg(side) {
    const drawing = getDrawingForSide(side);
    if (!drawing || !Array.isArray(drawing.strokes) || drawing.strokes.length === 0) {
      // Dezenter Platzhalter solange noch gezeichnet wird
      const ink = side === WHITE ? 'rgba(17,17,17,0.45)' : 'rgba(17,17,17,0.45)';
      return `<svg class="p-custom-svg" viewBox="0 0 100 100" aria-hidden="true">
        <text x="50" y="68" text-anchor="middle" font-family="Fraunces, serif" font-size="56" font-weight="700" fill="${ink}">P</text>
      </svg>`;
    }

    const maskId = 'pmask-' + side + '-' + Math.random().toString(36).slice(2, 7);
    let hasEraser = false;
    for (const st of drawing.strokes) {
      if (st.e) { hasEraser = true; break; }
    }

    const buildPathD = pts => {
      if (!pts || pts.length < 2) return '';
      if (pts.length === 2) {
        return `M${pts[0]} ${pts[1]} L${pts[0] + 0.1} ${pts[1] + 0.1}`;
      }
      let d = `M${pts[0]} ${pts[1]}`;
      for (let i = 2; i < pts.length; i += 2) {
        d += ` L${pts[i]} ${pts[i + 1]}`;
      }
      return d;
    };

    if (!hasEraser) {
      const paths = drawing.strokes.map(st =>
        `<path d="${buildPathD(st.pts)}" fill="none" stroke="${st.c || '#111'}" stroke-width="${st.w || 6}" stroke-linecap="round" stroke-linejoin="round"/>`
      ).join('');
      return `<svg class="p-custom-svg" viewBox="0 0 100 100" aria-hidden="true">${paths}</svg>`;
    }

    // Falls Radierer mitten im Zeichnen benutzt wurde, schichten wir Gruppen sequenziell
    let layers = '';
    let idx = 0;
    for (const st of drawing.strokes) {
      const d = buildPathD(st.pts);
      if (!d) continue;
      if (st.e) {
        const mid = maskId + '-' + (idx++);
        layers = `<mask id="${mid}"><rect x="0" y="0" width="100" height="100" fill="#fff"/><path d="${d}" fill="none" stroke="#000" stroke-width="${st.w || 10}" stroke-linecap="round" stroke-linejoin="round"/></mask><g mask="url(#${mid})">${layers}</g>`;
      } else {
        layers += `<path d="${d}" fill="none" stroke="${st.c || '#111'}" stroke-width="${st.w || 6}" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
    }
    return `<svg class="p-custom-svg" viewBox="0 0 100 100" aria-hidden="true">${layers}</svg>`;
  }

  /* ---------- P-Figur Zeichenstudio (Canvas -> kompakte Vektor-Strokes) ---------- */
  const drawCanvas = $('draw-canvas');
  const drawCtx = drawCanvas.getContext('2d');
  let padStrokes = [];
  let currentStroke = null;
  let penColor = '#111111';
  let penWidth = 6; // in 0..100 Koordinaten
  let eraserActive = false;
  let drawLockedWaiting = false;

  function redrawPadCanvas() {
    const W = drawCanvas.width;
    const H = drawCanvas.height;
    drawCtx.clearRect(0, 0, W, H);
    const scale = W / 100;

    const all = currentStroke ? padStrokes.concat([currentStroke]) : padStrokes;
    for (const st of all) {
      const pts = st.pts;
      if (!pts || pts.length < 2) continue;
      drawCtx.save();
      drawCtx.globalCompositeOperation = st.e ? 'destination-out' : 'source-over';
      drawCtx.strokeStyle = st.e ? 'rgba(0,0,0,1)' : (st.c || '#111111');
      drawCtx.lineWidth = (st.w || 6) * scale;
      drawCtx.lineCap = 'round';
      drawCtx.lineJoin = 'round';
      drawCtx.beginPath();
      drawCtx.moveTo(pts[0] * scale, pts[1] * scale);
      if (pts.length === 2) {
        drawCtx.lineTo((pts[0] + 0.1) * scale, (pts[1] + 0.1) * scale);
      } else {
        for (let i = 2; i < pts.length; i += 2) {
          drawCtx.lineTo(pts[i] * scale, pts[i + 1] * scale);
        }
      }
      drawCtx.stroke();
      drawCtx.restore();
    }
  }

  function canvasCoords100(ev) {
    const rect = drawCanvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(100, Math.round(((ev.clientX - rect.left) / rect.width) * 1000) / 10));
    const y = Math.max(0, Math.min(100, Math.round(((ev.clientY - rect.top) / rect.height) * 1000) / 10));
    return [x, y];
  }

  drawCanvas.addEventListener('pointerdown', ev => {
    if (drawLockedWaiting) return;
    ev.preventDefault();
    try { drawCanvas.setPointerCapture(ev.pointerId); } catch (e) {}
    const [x, y] = canvasCoords100(ev);
    currentStroke = {
      c: penColor,
      w: eraserActive ? Math.max(8, penWidth * 1.6) : penWidth,
      e: eraserActive ? 1 : 0,
      pts: [x, y]
    };
    redrawPadCanvas();
  });

  drawCanvas.addEventListener('pointermove', ev => {
    if (!currentStroke || drawLockedWaiting) return;
    const [x, y] = canvasCoords100(ev);
    const pts = currentStroke.pts;
    const lx = pts[pts.length - 2];
    const ly = pts[pts.length - 1];
    if (Math.hypot(x - lx, y - ly) >= 1.6) {
      pts.push(Math.round(x), Math.round(y));
      redrawPadCanvas();
    }
  });

  function finishPadStroke() {
    if (!currentStroke) return;
    currentStroke.pts = currentStroke.pts.map(v => Math.round(v));
    if (currentStroke.pts.length >= 2) {
      padStrokes.push(currentStroke);
      // Kompaktes Limit für schnellen Netzwerk-Sync (auch über Port-443-Fallback)
      if (padStrokes.length > 45) padStrokes.shift();
    }
    currentStroke = null;
    redrawPadCanvas();
  }

  drawCanvas.addEventListener('pointerup', finishPadStroke);
  drawCanvas.addEventListener('pointercancel', finishPadStroke);

  document.querySelectorAll('.swatch[data-color]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (drawLockedWaiting) return;
      eraserActive = false;
      penColor = btn.dataset.color;
      $('draw-eraser').classList.remove('active');
      document.querySelectorAll('.swatch[data-color]').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  $('draw-eraser').addEventListener('click', () => {
    if (drawLockedWaiting) return;
    eraserActive = !eraserActive;
    $('draw-eraser').classList.toggle('active', eraserActive);
    if (eraserActive) {
      document.querySelectorAll('.swatch[data-color]').forEach(b => b.classList.remove('active'));
    }
  });

  document.querySelectorAll('.tool-chip[data-width]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (drawLockedWaiting) return;
      penWidth = Number(btn.dataset.width) || 6;
      document.querySelectorAll('.tool-chip[data-width]').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  $('draw-undo').addEventListener('click', () => {
    if (drawLockedWaiting) return;
    padStrokes.pop();
    redrawPadCanvas();
  });

  $('draw-clear').addEventListener('click', () => {
    if (drawLockedWaiting) return;
    padStrokes = [];
    redrawPadCanvas();
  });

  function openDrawModalForSide(side) {
    drawStageSide = side;
    drawLockedWaiting = false;
    padStrokes = [];
    currentStroke = null;
    eraserActive = false;
    $('draw-eraser').classList.remove('active');

    const isW = side === WHITE;
    const wrap = $('draw-pad-wrap');
    wrap.classList.toggle('bg-red', isW);
    wrap.classList.toggle('bg-green', !isW);

    $('draw-badge').textContent = isW ? 'Weiß · Rotes Feld M1' : 'Schwarz · Grünes Feld M8';
    $('draw-title').textContent = (mode === 'local' ? (isW ? 'Weiß: ' : 'Schwarz: ') : '') + 'Zeichne deine P-Figur';
    $('draw-sub').innerHTML = 'Zeichne dein persönliches <b>P</b> direkt auf dein ' + (isW ? 'rotes' : 'grünes') + ' Startfeld. Es bleibt für alle Rematches gespeichert!';
    $('draw-wait-msg').hidden = true;
    $('draw-confirm').disabled = false;
    $('draw-toolbar').style.opacity = '1';

    redrawPadCanvas();
    $('draw-modal').hidden = false;
  }

  function isDrawingReadyToPlay() {
    if (mode === 'local') return !!(localDrawings.w && localDrawings.b);
    return !!(myDrawing && peerDrawing);
  }

  function defaultAutoPDrawing() {
    return {
      strokes: [
        { c: '#111111', w: 7, e: 0, pts: [34, 80, 34, 22, 58, 22, 68, 28, 68, 42, 58, 49, 34, 49] }
      ]
    };
  }

  $('draw-confirm').addEventListener('click', () => {
    if (drawLockedWaiting) return;
    const hasInk = padStrokes.some(st => !st.e && st.pts && st.pts.length >= 2);
    if (!hasInk) {
      $('draw-wait-msg').textContent = 'Bitte zeichne zuerst dein P auf das Feld!';
      $('draw-wait-msg').hidden = false;
      return;
    }

    const saved = { strokes: JSON.parse(JSON.stringify(padStrokes)) };

    if (mode === 'local') {
      localDrawings[drawStageSide] = saved;
      if (drawStageSide === WHITE && !localDrawings.b) {
        openDrawModalForSide(BLACK);
      } else {
        $('draw-modal').hidden = true;
        render();
      }
      return;
    }

    // Online-Modus
    myDrawing = saved;
    send({ type: 'p-draw', drawing: myDrawing });

    if (peerDrawing) {
      $('draw-modal').hidden = true;
      render();
    } else {
      drawLockedWaiting = true;
      $('draw-confirm').disabled = true;
      $('draw-toolbar').style.opacity = '0.45';
      $('draw-wait-msg').textContent = 'Gespeichert! Warte, bis dein Mitspieler sein P fertig gezeichnet hat…';
      $('draw-wait-msg').hidden = false;
      render();
    }
  });

  /* ---------- Navigation & Verbindung ---------- */
  function show(name) {
    screens.forEach(s => $('screen-' + s).classList.toggle('active', s === name));
    window.scrollTo(0, 0);
  }

  function cleanup(notifyLeave) {
    if (notifyLeave && room && connected && peerId) {
      room.send({ type: 'leave', to: peerId, sessionId }, null, true);
    }
    if (window.GTMenu && GTMenu.clearRoomAnnouncement) {
      GTMenu.clearRoomAnnouncement();
    }
    endDrag();
    stopFlightAnimation();
    pendingPromo = null;
    $('promo-modal').hidden = true;
    $('token-modal').hidden = true;
    $('draw-modal').hidden = true;
    $('end-modal').hidden = true;
    connected = false;
    reconnecting = false;
    opponentLeft = false;
    endModalDismissed = false;
    try { if (room) room.close(); } catch (e) {}
    room = null;
    peerId = null;
    sessionId = null;
    state = null;
    selected = null;
    hoverLaunchDir = null;
    mySide = WHITE;
    lastGuestSide = null;
    roundSeq = 0;
    moveSeq = 0;
    moveHistory = [];
    myDrawing = null;
    peerDrawing = null;
    localDrawings = { w: null, b: null };
  }

  function randomCode(len) {
    let c = '';
    for (let i = 0; i < (len || 5); i++) c += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return c;
  }

  function send(msg) {
    if (mode === 'online' && room && connected && peerId) {
      room.send(Object.assign({ to: peerId, sessionId }, msg));
    }
  }

  function startLocalGame() {
    cleanup(false);
    mode = 'local';
    mySide = WHITE;
    flipped = false;
    roundSeq = 1;
    moveSeq = 0;
    moveHistory = [];
    state = E.newGame();
    show('game');
    render();
    openDrawModalForSide(WHITE);
  }

  function startHosting() {
    cleanup(false);
    mode = 'online';
    if (!Net) {
      show('wait');
      $('host-code').textContent = '–';
      $('wait-status').textContent = 'Das Netzwerkmodul konnte nicht geladen werden. Bitte Seite neu laden.';
      return;
    }
    isHost = true;
    code = randomCode(5);
    sessionId = randomCode(8);
    $('host-code').textContent = code;
    $('wait-status').textContent = 'Verbinde mit Spielserver…';
    show('wait');

    if (window.GTMenu && GTMenu.announceRoom) {
      GTMenu.announceRoom(code, 'SacraficialChess');
    }

    room = Net.createRoomClient({
      code,
      isHost: true,
      onReady() {
        if (!connected) $('wait-status').textContent = 'Warte auf deinen Freund…';
      },
      onMessage(msg, relayId) {
        if (msg.type === 'hello') {
          if (!peerId) {
            peerId = msg.from;
            connected = true;
            reconnecting = false;
            opponentLeft = false;
            room.lockRelay(relayId);
            beginOnlineRound();
          } else if (peerId === msg.from && lastGuestSide) {
            send({ type: 'start', roundSeq, side: lastGuestSide });
            if (myDrawing) send({ type: 'p-draw', drawing: myDrawing });
          }
          return;
        }
        handleGameMessage(msg);
      },
      onStatus: handleConnStatus,
      onError(_errType, message) {
        if (!connected) $('wait-status').textContent = message;
      }
    });
    room.start();
  }

  function startJoining(inputCode) {
    cleanup(false);
    mode = 'online';
    const c = inputCode.trim().toUpperCase();
    const errEl = $('join-error');
    errEl.textContent = '';
    if (c.length !== 5) { errEl.textContent = 'Der Code hat 5 Zeichen.'; return; }
    if (!Net) { errEl.textContent = 'Das Netzwerkmodul konnte nicht geladen werden. Bitte Seite neu laden.'; return; }
    isHost = false;
    code = c;
    $('join-go').disabled = true;
    errEl.textContent = 'Verbinde…';

    room = Net.createRoomClient({
      code: c,
      isHost: false,
      onMessage(msg, relayId) {
        if (msg.type === 'start' && (!sessionId || msg.sessionId === sessionId)) {
          if (!connected) {
            connected = true;
            reconnecting = false;
            opponentLeft = false;
            peerId = msg.from;
            sessionId = msg.sessionId;
            room.lockRelay(relayId);
            $('join-go').disabled = false;
            errEl.textContent = '';
          }
          if (typeof msg.roundSeq === 'number' && msg.roundSeq > roundSeq) {
            roundSeq = msg.roundSeq;
            startRoundWithSide(msg.side);
          }
          return;
        }
        handleGameMessage(msg);
      },
      onStatus: handleConnStatus,
      onError(_errType, message) {
        if (!connected) {
          $('join-go').disabled = false;
          errEl.textContent = message;
        }
      }
    });
    room.start();
  }

  function beginOnlineRound() {
    let hostSide;
    if (roundSeq > 0 && mySide) {
      // Bei Rematches wechseln die Farben automatisch (beide behalten ihr gezeichnetes P!)
      hostSide = E.otherSide(mySide);
    } else if (roleChoice === 'host-w') {
      hostSide = WHITE;
    } else if (roleChoice === 'guest-w') {
      hostSide = BLACK;
    } else {
      hostSide = Math.random() < 0.5 ? WHITE : BLACK;
    }
    const guestSide = E.otherSide(hostSide);
    lastGuestSide = guestSide;
    roundSeq += 1;
    send({ type: 'start', roundSeq, side: guestSide });
    startRoundWithSide(hostSide);
  }

  function startRoundWithSide(side) {
    endDrag();
    stopFlightAnimation();
    pendingPromo = null;
    $('promo-modal').hidden = true;
    $('token-modal').hidden = true;
    $('end-modal').hidden = true;
    endModalDismissed = false;
    mySide = side;
    flipped = (side === BLACK);
    state = E.newGame();
    selected = null;
    hoverLaunchDir = null;
    moveSeq = 0;
    moveHistory = [];
    show('game');

    // Im Party-Modus (?party=1) optional Standard-P falls gewünscht? Nein – Spieler zeichnen selbst!
    // Beim 1. Spiel zeichnen beide ihr P; bei allen Rematches bleibt myDrawing/peerDrawing erhalten!
    if (!myDrawing) {
      if (new URLSearchParams(location.search).get('party') === '1') {
        // Auch im Party-Modus öffnet sich das Zeichenfeld sofort spielbereit
      }
      openDrawModalForSide(mySide);
    } else {
      $('draw-modal').hidden = true;
      send({ type: 'p-draw', drawing: myDrawing });
    }
    render();
  }

  function startLocalRematch() {
    endDrag();
    stopFlightAnimation();
    pendingPromo = null;
    $('promo-modal').hidden = true;
    $('token-modal').hidden = true;
    $('end-modal').hidden = true;
    endModalDismissed = false;
    roundSeq += 1;
    moveSeq = 0;
    moveHistory = [];
    selected = null;
    hoverLaunchDir = null;
    state = E.newGame();
    render();
  }

  function handleConnStatus(status) {
    if (mode !== 'online' || !connected || opponentLeft) return;
    if (status === 'reconnecting') {
      reconnecting = true;
      render();
    } else if (status === 'connected') {
      const wasReconnecting = reconnecting;
      reconnecting = false;
      render();
      if (wasReconnecting && state) {
        send({ type: 'sync-req', roundSeq });
      }
    }
  }

  function handleGameMessage(msg) {
    if (!msg || msg.sessionId !== sessionId || msg.from !== peerId) return;

    if (msg.type === 'leave') {
      opponentLeft = true;
      connected = false;
      reconnecting = false;
      $('draw-modal').hidden = true;
      render();
      return;
    }

    if (msg.type === 'p-draw' && msg.drawing && Array.isArray(msg.drawing.strokes)) {
      peerDrawing = msg.drawing;
      if (myDrawing) {
        $('draw-modal').hidden = true;
      }
      render();
      return;
    }

    if (msg.type === 'rematch-req' && isHost && state && state.winner) {
      beginOnlineRound();
      return;
    }

    if (msg.type === 'action') {
      if (!state || state.winner || msg.roundSeq !== roundSeq) return;
      if (typeof msg.seq !== 'number' || msg.seq <= moveSeq) return;
      if (msg.seq === moveSeq + 1 && state.turn !== mySide) {
        const next = E.applyMove(state, msg.action);
        if (next) {
          state = next;
          moveSeq = msg.seq;
          moveHistory.push(msg.action);
          afterActionApplied(next);
          return;
        }
      }
      send({ type: 'sync-req', roundSeq });
      return;
    }

    if (msg.type === 'sync-req') {
      if (msg.roundSeq === roundSeq) {
        send({ type: 'sync', roundSeq, moves: moveHistory, drawing: myDrawing });
      }
      return;
    }

    if (msg.type === 'sync') {
      if (msg.drawing && Array.isArray(msg.drawing.strokes)) {
        peerDrawing = msg.drawing;
        if (myDrawing) $('draw-modal').hidden = true;
      }
      if (msg.roundSeq !== roundSeq || !Array.isArray(msg.moves)) return;
      if (msg.moves.length <= moveSeq) {
        render();
        return;
      }
      let rebuilt = E.newGame();
      for (let i = 0; i < msg.moves.length; i++) {
        rebuilt = E.applyMove(rebuilt, msg.moves[i]);
        if (!rebuilt) return;
      }
      state = rebuilt;
      moveHistory = msg.moves.slice();
      moveSeq = moveHistory.length;
      afterActionApplied(state);
    }
  }

  /* ---------- Pillar-Flugbahn Vorschau & Animation ---------- */
  function stopFlightAnimation() {
    if (activeFlightAnim) {
      cancelAnimationFrame(activeFlightAnim);
      activeFlightAnim = null;
    }
    $('flight-overlay').innerHTML = '';
  }

  function cellCenterSvg(r, c) {
    const vr = flipped ? 7 - r : r;
    const vc = flipped ? 8 - c : c;
    return [vc * 100 + 50, vr * 100 + 50];
  }

  function renderFlightPreview(flight) {
    if (activeFlightAnim) return;
    const svg = $('flight-overlay');
    if (!flight || !flight.path || flight.path.length < 2) {
      svg.innerHTML = '';
      return;
    }
    const pts = flight.path.map(step => cellCenterSvg(step.r, step.c).join(',')).join(' ');
    const markers = flight.path
      .filter(s => s.type === 'bounce' || s.type === 'dissolve' || s.type === 'capture')
      .map(s => {
        const [cx, cy] = cellCenterSvg(s.r, s.c);
        const col = s.type === 'capture' ? '#ef4444' : (s.type === 'dissolve' ? '#a855f7' : '#facc15');
        const rad = s.type === 'dissolve' ? 18 : 13;
        return `<circle cx="${cx}" cy="${cy}" r="${rad}" fill="none" stroke="${col}" stroke-width="5"/>`;
      }).join('');

    svg.innerHTML = `
      <polyline points="${pts}" fill="none" stroke="rgba(250,204,21,0.85)" stroke-width="7" stroke-dasharray="14 10" stroke-linecap="round" stroke-linejoin="round"/>
      ${markers}
    `;
  }

  function animatePillarFlight(flight, side) {
    stopFlightAnimation();
    if (!flight || !flight.path || flight.path.length < 2) return;
    const svg = $('flight-overlay');
    const coords = flight.path.map(s => ({
      pt: cellCenterSvg(s.r, s.c),
      type: s.type
    }));

    // Segmente mit Längen berechnen
    const segs = [];
    let totalLen = 0;
    for (let i = 0; i < coords.length - 1; i++) {
      const [x1, y1] = coords[i].pt;
      const [x2, y2] = coords[i + 1].pt;
      const len = Math.max(18, Math.hypot(x2 - x1, y2 - y1));
      segs.push({ x1, y1, x2, y2, len, start: totalLen, endType: coords[i + 1].type });
      totalLen += len;
    }

    const duration = Math.min(1150, Math.max(420, totalLen * 0.42));
    const t0 = performance.now();
    const orbFill = side === WHITE ? '#fef08a' : '#38bdf8';

    function frame(now) {
      const p = Math.min(1, (now - t0) / duration);
      const dist = p * totalLen;
      let curX = segs[0].x1, curY = segs[0].y1;
      const trailPts = [`${segs[0].x1},${segs[0].y1}`];
      let bursts = '';

      for (const sg of segs) {
        if (dist >= sg.start + sg.len) {
          trailPts.push(`${sg.x2},${sg.y2}`);
          curX = sg.x2;
          curY = sg.y2;
          if (sg.endType === 'bounce' || sg.endType === 'capture' || sg.endType === 'dissolve') {
            const col = sg.endType === 'capture' ? '#ef4444' : (sg.endType === 'dissolve' ? '#e879f9' : '#fde047');
            bursts += `<circle cx="${sg.x2}" cy="${sg.y2}" r="${sg.endType === 'dissolve' ? 24 : 15}" fill="none" stroke="${col}" stroke-width="5" opacity="0.85"/>`;
          }
        } else if (dist > sg.start) {
          const f = (dist - sg.start) / sg.len;
          curX = sg.x1 + (sg.x2 - sg.x1) * f;
          curY = sg.y1 + (sg.y2 - sg.y1) * f;
          trailPts.push(`${curX.toFixed(1)},${curY.toFixed(1)}`);
          break;
        } else {
          break;
        }
      }

      const fade = p < 0.9 ? 1 : Math.max(0, (1 - p) * 10);
      svg.innerHTML = `
        <g opacity="${fade.toFixed(2)}">
          <polyline points="${trailPts.join(' ')}" fill="none" stroke="${orbFill}" stroke-width="8" stroke-linecap="round" stroke-linejoin="round" opacity="0.72"/>
          ${bursts}
          <circle cx="${curX.toFixed(1)}" cy="${curY.toFixed(1)}" r="20" fill="${orbFill}" stroke="#0f172a" stroke-width="4"/>
        </g>
      `;

      if (p < 1) {
        activeFlightAnim = requestAnimationFrame(frame);
      } else {
        activeFlightAnim = null;
        setTimeout(() => { if (!activeFlightAnim) svg.innerHTML = ''; }, 160);
      }
    }

    activeFlightAnim = requestAnimationFrame(frame);
  }

  /* ---------- Züge ausführen ---------- */
  function canInteractNow() {
    if (!state || state.winner) return false;
    if (!isDrawingReadyToPlay()) return false;
    if (mode === 'local') return true;
    if (opponentLeft || !connected) return false;
    return state.turn === mySide;
  }

  function commitAction(action) {
    if (!canInteractNow()) return false;
    const next = E.applyMove(state, action);
    if (!next) return false;

    state = next;
    moveSeq += 1;
    moveHistory.push(action);
    if (mode === 'online') {
      send({ type: 'action', roundSeq, seq: moveSeq, action });
    }
    afterActionApplied(next);
    return true;
  }

  function afterActionApplied(appliedState) {
    selected = null;
    hoverLaunchDir = null;
    render();
    if (appliedState.lastMove && appliedState.lastMove.kind === 'launch' && appliedState.lastMove.flight) {
      animatePillarFlight(appliedState.lastMove.flight, appliedState.lastMove.side);
    } else {
      stopFlightAnimation();
    }
  }

  function attemptBoardMove(from, to) {
    if (!canInteractNow()) return false;
    const candidates = E.movesForSquare(state, from[0], from[1]).filter(
      m => m.to[0] === to[0] && m.to[1] === to[1]
    );
    if (!candidates.length) return false;

    if (candidates[0].kind === 'launch') {
      return commitAction({ kind: 'launch', from, dir: candidates[0].dir });
    }

    if (candidates.length > 1 && candidates[0].promo) {
      pendingPromo = { from, to };
      $('promo-modal').hidden = false;
      render();
      return true;
    }

    return commitAction({ kind: 'move', from, to, promo: candidates[0].promo || null });
  }

  /* ---------- Brett & HUD Rendern ---------- */
  function renderAxes() {
    const ranksEl = $('ranks-axis');
    const filesEl = $('files-axis');
    ranksEl.innerHTML = '';
    filesEl.innerHTML = '';

    for (let vr = 0; vr < 8; vr++) {
      const r = flipped ? 7 - vr : vr;
      const sp = document.createElement('span');
      sp.textContent = String(8 - r);
      ranksEl.appendChild(sp);
    }

    const labels = ['a', 'b', 'c', 'd', 'P', 'e', 'f', 'g', 'h'];
    for (let vc = 0; vc < 9; vc++) {
      const c = flipped ? 8 - vc : vc;
      const sp = document.createElement('span');
      sp.textContent = labels[c];
      if (c === E.MID_COL) sp.className = 'mid-label';
      filesEl.appendChild(sp);
    }
  }

  function squareColorClass(r, c) {
    if (c === E.MID_COL) {
      // r=0 (M8) Grün, r=1 (M7) Rot, ..., r=6 (M2) Grün, r=7 (M1) Rot
      return r % 2 === 0 ? 'mid-green' : 'mid-red';
    }
    // Links (0..3): a8 (0,0) hell, a1 (7,0) dunkelblau -> (r + c) % 2 === 1 ist dunkelblau
    // Rechts (5..8): e8 (0,5) hell, e1 (7,5) dunkelblau -> (r + c - 1) % 2 === 1 ist dunkelblau
    const adjC = c > E.MID_COL ? c - 1 : c;
    return (r + adjC) % 2 === 1 ? 'dark' : 'light';
  }

  function buildEventNotice() {
    if (!state) return '';
    if (mode === 'online' && opponentLeft) return 'Dein Mitspieler hat das Spiel verlassen.';
    if (mode === 'online' && reconnecting) return 'Verbindung kurz unterbrochen – verbinde neu…';
    if (!isDrawingReadyToPlay()) return 'Beide Spieler zeichnen zuerst ihre P-Figur.';

    const msgs = [];
    for (const ev of state.events || []) {
      if (ev.type === 'all-sacrificed-win') {
        msgs.push((ev.side === WHITE ? 'Weiß' : 'Schwarz') + ' hat alle 16 eigenen Figuren geopfert und gewinnt automatisch!');
      } else if (ev.type === 'king-sacrifice') {
        const turns = ev.ownTurnsLeft || 5;
        msgs.push((ev.side === WHITE ? 'Weiß' : 'Schwarz') + ' hat seinen König geopfert – Temporärer König (' + turns + ' eigene Züge) erwacht!');
      } else if (ev.type === 'p-capture') {
        msgs.push('P-Figur verschlingt Figur → +1 Token für ' + (ev.pOwner === WHITE ? 'Weiß' : 'Schwarz') + '!');
      } else if (ev.type === 'pillar-auto-capture') {
        msgs.push('Ein Pillar ist vorgerückt und hat auf ' + E.coordName(ev.to[0], ev.to[1]) + ' zugeschlagen!');
      } else if (ev.type === 'pillar-blocked-destroy') {
        msgs.push('Ein blockierter Pillar auf ' + E.coordName(ev.from[0], ev.from[1]) + ' ist zerfallen.');
      } else if (ev.type === 'tq-expired') {
        msgs.push('Eine Temporäre Dame ist nach 4 Bewegungen erloschen.');
      }
    }

    if (selected) {
      const sp = state.board[selected[0]][selected[1]];
      if (sp && sp.type === 'pil') {
        return 'Pillar ausgewählt: Klicke eines der 6 gelben Richtungsfelder zum Losschicken (3× Abprallen)!';
      }
    }

    return msgs.join(' · ');
  }

  function renderBuffs() {
    const strip = $('buff-strip');
    if (!strip || !state || !state.sacrifices) return;

    const sides = [WHITE, BLACK];
    strip.innerHTML = sides.map(s => {
      const sac = state.sacrifices[s] || {};
      const label = s === WHITE ? 'Weiß' : 'Schwarz';
      const total = sac.total || 0;
      const tkLifetime = E.tempKingTotalLifetime ? E.tempKingTotalLifetime(state, s) : (5 + (sac.nonKing || 0));
      const qsImmune = E.hasQueenSideSacrifice && E.hasQueenSideSacrifice(state, s);
      const allNonPawn = E.hasAllNonPawnsSacrificed && E.hasAllNonPawnsSacrificed(state, s);

      const chips = [
        `<span class="buff-chip count" title="Ins eigene P geopferte eigene Figuren (16 inkl. König = Auto-Sieg)">Opfer ${total}/16</span>`,
        `<span class="buff-chip tk active" title="Lebenszeit des Temporären Königs: Basis 5 + 1 pro geopferter eigener Nicht-Königs-Figur">K* ${tkLifetime} Züge</span>`
      ];

      if (sac.queen) chips.push(`<span class="buff-chip active" title="Geopferte Dame: Bauern ziehen bis zu 3 Felder weit wie eine Dame auf freie Felder (inkl. M-Spiegelung)">♟ Dame</span>`);
      if (sac.rook) chips.push(`<span class="buff-chip active" title="Geopferter Turm: Bauern schlagen auch das Feld direkt vor &amp; hinter sich">♟ Turm</span>`);
      if (sac.bishopLight) chips.push(`<span class="buff-chip active" title="Geopferter Läufer (Hell): Bauern schlagen auch 1 Feld schräg rückwärts auf hellen Feldern">♟ Läufer (Hell)</span>`);
      if (sac.bishopDark) chips.push(`<span class="buff-chip active" title="Geopferter Läufer (Dunkel): Bauern schlagen auch 1 Feld schräg rückwärts auf dunklen Feldern">♟ Läufer (Dunkel)</span>`);
      if (sac.knight) chips.push(`<span class="buff-chip active" title="Geopferter Ritter: Bauern dürfen beim Ziehen über Figuren (außer P) springen">♟ Ritter</span>`);
      if (qsImmune) chips.push(`<span class="buff-chip tk active" title="Alle 4 Queen-Side-Figuren geopfert: Temporärer König ist immun gegen gegnerischen König &amp; Temp-König">K* Immun</span>`);
      if (allNonPawn) chips.push(`<span class="buff-chip tk active" title="Alle 7 Nicht-Bauern geopfert: Temporärer König kann auf jedes freie Feld teleportieren (Schlagen nur im normalen Muster)">K* Teleport</span>`);

      return `<div class="buff-side"><span class="buff-side-label">${label}:</span>${chips.join('')}</div>`;
    }).join('');
  }

  function render() {
    if (!state) return;
    renderAxes();

    const boardEl = $('board');
    boardEl.innerHTML = '';

    const interactive = canInteractNow();
    const sideName = s => (s === WHITE ? 'Weiß' : 'Schwarz');

    $('role-text').textContent = mode === 'local'
      ? 'Modus: Lokal (2 Spieler)'
      : 'Du spielst: ' + sideName(mySide) + (code ? ' · Code ' + code : '');
    $('mode-badge').textContent = mode === 'local' ? 'Lokal' : 'Online';

    $('tokens-w').innerHTML = '&#9679; Weiß: <b>' + state.tokens.w + '</b> ' + (state.tokens.w === 1 ? 'Token' : 'Tokens');
    $('tokens-b').innerHTML = '&#9679; Schwarz: <b>' + state.tokens.b + '</b> ' + (state.tokens.b === 1 ? 'Token' : 'Tokens');

    const activeTokens = state.tokens[state.turn] || 0;
    const canToken = interactive && E.canRedeemToken(state, state.turn);
    const tokenBtn = $('btn-use-token');
    tokenBtn.disabled = !canToken;

    const sr = E.spawnRowFor(state.turn);
    const spawnOcc = state.board[sr][E.MID_COL];
    const kingBlockingToken = interactive && activeTokens > 0 && spawnOcc && spawnOcc.side === state.turn && E.isKingType(spawnOcc.type);

    $('btn-use-token-label').textContent = kingBlockingToken
      ? 'Token blockiert (König auf ' + E.coordName(sr, E.MID_COL) + ')'
      : 'Token einlösen (' + activeTokens + ')';

    const turnEl = $('turn-text');
    turnEl.className = 'turn';
    if (state.winner) {
      turnEl.classList.add('over');
      if (state.winner === 'draw') {
        turnEl.textContent = 'Unentschieden';
      } else if (mode === 'local') {
        turnEl.textContent = sideName(state.winner) + ' hat gewonnen!';
      } else {
        turnEl.textContent = state.winner === mySide ? 'Du hast gewonnen!' : 'Du hast verloren.';
      }
      const canRematch = mode === 'local' || !opponentLeft;
      $('btn-rematch').hidden = !canRematch;
      $('end-rematch').hidden = !canRematch;

      if (!endModalDismissed) {
        $('end-badge').textContent = state.winner === 'draw'
          ? 'Unentschieden'
          : (mode === 'local' ? 'Partie entschieden' : (state.winner === mySide ? 'Sieg' : 'Niederlage'));
        $('end-title').textContent = turnEl.textContent;
        $('end-reason').textContent = state.reason || '';
        $('end-modal').hidden = false;
      }
    } else {
      $('btn-rematch').hidden = true;
      $('end-modal').hidden = true;
      if (mode === 'local') {
        turnEl.textContent = sideName(state.turn) + ' ist am Zug';
        turnEl.classList.add('mine');
      } else if (state.turn === mySide) {
        turnEl.textContent = 'Du bist am Zug (' + sideName(mySide) + ')';
        turnEl.classList.add('mine');
      } else {
        turnEl.textContent = 'Gegner ist am Zug (' + sideName(state.turn) + ')';
      }
    }

    $('notice').textContent = buildEventNotice();
    renderBuffs();

    const selMoves = (selected && interactive)
      ? E.movesForSquare(state, selected[0], selected[1])
      : [];
    const targetMap = new Map();
    for (const m of selMoves) {
      const key = m.to[0] + ',' + m.to[1];
      if (!targetMap.has(key)) targetMap.set(key, m);
    }

    for (let vr = 0; vr < 8; vr++) {
      for (let vc = 0; vc < 9; vc++) {
        const r = flipped ? 7 - vr : vr;
        const c = flipped ? 8 - vc : vc;

        const cell = document.createElement('button');
        cell.type = 'button';
        cell.dataset.r = String(r);
        cell.dataset.c = String(c);
        cell.className = 'cell ' + squareColorClass(r, c);
        cell.setAttribute('aria-label', E.coordName(r, c));

        if (state.lastMove) {
          const lm = state.lastMove;
          if ((lm.from && lm.from[0] === r && lm.from[1] === c) ||
              (lm.to && lm.to[0] === r && lm.to[1] === c)) {
            cell.classList.add('last');
          }
        }

        if (selected && selected[0] === r && selected[1] === c) {
          cell.classList.add('selected');
        }

        const tMove = targetMap.get(r + ',' + c);
        if (tMove) {
          cell.classList.add('target');
          if (tMove.kind === 'launch') {
            cell.classList.add('launch');
            cell.addEventListener('pointerenter', () => {
              hoverLaunchDir = tMove.dir;
              const prev = E.previewPillarFlight(state, selected[0], selected[1], tMove.dir[0], tMove.dir[1]);
              renderFlightPreview(prev);
            });
            cell.addEventListener('pointerleave', () => {
              hoverLaunchDir = null;
              if (!activeFlightAnim) $('flight-overlay').innerHTML = '';
            });
          } else {
            if (tMove.mirrored) cell.classList.add('mirrored');
            if (tMove.teleport) cell.classList.add('teleport');
            if (state.board[r][c] || tMove.ep) cell.classList.add('capture');
          }
        }

        const p = state.board[r][c];
        if (p) {
          const wrap = document.createElement('div');
          wrap.className = 'piece-wrap';
          wrap.innerHTML = pieceSvg(p);

          if (p.type === 'tq' && typeof p.movesLeft === 'number') {
            const badge = document.createElement('span');
            badge.className = 'timer-badge tq';
            badge.textContent = String(p.movesLeft);
            badge.title = 'Temporäre Dame: noch ' + p.movesLeft + ' Bewegungen';
            wrap.appendChild(badge);
          } else if (p.type === 'tk' && typeof p.ownTurnsLeft === 'number') {
            const badge = document.createElement('span');
            badge.className = 'timer-badge tk';
            badge.textContent = String(p.ownTurnsLeft);
            badge.title = 'Temporärer König: noch ' + p.ownTurnsLeft + ' eigene Züge';
            wrap.appendChild(badge);
          }

          cell.appendChild(wrap);
        }

        cell.addEventListener('click', () => {
          if (suppressClick) { suppressClick = false; return; }
          onCellClick(r, c);
        });
        cell.addEventListener('pointerdown', ev => onPointerDown(ev, r, c, cell));
        boardEl.appendChild(cell);
      }
    }

    if (!hoverLaunchDir && !activeFlightAnim) {
      $('flight-overlay').innerHTML = '';
    }

    renderHistory();
  }

  function renderHistory() {
    const listEl = $('history-list');
    const emptyEl = $('history-empty');
    if (!listEl || !emptyEl) return;

    // Rekonstruiere lesbare Zugliste deterministisch
    listEl.innerHTML = '';
    if (!moveHistory.length) {
      emptyEl.hidden = false;
      return;
    }
    emptyEl.hidden = true;

    let sim = E.newGame();
    for (let i = 0; i < moveHistory.length; i++) {
      const side = sim.turn;
      const next = E.applyMove(sim, moveHistory[i]);
      if (!next) break;
      const li = document.createElement('li');
      li.className = 'history-item';

      const num = document.createElement('span');
      num.className = 'history-num';
      num.textContent = (i + 1) + '.';

      const badge = document.createElement('span');
      badge.className = 'history-side ' + side;
      badge.textContent = side === WHITE ? 'Weiß' : 'Schwarz';

      const mv = document.createElement('span');
      mv.className = 'history-move';
      mv.textContent = (next.lastMove && next.lastMove.notation) ? next.lastMove.notation : '';

      li.appendChild(num);
      li.appendChild(badge);
      li.appendChild(mv);
      listEl.appendChild(li);
      sim = next;
    }
    listEl.scrollTop = listEl.scrollHeight;
  }

  function onCellClick(r, c) {
    if (!canInteractNow() || pendingPromo) return;
    const p = state.board[r][c];

    if (selected) {
      if (selected[0] === r && selected[1] === c) {
        selected = null;
        render();
        return;
      }
      if (attemptBoardMove(selected, [r, c])) return;
    }

    if (p && p.side === state.turn && p.type !== 'P') {
      selected = [r, c];
      render();
    } else if (selected) {
      selected = null;
      render();
    }
  }

  /* ---------- Drag & Drop ---------- */
  function onPointerDown(ev, r, c, cellEl) {
    if (ev.button !== undefined && ev.button !== 0) return;
    if (!canInteractNow() || pendingPromo) return;
    const p = state.board[r][c];
    if (!p || p.side !== state.turn || p.type === 'P' || p.type === 'pil') return;
    if (!E.movesForSquare(state, r, c).length) return;

    endDrag();
    drag = {
      pointerId: ev.pointerId,
      from: [r, c],
      startX: ev.clientX,
      startY: ev.clientY,
      active: false,
      originEl: cellEl,
      piece: p,
      ghostEl: null,
      hoverEl: null
    };
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', endDrag);
  }

  function onPointerMove(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    const dx = ev.clientX - drag.startX;
    const dy = ev.clientY - drag.startY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) < 7) return;
      drag.active = true;
      selected = drag.from.slice();
      render();

      const newOrigin = document.querySelector(`.cell[data-r="${drag.from[0]}"][data-c="${drag.from[1]}"]`);
      if (newOrigin) {
        drag.originEl = newOrigin;
        newOrigin.classList.add('dragging');
      }

      const ghost = document.createElement('div');
      ghost.className = 'drag-ghost';
      ghost.innerHTML = pieceSvg(drag.piece);
      document.body.appendChild(ghost);
      drag.ghostEl = ghost;
    }

    ev.preventDefault();
    drag.ghostEl.style.left = ev.clientX + 'px';
    drag.ghostEl.style.top = ev.clientY + 'px';

    const hit = document.elementFromPoint(ev.clientX, ev.clientY);
    const cell = hit && hit.closest ? hit.closest('.cell') : null;
    if (drag.hoverEl !== cell) {
      if (drag.hoverEl) drag.hoverEl.classList.remove('drop-hover');
      drag.hoverEl = (cell && cell.classList.contains('target')) ? cell : null;
      if (drag.hoverEl) drag.hoverEl.classList.add('drop-hover');
    }
  }

  function onPointerUp(ev) {
    if (!drag || ev.pointerId !== drag.pointerId) return;
    if (!drag.active) { endDrag(); return; }

    const from = drag.from.slice();
    const hit = document.elementFromPoint(ev.clientX, ev.clientY);
    const cell = hit && hit.closest ? hit.closest('.cell') : null;
    endDrag();
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);

    if (cell && cell.dataset.r !== undefined) {
      const tr = Number(cell.dataset.r);
      const tc = Number(cell.dataset.c);
      if (!(tr === from[0] && tc === from[1])) {
        attemptBoardMove(from, [tr, tc]);
      }
    }
  }

  function endDrag() {
    if (!drag) return;
    if (drag.ghostEl && drag.ghostEl.parentNode) drag.ghostEl.parentNode.removeChild(drag.ghostEl);
    if (drag.originEl) drag.originEl.classList.remove('dragging');
    if (drag.hoverEl) drag.hoverEl.classList.remove('drop-hover');
    drag = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', endDrag);
  }

  /* ---------- Token-Menü & Umwandlungs-Modal ---------- */
  $('btn-use-token').addEventListener('click', () => {
    if (!canInteractNow() || !E.canRedeemToken(state, state.turn)) return;
    const s = state.turn;
    const sr = E.spawnRowFor(s);
    $('token-sub').textContent = 'Erscheint auf Feld ' + E.coordName(sr, E.MID_COL) + ' (direkt vor deiner P-Figur) und schlägt jede dort stehende Figur.';
    $('token-icon-tq').innerHTML = pieceSvg({ side: s, type: 'tq' });
    $('token-icon-pil').innerHTML = pieceSvg({ side: s, type: 'pil' });
    $('token-modal').hidden = false;
  });

  $('token-cancel').addEventListener('click', () => {
    $('token-modal').hidden = true;
  });

  $('token-opt-tq').addEventListener('click', () => {
    $('token-modal').hidden = true;
    commitAction({ kind: 'token', choice: 'tq' });
  });

  $('token-opt-pil').addEventListener('click', () => {
    $('token-modal').hidden = true;
    commitAction({ kind: 'token', choice: 'pil' });
  });

  document.querySelectorAll('[data-promo]').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!pendingPromo || !state) return;
      const { from, to } = pendingPromo;
      const promo = btn.dataset.promo;
      pendingPromo = null;
      $('promo-modal').hidden = true;
      commitAction({ kind: 'move', from, to, promo });
    });
  });

  /* ---------- Menü-Buttons & Event-Wiring ---------- */
  $('btn-host').addEventListener('click', () => show('host'));
  $('btn-join').addEventListener('click', () => {
    $('join-error').textContent = '';
    $('join-go').disabled = false;
    show('join');
    setTimeout(() => $('join-code').focus(), 50);
  });
  $('btn-local').addEventListener('click', startLocalGame);

  document.querySelectorAll('[data-role]').forEach(btn => {
    btn.addEventListener('click', () => {
      roleChoice = btn.dataset.role;
      startHosting();
    });
  });

  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => show('menu')));
  document.querySelectorAll('[data-leave]').forEach(b => b.addEventListener('click', () => {
    cleanup(true);
    show('menu');
  }));

  $('copy-code').addEventListener('click', () => {
    if (window.GTMenu && GTMenu.copyText) {
      GTMenu.copyText(code, $('copy-code'), 'Kopiert!');
    } else if (navigator.clipboard && code) {
      navigator.clipboard.writeText(code);
    }
  });

  if (window.GTMenu && GTMenu.bindCopyLink) {
    GTMenu.bindCopyLink('copy-link', () => code);
  }

  $('join-go').addEventListener('click', () => startJoining($('join-code').value));
  $('join-code').addEventListener('keydown', e => {
    if (e.key === 'Enter') startJoining($('join-code').value);
  });

  $('btn-flip').addEventListener('click', () => {
    flipped = !flipped;
    render();
  });

  function triggerRematch() {
    if (mode === 'local') {
      startLocalRematch();
    } else if (isHost) {
      beginOnlineRound();
    } else {
      send({ type: 'rematch-req', roundSeq });
      $('end-reason').textContent = 'Rematch angefragt – warte auf Host…';
    }
  }

  $('btn-rematch').addEventListener('click', triggerRematch);
  $('end-rematch').addEventListener('click', triggerRematch);
  $('end-inspect').addEventListener('click', () => {
    endModalDismissed = true;
    $('end-modal').hidden = true;
  });

  window.addEventListener('pagehide', () => {
    if (mode === 'online' && room && connected && peerId) {
      room.send({ type: 'leave', to: peerId, sessionId }, null, true);
    }
  });

  if (window.GTMenu && GTMenu.prefillCodeFromUrl) {
    GTMenu.prefillCodeFromUrl('join-code', urlCode => {
      if (new URLSearchParams(location.search).get('party') === '1') return;
      show('join');
      startJoining(urlCode);
    });
  }
})();
