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
// Only public seasons count, for admins too: the pool is the same for all.
// Both tables are raw-SQL managed (ensureGameTables, called from
// ensureAppSchema) and mirrored by a migration.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  GAMES, dayOf, shiftDay, weekStart, nextPuzzleAt, pointsFor, compareDrivers, compareTracks, continentOf,
  shownFraction, partialPath, rankPlays, streakOf,
} from "../lib/games.js";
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
// scripts/export-circuit-outlines.mjs.
const OUTLINES = JSON.parse(readFileSync(new URL("../data/circuitOutlines.json", import.meta.url), "utf8"));

// A driver can be guessed from 5 starts on. To be the answer they need 15, a
// flag and a rating, and a race within the last year or so.
const GUESS_STARTS = 5;
const ANSWER_STARTS = 15;
const ANSWER_RECENT_MS = 400 * 86_400_000;
// How long an answer is not drawn again.
const REPEAT_DAYS = { driver: 30, track: 20 };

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
    "finishedAt" DATETIME,
    PRIMARY KEY ("discordId", "game", "day")
  )`);
}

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
    prisma.season.findMany({ select: { id: true } }),
  ]);
  const shownSeries = new Set(series.map((s) => s.id));
  const seasonIds = seasons
    .map((s) => s.id)
    .filter((id) => !privateIds.has(id) && (bySeries.size === 0 || shownSeries.has(bySeries.get(id))));

  const races = await prisma.race.findMany({
    where: { isCompleted: true, seasonId: { in: seasonIds } },
    select: { id: true, track: true, country: true, date: true, isSpecialEvent: true },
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
  const [drivers, groups, names, identities] = await Promise.all([
    prisma.driver.findMany({ where: { seasonId: { in: seasonIds } }, include: { team: true } }),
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
  const people = new Map();
  for (const r of results) {
    if (r.status === "DNS") continue;
    const row = driverById.get(r.driverId);
    if (!row) continue;
    const key = groups.byDriver.get(row.id) || row.id;
    const p = people.get(key) || { rows: new Set(), teamKeys: new Set(), starts: 0, wins: 0, last: -1, row: null, teamLast: -1, team: null };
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
      if (t > p.teamLast) {
        p.teamLast = t;
        p.team = row.team;
      }
    }
  }
  const ratingBySeason = new Map();
  for (const id of new Set([...people.values()].filter((p) => p.starts >= GUESS_STARTS).map((p) => p.row.seasonId))) {
    const { rows } = await getCardRatings(prisma, id);
    ratingBySeason.set(id, new Map(rows.map((x) => [x.driverId, x.ratings?.overall ?? null])));
  }
  const driverPool = [];
  const personOf = new Map(); // any row id -> the entry
  for (const p of people.values()) {
    if (p.starts < GUESS_STARTS) continue;
    const { row } = p;
    const idov = identities.get(row.id);
    const name = names.get(row.id)?.displayName || row.name;
    const rating = ratingBySeason.get(row.seasonId)?.get(row.id);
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

  return { driver: { pool: driverPool, find: (id) => personOf.get(id) }, track: { pool: trackPool, find: (id) => tracks.get(id) } };
}

// --- today's answer ---------------------------------------------------------------

function answersOf(game, pool, now) {
  if (game === "track") return pool;
  return pool.filter(
    (d) => d.starts >= ANSWER_STARTS && d.country && d.rating != null && now - d.last < ANSWER_RECENT_MS
  );
}

async function todaysAnswer(prisma, pools, game, day) {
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
  const fresh = all.filter((x) => !used.has(x));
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

const driverView = ({ id, name, handle, photoUrl, country, team, teamColor, rating, starts, wins }) => ({
  id, name, handle, photoUrl, country, countryName: country ? countryNameOf(country) : null, team, teamColor, rating, starts, wins,
});
const trackView = ({ id, name, country, races }) => ({
  id, name, country, countryName: country ? countryNameOf(country) : null, continent: continentOf(country), races,
});

function gameView(game, pools, answer, play) {
  const { tries } = GAMES[game];
  const guesses = play?.guesses || [];
  const solved = !!play?.solved;
  const done = solved || guesses.length >= tries;
  const view = game === "driver" ? driverView : trackView;
  const compare = game === "driver" ? compareDrivers : compareTracks;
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
    out.outline = { box: OUTLINES[answer.id].box, path: partialPath(OUTLINES[answer.id].path, done ? 1 : shownFraction(wrong)) };
    out.clues = {
      winner: done || wrong >= 3 ? answer.winner : null,
      country: done || wrong >= 5 ? countryNameOf(answer.country) : null,
    };
  }
  return out;
}

// Everything the page needs: the names to pick from, and the member's two
// games as they stand. A visitor gets the untouched puzzles to look at.
export async function getToday(prisma, discordId) {
  const now = new Date();
  const day = dayOf(now);
  const pools = await getGamePools(prisma);
  const out = {
    day,
    nextAt: nextPuzzleAt(now).toISOString(),
    drivers: pools.driver.pool.map((d) => ({ id: d.id, name: d.name, country: d.country, team: d.team })),
    tracks: pools.track.pool.map((t) => ({ id: t.id, name: t.name, country: t.country, countryName: countryNameOf(t.country) })),
    games: {},
  };
  for (const game of Object.keys(GAMES)) {
    const answer = await todaysAnswer(prisma, pools, game, day);
    out.games[game] = answer
      ? gameView(game, pools, answer, discordId ? await readPlay(prisma, discordId, game, day) : null)
      : null;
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
  const finishedAt = solved || guesses.length >= GAMES[game].tries ? new Date().toISOString() : null;
  // Written only onto the guesses that were read above, so two taps at once
  // cannot both count or overwrite each other.
  const wrote = play
    ? await prisma.$executeRawUnsafe(
        `UPDATE "GamePlay" SET "guesses" = ?, "solved" = ?, "finishedAt" = ? WHERE "discordId" = ? AND "game" = ? AND "day" = ? AND "guesses" = ?`,
        JSON.stringify(guesses), solved ? 1 : 0, finishedAt, discordId, game, today, play.raw
      )
    : await prisma.$executeRawUnsafe(
        `INSERT OR IGNORE INTO "GamePlay" ("discordId","game","day","guesses","solved","finishedAt") VALUES (?,?,?,?,?,?)`,
        discordId, game, today, JSON.stringify(guesses), solved ? 1 : 0, finishedAt
      );
  if (!Number(wrote)) throw fail(409, "That was two guesses at once. Try again.");
  return gameView(game, pools, answer, { guesses, solved });
}

// --- the leaderboard ------------------------------------------------------------------

// The name and picture a member goes by here: their driver's, else Discord's.
async function membersByDiscord(prisma, ids) {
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

export async function getLeaderboard(prisma, discordId) {
  const today = dayOf();
  const [rows, banned] = await Promise.all([
    prisma.$queryRawUnsafe(`SELECT "discordId","day","guesses","solved" FROM "GamePlay" WHERE "finishedAt" IS NOT NULL`),
    getBannedSet(prisma),
  ]);
  const plays = rows
    .filter((r) => !banned.has(r.discordId))
    .map((r) => ({ discordId: r.discordId, day: r.day, solved: !!Number(r.solved), guesses: JSON.parse(r.guesses).length }));
  const members = await membersByDiscord(prisma, [...new Set(plays.map((p) => p.discordId))]);
  // The Discord id itself stays here; the page only needs to know which is you.
  const table = (from) =>
    rankPlays(plays, today, from).map(({ discordId: id, ...r }) => ({
      ...r, ...(members.get(id) || { name: "Member", photoUrl: null, handle: null }), me: id === discordId,
    }));
  return {
    weekStart: weekStart(today),
    week: table(weekStart(today)),
    allTime: table(null),
    streak: discordId ? streakOf(new Set(plays.filter((p) => p.discordId === discordId).map((p) => p.day)), today) : 0,
  };
}
