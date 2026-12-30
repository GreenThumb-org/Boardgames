// TexasHoldemPoker – Authoritative Host Tournament & No-Limit Side-Pot Engine
// Pure ES module (zero DOM/network dependencies; deterministic with injectable RNG)

import { createDeck, shuffleDeck, evaluateHand } from './evaluator.js';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const STARTING_CHIPS = 1500;
export const HANDS_PER_BLIND_LEVEL = 5;

export const BLIND_SCHEDULE = [
  { level: 1, sb: 10, bb: 20 },
  { level: 2, sb: 15, bb: 30 },
  { level: 3, sb: 25, bb: 50 },
  { level: 4, sb: 50, bb: 100 },
  { level: 5, sb: 75, bb: 150 },
  { level: 6, sb: 100, bb: 200 },
  { level: 7, sb: 150, bb: 300 },
  { level: 8, sb: 250, bb: 500 },
  { level: 9, sb: 400, bb: 800 },
  { level: 10, sb: 600, bb: 1200 }
];

const NORMAL_SHOWDOWN_PAUSE_MS = 7500;
const RUNOUT_SHOWDOWN_PAUSE_MS = 10500;
const MAX_LOGS = 40;

export function getBlindInfoForHand(handNumber) {
  const h = Math.max(1, Number(handNumber) || 1);
  const idx = Math.min(BLIND_SCHEDULE.length - 1, Math.floor((h - 1) / HANDS_PER_BLIND_LEVEL));
  const cur = BLIND_SCHEDULE[idx];
  const next = BLIND_SCHEDULE[idx + 1] || null;
  const handsIntoLevel = (h - 1) % HANDS_PER_BLIND_LEVEL;
  const handsUntilNext = next ? (HANDS_PER_BLIND_LEVEL - handsIntoLevel) : 0;
  return {
    level: cur.level,
    smallBlind: cur.sb,
    bigBlind: cur.bb,
    nextSmallBlind: next ? next.sb : null,
    nextBigBlind: next ? next.bb : null,
    handsUntilNext
  };
}

export class PokerHostEngine {
  constructor(hostPlayer, opts = {}) {
    this.rng = typeof opts.rng === 'function' ? opts.rng : null;
    this.phase = 'lobby'; // 'lobby' | 'playing' | 'hand_end' | 'match_over'
    this.matchId = '';
    this.handNumber = 0;
    this.dealerSeat = -1;
    this.sbSeat = -1;
    this.bbSeat = -1;
    this.actingSeat = -1;

    this.street = 'preflop'; // 'preflop' | 'flop' | 'turn' | 'river' | 'showdown'
    this.deck = [];
    this.communityCards = [];
    this.runoutStartStreet = null; // If an all-in runout occurred, marks from which street cards ran out
    this.currentBet = 0;
    this.minRaiseIncrement = 20;
    this.fullRaiseSeq = 0;

    this.endAfterHand = false;
    this.handEndPaused = false;
    this.nextHandAt = 0;
    this.lastShowdown = null;
    this.matchSummary = null;
    this.recentTransfer = null;
    this.transferSeq = 0;
    this.actionSeq = 0;

    this.logs = [];
    this.players = [];
    this.spectators = [];

    if (hostPlayer && hostPlayer.id) {
      this.addOrReconnectPlayer(hostPlayer, true);
    }
  }

  _log(text, kind = 'info') {
    this.logs.push({
      id: `${this.handNumber}_${this.logs.length + 1}`,
      hand: this.handNumber,
      text,
      kind
    });
    if (this.logs.length > MAX_LOGS) {
      this.logs.splice(0, this.logs.length - MAX_LOGS);
    }
  }

  _makePlayer(id, name, seat, isHost = false) {
    return {
      id: String(id),
      name: String(name || `Spieler ${seat + 1}`).trim().slice(0, 18) || `Spieler ${seat + 1}`,
      seat,
      isHost: !!isHost,
      online: true,
      left: false,
      chips: STARTING_CHIPS,
      pendingChips: 0,
      // Per-hand state
      inHand: false,
      folded: false,
      allIn: false,
      holeCards: [],
      revealedMask: [false, false],
      streetBet: 0,
      totalCommitted: 0,
      actedThisStreet: false,
      lastFullRaiseSeen: -1,
      lastAction: '',
      // Match stats
      stats: {
        handsWon: 0,
        biggestPot: 0,
        chipsGiven: 0,
        chipsReceived: 0
      }
    };
  }

  addOrReconnectPlayer({ id, name }, isHost = false) {
    const cleanId = String(id || '').trim();
    if (!cleanId) return { ok: false, reason: 'Ungültige Spieler-ID.' };
    const cleanName = String(name || '').trim().slice(0, 18);

    const existing = this.players.find(p => p.id === cleanId);
    if (existing) {
      if (existing.left && this.phase !== 'lobby') {
        return { ok: false, reason: 'Du hast diese Partie bereits verlassen.' };
      }
      existing.online = true;
      existing.left = false;
      if (cleanName) existing.name = cleanName;
      return { ok: true, role: 'player', seat: existing.seat, reconnected: true };
    }

    const existingSpec = this.spectators.find(s => s.id === cleanId);
    if (existingSpec) {
      existingSpec.online = true;
      if (cleanName) existingSpec.name = cleanName;
      return { ok: true, role: 'spectator', seat: -1, reconnected: true };
    }

    if (this.phase !== 'lobby') {
      return { ok: false, reason: 'Die Pokerrunde läuft bereits.' };
    }

    if (this.players.length >= MAX_PLAYERS) {
      return { ok: false, reason: 'Der Tisch ist mit 6 Spielern voll besetzt.' };
    }

    const seat = this.players.length;
    const p = this._makePlayer(cleanId, cleanName || `Spieler ${seat + 1}`, seat, isHost);
    this.players.push(p);
    return { ok: true, role: 'player', seat, reconnected: false };
  }

  markOffline(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (p) {
      p.online = false;
      return true;
    }
    return false;
  }

  removePlayer(playerId, now = Date.now()) {
    const idx = this.players.findIndex(x => x.id === playerId);
    if (idx < 0) return false;
    const p = this.players[idx];
    if (p.isHost) return false;

    if (this.phase === 'lobby') {
      this.players.splice(idx, 1);
      this.players.forEach((pl, i) => { pl.seat = i; });
      return true;
    }

    if (p.left) return false;
    p.left = true;
    p.online = false;

    // Refund any pending chips or keep forfeited chips out of future hands
    p.chips = 0;
    p.pendingChips = 0;
    this._log(`${p.name} hat den Tisch verlassen.`, 'system');

    if (this.phase === 'playing' && p.inHand && !p.folded) {
      p.folded = true;
      p.lastAction = 'Verlassen';
      if (this.actingSeat === p.seat) {
        this._advanceAfterAction(now);
      } else {
        this._checkImmediateHandResolution(now);
      }
    } else if (this.phase === 'hand_end') {
      const alive = this._eligibleSeats();
      if (alive.length <= 1) {
        this._finishMatch('last_standing', now);
      }
    }
    return true;
  }

  returnToLobby() {
    this.phase = 'lobby';
    this.handNumber = 0;
    this.dealerSeat = -1;
    this.sbSeat = -1;
    this.bbSeat = -1;
    this.actingSeat = -1;
    this.communityCards = [];
    this.lastShowdown = null;
    this.matchSummary = null;
    this.endAfterHand = false;
    this.handEndPaused = false;
    this.logs = [];

    // Keep online/non-left players and reset stacks
    this.players = this.players.filter(p => p.isHost || !p.left);
    this.players.forEach((p, idx) => {
      p.seat = idx;
      p.left = false;
      p.chips = STARTING_CHIPS;
      p.pendingChips = 0;
      p.inHand = false;
      p.folded = false;
      p.allIn = false;
      p.holeCards = [];
      p.revealedMask = [false, false];
      p.streetBet = 0;
      p.totalCommitted = 0;
      p.lastAction = '';
      p.stats = { handsWon: 0, biggestPot: 0, chipsGiven: 0, chipsReceived: 0 };
    });
    return true;
  }

  startMatch(now = Date.now()) {
    this.players = this.players.filter(p => p.isHost || !p.left);
    this.players.forEach((p, i) => { p.seat = i; });
    if (this.players.length < MIN_PLAYERS) {
      return { ok: false, reason: 'Mindestens 2 Spieler werden benötigt.' };
    }

    this.matchId = 'M' + Math.floor(now % 100000000).toString(36).toUpperCase();
    this.handNumber = 0;
    this.dealerSeat = -1;
    this.endAfterHand = false;
    this.handEndPaused = false;
    this.lastShowdown = null;
    this.matchSummary = null;
    this.logs = [];

    for (const p of this.players) {
      p.left = false;
      p.chips = STARTING_CHIPS;
      p.pendingChips = 0;
      p.stats = { handsWon: 0, biggestPot: 0, chipsGiven: 0, chipsReceived: 0 };
    }

    this._log(`Turnier gestartet – ${this.players.length} Spieler mit je ${STARTING_CHIPS.toLocaleString('de-DE')} Chips.`, 'system');
    this.startNextHand(now);
    return { ok: true };
  }

  _eligibleSeats() {
    return this.players.filter(p => !p.left && p.chips > 0).map(p => p.seat);
  }

  _nextSeatAmong(fromSeat, allowedSeats) {
    if (!allowedSeats.length) return -1;
    const set = new Set(allowedSeats);
    const n = this.players.length;
    for (let offset = 1; offset <= n; offset++) {
      const candidate = ((fromSeat < 0 ? -1 : fromSeat) + offset + n) % n;
      if (set.has(candidate)) return candidate;
    }
    return allowedSeats[0];
  }

  _flushPendingChips() {
    for (const p of this.players) {
      if (p.pendingChips > 0 && !p.left) {
        const added = p.pendingChips;
        p.chips += added;
        p.pendingChips = 0;
        this._log(`${p.name} erhält ${added.toLocaleString('de-DE')} vorgemerkte Chips in den Stack.`, 'transfer');
      } else {
        p.pendingChips = 0;
      }
    }
  }

  startNextHand(now = Date.now()) {
    if (this.phase !== 'lobby' && this.phase !== 'hand_end') {
      return { ok: false, reason: 'Aktuelle Hand läuft noch.' };
    }

    this._flushPendingChips();

    if (this.endAfterHand) {
      this._finishMatch('manual', now);
      return { ok: true, matchOver: true };
    }

    const eligible = this._eligibleSeats();
    if (eligible.length <= 1) {
      this._finishMatch('last_standing', now);
      return { ok: true, matchOver: true };
    }

    const prevLevel = this.handNumber > 0 ? getBlindInfoForHand(this.handNumber).level : 1;
    this.handNumber += 1;
    const blindInfo = getBlindInfoForHand(this.handNumber);

    if (this.handNumber > 1 && blindInfo.level > prevLevel) {
      this._log(`Blind-Level ${blindInfo.level}: Blinds steigen auf ${blindInfo.smallBlind} / ${blindInfo.bigBlind}!`, 'blind');
    }

    this.phase = 'playing';
    this.street = 'preflop';
    this.runoutStartStreet = null;
    this.handEndPaused = false;
    this.nextHandAt = 0;
    this.lastShowdown = null;
    this.communityCards = [];
    this.deck = shuffleDeck(createDeck(), this.rng);

    // Rotate Dealer Button clockwise
    this.dealerSeat = this.dealerSeat < 0
      ? eligible[0]
      : this._nextSeatAmong(this.dealerSeat, eligible);

    const headsUp = eligible.length === 2;
    this.sbSeat = headsUp ? this.dealerSeat : this._nextSeatAmong(this.dealerSeat, eligible);
    this.bbSeat = this._nextSeatAmong(this.sbSeat, eligible);

    for (const p of this.players) {
      const active = eligible.includes(p.seat);
      p.inHand = active;
      p.folded = false;
      p.allIn = false;
      p.holeCards = [];
      p.revealedMask = [false, false];
      p.streetBet = 0;
      p.totalCommitted = 0;
      p.actedThisStreet = false;
      p.lastFullRaiseSeen = -1;
      p.lastAction = active ? '' : (p.left ? 'Verlassen' : 'Keine Chips');
    }

    // Deal 2 cards clockwise starting left of Dealer
    let cursor = this.dealerSeat;
    for (let c = 0; c < 2; c++) {
      for (let i = 0; i < eligible.length; i++) {
        cursor = this._nextSeatAmong(cursor, eligible);
        this.players[cursor].holeCards.push(this.deck.pop());
      }
    }

    // Post Small Blind & Big Blind
    const sbPlayer = this.players[this.sbSeat];
    const bbPlayer = this.players[this.bbSeat];
    const sbPosted = this._commitChips(sbPlayer, blindInfo.smallBlind);
    sbPlayer.lastAction = sbPlayer.allIn ? `SB ${sbPosted} (All-In)` : `SB ${sbPosted}`;

    const bbPosted = this._commitChips(bbPlayer, blindInfo.bigBlind);
    bbPlayer.lastAction = bbPlayer.allIn ? `BB ${bbPosted} (All-In)` : `BB ${bbPosted}`;

    this.currentBet = Math.max(sbPosted, bbPosted);
    this.minRaiseIncrement = blindInfo.bigBlind;
    this.fullRaiseSeq = 0;

    this._log(
      `Hand #${this.handNumber} (Blinds ${blindInfo.smallBlind}/${blindInfo.bigBlind}) · Dealer: ${this.players[this.dealerSeat].name}`,
      'hand'
    );

    // First to act preflop: left of BB (which in Heads-Up is SB/Dealer!)
    const actors = this._activeActorSeats();
    if (this._isBettingComplete()) {
      this.actingSeat = -1;
      this._runOutOrAdvanceStreet(now);
    } else {
      this.actingSeat = this._nextSeatAmong(this.bbSeat, actors);
    }

    return { ok: true };
  }

  _commitChips(player, desiredAmount) {
    const amt = Math.max(0, Math.min(player.chips, Math.floor(desiredAmount)));
    player.chips -= amt;
    player.streetBet += amt;
    player.totalCommitted += amt;
    if (player.chips === 0 && player.inHand && !player.folded) {
      player.allIn = true;
    }
    return amt;
  }

  _contenderSeats() {
    return this.players.filter(p => p.inHand && !p.folded).map(p => p.seat);
  }

  _activeActorSeats() {
    return this.players.filter(p => p.inHand && !p.folded && p.chips > 0).map(p => p.seat);
  }

  _canPlayerRaise(player) {
    if (!player || !player.inHand || player.folded || player.chips <= 0) return false;
    const toCall = Math.max(0, this.currentBet - player.streetBet);
    if (player.chips <= toCall) return false;
    // If player already acted at the current fullRaiseSeq (only facing a short all-in raise), raising is closed for them
    if (player.actedThisStreet && player.lastFullRaiseSeen === this.fullRaiseSeq) {
      return false;
    }
    // Check that at least one opponent can contest or hasn't folded
    const otherContenders = this.players.filter(p => p.seat !== player.seat && p.inHand && !p.folded);
    return otherContenders.length > 0;
  }

  getLegalActions(seat) {
    if (this.phase !== 'playing' || seat !== this.actingSeat) return null;
    const p = this.players[seat];
    if (!p || !p.inHand || p.folded || p.chips <= 0) return null;

    const blindInfo = getBlindInfoForHand(this.handNumber);
    const toCall = Math.max(0, this.currentBet - p.streetBet);
    const callAmount = Math.min(p.chips, toCall);
    const maxTotalStreetBet = p.streetBet + p.chips;
    const canCheck = toCall === 0;
    const canCall = toCall > 0;
    const canRaise = this._canPlayerRaise(p);

    const minRaiseTotal = this.currentBet === 0
      ? Math.min(maxTotalStreetBet, blindInfo.bigBlind)
      : Math.min(maxTotalStreetBet, this.currentBet + this.minRaiseIncrement);

    return {
      canFold: true,
      canCheck,
      canCall,
      callAmount,
      canRaise,
      isBet: this.currentBet === 0,
      minTotalBet: canRaise ? minRaiseTotal : maxTotalStreetBet,
      maxTotalBet: maxTotalStreetBet,
      currentStreetBet: p.streetBet,
      currentBet: this.currentBet,
      minRaiseIncrement: this.minRaiseIncrement
    };
  }

  applyPlayerAction(playerId, action, now = Date.now()) {
    if (this.phase !== 'playing') {
      return { ok: false, reason: 'Aktuell läuft keine Setzrunde.' };
    }
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.seat !== this.actingSeat) {
      return { ok: false, reason: 'Du bist gerade nicht am Zug.' };
    }

    const legal = this.getLegalActions(p.seat);
    if (!legal) return { ok: false, reason: 'Keine gültige Aktion verfügbar.' };

    const type = String(action?.type || '').toLowerCase();
    this.actionSeq += 1;

    if (type === 'fold') {
      p.folded = true;
      p.actedThisStreet = true;
      p.lastAction = 'Gepasst';
      this._log(`${p.name} passt.`, 'action');
      this._advanceAfterAction(now);
      return { ok: true };
    }

    if (type === 'check') {
      if (!legal.canCheck) return { ok: false, reason: 'Schieben nicht möglich – es liegt ein Einsatz vor.' };
      p.actedThisStreet = true;
      p.lastFullRaiseSeen = this.fullRaiseSeq;
      p.lastAction = 'Check';
      this._log(`${p.name} schiebt (Check).`, 'action');
      this._advanceAfterAction(now);
      return { ok: true };
    }

    if (type === 'call') {
      if (!legal.canCall) return { ok: false, reason: 'Nichts zum Mitgehen – nutze Check.' };
      const paid = this._commitChips(p, legal.callAmount);
      p.actedThisStreet = true;
      p.lastFullRaiseSeen = this.fullRaiseSeq;
      p.lastAction = p.allIn ? `All-In (${p.streetBet})` : `Call ${paid}`;
      this._log(
        p.allIn
          ? `${p.name} geht mit ${paid.toLocaleString('de-DE')} Chips All-In!`
          : `${p.name} geht mit (${paid.toLocaleString('de-DE')}).`,
        p.allIn ? 'allin' : 'action'
      );
      this._advanceAfterAction(now);
      return { ok: true };
    }

    if (type === 'bet' || type === 'raise' || type === 'allin') {
      if (!legal.canRaise) {
        // If player clicked 'allin' when they only have <= toCall chips, treat as All-In Call!
        if (type === 'allin' && legal.canCall) {
          return this.applyPlayerAction(playerId, { type: 'call' }, now);
        }
        return { ok: false, reason: 'Erhöhen ist in dieser Situation nicht möglich.' };
      }

      let targetTotal = type === 'allin'
        ? legal.maxTotalBet
        : Math.floor(Number(action?.amount));

      if (!Number.isFinite(targetTotal)) {
        return { ok: false, reason: 'Ungültiger Einsatzbetrag.' };
      }

      // Clamp or validate minimum raise (All-In below minTotalBet is always legal if it uses all chips!)
      if (targetTotal > legal.maxTotalBet) targetTotal = legal.maxTotalBet;
      if (targetTotal < legal.minTotalBet && targetTotal < legal.maxTotalBet) {
        return { ok: false, reason: `Mindesteinsatz beträgt ${legal.minTotalBet}.` };
      }

      const prevBet = this.currentBet;
      const needed = targetTotal - p.streetBet;
      this._commitChips(p, needed);

      const actualTotal = p.streetBet;
      const raiseDiff = actualTotal - prevBet;

      if (raiseDiff >= this.minRaiseIncrement) {
        this.minRaiseIncrement = raiseDiff;
        this.fullRaiseSeq += 1;
      }

      if (actualTotal > this.currentBet) {
        this.currentBet = actualTotal;
      }

      p.actedThisStreet = true;
      p.lastFullRaiseSeen = this.fullRaiseSeq;

      const wasUnopened = prevBet === 0;
      if (p.allIn) {
        p.lastAction = `All-In (${actualTotal})`;
        this._log(`${p.name} geht All-In auf ${actualTotal.toLocaleString('de-DE')}!`, 'allin');
      } else if (wasUnopened) {
        p.lastAction = `Setzt ${actualTotal}`;
        this._log(`${p.name} setzt ${actualTotal.toLocaleString('de-DE')}.`, 'action');
      } else {
        p.lastAction = `Erhöht auf ${actualTotal}`;
        this._log(`${p.name} erhöht auf ${actualTotal.toLocaleString('de-DE')}.`, 'action');
      }

      this._advanceAfterAction(now);
      return { ok: true };
    }

    return { ok: false, reason: 'Unbekannte Aktion.' };
  }

  hostSkipInactiveTurn(now = Date.now()) {
    if (this.phase !== 'playing' || this.actingSeat < 0) {
      return { ok: false, reason: 'Kein aktiver Zug zum Überspringen.' };
    }
    const p = this.players[this.actingSeat];
    if (!p) return { ok: false, reason: 'Ungültiger Sitzplatz.' };
    const legal = this.getLegalActions(p.seat);
    if (!legal) return { ok: false, reason: 'Keine Aktion offen.' };

    const autoType = legal.canCheck ? 'check' : 'fold';
    this._log(`Host überspringt inaktiven Zug von ${p.name} (${autoType === 'check' ? 'Check' : 'Fold'}).`, 'system');
    return this.applyPlayerAction(p.id, { type: autoType }, now);
  }

  _isBettingComplete() {
    const contenders = this._contenderSeats();
    if (contenders.length <= 1) return true;

    const actors = this._activeActorSeats();
    if (actors.length === 0) return true;

    // Wait: if only 1 player still has chips, and they already match or exceed currentBet,
    // nobody else has chips left to call any bet, so all betting is complete!
    if (actors.length === 1) {
      const lone = this.players[actors[0]];
      if (lone.streetBet >= this.currentBet) return true;
      return false;
    }

    return actors.every(seat => {
      const pl = this.players[seat];
      return pl.actedThisStreet && pl.streetBet === this.currentBet;
    });
  }

  _checkImmediateHandResolution(now) {
    const contenders = this._contenderSeats();
    if (contenders.length <= 1) {
      this._settleUncontested(contenders[0], now);
      return true;
    }
    if (this._isBettingComplete()) {
      this._runOutOrAdvanceStreet(now);
      return true;
    }
    return false;
  }

  _advanceAfterAction(now) {
    const contenders = this._contenderSeats();
    if (contenders.length <= 1) {
      this._settleUncontested(contenders[0], now);
      return;
    }

    if (this._isBettingComplete()) {
      this._runOutOrAdvanceStreet(now);
      return;
    }

    const actors = this._activeActorSeats();
    this.actingSeat = this._nextSeatAmong(this.actingSeat, actors);
  }

  _dealNextStreetCards() {
    if (this.street === 'preflop') {
      this.deck.pop(); // Burn card
      this.communityCards.push(this.deck.pop(), this.deck.pop(), this.deck.pop());
      this.street = 'flop';
    } else if (this.street === 'flop') {
      this.deck.pop(); // Burn card
      this.communityCards.push(this.deck.pop());
      this.street = 'turn';
    } else if (this.street === 'turn') {
      this.deck.pop(); // Burn card
      this.communityCards.push(this.deck.pop());
      this.street = 'river';
    }
  }

  _runOutOrAdvanceStreet(now) {
    const blindInfo = getBlindInfoForHand(this.handNumber);
    const actors = this._activeActorSeats();

    // If < 2 players still have chips left, no future betting can happen -> deal remaining board & Showdown!
    if (actors.length < 2 || this.street === 'river') {
      if (this.street !== 'river') {
        this.runoutStartStreet = this.street;
        while (this.street !== 'river') {
          this._dealNextStreetCards();
        }
      }
      this._settleShowdown(now);
      return;
    }

    // Advance one street and start a fresh betting round
    this._dealNextStreetCards();
    this.currentBet = 0;
    this.minRaiseIncrement = blindInfo.bigBlind;
    this.fullRaiseSeq = 0;

    for (const p of this.players) {
      p.streetBet = 0;
      p.actedThisStreet = false;
      p.lastFullRaiseSeen = -1;
      if (p.inHand && !p.folded && !p.allIn) {
        p.lastAction = '';
      }
    }

    // Postflop action always begins with the first active player clockwise from Dealer
    this.actingSeat = this._nextSeatAmong(this.dealerSeat, this._activeActorSeats());
  }

  /**
   * Computes Main Pot, Side Pots, and any uncalled top overbet from player.totalCommitted.
   */
  computePotBreakdown() {
    const contributors = this.players.filter(p => p.totalCommitted > 0);
    if (contributors.length === 0) {
      return { pots: [], uncalled: null, totalPot: 0 };
    }

    const levels = Array.from(new Set(contributors.map(p => p.totalCommitted))).sort((a, b) => a - b);
    const rawSlices = [];
    let prev = 0;

    for (const lvl of levels) {
      const width = lvl - prev;
      const sliceContributors = contributors.filter(p => p.totalCommitted >= lvl);
      const sliceAmount = width * sliceContributors.length;
      const eligibleSeats = sliceContributors.filter(p => p.inHand && !p.folded).map(p => p.seat);
      rawSlices.push({
        amount: sliceAmount,
        contributors: sliceContributors.map(p => p.seat),
        eligibleSeats
      });
      prev = lvl;
    }

    // Check if the highest slice has only 1 contributor total (uncalled bet, unless that player left!)
    let uncalled = null;
    if (rawSlices.length > 0) {
      const top = rawSlices[rawSlices.length - 1];
      if (top.contributors.length === 1 && !this.players[top.contributors[0]]?.left) {
        uncalled = { seat: top.contributors[0], amount: top.amount };
        rawSlices.pop();
      }
    }

    // Merge consecutive slices with the exact same eligibleSeats list
    const merged = [];
    for (const sl of rawSlices) {
      const key = sl.eligibleSeats.slice().sort((a, b) => a - b).join(',');
      const last = merged[merged.length - 1];
      if (last && last._key === key) {
        last.amount += sl.amount;
      } else {
        merged.push({
          amount: sl.amount,
          eligibleSeats: sl.eligibleSeats.slice(),
          _key: key
        });
      }
    }

    const pots = merged.map((m, i) => ({
      index: i,
      label: i === 0 ? 'Hauptpot' : `Side Pot ${i}`,
      amount: m.amount,
      eligibleSeats: m.eligibleSeats
    }));

    const totalPot = pots.reduce((sum, p) => sum + p.amount, 0);
    return { pots, uncalled, totalPot };
  }

  _settleUncontested(winnerSeat, now) {
    this.actingSeat = -1;
    this.street = 'showdown';
    const { pots, uncalled, totalPot } = this.computePotBreakdown();

    if (uncalled) {
      this.players[uncalled.seat].chips += uncalled.amount;
      this.players[uncalled.seat].totalCommitted -= uncalled.amount;
    }

    const winner = this.players[winnerSeat] || this.players.find(p => !p.left);
    const wonAmount = totalPot;
    if (winner) {
      winner.chips += wonAmount;
      winner.stats.handsWon += 1;
      if (wonAmount > winner.stats.biggestPot) winner.stats.biggestPot = wonAmount;
      winner.lastAction = `Gewinnt +${wonAmount}`;
    }

    for (const p of this.players) {
      p.streetBet = 0;
    }

    this.lastShowdown = {
      type: 'uncontested',
      handNumber: this.handNumber,
      totalPot: wonAmount,
      communityCards: this.communityCards.slice(),
      runoutStartStreet: null,
      pots: pots.map(pt => ({
        label: pt.label,
        amount: pt.amount,
        winners: winner ? [{ seat: winner.seat, name: winner.name, amount: pt.amount }] : []
      })),
      payouts: winner ? [{ seat: winner.seat, id: winner.id, name: winner.name, amount: wonAmount, handLabel: 'Alle anderen gepasst' }] : [],
      winningCards: [],
      evaluatedHands: {}
    };

    if (winner) {
      this._log(`${winner.name} gewinnt ${wonAmount.toLocaleString('de-DE')} Chips (alle anderen gepasst).`, 'win');
    }

    this._enterHandEnd(now, false);
  }

  _orderSeatsFromLeftOfDealer(seats) {
    const ordered = [];
    const remaining = new Set(seats);
    let cursor = this.dealerSeat;
    const n = this.players.length;
    for (let step = 1; step <= n; step++) {
      const s = (cursor + step) % n;
      if (remaining.has(s)) ordered.push(s);
    }
    return ordered;
  }

  _settleShowdown(now) {
    this.actingSeat = -1;
    this.street = 'showdown';

    const { pots, uncalled, totalPot } = this.computePotBreakdown();
    if (uncalled) {
      this.players[uncalled.seat].chips += uncalled.amount;
      this.players[uncalled.seat].totalCommitted -= uncalled.amount;
    }

    const contenders = this._contenderSeats();
    const evaluatedHands = {};
    for (const seat of contenders) {
      const p = this.players[seat];
      p.revealedMask = [true, true];
      const ev = evaluateHand([...p.holeCards, ...this.communityCards]);
      evaluatedHands[seat] = ev;
    }

    const payoutBySeat = new Map();
    const winningCardSet = new Set();
    const resolvedPots = [];

    for (const pot of pots) {
      const elig = pot.eligibleSeats.filter(s => evaluatedHands[s]);
      if (elig.length === 0) continue;

      let bestScore = -1;
      for (const s of elig) {
        if (evaluatedHands[s].score > bestScore) {
          bestScore = evaluatedHands[s].score;
        }
      }
      const tiedSeats = elig.filter(s => evaluatedHands[s].score === bestScore);
      const orderedWinners = this._orderSeatsFromLeftOfDealer(tiedSeats);

      const baseShare = Math.floor(pot.amount / orderedWinners.length);
      let oddChips = pot.amount % orderedWinners.length;

      const potWinners = [];
      for (const wSeat of orderedWinners) {
        const share = baseShare + (oddChips > 0 ? 1 : 0);
        if (oddChips > 0) oddChips -= 1;

        payoutBySeat.set(wSeat, (payoutBySeat.get(wSeat) || 0) + share);
        for (const c of evaluatedHands[wSeat].best5) {
          winningCardSet.add(c);
        }
        potWinners.push({
          seat: wSeat,
          name: this.players[wSeat].name,
          amount: share,
          handLabel: evaluatedHands[wSeat].labelDe
        });
      }

      resolvedPots.push({
        label: pot.label,
        amount: pot.amount,
        winners: potWinners
      });
    }

    const payouts = [];
    for (const [seat, amt] of payoutBySeat.entries()) {
      const pl = this.players[seat];
      pl.chips += amt;
      pl.stats.handsWon += 1;
      if (amt > pl.stats.biggestPot) pl.stats.biggestPot = amt;
      const handLabel = evaluatedHands[seat]?.labelDe || '';
      pl.lastAction = `Gewinnt +${amt}`;
      payouts.push({
        seat,
        id: pl.id,
        name: pl.name,
        amount: amt,
        handLabel,
        best5: evaluatedHands[seat]?.best5 || []
      });
    }

    for (const p of this.players) {
      p.streetBet = 0;
    }

    if (payouts.length === 1) {
      const w = payouts[0];
      this._log(`${w.name} gewinnt ${w.amount.toLocaleString('de-DE')} Chips mit ${w.handLabel}!`, 'win');
    } else if (payouts.length > 1) {
      const summary = payouts.map(w => `${w.name} (+${w.amount.toLocaleString('de-DE')})`).join(', ');
      this._log(`Pot aufgeteilt: ${summary}.`, 'win');
    }

    this.lastShowdown = {
      type: 'showdown',
      handNumber: this.handNumber,
      totalPot,
      communityCards: this.communityCards.slice(),
      runoutStartStreet: this.runoutStartStreet,
      pots: resolvedPots,
      payouts,
      winningCards: Array.from(winningCardSet),
      evaluatedHands
    };

    this._enterHandEnd(now, !!this.runoutStartStreet);
  }

  _enterHandEnd(now, wasAllInRunout) {
    this.phase = 'hand_end';
    this._flushPendingChips();

    if (this.endAfterHand) {
      this._finishMatch('manual', now);
      return;
    }

    const alive = this._eligibleSeats();
    if (alive.length <= 1) {
      this._finishMatch('last_standing', now);
      return;
    }

    const delay = wasAllInRunout ? RUNOUT_SHOWDOWN_PAUSE_MS : NORMAL_SHOWDOWN_PAUSE_MS;
    this.handEndPaused = false;
    this.nextHandAt = now + delay;
  }

  /**
   * Allows a player during `hand_end` to voluntarily reveal 1 or both hole cards (e.g. showing a bluff after an uncontested win!).
   */
  revealHoleCards(playerId, mask = [true, true]) {
    if (this.phase !== 'hand_end') {
      return { ok: false, reason: 'Karten können nur nach Handende freiwillig gezeigt werden.' };
    }
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.holeCards.length < 2) {
      return { ok: false, reason: 'Keine Handkarten vorhanden.' };
    }
    const r0 = p.revealedMask[0] || !!mask[0];
    const r1 = p.revealedMask[1] || !!mask[1];
    if (r0 === p.revealedMask[0] && r1 === p.revealedMask[1]) {
      return { ok: true };
    }
    p.revealedMask = [r0, r1];
    const shown = p.holeCards.filter((_, i) => p.revealedMask[i]).join(' ');
    this._log(`${p.name} zeigt freiwillig: ${shown}`, 'info');
    return { ok: true };
  }

  toggleHandPause(paused) {
    if (this.phase !== 'hand_end') return { ok: false };
    const nextState = typeof paused === 'boolean' ? paused : !this.handEndPaused;
    this.handEndPaused = nextState;
    if (!nextState) {
      this.nextHandAt = Date.now() + 5000;
    }
    return { ok: true, paused: this.handEndPaused };
  }

  /**
   * Direct Chip Gifting / Transfer between players:
   * - Between hands (`hand_end`): immediately credited to recipient's `chips` (even rescuing a 0-chip player!).
   * - During an active hand (`playing`): deducted immediately from donor's uncommitted `chips` and held in
   *   recipient's `pendingChips`, becoming playable automatically at the start of the next hand.
   */
  getMaxTransferableChips(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (!p || p.left || (this.phase !== 'playing' && this.phase !== 'hand_end')) return 0;
    let reserve = 1; // Keep at least 1 chip so donor never eliminates themselves
    if (this.phase === 'playing' && p.inHand && !p.folded && !p.allIn) {
      const toCall = Math.max(0, this.currentBet - p.streetBet);
      reserve = Math.max(1, toCall + 1);
    }
    return Math.max(0, p.chips - reserve);
  }

  transferChips(fromId, toId, rawAmount, now = Date.now()) {
    if (this.phase !== 'playing' && this.phase !== 'hand_end') {
      return { ok: false, reason: 'Chip-Übergaben sind nur während einer laufenden Partie möglich.' };
    }
    if (fromId === toId) {
      return { ok: false, reason: 'Du kannst dir nicht selbst Chips senden.' };
    }
    const sender = this.players.find(p => p.id === fromId && !p.left);
    const recipient = this.players.find(p => p.id === toId && !p.left);
    if (!sender || !recipient) {
      return { ok: false, reason: 'Ungültiger Empfänger.' };
    }

    const amount = Math.floor(Number(rawAmount));
    const maxAllowed = this.getMaxTransferableChips(fromId);
    if (!Number.isFinite(amount) || amount <= 0) {
      return { ok: false, reason: 'Bitte einen positiven Chip-Betrag wählen.' };
    }
    if (amount > maxAllowed) {
      return { ok: false, reason: `Maximal ${maxAllowed.toLocaleString('de-DE')} Chips aktuell frei übertragbar.` };
    }

    sender.chips -= amount;
    sender.stats.chipsGiven += amount;
    recipient.stats.chipsReceived += amount;

    const immediate = this.phase === 'hand_end';
    if (immediate) {
      const rescued = recipient.chips === 0;
      recipient.chips += amount;
      this._log(
        rescued
          ? `${sender.name} gibt ${recipient.name} ${amount.toLocaleString('de-DE')} Chips – ${recipient.name} ist zurück im Turnier!`
          : `${sender.name} übergibt ${amount.toLocaleString('de-DE')} Chips an ${recipient.name}.`,
        'transfer'
      );
      // Give players a moment to admire the transfer before dealing next hand
      if (!this.handEndPaused && this.nextHandAt - now < 4000) {
        this.nextHandAt = now + 4500;
      }
    } else {
      recipient.pendingChips += amount;
      this._log(
        `${sender.name} sendet ${amount.toLocaleString('de-DE')} Chips an ${recipient.name} (verfügbar ab nächster Hand).`,
        'transfer'
      );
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

  /**
   * Host manual abort (`mode`: 'immediate' | 'after_hand')
   */
  abortMatch(mode = 'immediate', now = Date.now()) {
    if (this.phase === 'lobby' || this.phase === 'match_over') {
      return { ok: false, reason: 'Keine laufende Partie.' };
    }

    if (mode === 'after_hand' && this.phase === 'playing') {
      this.endAfterHand = true;
      this._log('Host hat das Turnierende nach Abschluss dieser Hand angekündigt.', 'system');
      return { ok: true, scheduled: true };
    }

    // Immediate abort: fairly refund any chips committed to an unfinished hand + flush pending transfers
    if (this.phase === 'playing') {
      for (const p of this.players) {
        if (p.totalCommitted > 0 && !p.left) {
          p.chips += p.totalCommitted;
        }
        p.totalCommitted = 0;
        p.streetBet = 0;
      }
      this._log('Partie vom Host beendet – laufende Hand-Einsätze wurden fair zurückgebucht.', 'system');
    } else {
      this._log('Partie vom Host beendet – Endabrechnung nach Chip-Stand.', 'system');
    }

    this._flushPendingChips();
    this._finishMatch('manual', now);
    return { ok: true, scheduled: false };
  }

  _finishMatch(reason, now = Date.now()) {
    this.phase = 'match_over';
    this.actingSeat = -1;
    this.handEndPaused = false;
    this.nextHandAt = 0;

    const standings = this.players
      .slice()
      .sort((a, b) => {
        if (a.left !== b.left) return a.left ? 1 : -1;
        return (b.chips - a.chips) || (b.stats.handsWon - a.stats.handsWon) || (a.seat - b.seat);
      })
      .map((p, idx) => ({
        rank: idx + 1,
        id: p.id,
        seat: p.seat,
        name: p.name,
        left: p.left,
        chips: p.chips,
        netDiff: p.chips - STARTING_CHIPS,
        handsWon: p.stats.handsWon,
        biggestPot: p.stats.biggestPot,
        chipsGiven: p.stats.chipsGiven,
        chipsReceived: p.stats.chipsReceived
      }));

    const leader = standings[0] || null;
    this.matchSummary = {
      reason, // 'last_standing' | 'manual'
      handsPlayed: this.handNumber,
      finishedAt: now,
      winnerName: leader ? leader.name : '',
      winnerSeat: leader ? leader.seat : -1,
      standings
    };
  }

  tick(now = Date.now()) {
    if (this.phase === 'hand_end' && !this.handEndPaused && this.nextHandAt > 0 && now >= this.nextHandAt) {
      this.startNextHand(now);
      return true;
    }
    return false;
  }

  /**
   * Produces a tailored, cheat-proof state snapshot for a specific `viewerId`.
   * Never leaks hidden opponent hole cards or remaining deck cards!
   */
  getViewForPlayer(viewerId, now = Date.now()) {
    const blindInfo = getBlindInfoForHand(Math.max(1, this.handNumber));
    const potInfo = this.phase === 'playing'
      ? this.computePotBreakdown()
      : {
          pots: this.lastShowdown?.pots || [],
          uncalled: null,
          totalPot: this.lastShowdown?.totalPot || 0
        };

    const mePlayer = this.players.find(p => p.id === viewerId) || null;
    const mySeat = mePlayer ? mePlayer.seat : -1;

    const sanitizedPlayers = this.players.map(p => {
      const isMe = p.id === viewerId;
      let visibleCards = [];
      if (p.holeCards.length === 2) {
        visibleCards = p.holeCards.map((c, idx) => (isMe || p.revealedMask[idx] ? c : '??'));
      }

      let liveHandLabel = null;
      if (isMe && p.holeCards.length === 2 && !p.folded) {
        const ev = evaluateHand([...p.holeCards, ...this.communityCards]);
        liveHandLabel = ev ? ev.labelDe : null;
      } else if (this.phase === 'hand_end' && p.revealedMask[0] && p.revealedMask[1] && p.holeCards.length === 2) {
        const ev = evaluateHand([...p.holeCards, ...this.communityCards]);
        liveHandLabel = ev ? ev.labelDe : null;
      }

      return {
        id: p.id,
        name: p.name,
        seat: p.seat,
        isHost: p.isHost,
        online: p.online,
        left: p.left,
        chips: p.chips,
        pendingChips: p.pendingChips,
        inHand: p.inHand,
        folded: p.folded,
        allIn: p.allIn,
        cards: visibleCards,
        revealedMask: p.revealedMask.slice(),
        streetBet: p.streetBet,
        totalCommitted: p.totalCommitted,
        lastAction: p.lastAction,
        liveHandLabel,
        stats: { ...p.stats }
      };
    });

    return {
      phase: this.phase,
      matchId: this.matchId,
      handNumber: this.handNumber,
      street: this.street,
      actionSeq: this.actionSeq,
      dealerSeat: this.dealerSeat,
      sbSeat: this.sbSeat,
      bbSeat: this.bbSeat,
      actingSeat: this.actingSeat,
      mySeat,
      blindInfo,
      communityCards: this.communityCards.slice(),
      currentBet: this.currentBet,
      totalPot: this.phase === 'playing'
        ? this.players.reduce((s, p) => s + p.totalCommitted, 0)
        : (this.phase === 'hand_end' ? (this.lastShowdown?.totalPot || 0) : 0),
      pots: potInfo.pots,
      legalActions: mySeat >= 0 ? this.getLegalActions(mySeat) : null,
      maxTransferable: viewerId ? this.getMaxTransferableChips(viewerId) : 0,
      endAfterHand: this.endAfterHand,
      handEndPaused: this.handEndPaused,
      nextHandRemainingMs: (this.phase === 'hand_end' && !this.handEndPaused && this.nextHandAt > 0)
        ? Math.max(0, this.nextHandAt - now)
        : 0,
      lastShowdown: this.lastShowdown ? {
        type: this.lastShowdown.type,
        handNumber: this.lastShowdown.handNumber,
        totalPot: this.lastShowdown.totalPot,
        pots: this.lastShowdown.pots,
        payouts: this.lastShowdown.payouts,
        winningCards: this.lastShowdown.winningCards,
        runoutStartStreet: this.lastShowdown.runoutStartStreet
      } : null,
      recentTransfer: this.recentTransfer,
      matchSummary: this.matchSummary,
      logs: this.logs.slice(-18),
      players: sanitizedPlayers
    };
  }
}
