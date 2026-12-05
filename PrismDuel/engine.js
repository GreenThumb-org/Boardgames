/* Spiegel-Duell (Prism Duel) – Spiellogik & Laser-Optik
 *
 * 2 bis 4 Spieler auf einem 9×9-Brett.
 * Jede Runde bewegt oder dreht ein Spieler eine eigene Figur; danach feuert
 * automatisch seine Eck-Laserkanone. Spiegel lenken den Strahl um, Strahlteiler
 * spalten ihn in zwei Strahlen auf, Schilde blocken von vorn, Prismen sind
 * unzerstörbar und dürfen Plätze tauschen. Wer einen gegnerischen (oder eigenen!)
 * Kern trifft, schaltet diesen Spieler aus.
 */
(function (global) {
  'use strict';

  const SIZE = 9;
  // 0 = N, 1 = E, 2 = S, 3 = W
  const DX = [0, 1, 0, -1];
  const DY = [-1, 0, 1, 0];

  // Eck-Konfiguration für bis zu 4 Spieler:
  // 2 Spieler: gegenüberliegende Ecken (TL & BR)
  // 3-4 Spieler: im Uhrzeigersinn (TL, TR, BR, BL)
  const CORNERS = [
    { x: 0, y: 0, dirs: [1, 2] }, // Top-Left: E or S
    { x: 8, y: 0, dirs: [2, 3] }, // Top-Right: S or W
    { x: 8, y: 8, dirs: [3, 0] }, // Bottom-Right: W or N
    { x: 0, y: 8, dirs: [0, 1] }  // Bottom-Left: N or E
  ];

  function cornerFor(seatIndex, count) {
    if (count === 2) return seatIndex === 0 ? 0 : 2;
    return seatIndex % 4;
  }

  function inBounds(x, y) {
    return x >= 0 && y >= 0 && x < SIZE && y < SIZE;
  }

  function clone(o) {
    return JSON.parse(JSON.stringify(o));
  }

  // Transformiert eine relative Koordinate (lx, ly) aus der Top-Left-Ecke in Ecke c (0..3)
  function mapCorner(c, lx, ly, ldir) {
    let x = lx, y = ly, dir = ldir;
    for (let r = 0; r < c; r++) {
      const nx = SIZE - 1 - y;
      const ny = x;
      x = nx; y = ny;
      dir = (dir + 1) % 4;
    }
    return { x, y, dir };
  }

  function newGame(options, seats) {
    const preset = (options && options.preset === 'prism') ? 'prism' : 'classic';
    const pieces = [];
    let nextId = 1;
    const add = (owner, type, x, y, dir) => {
      if (pieces.some(p => p.x === x && p.y === y)) return;
      pieces.push({ id: nextId++, owner, type, x, y, dir: ((dir % 4) + 4) % 4 });
    };

    // Vorlage relativ zur Top-Left-Ecke (0,0):
    // Kanone bei (0,0) feuert nach Osten (1)
    const template = preset === 'prism'
      ? [
          { type: 'cannon',   lx: 0, ly: 0, dir: 1 },
          { type: 'core',     lx: 1, ly: 1, dir: 0 },
          { type: 'shield',   lx: 2, ly: 1, dir: 1 },
          { type: 'shield',   lx: 1, ly: 2, dir: 2 },
          { type: 'mirror',   lx: 3, ly: 0, dir: 2 },
          { type: 'mirror',   lx: 0, ly: 3, dir: 1 },
          { type: 'prism',    lx: 2, ly: 2, dir: 0 },
          { type: 'splitter', lx: 3, ly: 2, dir: 1 }
        ]
      : [
          { type: 'cannon',   lx: 0, ly: 0, dir: 1 },
          { type: 'core',     lx: 1, ly: 1, dir: 0 },
          { type: 'shield',   lx: 2, ly: 1, dir: 1 },
          { type: 'shield',   lx: 1, ly: 2, dir: 2 },
          { type: 'mirror',   lx: 3, ly: 0, dir: 2 },
          { type: 'mirror',   lx: 0, ly: 3, dir: 1 },
          { type: 'mirror',   lx: 3, ly: 2, dir: 1 },
          { type: 'prism',    lx: 2, ly: 2, dir: 0 }
        ];

    const alive = {};
    const cornerMap = {};

    seats.forEach((seat, idx) => {
      const c = cornerFor(idx, seats.length);
      alive[seat] = true;
      cornerMap[seat] = c;
      template.forEach(t => {
        const m = mapCorner(c, t.lx, t.ly, t.dir);
        add(seat, t.type, m.x, m.y, m.dir);
      });
    });

    // Im Kristall-Arena-Preset steht ein neutraler Strahlteiler exakt in der Mitte!
    if (preset === 'prism') {
      add(-1, 'splitter', 4, 4, 0);
    }

    return {
      size: SIZE,
      preset,
      seats: seats.slice(),
      alive,
      cornerMap,
      pieces,
      turn: seats[0],
      shotSeq: 0,
      lastShot: null, // { shooter, segments: [{x1,y1,x2,y2}], hits: [{x,y,type,owner,destroyed}] }
      lastEvent: 'Wähle eine Figur zum Bewegen oder Drehen – danach feuert dein Laser!',
      over: false,
      winner: null // seat number oder -1 für Unentschieden
    };
  }

  function pieceAt(pieces, x, y) {
    return pieces.find(p => p.x === x && p.y === y) || null;
  }

  // Prüft, ob eine Figur legal verschoben/getauscht werden darf
  function legalMovesFor(state, pieceId) {
    const p = state.pieces.find(x => x.id === pieceId);
    if (!p || p.owner !== state.turn || p.type === 'cannon' || state.over) return [];

    // Eckfelder der Kanonen sind immer gesperrt
    const blockedCorners = new Set(Object.values(state.cornerMap).map(c => CORNERS[c].x + ',' + CORNERS[c].y));
    const out = [];

    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = p.x + dx, ny = p.y + dy;
        if (!inBounds(nx, ny)) continue;
        if (blockedCorners.has(nx + ',' + ny)) continue;

        const target = pieceAt(state.pieces, nx, ny);
        if (!target) {
          out.push({ x: nx, y: ny, swap: false });
        } else if (p.type === 'prism' && target.type !== 'cannon' && target.type !== 'core') {
          // Prisma darf mit benachbarten Spiegeln/Schilden/Splittern/Prismen tauschen!
          out.push({ x: nx, y: ny, swap: true });
        }
      }
    }
    return out;
  }

  // Deterministischer Laser-Raytracer mit Unterstützung für Strahlteiler & Zyklenschutz
  function fireLaser(pieces, shooterSeat) {
    const cannon = pieces.find(p => p.owner === shooterSeat && p.type === 'cannon');
    if (!cannon) return { shooter: shooterSeat, segments: [], hits: [] };

    const segments = [];
    const hits = [];
    const destroyedIds = new Set();
    const visited = new Set();
    const queue = [{ x: cannon.x, y: cannon.y, dir: cannon.dir }];

    while (queue.length > 0 && segments.length < 220) {
      const ray = queue.shift();
      let cx = ray.x, cy = ray.y, dir = ray.dir;

      while (true) {
        const key = cx + ',' + cy + ',' + dir;
        if (visited.has(key)) break;
        visited.add(key);

        const nx = cx + DX[dir];
        const ny = cy + DY[dir];

        if (!inBounds(nx, ny)) {
          // Strahl verlässt das Brett bis zum Rand
          segments.push({ x1: cx, y1: cy, x2: cx + DX[dir] * 0.55, y2: cy + DY[dir] * 0.55 });
          break;
        }

        segments.push({ x1: cx, y1: cy, x2: nx, y2: ny });
        const hit = pieceAt(pieces, nx, ny);

        if (!hit) {
          cx = nx; cy = ny;
          continue;
        }

        const inSide = (dir + 2) % 4;

        if (hit.type === 'cannon') {
          hits.push({ x: nx, y: ny, type: hit.type, owner: hit.owner, destroyed: false, absorbed: true });
          break;
        }

        if (hit.type === 'core') {
          destroyedIds.add(hit.id);
          hits.push({ x: nx, y: ny, type: hit.type, owner: hit.owner, destroyed: true });
          break;
        }

        if (hit.type === 'shield') {
          if (inSide === hit.dir) {
            hits.push({ x: nx, y: ny, type: hit.type, owner: hit.owner, destroyed: false, absorbed: true });
          } else {
            destroyedIds.add(hit.id);
            hits.push({ x: nx, y: ny, type: hit.type, owner: hit.owner, destroyed: true });
          }
          break;
        }

        if (hit.type === 'mirror') {
          if (inSide === hit.dir) {
            dir = (hit.dir + 1) % 4;
            cx = nx; cy = ny;
            continue;
          }
          if (inSide === (hit.dir + 1) % 4) {
            dir = hit.dir;
            cx = nx; cy = ny;
            continue;
          }
          destroyedIds.add(hit.id);
          hits.push({ x: nx, y: ny, type: hit.type, owner: hit.owner, destroyed: true });
          break;
        }

        if (hit.type === 'prism') {
          // Doppelspiegel: unzerstörbar!
          dir = (hit.dir % 2 === 0) ? (inSide ^ 1) : (3 - inSide);
          cx = nx; cy = ny;
          continue;
        }

        if (hit.type === 'splitter') {
          if (inSide === hit.dir) {
            // Spaltet sich in zwei rechtwinklige Strahlen!
            queue.push({ x: nx, y: ny, dir: (hit.dir + 1) % 4 });
            queue.push({ x: nx, y: ny, dir: (hit.dir + 3) % 4 });
            break;
          }
          if (inSide === (hit.dir + 1) % 4 || inSide === (hit.dir + 3) % 4) {
            dir = hit.dir;
            cx = nx; cy = ny;
            continue;
          }
          destroyedIds.add(hit.id);
          hits.push({ x: nx, y: ny, type: hit.type, owner: hit.owner, destroyed: true });
          break;
        }

        break;
      }
    }

    return {
      shooter: shooterSeat,
      segments,
      hits,
      destroyedIds: Array.from(destroyedIds)
    };
  }

  function nextAliveSeat(state, fromSeat) {
    const idx = state.seats.indexOf(fromSeat);
    for (let step = 1; step <= state.seats.length; step++) {
      const s = state.seats[(idx + step) % state.seats.length];
      if (state.alive[s]) return s;
    }
    return fromSeat;
  }

  function apply(state, seat, action) {
    if (state.over || !action || seat !== state.turn) return null;
    const s = clone(state);
    const p = s.pieces.find(x => x.id === Number(action.pieceId));
    if (!p || p.owner !== seat) return null;

    if (action.type === 'rotate') {
      const delta = Number(action.delta) === -1 ? -1 : 1;
      if (p.type === 'cannon') {
        const allowed = CORNERS[s.cornerMap[seat]].dirs;
        p.dir = allowed[0] === p.dir ? allowed[1] : allowed[0];
      } else if (p.type === 'core') {
        return null; // Kern muss nicht gedreht werden
      } else {
        p.dir = (p.dir + delta + 4) % 4;
      }
    } else if (action.type === 'move') {
      const tx = Number(action.x), ty = Number(action.y);
      const legal = legalMovesFor(s, p.id);
      const mv = legal.find(m => m.x === tx && m.y === ty);
      if (!mv) return null;
      if (mv.swap) {
        const other = pieceAt(s.pieces, tx, ty);
        if (!other) return null;
        other.x = p.x; other.y = p.y;
      }
      p.x = tx; p.y = ty;
    } else {
      return null;
    }

    // Automatischer Laserschuss nach dem Zug!
    const shot = fireLaser(s.pieces, seat);
    s.shotSeq = (s.shotSeq || 0) + 1;
    s.lastShot = { shooter: shot.shooter, segments: shot.segments, hits: shot.hits };

    const killedOwners = [];
    if (shot.destroyedIds.length > 0) {
      const deadSet = new Set(shot.destroyedIds);
      s.pieces.forEach(pc => {
        if (deadSet.has(pc.id) && pc.type === 'core') {
          s.alive[pc.owner] = false;
          killedOwners.push(pc.owner);
        }
      });
      s.pieces = s.pieces.filter(pc => !deadSet.has(pc.id));

      // Bei eliminierten Spielern Kanone entfernen; übrige Spiegel bleiben als neutrale Optik stehen!
      if (killedOwners.length > 0) {
        s.pieces = s.pieces.filter(pc => !(killedOwners.includes(pc.owner) && pc.type === 'cannon'));
        s.pieces.forEach(pc => {
          if (killedOwners.includes(pc.owner)) pc.owner = -1;
        });
      }
    }

    const destroyedCount = shot.destroyedIds.length;
    if (killedOwners.length > 0) {
      s.lastEvent = 'Volltreffer! Ein Kern wurde vom Laser zerstört!';
    } else if (destroyedCount > 0) {
      s.lastEvent = destroyedCount === 1
        ? 'Treffer! Eine Optik-Figur wurde zerstört.'
        : ('Treffer! ' + destroyedCount + ' Figuren wurden zerstört.');
    } else if (shot.hits.some(h => h.absorbed)) {
      s.lastEvent = 'Der Laserstrahl wurde von einem Schild abgeblockt.';
    } else {
      s.lastEvent = 'Der Laserstrahl zischt ins Leere.';
    }

    // Sieger prüfen
    const survivors = s.seats.filter(st => s.alive[st]);
    if (survivors.length === 1) {
      s.over = true;
      s.winner = survivors[0];
    } else if (survivors.length === 0) {
      s.over = true;
      s.winner = -1; // Doppel-K.O. durch Strahlteiler!
      s.lastEvent = 'Gleichzeitiges K.O. – Unentschieden!';
    } else {
      s.turn = nextAliveSeat(s, seat);
    }

    return s;
  }

  function drop(state, seat) {
    const s = clone(state);
    if (!s.alive[seat]) return s;
    s.alive[seat] = false;
    s.pieces = s.pieces.filter(pc => !(pc.owner === seat && (pc.type === 'cannon' || pc.type === 'core')));
    s.pieces.forEach(pc => { if (pc.owner === seat) pc.owner = -1; });

    const survivors = s.seats.filter(st => s.alive[st]);
    if (survivors.length <= 1) {
      s.over = true;
      s.winner = survivors.length === 1 ? survivors[0] : -1;
      s.lastEvent = 'Ein Spieler hat das Spiel verlassen.';
    } else if (s.turn === seat) {
      s.turn = nextAliveSeat(s, seat);
    }
    return s;
  }

  const api = {
    SIZE,
    CORNERS,
    newGame,
    legalMovesFor,
    fireLaser,
    apply,
    drop
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  global.PrismEngine = api;
})(typeof window !== 'undefined' ? window : globalThis);
