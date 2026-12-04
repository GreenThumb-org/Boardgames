/* Mensch ärgere Dich nicht – Spiellogik nach offiziellen Schmidt-Spiele-Regeln
 *
 * Reines Zustandsmodell ohne DOM- oder Netzwerkabhängigkeiten.
 * Alle Zustandsübergänge (newGame, apply, tick, drop) sind unveränderlich (immutable).
 */
(function (global) {
  'use strict';

  const BOT_DELAY = 700;
  const NOMOVE_DELAY = 1400;

  // 40 Felder im Uhrzeigersinn [col, row] auf einem 11x11-Raster (0..10)
  const TRACK = [
    // 0..4 (Unten-Links Start aufwärts)
    [4, 10], [4, 9], [4, 8], [4, 7], [4, 6],
    // 5..8 (nach links)
    [3, 6], [2, 6], [1, 6], [0, 6],
    // 9 (Wende links)
    [0, 5],
    // 10..14 (Oben-Links Start nach rechts)
    [0, 4], [1, 4], [2, 4], [3, 4], [4, 4],
    // 15..18 (aufwärts)
    [4, 3], [4, 2], [4, 1], [4, 0],
    // 19 (Wende oben)
    [5, 0],
    // 20..24 (Oben-Rechts Start abwärts)
    [6, 0], [6, 1], [6, 2], [6, 3], [6, 4],
    // 25..28 (nach rechts)
    [7, 4], [8, 4], [9, 4], [10, 4],
    // 29 (Wende rechts)
    [10, 5],
    // 30..34 (Unten-Rechts Start nach links)
    [10, 6], [9, 6], [8, 6], [7, 6], [6, 6],
    // 35..38 (abwärts)
    [6, 7], [6, 8], [6, 9], [6, 10],
    // 39 (Wende unten vor Ziel Unten-Links)
    [5, 10]
  ];

  // 4 Ecken im Uhrzeigersinn: 0 Unten-Links, 1 Oben-Links, 2 Oben-Rechts, 3 Unten-Rechts
  const CORNERS = [
    {
      startTrack: 0,
      arrowDir: [0, -1],
      homeSlots: [[0.85, 7.85], [2.15, 7.85], [0.85, 9.15], [2.15, 9.15]],
      goalCells: [[5, 9], [5, 8], [5, 7], [5, 6]]
    },
    {
      startTrack: 10,
      arrowDir: [1, 0],
      homeSlots: [[0.85, 0.85], [2.15, 0.85], [0.85, 2.15], [2.15, 2.15]],
      goalCells: [[1, 5], [2, 5], [3, 5], [4, 5]]
    },
    {
      startTrack: 20,
      arrowDir: [0, 1],
      homeSlots: [[7.85, 0.85], [9.15, 0.85], [7.85, 2.15], [9.15, 2.15]],
      goalCells: [[5, 1], [5, 2], [5, 3], [5, 4]]
    },
    {
      startTrack: 30,
      arrowDir: [-1, 0],
      homeSlots: [[7.85, 7.85], [9.15, 7.85], [7.85, 9.15], [9.15, 9.15]],
      goalCells: [[9, 5], [8, 5], [7, 5], [6, 5]]
    }
  ];

  const BOT_NAMES = ['Bot Rot', 'Bot Blau', 'Bot Grün', 'Bot Gelb'];

  function resolveNow(now) {
    return Number.isFinite(now) ? now : Date.now();
  }

  function globalTrackOf(state, seat, relPos) {
    const cornerIdx = state.corners[seat];
    return (CORNERS[cornerIdx].startTrack + relPos) % 40;
  }

  function posCoord(state, seat, pos, pieceIndex) {
    const corner = CORNERS[state.corners[seat]];
    if (pos === -1) {
      return corner.homeSlots[pieceIndex].slice();
    }
    if (pos >= 0 && pos <= 39) {
      return TRACK[(corner.startTrack + pos) % 40].slice();
    }
    if (pos >= 40 && pos <= 43) {
      return corner.goalCells[pos - 40].slice();
    }
    return corner.homeSlots[pieceIndex].slice();
  }

  function pieceCoord(state, seat, pieceIndex) {
    if (!state || !state.pieces || !state.pieces[seat]) return [0, 0];
    return posCoord(state, seat, state.pieces[seat][pieceIndex], pieceIndex);
  }

  function goalCount(state, seat) {
    if (!state || !state.pieces || !state.pieces[seat]) return 0;
    const pcs = state.pieces[seat];
    let count = 0;
    for (let i = 0; i < pcs.length; i++) {
      if (pcs[i] >= 40 && pcs[i] <= 43) count++;
    }
    return count;
  }

  // Dreimal-Würfeln-Regel: Keine eigene Figur auf 0..39 UND alle Figuren im Ziel
  // stehen lückenlos am oberen Ende (pos >= 44 - goalCount).
  function canThreeRoll(state, seat) {
    if (!state || !state.pieces || !state.pieces[seat]) return false;
    const pcs = state.pieces[seat];
    const gCount = goalCount(state, seat);
    const minGoalPos = 44 - gCount;
    for (let i = 0; i < pcs.length; i++) {
      const p = pcs[i];
      if (p >= 0 && p <= 39) return false;
      if (p >= 40 && p <= 43 && p < minGoalPos) return false;
    }
    return true;
  }

  function findOpponentOnGlobal(state, seat, targetGlobal) {
    for (let oppSeat = 0; oppSeat < state.pieces.length; oppSeat++) {
      if (oppSeat === seat) continue;
      if (state.active && !state.active.includes(oppSeat)) continue;
      const oppPieces = state.pieces[oppSeat];
      for (let p = 0; p < oppPieces.length; p++) {
        const pos = oppPieces[p];
        if (pos >= 0 && pos <= 39 && globalTrackOf(state, oppSeat, pos) === targetGlobal) {
          return { seat: oppSeat, piece: p };
        }
      }
    }
    return null;
  }

  function computeLegalMoves(state, seat, dice) {
    if (!state || !state.pieces || !state.pieces[seat]) return [];
    if (!Number.isInteger(dice) || dice < 1 || dice > 6) return [];

    const ownPieces = state.pieces[seat];
    const strictGoal = !state.options || state.options.strictGoal !== false;
    const schlagzwang = !!(state.options && state.options.schlagzwang);

    let moves = [];

    for (let p = 0; p < 4; p++) {
      const from = ownPieces[p];
      if (from === -1) {
        if (dice !== 6) continue;
        if (ownPieces.includes(0)) continue;
        const to = 0;
        const targetGlobal = globalTrackOf(state, seat, to);
        moves.push({
          piece: p,
          from,
          to,
          fromCoord: posCoord(state, seat, from, p),
          toCoord: posCoord(state, seat, to, p),
          captures: findOpponentOnGlobal(state, seat, targetGlobal)
        });
      } else if (from >= 0 && from <= 43) {
        const to = from + dice;
        if (to > 43) continue;
        if (ownPieces.includes(to)) continue;

        if (to >= 40) {
          if (strictGoal) {
            let blockedInGoal = false;
            const checkStart = Math.max(40, from + 1);
            for (let sq = checkStart; sq <= to - 1; sq++) {
              if (ownPieces.includes(sq)) {
                blockedInGoal = true;
                break;
              }
            }
            if (blockedInGoal) continue;
          }
          moves.push({
            piece: p,
            from,
            to,
            fromCoord: posCoord(state, seat, from, p),
            toCoord: posCoord(state, seat, to, p),
            captures: null
          });
        } else {
          const targetGlobal = globalTrackOf(state, seat, to);
          moves.push({
            piece: p,
            from,
            to,
            fromCoord: posCoord(state, seat, from, p),
            toCoord: posCoord(state, seat, to, p),
            captures: findOpponentOnGlobal(state, seat, targetGlobal)
          });
        }
      }
    }

    // Startfeld-Räumungspflicht, solange noch eigene Figuren im Haus (-1) stehen
    const hasHomePiece = ownPieces.some(pos => pos === -1);
    if (hasHomePiece) {
      const ownOnStart = ownPieces.includes(0);
      if (dice === 6 && !ownOnStart) {
        moves = moves.filter(m => m.from === -1);
      } else {
        const startMoves = moves.filter(m => m.from === 0);
        if (startMoves.length > 0) {
          moves = startMoves;
        }
      }
    }

    // Optionaler Schlagzwang (nach Startfeld-Räumungspflicht)
    if (schlagzwang) {
      const captureMoves = moves.filter(m => m.captures !== null);
      if (captureMoves.length > 0) {
        moves = captureMoves;
      }
    }

    return moves;
  }

  function nextActiveSeat(active, playerCount, fromSeat) {
    if (!active || active.length === 0) return fromSeat;
    for (let k = 1; k <= playerCount; k++) {
      const candidate = (fromSeat + k) % playerCount;
      if (active.includes(candidate)) return candidate;
    }
    return active[0];
  }

  function beginTurn(state, nextSeat, ts) {
    const maxAttempts = canThreeRoll(state, nextSeat) ? 3 : 1;
    return Object.assign({}, state, {
      turn: nextSeat,
      turnPhase: 'roll',
      dice: null,
      attempt: 1,
      maxAttempts,
      rollsLeft: maxAttempts,
      legalMoves: [],
      autoAdvanceAt: 0,
      nextBotAt: ts + BOT_DELAY
    });
  }

  function newGame(options, seats, now) {
    const opts = options || {};
    const seatList = Array.isArray(seats) ? seats : [0];
    const ts = resolveNow(now);

    const humanCount = seatList.length;
    const requestedBots = Number(opts.bots) || 0;
    const playerCount = Math.min(4, Math.max(humanCount, requestedBots, humanCount < 2 ? 2 : humanCount));

    const active = Array.from({ length: playerCount }, (_, i) => i);
    const isBot = Array.from({ length: playerCount }, (_, i) => i >= humanCount);
    const botNames = BOT_NAMES.slice(0, playerCount);
    const corners = playerCount === 2 ? [0, 2] : (playerCount === 3 ? [0, 1, 2] : [0, 1, 2, 3]);
    const pieces = Array.from({ length: playerCount }, () => [-1, -1, -1, -1]);

    const cleanOptions = {
      bots: requestedBots,
      schlagzwang: !!opts.schlagzwang,
      strictGoal: opts.strictGoal !== false,
      _test: !!opts._test
    };

    const state = {
      playerCount,
      humanCount,
      active,
      isBot,
      botNames,
      corners,
      pieces,
      options: cleanOptions,
      turn: 0,
      turnPhase: 'roll',
      dice: null,
      rollSeq: 0,
      attempt: 1,
      maxAttempts: 3,
      rollsLeft: 3,
      legalMoves: [],
      lastEvent: null,
      winner: null,
      over: false,
      autoAdvanceAt: 0,
      nextBotAt: ts + BOT_DELAY
    };

    const maxAttempts = canThreeRoll(state, 0) ? 3 : 1;
    state.maxAttempts = maxAttempts;
    state.rollsLeft = maxAttempts;
    return state;
  }

  function apply(state, seat, action, now) {
    if (!state || state.over || !action || typeof action !== 'object') return null;
    if (seat !== state.turn || !state.active.includes(seat)) return null;

    const ts = resolveNow(now);

    if (action.t === 'roll') {
      if (state.turnPhase !== 'roll' || state.rollsLeft <= 0) return null;

      // Beim 1. Versuch maxAttempts dynamisch prüfen (hilfreich auch für Direkt-Tests an state.pieces)
      const curMaxAttempts = state.attempt === 1
        ? (canThreeRoll(state, seat) ? 3 : 1)
        : state.maxAttempts;
      const curRollsLeft = state.attempt === 1 ? curMaxAttempts : state.rollsLeft;

      let dice;
      if (
        state.options &&
        state.options._test === true &&
        Number.isInteger(action._testDice) &&
        action._testDice >= 1 &&
        action._testDice <= 6
      ) {
        dice = action._testDice;
      } else {
        dice = Math.floor(Math.random() * 6) + 1;
      }

      const rollSeq = (state.rollSeq || 0) + 1;
      const legalMoves = computeLegalMoves(state, seat, dice);

      if (legalMoves.length > 0) {
        return Object.assign({}, state, {
          turnPhase: 'move',
          dice,
          rollSeq,
          maxAttempts: curMaxAttempts,
          rollsLeft: curRollsLeft - 1,
          legalMoves,
          lastEvent: { type: 'roll', seat, dice },
          autoAdvanceAt: 0,
          nextBotAt: ts + BOT_DELAY
        });
      }

      // 6 gewährt IMMER einen Bonuswurf (solange nicht gewonnen), selbst wenn alle Figuren blockiert sind
      if (dice === 6) {
        const nextMax = canThreeRoll(state, seat) ? 3 : 1;
        return Object.assign({}, state, {
          turnPhase: 'roll',
          dice,
          rollSeq,
          attempt: 1,
          maxAttempts: nextMax,
          rollsLeft: nextMax,
          legalMoves: [],
          lastEvent: { type: 'roll', seat, dice },
          autoAdvanceAt: 0,
          nextBotAt: ts + BOT_DELAY
        });
      }

      // Weiterer Versuch im Dreimal-Würfeln
      if (curRollsLeft > 1) {
        return Object.assign({}, state, {
          turnPhase: 'roll',
          dice,
          rollSeq,
          attempt: state.attempt + 1,
          maxAttempts: curMaxAttempts,
          rollsLeft: curRollsLeft - 1,
          legalMoves: [],
          lastEvent: { type: 'roll', seat, dice },
          autoAdvanceAt: 0,
          nextBotAt: ts + BOT_DELAY
        });
      }

      // Kein Zug möglich und keine Würfe übrig
      return Object.assign({}, state, {
        turnPhase: 'nomove',
        dice,
        rollSeq,
        maxAttempts: curMaxAttempts,
        rollsLeft: 0,
        legalMoves: [],
        lastEvent: { type: 'nomove', seat, dice },
        autoAdvanceAt: ts + NOMOVE_DELAY,
        nextBotAt: ts + BOT_DELAY
      });
    }

    if (action.t === 'move') {
      if (state.turnPhase !== 'move') return null;
      if (!Number.isInteger(action.piece) || action.piece < 0 || action.piece > 3) return null;

      const move = state.legalMoves.find(m => m.piece === action.piece);
      if (!move) return null;

      const pieces = state.pieces.map(arr => arr.slice());
      pieces[seat][move.piece] = move.to;
      if (move.captures) {
        pieces[move.captures.seat][move.captures.piece] = -1;
      }

      const won = pieces[seat].every(pos => pos >= 40 && pos <= 43);
      const eventType = won
        ? 'win'
        : (move.captures ? 'capture' : (move.from < 40 && move.to >= 40 ? 'goal' : 'move'));

      const lastEvent = {
        type: eventType,
        seat,
        dice: state.dice,
        piece: move.piece,
        from: move.from,
        to: move.to,
        fromCoord: move.fromCoord.slice(),
        toCoord: move.toCoord.slice()
      };
      if (move.captures) {
        lastEvent.capturedSeat = move.captures.seat;
      }

      if (won) {
        return Object.assign({}, state, {
          pieces,
          turnPhase: 'roll',
          rollsLeft: 0,
          legalMoves: [],
          lastEvent,
          winner: seat,
          over: true,
          autoAdvanceAt: 0,
          nextBotAt: 0
        });
      }

      const afterMoveState = Object.assign({}, state, { pieces, lastEvent });

      // Bei einer 6 erhält derselbe Spieler einen Bonuswurf
      if (state.dice === 6) {
        const nextMax = canThreeRoll(afterMoveState, seat) ? 3 : 1;
        return Object.assign({}, afterMoveState, {
          turn: seat,
          turnPhase: 'roll',
          dice: null,
          attempt: 1,
          maxAttempts: nextMax,
          rollsLeft: nextMax,
          legalMoves: [],
          autoAdvanceAt: 0,
          nextBotAt: ts + BOT_DELAY
        });
      }

      const nextSeat = nextActiveSeat(state.active, state.playerCount, seat);
      return beginTurn(afterMoveState, nextSeat, ts);
    }

    if (action.t === 'ack') {
      if (state.turnPhase !== 'nomove') return null;
      const nextSeat = nextActiveSeat(state.active, state.playerCount, seat);
      return beginTurn(state, nextSeat, ts);
    }

    return null;
  }

  function isOpponentStartGlobal(state, seat, globalIdx) {
    for (let i = 0; i < state.active.length; i++) {
      const oppSeat = state.active[i];
      if (oppSeat === seat) continue;
      if (CORNERS[state.corners[oppSeat]].startTrack === globalIdx) return true;
    }
    return false;
  }

  // KI-Zugauswahl: Ziel > Schlagen > eigenes Startfeld räumen > fremdes Startfeld verlassen > vorderste Figur
  function chooseBotMove(state, seat) {
    const moves = state.legalMoves;
    if (!moves || moves.length === 0) return 0;
    if (moves.length === 1) return moves[0].piece;

    let bestMove = moves[0];
    let bestScore = -Infinity;

    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      let score = 0;

      // 1. Ins Ziel ziehen / im Ziel aufrücken
      if (m.to >= 40) {
        score += (m.from < 40 ? 100000 : 90000) + m.to * 20;
      }

      // 2. Gegner schlagen (bevorzugt weit fortgeschrittene Gegnerfiguren)
      if (m.captures) {
        const oppProgress = Math.max(0, state.pieces[m.captures.seat][m.captures.piece]);
        score += 50000 + oppProgress * 15;
      }

      // 3. Eigenes Startfeld räumen (oder aus Haus herauskommen)
      if (m.from === 0) {
        score += 30000;
      } else if (m.from === -1) {
        score += 25000;
      }

      // 4. Fremdes Startfeld verlassen (und möglichst nicht auf einem landen)
      if (m.from >= 0 && m.from <= 39) {
        const fromGlobal = globalTrackOf(state, seat, m.from);
        if (isOpponentStartGlobal(state, seat, fromGlobal)) {
          score += 20000;
        }
      }
      if (m.to >= 0 && m.to <= 39 && !m.captures) {
        const toGlobal = globalTrackOf(state, seat, m.to);
        if (isOpponentStartGlobal(state, seat, toGlobal)) {
          score -= 500;
        }
      }

      // 5. Vorderste Figur bevorzugen
      score += Math.max(0, m.from) * 10 + m.to;

      if (score > bestScore) {
        bestScore = score;
        bestMove = m;
      }
    }

    return bestMove.piece;
  }

  function tick(state, now) {
    if (!state || state.over) return null;
    const ts = resolveNow(now);

    if (state.turnPhase === 'nomove' && state.autoAdvanceAt && ts >= state.autoAdvanceAt) {
      const nextSeat = nextActiveSeat(state.active, state.playerCount, state.turn);
      return beginTurn(state, nextSeat, ts);
    }

    if (state.isBot[state.turn] && ts >= (state.nextBotAt || 0)) {
      if (state.turnPhase === 'roll') {
        return apply(state, state.turn, { t: 'roll' }, ts);
      }
      if (state.turnPhase === 'move') {
        const piece = chooseBotMove(state, state.turn);
        return apply(state, state.turn, { t: 'move', piece }, ts);
      }
      if (state.turnPhase === 'nomove') {
        return apply(state, state.turn, { t: 'ack' }, ts);
      }
    }

    return null;
  }

  function drop(state, seat) {
    if (!state || !state.active.includes(seat)) return state;

    const active = state.active.filter(s => s !== seat);
    const pieces = state.pieces.map((arr, idx) =>
      idx === seat ? arr.map(pos => (pos >= 0 && pos <= 39 ? -1 : pos)) : arr.slice()
    );

    const hasActiveHuman = active.some(s => !state.isBot[s]);
    const over = state.over || active.length < 2 || !hasActiveHuman;

    let nextState = Object.assign({}, state, {
      active,
      pieces,
      over
    });

    if (over) {
      nextState.legalMoves = [];
      nextState.autoAdvanceAt = 0;
      nextState.nextBotAt = 0;
      return nextState;
    }

    if (state.turn === seat) {
      const nextSeat = nextActiveSeat(active, state.playerCount, seat);
      return beginTurn(nextState, nextSeat, Date.now());
    }

    if (state.turnPhase === 'move' && state.dice != null) {
      nextState.legalMoves = computeLegalMoves(nextState, state.turn, state.dice);
    }

    return nextState;
  }

  const api = {
    TRACK,
    CORNERS,
    newGame,
    apply,
    tick,
    drop,
    goalCount,
    pieceCoord,
    canThreeRoll,
    computeLegalMoves
  };

  global.MadnEngine = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
