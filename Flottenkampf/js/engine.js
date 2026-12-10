// Flottenkampf – Pure 2–4 Player Battleship Engine
// - FFA (2–4 players): 1 shared 16x16 fog-of-war ocean.
// - 2v2 Teams (4 players): 2 separate 12x12 team oceans (Team Blau vs. Team Orange, 1v1-style!).
// - Touching ships allowed (zero overlap only).
// - 6 customizable tactical abilities per round + 30s turn timeout auto-shot.
// Zero DOM dependencies so Node can unit-test directly (`node Flottenkampf/tests/unit.test.mjs`).

export const FFA_BOARD_SIZE = 16;
export const TEAM_BOARD_SIZE = 12;
export const BOARD_SIZE = FFA_BOARD_SIZE; // Backwards-compatible default
export const CELL_COUNT = FFA_BOARD_SIZE * FFA_BOARD_SIZE;
export const MAX_PLAYERS = 4;
export const TURN_TIMEOUT_SEC = 30;

export const MODES = {
  FFA: 'ffa',
  TEAMS: 'teams' // 2v2: Team 0 (Seats 0 & 2 = Blau) vs Team 1 (Seats 1 & 3 = Orange)
};

export const SHIPS = [
  { id: 0, name: 'Flugzeugträger', len: 5 },
  { id: 1, name: 'Schlachtschiff', len: 4 },
  { id: 2, name: 'Kreuzer', len: 3 },
  { id: 3, name: 'U-Boot', len: 3 },
  { id: 4, name: 'Zerstörer', len: 2 }
];

export const ABILITY_DEFS = [
  {
    id: 'sonar',
    name: 'Sonar',
    icon: '📡',
    desc: 'Scannt 3×3 Felder nach Gegner-Segmenten',
    rotatable: false,
    needsCell: true,
    defaultCount: 1,
    maxCount: 5
  },
  {
    id: 'torpedo',
    name: 'Torpedo',
    icon: '🚀',
    desc: 'Feuert auf 3 Felder in einer Linie (drehbar)',
    rotatable: true,
    needsCell: true,
    defaultCount: 1,
    maxCount: 5
  },
  {
    id: 'cluster',
    name: 'Streubombe',
    icon: '💣',
    desc: 'Explodiert im Plus-Kreuz (+) über 5 Felder',
    rotatable: false,
    needsCell: true,
    defaultCount: 1,
    maxCount: 5
  },
  {
    id: 'airstrike',
    name: 'Luftschlag',
    icon: '✈️',
    desc: 'Bombardiert 5 Felder in einer Linie (drehbar)',
    rotatable: true,
    needsCell: true,
    defaultCount: 1,
    maxCount: 5
  },
  {
    id: 'radar',
    name: 'Satellit',
    icon: '🛰️',
    desc: 'Deckt 1 zufälliges ungetroffenes Gegner-Schiffsfeld auf',
    rotatable: false,
    needsCell: false,
    defaultCount: 1,
    maxCount: 5
  },
  {
    id: 'repair',
    name: 'Reparatur',
    icon: '🔧',
    desc: 'Repariert 1 beschädigtes (nicht versenktes) eigenes Feld',
    rotatable: false,
    needsCell: false,
    defaultCount: 1,
    maxCount: 5
  }
];

export const DEFAULT_ABILITY_CONFIG = Object.freeze(
  Object.fromEntries(ABILITY_DEFS.map((a) => [a.id, a.defaultCount]))
);

export function normalizeAbilityConfig(input, tacticalFallback = true) {
  const out = {};
  const hasExplicit = input && typeof input === 'object';
  for (const def of ABILITY_DEFS) {
    if (hasExplicit && Object.prototype.hasOwnProperty.call(input, def.id)) {
      const n = Number(input[def.id]);
      out[def.id] = Number.isFinite(n) ? Math.max(0, Math.min(def.maxCount, Math.round(n))) : 0;
    } else {
      out[def.id] = tacticalFallback ? def.defaultCount : 0;
    }
  }
  return out;
}

export const SEAT_THEMES = [
  { name: 'Blau', color: '#38bdf8', dark: '#0c4a6e' },
  { name: 'Koralle', color: '#fb7185', dark: '#881337' },
  { name: 'Smaragd', color: '#34d399', dark: '#064e3b' },
  { name: 'Gold', color: '#fbbf24', dark: '#78350f' }
];

export const TEAM_THEMES = [
  { name: 'Team Blau', color: '#38bdf8', dark: '#0c4a6e' },
  { name: 'Team Orange', color: '#fb923c', dark: '#7c2d12' }
];

export function getTeamForSeat(seat, mode, playersOrState = null) {
  if (mode !== MODES.TEAMS) return seat;
  const list = Array.isArray(playersOrState)
    ? playersOrState
    : (playersOrState && Array.isArray(playersOrState.players) ? playersOrState.players : null);
  if (list) {
    const rec = list[seat]?.seat === seat ? list[seat] : list.find((p) => p && p.seat === seat);
    if (rec && (rec.team === 0 || rec.team === 1)) return rec.team;
  }
  return seat % 2; // Fallback: 0 & 2 -> Team 0 (Blau), 1 & 3 -> Team 1 (Orange)
}

export function areTeamsBalanced(players) {
  if (!Array.isArray(players) || players.length !== 4) return false;
  let t0 = 0;
  let t1 = 0;
  for (let i = 0; i < players.length; i++) {
    const t = (players[i]?.team === 0 || players[i]?.team === 1) ? players[i].team : (i % 2);
    if (t === 0) t0++;
    else t1++;
  }
  return t0 === 2 && t1 === 2;
}

export function getDisplayTheme(seat, mode, playersOrState = null) {
  if (mode === MODES.TEAMS) {
    return TEAM_THEMES[getTeamForSeat(seat, mode, playersOrState) % 2];
  }
  return SEAT_THEMES[seat % SEAT_THEMES.length];
}

export function areAllies(seatA, seatB, mode, playersOrState = null) {
  if (seatA === seatB) return true;
  if (mode === MODES.TEAMS) {
    return getTeamForSeat(seatA, mode, playersOrState) === getTeamForSeat(seatB, mode, playersOrState);
  }
  return false;
}

export function idxToRC(idx, size = FFA_BOARD_SIZE) {
  return { r: Math.floor(idx / size), c: idx % size };
}

export function rcToIdx(r, c, size = FFA_BOARD_SIZE) {
  if (r < 0 || r >= size || c < 0 || c >= size) return -1;
  return r * size + c;
}

export function coordLabel(idx, size = FFA_BOARD_SIZE) {
  const { r, c } = idxToRC(idx, size);
  return String.fromCharCode(65 + c) + (r + 1);
}

function shipCells(r, c, len, vertical, size) {
  if (r < 0 || c < 0) return null;
  if (vertical ? r + len > size : c + len > size) return null;
  const cells = [];
  for (let k = 0; k < len; k++) {
    cells.push((r + (vertical ? k : 0)) * size + (c + (vertical ? 0 : k)));
  }
  return cells;
}

/**
 * Ships are allowed to touch directly (side-by-side or diagonally).
 * Only direct cell overlap is forbidden.
 */
export function canPlaceShip(occupied, cells) {
  if (!Array.isArray(cells) || cells.length === 0) return false;
  for (const idx of cells) {
    if (occupied.has(idx)) return false;
  }
  return true;
}

/**
 * Places `seatIds`' fleets onto a single `size x size` board with zero overlap.
 * Ships may directly touch each other.
 */
export function generateBoardFleets(seatIds, size, rng = Math.random) {
  const occupied = new Set();
  const ships = [];
  let shipKey = 0;

  for (const owner of seatIds) {
    for (const def of SHIPS) {
      let placed = null;
      for (let attempt = 0; attempt < 500; attempt++) {
        const vertical = rng() < 0.5;
        const r = Math.floor(rng() * size);
        const c = Math.floor(rng() * size);
        const cells = shipCells(r, c, def.len, vertical, size);
        if (!cells) continue;
        if (canPlaceShip(occupied, cells)) {
          placed = cells;
          break;
        }
      }
      if (!placed) {
        throw new Error('Konnte Flotten nicht überschneidungsfrei platzieren.');
      }
      for (const idx of placed) occupied.add(idx);
      ships.push({
        shipKey: shipKey++,
        id: def.id,
        owner,
        name: def.name,
        len: def.len,
        cells: placed,
        hits: [],
        sunk: false
      });
    }
  }

  return ships;
}

// Backwards-compatible helper for FFA 16x16 placement
export function generateSharedFleets(playerCount, rng = Math.random) {
  const seatIds = Array.from({ length: playerCount }, (_, i) => i);
  const allShips = generateBoardFleets(seatIds, FFA_BOARD_SIZE, rng);
  const grouped = Array.from({ length: playerCount }, () => []);
  for (const s of allShips) grouped[s.owner].push(s);
  return grouped;
}

export function getLineCells(centerIdx, vertical, radius, size = FFA_BOARD_SIZE) {
  const { r, c } = idxToRC(centerIdx, size);
  const cells = [];
  for (let d = -radius; d <= radius; d++) {
    const idx = vertical ? rcToIdx(r + d, c, size) : rcToIdx(r, c + d, size);
    if (idx !== -1) cells.push(idx);
  }
  return cells;
}

export function getTorpedoCells(centerIdx, vertical, size = FFA_BOARD_SIZE) {
  return getLineCells(centerIdx, vertical, 1, size); // 3 cells
}

export function getAirstrikeCells(centerIdx, vertical, size = FFA_BOARD_SIZE) {
  return getLineCells(centerIdx, vertical, 2, size); // 5 cells
}

export function getClusterCells(centerIdx, size = FFA_BOARD_SIZE) {
  const { r, c } = idxToRC(centerIdx, size);
  const offsets = [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
  const cells = [];
  for (const [dr, dc] of offsets) {
    const idx = rcToIdx(r + dr, c + dc, size);
    if (idx !== -1) cells.push(idx);
  }
  return cells;
}

export function getSonarCells(centerIdx, size = FFA_BOARD_SIZE) {
  const { r, c } = idxToRC(centerIdx, size);
  const cells = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const idx = rcToIdx(r + dr, c + dc, size);
      if (idx !== -1) cells.push(idx);
    }
  }
  return cells;
}

function createBoardObj(size, ships) {
  const cellCount = size * size;
  const cellOwner = new Array(cellCount).fill(null);
  for (const ship of ships) {
    for (const idx of ship.cells) {
      cellOwner[idx] = { owner: ship.owner, shipKey: ship.shipKey };
    }
  }
  return {
    size,
    ships,
    cellOwner,
    shots: new Array(cellCount).fill(null),
    sonarPings: [],
    radarReveals: [] // [{ cell, by, turnSeq }]
  };
}

export function getTargetBoardIndex(state, shooterSeat) {
  if (state.mode === MODES.TEAMS) {
    // Team 0 (Blau) shoots at Board 1 (Orange); Team 1 (Orange) shoots at Board 0 (Blau)
    return 1 - getTeamForSeat(shooterSeat, MODES.TEAMS, state);
  }
  return 0;
}

export function getOwnBoardIndex(state, seat) {
  if (state.mode === MODES.TEAMS) {
    return getTeamForSeat(seat, MODES.TEAMS, state);
  }
  return 0;
}

export function createMatch({
  players, // [{ name, seat, team? }]
  mode = MODES.FFA,
  tactical = true,
  abilities = null,
  rng = Math.random
}) {
  const count = Math.max(2, Math.min(MAX_PLAYERS, players.length));
  const actualMode = (mode === MODES.TEAMS && count === 4) ? MODES.TEAMS : MODES.FFA;
  const boardSize = actualMode === MODES.TEAMS ? TEAM_BOARD_SIZE : FFA_BOARD_SIZE;
  const abilitiesConfig = normalizeAbilityConfig(abilities, !!tactical);
  const anyAbilityEnabled = Object.values(abilitiesConfig).some((n) => n > 0);

  // Determine per-seat team assignments (supports custom 2v2 teams when balanced 2 vs 2)
  let seatTeams = Array.from({ length: count }, (_, seat) => seat);
  if (actualMode === MODES.TEAMS) {
    const requested = Array.from({ length: count }, (_, seat) => {
      const t = players[seat]?.team;
      return (t === 0 || t === 1) ? t : (seat % 2);
    });
    const t0Count = requested.filter((t) => t === 0).length;
    seatTeams = t0Count === 2 ? requested : [0, 1, 0, 1];
  }

  const boards = [];
  if (actualMode === MODES.TEAMS) {
    const team0Seats = [];
    const team1Seats = [];
    for (let seat = 0; seat < count; seat++) {
      if (seatTeams[seat] === 0) team0Seats.push(seat);
      else team1Seats.push(seat);
    }
    boards.push(createBoardObj(boardSize, generateBoardFleets(team0Seats, boardSize, rng)));
    boards.push(createBoardObj(boardSize, generateBoardFleets(team1Seats, boardSize, rng)));
  } else {
    const seats = Array.from({ length: count }, (_, i) => i);
    boards.push(createBoardObj(boardSize, generateBoardFleets(seats, boardSize, rng)));
  }

  const playerRecords = [];
  for (let seat = 0; seat < count; seat++) {
    playerRecords.push({
      seat,
      name: String(players[seat]?.name || `Kapitän ${seat + 1}`).slice(0, 14),
      team: seatTeams[seat],
      alive: true,
      sunkShips: 0,
      hitsScored: 0,
      abilities: { ...abilitiesConfig },
      // Backwards-compatible aliases kept in sync
      sonarLeft: abilitiesConfig.sonar,
      torpedoLeft: abilitiesConfig.torpedo
    });
  }

  return {
    phase: 'play', // 'play' | 'over'
    mode: actualMode,
    tactical: anyAbilityEnabled,
    abilitiesConfig,
    boardSize,
    playerCount: count,
    players: playerRecords,
    boards,
    turn: Math.floor(rng() * count),
    streak: 0,
    turnSeq: 1,
    lastSunk: null, // { id, boardIdx, cells, shipName, owner, by }
    lastHit: null,  // { id, boardIdx, cell, shipName, owner, by, type: 'hit'|'sunk', autoFired }
    log: [],
    winner: null
  };
}

function syncAbilityAliases(player) {
  player.sonarLeft = player.abilities.sonar || 0;
  player.torpedoLeft = player.abilities.torpedo || 0;
}

function advanceTurn(state) {
  state.streak = 0;
  for (let step = 1; step <= state.playerCount; step++) {
    const next = (state.turn + step) % state.playerCount;
    if (state.players[next].alive) {
      state.turn = next;
      state.turnSeq += 1;
      return;
    }
  }
}

function checkWinner(state) {
  if (state.mode === MODES.TEAMS) {
    const team0Left = state.boards[0].ships.some((s) => !s.sunk);
    const team1Left = state.boards[1].ships.some((s) => !s.sunk);
    if (!team0Left || !team1Left) {
      const winTeam = team0Left ? 0 : 1;
      state.phase = 'over';
      state.winner = {
        type: 'team',
        team: winTeam,
        label: winTeam === 0 ? 'Team Blau' : 'Team Orange'
      };
      return true;
    }
    return false;
  }

  const alivePlayers = state.players.filter((p) => p.alive);
  if (alivePlayers.length <= 1) {
    const w = alivePlayers[0] || state.players[state.turn];
    state.phase = 'over';
    state.winner = {
      type: 'player',
      seat: w.seat,
      label: w.name
    };
    return true;
  }
  return false;
}

function resolveSingleCellShot(state, boardIdx, shooterSeat, cellIdx, autoFired = false) {
  const board = state.boards[boardIdx];
  const cellCount = board.size * board.size;
  if (cellIdx < 0 || cellIdx >= cellCount) return null;
  if (board.shots[cellIdx] !== null) return null;

  const occ = board.cellOwner[cellIdx];
  if (occ && areAllies(shooterSeat, occ.owner, state.mode, state)) {
    return null;
  }

  // Clear radar reveal on that cell once shot
  if (board.radarReveals.length > 0) {
    board.radarReveals = board.radarReveals.filter((r) => r.cell !== cellIdx);
  }

  if (!occ) {
    board.shots[cellIdx] = { type: 'miss', by: shooterSeat };
    return { cell: cellIdx, boardIdx, type: 'miss' };
  }

  const ship = board.ships[occ.shipKey];
  if (!ship.hits.includes(cellIdx)) ship.hits.push(cellIdx);
  const justSunk = !ship.sunk && ship.hits.length >= ship.len;

  if (justSunk) {
    ship.sunk = true;
    state.players[occ.owner].sunkShips += 1;
    for (const c of ship.cells) {
      const prev = board.shots[c];
      board.shots[c] = {
        type: 'hit',
        by: prev ? prev.by : shooterSeat,
        owner: occ.owner,
        shipKey: occ.shipKey,
        sunk: true
      };
    }

    let eliminatedOwner = false;
    if (state.mode === MODES.FFA && state.players[occ.owner].sunkShips >= SHIPS.length) {
      state.players[occ.owner].alive = false;
      eliminatedOwner = true;
    }

    state.lastSunk = {
      id: `${state.turnSeq}_${boardIdx}_${ship.shipKey}`,
      boardIdx,
      cells: ship.cells.slice(),
      shipName: ship.name,
      owner: occ.owner,
      by: shooterSeat
    };

    state.lastHit = {
      id: `sunk_${state.turnSeq}_${boardIdx}_${cellIdx}`,
      boardIdx,
      cell: cellIdx,
      shipName: ship.name,
      owner: occ.owner,
      by: shooterSeat,
      type: 'sunk',
      autoFired
    };

    state.players[shooterSeat].hitsScored += 1;
    return {
      cell: cellIdx,
      boardIdx,
      type: 'sunk',
      owner: occ.owner,
      shipName: ship.name,
      cells: ship.cells.slice(),
      eliminatedOwner
    };
  }

  board.shots[cellIdx] = {
    type: 'hit',
    by: shooterSeat,
    owner: occ.owner,
    shipKey: occ.shipKey,
    sunk: false
  };
  state.lastHit = {
    id: `hit_${state.turnSeq}_${boardIdx}_${cellIdx}`,
    boardIdx,
    cell: cellIdx,
    shipName: ship.name,
    owner: occ.owner,
    by: shooterSeat,
    type: 'hit',
    autoFired
  };
  state.players[shooterSeat].hitsScored += 1;
  return {
    cell: cellIdx,
    boardIdx,
    type: 'hit',
    owner: occ.owner,
    shipName: ship.name,
    eliminatedOwner: false
  };
}

function pushLog(state, text, tone = 'info') {
  state.log.unshift({ id: `${state.turnSeq}_${state.log.length}`, text, tone });
  if (state.log.length > 26) state.log.pop();
}

function resolveMultiCellAttack(state, boardIdx, seat, abilityId, rawCells, labelPrefix) {
  const actor = state.players[seat];
  const board = state.boards[boardIdx];
  if ((actor.abilities[abilityId] || 0) <= 0) {
    return { ok: false, error: 'Fähigkeit nicht mehr verfügbar.' };
  }
  const validTargets = rawCells.filter((idx) => {
    if (board.shots[idx] !== null) return false;
    const occ = board.cellOwner[idx];
    return !(occ && areAllies(seat, occ.owner, state.mode, state));
  });
  if (validTargets.length === 0) {
    return { ok: false, error: 'Keine gültigen Zielfelder für diese Fähigkeit.' };
  }

  actor.abilities[abilityId] -= 1;
  syncAbilityAliases(actor);

  const events = [];
  let hits = 0;
  let sunkAny = false;
  for (const idx of validTargets) {
    const r = resolveSingleCellShot(state, boardIdx, seat, idx, false);
    if (r) {
      events.push(r);
      if (r.type === 'hit' || r.type === 'sunk') hits++;
      if (r.type === 'sunk') sunkAny = true;
      if (r.eliminatedOwner) {
        pushLog(state, `☠️ ${state.players[r.owner].name}s Flotte wurde komplett versenkt!`, 'elim');
      }
    }
  }

  pushLog(
    state,
    `${labelPrefix} (${validTargets.length} Felder, ${hits} Treffer)!`,
    sunkAny ? 'sunk' : (hits > 0 ? 'hit' : 'miss')
  );

  if (!checkWinner(state)) {
    if (hits > 0) {
      state.streak += 1;
      state.turnSeq += 1;
    } else {
      advanceTurn(state);
    }
  }
  return { ok: true, events };
}

/**
 * Picks a random valid unshot enemy/water tile for `seat`.
 */
export function pickRandomValidTarget(state, seat, rng = Math.random) {
  const boardIdx = getTargetBoardIndex(state, seat);
  const board = state.boards[boardIdx];
  const cellCount = board.size * board.size;
  const candidates = [];
  for (let i = 0; i < cellCount; i++) {
    if (board.shots[i] !== null) continue;
    const occ = board.cellOwner[i];
    if (occ && areAllies(seat, occ.owner, state.mode, state)) continue;
    candidates.push(i);
  }
  if (candidates.length === 0) return -1;
  return candidates[Math.floor(rng() * candidates.length)];
}

/**
 * Called when the 30s turn timer expires: automatically fires at a random unshot tile!
 */
export function applyAutoTurnShot(state, rng = Math.random) {
  if (!state || state.phase !== 'play') return { ok: false, error: 'Spiel läuft nicht.' };
  const cell = pickRandomValidTarget(state, state.turn, rng);
  if (cell === -1) return { ok: false, error: 'Kein gültiges Zufallsfeld übrig.' };
  return applyAction(state, state.turn, { type: 'fire', cell, auto: true }, rng);
}

/**
 * Applies an action from `seat`:
 * - { type: 'fire', cell, auto? }
 * - { type: 'sonar', cell }
 * - { type: 'torpedo', cell, vertical }
 * - { type: 'cluster', cell }
 * - { type: 'airstrike', cell, vertical }
 * - { type: 'radar' }
 * - { type: 'repair' }
 * Returns `{ ok, error?, events? }`.
 */
export function applyAction(state, seat, action, rng = Math.random) {
  if (!state || state.phase !== 'play') return { ok: false, error: 'Spiel läuft nicht.' };
  if (seat !== state.turn) return { ok: false, error: 'Nicht am Zug.' };
  const actor = state.players[seat];
  if (!actor || !actor.alive) return { ok: false, error: 'Spieler ausgeschieden.' };

  const boardIdx = getTargetBoardIndex(state, seat);
  const board = state.boards[boardIdx];
  const cellCount = board.size * board.size;

  if (action.type === 'fire') {
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    if (board.shots[cell] !== null) {
      return { ok: false, error: 'Feld wurde bereits beschossen.' };
    }
    const occ = board.cellOwner[cell];
    if (occ && areAllies(seat, occ.owner, state.mode, state)) {
      return { ok: false, error: 'Du kannst nicht auf eigene oder verbündete Schiffe feuern.' };
    }

    const autoTag = action.auto ? '⏱️ Auto-Schuss! ' : '';
    const res = resolveSingleCellShot(state, boardIdx, seat, cell, !!action.auto);
    const coord = coordLabel(cell, board.size);
    if (res.type === 'miss') {
      pushLog(state, `${autoTag}${actor.name} feuert auf ${coord}: Wasser.`, 'miss');
      advanceTurn(state);
    } else if (res.type === 'hit') {
      const targetLabel = state.mode === MODES.TEAMS
        ? TEAM_THEMES[getTeamForSeat(res.owner, MODES.TEAMS, state)].name
        : state.players[res.owner].name;
      pushLog(state, `${autoTag}${actor.name} trifft ${targetLabel} auf ${coord}!`, 'hit');
      state.streak += 1;
      state.turnSeq += 1;
    } else if (res.type === 'sunk') {
      const targetLabel = state.mode === MODES.TEAMS
        ? TEAM_THEMES[getTeamForSeat(res.owner, MODES.TEAMS, state)].name
        : state.players[res.owner].name;
      pushLog(state, `💥 ${autoTag}${actor.name} versenkt ${targetLabel}s ${res.shipName} auf ${coord}!`, 'sunk');
      if (res.eliminatedOwner) {
        pushLog(state, `☠️ ${state.players[res.owner].name}s Flotte wurde komplett versenkt!`, 'elim');
      }
      if (!checkWinner(state)) {
        state.streak += 1;
        state.turnSeq += 1;
      }
    }
    return { ok: true, events: [res] };
  }

  if (action.type === 'sonar') {
    if ((actor.abilities.sonar || 0) <= 0) {
      return { ok: false, error: 'Kein Sonar-Scan mehr verfügbar.' };
    }
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    actor.abilities.sonar -= 1;
    syncAbilityAliases(actor);

    const area = getSonarCells(cell, board.size);
    let enemySegments = 0;
    for (const idx of area) {
      const occ = board.cellOwner[idx];
      if (occ && !areAllies(seat, occ.owner, state.mode, state) && board.shots[idx] === null) {
        enemySegments++;
      }
    }
    const ping = { by: seat, boardIdx, center: cell, count: enemySegments, turnSeq: state.turnSeq };
    board.sonarPings.push(ping);
    pushLog(state, `📡 ${actor.name} scannt 3×3 um ${coordLabel(cell, board.size)}: ${enemySegments} unentdeckte Gegner-Felder!`, 'sonar');
    advanceTurn(state);
    return { ok: true, events: [{ type: 'sonar', ...ping }] };
  }

  if (action.type === 'torpedo') {
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    const cells = getTorpedoCells(cell, !!action.vertical, board.size);
    return resolveMultiCellAttack(
      state, boardIdx, seat, 'torpedo', cells,
      `🚀 ${actor.name} feuert Torpedo bei ${coordLabel(cell, board.size)}`
    );
  }

  if (action.type === 'cluster') {
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    const cells = getClusterCells(cell, board.size);
    return resolveMultiCellAttack(
      state, boardIdx, seat, 'cluster', cells,
      `💣 ${actor.name} wirft Streubombe bei ${coordLabel(cell, board.size)}`
    );
  }

  if (action.type === 'airstrike') {
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    const cells = getAirstrikeCells(cell, !!action.vertical, board.size);
    return resolveMultiCellAttack(
      state, boardIdx, seat, 'airstrike', cells,
      `✈️ ${actor.name} ruft Luftschlag bei ${coordLabel(cell, board.size)}`
    );
  }

  if (action.type === 'radar') {
    if ((actor.abilities.radar || 0) <= 0) {
      return { ok: false, error: 'Kein Satellit mehr verfügbar.' };
    }
    const alreadyRevealed = new Set(board.radarReveals.map((r) => r.cell));
    const enemyCells = [];
    for (let i = 0; i < cellCount; i++) {
      if (board.shots[i] !== null || alreadyRevealed.has(i)) continue;
      const occ = board.cellOwner[i];
      if (occ && !areAllies(seat, occ.owner, state.mode, state)) {
        enemyCells.push(i);
      }
    }
    if (enemyCells.length === 0) {
      return { ok: false, error: 'Keine verborgenen Gegner-Schiffsfelder übrig.' };
    }
    actor.abilities.radar -= 1;
    syncAbilityAliases(actor);

    const pick = enemyCells[Math.floor(rng() * enemyCells.length)];
    const reveal = { cell: pick, by: seat, boardIdx, turnSeq: state.turnSeq };
    board.radarReveals.push(reveal);
    pushLog(state, `🛰️ ${actor.name}s Satellit ortet ein feindliches Schiff auf ${coordLabel(pick, board.size)}!`, 'sonar');
    advanceTurn(state);
    return { ok: true, events: [{ type: 'sonar', ...reveal }] };
  }

  if (action.type === 'repair') {
    if ((actor.abilities.repair || 0) <= 0) {
      return { ok: false, error: 'Keine Reparatur mehr verfügbar.' };
    }
    const ownBoardIdx = getOwnBoardIndex(state, seat);
    const ownBoard = state.boards[ownBoardIdx];
    const damagedCandidates = [];
    for (const ship of ownBoard.ships) {
      if (ship.sunk) continue;
      if (!areAllies(seat, ship.owner, state.mode, state)) continue;
      for (const hitCell of ship.hits) {
        damagedCandidates.push({ ship, cell: hitCell });
      }
    }
    if (damagedCandidates.length === 0) {
      return { ok: false, error: 'Kein beschädigtes (noch schwimmendes) Schiff zum Reparieren.' };
    }

    actor.abilities.repair -= 1;
    syncAbilityAliases(actor);

    const chosen = damagedCandidates[Math.floor(rng() * damagedCandidates.length)];
    chosen.ship.hits = chosen.ship.hits.filter((c) => c !== chosen.cell);
    ownBoard.shots[chosen.cell] = null;
    pushLog(
      state,
      `🔧 ${actor.name} repariert ein Feld auf ${chosen.ship.name} (${coordLabel(chosen.cell, ownBoard.size)})!`,
      'sonar'
    );
    advanceTurn(state);
    return { ok: true, events: [{ type: 'sonar', repairedCell: chosen.cell, boardIdx: ownBoardIdx }] };
  }

  return { ok: false, error: 'Unbekannte Aktion.' };
}

/**
 * Produces a privacy-safe view for `viewerSeat`.
 */
export function toPublicView(state, viewerSeat) {
  const viewerTeam = getTeamForSeat(viewerSeat, state.mode, state);

  const boards = state.boards.map((board, bIdx) => {
    const isOwnTeamBoard = state.mode === MODES.TEAMS && bIdx === viewerTeam;
    const visibleShips = board.ships.map((ship) => {
      const canSee =
        state.phase === 'over' ||
        ship.sunk ||
        isOwnTeamBoard ||
        (state.mode === MODES.FFA && ship.owner === viewerSeat);
      return {
        shipKey: ship.shipKey,
        id: ship.id,
        owner: ship.owner,
        name: ship.name,
        len: ship.len,
        sunk: ship.sunk,
        cells: canSee ? ship.cells.slice() : null
      };
    });

    return {
      size: board.size,
      ships: visibleShips,
      shots: board.shots.slice(),
      sonarPings: board.sonarPings.slice(-10),
      radarReveals: (board.radarReveals || []).slice(-10)
    };
  });

  return {
    phase: state.phase,
    mode: state.mode,
    tactical: state.tactical,
    abilitiesConfig: { ...state.abilitiesConfig },
    boardSize: state.boardSize,
    playerCount: state.playerCount,
    players: state.players.map((p) => ({ ...p, abilities: { ...p.abilities } })),
    boards,
    turn: state.turn,
    streak: state.streak,
    turnSeq: state.turnSeq,
    lastSunk: state.lastSunk ? { ...state.lastSunk, cells: state.lastSunk.cells.slice() } : null,
    lastHit: state.lastHit ? { ...state.lastHit } : null,
    log: state.log.slice(),
    winner: state.winner ? { ...state.winner } : null
  };
}

/**
 * Compacts a public view into a tiny JSON-safe wire object (< 2.5 KB even late-game)
 * so it stays well under ntfy.sh's 4096-byte HTTPS fallback limit and flies over MQTT.
 */
export function packPublicView(v) {
  const abIds = ABILITY_DEFS.map((d) => d.id);
  const packedBoards = v.boards.map((b) => {
    const sparseShots = [];
    for (let i = 0; i < b.shots.length; i++) {
      const s = b.shots[i];
      if (!s) continue;
      if (s.type === 'miss') sparseShots.push([i, 0, s.by]);
      else sparseShots.push([i, 1, s.by, s.owner, s.shipKey, s.sunk ? 1 : 0]);
    }
    return {
      z: b.size,
      sh: b.ships.map((s) => [s.shipKey, s.id, s.owner, s.sunk ? 1 : 0, s.cells]),
      st: sparseShots,
      sp: (b.sonarPings || []).slice(-6).map((p) => [p.by, p.boardIdx, p.center, p.count, p.turnSeq]),
      rr: (b.radarReveals || []).slice(-6).map((r) => [r.cell, r.by, r.boardIdx, r.turnSeq])
    };
  });

  return {
    _pk: 1,
    ph: v.phase === 'over' ? 1 : 0,
    md: v.mode === MODES.TEAMS ? 1 : 0,
    tc: v.tactical ? 1 : 0,
    ac: abIds.map((id) => v.abilitiesConfig?.[id] ?? 0),
    bz: v.boardSize,
    pc: v.playerCount,
    pl: v.players.map((p) => [
      p.seat,
      p.name,
      p.team,
      p.alive ? 1 : 0,
      p.sunkShips,
      p.hitsScored,
      abIds.map((id) => p.abilities?.[id] ?? 0)
    ]),
    bd: packedBoards,
    tn: v.turn,
    sk: v.streak,
    sq: v.turnSeq,
    ls: v.lastSunk,
    lh: v.lastHit,
    lg: (v.log || []).slice(0, 10).map((e) => [e.id, e.text, e.tone]),
    wn: v.winner,
    cs: v.connectedSeats || null
  };
}

/**
 * Restores a packed wire view (or returns an already-unpacked view as-is).
 */
export function unpackPublicView(raw) {
  if (!raw || raw._pk !== 1) return raw;
  const abIds = ABILITY_DEFS.map((d) => d.id);
  const abilitiesConfig = {};
  abIds.forEach((id, i) => { abilitiesConfig[id] = raw.ac?.[i] ?? 0; });

  const players = raw.pl.map((arr) => {
    const abilities = {};
    abIds.forEach((id, i) => { abilities[id] = arr[6]?.[i] ?? 0; });
    return {
      seat: arr[0],
      name: arr[1],
      team: arr[2],
      alive: !!arr[3],
      sunkShips: arr[4],
      hitsScored: arr[5],
      abilities,
      sonarLeft: abilities.sonar || 0,
      torpedoLeft: abilities.torpedo || 0
    };
  });

  const boards = raw.bd.map((b) => {
    const shots = new Array(b.z * b.z).fill(null);
    for (const s of b.st || []) {
      if (s[1] === 0) {
        shots[s[0]] = { type: 'miss', by: s[2] };
      } else {
        shots[s[0]] = { type: 'hit', by: s[2], owner: s[3], shipKey: s[4], sunk: !!s[5] };
      }
    }
    const ships = (b.sh || []).map((s) => {
      const def = SHIPS[s[1]] || { name: 'Schiff', len: s[4]?.length || 2 };
      return {
        shipKey: s[0],
        id: s[1],
        owner: s[2],
        name: def.name,
        len: def.len,
        sunk: !!s[3],
        cells: s[4]
      };
    });
    return {
      size: b.z,
      ships,
      shots,
      sonarPings: (b.sp || []).map((p) => ({ by: p[0], boardIdx: p[1], center: p[2], count: p[3], turnSeq: p[4] })),
      radarReveals: (b.rr || []).map((r) => ({ cell: r[0], by: r[1], boardIdx: r[2], turnSeq: r[3] }))
    };
  });

  return {
    phase: raw.ph === 1 ? 'over' : 'play',
    mode: raw.md === 1 ? MODES.TEAMS : MODES.FFA,
    tactical: !!raw.tc,
    abilitiesConfig,
    boardSize: raw.bz,
    playerCount: raw.pc,
    players,
    boards,
    turn: raw.tn,
    streak: raw.sk,
    turnSeq: raw.sq,
    lastSunk: raw.ls || null,
    lastHit: raw.lh || null,
    log: (raw.lg || []).map((e) => ({ id: e[0], text: e[1], tone: e[2] })),
    winner: raw.wn || null,
    connectedSeats: raw.cs || null
  };
}
