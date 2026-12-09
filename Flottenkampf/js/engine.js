// Flottenkampf – Pure 2–4 Player Battleship Engine
// - FFA (2–4 players): 1 shared 16x16 fog-of-war ocean.
// - 2v2 Teams (4 players): 2 separate 12x12 team oceans (Team Blau vs. Team Orange, 1v1-style!).
// Zero DOM dependencies so Node can unit-test directly (`node Flottenkampf/tests/unit.test.mjs`).

export const FFA_BOARD_SIZE = 16;
export const TEAM_BOARD_SIZE = 12;
export const BOARD_SIZE = FFA_BOARD_SIZE; // Backwards-compatible default
export const CELL_COUNT = FFA_BOARD_SIZE * FFA_BOARD_SIZE;
export const MAX_PLAYERS = 4;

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

export const TEAM_THEMES = [
  { name: 'Team Blau', color: '#38bdf8', dark: '#0c4a6e' },
  { name: 'Team Orange', color: '#fb923c', dark: '#7c2d12' }
];

export function getTeamForSeat(seat, mode) {
  if (mode !== MODES.TEAMS) return seat;
  return seat % 2; // 0 & 2 -> Team 0 (Blau), 1 & 3 -> Team 1 (Orange)
}

export function getDisplayTheme(seat, mode) {
  if (mode === MODES.TEAMS) {
    return TEAM_THEMES[getTeamForSeat(seat, mode) % 2];
  }
  return SEAT_THEMES[seat % SEAT_THEMES.length];
}

export function areAllies(seatA, seatB, mode) {
  if (seatA === seatB) return true;
  if (mode === MODES.TEAMS) return getTeamForSeat(seatA, mode) === getTeamForSeat(seatB, mode);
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

function hasCollision(occupied, cells, requireBuffer, size) {
  for (const idx of cells) {
    if (occupied.has(idx)) return true;
    if (requireBuffer) {
      const { r, c } = idxToRC(idx, size);
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const n = rcToIdx(r + dr, c + dc, size);
          if (n !== -1 && occupied.has(n)) return true;
        }
      }
    }
  }
  return false;
}

/**
 * Places `seatIds`' fleets onto a single `size x size` board with zero overlap.
 */
export function generateBoardFleets(seatIds, size, rng = Math.random) {
  const occupied = new Set();
  const ships = [];
  let shipKey = 0;

  for (const owner of seatIds) {
    for (const def of SHIPS) {
      let placed = null;
      for (const requireBuffer of [true, false]) {
        for (let attempt = 0; attempt < 350; attempt++) {
          const vertical = rng() < 0.5;
          const r = Math.floor(rng() * size);
          const c = Math.floor(rng() * size);
          const cells = shipCells(r, c, def.len, vertical, size);
          if (!cells) continue;
          if (!hasCollision(occupied, cells, requireBuffer, size)) {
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

export function getTorpedoCells(centerIdx, vertical, size = FFA_BOARD_SIZE) {
  const { r, c } = idxToRC(centerIdx, size);
  const cells = [];
  for (const d of [-1, 0, 1]) {
    const idx = vertical ? rcToIdx(r + d, c, size) : rcToIdx(r, c + d, size);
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
    sonarPings: []
  };
}

export function getTargetBoardIndex(state, shooterSeat) {
  if (state.mode === MODES.TEAMS) {
    // Team 0 (Blau) shoots at Board 1 (Orange); Team 1 (Orange) shoots at Board 0 (Blau)
    return 1 - getTeamForSeat(shooterSeat, MODES.TEAMS);
  }
  return 0;
}

export function createMatch({
  players, // [{ name, seat }]
  mode = MODES.FFA,
  tactical = true,
  rng = Math.random
}) {
  const count = Math.max(2, Math.min(MAX_PLAYERS, players.length));
  const actualMode = (mode === MODES.TEAMS && count === 4) ? MODES.TEAMS : MODES.FFA;
  const boardSize = actualMode === MODES.TEAMS ? TEAM_BOARD_SIZE : FFA_BOARD_SIZE;

  const boards = [];
  if (actualMode === MODES.TEAMS) {
    // Board 0 = Team Blau (seats 0 & 2), Board 1 = Team Orange (seats 1 & 3)
    boards.push(createBoardObj(boardSize, generateBoardFleets([0, 2], boardSize, rng)));
    boards.push(createBoardObj(boardSize, generateBoardFleets([1, 3], boardSize, rng)));
  } else {
    const seats = Array.from({ length: count }, (_, i) => i);
    boards.push(createBoardObj(boardSize, generateBoardFleets(seats, boardSize, rng)));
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
    boardSize,
    playerCount: count,
    players: playerRecords,
    boards,
    turn: Math.floor(rng() * count),
    streak: 0,
    turnSeq: 1,
    lastSunk: null, // { id, boardIdx, cells, shipName, owner, by }
    log: [],
    winner: null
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

function resolveSingleCellShot(state, boardIdx, shooterSeat, cellIdx) {
  const board = state.boards[boardIdx];
  const cellCount = board.size * board.size;
  if (cellIdx < 0 || cellIdx >= cellCount) return null;
  if (board.shots[cellIdx] !== null) return null;

  const occ = board.cellOwner[cellIdx];
  if (occ && areAllies(shooterSeat, occ.owner, state.mode)) {
    return null;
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

    // In FFA, losing all 5 ships eliminates that player.
    // In 2v2, both teammates stay active until the entire team board (10 ships) is sunk.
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

/**
 * Applies an action from `seat`:
 * - { type: 'fire', cell }
 * - { type: 'sonar', cell }
 * - { type: 'torpedo', cell, vertical }
 * Returns `{ ok, error?, events? }`.
 */
export function applyAction(state, seat, action) {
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
    if (occ && areAllies(seat, occ.owner, state.mode)) {
      return { ok: false, error: 'Du kannst nicht auf eigene oder verbündete Schiffe feuern.' };
    }

    const res = resolveSingleCellShot(state, boardIdx, seat, cell);
    const coord = coordLabel(cell, board.size);
    if (res.type === 'miss') {
      pushLog(state, `${actor.name} feuert auf ${coord}: Wasser.`, 'miss');
      advanceTurn(state);
    } else if (res.type === 'hit') {
      const targetLabel = state.mode === MODES.TEAMS
        ? TEAM_THEMES[getTeamForSeat(res.owner, MODES.TEAMS)].name
        : state.players[res.owner].name;
      pushLog(state, `${actor.name} trifft ${targetLabel} auf ${coord}!`, 'hit');
      // Hit keeps the turn!
      state.streak += 1;
      state.turnSeq += 1;
    } else if (res.type === 'sunk') {
      const targetLabel = state.mode === MODES.TEAMS
        ? TEAM_THEMES[getTeamForSeat(res.owner, MODES.TEAMS)].name
        : state.players[res.owner].name;
      pushLog(state, `💥 ${actor.name} versenkt ${targetLabel}s ${res.shipName} auf ${coord}!`, 'sunk');
      if (res.eliminatedOwner) {
        pushLog(state, `☠️ ${state.players[res.owner].name}s Flotte wurde komplett versenkt!`, 'elim');
      }
      if (!checkWinner(state)) {
        // Sinking a ship ALWAYS keeps your turn!
        state.streak += 1;
        state.turnSeq += 1;
      }
    }
    return { ok: true, events: [res] };
  }

  if (action.type === 'sonar') {
    if (!state.tactical || actor.sonarLeft <= 0) {
      return { ok: false, error: 'Kein Sonar-Scan mehr verfügbar.' };
    }
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    actor.sonarLeft -= 1;
    const area = getSonarCells(cell, board.size);
    let enemySegments = 0;
    for (const idx of area) {
      const occ = board.cellOwner[idx];
      if (occ && !areAllies(seat, occ.owner, state.mode) && board.shots[idx] === null) {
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
    if (!state.tactical || actor.torpedoLeft <= 0) {
      return { ok: false, error: 'Kein Torpedo mehr verfügbar.' };
    }
    const cell = action.cell;
    if (!Number.isInteger(cell) || cell < 0 || cell >= cellCount) {
      return { ok: false, error: 'Ungültiges Feld.' };
    }
    const cells = getTorpedoCells(cell, !!action.vertical, board.size);
    const validTargets = cells.filter((idx) => {
      if (board.shots[idx] !== null) return false;
      const occ = board.cellOwner[idx];
      return !(occ && areAllies(seat, occ.owner, state.mode));
    });
    if (validTargets.length === 0) {
      return { ok: false, error: 'Keine gültigen Zielfelder für den Torpedo.' };
    }

    actor.torpedoLeft -= 1;
    const events = [];
    let hits = 0;
    let sunkAny = false;
    for (const idx of validTargets) {
      const r = resolveSingleCellShot(state, boardIdx, seat, idx);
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
      `🚀 ${actor.name} feuert Torpedo bei ${coordLabel(cell, board.size)} (${validTargets.length} Felder, ${hits} Treffer)!`,
      sunkAny ? 'sunk' : (hits > 0 ? 'hit' : 'miss')
    );
    if (!checkWinner(state)) {
      if (hits > 0) {
        // Hits / sinks keep the turn!
        state.streak += 1;
        state.turnSeq += 1;
      } else {
        advanceTurn(state);
      }
    }
    return { ok: true, events };
  }

  return { ok: false, error: 'Unbekannte Aktion.' };
}

/**
 * Produces a privacy-safe view for `viewerSeat`.
 */
export function toPublicView(state, viewerSeat) {
  const viewerTeam = getTeamForSeat(viewerSeat, state.mode);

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
      sonarPings: board.sonarPings.slice(-8)
    };
  });

  return {
    phase: state.phase,
    mode: state.mode,
    tactical: state.tactical,
    boardSize: state.boardSize,
    playerCount: state.playerCount,
    players: state.players.map((p) => ({ ...p })),
    boards,
    turn: state.turn,
    streak: state.streak,
    turnSeq: state.turnSeq,
    lastSunk: state.lastSunk ? { ...state.lastSunk, cells: state.lastSunk.cells.slice() } : null,
    log: state.log.slice(),
    winner: state.winner ? { ...state.winner } : null
  };
}
