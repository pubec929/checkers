// Pure American checkers engine (no DOM).
//
// Squares are indexed 0..31 (standard notation is index + 1). Row 0 is the top
// of the board; dark starts on squares 1-12 (top) and moves first, light starts
// on 21-32 (bottom).

export const DARK = 'dark';
export const LIGHT = 'light';
export const COLOR_NAME = { dark: 'Black', light: 'Red' };
export const PIECES_PER_SIDE = 12;

// 40 moves per side without a capture or a man moving is a draw.
export const QUIET_PLY_LIMIT = 80;

export const opposite = (color) => (color === DARK ? LIGHT : DARK);

export function sqToRC(sq) {
  const r = sq >> 2;
  const c = (sq & 3) * 2 + (r % 2 === 0 ? 1 : 0);
  return [r, c];
}

export function rcToSq(r, c) {
  if (r < 0 || r > 7 || c < 0 || c > 7 || ((r + c) & 1) === 0) return -1;
  return r * 4 + (c >> 1);
}

const KING_DIRS = [[1, -1], [1, 1], [-1, -1], [-1, 1]];
const MAN_DIRS = { dark: KING_DIRS.slice(0, 2), light: KING_DIRS.slice(2) };

const dirsFor = (piece) => (piece.king ? KING_DIRS : MAN_DIRS[piece.color]);

function reachesKingRow(piece, sq) {
  if (piece.king) return false;
  const r = sq >> 2;
  return piece.color === DARK ? r === 7 : r === 0;
}

function randomId() {
  const a = new Uint32Array(2);
  if (globalThis.crypto?.getRandomValues) crypto.getRandomValues(a);
  else for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 2 ** 32);
  return a[0].toString(36) + a[1].toString(36);
}

export function newGame() {
  const board = Array(32).fill(null);
  for (let i = 0; i < 12; i++) board[i] = { color: DARK, king: false };
  for (let i = 20; i < 32; i++) board[i] = { color: LIGHT, king: false };
  return { id: randomId(), board, turn: DARK, history: [], quiet: 0, result: null };
}

// All complete jump sequences for the piece on `from`. Jumped pieces stay on
// the board until the move ends, so they can't be jumped twice or landed on.
// A man that reaches the king row is crowned and its move ends there.
function jumpsFrom(board, from) {
  const piece = board[from];
  const b = board.slice();
  b[from] = null;
  const found = [];

  const walk = (sq, path, captures) => {
    const [r, c] = sqToRC(sq);
    let extended = false;
    for (const [dr, dc] of dirsFor(piece)) {
      const mid = rcToSq(r + dr, c + dc);
      const land = rcToSq(r + 2 * dr, c + 2 * dc);
      if (mid < 0 || land < 0) continue;
      const victim = b[mid];
      if (!victim || victim.color === piece.color || captures.includes(mid) || b[land]) continue;
      extended = true;
      const nextPath = [...path, land];
      const nextCaptures = [...captures, mid];
      if (reachesKingRow(piece, land)) found.push({ path: nextPath, captures: nextCaptures, crowns: true });
      else walk(land, nextPath, nextCaptures);
    }
    if (!extended && captures.length) found.push({ path, captures, crowns: false });
  };

  walk(from, [from], []);
  return found;
}

function stepsFrom(board, from) {
  const piece = board[from];
  const [r, c] = sqToRC(from);
  const found = [];
  for (const [dr, dc] of dirsFor(piece)) {
    const to = rcToSq(r + dr, c + dc);
    if (to >= 0 && !board[to]) found.push({ path: [from, to], captures: [], crowns: reachesKingRow(piece, to) });
  }
  return found;
}

// Every legal move for the side to move. Captures are mandatory.
export function legalMoves(state) {
  if (state.result) return [];
  const { board, turn } = state;
  const jumps = [];
  const steps = [];
  for (let sq = 0; sq < 32; sq++) {
    if (board[sq]?.color !== turn) continue;
    jumps.push(...jumpsFrom(board, sq));
    if (!jumps.length) steps.push(...stepsFrom(board, sq));
  }
  return jumps.length ? jumps : steps;
}

export const samePath = (a, b) =>
  Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((s, i) => s === b[i]);

// The legal move matching `path` exactly, or null.
export function findMove(state, path) {
  return legalMoves(state).find((m) => samePath(m.path, path)) || null;
}

export function notation(move) {
  const squares = move.path.map((s) => s + 1);
  return move.captures.length ? squares.join('x') : squares.join('-');
}

export function countPieces(state, color) {
  return state.board.reduce((n, p) => n + (p?.color === color ? 1 : 0), 0);
}

// Applies a move produced by legalMoves() and returns the new state.
export function applyMove(state, move) {
  const board = state.board.slice();
  const from = move.path[0];
  const to = move.path[move.path.length - 1];
  const piece = board[from];
  board[from] = null;
  for (const sq of move.captures) board[sq] = null;
  board[to] = move.crowns ? { color: piece.color, king: true } : piece;

  const progress = move.captures.length > 0 || !piece.king;
  const next = {
    id: state.id,
    board,
    turn: opposite(state.turn),
    history: [
      ...state.history,
      { color: piece.color, path: move.path.slice(), captures: move.captures.slice(), crowns: move.crowns, notation: notation(move) },
    ],
    quiet: progress ? 0 : state.quiet + 1,
    result: null,
  };

  if (legalMoves(next).length === 0) next.result = { winner: piece.color, reason: 'no-moves' };
  else if (next.quiet >= QUIET_PLY_LIMIT) next.result = { winner: null, reason: 'draw-40' };
  return next;
}

export function resign(state, color) {
  if (state.result) return state;
  return { ...state, result: { winner: opposite(color), reason: 'resign' } };
}

// Rebuilds every position of a game from its move history (all games start
// from the standard position). states[i] is the position before move i, and
// states[history.length] is the final position.
export function replayGame(history) {
  let state = { ...newGame(), id: 'replay' };
  const states = [state];
  const moves = [];
  for (const entry of history) {
    const move = findMove(state, entry.path);
    if (!move) break;
    state = applyMove(state, move);
    states.push(state);
    moves.push(move);
  }
  return { states, moves };
}

// Light structural check for states received over the network.
export function isValidState(s) {
  return (
    !!s && typeof s === 'object' && typeof s.id === 'string' &&
    Array.isArray(s.board) && s.board.length === 32 &&
    s.board.every((p) => p === null || (p && (p.color === DARK || p.color === LIGHT) && typeof p.king === 'boolean')) &&
    (s.turn === DARK || s.turn === LIGHT) &&
    Array.isArray(s.history) && s.history.every((h) => h && Array.isArray(h.path) && typeof h.notation === 'string') &&
    Number.isInteger(s.quiet) &&
    (s.result === null || (typeof s.result === 'object' && typeof s.result.reason === 'string'))
  );
}
