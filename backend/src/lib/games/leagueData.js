// ---------------------------------------------------------------------------
// What the games know about the league: the public seasons of the main series,
// their numbered rounds with the classified results, the drivers and teams of
// each season, the champions of finished seasons and the cards of the season
// being raced. Read once and kept for a few minutes, since a trivia round or a
// "guess the driver" puzzle is rebuilt from it on every request.
//
// Only public seasons go in: a puzzle must never give away a roster that is
// not out yet.
// ---------------------------------------------------------------------------
import { getActiveSeries, seasonIdsOfSeries } from "../series.js";
import { getActiveSeason, getPrivateSeasonIds } from "../../services/seasonService.js";
import { withPenaltiesApplied, getDriverStandings } from "../../services/standingsService.js";
import { seasonCompleteFromRaces } from "../seasonComplete.js";
import { getCardRatings } from "../../services/cardRatingService.js";
import { trackKeyFor } from "../trackKeys.js";
import { readTrackInfo } from "../trackInfo.js";
import { effectiveTypes, TRACK_TYPES } from "../trackProfile.js";
import { countryFor } from "../../../../frontend/src/data/driverCountries.js";
import { CIRCUITS } from "../../../../frontend/src/data/circuits.js";
import { TRACK_FACTS } from "./trackFacts.js";

const CACHE_MS = 10 * 60 * 1000;
let cache = null; // { at, promise }

export function invalidateLeagueData() {
  cache = null;
}

export async function getLeagueData(prisma) {
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.promise;
  const promise = loadLeagueData(prisma);
  cache = { at: Date.now(), promise };
  promise.catch(() => {
    if (cache?.promise === promise) cache = null;
  });
  return promise;
}

const TYPE_LABEL = Object.fromEntries(TRACK_TYPES.map((t) => [t.key, t.label]));

async function loadLeagueData(prisma) {
  const series = await getActiveSeries(prisma);
  const hidden = await getPrivateSeasonIds(prisma);
  let seasonRows;
  if (series) {
    const ids = (await seasonIdsOfSeries(prisma, series.id)).map((s) => s.id);
    seasonRows = ids.length ? await prisma.season.findMany({ where: { id: { in: ids } } }) : [];
  } else {
    seasonRows = await prisma.season.findMany();
  }
  seasonRows = seasonRows.filter((s) => !hidden.has(s.id)).sort((a, b) => a.number - b.number);
  const seasonIds = seasonRows.map((s) => s.id);

  const [teams, drivers, races] = await Promise.all([
    prisma.team.findMany({ where: { seasonId: { in: seasonIds } } }),
    prisma.driver.findMany({ where: { seasonId: { in: seasonIds } } }),
    prisma.race.findMany({
      where: { seasonId: { in: seasonIds }, isSpecialEvent: false, number: { not: null } },
      include: { results: true },
      orderBy: [{ number: "asc" }],
    }),
  ]);

  const teamById = new Map(
    teams.map((t) => [t.id, { id: t.id, name: t.name, color: t.color, tier: t.tier, seasonId: t.seasonId }])
  );
  const driverById = new Map(
    drivers.map((d) => [
      d.id,
      {
        id: d.id,
        name: d.name,
        seasonId: d.seasonId,
        teamId: d.teamId,
        tier: d.tier,
        number: d.number ?? null,
        country: countryFor(d.id, d.country) || null,
        discordUserId: d.discordUserId || null,
      },
    ])
  );

  const seasons = [];
  for (const s of seasonRows) {
    const own = races.filter((r) => r.seasonId === s.id);
    const complete = seasonCompleteFromRaces(own);
    let champion = null;
    if (complete) {
      try {
        const top = (await getDriverStandings(prisma, s.id)).standings?.[0];
        if (top && (top.total ?? 0) > 0) champion = { driverId: top.driverId, name: top.name };
      } catch {
        /* no champion question for that season, nothing worse */
      }
    }
    seasons.push({ id: s.id, number: s.number, name: s.name, isActive: s.isActive, complete, champion, rounds: own.length });
  }
  const seasonById = new Map(seasons.map((s) => [s.id, s]));

  const roundList = [];
  for (const r of races) {
    if (!r.isCompleted) continue;
    const season = seasonById.get(r.seasonId);
    // Penalties re-rank a classification; the games read it the way the
    // results page shows it.
    const results = withPenaltiesApplied(r.results.map((x) => ({ ...x, raceId: r.id })))
      .filter((x) => driverById.has(x.driverId))
      .map((x) => ({
        driverId: x.driverId,
        position: x.status === "FINISHED" ? x.position ?? null : null,
        status: x.status,
        grid: x.grid ?? null,
        bestLapMs: x.bestLapMs && x.bestLapMs > 0 ? x.bestLapMs : null,
      }));
    roundList.push({
      id: r.id,
      seasonId: r.seasonId,
      seasonNumber: season?.number ?? null,
      seasonName: season?.name || "",
      number: r.number,
      track: r.track,
      key: trackKeyFor(r.track),
      results,
    });
  }

  // The season being raced: the one whose cards the "guess the driver" game
  // reads. Falls back to the newest public one.
  let active = null;
  try {
    const a = await getActiveSeason(prisma, series?.id || null);
    active = a && seasonById.has(a.id) ? seasonById.get(a.id) : null;
  } catch {
    /* fall through */
  }
  if (!active) active = seasons[seasons.length - 1] || null;

  let cards = [];
  if (active) {
    try {
      cards = (await getCardRatings(prisma, active.id)).rows || [];
    } catch {
      cards = [];
    }
  }

  // Every circuit with an outline, with what the clues need. The circuits the
  // league has raced carry their league history too.
  const tracks = [];
  for (const [key, c] of Object.entries(CIRCUITS)) {
    const info = await readTrackInfo(prisma, key).catch(() => null);
    const types = effectiveTypes(info, key).types.map((t) => TYPE_LABEL[t]).filter(Boolean);
    const raced = roundList.filter((r) => r.key === key);
    tracks.push({
      key,
      name: c.circuit,
      country: c.country,
      countryName: c.countryName,
      path: c.path,
      box: c.box,
      types,
      facts: TRACK_FACTS[key] || {},
      raced: raced.map((r) => ({
        seasonNumber: r.seasonNumber,
        seasonName: r.seasonName,
        number: r.number,
        winnerId: r.results.find((x) => x.position === 1)?.driverId || null,
      })),
    });
  }

  return {
    seriesName: series?.name || "NABS",
    seasons,
    activeSeason: active,
    drivers: driverById,
    teams: teamById,
    rounds: roundList,
    cards,
    tracks,
  };
}
