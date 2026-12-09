// ThumbParty – Pure Tournament State, 3-Game Voting, Roulette Tie-Break & Placement Points
// Zero DOM dependencies so Node can unit-test directly.

import { getEligibleMinigames, pickVoteOptions } from './catalog.js';

export const MAX_PLAYERS = 4;

export const PLAYER_PALETTES = [
  { name: 'Blau',    color: '#0ea5e9', light: '#e0f2fe' },
  { name: 'Rot',     color: '#f43f5e', light: '#ffe4e6' },
  { name: 'Grün',    color: '#10b981', light: '#d1fae5' },
  { name: 'Gelb',    color: '#f59e0b', light: '#fef3c7' }
];

// Placement points by rank (0-indexed: 1st, 2nd, 3rd, 4th)
export const PLACEMENT_POINTS = [10, 6, 3, 1];

/**
 * Tallies votes for the 3 candidate game IDs (`options`: string[]).
 * `votes`: { [playerId]: gameId }
 * Returns:
 *   { chosenId, wasTie, tiedIds, counts }
 * If clear winner -> wasTie = false, chosenId = winner.
 * If tie (or 0 votes) -> wasTie = true, tiedIds = top tied game IDs, chosenId = randomly picked from tiedIds.
 */
export function resolveGameVote(options, votes, rng = Math.random) {
  const counts = {};
  for (const id of options) counts[id] = 0;

  for (const targetId of Object.values(votes || {})) {
    if (counts[targetId] !== undefined) {
      counts[targetId] += 1;
    }
  }

  let maxVotes = -1;
  for (const id of options) {
    if (counts[id] > maxVotes) maxVotes = counts[id];
  }

  const tiedIds = options.filter((id) => counts[id] === maxVotes);
  if (tiedIds.length === 1 && maxVotes > 0) {
    return {
      chosenId: tiedIds[0],
      wasTie: false,
      tiedIds,
      counts
    };
  }

  // Tie (or nobody voted) -> random pick among tied candidates!
  const pool = tiedIds.length > 0 ? tiedIds : options;
  const pickIdx = Math.floor(rng() * pool.length);
  return {
    chosenId: pool[pickIdx],
    wasTie: true,
    tiedIds: pool,
    counts
  };
}

/**
 * Ranks players by raw minigame score (higher is better) and awards placement points (1st=10, 2nd=6, 3rd=3, 4th=1).
 * Tied scores share the same placement rank and points!
 */
export function scoreMinigameResults(rawScoresById) {
  const entries = Object.entries(rawScoresById || {}).map(([id, rawScore]) => ({
    id,
    rawScore: Number(rawScore) || 0
  }));

  entries.sort((a, b) => b.rawScore - a.rawScore);

  const ranked = [];
  for (let i = 0; i < entries.length; i++) {
    const rank = (i > 0 && entries[i].rawScore === entries[i - 1].rawScore)
      ? ranked[i - 1].rank
      : (i + 1);
    const points = PLACEMENT_POINTS[Math.min(PLACEMENT_POINTS.length - 1, rank - 1)];
    ranked.push({
      id: entries[i].id,
      rawScore: entries[i].rawScore,
      rank,
      points
    });
  }
  return ranked;
}

export class PartyTournament {
  constructor(opts = {}) {
    this.phase = 'lobby'; // 'lobby' | 'voting' | 'roulette' | 'playing' | 'round_results' | 'podium'
    this.totalRounds = Math.max(1, Number(opts.totalRounds) || 5);
    this.currentRound = 0;
    this.players = new Map(); // id -> { id, name, slot, isHost, isBot, totalPoints, wins }
    this.playedGameIds = new Set();
    this.disabledGameIds = new Set(opts.disabledGameIds || []);
    this.voteOptions = [];    // array of game IDs (up to 3)
    this.votes = {};          // playerId -> gameId
    this.activeGameId = null;
    this.roundGameCode = '';  // Room code of the currently embedded repo game
    this.lastVoteResult = null;
    this.roundRawScores = {}; // playerId -> rawScore
    this.lastRoundRanking = [];
  }

  syncPlayers(list) {
    const next = new Map();
    (list || []).forEach((p, idx) => {
      const prev = this.players.get(p.id);
      next.set(p.id, {
        id: p.id,
        name: String(p.name || `Spieler ${idx + 1}`).slice(0, 14),
        slot: p.slot ?? idx,
        isHost: !!p.isHost,
        isBot: !!p.isBot,
        totalPoints: prev ? prev.totalPoints : 0,
        wins: prev ? prev.wins : 0
      });
    });
    this.players = next;
  }

  setDisabledGames(ids) {
    this.disabledGameIds = new Set(ids || []);
  }

  toggleGameDisabled(gameId) {
    if (this.disabledGameIds.has(gameId)) this.disabledGameIds.delete(gameId);
    else this.disabledGameIds.add(gameId);
  }

  startTournament(requestedRounds, rng = Math.random) {
    const playerCount = Math.max(1, this.players.size);
    const maxEligible = getEligibleMinigames(playerCount, new Set(), this.disabledGameIds).length;
    if (maxEligible === 0) return { finished: true, error: 'Keine passenden aktivierten Spiele für diese Spieleranzahl.' };
    this.totalRounds = Math.max(1, Math.min(maxEligible, Number(requestedRounds) || 5));
    this.currentRound = 0;
    this.playedGameIds = new Set();
    this.activeGameId = null;
    this.roundGameCode = '';
    this.lastRoundRanking = [];
    for (const p of this.players.values()) {
      p.totalPoints = 0;
      p.wins = 0;
    }
    return this.beginNextVote(rng);
  }

  beginNextVote(rng = Math.random) {
    if (this.currentRound >= this.totalRounds) {
      this.phase = 'podium';
      return { finished: true };
    }
    this.currentRound += 1;
    const opts = pickVoteOptions(Math.max(1, this.players.size), this.playedGameIds, 3, rng, this.disabledGameIds);
    if (opts.length === 0) {
      this.phase = 'podium';
      return { finished: true };
    }
    this.voteOptions = opts.map((g) => g.id);
    this.votes = {};
    this.activeGameId = null;
    this.roundGameCode = '';
    this.lastVoteResult = null;
    this.phase = 'voting';
    return { finished: false, options: this.voteOptions };
  }

  castVote(playerId, gameId) {
    if (this.phase !== 'voting') return false;
    if (!this.players.has(playerId)) return false;
    if (!this.voteOptions.includes(gameId)) return false;
    this.votes[playerId] = gameId;
    return true;
  }

  allHumansVoted() {
    for (const p of this.players.values()) {
      if (!p.isBot && !this.votes[p.id]) return false;
    }
    return true;
  }

  finalizeVote(rng = Math.random) {
    if (this.phase !== 'voting') return null;
    const res = resolveGameVote(this.voteOptions, this.votes, rng);
    this.lastVoteResult = res;
    this.activeGameId = res.chosenId;
    this.playedGameIds.add(res.chosenId); // NEVER played twice!
    this.roundRawScores = {};
    this.phase = res.wasTie ? 'roulette' : 'playing';
    return res;
  }

  startActiveMinigame() {
    this.phase = 'playing';
    this.roundRawScores = {};
  }

  submitMinigameScore(playerId, rawScore) {
    if (this.phase !== 'playing') return false;
    if (!this.players.has(playerId)) return false;
    this.roundRawScores[playerId] = Number(rawScore) || 0;
    return true;
  }

  allSubmittedScores() {
    for (const p of this.players.values()) {
      if (this.roundRawScores[p.id] === undefined) return false;
    }
    return true;
  }

  finalizeRound() {
    for (const p of this.players.values()) {
      if (this.roundRawScores[p.id] === undefined) this.roundRawScores[p.id] = 0;
    }
    const ranking = scoreMinigameResults(this.roundRawScores);
    for (const entry of ranking) {
      const p = this.players.get(entry.id);
      if (p) {
        p.totalPoints += entry.points;
        if (entry.rank === 1) p.wins += 1;
      }
    }
    this.lastRoundRanking = ranking;
    this.phase = 'round_results';
    return ranking;
  }

  getStandings() {
    const list = Array.from(this.players.values()).map((p) => ({ ...p }));
    list.sort((a, b) => b.totalPoints - a.totalPoints || b.wins - a.wins || a.slot - b.slot);
    return list;
  }
}
