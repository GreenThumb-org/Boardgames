// ThumbPhone – Pure Deterministic Game & Unlimited-Lobby Book-Routing Engine
// Supports 2 to unlimited players (plus Bots for solo/small-group testing),
// 4 game modes (classic, blind, copycat, express), configurable chain lengths,
// live draft caching, un-ready editing, reactions, and synchronized Showtime reveal.

import { randomPrompt, generateBotDrawingOps, generateBotGuess, BOT_NAMES } from './prompts.js';

export const AVATAR_COLORS = [
  '#cde291', '#6ee7b7', '#e8997e', '#7dd3fc', '#f59e0b',
  '#c084fc', '#fb7185', '#4ade80', '#facc15', '#38bdf8',
  '#a3e635', '#f472b6', '#2dd4bf', '#fb923c', '#818cf8',
  '#fca5a5', '#bef264', '#67e8f9', '#fdba74', '#d8b4fe'
];

export const REACTION_TYPES = [
  { key: 'laugh', icon: 'fa-solid fa-face-laugh-squint', label: 'Haha' },
  { key: 'art',   icon: 'fa-solid fa-palette',           label: 'Kunst!' },
  { key: 'skull', icon: 'fa-solid fa-skull',             label: 'Chaos' },
  { key: 'fire',  icon: 'fa-solid fa-fire',              label: 'Stark' },
  { key: 'think', icon: 'fa-solid fa-circle-question',   label: 'Hä?' },
  { key: 'clap',  icon: 'fa-solid fa-hands-clapping',    label: 'Bravo' }
];

export const DEFAULT_SETTINGS = {
  mode: 'classic',      // 'classic' | 'blind' | 'copycat' | 'express'
  chainLength: 'auto',  // 'auto' | '4' | '6' | '8' | 'full'
  drawSeconds: 75       // 45 | 75 | 105 | 0 (0 = unlimited)
};

export function sanitizeSettings(raw = {}) {
  const modes = new Set(['classic', 'blind', 'copycat', 'express']);
  const lengths = new Set(['auto', '4', '6', '8', 'full']);
  const times = new Set([45, 75, 105, 0]);
  const drawSec = Number(raw.drawSeconds);
  return {
    mode: modes.has(raw.mode) ? raw.mode : DEFAULT_SETTINGS.mode,
    chainLength: lengths.has(String(raw.chainLength)) ? String(raw.chainLength) : DEFAULT_SETTINGS.chainLength,
    drawSeconds: times.has(drawSec) ? drawSec : DEFAULT_SETTINGS.drawSeconds
  };
}

/**
 * Computes total number of steps in each book chain for N active players.
 * Step 0 is always initial Prompt. Subsequent steps alternate Draw/Guess (or Draw-only in copycat).
 */
export function resolveTotalSteps(playerCount, settings = DEFAULT_SETTINGS) {
  const n = Math.max(2, playerCount);
  const pref = String(settings.chainLength || 'auto');

  if (pref === 'full') {
    return n === 2 ? 4 : n;
  }
  if (pref === '4' || pref === '6' || pref === '8') {
    const target = Number(pref);
    return n <= 3 ? target : Math.min(target, n);
  }

  // 'auto' – balanced for both small groups (2–8) and massive lobbies (9–100+)
  if (n === 2) return 4;        // Prompt -> Draw -> Guess -> Draw
  if (n <= 7) return n;         // Classic Gartic Phone: every player once per album
  return 7;                     // Large lobbies (8+): crisp 7-step chain ending on a Guess, zero repeats
}

/**
 * Returns the task type ('prompt' | 'draw' | 'guess') for a given step index (0..totalSteps-1).
 */
export function getStepTaskType(step, mode = 'classic') {
  if (step === 0) return 'prompt';
  if (mode === 'copycat') return 'draw';
  return step % 2 === 1 ? 'draw' : 'guess';
}

/**
 * Computes the time limit in seconds for a step (0 = no time limit).
 */
export function getStepDurationSeconds(step, totalSteps, settings = DEFAULT_SETTINGS) {
  if (settings.mode === 'express') {
    const type = getStepTaskType(step, settings.mode);
    return type === 'draw' ? 35 : 22;
  }
  const baseDraw = Number(settings.drawSeconds);
  if (baseDraw === 0) return 0;

  const type = getStepTaskType(step, settings.mode);
  if (type !== 'draw') {
    return Math.max(25, Math.round(baseDraw * 0.55));
  }
  if (settings.mode === 'copycat' && step >= 2) {
    // Copycat gets faster each copy round!
    const progress = (step - 1) / Math.max(1, totalSteps - 1);
    const factor = Math.max(0.42, 1 - progress * 0.52);
    return Math.max(20, Math.round(baseDraw * factor));
  }
  return baseDraw;
}

/**
 * Cyclic Latin-square book assignment:
 * Book `b` starts with seat `b` at step 0, and moves to `(b + step) % N` at step `step`.
 * Therefore seat `seat` works on book `((seat - step) % N + N) % N` at step `step`.
 */
export function getBookIndexForSeat(seat, step, playerCount) {
  const n = Math.max(1, playerCount);
  return ((seat - (step % n)) % n + n) % n;
}

export function getSeatForBook(bookIndex, step, playerCount) {
  const n = Math.max(1, playerCount);
  return (bookIndex + step) % n;
}

export class ThumbPhoneHostEngine {
  constructor(hostPlayer) {
    this.phase = 'lobby'; // 'lobby' | 'playing' | 'reveal'
    this.settings = { ...DEFAULT_SETTINGS };
    this.players = [];    // Active roster in lobby / current match: { id, name, color, isHost, isBot, online }
    this.spectators = []; // Late joiners who arrived mid-match (auto-promoted next round)
    this.matchId = '';

    // Match state
    this.step = 0;
    this.totalSteps = 0;
    this.stepTaskType = 'prompt';
    this.stepDeadline = 0;     // epoch ms, or 0 for unlimited
    this.stepDurationSec = 0;
    this.books = [];           // [{ ownerId, ownerName, ownerColor, entries: [...] }]
    this.submissions = new Map(); // playerId -> { ready, text, ops, img, updatedAt }

    // Reveal (Showtime) state
    this.revealBookIdx = 0;
    this.revealEntryIdx = 0;
    this.revealFinished = false;
    // reactions key: `${bookIdx}:${entryIdx}` -> { laugh: Set<pid>, ... }
    this.reactions = new Map();

    this._botSeq = 0;
    if (hostPlayer) {
      this.addOrReconnectPlayer({
        id: hostPlayer.id,
        name: hostPlayer.name,
        isHost: true
      });
    }
  }

  _pickColor(index) {
    return AVATAR_COLORS[index % AVATAR_COLORS.length];
  }

  addOrReconnectPlayer({ id, name, isHost = false, isBot = false }) {
    const cleanName = String(name || '').trim().slice(0, 18);

    // 1. Existing active player reconnecting?
    const existingIdx = this.players.findIndex(p => p.id === id);
    if (existingIdx >= 0) {
      const p = this.players[existingIdx];
      p.online = true;
      if (cleanName) p.name = cleanName;
      return { role: 'player', seat: existingIdx, player: p, reconnected: true };
    }

    // 2. Existing spectator reconnecting?
    const specIdx = this.spectators.findIndex(p => p.id === id);
    if (specIdx >= 0) {
      const sp = this.spectators[specIdx];
      sp.online = true;
      if (cleanName) sp.name = cleanName;
      return { role: 'spectator', seat: -1, player: sp, reconnected: true };
    }

    const totalCount = this.players.length + this.spectators.length;
    const fallbackName = `Spieler ${totalCount + 1}`;
    const entry = {
      id,
      name: cleanName || fallbackName,
      color: this._pickColor(totalCount),
      isHost: !!isHost,
      isBot: !!isBot,
      online: true
    };

    if (this.phase === 'lobby') {
      this.players.push(entry);
      return { role: 'player', seat: this.players.length - 1, player: entry, reconnected: false };
    }

    // Late join during active match -> joins spectators (no player limit!)
    this.spectators.push(entry);
    return { role: 'spectator', seat: -1, player: entry, reconnected: false };
  }

  addBot() {
    if (this.phase !== 'lobby') return null;
    const usedNames = new Set(this.players.map(p => p.name));
    const baseName = BOT_NAMES.find(n => !usedNames.has(n)) || `Bot ${++this._botSeq}`;
    const botId = 'BOT_' + (++this._botSeq) + '_' + Math.random().toString(36).slice(2, 6);
    return this.addOrReconnectPlayer({ id: botId, name: baseName, isBot: true });
  }

  removeBot() {
    if (this.phase !== 'lobby') return false;
    for (let i = this.players.length - 1; i >= 0; i--) {
      if (this.players[i].isBot) {
        this.players.splice(i, 1);
        this._reassignColors();
        return true;
      }
    }
    return false;
  }

  removePlayer(playerId) {
    const specIdx = this.spectators.findIndex(p => p.id === playerId);
    if (specIdx >= 0) {
      this.spectators.splice(specIdx, 1);
      return true;
    }

    const idx = this.players.findIndex(p => p.id === playerId);
    if (idx < 0 || this.players[idx].isHost) return false;

    if (this.phase === 'lobby') {
      this.players.splice(idx, 1);
      this._reassignColors();
      return true;
    }

    // Mid-game: mark offline so book indices remain deterministic!
    this.players[idx].online = false;
    return true;
  }

  markOffline(playerId) {
    const p = this.players.find(x => x.id === playerId);
    if (p && !p.isBot && !p.isHost) {
      p.online = false;
      return true;
    }
    const sp = this.spectators.find(x => x.id === playerId);
    if (sp) {
      sp.online = false;
      return true;
    }
    return false;
  }

  _reassignColors() {
    this.players.forEach((p, idx) => {
      p.color = this._pickColor(idx);
    });
  }

  updateSettings(partial) {
    if (this.phase !== 'lobby') return this.settings;
    this.settings = sanitizeSettings({ ...this.settings, ...partial });
    return this.settings;
  }

  returnToLobby() {
    this.phase = 'lobby';
    // Merge online spectators into main lobby roster, drop disconnected guests
    const merged = [
      ...this.players.filter(p => p.isHost || p.isBot || p.online),
      ...this.spectators.filter(sp => sp.online)
    ];
    this.players = merged;
    this.spectators = [];
    this._reassignColors();
    this.books = [];
    this.submissions.clear();
    this.reactions.clear();
  }

  startMatch(now = Date.now()) {
    // Promote any waiting online spectators before starting
    if (this.spectators.length > 0) {
      for (const sp of this.spectators) {
        if (sp.online) this.players.push(sp);
      }
      this.spectators = [];
    }
    // Clean out offline non-host players before match starts
    this.players = this.players.filter(p => p.isHost || p.isBot || p.online);

    // If someone starts solo (1 player), auto-add 3 friendly bots so a complete 4-player chain runs!
    while (this.players.length < 2) {
      this.addBot();
    }
    this._reassignColors();

    this.matchId = 'M_' + Math.random().toString(36).slice(2, 10).toUpperCase();
    this.phase = 'playing';
    this.step = 0;
    this.totalSteps = resolveTotalSteps(this.players.length, this.settings);
    this.reactions.clear();

    this.books = this.players.map((p, idx) => ({
      bookIndex: idx,
      ownerId: p.id,
      ownerName: p.name,
      ownerColor: p.color,
      entries: []
    }));

    this._beginStep(0, now);
    return true;
  }

  _beginStep(stepIndex, now = Date.now()) {
    this.step = stepIndex;
    this.stepTaskType = getStepTaskType(stepIndex, this.settings.mode);
    this.stepDurationSec = getStepDurationSeconds(stepIndex, this.totalSteps, this.settings);
    this.stepDeadline = this.stepDurationSec > 0 ? (now + this.stepDurationSec * 1000) : 0;
    this.submissions.clear();

    // Generate instant bot submissions so bots never hold up the lobby
    const usedPrompts = new Set();
    this.players.forEach((p, seat) => {
      if (!p.isBot) return;
      const task = this.getTaskForSeat(seat);
      if (task.taskType === 'prompt') {
        const prompt = randomPrompt(usedPrompts);
        usedPrompts.add(prompt);
        this.submissions.set(p.id, { ready: true, text: prompt, ops: null, img: null, updatedAt: now });
      } else if (task.taskType === 'draw') {
        const ops = task.prevDrawing && Array.isArray(task.prevDrawing.ops)
          ? task.prevDrawing.ops
          : generateBotDrawingOps(task.promptText || '');
        this.submissions.set(p.id, { ready: true, text: '', ops, img: null, updatedAt: now });
      } else {
        const guess = generateBotGuess(task.prevDrawing);
        this.submissions.set(p.id, { ready: true, text: guess, ops: null, img: null, updatedAt: now });
      }
    });
  }

  /**
   * Builds the exact personalized task payload for seat `seat` on the current step.
   */
  getTaskForSeat(seat) {
    const n = this.players.length;
    const bookIndex = getBookIndexForSeat(seat, this.step, n);
    const book = this.books[bookIndex];
    const prevEntry = book && book.entries.length > 0 ? book.entries[book.entries.length - 1] : null;
    const sub = this.players[seat] ? this.submissions.get(this.players[seat].id) : null;

    let promptText = '';
    let prevDrawing = null;

    if (this.stepTaskType === 'draw') {
      if (this.settings.mode === 'copycat' && this.step >= 2 && prevEntry && prevEntry.type === 'draw') {
        prevDrawing = { ops: prevEntry.ops || null, img: prevEntry.img || null };
        promptText = 'Zeichne dieses Bild aus dem Gedächtnis / nach Vorlage ab!';
      } else {
        promptText = (prevEntry && prevEntry.text) ? prevEntry.text : randomPrompt();
      }
    } else if (this.stepTaskType === 'guess') {
      if (prevEntry && prevEntry.type === 'draw') {
        prevDrawing = { ops: prevEntry.ops || null, img: prevEntry.img || null };
      }
    }

    return {
      matchId: this.matchId,
      step: this.step,
      totalSteps: this.totalSteps,
      taskType: this.stepTaskType,
      mode: this.settings.mode,
      blindInk: this.settings.mode === 'blind' && this.stepTaskType === 'draw',
      copyDraw: this.settings.mode === 'copycat' && this.step >= 2,
      bookIndex,
      bookOwnerName: book ? book.ownerName : '',
      promptText,
      prevDrawing,
      deadline: this.stepDeadline,
      durationSec: this.stepDurationSec,
      myReady: !!(sub && sub.ready)
    };
  }

  getTaskForPlayer(playerId) {
    const seat = this.players.findIndex(p => p.id === playerId);
    if (seat < 0 || this.phase !== 'playing') return null;
    return this.getTaskForSeat(seat);
  }

  /**
   * Records a player's draft or final submission for the current step.
   * Returns { changed: boolean, stepCompleted: boolean }
   */
  submitForPlayer(playerId, payload = {}, now = Date.now()) {
    if (this.phase !== 'playing') return { changed: false, stepCompleted: false };
    if (payload.matchId && payload.matchId !== this.matchId) return { changed: false, stepCompleted: false };
    if (Number.isInteger(payload.step) && payload.step !== this.step) return { changed: false, stepCompleted: false };

    const seat = this.players.findIndex(p => p.id === playerId);
    if (seat < 0) return { changed: false, stepCompleted: false };

    const prev = this.submissions.get(playerId) || { ready: false, text: '', ops: null, img: null };
    const ready = payload.ready !== undefined ? !!payload.ready : prev.ready;
    const text = payload.text !== undefined ? String(payload.text || '').trim().slice(0, 110) : prev.text;
    const ops = Array.isArray(payload.ops) ? payload.ops : prev.ops;
    const img = typeof payload.img === 'string' ? payload.img : prev.img;

    this.submissions.set(playerId, {
      ready,
      text,
      ops,
      img,
      updatedAt: now
    });

    if (this.areAllOnlinePlayersReady()) {
      this.finalizeCurrentStep(now);
      return { changed: true, stepCompleted: true };
    }
    return { changed: true, stepCompleted: false };
  }

  areAllOnlinePlayersReady() {
    let onlineHumans = 0;
    for (const p of this.players) {
      if (p.isBot) continue;
      if (!p.online) continue;
      onlineHumans += 1;
      const sub = this.submissions.get(p.id);
      if (!sub || !sub.ready) return false;
    }
    return onlineHumans > 0 || this.players.every(p => p.isBot);
  }

  getProgressSummary() {
    let readyCount = 0;
    const readyIds = [];
    for (const p of this.players) {
      const sub = this.submissions.get(p.id);
      if (sub && sub.ready) {
        readyCount += 1;
        readyIds.push(p.id);
      }
    }
    return {
      readyCount,
      totalPlayers: this.players.length,
      readyIds
    };
  }

  /**
   * Commits all entries for the current step into their target books and moves
   * either to `step + 1` or to Showtime (`phase = 'reveal'`).
   */
  finalizeCurrentStep(now = Date.now()) {
    if (this.phase !== 'playing') return;
    const n = this.players.length;
    const usedFallbackPrompts = new Set();

    for (let seat = 0; seat < n; seat++) {
      const player = this.players[seat];
      const bookIdx = getBookIndexForSeat(seat, this.step, n);
      const book = this.books[bookIdx];
      const sub = this.submissions.get(player.id);
      const prevEntry = book.entries.length > 0 ? book.entries[book.entries.length - 1] : null;

      if (this.stepTaskType === 'prompt') {
        let text = sub && sub.text ? sub.text : '';
        let autoFilled = false;
        if (!text) {
          text = randomPrompt(usedFallbackPrompts);
          usedFallbackPrompts.add(text);
          autoFilled = true;
        }
        book.entries.push({
          step: this.step,
          type: 'prompt',
          authorId: player.id,
          authorName: player.name,
          authorColor: player.color,
          text,
          autoFilled
        });
      } else if (this.stepTaskType === 'draw') {
        const hasOps = sub && Array.isArray(sub.ops) && sub.ops.length > 0;
        const hasImg = sub && typeof sub.img === 'string' && sub.img.length > 0;
        const ops = hasOps ? sub.ops : (!hasImg ? [{ t: 'bg', c: '#fbfcf8' }] : null);
        book.entries.push({
          step: this.step,
          type: 'draw',
          authorId: player.id,
          authorName: player.name,
          authorColor: player.color,
          promptSeen: prevEntry && prevEntry.text ? prevEntry.text : '',
          ops,
          img: hasImg ? sub.img : null,
          isEmpty: !hasOps && !hasImg
        });
      } else {
        let text = sub && sub.text ? sub.text : '';
        let autoFilled = false;
        if (!text) {
          // Carry forward earlier text or honest "Keine Ahnung..." so the next artist still has something fun!
          text = (prevEntry && prevEntry.promptSeen) ? prevEntry.promptSeen : 'Ein mysteriöses Kunstwerk';
          autoFilled = true;
        }
        book.entries.push({
          step: this.step,
          type: 'guess',
          authorId: player.id,
          authorName: player.name,
          authorColor: player.color,
          text,
          autoFilled
        });
      }
    }

    if (this.step + 1 < this.totalSteps) {
      this._beginStep(this.step + 1, now);
    } else {
      this.phase = 'reveal';
      this.revealBookIdx = 0;
      this.revealEntryIdx = 0;
      this.revealFinished = this.books.length === 1 && this.books[0].entries.length <= 1;
    }
  }

  /**
   * Called periodically on Host to check step timer expiration.
   * Give a 1.8s network grace buffer past deadline so clients' auto-submitted drafts arrive first!
   */
  tick(now = Date.now()) {
    if (this.phase !== 'playing') return false;
    if (this.stepDeadline > 0 && now >= this.stepDeadline + 1800) {
      this.finalizeCurrentStep(now);
      return true;
    }
    return false;
  }

  /* ---------- Showtime / Reveal Controls ---------- */
  advanceReveal() {
    if (this.phase !== 'reveal' || this.books.length === 0) return null;
    const curBook = this.books[this.revealBookIdx];
    if (curBook && this.revealEntryIdx + 1 < curBook.entries.length) {
      this.revealEntryIdx += 1;
    } else if (this.revealBookIdx + 1 < this.books.length) {
      this.revealBookIdx += 1;
      this.revealEntryIdx = 0;
    } else {
      this.revealFinished = true;
    }
    if (
      this.revealBookIdx === this.books.length - 1 &&
      this.revealEntryIdx === this.books[this.revealBookIdx].entries.length - 1
    ) {
      this.revealFinished = true;
    }
    return this.getRevealSlice();
  }

  selectRevealBook(bookIdx) {
    if (this.phase !== 'reveal') return null;
    if (bookIdx < 0 || bookIdx >= this.books.length) return null;
    this.revealBookIdx = bookIdx;
    this.revealEntryIdx = this.revealFinished
      ? this.books[bookIdx].entries.length - 1
      : 0;
    return this.getRevealSlice();
  }

  toggleReaction(playerId, bookIdx, entryIdx, reactionKey) {
    if (this.phase !== 'reveal') return null;
    if (!REACTION_TYPES.some(r => r.key === reactionKey)) return null;
    const book = this.books[bookIdx];
    if (!book || !book.entries[entryIdx]) return null;

    const mapKey = `${bookIdx}:${entryIdx}`;
    let bucket = this.reactions.get(mapKey);
    if (!bucket) {
      bucket = {};
      this.reactions.set(mapKey, bucket);
    }
    if (!bucket[reactionKey]) bucket[reactionKey] = new Set();
    const set = bucket[reactionKey];
    let added = false;
    if (set.has(playerId)) {
      set.delete(playerId);
    } else {
      set.add(playerId);
      added = true;
    }
    return {
      bookIdx,
      entryIdx,
      reactionKey,
      added,
      counts: this.getEntryReactions(bookIdx, entryIdx)
    };
  }

  getEntryReactions(bookIdx, entryIdx) {
    const bucket = this.reactions.get(`${bookIdx}:${entryIdx}`);
    const out = {};
    if (!bucket) return out;
    for (const [k, set] of Object.entries(bucket)) {
      if (set.size > 0) out[k] = set.size;
    }
    return out;
  }

  /**
   * Returns a lightweight broadcast payload for the current Reveal state.
   * Sends entries up to `revealEntryIdx` of the active book (plus metadata of all books),
   * OR if `fullBook` is requested for a specific book index, sends that book's revealed entries.
   */
  getRevealSlice(targetBookIdx = this.revealBookIdx) {
    const bIdx = Math.max(0, Math.min(this.books.length - 1, targetBookIdx));
    const book = this.books[bIdx];
    if (!book) return null;

    const maxEntry = (this.revealFinished || bIdx < this.revealBookIdx)
      ? book.entries.length - 1
      : (bIdx === this.revealBookIdx ? this.revealEntryIdx : -1);

    const visibleEntries = book.entries.slice(0, maxEntry + 1).map((e, idx) => ({
      ...e,
      reactions: this.getEntryReactions(bIdx, idx)
    }));

    return {
      matchId: this.matchId,
      bookIndex: bIdx,
      activeBookIdx: this.revealBookIdx,
      activeEntryIdx: this.revealEntryIdx,
      totalEntriesInBook: book.entries.length,
      revealFinished: this.revealFinished,
      bookMeta: this.books.map(b => ({
        bookIndex: b.bookIndex,
        ownerId: b.ownerId,
        ownerName: b.ownerName,
        ownerColor: b.ownerColor,
        entryCount: b.entries.length
      })),
      entries: visibleEntries,
      hallOfFame: this.revealFinished ? this.computeHallOfFame() : null
    };
  }

  computeHallOfFame() {
    const scores = new Map(); // authorId -> { name, color, laugh, art, total }
    this.books.forEach((b, bIdx) => {
      b.entries.forEach((e, eIdx) => {
        const counts = this.getEntryReactions(bIdx, eIdx);
        let entryTotal = 0;
        for (const v of Object.values(counts)) entryTotal += v;
        if (entryTotal === 0) return;
        const cur = scores.get(e.authorId) || {
          id: e.authorId,
          name: e.authorName,
          color: e.authorColor,
          laugh: 0,
          art: 0,
          total: 0
        };
        cur.laugh += counts.laugh || 0;
        cur.art += counts.art || 0;
        cur.total += entryTotal;
        scores.set(e.authorId, cur);
      });
    });
    return Array.from(scores.values()).sort((a, b) => b.total - a.total).slice(0, 5);
  }

  getPublicRoomState() {
    const progress = this.phase === 'playing' ? this.getProgressSummary() : null;
    return {
      phase: this.phase,
      matchId: this.matchId,
      settings: this.settings,
      totalStepsPreview: resolveTotalSteps(Math.max(2, this.players.length), this.settings),
      players: this.players.map(p => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isHost: p.isHost,
        isBot: p.isBot,
        online: p.online
      })),
      spectators: this.spectators.map(sp => ({
        id: sp.id,
        name: sp.name,
        color: sp.color,
        online: sp.online
      })),
      playingMeta: this.phase === 'playing' ? {
        step: this.step,
        totalSteps: this.totalSteps,
        taskType: this.stepTaskType,
        deadline: this.stepDeadline,
        durationSec: this.stepDurationSec,
        readyCount: progress.readyCount,
        totalPlayers: progress.totalPlayers,
        readyIds: progress.readyIds
      } : null
    };
  }
}
