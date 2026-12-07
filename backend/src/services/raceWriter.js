// ---------------------------------------------------------------------------
// Persists a race's results and (re)computes its constructor scores.
// Used by both the AC import and the manual results editor.
// ---------------------------------------------------------------------------
import { DEFAULT_POINTS_TABLE } from "./pointsCalculator.js";
import { writeConstructorScores } from "./constructorScores.js";
import { readTransfers, byDriver, teamForRound, syncRosterToTransfers } from "./driverTransfers.js";
import { getSeasonScoring } from "./seasonService.js";
import { invalidateRecordsCache } from "./recordsService.js";
import { invalidateCareerCache } from "./careerService.js";
import { invalidateSeasonReviewCache } from "./seasonReviewService.js";
import { invalidateTeamAllTimeCache } from "./teamAllTimeService.js";
import { invalidateTrackStrengthCache } from "./trackStrengthService.js";
import { invalidateRatingHistoryCache } from "./ratingHistoryService.js";
import { invalidateCardRatingCache } from "./cardRatingService.js";
import { readParentIds } from "../lib/sprintRaces.js";
import { payRace } from "../lib/tokens.js";
import { readRaceClasses, matchClass } from "../lib/raceClasses.js";

// Rejects obviously broken input BEFORE anything is written, with messages an
// admin can act on. Throws a 400-flagged error (the express error handler
// turns err.status into the response code).
function validateResults(results, drivers, teams) {
  const problems = [];
  const driverIds = new Set(drivers.map((d) => d.id));
  const teamIds = new Set(teams.map((t) => t.id));
  const nameOf = new Map(drivers.map((d) => [d.id, d.name]));

  const seenDrivers = new Set();
  const seenPositions = new Map();
  for (const r of results) {
    if (!r.driverId || !driverIds.has(r.driverId)) {
      problems.push(`Unknown driver: ${r.driverId || "(empty)"} (not part of this season)`);
      continue;
    }
    if (seenDrivers.has(r.driverId)) {
      problems.push(`${nameOf.get(r.driverId)} appears twice in the results`);
    }
    seenDrivers.add(r.driverId);

    if (r.subForTeamId && !teamIds.has(r.subForTeamId)) {
      problems.push(`${nameOf.get(r.driverId)}: "drove for" team ${r.subForTeamId} doesn't exist in this season`);
    }
    const status = r.status || "FINISHED";
    if (!["FINISHED", "DNS", "DNF", "DSQ"].includes(status)) {
      problems.push(`${nameOf.get(r.driverId)}: unknown status "${status}"`);
    }
    if (r.penaltySeconds != null && (!Number.isFinite(Number(r.penaltySeconds)) || Number(r.penaltySeconds) < 0)) {
      problems.push(`${nameOf.get(r.driverId)}: penalty seconds must be 0 or greater`);
    }
    if (r.position != null) {
      if (!Number.isInteger(Number(r.position)) || Number(r.position) < 1) {
        problems.push(`${nameOf.get(r.driverId)}: invalid position ${r.position}`);
      } else if (status !== "DNS") {
        // On a multi-class race each class counts its own positions, so two
        // class winners may both be typed in as P1 (lib/raceClasses.js).
        const pos = Number(r.position);
        const key = `${r.carClass || ""}|${pos}`;
        if (seenPositions.has(key)) {
          const where = r.carClass ? ` in ${r.carClass}` : "";
          problems.push(`Position P${pos}${where} is assigned twice (${nameOf.get(seenPositions.get(key))} and ${nameOf.get(r.driverId)})`);
        }
        seenPositions.set(key, r.driverId);
      }
    }
  }

  // Shared cars (driver swap): the co-driver is a driver of this season, is
  // not the row's own driver, and sits in no other car and on no row of their
  // own. Undefined = the caller did not say (the manual editor), and the
  // stored one stays; null = drove alone.
  for (const r of results) {
    if (!r.coDriverId) continue;
    const who = nameOf.get(r.driverId) || r.driverId;
    if (!driverIds.has(r.coDriverId)) {
      problems.push(`${who}: co-driver ${r.coDriverId} is not part of this season`);
    } else if (r.coDriverId === r.driverId) {
      problems.push(`${who} is their own co-driver`);
    } else if (seenDrivers.has(r.coDriverId)) {
      problems.push(`${nameOf.get(r.coDriverId)} is a co-driver and also has a car of their own`);
    } else if (results.filter((x) => x.coDriverId === r.coDriverId).length > 1) {
      problems.push(`${nameOf.get(r.coDriverId)} is the co-driver of more than one car`);
    }
  }

  if (problems.length) {
    const err = new Error(`Results not saved: ${problems.join(" · ")}`);
    err.status = 400;
    throw err;
  }
}

// The same check saveRaceResults runs, for a caller that has to write other
// things first (the import creates the round, renames it, makes its sprint
// row): asked up front, a result list that will be refused leaves nothing
// behind — no empty round on the calendar, no track renamed for nothing.
export async function checkResultsForSeason(prisma, seasonId, results) {
  const seasonWhere = seasonId ? { seasonId } : {};
  const [drivers, teams] = await Promise.all([
    prisma.driver.findMany({ where: seasonWhere, select: { id: true, name: true } }),
    prisma.team.findMany({ where: seasonWhere, select: { id: true } }),
  ]);
  validateResults(results, drivers, teams);
}

// results: [{ driverId, position, status, subForTeamId, penaltySeconds, totalTimeMs }]
// `position` is the RAW finishing position; any time penalties are applied here
// when computing scores (race time + penalty seconds, re-sorted). The raw
// position is what gets stored, so re-opening the round in the editor and
// re-saving is idempotent.
export async function saveRaceResults(prisma, raceId, results) {
  // Constructor scoring must only ever see the race's own season: with several
  // seasons in the DB, an unscoped list would score points to same-named teams
  // of other seasons and pad every other season's teams with zero rows.
  const race = await prisma.race.findUnique({ where: { id: raceId } });
  const seasonWhere = race?.seasonId ? { seasonId: race.seasonId } : {};
  const [drivers, teams, scoring] = await Promise.all([
    prisma.driver.findMany({ where: seasonWhere }),
    prisma.team.findMany({ where: seasonWhere }),
    getSeasonScoring(prisma, race?.seasonId ?? null),
  ]);
  const table = scoring.pointsTable || DEFAULT_POINTS_TABLE;

  // The race's car classes (lib/raceClasses.js): each result's class in the
  // race's own spelling, null on a race in one field. A row the caller sent
  // without the key (the import) keeps the class it had.
  const classes = race ? (await readRaceClasses(prisma, [race.id])).get(race.id) || null : null;

  // Reject broken input before touching the database.
  validateResults(
    results.map((r) => ({ ...r, carClass: r.carClass === undefined ? undefined : matchClass(r.carClass, classes) })),
    drivers,
    teams
  );

  // Snapshot the AC-captured telemetry stored for this round (contacts, grid,
  // best lap, total time, and the distilled telemetry), so a manual results edit
  // — which only carries the fields shown in the editor — preserves the rest
  // instead of wiping it. The manual editor has no grid/best-lap/telemetry
  // inputs, so re-saving a round to fix a driver mapping or a penalty must NOT
  // throw those away. Read raw so it works whether or not the generated client
  // exposes every column yet.
  //
  // IMPORTANT: every AC-derived column MUST be snapshotted here, or the next
  // manual Edit-Results save would blank out backfilled telemetry.
  const TELEMETRY_COLS = [
    "contacts", "envContacts", "cuts", "overtakes", "lapsLed", "laps",
    "cleanLaps", "consistencyMs", "consistencyPct", "gamePenalties", "gamePenaltySeconds",
    "stints",
    // Not telemetry, but preserved the same way: the admin-recorded fastest-lap
    // marker (lib/raceHonours.js) must survive a manual results edit too, and so
    // must the qualifying best lap (quali import or admin-recorded pole lap) —
    // it was missing here before, so a manual edit silently wiped quali times.
    "fastestLap",
    "qualiTimeMs",
    // The car class on a multi-class race: the import knows nothing of it, so
    // re-importing a file must not throw away the classes typed in.
    "carClass",
    // The second driver of a shared car (driver swap). The manual editor that
    // does not know about it must not drop it on a save.
    "coDriverId",
  ];
  const existing = await prisma.$queryRawUnsafe(
    `SELECT "driverId", "teamId", "grid", "bestLapMs", "totalTimeMs", ${TELEMETRY_COLS.map((c) => `"${c}"`).join(", ")} FROM "RaceResult" WHERE "raceId" = ?`,
    raceId
  );
  const prevGrid = new Map(existing.map((r) => [r.driverId, r.grid]));
  const prevBestLap = new Map(existing.map((r) => [r.driverId, r.bestLapMs]));
  const prevTotalTime = new Map(existing.map((r) => [r.driverId, r.totalTimeMs]));
  // driverId -> { col: prevValue } for the telemetry columns.
  const prevTelemetry = new Map(existing.map((r) => [r.driverId, r]));
  const prevTeam = new Map(existing.map((r) => [r.driverId, r.teamId]));

  // A field the caller left off entirely (undefined) keeps whatever the round
  // already had; an explicit value (including null) from the AC import wins.
  const keep = (incoming, prev) => (incoming === undefined ? prev ?? null : incoming ?? null);

  // Stamp each result with the team it was driven for, once, up front — the
  // written rows and the constructor scores below must agree on it.
  //
  // Keyed on the driver rather than on the row (unlike the preserved telemetry
  // above): a round that ALREADY has a team for this driver keeps it, so
  // re-saving an old round after somebody changed teams does not drag their old
  // results along. A driver who is new to the round is stamped with the team
  // they are in now, which for a freshly imported race is simply the truth.
  // A driver swapped into a row therefore brings their OWN team, because the
  // team belongs to the person, not to the captured lap times.
  // A recorded transfer beats all of it. "From round 5 they drive for Ferrari"
  // may have been entered weeks ago, before this round existed as anything but
  // a date; the round applies it the moment it is saved, so nobody has to
  // remember to go and change the roster on the night (driverTransfers.js).
  const driverById = new Map(drivers.map((d) => [d.id, d]));
  const transfers = byDriver(await readTransfers(prisma, { seasonId: race?.seasonId ?? undefined }));
  // The round this classification scores under. A sprint child carries no
  // number of its own (lib/sprintRaces.js) but scores under its event's, so a
  // transfer "from round 5 on" reaches the round-5 sprint the same as the
  // feature race it was run before.
  let roundNo = race?.number ?? null;
  if (roundNo == null && race) {
    const parentId = (await readParentIds(prisma, [race.id])).get(race.id);
    if (parentId) {
      const parent = await prisma.race.findUnique({ where: { id: parentId }, select: { number: true } });
      roundNo = parent?.number ?? null;
    }
  }
  const stamped = results.map((r) => ({
    ...r,
    carClass: classes
      ? matchClass(r.carClass === undefined ? prevTelemetry.get(r.prevDriverId || r.driverId)?.carClass : r.carClass, classes)
      : null,
    teamId:
      teamForRound(transfers.get(r.driverId), roundNo, null) ??
      prevTeam.get(r.driverId) ??
      driverById.get(r.driverId)?.teamId ??
      null,
  }));

  await prisma.$transaction(async (tx) => {
    // Replace this race's results.
    await tx.raceResult.deleteMany({ where: { raceId } });
    await tx.constructorRaceScore.deleteMany({ where: { raceId } });

    for (const r of stamped) {
      // A driver swap in the editor sends prevDriverId = who USED to hold this
      // result row. The captured race data (time, grid, best lap, telemetry)
      // belongs to the row, not the person, so the preserved values follow the
      // swap instead of being dropped.
      const prevKey = r.prevDriverId || r.driverId;
      await tx.raceResult.create({
        data: {
          raceId,
          driverId: r.driverId,
          position: r.status === "DNS" ? null : r.position ?? null,
          // Preserve explicit points the caller kept (historical rounds keep
          // their official points unless a result was actually changed); a null
          // here means "derive from position+status".
          points: r.points ?? null,
          status: r.status || "FINISHED",
          subForTeamId: r.subForTeamId || null,
          penaltySeconds: r.penaltySeconds || 0,
          grid: keep(r.grid, prevGrid.get(prevKey)),
          bestLapMs: keep(r.bestLapMs, prevBestLap.get(prevKey)),
          totalTimeMs: keep(r.totalTimeMs, prevTotalTime.get(prevKey)),
        },
      });
      // Telemetry (contacts + distilled metrics): use the value the import
      // supplied, else preserve the previous one. Written via raw SQL (rather
      // than the create above) so it persists even before the generated client
      // is refreshed for these columns. Only touch columns that end up non-null
      // so a manual edit of an old (telemetry-less) round stays all-null.
      const prev = prevTelemetry.get(prevKey) || {};
      const sets = [];
      const vals = [];
      for (const col of TELEMETRY_COLS) {
        let val = keep(r[col], prev[col]);
        // stints is a TEXT column carrying JSON — the import hands it over as
        // an array, the preserved previous value is already a string.
        if (col === "stints" && val != null && typeof val !== "string") val = JSON.stringify(val);
        if (val != null) {
          sets.push(`"${col}" = ?`);
          vals.push(val);
        }
      }
      // The team this result was driven for, written raw for the same reason as
      // the columns above: it is added by ensureAppSchema at boot, so the
      // generated client may not know about it yet.
      if (r.teamId) {
        sets.push(`"teamId" = ?`);
        vals.push(r.teamId);
      }
      if (sets.length) {
        await tx.$executeRawUnsafe(
          `UPDATE "RaceResult" SET ${sets.join(", ")} WHERE "raceId" = ? AND "driverId" = ?`,
          ...vals,
          raceId,
          r.driverId
        );
      }
    }

    // Recompute constructor scores from the penalty-adjusted classification,
    // using this season's points table. Shared with the transfer service so a
    // re-attributed round is scored by exactly the same rules (constructorScores).
    await writeConstructorScores(tx, raceId, stamped, drivers, teams, table);

    await tx.race.update({
      where: { id: raceId },
      data: { isCompleted: true },
    });

  });

  // Saving this round moves "the next round" on, and a transfer recorded for
  // it has now come: the roster catches up on its own, so from here on the
  // team pages, the standings and the entry list say the new team without
  // anybody going back to the Drivers tab (driverTransfers.js).
  if (race?.seasonId) await syncRosterToTransfers(prisma, race.seasonId);

  // Persist the Steam GUID from a confirmed AC import onto Driver.steamId. The
  // GUID (SteamID64) is a stable per-person identity — far more reliable than
  // the display name — so capturing it here lets a future import auto-map by ID
  // (see acJsonParser). Runs AFTER the results transaction and is entirely
  // best-effort: a steamId write must NEVER abort saving a race. Only the AC
  // import supplies r.driverGuid; the manual results editor doesn't, so this is
  // a no-op there. Raw SQL so it works even before the generated client is
  // refreshed for the new column (same idiom as the telemetry columns above).
  const steamIdConflicts = await reconcileSteamIds(prisma, results, drivers);
  // NABS Tokens for the round, now. The multiplier a member carries moves every
  // day, so what a race pays is decided the night it is imported, not whenever
  // that member next happens to open their points page. payRace fixes the rate
  // per driver and writes the money straight away (lib/tokens.js). Best-effort
  // like the steam ids above: a reward currency must never break an import.
  await payRace(prisma, raceId).catch((e) => console.warn(`[tokens] round not paid: ${e.message}`));
  // New results move the all-time records — drop the Hall of Fame cache so the
  // page reflects the round immediately instead of after the cache TTL.
  invalidateRecordsCache();
  invalidateCareerCache();
  invalidateSeasonReviewCache();
  invalidateTeamAllTimeCache();
  invalidateTrackStrengthCache();
  // New results also reshape the round-by-round rating curves — and the last
  // round of a season turns that season into the next one's card values.
  invalidateRatingHistoryCache();
  invalidateCardRatingCache();
  return { steamIdConflicts };
}

// Writes each confirmed entry's driverGuid onto its Driver.steamId, and returns
// the conflicts the admin should see. Rules:
//   * write only when the driver's steamId is null (first capture);
//   * identical GUID -> nothing to do;
//   * a GUID that would CHANGE an existing steamId is NOT overwritten (a
//     mis-mapping or a shared account) — it's logged and returned as a conflict;
//   * the safety car's GUID is never written;
//   * a missing GUID is normal — skip it.
// Every write is guarded so a failure (e.g. the @@unique([seasonId, steamId])
// tripping on a shared account) is reported, never thrown.
async function reconcileSteamIds(prisma, results, drivers) {
  const conflicts = [];
  const nameOf = new Map(drivers.map((d) => [d.id, d.name]));
  const pending = results.filter((r) => r.driverGuid && !r.isSafetyCar && r.driverId);
  if (!pending.length) return conflicts;

  try {
    // Current steamId for the mapped drivers (raw so it works pre-client-refresh).
    const ids = [...new Set(pending.map((r) => r.driverId))];
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "steamId" FROM "Driver" WHERE "id" IN (${ids.map(() => "?").join(", ")})`,
      ...ids
    );
    const currentById = new Map(rows.map((r) => [r.id, r.steamId ?? null]));

    for (const r of pending) {
      const existing = currentById.get(r.driverId) ?? null;
      if (existing === r.driverGuid) continue; // already captured, identical
      if (existing != null) {
        // Different GUID already stored — do not overwrite.
        console.warn(
          `steamId left unchanged for ${nameOf.get(r.driverId) || r.driverId}: stored ${existing} != import ${r.driverGuid}`
        );
        conflicts.push({
          driverId: r.driverId,
          name: nameOf.get(r.driverId) || r.driverId,
          existing,
          incoming: r.driverGuid,
          reason: "would-change",
        });
        continue;
      }
      try {
        await prisma.$executeRawUnsafe(
          `UPDATE "Driver" SET "steamId" = ? WHERE "id" = ? AND "steamId" IS NULL`,
          r.driverGuid,
          r.driverId
        );
        // Keep the local view current so two entries in one import that map to
        // the same driver don't double-write.
        currentById.set(r.driverId, r.driverGuid);
      } catch (e) {
        // Most likely the @@unique([seasonId, steamId]) tripping: this GUID is
        // already held by another driver in the same season (shared account or
        // a mis-map). Report it; never abort the save.
        console.error(
          `steamId write failed for ${nameOf.get(r.driverId) || r.driverId} (${r.driverGuid}): ${e.message}`
        );
        conflicts.push({
          driverId: r.driverId,
          name: nameOf.get(r.driverId) || r.driverId,
          incoming: r.driverGuid,
          reason: "write-failed",
        });
      }
    }
  } catch (e) {
    // The whole reconciliation is best-effort; a failure here (e.g. the column
    // not existing yet on a fresh DB) must not surface as a failed import.
    console.error("steamId reconciliation skipped:", e.message);
  }
  return conflicts;
}
