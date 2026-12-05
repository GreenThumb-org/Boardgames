/* Architekt vs. Läufer (Labyrinth vs. Tetris) – Spiellogik
 *
 * Asymmetrisches 1-gegen-alle-Strategiespiel für 2 bis 4 Spieler:
 * - 1 Architekt legt reihum Polyomino-Mauerblöcke auf das Raster, um Wege abzuschneiden
 *   und alle Läufer einzuschließen oder bis zum Einsturz des Labyrinths aufzuhalten.
 * - 1 bis 3 Läufer arbeiten zusammen: Sie sammeln alle 3 Relikte ein, um den Ausgang
 *   zu öffnen, und müssen mindestens einen Läufer zum Ausgang bringen.
 *
 * Läufer-Fähigkeiten:
 * - Schritt (1 AP): 1 Feld orthogonal bewegen
 * - Sprung / Vault (2 AP): Über eine 1 Feld dicke Architekten-Mauer springen
 * - Sprengladung (1 AP): Eine angrenzende Architekten-Mauer sprengen (startet mit 2–3 Ladungen, +1 pro Relikt)
 */
(function (global) {
  'use strict';

  const DIRS = [[0, -1], [1, 0], [0, 1], [-1, 0]];

  // Polyomino-Bibliothek (Trominos & Tetrominos)
  const SHAPES = [
    { id: 'I3', name: 'Riegel',  color: '#e07a5f', cells: [[0, 0], [1, 0], [2, 0]] },
    { id: 'L3', name: 'Winkel',  color: '#f2a65a', cells: [[0, 0], [0, 1], [1, 1]] },
    { id: 'O4', name: 'Block',   color: '#d96b43', cells: [[0, 0], [1, 0], [0, 1], [1, 1]] },
    { id: 'T4', name: 'T-Mauer', color: '#c85a53', cells: [[0, 0], [1, 0], [2, 0], [1, 1]] },
    { id: 'L4', name: 'Ecke',    color: '#e6914c', cells: [[0, 0], [0, 1], [0, 2], [1, 2]] },
    { id: 'J4', name: 'Haken',   color: '#d67c52', cells: [[1, 0], [1, 1], [1, 2], [0, 2]] },
    { id: 'S4', name: 'Versatz', color: '#cc6f60', cells: [[1, 0], [2, 0], [0, 1], [1, 1]] },
    { id: 'Z4', name: 'Zickzack', color: '#b95f56', cells: [[0, 0], [1, 0], [1, 1], [2, 1]] },
    { id: 'I4', name: 'Balken',  color: '#eb8849', cells: [[0, 0], [1, 0], [2, 0], [3, 0]] }
  ];

  // Deterministischer PRNG (Mulberry32)
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function nextRng(state) {
    const r = mulberry32(state.seed);
    const val = r();
    state.seed = (state.seed + 0x9E3779B9) >>> 0;
    return val;
  }

  function rotateCells(cells, rot) {
    let out = cells.map(([x, y]) => [x, y]);
    const steps = ((rot % 4) + 4) % 4;
    for (let i = 0; i < steps; i++) {
      out = out.map(([x, y]) => [-y, x]);
    }
    const minX = Math.min(...out.map(c => c[0]));
    const minY = Math.min(...out.map(c => c[1]));
    return out.map(([x, y]) => [x - minX, y - minY]);
  }

  function shapeCells(shapeId, rot) {
    const s = SHAPES.find(x => x.id === shapeId) || SHAPES[0];
    return rotateCells(s.cells, rot);
  }

  function shapeMeta(shapeId) {
    return SHAPES.find(x => x.id === shapeId) || SHAPES[0];
  }

  function inBounds(n, x, y) {
    return x >= 0 && y >= 0 && x < n && y < n;
  }

  function idx(n, x, y) {
    return y * n + x;
  }

  function clone(s) {
    return JSON.parse(JSON.stringify(s));
  }

  function drawPieceId(state) {
    const pick = Math.floor(nextRng(state) * SHAPES.length);
    return SHAPES[pick].id;
  }

  function newGame(options, seats) {
    const n = Number(options && options.size) === 9 ? 9 : 11;
    const maxRounds = [14, 18, 24].includes(Number(options && options.turns)) ? Number(options.turns) : 18;
    const seed = (Date.now() ^ (seats.length * 2654435761)) >>> 0;
    const rng = mulberry32(seed);

    let architectSeat = seats[0];
    if (options && options.architect === 'random' && seats.length > 1) {
      architectSeat = seats[Math.floor(rng() * seats.length)];
    }

    const runnerSeats = seats.filter(s => s !== architectSeat);
    const soloRunner = runnerSeats.length === 1;
    const startBlasts = soloRunner ? 3 : 2;
    const apPerTurn = soloRunner ? 3 : 2;

    // 0 = frei, 1 = fester Steinpfeiler (unzerstörbar), 2+ = Architekten-Mauer (Farb-Index = val - 2)
    const grid = new Array(n * n).fill(0);

    // Symmetrische Grundpfeiler für interessante Start-Geometrie
    const mid = Math.floor(n / 2);
    const pillars = n === 11
      ? [[3, 3], [7, 3], [3, 7], [7, 7], [mid, mid]]
      : [[2, 2], [6, 2], [2, 6], [6, 6]];
    pillars.forEach(([px, py]) => { grid[idx(n, px, py)] = 1; });

    // Ausgang oben rechts
    const exit = { x: n - 1, y: 0 };

    // 3 Relikte in drei verschiedenen Quadranten
    const relics = n === 11
      ? [{ x: 1, y: 1, got: false }, { x: 9, y: 9, got: false }, { x: 5, y: 2, got: false }]
      : [{ x: 1, y: 1, got: false }, { x: 7, y: 7, got: false }, { x: 4, y: 1, got: false }];

    // Startpositionen der Läufer unten links
    const spawns = [
      { x: 0, y: n - 1 },
      { x: 1, y: n - 1 },
      { x: 0, y: n - 2 }
    ];

    const runners = {};
    runnerSeats.forEach((seat, i) => {
      const sp = spawns[i % spawns.length];
      runners[seat] = {
        x: sp.x,
        y: sp.y,
        blasts: startBlasts,
        trapped: false,
        left: false
      };
    });

    const state = {
      size: n,
      grid,
      exit,
      relics,
      architect: architectSeat,
      runnerSeats,
      runners,
      apPerTurn,
      hand: [],
      turnOrder: [architectSeat, ...runnerSeats],
      turnIndex: 0,
      turn: architectSeat,
      ap: 0,
      round: 1,
      maxRounds,
      seed: (seed + 1337) >>> 0,
      lastEvent: 'Der Architekt beginnt und legt die erste Mauer.',
      lastCells: [],
      over: false,
      winner: null, // 'architect' | 'runners'
      winReason: ''
    };

    for (let i = 0; i < 3; i++) state.hand.push(drawPieceId(state));
    return state;
  }

  function isOccupiedByRunner(state, x, y, ignoreSeat) {
    for (const seat of state.runnerSeats) {
      if (seat === ignoreSeat) continue;
      const r = state.runners[seat];
      if (r && !r.left && !r.trapped && r.x === x && r.y === y) return true;
    }
    return false;
  }

  function isSpecialCell(state, x, y) {
    if (state.exit.x === x && state.exit.y === y) return true;
    if (state.relics.some(r => !r.got && r.x === x && r.y === y)) return true;
    return false;
  }

  // Prüft, ob ein bestimmtes Ziel (Relikt/Ausgang) noch mindestens 1 freien Nachbarn hat
  function hasOpenNeighbor(grid, n, x, y) {
    for (const [dx, dy] of DIRS) {
      const nx = x + dx, ny = y + dy;
      if (inBounds(n, nx, ny) && grid[idx(n, nx, ny)] === 0) return true;
    }
    return false;
  }

  // BFS-Check: Prüft ob das platzierte Polyomino legal ist
  function canPlacePiece(state, handIndex, rot, ox, oy) {
    if (state.over || state.turn !== state.architect) return { ok: false, reason: 'Nicht am Zug.' };
    const shapeId = state.hand[handIndex];
    if (!shapeId) return { ok: false, reason: 'Ungültiges Teil.' };
    const cells = shapeCells(shapeId, rot).map(([cx, cy]) => [ox + cx, oy + cy]);
    const n = state.size;

    for (const [x, y] of cells) {
      if (!inBounds(n, x, y)) return { ok: false, reason: 'Außerhalb des Feldes.' };
      if (state.grid[idx(n, x, y)] !== 0) return { ok: false, reason: 'Feld ist bereits belegt.' };
      if (isSpecialCell(state, x, y)) return { ok: false, reason: 'Relikte und Ausgang dürfen nicht überbaut werden.' };
      if (isOccupiedByRunner(state, x, y, -1)) return { ok: false, reason: 'Darf nicht auf einem Läufer landen.' };
    }

    // Temporäres Raster für Fair-Play-Prüfung
    const temp = state.grid.slice();
    for (const [x, y] of cells) temp[idx(n, x, y)] = 2;

    // Anti-Cheese: Kein ungesammeltes Relikt und nicht der Ausgang darf komplett auf allen 4 Seiten eingemauert werden
    if (!hasOpenNeighbor(temp, n, state.exit.x, state.exit.y)) {
      return { ok: false, reason: 'Der Ausgang muss mindestens 1 offenen Zugang behalten.' };
    }
    for (const rel of state.relics) {
      if (!rel.got && !hasOpenNeighbor(temp, n, rel.x, rel.y)) {
        return { ok: false, reason: 'Jedes Relikt muss mindestens 1 offenen Zugang behalten.' };
      }
    }

    return { ok: true, cells };
  }

  // Gibt es für den Architekten überhaupt noch einen legalen Zug mit irgendeinem Handteil?
  function architectHasAnyMove(state) {
    const n = state.size;
    for (let h = 0; h < state.hand.length; h++) {
      for (let rot = 0; rot < 4; rot++) {
        for (let y = 0; y < n; y++) {
          for (let x = 0; x < n; x++) {
            if (canPlacePiece(state, h, rot, x, y).ok) return true;
          }
        }
      }
    }
    return false;
  }

  // Legale Aktionen eines Läufers berechnen
  function runnerMoves(state, seat) {
    const r = state.runners[seat];
    const moves = { steps: [], vaults: [], blasts: [] };
    if (!r || r.left || r.trapped || state.over) return moves;
    const ap = state.turn === seat ? state.ap : state.apPerTurn;
    const n = state.size;

    for (const [dx, dy] of DIRS) {
      const nx = r.x + dx, ny = r.y + dy;
      if (!inBounds(n, nx, ny)) continue;
      const cell = state.grid[idx(n, nx, ny)];

      // Schritt (1 AP)
      if (ap >= 1 && cell === 0 && !isOccupiedByRunner(state, nx, ny, seat)) {
        moves.steps.push({ x: nx, y: ny });
      }

      // Sprengladung (1 AP) auf Architekten-Mauer (cell >= 2)
      if (ap >= 1 && r.blasts > 0 && cell >= 2) {
        moves.blasts.push({ x: nx, y: ny });
      }

      // Sprung / Vault (2 AP) über genau 1 Architekten-Mauer (cell >= 2)
      if (ap >= 2 && cell >= 2) {
        const jx = r.x + dx * 2, jy = r.y + dy * 2;
        if (inBounds(n, jx, jy) && state.grid[idx(n, jx, jy)] === 0 && !isOccupiedByRunner(state, jx, jy, seat)) {
          moves.vaults.push({ x: jx, y: jy });
        }
      }
    }
    return moves;
  }

  function hasAnyRunnerAction(state, seat) {
    const m = runnerMoves(state, seat);
    return m.steps.length > 0 || m.vaults.length > 0 || m.blasts.length > 0;
  }

  function allRelicsCollected(state) {
    return state.relics.every(r => r.got);
  }

  function checkTrappedAndWin(state) {
    // Prüfe jeden aktiven Läufer mit vollen AP, ob er sich überhaupt noch bewegen/sprengen kann
    let activeRunners = 0;
    for (const seat of state.runnerSeats) {
      const r = state.runners[seat];
      if (!r || r.left || r.trapped) continue;
      const savedTurn = state.turn;
      const savedAp = state.ap;
      state.turn = seat;
      state.ap = state.apPerTurn;
      const canAct = hasAnyRunnerAction(state, seat);
      state.turn = savedTurn;
      state.ap = savedAp;

      if (!canAct) {
        r.trapped = true;
      } else {
        activeRunners++;
      }
    }

    if (activeRunners === 0) {
      state.over = true;
      state.winner = 'architect';
      state.winReason = 'Alle Läufer wurden im Labyrinth eingeschlossen!';
      return true;
    }
    return false;
  }

  function advanceTurn(state) {
    if (state.over) return;
    if (checkTrappedAndWin(state)) return;

    const total = state.turnOrder.length;
    for (let step = 1; step <= total; step++) {
      const nextIdx = (state.turnIndex + step) % total;
      const wrapped = (state.turnIndex + step) >= total;
      if (wrapped) {
        state.round++;
        if (state.round > state.maxRounds) {
          state.over = true;
          state.winner = 'architect';
          state.winReason = 'Das Labyrinth stürzt ein – der Architekt hat die Läufer aufgehalten!';
          return;
        }
      }
      const seat = state.turnOrder[nextIdx];
      if (seat === state.architect) {
        state.turnIndex = nextIdx;
        state.turn = seat;
        state.ap = 0;
        if (!architectHasAnyMove(state)) {
          // Kein Platz mehr für Mauern -> Zug automatisch überspringen
          state.lastEvent = 'Kein Platz für neue Mauern – die Läufer sind weiter dran!';
          continue;
        }
        return;
      }
      const r = state.runners[seat];
      if (r && !r.left && !r.trapped) {
        state.turnIndex = nextIdx;
        state.turn = seat;
        state.ap = state.apPerTurn;
        return;
      }
    }
  }

  function apply(state, seat, action) {
    if (state.over || !action || seat !== state.turn) return null;
    const s = clone(state);

    // Architekt legt Polyomino
    if (seat === s.architect) {
      if (action.type === 'place') {
        const hi = Number(action.handIndex);
        const rot = Number(action.rot) || 0;
        const x = Number(action.x), y = Number(action.y);
        const check = canPlacePiece(s, hi, rot, x, y);
        if (!check.ok) return null;

        const shapeId = s.hand[hi];
        const colorCode = 2 + SHAPES.findIndex(sh => sh.id === shapeId);
        for (const [cx, cy] of check.cells) {
          s.grid[idx(s.size, cx, cy)] = colorCode;
        }
        s.lastCells = check.cells;
        s.hand[hi] = drawPieceId(s);
        s.lastEvent = 'Der Architekt baut eine neue Mauer (' + shapeMeta(shapeId).name + ').';
        advanceTurn(s);
        return s;
      }
      if (action.type === 'pass' && !architectHasAnyMove(s)) {
        s.lastCells = [];
        s.lastEvent = 'Der Architekt kann keine Mauer setzen.';
        advanceTurn(s);
        return s;
      }
      return null;
    }

    // Läufer-Aktionen
    const r = s.runners[seat];
    if (!r || r.left || r.trapped) return null;

    if (action.type === 'end') {
      s.lastEvent = 'Läufer beendet den Zug.';
      advanceTurn(s);
      return s;
    }

    const legal = runnerMoves(s, seat);
    const tx = Number(action.x), ty = Number(action.y);

    if (action.type === 'step') {
      if (!legal.steps.some(m => m.x === tx && m.y === ty)) return null;
      r.x = tx; r.y = ty;
      s.ap -= 1;
      s.lastCells = [[tx, ty]];
      s.lastEvent = 'Läufer zieht weiter.';
    } else if (action.type === 'vault') {
      if (!legal.vaults.some(m => m.x === tx && m.y === ty)) return null;
      r.x = tx; r.y = ty;
      s.ap -= 2;
      s.lastCells = [[tx, ty]];
      s.lastEvent = 'Läufer springt über eine Mauer!';
    } else if (action.type === 'blast') {
      if (!legal.blasts.some(m => m.x === tx && m.y === ty)) return null;
      s.grid[idx(s.size, tx, ty)] = 0;
      r.blasts -= 1;
      s.ap -= 1;
      s.lastCells = [[tx, ty]];
      s.lastEvent = 'Bumm! Eine Mauer wurde gesprengt.';
    } else {
      return null;
    }

    // Relikt eingesammelt?
    for (const rel of s.relics) {
      if (!rel.got && rel.x === r.x && rel.y === r.y) {
        rel.got = true;
        r.blasts += 1;
        s.lastEvent = allRelicsCollected(s)
          ? 'Letztes Relikt gesichert (+1 Sprengladung)! Der Ausgang ist jetzt offen!'
          : 'Relikt eingesammelt! (+1 Sprengladung)';
      }
    }

    // Ausgang erreicht?
    if (allRelicsCollected(s) && r.x === s.exit.x && r.y === s.exit.y) {
      s.over = true;
      s.winner = 'runners';
      s.winReason = 'Alle Relikte gesichert und den Ausgang erreicht!';
      return s;
    }

    // Wenn keine AP mehr oder keine Züge möglich -> nächster Spieler
    if (s.ap <= 0 || !hasAnyRunnerAction(s, seat)) {
      advanceTurn(s);
    }
    return s;
  }

  function drop(state, seat) {
    const s = clone(state);
    if (seat === s.architect) {
      s.over = true;
      s.winner = 'runners';
      s.winReason = 'Der Architekt hat das Spiel verlassen.';
      return s;
    }
    if (s.runners[seat]) {
      s.runners[seat].left = true;
    }
    const stillActive = s.runnerSeats.some(rs => s.runners[rs] && !s.runners[rs].left && !s.runners[rs].trapped);
    if (!stillActive) {
      s.over = true;
      s.winner = 'architect';
      s.winReason = 'Alle Läufer haben das Spiel verlassen.';
      return s;
    }
    if (s.turn === seat) advanceTurn(s);
    return s;
  }

  const api = {
    SHAPES,
    shapeCells,
    shapeMeta,
    newGame,
    canPlacePiece,
    runnerMoves,
    allRelicsCollected,
    apply,
    drop
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.AvREngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
