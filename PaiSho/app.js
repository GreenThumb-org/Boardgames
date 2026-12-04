/* Skud Pai Sho – Interactive SVG board, online room sync, local 2P mode, and Custom Tile Studio */
(function () {
  'use strict';

  const E = window.PaiShoEngine;
  const T = window.PaiShoTiles;
  const N = window.PaiShoNet;
  const HOST = E.HOST, GUEST = E.GUEST;
  const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STEP = 50;

  const $ = id => document.getElementById(id);
  const screens = ['menu', 'host', 'wait', 'join', 'game'];

  let net = null;
  let isHost = false, localMode = false, roleChoice = 'random', code = '';
  let mySide = null, guestSide = null, state = null, history = [];
  let sessionId = '', roundSeq = 0;
  let linked = false, peerLeft = false, wasLost = false, lastSyncReq = 0;

  // UI selection state
  let selection = null;
  let draftPick = [];
  let useCustom = T.getUseCustom();
  const brokenRepoImages = new Set();

  const isConnected = () => localMode || (linked && !peerLeft);

  function show(name) {
    screens.forEach(s => $('screen-' + s).classList.toggle('active', s === name));
    window.scrollTo(0, 0);
  }

  function svgEl(tag, attrs, parent) {
    const el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(k => el.setAttribute(k, String(attrs[k])));
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  function getVisualSafe(tileId) {
    const v = T.getTileVisual(tileId, useCustom);
    if (v.source === 'repo' && brokenRepoImages.has(v.src)) {
      return { src: v.fallbackSrc, fallbackSrc: v.fallbackSrc, source: 'default', isCustom: false };
    }
    return v;
  }

  function makeTileImgEl(tileId, altText) {
    const v = getVisualSafe(tileId);
    const img = document.createElement('img');
    img.alt = altText || E.TILE_DEFS[tileId].name;
    img.src = v.src;
    if (v.source === 'repo') {
      img.addEventListener('error', () => {
        brokenRepoImages.add(v.src);
        img.src = v.fallbackSrc;
      }, { once: true });
    }
    return img;
  }

  function badgeClass(def) {
    if (def.color === 'red') return 'badge-red';
    if (def.color === 'white') return 'badge-white';
    if (def.color === 'special') return 'badge-special';
    return 'badge-accent';
  }

  function sideLabel(side) {
    return side === HOST ? 'Host (Gold)' : 'Guest (Teal)';
  }

  /* ---------- Networking & Session Management ---------- */

  function cleanup() {
    if (net) { try { net.close(true); } catch (e) {} }
    net = null; state = null; mySide = null; guestSide = null; history = [];
    sessionId = ''; roundSeq = 0; linked = false; peerLeft = false; wasLost = false;
    localMode = false; selection = null; draftPick = [];
  }

  function randomString(len, chars) {
    let s = '';
    for (let i = 0; i < len; i++) s += chars[Math.floor(Math.random() * chars.length)];
    return s;
  }

  function gsend(msg) {
    if (net && !localMode) net.send(Object.assign({ sessionId, roundSeq }, msg));
  }

  function startLocalMatch() {
    cleanup();
    localMode = true;
    isHost = true;
    state = E.newGame();
    mySide = state.turn;
    show('game');
    renderAll();
  }

  function startHosting() {
    cleanup();
    isHost = true;
    code = randomString(5, CODE_CHARS);
    sessionId = randomString(8, 'abcdefghijklmnopqrstuvwxyz0123456789');
    roundSeq = 0;
    $('host-code').textContent = code;
    $('wait-status').textContent = 'Connecting to relays…';
    show('wait');
    net = N.createRoomClient({ code, isHost: true, onMessage: onNetMessage, onState: onNetState });
  }

  function startJoining(inputCode) {
    cleanup();
    const c = inputCode.trim().toUpperCase();
    const errEl = $('join-error');
    errEl.textContent = '';
    if (c.length !== 5) { errEl.textContent = 'Room codes are 5 characters long.'; return; }
    isHost = false;
    $('join-go').disabled = true;
    errEl.textContent = 'Connecting…';
    net = N.createRoomClient({ code: c, isHost: false, onMessage: onNetMessage, onState: onNetState });
  }

  function onNetState(s) {
    if (s === 'ready') {
      if (!linked) {
        if (isHost) $('wait-status').textContent = 'Waiting for your friend to join…';
        else $('join-error').textContent = 'Searching for host…';
      }
    } else if (s === 'linked') {
      const recovered = wasLost;
      linked = true; wasLost = false;
      if (state) {
        if (recovered) requestSync();
        renderAll();
      }
    } else if (s === 'lost') {
      linked = false; wasLost = true;
      if (state) renderAll();
    } else if (s === 'failed') {
      if (isHost) {
        $('wait-status').textContent = 'Could not reach relays. Check your internet/VPN/firewall and reload.';
      } else {
        net = null;
        $('join-go').disabled = false;
        $('join-error').textContent = 'Could not reach host. Verify the code and make sure your friend stays on the waiting screen.';
      }
    }
  }

  function onNetMessage(msg) {
    switch (msg.type) {
      case 'hello': if (isHost) handleHello(); break;
      case 'start': if (!isHost) handleStart(msg); break;
      case 'move': handleMove(msg); break;
      case 'sync-req': handleSyncReq(msg); break;
      case 'sync': handleSync(msg); break;
      case 'leave': handleLeave(); break;
    }
  }

  const sameRound = msg => !!state && msg.sessionId === sessionId && msg.roundSeq === roundSeq;

  function handleHello() {
    peerLeft = false;
    if (!state) beginRound();
    else sendStart();
  }

  function beginRound() {
    if (localMode) {
      startLocalMatch();
      return;
    }
    let hostRole;
    if (roleChoice === 'host-gold') hostRole = HOST;
    else if (roleChoice === 'guest-gold') hostRole = GUEST;
    else hostRole = Math.random() < 0.5 ? HOST : GUEST;
    guestSide = hostRole === HOST ? GUEST : HOST;
    roundSeq += 1;
    startRound(hostRole);
    sendStart();
  }

  function sendStart() {
    gsend({ type: 'start', side: guestSide, history: history.slice() });
  }

  function handleStart(msg) {
    if (msg.side !== HOST && msg.side !== GUEST) return;
    if (typeof msg.sessionId !== 'string' || !Number.isInteger(msg.roundSeq)) return;
    if (state && msg.sessionId === sessionId && msg.roundSeq === roundSeq) {
      applyHistory(0, msg.history);
      return;
    }
    if (state && msg.sessionId === sessionId && msg.roundSeq < roundSeq) return;
    sessionId = msg.sessionId;
    roundSeq = msg.roundSeq;
    peerLeft = false;
    startRound(msg.side);
    applyHistory(0, msg.history);
  }

  function startRound(side) {
    mySide = side;
    state = E.newGame();
    history = [];
    selection = null;
    draftPick = [];
    show('game');
    renderAll();
  }

  function commitAction(action) {
    if (!state || state.winner || !isConnected()) return;
    const activeSide = localMode ? state.turn : mySide;
    if (state.turn !== activeSide) return;

    const next = E.applyAction(state, action);
    if (!next) return;
    state = next;
    selection = null;
    draftPick = [];
    if (localMode) {
      mySide = state.turn;
    } else {
      history.push(action);
      gsend({ type: 'move', seq: history.length, move: action });
    }
    renderAll();
  }

  function handleMove(msg) {
    if (!sameRound(msg) || state.winner) return;
    if (!Number.isInteger(msg.seq)) return;
    const expected = history.length + 1;
    if (msg.seq < expected) return;
    if (msg.seq > expected) { requestSync(); return; }
    if (state.turn === mySide) return;
    const next = E.applyAction(state, msg.move);
    if (!next) { requestSync(); return; }
    state = next;
    selection = null;
    history.push(msg.move);
    renderAll();
  }

  function requestSync() {
    const now = Date.now();
    if (!net || localMode || !state || now - lastSyncReq < 1000) return;
    lastSyncReq = now;
    gsend({ type: 'sync-req', have: history.length });
  }

  function handleSyncReq(msg) {
    if (!sameRound(msg) || !Number.isInteger(msg.have) || msg.have < 0) return;
    if (msg.have < history.length) gsend({ type: 'sync', start: msg.have, moves: history.slice(msg.have) });
    else if (msg.have > history.length) requestSync();
  }

  function handleSync(msg) {
    if (!sameRound(msg) || !Number.isInteger(msg.start)) return;
    applyHistory(msg.start, msg.moves);
  }

  function applyHistory(start, moves) {
    if (!state || !Array.isArray(moves)) return;
    let changed = false;
    for (let i = 0; i < moves.length; i++) {
      const pos = start + i;
      if (pos < history.length) continue;
      if (pos > history.length) break;
      const next = E.applyAction(state, moves[i]);
      if (!next) break;
      state = next;
      history.push(moves[i]);
      changed = true;
    }
    if (changed) {
      selection = null;
      renderAll();
    }
  }

  function handleLeave() {
    peerLeft = true;
    if (state) renderAll();
  }

  /* ---------- Legal Target Resolution for Selection ---------- */

  function computeTargetMap() {
    const map = new Map(); // key -> { kind, action?, capture?, label? }
    if (!state || state.winner || !isConnected() || state.phase !== 'play') return map;
    const actor = localMode ? state.turn : mySide;
    if (state.turn !== actor || !selection) return map;

    if (selection.mode === 'plant') {
      E.GATES.forEach(g => {
        if (!state.board[g]) {
          map.set(g, { kind: 'move', action: { kind: 'plant', tile: selection.tile, to: g } });
        }
      });
    } else if (selection.mode === 'arrange') {
      const moves = E.getMovesForPoint(state, selection.from);
      moves.forEach(m => {
        map.set(m.to, {
          kind: m.capture ? 'capture' : 'move',
          action: { kind: 'arrange', from: selection.from, to: m.to }
        });
      });
    } else if (selection.mode === 'bonus_flower') {
      E.GATES.forEach(g => {
        if (!state.board[g]) {
          map.set(g, { kind: 'move', action: { kind: 'bonus_flower', tile: selection.tile, to: g } });
        }
      });
    } else if (selection.mode === 'bonus_accent') {
      const bonus = E.getBonusActions(state);
      bonus.forEach(a => {
        if (a.kind === 'bonus_accent' && a.tile === selection.tile) {
          map.set(a.to, { kind: 'move', action: a });
        }
      });
    } else if (selection.mode === 'bonus_boat_pick') {
      const boatOpts = E.getBoatOptions(state, actor);
      boatOpts.moveTargets.forEach(mt => {
        map.set(mt.from, { kind: 'boat-flower', dests: mt.dests });
      });
      boatOpts.clearTargets.forEach(tk => {
        map.set(tk, { kind: 'capture', action: { kind: 'bonus_boat_clear', target: tk } });
      });
    } else if (selection.mode === 'bonus_boat_dest') {
      const boatOpts = E.getBoatOptions(state, actor);
      const found = boatOpts.moveTargets.find(mt => mt.from === selection.from);
      if (found) {
        found.dests.forEach(dk => {
          map.set(dk, { kind: 'move', action: { kind: 'bonus_boat_move', from: selection.from, to: dk } });
        });
      }
    }

    return map;
  }

  /* ---------- Board SVG Rendering ---------- */

  function onPointClick(key, targetMap) {
    if (!state || state.winner || !isConnected() || state.phase !== 'play') return;
    const actor = localMode ? state.turn : mySide;
    if (state.turn !== actor) return;

    const hit = targetMap.get(key);
    if (hit) {
      if (hit.kind === 'boat-flower') {
        selection = { mode: 'bonus_boat_dest', from: key };
        renderAll();
        return;
      }
      if (hit.action) {
        commitAction(hit.action);
        return;
      }
    }

    if (state.subphase === 'turn') {
      const piece = state.board[key];
      if (piece && piece.owner === actor && E.TILE_DEFS[piece.type].category !== 'accent') {
        if (selection && selection.mode === 'arrange' && selection.from === key) {
          selection = null;
        } else {
          selection = { mode: 'arrange', from: key };
        }
        renderAll();
        return;
      }
    }

    if (selection) {
      selection = null;
      renderAll();
    }
  }

  function renderBoard() {
    const svg = $('board-svg');
    svg.innerHTML = '';

    const defs = svgEl('defs', null, svg);

    // Reusable circular clipPath for tile discs (radius 21)
    const clip = svgEl('clipPath', { id: 'tile-clip' }, defs);
    svgEl('circle', { cx: 0, cy: 0, r: 20 }, clip);

    // 1. Wooden rim & Sand surface
    svgEl('circle', { cx: 0, cy: 0, r: 465, fill: '#3f2614', stroke: '#7b5333', 'stroke-width': 6 }, svg);
    svgEl('circle', { cx: 0, cy: 0, r: 446, fill: '#d9c39a', stroke: '#5c3c22', 'stroke-width': 4 }, svg);
    svgEl('circle', { cx: 0, cy: 0, r: 438, fill: 'none', stroke: '#9b7b51', 'stroke-width': 1.5, 'stroke-dasharray': '5 5', opacity: 0.6 }, svg);

    // 2. Central Garden Diamond Quadrants (|x| + |y| <= 7 -> +-350)
    svgEl('polygon', { points: '0,0 0,-350 350,0', fill: '#bd574b', opacity: 0.88 }, svg);    // NE Red
    svgEl('polygon', { points: '0,0 -350,0 0,350', fill: '#bd574b', opacity: 0.88 }, svg);    // SW Red
    svgEl('polygon', { points: '0,0 -350,0 0,-350', fill: '#f3ece0', opacity: 0.92 }, svg);   // NW White
    svgEl('polygon', { points: '0,0 350,0 0,350', fill: '#f3ece0', opacity: 0.92 }, svg);     // SE White

    // 3. 4 Gate Crimson Medallions
    E.GATES.forEach(gk => {
      const pt = E.POINT_INFO[gk];
      svgEl('circle', {
        cx: pt.x * STEP, cy: pt.y * STEP, r: 27,
        fill: '#972c2c', stroke: '#521515', 'stroke-width': 2.5, opacity: 0.9
      }, svg);
    });

    // 4. Stop-line Grid Lines & Diamond Borders
    const gridGroup = svgEl('g', { stroke: '#6c5337', 'stroke-linecap': 'round' }, svg);
    for (let fixed = -8; fixed <= 8; fixed++) {
      const rowPts = E.BOARD_POINTS.filter(p => p.y === fixed);
      const colPts = E.BOARD_POINTS.filter(p => p.x === fixed);
      const isMid = fixed === 0;
      if (rowPts.length >= 2) {
        svgEl('line', {
          x1: rowPts[0].x * STEP, y1: fixed * STEP,
          x2: rowPts[rowPts.length - 1].x * STEP, y2: fixed * STEP,
          'stroke-width': isMid ? 2.6 : 1.3,
          opacity: isMid ? 0.85 : 0.52
        }, gridGroup);
      }
      if (colPts.length >= 2) {
        svgEl('line', {
          x1: fixed * STEP, y1: colPts[0].y * STEP,
          x2: fixed * STEP, y2: colPts[colPts.length - 1].y * STEP,
          'stroke-width': isMid ? 2.6 : 1.3,
          opacity: isMid ? 0.85 : 0.52
        }, gridGroup);
      }
    }
    svgEl('polygon', {
      points: '0,-350 350,0 0,350 -350,0',
      fill: 'none', stroke: '#5b4228', 'stroke-width': 2.2
    }, svg);

    // Subtle Center Point emblem at (0, 0)
    svgEl('circle', { cx: 0, cy: 0, r: 8, fill: '#d9c39a', stroke: '#5b4228', 'stroke-width': 2 }, svg);
    svgEl('circle', { cx: 0, cy: 0, r: 3, fill: '#5b4228' }, svg);

    if (!state) return;

    // 5. Active Harmonies Layer
    const harmonies = E.computeHarmonies(state.board);
    const ringEdges = new Set();
    if (state.winningRing && state.winningRing.length >= 4) {
      for (let i = 0; i < state.winningRing.length; i++) {
        const a = state.winningRing[i];
        const b = state.winningRing[(i + 1) % state.winningRing.length];
        ringEdges.add(a + '|' + b);
        ringEdges.add(b + '|' + a);
      }
    }

    const harmLayer = svgEl('g', null, svg);
    harmonies.forEach(h => {
      const pa = E.POINT_INFO[h.a], pb = E.POINT_INFO[h.b];
      const inRing = ringEdges.has(h.a + '|' + h.b);
      const color = h.owner === HOST ? '#e4b94a' : '#32b8cc';
      svgEl('line', {
        x1: pa.x * STEP, y1: pa.y * STEP,
        x2: pb.x * STEP, y2: pb.y * STEP,
        stroke: color,
        'stroke-width': inRing ? 8 : 4.5,
        'stroke-linecap': 'round',
        opacity: inRing ? 0.95 : 0.62
      }, harmLayer);
    });

    // 6. Intersections, Legal Move Targets, and Placed Tiles
    const targetMap = computeTargetMap();
    const actor = localMode ? state.turn : mySide;
    const canAct = !state.winner && isConnected() && state.phase === 'play' && state.turn === actor;
    const lastFrom = state.lastMove && state.lastMove.from;
    const lastTo = state.lastMove && (state.lastMove.to || state.lastMove.target);

    const ptsLayer = svgEl('g', null, svg);
    E.BOARD_POINTS.forEach(pt => {
      const cx = pt.x * STEP;
      const cy = pt.y * STEP;
      const piece = state.board[pt.key];
      const hit = targetMap.get(pt.key);
      const isSelected = selection && selection.from === pt.key;
      const isOwnFlower = canAct && state.subphase === 'turn' && piece && piece.owner === actor &&
        E.TILE_DEFS[piece.type].category !== 'accent';
      const clickable = !!hit || isOwnFlower;

      const g = svgEl('g', {
        class: 'board-point' + (clickable ? ' clickable' : ''),
        transform: 'translate(' + cx + ',' + cy + ')'
      }, ptsLayer);

      // Large invisible hit area so intersections are effortless to tap on touch & desktop
      svgEl('circle', { cx: 0, cy: 0, r: 23, fill: 'transparent' }, g);

      // Gate marker text/dot when empty
      if (!piece && pt.zone === 'gate') {
        svgEl('circle', { cx: 0, cy: 0, r: 6, fill: '#f3d4c8', opacity: 0.75 }, g);
      } else if (!piece) {
        svgEl('circle', { cx: 0, cy: 0, r: 2.6, fill: '#4e3924', opacity: 0.6 }, g);
      }

      // Last move marker
      if (pt.key === lastFrom || pt.key === lastTo) {
        svgEl('circle', {
          cx: 0, cy: 0, r: 24,
          fill: 'none', stroke: '#ffd966', 'stroke-width': 2.4, opacity: 0.75
        }, g);
      }

      // Render Tile
      if (piece) {
        const def = E.TILE_DEFS[piece.type];
        const drained = E.isDrained(state.board, pt.x, pt.y);
        const trapped = E.isTrapped(state.board, pt.key);
        const ownerRim = piece.owner === HOST ? '#e4b94a' : '#4fc3d6';
        const catColor = def.color === 'red' ? '#c8333a'
          : (def.color === 'white' ? '#f5efe2'
          : (def.color === 'special' ? '#8c5cc4' : '#53645b'));

        // Shadow + outer owner rim + inner category ring
        svgEl('circle', { cx: 0, cy: 2, r: 22.5, fill: 'rgba(0,0,0,0.42)' }, g);
        svgEl('circle', { cx: 0, cy: 0, r: 22, fill: ownerRim }, g);
        svgEl('circle', { cx: 0, cy: 0, r: 19.5, fill: catColor }, g);

        const v = getVisualSafe(piece.type);
        const imgEl = svgEl('image', {
          x: -20, y: -20, width: 40, height: 40,
          href: v.src,
          'clip-path': 'url(#tile-clip)',
          preserveAspectRatio: 'xMidYMid slice',
          opacity: drained ? 0.55 : 1
        }, g);
        if (v.source === 'repo') {
          imgEl.addEventListener('error', () => {
            brokenRepoImages.add(v.src);
            imgEl.setAttribute('href', v.fallbackSrc);
          }, { once: true });
        }

        // Trapped (Orchid snare) or Drained (Knotweed) visual indicator
        if (trapped) {
          svgEl('circle', {
            cx: 0, cy: 0, r: 21, fill: 'none', stroke: '#d67eff',
            'stroke-width': 2.5, 'stroke-dasharray': '4 3'
          }, g);
        }
        if (drained) {
          svgEl('circle', {
            cx: 0, cy: 0, r: 21, fill: 'none', stroke: '#62c47c',
            'stroke-width': 2.2, 'stroke-dasharray': '2 3'
          }, g);
        }

        // Corner badge for instant readability even over custom friend photos
        const badgeBg = def.color === 'red' ? '#a6262f'
          : (def.color === 'white' ? '#f5efe2'
          : (def.color === 'special' ? '#6d45a1' : '#323d37'));
        const badgeFg = def.color === 'white' ? '#1c1812' : '#ffffff';
        svgEl('rect', {
          x: 4, y: 7, width: 19, height: 13, rx: 4,
          fill: badgeBg, stroke: '#101915', 'stroke-width': 1
        }, g);
        const txt = svgEl('text', {
          x: 13.5, y: 16.5,
          'text-anchor': 'middle', 'font-size': 8.5, 'font-weight': 700,
          'font-family': 'Inter, sans-serif', fill: badgeFg
        }, g);
        txt.textContent = def.badge;
      }

      // Selection halo
      if (isSelected) {
        svgEl('circle', {
          cx: 0, cy: 0, r: 24.5,
          fill: 'none', stroke: '#ffffff', 'stroke-width': 3
        }, g);
      }

      // Legal Target / Capture / Boat Overlay
      if (hit) {
        if (hit.kind === 'capture') {
          svgEl('circle', {
            cx: 0, cy: 0, r: 24,
            fill: 'rgba(239, 98, 88, 0.25)', stroke: '#ef6258', 'stroke-width': 3
          }, g);
        } else if (hit.kind === 'boat-flower') {
          svgEl('circle', {
            cx: 0, cy: 0, r: 24,
            fill: 'rgba(96, 198, 240, 0.2)', stroke: '#60c6f0', 'stroke-width': 3
          }, g);
        } else if (piece) {
          svgEl('circle', {
            cx: 0, cy: 0, r: 24,
            fill: 'none', stroke: '#53d68b', 'stroke-width': 3
          }, g);
        } else {
          svgEl('circle', {
            cx: 0, cy: 0, r: 10,
            fill: '#53d68b', stroke: '#0c2618', 'stroke-width': 2.2, opacity: 0.92
          }, g);
        }
      }

      // Subtle hover circle
      if (clickable) {
        svgEl('circle', {
          class: 'pt-hover', cx: 0, cy: 0, r: 23,
          fill: 'none', stroke: '#fff', 'stroke-width': 1.5, opacity: 0
        }, g);
        g.addEventListener('click', () => onPointClick(pt.key, targetMap));
      }
    });
  }

  /* ---------- Action Strip (Draft / Opening / Harmony Bonus) ---------- */

  function renderActionStrip() {
    const strip = $('action-strip');
    if (!state || state.winner || !isConnected()) {
      strip.hidden = true;
      strip.innerHTML = '';
      return;
    }

    const actor = localMode ? state.turn : mySide;
    const isMyTurn = state.turn === actor;

    if (state.phase === 'draft_host' || state.phase === 'draft_guest') {
      strip.hidden = false;
      strip.innerHTML = '';
      const title = document.createElement('div');
      title.className = 'strip-title';
      title.textContent = 'Step 1 · Accent Tile Draft (' + sideLabel(state.turn) + ')';
      strip.appendChild(title);

      if (!isMyTurn) {
        const sub = document.createElement('div');
        sub.className = 'strip-sub';
        sub.textContent = 'Waiting for ' + sideLabel(state.turn) + ' to pick 4 Accent Tiles…';
        strip.appendChild(sub);
        return;
      }

      const sub = document.createElement('div');
      sub.className = 'strip-sub';
      sub.textContent = 'Pick 4 Accent Tiles (max 2 of each type) to bring into this match: ' + draftPick.length + '/4 selected.';
      strip.appendChild(sub);

      const grid = document.createElement('div');
      grid.className = 'draft-grid';

      E.ACCENT_TYPES.forEach(type => {
        const def = E.TILE_DEFS[type];
        const chosen = draftPick.filter(t => t === type).length;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tile-btn' + (chosen > 0 ? ' selected' : '');
        btn.disabled = draftPick.length >= 4 || chosen >= 2;

        const med = document.createElement('div');
        med.className = 'tile-medallion ' + state.turn;
        med.appendChild(makeTileImgEl(type, def.name));
        const badge = document.createElement('span');
        badge.className = 'tile-badge ' + badgeClass(def);
        badge.textContent = def.badge;
        med.appendChild(badge);
        btn.appendChild(med);

        const count = document.createElement('span');
        count.className = 'tile-count-pill';
        count.textContent = chosen + '/2';
        btn.appendChild(count);

        const label = document.createElement('span');
        label.className = 'tile-name';
        label.textContent = def.name;
        btn.appendChild(label);

        btn.addEventListener('click', () => {
          if (draftPick.length < 4 && chosen < 2) {
            draftPick.push(type);
            renderActionStrip();
          }
        });
        grid.appendChild(btn);
      });

      const actions = document.createElement('div');
      actions.className = 'btn-row';
      actions.style.marginTop = '10px';

      const btnQuick = document.createElement('button');
      btnQuick.type = 'button';
      btnQuick.className = 'btn sm';
      btnQuick.textContent = 'Quick Pick (1 of Each)';
      btnQuick.addEventListener('click', () => {
        draftPick = ['ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'];
        renderActionStrip();
      });

      const btnClear = document.createElement('button');
      btnClear.type = 'button';
      btnClear.className = 'btn sm ghost';
      btnClear.textContent = 'Clear';
      btnClear.disabled = draftPick.length === 0;
      btnClear.addEventListener('click', () => {
        draftPick = [];
        renderActionStrip();
      });

      const btnConfirm = document.createElement('button');
      btnConfirm.type = 'button';
      btnConfirm.className = 'btn sm primary';
      btnConfirm.textContent = 'Confirm Draft (' + draftPick.length + '/4)';
      btnConfirm.disabled = draftPick.length !== 4;
      btnConfirm.addEventListener('click', () => {
        if (draftPick.length === 4) commitAction({ kind: 'draft', tiles: draftPick.slice() });
      });

      actions.append(btnQuick, btnClear, btnConfirm);
      strip.append(grid, actions);
      return;
    }

    if (state.phase === 'opening') {
      strip.hidden = false;
      strip.innerHTML = '';
      const title = document.createElement('div');
      title.className = 'strip-title';
      title.textContent = 'Step 2 · Opening Flower (Guest)';
      strip.appendChild(title);

      if (!isMyTurn) {
        const sub = document.createElement('div');
        sub.className = 'strip-sub';
        sub.textContent = 'Waiting for Guest to choose the opening Basic Flower for both opposite Gates…';
        strip.appendChild(sub);
        return;
      }

      const sub = document.createElement('div');
      sub.className = 'strip-sub';
      sub.textContent = 'Pick a Basic Flower. One is placed in your Gate (bottom) and one in Host\'s Gate (top); then you take Turn 1.';
      strip.appendChild(sub);

      const grid = document.createElement('div');
      grid.className = 'draft-grid';
      E.BASIC_TYPES.forEach(type => {
        const def = E.TILE_DEFS[type];
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'tile-btn';

        const med = document.createElement('div');
        med.className = 'tile-medallion guest';
        med.appendChild(makeTileImgEl(type, def.name));
        const badge = document.createElement('span');
        badge.className = 'tile-badge ' + badgeClass(def);
        badge.textContent = def.badge;
        med.appendChild(badge);
        btn.appendChild(med);

        const label = document.createElement('span');
        label.className = 'tile-name';
        label.textContent = def.name;
        btn.appendChild(label);

        btn.addEventListener('click', () => commitAction({ kind: 'open', tile: type }));
        grid.appendChild(btn);
      });
      strip.appendChild(grid);
      return;
    }

    if (state.phase === 'play' && state.subphase === 'bonus') {
      strip.hidden = false;
      strip.innerHTML = '';
      const title = document.createElement('div');
      title.className = 'strip-title';
      title.textContent = 'Harmony Bonus Earned!';
      strip.appendChild(title);

      const sub = document.createElement('div');
      sub.className = 'strip-sub';
      if (!isMyTurn) {
        sub.textContent = sideLabel(state.turn) + ' formed a new Harmony and is choosing a bonus action…';
        strip.appendChild(sub);
        return;
      }

      sub.textContent = selection && selection.mode === 'bonus_boat_dest'
        ? 'Now click an empty adjacent point to move the selected Flower.'
        : (selection && selection.mode === 'bonus_boat_pick'
          ? 'Click any Blooming Flower on the board to move it, or click an Accent Tile to remove it.'
          : 'Select an Accent Tile or Special Flower from your tray (or a Basic Flower if you have no Growing tiles in Gates).');
      strip.appendChild(sub);

      const btnSkip = document.createElement('button');
      btnSkip.type = 'button';
      btnSkip.className = 'btn sm ghost';
      btnSkip.textContent = 'Skip Harmony Bonus';
      btnSkip.addEventListener('click', () => commitAction({ kind: 'bonus_skip' }));
      strip.appendChild(btnSkip);
      return;
    }

    strip.hidden = true;
    strip.innerHTML = '';
  }

  /* ---------- Tile Trays ---------- */

  function renderTray(containerId, side, interactive) {
    const el = $(containerId);
    el.innerHTML = '';
    if (!state) return;

    const actor = localMode ? state.turn : mySide;
    const myTurnNow = interactive && !state.winner && isConnected() && state.phase === 'play' && state.turn === actor;
    const openGatesLeft = E.GATES.some(g => !state.board[g]);
    const growingCount = E.countGrowing(state.board, side);
    const bonusActions = (myTurnNow && state.subphase === 'bonus') ? E.getBonusActions(state) : [];
    const res = state.reserves[side];

    T.TILE_ORDER.forEach(type => {
      const def = E.TILE_DEFS[type];
      const count = res[type] || 0;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'tile-btn';

      let canSelect = false;
      if (myTurnNow && count > 0) {
        if (state.subphase === 'turn') {
          canSelect = def.category === 'basic' && openGatesLeft;
        } else if (state.subphase === 'bonus') {
          if (def.category === 'special') canSelect = openGatesLeft;
          else if (def.category === 'basic') canSelect = openGatesLeft && growingCount === 0;
          else if (def.id === 'BOAT') {
            canSelect = bonusActions.some(a => a.kind === 'bonus_boat_move' || a.kind === 'bonus_boat_clear');
          } else {
            canSelect = bonusActions.some(a => a.kind === 'bonus_accent' && a.tile === type);
          }
        }
      }

      const isSel = interactive && selection && (
        (selection.tile === type) ||
        (type === 'BOAT' && (selection.mode === 'bonus_boat_pick' || selection.mode === 'bonus_boat_dest'))
      );
      if (isSel) btn.classList.add('selected');
      btn.disabled = !canSelect;

      const med = document.createElement('div');
      med.className = 'tile-medallion ' + side;
      med.appendChild(makeTileImgEl(type, def.name));

      const badge = document.createElement('span');
      badge.className = 'tile-badge ' + badgeClass(def);
      badge.textContent = def.badge;
      med.appendChild(badge);
      btn.appendChild(med);

      const cnt = document.createElement('span');
      cnt.className = 'tile-count-pill';
      cnt.textContent = '×' + count;
      btn.appendChild(cnt);

      const label = document.createElement('span');
      label.className = 'tile-name';
      label.textContent = def.name;
      btn.appendChild(label);

      if (canSelect) {
        btn.addEventListener('click', () => {
          if (isSel) {
            selection = null;
          } else if (state.subphase === 'turn') {
            selection = { mode: 'plant', tile: type };
          } else if (def.category === 'basic' || def.category === 'special') {
            selection = { mode: 'bonus_flower', tile: type };
          } else if (type === 'BOAT') {
            selection = { mode: 'bonus_boat_pick' };
          } else {
            selection = { mode: 'bonus_accent', tile: type };
          }
          renderAll();
        });
      }

      el.appendChild(btn);
    });
  }

  /* ---------- Dynamic Harmony Wheel ---------- */

  function renderHarmonyWheel(containerId) {
    const box = $(containerId);
    if (!box) return;
    box.innerHTML = '';

    const size = box.classList.contains('small') ? 196 : 220;
    const cx = size / 2;
    const cy = size / 2;
    const radius = size * 0.36;

    const svg = svgEl('svg', { class: 'wheel-svg', viewBox: '0 0 ' + size + ' ' + size }, box);
    const pts = E.BASIC_TYPES.map((_, i) => {
      const ang = (-90 + i * 60) * Math.PI / 180;
      return [cx + radius * Math.cos(ang), cy + radius * Math.sin(ang)];
    });

    // Opposite clash dashed lines
    for (let i = 0; i < 3; i++) {
      svgEl('line', {
        x1: pts[i][0], y1: pts[i][1], x2: pts[i + 3][0], y2: pts[i + 3][1],
        stroke: '#e2574c', 'stroke-width': 1.5, 'stroke-dasharray': '4 4', opacity: 0.55
      }, svg);
    }

    // Perimeter harmony hex lines
    for (let i = 0; i < 6; i++) {
      const n = (i + 1) % 6;
      svgEl('line', {
        x1: pts[i][0], y1: pts[i][1], x2: pts[n][0], y2: pts[n][1],
        stroke: '#e4b94a', 'stroke-width': 2.5, opacity: 0.85
      }, svg);
    }

    E.BASIC_TYPES.forEach((type, i) => {
      const def = E.TILE_DEFS[type];
      const node = document.createElement('div');
      node.className = 'wheel-node';
      node.style.left = pts[i][0] + 'px';
      node.style.top = pts[i][1] + 'px';
      node.title = def.name + ' (' + def.badge + ')';
      node.appendChild(makeTileImgEl(type, def.name));

      const tag = document.createElement('span');
      tag.className = 'mini-tag';
      tag.textContent = def.badge;
      node.appendChild(tag);
      box.appendChild(node);
    });
  }

  /* ---------- Status & Master Render ---------- */

  function renderStatus() {
    if (!state) return;
    const actor = localMode ? state.turn : mySide;
    const opp = actor === HOST ? GUEST : HOST;
    const connected = isConnected();
    const harmonies = E.computeHarmonies(state.board);

    const turnEl = $('turn-text');
    const noticeEl = $('notice');
    turnEl.className = 'turn';

    if (state.winner) {
      turnEl.classList.add('over');
      if (state.winner === E.DRAW) {
        turnEl.textContent = 'Draw Game';
      } else if (localMode) {
        turnEl.textContent = sideLabel(state.winner) + ' Wins!';
      } else {
        turnEl.textContent = state.winner === mySide ? 'You Win!' : 'You Lose.';
      }
      noticeEl.textContent = peerLeft ? 'Your friend left the match.' : state.reason;
    } else if (!connected) {
      turnEl.textContent = peerLeft ? 'Friend Left' : 'Connection Interrupted';
      noticeEl.textContent = peerLeft ? 'Your friend left the room.' : 'Reconnecting… your game will resume automatically.';
    } else if (localMode) {
      turnEl.classList.add('mine');
      turnEl.textContent = sideLabel(state.turn) + ' · ' + (state.subphase === 'bonus' ? 'Harmony Bonus' : 'Turn');
      noticeEl.textContent = state.phase === 'play'
        ? (state.subphase === 'bonus' ? 'Choose a bonus action or Skip.' : 'Plant a Basic Flower into an open Gate or move a tile on the board.')
        : 'Complete setup above to begin.';
    } else if (state.turn === mySide) {
      turnEl.classList.add('mine');
      turnEl.textContent = state.subphase === 'bonus' ? 'Your Harmony Bonus!' : 'Your Turn';
      noticeEl.textContent = state.phase === 'play'
        ? (state.subphase === 'bonus' ? 'You formed a new Harmony! Play an Accent/Special tile or Skip.' : 'Plant a Basic Flower in an open Gate or click one of your flowers to move.')
        : 'Complete setup above.';
    } else {
      turnEl.textContent = 'Friend\'s Turn';
      noticeEl.textContent = 'Waiting for ' + sideLabel(state.turn) + '…';
    }

    const hHost = harmonies.filter(h => h.owner === HOST).length;
    const hGuest = harmonies.filter(h => h.owner === GUEST).length;
    const mHost = E.countMidlineHarmonies(harmonies, HOST);
    const mGuest = E.countMidlineHarmonies(harmonies, GUEST);
    $('counts').textContent =
      'Harmonies: Host ' + hHost + ' (mid ' + mHost + ') · Guest ' + hGuest + ' (mid ' + mGuest + ') | ' +
      'Basic left: ' + E.basicReserveCount(state.reserves, HOST) + ' / ' + E.basicReserveCount(state.reserves, GUEST);

    $('my-tray-title').textContent = localMode ? ('Active: ' + sideLabel(actor)) : 'Your Tiles';
    $('my-tray-sub').textContent = 'Captured: ' + state.captured[actor].length;
    $('opp-tray-title').textContent = localMode ? ('Waiting: ' + sideLabel(opp)) : 'Opponent Tiles';
    $('opp-tray-sub').textContent = 'Captured: ' + state.captured[opp].length;

    $('role-text').textContent = localMode ? 'Local 2-Player' : ('You are ' + sideLabel(mySide));
    $('btn-rematch').hidden = !((localMode || (isHost && connected)) && state.winner);

    renderTray('my-tray', actor, true);
    renderTray('opp-tray', opp, false);
  }

  function renderCustomBannerAndToggle() {
    const toggleBtn = $('btn-toggle-custom');
    toggleBtn.setAttribute('aria-pressed', useCustom ? 'true' : 'false');
    $('custom-toggle-label').textContent = useCustom ? 'Custom Tiles: ON' : 'Custom Tiles: OFF';

    const stats = T.getCustomStats();
    const statusText = stats.activeCount === 0
      ? 'No friend photos added yet — currently showing crisp default vector tiles. Open the studio to upload photos and preview immediately.'
      : stats.activeCount + ' of ' + stats.total + ' tile slots customized (' + stats.repoCount + ' repo, ' + stats.localCount + ' local browser uploads).';
    $('menu-custom-status').textContent = statusText;
    if ($('studio-use-custom')) $('studio-use-custom').checked = useCustom;
  }

  function renderAll() {
    renderCustomBannerAndToggle();
    renderHarmonyWheel('menu-harmony-wheel');
    renderHarmonyWheel('game-harmony-wheel');
    if (state) {
      renderActionStrip();
      renderBoard();
      renderStatus();
    }
  }

  /* ---------- Custom Tile Studio Modal ---------- */

  function openStudio() {
    $('modal-studio').hidden = false;
    renderStudio();
  }

  function closeStudio() {
    $('modal-studio').hidden = true;
    renderAll();
  }

  function renderStudio() {
    const grid = $('studio-grid');
    grid.innerHTML = '';
    const stats = T.getCustomStats();
    $('studio-use-custom').checked = useCustom;
    $('studio-status').textContent =
      'Active custom slots: ' + stats.activeCount + '/' + stats.total +
      ' (Repo: ' + stats.repoCount + ', Local browser: ' + stats.localCount + '). Drag & drop images onto any card.';

    T.TILE_ORDER.forEach(tileId => {
      const def = E.TILE_DEFS[tileId];
      const customInfo = T.getTileVisual(tileId, true);
      const isCustomSlot = customInfo.source !== 'default';

      const card = document.createElement('div');
      card.className = 'studio-item';

      const head = document.createElement('div');
      head.className = 'studio-item-head';
      const title = document.createElement('span');
      title.className = 'studio-item-title';
      title.textContent = def.name + ' (' + def.badge + ')';
      const srcTag = document.createElement('span');
      srcTag.className = 'studio-source' + (isCustomSlot ? ' custom' : '');
      srcTag.textContent = customInfo.source === 'local' ? 'Local'
        : (customInfo.source === 'repo' ? 'Repo' : 'Default');
      head.append(title, srcTag);
      card.appendChild(head);

      const previews = document.createElement('div');
      previews.className = 'studio-previews';

      const pDef = document.createElement('div');
      pDef.className = 'preview-pair';
      const cDef = document.createElement('div');
      cDef.className = 'preview-circle' + (!useCustom ? ' active-ring' : '');
      const imgDef = document.createElement('img');
      imgDef.src = T.DEFAULT_ART[tileId];
      imgDef.alt = def.name + ' default';
      cDef.appendChild(imgDef);
      const lDef = document.createElement('span');
      lDef.textContent = 'Default';
      pDef.append(cDef, lDef);

      const pCust = document.createElement('div');
      pCust.className = 'preview-pair';
      const cCust = document.createElement('div');
      cCust.className = 'preview-circle' + (useCustom ? ' active-ring' : '');
      const imgCust = document.createElement('img');
      imgCust.src = customInfo.src;
      imgCust.alt = def.name + ' custom';
      if (customInfo.source === 'repo') {
        imgCust.addEventListener('error', () => { imgCust.src = customInfo.fallbackSrc; }, { once: true });
      }
      cCust.appendChild(imgCust);
      const lCust = document.createElement('span');
      lCust.textContent = isCustomSlot ? 'Friend Photo' : 'Fallback';
      pCust.append(cCust, lCust);

      previews.append(pDef, pCust);
      card.appendChild(previews);

      const actions = document.createElement('div');
      actions.className = 'studio-actions';

      const label = document.createElement('label');
      label.className = 'btn sm upload-label';
      label.textContent = 'Upload';
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = 'image/*';
      input.addEventListener('change', async () => {
        if (input.files && input.files[0]) await handleSlotFile(tileId, input.files[0]);
      });
      label.appendChild(input);
      actions.appendChild(label);

      if (customInfo.source === 'local') {
        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'btn sm ghost';
        clearBtn.textContent = 'Clear';
        clearBtn.addEventListener('click', () => {
          T.clearLocalTile(tileId);
          renderStudio();
          renderAll();
        });
        actions.appendChild(clearBtn);
      }

      card.appendChild(actions);

      card.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('dragover'); });
      card.addEventListener('dragleave', () => card.classList.remove('dragover'));
      card.addEventListener('drop', async e => {
        e.preventDefault();
        card.classList.remove('dragover');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
          await handleSlotFile(tileId, e.dataTransfer.files[0]);
        }
      });

      grid.appendChild(card);
    });
  }

  async function handleSlotFile(tileId, file) {
    try {
      const cropped = await T.cropImageToSquareDataUrl(file, 256);
      const ok = T.setLocalTile(tileId, cropped);
      if (!ok) {
        $('studio-status').textContent = 'Storage quota reached in browser; try smaller images or clear unused slots.';
        return;
      }
      if (!useCustom) {
        useCustom = true;
        T.setUseCustom(true);
      }
      renderStudio();
      renderAll();
    } catch (err) {
      $('studio-status').textContent = 'Could not load image: ' + err.message;
    }
  }

  /* ---------- Event Wiring ---------- */

  function leave() {
    cleanup();
    $('join-go').disabled = false;
    $('join-error').textContent = '';
    show('menu');
    renderAll();
  }

  function toggleCustomMode(nextVal) {
    useCustom = typeof nextVal === 'boolean' ? nextVal : !useCustom;
    T.setUseCustom(useCustom);
    renderAll();
    if (!$('modal-studio').hidden) renderStudio();
  }

  $('btn-toggle-custom').addEventListener('click', () => toggleCustomMode());
  $('studio-use-custom').addEventListener('change', e => toggleCustomMode(e.target.checked));
  $('btn-open-studio').addEventListener('click', openStudio);
  $('btn-menu-studio').addEventListener('click', openStudio);
  $('btn-close-studio').addEventListener('click', closeStudio);
  $('studio-backdrop').addEventListener('click', closeStudio);

  $('btn-clear-local').addEventListener('click', () => {
    T.clearAllLocalTiles();
    renderStudio();
    renderAll();
  });

  $('btn-export-zip').addEventListener('click', () => {
    const blob = T.createExportPack();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'paisho-custom-tiles.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    $('studio-status').textContent = 'Downloaded paisho-custom-tiles.zip — extract into PaiSho/assets/custom/ and push to GitHub!';
  });

  $('btn-copy-config').addEventListener('click', () => {
    const localMap = T.getLocalOverrides();
    const repoCfg = window.PAISHO_CUSTOM_TILES || {};
    const slugMap = {};
    T.TILE_ORDER.forEach(id => {
      const def = E.TILE_DEFS[id];
      if (localMap[id]) {
        const ext = localMap[id].startsWith('data:image/webp') ? 'webp'
          : (localMap[id].startsWith('data:image/jpeg') ? 'jpg' : 'png');
        slugMap[def.slug] = def.slug + '.' + ext;
      } else {
        slugMap[def.slug] = repoCfg[def.slug] || '';
      }
    });
    const text = T.buildConfigJsText(slugMap);
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text).then(
        () => { $('studio-status').textContent = 'Copied config.js contents to clipboard!'; },
        () => { window.prompt('Copy config.js:', text); }
      );
    } else {
      window.prompt('Copy config.js:', text);
    }
  });

  $('btn-host').addEventListener('click', () => show('host'));
  $('btn-join').addEventListener('click', () => { show('join'); $('join-code').focus(); });
  $('btn-local').addEventListener('click', startLocalMatch);

  document.querySelectorAll('[data-role]').forEach(b => b.addEventListener('click', () => {
    roleChoice = b.dataset.role;
    startHosting();
  }));
  document.querySelectorAll('[data-back]').forEach(b => b.addEventListener('click', () => show('menu')));
  document.querySelectorAll('[data-leave]').forEach(b => b.addEventListener('click', leave));

  $('join-go').addEventListener('click', () => startJoining($('join-code').value));
  $('join-code').addEventListener('keydown', e => { if (e.key === 'Enter') startJoining($('join-code').value); });
  $('btn-rematch').addEventListener('click', beginRound);

  window.addEventListener('pagehide', () => { if (net) net.close(true); });
  window.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('modal-studio').hidden) closeStudio();
  });

  function copyText(text, btn, label) {
    const done = () => { const old = btn.textContent; btn.textContent = label; setTimeout(() => (btn.textContent = old), 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, () => window.prompt('Copy:', text));
    else window.prompt('Copy:', text);
  }
  $('copy-code').addEventListener('click', e => copyText(code, e.currentTarget, 'Copied!'));
  $('copy-link').addEventListener('click', e =>
    copyText(location.origin + location.pathname + '?code=' + code, e.currentTarget, 'Copied!'));

  // Auto-fill ?code=ABCDE invite link
  const param = new URLSearchParams(location.search).get('code');
  if (param) {
    show('join');
    $('join-code').value = param.toUpperCase().slice(0, 5);
  }

  renderAll();
})();
