// Pure game rules, limb-slicing logic, team balancing, and Deathmatch state.
// Zero external/Three.js imports so Node can unit-test directly.

export const MAX_PLAYERS = 6;
export const WIN_SCORE = 10;
export const RESPAWN_DELAY_MS = 3000;
export const SPAWN_SHIELD_MS = 1500;

export const MODES = {
  FFA: 'ffa',
  TEAMS: 'teams'
};

export const TEAMS = {
  BLUE: 'blue',
  ORANGE: 'orange'
};

export const ARENA_IDS = ['colosseum', 'jumppad', 'bridges'];

export const FFA_COLORS = [
  '#38bdf8', // sky blue
  '#fb923c', // orange
  '#a78bfa', // violet
  '#34d399', // emerald
  '#f472b6', // pink
  '#facc15'  // gold
];

export const TEAM_COLORS = {
  [TEAMS.BLUE]: '#38bdf8',
  [TEAMS.ORANGE]: '#fb923c'
};

export const LIMB_REGIONS = ['head', 'torso', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'];

export function createLimbState() {
  return {
    head: true,
    torso: true,
    leftArm: true,
    rightArm: true,
    leftLeg: true,
    rightLeg: true,
    swordHand: 'right'
  };
}

export function encodeLimbMask(limbs) {
  if (!limbs) return 63;
  let mask = 0;
  if (limbs.head) mask |= 1 << 0;
  if (limbs.torso) mask |= 1 << 1;
  if (limbs.leftArm) mask |= 1 << 2;
  if (limbs.rightArm) mask |= 1 << 3;
  if (limbs.leftLeg) mask |= 1 << 4;
  if (limbs.rightLeg) mask |= 1 << 5;
  if (limbs.swordHand === 'left') mask |= 1 << 6;
  return mask;
}

export function decodeLimbMask(mask) {
  const m = Number(mask) || 0;
  return {
    head: Boolean(m & (1 << 0)),
    torso: Boolean(m & (1 << 1)),
    leftArm: Boolean(m & (1 << 2)),
    rightArm: Boolean(m & (1 << 3)),
    leftLeg: Boolean(m & (1 << 4)),
    rightLeg: Boolean(m & (1 << 5)),
    swordHand: (m & (1 << 6)) ? 'left' : 'right'
  };
}

export function applyLimbHit(limbs, region) {
  if (!limbs || !LIMB_REGIONS.includes(region)) {
    return { eliminated: false, detached: null, switchedHand: false, ignored: true };
  }

  if (region === 'head' || region === 'torso') {
    limbs[region] = false;
    return {
      eliminated: true,
      detached: region,
      switchedHand: false,
      reason: region
    };
  }

  if (!limbs[region]) {
    return { eliminated: false, detached: null, switchedHand: false, ignored: true };
  }

  limbs[region] = false;

  if (region === 'leftLeg' || region === 'rightLeg') {
    const bothLost = !limbs.leftLeg && !limbs.rightLeg;
    return {
      eliminated: bothLost,
      detached: region,
      switchedHand: false,
      reason: bothLost ? 'both_legs' : 'leg_lost'
    };
  }

  // Arm hit (leftArm or rightArm)
  const bothArmsLost = !limbs.leftArm && !limbs.rightArm;
  if (bothArmsLost) {
    return {
      eliminated: true,
      detached: region,
      switchedHand: false,
      reason: 'both_arms'
    };
  }

  let switchedHand = false;
  if (region === 'rightArm' && limbs.swordHand === 'right') {
    limbs.swordHand = 'left';
    switchedHand = true;
  } else if (region === 'leftArm' && limbs.swordHand === 'left') {
    limbs.swordHand = 'right';
    switchedHand = true;
  }

  return {
    eliminated: false,
    detached: region,
    switchedHand,
    reason: switchedHand ? 'sword_arm_lost' : 'arm_lost'
  };
}

export function getMovementMultiplier(limbs) {
  if (!limbs) return 1;
  if (limbs.leftLeg && limbs.rightLeg) return 1.0;
  if (limbs.leftLeg || limbs.rightLeg) return 0.56;
  return 0;
}

export function canDamage(attacker, victim, mode, now = Date.now()) {
  if (!attacker || !victim) return false;
  if (attacker.id === victim.id) return false;
  if (!attacker.alive || !victim.alive) return false;
  if (now < (victim.spawnShieldUntil || 0)) return false;
  if (mode === MODES.TEAMS && attacker.team && victim.team && attacker.team === victim.team) {
    return false;
  }
  return true;
}

export function autoBalanceTeams(players) {
  const list = Array.isArray(players) ? players : Array.from(players.values());
  let blueCount = 0;
  let orangeCount = 0;
  const assignments = new Map();

  // Keep host-first or existing order deterministic while balancing counts
  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    const team = blueCount <= orangeCount ? TEAMS.BLUE : TEAMS.ORANGE;
    if (team === TEAMS.BLUE) blueCount++;
    else orangeCount++;
    p.team = team;
    assignments.set(p.id, team);
  }
  return assignments;
}

export function getPlayerAccentColor(player, index, mode) {
  if (mode === MODES.TEAMS) {
    return player.team === TEAMS.ORANGE ? TEAM_COLORS.orange : TEAM_COLORS.blue;
  }
  return FFA_COLORS[index % FFA_COLORS.length];
}

export class MatchState {
  constructor(opts = {}) {
    this.phase = 'lobby'; // 'lobby' | 'warmup' | 'playing' | 'ended'
    this.mode = opts.mode === MODES.TEAMS ? MODES.TEAMS : MODES.FFA;
    this.arenaId = ARENA_IDS.includes(opts.arenaId) ? opts.arenaId : 'colosseum';
    this.winScore = Number(opts.winScore) || WIN_SCORE;
    this.players = new Map();
    this.teamScores = { [TEAMS.BLUE]: 0, [TEAMS.ORANGE]: 0 };
    this.winner = null;
    this._spawnCursor = 0;
  }

  syncRoster(rosterList) {
    const incoming = new Map();
    let blueCount = 0;
    let orangeCount = 0;

    for (const r of rosterList || []) {
      if (!r || !r.id) continue;
      const prev = this.players.get(r.id);
      let team = r.team || prev?.team;
      if (team !== TEAMS.BLUE && team !== TEAMS.ORANGE) {
        team = blueCount <= orangeCount ? TEAMS.BLUE : TEAMS.ORANGE;
      }
      if (team === TEAMS.BLUE) blueCount++;
      else orangeCount++;

      const slotIndex = incoming.size;
      const entry = {
        id: r.id,
        name: String(r.name || 'Bot').slice(0, 14),
        isHost: !!r.isHost,
        team,
        slotIndex,
        color: getPlayerAccentColor({ team }, slotIndex, this.mode),
        kills: prev ? prev.kills : 0,
        deaths: prev ? prev.deaths : 0,
        alive: prev ? prev.alive : true,
        limbs: prev ? prev.limbs : createLimbState(),
        spawnShieldUntil: prev ? prev.spawnShieldUntil : 0,
        respawnAt: prev ? prev.respawnAt : 0,
        spawnIndex: prev ? prev.spawnIndex : (slotIndex % MAX_PLAYERS)
      };
      incoming.set(r.id, entry);
    }

    this.players = incoming;
    return this.players;
  }

  setConfig({ mode, arenaId } = {}) {
    if (mode === MODES.FFA || mode === MODES.TEAMS) {
      this.mode = mode;
    }
    if (ARENA_IDS.includes(arenaId)) {
      this.arenaId = arenaId;
    }
    let idx = 0;
    for (const p of this.players.values()) {
      p.slotIndex = idx;
      p.color = getPlayerAccentColor(p, idx, this.mode);
      idx++;
    }
  }

  setPlayerTeam(playerId, team) {
    const p = this.players.get(playerId);
    if (!p) return false;
    if (team !== TEAMS.BLUE && team !== TEAMS.ORANGE) return false;
    p.team = team;
    p.color = getPlayerAccentColor(p, p.slotIndex, this.mode);
    return true;
  }

  autoBalance() {
    autoBalanceTeams(this.players);
    let idx = 0;
    for (const p of this.players.values()) {
      p.color = getPlayerAccentColor(p, idx, this.mode);
      idx++;
    }
  }

  startWarmup(now = Date.now()) {
    this.phase = 'warmup';
    this.winner = null;
    this.teamScores = { [TEAMS.BLUE]: 0, [TEAMS.ORANGE]: 0 };
    let idx = 0;
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.alive = true;
      p.limbs = createLimbState();
      p.spawnShieldUntil = now + SPAWN_SHIELD_MS;
      p.respawnAt = 0;
      p.spawnIndex = idx % MAX_PLAYERS;
      p.color = getPlayerAccentColor(p, idx, this.mode);
      idx++;
    }
  }

  startMatch(now = Date.now()) {
    this.phase = 'playing';
    this.winner = null;
    this.teamScores = { [TEAMS.BLUE]: 0, [TEAMS.ORANGE]: 0 };
    this._spawnCursor = 0;
    let idx = 0;
    for (const p of this.players.values()) {
      p.kills = 0;
      p.deaths = 0;
      p.alive = true;
      p.limbs = createLimbState();
      p.spawnShieldUntil = now + SPAWN_SHIELD_MS;
      p.respawnAt = 0;
      p.spawnIndex = idx % MAX_PLAYERS;
      p.color = getPlayerAccentColor(p, idx, this.mode);
      idx++;
    }
  }

  nextSpawnIndex(player) {
    if (this.mode === MODES.TEAMS && player) {
      // Blue spawns on 0, 2, 4; Orange spawns on 1, 3, 5
      const base = player.team === TEAMS.ORANGE ? 1 : 0;
      const offset = (this._spawnCursor++ % 3) * 2;
      return (base + offset) % MAX_PLAYERS;
    }
    return this._spawnCursor++ % MAX_PLAYERS;
  }

  recordElimination(killerId, victimId, reason = 'hit', now = Date.now()) {
    const victim = this.players.get(victimId);
    if (!victim || !victim.alive) return null;

    victim.alive = false;
    victim.deaths += 1;
    victim.respawnAt = now + RESPAWN_DELAY_MS;

    const killer = killerId && killerId !== victimId ? this.players.get(killerId) : null;
    const isPlaying = this.phase === 'playing';

    if (isPlaying) {
      if (killer) {
        killer.kills += 1;
        if (this.mode === MODES.TEAMS) {
          const team = killer.team === TEAMS.ORANGE ? TEAMS.ORANGE : TEAMS.BLUE;
          this.teamScores[team] += 1;
        }
      } else if (this.mode === MODES.TEAMS) {
        // Self-ringout awards 1 point to opposing team in Team Deathmatch
        const otherTeam = victim.team === TEAMS.BLUE ? TEAMS.ORANGE : TEAMS.BLUE;
        this.teamScores[otherTeam] += 1;
      }
    }

    let matchEnded = false;
    if (isPlaying) {
      if (this.mode === MODES.TEAMS) {
        if (this.teamScores[TEAMS.BLUE] >= this.winScore) {
          this.phase = 'ended';
          this.winner = { type: 'team', team: TEAMS.BLUE, label: 'Team Blau', score: this.teamScores[TEAMS.BLUE] };
          matchEnded = true;
        } else if (this.teamScores[TEAMS.ORANGE] >= this.winScore) {
          this.phase = 'ended';
          this.winner = { type: 'team', team: TEAMS.ORANGE, label: 'Team Orange', score: this.teamScores[TEAMS.ORANGE] };
          matchEnded = true;
        }
      } else if (killer && killer.kills >= this.winScore) {
        this.phase = 'ended';
        this.winner = { type: 'player', id: killer.id, label: killer.name, score: killer.kills };
        matchEnded = true;
      }
    }

    return {
      killerId: killer ? killer.id : null,
      killerName: killer ? killer.name : null,
      victimId: victim.id,
      victimName: victim.name,
      reason,
      respawnAt: victim.respawnAt,
      matchEnded,
      winner: this.winner
    };
  }

  processRespawns(now = Date.now()) {
    if (this.phase === 'ended') return [];
    const respawned = [];
    for (const p of this.players.values()) {
      if (!p.alive && p.respawnAt > 0 && now >= p.respawnAt) {
        p.alive = true;
        p.limbs = createLimbState();
        p.respawnAt = 0;
        p.spawnShieldUntil = now + SPAWN_SHIELD_MS;
        p.spawnIndex = this.nextSpawnIndex(p);
        respawned.push({
          id: p.id,
          spawnIndex: p.spawnIndex,
          spawnShieldUntil: p.spawnShieldUntil
        });
      }
    }
    return respawned;
  }

  getScoreboard() {
    const list = Array.from(this.players.values()).map((p) => ({
      id: p.id,
      name: p.name,
      team: p.team,
      color: p.color,
      kills: p.kills,
      deaths: p.deaths,
      alive: p.alive,
      isHost: p.isHost
    }));
    list.sort((a, b) => b.kills - a.kills || a.deaths - b.deaths || a.name.localeCompare(b.name));
    return {
      phase: this.phase,
      mode: this.mode,
      arenaId: this.arenaId,
      winScore: this.winScore,
      teamScores: { ...this.teamScores },
      winner: this.winner,
      players: list
    };
  }
}
