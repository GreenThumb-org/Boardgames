// Amoung Thumb – Pure Among Us Game State Machine
// Handles roles, tasks, kills, bodies, ghosts, sabotages (lights/reactor/doors),
// emergency meetings, voting/tie/skip tallies, and win conditions.
// Zero DOM dependencies so Node can unit-test directly.

import { canClaimColor, getFirstFreeColor, sanitizeWearables } from './cosmetics.js';
import { TASK_STATIONS, DOORS, getCafeteriaSpawn } from './mapData.js';

export const MIN_PLAYERS = 4;
export const MAX_PLAYERS = 10;
export const KILL_RANGE = 88;
export const REPORT_RANGE = 105;
export const REACTOR_DURATION_MS = 40000;
export const DOOR_LOCK_MS = 10000;
export const SABOTAGE_COOLDOWN_MS = 22000;

export const DEFAULT_SETTINGS = {
  impostorCount: 1,       // 1 for 4-6 players, 1 or 2 for 7-10
  killCooldownSec: 25,
  discussionSec: 15,
  votingSec: 60,
  confirmEjects: true,
  tasksPerPlayer: 5,
  crewVision: 255,
  impostorVision: 370,
  emergencyMeetingsPerPlayer: 1
};

export function createDefaultSettings(overrides = {}) {
  return { ...DEFAULT_SETTINGS, ...overrides };
}

export function tallyVotes(votesObj, aliveIds) {
  const counts = { skip: 0 };
  for (const id of aliveIds) counts[id] = 0;

  for (const [voterId, target] of Object.entries(votesObj || {})) {
    if (!aliveIds.includes(voterId)) continue;
    if (target === 'skip') counts.skip += 1;
    else if (counts[target] !== undefined) counts[target] += 1;
  }

  let topKey = 'skip';
  let topCount = counts.skip;
  let tied = false;

  for (const [key, cnt] of Object.entries(counts)) {
    if (key === 'skip') continue;
    if (cnt > topCount) {
      topKey = key;
      topCount = cnt;
      tied = false;
    } else if (cnt === topCount && cnt > 0) {
      tied = true;
    }
  }

  if (topCount === 0 || tied) {
    return { ejectedId: null, reason: tied ? 'tie' : 'skip', counts };
  }
  if (topKey === 'skip') {
    return { ejectedId: null, reason: 'skip', counts };
  }
  return { ejectedId: topKey, reason: 'ejected', counts };
}

export class AmongGameState {
  constructor(opts = {}) {
    this.phase = 'lobby'; // 'lobby' | 'playing' | 'meeting' | 'ejecting' | 'gameover'
    this.freeplay = false;
    this.settings = createDefaultSettings(opts.settings);
    this.players = new Map(); // id -> player record
    this.bodies = [];         // [{ id, victimId, color, wearables, x, y }]
    this.sabotage = {
      lights: false,
      lightSwitches: [true, true, true, true, true],
      reactorDeadline: 0,
      reactorHoldTop: null,
      reactorHoldBot: null,
      lastSabotageAt: 0,
      closedDoors: {} // doorId -> closedUntilMs
    };
    this.meeting = null;
    this.ejection = null;
    this.winner = null; // { team: 'crew'|'impostor', reason }
  }

  addOrUpdatePlayer({ id, name, isHost = false, color = null, wearables = null }) {
    const prev = this.players.get(id);
    const chosenColor = color && canClaimColor(color, id, this.players)
      ? color
      : (prev?.color || getFirstFreeColor(this.players, id));

    const rec = {
      id,
      name: String(name || prev?.name || 'Thumb').slice(0, 14),
      isHost: !!isHost,
      color: chosenColor,
      wearables: sanitizeWearables(wearables || prev?.wearables || {}),
      role: prev?.role || 'crewmate',
      alive: prev ? prev.alive : true,
      inVent: prev ? prev.inVent : null,
      scanningUntil: 0,
      tasks: prev ? prev.tasks : [], // [{ stationId, done }]
      emergenciesLeft: this.settings.emergencyMeetingsPerPlayer,
      lastKillAt: 0,
      x: prev ? prev.x : 1180,
      y: prev ? prev.y : 290,
      facing: prev ? prev.facing : 1
    };
    this.players.set(id, rec);
    return rec;
  }

  removePlayer(id) {
    this.players.delete(id);
    if (this.sabotage.reactorHoldTop === id) this.sabotage.reactorHoldTop = null;
    if (this.sabotage.reactorHoldBot === id) this.sabotage.reactorHoldBot = null;
  }

  claimColor(playerId, colorId) {
    const p = this.players.get(playerId);
    if (!p) return false;
    if (!canClaimColor(colorId, playerId, this.players)) return false;
    p.color = colorId;
    return true;
  }

  setWearables(playerId, wearables) {
    const p = this.players.get(playerId);
    if (!p) return false;
    p.wearables = sanitizeWearables(wearables);
    return true;
  }

  updateSettings(patch = {}) {
    this.settings = createDefaultSettings({ ...this.settings, ...patch });
    const count = this.players.size;
    if (count < 7) this.settings.impostorCount = 1;
    else this.settings.impostorCount = Math.max(1, Math.min(2, Number(this.settings.impostorCount) || 1));
  }

  startMatch({ freeplay = false, rng = Math.random, now = Date.now() } = {}) {
    const list = Array.from(this.players.values());
    if (!freeplay && list.length < MIN_PLAYERS) {
      return { ok: false, error: `Mindestens ${MIN_PLAYERS} Spieler nötig (oder Freeplay wählen).` };
    }

    this.freeplay = !!freeplay;
    this.phase = 'playing';
    this.bodies = [];
    this.meeting = null;
    this.ejection = null;
    this.winner = null;
    this.sabotage = {
      lights: false,
      lightSwitches: [true, true, true, true, true],
      reactorDeadline: 0,
      reactorHoldTop: null,
      reactorHoldBot: null,
      lastSabotageAt: now,
      closedDoors: {}
    };

    // Role assignment
    const impCount = this.freeplay
      ? 0
      : (list.length >= 7 ? Math.min(2, Math.max(1, this.settings.impostorCount)) : 1);

    const shuffled = list.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const impIds = new Set(shuffled.slice(0, impCount).map((p) => p.id));

    const taskCount = Math.max(3, Math.min(TASK_STATIONS.length, this.settings.tasksPerPlayer));

    list.forEach((p, idx) => {
      p.role = impIds.has(p.id) ? 'impostor' : 'crewmate';
      p.alive = true;
      p.inVent = null;
      p.scanningUntil = 0;
      p.emergenciesLeft = this.settings.emergencyMeetingsPerPlayer;
      p.lastKillAt = now - this.settings.killCooldownSec * 500; // Half initial cooldown like Among Us!

      const sp = getCafeteriaSpawn(idx, list.length);
      p.x = sp.x;
      p.y = sp.y;

      // Assign distinct tasks (Freeplay gets all stations so you can test every single mini-game!)
      const pool = TASK_STATIONS.slice();
      for (let i = pool.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
      const picked = this.freeplay ? TASK_STATIONS : pool.slice(0, taskCount);
      p.tasks = picked.map((st) => ({ stationId: st.id, done: false }));
    });

    return { ok: true };
  }

  getTaskProgress() {
    let total = 0;
    let done = 0;
    for (const p of this.players.values()) {
      if (!this.freeplay && p.role === 'impostor') continue;
      for (const t of p.tasks) {
        total++;
        if (t.done) done++;
      }
    }
    return { done, total, ratio: total > 0 ? done / total : 0 };
  }

  completeTask(playerId, stationId) {
    const p = this.players.get(playerId);
    if (!p || (!this.freeplay && p.role === 'impostor')) return false;
    const task = p.tasks.find((t) => t.stationId === stationId && !t.done);
    if (!task) return false;
    task.done = true;
    this.checkWinCondition();
    return true;
  }

  canKill(killerId, victimId, now = Date.now()) {
    if (this.phase !== 'playing' || this.freeplay) return false;
    const killer = this.players.get(killerId);
    const victim = this.players.get(victimId);
    if (!killer || !victim) return false;
    if (killer.role !== 'impostor' || !killer.alive || killer.inVent) return false;
    if (victim.role === 'impostor' || !victim.alive) return false;
    if (now - killer.lastKillAt < this.settings.killCooldownSec * 1000) return false;
    const dist = Math.hypot(killer.x - victim.x, killer.y - victim.y);
    return dist <= KILL_RANGE;
  }

  performKill(killerId, victimId, now = Date.now()) {
    if (!this.canKill(killerId, victimId, now)) return null;
    const killer = this.players.get(killerId);
    const victim = this.players.get(victimId);

    victim.alive = false;
    victim.inVent = null;
    killer.lastKillAt = now;
    // Classic Among Us snap to victim spot
    killer.x = victim.x;
    killer.y = victim.y;

    const body = {
      id: `body_${victim.id}_${now}`,
      victimId: victim.id,
      color: victim.color,
      wearables: { ...victim.wearables },
      x: victim.x,
      y: victim.y
    };
    this.bodies.push(body);
    this.checkWinCondition();
    return body;
  }

  triggerSabotage(playerId, kind, roomId = null, now = Date.now()) {
    if (this.phase !== 'playing') return false;
    const p = this.players.get(playerId);
    if (!p || (!this.freeplay && p.role !== 'impostor')) return false;

    if (kind === 'doors' && roomId) {
      const matching = DOORS.filter((d) => d.roomId === roomId);
      if (matching.length === 0) return false;
      for (const d of matching) {
        this.sabotage.closedDoors[d.id] = now + DOOR_LOCK_MS;
      }
      return true;
    }

    if (this.sabotage.lights || this.sabotage.reactorDeadline > 0) return false;
    if (!this.freeplay && now - this.sabotage.lastSabotageAt < SABOTAGE_COOLDOWN_MS) return false;

    this.sabotage.lastSabotageAt = now;
    if (kind === 'lights') {
      this.sabotage.lights = true;
      this.sabotage.lightSwitches = [false, true, false, false, true];
      return true;
    }
    if (kind === 'reactor') {
      this.sabotage.reactorDeadline = now + REACTOR_DURATION_MS;
      this.sabotage.reactorHoldTop = null;
      this.sabotage.reactorHoldBot = null;
      return true;
    }
    return false;
  }

  toggleLightSwitch(index) {
    if (!this.sabotage.lights || index < 0 || index >= 5) return false;
    this.sabotage.lightSwitches[index] = !this.sabotage.lightSwitches[index];
    if (this.sabotage.lightSwitches.every(Boolean)) {
      this.sabotage.lights = false;
      return true; // Lights fixed!
    }
    return false;
  }

  setReactorHold(playerId, pad, holding) {
    if (this.sabotage.reactorDeadline <= 0) return false;
    if (pad === 'top') {
      this.sabotage.reactorHoldTop = holding ? playerId : (this.sabotage.reactorHoldTop === playerId ? null : this.sabotage.reactorHoldTop);
    } else if (pad === 'bot') {
      this.sabotage.reactorHoldBot = holding ? playerId : (this.sabotage.reactorHoldBot === playerId ? null : this.sabotage.reactorHoldBot);
    }

    const fixed = this.freeplay
      ? Boolean(this.sabotage.reactorHoldTop || this.sabotage.reactorHoldBot)
      : Boolean(this.sabotage.reactorHoldTop && this.sabotage.reactorHoldBot && this.sabotage.reactorHoldTop !== this.sabotage.reactorHoldBot);

    if (fixed) {
      this.sabotage.reactorDeadline = 0;
      this.sabotage.reactorHoldTop = null;
      this.sabotage.reactorHoldBot = null;
      return true;
    }
    return false;
  }

  getClosedDoorSet(now = Date.now()) {
    const set = new Set();
    for (const [id, until] of Object.entries(this.sabotage.closedDoors)) {
      if (until > now) set.add(id);
      else delete this.sabotage.closedDoors[id];
    }
    return set;
  }

  startMeeting({ callerId, reportedBodyId = null, now = Date.now() }) {
    if (this.phase !== 'playing') return { ok: false, error: 'Kein Meeting möglich.' };
    const caller = this.players.get(callerId);
    if (!caller || !caller.alive) return { ok: false, error: 'Nur lebende Spieler können Meetings starten.' };

    let reportedColor = null;
    if (reportedBodyId) {
      const body = this.bodies.find((b) => b.id === reportedBodyId);
      if (!body) return { ok: false, error: 'Leiche nicht gefunden.' };
      reportedColor = body.color;
    } else {
      if (this.sabotage.lights || this.sabotage.reactorDeadline > 0) {
        return { ok: false, error: 'Während einer Sabotage kann kein Notfall-Meeting gerufen werden!' };
      }
      if (!this.freeplay && caller.emergenciesLeft <= 0) {
        return { ok: false, error: 'Keine Notfall-Meetings mehr übrig.' };
      }
      caller.emergenciesLeft = Math.max(0, caller.emergenciesLeft - 1);
    }

    // Clear bodies, eject everyone from vents, teleport to Cafeteria table
    this.bodies = [];
    const list = Array.from(this.players.values());
    list.forEach((p, idx) => {
      p.inVent = null;
      const sp = getCafeteriaSpawn(idx, list.length);
      p.x = sp.x;
      p.y = sp.y;
    });

    this.phase = 'meeting';
    this.meeting = {
      callerId,
      callerName: caller.name,
      reportedColor,
      startedAt: now,
      discussionEndsAt: now + this.settings.discussionSec * 1000,
      votingEndsAt: now + (this.settings.discussionSec + this.settings.votingSec) * 1000,
      votes: {},
      chat: [],
      ghostChat: []
    };
    return { ok: true, meeting: this.meeting };
  }

  castVote(voterId, target, now = Date.now()) {
    if (this.phase !== 'meeting' || !this.meeting) return false;
    const voter = this.players.get(voterId);
    if (!voter || !voter.alive) return false;
    if (now < this.meeting.discussionEndsAt) return false;
    if (this.meeting.votes[voterId]) return false;

    if (target !== 'skip') {
      const targetPlayer = this.players.get(target);
      if (!targetPlayer || !targetPlayer.alive) return false;
    }

    this.meeting.votes[voterId] = target;
    return true;
  }

  allAliveVoted() {
    if (!this.meeting) return false;
    const alive = Array.from(this.players.values()).filter((p) => p.alive);
    return alive.every((p) => Boolean(this.meeting.votes[p.id]));
  }

  concludeMeeting(now = Date.now()) {
    if (this.phase !== 'meeting' || !this.meeting) return null;
    const aliveIds = Array.from(this.players.values()).filter((p) => p.alive).map((p) => p.id);
    const tally = tallyVotes(this.meeting.votes, aliveIds);

    let ejectedPlayer = null;
    if (tally.ejectedId) {
      ejectedPlayer = this.players.get(tally.ejectedId) || null;
      if (ejectedPlayer) ejectedPlayer.alive = false;
    }

    let message = 'Niemand wurde hinausgeworfen (Übersprungen).';
    if (tally.reason === 'tie') {
      message = 'Niemand wurde hinausgeworfen (Gleichstand).';
    } else if (ejectedPlayer) {
      if (this.settings.confirmEjects) {
        message = ejectedPlayer.role === 'impostor'
          ? `${ejectedPlayer.name} war ein Impostor.`
          : `${ejectedPlayer.name} war kein Impostor.`;
      } else {
        message = `${ejectedPlayer.name} wurde hinausgeworfen.`;
      }
    }

    this.phase = 'ejecting';
    this.ejection = {
      ejectedId: ejectedPlayer ? ejectedPlayer.id : null,
      name: ejectedPlayer ? ejectedPlayer.name : null,
      color: ejectedPlayer ? ejectedPlayer.color : null,
      wearables: ejectedPlayer ? { ...ejectedPlayer.wearables } : null,
      wasImpostor: ejectedPlayer ? ejectedPlayer.role === 'impostor' : false,
      reason: tally.reason,
      counts: tally.counts,
      message,
      endsAt: now + 4500
    };
    this.meeting = null;
    return this.ejection;
  }

  finishEjection(now = Date.now()) {
    if (this.phase !== 'ejecting') return;
    this.ejection = null;
    if (!this.checkWinCondition(now)) {
      this.phase = 'playing';
      for (const p of this.players.values()) {
        if (p.role === 'impostor') p.lastKillAt = now;
      }
    }
  }

  checkWinCondition(now = Date.now()) {
    if (this.freeplay || this.phase === 'lobby' || this.phase === 'gameover') return false;

    if (this.sabotage.reactorDeadline > 0 && now >= this.sabotage.reactorDeadline) {
      this.phase = 'gameover';
      this.winner = { team: 'impostor', reason: 'Reaktor-Kernschmelze!' };
      return true;
    }

    const list = Array.from(this.players.values());
    const aliveImps = list.filter((p) => p.alive && p.role === 'impostor').length;
    const aliveCrew = list.filter((p) => p.alive && p.role === 'crewmate').length;

    if (aliveImps === 0) {
      this.phase = 'gameover';
      this.winner = { team: 'crew', reason: 'Alle Impostors wurden enttarnt!' };
      return true;
    }

    if (aliveImps >= aliveCrew) {
      this.phase = 'gameover';
      this.winner = { team: 'impostor', reason: 'Die Impostors haben das Schiff übernommen!' };
      return true;
    }

    const prog = this.getTaskProgress();
    if (prog.total > 0 && prog.done >= prog.total) {
      this.phase = 'gameover';
      this.winner = { team: 'crew', reason: 'Alle Aufgaben wurden erledigt!' };
      return true;
    }

    return false;
  }
}
