// ---------------------------------------------------------------------------
// The endless mode of the games (/games?play=…&view=endless): round after
// round, for as long as somebody likes. The rules and the views are the daily
// games' (services/gamesService.js); what differs is where a round comes from
// and what it counts for: nothing on the leaderboard, only a member's own best.
//
//   driver, track, chess   solved in a row
//   billion                right answers in a row, one question at a time
//   draw                   the best percentage
//   lights                 the quickest start
//
// One row per member and game in "GameEndless" with the round that is on. Today's
// answers are never drawn here, they would be given away.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { GAMES, dayOf } from "../lib/games.js";
import { HOLD_MS, bestStart } from "../lib/skillGames.js";
import { puzzleAfter, legalInPuzzle } from "../lib/chess.js";
import { getBannedSet } from "../lib/members.js";
import {
  CHESS_POOL, answersOf, getGamePools, gameView, drawView, chessView, lightsView, billionView, membersByDiscord,
  markDrawing, settleStart, settleAnswer, closed, isOpen, inTime,
} from "./gamesService.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const STARTS_KEPT = 10;
const TOP = 10;
// Lower is better for a time, higher for everything else.
const better = (game, a, b) => (b == null ? a : a == null ? b : game === "lights" ? Math.min(a, b) : Math.max(a, b));

export async function ensureEndlessTable(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GameEndless" (
    "discordId" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "streak" INTEGER NOT NULL DEFAULT 0,
    "best" INTEGER,
    PRIMARY KEY ("discordId", "game")
  )`);
}

// `state`: { n, guesses, recent, answer?, over?, run? }. `n` counts the rounds,
// `run` is the round a run of questions began with.
async function readRow(prisma, discordId, game) {
  const rows = discordId
    ? await prisma.$queryRawUnsafe(`SELECT "state","streak","best" FROM "GameEndless" WHERE "discordId" = ? AND "game" = ?`, discordId, game)
    : [];
  if (!rows[0]) return { raw: null, state: { n: 0, guesses: [], recent: [] }, streak: 0, best: null };
  return { raw: rows[0].state, state: JSON.parse(rows[0].state), streak: Number(rows[0].streak), best: rows[0].best == null ? null : Number(rows[0].best) };
}

// Only onto the state that was read, so two taps at once count once.
async function saveRow(prisma, discordId, game, row, next) {
  const state = JSON.stringify(next.state);
  const wrote = row.raw
    ? await prisma.$executeRawUnsafe(
        `UPDATE "GameEndless" SET "state" = ?, "streak" = ?, "best" = ? WHERE "discordId" = ? AND "game" = ? AND "state" = ?`,
        state, next.streak, next.best, discordId, game, row.raw
      )
    : await prisma.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "GameEndless" ("state","streak","best","discordId","game") VALUES (?,?,?,?,?)`,
        state, next.streak, next.best, discordId, game
      );
  if (!Number(wrote)) throw fail(409, "That was two at once. Try again.");
  return next;
}

const poolsFor = async (prisma, game) => (game === "chess" ? { chess: CHESS_POOL } : game === "lights" ? {} : getGamePools(prisma));

// What today's games are about. The two circuits are kept out of both games.
async function todaysKeys(prisma, game) {
  const rows = await prisma.$queryRawUnsafe(`SELECT "game","answer" FROM "GamePuzzle" WHERE "day" = ?`, dayOf());
  const of = game === "track" || game === "draw" ? ["track", "draw"] : [game];
  return rows.filter((r) => of.includes(r.game)).flatMap((r) => (r.game === "billion" ? JSON.parse(r.answer) : [r.answer]));
}

// One that was not on for a while: two thirds of the pool come before a repeat.
async function drawNext(prisma, pools, game, recent) {
  const today = new Set(await todaysKeys(prisma, game));
  const all = game === "billion"
    ? [...pools.billion.bank.keys()].filter((k) => !today.has(k))
    : answersOf(game, pools[game].pool, Date.now()).map((x) => x.id).filter((id) => !today.has(id));
  if (!all.length) throw fail(409, "There is nothing to play here right now.");
  const kept = recent.slice(-Math.floor((all.length * 2) / 3));
  const fresh = all.filter((id) => !kept.includes(id));
  const id = fresh[randomInt(fresh.length)];
  return { id, recent: [...kept, id] };
}

function viewOf(game, pools, { state, streak, best }) {
  let view = null;
  if (game === "lights") view = { ...lightsView(state), tries: null, done: false };
  else if (game === "billion") {
    view = { ...billionView(pools.billion, state), tries: null, done: false };
    // Time that ran out without a word ends the run as well.
    view.lost = view.rounds.length > 0 && !view.rounds.at(-1).points;
    streak = view.lost ? 0 : view.rounds.length;
  } else {
    const answer = state.answer && pools[game].find(state.answer);
    if (answer) view = game === "chess" ? chessView(answer, state) : game === "draw" ? drawView(answer, state) : gameView(game, pools, answer, state);
  }
  return { n: state.n, run: state.run ?? 0, state: view, streak, best };
}

export const isEndless = (game) => Object.hasOwn(GAMES, game);

export async function getEndless(prisma, discordId, game) {
  const [pools, row, rows, banned] = await Promise.all([
    poolsFor(prisma, game),
    readRow(prisma, discordId, game),
    prisma.$queryRawUnsafe(
      `SELECT "discordId","best" FROM "GameEndless" WHERE "game" = ? AND "best" > 0 ORDER BY "best" ${game === "lights" ? "ASC" : "DESC"}`, game
    ),
    getBannedSet(prisma),
  ]);
  const shown = rows.filter((r) => !banned.has(r.discordId)).slice(0, TOP);
  const members = await membersByDiscord(prisma, shown.map((r) => r.discordId));
  const top = shown.map((r) => ({
    ...(members.get(r.discordId) || { name: "Member", photoUrl: null, handle: null }), value: Number(r.best), me: r.discordId === discordId,
  }));
  return { ...viewOf(game, pools, row), top };
}

// The next round. One that is still open stays, except a circuit to draw: that
// can be swapped for another. For Lights Out it is a start: { n, hold }.
export async function nextEndless(prisma, discordId, game) {
  const [pools, row] = await Promise.all([poolsFor(prisma, game), readRow(prisma, discordId, game)]);
  const { state } = row;
  const n = state.n + 1;
  if (game === "lights") {
    const hold = randomInt(HOLD_MS[0], HOLD_MS[1] + 1);
    const before = state.guesses.map((a) => (a.at ? { lost: true } : a)).slice(-(STARTS_KEPT - 1));
    await saveRow(prisma, discordId, game, row, { ...row, state: { ...state, n, guesses: [...before, { at: Date.now(), hold }] } });
    return { n, hold };
  }
  if (game === "billion") {
    const last = state.guesses.at(-1);
    if (isOpen(last) && inTime(last) && pools.billion.bank.has(last.key)) return viewOf(game, pools, row);
    const before = closed(state.guesses);
    const again = !before.length || before.at(-1).missed;
    const { id, recent } = await drawNext(prisma, pools, game, state.recent);
    const guesses = [...(again ? [] : before), { key: id, at: Date.now(), wrong: [] }];
    return viewOf(game, pools, await saveRow(prisma, discordId, game, row, {
      ...row, streak: again ? 0 : row.streak, state: { n, run: again ? n : state.run, guesses, recent },
    }));
  }
  const open = viewOf(game, pools, row).state;
  if (open && !open.done && game !== "draw") return viewOf(game, pools, row);
  const { id, recent } = await drawNext(prisma, pools, game, state.recent);
  return viewOf(game, pools, await saveRow(prisma, discordId, game, row, { ...row, state: { n, answer: id, guesses: [], recent } }));
}

// A move in round `n`: { id } for a name (null gives a question up), { move },
// { points }, { ms }, or { giveUp: true }.
export async function playEndless(prisma, discordId, game, body) {
  const [pools, row] = await Promise.all([poolsFor(prisma, game), readRow(prisma, discordId, game)]);
  const { state } = row;
  if (body.n !== state.n) throw fail(409, "That round is over. Reload the page to go on.");
  const save = async (next, streak, result) =>
    viewOf(game, pools, await saveRow(prisma, discordId, game, row, { state: { ...state, ...next }, streak, best: better(game, result, row.best) }));

  if (game === "lights") {
    const guesses = settleStart(state.guesses, body.ms);
    return save({ guesses }, 0, bestStart(guesses.slice(-1)));
  }
  if (game === "billion") {
    const guesses = settleAnswer(pools.billion, state.guesses, body.id ?? null);
    const streak = guesses.at(-1).missed ? 0 : guesses.filter((r) => r.points).length;
    return save({ guesses }, streak, streak || null);
  }

  const answer = state.answer && pools[game].find(state.answer);
  const now = viewOf(game, pools, row).state;
  if (!answer || now.done) throw fail(409, "That round is over. Go on to the next one.");
  if (game === "draw") {
    const own = markDrawing(answer, body.points);
    return save({ guesses: [own] }, 0, own.pct);
  }
  if (body.giveUp) return save({ over: true }, 0, null);
  let guesses;
  let solved;
  let over;
  if (game === "chess") {
    if (!legalInPuzzle(now, body.move)) throw fail(400, "That move is not allowed.");
    if (now.wrong.some((w) => w.move === body.move)) throw fail(400, "You already tried that one.");
    guesses = [...state.guesses, body.move];
    ({ solved, done: over } = puzzleAfter(answer, guesses));
  } else {
    const guess = pools[game].find(String(body.id || ""));
    if (!guess) throw fail(400, "Pick a name from the list.");
    if (state.guesses.some((id) => pools[game].find(id) === guess)) throw fail(400, "You already guessed that one.");
    guesses = [...state.guesses, guess.id];
    solved = guess === answer;
    over = solved || guesses.length >= GAMES[game].tries;
  }
  const streak = solved ? row.streak + 1 : over ? 0 : row.streak;
  return save({ guesses, solved }, streak, solved ? streak : null);
}
