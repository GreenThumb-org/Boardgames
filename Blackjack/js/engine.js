// Blackjack – Official 6-Deck Casino Blackjack Engine with Bot Dealer (Hits < 17, Stands >= 17)
// Pure ES module (zero DOM/network dependencies; supports 1–6 live free-join seats)

export const MIN_PLAYERS = 1;
export const MAX_PLAYERS = 6;
export const STARTING_CHIPS = 1500;
export const MIN_BET = 10;
export const SHOE_DECKS = 6;
export const RESHUFFLE_THRESHOLD = 52;
export const MAX_SPLIT_HANDS = 4;

const SUITS = ['s', 'h', 'd', 'c'];
const RANKS = ['2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K', 'A'];

export const RANK_DISPLAY = {
  '2': '2', '3': '3', '4': '4', '5': '5', '6': '6', '7': '7', '8': '8', '9': '9',
  'T': '10', 'J': 'J', 'Q': 'Q', 'K': 'K', 'A': 'A'
};

const BETTING_COUNTDOWN_MS = 14000;
const DEALER_STEP_DELAY_MS = 820;
const ROUND_END_PAUSE_MS = 6000;
const MAX_LOGS = 36;

export function parseCard(code) {
  if (!code || typeof code !== 'string' || code.length < 2 || code === '??') return null;
  const rank = code[0].toUpperCase();
  const suit = code[1].toLowerCase();
  if (!RANKS.includes(rank) || !SUITS.includes(suit)) return null;
  const bjValue = rank === 'A' ? 11 : (['T', 'J', 'Q', 'K'].includes(rank) ? 10 : Number(rank));
  return { code: rank + suit, rank, suit, bjValue };
}

export function createShoe(numDecks = SHOE_DECKS) {
  const cards = [];
  for (let d = 0; d < numDecks; d++) {
    for (const s of SUITS) {
      for (const r of RANKS) {
        cards.push(r + s);
      }
    }
  }
  return cards;
}

export function shuffleCards(cards, rng = null) {
  const a = cards.slice();
  const nextInt = (max) => {
    if (typeof rng === 'function') return Math.floor(rng() * max);
    const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null;
    if (c && typeof c.getRandomValues === 'function') {
      const buf = new Uint32Array(1);
      c.getRandomValues(buf);
      return buf[0] % max;
    }
    return Math.floor(Math.random() * max);
  };
  for (let i = a.length - 1; i > 0; i--) {
    const j = nextInt(i + 1);
    const tmp = a[i];
    a[i] = a[j];
    a[j] = tmp;
  }
  return a;
}

/**
 * Evaluates a Blackjack hand:
 * - Aces count as 11 unless total > 21, then reduced by 10 to 1.
 * - Natural Blackjack = exactly 2 cards totaling 21 on an unsplit hand.
 */
export function evaluateBlackjackHand(cardCodes, isSplitHand = false) {
  const parsed = [];
  let hasHidden = false;
  for (const c of cardCodes || []) {
    if (c === '??') {
      hasHidden = true;
      continue;
    }
    const p = typeof c === 'string' ? parseCard(c) : c;
    if (p) parsed.push(p);
  }

  let total = 0;
  let acesAs11 = 0;
  for (const c of parsed) {
    total += c.bjValue;
    if (c.rank === 'A') acesAs11 += 1;
  }

  while (total > 21 && acesAs11 > 0) {
    total -= 10;
    acesAs11 -= 1;
  }

  const isSoft = acesAs11 > 0 && total <= 21;
  const isBust = total > 21;
  const isNaturalBlackjack = !hasHidden && !isSplitHand && parsed.length === 2 && total === 21;

  let label = String(total);
  if (isNaturalBlackjack) {
    label = 'Blackjack (21)';
  } else if (isBust) {
    label = `Überkauft (${total})`;
  } else if (isSoft && total < 21) {
    label = `${total - 10} / ${total}`;
  }

  return {
    total,
    isSoft,
    isBust,
    isNaturalBlackjack,
    hasHidden,
    cardCount: parsed.length,
    label
  };
}

export class BlackjackHostEngine {
  constructor(hostPlayer, opts = {}) {
    this.rng = typeof opts.rng === 'function' ? opts.rng : null;
    this.isPublic = opts.isPublic !== false;
    this.tableName = String(opts.tableName || '').trim().slice(0, 26);

    // Phases: 'betting' | 'insurance' | 'player_turns' | 'dealer_turn' | 'round_end' | 'session_over'
    this.phase = 'betting';
    this.roundNumber = 1;
    this.shoe = shuffleCards(createShoe(SHOE_DECKS), this.rng);
    this.shoeTotal = this.shoe.length;

    this.players = []; // Seated players (max 6, sorted by seat 0..5)
    this.dealer = {
      cards: [],
      holeRevealed: false,
      status: ''
    };

    this.actingSeat = -1;
    this.actingHandIndex = 0;

    this.bettingDeadlineAt = 0;
    this.nextDealerStepAt = 0;
    this.nextRoundAt = 0;
    this.roundEndPaused = false;

    this.transferSeq = 0;
    this.recentTransfer = null;
    this.actionSeq = 0;
    this.sessionSummary = null;
    this.logs = [];

    if (hostPlayer && hostPlayer.id) {
      this.addOrReconnectPlayer(hostPlayer, true);
      if (!this.tableName) {
        this.tableName = `${this.players[0].name}s Salon`;
      }
      this._log(`Blackjack-Tisch eröffnet – Bot-Dealer zieht bis 16 und hält ab 17.`, 'system');
    }
  }

  _log(text, kind = 'info') {
    this.logs.push({
      id: `${this.roundNumber}_${this.logs.length + 1}`,
      round: this.roundNumber,
      text,
      kind
    });
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
  }

  _drawCard() {
    if (this.shoe.length === 0) {
      this.shoe = shuffleCards(createShoe(SHOE_DECKS), this.rng);
      this.shoeTotal = this.shoe.length;
    }
    return this.shoe.pop();
  }

  _checkShoeReshuffle() {
    if (this.shoe.length < RESHUFFLE_THRESHOLD) {
      this.shoe = shuffleCards(createShoe(SHOE_DECKS), this.rng);
      this.shoeTotal = this.shoe.length;
      this._log('Kartenschuh (6 Decks) wurde frisch gemischt.', 'system');
    }
  }

  _firstFreeSeat() {
    const taken = new Set(this.players.map(p => p.seat));
    for (let s = 0; s < MAX_PLAYERS; s++) {
      if (!taken.has(s)) return s;
    }
    return -1;
  }

  _makeHand(bet = 0, isSplit = false, splitAces = false) {
    return {
      cards: [],
      bet,
      isSplit,
      splitAces,
      doubled: false,
      surrendered: false,
      stood: false,
      outcome: '', // 'blackjack' | 'win' | 'push' | 'lose' | 'bust' | 'surrender'
      payout: 0    // Total chips returned to player on this hand
    };
  }

  _makePlayer(id, name, seat, isHost = false) {
    return {
      id: String(id),
      name: String(name || `Gast ${seat + 1}`).trim().slice(0, 18) || `Gast ${seat + 1}`,
      seat,
      isHost: !!isHost,
      online: true,
      chips: STARTING_CHIPS,
      pendingChips: 0,
      // Betting state for next/current round
      stagedBet: 0,
      lastBet: 50,
      betConfirmed: false,
      participating: false,
      // Insurance state
      insuranceBet: 0,
      insuranceDecided: false,
      insurancePayout: 0,
      // Active hands (1 normally, up to 4 when splitting pairs)
      hands: [],
      stats: {
        roundsWon: 0,
        blackjacks: 0,
        biggestWin: 0,
        chipsGiven: 0,
        chipsReceived: 0
      }
    };
  }

  setPublicVisibility(isPub) {
    this.isPublic = !!isPub;
    return this.isPublic;
  }

  /**
   * Free-Join: Players can take any free seat (0..5) at ANY time, even mid-round!
   * - If phase === 'betting', they can immediately bet in the current round.
   * - If a round is mid-deal, they sit cleanly and automatically join the next betting phase.
   */
  addOrReconnectPlayer({ id, name }, isHost = false) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { ok: false, reason: 'Ungültige Spieler-ID.' };
    const cleanName = String(name || '').trim().slice(0, 18);

    const existing = this.players.find(p => p.id === cleanId);
    if (existing) {
      existing.online = true;
      if (cleanName) existing.name = cleanName;
      return { ok: true, seat: existing.seat, reconnected: true };
    }

    if (this.phase === 'session_over') {
      return { ok: false, reason: 'Dieser Tisch befindet sich bereits in der Endabrechnung.' };
    }

    const freeSeat = this._firstFreeSeat();
    if (freeSeat < 0) {
      return { ok: false, reason: 'Alle 6 Plätze an diesem Tisch sind belegt.' };
    }

    const player = this._makePlayer(cleanId, cleanName || `Spieler ${freeSeat + 1}`, freeSeat, isHost);
    this.players.push(player);
    this.players.sort((a, b) => a.seat - b.seat);

    if (!isHost) {
      this._log(
        this.phase === 'betting'
          ? `${player.name} hat Platz ${freeSeat + 1} eingenommen (1.500 Chips).`
          : `${player.name} hat Platz ${freeSeat + 1} eingenommen (steigt nächste Runde ein).`,
        'system'
      );
    }

    return { ok: true, seat: freeSeat, reconnected: false };
  }

  markOffline(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p) return false;
    p.online = false;
    return true;
  }

  removePlayer(playerId, now = Date.now()) {
    const idx = this.players.findIndex(p => p.id === playerId);
    if (idx < 0) return false;
    const p = this.players[idx];
    if (p.isHost) return false;

    const wasActing = this.phase === 'player_turns' && p.seat === this.actingSeat;
    this._log(`${p.name} hat den Tisch verlassen.`, 'system');
    this.players.splice(idx, 1);

    if (this.phase === 'betting') {
      this._maybeAutoStartDeal(now);
    } else if (this.phase === 'insurance') {
      this._checkInsuranceCompletion(now);
    } else if (wasActing) {
      this._advanceToNextHandOrDealer(now);
    }
    return true;
  }

  getPlayerBySeat(seat) {
    return this.players.find(p => p.seat === seat) || null;
  }

  // ============================================================================
  // Phase 1: Betting ('betting')
  // ============================================================================
  stageBet(playerId, rawAmount, confirm = false, now = Date.now()) {
    if (this.phase !== 'betting') {
      return { ok: false, reason: 'Einsätze sind nur vor dem Austeilen möglich.' };
    }
    const p = this.players.find(x => x.id === playerId);
    if (!p) return { ok: false, reason: 'Spieler nicht gefunden.' };
    if (p.chips < MIN_BET && p.stagedBet === 0) {
      return { ok: false, reason: 'Nicht genug Chips für den Mindesteinsatz.' };
    }

    // Refund previous stagedBet back to stack before applying new stagedBet
    const totalAvail = p.chips + p.stagedBet;
    let target = Math.floor(Number(rawAmount) || 0);
    if (target < 0) target = 0;
    if (target > totalAvail) target = totalAvail;

    if (confirm && target < Math.min(MIN_BET, totalAvail)) {
      return { ok: false, reason: `Mindesteinsatz beträgt ${MIN_BET} Chips.` };
    }

    p.chips = totalAvail - target;
    p.stagedBet = target;
    p.betConfirmed = !!confirm && target > 0;
    if (target > 0) p.lastBet = target;

    // Start a gentle 14s multi-player betting timer once the first player confirms a bet
    if (p.betConfirmed && this.bettingDeadlineAt === 0 && this._betCapablePlayers().length > 1) {
      this.bettingDeadlineAt = now + BETTING_COUNTDOWN_MS;
    }

    this.actionSeq += 1;
    this._maybeAutoStartDeal(now);
    return { ok: true };
  }

  _betCapablePlayers() {
    return this.players.filter(p => p.online && (p.chips + p.stagedBet) >= MIN_BET);
  }

  _maybeAutoStartDeal(now = Date.now()) {
    if (this.phase !== 'betting') return false;
    const capable = this._betCapablePlayers();
    const anyConfirmed = this.players.some(p => p.betConfirmed && p.stagedBet > 0);
    if (!anyConfirmed) return false;

    const allCapableConfirmed = capable.every(p => p.betConfirmed && p.stagedBet > 0);
    if (allCapableConfirmed) {
      return this.dealRound(now).ok;
    }
    return false;
  }

  dealRound(now = Date.now()) {
    if (this.phase !== 'betting') {
      return { ok: false, reason: 'Runde läuft bereits.' };
    }

    // Auto-confirm anyone who placed chips in their circle before timer expired
    for (const p of this.players) {
      if (p.stagedBet > 0 && !p.betConfirmed) {
        p.betConfirmed = true;
      }
    }

    const participants = this.players.filter(p => p.betConfirmed && p.stagedBet > 0);
    if (participants.length === 0) {
      this.bettingDeadlineAt = 0;
      return { ok: false, reason: 'Mindestens ein Spieler muss einen Einsatz platzieren.' };
    }

    this._checkShoeReshuffle();
    this.bettingDeadlineAt = 0;
    this.dealer = { cards: [], holeRevealed: false, status: '' };

    for (const p of this.players) {
      p.insuranceBet = 0;
      p.insuranceDecided = false;
      p.insurancePayout = 0;
      if (p.betConfirmed && p.stagedBet > 0) {
        p.participating = true;
        p.hands = [this._makeHand(p.stagedBet, false, false)];
        p.stagedBet = 0;
      } else {
        p.participating = false;
        p.hands = [];
        // Refund unconfirmed 0/partial
        if (p.stagedBet > 0) {
          p.chips += p.stagedBet;
          p.stagedBet = 0;
        }
      }
      p.betConfirmed = false;
    }

    // Deal 1st card to each participant, 1st (upcard) to Dealer, 2nd card to each participant, 2nd (hole) to Dealer
    for (const p of participants) p.hands[0].cards.push(this._drawCard());
    this.dealer.cards.push(this._drawCard());
    for (const p of participants) p.hands[0].cards.push(this._drawCard());
    this.dealer.cards.push(this._drawCard());

    this._log(`Runde #${this.roundNumber} ausgeteilt (${participants.length} aktive Box${participants.length > 1 ? 'en' : ''}).`, 'hand');

    const dealerUp = parseCard(this.dealer.cards[0]);
    const dealerEval = evaluateBlackjackHand(this.dealer.cards, false);

    // If Dealer shows an Ace -> offer Insurance (2:1) before peeking!
    if (dealerUp && dealerUp.rank === 'A') {
      const canAnyoneInsure = participants.some(p => {
        const insCost = Math.floor(p.hands[0].bet / 2);
        return insCost > 0 && p.chips >= insCost;
      });

      if (canAnyoneInsure) {
        this.phase = 'insurance';
        for (const p of participants) {
          const insCost = Math.floor(p.hands[0].bet / 2);
          if (insCost <= 0 || p.chips < insCost) {
            p.insuranceDecided = true;
          }
        }
        this._checkInsuranceCompletion(now);
        return { ok: true };
      }
    }

    // If Dealer shows a 10-value card (or Ace with nobody able to insure) and has Natural Blackjack -> immediate peek & settle!
    if (dealerEval.isNaturalBlackjack) {
      this.dealer.holeRevealed = true;
      this.dealer.status = 'Blackjack!';
      this._log('Bot-Dealer hat einen natürlichen Blackjack!', 'dealer');
      this._settleAllHands(now);
      return { ok: true };
    }

    // Mark any player Natural Blackjacks as stood immediately
    for (const p of participants) {
      const ev = evaluateBlackjackHand(p.hands[0].cards, false);
      if (ev.isNaturalBlackjack) {
        p.hands[0].stood = true;
      }
    }

    this._beginPlayerTurns(now);
    return { ok: true };
  }

  // ============================================================================
  // Phase 2: Insurance ('insurance' when Dealer upcard is Ace)
  // ============================================================================
  decideInsurance(playerId, takeInsurance, now = Date.now()) {
    if (this.phase !== 'insurance') {
      return { ok: false, reason: 'Aktuell wird keine Versicherung angeboten.' };
    }
    const p = this.players.find(x => x.id === playerId && x.participating);
    if (!p || p.insuranceDecided) {
      return { ok: false, reason: 'Versicherung bereits entschieden.' };
    }

    if (takeInsurance) {
      const cost = Math.floor(p.hands[0].bet / 2);
      if (cost > 0 && p.chips >= cost) {
        p.chips -= cost;
        p.insuranceBet = cost;
        this._log(`${p.name} versichert sich für ${cost} Chips.`, 'action');
      }
    }
    p.insuranceDecided = true;
    this.actionSeq += 1;
    this._checkInsuranceCompletion(now);
    return { ok: true };
  }

  _checkInsuranceCompletion(now = Date.now()) {
    if (this.phase !== 'insurance') return;
    const participants = this.players.filter(p => p.participating);
    if (!participants.every(p => p.insuranceDecided)) return;

    const dealerEval = evaluateBlackjackHand(this.dealer.cards, false);
    if (dealerEval.isNaturalBlackjack) {
      this.dealer.holeRevealed = true;
      this.dealer.status = 'Blackjack!';
      // Pay 2:1 insurance (return original insuranceBet + 2 * insuranceBet = 3 * insuranceBet)
      for (const p of participants) {
        if (p.insuranceBet > 0) {
          const ret = p.insuranceBet * 3;
          p.chips += ret;
          p.insurancePayout = ret;
          this._log(`${p.name} erhält ${ret} Chips aus der 2:1-Versicherung!`, 'win');
        }
      }
      this._log('Bot-Dealer deckt Blackjack auf!', 'dealer');
      this._settleAllHands(now);
      return;
    }

    this._log('Dealer hat keinen Blackjack – Versicherungen eingezogen.', 'info');
    for (const p of participants) {
      const ev = evaluateBlackjackHand(p.hands[0].cards, false);
      if (ev.isNaturalBlackjack) p.hands[0].stood = true;
    }
    this._beginPlayerTurns(now);
  }

  // ============================================================================
  // Phase 3: Player Turns ('player_turns')
  // ============================================================================
  _beginPlayerTurns(now) {
    this.phase = 'player_turns';
    this.actingSeat = -1;
    this.actingHandIndex = 0;
    this._advanceToNextHandOrDealer(now);
  }

  _isHandFinished(hand) {
    if (!hand) return true;
    if (hand.stood || hand.surrendered) return true;
    const ev = evaluateBlackjackHand(hand.cards, hand.isSplit);
    return ev.isBust || ev.total >= 21;
  }

  _advanceToNextHandOrDealer(now = Date.now()) {
    const participants = this.players.filter(p => p.participating);
    for (const p of participants) {
      if (p.seat < this.actingSeat) continue;
      const startH = p.seat === this.actingSeat ? this.actingHandIndex : 0;
      for (let hIdx = startH; hIdx < p.hands.length; hIdx++) {
        if (!this._isHandFinished(p.hands[hIdx])) {
          this.actingSeat = p.seat;
          this.actingHandIndex = hIdx;
          return;
        }
      }
    }

    // All player hands are finished -> transition to Bot Dealer!
    this._beginDealerTurn(now);
  }

  getLegalActionsForPlayer(playerId) {
    if (this.phase !== 'player_turns') return null;
    const p = this.players.find(x => x.id === playerId);
    if (!p || !p.participating || p.seat !== this.actingSeat) return null;
    const hand = p.hands[this.actingHandIndex];
    if (!hand || this._isHandFinished(hand)) return null;

    const isInitialTwo = hand.cards.length === 2;
    const canAffordMatch = p.chips >= hand.bet;
    const c0 = parseCard(hand.cards[0]);
    const c1 = parseCard(hand.cards[1]);
    const isPair = isInitialTwo && c0 && c1 && c0.bjValue === c1.bjValue;

    return {
      canHit: !hand.splitAces,
      canStand: true,
      canDouble: isInitialTwo && canAffordMatch && !hand.splitAces,
      canSplit: isPair && canAffordMatch && p.hands.length < MAX_SPLIT_HANDS,
      canSurrender: isInitialTwo && !hand.isSplit
    };
  }

  applyAction(playerId, actionType, now = Date.now()) {
    const legal = this.getLegalActionsForPlayer(playerId);
    if (!legal) {
      return { ok: false, reason: 'Du bist gerade nicht am Zug.' };
    }

    const p = this.players.find(x => x.id === playerId);
    const hand = p.hands[this.actingHandIndex];
    const act = String(actionType || '').toLowerCase();
    this.actionSeq += 1;

    if (act === 'hit') {
      if (!legal.canHit) return { ok: false, reason: 'Karte ziehen hier nicht möglich.' };
      const drawn = this._drawCard();
      hand.cards.push(drawn);
      const ev = evaluateBlackjackHand(hand.cards, hand.isSplit);
      if (ev.isBust) {
        this._log(`${p.name} zieht ${RANK_DISPLAY[drawn[0]]} und überkauft sich (${ev.total}).`, 'action');
      } else if (ev.total === 21) {
        hand.stood = true;
        this._log(`${p.name} erreicht 21!`, 'action');
      }
      if (this._isHandFinished(hand)) {
        this._advanceToNextHandOrDealer(now);
      }
      return { ok: true };
    }

    if (act === 'stand') {
      hand.stood = true;
      const ev = evaluateBlackjackHand(hand.cards, hand.isSplit);
      this._log(`${p.name} hält bei ${ev.total}.`, 'action');
      this._advanceToNextHandOrDealer(now);
      return { ok: true };
    }

    if (act === 'double') {
      if (!legal.canDouble) return { ok: false, reason: 'Verdoppeln nicht möglich.' };
      p.chips -= hand.bet;
      hand.bet *= 2;
      hand.doubled = true;
      hand.cards.push(this._drawCard());
      hand.stood = true;
      const ev = evaluateBlackjackHand(hand.cards, hand.isSplit);
      this._log(
        ev.isBust
          ? `${p.name} verdoppelt auf ${hand.bet} und überkauft (${ev.total}).`
          : `${p.name} verdoppelt auf ${hand.bet} (${ev.total}).`,
        'action'
      );
      this._advanceToNextHandOrDealer(now);
      return { ok: true };
    }

    if (act === 'split') {
      if (!legal.canSplit) return { ok: false, reason: 'Teilen (Split) nicht möglich.' };
      const secondCard = hand.cards.pop();
      const firstParsed = parseCard(hand.cards[0]);
      const splittingAces = firstParsed?.rank === 'A';

      p.chips -= hand.bet;
      hand.isSplit = true;
      hand.splitAces = splittingAces;

      const newHand = this._makeHand(hand.bet, true, splittingAces);
      newHand.cards.push(secondCard);

      // Deal 1 fresh card onto each split hand immediately
      hand.cards.push(this._drawCard());
      newHand.cards.push(this._drawCard());

      if (splittingAces) {
        // Standard casino rule: Split Aces receive 1 card each and stand automatically
        hand.stood = true;
        newHand.stood = true;
      }

      p.hands.splice(this.actingHandIndex + 1, 0, newHand);
      this._log(`${p.name} teilt das Paar in zwei Hände (je ${hand.bet} Chips).`, 'action');

      if (this._isHandFinished(hand)) {
        this._advanceToNextHandOrDealer(now);
      }
      return { ok: true };
    }

    if (act === 'surrender') {
      if (!legal.canSurrender) return { ok: false, reason: 'Aufgeben nur mit den ersten 2 Karten möglich.' };
      hand.surrendered = true;
      hand.stood = true;
      this._log(`${p.name} gibt die Hand auf (halber Einsatz zurück).`, 'action');
      this._advanceToNextHandOrDealer(now);
      return { ok: true };
    }

    return { ok: false, reason: 'Unbekannte Aktion.' };
  }

  hostSkipInactiveTurn(now = Date.now()) {
    if (this.phase === 'insurance') {
      for (const p of this.players) {
        if (p.participating && !p.insuranceDecided) {
          p.insuranceDecided = true;
        }
      }
      this._checkInsuranceCompletion(now);
      return { ok: true };
    }
    if (this.phase === 'player_turns' && this.actingSeat >= 0) {
      const p = this.getPlayerBySeat(this.actingSeat);
      if (p) {
        this._log(`Host überspringt Zug von ${p.name} (Halten).`, 'system');
        return this.applyAction(p.id, 'stand', now);
      }
    }
    return { ok: false, reason: 'Kein offener Zug.' };
  }

  // ============================================================================
  // Phase 4: Bot Dealer Turn ('dealer_turn' — Hits < 17, Stands >= 17)
  // ============================================================================
  _anyLiveContenderNeedsDealerDraw() {
    for (const p of this.players) {
      if (!p.participating) continue;
      for (const h of p.hands) {
        if (h.surrendered) continue;
        const ev = evaluateBlackjackHand(h.cards, h.isSplit);
        if (!ev.isBust && !ev.isNaturalBlackjack) {
          return true;
        }
      }
    }
    return false;
  }

  _beginDealerTurn(now = Date.now()) {
    this.actingSeat = -1;
    this.actingHandIndex = 0;
    this.phase = 'dealer_turn';
    this.dealer.holeRevealed = true;

    const ev = evaluateBlackjackHand(this.dealer.cards, false);
    this.dealer.status = ev.label;

    // If every player busted, surrendered, or has natural Blackjack, Dealer just reveals hole card and settles!
    if (!this._anyLiveContenderNeedsDealerDraw() || ev.total >= 17) {
      this.nextDealerStepAt = now + (DEALER_STEP_DELAY_MS * 0.75);
    } else {
      this.nextDealerStepAt = now + DEALER_STEP_DELAY_MS;
    }
  }

  /**
   * Advances one Bot-Dealer step (called automatically by `tick(now)` or deterministically in unit tests via `runDealerToCompletion()`).
   * Rule: Bot Dealer MUST hit while total < 17 (<= 16), and MUST stand on 17 or higher (>= 17).
   */
  stepDealer(now = Date.now()) {
    if (this.phase !== 'dealer_turn') return false;

    const ev = evaluateBlackjackHand(this.dealer.cards, false);
    if (this._anyLiveContenderNeedsDealerDraw() && ev.total < 17) {
      const drawn = this._drawCard();
      this.dealer.cards.push(drawn);
      const nextEv = evaluateBlackjackHand(this.dealer.cards, false);
      this.dealer.status = nextEv.label;
      this._log(`Bot-Dealer zieht ${RANK_DISPLAY[drawn[0]]} (${nextEv.label}).`, 'dealer');

      if (nextEv.total < 17) {
        this.nextDealerStepAt = now + DEALER_STEP_DELAY_MS;
        return true;
      }
      // Reached >= 17 or busted -> short beat before settling
      this.nextDealerStepAt = now + 520;
      return true;
    }

    this._settleAllHands(now);
    return true;
  }

  runDealerToCompletion(now = Date.now()) {
    let guard = 0;
    while (this.phase === 'dealer_turn' && guard++ < 20) {
      this.stepDealer(now);
    }
  }

  // ============================================================================
  // Phase 5: Settlement & Round End ('round_end')
  // ============================================================================
  _settleAllHands(now = Date.now()) {
    const dealerEv = evaluateBlackjackHand(this.dealer.cards, false);
    this.dealer.holeRevealed = true;
    this.dealer.status = dealerEv.isNaturalBlackjack
      ? 'Blackjack (21)'
      : (dealerEv.isBust ? `Überkauft (${dealerEv.total})` : `Hält bei ${dealerEv.total}`);

    for (const p of this.players) {
      if (!p.participating) continue;
      let netWonThisRound = 0;
      let anyWin = false;

      for (const h of p.hands) {
        if (h.surrendered) {
          const halfBack = Math.floor(h.bet / 2);
          h.outcome = 'surrender';
          h.payout = halfBack;
          p.chips += halfBack;
          netWonThisRound += (halfBack - h.bet);
          continue;
        }

        const pEv = evaluateBlackjackHand(h.cards, h.isSplit);
        if (pEv.isBust) {
          h.outcome = 'bust';
          h.payout = 0;
          netWonThisRound -= h.bet;
        } else if (pEv.isNaturalBlackjack) {
          if (dealerEv.isNaturalBlackjack) {
            h.outcome = 'push';
            h.payout = h.bet;
            p.chips += h.bet;
          } else {
            // Classic 3:2 Blackjack payout!
            const profit = Math.floor(h.bet * 1.5);
            h.outcome = 'blackjack';
            h.payout = h.bet + profit;
            p.chips += h.payout;
            p.stats.blackjacks += 1;
            netWonThisRound += profit;
            anyWin = true;
          }
        } else if (dealerEv.isNaturalBlackjack) {
          h.outcome = 'lose';
          h.payout = 0;
          netWonThisRound -= h.bet;
        } else if (dealerEv.isBust || pEv.total > dealerEv.total) {
          h.outcome = 'win';
          h.payout = h.bet * 2;
          p.chips += h.payout;
          netWonThisRound += h.bet;
          anyWin = true;
        } else if (pEv.total === dealerEv.total) {
          h.outcome = 'push';
          h.payout = h.bet;
          p.chips += h.bet;
        } else {
          h.outcome = 'lose';
          h.payout = 0;
          netWonThisRound -= h.bet;
        }
      }

      if (anyWin) p.stats.roundsWon += 1;
      if (netWonThisRound > p.stats.biggestWin) p.stats.biggestWin = netWonThisRound;

      if (netWonThisRound > 0) {
        this._log(`${p.name} gewinnt netto +${netWonThisRound.toLocaleString('de-DE')} Chips!`, 'win');
      }
    }

    this._flushPendingChips();
    this.phase = 'round_end';
    this.roundEndPaused = false;
    this.nextRoundAt = now + ROUND_END_PAUSE_MS;
  }

  _flushPendingChips() {
    for (const p of this.players) {
      if (p.pendingChips > 0) {
        p.chips += p.pendingChips;
        this._log(`${p.name} erhält ${p.pendingChips.toLocaleString('de-DE')} übergebene Chips in den Stack.`, 'transfer');
        p.pendingChips = 0;
      }
    }
  }

  startNextBettingRound() {
    if (this.phase !== 'round_end') return { ok: false };
    this._flushPendingChips();
    this.roundNumber += 1;
    this.phase = 'betting';
    this.bettingDeadlineAt = 0;
    this.nextRoundAt = 0;
    this.roundEndPaused = false;
    this.dealer = { cards: [], holeRevealed: false, status: '' };

    for (const p of this.players) {
      p.participating = false;
      p.stagedBet = 0;
      p.betConfirmed = false;
      p.hands = [];
      p.insuranceBet = 0;
      p.insuranceDecided = false;
      p.insurancePayout = 0;
    }
    return { ok: true };
  }

  toggleRoundPause(paused) {
    if (this.phase !== 'round_end') return { ok: false };
    this.roundEndPaused = typeof paused === 'boolean' ? paused : !this.roundEndPaused;
    if (!this.roundEndPaused) {
      this.nextRoundAt = Date.now() + 4500;
    }
    return { ok: true, paused: this.roundEndPaused };
  }

  // ============================================================================
  // Chip Gifting Between Seated Players + Solo Stack Refill + Session End
  // ============================================================================
  getMaxTransferableChips(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || this.phase === 'session_over') return 0;
    return Math.max(0, p.chips - 1);
  }

  transferChips(fromId, toId, rawAmount, now = Date.now()) {
    if (this.phase === 'session_over') {
      return { ok: false, reason: 'Tisch ist bereits beendet.' };
    }
    if (fromId === toId) {
      return { ok: false, reason: 'Du kannst dir nicht selbst Chips übergeben.' };
    }
    const sender = this.players.find(p => p.id === fromId);
    const recipient = this.players.find(p => p.id === toId);
    if (!sender || !recipient) {
      return { ok: false, reason: 'Spieler nicht am Tisch.' };
    }

    const amount = Math.floor(Number(rawAmount) || 0);
    const maxAvail = this.getMaxTransferableChips(fromId);
    if (amount <= 0 || amount > maxAvail) {
      return { ok: false, reason: `Maximal ${maxAvail.toLocaleString('de-DE')} Chips übertragbar.` };
    }

    sender.chips -= amount;
    sender.stats.chipsGiven += amount;
    recipient.stats.chipsReceived += amount;

    const immediate = this.phase === 'betting' || this.phase === 'round_end';
    if (immediate) {
      recipient.chips += amount;
      this._log(`${sender.name} übergibt ${amount.toLocaleString('de-DE')} Chips an ${recipient.name}.`, 'transfer');
    } else {
      recipient.pendingChips += amount;
      this._log(`${sender.name} sendet ${amount.toLocaleString('de-DE')} Chips an ${recipient.name} (ab nächster Runde).`, 'transfer');
    }

    this.transferSeq += 1;
    this.recentTransfer = {
      seq: this.transferSeq,
      fromSeat: sender.seat,
      fromName: sender.name,
      toSeat: recipient.seat,
      toName: recipient.name,
      amount,
      immediate,
      ts: now
    };
    return { ok: true, immediate, amount };
  }

  refillBustedPlayer(playerId) {
    // Helpful option when playing solo (or if everyone hit 0 against the Bot Dealer!)
    const p = this.players.find(x => x.id === playerId);
    if (!p) return { ok: false };
    const totalActiveChips = p.chips + p.stagedBet + p.pendingChips;
    if (totalActiveChips >= MIN_BET || (this.phase !== 'betting' && this.phase !== 'round_end')) {
      return { ok: false, reason: 'Rebuy ist nur bei 0 Chips zwischen zwei Runden verfügbar.' };
    }
    p.chips = STARTING_CHIPS;
    this._log(`${p.name} kauft sich frisch mit ${STARTING_CHIPS.toLocaleString('de-DE')} Chips ein.`, 'system');
    return { ok: true };
  }

  endSession(now = Date.now()) {
    // Fairly refund any active uncompleted bets before building final standings
    if (this.phase !== 'round_end' && this.phase !== 'session_over') {
      for (const p of this.players) {
        if (p.stagedBet > 0) {
          p.chips += p.stagedBet;
          p.stagedBet = 0;
        }
        if (p.insuranceBet > 0 && this.phase === 'insurance') {
          p.chips += p.insuranceBet;
          p.insuranceBet = 0;
        }
        for (const h of p.hands) {
          if (!h.outcome) {
            p.chips += h.bet;
          }
        }
      }
    }
    this._flushPendingChips();
    this.phase = 'session_over';

    const standings = this.players
      .slice()
      .sort((a, b) => (b.chips - a.chips) || (b.stats.roundsWon - a.stats.roundsWon) || (a.seat - b.seat))
      .map((p, idx) => ({
        rank: idx + 1,
        id: p.id,
        seat: p.seat,
        name: p.name,
        chips: p.chips,
        netDiff: p.chips - STARTING_CHIPS,
        roundsWon: p.stats.roundsWon,
        blackjacks: p.stats.blackjacks,
        chipsGiven: p.stats.chipsGiven,
        chipsReceived: p.stats.chipsReceived
      }));

    this.sessionSummary = {
      roundsPlayed: this.roundNumber,
      finishedAt: now,
      leaderName: standings[0]?.name || '',
      standings
    };
    return { ok: true };
  }

  resetSession() {
    this.phase = 'betting';
    this.roundNumber = 1;
    this.shoe = shuffleCards(createShoe(SHOE_DECKS), this.rng);
    this.shoeTotal = this.shoe.length;
    this.dealer = { cards: [], holeRevealed: false, status: '' };
    this.bettingDeadlineAt = 0;
    this.nextDealerStepAt = 0;
    this.nextRoundAt = 0;
    this.sessionSummary = null;
    this.logs = [];

    for (const p of this.players) {
      p.chips = STARTING_CHIPS;
      p.pendingChips = 0;
      p.stagedBet = 0;
      p.betConfirmed = false;
      p.participating = false;
      p.hands = [];
      p.insuranceBet = 0;
      p.insuranceDecided = false;
      p.stats = { roundsWon: 0, blackjacks: 0, biggestWin: 0, chipsGiven: 0, chipsReceived: 0 };
    }
    this._log('Neue Tisch-Session gestartet – alle Plätze starten mit 1.500 Chips.', 'system');
    return { ok: true };
  }

  tick(now = Date.now()) {
    if (this.phase === 'betting' && this.bettingDeadlineAt > 0 && now >= this.bettingDeadlineAt) {
      this.dealRound(now);
      return true;
    }
    if (this.phase === 'dealer_turn' && this.nextDealerStepAt > 0 && now >= this.nextDealerStepAt) {
      this.stepDealer(now);
      return true;
    }
    if (this.phase === 'round_end' && !this.roundEndPaused && this.nextRoundAt > 0 && now >= this.nextRoundAt) {
      this.startNextBettingRound();
      return true;
    }
    return false;
  }

  getPublicListingSummary(code) {
    return {
      code,
      tableName: this.tableName || 'Blackjack Salon',
      hostName: this.players.find(p => p.isHost)?.name || 'Host',
      playerCount: this.players.length,
      maxPlayers: MAX_PLAYERS,
      phase: this.phase,
      roundNumber: this.roundNumber,
      isOpen: this.isPublic && this.phase !== 'session_over' && this.players.length < MAX_PLAYERS,
      ts: Date.now()
    };
  }

  /**
   * Produces sanitized state view for `viewerId` (hides Dealer's hole card until `dealer.holeRevealed`!).
   */
  getViewForPlayer(viewerId, now = Date.now()) {
    const me = this.players.find(p => p.id === viewerId) || null;
    const visibleDealerCards = this.dealer.cards.map((c, idx) =>
      idx === 1 && !this.dealer.holeRevealed ? '??' : c
    );
    const dealerEval = visibleDealerCards.length > 0
      ? evaluateBlackjackHand(visibleDealerCards, false)
      : null;

    return {
      phase: this.phase,
      isPublic: this.isPublic,
      tableName: this.tableName,
      roundNumber: this.roundNumber,
      actionSeq: this.actionSeq,
      shoeRemaining: this.shoe.length,
      shoeTotal: this.shoeTotal,
      actingSeat: this.actingSeat,
      actingHandIndex: this.actingHandIndex,
      mySeat: me ? me.seat : -1,
      myId: viewerId,
      dealer: {
        cards: visibleDealerCards,
        holeRevealed: this.dealer.holeRevealed,
        totalLabel: dealerEval ? (this.dealer.holeRevealed ? dealerEval.label : `${dealerEval.total} + ?`) : '',
        status: this.dealer.status
      },
      legalActions: viewerId ? this.getLegalActionsForPlayer(viewerId) : null,
      maxTransferable: viewerId ? this.getMaxTransferableChips(viewerId) : 0,
      bettingRemainingMs: (this.phase === 'betting' && this.bettingDeadlineAt > 0)
        ? Math.max(0, this.bettingDeadlineAt - now)
        : 0,
      roundEndPaused: this.roundEndPaused,
      nextRoundRemainingMs: (this.phase === 'round_end' && !this.roundEndPaused && this.nextRoundAt > 0)
        ? Math.max(0, this.nextRoundAt - now)
        : 0,
      recentTransfer: this.recentTransfer,
      sessionSummary: this.sessionSummary,
      logs: this.logs.slice(-18),
      players: this.players.map(p => ({
        id: p.id,
        name: p.name,
        seat: p.seat,
        isHost: p.isHost,
        online: p.online,
        chips: p.chips,
        pendingChips: p.pendingChips,
        stagedBet: p.stagedBet,
        lastBet: p.lastBet,
        betConfirmed: p.betConfirmed,
        participating: p.participating,
        insuranceBet: p.insuranceBet,
        insuranceDecided: p.insuranceDecided,
        insurancePayout: p.insurancePayout,
        hands: p.hands.map(h => {
          const ev = evaluateBlackjackHand(h.cards, h.isSplit);
          return {
            cards: h.cards.slice(),
            bet: h.bet,
            isSplit: h.isSplit,
            doubled: h.doubled,
            surrendered: h.surrendered,
            stood: h.stood,
            outcome: h.outcome,
            payout: h.payout,
            evalLabel: ev.label,
            total: ev.total,
            isBust: ev.isBust,
            isBlackjack: ev.isNaturalBlackjack
          };
        })
      }))
    };
  }
}
