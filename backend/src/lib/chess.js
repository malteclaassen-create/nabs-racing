// ---------------------------------------------------------------------------
// Chess on /games, without a database: the daily puzzle, and the rules of a
// game between two members on top of chess.js (moves, clocks, how it ends).
// Storing them is services/gamesService.js (puzzle) and services/chessService.js.
//
// A move is written "e2e4", or "e7e8q" with what the pawn becomes.
// ---------------------------------------------------------------------------
import { Chess } from "chess.js";

export const isMove = (m) => typeof m === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m);

// Plays it, or null when the rules do not allow it.
function play(board, m) {
  try {
    return board.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
  } catch {
    return null;
  }
}

// --- the daily puzzle ---------------------------------------------------------

export const PUZZLE_WRONG_MAX = 3;
const PUZZLE_POINTS = [10, 6, 3];

// Where the puzzle stands after the member's moves, right and wrong ones in
// order. The other side answers each right move by itself. A mate the puzzle did
// not think of is as good as its own. `over`: it was given up.
export function puzzleAfter(puzzle, tried, over = false) {
  const board = new Chess(puzzle.fen);
  const side = board.turn() === "w" ? "white" : "black";
  const line = []; // what was played on the board
  const wrong = [];
  let last = puzzle.last;
  let at = 0;
  let solved = false;
  for (const m of tried) {
    const move = play(board, m);
    if (!move) continue;
    const mate = board.isCheckmate();
    if (m !== puzzle.moves[at] && !mate) {
      wrong.push({ move: m, san: move.san, after: line.length });
      board.undo();
      continue;
    }
    line.push(move.san);
    last = m;
    at += 1;
    if (mate || at >= puzzle.moves.length) {
      solved = true;
      break;
    }
    last = puzzle.moves[at];
    line.push(play(board, last).san);
    at += 1;
  }
  const done = solved || !!over || wrong.length >= PUZZLE_WRONG_MAX;
  let solution = null;
  if (done) {
    const own = new Chess(puzzle.fen);
    solution = puzzle.moves.map((m) => play(own, m).san);
  }
  return {
    fen: board.fen(),
    last: last.slice(0, 4),
    side,
    line,
    wrong,
    left: PUZZLE_WRONG_MAX - wrong.length,
    toFind: Math.ceil(puzzle.moves.length / 2),
    found: Math.ceil(line.length / 2),
    mate: puzzle.mate,
    done,
    solved,
    points: solved ? PUZZLE_POINTS[wrong.length] ?? 0 : 0,
    solution,
  };
}

export const legalInPuzzle = (state, m) => isMove(m) && !!play(new Chess(state.fen), m);
// Only in the position on the board: what was wrong a move ago can be right now.
export const triedInPuzzle = (state, m) => state.wrong.some((w) => w.move === m && w.after === state.line.length);

// --- a game between two members -------------------------------------------------

const MIN = 60_000;
const DAY = 86_400_000;
// `each` is the time for every single move, `base` + `inc` a clock for all of them.
export const CLOCKS = {
  d1: { label: "1 day a move", each: DAY },
  d3: { label: "3 days a move", each: 3 * DAY },
  r10: { label: "10 min + 5 s", base: 10 * MIN, inc: 5000 },
  b5: { label: "5 min + 3 s", base: 5 * MIN, inc: 3000 },
  b3: { label: "3 min + 2 s", base: 3 * MIN, inc: 2000 },
};
export const isLive = (clock) => !!CLOCKS[clock]?.base;
// Until both have made their first move nothing is lost: somebody who does not
// turn up only makes the game go away.
export const START_MS = 3 * MIN;
// How long a challenge waits for an answer.
export const openFor = (clock) => (isLive(clock) ? 15 * MIN : 7 * DAY);

export const turnOf = (game) => (game.moves.length % 2 ? "black" : "white");
export const otherSide = (side) => (side === "white" ? "black" : "white");

function boardOf(moves) {
  const board = new Chess();
  for (const m of moves) play(board, m);
  return board;
}

// What both clocks say at that moment, in milliseconds.
export function clocksAt(game, now) {
  const { each } = CLOCKS[game.clock];
  const turn = turnOf(game);
  const gone = game.status === "active" ? Math.max(0, now - game.turnAt) : 0;
  if (each) return { white: null, black: null, [turn]: game.status === "active" ? Math.max(0, each - gone) : null };
  const out = { white: game.whiteMs, black: game.blackMs };
  if (game.moves.length >= 2) out[turn] = Math.max(0, out[turn] - gone);
  return out;
}

// When the side to move runs out of time.
export function deadlineOf(game) {
  if (game.status !== "active") return null;
  const { each } = CLOCKS[game.clock];
  if (each) return game.turnAt + each;
  if (game.moves.length < 2) return game.turnAt + START_MS;
  return game.turnAt + (turnOf(game) === "white" ? game.whiteMs : game.blackMs);
}

const over = (game, result, reason) => ({ ...game, status: "done", result, reason, drawBy: null });

// The game as time alone leaves it: the same one while there is some left.
export function settle(game, now) {
  if (game.status === "open") return now - game.createdAt > openFor(game.clock) ? { ...game, status: "gone", reason: "unanswered" } : game;
  if (game.status !== "active" || now < deadlineOf(game)) return game;
  if (game.moves.length < 2) return { ...game, status: "gone", reason: "nostart", drawBy: null };
  const loser = turnOf(game);
  const spent = isLive(game.clock) ? { ...game, [`${loser}Ms`]: 0 } : game;
  // Nobody wins on time with nothing but a king.
  const mine = boardOf(game.moves).board().flat().filter((p) => p && p.color === otherSide(loser)[0]);
  return mine.length === 1 ? over(spent, "draw", "timeout-king") : over(spent, otherSide(loser), "timeout");
}

// The game after a move, or null when the rules do not allow it. The clock has
// been looked at before (settle).
export function moved(game, m, now) {
  const board = boardOf(game.moves);
  const side = turnOf(game);
  if (!play(board, m)) return null;
  const next = { ...game, moves: [...game.moves, m], turnAt: now };
  if (isLive(game.clock) && game.moves.length >= 2) next[`${side}Ms`] = clocksAt(game, now)[side] + CLOCKS[game.clock].inc;
  // An offer stands until the other side moves instead of answering.
  if (game.drawBy !== side) next.drawBy = null;
  if (board.isCheckmate()) return over(next, side, "mate");
  if (board.isStalemate()) return over(next, "draw", "stalemate");
  if (board.isInsufficientMaterial()) return over(next, "draw", "material");
  if (board.isThreefoldRepetition()) return over(next, "draw", "repetition");
  if (board.isDraw()) return over(next, "draw", "fifty");
  return next;
}

export function resigned(game, side) {
  // Before both have moved it is not a game yet.
  return game.moves.length < 2 ? { ...game, status: "gone", reason: "nostart", drawBy: null } : over(game, otherSide(side), "resign");
}
export const agreedDraw = (game) => over(game, "draw", "agreed");

export function positionOf(moves) {
  const board = boardOf(moves);
  return { fen: board.fen(), last: moves.at(-1)?.slice(0, 4) ?? null, sans: board.history() };
}
