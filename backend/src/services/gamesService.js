// ---------------------------------------------------------------------------
// The daily games (/games): who and what can be guessed, today's answers, and
// the members' plays. The rules themselves are in lib/games.js.
//
// The answer never leaves the server before the game is over: a guess is sent
// in, the comparison comes back. Today's answer is drawn once, at the first
// visit of the day, and kept in "GamePuzzle", so a result saved in between
// cannot change it. Every game a member plays is one row in "GamePlay" with
// the guesses in order; the comparisons are worked out when it is read.
//
// The two games of skill keep their row the same way. Lights Out: every start
// is written down BEFORE the lights come on, so reloading the page after a bad
// one costs the start. The time itself is measured in the browser, it cannot be
// anywhere else; the server only checks that enough time has passed. Draw the
// Track: the line is sent in and measured here, and the circuit's shape comes
// back with the score.
//
// Only public seasons count, for admins too: the pool is the same for all.
// Both tables are raw-SQL managed (ensureGameTables, called from
// ensureAppSchema) and mirrored by a migration.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { OUTLINES } from "../lib/outlines.js";
import {
  GAMES, dayOf, shiftDay, weekStart, nextPuzzleAt, pointsFor, compareDrivers, compareTracks, continentOf,
  shownFraction, partialPath, rankPlays, streakOf,
} from "../lib/games.js";
import {
  LIGHTS_MS, HOLD_MS, JUMP_MS, bestStart, startPoints, drawPoints, pathPoints, cleanDrawing, scoreDrawing,
  startMark, padOf,
} from "../lib/skillGames.js";
import {
  QUESTIONS, ANSWER_MS, LATE_MS, WRONG_MAX, rarityOf, tierName, billionPoints, buildQuestions, drawQuestions,
} from "../lib/billion.js";
import { puzzleAfter, legalInPuzzle, triedInPuzzle } from "../lib/chess.js";
import { getPrivateSeasonIds } from "./seasonService.js";
import { getCardRatings } from "./cardRatingService.js";
import { withClassifiedPositions } from "./penalisedResults.js";
import { dbListSeries, seasonSeriesMap } from "../lib/series.js";
import { getPersonGroups, getNameOverrides, getIdentityOverrides } from "../lib/persons.js";
import { readScoringSprintParents } from "../lib/sprintRaces.js";
import { readDivisionChildIds } from "../lib/divisions.js";
import { trackKeyFor, displayNameFor } from "../lib/trackKeys.js";
import { countryNameOf, staticCountryFor } from "../lib/raceCountries.js";
import { personPhotoFor } from "../lib/cardPhoto.js";
import { driverHandle } from "../lib/driverHandles.js";
import { getBannedSet } from "../lib/members.js";

// The outlines the site draws, cut from frontend/src/data/circuits.js by
// scripts/export-circuit-outlines.mjs. With `start`, the lap begins at the start
// line and runs the racing direction.

// The chess puzzles (scripts/build-chess-puzzles.mjs), from Lichess.
const CHESS = JSON.parse(readFileSync(new URL("../data/chessPuzzles.json", import.meta.url), "utf8"));
const CHESS_BY_ID = new Map(CHESS.map((p) => [p.id, p]));
export const CHESS_POOL = { pool: CHESS, find: (id) => CHESS_BY_ID.get(id) };

// A driver can be guessed from 5 starts on. To be the answer they need 15, a
// flag and a rating, and a race within the last year or so.
const GUESS_STARTS = 5;
const ANSWER_STARTS = 15;
const ANSWER_RECENT_MS = 400 * 86_400_000;
// Nothing to remember about their shape, so nobody is asked to draw them. Nor a
// circuit whose start line is not known.
const OVALS = new Set(["Daytona", "Talladega"]);
// How long an answer is not drawn again.
const REPEAT_DAYS = { driver: 30, track: 20, draw: 20, chess: 365 };

export async function ensureGameTables(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GamePuzzle" (
    "day" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    PRIMARY KEY ("day", "game")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GamePlay" (
    "discordId" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "guesses" TEXT NOT NULL,
    "solved" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 0,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "finishedAt" DATETIME,
    PRIMARY KEY ("discordId", "game", "day")
  )`);
}

const startOf = (id) => (OUTLINES[id].start ? startMark(OUTLINES[id].path) : null);

const fail = (status, message) => Object.assign(new Error(message), { status });

// --- the pools ------------------------------------------------------------------

const normTeam = (s) =>
  String(s || "").toLowerCase().normalize("NFD").replace(/[^a-z0-9]/g, "");

// Walks every result of the league (seconds, not milliseconds), so the answer
// is kept. Once it is old it is still handed out while a new one is read, so
// only the first visitor after a restart ever waits.
const CACHE_MS = 30 * 60_000;
let cache = null; // { at, promise }
let refreshing = false;
export function getGamePools(prisma) {
  if (!cache) {
    const entry = { at: Date.now(), promise: buildPools(prisma) };
    cache = entry;
    entry.promise.catch(() => {
      if (cache === entry) cache = null;
    });
  } else if (!refreshing && Date.now() - cache.at > CACHE_MS) {
    refreshing = true;
    buildPools(prisma)
      .then((pools) => (cache = { at: Date.now(), promise: Promise.resolve(pools) }))
      .catch((e) => console.error("games: pools not refreshed:", e?.message || e))
      .finally(() => (refreshing = false));
  }
  return cache.promise;
}

async function buildPools(prisma) {
  const [privateIds, bySeries, series, seasons] = await Promise.all([
    getPrivateSeasonIds(prisma),
    seasonSeriesMap(prisma),
    dbListSeries(prisma),
    prisma.season.findMany({ select: { id: true, name: true, number: true } }),
  ]);
  const shownSeries = new Set(series.map((s) => s.id));
  const seasonIds = seasons
    .map((s) => s.id)
    .filter((id) => !privateIds.has(id) && (bySeries.size === 0 || shownSeries.has(bySeries.get(id))));

  const races = await prisma.race.findMany({
    where: { isCompleted: true, seasonId: { in: seasonIds } },
    select: { id: true, seasonId: true, track: true, country: true, date: true, isSpecialEvent: true },
  });
  // Sprints and Division 2 races sit on rows of their own, flagged special.
  // They are races; the other special rows are not championship rounds.
  const childIds = races.filter((r) => r.isSpecialEvent).map((r) => r.id);
  const [sprints, div2] = await Promise.all([
    readScoringSprintParents(prisma, childIds),
    readDivisionChildIds(prisma, childIds),
  ]);
  const counted = races.filter((r) => !r.isSpecialEvent || sprints.has(r.id) || div2.has(r.id));
  const raceById = new Map(counted.map((r) => [r.id, r]));
  const results = await withClassifiedPositions(
    prisma,
    await prisma.raceResult.findMany({ where: { raceId: { in: [...raceById.keys()] } } })
  );
  const [drivers, teams, groups, names, identities] = await Promise.all([
    prisma.driver.findMany({ where: { seasonId: { in: seasonIds } }, include: { team: true } }),
    prisma.team.findMany(),
    getPersonGroups(prisma),
    getNameOverrides(prisma),
    getIdentityOverrides(prisma),
  ]);
  const driverById = new Map(drivers.map((d) => [d.id, d]));

  const timeOf = (race) => {
    const date = race.date || sprints.get(race.id)?.date;
    return date ? new Date(date).getTime() : 0;
  };

  // --- drivers
  // Team and rating go by the main series, the one the site opens with.
  const main = (series.find((s) => s.isActive) || series[0])?.id;
  const seasonNumber = new Map(seasons.map((s) => [s.id, Number(s.number) || 0]));
  const notMain = (row) => (bySeries.size && bySeries.get(row.seasonId) !== main ? 1 : 0);
  const people = new Map();
  for (const r of results) {
    if (r.status === "DNS") continue;
    const row = driverById.get(r.driverId);
    if (!row) continue;
    const key = groups.byDriver.get(row.id) || row.id;
    const p = people.get(key) || { rows: new Set(), teamKeys: new Set(), starts: 0, wins: 0, last: -1, row: null, teamLast: -1, teamMain: false, team: null };
    people.set(key, p);
    p.rows.add(row.id);
    p.starts += 1;
    if (r.position === 1 && (!r.status || r.status === "FINISHED")) p.wins += 1;
    const t = timeOf(raceById.get(r.raceId));
    if (t > p.last) {
      p.last = t;
      p.row = row;
    }
    // The reserves' pool is not a team: a reserve goes by the last seat of
    // their own, if they ever had one.
    if (row.team && row.team.tier !== 0) {
      p.teamKeys.add(normTeam(row.team.name));
      const inMain = !notMain(row);
      if (inMain === p.teamMain ? t > p.teamLast : inMain) {
        p.teamLast = t;
        p.teamMain = inMain;
        p.team = row.team;
      }
    }
  }
  // The rating is the one on the card people know: the main series, newest
  // season first. Another series rates its own field, so the same person has
  // another number there; that one only counts for who never had a main card.
  const rowsOf = new Map();
  for (const d of drivers) {
    const key = groups.byDriver.get(d.id) || d.id;
    if (!rowsOf.has(key)) rowsOf.set(key, []);
    rowsOf.get(key).push(d);
  }
  const ratingBySeason = new Map();
  const cardOf = async (key) => {
    const rows = [...(rowsOf.get(key) || [])].sort(
      (a, b) => notMain(a) - notMain(b) || seasonNumber.get(b.seasonId) - seasonNumber.get(a.seasonId)
    );
    for (const row of rows) {
      if (!ratingBySeason.has(row.seasonId)) {
        const { rows: cards } = await getCardRatings(prisma, row.seasonId);
        ratingBySeason.set(row.seasonId, new Map(cards.map((x) => [x.driverId, x.ratings?.overall ?? null])));
      }
      const rating = ratingBySeason.get(row.seasonId).get(row.id);
      if (rating != null) return rating;
    }
    return null;
  };
  const driverPool = [];
  const personOf = new Map(); // any row id -> the entry
  for (const [key, p] of people) {
    if (p.starts < GUESS_STARTS) continue;
    const { row } = p;
    const idov = identities.get(row.id);
    const name = names.get(row.id)?.displayName || row.name;
    const rating = await cardOf(key);
    const entry = {
      id: row.id,
      name,
      handle: driverHandle(row.name),
      photoUrl: personPhotoFor(row, idov),
      country: row.country || idov?.country || null,
      team: p.team?.name || "Reserve",
      teamColor: p.team?.color || null,
      teamKey: normTeam(p.team?.name) || "reserve",
      teamKeys: [...p.teamKeys],
      rating: rating == null ? null : Math.round(rating),
      starts: p.starts,
      wins: p.wins,
      last: p.last,
    };
    driverPool.push(entry);
    for (const id of p.rows) personOf.set(id, entry);
  }
  driverPool.sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));

  // --- circuits: the rounds only, a sprint is the same weekend
  const tracks = new Map();
  const winnerOf = new Map(
    results
      .filter((r) => r.position === 1 && (!r.status || r.status === "FINISHED"))
      .map((r) => [r.raceId, driverById.get(r.driverId)])
  );
  for (const race of counted) {
    if (race.isSpecialEvent) continue;
    const key = trackKeyFor(race.track);
    if (!key || !OUTLINES[key]) continue;
    const t = tracks.get(key) || {
      id: key, name: displayNameFor(key), country: race.country || staticCountryFor(key), races: 0, last: -1, winner: null,
    };
    tracks.set(key, t);
    t.races += 1;
    const winner = winnerOf.get(race.id);
    if (winner && timeOf(race) > t.last) {
      t.last = timeOf(race);
      t.winner = names.get(winner.id)?.displayName || winner.name;
    }
  }
  const trackPool = [...tracks.values()].sort((a, b) => a.name.localeCompare(b.name, "en"));

  const track = { pool: trackPool, find: (id) => tracks.get(id) };
  const seriesName = new Map(series.map((s) => [s.id, s.name]));
  const billion = billionPool({
    people, names, identities, results, driverById, raceById, tracks,
    teamById: new Map(teams.map((t) => [t.id, t])),
    keyOf: (row) => groups.byDriver.get(row.id) || row.id,
    seasonName: new Map(
      seasons.map((s) => {
        const of = seriesName.get(bySeries.get(s.id));
        return [s.id, !of || of === s.name ? s.name : `${of} ${s.name}`];
      })
    ),
  });
  return { driver: { pool: driverPool, find: (id) => personOf.get(id) }, track, draw: track, billion };
}

// Everybody who ever started a race, for One in a Nabsillion: there the ones with
// a single start are the best answers. Two entries with the same name are one
// here, whoever types it cannot tell them apart.
const TEAM_ALSO = { brawn: "brawngp", redbullracing: "redbull" };
function billionPool({ people, names, identities, results, driverById, raceById, tracks, teamById, keyOf, seasonName }) {
  const byName = new Map();
  const entryOf = new Map(); // person key -> the entry
  for (const [key, p] of people) {
    const name = names.get(p.row.id)?.displayName || p.row.name;
    const same = name.trim().toLowerCase();
    const e = byName.get(same) || { id: p.row.id, name, country: null, last: -1 };
    byName.set(same, e);
    entryOf.set(key, e);
    e.country ||= p.row.country || identities.get(p.row.id)?.country || null;
    if (p.last > e.last) Object.assign(e, { id: p.row.id, name, last: p.last });
  }
  const facts = [];
  for (const r of results) {
    const row = r.status === "DNS" ? null : driverById.get(r.driverId);
    if (!row) continue;
    const race = raceById.get(r.raceId);
    const track = tracks.get(trackKeyFor(race.track));
    const e = entryOf.get(keyOf(row));
    // Standing in for a team is racing for it.
    const team = teamById.get(r.subForTeamId || r.teamId) || row.team;
    const seat = team && team.tier !== 0 ? normTeam(team.name) : null;
    facts.push({
      person: e.id,
      name: e.name,
      race: r.raceId,
      track: track?.id ?? null,
      trackName: track?.name ?? null,
      continent: continentOf(track?.country),
      team: seat && (TEAM_ALSO[seat] || seat),
      teamName: team?.name ?? null,
      season: race.seasonId,
      seasonName: seasonName.get(race.seasonId),
      position: !r.status || r.status === "FINISHED" ? r.position : null,
    });
  }
  const pool = [...byName.values()]
    .map(({ id, name, country }) => ({ id, name, country }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const byId = new Map(pool.map((d) => [d.id, d]));
  return { pool, bank: buildQuestions(facts), find: (type, id) => (type === "track" ? tracks.get(id) : byId.get(id)) };
}

// --- today's answer ---------------------------------------------------------------

export function answersOf(game, pool, now) {
  // Without a known start line there is no arrow to follow, so not as the answer.
  if (game === "track") return pool.filter((t) => OUTLINES[t.id].start);
  if (game === "chess") return pool;
  if (game === "draw") return pool.filter((t) => !OVALS.has(t.id) && OUTLINES[t.id].start);
  return pool.filter(
    (d) => d.starts >= ANSWER_STARTS && d.country && d.rating != null && now - d.last < ANSWER_RECENT_MS
  );
}

async function todaysAnswer(prisma, pools, game, day) {
  // Never the same circuit in both: the drawing would give the guess away.
  const other = game === "draw" ? await todaysAnswer(prisma, pools, "track", day) : null;
  const read = async () => {
    const rows = await prisma.$queryRawUnsafe(`SELECT "answer" FROM "GamePuzzle" WHERE "day" = ? AND "game" = ?`, day, game);
    return rows[0]?.answer ?? null;
  };
  const kept = await read();
  const found = kept && pools[game].find(kept);
  if (found) return found;

  const recent = await prisma.$queryRawUnsafe(
    `SELECT "answer" FROM "GamePuzzle" WHERE "game" = ? AND "day" >= ?`, game, shiftDay(day, -REPEAT_DAYS[game])
  );
  const used = new Set(recent.map((r) => pools[game].find(r.answer)));
  const all = answersOf(game, pools[game].pool, Date.now());
  const fresh = all.filter((x) => !used.has(x) && x !== other);
  const from = fresh.length ? fresh : all;
  if (!from.length) return null;
  const pick = from[randomInt(from.length)].id;
  if (kept) {
    // The driver drawn this morning is gone from the site: another one.
    await prisma.$executeRawUnsafe(
      `UPDATE "GamePuzzle" SET "answer" = ? WHERE "day" = ? AND "game" = ? AND "answer" = ?`, pick, day, game, kept
    );
  } else {
    await prisma.$executeRawUnsafe(`INSERT OR IGNORE INTO "GamePuzzle" ("day","game","answer") VALUES (?,?,?)`, day, game, pick);
  }
  // Two first visitors at once: whoever wrote first decides for both.
  return pools[game].find(await read()) || null;
}

// --- one member's game --------------------------------------------------------------

async function readPlay(prisma, discordId, game, day) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT "guesses","solved" FROM "GamePlay" WHERE "discordId" = ? AND "game" = ? AND "day" = ?`, discordId, game, day
  );
  return rows[0] ? { raw: rows[0].guesses, guesses: JSON.parse(rows[0].guesses), solved: !!Number(rows[0].solved) } : null;
}

// Written only onto the guesses that were read before, so two taps at once
// cannot both count or overwrite each other. False when somebody was quicker.
async function savePlay(prisma, discordId, game, day, play, { guesses, solved = false, points = 0, tries = 0, finished }) {
  const values = [JSON.stringify(guesses), solved ? 1 : 0, points, tries, finished ? new Date().toISOString() : null];
  const wrote = play
    ? await prisma.$executeRawUnsafe(
        `UPDATE "GamePlay" SET "guesses" = ?, "solved" = ?, "points" = ?, "tries" = ?, "finishedAt" = ? WHERE "discordId" = ? AND "game" = ? AND "day" = ? AND "guesses" = ?`,
        ...values, discordId, game, day, play.raw
      )
    : await prisma.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "GamePlay" ("guesses","solved","points","tries","finishedAt","discordId","game","day") VALUES (?,?,?,?,?,?,?,?)`,
        ...values, discordId, game, day
      );
  if (finished) boards.delete(prisma);
  return Number(wrote) > 0;
}

const driverView = ({ id, name, handle, photoUrl, country, team, teamColor, rating, starts, wins, titles, lastSeason, league }) => ({
  titles, lastSeason, league, id, name, handle, photoUrl, country, countryName: country ? countryNameOf(country) : null, team, teamColor, rating, starts, wins,
});
const trackView = ({ id, name, country, races }) => ({
  id, name, country, countryName: country ? countryNameOf(country) : null, continent: continentOf(country), races,
});

export function gameView(game, pools, answer, play) {
  const { tries } = GAMES[game];
  const guesses = play?.guesses || [];
  const solved = !!play?.solved;
  const done = solved || !!play?.over || guesses.length >= tries;
  const view = game === "driver" ? driverView : trackView;
  const compare = pools[game].compare || (game === "driver" ? compareDrivers : compareTracks);
  const out = {
    tries,
    done,
    solved,
    points: pointsFor(solved, guesses.length),
    guesses: guesses
      .map((id) => pools[game].find(id))
      .filter(Boolean)
      .map((g) => ({ ...view(g), correct: g === answer, marks: compare(g, answer) })),
    answer: done ? view(answer) : null,
  };
  if (game === "track") {
    const wrong = guesses.length;
    out.outline = { box: OUTLINES[answer.id].box, start: startOf(answer.id), path: partialPath(OUTLINES[answer.id].path, done ? 1 : shownFraction(wrong)) };
    out.clues = {
      winner: done || wrong >= 3 ? answer.winner : null,
      country: done || wrong >= 5 ? countryNameOf(answer.country) : null,
    };
  }
  return out;
}

// A start is { ms }, { jump: true }, or { at, hold } while it runs. One that
// was never finished is a lost one.
export function lightsView(play) {
  const attempts = play?.guesses || [];
  const best = bestStart(attempts);
  return {
    tries: GAMES.lights.tries,
    done: attempts.length >= GAMES.lights.tries,
    attempts: attempts.map((a) => ({ ms: a.ms ?? null, jump: !!a.jump })),
    best,
    points: startPoints(best),
  };
}

// The name is the task; the shape only comes with the score.
export function drawView(answer, play) {
  const own = play?.guesses[0];
  const pad = padOf(OUTLINES[answer.id]);
  return {
    tries: GAMES.draw.tries,
    done: !!own,
    track: trackView(answer),
    pct: own?.pct ?? null,
    points: own ? drawPoints(own.pct) : 0,
    drawing: own ? lineOf(own.points) : null,
    start: OUTLINES[answer.id].start ? pad.start : null,
    frame: pad.frame,
    outline: own ? { ...OUTLINES[answer.id], start: startOf(answer.id), view: pad.view, outer: pad.outer } : null,
  };
}

// Everything the page needs: the names to pick from, and the member's games
// as they stand. A visitor gets the untouched puzzles to look at.
export async function getToday(prisma, discordId) {
  const now = new Date();
  const day = dayOf(now);
  const pools = await getGamePools(prisma);
  const out = {
    day,
    nextAt: nextPuzzleAt(now).toISOString(),
    drivers: pools.driver.pool.map((d) => ({ id: d.id, name: d.name, country: d.country, team: d.team })),
    // One in a Nabsillion takes everybody who ever started a race.
    everybody: pools.billion.pool,
    tracks: pools.track.pool.map((t) => ({ id: t.id, name: t.name, country: t.country, countryName: countryNameOf(t.country) })),
    games: {},
  };
  for (const game of Object.keys(GAMES)) {
    const play = discordId ? await readPlay(prisma, discordId, game, day) : null;
    if (game === "billion") {
      out.games[game] = pools.billion.bank.size ? billionView(pools.billion, play) : null;
      continue;
    }
    if (game === "lights") {
      out.games[game] = lightsView(play);
      continue;
    }
    if (game === "chess") {
      out.games[game] = chessView(await todaysAnswer(prisma, { chess: CHESS_POOL }, game, day), play);
      continue;
    }
    const answer = await todaysAnswer(prisma, pools, game, day);
    if (!answer) out.games[game] = null;
    else out.games[game] = game === "draw" ? drawView(answer, play) : gameView(game, pools, answer, play);
  }
  return out;
}

// One guess. `day` is the day the page was showing: a guess sent just after
// midnight must not land in the new puzzle.
export async function makeGuess(prisma, discordId, game, day, guessId) {
  const today = dayOf();
  if (day !== today) throw fail(409, "A new puzzle is out. Reload the page to play it.");
  const pools = await getGamePools(prisma);
  const answer = await todaysAnswer(prisma, pools, game, today);
  const guess = pools[game].find(String(guessId || ""));
  if (!answer) throw fail(409, "There is no puzzle today.");
  if (!guess) throw fail(400, "Pick a name from the list.");
  const play = await readPlay(prisma, discordId, game, today);
  const before = play?.guesses || [];
  if (play?.solved || before.length >= GAMES[game].tries) throw fail(409, "You have already played this one today.");
  if (before.some((id) => pools[game].find(id) === guess)) throw fail(400, "You already guessed that one.");

  const guesses = [...before, guess.id];
  const solved = guess === answer;
  const saved = await savePlay(prisma, discordId, game, today, play, {
    guesses, solved, points: pointsFor(solved, guesses.length), tries: guesses.length,
    finished: solved || guesses.length >= GAMES[game].tries,
  });
  if (!saved) throw fail(409, "That was two guesses at once. Try again.");
  return gameView(game, pools, answer, { guesses, solved });
}

// --- the games of skill -----------------------------------------------------------------

// A start of Lights Out: writes it down and says how long the lights stay on.
export async function startLights(prisma, discordId, day) {
  if (day !== dayOf()) throw fail(409, "It is a new day. Reload the page to play.");
  const play = await readPlay(prisma, discordId, "lights", day);
  const before = play?.guesses || [];
  if (before.length >= GAMES.lights.tries) throw fail(409, "You have used all your starts today.");
  const hold = randomInt(HOLD_MS[0], HOLD_MS[1] + 1);
  // One that is still running was abandoned: used, without a time.
  const guesses = [...before.map((a) => (a.at ? { lost: true } : a)), { at: Date.now(), hold }];
  const best = bestStart(before);
  const saved = await savePlay(prisma, discordId, "lights", day, play, {
    guesses, points: startPoints(best), finished: before.length > 0,
  });
  if (!saved) throw fail(409, "That was two starts at once. Try again.");
  return { n: guesses.length, hold };
}

// ... and how it went: a time in milliseconds, or null for a jump start. `day`
// is the day it was started on, which may have ended since.
export async function finishLights(prisma, discordId, day, rawMs) {
  const play = await readPlay(prisma, discordId, "lights", String(day || ""));
  const guesses = settleStart(play?.guesses || [], rawMs);
  // It counts from the first start on, not only once all five are used.
  const saved = await savePlay(prisma, discordId, "lights", day, play, {
    guesses, points: startPoints(bestStart(guesses)), finished: true,
  });
  if (!saved) throw fail(409, "That start is over already.");
  return lightsView({ guesses });
}

// The starts with the time of the one that is running.
export function settleStart(starts, rawMs) {
  const run = starts.at(-1);
  if (!run?.at) throw fail(409, "That start is over already.");
  if (rawMs !== null && !(Number.isFinite(rawMs) && rawMs >= 0)) throw fail(400, "That is not a time.");
  const ms = rawMs === null || rawMs < JUMP_MS ? null : Math.min(Math.round(rawMs), 9999);
  if (ms !== null && Date.now() - run.at < LIGHTS_MS + run.hold + ms - 100) {
    throw fail(400, "That was quicker than the lights.");
  }
  return [...starts.slice(0, -1), ms === null ? { jump: true } : { ms }];
}

// A drawing as it was sent in, measured against the circuit.
export function markDrawing(answer, raw) {
  const drawing = cleanDrawing(raw);
  if (!drawing) throw fail(400, "Draw the whole lap first.");
  const { start, k } = padOf(OUTLINES[answer.id]);
  return scoreDrawing(drawing, pathPoints(OUTLINES[answer.id].path), { ...start, k });
}

export async function handInDrawing(prisma, discordId, day, raw) {
  if (day !== dayOf()) throw fail(409, "It is a new day. Reload the page to play.");
  const answer = await todaysAnswer(prisma, await getGamePools(prisma), "draw", day);
  if (!answer) throw fail(409, "There is no circuit to draw today.");
  if (await readPlay(prisma, discordId, "draw", day)) throw fail(409, "You have already handed one in today.");
  const own = markDrawing(answer, raw);
  const saved = await savePlay(prisma, discordId, "draw", day, null, {
    guesses: [own], points: drawPoints(own.pct), finished: true,
  });
  if (!saved) throw fail(409, "You have already handed one in today.");
  await forgetDrawings(prisma, day).catch((e) => console.error("games: old drawings not cleared:", e?.message || e));
  return drawView(answer, { guesses: [own] });
}

// A drawing is kept for its day only. After that the line goes and the score
// stays: the first one handed in on a day clears those from before.
let forgotten = null;
export async function forgetDrawings(prisma, today) {
  if (forgotten === today) return;
  await prisma.$executeRawUnsafe(
    `UPDATE "GamePlay" SET "guesses" = json_array(json_object('pct', json_extract("guesses", '$[0].pct')))
     WHERE "game" = 'draw' AND "day" < ? AND json_extract("guesses", '$[0].points') IS NOT NULL`, today
  );
  forgotten = today;
}

// What the others drew today, best first. Only for somebody who has handed in
// their own: a drawing gives the circuit away.
export async function todaysDrawings(prisma, discordId) {
  const day = dayOf();
  const [rows, banned] = await Promise.all([
    prisma.$queryRawUnsafe(`SELECT "discordId","guesses" FROM "GamePlay" WHERE "game" = 'draw' AND "day" = ? AND "finishedAt" IS NOT NULL`, day),
    getBannedSet(prisma),
  ]);
  if (!rows.some((r) => r.discordId === discordId)) throw fail(403, "Hand in your own drawing first.");
  const others = rows.filter((r) => r.discordId !== discordId && !banned.has(r.discordId));
  const members = await membersByDiscord(prisma, others.map((r) => r.discordId));
  return {
    drawings: others
      .map((r) => {
        const [{ pct, points }] = JSON.parse(r.guesses);
        return { ...(members.get(r.discordId) || { name: "Member", photoUrl: null, handle: null }), pct, drawing: lineOf(points) };
      })
      .sort((a, b) => b.pct - a.pct),
  };
}
const lineOf = (points) => `M${points.map((p) => p.join(",")).join(" L")} Z`;

// --- the chess puzzle ------------------------------------------------------------------

export function chessView(puzzle, play) {
  const state = puzzleAfter(puzzle, play?.guesses || [], play?.over);
  // Where it is from says how it goes on, so only once it is over.
  return { ...state, tried: play?.guesses.length || 0, id: state.done ? puzzle.id : null, rating: state.done ? puzzle.rating : null };
}

export async function playChessPuzzle(prisma, discordId, day, move) {
  if (day !== dayOf()) throw fail(409, "A new puzzle is out. Reload the page to play it.");
  const puzzle = await todaysAnswer(prisma, { chess: CHESS_POOL }, "chess", day);
  const play = await readPlay(prisma, discordId, "chess", day);
  const before = play?.guesses || [];
  const state = puzzleAfter(puzzle, before);
  if (state.done) throw fail(409, "You have already played this one today.");
  if (!legalInPuzzle(state, move)) throw fail(400, "That move is not allowed.");
  if (triedInPuzzle(state, move)) throw fail(400, "You already tried that one.");
  const guesses = [...before, move];
  const next = puzzleAfter(puzzle, guesses);
  const saved = await savePlay(prisma, discordId, "chess", day, play, {
    guesses, solved: next.solved, points: next.points, tries: guesses.length, finished: next.done,
  });
  if (!saved) throw fail(409, "That was two moves at once. Try again.");
  return chessView(puzzle, { guesses });
}

// --- One in a Nabsillion ---------------------------------------------------------------------

// The day's seven questions are drawn once, like an answer, and kept as a list
// of keys. One whose question no longer exists is replaced.
const BILLION_REPEAT_DAYS = 14;
export async function todaysQuestions(prisma, { bank }, day) {
  const read = async () => {
    const rows = await prisma.$queryRawUnsafe(`SELECT "answer" FROM "GamePuzzle" WHERE "day" = ? AND "game" = 'billion'`, day);
    return rows[0]?.answer ?? null;
  };
  const kept = await read();
  const keys = kept ? JSON.parse(kept) : [];
  if (kept && keys.every((k) => bank.has(k))) return keys;
  const recent = await prisma.$queryRawUnsafe(
    `SELECT "answer" FROM "GamePuzzle" WHERE "game" = 'billion' AND "day" >= ? AND "day" < ?`, shiftDay(day, -BILLION_REPEAT_DAYS), day
  );
  // Nor one of a quiz duel (duelService.js) that is still on or was played in
  // the last day: its answers have been seen.
  const duels = await prisma.$queryRawUnsafe(
    `SELECT "keys" AS "answer" FROM "GameDuel" WHERE "status" IN ('open','active') OR ("status" = 'done' AND "updatedAt" > ?)`, Date.now() - 86_400_000
  ).catch(() => []);
  const drawn = JSON.stringify(drawQuestions(bank, new Set([...recent, ...duels].flatMap((r) => JSON.parse(r.answer))), (n) => randomInt(n), keys));
  if (kept) {
    await prisma.$executeRawUnsafe(
      `UPDATE "GamePuzzle" SET "answer" = ? WHERE "day" = ? AND "game" = 'billion' AND "answer" = ?`, drawn, day, kept
    );
  } else {
    await prisma.$executeRawUnsafe(`INSERT OR IGNORE INTO "GamePuzzle" ("day","game","answer") VALUES (?,'billion',?)`, day, drawn);
  }
  return JSON.parse(await read());
}

// A round is { key, at, wrong } while its question is open, then
// { key, id, points } or { key, missed: true }. One whose time ran out without
// a word from the page is missed.
export const isOpen = (round) => !!round?.at;
export const inTime = (round) => Date.now() - round.at <= ANSWER_MS + LATE_MS;
export const closed = (rounds) => rounds.map((r) => (isOpen(r) ? { key: r.key, missed: true } : r));
const billionScore = (rounds) => rounds.reduce((sum, r) => sum + (r.points || 0), 0);

// The question comes when the round begins, not before, and what could have
// been said once it is over.
export function billionView(pool, play) {
  const all = play?.guesses || [];
  const open = isOpen(all.at(-1)) && inTime(all.at(-1)) ? all.at(-1) : null;
  const rounds = closed(open ? all.slice(0, -1) : all);
  const score = billionScore(rounds);
  const nameOf = (q, id) => pool.find(q.type, id)?.name ?? null;
  return {
    tries: QUESTIONS,
    done: rounds.length >= QUESTIONS,
    score,
    points: billionPoints(score),
    seconds: ANSWER_MS / 1000,
    current: open && pool.bank.has(open.key)
      ? {
          n: rounds.length + 1,
          text: pool.bank.get(open.key).text,
          type: pool.bank.get(open.key).type,
          league: pool.bank.get(open.key).league,
          leftMs: Math.max(0, open.at + ANSWER_MS - Date.now()),
          wrong: open.wrong,
          wrongMax: WRONG_MAX,
        }
      : null,
    rounds: rounds.map((r) => {
      const q = pool.bank.get(r.key);
      return {
        text: q?.text ?? "A question that is gone",
        league: q?.league,
        answer: q && r.id ? nameOf(q, r.id) : null,
        points: r.points || 0,
        tier: r.points ? tierName(r.points) : null,
        answers: q?.answers.length ?? 0,
        common: q ? nameOf(q, q.answers[0]) : null,
        rarest: q ? nameOf(q, q.answers.at(-1)) : null,
      };
    }),
  };
}

async function saveBillion(prisma, discordId, day, play, rounds) {
  const over = rounds.filter((r) => !isOpen(r));
  // It counts from the first question on, not only once all seven are done.
  return savePlay(prisma, discordId, "billion", day, play, {
    guesses: rounds, points: billionPoints(billionScore(over)), finished: over.length > 0,
  });
}

// The next question, and its time starts.
export async function nextBillion(prisma, discordId, day) {
  if (day !== dayOf()) throw fail(409, "It is a new day. Reload the page to play.");
  const pool = (await getGamePools(prisma)).billion;
  const play = await readPlay(prisma, discordId, "billion", day);
  const before = play?.guesses || [];
  // Asked twice, or the page was reloaded: the one that is open stays open.
  if (isOpen(before.at(-1)) && inTime(before.at(-1))) return billionView(pool, play);
  if (before.length >= QUESTIONS) throw fail(409, "You have already played this one today.");
  const asked = new Set(before.map((r) => r.key));
  const key = (await todaysQuestions(prisma, pool, day)).find((k) => !asked.has(k));
  if (!key) throw fail(409, "There are no more questions today.");
  const guesses = [...closed(before), { key, at: Date.now(), wrong: [] }];
  if (!(await saveBillion(prisma, discordId, day, play, guesses))) throw fail(409, "That was two at once. Try again.");
  return billionView(pool, { guesses });
}

// An answer to the open question, or null to give it up. A wrong one can be
// followed by another until the time or the three tries are gone. `day` is the
// day it was asked on, which may have ended since.
export async function answerBillion(prisma, discordId, rawDay, id) {
  const day = String(rawDay || "");
  const pool = (await getGamePools(prisma)).billion;
  const play = await readPlay(prisma, discordId, "billion", day);
  const guesses = settleAnswer(pool, play?.guesses || [], id);
  if (!(await saveBillion(prisma, discordId, day, play, guesses))) throw fail(409, "That was two answers at once. Try again.");
  return billionView(pool, { guesses });
}

// The rounds after that answer to the open one.
export function settleAnswer(pool, rounds, id) {
  const round = rounds.at(-1);
  if (!isOpen(round)) throw fail(409, "That question is over already.");
  const q = pool.bank.get(round.key);
  const given = id == null ? null : q && pool.find(q.type, String(id));
  let next = { key: round.key, missed: true };
  if (id != null && inTime(round) && q) {
    if (!given) throw fail(400, "Pick a name from the list.");
    const hit = rarityOf(q.answers, given.id);
    const wrong = [...round.wrong, given.name];
    if (hit) next = { key: round.key, id: given.id, points: hit.points };
    else if (round.wrong.includes(given.name)) throw fail(400, "You already tried that one.");
    else if (wrong.length < WRONG_MAX) next = { ...round, wrong };
  }
  return [...rounds.slice(0, -1), next];
}

// --- the leaderboard ------------------------------------------------------------------

// League drivers people know, as rivals in Road to F1.
export async function nabsDrivers(prisma) {
  const { pool } = (await getGamePools(prisma)).driver;
  return pool.filter((d) => d.starts >= ANSWER_STARTS).map(({ name, country }) => ({ name, country }));
}

// The name and picture a member goes by here: their driver's, else Discord's.
export async function membersByDiscord(prisma, ids) {
  const [rows, accounts, names, identities] = await Promise.all([
    prisma.driver.findMany({ where: { discordUserId: { in: ids } } }),
    prisma.memberAccount.findMany({ where: { discordId: { in: ids } } }),
    getNameOverrides(prisma),
    getIdentityOverrides(prisma),
  ]);
  const out = new Map(
    accounts.map((a) => [a.discordId, { name: a.displayName || a.username, photoUrl: a.avatarUrl || null, handle: null }])
  );
  for (const d of rows) {
    out.set(d.discordUserId, {
      name: names.get(d.id)?.displayName || d.name,
      photoUrl: personPhotoFor(d, identities.get(d.id)) || out.get(d.discordUserId)?.photoUrl || null,
      handle: driverHandle(d.name),
    });
  }
  return out;
}

// Every play there ever was, read once and kept until somebody finishes another
// one, and for a minute at most: names, pictures and bans change elsewhere.
const BOARD_MS = 60_000;
const boards = new WeakMap(); // prisma -> { today, at, data }
function boardOf(prisma, today) {
  const kept = boards.get(prisma);
  if (kept && kept.today === today && Date.now() - kept.at < BOARD_MS) return kept.data;
  const data = readBoard(prisma, today);
  const entry = { today, at: Date.now(), data };
  boards.set(prisma, entry);
  data.catch(() => boards.get(prisma) === entry && boards.delete(prisma));
  return data;
}

async function readBoard(prisma, today) {
  const [rows, skill, banned] = await Promise.all([
    prisma.$queryRawUnsafe(`SELECT "discordId","day","solved","points","tries" FROM "GamePlay" WHERE "finishedAt" IS NOT NULL`),
    prisma.$queryRawUnsafe(
      `SELECT "discordId","game","guesses" FROM "GamePlay" WHERE "day" = ? AND "game" IN ('lights','draw','billion') AND "finishedAt" IS NOT NULL`, today
    ),
    getBannedSet(prisma),
  ]);
  const plays = rows
    .filter((r) => !banned.has(r.discordId))
    .map((r) => ({ discordId: r.discordId, day: r.day, solved: !!Number(r.solved), points: Number(r.points), guesses: Number(r.tries) }));
  const members = await membersByDiscord(prisma, [...new Set(plays.map((p) => p.discordId))]);
  return { plays, skill, banned, members };
}

export async function getLeaderboard(prisma, discordId) {
  const today = dayOf();
  const { plays, skill, banned, members } = await boardOf(prisma, today);
  // The Discord id itself stays here; the page only needs to know which is you.
  const person = (id) => ({ ...(members.get(id) || { name: "Member", photoUrl: null, handle: null }), me: id === discordId });
  const table = (from) =>
    rankPlays(plays, today, from).map(({ discordId: id, ...r }) => ({ ...r, ...person(id) }));
  // Today's best at a game of skill: a time counts down, a percentage up.
  const best = (game, valueOf, sign) =>
    skill
      .filter((r) => r.game === game && !banned.has(r.discordId))
      .map((r) => ({ ...person(r.discordId), value: valueOf(JSON.parse(r.guesses)) }))
      .filter((r) => r.value != null)
      .sort((a, b) => sign * (a.value - b.value));
  return {
    weekStart: weekStart(today),
    week: table(weekStart(today)),
    allTime: table(null),
    today: { lights: best("lights", bestStart, 1), draw: best("draw", (g) => g[0]?.pct, -1), billion: best("billion", (g) => billionScore(g) || null, -1) },
    streak: discordId ? streakOf(new Set(plays.filter((p) => p.discordId === discordId).map((p) => p.day)), today) : 0,
  };
}
