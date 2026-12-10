/* Ubongo – Spiellogik und Rätselgenerator
 *
 * Teile sind Listen von [x, y]-Kästchen. Gedreht wird in 90°-Schritten (kein Spiegeln nötig:
 * jedes Rätsel wird aus den Teilen zusammengesetzt, wie sie sind, nur gedreht).
 *
 * Alle Spieler bekommen in jeder Runde dasselbe Rätsel.
 * Punkte pro Runde nach Lösungszeit: 4, 3, 2, 1. Nicht gelöst: 0.
 */
(function (global) {
  'use strict';

  const SHAPES = {
    I3: ['###'],
    V3: ['##', '#.'],
    I4: ['####'],
    O4: ['##', '##'],
    L4: ['#.', '#.', '##'],
    J4: ['.#', '.#', '##'],
    T4: ['###', '.#.'],
    S4: ['.##', '##.'],
    Z4: ['##.', '.##'],
    P5: ['##', '##', '#.'],
    L5: ['#.', '#.', '#.', '##'],
    N5: ['.#', '.#', '##', '#.'],
    U5: ['#.#', '###'],
    V5: ['#..', '#..', '###'],
    T5: ['###', '.#.', '.#.'],
    Y5: ['.#', '##', '.#', '.#']
  };

  const LEVELS = {
    easy: { name: 'Leicht', pieces: 3, seconds: 90, pool: ['I3', 'V3', 'I4', 'O4', 'L4', 'J4', 'T4', 'S4', 'Z4'] },
    medium: { name: 'Mittel', pieces: 4, seconds: 120, pool: ['I3', 'V3', 'L4', 'J4', 'T4', 'S4', 'Z4', 'P5', 'L5', 'U5', 'T5'] },
    hard: { name: 'Schwer', pieces: 5, seconds: 180, pool: ['L4', 'T4', 'S4', 'Z4', 'P5', 'L5', 'N5', 'U5', 'V5', 'T5', 'Y5'] }
  };

  const MAX_SIDE = 6;       // Zielfigur höchstens 6x6
  const COUNTDOWN = 3000;
  const GRACE = 4000;       // späte Lösungsnachrichten noch annehmen

  function normalize(cells) {
    const minX = Math.min(...cells.map(c => c[0])), minY = Math.min(...cells.map(c => c[1]));
    return cells.map(([x, y]) => [x - minX, y - minY]).sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  }

  const fromRows = rows => normalize(rows.flatMap((row, y) => [...row].map((ch, x) => (ch === '#' ? [x, y] : null)).filter(Boolean)));

  const size = cells => [Math.max(...cells.map(c => c[0])) + 1, Math.max(...cells.map(c => c[1])) + 1];

  // rot Vierteldrehungen im Uhrzeigersinn
  function rotate(cells, rot) {
    let out = cells;
    for (let i = 0; i < ((rot % 4) + 4) % 4; i++) out = normalize(out.map(([x, y]) => [-y, x]));
    return normalize(out);
  }

  const key = (x, y) => x + ',' + y;

  function hasHole(cells) {
    const filled = new Set(cells.map(c => key(...c)));
    const [w, height] = size(cells);
    const seen = new Set([key(-1, -1)]), queue = [[-1, -1]];
    while (queue.length) {
      const [x, y] = queue.pop();
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        const k = key(nx, ny);
        if (nx < -1 || ny < -1 || nx > w || ny > height || filled.has(k) || seen.has(k)) continue;
        seen.add(k); queue.push([nx, ny]);
      }
    }
    return seen.size + filled.size < (w + 2) * (height + 2);
  }

  function shuffle(list, rng) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Ein Versuch: Teile nacheinander möglichst kompakt aneinanderlegen
  function tryBuild(level, rng) {
    const names = shuffle(level.pool, rng).slice(0, level.pieces);
    let target = [];
    const solution = [];
    for (const name of names) {
      const base = fromRows(SHAPES[name]);
      const rot = Math.floor(rng() * 4);
      const shape = rotate(base, rot);
      let placed = shape;
      let at = [0, 0];
      if (target.length) {
        const filled = new Set(target.map(c => key(...c)));
        const options = [];
        const [tw, th] = size(target), [w, height] = size(shape);
        for (let dx = -w; dx <= tw; dx++) {
          for (let dy = -height; dy <= th; dy++) {
            const cells = shape.map(([x, y]) => [x + dx, y + dy]);
            if (cells.some(c => filled.has(key(...c)))) continue;
            let touch = 0;
            for (const [x, y] of cells) {
              for (const n of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) if (filled.has(key(...n))) touch++;
            }
            if (!touch) continue;
            const all = target.concat(cells);
            const [uw, uh] = size(normalize(all));
            if (uw > MAX_SIDE || uh > MAX_SIDE) continue;
            options.push({ cells, at: [dx, dy], score: touch * 3 - uw * uh * .5 + rng() * 3 });
          }
        }
        if (!options.length) return null;
        options.sort((a, b) => b.score - a.score);
        placed = options[0].cells;
        at = options[0].at;
      }
      target = target.concat(placed);
      solution.push({ name, base, rot, at });
    }
    if (hasHole(normalize(target))) return null;
    const minX = Math.min(...target.map(c => c[0])), minY = Math.min(...target.map(c => c[1]));
    return {
      target: normalize(target),
      solution: solution.map(s => ({ x: s.at[0] - minX, y: s.at[1] - minY, rot: s.rot })),
      pieces: solution.map(s => s.base)
    };
  }

  function makePuzzle(difficulty, rng) {
    const random = rng || Math.random;
    const level = LEVELS[difficulty] || LEVELS.easy;
    let built = null;
    while (!built) built = tryBuild(level, random);
    // Startdrehung zufällig, damit die Vorlage nichts verrät
    built.start = built.pieces.map(() => Math.floor(random() * 4));
    return built;
  }

  // Prüft, ob die Platzierungen [{x, y, rot}] die Zielfigur genau ausfüllen
  function isSolved(puzzle, placements) {
    if (!Array.isArray(placements) || placements.length !== puzzle.pieces.length) return false;
    const open = new Set(puzzle.target.map(c => key(...c)));
    for (let i = 0; i < puzzle.pieces.length; i++) {
      const p = placements[i];
      if (!p || !Number.isInteger(p.x) || !Number.isInteger(p.y) || !Number.isInteger(p.rot)) return false;
      for (const [x, y] of rotate(puzzle.pieces[i], p.rot)) {
        if (!open.delete(key(x + p.x, y + p.y))) return false;
      }
    }
    return open.size === 0;
  }

  // Findet alle eindeutigen Lösungen für ein Rätsel (bis zu maxCount)
  function findSolutions(puzzle, maxCount = 12) {
    if (!puzzle || !Array.isArray(puzzle.target) || !Array.isArray(puzzle.pieces)) return [];
    const targetIndex = new Map();
    puzzle.target.forEach(([x, y], idx) => targetIndex.set(key(x, y), idx));
    const totalCells = puzzle.target.length;
    if (totalCells > 30) return [];
    const fullMask = (1 << totalCells) - 1;
    const [tw, th] = size(puzzle.target);

    // Für jedes Teil alle gültigen Platzierungen als Bitmaske vorberechnen (ohne doppelte Symmetrie-Drehungen)
    const optionsPerPiece = puzzle.pieces.map((base, pieceIdx) => {
      const seenShapes = new Set();
      const opts = [];
      for (let rot = 0; rot < 4; rot++) {
        const shape = rotate(base, rot);
        const sig = shape.map(c => c[0] + ',' + c[1]).join(';');
        if (seenShapes.has(sig)) continue;
        seenShapes.add(sig);
        const [w, h] = size(shape);
        for (let x = 0; x <= tw - w; x++) {
          for (let y = 0; y <= th - h; y++) {
            let mask = 0;
            let ok = true;
            for (const [cx, cy] of shape) {
              const bit = targetIndex.get(key(x + cx, y + cy));
              if (bit === undefined) { ok = false; break; }
              mask |= (1 << bit);
            }
            if (ok) opts.push({ x, y, rot, mask });
          }
        }
      }
      return { pieceIdx, opts };
    });

    // Wenigste Optionen zuerst (schnelleres Backtracking)
    const order = optionsPerPiece.slice().sort((a, b) => a.opts.length - b.opts.length);
    const current = new Array(puzzle.pieces.length);
    const solutions = [];

    function dfs(step, usedMask) {
      if (solutions.length >= maxCount) return;
      if (step === order.length) {
        if (usedMask === fullMask) solutions.push(current.map(p => ({ x: p.x, y: p.y, rot: p.rot })));
        return;
      }
      const { pieceIdx, opts } = order[step];
      for (let i = 0; i < opts.length; i++) {
        const o = opts[i];
        if ((usedMask & o.mask) !== 0) continue;
        current[pieceIdx] = o;
        dfs(step + 1, usedMask | o.mask);
        if (solutions.length >= maxCount) return;
      }
    }

    dfs(0, 0);
    return solutions;
  }

  /* ---------- Spielablauf ---------- */
  function startRound(state, round, now) {
    const limit = LEVELS[state.difficulty].seconds * 1000;
    const made = makePuzzle(state.difficulty);
    return Object.assign({}, state, {
      round,
      phase: 'play',
      puzzle: { target: made.target, pieces: made.pieces, start: made.start }, // ohne Lösung
      solution: made.solution,
      limit,
      endsAt: now + COUNTDOWN + limit,
      times: {},
      gained: {}
    });
  }

  function newGame(options, seats, now) {
    const difficulty = LEVELS[options.difficulty] ? options.difficulty : 'easy';
    const rounds = Number.isInteger(options.rounds) && options.rounds >= 1 && options.rounds <= 20 ? options.rounds : 5;
    return startRound({
      difficulty, rounds,
      active: seats.slice(),
      points: seats.map(() => 0),
      total: seats.map(() => 0)   // Summe der Lösungszeiten, für Gleichstand
    }, 1, now === undefined ? Date.now() : now);
  }

  function finishRound(state) {
    const s = Object.assign({}, state, { phase: 'between', points: state.points.slice(), total: state.total.slice(), gained: {} });
    Object.keys(s.times).map(Number).sort((a, b) => s.times[a] - s.times[b]).forEach((seat, rank) => {
      s.gained[seat] = Math.max(1, 4 - rank);
      s.points[seat] += s.gained[seat];
    });
    s.points.forEach((_, seat) => { s.total[seat] += seat in s.times ? s.times[seat] : s.limit; });
    if (s.round >= s.rounds) s.phase = 'over';
    return s;
  }

  const allSolved = s => s.active.every(seat => seat in s.times);

  function apply(state, seat, action, now) {
    if (action.t === 'solve') {
      if (state.phase !== 'play' || action.round !== state.round) return null;
      if (!state.active.includes(seat) || seat in state.times || now > state.endsAt + GRACE) return null;
      if (!Number.isFinite(action.ms) || !isSolved(state.puzzle, action.placements)) return null;
      const ms = Math.round(Math.min(state.limit, Math.max(0, action.ms)));
      const s = Object.assign({}, state, { times: Object.assign({}, state.times, { [seat]: ms }) });
      return allSolved(s) ? finishRound(s) : s;
    }
    if (action.t === 'next') {
      if (seat !== 0 || state.phase !== 'between' || action.round !== state.round) return null;
      return startRound(state, state.round + 1, now);
    }
    return null;
  }

  function tick(state, now) {
    return state.phase === 'play' && now > state.endsAt + GRACE ? finishRound(state) : null;
  }

  function drop(state, seat) {
    const s = Object.assign({}, state, { active: state.active.filter(x => x !== seat) });
    return s.phase === 'play' && s.active.length && allSolved(s) ? finishRound(s) : s;
  }

  function view(state, now) {
    return Object.assign({}, state, {
      endsAt: undefined,
      solution: state.phase === 'play' ? undefined : state.solution,
      timeLeft: state.endsAt - now
    });
  }

  const api = {
    SHAPES, LEVELS, COUNTDOWN, normalize, fromRows, rotate, size, hasHole,
    makePuzzle, isSolved, findSolutions, newGame, apply, tick, drop, view
  };
  global.UbongoEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
