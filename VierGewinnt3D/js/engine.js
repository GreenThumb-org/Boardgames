export const SIZE = 4;
export const EMPTY = 0;
export const LIGHT = 1;
export const DARK = 2;

function buildWinLines() {
  const lines = [];

  // 16 X-axis rows
  for (let y = 0; y < SIZE; y++) {
    for (let z = 0; z < SIZE; z++) {
      lines.push([
        [0, y, z],
        [1, y, z],
        [2, y, z],
        [3, y, z],
      ]);
    }
  }

  // 16 Z-axis rows
  for (let x = 0; x < SIZE; x++) {
    for (let y = 0; y < SIZE; y++) {
      lines.push([
        [x, y, 0],
        [x, y, 1],
        [x, y, 2],
        [x, y, 3],
      ]);
    }
  }

  // 16 vertical Y-axis pegs
  for (let x = 0; x < SIZE; x++) {
    for (let z = 0; z < SIZE; z++) {
      lines.push([
        [x, 0, z],
        [x, 1, z],
        [x, 2, z],
        [x, 3, z],
      ]);
    }
  }

  // 8 XY-plane diagonals
  for (let z = 0; z < SIZE; z++) {
    lines.push([
      [0, 0, z],
      [1, 1, z],
      [2, 2, z],
      [3, 3, z],
    ]);
    lines.push([
      [0, 3, z],
      [1, 2, z],
      [2, 1, z],
      [3, 0, z],
    ]);
  }

  // 8 YZ-plane diagonals
  for (let x = 0; x < SIZE; x++) {
    lines.push([
      [x, 0, 0],
      [x, 1, 1],
      [x, 2, 2],
      [x, 3, 3],
    ]);
    lines.push([
      [x, 0, 3],
      [x, 1, 2],
      [x, 2, 1],
      [x, 3, 0],
    ]);
  }

  // 8 XZ-plane diagonals
  for (let y = 0; y < SIZE; y++) {
    lines.push([
      [0, y, 0],
      [1, y, 1],
      [2, y, 2],
      [3, y, 3],
    ]);
    lines.push([
      [0, y, 3],
      [1, y, 2],
      [2, y, 1],
      [3, y, 0],
    ]);
  }

  // 4 corner-to-corner 3D space diagonals
  lines.push([
    [0, 0, 0],
    [1, 1, 1],
    [2, 2, 2],
    [3, 3, 3],
  ]);
  lines.push([
    [0, 0, 3],
    [1, 1, 2],
    [2, 2, 1],
    [3, 3, 0],
  ]);
  lines.push([
    [0, 3, 0],
    [1, 2, 1],
    [2, 1, 2],
    [3, 0, 3],
  ]);
  lines.push([
    [0, 3, 3],
    [1, 2, 2],
    [2, 1, 1],
    [3, 0, 0],
  ]);

  return lines;
}

export const WIN_LINES = buildWinLines();

function isValidCoord(v) {
  return Number.isInteger(v) && v >= 0 && v < SIZE;
}

export function createInitialState() {
  const grid = Array.from({ length: SIZE }, () =>
    Array.from({ length: SIZE }, () => Array(SIZE).fill(EMPTY))
  );
  const heights = Array.from({ length: SIZE }, () => Array(SIZE).fill(0));

  return {
    grid,
    heights,
    turn: LIGHT,
    winner: EMPTY,
    winLine: null,
    draw: false,
    moveCount: 0,
    history: [],
    lastMove: null,
  };
}

export function cloneState(state) {
  const grid = state.grid.map((plane) => plane.map((row) => row.slice()));
  const heights = state.heights.map((row) => row.slice());
  const history = state.history.map((entry) => ({
    x: entry.x,
    y: entry.y,
    z: entry.z,
    player: entry.player,
  }));
  const winLine = state.winLine ? state.winLine.map((p) => [p[0], p[1], p[2]]) : null;
  const lastMove = state.lastMove
    ? {
        x: state.lastMove.x,
        y: state.lastMove.y,
        z: state.lastMove.z,
        player: state.lastMove.player,
      }
    : null;

  return {
    grid,
    heights,
    turn: state.turn,
    winner: state.winner,
    winLine,
    draw: state.draw,
    moveCount: state.moveCount,
    history,
    lastMove,
  };
}

export function getPegHeight(state, x, z) {
  if (!isValidCoord(x) || !isValidCoord(z)) {
    return 0;
  }
  return state.heights[x][z];
}

export function canDrop(state, x, z) {
  if (state.winner || state.draw) {
    return false;
  }
  if (!isValidCoord(x) || !isValidCoord(z)) {
    return false;
  }
  return state.heights[x][z] < SIZE;
}

export function getLegalPegs(state) {
  if (state.winner || state.draw) {
    return [];
  }
  const pegs = [];
  for (let x = 0; x < SIZE; x++) {
    for (let z = 0; z < SIZE; z++) {
      if (state.heights[x][z] < SIZE) {
        pegs.push([x, z]);
      }
    }
  }
  return pegs;
}

function findWinningLine(grid, player) {
  for (let i = 0; i < WIN_LINES.length; i++) {
    const line = WIN_LINES[i];
    if (
      grid[line[0][0]][line[0][1]][line[0][2]] === player &&
      grid[line[1][0]][line[1][1]][line[1][2]] === player &&
      grid[line[2][0]][line[2][1]][line[2][2]] === player &&
      grid[line[3][0]][line[3][1]][line[3][2]] === player
    ) {
      return line;
    }
  }
  return null;
}

export function applyDrop(state, x, z) {
  if (!canDrop(state, x, z)) {
    return null;
  }

  const next = cloneState(state);
  const y = next.heights[x][z];
  const player = next.turn;

  next.grid[x][y][z] = player;
  next.heights[x][z] = y + 1;

  const move = { x, y, z, player };
  next.history.push(move);
  next.lastMove = { ...move };
  next.moveCount += 1;

  const winLine = findWinningLine(next.grid, player);
  if (winLine) {
    next.winner = player;
    next.winLine = winLine.map((p) => [p[0], p[1], p[2]]);
  } else if (next.moveCount >= SIZE * SIZE * SIZE) {
    next.draw = true;
  } else {
    next.turn = player === LIGHT ? DARK : LIGHT;
  }

  return next;
}

export function undoLastMove(state) {
  if (!state.history || state.history.length === 0) {
    return null;
  }

  const next = cloneState(state);
  const last = next.history.pop();

  next.grid[last.x][last.y][last.z] = EMPTY;
  next.heights[last.x][last.z] = last.y;
  next.moveCount = next.history.length;
  next.winner = EMPTY;
  next.winLine = null;
  next.draw = false;
  next.turn = last.player;

  const prev = next.history.length > 0 ? next.history[next.history.length - 1] : null;
  next.lastMove = prev ? { ...prev } : null;

  return next;
}
