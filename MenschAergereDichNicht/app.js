/* Mensch ärgere Dich nicht – Oberfläche, Seiten-HUD, Würfelanimation & Tastatursteuerung */
(function () {
  'use strict';

  const E = window.MadnEngine;
  const { h, colorOf, scoreboard } = window.GT;

  const COLOR_NAMES = ['Rot', 'Blau', 'Grün', 'Gelb'];
  const GOAL_LABELS = ['a', 'b', 'c', 'd'];

  function buildAllPlayers(s, humanPlayers) {
    const count = s.playerCount || humanPlayers.length || 2;
    const list = [];
    for (let i = 0; i < count; i++) {
      const isBot = !!(s.isBot && s.isBot[i]);
      const human = !isBot && humanPlayers[i] ? humanPlayers[i] : null;
      const botFallback = (s.botNames && s.botNames[i]) || ('Bot ' + (COLOR_NAMES[i] || (i + 1)));
      const name = human ? human.name : (isBot ? botFallback : ('Spieler ' + (i + 1)));
      const inActive = Array.isArray(s.active) ? s.active.includes(i) : true;
      const left = human ? (!!human.left || !inActive) : !inActive;
      const online = human ? !!human.online : true;
      list.push({ name, online, left, isBot, colorName: COLOR_NAMES[i] || '' });
    }
    return list;
  }

  function capturedSeatOf(moveOrEv) {
    if (!moveOrEv) return null;
    if (typeof moveOrEv.capturedSeat === 'number') return moveOrEv.capturedSeat;
    if (moveOrEv.captures && typeof moveOrEv.captures === 'object' && typeof moveOrEv.captures.seat === 'number') {
      return moveOrEv.captures.seat;
    }
    if (typeof moveOrEv.captures === 'number') return moveOrEv.captures;
    return null;
  }

  function describePos(pos) {
    if (pos === -1) return 'Haus B';
    if (pos === 0) return 'Startfeld A';
    if (pos > 0 && pos < 40) return 'Feld ' + (pos + 1);
    if (pos >= 40 && pos <= 43) return 'Ziel ' + GOAL_LABELS[pos - 40];
    return 'Feld';
  }

  function describeMove(m, allPlayers) {
    let title = 'Figur ' + (m.piece + 1);
    let detail = describePos(m.from) + ' → ' + describePos(m.to);
    let tag = null;
    let tagClass = '';

    const capSeat = capturedSeatOf(m);
    if (capSeat !== null) {
      const victim = allPlayers[capSeat] ? allPlayers[capSeat].name : (COLOR_NAMES[capSeat] || 'Gegner');
      tag = 'Schlägt ' + victim;
      tagClass = 'capture';
    } else if (m.from < 40 && m.to >= 40) {
      tag = 'Ins Ziel ' + GOAL_LABELS[m.to - 40];
      tagClass = 'goal';
    } else if (m.from >= 40 && m.to >= 40) {
      tag = 'Aufrücken';
      tagClass = 'goal';
    } else if (m.from === -1 && m.to === 0) {
      tag = 'Rauskommen';
      tagClass = 'exit';
    }

    if (m.from === -1 && m.to === 0) {
      detail = 'Aus Haus B auf Startfeld A setzen';
    } else if (m.from === 0 && m.to < 40) {
      detail = 'Startfeld A räumen → Feld ' + (m.to + 1);
    }

    return { title, detail, tag, tagClass };
  }

  function formatEventBanner(s, allPlayers) {
    const ev = s.lastEvent;
    const actorOf = seat => (allPlayers[seat] ? allPlayers[seat].name : ('Spieler ' + (seat + 1)));

    if (!ev) {
      return {
        cls: '',
        tag: 'Start',
        text: actorOf(s.turn) + ' beginnt die Partie. Würfle eine 6 zum Herauskommen!'
      };
    }

    const actor = actorOf(ev.seat);
    const bonusSuffix = !s.over && ev.dice === 6 ? ' · Bonuswurf!' : '';

    switch (ev.type) {
      case 'win':
        return {
          cls: 'ev-win',
          tag: 'Sieg',
          text: actor + ' hat alle 4 Figuren sicher ins Ziel gebracht!'
        };
      case 'capture': {
        const capSeat = capturedSeatOf(ev);
        const victim = capSeat !== null ? actorOf(capSeat) : 'eine Figur';
        return {
          cls: 'ev-capture',
          tag: 'Rauswurf',
          text: actor + ' schlägt ' + victim + ' zurück ins Haus B' + bonusSuffix
        };
      }
      case 'goal': {
        const goals = E.goalCount(s, ev.seat);
        const slot = typeof ev.to === 'number' && ev.to >= 40 ? ' (' + GOAL_LABELS[ev.to - 40] + ')' : '';
        return {
          cls: 'ev-goal',
          tag: 'Im Ziel',
          text: actor + ' zieht ins Ziel' + slot + ' – ' + goals + '/4 gesichert' + bonusSuffix
        };
      }
      case 'move': {
        if (ev.from === -1) {
          return {
            cls: 'ev-bonus',
            tag: 'Startfeld',
            text: actor + ' kommt mit einer 6 aus dem Haus aufs Startfeld A' + bonusSuffix
          };
        }
        if (ev.dice === 6) {
          return {
            cls: 'ev-bonus',
            tag: 'Bonus 6',
            text: actor + ' zieht 6 Felder weiter und erhält einen Bonuswurf!'
          };
        }
        const steps = ev.dice || (typeof ev.to === 'number' && typeof ev.from === 'number' ? ev.to - ev.from : '');
        return {
          cls: '',
          tag: 'Zug',
          text: actor + ' zieht Figur ' + ((ev.piece ?? 0) + 1) + (steps ? ' um ' + steps + (steps === 1 ? ' Auge' : ' Augen') : '') + ' weiter.'
        };
      }
      case 'nomove':
        return {
          cls: 'ev-nomove',
          tag: 'Kein Zug',
          text: actor + (ev.dice ? ' würfelt eine ' + ev.dice + ' – ' : ' – ') + 'kein gültiger Zug möglich.'
        };
      case 'roll':
        if (ev.dice === 6) {
          const blocked = s.turnPhase === 'roll' && s.turn === ev.seat;
          return {
            cls: 'ev-bonus',
            tag: 'Bonus 6',
            text: blocked
              ? actor + ' würfelt eine 6 (alle Figuren blockiert, aber Bonuswurf!).'
              : actor + ' würfelt eine 6! Bonuswurf nach diesem Zug.'
          };
        }
        return {
          cls: '',
          tag: 'Wurf ' + ev.dice,
          text: actor + ' würfelt eine ' + ev.dice + '.'
        };
      default:
        return {
          cls: '',
          tag: 'Info',
          text: actor + ' ist am Zug.'
        };
    }
  }

  function mount(el, api) {
    let state = null;
    let allPlayers = [];
    let selectedPiece = null;
    let hoverPiece = null;
    let lastRollSeq = null;
    let isRolling = false;
    let rollTimer = null;
    let hoverFrame = 0;
    let hoverClearTimer = null;
    let actedKey = '';
    let fallbackUnlockTimer = null;

    // Top-Scoreboard
    const scoresEl = h('div', { class: 'scores madn-scores' });

    // Spielfeld links
    const boardWrap = h('div', { class: 'madn-board-wrap' });
    const boardStage = h('div', { class: 'madn-board-stage' }, boardWrap);

    // Status- & Würfel-Karte rechts
    const seatDot = h('span', { class: 'dot' });
    const seatLabel = h('span');
    const seatPill = h('div', { class: 'madn-seat-pill' }, seatDot, seatLabel);
    const attemptPill = h('div', { class: 'madn-attempt-pill' });
    const statusTop = h('div', { class: 'madn-status-top' }, seatPill, attemptPill);

    const turnEl = h('div', { class: 'turn madn-turn' });
    const phaseHintEl = h('p', { class: 'madn-phase-hint' });

    const diceStage = h('div', {
      class: 'madn-dice-stage',
      onclick: () => { if (canRollNow()) triggerRoll(); }
    });
    const diceReadout = h('div', { class: 'madn-dice-readout' });
    const btnRoll = h('button', {
      type: 'button',
      class: 'btn primary madn-roll-btn',
      id: 'btn-roll',
      onclick: () => triggerRoll()
    }, 'Würfeln');
    const btnAck = h('button', {
      type: 'button',
      class: 'btn madn-ack-btn',
      id: 'btn-ack',
      hidden: true,
      onclick: () => triggerAck()
    }, 'Weiter (Kein Zug)');
    const btnAgain = h('button', {
      type: 'button',
      class: 'btn primary madn-again-btn',
      id: 'btn-again',
      hidden: true,
      onclick: () => api.restart()
    }, 'Neues Spiel');

    const diceControls = h('div', { class: 'madn-dice-controls' }, diceReadout, btnRoll, btnAck, btnAgain);
    const diceRow = h('div', { class: 'madn-dice-row' }, diceStage, diceControls);
    const statusCard = h('div', { class: 'panel madn-status-card' }, statusTop, turnEl, phaseHintEl, diceRow);

    // Ereignis-Banner
    const eventTag = h('span', { class: 'madn-event-tag' });
    const eventText = h('span');
    const eventBanner = h('div', { class: 'madn-event-banner', role: 'status', 'aria-live': 'polite' }, eventTag, eventText);

    // Zug-Auswahl (Move-Hints)
    const movesTitle = h('h2', null, 'Mögliche Züge');
    const movesSub = h('span', { class: 'madn-moves-sub' });
    const movesHead = h('div', { class: 'madn-moves-head' }, movesTitle, movesSub);
    const movesList = h('div', { class: 'madn-moves-list' });
    const movesCard = h('div', { class: 'panel madn-moves-card', hidden: true }, movesHead, movesList);

    // Figuren-Stand & Aktive Regeln
    const overviewHead = h('div', { class: 'madn-moves-head' },
      h('h2', null, 'Figuren-Stand'),
      h('span', { class: 'madn-moves-sub' }, 'Haus · Bahn · Ziel'));
    const overviewRows = h('div', { class: 'madn-overview-rows' });
    const rulePills = h('div', { class: 'madn-rule-pills' });
    const overviewCard = h('div', { class: 'panel madn-overview-card' }, overviewHead, overviewRows, rulePills);

    // Tastatur-Kurzhilfe
    const shortcutsEl = h('div', { class: 'madn-shortcuts' });
    shortcutsEl.innerHTML =
      '<kbd>Leertaste</kbd> / <kbd>Enter</kbd> Würfeln &amp; Bestätigen &middot; ' +
      '<kbd>1</kbd>–<kbd>4</kbd> Zug wählen &middot; ' +
      '<kbd>&larr;</kbd><kbd>&rarr;</kbd> / <kbd>Tab</kbd> Figuren wechseln';

    const hud = h('div', { class: 'madn-hud' }, statusCard, eventBanner, movesCard, overviewCard, shortcutsEl);
    const layout = h('div', { class: 'madn-layout' }, boardStage, hud);

    el.replaceChildren(scoresEl, layout);

    function currentKey() {
      if (!state) return '';
      return state.turn + ':' + state.turnPhase + ':' + state.rollSeq + ':' + (state.over ? 1 : 0);
    }

    function lockAction() {
      actedKey = currentKey();
      clearTimeout(fallbackUnlockTimer);
      fallbackUnlockTimer = setTimeout(() => { actedKey = ''; }, 1500);
    }

    function isHumanMine() {
      return !!(state && !state.over && state.turn === api.me && !(state.isBot && state.isBot[api.me]));
    }

    function canRollNow() {
      return isHumanMine() && state.turnPhase === 'roll';
    }

    function canMoveNow() {
      return isHumanMine() && state.turnPhase === 'move' && Array.isArray(state.legalMoves) && state.legalMoves.length > 0;
    }

    function canAckNow() {
      return isHumanMine() && state.turnPhase === 'nomove';
    }

    function triggerRoll() {
      if (!canRollNow()) return;
      if (actedKey === currentKey()) return;
      lockAction();
      api.act({ t: 'roll' });
    }

    function triggerAck() {
      if (!canAckNow()) return;
      if (actedKey === currentKey()) return;
      lockAction();
      api.act({ t: 'ack' });
    }

    function triggerMove(pieceIndex) {
      if (!canMoveNow()) return;
      const valid = state.legalMoves.some(m => m.piece === pieceIndex);
      if (!valid) return;
      if (actedKey === currentKey()) return;
      lockAction();
      if (hoverFrame) {
        cancelAnimationFrame(hoverFrame);
        hoverFrame = 0;
      }
      clearTimeout(hoverClearTimer);
      hoverPiece = null;
      selectedPiece = null;
      api.act({ t: 'move', piece: pieceIndex });
    }

    function startRollAnimation() {
      isRolling = true;
      clearTimeout(rollTimer);
      renderDiceView();
      rollTimer = setTimeout(() => {
        isRolling = false;
        renderDiceView();
      }, 500);
    }

    function renderDiceView() {
      if (!state || !window.MadnGraphics) return;
      const diceSvg = window.MadnGraphics.renderDice(state.dice, {
        seat: state.turn,
        rolling: isRolling
      });
      diceStage.classList.toggle('is-rolling', isRolling);
      diceStage.classList.toggle('can-roll', canRollNow());
      if (canRollNow()) {
        diceStage.setAttribute('title', 'Klicken zum Würfeln (Leertaste)');
      } else {
        diceStage.removeAttribute('title');
      }
      diceStage.replaceChildren(diceSvg);
    }

    function scheduleHoverUpdate(nextHover) {
      const normalized = typeof nextHover === 'number' ? nextHover : null;
      clearTimeout(hoverClearTimer);
      if (normalized === null) {
        if (hoverPiece === null) return;
        hoverClearTimer = setTimeout(() => {
          if (hoverPiece === null) return;
          hoverPiece = null;
          if (hoverFrame) cancelAnimationFrame(hoverFrame);
          hoverFrame = requestAnimationFrame(() => {
            hoverFrame = 0;
            if (!state) return;
            renderBoardView(false);
            syncMoveButtonsActive();
          });
        }, 90);
        return;
      }
      if (hoverPiece === normalized) return;
      hoverPiece = normalized;
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
      hoverFrame = requestAnimationFrame(() => {
        hoverFrame = 0;
        if (!state) return;
        renderBoardView(false);
        syncMoveButtonsActive();
      });
    }

    function syncMoveButtonsActive() {
      const activePiece = hoverPiece !== null ? hoverPiece : selectedPiece;
      const buttons = movesList.querySelectorAll('.madn-move-btn');
      buttons.forEach(btn => {
        btn.classList.toggle('is-active', Number(btn.dataset.piece) === activePiece);
      });
    }

    function renderBoardView(restoreBoardFocus) {
      if (!state || !window.MadnGraphics) return;
      const interactive = canMoveNow();
      const boardSvg = window.MadnGraphics.renderBoard(state, {
        mySeat: api.me,
        interactive,
        selectedPiece: interactive ? selectedPiece : null,
        hoverPiece: interactive ? hoverPiece : null,
        onSelectMove: pieceIndex => triggerMove(pieceIndex),
        onHoverPiece: pieceOrNull => {
          if (!canMoveNow()) return;
          scheduleHoverUpdate(pieceOrNull);
        }
      });
      boardWrap.replaceChildren(boardSvg);

      if (restoreBoardFocus && interactive && selectedPiece !== null) {
        const focusTarget =
          boardSvg.querySelector('[data-piece="' + selectedPiece + '"][tabindex]') ||
          boardSvg.querySelector('[tabindex="0"]');
        if (focusTarget && typeof focusTarget.focus === 'function') {
          focusTarget.focus({ preventScroll: true });
        }
      }
    }

    boardWrap.addEventListener('focusin', e => {
      if (!canMoveNow()) return;
      const node = e.target && e.target.closest ? e.target.closest('[data-piece]') : null;
      if (node && node.dataset.piece !== undefined) {
        selectedPiece = Number(node.dataset.piece);
        syncMoveButtonsActive();
      }
    });

    function renderMovesPanel() {
      if (!canMoveNow()) {
        movesCard.hidden = true;
        movesList.replaceChildren();
        return;
      }

      movesCard.hidden = false;
      movesSub.textContent = state.legalMoves.length === 1
        ? '1 gültiger Zug (Zugzwang)'
        : state.legalMoves.length + ' Optionen · Taste 1–' + state.legalMoves.length;

      const items = state.legalMoves.map((m, idx) => {
        const info = describeMove(m, allPlayers);
        const isActive = (hoverPiece !== null ? hoverPiece : selectedPiece) === m.piece;
        const btn = h('button', {
          type: 'button',
          class: 'madn-move-btn' + (isActive ? ' is-active' : ''),
          'data-piece': String(m.piece),
          onmouseenter: () => scheduleHoverUpdate(m.piece),
          onmouseleave: () => scheduleHoverUpdate(null),
          onfocus: () => { selectedPiece = m.piece; scheduleHoverUpdate(m.piece); },
          onblur: () => scheduleHoverUpdate(null),
          onclick: () => triggerMove(m.piece)
        },
          h('span', { class: 'madn-move-key' }, String(idx + 1)),
          h('span', { class: 'madn-move-body' },
            h('span', { class: 'madn-move-title' }, info.title),
            h('span', { class: 'madn-move-detail' }, info.detail)),
          info.tag ? h('span', { class: 'madn-move-tag ' + info.tagClass }, info.tag) : null
        );
        return btn;
      });

      movesList.replaceChildren(...items);
    }

    function renderOverviewPanel() {
      const rows = allPlayers.map((p, seat) => {
        const pcs = (state.pieces && state.pieces[seat]) || [-1, -1, -1, -1];
        const inHome = pcs.filter(pos => pos === -1).length;
        const onTrack = pcs.filter(pos => pos >= 0 && pos < 40).length;
        const inGoal = E.goalCount(state, seat);
        const activeTurn = !state.over && state.turn === seat;

        return h('div', {
          class: 'madn-overview-row' + (activeTurn ? ' active-turn' : '')
        },
          h('span', { class: 'madn-overview-name' },
            h('span', { class: 'dot', style: 'background:' + colorOf(seat) }),
            h('span', null, p.name + (seat === api.me ? ' (du)' : ''))),
          h('span', { class: 'madn-overview-stats' },
            h('span', null, 'B: ', h('b', null, String(inHome))),
            h('span', null, 'Bahn: ', h('b', null, String(onTrack))),
            h('span', null, 'Ziel: ', h('b', null, inGoal + '/4')))
        );
      });
      overviewRows.replaceChildren(...rows);

      const opts = state.options || {};
      rulePills.replaceChildren(
        h('span', { class: 'madn-rule-pill' }, 'Schlagzwang: ' + (opts.schlagzwang ? 'An' : 'Aus')),
        h('span', { class: 'madn-rule-pill' }, 'Ziel-Überspringen: ' + (opts.strictGoal === false ? 'Erlaubt' : 'Verboten'))
      );
    }

    function renderStatusAndBanner() {
      const mine = isHumanMine();
      statusCard.classList.toggle('is-mine', mine);

      const displaySeat = state.over && state.winner !== null && state.winner !== undefined
        ? state.winner
        : state.turn;
      const seatInfo = allPlayers[displaySeat] || { name: 'Spieler ' + (displaySeat + 1), colorName: COLOR_NAMES[displaySeat] || '' };

      seatDot.style.background = colorOf(displaySeat);
      seatDot.style.color = colorOf(displaySeat);
      seatLabel.textContent = (seatInfo.colorName ? seatInfo.colorName + ' · ' : '') +
        seatInfo.name + (seatInfo.isBot ? ' (KI)' : '');

      const isBonusSixTurn = !state.over &&
        state.turnPhase === 'roll' &&
        state.lastEvent &&
        state.lastEvent.seat === state.turn &&
        state.lastEvent.dice === 6;

      // 3-Würfe-Versuchszähler & Wurf-Status-Pill
      if (state.over) {
        attemptPill.className = 'madn-attempt-pill';
        attemptPill.textContent = 'Partie beendet';
      } else if (state.maxAttempts > 1) {
        const shownAttempt = Math.min(state.maxAttempts, Math.max(1, Number(state.attempt) || 1));
        attemptPill.className = 'madn-attempt-pill';
        attemptPill.textContent = 'Versuch ' + shownAttempt + '/' + state.maxAttempts;
      } else if (isBonusSixTurn || (state.turnPhase === 'move' && state.dice === 6)) {
        attemptPill.className = 'madn-attempt-pill';
        attemptPill.textContent = 'Bonuswurf (6)';
      } else {
        attemptPill.className = 'madn-attempt-pill muted';
        attemptPill.textContent = 'Versuch 1/1';
      }

      // Zug-Überschrift & Phasen-Erklärung
      turnEl.className = 'turn madn-turn' + (mine ? ' mine' : '');
      if (state.over) {
        if (state.winner !== null && state.winner !== undefined && allPlayers[state.winner]) {
          turnEl.textContent = state.winner === api.me
            ? 'Du hast gewonnen!'
            : allPlayers[state.winner].name + ' hat gewonnen!';
          phaseHintEl.textContent = api.isHost
            ? 'Alle 4 Figuren sind im Ziel. Starte eine Revanche mit denselben Spielern!'
            : 'Alle 4 Figuren sind im Ziel. Der Host kann ein neues Spiel starten.';
        } else {
          turnEl.textContent = 'Spiel beendet';
          phaseHintEl.textContent = api.isHost
            ? 'Nicht genügend aktive Spieler übrig. Du kannst ein neues Spiel starten.'
            : 'Das Spiel wurde vorzeitig beendet.';
        }
      } else if (mine) {
        turnEl.textContent = 'Du bist am Zug';
        if (state.turnPhase === 'roll') {
          if (isBonusSixTurn) {
            phaseHintEl.textContent = 'Bonuswurf für deine 6 – würfle direkt nochmal!';
          } else if (state.maxAttempts > 1) {
            const shownAttempt = Math.min(state.maxAttempts, Math.max(1, Number(state.attempt) || 1));
            phaseHintEl.textContent = 'Dreimal würfeln aktiv (Versuch ' + shownAttempt + '/' + state.maxAttempts + '): Würfle eine 6 zum Herauskommen.';
          } else {
            phaseHintEl.textContent = 'Klicke auf „Würfeln“ oder drücke die Leertaste.';
          }
        } else if (state.turnPhase === 'move') {
          const hasHome = state.pieces[api.me].some(p => p === -1);
          const allExit = state.legalMoves.length > 0 && state.legalMoves.every(m => m.from === -1 && m.to === 0);
          const forcedClearStart = hasHome && state.legalMoves.length === 1 && state.legalMoves[0].from === 0;
          const forcedCapture = !!(state.options && state.options.schlagzwang && state.legalMoves.some(m => capturedSeatOf(m) !== null));

          if (allExit) {
            phaseHintEl.textContent = '6 gewürfelt! Setze eine Figur aus Haus B auf dein Startfeld A (danach Bonuswurf).';
          } else if (forcedClearStart) {
            phaseHintEl.textContent = 'Startfeld-Pflicht: Du musst dein Startfeld A sofort räumen!';
          } else if (forcedCapture) {
            phaseHintEl.textContent = 'Schlagzwang aktiv: Du musst eine gegnerische Figur schlagen!';
          } else {
            phaseHintEl.textContent = 'Wähle eine markierte Figur für ' + state.dice +
              (state.dice === 1 ? ' Auge' : ' Augen') + (state.dice === 6 ? ' (danach Bonuswurf!).' : '.');
          }
        } else {
          phaseHintEl.textContent = 'Mit einer ' + state.dice + ' ist kein gültiger Zug möglich.';
        }
      } else {
        const curName = (allPlayers[state.turn] && allPlayers[state.turn].name) || ('Spieler ' + (state.turn + 1));
        const bot = !!(state.isBot && state.isBot[state.turn]);
        turnEl.textContent = curName + ' ist am Zug';
        if (state.turnPhase === 'roll') {
          phaseHintEl.textContent = bot
            ? curName + ' würfelt…' + (state.maxAttempts > 1 ? ' (Versuch ' + (state.attempt || 1) + '/' + state.maxAttempts + ')' : '')
            : 'Wartet auf den Wurf' + (state.maxAttempts > 1 ? ' (Versuch ' + (state.attempt || 1) + '/' + state.maxAttempts + ')' : '') + '…';
        } else if (state.turnPhase === 'move') {
          phaseHintEl.textContent = bot
            ? curName + ' zieht mit einer ' + state.dice + '…'
            : curName + ' wählt eine Figur für ' + state.dice + '…';
        } else {
          phaseHintEl.textContent = curName + ' hat mit ' + state.dice + ' keinen gültigen Zug.';
        }
      }

      // Würfel-Text & Aktionsbuttons
      if (state.dice !== null && state.dice !== undefined) {
        diceReadout.replaceChildren(
          'Augenzahl: ' + state.dice,
          state.dice === 6 && !state.over ? h('span', null, ' · Bonus 6') : null
        );
      } else {
        diceReadout.replaceChildren(h('span', null, state.over ? 'Spiel beendet' : 'Bereit zum Würfeln'));
      }

      btnRoll.hidden = state.over || canAckNow();
      btnRoll.disabled = !canRollNow();
      btnRoll.textContent = canRollNow() && isBonusSixTurn
        ? 'Bonuswurf würfeln'
        : 'Würfeln';

      btnAck.hidden = !canAckNow();
      btnAgain.hidden = !(api.isHost && state.over);

      // Ereignis-Banner
      const evInfo = formatEventBanner(state, allPlayers);
      eventBanner.className = 'madn-event-banner' + (evInfo.cls ? ' ' + evInfo.cls : '');
      eventTag.textContent = evInfo.tag;
      eventText.textContent = evInfo.text;
    }

    function cycleBoardPiece(delta) {
      if (!canMoveNow()) return;
      const movable = [];
      state.legalMoves.forEach(m => {
        if (!movable.includes(m.piece)) movable.push(m.piece);
      });
      if (!movable.length) return;
      const curIdx = selectedPiece !== null ? movable.indexOf(selectedPiece) : -1;
      const nextIdx = curIdx < 0
        ? (delta > 0 ? 0 : movable.length - 1)
        : (curIdx + delta + movable.length) % movable.length;
      selectedPiece = movable[nextIdx];
      hoverPiece = selectedPiece;
      renderBoardView(true);
      syncMoveButtonsActive();
    }

    function onKeyDown(e) {
      if (e.defaultPrevented) return;
      if (!state || state.over || e.ctrlKey || e.metaKey || e.altKey) return;
      const tag = e.target && e.target.tagName ? e.target.tagName : '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!isHumanMine()) return;

      const key = e.key;
      const onNativeButton = !!(e.target && e.target.closest && e.target.closest('button'));

      if (key === ' ' || key === 'Enter') {
        if (onNativeButton) return;
        if (canRollNow()) {
          e.preventDefault();
          triggerRoll();
        } else if (canAckNow()) {
          e.preventDefault();
          triggerAck();
        } else if (canMoveNow()) {
          const allExit = state.legalMoves.every(m => m.from === -1 && m.to === 0);
          if (selectedPiece !== null && state.legalMoves.some(m => m.piece === selectedPiece)) {
            e.preventDefault();
            triggerMove(selectedPiece);
          } else if (state.legalMoves.length === 1 || allExit) {
            e.preventDefault();
            triggerMove(state.legalMoves[0].piece);
          }
        }
        return;
      }

      if (/^[1-4]$/.test(key) && canMoveNow()) {
        const idx = Number(key) - 1;
        if (idx < state.legalMoves.length) {
          e.preventDefault();
          triggerMove(state.legalMoves[idx].piece);
        } else if (state.legalMoves.some(m => m.piece === idx)) {
          e.preventDefault();
          triggerMove(idx);
        }
        return;
      }

      if (canMoveNow()) {
        if (key === 'ArrowRight' || key === 'ArrowDown') {
          e.preventDefault();
          cycleBoardPiece(1);
        } else if (key === 'ArrowLeft' || key === 'ArrowUp') {
          e.preventDefault();
          cycleBoardPiece(-1);
        } else if (key === 'Escape') {
          selectedPiece = null;
          scheduleHoverUpdate(null);
        }
      }
    }

    window.addEventListener('keydown', onKeyDown);

    function update(nextState, humanPlayers) {
      const prevKey = currentKey();
      state = nextState;
      allPlayers = buildAllPlayers(state, humanPlayers || []);

      if (currentKey() !== prevKey) {
        actedKey = '';
        clearTimeout(fallbackUnlockTimer);
      }

      // Ungültige Auswahl nach Phasenwechsel bereinigen
      if (!canMoveNow()) {
        selectedPiece = null;
        hoverPiece = null;
        clearTimeout(hoverClearTimer);
      } else {
        if (selectedPiece !== null && !state.legalMoves.some(m => m.piece === selectedPiece)) {
          selectedPiece = null;
        }
        if (hoverPiece !== null && !state.legalMoves.some(m => m.piece === hoverPiece)) {
          hoverPiece = null;
        }
        if (selectedPiece === null && state.legalMoves.length === 1) {
          selectedPiece = state.legalMoves[0].piece;
        }
      }

      // Würfelanimation auslösen, sobald s.rollSeq sich ändert
      const seqChanged = lastRollSeq !== null && state.rollSeq !== lastRollSeq;
      lastRollSeq = state.rollSeq;

      scoreboard(
        scoresEl,
        allPlayers,
        api.me,
        i => E.goalCount(state, i) + '/4',
        state.over ? null : state.turn
      );

      renderStatusAndBanner();
      renderMovesPanel();
      renderOverviewPanel();
      renderBoardView(false);

      if (seqChanged) {
        startRollAnimation();
      } else {
        renderDiceView();
      }
    }

    return {
      update,
      destroy() {
        window.removeEventListener('keydown', onKeyDown);
        clearTimeout(rollTimer);
        clearTimeout(hoverClearTimer);
        clearTimeout(fallbackUnlockTimer);
        if (hoverFrame) cancelAnimationFrame(hoverFrame);
      }
    };
  }

  window.GT.start({
    id: 'madn',
    title: ['Mensch ärgere', 'Dich nicht'],
    lead: 'Der deutsche Spieleklassiker nach offiziellen Schmidt-Spiele-Regeln: Würfle eine 6 zum Rauskommen, wirf Mitspieler zurück ins Haus und bringe alle 4 Figuren sicher ins Ziel.',
    rules: [
      '<b>Herauskommen &amp; Bonuswurf:</b> Aus dem Haus (<b>B</b>) kommst du nur mit einer <b>6</b> auf dein Startfeld (<b>A</b>). Jede gewürfelte <b>6</b> bringt einen <b>Zusatzwurf</b>.',
      '<b>Dreimal würfeln:</b> Hast du keine Figur auf der Laufbahn (und stehen Figuren im Ziel bereits lückenlos aufgerückt), darfst du bis zu <b>3-mal würfeln</b>.',
      '<b>Startfeld räumen:</b> Solange noch eigene Figuren im Haus warten, musst du dein <b>Startfeld A sofort frei machen</b>, sobald du kannst.',
      '<b>Zugzwang &amp; Schlagen:</b> Jeder gültige Wurf muss gezogen werden. Landest du auf einer <b>fremden Figur</b>, wandert sie zurück ins Haus (eigene Figuren blockieren).',
      '<b>Ziel (a–d):</b> Nach einer vollen Runde ziehst du passgenau ins Ziel ein. Standardmäßig dürfen eigene Figuren im Ziel <b>nicht übersprungen</b> werden. Wer zuerst alle <b>4 Figuren im Ziel</b> hat, gewinnt!'
    ],
    min: 1,
    max: 4,
    options: [
      {
        key: 'bots',
        label: 'KI-Mitspieler (Bots)',
        default: 2,
        choices: [
          [2, 'Bei Solo 1 Bot (mind. 2 Spieler)'],
          [4, 'Auf 4 Spieler mit Bots auffüllen'],
          [0, 'Keine Bots']
        ]
      },
      {
        key: 'schlagzwang',
        label: 'Schlagzwang',
        default: false,
        choices: [
          [false, 'Aus (Offizielle Schmidt-Regel)'],
          [true, 'An (Schlagen ist Pflicht)']
        ]
      },
      {
        key: 'strictGoal',
        label: 'Überspringen im Ziel',
        default: true,
        choices: [
          [true, 'Verboten (Klassisch aufrücken)'],
          [false, 'Erlaubt']
        ]
      }
    ],
    engine: E,
    mount
  });
})();
