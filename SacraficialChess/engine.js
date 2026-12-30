/* SacraficialChess – Deterministische Spiel-Engine (9×8-Brett mit rot-grüner Mittelspalte)
 * Wird im Browser (window.SCEngine) und in Node-Tests (module.exports) verwendet.
 */
(function (global) {
  'use strict';

  const WHITE = 'w';
  const BLACK = 'b';
  const ROWS = 8;
  const COLS = 9;
  const MID_COL = 4; // Spalte M (rot-grüne Mittelspalte zwischen d=3 und e=5)
  const FILE_NAMES = ['a', 'b', 'c', 'd', 'M', 'e', 'f', 'g', 'h'];
  const PROMOS = ['q', 'r', 'b', 'n'];

  const LAUNCH_DIRS = [
    [-1, -1], [0, -1], [1, -1],
    [-1,  1], [0,  1], [1,  1]
  ];

  function otherSide(side) {
    return side === WHITE ? BLACK : WHITE;
  }

  function inBounds(r, c) {
    return r >= 0 && r < ROWS && c >= 0 && c < COLS;
  }

  function coordName(r, c) {
    if (!inBounds(r, c)) return '?';
    return FILE_NAMES[c] + String(8 - r);
  }

  function spawnRowFor(side) {
    return side === WHITE ? 6 : 1; // M2 für Weiß (r=6), M7 für Schwarz (r=1)
  }

  function pRowFor(side) {
    return side === WHITE ? 7 : 0; // M1 für Weiß (r=7), M8 für Schwarz (r=0)
  }

  function clonePiece(p) {
    return p ? Object.assign({}, p) : null;
  }

  function cloneBoard(board) {
    return board.map(row => row.map(clonePiece));
  }

  function emptySacrifices() {
    return {
      total: 0,
      nonKing: 0,
      kingSacrificed: false,
      queen: false,
      rook: false,
      knight: false,
      bishopLight: false,
      bishopDark: false,
      origins: []
    };
  }

  function cloneSacrifices(sac) {
    const base = sac || emptySacrifices();
    return {
      total: base.total || 0,
      nonKing: base.nonKing || 0,
      kingSacrificed: !!base.kingSacrificed,
      queen: !!base.queen,
      rook: !!base.rook,
      knight: !!base.knight,
      bishopLight: !!base.bishopLight,
      bishopDark: !!base.bishopDark,
      origins: Array.isArray(base.origins) ? base.origins.slice() : []
    };
  }

  function squareColor(r, c) {
    if (c === MID_COL) return 'mid';
    const adjC = c > MID_COL ? c - 1 : c;
    return (r + adjC) % 2 === 1 ? 'dark' : 'light';
  }

  const QUEEN_SIDE_ORIGINS = ['qs-r', 'qs-n', 'qs-b', 'qs-q'];
  const ALL_NON_PAWN_ORIGINS = ['qs-r', 'qs-n', 'qs-b', 'qs-q', 'ks-b', 'ks-n', 'ks-r'];

  function hasQueenSideSacrifice(state, side) {
    const origins = state && state.sacrifices && state.sacrifices[side] && state.sacrifices[side].origins;
    if (!Array.isArray(origins)) return false;
    return QUEEN_SIDE_ORIGINS.every(o => origins.includes(o));
  }

  function hasAllNonPawnsSacrificed(state, side) {
    const origins = state && state.sacrifices && state.sacrifices[side] && state.sacrifices[side].origins;
    if (!Array.isArray(origins)) return false;
    return ALL_NON_PAWN_ORIGINS.every(o => origins.includes(o));
  }

  function tempKingTotalLifetime(state, side) {
    const nonKing = state && state.sacrifices && state.sacrifices[side] ? (state.sacrifices[side].nonKing || 0) : 0;
    return 5 + nonKing;
  }

  function cloneState(s) {
    return {
      board: cloneBoard(s.board),
      turn: s.turn,
      tokens: { w: s.tokens.w, b: s.tokens.b },
      castling: { wK: s.castling.wK, bK: s.castling.bK },
      enPassant: s.enPassant ? Object.assign({}, s.enPassant) : null,
      sacrifices: s.sacrifices
        ? { w: cloneSacrifices(s.sacrifices.w), b: cloneSacrifices(s.sacrifices.b) }
        : { w: emptySacrifices(), b: emptySacrifices() },
      winner: s.winner,
      reason: s.reason,
      lastMove: s.lastMove ? JSON.parse(JSON.stringify(s.lastMove)) : null,
      events: []
    };
  }

  function newGame() {
    const b = Array.from({ length: ROWS }, () => Array(COLS).fill(null));
    const backOrder = ['r', 'n', 'b', 'q', 'P', 'k', 'b', 'n', 'r'];
    const backOrigins = ['qs-r', 'qs-n', 'qs-b', 'qs-q', null, 'k', 'ks-b', 'ks-n', 'ks-r'];

    for (let c = 0; c < COLS; c++) {
      b[0][c] = backOrigins[c]
        ? { side: BLACK, type: backOrder[c], origin: backOrigins[c] }
        : { side: BLACK, type: backOrder[c] };
      b[7][c] = backOrigins[c]
        ? { side: WHITE, type: backOrder[c], origin: backOrigins[c] }
        : { side: WHITE, type: backOrder[c] };
      if (c !== MID_COL) {
        b[1][c] = { side: BLACK, type: 'p', origin: 'p' };
        b[6][c] = { side: WHITE, type: 'p', origin: 'p' };
      }
    }

    return {
      board: b,
      turn: WHITE,
      tokens: { w: 0, b: 0 },
      castling: { wK: true, bK: true }, // Kurze Rochade e1->g1 / e8->g8 (lange Rochade durch P auf M1/M8 blockiert)
      enPassant: null,
      sacrifices: { w: emptySacrifices(), b: emptySacrifices() },
      winner: null,
      reason: '',
      lastMove: null,
      events: []
    };
  }

  function isKingType(type) {
    return type === 'k' || type === 'tk';
  }

  /* Prüft, ob eine ziehende Figur (movingType, movingSide) ein besetztes Zielfeld `occ` betreten/schlagen darf. */
  function canLandOnOccupied(state, movingSide, movingType, occ) {
    if (!occ) return true;

    // P-Figur: unzerstörbar, aber frisst fast jede Figur, die ihr Feld betritt
    if (occ.type === 'P') {
      if (movingType === 'tq') return false; // Temporäre Dame darf kein P-Feld betreten
      if (movingType === 'tk') {
        // Temporärer König darf eigenes P nicht betreten, gegnerisches P aber schon (sofortiger Tod)
        return occ.side !== movingSide;
      }
      if (movingType === 'pil' || movingType === 'P') return false;
      return true; // Alle normalen Figuren (inkl. eigener König -> Opferung) dürfen P betreten
    }

    // Pillar kann von jeder Figur geschlagen werden (auch von eigenen Figuren)
    if (occ.type === 'pil') {
      return true;
    }

    // Queen-Side-Opfer-Immunität: Temp-König ist gegen gegnerischen König / Temp-König immun
    if (occ.type === 'tk' && occ.side !== movingSide && isKingType(movingType) && state && hasQueenSideSacrifice(state, occ.side)) {
      return false;
    }

    // Sonstige Figuren (inkl. Temporäre Dame, König, Temporärer König): nur gegnerische schlagbar
    return occ.side !== movingSide;
  }

  /* Diagonale Strahlen mit Spiegelung an der rot-grünen Mittelspalte (für Läufer, Dame, Temp-Dame, Temp-König) */
  function addMirroredDiagonalTargets(state, r, c, piece, out) {
    const b = state.board;
    const side = piece.side;
    const pType = piece.type;
    const seen = new Set();

    function pushTarget(tr, tc, mirrored) {
      const key = tr * 16 + tc;
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind: 'move', from: [r, c], to: [tr, tc], mirrored: !!mirrored });
    }

    // Wenn die Figur bereits direkt neben der Mittelspalte (Spalte D=3 oder E=5) steht,
    // kann sie direkt horizontal über M auf die gleiche Reihe gegenüber wechseln (Zug endet dort).
    if (c === 3 && b[r][MID_COL] === null) {
      const dest = b[r][5];
      if (!dest || canLandOnOccupied(state, side, pType, dest)) {
        pushTarget(r, 5, true);
      }
    } else if (c === 5 && b[r][MID_COL] === null) {
      const dest = b[r][3];
      if (!dest || canLandOnOccupied(state, side, pType, dest)) {
        pushTarget(r, 3, true);
      }
    }

    const dirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        if (nc === MID_COL) {
          // Auf der Mittelspalte M darf ein Läufer / eine diagonale Dame nicht auf leeren M2-M7 stehenbleiben,
          // aber P (sofern erlaubt) oder dort stehende schlagbare Figuren/Pillars betreten.
          const occM = b[nr][MID_COL];
          if (occM && canLandOnOccupied(state, side, pType, occM)) {
            pushTarget(nr, MID_COL, false);
          }
          // Diagonale kreuzt M nicht geradlinig weiter (der Seitenwechsel läuft über die Spiegelung D<->E).
          break;
        }

        const occ = b[nr][nc];
        if (!occ) {
          pushTarget(nr, nc, false);

          // Spiegelung beim Erreichen von Spalte D (c=3, aus Richtung links dc=+1) oder Spalte E (c=5, aus Richtung rechts dc=-1)
          if (nc === 3 && dc === 1 && b[nr][MID_COL] === null) {
            const across = b[nr][5];
            if (!across || canLandOnOccupied(state, side, pType, across)) {
              pushTarget(nr, 5, true);
            }
          } else if (nc === 5 && dc === -1 && b[nr][MID_COL] === null) {
            const across = b[nr][3];
            if (!across || canLandOnOccupied(state, side, pType, across)) {
              pushTarget(nr, 3, true);
            }
          }
        } else {
          if (canLandOnOccupied(state, side, pType, occ)) {
            pushTarget(nr, nc, false);
          }
          break;
        }

        nr += dr;
        nc += dc;
      }
    }
  }

  /* Diagonale Strahlen für Dame & Temp-Dame: kein schräges Betreten von M (P1-P8),
   * stattdessen wird M (sofern frei) diagonal übersprungen (z. B. e4 -> d5). */
  function addQueenDiagonalTargets(state, r, c, piece, out) {
    const b = state.board;
    const side = piece.side;
    const pType = piece.type;
    const dirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];

    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        if (nc === MID_COL) {
          if (b[nr][MID_COL] !== null) break;
          nc += dc;
          if (!inBounds(nr, nc)) break;
        }

        const occ = b[nr][nc];
        if (!occ) {
          out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
        } else {
          if (canLandOnOccupied(state, side, pType, occ)) {
            out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
          }
          break;
        }

        nr += dr;
        nc += dc;
      }
    }
  }

  function addOrthogonalTargets(state, r, c, piece, out, existingSet) {
    const b = state.board;
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    for (const [dr, dc] of dirs) {
      let nr = r + dr;
      let nc = c + dc;
      while (inBounds(nr, nc)) {
        const occ = b[nr][nc];
        const key = nr * 16 + nc;
        if (!occ) {
          if (!existingSet || !existingSet.has(key)) {
            if (existingSet) existingSet.add(key);
            out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
          }
        } else {
          if (canLandOnOccupied(state, piece.side, piece.type, occ)) {
            if (!existingSet || !existingSet.has(key)) {
              if (existingSet) existingSet.add(key);
              out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
            }
          }
          break;
        }
        nr += dr;
        nc += dc;
      }
    }
  }

  /* Alle legalen Züge / Aktionen einer einzelnen Figur auf (r, c) */
  function movesForSquare(state, r, c) {
    if (!inBounds(r, c) || state.winner) return [];
    const p = state.board[r][c];
    if (!p || p.side !== state.turn) return [];
    if (p.type === 'P') return []; // P-Figur kann sich nicht bewegen

    const b = state.board;
    const side = p.side;
    const out = [];

    // Pillar: kann in 6 Richtungen (wie Dame, außer vertikal auf M) weggeschickt werden
    if (p.type === 'pil') {
      for (const [dr, dc] of LAUNCH_DIRS) {
        const nr = r + dr;
        const nc = c + dc;
        if (inBounds(nr, nc)) {
          out.push({ kind: 'launch', from: [r, c], to: [nr, nc], dir: [dr, dc] });
        }
      }
      return out;
    }

    if (p.type === 'p') {
      const dr = side === WHITE ? -1 : 1;
      const startRow = side === WHITE ? 6 : 1;
      const promoRow = side === WHITE ? 0 : 7;
      const nr = r + dr;
      const sac = (state.sacrifices && state.sacrifices[side]) || emptySacrifices();
      const seen = new Set();

      const pushPawnMove = (tr, tc, extra) => {
        const key = tr * 16 + tc;
        if (seen.has(key)) return;
        seen.add(key);
        // Hinweis: Auf (0,4) und (7,4) steht immer P -> dort wird der Bauer sofort von P geschlagen (keine Umwandlung)
        if (tr === promoRow && tc !== MID_COL) {
          for (const pr of PROMOS) {
            out.push(Object.assign({ kind: 'move', from: [r, c], to: [tr, tc], promo: pr }, extra || {}));
          }
        } else {
          out.push(Object.assign({ kind: 'move', from: [r, c], to: [tr, tc] }, extra || {}));
        }
      };

      if (inBounds(nr, c) && !b[nr][c]) {
        pushPawnMove(nr, c);
      }
      const nr2 = r + 2 * dr;
      if (r === startRow && inBounds(nr2, c) && !b[nr2][c]) {
        const midOcc = b[nr][c];
        if (!midOcc || (sac.knight && midOcc.type !== 'P')) {
          pushPawnMove(nr2, c, { doublePush: true });
        }
      }

      for (const dc of [-1, 1]) {
        const nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const occ = b[nr][nc];
        if (occ && canLandOnOccupied(state, side, 'p', occ)) {
          pushPawnMove(nr, nc);
        } else if (!occ && state.enPassant && state.enPassant.r === nr && state.enPassant.c === nc && state.enPassant.side !== side) {
          pushPawnMove(nr, nc, { ep: true });
        }
      }

      // Geopferter Turm: Schlagen direkt vor und direkt hinter dem Bauern
      if (sac.rook) {
        for (const tr of [r + dr, r - dr]) {
          if (!inBounds(tr, c)) continue;
          const occ = b[tr][c];
          if (occ && canLandOnOccupied(state, side, 'p', occ)) {
            pushPawnMove(tr, c);
          }
        }
      }

      // Geopferter Läufer: Diagonal schräg rückwärts schlagen auf der Feldfarbe des geopferten Läufers
      if (sac.bishopLight || sac.bishopDark) {
        const backR = r - dr;
        for (const dc of [-1, 1]) {
          const tc = c + dc;
          if (!inBounds(backR, tc)) continue;
          const occ = b[backR][tc];
          if (occ && canLandOnOccupied(state, side, 'p', occ)) {
            const col = tc !== MID_COL ? squareColor(backR, tc) : (c !== MID_COL ? squareColor(r, c) : 'any');
            const colorOk = (col === 'light' && sac.bishopLight) ||
                            (col === 'dark' && sac.bishopDark) ||
                            (col === 'any' && (sac.bishopLight || sac.bishopDark));
            if (colorOk) {
              pushPawnMove(backR, tc);
            }
          }
        }
      }

      // Geopferte Dame: Bis zu 3 Felder weit auf freie Felder in alle 8 Richtungen (inkl. M-Spiegelung)
      // Geopferter Ritter: Darf dabei über Figuren (außer P) hinwegspringen, ohne sie zu schlagen
      if (sac.queen) {
        const orthoDirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [odr, odc] of orthoDirs) {
          for (let step = 1; step <= 3; step++) {
            const tr = r + odr * step;
            const tc = c + odc * step;
            if (!inBounds(tr, tc)) break;
            const occ = b[tr][tc];
            if (!occ) {
              pushPawnMove(tr, tc);
            } else {
              if (!sac.knight || occ.type === 'P') break;
            }
          }
        }

        const diagDirs = [[-1, -1], [-1, 1], [1, -1], [1, 1]];
        for (const [ddr, ddc] of diagDirs) {
          let tr = r;
          let tc = c;
          for (let step = 1; step <= 3; step++) {
            tr += ddr;
            tc += ddc;
            if (tc === MID_COL) {
              if (!inBounds(tr, tc)) break;
              const midOcc = b[tr][MID_COL];
              if (midOcc && (!sac.knight || midOcc.type === 'P')) break;
              tc += ddc;
            }
            if (!inBounds(tr, tc)) break;
            const occ = b[tr][tc];
            if (!occ) {
              pushPawnMove(tr, tc);
            } else {
              if (!sac.knight || occ.type === 'P') break;
            }
          }
        }
      }

      return out;
    }

    if (p.type === 'n') {
      const jumps = [[-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1]];
      for (const [dr, dc] of jumps) {
        const nr = r + dr, nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const occ = b[nr][nc];
        if (!occ || canLandOnOccupied(state, side, 'n', occ)) {
          out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
        }
      }
      return out;
    }

    if (p.type === 'b') {
      addMirroredDiagonalTargets(state, r, c, p, out);
      return out;
    }

    if (p.type === 'r') {
      addOrthogonalTargets(state, r, c, p, out, null);
      return out;
    }

    if (p.type === 'q' || p.type === 'tq') {
      addQueenDiagonalTargets(state, r, c, p, out);
      const seen = new Set(out.map(m => m.to[0] * 16 + m.to[1]));
      addOrthogonalTargets(state, r, c, p, out, seen);
      return out;
    }

    if (p.type === 'k') {
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          if (!dr && !dc) continue;
          const nr = r + dr, nc = c + dc;
          if (!inBounds(nr, nc)) continue;
          const occ = b[nr][nc];
          if (!occ || canLandOnOccupied(state, side, 'k', occ)) {
            out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
          }
        }
      }
      // Kurze Rochade (e1->g1 bzw. e8->g8); kein Schachgebot in SacraficialChess
      const homeR = side === WHITE ? 7 : 0;
      const canK = side === WHITE ? state.castling.wK : state.castling.bK;
      if (canK && r === homeR && c === 5) {
        const rook = b[homeR][8];
        if (rook && rook.side === side && rook.type === 'r' && !b[homeR][6] && !b[homeR][7]) {
          out.push({ kind: 'move', from: [homeR, 5], to: [homeR, 7], castle: 'K' });
        }
      }
      return out;
    }

    if (p.type === 'tk') {
      // Temporärer König: vereint Dame (inkl. Spiegelung) + Springer + 1-Feld-Königsschritt (auch auf leere M-Felder)
      addMirroredDiagonalTargets(state, r, c, p, out);
      const seen = new Set(out.map(m => m.to[0] * 16 + m.to[1]));
      addOrthogonalTargets(state, r, c, p, out, seen);

      const extraOffsets = [
        [-2, -1], [-2, 1], [-1, -2], [-1, 2], [1, -2], [1, 2], [2, -1], [2, 1],
        [-1, -1], [-1, 1], [1, -1], [1, 1], [-1, 0], [1, 0], [0, -1], [0, 1]
      ];
      for (const [dr, dc] of extraOffsets) {
        const nr = r + dr, nc = c + dc;
        if (!inBounds(nr, nc)) continue;
        const key = nr * 16 + nc;
        if (seen.has(key)) continue;
        const occ = b[nr][nc];
        if (!occ || canLandOnOccupied(state, side, 'tk', occ)) {
          seen.add(key);
          out.push({ kind: 'move', from: [r, c], to: [nr, nc] });
        }
      }
      if (hasAllNonPawnsSacrificed(state, side)) {
        for (let tr = 0; tr < ROWS; tr++) {
          for (let tc = 0; tc < COLS; tc++) {
            const key = tr * 16 + tc;
            if (seen.has(key)) continue;
            if (!b[tr][tc]) {
              seen.add(key);
              out.push({ kind: 'move', from: [r, c], to: [tr, tc], teleport: true });
            }
          }
        }
      }
      return out;
    }

    return out;
  }

  /* Prüft, ob der aktuelle Spieler einen Token einlösen darf */
  function canRedeemToken(state, side) {
    const s = side || state.turn;
    if (state.winner || s !== state.turn) return false;
    if ((state.tokens[s] || 0) < 1) return false;
    const sr = spawnRowFor(s);
    const occ = state.board[sr][MID_COL];
    // Blockiert wie ein Schachgebot, wenn eine Variante des eigenen Königs direkt vor P steht
    if (occ && occ.side === s && isKingType(occ.type)) return false;
    return true;
  }

  function legalMoves(state) {
    if (!state || state.winner) return [];
    const out = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = state.board[r][c];
        if (p && p.side === state.turn) {
          const ms = movesForSquare(state, r, c);
          for (let i = 0; i < ms.length; i++) out.push(ms[i]);
        }
      }
    }
    if (canRedeemToken(state, state.turn)) {
      out.push({ kind: 'token', choice: 'tq' });
      out.push({ kind: 'token', choice: 'pil' });
    }
    return out;
  }

  /* Simuliert den unaufhaltsamen Flug eines weggeschickten Pillars (exakt 3 Abpraller, beim 4. Wandkontakt Auflösung).
   * Mutiert `next.board` und gibt Flugpfad, Treffer und ggf. sofortigen Königstreffer zurück.
   */
  function executePillarFlight(next, startR, startC, dr, dc, ownerSide) {
    const b = next.board;
    b[startR][startC] = null;

    const halfRight = dc > 0; // Bleibt auf seiner Hälfte (rechts: e..h, links: a..d), da M eine Wand ist
    let r = startR;
    let c = startC;
    let vr = dr;
    let vc = dc;
    let wallContacts = 0;
    let guard = 0;

    const path = [{ r, c, type: 'start' }];
    const captures = [];

    while (wallContacts < 4 && guard < 80) {
      guard++;
      const nr = r + vr;
      const nc = c + vc;

      const hitH = nr < 0 || nr >= ROWS;
      const hitV = halfRight ? (nc <= MID_COL || nc >= COLS) : (nc < 0 || nc >= MID_COL);

      if (hitH || hitV) {
        wallContacts++;
        if (hitH) vr = -vr;
        if (hitV) vc = -vc;
        path.push({ r, c, type: wallContacts >= 4 ? 'dissolve' : 'bounce', wallContacts });
        if (wallContacts >= 4) break;
        continue;
      }

      const occ = b[nr][nc];
      // Temporäre Dame gilt als 1x1-Wand (nicht schlagbar durch Pillar)
      if (occ && occ.type === 'tq') {
        wallContacts++;
        if (vr !== 0 && vc !== 0) {
          // Diagonaler Treffer auf Temporäre Dame: kehrt um, zählt als 1 Wandkontakt
          vr = -vr;
          vc = -vc;
        } else if (vr !== 0) {
          vr = -vr;
        } else {
          vc = -vc;
        }
        path.push({ r, c, bounceOff: [nr, nc], type: wallContacts >= 4 ? 'dissolve' : 'bounce', wallContacts });
        if (wallContacts >= 4) break;
        continue;
      }

      // Sicherheitscheck: P-Figuren stehen auf M1/M8 (bereits durch hitV abgedeckt)
      if (occ && occ.type === 'P') {
        wallContacts++;
        vc = -vc;
        path.push({ r, c, type: wallContacts >= 4 ? 'dissolve' : 'bounce', wallContacts });
        if (wallContacts >= 4) break;
        continue;
      }

      // Feld betreten
      r = nr;
      c = nc;

      if (occ) {
        b[r][c] = null;
        captures.push({ r, c, piece: occ });
        path.push({ r, c, type: 'capture', piece: occ });

        // Sofortiges Spielende beim ersten getroffenen König / Temporären König
        if (isKingType(occ.type)) {
          if (occ.side !== ownerSide) {
            next.winner = ownerSide;
            next.reason = 'Ein losgeschickter Pillar hat den gegnerischen König zerschmettert!';
          } else {
            next.winner = otherSide(ownerSide);
            next.reason = 'Der eigene Pillar hat den eigenen König getroffen!';
          }
          break;
        }
      } else {
        path.push({ r, c, type: 'step' });
      }
    }

    return { path, captures, wallContacts };
  }

  /* Vorschau der Flugbahn für die UI (ohne State zu verändern) */
  function previewPillarFlight(state, startR, startC, dr, dc) {
    const copy = cloneState(state);
    const p = copy.board[startR] && copy.board[startR][startC];
    const side = p ? p.side : state.turn;
    return executePillarFlight(copy, startR, startC, dr, dc, side);
  }

  /* Automatischer 1-Feld-Vorwärtsschritt aller Pillars von `side` zu Beginn ihres Zuges */
  function advancePillarsAtTurnStart(next, side) {
    if (next.winner) return;
    const b = next.board;
    const dr = side === WHITE ? -1 : 1;

    // Von vorne nach hinten sortieren, damit hintere Pillars frei nachrücken können
    const rows = [];
    if (side === WHITE) {
      for (let r = 0; r < ROWS; r++) {
        const p = b[r][MID_COL];
        if (p && p.type === 'pil' && p.side === WHITE) rows.push(r);
      }
    } else {
      for (let r = ROWS - 1; r >= 0; r--) {
        const p = b[r][MID_COL];
        if (p && p.type === 'pil' && p.side === BLACK) rows.push(r);
      }
    }

    for (const r of rows) {
      const pil = b[r][MID_COL];
      if (!pil || pil.type !== 'pil' || pil.side !== side) continue;
      const nr = r + dr;

      if (!inBounds(nr, MID_COL)) {
        b[r][MID_COL] = null;
        next.events.push({ type: 'pillar-blocked-destroy', side, from: [r, MID_COL] });
        continue;
      }

      const occ = b[nr][MID_COL];
      if (!occ) {
        b[nr][MID_COL] = pil;
        b[r][MID_COL] = null;
        next.events.push({ type: 'pillar-step', side, from: [r, MID_COL], to: [nr, MID_COL] });
      } else if (occ.type === 'P' || occ.type === 'tq') {
        // Kann automatische Bewegung auf M nicht durchführen -> Pillar wird zerstört
        b[r][MID_COL] = null;
        next.events.push({ type: 'pillar-blocked-destroy', side, from: [r, MID_COL], blocker: occ.type });
      } else {
        // Schlägt die Figur und verschwindet dabei selbst
        b[r][MID_COL] = null;
        b[nr][MID_COL] = null;
        next.events.push({ type: 'pillar-auto-capture', side, from: [r, MID_COL], to: [nr, MID_COL], captured: occ });

        if (isKingType(occ.type)) {
          if (occ.side !== side) {
            next.winner = side;
            next.reason = 'Ein vorrückender Pillar hat den gegnerischen König geschlagen!';
          } else {
            next.winner = otherSide(side);
            next.reason = 'Ein vorrückender Pillar hat den eigenen König geschlagen!';
          }
          return;
        }
      }
    }
  }

  /* Aktualisiert Timer von Temporären Königen am Ende des Zuges von `justMovedSide` */
  function tickTemporaryPiecesAtTurnEnd(next, justMovedSide, spawnedTempKingSide) {
    if (next.winner) return;
    const b = next.board;

    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const p = b[r][c];
        if (!p) continue;

        if (p.type === 'tk' && p.side === justMovedSide) {
          if (spawnedTempKingSide === justMovedSide) {
            // Gerade erst in diesem Zug geopfert (eigene Züge beginnen ab dem nächsten eigenen Zug)
            continue;
          }
          p.ownTurnsLeft = (typeof p.ownTurnsLeft === 'number' ? p.ownTurnsLeft : 5) - 1;
          if (p.ownTurnsLeft <= 0) {
            b[r][c] = null;
            next.events.push({ type: 'tk-expired', side: p.side, at: [r, c] });
            next.winner = otherSide(p.side);
            next.reason = (p.side === WHITE ? 'Weiß' : 'Schwarz') + ' konnte den Gegner nicht innerhalb der Lebenszeit des Temporären Königs besiegen!';
            return;
          }
        }
      }
    }
  }

  function formatMoveNotation(stateBefore, action, resultState) {
    if (action.kind === 'token') {
      const sr = spawnRowFor(stateBefore.turn);
      return action.choice === 'tq'
        ? 'Token → Temp-Dame (' + coordName(sr, MID_COL) + ')'
        : 'Token → Pillar (' + coordName(sr, MID_COL) + ')';
    }
    if (action.kind === 'launch') {
      return 'Pillar ' + coordName(action.from[0], action.from[1]) + ' ⇒ ' + coordName(action.to[0], action.to[1]);
    }
    if (action.castle === 'K') {
      return '0-0';
    }
    const p = stateBefore.board[action.from[0]][action.from[1]];
    const target = stateBefore.board[action.to[0]][action.to[1]];
    const symMap = { p: '', n: 'S', b: 'L', r: 'T', q: 'D', k: 'K', tq: 'D*', tk: 'K*' };
    const sym = p ? (symMap[p.type] ?? '') : '';
    const sep = (target || action.ep) ? '×' : '–';
    const promoStr = action.promo ? '=' + ({ q: 'D', r: 'T', b: 'L', n: 'S' }[action.promo] || 'D') : '';
    if (target && target.type === 'P') {
      if (p && p.type === 'k' && p.side === target.side) {
        return 'K-Opfer! ' + coordName(action.from[0], action.from[1]) + '→P(' + coordName(action.to[0], action.to[1]) + ')';
      }
      return sym + coordName(action.from[0], action.from[1]) + '→P(' + coordName(action.to[0], action.to[1]) + ')';
    }
    return sym + coordName(action.from[0], action.from[1]) + sep + coordName(action.to[0], action.to[1]) + promoStr;
  }

  function sameAction(a, b) {
    if (!a || !b || a.kind !== b.kind) return false;
    if (a.kind === 'token') return a.choice === b.choice;
    if (a.kind === 'launch') {
      return a.from[0] === b.from[0] && a.from[1] === b.from[1] &&
             a.dir[0] === b.dir[0] && a.dir[1] === b.dir[1];
    }
    if (a.kind === 'move') {
      return a.from[0] === b.from[0] && a.from[1] === b.from[1] &&
             a.to[0] === b.to[0] && a.to[1] === b.to[1] &&
             (a.promo || null) === (b.promo || null);
    }
    return false;
  }

  /* Wendet eine Aktion deterministisch auf `state` an. Gibt neuen State oder `null` (falls illegal) zurück. */
  function applyMove(state, rawAction) {
    if (!state || state.winner || !rawAction) return null;

    // Normalisiere Kurzform { from, to, promo } -> { kind: 'move', ... }
    const norm = Object.assign({}, rawAction);
    if (!norm.kind) norm.kind = 'move';

    const allLegal = legalMoves(state);
    const matched = allLegal.find(m => sameAction(m, norm));
    if (!matched) return null;

    const side = state.turn;
    const opp = otherSide(side);
    const next = cloneState(state);
    const b = next.board;

    next.enPassant = null;
    let spawnedTempKingSide = null;

    if (matched.kind === 'token') {
      next.tokens[side] -= 1;
      const sr = spawnRowFor(side);
      const prevOcc = b[sr][MID_COL];

      if (matched.choice === 'tq') {
        b[sr][MID_COL] = { side, type: 'tq', movesLeft: 4 };
      } else {
        b[sr][MID_COL] = { side, type: 'pil' };
      }

      next.events.push({ type: 'token-spawn', side, choice: matched.choice, at: [sr, MID_COL], crushed: prevOcc || null });

      if (prevOcc && isKingType(prevOcc.type)) {
        next.winner = prevOcc.side === opp ? side : opp;
        next.reason = 'Der gegnerische König wurde beim Beschwören auf ' + coordName(sr, MID_COL) + ' vernichtet!';
      }

      next.lastMove = {
        kind: 'token',
        side,
        choice: matched.choice,
        to: [sr, MID_COL],
        notation: formatMoveNotation(state, matched, next)
      };
    } else if (matched.kind === 'launch') {
      const [fr, fc] = matched.from;
      const [dr, dc] = matched.dir;
      const flight = executePillarFlight(next, fr, fc, dr, dc, side);
      next.events.push({ type: 'pillar-flight', side, from: [fr, fc], dir: [dr, dc], flight });
      next.lastMove = {
        kind: 'launch',
        side,
        from: [fr, fc],
        to: matched.to.slice(),
        dir: [dr, dc],
        flight,
        notation: formatMoveNotation(state, matched, next)
      };
    } else if (matched.kind === 'move') {
      const [fr, fc] = matched.from;
      const [tr, tc] = matched.to;
      const moving = clonePiece(b[fr][fc]);
      const target = clonePiece(b[tr][tc]);

      b[fr][fc] = null;

      // Rochaderechte aktualisieren
      if (moving.type === 'k') {
        if (side === WHITE) next.castling.wK = false;
        else next.castling.bK = false;
      }
      if (moving.type === 'r') {
        if (fr === 7 && fc === 8) next.castling.wK = false;
        if (fr === 0 && fc === 8) next.castling.bK = false;
      }
      if (tr === 7 && tc === 8) next.castling.wK = false;
      if (tr === 0 && tc === 8) next.castling.bK = false;

      if (matched.castle === 'K') {
        // König e->g (5->7), Turm h->f (8->6)
        b[tr][7] = moving;
        b[tr][6] = b[tr][8];
        b[tr][8] = null;
      } else if (target && target.type === 'P') {
        // Ziel ist eine P-Figur (auf M1 oder M8) – P bleibt immer unverändert stehen!
        const pOwner = target.side;

        if (moving.side === pOwner) {
          const sac = next.sacrifices[side];
          sac.total += 1;

          if (moving.type === 'k') {
            // KÖNIG-OPFERUNG: Eigener König in eigene P-Figur
            sac.kingSacrificed = true;
            if (sac.total >= 16) {
              next.winner = side;
              next.reason = (side === WHITE ? 'Weiß' : 'Schwarz') + ' hat alle 16 eigenen Figuren inkl. König geopfert und gewinnt automatisch!';
              next.events.push({ type: 'all-sacrificed-win', side });
            } else {
              const sr = spawnRowFor(side);
              const crushed = b[sr][MID_COL];
              const lifetime = 5 + sac.nonKing;
              b[sr][MID_COL] = { side, type: 'tk', ownTurnsLeft: lifetime };
              spawnedTempKingSide = side;
              next.events.push({ type: 'king-sacrifice', side, at: [sr, MID_COL], ownTurnsLeft: lifetime, crushed: crushed || null });

              if (crushed && isKingType(crushed.type) && crushed.side !== side) {
                next.winner = side;
                next.reason = 'Der erschaffene Temporäre König hat den gegnerischen König auf ' + coordName(sr, MID_COL) + ' zerschmettert!';
              }
            }
          } else {
            // Eigene Nicht-Königs-Figur in eigene P-Figur -> +1 Token & Opfer-Buffs
            next.tokens[pOwner] += 1;
            next.events.push({ type: 'p-capture', pOwner, sacrificed: moving, at: [tr, tc] });

            sac.nonKing += 1;
            if (moving.type === 'q') sac.queen = true;
            else if (moving.type === 'r') sac.rook = true;
            else if (moving.type === 'n') sac.knight = true;
            else if (moving.type === 'b') {
              const sqCol = squareColor(fr, fc);
              if (sqCol === 'light') sac.bishopLight = true;
              else if (sqCol === 'dark') sac.bishopDark = true;
              else if (moving.origin === 'qs-b') sac.bishopDark = true;
              else sac.bishopLight = true;
            }

            if (moving.origin && moving.origin !== 'p' && moving.origin !== 'k' && !sac.origins.includes(moving.origin)) {
              sac.origins.push(moving.origin);
            }

            // Aktiver eigener Temporärer König erhält sofort +1 Zug Lebenszeit
            for (let kr = 0; kr < ROWS; kr++) {
              for (let kc = 0; kc < COLS; kc++) {
                const kp = b[kr][kc];
                if (kp && kp.type === 'tk' && kp.side === side) {
                  kp.ownTurnsLeft = (typeof kp.ownTurnsLeft === 'number' ? kp.ownTurnsLeft : 5) + 1;
                }
              }
            }

            if (isKingType(moving.type)) {
              // Temporärer König lief in eigene P-Figur? (eigentlich durch canLandOnOccupied verboten)
              next.winner = otherSide(moving.side);
              next.reason = (moving.side === WHITE ? 'Weißer' : 'Schwarzer') + ' König wurde von der P-Figur verschlungen!';
            } else if (sac.total >= 16) {
              next.winner = side;
              next.reason = (side === WHITE ? 'Weiß' : 'Schwarz') + ' hat alle 16 eigenen Figuren inkl. König geopfert und gewinnt automatisch!';
              next.events.push({ type: 'all-sacrificed-win', side });
            }
          }
        } else {
          // Gegnerische Figur betritt P-Figur -> Besitzer der P-Figur bekommt +1 Token (zählt nicht als eigenes Opfer)
          next.tokens[pOwner] += 1;
          next.events.push({ type: 'p-capture', pOwner, sacrificed: moving, at: [tr, tc] });

          if (isKingType(moving.type)) {
            // König / Temporärer König lief in die gegnerische P-Figur
            next.winner = otherSide(moving.side);
            next.reason = (moving.side === WHITE ? 'Weißer' : 'Schwarzer') + ' König wurde von der gegnerischen P-Figur verschlungen!';
          }
        }
      } else {
        // Regulärer Zug oder Schlagen
        if (matched.ep && state.enPassant) {
          b[state.enPassant.pawnR][state.enPassant.pawnC] = null;
        }
        if (matched.promo) {
          moving.type = matched.promo;
        }
        b[tr][tc] = moving;

        if (matched.doublePush) {
          const dr = side === WHITE ? -1 : 1;
          next.enPassant = { r: fr + dr, c: fc, pawnR: tr, pawnC: tc, side };
        }

        if (target && isKingType(target.type)) {
          next.winner = side;
          next.reason = (target.type === 'tk' ? 'Temporärer König' : 'König') + ' wurde auf ' + coordName(tr, tc) + ' geschlagen!';
        }

        if (moving.type === 'tq') {
          moving.movesLeft = (typeof moving.movesLeft === 'number' ? moving.movesLeft : 4) - 1;
          if (moving.movesLeft <= 0 && b[tr][tc] === moving) {
            b[tr][tc] = null;
            next.events.push({ type: 'tq-expired', side: moving.side, at: [tr, tc] });
          }
        }
      }

      next.lastMove = {
        kind: 'move',
        side,
        from: [fr, fc],
        to: [tr, tc],
        promo: matched.promo || null,
        mirrored: !!matched.mirrored,
        notation: formatMoveNotation(state, matched, next)
      };
    }

    // Ende des Zuges: eigenen Temporären König herunterzählen
    tickTemporaryPiecesAtTurnEnd(next, side, spawnedTempKingSide);

    // Zugwechsel & automatischer 1-Feld-Vorwärtsschritt der Pillars des nächsten Spielers
    if (!next.winner) {
      next.turn = opp;
      advancePillarsAtTurnStart(next, opp);
    }

    if (!next.winner && legalMoves(next).length === 0) {
      next.winner = 'draw';
      next.reason = 'Keine legalen Züge mehr verfügbar.';
    }

    return next;
  }

  const API = {
    WHITE,
    BLACK,
    ROWS,
    COLS,
    MID_COL,
    FILE_NAMES,
    LAUNCH_DIRS,
    otherSide,
    inBounds,
    coordName,
    spawnRowFor,
    pRowFor,
    isKingType,
    squareColor,
    hasQueenSideSacrifice,
    hasAllNonPawnsSacrificed,
    tempKingTotalLifetime,
    newGame,
    cloneState,
    movesForSquare,
    canRedeemToken,
    legalMoves,
    previewPillarFlight,
    applyMove
  };

  global.SCEngine = API;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof window !== 'undefined' ? window : globalThis);
