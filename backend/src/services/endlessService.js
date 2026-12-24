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
// Two of them come in packs (lib/f1Pack.js): "driver" is about the league,
// "driver-f1" about real Formula 1 and "driver-mixed" about both. Each is a game
// of its own here, with its own round, best and table.
//
// One row per member and game in "GameEndless" with the round that is on. Today's
// answers are never drawn here, they would be given away.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { GAMES, dayOf } from "../lib/games.js";
import { HOLD_MS, bestStart } from "../lib/skillGames.js";
import { puzzleAfter, legalInPuzzle } from "../lib/chess.js";
import { PACKS, PACK_GAMES, f1Pools, mixedPools } from "../lib/f1Pack.js";
import { countryNameOf } from "../lib/raceCountries.js";
import { getBannedSet } from "../lib/members.js";
import {
  CHESS_POOL, answersOf, getGamePools, gameView, drawView, chessView, lightsView, billionView, membersByDiscord,
  markDrawing, settleStart, settleAnswer, closed, isOpen, inTime, todaysQuestions,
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

// "driver-f1" -> ["driver", "f1"]
const split = (id) => {
  const [game, pack = "nabs"] = id.split("-");
  return [game, pack];
};

let mixed = null; // { of, pools }: kept for as long as the league's pools are
export async function poolsFor(prisma, id) {
  const [game, pack] = split(id);
  if (game === "chess") return { chess: CHESS_POOL };
  if (game === "lights") return {};
  if (pack === "f1") return f1Pools();
  const nabs = await getGamePools(prisma);
  if (pack === "nabs") return nabs;
  if (mixed?.of !== nabs) mixed = { of: nabs, pools: mixedPools(nabs, answersOf("driver", nabs.driver.pool, Date.now())) };
  return mixed.pools;
}

// The names to pick from. Those of the league are on the page already.
export function optionsOf(id, pools) {
  const [game, pack] = split(id);
  if (pack === "nabs") return undefined;
  if (game === "driver") return { drivers: pools.driver.pool.map((d) => ({ id: d.id, name: d.name, country: d.country, team: d.team })) };
  const { billion } = f1Pools();
  return {
    everybody: billion.pool.map((d) => ({ id: d.id, name: d.name, country: d.country })),
    tracks: billion.tracks.map((t) => ({ ...t, countryName: countryNameOf(t.country) })),
  };
}

// What today's games are about. The two circuits are kept out of both games.
export async function todaysKeys(prisma, game) {
  // The questions of the day are drawn when somebody first asks for them.
  if (game === "billion") return todaysQuestions(prisma, (await getGamePools(prisma)).billion, dayOf());
  const rows = await prisma.$queryRawUnsafe(`SELECT "game","answer" FROM "GamePuzzle" WHERE "day" = ?`, dayOf());
  const of = game === "track" || game === "draw" ? ["track", "draw"] : [game];
  return rows.filter((r) => of.includes(r.game)).map((r) => r.answer);
}

// One that was not on for a while: two thirds of the pool come before a repeat.
async function drawNext(prisma, pools, id, recent) {
  const [game, pack] = split(id);
  const today = new Set(await todaysKeys(prisma, game));
  let all = game === "billion"
    ? [...pools.billion.bank.keys()].filter((k) => !today.has(k))
    : (pools[game].answers || answersOf(game, pools[game].pool, Date.now())).map((x) => x.id).filter((x) => !today.has(x));
  if (pack === "mixed") {
    // As often one as the other, however many there are of each. Questions take
    // turns; who the driver could be stays a surprise.
    const f1 = game === "billion" && recent.length ? !recent.at(-1).startsWith("f1:") : randomInt(2) === 1;
    const side = all.filter((x) => x.startsWith("f1:") === f1);
    if (side.length) all = side;
  }
  if (!all.length) throw fail(409, "There is nothing to play here right now.");
  // A mixed game remembers both sides, but only this one's count here.
  const own = new Set(all);
  const kept = recent.filter((x) => own.has(x)).slice(-Math.floor((all.length * 2) / 3));
  const others = recent.filter((x) => !own.has(x));
  const fresh = all.filter((x) => !kept.includes(x));
  const next = fresh[randomInt(fresh.length)];
  return { id: next, recent: [...others, ...kept, next] };
}

function viewOf(id, pools, { state, streak, best }) {
  const [game] = split(id);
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

export function isEndless(id) {
  const [game, pack] = split(id);
  if (!Object.hasOwn(GAMES, game)) return false;
  return id === game || (PACK_GAMES.includes(game) && pack !== "nabs" && PACKS.includes(pack) && id === `${game}-${pack}`);
}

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
  return { ...viewOf(game, pools, row), top, options: optionsOf(game, pools) };
}

// The next round. One that is still open stays, except a circuit to draw: that
// can be swapped for another. For Lights Out it is a start: { n, hold }.
export async function nextEndless(prisma, discordId, id) {
  const [pools, row] = await Promise.all([poolsFor(prisma, id), readRow(prisma, discordId, id)]);
  const [game] = split(id);
  const { state } = row;
  const n = state.n + 1;
  if (game === "lights") {
    const hold = randomInt(HOLD_MS[0], HOLD_MS[1] + 1);
    const before = state.guesses.map((a) => (a.at ? { lost: true } : a)).slice(-(STARTS_KEPT - 1));
    await saveRow(prisma, discordId, id, row, { ...row, state: { ...state, n, guesses: [...before, { at: Date.now(), hold }] } });
    return { n, hold };
  }
  if (game === "billion") {
    const last = state.guesses.at(-1);
    if (isOpen(last) && inTime(last) && pools.billion.bank.has(last.key)) return viewOf(id, pools, row);
    const before = closed(state.guesses);
    const again = !before.length || before.at(-1).missed;
    const { id: drawn, recent } = await drawNext(prisma, pools, id, state.recent);
    const guesses = [...(again ? [] : before), { key: drawn, at: Date.now(), wrong: [] }];
    return viewOf(id, pools, await saveRow(prisma, discordId, id, row, {
      ...row, streak: again ? 0 : row.streak, state: { n, run: again ? n : state.run, guesses, recent },
    }));
  }
  const open = viewOf(id, pools, row).state;
  if (open && !open.done && game !== "draw") return viewOf(id, pools, row);
  const { id: drawn, recent } = await drawNext(prisma, pools, id, state.recent);
  return viewOf(id, pools, await saveRow(prisma, discordId, id, row, { ...row, state: { n, answer: drawn, guesses: [], recent } }));
}

// A move in round `n`: { id } for a name (null gives a question up), { move },
// { points }, { ms }, or { giveUp: true }.
export async function playEndless(prisma, discordId, round, body) {
  const [pools, row] = await Promise.all([poolsFor(prisma, round), readRow(prisma, discordId, round)]);
  const [game] = split(round);
  const { state } = row;
  if (body.n !== state.n) throw fail(409, "That round is over. Reload the page to go on.");
  const save = async (next, streak, result) =>
    viewOf(round, pools, await saveRow(prisma, discordId, round, row, { state: { ...state, ...next }, streak, best: better(game, result, row.best) }));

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
  const now = viewOf(round, pools, row).state;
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
