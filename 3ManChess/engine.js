/* 3-Player Chess (Hexagonal 96-Square Board) – Deterministische Spiel-Engine
 *
 * Brettgeometrie (Yalta / 3-Player Hexagonal Chess):
 *   - Reguläres Sechseck aus 96 Vierecksfeldern (3 Sektoren à 32 Felder = 6 Quadranten à 4×4 Felder)
 *   - 12 Linien (A..L) und 12 Reihen (1..12), jede orthogonal durchgehend 8 Felder lang
 *   - Spieler & Startaufstellung (Zugreihenfolge im Uhrzeigersinn):
 *       0 = Weiß    (unten,      Reihen 8 & 7: L8..I8, D8..A8 | Dame auf I8, König auf D8)
 *       1 = Schwarz (oben links, Reihen 12 & 11: H12..E12, I12..L12 | Dame auf E12, König auf I12)
 *       2 = Rot     (oben rechts,Reihen 1 & 2: A1..D1, E1..H1 | Dame auf D1, König auf E1)
 *   - Zentrumspunkt O: 6 Felder treffen sich am Mittelpunkt (I5, I9, E9, E4, D4, D5).
 *     Diagonalen durch O verzweigen sich farbtreu in beide gegenüberliegenden Sektoren;
 *     Springer erreichen am Zentrum bis zu 10 Felder; Bauern auf Zentrumsfeldern haben bis zu 3 Schlagoptionen.
 */
(function (global) {
  'use strict';

  const PLAYERS = [0, 1, 2]; // 0 = Weiß, 1 = Schwarz, 2 = Rot (im Uhrzeigersinn)
  const PLAYER_NAMES = ['Weiß', 'Schwarz', 'Rot'];
  const PLAYER_KEYS = ['white', 'black', 'red'];

  // Sechseck-Eckpunkte im Einheitskreis (Radius = 1), flache Ober- und Unterkante:
  // V0=0° (rechts), V1=60° (unten rechts), V2=120° (unten links),
  // V3=180° (links), V4=240° (oben links), V5=300° (oben rechts)
  const HEX_VERTS = [];
  for (let k = 0; k < 6; k++) {
    const rad = (k * 60 * Math.PI) / 180;
    HEX_VERTS.push({ x: Math.cos(rad), y: Math.sin(rad) });
  }

  const HEX_MIDS = [];
  for (let k = 0; k < 6; k++) {
    const a = HEX_VERTS[k];
    const b = HEX_VERTS[(k + 1) % 6];
    HEX_MIDS.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  }

  // Definition der 6 4×4-Teilgitter (Kites um den Mittelpunkt O):
  // i = 0..3 läuft entlang O -> Ma (i=0 am Zentrum/Sektorgrenze, i=3 auf der Grundreihe des Spielers)
  // j = 0..3 läuft entlang O -> Mb (j=0 an der inneren König/Dame-Achse, j=3 am Außenrand)
  const QUAD_DEFS = [
    // Spieler 0 (Weiß, unten):
    {
      quad: 0, sector: 0, side: 'queen',
      ma: HEX_MIDS[1], v: HEX_VERTS[2], mb: HEX_MIDS[2],
      ranks: [5, 6, 7, 8], files: ['I', 'J', 'K', 'L'],
      lightParity: 1, backPieces: ['q', 'b', 'n', 'r']
    },
    {
      quad: 1, sector: 0, side: 'king',
      ma: HEX_MIDS[1], v: HEX_VERTS[1], mb: HEX_MIDS[0],
      ranks: [5, 6, 7, 8], files: ['D', 'C', 'B', 'A'],
      lightParity: 0, backPieces: ['k', 'b', 'n', 'r']
    },
    // Spieler 1 (Schwarz, oben links):
    {
      quad: 2, sector: 1, side: 'king',
      ma: HEX_MIDS[3], v: HEX_VERTS[3], mb: HEX_MIDS[2],
      ranks: [9, 10, 11, 12], files: ['I', 'J', 'K', 'L'],
      lightParity: 0, backPieces: ['k', 'b', 'n', 'r']
    },
    {
      quad: 3, sector: 1, side: 'queen',
      ma: HEX_MIDS[3], v: HEX_VERTS[4], mb: HEX_MIDS[4],
      ranks: [9, 10, 11, 12], files: ['E', 'F', 'G', 'H'],
      lightParity: 1, backPieces: ['q', 'b', 'n', 'r']
    },
    // Spieler 2 (Rot, oben rechts):
    {
      quad: 4, sector: 2, side: 'king',
      ma: HEX_MIDS[5], v: HEX_VERTS[5], mb: HEX_MIDS[4],
      ranks: [4, 3, 2, 1], files: ['E', 'F', 'G', 'H'],
      lightParity: 0, backPieces: ['k', 'b', 'n', 'r']
    },
    {
      quad: 5, sector: 2, side: 'queen',
      ma: HEX_MIDS[5], v: HEX_VERTS[0], mb: HEX_MIDS[0],
      ranks: [4, 3, 2, 1], files: ['D', 'C', 'B', 'A'],
      lightParity: 1, backPieces: ['q', 'b', 'n', 'r']
    }
  ];

  // Bilineare Interpolation im Kite (O, Ma, V, Mb)
  function kitePoint(qd, u, v) {
    const cMa = u * (1 - v);
    const cMb = (1 - u) * v;
    const cV = u * v;
    return {
      x: cMa * qd.ma.x + cMb * qd.mb.x + cV * qd.v.x,
      y: cMa * qd.ma.y + cMb * qd.mb.y + cV * qd.v.y
    };
  }

  // Eindeutige Gitterknoten-Tabelle für exakte Nachbarschafts-Topologie
  const VERTICES = [];
  const vertKeyMap = new Map();

  function internVertex(pt) {
    const kx = Math.round(pt.x * 100000);
    const ky = Math.round(pt.y * 100000);
    const key = kx + ':' + ky;
    let id = vertKeyMap.get(key);
    if (id === undefined) {
      id = VERTICES.length;
      VERTICES.push({ id, x: pt.x, y: pt.y, cells: [] });
      vertKeyMap.set(key, id);
    }
    return id;
  }

  const CENTER_VERTEX_ID = internVertex({ x: 0, y: 0 });

  // Alle 96 Felder erzeugen
  const CELLS = [];
  const COORD_TO_ID = Object.create(null);

  for (const qd of QUAD_DEFS) {
    for (let i = 0; i < 4; i++) {
      for (let j = 0; j < 4; j++) {
        const id = CELLS.length;
        const file = qd.files[j];
        const rank = qd.ranks[i];
        const coord = file + rank;
        const isLight = (i + j) % 2 === qd.lightParity;

        const p0 = kitePoint(qd, i / 4, j / 4);
        const p1 = kitePoint(qd, (i + 1) / 4, j / 4);
        const p2 = kitePoint(qd, (i + 1) / 4, (j + 1) / 4);
        const p3 = kitePoint(qd, i / 4, (j + 1) / 4);

        const verts = [
          internVertex(p0),
          internVertex(p1),
          internVertex(p2),
          internVertex(p3)
        ];

        const cx = (p0.x + p1.x + p2.x + p3.x) / 4;
        const cy = (p0.y + p1.y + p2.y + p3.y) / 4;

        const cell = {
          id,
          coord,
          file,
          rank,
          sector: qd.sector,
          quad: qd.quad,
          side: qd.side,
          i,
          j,
          isLight,
          verts,
          pts: [p0, p1, p2, p3],
          center: { x: cx, y: cy },
          // edgeNeighbors[e] = { id: neighborCellId, enterEdge: eInNeighbor } oder null am Außenrand
          edgeNeighbors: [null, null, null, null],
          // diagNeighbors[k] = Liste von { id: neighborCellId, nextCorner: oppositeCornerInNeighbor }
          diagNeighbors: [[], [], [], []]
        };

        CELLS.push(cell);
        COORD_TO_ID[coord] = id;
        for (const vId of verts) {
          VERTICES[vId].cells.push(id);
        }
      }
    }
  }

  const NUM_CELLS = CELLS.length; // 96

  // Kanten-Nachbarschaft (orthogonale Übergänge) aufbauen
  const edgeMap = new Map();
  for (const cell of CELLS) {
    for (let e = 0; e < 4; e++) {
      const va = cell.verts[e];
      const vb = cell.verts[(e + 1) % 4];
      const key = va < vb ? va + '_' + vb : vb + '_' + va;
      const prev = edgeMap.get(key);
      if (prev) {
        cell.edgeNeighbors[e] = { id: prev.cellId, enterEdge: prev.edge };
        CELLS[prev.cellId].edgeNeighbors[prev.edge] = { id: cell.id, enterEdge: e };
      } else {
        edgeMap.set(key, { cellId: cell.id, edge: e });
      }
    }
  }

  function sharesAnyEdge(idA, idB) {
    const edges = CELLS[idA].edgeNeighbors;
    for (let e = 0; e < 4; e++) {
      if (edges[e] && edges[e].id === idB) return true;
    }
    return false;
  }

  // Eck-Nachbarschaft (diagonale Übergänge inkl. Zentrums-Verzweigung) aufbauen
  for (const cell of CELLS) {
    for (let k = 0; k < 4; k++) {
      const vId = cell.verts[k];
      const incident = VERTICES[vId].cells;
      for (const otherId of incident) {
        if (otherId === cell.id) continue;
        const other = CELLS[otherId];
        if (other.isLight !== cell.isLight) continue;
        if (sharesAnyEdge(cell.id, otherId)) continue;
        const kOther = other.verts.indexOf(vId);
        cell.diagNeighbors[k].push({
          id: otherId,
          nextCorner: (kOther + 2) % 4,
          viaCenter: vId === CENTER_VERTEX_ID
        });
      }
    }
  }

  // Vorberechnete Springer-Sprünge für jedes Feld: symmetrische Vereinigung aus (2+1) und (1+2)
  // Speichert zusätzlich `elbow` (Eckfeld nach dem 2er-Schritt) für L-förmige Pfeile wie auf Chess.com.
  const KNIGHT_MOVES = Array.from({ length: NUM_CELLS }, () => []);
  for (let s = 0; s < NUM_CELLS; s++) {
    const byTarget = new Map();

    // Pfadtyp A: 2 Schritte geradeaus, dann 90° abbiegen und 1 Schritt
    for (let e = 0; e < 4; e++) {
      const s1 = CELLS[s].edgeNeighbors[e];
      if (!s1) continue;
      const e1Out = (s1.enterEdge + 2) % 4;
      const s2 = CELLS[s1.id].edgeNeighbors[e1Out];
      if (!s2) continue;
      for (const turn of [1, 3]) {
        const ePerp = (s2.enterEdge + turn) % 4;
        const s3 = CELLS[s2.id].edgeNeighbors[ePerp];
        if (!s3 || s3.id === s) continue;
        if (!byTarget.has(s3.id)) {
          byTarget.set(s3.id, { to: s3.id, elbow: s2.id });
        }
      }
    }

    // Pfadtyp B: 1 Schritt geradeaus, dann 90° abbiegen und 2 Schritte
    for (let e = 0; e < 4; e++) {
      const s1 = CELLS[s].edgeNeighbors[e];
      if (!s1) continue;
      for (const turn of [1, 3]) {
        const ePerp = (s1.enterEdge + turn) % 4;
        const s2 = CELLS[s1.id].edgeNeighbors[ePerp];
        if (!s2) continue;
        const e2Out = (s2.enterEdge + 2) % 4;
        const s3 = CELLS[s2.id].edgeNeighbors[e2Out];
        if (!s3 || s3.id === s) continue;
        if (!byTarget.has(s3.id)) {
          byTarget.set(s3.id, { to: s3.id, elbow: s1.id });
        }
      }
    }

    KNIGHT_MOVES[s] = Array.from(byTarget.values());
  }

  // Grundreihen der 3 Spieler von links nach rechts aus Sicht des jeweiligen Spielers: [T, S, L, D, K, L, S, T]
  // Index: 0=Damenflügel-Turm, 1=S, 2=L, 3=Dame, 4=König, 5=L, 6=S, 7=Königsflügel-Turm
  const BACK_RANKS = [
    ['L8', 'K8', 'J8', 'I8', 'D8', 'C8', 'B8', 'A8'].map(c => COORD_TO_ID[c]),
    ['H12', 'G12', 'F12', 'E12', 'I12', 'J12', 'K12', 'L12'].map(c => COORD_TO_ID[c]),
    ['A1', 'B1', 'C1', 'D1', 'E1', 'F1', 'G1', 'H1'].map(c => COORD_TO_ID[c])
  ];

  // Rotierte Brett-Geometrie für Ansicht `viewSide` (0=Weiß unten, 1=Schwarz unten, 2=Rot unten)
  function rotatePoint(pt, viewSide, radius) {
    const deg = -viewSide * 120;
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    return {
      x: (pt.x * cos - pt.y * sin) * radius,
      y: (pt.x * sin + pt.y * cos) * radius
    };
  }

  function getBoardGeometry(viewSide, radius) {
    const r = radius || 320;
    const vs = viewSide || 0;
    const hexOutline = HEX_VERTS.map(pt => rotatePoint(pt, vs, r));
    const cells = CELLS.map(c => ({
      id: c.id,
      coord: c.coord,
      file: c.file,
      rank: c.rank,
      sector: c.sector,
      isLight: c.isLight,
      pts: c.pts.map(pt => rotatePoint(pt, vs, r)),
      center: rotatePoint(c.center, vs, r)
    }));
    return { hexOutline, cells };
  }

  function coordLabel(id) {
    return CELLS[id] ? CELLS[id].coord : '';
  }

  function parseCoord(coord) {
    const id = COORD_TO_ID[String(coord || '').toUpperCase()];
    return typeof id === 'number' ? id : -1;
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
    return p ? { owner: p.owner, type: p.type, moved: !!p.moved } : null;
  }

  function cloneState(s) {
    return {
      board: s.board.map(clonePiece),
      turn: s.turn,
      eliminated: s.eliminated.slice(),
      // Pro Spieler ein eventuelles En-Passant-Ziel, gültig bis zum nächsten eigenen Zug dieses Spielers
      enPassant: s.enPassant.map(ep => (ep ? Object.assign({}, ep) : null)),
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
    const board = Array(NUM_CELLS).fill(null);

    for (const qd of QUAD_DEFS) {
      for (let j = 0; j < 4; j++) {
        const backCoord = qd.files[j] + qd.ranks[3];
        const pawnCoord = qd.files[j] + qd.ranks[2];
        board[COORD_TO_ID[backCoord]] = {
          owner: qd.sector,
          type: qd.backPieces[j],
          moved: false
        };
        board[COORD_TO_ID[pawnCoord]] = {
          owner: qd.sector,
          type: 'p',
          moved: false
        };
      }
    }

    return {
      board,
      turn: 0, // Weiß beginnt, dann Schwarz, dann Rot
      eliminated: [false, false, false],
      enPassant: [null, null, null], // [{ epSq, targetSq, owner }]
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

  // Vorwärtskante eines Bauern von `owner` auf Feld `sqId`:
  // Im eigenen Sektor Richtung Zentrum/Sektorgrenze (Edge 3), im gegnerischen Sektor Richtung Grundreihe (Edge 1).
  function pawnForwardEdge(owner, sqId) {
    return CELLS[sqId].sector === owner ? 3 : 1;
  }

  function getKnightElbow(fromId, toId) {
    const list = KNIGHT_MOVES[fromId];
    if (!list) return -1;
    const hit = list.find(m => m.to === toId);
    return hit ? hit.elbow : -1;
  }

  // Pseudo-legale Züge für Figur auf `fromId`
  // Wenn `forAttackCheck === true`, werden nur angegriffene Felder bestimmt (inkl. feindlicher Könige, ohne Rochade/Bauern-Vorwärtszug).
  function getPseudoMoves(state, fromId, forAttackCheck) {
    const piece = state.board[fromId];
    if (!piece || state.eliminated[piece.owner]) return [];

    const owner = piece.owner;
    const cell = CELLS[fromId];
    const moves = [];

    function tryAdd(toId, extra) {
      const target = state.board[toId];
      if (target) {
        if (target.owner === owner) return false;
        // Könige können niemals direkt geschlagen werden (Schach/Matt wird beim Zug des Verteidigers aufgelöst)
        if (!forAttackCheck && target.type === 'k') return false;
      }
      moves.push(Object.assign({
        from: fromId,
        to: toId,
        capture: !!target
      }, extra || {}));
      return !target;
    }

    // Turm / Dame orthogonal
    if (piece.type === 'r' || piece.type === 'q') {
      for (let startEdge = 0; startEdge < 4; startEdge++) {
        let curId = fromId;
        let outEdge = startEdge;
        for (let step = 0; step < 12; step++) {
          const nxt = CELLS[curId].edgeNeighbors[outEdge];
          if (!nxt) break;
          const canContinue = tryAdd(nxt.id);
          if (!canContinue) break;
          curId = nxt.id;
          outEdge = (nxt.enterEdge + 2) % 4;
        }
      }
    }

    // Läufer / Dame diagonal (inkl. Verzweigung am Zentrum O)
    if (piece.type === 'b' || piece.type === 'q') {
      const seenTargets = new Set();
      function traceDiag(curId, cornerIdx, depth) {
        if (depth > 12) return;
        const branches = CELLS[curId].diagNeighbors[cornerIdx];
        for (const br of branches) {
          const target = state.board[br.id];
          if (target && target.owner === owner) continue;
          if (!forAttackCheck && target && target.type === 'k') continue;
          if (!seenTargets.has(br.id)) {
            seenTargets.add(br.id);
            moves.push({
              from: fromId,
              to: br.id,
              capture: !!target
            });
          }
          if (!target) {
            traceDiag(br.id, br.nextCorner, depth + 1);
          }
        }
      }
      for (let k = 0; k < 4; k++) {
        traceDiag(fromId, k, 1);
      }
    }

    // Springer (symmetrische 2+1 / 1+2 Sprünge, bis zu 10 Felder am Zentrum)
    if (piece.type === 'n') {
      for (const km of KNIGHT_MOVES[fromId]) {
        tryAdd(km.to);
      }
    }

    // König (1 Schritt orthogonal/diagonal + Rochade)
    if (piece.type === 'k') {
      const seenK = new Set();
      for (let e = 0; e < 4; e++) {
        const nxt = cell.edgeNeighbors[e];
        if (nxt && !seenK.has(nxt.id)) {
          seenK.add(nxt.id);
          tryAdd(nxt.id);
        }
      }
      for (let k = 0; k < 4; k++) {
        for (const br of cell.diagNeighbors[k]) {
          if (!seenK.has(br.id)) {
            seenK.add(br.id);
            tryAdd(br.id);
          }
        }
      }

      // Rochade (kurz 0-0 & lang 0-0-0)
      if (!forAttackCheck && !piece.moved) {
        const row = BACK_RANKS[owner];
        if (fromId === row[4] && !isSquareAttacked(state, row[4], owner)) {
          // Königsflügel (kurze Rochade: König 4 -> 6, Turm 7 -> 5)
          const kRook = state.board[row[7]];
          if (kRook && kRook.owner === owner && kRook.type === 'r' && !kRook.moved) {
            if (!state.board[row[5]] && !state.board[row[6]]) {
              if (!isSquareAttacked(state, row[5], owner) && !isSquareAttacked(state, row[6], owner)) {
                moves.push({
                  from: fromId,
                  to: row[6],
                  castle: 'kingside',
                  rookFrom: row[7],
                  rookTo: row[5],
                  capture: false
                });
              }
            }
          }
          // Damenflügel (lange Rochade: König 4 -> 2, Turm 0 -> 3)
          const qRook = state.board[row[0]];
          if (qRook && qRook.owner === owner && qRook.type === 'r' && !qRook.moved) {
            if (!state.board[row[1]] && !state.board[row[2]] && !state.board[row[3]]) {
              if (!isSquareAttacked(state, row[3], owner) && !isSquareAttacked(state, row[2], owner)) {
                moves.push({
                  from: fromId,
                  to: row[2],
                  castle: 'queenside',
                  rookFrom: row[0],
                  rookTo: row[3],
                  capture: false
                });
              }
            }
          }
        }
      }
    }

    // Bauer
    if (piece.type === 'p') {
      const fwdEdge = pawnForwardEdge(owner, fromId);

      if (!forAttackCheck) {
        // 1 Feld vorwärts
        const s1 = cell.edgeNeighbors[fwdEdge];
        if (s1 && !state.board[s1.id]) {
          const s1Cell = CELLS[s1.id];
          const isPromo = s1Cell.sector !== owner && s1Cell.i === 3;
          moves.push({
            from: fromId,
            to: s1.id,
            capture: false,
            needsPromo: isPromo
          });

          // Doppelschritt vom Startfeld (eigener Sektor, Reihe i === 2)
          if (!piece.moved && cell.sector === owner && cell.i === 2) {
            const fwd2 = pawnForwardEdge(owner, s1.id);
            const s2 = s1Cell.edgeNeighbors[fwd2];
            if (s2 && !state.board[s2.id]) {
              moves.push({
                from: fromId,
                to: s2.id,
                capture: false,
                doublePush: true,
                epSq: s1.id
              });
            }
          }
        }
      }

      // Diagonales Schlagen über die beiden Endpunkte der Vorwärtskante (am Zentrum bis zu 3 Felder)
      const cA = fwdEdge;
      const cB = (fwdEdge + 1) % 4;
      const captureTargets = new Set();
      for (const cIdx of [cA, cB]) {
        for (const br of cell.diagNeighbors[cIdx]) {
          captureTargets.add(br.id);
        }
      }

      for (const toId of captureTargets) {
        const toCell = CELLS[toId];
        const isPromo = toCell.sector !== owner && toCell.i === 3;

        if (forAttackCheck) {
          moves.push({ from: fromId, to: toId, capture: true });
          continue;
        }

        const target = state.board[toId];
        if (target && target.owner !== owner && target.type !== 'k') {
          moves.push({
            from: fromId,
            to: toId,
            capture: true,
            needsPromo: isPromo
          });
        } else if (!target) {
          // En Passant prüfen
          for (let opp = 0; opp < 3; opp++) {
            if (opp === owner || state.eliminated[opp]) continue;
            const ep = state.enPassant[opp];
            if (ep && ep.epSq === toId) {
              const epPawn = state.board[ep.targetSq];
              if (epPawn && epPawn.owner === opp && epPawn.type === 'p') {
                moves.push({
                  from: fromId,
                  to: toId,
                  capture: true,
                  enPassantCapture: ep.targetSq,
                  needsPromo: isPromo
                });
                break;
              }
            }
          }
        }
      }
    }

    return moves;
  }

  function isSquareAttacked(state, targetId, defenderOwner) {
    for (let id = 0; id < NUM_CELLS; id++) {
      const p = state.board[id];
      if (!p || p.owner === defenderOwner || state.eliminated[p.owner]) continue;
      const attacks = getPseudoMoves(state, id, true);
      for (const m of attacks) {
        if (m.to === targetId) return true;
      }
    }
    return false;
  }

  function findKing(state, owner) {
    for (let id = 0; id < NUM_CELLS; id++) {
      const p = state.board[id];
      if (p && p.owner === owner && p.type === 'k') return id;
    }
    return -1;
  }

  function isInCheck(state, owner) {
    if (state.eliminated[owner]) return false;
    const kingId = findKing(state, owner);
    if (kingId < 0) return false;
    return isSquareAttacked(state, kingId, owner);
  }

  function simulateMove(state, move) {
    const next = cloneState(state);
    const piece = next.board[move.from];
    next.board[move.from] = null;

    if (typeof move.enPassantCapture === 'number') {
      next.board[move.enPassantCapture] = null;
    }

    if (move.castle) {
      const rook = next.board[move.rookFrom];
      next.board[move.rookFrom] = null;
      next.board[move.rookTo] = rook;
      if (rook) rook.moved = true;
    }

    const placed = clonePiece(piece);
    placed.moved = true;
    if (move.promo) placed.type = move.promo;
    next.board[move.to] = placed;

    return next;
  }

  function getLegalMovesForSquare(state, fromId) {
    if (state.winner !== null || state.draw) return [];
    if (fromId < 0 || fromId >= NUM_CELLS) return [];
    const piece = state.board[fromId];
    if (!piece || piece.owner !== state.turn || state.eliminated[piece.owner]) return [];

    const pseudo = getPseudoMoves(state, fromId, false);
    const legal = [];

    for (const m of pseudo) {
      const sim = simulateMove(state, m);
      if (isInCheck(sim, piece.owner)) continue;
      legal.push(m);
    }

    return legal;
  }

  function getAllLegalMoves(state, owner) {
    const savedTurn = state.turn;
    const tempState = savedTurn === owner ? state : Object.assign({}, state, { turn: owner });
    const all = [];
    for (let id = 0; id < NUM_CELLS; id++) {
      const p = tempState.board[id];
      if (p && p.owner === owner) {
        const ms = getLegalMovesForSquare(tempState, id);
        for (const m of ms) all.push(m);
      }
    }
    return all;
  }

  function eliminatePlayer(state, owner, reason) {
    state.eliminated[owner] = true;
    state.enPassant[owner] = null;
    for (let id = 0; id < NUM_CELLS; id++) {
      if (state.board[id] && state.board[id].owner === owner) {
        state.board[id] = null;
      }
    }
    state.inCheck[owner] = false;

    const alive = PLAYERS.filter(p => !state.eliminated[p]);
    if (alive.length === 1) {
      state.winner = alive[0];
      state.endReason = reason ? `${reason} ${PLAYER_NAMES[alive[0]]} gewinnt!` : `${PLAYER_NAMES[alive[0]]} gewinnt!`;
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
    const fromStr = coordLabel(move.from);
    const toStr = coordLabel(move.to);
    const sep = move.capture ? '×' : '-';
    let str = `${pLet}${fromStr}${sep}${toStr}`;
    if (move.promo) str += '=' + pieceLetter(move.promo);
    if (eliminatedName) str += '#';
    else if (checksGiven) str += '+';
    return str;
  }

  function normalizeMoveInput(moveInput) {
    if (!moveInput) return null;
    const from = typeof moveInput.from === 'number'
      ? moveInput.from
      : parseCoord(moveInput.fromCoord || moveInput.from);
    const to = typeof moveInput.to === 'number'
      ? moveInput.to
      : parseCoord(moveInput.toCoord || moveInput.to);
    return { from, to, promo: moveInput.promo || null };
  }

  function applyMove(state, rawInput) {
    if (state.winner !== null || state.draw) return { ok: false, error: 'Spiel bereits beendet.' };
    const moveInput = normalizeMoveInput(rawInput);
    if (!moveInput || moveInput.from < 0 || moveInput.to < 0) {
      return { ok: false, error: 'Ungültige Koordinaten.' };
    }

    const legal = getLegalMovesForSquare(state, moveInput.from);
    const move = legal.find(m => m.to === moveInput.to);
    if (!move) return { ok: false, error: 'Ungültiger Zug.' };

    const chosenMove = Object.assign({}, move);
    if (chosenMove.needsPromo) {
      const promo = moveInput.promo;
      if (!promo || !['q', 'r', 'b', 'n'].includes(promo)) {
        return { ok: false, error: 'Bauernumwandlung erforderlich.' };
      }
      chosenMove.promo = promo;
    }

    const mover = state.turn;
    const origPiece = clonePiece(state.board[chosenMove.from]);
    const next = simulateMove(state, chosenMove);

    // Eigenes altes En-Passant-Fenster schließen; ungültig gewordene fremde Fenster bereinigen
    next.enPassant[mover] = chosenMove.doublePush
      ? { epSq: chosenMove.epSq, targetSq: chosenMove.to, owner: mover }
      : null;

    for (let p = 0; p < 3; p++) {
      const ep = next.enPassant[p];
      if (!ep) continue;
      const pawnStillThere = next.board[ep.targetSq];
      if (!pawnStillThere || pawnStillThere.owner !== p || pawnStillThere.type !== 'p' || next.board[ep.epSq]) {
        next.enPassant[p] = null;
      }
    }

    if (origPiece.type === 'p' || chosenMove.capture) {
      next.halfmoveClock = 0;
    } else {
      next.halfmoveClock++;
    }

    // Schach-Status für alle aktiven Spieler aktualisieren
    let checksGiven = false;
    for (const p of PLAYERS) {
      next.inCheck[p] = !next.eliminated[p] && isInCheck(next, p);
      if (p !== mover && next.inCheck[p]) checksGiven = true;
    }

    // Nächsten aktiven Spieler bestimmen & zu Beginn seines Zuges auf Matt / Patt prüfen
    let nextTurn = nextActivePlayer(next, mover);
    let eliminatedThisTurn = null;

    for (let guard = 0; guard < 2; guard++) {
      if (next.winner !== null || next.draw) break;
      next.turn = nextTurn;
      // Sobald ein Spieler dran ist, verfällt sein eigener En-Passant-Status aus der Vorrunde,
      // aber erst NACH seinem Zug? Nein: En Passant gegen `nextTurn` durften die beiden Gegner nutzen;
      // jetzt ist `nextTurn` wieder selbst am Zug, also verfällt `enPassant[nextTurn]` sofort!
      next.enPassant[nextTurn] = null;

      const candMoves = getAllLegalMoves(next, nextTurn);
      if (candMoves.length === 0) {
        const inChk = isInCheck(next, nextTurn);
        const aliveBefore = PLAYERS.filter(p => !next.eliminated[p]).length;
        if (inChk) {
          eliminatedThisTurn = PLAYER_NAMES[nextTurn];
          eliminatePlayer(next, nextTurn, `${PLAYER_NAMES[nextTurn]} ist schachmatt!`);
          // Schachstatus nach Entfernen der Figuren neu berechnen
          for (const p of PLAYERS) {
            next.inCheck[p] = !next.eliminated[p] && isInCheck(next, p);
          }
          if (next.winner === null) {
            nextTurn = nextActivePlayer(next, nextTurn);
            continue;
          }
        } else {
          if (aliveBefore <= 2) {
            next.draw = true;
            next.endReason = `Patt gegen ${PLAYER_NAMES[nextTurn]} – Unentschieden!`;
          } else {
            eliminatedThisTurn = PLAYER_NAMES[nextTurn];
            eliminatePlayer(next, nextTurn, `${PLAYER_NAMES[nextTurn]} ist patt und scheidet aus.`);
            for (const p of PLAYERS) {
              next.inCheck[p] = !next.eliminated[p] && isInCheck(next, p);
            }
            if (next.winner === null) {
              nextTurn = nextActivePlayer(next, nextTurn);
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

    if (nextTurn === 0 || (state.eliminated[0] && nextTurn === nextActivePlayer(next, 0))) {
      if (mover !== nextTurn && ((mover > nextTurn) || PLAYERS.filter(p => !next.eliminated[p]).length === 1)) {
        next.fullmoveNumber++;
      }
    }

    const notation = formatMoveNotation(origPiece, chosenMove, checksGiven, eliminatedThisTurn);
    next.lastMove = { from: chosenMove.from, to: chosenMove.to };
    next.moveHistory.push({
      owner: mover,
      notation,
      from: chosenMove.from,
      to: chosenMove.to,
      promo: chosenMove.promo || null,
      eliminated: eliminatedThisTurn
    });

    return { ok: true, state: next, move: chosenMove, notation };
  }

  function resignPlayer(state, owner) {
    if (state.winner !== null || state.draw || state.eliminated[owner]) {
      return { ok: false };
    }
    const next = cloneState(state);
    eliminatePlayer(next, owner, `${PLAYER_NAMES[owner]} hat aufgegeben.`);
    for (const p of PLAYERS) {
      next.inCheck[p] = !next.eliminated[p] && isInCheck(next, p);
    }
    if (next.winner === null && next.turn === owner) {
      next.turn = nextActivePlayer(next, owner);
      next.enPassant[next.turn] = null;
    }
    next.moveHistory.push({
      owner,
      notation: 'Aufgabe',
      resign: true
    });
    return { ok: true, state: next };
  }

  global.ThreeManChessEngine = {
    NUM_CELLS,
    CELLS,
    COORD_TO_ID,
    BACK_RANKS,
    PLAYERS,
    PLAYER_NAMES,
    PLAYER_KEYS,
    newGame,
    coordLabel,
    parseCoord,
    getBoardGeometry,
    getKnightElbow,
    getLegalMovesForSquare,
    getAllLegalMoves,
    applyMove,
    resignPlayer,
    isInCheck,
    isSquareAttacked
  };
})(typeof window !== 'undefined' ? window : globalThis);
