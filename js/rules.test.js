// Rules tests. Run in a browser via tests.html, or from a terminal with
// JavaScriptCore: jsc -m js/run-tests.js
import {
  DARK, LIGHT, newGame, legalMoves, applyMove, findMove, resign, countPieces,
  sqToRC, rcToSq, QUIET_PLY_LIMIT, isValidState, replayGame,
} from './rules.js';

// Build a position from standard (1-32) square numbers.
function position({ dark = [], light = [], darkKings = [], lightKings = [], turn = DARK }) {
  const board = Array(32).fill(null);
  for (const n of dark) board[n - 1] = { color: DARK, king: false };
  for (const n of light) board[n - 1] = { color: LIGHT, king: false };
  for (const n of darkKings) board[n - 1] = { color: DARK, king: true };
  for (const n of lightKings) board[n - 1] = { color: LIGHT, king: true };
  return { id: 'test', board, turn, history: [], quiet: 0, result: null };
}

const sq = (...ns) => ns.map((n) => n - 1);
const names = (moves) => moves.map((m) => m.path.map((s) => s + 1).join(m.captures.length ? 'x' : '-')).sort();

const tests = [];
const test = (name, fn) => tests.push({ name, fn });

function eq(actual, expected, msg = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${msg} expected ${e}, got ${a}`);
}

test('coordinate mapping round-trips and matches standard numbering', () => {
  for (let s = 0; s < 32; s++) eq(rcToSq(...sqToRC(s)), s);
  eq(sqToRC(0), [0, 1]);
  eq(sqToRC(4), [1, 0]);
  eq(sqToRC(31), [7, 6]);
  eq(rcToSq(0, 0), -1);
});

test('opening position has 12 pieces each and 7 moves for Black', () => {
  const s = newGame();
  eq(countPieces(s, DARK), 12);
  eq(countPieces(s, LIGHT), 12);
  eq(s.turn, DARK);
  eq(names(legalMoves(s)), ['10-14', '10-15', '11-15', '11-16', '12-16', '9-13', '9-14']);
  eq(isValidState(s), true);
});

test('captures are mandatory', () => {
  const s = position({ dark: [1, 11], light: [15, 32] });
  eq(names(legalMoves(s)), ['11x18']);
});

test('multi-jumps are generated as full sequences, including branches', () => {
  const s = position({ dark: [11], light: [15, 22, 23] });
  eq(names(legalMoves(s)), ['11x18x25', '11x18x27']);
  const m = findMove(s, sq(11, 18, 25));
  eq(m.captures, sq(15, 22));
});

test('partial jump path is not a legal move', () => {
  const s = position({ dark: [11], light: [15, 22] });
  eq(findMove(s, sq(11, 18)), null);
  eq(names(legalMoves(s)), ['11x18x25']);
});

test('men cannot move or capture backwards', () => {
  const s = position({ dark: [18], light: [14, 1] });
  eq(names(legalMoves(s)), ['18-22', '18-23']);
});

test('kings move and capture backwards', () => {
  const s = position({ darkKings: [18], light: [14, 1] });
  eq(names(legalMoves(s)), ['18x9']);
  const k = position({ darkKings: [18], light: [1] });
  eq(names(legalMoves(k)), ['18-14', '18-15', '18-22', '18-23']);
});

test('reaching the king row crowns and ends the move', () => {
  const s = position({ dark: [22], light: [26, 27, 1] });
  eq(names(legalMoves(s)), ['22x31']);
  const after = applyMove(s, legalMoves(s)[0]);
  eq(after.board[30], { color: DARK, king: true });
  eq(after.board[25], null);
  eq(after.board[26], { color: LIGHT, king: false });
  eq(after.turn, LIGHT);
});

test('a simple move onto the king row crowns', () => {
  const s = position({ dark: [27], light: [1] });
  const m = findMove(s, sq(27, 32));
  eq(m.crowns, true);
  eq(applyMove(s, m).board[31].king, true);
});

test('a piece cannot be jumped twice in one sequence', () => {
  // King on 18 can loop round four pieces and land back on its own start square.
  const s = position({ darkKings: [18], light: [15, 16, 23, 24] });
  const moves = legalMoves(s);
  eq(names(moves), ['18x11x20x27x18', '18x27x20x11x18']);
  for (const m of moves) eq(new Set(m.captures).size, 4);
  const after = applyMove(s, moves[0]);
  eq(countPieces(after, LIGHT), 0);
  eq(after.result, { winner: DARK, reason: 'no-moves' });
});

test('capturing the last piece wins', () => {
  const s = position({ darkKings: [18], light: [14] });
  const after = applyMove(s, legalMoves(s)[0]);
  eq(after.result, { winner: DARK, reason: 'no-moves' });
  eq(legalMoves(after), []);
});

test('blocking every move wins', () => {
  const s = position({ dark: [1, 22, 25], light: [29] });
  const after = applyMove(s, findMove(s, sq(1, 6)));
  eq(after.result, { winner: DARK, reason: 'no-moves' });
});

test('40 moves each without progress is a draw', () => {
  let s = position({ darkKings: [1], lightKings: [32] });
  const shuffle = { [DARK]: [sq(1, 5), sq(5, 1)], [LIGHT]: [sq(32, 28), sq(28, 32)] };
  for (let ply = 0; ply < QUIET_PLY_LIMIT; ply++) {
    eq(s.result, null, `ply ${ply}`);
    const path = shuffle[s.turn][Math.floor(ply / 2) % 2];
    s = applyMove(s, findMove(s, path));
  }
  eq(s.result, { winner: null, reason: 'draw-40' });
});

test('a man move resets the draw counter', () => {
  let s = position({ darkKings: [1], dark: [9], lightKings: [32] });
  s = { ...s, quiet: 50 };
  s = applyMove(s, findMove(s, sq(9, 13)));
  eq(s.quiet, 0);
  s = applyMove(s, findMove(s, sq(32, 28)));
  eq(s.quiet, 1);
});

test('history records notation', () => {
  let s = newGame();
  s = applyMove(s, findMove(s, sq(11, 15)));
  s = applyMove(s, findMove(s, sq(23, 19)));
  eq(s.history.map((h) => h.notation), ['11-15', '23-19']);
  const j = position({ dark: [11], light: [15, 22] });
  eq(applyMove(j, legalMoves(j)[0]).history[0].notation, '11x18x25');
});

test('resign ends the game for the other side', () => {
  const s = resign(newGame(), DARK);
  eq(s.result, { winner: LIGHT, reason: 'resign' });
  eq(legalMoves(s), []);
  eq(resign(s, LIGHT).result.winner, LIGHT);
});

// Small seeded PRNG so random playouts are reproducible.
function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('replayGame rebuilds every position of random full games', () => {
  let multiJumps = 0;
  let crowns = 0;
  for (let g = 0; g < 25; g++) {
    const rand = rng(g + 1);
    let s = newGame();
    const positions = [s];
    while (!s.result && s.history.length < 300) {
      const moves = legalMoves(s);
      const m = moves[Math.floor(rand() * moves.length)];
      if (m.captures.length > 1) multiJumps++;
      if (m.crowns) crowns++;
      s = applyMove(s, m);
      positions.push(s);
    }
    const { states, moves } = replayGame(s.history);
    eq(states.length, s.history.length + 1, `game ${g} length`);
    eq(moves.map((m) => m.path), s.history.map((h) => h.path), `game ${g} paths`);
    states.forEach((st, i) => {
      eq(st.board, positions[i].board, `game ${g} ply ${i} board`);
      eq(st.turn, positions[i].turn, `game ${g} ply ${i} turn`);
    });
  }
  if (!multiJumps || !crowns) throw new Error(`coverage: ${multiJumps} multi-jumps, ${crowns} crowns`);
});

test('replayGame stops at a move that does not fit', () => {
  const { states, moves } = replayGame([{ path: sq(11, 15) }, { path: sq(1, 32) }]);
  eq(states.length, 2);
  eq(moves.length, 1);
});

test('state validation rejects malformed data', () => {
  eq(isValidState(null), false);
  eq(isValidState({ ...newGame(), board: [] }), false);
  eq(isValidState({ ...newGame(), turn: 'blue' }), false);
});

export function run(log) {
  let passed = 0;
  let failed = 0;
  for (const t of tests) {
    try {
      t.fn();
      passed++;
      log(`PASS  ${t.name}`, true);
    } catch (e) {
      failed++;
      log(`FAIL  ${t.name}\n      ${e.message}`, false);
    }
  }
  log(`\n${passed} passed, ${failed} failed`, failed === 0);
  return { passed, failed };
}
