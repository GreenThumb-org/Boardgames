// Flottenkampf – Pure 2–4 Player Shared 16x16 Ocean Battleship Engine
// Zero DOM dependencies so Node can unit-test directly (`node Flottenkampf/tests/unit.test.mjs`).

export const BOARD_SIZE = 16;
export const CELL_COUNT = BOARD_SIZE * BOARD_SIZE; // 256
export const MAX_PLAYERS = 4;
export const MAX_HIT_STREAK = 3;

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

export const SEAT_THEMES = [
  { name: 'Blau', color: '#38bdf8', dark: '#0c4a6e' },
  { name: 'Koralle', color: '#fb7185', dark: '#881337' },
  { name: 'Smaragd', color: '#34d399', dark: '#064e3b' },
  { name: 'Gold', color: '#fbbf24', dark: '#78350f' }
];

export function idxToRC(idx) {
  return { r: Math.floor(idx / BOARD_SIZE), c: idx % BOARD_SIZE };
}

export function rcToIdx(r, c) {
  if (r < 0 || r >= BOARD_SIZE || c < 0 || c >= BOARD_SIZE) return -1;
  return r * BOARD_SIZE + c;
}

export function coordLabel(idx) {
  const { r, c } = idxToRC(idx);
  return String.fromCharCode(65 + c) + (r + 1);
}

export function getTeamForSeat(seat, mode) {
  if (mode !== MODES.TEAMS) return seat;
  return seat % 2; // 0 & 2 -> Team 0 (Blau), 1 & 3 -> Team 1 (Orange)
}

export function areAllies(seatA, seatB, mode) {
  if (seatA === seatB) return true;
  if (mode === MODES.TEAMS) return getTeamForSeat(seatA, mode) === getTeamForSeat(seatB, mode);
  return false;
}

function shipCells(r, c, len, vertical) {
  if (r < 0 || c < 0) return null;
  if (vertical ? r + len > BOARD_SIZE : c + len > BOARD_SIZE) return null;
  const cells = [];
  for (let k = 0; k < len; k++) {
    cells.push((r + (vertical ? k : 0)) * BOARD_SIZE + (c + (vertical ? 0 : k)));
  }
  return cells;
}

function hasCollision(occupied, cells, requireBuffer) {
  for (const idx of cells) {
    if (occupied.has(idx)) return true;
    if (requireBuffer) {
      const { r, c } = idxToRC(idx);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const n = rcToIdx(r + dr, c + dc);
          if (n !== -1 && occupied.has(n)) return true;
        }
      }
    }
  }
  return false;
}

/**
 * Randomly scatters all players' fleets across the shared 16x16 ocean with zero overlap.
 */
export function generateSharedFleets(playerCount, rng = Math.random) {
  const occupied = new Set();
  const fleets = [];

  for (let seat = 0; seat < playerCount; seat++) {
    const playerShips = [];
    for (const def of SHIPS) {
      let placed = null;
      // First try with 1-cell spacing buffer for cleaner spread, then fall back to strict non-overlap
      for (const requireBuffer of [true, false]) {
        for (let attempt = 0; attempt < 300; attempt++) {
          const vertical = rng() < 0.5;
          const r = Math.floor(rng() * BOARD_SIZE);
          const c = Math.floor(rng() * BOARD_SIZE);
          const cells = shipCells(r, c, def.len, vertical);
          if (!cells) continue;
          if (!hasCollision(occupied, cells, requireBuffer)) {
            placed = cells;
            break;
          }
        }
        if (placed) break;
      }
      if (!placed) {
        throw new Error('Konnte Flotten nicht überschneidungsfrei platzieren.');
      }
      for (const idx of placed) occupied.add(idx);
      playerShips.push({
        id: def.id,
        name: def.name,
        len: def.len,
        cells: placed,
        hits: [],
        sunk: false
      });
    }
    fleets.push(playerShips);
  }

  return fleets;
}

export function getTorpedoCells(centerIdx, vertical) {
  const { r, c } = idxToRC(centerIdx);
  const cells = [];
  for (const d of [-1, 0, 1]) {
    const idx = vertical ? rcToIdx(r + d, c) : rcToIdx(r, c + d);
    if (idx !== -1) cells.push(idx);
  }
  return cells;
}

export function getSonarCells(centerIdx) {
  const { r, c } = idxToRC(centerIdx);
  const cells = [];
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const idx = rcToIdx(r + dr, c + dc);
      if (idx !== -1) cells.push(idx);
    }
  }
  return cells;
}

export function createMatch({
  players, // [{ name, seat }]
  mode = MODES.FFA,
  tactical = true,
  rng = Math.random
}) {
  const count = Math.max(2, Math.min(MAX_PLAYERS, players.length));
  const actualMode = (mode === MODES.TEAMS && count === 4) ? MODES.TEAMS : MODES.FFA;
  const fleets = generateSharedFleets(count, rng);

  // Fast cell lookup: cellIdx -> { owner, shipId }
  const cellOwner = new Array(CELL_COUNT).fill(null);
  for (let seat = 0; seat < count; seat++) {
    for (const ship of fleets[seat]) {
      for (const idx of ship.cells) {
        cellOwner[idx] = { owner: seat, shipId: ship.id };
      }
    }
  }

  const playerRecords = [];
  for (let seat = 0; seat < count; seat++) {
    playerRecords.push({
      seat,
      name: String(players[seat]?.name || `Kapitän ${seat + 1}`).slice(0, 14),
      team: getTeamForSeat(seat, actualMode),
      alive: true,
      sunkShips: 0,
      hitsScored: 0,
      sonarLeft: tactical ? 1 : 0,
      torpedoLeft: tactical ? 1 : 0
    });
  }

  return {
    phase: 'play', // 'play' | 'over'
    mode: actualMode,
    tactical: !!tactical,
    playerCount: count,
    players: playerRecords,
    fleets,
    cellOwner,
    // Public shot state per cell: null | { type: 'miss', by } | { type: 'hit', by, owner, shipId, sunk }
    shots: new Array(CELL_COUNT).fill(null),
    sonarPings: [], // [{ by, center, count, turnSeq }]
    turn: Math.floor(rng() * count),
    streak: 0,
    turnSeq: 1,
    log: [],
    winner: null // { type: 'player'|'team', seat?, team?, label }
  };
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
  const alivePlayers = state.players.filter((p) => p.alive);
  if (state.mode === MODES.TEAMS) {
    const aliveTeams = new Set(alivePlayers.map((p) => p.team));
    if (aliveTeams.size <= 1) {
      const winTeam = aliveTeams.size === 1 ? Array.from(aliveTeams)[0] : 0;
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

function resolveSingleCellShot(state, shooterSeat, cellIdx) {
  if (cellIdx < 0 || cellIdx >= CELL_COUNT) return null;
  if (state.shots[cellIdx] !== null) return null;

  const occ = state.cellOwner[cellIdx];
  if (occ && areAllies(shooterSeat, occ.owner, state.mode)) {
    return null; // Never shoot own or teammate's ship
  }

  if (!occ) {
    state.shots[cellIdx] = { type: 'miss', by: shooterSeat };
    return { cell: cellIdx, type: 'miss' };
  }

  const ship = state.fleets[occ.owner][occ.shipId];
  if (!ship.hits.includes(cellIdx)) ship.hits.push(cellIdx);
  const justSunk = !ship.sunk && ship.hits.length >= ship.len;
  if (justSunk) {
    ship.sunk = true;
    state.players[occ.owner].sunkShips += 1;
    for (const c of ship.cells) {
      const prev = state.shots[c];
      state.shots[c] = {
        type: 'hit',
        by: prev ? prev.by : shooterSeat,
        owner: occ.owner,
        shipId: occ.shipId,
        sunk: true
      };
    }
    if (state.players[occ.owner].sunkShips >= SHIPS.length) {
      state.players[occ.owner].alive = false;
    }
  } else {
    state.shots[cellIdx] = {
      type: 'hit',
      by: shooterSeat,
      owner: occ.owner,
      shipId: occ.shipId,
      sunk: false
    };
  }

  state.players[shooterSeat].hitsScored += 1;
  return {
    cell: cellIdx,
    type: justSunk ? 'sunk' : 'hit',
    owner: occ.owner,
    shipName: ship.name,
    eliminatedOwner: !state.players[occ.owner].alive
  };
}

function pushLog(state, text, tone = 'info') {
  state.log.unshift({ id: `${state.turnSeq}_${state.log.length}`, text, tone });
  if (state.log.length > 24) state.log.pop();
}

/**
 * Applies an action from `seat`:
 * - { type: 'fire', cell }
 * - { type: 'sonar', cell }
 * - { type: 'torpedo', cell, vertical }
 * Returns `{ ok, error?, events? }`. Mutates `state` in place when valid.
 */
export function applyAction(state, seat, action) {
  if (!state || state.phase !== 'play') return { ok: false, error: 'Spiel läuft nicht.' };
  if (seat !== state.turn) return { ok: false, error: 'Nicht am Zug.' };
  const actor = state.players[seat];
  if (!actor || !actor.alive) return { ok: false, error: 'Spieler ausgeschieden.' };

  if (action.type === 'fire') {
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= CELL_COUNT) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    if (state.shots[cell] !== null) {
      return { ok: false, error: 'Feld wurde bereits beschossen.' };
    }
    const occ = state.cellOwner[cell];
    if (occ && areAllies(seat, occ.owner, state.mode)) {
      return { ok: false, error: 'Du kannst nicht auf eigene oder verbündete Schiffe feuern.' };
    }

    const res = resolveSingleCellShot(state, seat, cell);
    const coord = coordLabel(cell);
    if (res.type === 'miss') {
      pushLog(state, `${actor.name} feuert auf ${coord}: Wasser.`, 'miss');
      advanceTurn(state);
    } else if (res.type === 'hit') {
      const targetName = state.players[res.owner].name;
      pushLog(state, `${actor.name} trifft ${targetName} auf ${coord}!`, 'hit');
      state.streak += 1;
      if (state.streak >= MAX_HIT_STREAK) {
        pushLog(state, `${actor.name} erreicht 3er-Serie – Zugwechsel!`, 'info');
        advanceTurn(state);
      }
    } else if (res.type === 'sunk') {
      const targetName = state.players[res.owner].name;
      pushLog(state, `${actor.name} versenkt ${targetName}s ${res.shipName} auf ${coord}!`, 'sunk');
      if (res.eliminatedOwner) {
        pushLog(state, `☠️ ${targetName}s Flotte wurde komplett versenkt!`, 'elim');
      }
      if (!checkWinner(state)) {
        state.streak += 1;
        if (state.streak >= MAX_HIT_STREAK) {
          advanceTurn(state);
        }
      }
    }
    return { ok: true, events: [res] };
  }

  if (action.type === 'sonar') {
    if (!state.tactical || actor.sonarLeft <= 0) {
      return { ok: false, error: 'Kein Sonar-Scan mehr verfügbar.' };
    }
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= CELL_COUNT) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    actor.sonarLeft -= 1;
    const area = getSonarCells(cell);
    let enemySegments = 0;
    for (const idx of area) {
      const occ = state.cellOwner[idx];
      if (occ && !areAllies(seat, occ.owner, state.mode) && state.shots[idx] === null) {
        enemySegments++;
      }
    }
    const ping = { by: seat, center: cell, count: enemySegments, turnSeq: state.turnSeq };
    state.sonarPings.push(ping);
    pushLog(state, `📡 ${actor.name} scannt 3×3 um ${coordLabel(cell)}: ${enemySegments} unentdeckte Gegner-Felder!`, 'sonar');
    advanceTurn(state);
    return { ok: true, events: [{ type: 'sonar', ...ping }] };
  }

  if (action.type === 'torpedo') {
    if (!state.tactical || actor.torpedoLeft <= 0) {
      return { ok: false, error: 'Kein Torpedo mehr verfügbar.' };
    }
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= CELL_COUNT) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    const cells = getTorpedoCells(cell, !!action.vertical);
    const validTargets = cells.filter((idx) => {
      if (state.shots[idx] !== null) return false;
      const occ = state.cellOwner[idx];
      return !(occ && areAllies(seat, occ.owner, state.mode));
    });
    if (validTargets.length === 0) {
      return { ok: false, error: 'Keine gültigen Zielfelder für den Torpedo.' };
    }

    actor.torpedoLeft -= 1;
    const events = [];
    let hits = 0;
    for (const idx of validTargets) {
      const r = resolveSingleCellShot(state, seat, idx);
      if (r) {
        events.push(r);
        if (r.type === 'hit' || r.type === 'sunk') hits++;
        if (r.eliminatedOwner) {
          pushLog(state, `☠️ ${state.players[r.owner].name}s Flotte wurde komplett versenkt!`, 'elim');
        }
      }
    }
    pushLog(
      state,
      `🚀 ${actor.name} feuert Torpedo bei ${coordLabel(cell)} (${validTargets.length} Felder, ${hits} Treffer)!`,
      hits > 0 ? 'hit' : 'miss'
    );
    if (!checkWinner(state)) {
      advanceTurn(state);
    }
    return { ok: true, events };
  }

  return { ok: false, error: 'Unbekannte Aktion.' };
}

/**
 * Produces a privacy-safe view for `viewerSeat`:
 * - Includes viewer's own ships (and teammate's ships in 2v2 Teams).
 * - Hides all unhit enemy ships until game over (`phase === 'over'`).
 */
export function toPublicView(state, viewerSeat) {
  const visibleFleets = state.fleets.map((ships, ownerSeat) => {
    const canSeeAll = state.phase === 'over' || areAllies(viewerSeat, ownerSeat, state.mode);
    return ships.map((ship) => ({
      id: ship.id,
      name: ship.name,
      len: ship.len,
      sunk: ship.sunk,
      cells: (canSeeAll || ship.sunk) ? ship.cells.slice() : null
    }));
  });

  return {
    phase: state.phase,
    mode: state.mode,
    tactical: state.tactical,
    playerCount: state.playerCount,
    players: state.players.map((p) => ({ ...p })),
    fleets: visibleFleets,
    shots: state.shots.slice(),
    sonarPings: state.sonarPings.slice(-8),
    turn: state.turn,
    streak: state.streak,
    turnSeq: state.turnSeq,
    log: state.log.slice(),
    winner: state.winner ? { ...state.winner } : null
  };
}
