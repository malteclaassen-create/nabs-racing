// ---------------------------------------------------------------------------
// The games page (/games): Wordle, trivia, guess the track, guess the driver,
// higher or lower and start lights.
//
// Every game is an engine with the same four parts (see wordle.js):
//   prepare(seed, data)          the puzzle, built from a seed
//   checkMove(puzzle, moves, m)  a move cleaned up, or a GameError
//   state(puzzle, moves)         { done, won, score, view } — `view` is all
//                                the page gets: no answer until it is over
//
// and is played in one of three ways, told apart by the puzzle's key:
//   daily:YYYY-MM-DD   the same puzzle for everybody that day (Berlin time);
//                      a signed-in member's go is kept and goes on the board
//   practice:<token>   a fresh one whenever you like, nothing kept
//   duel:<id>          a 1v1 against another member, see the duel functions
//
// A member's moves are kept here and only ever added to, one per request, with
// the time each took measured here, so the board cannot be talked into a
// better score. A visitor who is not signed in plays the daily or a practice
// round with their moves held by the page and replayed here on each request.
// ---------------------------------------------------------------------------
import { wordle } from "./wordle.js";
import { trivia } from "./trivia.js";
import { guessTrack } from "./guessTrack.js";
import { guessDriver } from "./guessDriver.js";
import { higherLower } from "./higherLower.js";
import { lights } from "./lights.js";
import { getLeagueData } from "./leagueData.js";
import { GameError } from "./errors.js";
import * as store from "./store.js";

export { GameError };

export const GAMES = { wordle, trivia, track: guessTrack, driver: guessDriver, hilo: higherLower, lights };

export function engineFor(game) {
  const e = GAMES[game];
  if (!e) throw new GameError("No such game", 404);
  return e;
}

// --- days -----------------------------------------------------------------------

const DAY_FMT = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" });

export function dayOf(now = Date.now()) {
  return DAY_FMT.format(new Date(now)); // YYYY-MM-DD
}

export function dailyKey(now = Date.now()) {
  return `daily:${dayOf(now)}`;
}

// Today's key and yesterday's (someone who started just before midnight may
// finish what they started).
function openDailyKeys(now = Date.now()) {
  return [dailyKey(now), dailyKey(now - 24 * 3600 * 1000)];
}

export function parseKey(key) {
  const k = String(key || "");
  let m = k.match(/^daily:(\d{4}-\d{2}-\d{2})$/);
  if (m) return { mode: "daily", day: m[1], key: k };
  m = k.match(/^practice:([a-z0-9]{6,20})$/);
  if (m) return { mode: "practice", key: k };
  m = k.match(/^duel:([a-z0-9]{6})$/);
  if (m) return { mode: "duel", duelId: m[1], key: k };
  return null;
}

// --- puzzles ----------------------------------------------------------------------

async function dataFor(prisma, engine) {
  return engine.needsData ? getLeagueData(prisma) : null;
}

// The puzzle behind a key. Daily and duel puzzles are kept once built;
// practice ones are rebuilt from their key each time.
export async function puzzleFor(prisma, engine, parsed) {
  if (parsed.mode === "practice") return engine.prepare(parsed.key, await dataFor(prisma, engine));
  const stored = await store.readPuzzle(prisma, engine.id, parsed.key);
  if (stored) return stored;
  const built = engine.prepare(parsed.key, await dataFor(prisma, engine));
  return store.savePuzzle(prisma, engine.id, parsed.key, built);
}

// --- playing --------------------------------------------------------------------

function cleanClientMs(ms, engine) {
  const n = Math.round(Number(ms));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, engine.timed ? 60_000 : 30 * 60_000);
}

function outcome(engine, puzzle, moves) {
  const s = engine.state(puzzle, moves);
  return { done: s.done, won: s.won, score: s.score, view: s.view, moves: moves.length };
}

async function duelGate(prisma, parsed, user, now) {
  if (!user?.discordId) throw new GameError("Sign in with Discord to play a duel", 401);
  const duel = await store.readDuel(prisma, parsed.duelId);
  if (!duel) throw new GameError("That duel does not exist", 404);
  if (duel.hostId !== user.discordId && duel.guestId !== user.discordId) throw new GameError("This duel is between two other drivers", 403);
  if (duel.status !== "live" || !duel.startAt) throw new GameError("Waiting for somebody to take the duel on", 409);
  if (now < duel.startAt) throw new GameError("Not yet: the duel has not started", 409);
  return duel;
}

// Open a puzzle and/or play on. `moves` is the page's list of moves so far
// (for a member only the next one after what is kept here counts).
export async function play(prisma, { game, key, moves = [], user = null, now = Date.now() }) {
  const engine = engineFor(game);
  let parsed = key ? parseKey(key) : { mode: "daily", key: dailyKey(now) };
  if (!parsed) throw new GameError("Unknown puzzle");
  if (parsed.mode === "daily" && !openDailyKeys(now).includes(parsed.key)) {
    throw new GameError("That day's puzzle is closed", 410);
  }
  if (parsed.mode === "duel") await duelGate(prisma, parsed, user, now);

  const puzzle = await puzzleFor(prisma, engine, parsed);
  const incoming = Array.isArray(moves) ? moves.slice(0, engine.maxMoves) : [];
  const kept = user?.discordId && parsed.mode !== "practice";

  if (!kept) {
    // Replay what the page holds; the last move is the new one.
    const done = [];
    for (const raw of incoming) {
      if (engine.state(puzzle, done).done) break;
      const m = engine.checkMove(puzzle, done, raw);
      done.push({ ...m, ms: cleanClientMs(raw?.ms, engine) });
    }
    return { game: engine.id, key: parsed.key, mode: parsed.mode, saved: false, ...outcome(engine, puzzle, done) };
  }

  const rec = (await store.readPlay(prisma, user.discordId, engine.id, parsed.key)) || (await store.startPlay(prisma, user.discordId, engine.id, parsed.key, now));
  let current = rec.moves;
  if (incoming.length > current.length && !engine.state(puzzle, current).done) {
    const raw = incoming[current.length];
    const m = engine.checkMove(puzzle, current, raw);
    const next = [...current, { ...m, ms: Math.max(0, now - rec.lastAt) }];
    const s = engine.state(puzzle, next);
    const ok = await store.savePlay(prisma, rec, { moves: next, score: s.score, won: s.won, done: s.done, now }, current.length);
    if (ok) current = next;
    else current = (await store.readPlay(prisma, user.discordId, engine.id, parsed.key)).moves;
  }
  const out = outcome(engine, puzzle, current);
  // A timed game's clock runs here: a page opened again mid-question picks it
  // up where it stands instead of starting the question over.
  if (engine.timed && !out.done) {
    const fresh = await store.readPlay(prisma, user.discordId, engine.id, parsed.key);
    out.elapsedMs = Math.max(0, now - (fresh?.lastAt ?? now));
  }
  return { game: engine.id, key: parsed.key, mode: parsed.mode, saved: true, ...out };
}

// --- names ----------------------------------------------------------------------

// Who a Discord id is on the site: their driver name and picture where they
// have a driver, else their Discord name.
export async function namesFor(prisma, ids) {
  const list = [...new Set(ids.filter(Boolean))];
  const out = new Map();
  if (!list.length) return out;
  const [members, drivers] = await Promise.all([
    prisma.memberAccount.findMany({ where: { discordId: { in: list } } }),
    prisma.driver.findMany({
      where: { discordUserId: { in: list } },
      include: { season: { select: { number: true } } },
    }),
  ]);
  for (const m of members) out.set(m.discordId, { name: m.displayName || m.username, avatar: m.avatarUrl || null });
  const newest = new Map();
  for (const d of drivers) {
    const prev = newest.get(d.discordUserId);
    if (!prev || (d.season?.number ?? 0) > (prev.season?.number ?? 0)) newest.set(d.discordUserId, d);
  }
  for (const [id, d] of newest) {
    out.set(id, { name: d.name, avatar: d.photoUrl || d.discordAvatar || out.get(id)?.avatar || null, driverId: d.id });
  }
  for (const id of list) if (!out.has(id)) out.set(id, { name: "Member", avatar: null });
  return out;
}

// --- boards -----------------------------------------------------------------------

export async function leaderboard(prisma, game, { user = null, now = Date.now() } = {}) {
  const engine = engineFor(game);
  const key = dailyKey(now);
  const weekFrom = dailyKey(now - 6 * 24 * 3600 * 1000);
  const [today, week] = await Promise.all([store.dailyBoard(prisma, engine.id, key), store.totalsBoard(prisma, engine.id, weekFrom)]);
  const names = await namesFor(prisma, [...today.map((p) => p.discordId), ...week.map((p) => p.discordId)]);
  const me = user?.discordId ? await myStats(prisma, user.discordId, engine.id, now) : null;
  return {
    game: engine.id,
    day: dayOf(now),
    today: today.map((p) => ({ ...names.get(p.discordId), you: p.discordId === user?.discordId, score: p.score, won: p.won, moves: p.moves.length, totalMs: p.totalMs })),
    week: week.map((p) => ({ ...names.get(p.discordId), you: p.discordId === user?.discordId, points: p.points, played: p.played, wins: p.wins })),
    me,
  };
}

// Days played, days won and the run of days in a row up to today (or
// yesterday, while today's is still to play).
export async function myStats(prisma, discordId, game, now = Date.now()) {
  const keys = await store.myDailyKeys(prisma, discordId, game);
  const set = new Set(keys.map((k) => k.key));
  let streak = 0;
  let t = now;
  if (!set.has(dailyKey(t))) t -= 24 * 3600 * 1000;
  while (set.has(dailyKey(t))) {
    streak++;
    t -= 24 * 3600 * 1000;
  }
  return { played: keys.length, wins: keys.filter((k) => k.won).length, streak, best: keys.reduce((b, k) => Math.max(b, k.score), 0) };
}

// --- duels --------------------------------------------------------------------------

// How long after one side takes the duel on it starts: long enough for the
// other side's page to notice and count down.
export const DUEL_LEAD_MS = 5_000;
// Open challenges older than this drop off the list.
const OPEN_FOR_MS = 24 * 3600 * 1000;

export async function createDuel(prisma, { game, user, now = Date.now() }) {
  if (!user?.discordId) throw new GameError("Sign in with Discord to start a duel", 401);
  const engine = engineFor(game);
  const duel = await store.createDuel(prisma, { game: engine.id, hostId: user.discordId, now });
  // Build the puzzle now, so a missing data problem shows before anyone joins.
  try {
    await puzzleFor(prisma, engine, { mode: "duel", key: `duel:${duel.id}`, duelId: duel.id });
  } catch (e) {
    await store.deleteOpenDuel(prisma, duel.id, user.discordId);
    throw e;
  }
  return duelView(prisma, duel.id, user, now);
}

export async function joinDuel(prisma, { id, user, now = Date.now() }) {
  if (!user?.discordId) throw new GameError("Sign in with Discord to take the duel on", 401);
  const duel = await store.readDuel(prisma, id);
  if (!duel) throw new GameError("That duel does not exist", 404);
  if (duel.hostId === user.discordId) throw new GameError("You can't duel yourself. Send the link to somebody");
  if (duel.guestId === user.discordId) return duelView(prisma, id, user, now);
  if (!(await store.joinDuel(prisma, id, user.discordId, now + DUEL_LEAD_MS))) throw new GameError("Somebody else took this duel on first", 409);
  return duelView(prisma, id, user, now);
}

export async function cancelDuel(prisma, { id, user }) {
  if (!user?.discordId) throw new GameError("Sign in first", 401);
  if (!(await store.deleteOpenDuel(prisma, id, user.discordId))) throw new GameError("Only an open duel of your own can be called off", 409);
  return { ok: true };
}

export async function rematch(prisma, { id, user, now = Date.now() }) {
  if (!user?.discordId) throw new GameError("Sign in first", 401);
  const duel = await store.readDuel(prisma, id);
  if (!duel) throw new GameError("That duel does not exist", 404);
  if (duel.hostId !== user.discordId && duel.guestId !== user.discordId) throw new GameError("This duel is between two other drivers", 403);
  if (duel.rematchId) return duelView(prisma, duel.rematchId, user, now);
  const next = await createDuel(prisma, { game: duel.game, user, now });
  if (!(await store.setRematch(prisma, duel.id, next.id))) {
    // The other side asked at the same moment: theirs stands.
    await store.deleteOpenDuel(prisma, next.id, user.discordId);
    const again = await store.readDuel(prisma, id);
    return duelView(prisma, again.rematchId, user, now);
  }
  return next;
}

function sideOf(play) {
  return play
    ? { moves: play.moves.length, score: play.score, done: play.done, won: play.won, totalMs: play.totalMs }
    : { moves: 0, score: 0, done: false, won: false, totalMs: 0 };
}

// Who won once both are done: more points, then the quicker overall. Neither
// scoring at all (nobody solved it) is a draw: being quicker at not finding
// the answer wins nothing.
export function duelResult(a, b) {
  if (!a.done || !b.done) return null;
  if (a.score !== b.score) return a.score > b.score ? "host" : "guest";
  if (a.score === 0) return "draw";
  if (a.totalMs !== b.totalMs) return a.totalMs < b.totalMs ? "host" : "guest";
  return "draw";
}

export async function duelView(prisma, id, user, now = Date.now()) {
  const duel = await store.readDuel(prisma, id);
  if (!duel) throw new GameError("That duel does not exist", 404);
  const plays = await store.playsFor(prisma, duel.game, `duel:${duel.id}`);
  const byId = new Map(plays.map((p) => [p.discordId, p]));
  const names = await namesFor(prisma, [duel.hostId, duel.guestId]);
  const host = { ...names.get(duel.hostId), ...sideOf(byId.get(duel.hostId)) };
  const guest = duel.guestId ? { ...names.get(duel.guestId), ...sideOf(byId.get(duel.guestId)) } : null;
  const me = user?.discordId === duel.hostId ? "host" : user?.discordId && user.discordId === duel.guestId ? "guest" : null;
  return {
    id: duel.id,
    game: duel.game,
    key: `duel:${duel.id}`,
    status: duel.status,
    startAt: duel.startAt,
    now,
    createdAt: duel.createdAt,
    rematchId: duel.rematchId,
    host,
    guest,
    you: me,
    result: guest ? duelResult(host, guest) : null,
  };
}

export async function duelLobby(prisma, { user = null, now = Date.now() } = {}) {
  const open = (await store.openDuels(prisma, now - OPEN_FOR_MS)).filter((d) => d.hostId !== user?.discordId);
  const mine = user?.discordId ? await store.myDuels(prisma, user.discordId) : [];
  const names = await namesFor(prisma, [...open.map((d) => d.hostId), ...mine.flatMap((d) => [d.hostId, d.guestId])]);
  const views = await Promise.all(mine.map((d) => duelView(prisma, d.id, user, now)));
  return {
    open: open.map((d) => ({ id: d.id, game: d.game, createdAt: d.createdAt, host: names.get(d.hostId) })),
    mine: views,
  };
}
