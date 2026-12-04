/* 3-Man Chess – Deterministische Spiel-Engine
 *
 * Brettgeometrie:
 *   - 6 konzentrische Ringe (r = 0..5, wobei r = 0 der äußerste Rang 1 und r = 5 der innerste Rang 6 ist)
 *   - 24 radiale Linien / Files (f = 0..23):
 *       Spieler 0 (Weiß):    f = 0..7   (A1..H6)
 *       Spieler 1 (Grau):    f = 8..15  (I1..P6)
 *       Spieler 2 (Schwarz): f = 16..23 (Q1..X6)
 *   - Zugreihenfolge im Uhrzeigersinn: Weiß (0) -> Grau (1) -> Schwarz (2)
 *   - Gräben (Moats) auf r = 0 zwischen (7|8), (15|16), (23|0)
 *   - Bäche (Creeks) auf r = 1 und r = 2 zwischen (7|8), (15|16), (23|0)
 */
(function (global) {
  'use strict';

  const RANKS = 6;
  const FILES = 24;
  const PLAYERS = [0, 1, 2]; // 0 = Weiß, 1 = Grau, 2 = Schwarz
  const PLAYER_NAMES = ['Weiß', 'Grau', 'Schwarz'];
  const FILE_LETTERS = 'ABCDEFGHJKLMNOPQRSTUVWX'; // 24 eindeutige Buchstaben (ohne I oder mit I? Standard 3-Man-Chess nutzt A-X)
  const FILE_LABELS = 'ABCDEFGHIJKLMNOPQRSTUVWX';

  // Graben-Grenzen: index 0 = zwischen 7|8 (Weiß/Grau), 1 = 15|16 (Grau/Schwarz), 2 = 23|0 (Schwarz/Weiß)
  const MOAT_PAIRS = [
    [7, 8],
    [15, 16],
    [23, 0]
  ];

  function mod24(f) {
    return ((f % FILES) + FILES) % FILES;
  }

  function sqKey(r, f) {
    return r * FILES + f;
  }

  function coordLabel(r, f) {
    return FILE_LABELS[f] + (r + 1);
  }

  function pieceLetter(type) {
    switch (type) {
      case 'k': return 'K';
      case 'q': return 'D';
      case 'r': return 'T';
      case 'b': return 'L';
      case 'n': return 'S';
      default: return '';
    }
  }

  function clonePiece(p) {
    return p ? {
      owner: p.owner,
      type: p.type,
      moved: !!p.moved,
      crossedCenter: !!p.crossedCenter
    } : null;
  }

  function cloneState(s) {
    return {
      board: s.board.map(row => row.map(clonePiece)),
      turn: s.turn,
      eliminated: s.eliminated.slice(),
      moatsBridged: s.moatsBridged.slice(),
      outerVacated: s.outerVacated.slice(),
      enPassant: s.enPassant ? Object.assign({}, s.enPassant) : null,
      halfmoveClock: s.halfmoveClock,
      fullmoveNumber: s.fullmoveNumber,
      winner: s.winner,
      draw: s.draw,
      endReason: s.endReason,
      inCheck: s.inCheck.slice(),
      lastMove: s.lastMove ? Object.assign({}, s.lastMove) : null,
      moveHistory: s.moveHistory.slice()
    };
  }

  function newGame() {
    const board = Array.from({ length: RANKS }, () => Array(FILES).fill(null));
    const backRank = ['r', 'n', 'b', 'q', 'k', 'b', 'n', 'r'];

    for (let owner = 0; owner < 3; owner++) {
      const base = owner * 8;
      for (let i = 0; i < 8; i++) {
        board[0][base + i] = { owner, type: backRank[i], moved: false, crossedCenter: false };
        board[1][base + i] = { owner, type: 'p', moved: false, crossedCenter: false };
      }
    }

    return {
      board,
      turn: 0,
      eliminated: [false, false, false],
      moatsBridged: [false, false, false], // 0:(7|8), 1:(15|16), 2:(23|0)
      outerVacated: [false, false, false],
      enPassant: null, // { r, f, targetR, targetF, owner }
      halfmoveClock: 0,
      fullmoveNumber: 1,
      winner: null,
      draw: false,
      endReason: '',
      inCheck: [false, false, false],
      lastMove: null,
      moveHistory: []
    };
  }

  // Prüft, ob zwischen zwei benachbarten Files f1 und f2 ein Graben/Bach liegt
  function boundaryIndex(f1, f2) {
    const a = mod24(f1);
    const b = mod24(f2);
    for (let i = 0; i < 3; i++) {
      const [m1, m2] = MOAT_PAIRS[i];
      if ((a === m1 && b === m2) || (a === m2 && b === m1)) return i;
    }
    return -1;
  }

  // Prüft, ob ein einfacher Schritt von (r1,f1) nach (r2,f2) einen Graben berührt/kreuzt
  // Rückgabe: { blocked: bool, crossedBridgedMoat: bool, moatIdx: int }
  function checkMoatStep(state, r1, f1, r2, f2) {
    const bIdx = boundaryIndex(f1, f2);
    if (bIdx === -1) return { blocked: false, crossedBridgedMoat: false, moatIdx: -1 };
    // Graben liegt nur auf Rang 1 (r = 0), also wenn mindestens eines der Felder auf r = 0 liegt
    if (r1 === 0 || r2 === 0) {
      if (!state.moatsBridged[bIdx]) {
        return { blocked: true, crossedBridgedMoat: false, moatIdx: bIdx };
      }
      return { blocked: false, crossedBridgedMoat: true, moatIdx: bIdx };
    }
    return { blocked: false, crossedBridgedMoat: false, moatIdx: -1 };
  }

  // Prüft, ob ein diagonaler Bauernschritt einen Bach (Creek) auf r=1 oder r=2 kreuzt
  function crossesCreek(r1, f1, r2, f2) {
    const bIdx = boundaryIndex(f1, f2);
    if (bIdx === -1) return false;
    // Bäche liegen zwischen Segmenten auf Rang 2 und Rang 3 (r = 1 und r = 2)
    return (r1 === 1 || r1 === 2) && (r2 === 1 || r2 === 2);
  }

  // Berechnet einen einzelnen orthogonalen Schritt
  // dir: 'out' (dr=-1), 'in' (dr=+1), 'cw' (df=+1), 'ccw' (df=-1)
  function stepOrtho(r, f, dir) {
    if (dir === 'cw') return { r, f: mod24(f + 1), dir: 'cw' };
    if (dir === 'ccw') return { r, f: mod24(f - 1), dir: 'ccw' };
    if (dir === 'out') {
      if (r === 0) return null;
      return { r: r - 1, f, dir: 'out' };
    }
    if (dir === 'in') {
      if (r < RANKS - 1) return { r: r + 1, f, dir: 'in' };
      // Durch das Zentrum auf die gegenüberliegende Seite, ab dort geht es wieder nach außen ('out')
      return { r: RANKS - 1, f: mod24(f + 12), dir: 'out', crossedCenter: true };
    }
    return null;
  }

  // Berechnet einen einzelnen diagonalen Schritt
  // drDir: 'in' | 'out', dfDir: 1 | -1
  function stepDiag(r, f, drDir, dfDir) {
    if (drDir === 'out') {
      if (r === 0) return null;
      return { r: r - 1, f: mod24(f + dfDir), drDir: 'out', dfDir };
    }
    // drDir === 'in'
    if (r < RANKS - 1) {
      return { r: r + 1, f: mod24(f + dfDir), drDir: 'in', dfDir };
    }
    // Durch das Zentrum auf einer Rosetten-Diagonale:
    // dfDir = +1 -> (f + 10) % 24, dfDir = -1 -> (f + 14) % 24; danach geht es nach außen ('out')
    const nextF = dfDir === 1 ? mod24(f + 10) : mod24(f + 14);
    return { r: RANKS - 1, f: nextF, drDir: 'out', dfDir, crossedCenter: true };
  }

  // Generiert Pseudo-Züge einer Figur (ohne Selbstschach-Prüfung)
  // forAttackCheck: wenn true, werden Graben-Kreuzungen komplett ausgeschlossen (kein Schach über/durch Gräben)
  function getPseudoMoves(state, r, f, forAttackCheck) {
    const piece = state.board[r][f];
    if (!piece || state.eliminated[piece.owner]) return [];

    const moves = [];
    const owner = piece.owner;

    function tryAdd(toR, toF, crossedBridgedMoat, extra) {
      const target = state.board[toR][toF];
      if (crossedBridgedMoat) {
        // Über einen überbrückten Graben darf weder geschlagen noch Schach geboten werden
        if (forAttackCheck || target) return false;
      }
      if (target && target.owner === owner) return false;
      moves.push(Object.assign({
        fromR: r,
        fromF: f,
        toR,
        toF,
        crossedBridgedMoat: !!crossedBridgedMoat,
        capture: !!target
      }, extra || {}));
      return !target;
    }

    if (piece.type === 'r' || piece.type === 'q') {
      const orthoDirs = ['in', 'out', 'cw', 'ccw'];
      for (const startDir of orthoDirs) {
        let curR = r, curF = f, curDir = startDir;
        let crossedMoat = false;
        for (let step = 0; step < 24; step++) {
          const nxt = stepOrtho(curR, curF, curDir);
          if (!nxt) break;
          const moat = checkMoatStep(state, curR, curF, nxt.r, nxt.f);
          if (moat.blocked) break;
          if (moat.crossedBridgedMoat) crossedMoat = true;
          if (forAttackCheck && crossedMoat) break;
          const canContinue = tryAdd(nxt.r, nxt.f, crossedMoat);
          if (!canContinue) break;
          if (nxt.r === r && nxt.f === f) break; // Vollkreis
          curR = nxt.r;
          curF = nxt.f;
          curDir = nxt.dir;
        }
      }
    }

    if (piece.type === 'b' || piece.type === 'q') {
      const diagDirs = [
        ['in', 1],
        ['in', -1],
        ['out', 1],
        ['out', -1]
      ];
      for (const [sDr, sDf] of diagDirs) {
        let curR = r, curF = f, curDr = sDr, curDf = sDf;
        let crossedMoat = false;
        for (let step = 0; step < 16; step++) {
          const nxt = stepDiag(curR, curF, curDr, curDf);
          if (!nxt) break;
          const moat = checkMoatStep(state, curR, curF, nxt.r, nxt.f);
          if (moat.blocked) break;
          if (moat.crossedBridgedMoat) crossedMoat = true;
          if (forAttackCheck && crossedMoat) break;
          const canContinue = tryAdd(nxt.r, nxt.f, crossedMoat);
          if (!canContinue) break;
          if (nxt.r === r && nxt.f === f) break;
          curR = nxt.r;
          curF = nxt.f;
          curDr = nxt.drDir;
          curDf = nxt.dfDir;
        }
      }
    }

    if (piece.type === 'n') {
      // Springer-Züge: Kombination aus 2 Schritten in eine orthogonale Richtung + 1 Schritt senkrecht
      // (sowie 1 Schritt + 2 Schritte senkrecht) über die echte Brett-Topologie
      const seen = new Set();
      const combos = [
        ['in', 'cw', 2, 1], ['in', 'ccw', 2, 1],
        ['out', 'cw', 2, 1], ['out', 'ccw', 2, 1],
        ['cw', 'in', 2, 1], ['cw', 'out', 2, 1],
        ['ccw', 'in', 2, 1], ['ccw', 'out', 2, 1]
      ];

      for (const [d1, d2, n1, n2] of combos) {
        // Pfad A: erst n1 in d1, dann n2 in d2
        // Pfad B: erst n2 in d2, dann n1 in d1
        const orders = [[d1, n1, d2, n2], [d2, n2, d1, n1]];
        for (const [firstD, firstN, secondD, secondN] of orders) {
          let cr = r, cf = f, cd = firstD;
          let valid = true;
          let crossedMoat = false;
          for (let i = 0; i < firstN; i++) {
            const nx = stepOrtho(cr, cf, cd);
            if (!nx) { valid = false; break; }
            const m = checkMoatStep(state, cr, cf, nx.r, nx.f);
            if (m.blocked) { valid = false; break; }
            if (m.crossedBridgedMoat) crossedMoat = true;
            cr = nx.r; cf = nx.f; cd = nx.dir;
          }
          if (!valid) continue;
          // Wenn der erste Teil durchs Zentrum ging, dreht sich radial in/out um; für den zweiten Teil nutzen wir d2
          let cd2 = secondD;
          for (let i = 0; i < secondN; i++) {
            const nx = stepOrtho(cr, cf, cd2);
            if (!nx) { valid = false; break; }
            const m = checkMoatStep(state, cr, cf, nx.r, nx.f);
            if (m.blocked) { valid = false; break; }
            if (m.crossedBridgedMoat) crossedMoat = true;
            cr = nx.r; cf = nx.f; cd2 = nx.dir;
          }
          if (!valid) continue;
          if (cr === r && cf === f) continue;
          const k = sqKey(cr, cf) + (crossedMoat ? ':m' : '');
          if (seen.has(k)) continue;
          seen.add(k);
          tryAdd(cr, cf, crossedMoat);
        }
      }
    }

    if (piece.type === 'k') {
      const orthoDirs = ['in', 'out', 'cw', 'ccw'];
      for (const d of orthoDirs) {
        const nxt = stepOrtho(r, f, d);
        if (!nxt) continue;
        const m = checkMoatStep(state, r, f, nxt.r, nxt.f);
        if (m.blocked) continue;
        tryAdd(nxt.r, nxt.f, m.crossedBridgedMoat);
      }
      const diagDirs = [['in', 1], ['in', -1], ['out', 1], ['out', -1]];
      for (const [drD, dfD] of diagDirs) {
        const nxt = stepDiag(r, f, drD, dfD);
        if (!nxt) continue;
        const m = checkMoatStep(state, r, f, nxt.r, nxt.f);
        if (m.blocked) continue;
        tryAdd(nxt.r, nxt.f, m.crossedBridgedMoat);
      }

      // Rochade (nur wenn kein Angriffs-Check und König nicht bewegt & nicht im Schach)
      if (!forAttackCheck && !piece.moved && r === 0 && !isSquareAttacked(state, r, f, owner)) {
        const base = owner * 8;
        if (f === base + 4) {
          // Königsflügel (kurze Rochade)
          const rRook = state.board[0][base + 7];
          if (rRook && rRook.owner === owner && rRook.type === 'r' && !rRook.moved) {
            if (!state.board[0][base + 5] && !state.board[0][base + 6]) {
              if (!isSquareAttacked(state, 0, base + 5, owner) && !isSquareAttacked(state, 0, base + 6, owner)) {
                moves.push({
                  fromR: r, fromF: f, toR: 0, toF: base + 6,
                  castle: 'kingside', rookFromF: base + 7, rookToF: base + 5
                });
              }
            }
          }
          // Damenflügel (lange Rochade)
          const qRook = state.board[0][base];
          if (qRook && qRook.owner === owner && qRook.type === 'r' && !qRook.moved) {
            if (!state.board[0][base + 1] && !state.board[0][base + 2] && !state.board[0][base + 3]) {
              if (!isSquareAttacked(state, 0, base + 3, owner) && !isSquareAttacked(state, 0, base + 2, owner)) {
                moves.push({
                  fromR: r, fromF: f, toR: 0, toF: base + 2,
                  castle: 'queenside', rookFromF: base, rookToF: base + 3
                });
              }
            }
          }
        }
      }
    }

    if (piece.type === 'p') {
      const drDir = piece.crossedCenter ? 'out' : 'in';

      if (!forAttackCheck) {
        // 1 Feld vorwärts
        const s1 = stepOrtho(r, f, drDir);
        if (s1 && !state.board[s1.r][s1.f]) {
          const willCross = piece.crossedCenter || !!s1.crossedCenter;
          const isPromo = willCross && s1.r === 0;
          moves.push({
            fromR: r, fromF: f, toR: s1.r, toF: s1.f,
            crossedCenter: !!s1.crossedCenter,
            needsPromo: isPromo
          });

          // 2 Felder vorwärts vom Startrang (r = 1 und noch nicht über Zentrum)
          if (!piece.crossedCenter && r === 1 && !piece.moved) {
            const s2 = stepOrtho(s1.r, s1.f, s1.dir);
            if (s2 && !state.board[s2.r][s2.f]) {
              moves.push({
                fromR: r, fromF: f, toR: s2.r, toF: s2.f,
                doublePush: true,
                epR: s1.r, epF: s1.f
              });
            }
          }
        }
      }

      // Diagonales Schlagen (inkl. En Passant)
      for (const dfDir of [1, -1]) {
        const dStep = stepDiag(r, f, drDir, dfDir);
        if (!dStep) continue;
        const moat = checkMoatStep(state, r, f, dStep.r, dStep.f);
        if (moat.blocked || moat.crossedBridgedMoat) continue;
        if (!piece.crossedCenter && crossesCreek(r, f, dStep.r, dStep.f)) continue;

        const target = state.board[dStep.r][dStep.f];
        const willCross = piece.crossedCenter || !!dStep.crossedCenter;
        const isPromo = willCross && dStep.r === 0;

        if (forAttackCheck) {
          moves.push({ fromR: r, fromF: f, toR: dStep.r, toF: dStep.f, capture: true });
        } else if (target && target.owner !== owner) {
          moves.push({
            fromR: r, fromF: f, toR: dStep.r, toF: dStep.f,
            capture: true,
            crossedCenter: !!dStep.crossedCenter,
            needsPromo: isPromo
          });
        } else if (
          state.enPassant &&
          state.enPassant.owner !== owner &&
          state.enPassant.r === dStep.r &&
          state.enPassant.f === dStep.f
        ) {
          moves.push({
            fromR: r, fromF: f, toR: dStep.r, toF: dStep.f,
            capture: true,
            enPassantCapture: { r: state.enPassant.targetR, f: state.enPassant.targetF },
            crossedCenter: !!dStep.crossedCenter,
            needsPromo: isPromo
          });
        }
      }
    }

    return moves;
  }

  function isSquareAttacked(state, targetR, targetF, defenderOwner) {
    for (let r = 0; r < RANKS; r++) {
      for (let f = 0; f < FILES; f++) {
        const p = state.board[r][f];
        if (!p || p.owner === defenderOwner || state.eliminated[p.owner]) continue;
        const attacks = getPseudoMoves(state, r, f, true);
        for (const m of attacks) {
          if (m.toR === targetR && m.toF === targetF) return true;
        }
      }
    }
    return false;
  }

  function findKing(state, owner) {
    for (let r = 0; r < RANKS; r++) {
      for (let f = 0; f < FILES; f++) {
        const p = state.board[r][f];
        if (p && p.owner === owner && p.type === 'k') return { r, f };
      }
    }
    return null;
  }

  function isInCheck(state, owner) {
    if (state.eliminated[owner]) return false;
    const king = findKing(state, owner);
    if (!king) return false;
    return isSquareAttacked(state, king.r, king.f, owner);
  }

  // Simuliert einen Zug (ohne Historie/Endprüfung), um Selbstschach & Schachgebot zu prüfen
  function simulateMove(state, move) {
    const next = cloneState(state);
    const piece = next.board[move.fromR][move.fromF];
    next.board[move.fromR][move.fromF] = null;

    if (move.enPassantCapture) {
      next.board[move.enPassantCapture.r][move.enPassantCapture.f] = null;
    }

    if (move.castle) {
      const rook = next.board[0][move.rookFromF];
      next.board[0][move.rookFromF] = null;
      next.board[0][move.rookToF] = rook;
      if (rook) rook.moved = true;
    }

    const placed = clonePiece(piece);
    placed.moved = true;
    if (move.crossedCenter) placed.crossedCenter = true;
    if (move.promo) placed.type = move.promo;
    next.board[move.toR][move.toF] = placed;

    return next;
  }

  function getLegalMovesForSquare(state, r, f) {
    if (state.winner !== null || state.draw) return [];
    const piece = state.board[r][f];
    if (!piece || piece.owner !== state.turn || state.eliminated[piece.owner]) return [];

    const pseudo = getPseudoMoves(state, r, f, false);
    const legal = [];

    for (const m of pseudo) {
      const sim = simulateMove(state, m);
      // 1. Eigener König darf nach dem Zug nicht im Schach stehen
      if (isInCheck(sim, piece.owner)) continue;
      // 2. Über einen überbrückten Graben darf kein Schach geboten werden
      if (m.crossedBridgedMoat) {
        let gaveCheck = false;
        for (const opp of PLAYERS) {
          if (opp !== piece.owner && !sim.eliminated[opp] && isInCheck(sim, opp)) {
            gaveCheck = true;
            break;
          }
        }
        if (gaveCheck) continue;
      }
      legal.push(m);
    }

    return legal;
  }

  function getAllLegalMoves(state, owner) {
    const all = [];
    for (let r = 0; r < RANKS; r++) {
      for (let f = 0; f < FILES; f++) {
        const p = state.board[r][f];
        if (p && p.owner === owner) {
          const ms = getLegalMovesForSquare(state, r, f);
          for (const m of ms) all.push(m);
        }
      }
    }
    return all;
  }

  // Prüft, ob ein Spieler seinen äußersten Rang (r=0, seine 8 Start-Felder) komplett geräumt hat
  function updateMoats(state) {
    for (let owner = 0; owner < 3; owner++) {
      if (state.eliminated[owner]) {
        // Beide angrenzenden Gräben überbrücken
        if (owner === 0) { state.moatsBridged[0] = true; state.moatsBridged[2] = true; }
        if (owner === 1) { state.moatsBridged[0] = true; state.moatsBridged[1] = true; }
        if (owner === 2) { state.moatsBridged[1] = true; state.moatsBridged[2] = true; }
        continue;
      }
      if (!state.outerVacated[owner]) {
        const base = owner * 8;
        let hasOwn = false;
        for (let i = 0; i < 8; i++) {
          const p = state.board[0][base + i];
          if (p && p.owner === owner) {
            hasOwn = true;
            break;
          }
        }
        if (!hasOwn) {
          state.outerVacated[owner] = true;
          if (owner === 0) { state.moatsBridged[0] = true; state.moatsBridged[2] = true; }
          if (owner === 1) { state.moatsBridged[0] = true; state.moatsBridged[1] = true; }
          if (owner === 2) { state.moatsBridged[1] = true; state.moatsBridged[2] = true; }
        }
      }
    }
  }

  function eliminatePlayer(state, owner, reason) {
    state.eliminated[owner] = true;
    // Figuren des eliminierten Spielers vom Brett nehmen, damit das Spiel sauber weiterläuft
    for (let r = 0; r < RANKS; r++) {
      for (let f = 0; f < FILES; f++) {
        if (state.board[r][f] && state.board[r][f].owner === owner) {
          state.board[r][f] = null;
        }
      }
    }
    updateMoats(state);
    state.inCheck[owner] = false;

    const alive = PLAYERS.filter(p => !state.eliminated[p]);
    if (alive.length === 1) {
      state.winner = alive[0];
      state.endReason = reason || `${PLAYER_NAMES[alive[0]]} gewinnt!`;
    }
  }

  function nextActivePlayer(state, fromTurn) {
    for (let i = 1; i <= 3; i++) {
      const cand = (fromTurn + i) % 3;
      if (!state.eliminated[cand]) return cand;
    }
    return fromTurn;
  }

  function formatMoveNotation(piece, move, checksGiven, eliminatedName) {
    if (move.castle === 'kingside') return '0-0';
    if (move.castle === 'queenside') return '0-0-0';
    const pLet = pieceLetter(piece.type);
    const fromStr = coordLabel(move.fromR, move.fromF);
    const toStr = coordLabel(move.toR, move.toF);
    const sep = move.capture ? '×' : '-';
    let str = `${pLet}${fromStr}${sep}${toStr}`;
    if (move.promo) str += '=' + pieceLetter(move.promo);
    if (eliminatedName) str += '#';
    else if (checksGiven) str += '+';
    return str;
  }

  function applyMove(state, moveInput) {
    if (state.winner !== null || state.draw) return { ok: false, error: 'Spiel bereits beendet.' };

    const legal = getLegalMovesForSquare(state, moveInput.fromR, moveInput.fromF);
    const move = legal.find(m => m.toR === moveInput.toR && m.toF === moveInput.toF);
    if (!move) return { ok: false, error: 'Ungültiger Zug.' };

    if (move.needsPromo) {
      const promo = moveInput.promo;
      if (!promo || !['q', 'r', 'b', 'n'].includes(promo)) {
        return { ok: false, error: 'Bauernumwandlung erforderlich.' };
      }
      move.promo = promo;
    }

    const mover = state.turn;
    const origPiece = clonePiece(state.board[move.fromR][move.fromF]);
    const next = simulateMove(state, move);

    // En-Passant-Status für den nächsten Zug setzen
    if (move.doublePush) {
      next.enPassant = {
        r: move.epR,
        f: move.epF,
        targetR: move.toR,
        targetF: move.toF,
        owner: mover
      };
    } else {
      next.enPassant = null;
    }

    // 50-Züge-Regel
    if (origPiece.type === 'p' || move.capture) {
      next.halfmoveClock = 0;
    } else {
      next.halfmoveClock++;
    }

    updateMoats(next);

    // Schach-Status für alle aktiven Spieler aktualisieren
    let checksGiven = false;
    for (const p of PLAYERS) {
      next.inCheck[p] = !next.eliminated[p] && isInCheck(next, p);
      if (p !== mover && next.inCheck[p]) checksGiven = true;
    }

    // Nächsten aktiven Spieler bestimmen & prüfen, ob er zu Beginn seines Zuges matt/patt ist
    let nextTurn = nextActivePlayer(next, mover);
    let eliminatedThisTurn = null;

    // In 3-Man Chess wird Matt/Patt erst geprüft, wenn der Spieler am Zug ist
    for (let guard = 0; guard < 2; guard++) {
      if (next.winner !== null || next.draw) break;
      next.turn = nextTurn;
      const candMoves = getAllLegalMoves(next, nextTurn);
      if (candMoves.length === 0) {
        const inChk = isInCheck(next, nextTurn);
        const aliveBefore = PLAYERS.filter(p => !next.eliminated[p]).length;
        if (inChk) {
          eliminatedThisTurn = PLAYER_NAMES[nextTurn];
          eliminatePlayer(next, nextTurn, `${PLAYER_NAMES[nextTurn]} ist schachmatt!`);
          if (next.winner === null) {
            nextTurn = nextActivePlayer(next, nextTurn);
            next.turn = nextTurn;
            // Auch nach Eliminierung kann ein verbleibender Spieler direkt im Matt/Patt sein
            continue;
          }
        } else {
          if (aliveBefore <= 2) {
            next.draw = true;
            next.endReason = `Patt gegen ${PLAYER_NAMES[nextTurn]} – Unentschieden!`;
          } else {
            eliminatedThisTurn = PLAYER_NAMES[nextTurn];
            eliminatePlayer(next, nextTurn, `${PLAYER_NAMES[nextTurn]} ist patt und scheidet aus.`);
            if (next.winner === null) {
              nextTurn = nextActivePlayer(next, nextTurn);
              next.turn = nextTurn;
              continue;
            }
          }
        }
      }
      break;
    }

    if (next.winner === null && !next.draw && next.halfmoveClock >= 150) {
      next.draw = true;
      next.endReason = 'Unentschieden durch 50-Züge-Regel.';
    }

    if (nextTurn === 0) next.fullmoveNumber++;

    const notation = formatMoveNotation(origPiece, move, checksGiven, eliminatedThisTurn);
    next.lastMove = { fromR: move.fromR, fromF: move.fromF, toR: move.toR, toF: move.toF };
    next.moveHistory.push({
      owner: mover,
      notation,
      fromR: move.fromR,
      fromF: move.fromF,
      toR: move.toR,
      toF: move.toF,
      promo: move.promo || null,
      eliminated: eliminatedThisTurn
    });

    return { ok: true, state: next, move, notation };
  }

  function resignPlayer(state, owner) {
    if (state.winner !== null || state.draw || state.eliminated[owner]) {
      return { ok: false };
    }
    const next = cloneState(state);
    eliminatePlayer(next, owner, `${PLAYER_NAMES[owner]} hat aufgegeben.`);
    if (next.winner === null && next.turn === owner) {
      next.turn = nextActivePlayer(next, owner);
    }
    next.moveHistory.push({
      owner,
      notation: 'Aufgabe',
      resign: true
    });
    return { ok: true, state: next };
  }

  global.ThreeManChessEngine = {
    RANKS,
    FILES,
    PLAYERS,
    PLAYER_NAMES,
    FILE_LABELS,
    MOAT_PAIRS,
    newGame,
    coordLabel,
    getLegalMovesForSquare,
    getAllLegalMoves,
    applyMove,
    resignPlayer,
    isInCheck
  };
})(typeof window !== 'undefined' ? window : globalThis);
