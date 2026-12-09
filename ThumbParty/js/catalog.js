// ThumbParty – Minigame Catalog & 3-Option Sampler
// Rules enforced:
//   - Only games fitting `playerCount` (minPlayers <= playerCount <= maxPlayers) are eligible.
//   - A game can NEVER be played twice in the same tournament (`playedIds`).
//   - A game that was shown as an option earlier but NOT chosen CAN be shown again!
// Zero DOM dependencies so Node can unit-test directly.

export const MINIGAMES = [
  {
    id: 'reaction',
    title: 'Reaktions-Duell',
    icon: '⚡',
    color: '#f59e0b',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 12,
    desc: 'Warte auf GRÜN und klicke oder drücke Leertaste so schnell du kannst! Fehlstart kostet Zeit.'
  },
  {
    id: 'mash',
    title: 'Raketen-Sprint',
    icon: '🚀',
    color: '#ef4444',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 10,
    desc: 'Tippe 10 Sekunden lang so oft wie möglich auf Leertaste oder den Knopf, um am höchsten zu fliegen!'
  },
  {
    id: 'bomb_stop',
    title: 'Bomben-Stoppuhr',
    icon: '⏱️',
    color: '#8b5cf6',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 11,
    desc: 'Die Uhr verschwindet nach 3 Sekunden – stoppe sie so nah wie möglich an exakt 7,00 Sekunden!'
  },
  {
    id: 'color_rush',
    title: 'Farben-Chaos',
    icon: '🎨',
    color: '#ec4899',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 16,
    desc: 'Klicke auf die SCHRIFTFARBE – nicht das Wort! 8 schnelle Runden für maximale Punkte.'
  },
  {
    id: 'coin_rain',
    title: 'Münzen-Regen',
    icon: '🪙',
    color: '#eab308',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 18,
    desc: 'Bewege dich mit WASD/Pfeilen oder Maus, sammle Münzen (+1) & Sterne (+3) und weiche Bomben (-2) aus!'
  },
  {
    id: 'laser_dodge',
    title: 'Laser-Arena',
    icon: '🔆',
    color: '#06b6d4',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 20,
    desc: 'Weiche den rotierenden Laserstrahlen aus! Je länger du durchhältst, desto mehr Punkte.'
  },
  {
    id: 'number_hunt',
    title: 'Zahlen-Jagd',
    icon: '🔢',
    color: '#10b981',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 18,
    desc: 'Klicke die Zahlen von 1 bis 16 der Reihe nach so schnell wie möglich an!'
  },
  {
    id: 'memory_blitz',
    title: 'Turbo-Memory',
    icon: '🃏',
    color: '#3b82f6',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 20,
    desc: 'Decke in 20 Sekunden so viele passende Symbol-Paare wie möglich auf!'
  },
  {
    id: 'tile_drop',
    title: 'Fall-Plattformen',
    icon: '🧱',
    color: '#f97316',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 20,
    desc: 'Rote Felder stürzen ein! Bleibe mit WASD/Pfeilen auf sicheren Plattformen und überlebe am längsten.'
  },
  {
    id: 'target_drop',
    title: 'Punktlandung',
    icon: '🎯',
    color: '#14b8a6',
    minPlayers: 1,
    maxPlayers: 4,
    durationSec: 15,
    desc: '5 Schüsse auf die schwingende Zielscheibe – triff mit Klick/Leertaste so nah wie möglich ins Zentrum!'
  }
];

export function getMinigameById(id) {
  return MINIGAMES.find((g) => g.id === id) || null;
}

export function getEligibleMinigames(playerCount, playedIds = new Set()) {
  const played = playedIds instanceof Set ? playedIds : new Set(playedIds || []);
  return MINIGAMES.filter(
    (g) => playerCount >= g.minPlayers && playerCount <= g.maxPlayers && !played.has(g.id)
  );
}

/**
 * Picks up to `optionCount` (default 3) distinct unplayed games fitting `playerCount`.
 * Games that were previously offered as options but NOT played remain eligible!
 */
export function pickVoteOptions(playerCount, playedIds = new Set(), optionCount = 3, rng = Math.random) {
  const eligible = getEligibleMinigames(playerCount, playedIds).slice();
  for (let i = eligible.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [eligible[i], eligible[j]] = [eligible[j], eligible[i]];
  }
  return eligible.slice(0, Math.min(optionCount, eligible.length));
}
