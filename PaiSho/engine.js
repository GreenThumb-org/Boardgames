/* Skud Pai Sho – Pure deterministic game engine (no UI, no network)
 *
 * Board coordinate system:
 *  - 17x17 intersections x, y in [-8..8], center at (0, 0).
 *  - Playable circle: x*x + y*y <= 72 (225 valid points).
 *  - Gates: (0, -8) [Host side], (0, 8) [Guest side], (-8, 0), (8, 0).
 *  - Central Gardens: |x| + |y| < 7 (excluding axes x=0, y=0 which are neutral borders).
 *    NE/SW quadrants are Red Gardens; NW/SE quadrants are White Gardens.
 */
(function (global) {
  'use strict';

  const HOST = 'host';
  const GUEST = 'guest';
  const DRAW = 'draw';

  const ACCENT_TYPES = ['ROCK', 'WHEEL', 'KNOTWEED', 'BOAT'];
  const BASIC_TYPES = ['R3', 'R4', 'R5', 'W3', 'W4', 'W5'];
  const SPECIAL_TYPES = ['LOTUS', 'ORCHID'];

  const TILE_DEFS = {
    R3: { id: 'R3', slug: 'rose', badge: 'R3', name: 'Rose', category: 'basic', color: 'red', move: 3, wheel: 0, startCount: 3 },
    R4: { id: 'R4', slug: 'chrysanthemum', badge: 'R4', name: 'Chrysanthemum', category: 'basic', color: 'red', move: 4, wheel: 1, startCount: 3 },
    R5: { id: 'R5', slug: 'rhododendron', badge: 'R5', name: 'Rhododendron', category: 'basic', color: 'red', move: 5, wheel: 2, startCount: 3 },
    W3: { id: 'W3', slug: 'jasmine', badge: 'W3', name: 'Jasmine', category: 'basic', color: 'white', move: 3, wheel: 3, startCount: 3 },
    W4: { id: 'W4', slug: 'lily', badge: 'W4', name: 'Lily', category: 'basic', color: 'white', move: 4, wheel: 4, startCount: 3 },
    W5: { id: 'W5', slug: 'white_jade', badge: 'W5', name: 'White Jade', category: 'basic', color: 'white', move: 5, wheel: 5, startCount: 3 },
    LOTUS: { id: 'LOTUS', slug: 'white_lotus', badge: 'WL', name: 'White Lotus', category: 'special', color: 'special', move: 2, wheel: null, startCount: 1 },
    ORCHID: { id: 'ORCHID', slug: 'orchid', badge: 'OR', name: 'Orchid', category: 'special', color: 'special', move: 6, wheel: null, startCount: 1 },
    ROCK: { id: 'ROCK', slug: 'rock', badge: 'RK', name: 'Rock', category: 'accent', color: 'accent', move: 0, wheel: null, startCount: 2 },
    WHEEL: { id: 'WHEEL', slug: 'wheel', badge: 'WH', name: 'Wheel', category: 'accent', color: 'accent', move: 0, wheel: null, startCount: 2 },
    KNOTWEED: { id: 'KNOTWEED', slug: 'knotweed', badge: 'KW', name: 'Knotweed', category: 'accent', color: 'accent', move: 0, wheel: null, startCount: 2 },
    BOAT: { id: 'BOAT', slug: 'boat', badge: 'BT', name: 'Boat', category: 'accent', color: 'accent', move: 0, wheel: null, startCount: 2 }
  };

  const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  const RING_CW = [
    [-1, -1], [0, -1], [1, -1], [1, 0],
    [1, 1], [0, 1], [-1, 1], [-1, 0]
  ];

  const GATES = ['0,-8', '0,8', '-8,0', '8,0'];
  const GATE_SET = new Set(GATES);
  const HOST_GATE = '0,-8';
  const GUEST_GATE = '0,8';

  const keyOf = (x, y) => x + ',' + y;

  function parseKey(key) {
    const idx = key.indexOf(',');
    return [Number(key.slice(0, idx)), Number(key.slice(idx + 1))];
  }

  function getZone(x, y) {
    const k = keyOf(x, y);
    if (GATE_SET.has(k)) return 'gate';
    if (Math.abs(x) + Math.abs(y) < 7 && x !== 0 && y !== 0) {
      return ((x > 0 && y < 0) || (x < 0 && y > 0)) ? 'red' : 'white';
    }
    return 'neutral';
  }

  // Precompute all valid board points, coordinates, and zone lookup
  const BOARD_POINTS = [];
  const POINT_SET = new Set();
  const POINT_INFO = {};
  for (let y = -8; y <= 8; y++) {
    for (let x = -8; x <= 8; x++) {
      if (x * x + y * y <= 72) {
        const key = keyOf(x, y);
        const zone = getZone(x, y);
        const info = { key, x, y, zone };
        BOARD_POINTS.push(info);
        POINT_SET.add(key);
        POINT_INFO[key] = info;
      }
    }
  }

  const isOnBoard = key => POINT_SET.has(key);
  const isGate = key => GATE_SET.has(key);
  const otherSide = side => (side === HOST ? GUEST : HOST);

  function emptyReserve() {
    const r = {};
    Object.keys(TILE_DEFS).forEach(id => {
      const def = TILE_DEFS[id];
      r[id] = def.category === 'accent' ? 0 : def.startCount;
    });
    return r;
  }

  function newGame() {
    return {
      phase: 'draft_host', // 'draft_host' | 'draft_guest' | 'opening' | 'play' | 'over'
      subphase: 'turn',    // 'turn' | 'bonus'
      turn: HOST,
      board: {},           // key -> { uid, owner, type }
      reserves: { host: emptyReserve(), guest: emptyReserve() },
      captured: { host: [], guest: [] },
      nextUid: 1,
      lastMove: null,
      winner: null,
      reason: '',
      winningRing: null
    };
  }

  function cloneBoard(board) {
    const copy = {};
    const keys = Object.keys(board);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const p = board[k];
      copy[k] = { uid: p.uid, owner: p.owner, type: p.type };
    }
    return copy;
  }

  function cloneState(s) {
    return {
      phase: s.phase,
      subphase: s.subphase,
      turn: s.turn,
      board: cloneBoard(s.board),
      reserves: {
        host: Object.assign({}, s.reserves.host),
        guest: Object.assign({}, s.reserves.guest)
      },
      captured: {
        host: s.captured.host.slice(),
        guest: s.captured.guest.slice()
      },
      nextUid: s.nextUid,
      lastMove: s.lastMove ? Object.assign({}, s.lastMove) : null,
      winner: s.winner,
      reason: s.reason,
      winningRing: s.winningRing ? s.winningRing.slice() : null
    };
  }

  /* ---------- Board State Queries ---------- */

  function isFlowerDef(def) {
    return def.category === 'basic' || def.category === 'special';
  }

  function canRestOn(def, key) {
    const info = POINT_INFO[key];
    if (!info || info.zone === 'gate') return false;
    if (def.category !== 'basic') return true;
    if (def.color === 'red' && info.zone === 'white') return false;
    if (def.color === 'white' && info.zone === 'red') return false;
    return true;
  }

  function hasBloomingLotus(board, owner) {
    const keys = Object.keys(board);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (GATE_SET.has(k)) continue;
      const p = board[k];
      if (p.owner === owner && p.type === 'LOTUS') return true;
    }
    return false;
  }

  function isDrained(board, x, y) {
    for (let i = 0; i < RING_CW.length; i++) {
      const nk = keyOf(x + RING_CW[i][0], y + RING_CW[i][1]);
      const np = board[nk];
      if (np && np.type === 'KNOTWEED') return true;
    }
    return false;
  }

  function isTrapped(board, key) {
    const piece = board[key];
    if (!piece || GATE_SET.has(key) || !isFlowerDef(TILE_DEFS[piece.type])) return false;
    const info = POINT_INFO[key];
    for (let i = 0; i < RING_CW.length; i++) {
      const nk = keyOf(info.x + RING_CW[i][0], info.y + RING_CW[i][1]);
      if (GATE_SET.has(nk)) continue;
      const np = board[nk];
      if (np && np.owner !== piece.owner && np.type === 'ORCHID') return true;
    }
    return false;
  }

  function countGrowing(board, owner) {
    let count = 0;
    for (let i = 0; i < GATES.length; i++) {
      const p = board[GATES[i]];
      if (p && p.owner === owner) count++;
    }
    return count;
  }

  function basicReserveCount(reserves, owner) {
    let sum = 0;
    for (let i = 0; i < BASIC_TYPES.length; i++) sum += reserves[owner][BASIC_TYPES[i]];
    return sum;
  }

  // Scan horizontal and vertical lines for unobstructed Blooming Flower pairs.
  // Any intervening tile (flower or accent) or Gate breaks line of sight.
  function getAdjacentBloomingPairs(board) {
    const pairs = [];
    for (let fixed = -8; fixed <= 8; fixed++) {
      let prevH = null;
      let prevV = null;
      for (let v = -8; v <= 8; v++) {
        // Horizontal scan along y = fixed, x = v
        const kh = keyOf(v, fixed);
        if (POINT_SET.has(kh)) {
          if (GATE_SET.has(kh)) {
            prevH = null;
          } else {
            const ph = board[kh];
            if (ph) {
              if (isFlowerDef(TILE_DEFS[ph.type])) {
                if (prevH !== null) pairs.push({ a: prevH, b: kh, axis: 'h', line: fixed });
                prevH = kh;
              } else {
                prevH = null;
              }
            }
          }
        }
        // Vertical scan along x = fixed, y = v
        const kv = keyOf(fixed, v);
        if (POINT_SET.has(kv)) {
          if (GATE_SET.has(kv)) {
            prevV = null;
          } else {
            const pv = board[kv];
            if (pv) {
              if (isFlowerDef(TILE_DEFS[pv.type])) {
                if (prevV !== null) pairs.push({ a: prevV, b: kv, axis: 'v', line: fixed });
                prevV = kv;
              } else {
                prevV = null;
              }
            }
          }
        }
      }
    }
    return pairs;
  }

  function isClashPair(defA, defB) {
    return defA.category === 'basic' && defB.category === 'basic' && Math.abs(defA.wheel - defB.wheel) === 3;
  }

  function hasClash(board) {
    const pairs = getAdjacentBloomingPairs(board);
    for (let i = 0; i < pairs.length; i++) {
      const da = TILE_DEFS[board[pairs[i].a].type];
      const db = TILE_DEFS[board[pairs[i].b].type];
      if (isClashPair(da, db)) return true;
    }
    return false;
  }

  function computeHarmonies(board) {
    const rockRows = new Set();
    const rockCols = new Set();
    const keys = Object.keys(board);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (board[k].type === 'ROCK') {
        const info = POINT_INFO[k];
        rockRows.add(info.y);
        rockCols.add(info.x);
      }
    }

    const pairs = getAdjacentBloomingPairs(board);
    const harmonies = [];
    for (let i = 0; i < pairs.length; i++) {
      const pair = pairs[i];
      if (pair.axis === 'h' && rockRows.has(pair.line)) continue;
      if (pair.axis === 'v' && rockCols.has(pair.line)) continue;

      const ia = POINT_INFO[pair.a];
      const ib = POINT_INFO[pair.b];
      if (isDrained(board, ia.x, ia.y) || isDrained(board, ib.x, ib.y)) continue;

      const pa = board[pair.a];
      const pb = board[pair.b];
      const da = TILE_DEFS[pa.type];
      const db = TILE_DEFS[pb.type];

      let owner = null;
      if (da.category === 'basic' && db.category === 'basic') {
        if (pa.owner === pb.owner) {
          const diff = (da.wheel - db.wheel + 6) % 6;
          if (diff === 1 || diff === 5) owner = pa.owner;
        }
      } else if (pa.type === 'LOTUS' && db.category === 'basic') {
        owner = pb.owner;
      } else if (pb.type === 'LOTUS' && da.category === 'basic') {
        owner = pa.owner;
      }

      if (owner) {
        const uidA = pa.uid;
        const uidB = pb.uid;
        harmonies.push({
          a: pair.a,
          b: pair.b,
          owner,
          axis: pair.axis,
          line: pair.line,
          pairKey: uidA < uidB ? uidA + ':' + uidB : uidB + ':' + uidA
        });
      }
    }
    return harmonies;
  }

  /* ---------- Harmony Ring & Midline Tiebreaker ---------- */

  // Half-open positive x-axis ray crossing for exact integer winding around (0, 0).
  function rayCrossing(ax, ay, bx, by) {
    if (ax !== bx) return 0; // horizontal segment
    if (ax <= 0) return 0;   // left of origin
    if (ay <= 0 && by > 0) return 1;
    if (ay > 0 && by <= 0) return -1;
    return 0;
  }

  function findHarmonyRing(harmonies, owner) {
    const adj = new Map();
    const addEdge = (u, v, w) => {
      if (!adj.has(u)) adj.set(u, []);
      adj.get(u).push({ to: v, w });
    };

    for (let i = 0; i < harmonies.length; i++) {
      const h = harmonies[i];
      if (h.owner !== owner) continue;
      if (h.a === '0,0' || h.b === '0,0') continue;
      const ia = POINT_INFO[h.a];
      const ib = POINT_INFO[h.b];
      // Harmony passing straight through center (0, 0) cannot form an enclosing ring around it
      if ((ia.x === 0 && ib.x === 0 && ia.y * ib.y < 0) ||
          (ia.y === 0 && ib.y === 0 && ia.x * ib.x < 0)) {
        continue;
      }
      const w = rayCrossing(ia.x, ia.y, ib.x, ib.y);
      addEdge(h.a, h.b, w);
      addEdge(h.b, h.a, -w);
    }

    // Check every connected component using a spanning tree potential.
    // Any non-tree edge with nonzero cycle winding yields a simple cycle enclosing (0, 0).
    const visited = new Set();
    const parent = new Map();
    const parentW = new Map();
    const depth = new Map();
    const pot = new Map();

    for (const root of adj.keys()) {
      if (visited.has(root)) continue;
      visited.add(root);
      parent.set(root, null);
      parentW.set(root, 0);
      depth.set(root, 0);
      pot.set(root, 0);

      const queue = [root];
      for (let qi = 0; qi < queue.length; qi++) {
        const u = queue[qi];
        const neighbors = adj.get(u);
        for (let ni = 0; ni < neighbors.length; ni++) {
          const { to: v, w } = neighbors[ni];
          if (!visited.has(v)) {
            visited.add(v);
            parent.set(v, u);
            parentW.set(v, w);
            depth.set(v, depth.get(u) + 1);
            pot.set(v, pot.get(u) + w);
            queue.push(v);
          } else if (v !== parent.get(u)) {
            const cycleWinding = pot.get(u) + w - pot.get(v);
            if (cycleWinding !== 0) {
              return extractSimpleCycle(u, v, parent, depth);
            }
          }
        }
      }
    }
    return null;
  }

  function extractSimpleCycle(u, v, parent, depth) {
    const pathU = [];
    const pathV = [];
    let cu = u;
    let cv = v;
    while (depth.get(cu) > depth.get(cv)) {
      pathU.push(cu);
      cu = parent.get(cu);
    }
    while (depth.get(cv) > depth.get(cu)) {
      pathV.push(cv);
      cv = parent.get(cv);
    }
    while (cu !== cv) {
      pathU.push(cu);
      pathV.push(cv);
      cu = parent.get(cu);
      cv = parent.get(cv);
    }
    // Cycle: lca -> ...reversed pathU... -> u -> v -> ...pathV... -> lca
    const ring = [cu];
    for (let i = pathU.length - 1; i >= 0; i--) ring.push(pathU[i]);
    for (let i = 0; i < pathV.length; i++) ring.push(pathV[i]);
    return ring;
  }

  function countMidlineHarmonies(harmonies, owner) {
    let count = 0;
    for (let i = 0; i < harmonies.length; i++) {
      const h = harmonies[i];
      if (h.owner !== owner) continue;
      const ia = POINT_INFO[h.a];
      const ib = POINT_INFO[h.b];
      if (h.axis === 'h' && ia.y !== 0 && ia.x * ib.x < 0) count++;
      else if (h.axis === 'v' && ia.x !== 0 && ia.y * ib.y < 0) count++;
    }
    return count;
  }

  /* ---------- Move & Action Generation ---------- */

  function canCaptureTarget(board, attackerOwner, attackerDef, targetKey) {
    if (GATE_SET.has(targetKey)) return false;
    const target = board[targetKey];
    if (!target || target.owner === attackerOwner) return false;
    const targetDef = TILE_DEFS[target.type];
    if (!isFlowerDef(targetDef)) return false;

    if (attackerDef.id === 'ORCHID') {
      return hasBloomingLotus(board, attackerOwner);
    }
    if (attackerDef.id === 'LOTUS') {
      return false;
    }
    // Basic flower
    if (target.type === 'ORCHID') return hasBloomingLotus(board, target.owner);
    if (target.type === 'LOTUS') return false;
    return isClashPair(attackerDef, targetDef);
  }

  function getMovesForPoint(state, fromKey) {
    if (state.phase !== 'play' || state.subphase !== 'turn') return [];
    const piece = state.board[fromKey];
    if (!piece || piece.owner !== state.turn) return [];
    const def = TILE_DEFS[piece.type];
    if (!isFlowerDef(def)) return [];
    if (isTrapped(state.board, fromKey)) return [];

    const results = [];
    const distMap = new Map([[fromKey, 0]]);
    const queue = [[fromKey, 0]];
    const seenTargets = new Set();

    for (let qi = 0; qi < queue.length; qi++) {
      const [curKey, dist] = queue[qi];
      if (dist >= def.move) continue;
      const cur = POINT_INFO[curKey];

      for (let d = 0; d < ORTHO.length; d++) {
        const nk = keyOf(cur.x + ORTHO[d][0], cur.y + ORTHO[d][1]);
        if (!POINT_SET.has(nk) || GATE_SET.has(nk)) continue;

        const occupant = state.board[nk];
        if (occupant) {
          if (!seenTargets.has(nk) && canCaptureTarget(state.board, piece.owner, def, nk) && canRestOn(def, nk)) {
            seenTargets.add(nk);
            const testBoard = cloneBoard(state.board);
            delete testBoard[fromKey];
            testBoard[nk] = { uid: piece.uid, owner: piece.owner, type: piece.type };
            if (!hasClash(testBoard)) {
              results.push({ to: nk, capture: occupant.type });
            }
          }
          continue; // cannot move past occupied space
        }

        const nextDist = dist + 1;
        if (!distMap.has(nk) || nextDist < distMap.get(nk)) {
          distMap.set(nk, nextDist);
          queue.push([nk, nextDist]);
        }

        if (!seenTargets.has(nk) && canRestOn(def, nk)) {
          seenTargets.add(nk);
          const testBoard = cloneBoard(state.board);
          delete testBoard[fromKey];
          testBoard[nk] = { uid: piece.uid, owner: piece.owner, type: piece.type };
          if (!hasClash(testBoard)) {
            results.push({ to: nk, capture: null });
          }
        }
      }
    }
    return results;
  }

  function tryWheelAt(board, owner, centerKey, uid) {
    if (!POINT_SET.has(centerKey) || GATE_SET.has(centerKey) || board[centerKey]) return null;
    const center = POINT_INFO[centerKey];
    const nextBoard = cloneBoard(board);
    const movers = [];

    for (let i = 0; i < 8; i++) {
      const srcKey = keyOf(center.x + RING_CW[i][0], center.y + RING_CW[i][1]);
      const p = board[srcKey];
      if (!p) continue;
      if (GATE_SET.has(srcKey)) return null;
      if (p.type === 'ROCK') return null;

      const nextIdx = (i + 1) % 8;
      const dstKey = keyOf(center.x + RING_CW[nextIdx][0], center.y + RING_CW[nextIdx][1]);
      if (!POINT_SET.has(dstKey) || GATE_SET.has(dstKey)) return null;
      if (board[dstKey] && board[dstKey].type === 'ROCK') return null;
      if (!canRestOn(TILE_DEFS[p.type], dstKey)) return null;

      movers.push({ srcKey, dstKey, piece: p });
    }

    for (let i = 0; i < movers.length; i++) delete nextBoard[movers[i].srcKey];
    for (let i = 0; i < movers.length; i++) nextBoard[movers[i].dstKey] = movers[i].piece;
    nextBoard[centerKey] = { uid, owner, type: 'WHEEL' };

    if (hasClash(nextBoard)) return null;
    return nextBoard;
  }

  function getBoatOptions(state, owner) {
    const moveTargets = [];
    const clearTargets = [];
    const keys = Object.keys(state.board);

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      const p = state.board[k];
      const def = TILE_DEFS[p.type];
      if (def.category === 'accent') {
        const testBoard = cloneBoard(state.board);
        delete testBoard[k];
        if (!hasClash(testBoard)) clearTargets.push(k);
      } else if (isFlowerDef(def) && !GATE_SET.has(k)) {
        const info = POINT_INFO[k];
        const dests = [];
        for (let n = 0; n < 8; n++) {
          const nk = keyOf(info.x + RING_CW[n][0], info.y + RING_CW[n][1]);
          if (!POINT_SET.has(nk) || GATE_SET.has(nk) || state.board[nk]) continue;
          if (!canRestOn(def, nk)) continue;
          const testBoard = cloneBoard(state.board);
          delete testBoard[k];
          testBoard[nk] = p;
          testBoard[k] = { uid: state.nextUid, owner, type: 'BOAT' };
          if (!hasClash(testBoard)) dests.push(nk);
        }
        if (dests.length > 0) moveTargets.push({ from: k, dests });
      }
    }
    return { moveTargets, clearTargets };
  }

  function getOpenGates(board) {
    return GATES.filter(g => !board[g]);
  }

  function getBonusActions(state) {
    const actions = [];
    const player = state.turn;
    const res = state.reserves[player];
    const openGates = getOpenGates(state.board);

    // 1. Special flowers in open Gates
    if (openGates.length > 0) {
      for (let i = 0; i < SPECIAL_TYPES.length; i++) {
        const type = SPECIAL_TYPES[i];
        if (res[type] > 0) {
          for (let g = 0; g < openGates.length; g++) {
            actions.push({ kind: 'bonus_flower', tile: type, to: openGates[g] });
          }
        }
      }
      // 2. Basic flower in open Gate ONLY if no Growing flowers currently in Gates
      if (countGrowing(state.board, player) === 0) {
        for (let i = 0; i < BASIC_TYPES.length; i++) {
          const type = BASIC_TYPES[i];
          if (res[type] > 0) {
            for (let g = 0; g < openGates.length; g++) {
              actions.push({ kind: 'bonus_flower', tile: type, to: openGates[g] });
            }
          }
        }
      }
    }

    // 3. Accent tiles
    if (res.ROCK > 0 || res.KNOTWEED > 0 || res.WHEEL > 0) {
      for (let i = 0; i < BOARD_POINTS.length; i++) {
        const pt = BOARD_POINTS[i];
        if (pt.zone === 'gate' || state.board[pt.key]) continue;
        if (res.ROCK > 0) actions.push({ kind: 'bonus_accent', tile: 'ROCK', to: pt.key });
        if (res.KNOTWEED > 0) actions.push({ kind: 'bonus_accent', tile: 'KNOTWEED', to: pt.key });
        if (res.WHEEL > 0 && tryWheelAt(state.board, player, pt.key, state.nextUid)) {
          actions.push({ kind: 'bonus_accent', tile: 'WHEEL', to: pt.key });
        }
      }
    }

    if (res.BOAT > 0) {
      const boatOpts = getBoatOptions(state, player);
      for (let i = 0; i < boatOpts.moveTargets.length; i++) {
        const mt = boatOpts.moveTargets[i];
        for (let j = 0; j < mt.dests.length; j++) {
          actions.push({ kind: 'bonus_boat_move', from: mt.from, to: mt.dests[j] });
        }
      }
      for (let i = 0; i < boatOpts.clearTargets.length; i++) {
        actions.push({ kind: 'bonus_boat_clear', target: boatOpts.clearTargets[i] });
      }
    }

    return actions;
  }

  function getLegalActions(state) {
    if (state.phase === 'over') return [];
    const player = state.turn;

    if (state.phase === 'draft_host' || state.phase === 'draft_guest') {
      return [{ kind: 'draft', tiles: ACCENT_TYPES.slice() }]; // template indicator
    }
    if (state.phase === 'opening') {
      return BASIC_TYPES.map(tile => ({ kind: 'open', tile }));
    }

    if (state.subphase === 'bonus') {
      const bonus = getBonusActions(state);
      bonus.push({ kind: 'bonus_skip' });
      return bonus;
    }

    const actions = [];
    const openGates = getOpenGates(state.board);
    const res = state.reserves[player];

    if (openGates.length > 0) {
      for (let i = 0; i < BASIC_TYPES.length; i++) {
        const tile = BASIC_TYPES[i];
        if (res[tile] > 0) {
          for (let g = 0; g < openGates.length; g++) {
            actions.push({ kind: 'plant', tile, to: openGates[g] });
          }
        }
      }
    }

    const keys = Object.keys(state.board);
    for (let i = 0; i < keys.length; i++) {
      const from = keys[i];
      const p = state.board[from];
      if (p.owner !== player || !isFlowerDef(TILE_DEFS[p.type])) continue;
      const moves = getMovesForPoint(state, from);
      for (let m = 0; m < moves.length; m++) {
        actions.push({ kind: 'arrange', from, to: moves[m].to });
      }
    }

    return actions;
  }

  /* ---------- End-of-Turn & Action Execution ---------- */

  function resolveOutcomes(s, actor) {
    const harmonies = computeHarmonies(s.board);
    const order = [actor, otherSide(actor)];

    for (let i = 0; i < order.length; i++) {
      const side = order[i];
      const ring = findHarmonyRing(harmonies, side);
      if (ring) {
        s.phase = 'over';
        s.winner = side;
        s.winningRing = ring;
        s.reason = (side === HOST ? 'Host' : 'Guest') + ' completed a Harmony Ring!';
        return true;
      }
    }

    // Out-of-Basic-Flowers check
    if (basicReserveCount(s.reserves, actor) === 0) {
      const hHost = countMidlineHarmonies(harmonies, HOST);
      const hGuest = countMidlineHarmonies(harmonies, GUEST);
      s.phase = 'over';
      if (hHost > hGuest) {
        s.winner = HOST;
        s.reason = 'Out of Basic Flowers — Host wins on midline Harmonies (' + hHost + ' vs ' + hGuest + ').';
      } else if (hGuest > hHost) {
        s.winner = GUEST;
        s.reason = 'Out of Basic Flowers — Guest wins on midline Harmonies (' + hGuest + ' vs ' + hHost + ').';
      } else {
        s.winner = DRAW;
        s.reason = 'Out of Basic Flowers — tied on midline Harmonies (' + hHost + ' vs ' + hGuest + ').';
      }
      return true;
    }

    return false;
  }

  function advanceTurn(s) {
    s.subphase = 'turn';
    s.turn = otherSide(s.turn);
    if (getLegalActions(s).length === 0) {
      s.phase = 'over';
      s.winner = otherSide(s.turn);
      s.reason = (s.turn === HOST ? 'Host' : 'Guest') + ' has no legal moves left.';
    }
  }

  function applyAction(state, action) {
    if (!state || !action || typeof action.kind !== 'string') return null;
    if (state.phase === 'over') return null;
    const player = state.turn;

    // 1. Accent Draft
    if (state.phase === 'draft_host' || state.phase === 'draft_guest') {
      if (action.kind !== 'draft' || !Array.isArray(action.tiles) || action.tiles.length !== 4) return null;
      const counts = { ROCK: 0, WHEEL: 0, KNOTWEED: 0, BOAT: 0 };
      for (let i = 0; i < 4; i++) {
        const t = action.tiles[i];
        if (!Object.prototype.hasOwnProperty.call(counts, t) || counts[t] >= 2) return null;
        counts[t]++;
      }
      const s = cloneState(state);
      Object.keys(counts).forEach(t => { s.reserves[player][t] = counts[t]; });
      s.lastMove = { kind: 'draft', by: player, tiles: action.tiles.slice() };
      if (state.phase === 'draft_host') {
        s.phase = 'draft_guest';
        s.turn = GUEST;
      } else {
        s.phase = 'opening';
        s.turn = GUEST;
      }
      return s;
    }

    // 2. Opening Basic Flower (Guest picks one; placed in Guest & Host Gates)
    if (state.phase === 'opening') {
      if (action.kind !== 'open' || !BASIC_TYPES.includes(action.tile)) return null;
      const s = cloneState(state);
      s.reserves[GUEST][action.tile]--;
      s.reserves[HOST][action.tile]--;
      s.board[GUEST_GATE] = { uid: s.nextUid++, owner: GUEST, type: action.tile };
      s.board[HOST_GATE] = { uid: s.nextUid++, owner: HOST, type: action.tile };
      s.phase = 'play';
      s.subphase = 'turn';
      s.turn = GUEST;
      s.lastMove = { kind: 'open', by: GUEST, tile: action.tile };
      return s;
    }

    if (state.phase !== 'play') return null;

    // 3. Harmony Bonus Subphase
    if (state.subphase === 'bonus') {
      if (action.kind === 'bonus_skip') {
        const s = cloneState(state);
        s.lastMove = { kind: 'bonus_skip', by: player };
        advanceTurn(s);
        return s;
      }

      const s = cloneState(state);
      if (action.kind === 'bonus_flower') {
        const def = TILE_DEFS[action.tile];
        if (!def || !isFlowerDef(def)) return null;
        if (s.reserves[player][action.tile] <= 0) return null;
        if (!isGate(action.to) || s.board[action.to]) return null;
        if (def.category === 'basic' && countGrowing(s.board, player) > 0) return null;

        s.reserves[player][action.tile]--;
        s.board[action.to] = { uid: s.nextUid++, owner: player, type: action.tile };
        s.lastMove = { kind: 'bonus_flower', by: player, tile: action.tile, to: action.to };
      } else if (action.kind === 'bonus_accent') {
        if (!['ROCK', 'WHEEL', 'KNOTWEED'].includes(action.tile)) return null;
        if (s.reserves[player][action.tile] <= 0) return null;
        if (!isOnBoard(action.to) || isGate(action.to) || s.board[action.to]) return null;

        if (action.tile === 'WHEEL') {
          const rotated = tryWheelAt(s.board, player, action.to, s.nextUid++);
          if (!rotated) return null;
          s.board = rotated;
        } else {
          s.board[action.to] = { uid: s.nextUid++, owner: player, type: action.tile };
        }
        s.reserves[player][action.tile]--;
        s.lastMove = { kind: 'bonus_accent', by: player, tile: action.tile, to: action.to };
      } else if (action.kind === 'bonus_boat_move') {
        if (s.reserves[player].BOAT <= 0) return null;
        const target = s.board[action.from];
        if (!target || isGate(action.from) || !isFlowerDef(TILE_DEFS[target.type])) return null;
        if (!isOnBoard(action.to) || isGate(action.to) || s.board[action.to]) return null;
        const fInfo = POINT_INFO[action.from];
        const tInfo = POINT_INFO[action.to];
        if (Math.max(Math.abs(fInfo.x - tInfo.x), Math.abs(fInfo.y - tInfo.y)) !== 1) return null;
        if (!canRestOn(TILE_DEFS[target.type], action.to)) return null;

        delete s.board[action.from];
        s.board[action.to] = target;
        s.board[action.from] = { uid: s.nextUid++, owner: player, type: 'BOAT' };
        if (hasClash(s.board)) return null;
        s.reserves[player].BOAT--;
        s.lastMove = { kind: 'bonus_boat_move', by: player, from: action.from, to: action.to };
      } else if (action.kind === 'bonus_boat_clear') {
        if (s.reserves[player].BOAT <= 0) return null;
        const target = s.board[action.target];
        if (!target || TILE_DEFS[target.type].category !== 'accent') return null;

        delete s.board[action.target];
        if (hasClash(s.board)) return null;
        s.reserves[player].BOAT--;
        s.captured[player].push({ owner: target.owner, type: target.type });
        s.lastMove = { kind: 'bonus_boat_clear', by: player, target: action.target, clearedType: target.type };
      } else {
        return null;
      }

      if (resolveOutcomes(s, player)) return s;
      advanceTurn(s);
      return s;
    }

    // 4. Normal Turn Subphase ('plant' or 'arrange')
    if (action.kind === 'plant') {
      if (!BASIC_TYPES.includes(action.tile)) return null;
      if (state.reserves[player][action.tile] <= 0) return null;
      if (!isGate(action.to) || state.board[action.to]) return null;

      const s = cloneState(state);
      s.reserves[player][action.tile]--;
      s.board[action.to] = { uid: s.nextUid++, owner: player, type: action.tile };
      s.lastMove = { kind: 'plant', by: player, tile: action.tile, to: action.to };

      if (resolveOutcomes(s, player)) return s;
      advanceTurn(s);
      return s;
    }

    if (action.kind === 'arrange') {
      const legal = getMovesForPoint(state, action.from);
      const match = legal.find(m => m.to === action.to);
      if (!match) return null;

      const beforePairs = new Set(
        computeHarmonies(state.board)
          .filter(h => h.owner === player)
          .map(h => h.pairKey)
      );

      const s = cloneState(state);
      const moving = s.board[action.from];
      const victim = s.board[action.to];
      delete s.board[action.from];
      s.board[action.to] = moving;

      if (victim) {
        s.captured[player].push({ owner: victim.owner, type: victim.type });
      }
      s.lastMove = {
        kind: 'arrange',
        by: player,
        from: action.from,
        to: action.to,
        tile: moving.type,
        captured: victim ? victim.type : null
      };

      if (resolveOutcomes(s, player)) return s;

      const afterHarmonies = computeHarmonies(s.board).filter(h => h.owner === player);
      const formedNewHarmony = afterHarmonies.some(h => !beforePairs.has(h.pairKey));

      if (formedNewHarmony && getBonusActions(s).length > 0) {
        s.subphase = 'bonus';
        return s;
      }

      advanceTurn(s);
      return s;
    }

    return null;
  }

  const api = {
    HOST,
    GUEST,
    DRAW,
    ACCENT_TYPES,
    BASIC_TYPES,
    SPECIAL_TYPES,
    TILE_DEFS,
    BOARD_POINTS,
    POINT_INFO,
    GATES,
    HOST_GATE,
    GUEST_GATE,
    keyOf,
    parseKey,
    getZone,
    isOnBoard,
    isGate,
    canRestOn,
    hasClash,
    isDrained,
    isTrapped,
    hasBloomingLotus,
    countGrowing,
    basicReserveCount,
    computeHarmonies,
    findHarmonyRing,
    countMidlineHarmonies,
    getMovesForPoint,
    getBoatOptions,
    tryWheelAt,
    getBonusActions,
    getLegalActions,
    newGame,
    applyAction
  };

  global.PaiShoEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
