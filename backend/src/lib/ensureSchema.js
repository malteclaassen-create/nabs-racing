// ---------------------------------------------------------------------------
// App-level schema upkeep that runs OUTSIDE `prisma migrate`, in raw SQL, on
// every server boot. Same reasoning as ensureDownloadTables in lib/downloads.js:
// the running dev server locks the generated Prisma client engine on Windows,
// so columns/tables that must be writable while the server is up are added by
// hand here (idempotent) and mirrored by a matching migration for production
// (start:prod runs `prisma migrate deploy` first). Keep this in sync with
// schema.prisma and the migration folders by hand.
// ---------------------------------------------------------------------------

import { ensureGameTables } from "../services/gamesService.js";
import { ensureChessTable } from "../services/chessService.js";
import { ensureEndlessTable } from "../services/endlessService.js";
import { ensureDuelTable } from "../services/duelService.js";
import { ensureRoadTables } from "../services/roadService.js";
import { ensurePartyTable } from "../services/roadPartyService.js";
import { getActiveSeries } from "./series.js";
import { adoptBareIngestKey } from "./telemetryKeys.js";
import { adoptRootLaps } from "./telemetryLaps.js";
import { ensureNewsTable } from "./news.js";
import { ensureNewsCommentTable } from "./newsComments.js";
import { ensureNewsReactionTables } from "./newsReactions.js";
import { ensureSeasonAwardTable } from "./seasonAwards.js";
import { ensureWrappedViewTable } from "./wrappedViews.js";
import { ensureTeamSignupTable } from "./teamSignups.js";
import { ensurePushTable } from "./push.js";

// Add a column only if it isn't already there (SQLite has no
// ADD COLUMN IF NOT EXISTS). `def` is everything after the name, e.g. "INTEGER".
// Returns true when the column was actually created, so a caller can run a
// one-time backfill exactly once per database.
async function addColumn(prisma, table, name, def) {
  const cols = await prisma.$queryRawUnsafe(`PRAGMA table_info("${table}")`);
  // A table with no columns is a table that isn't there. Say so and carry on
  // rather than throwing: the whole upkeep is one promise chain with one catch
  // (src/index.js), so a single missing table used to take every section below
  // it down with it — and the sections are independent of each other. The line
  // in the log names the table, which is the thing worth knowing.
  if (!cols.length) {
    console.warn(`schema upkeep: no "${table}" table — skipping column "${name}"`);
    return false;
  }
  if (cols.some((c) => c.name === name)) return false;
  await prisma.$executeRawUnsafe(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${def}`);
  return true;
}

export async function ensureAppSchema(prisma) {
  // --- Phase 1: per-driver-per-race telemetry distilled from the AC race JSON.
  // All nullable: null = "not imported / backfilled for this round yet".
  await addColumn(prisma, "RaceResult", "envContacts", "INTEGER"); // wall / off-track hits
  await addColumn(prisma, "RaceResult", "cuts", "INTEGER"); // sum of per-lap track cuts
  await addColumn(prisma, "RaceResult", "overtakes", "INTEGER"); // estimated on-track passes
  await addColumn(prisma, "RaceResult", "lapsLed", "INTEGER"); // laps led (leader at S/F line each lap)
  await addColumn(prisma, "RaceResult", "laps", "INTEGER"); // laps completed
  await addColumn(prisma, "RaceResult", "cleanLaps", "INTEGER"); // laps within 10s of own best
  await addColumn(prisma, "RaceResult", "consistencyMs", "REAL"); // stdev of clean laps (ms)
  await addColumn(prisma, "RaceResult", "consistencyPct", "REAL"); // simresults-style consistency %
  await addColumn(prisma, "RaceResult", "gamePenalties", "INTEGER"); // in-game penalty count
  await addColumn(prisma, "RaceResult", "gamePenaltySeconds", "REAL"); // in-game penalty seconds

  // --- Qualifying best lap (ms). NOT populated yet: the AC pipeline currently
  // imports RACE JSONs only. Reserved for a future qualifying-session import so
  // PAC can add the sheet's "gap to pole" component (pole = the race's min
  // qualiTimeMs). Read via raw SQL in careerRatingService; null everywhere
  // until the quali files arrive, so the PAC component stays inert (weight 0).
  await addColumn(prisma, "RaceResult", "qualiTimeMs", "INTEGER");

  // --- Full qualifying classification (migration race_quali_json): JSON blob
  // per race from the AC QUALIFY result file — {track, date, entries: [...]}.
  // A blob rather than rows because a quali entrant may have no RaceResult at
  // all (qualified, did not start). Matched drivers' laps also populate
  // RaceResult.qualiTimeMs above. Shown as the Qualifying tab on race results.
  await addColumn(prisma, "Race", "qualiJson", "TEXT");

  // --- Tyre stints (migration result_stints): JSON [{tyre, laps}] distilled
  // from the AC result file's per-lap Tyre field. Feeds the expandable
  // strategy row on stored race results. null = imported before this existed.
  await addColumn(prisma, "RaceResult", "stints", "TEXT");

  // --- Manual race honours (migration result_fastest_lap): the admin can
  // record who took the FASTEST LAP of an archive round by hand (Results tab,
  // "Race honours"), because the early seasons have no AC data to derive it
  // from. A set flag wins over the bestLapMs derivation everywhere (see
  // lib/raceHonours.js). Poles need no column of their own: recording one
  // writes grid = 1, which every consumer already counts.
  await addColumn(prisma, "RaceResult", "fastestLap", "BOOLEAN NOT NULL DEFAULT 0");

  // --- The team a result was driven for (migration result_team). A Driver row
  // holds one team for the whole season, so a mid-season move to another team
  // used to rewrite every round that driver had already driven. Now the round
  // records its own team when it is saved (raceWriter) and keeps it (see
  // lib/resultTeam.js for the order of precedence).
  //
  // The backfill copies the state as it is right now: every result gets the
  // team its driver is in today, which is precisely what the site already
  // shows. So nothing changes visually. It only stops the NEXT transfer from
  // reaching backwards.
  //
  // Deliberately NOT tied to "the boot that created the column", the way the
  // one-time backfills elsewhere in this file are. An unstamped result is not a
  // neutral state: it falls back to the driver's team today, which is the exact
  // behaviour this column exists to end. So every boot fills in whatever is
  // still null — a column added by the migration on one side and by addColumn on
  // the other, a row restored from an older backup, a result written while an
  // older build was running. All of those heal themselves on the next start.
  await addColumn(prisma, "RaceResult", "teamId", "TEXT");
  await prisma.$executeRawUnsafe(
    `UPDATE "RaceResult"
        SET "teamId" = (SELECT "teamId" FROM "Driver" WHERE "Driver"."id" = "RaceResult"."driverId")
      WHERE "teamId" IS NULL`
  );

  // --- Phase 6: admin-picked Driver of the Day for a completed race.
  await addColumn(prisma, "Race", "driverOfTheDayId", "TEXT");
  // Who made the pick (the league's streamer decides each round). Free text.
  await addColumn(prisma, "Race", "driverOfTheDayBy", "TEXT");

  // --- Session format for the announcement (Discord post + upcoming-race
  // panels): qualifying length in minutes, race distance in laps. Optional.
  await addColumn(prisma, "Race", "qualiMinutes", "INTEGER");
  // The round's own points table (JSON array, null = the season's).
  await addColumn(prisma, "Race", "pointsTable", "TEXT");
  await addColumn(prisma, "Race", "raceLaps", "INTEGER");
  // Qualifying split by tier: one session where Tier 2 has the track first and
  // Tier 1 the rest of it (e.g. 12 + 8 of 20 minutes). Both or neither; when
  // set, qualiMinutes above is their sum, so every reader of the plain total
  // keeps working. Raw-SQL only (lib/raceFormat.js), not in the Prisma client.
  await addColumn(prisma, "Race", "qualiT2Minutes", "INTEGER");
  await addColumn(prisma, "Race", "qualiT1Minutes", "INTEGER");

  // --- Sprint + feature weekends (migration race_sprint_format): an F2-style
  // event runs a short sprint before the main race. SINGLE is what every round
  // was before this existed, so the default backfills the whole calendar
  // correctly; raceLaps above keeps meaning the main race (the feature).
  await addColumn(prisma, "Race", "raceFormat", "TEXT NOT NULL DEFAULT 'SINGLE'");
  await addColumn(prisma, "Race", "sprintLaps", "INTEGER");
  // The hidden child row carrying a sprint weekend's SPRINT classification
  // points back at its event here (migration race_parent, lib/sprintRaces.js).
  await addColumn(prisma, "Race", "parentRaceId", "TEXT");

  // --- Division 2 (migration division_two, lib/divisions.js). A second field
  // racing the same evening on the second server, with teams of its own
  // (Team.tier 3). Its classification lives on a hidden child row like the
  // sprint's, told apart by `division` = 2. `capacity2` is that field's grid
  // size (null = the round's own), Season.division2 switches the whole thing
  // on. Driver.division (a Division 2 side of the Reserve pool) is no longer
  // read: one pool for both divisions (lib/divisions.js).
  await addColumn(prisma, "Race", "division", "INTEGER");
  await addColumn(prisma, "Race", "capacity2", "INTEGER");
  await addColumn(prisma, "Season", "division2", "BOOLEAN NOT NULL DEFAULT 0");
  await addColumn(prisma, "Driver", "division", "INTEGER");

  // --- Highlights video of a finished round (migration race_highlights): one
  // pasted link, shown as the Highlights button on the race results. Any
  // http(s) address; see lib/raceHighlights.js.
  await addColumn(prisma, "Race", "highlightsUrl", "TEXT");

  // --- This event's OWN hotlap videos (JSON array of { id, title }). A circuit
  // that hosts two events in a season with two different cars needs a lap per
  // event, not one per track; empty here means the circuit's own laps are shown
  // instead. See lib/raceHotlaps.js.
  await addColumn(prisma, "Race", "hotlapVideos", "TEXT");

  // --- Per-round main-card photo: the Home hero shows the latest round, so
  // each round can carry its own picture of the place it was run at. Without
  // one the hero keeps the season photo, exactly as before (lib/raceHero.js).
  await addColumn(prisma, "Race", "heroImageUrl", "TEXT");

  // --- Race type (migration race_type): CHAMPIONSHIP | TRAINING | SPECIAL.
  // Backfill: rows flagged isSpecialEvent become SPECIAL once (a CHAMPIONSHIP-
  // typed row with the flag set is by definition unmigrated — TRAINING rows
  // carry the flag too but keep their type). isSpecialEvent stays in sync as
  // the derived "not scored" flag every scoring read already filters on.
  await addColumn(prisma, "Race", "type", "TEXT NOT NULL DEFAULT 'CHAMPIONSHIP'");
  await prisma.$executeRawUnsafe(
    `UPDATE "Race" SET "type" = 'SPECIAL' WHERE "isSpecialEvent" = 1 AND "type" = 'CHAMPIONSHIP'`
  );

  // --- Track flag country (migration race_country): ISO alpha-2 per race, the
  // one source of truth for track flags. Backfill only fills NULLs from the
  // static circuit table (+ known outline-less tracks), so admin edits stick.
  await addColumn(prisma, "Race", "country", "TEXT");
  {
    const { staticCountryFor } = await import("./raceCountries.js");
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "id", "track" FROM "Race" WHERE "country" IS NULL`
    );
    for (const r of rows) {
      const code = staticCountryFor(r.track);
      if (code) {
        await prisma.$executeRawUnsafe(`UPDATE "Race" SET "country" = ? WHERE "id" = ?`, code, r.id);
      }
    }
  }

  // --- Phase 5: team-level drop rule. null = legacy behaviour (teams inherit
  // each driver's own dropped rounds); 0 = no team drop; N = drop the N lowest
  // single-driver round contributions from each team's total.
  await addColumn(prisma, "Season", "teamDropWorst", "INTEGER");
  // How teamDropWorst counts: null/'results' = single-driver round scores,
  // 'rounds' = whole team round totals (the official sheet's style).
  await addColumn(prisma, "Season", "teamDropMode", "TEXT");
  // Bonus points for the fastest race lap (0 = none), paid to the classified
  // finisher who set the race's best lap on top of their finishing points.
  await addColumn(prisma, "Season", "fastestLapPoints", "INTEGER NOT NULL DEFAULT 0");
  // The champion when decided by a rule the points do not express (a driver
  // id of the season); null = most points wins.
  await addColumn(prisma, "Season", "championDriverId", "TEXT");

  // --- Phase 9: season visibility. Existing rows default to public (1). New
  // seasons are created private by the admin route; an active season is forced
  // public on activation. Private seasons are hidden from every public read.
  await addColumn(prisma, "Season", "isPublic", "BOOLEAN NOT NULL DEFAULT 1");

  // --- "Coming up" announcement: an upcoming season may advertise itself in
  // the Home/Welcome teaser even while still private. Admin-toggled.
  await addColumn(prisma, "Season", "isAnnounced", "BOOLEAN NOT NULL DEFAULT 0");

  // --- Admin-uploaded hero photo override for the Home/Welcome main card.
  // null = fall back to the static /heroes/s<number>.jpg drop-in convention.
  await addColumn(prisma, "Season", "heroImageUrl", "TEXT");
  // --- A short film the "coming soon" main card plays over and over while the
  // season waits for its opener. null = the photo, as before.
  await addColumn(prisma, "Season", "previewLoopUrl", "TEXT");

  // --- Admin-uploaded car image for the "coming soon" hero panel (migration
  // season_car_image). null = the static /cars/s<number>.jpg convention; if
  // that's missing too the panel disappears entirely (no placeholder).
  await addColumn(prisma, "Season", "carImageUrl", "TEXT");
  // --- Left over from the car unveil, which is gone again: nothing reads or
  // writes these any more. They stay because dropping columns in SQLite means
  // rebuilding the table, and an empty column costs nothing.
  await addColumn(prisma, "Season", "carUnveil", "TEXT");
  await addColumn(prisma, "Season", "carUnveilAt", "TEXT");
  await addColumn(prisma, "Season", "carVideoUrl", "TEXT");
  await addColumn(prisma, "Season", "carCoverUrl", "TEXT");
  await addColumn(prisma, "Season", "carFilmAt", "TEXT");

  // --- Driver rating cards per season (migration season_cards_enabled). The
  // ratings are distilled from race telemetry the early seasons never produced,
  // so a card there would be a guess dressed up as a number. OFF removes the
  // "Cards" view from that season's driver standings and falls the driver page
  // back to a plain avatar. The backfill runs ONCE, at column creation: from
  // then on the admin toggle (Seasons tab) owns the value, so a season switched
  // back on doesn't get switched off again on the next boot.
  {
    const fresh = await addColumn(prisma, "Season", "cardsEnabled", "BOOLEAN NOT NULL DEFAULT 1");
    if (fresh) {
      await prisma.$executeRawUnsafe(`UPDATE "Season" SET "cardsEnabled" = 0 WHERE "number" <= 4`);
    }
  }

  // --- Profile tiles: which of the six headline stat tiles a driver shows on
  // their public profile. JSON array of tile keys; null = all of them.
  await addColumn(prisma, "Driver", "profileTiles", "TEXT");

  // --- Card photo framing: how the profile picture sits on the rating card
  // (JSON {"x":0-100,"y":0-100,"z":1-3}; null = default). Self-service.
  await addColumn(prisma, "Driver", "cardPhotoPos", "TEXT");

  // --- Rating card edition: which unlockable card design the driver chose for
  // THIS season row (a key from lib/cardEditions.js; null = classic). Per-row
  // (a season award), not person-wide like the photo. Self-service on /profile.
  await addColumn(prisma, "Driver", "cardStyle", "TEXT");

  // --- Optional card-only picture: a separate image just for the rating card,
  // so a driver can keep one photo for their profile avatar and a different one
  // (a nicer portrait) on the card. null = the card falls back to the profile
  // picture. Self-service on /profile, raw SQL like photoUrl.
  await addColumn(prisma, "Driver", "cardPhotoUrl", "TEXT");

  // --- Rating card animation switch: null = the card keeps its edition's own
  // baseline motion (glow band, sparkle, gloss sweep); 'off' = a fully still
  // card (reuses the look-book's data-anim="none" state). Self-service on the
  // Edit Driver Card page. Per-row like cardStyle.
  await addColumn(prisma, "Driver", "cardAnim", "TEXT");

  // --- Card-unlock notification bookkeeping: a JSON array of the edition keys
  // this row has already been notified about, so newly-earned editions ping the
  // driver's bell exactly once. First computation seeds it silently (no dump of
  // a veteran's backlog). See lib/notifications.js notifyCardUnlocks.
  await addColumn(prisma, "Driver", "cardUnlocksNotified", "TEXT");

  // --- Cockpit (private driver area): self-set season goals as a JSON array
  // ([{id, text, metric?, target?}]) — private to the driver, per season row.
  await addColumn(prisma, "Driver", "cockpitGoals", "TEXT");
  // Achievements a driver pinned onto their PUBLIC profile (JSON key array,
  // max 3). null = nothing pinned.
  await addColumn(prisma, "Driver", "achievementsPinned", "TEXT");
  // Achievement-unlock bookkeeping, exactly like cardUnlocksNotified: the keys
  // already announced via the bell; the first computation seeds silently.
  await addColumn(prisma, "Driver", "achievementsNotified", "TEXT");

  // --- Special league role, shown on the rating card and profile. null =
  // regular driver; 'safety' = safety car driver. Admin-set (Drivers tab).
  await addColumn(prisma, "Driver", "role", "TEXT");

  // --- A special event's car per sign-up: race number (1..99, one per car on
  // the grid) and the link to the driver's own livery, null = default skin.
  // See lib/eventCars.js.
  await addColumn(prisma, "RaceRsvp", "carNumber", "INTEGER");
  await addColumn(prisma, "RaceRsvp", "liveryUrl", "TEXT");
  // A custom livery the organiser already has from last time: its name.
  await addColumn(prisma, "RaceRsvp", "liveryOld", "TEXT");
  // An admin's own livery deadline for one event (ISO text), null = the usual
  // 25 hours before the start. See lib/eventCars.js.
  await addColumn(prisma, "Race", "liveryClosesAt", "TEXT");

  // --- Car classes of a multi-class race (migration race_classes,
  // lib/raceClasses.js): the race's classes as a JSON list (null = one field)
  // and the class each result's car ran in. Classified per class.
  await addColumn(prisma, "Race", "carClasses", "TEXT");
  await addColumn(prisma, "RaceResult", "carClass", "TEXT");

  // --- Co-driver of a shared car (migration result_co_driver): an endurance
  // race with driver swaps puts two people in one car, and the result file
  // has one row for that car. The row stays the first driver's; the second
  // one rides on it here (a driver id of the same season, null = drove alone).
  await addColumn(prisma, "RaceResult", "coDriverId", "TEXT");

  // --- Admin-set: remove a (deactivated) driver from the public driver
  // standings entirely. Race results and constructor points stay untouched;
  // reactivating the driver clears the flag. Admin Drivers tab.
  await addColumn(prisma, "Driver", "hideFromStandings", "BOOLEAN NOT NULL DEFAULT 0");

  // --- Admin-set manual points for this driver's season (migration
  // driver_manual_points, lib/manualPoints.js): pointsAdjust is added to the
  // computed season total (negative = a deduction), pointsOverride replaces it
  // outright. Both null = the season's own scoring decides, which is every row
  // until an admin types a number in the Seasons tab.
  await addColumn(prisma, "Driver", "pointsAdjust", "INTEGER");
  await addColumn(prisma, "Driver", "pointsOverride", "INTEGER");

  // --- The staff's judgement on this driver's season (migration
  // driver_progress, lib/driverProgress.js), set by hand in the Attendance
  // tab's Activity view: the five labels the league used to keep in a
  // spreadsheet. null = nobody has formed a view yet, which is every row until
  // somebody picks one. Nothing computes it and nothing scores off it.
  await addColumn(prisma, "Driver", "progress", "TEXT");

  // --- Steam GUID (SteamID64) captured from AC race-result imports (migration
  // driver_steam_id). Stable per-person identity, preferred over fuzzy name
  // matching on future imports (see acJsonParser + raceWriter). Unique PER
  // SEASON: a driver has one row per season, so the same SteamID recurs once
  // per season. SQLite treats NULLs as distinct, so the many rows without a
  // captured GUID never collide on this index.
  await addColumn(prisma, "Driver", "steamId", "TEXT");
  // A row the site made by itself for a newcomer nobody has checked yet
  // (lib/newcomers.js). Its name and handle are whatever the newcomer's Discord
  // account said, so no name match ever lands on it (lib/persons.js
  // seasonRowForDriver, the season handover, the in-game report ingest).
  // Cleared once an admin keeps or links the newcomer. Migration
  // member_newcomer.
  await addColumn(prisma, "Driver", "selfMadeAt", "DATETIME");

  // --- Which seats a reserve may take over on the Driver Market, set per
  // driver by an admin (migration reserve_rules, lib/reserveRules.js).
  // div1Rule: null = any Division 1 seat, 'never' = none, 'cover' = only for a
  // round where one of the drivers in div1Cover (JSON array of driver ids) is
  // out. noSubIn: no seat at all, in either division.
  await addColumn(prisma, "Driver", "div1Rule", "TEXT");
  await addColumn(prisma, "Driver", "div1Cover", "TEXT");
  await addColumn(prisma, "Driver", "noSubIn", "BOOLEAN NOT NULL DEFAULT 0");
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "Driver_seasonId_steamId_key" ON "Driver"("seasonId", "steamId")`
  );

  // --- What a driver writes about themselves in their own profile: a short
  // "about me" line and an optional racing number.
  //
  // These two are in schema.prisma and in NO migration — they reached the
  // running database through `prisma db push` and have been there ever since,
  // which is why nothing ever noticed. A database built the documented way
  // (`prisma migrate deploy`) has neither, and the seed dies on the first
  // driver it writes. Here rather than in a new migration on purpose: a
  // migration adding a column the live database already has fails, and
  // `start:prod` runs `prisma migrate deploy` before the server, so the deploy
  // that carried the fix would be the one that stopped booting. addColumn asks
  // first and does nothing when the column is there.
  await addColumn(prisma, "Driver", "bio", "TEXT");
  await addColumn(prisma, "Driver", "number", "INTEGER");

  // --- Self-hosted traffic counter (admin Traffic tab). Aggregated page views
  // per day+path, plus anonymous daily-unique visitor markers (see lib/traffic.js
  // for the privacy story). Raw SQL tables like PersonLink below.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TrafficView" (
    "day"   TEXT NOT NULL,
    "path"  TEXT NOT NULL,
    "views" INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY ("day", "path")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TrafficVisitor" (
    "day"  TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    PRIMARY KEY ("day", "hash")
  )`);

  // --- Driver transfers recorded against a round (migration driver_team_change).
  // "From round 5 they drive for Ferrari": one row per statement, consulted when
  // a round is saved and when a past round has to be re-attributed. See
  // services/driverTransfers.js — the table lives there in raw SQL for the same
  // reason as the tables below it.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "DriverTeamChange" (
    "id"        TEXT NOT NULL PRIMARY KEY,
    "driverId"  TEXT NOT NULL,
    "seasonId"  TEXT,
    "fromRound" INTEGER NOT NULL,
    "teamId"    TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "DriverTeamChange_driverId_fromRound_key" ON "DriverTeamChange"("driverId", "fromRound")`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "DriverTeamChange_seasonId_idx" ON "DriverTeamChange"("seasonId")`
  );

  // --- Multi-series support (migration series_model): Series table + the
  // Season.seriesId column, with an idempotent backfill so every existing
  // season lives in one default series and the site behaves exactly as before.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "Series" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "game" TEXT,
    "description" TEXT,
    "order" INTEGER NOT NULL DEFAULT 0,
    "isActive" BOOLEAN NOT NULL DEFAULT 0,
    "isPublic" BOOLEAN NOT NULL DEFAULT 1,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "Series_slug_key" ON "Series"("slug")`
  );
  await addColumn(prisma, "Season", "seriesId", "TEXT");
  // Admin-picked accent colour (hex). null = default NABS pink. See the
  // frontend derivation in utils/seriesColor.js.
  await addColumn(prisma, "Series", "accentColor", "TEXT");
  // Admin-uploaded dark-mode logo mark. null = the shared default logo-dark.png.
  await addColumn(prisma, "Series", "logoDarkUrl", "TEXT");
  // Admin-uploaded link-preview picture (og:image) for every page of the
  // series. null = the shared og-image.jpg. See lib/pageMeta.js.
  await addColumn(prisma, "Series", "shareImageUrl", "TEXT");
  // Per-page overrides of it, JSON { <page>: <url> } (lib/series.js SHARE_PAGES).
  await addColumn(prisma, "Series", "shareImages", "TEXT");
  // Per-page link-preview wording, JSON { <page>: { title, description } }.
  await addColumn(prisma, "Series", "shareTexts", "TEXT");
  // What the series is: null/'championship' = a season-long league, 'event' =
  // a one-off special event (lib/series.js SERIES_KINDS).
  await addColumn(prisma, "Series", "kind", "TEXT");
  // Promo film (uploaded MP4/WebM) the series' main card plays when nobody is
  // touching the page, and the admin's promo-page switch: the ISO time it was
  // switched on, null = off.
  await addColumn(prisma, "Series", "promoVideoUrl", "TEXT");
  await addColumn(prisma, "Series", "promoAt", "TEXT");
  // A short film the event page's main card loops (muted) instead of playing
  // the promo film once. null = the promo film does that job.
  await addColumn(prisma, "Series", "promoLoopUrl", "TEXT");
  // The promo film for a phone held upright (9:16). null = phones get the
  // landscape film.
  await addColumn(prisma, "Series", "promoPhoneUrl", "TEXT");
  // The headline the event page sets over that loop. null = none.
  await addColumn(prisma, "Series", "promoTagline", "TEXT");
  // Promo page once per browser (0) or every time the series is opened (1).
  await addColumn(prisma, "Series", "promoRepeat", "INTEGER NOT NULL DEFAULT 0");
  // The promo film's captions as JSON (lib/series.js parsePromoCaptions).
  await addColumn(prisma, "Series", "promoCaptions", "TEXT");
  // Default series: created once; the SLUG is the stable URL identity, the
  // NAME is admin-renamable. Seasons without a series (pre-migration data or
  // a fresh seed) are adopted by the active series on every boot.
  await prisma.$executeRawUnsafe(`INSERT INTO "Series" ("id","name","slug","order","isActive","isPublic")
    SELECT 'friday-f1', 'NABS Racing League', 'friday-f1', 0, 1, 1
    WHERE NOT EXISTS (SELECT 1 FROM "Series")`);
  await prisma.$executeRawUnsafe(`UPDATE "Season"
    SET "seriesId" = (SELECT "id" FROM "Series" WHERE "isActive" = 1 ORDER BY "order" LIMIT 1)
    WHERE "seriesId" IS NULL`);
  // Season numbers are unique PER SERIES now (was: globally), so a second
  // series can start with its own Season 1 — mirrors Race.number per season.
  await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "Season_number_key"`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "Season_seriesId_number_key" ON "Season"("seriesId", "number")`
  );

  // --- In-site notifications (migration notifications): the nav-bar bell.
  // recipientId null = broadcast to every member; a discordId = personal.
  // dedupeKey (unique) makes event writes idempotent — see lib/notifications.js.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "Notification" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "recipientId" TEXT,
    "dedupeKey" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "Notification_dedupeKey_key" ON "Notification"("dedupeKey")`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Notification_createdAt_idx" ON "Notification"("createdAt")`
  );
  // --- The Discord login itself. Every column below hangs off this table, and
  // until now nothing created it: it is in schema.prisma, in no migration, and
  // reached the running database through `prisma db push`. On a database built
  // the documented way the next line hit a table that wasn't there, the upkeep
  // threw, and — because the whole chain is one promise with one catch
  // (src/index.js) — everything defined AFTER this point never ran either:
  // feedback, reports, series, person links, the traffic counter. A fresh
  // install came up looking healthy and fell over on the first login.
  //
  // Read and written in raw SQL throughout (lib/members.js, lib/notifications.js),
  // so this DDL is the whole definition, not a mirror of a Prisma-managed one.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "MemberAccount" (
    "discordId" TEXT NOT NULL PRIMARY KEY,
    "username" TEXT NOT NULL,
    "displayName" TEXT,
    "avatarUrl" TEXT,
    "banned" BOOLEAN NOT NULL DEFAULT 0,
    "banReason" TEXT,
    "firstLoginAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastLoginAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "loginCount" INTEGER NOT NULL DEFAULT 1
  )`);
  // When this member last opened the bell — everything newer counts as unread.
  await addColumn(prisma, "MemberAccount", "notificationsSeenAt", "DATETIME");
  // "I want to race": a logged-in account with no driver profile can raise a
  // hand from the Attendance page. Stamp + free-text (race name) shown in the
  // admin Members tab; cleared when the account gets linked or a driver is
  // created for it.
  await addColumn(prisma, "MemberAccount", "raceRequestAt", "DATETIME");
  await addColumn(prisma, "MemberAccount", "raceRequestText", "TEXT");
  // Steam account proved via "Sign in through Steam". Lives on the ACCOUNT
  // because a fresh login has no Driver row yet; copied onto Driver.steamId as
  // soon as one exists (see lib/members.js applyMemberSteamId). Unique, so one
  // Steam account cannot be claimed by two logins — NULLs stay distinct in
  // SQLite, so accounts without one never collide.
  await addColumn(prisma, "MemberAccount", "steamId", "TEXT");
  await addColumn(prisma, "MemberAccount", "steamVerifiedAt", "DATETIME");
  // The round whose race recap this member has already been shown (or closed).
  // One id, not a list: the recap is only ever offered for the newest round,
  // so "seen the newest one" is the whole state. See lib/raceRecap.js.
  await addColumn(prisma, "MemberAccount", "recapSeenRaceId", "TEXT");
  // Second account: the Discord id of this person's MAIN account, set by an
  // admin when one driver logs in with two Discord accounts. A login through
  // this account then acts as the main one (lib/accountLinks.js). Null for an
  // ordinary account.
  await addColumn(prisma, "MemberAccount", "mainDiscordId", "TEXT");
  // A newcomer who signed themselves up (lib/newcomers.js). newDriverAt is when
  // the site made their reserve driver on its own, and stays set until an
  // admin keeps them: it is what puts them on the Members tab's "New drivers"
  // list. turnedAwayAt is when an admin turned them away: their driver and
  // answers are gone, and the site does not sign them up by itself again until
  // an admin links them or creates a driver for them. Migration
  // member_newcomer mirrors both.
  await addColumn(prisma, "MemberAccount", "newDriverAt", "DATETIME");
  await addColumn(prisma, "MemberAccount", "turnedAwayAt", "DATETIME");
  // When an admin took this login off its driver by hand (Members tab Unlink,
  // or clearing the Discord ID in the Drivers tab). From then on only an admin
  // links it again: the site neither recognises it by Steam nor lets it sign
  // itself up. Cleared when an admin links it or makes its driver.
  await addColumn(prisma, "MemberAccount", "manualLinkAt", "DATETIME");
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "MemberAccount_steamId_key" ON "MemberAccount"("steamId")`
  );

  // --- Feedback from the site's visitors (migration feedback): bug reports and
  // feature wishes sent from the floating Feedback button. discordId is set
  // when the sender was signed in, null for a logged-out visitor (who may
  // leave a contact line instead). See lib/feedback.js.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "Feedback" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL DEFAULT 'OTHER',
    "message" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "pageUrl" TEXT,
    "userAgent" TEXT,
    "discordId" TEXT,
    "senderName" TEXT,
    "contact" TEXT,
    "adminNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Feedback_createdAt_idx" ON "Feedback"("createdAt")`
  );

  // --- The thread on a piece of feedback (migration feedback_replies): the
  // admins' answer (author ADMIN) and the sender writing back (author SENDER).
  // Only feedback from a signed-in member can have one. See lib/feedback.js.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "FeedbackReply" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "feedbackId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "authorName" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "FeedbackReply_feedbackId_idx" ON "FeedbackReply"("feedbackId")`
  );
  // Pictures on a reply (migration feedback_reply_images): JSON list of
  // { id, mime, size, name }; the bytes are in feedback-files/. See
  // lib/feedbackFiles.js.
  await addColumn(prisma, "FeedbackReply", "images", "TEXT");

  // --- Incident reports (migration reports): "someone hit me on lap 14".
  // A report is a private conversation between the person who filed it, the
  // driver it names, the admins, and anybody an admin lets in — never public.
  // `source` is SITE for one written on the site and INGAME for one the
  // webPenalty app fired mid-race, which carries a timestamp instead of a lap.
  // See lib/reports.js.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "Report" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "raceId" TEXT,
    "lap" INTEGER,
    "reporterDiscordId" TEXT,
    "reporterName" TEXT,
    "accusedDriverId" TEXT,
    "accusedName" TEXT,
    "body" TEXT NOT NULL DEFAULT '',
    "source" TEXT NOT NULL DEFAULT 'SITE',
    "incidentAt" DATETIME,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "verdict" TEXT,
    "penaltySeconds" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME
  )`);
  // How hard the contact was, in km/h, when the report was pinned to one of the
  // round's recorded contacts. The lap and the wall-clock moment go in the
  // columns that already exist ("lap" and "incidentAt"); this is the only part
  // with nowhere to live.
  await addColumn(prisma, "Report", "contactKph", "INTEGER");
  // How far into the session it happened, in seconds. The one anchor that no
  // clock, date or timezone can spoil: a steward drags the replay's own
  // timeline to it. `incidentAt` says WHEN in the world, this says WHERE in the
  // race, and only the second one survives a server in another country.
  await addColumn(prisma, "Report", "contactSecond", "INTEGER");
  // Which entry of the round's result file the contact is, counting from one.
  // The steward tool the league already runs numbers its own incident list the
  // same way, so this is the fastest way to say "that one" across two programs
  // that share nothing but the file. Counts every event in the file, so the
  // numbers a report carries are not consecutive.
  await addColumn(prisma, "Report", "contactIndex", "INTEGER");
  // Which INCIDENT a report belongs to, for the ones the stewards split into
  // one report per driver involved (routes/admin.js POST /reports/:id/split).
  // Reports sharing this id are the same crash seen from the desk: the steward
  // view shows them together, one decision box per driver, while each driver
  // still has a thread and a decision of their own. The first report's own id
  // doubles as the group id, so a lone report needs nothing written to it.
  await addColumn(prisma, "Report", "incidentGroupId", "TEXT");
  // How much of a decided penalty has actually reached a classification, and
  // when it did. Deciding "five seconds" in the Reports tab still does not put
  // them on the driver by itself — the results editor owns the points — but
  // that editor now fills the number in for you when you open the round, and
  // these two columns are what let it tell a penalty it has already written
  // from one it has not. Without them every visit would stack the same five
  // seconds on again. A steward correcting 5s to 10s afterwards leaves the two
  // differing by five, which is exactly what the editor still has to add.
  await addColumn(prisma, "Report", "appliedSeconds", "INTEGER");
  await addColumn(prisma, "Report", "appliedAt", "DATETIME");
  // What KIND of penalty a decision was, and the licence points it carried.
  // Seconds were the only outcome the desk could record, so a warning, a grid
  // drop for the next round or a disqualification lived in the verdict's prose
  // and nowhere a season total could be added up from. Only TIME ever reaches
  // the results editor (lib/reports.js penaltyTarget); the others are recorded
  // and shown and applied by hand. A NULL kind on a decided penalty is one from
  // before this column, and every one of those was seconds, so it reads as TIME.
  //
  // The points are no longer read or written (the league dropped licence
  // points); the column stays so old databases and new ones agree.
  await addColumn(prisma, "Report", "penaltyKind", "TEXT");
  await addColumn(prisma, "Report", "licencePoints", "INTEGER");
  // Why the stewards decided what they did, as a code from a short list
  // (lib/reports.js DECISION_REASONS), beside the typed verdict.
  await addColumn(prisma, "Report", "decisionReason", "TEXT");
  // A report the driver who filed it took back: closed rather than deleted,
  // with when and why, so it does not just disappear (dbWithdrawReport).
  await addColumn(prisma, "Report", "withdrawnAt", "DATETIME");
  await addColumn(prisma, "Report", "withdrawReason", "TEXT");
  await addColumn(prisma, "Report", "withdrawNote", "TEXT");
  // Reports already filed by the in-game app carry a line quoting the app's own
  // wall clock, which was appended unconditionally. It is the same moment as
  // the report's timestamp seen from another timezone (the relaying machine
  // runs on UTC, the league reads its site from Berlin), so every one of those
  // reports showed two times two hours apart and nothing to say which one a
  // steward should scrub to — see lib/reportClock.js, which now only writes
  // that line when the clocks genuinely disagree.
  //
  // Strips the sentence off the ones already in the table. Idempotent by
  // construction: it only matches text this app generated, and once removed
  // there is nothing left to match. The note is always the last paragraph, so
  // taking everything from the marker on leaves the driver's own words intact.
  await prisma
    .$executeRawUnsafe(
      `UPDATE "Report"
          SET "body" = substr("body", 1, instr("body", char(10) || char(10) || '(The app''s clock read ') - 1)
        WHERE "source" = 'INGAME'
          AND instr("body", char(10) || char(10) || '(The app''s clock read ') > 0`
    )
    .catch(() => {});
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Report_raceId_idx" ON "Report"("raceId")`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "Report_createdAt_idx" ON "Report"("createdAt")`);

  // --- The conversation on a report. `author` is REPORTER, ACCUSED or ADMIN;
  // the byline is stored so a thread still reads correctly after a rename.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ReportMessage" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reportId" TEXT NOT NULL,
    "author" TEXT NOT NULL,
    "authorDiscordId" TEXT,
    "authorName" TEXT,
    "body" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ReportMessage_reportId_idx" ON "ReportMessage"("reportId")`
  );

  // --- Pictures, clips and files hung on one message of a thread.
  //
  // The file itself is NOT under uploads/: that folder is served statically to
  // anybody who knows a URL, and a report is a private conversation. These live
  // in report-files/ and only ever come back through an endpoint that runs the
  // same read check as the thread. `storedName` is the name on disk (a random
  // id plus an extension), `name` is what the uploader called it.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ReportAttachment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "reportId" TEXT NOT NULL,
    "messageId" TEXT,
    "storedName" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "size" INTEGER NOT NULL DEFAULT 0,
    "uploaderDiscordId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    -- Set when the housekeeping sweep has taken the FILE off disk. The row
    -- stays so the thread can say a picture was here and has gone, rather than
    -- a message that used to be a clip becoming silently empty.
    "removedAt" DATETIME
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "ReportAttachment_reportId_idx" ON "ReportAttachment"("reportId")`
  );
  await addColumn(prisma, "ReportAttachment", "removedAt", "DATETIME");

  // --- Extra people an admin has let into one report's thread (a witness, a
  // team mate). Membership is per report, never a blanket permission.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ReportViewer" (
    "reportId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("reportId", "discordId")
  )`);

  // --- People an admin has shut OUT of one report's thread. The opposite of
  // the table above and stronger than it: this beats being the reporter or the
  // driver a report names, both of which are otherwise permanent. It exists
  // because a thread is a conversation between people who have just crashed
  // into each other, and now and then somebody uses it to say something that
  // has no place in it. Shut out is shut out: the thread stops existing for
  // them, they cannot read it and they cannot write in it.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ReportBlock" (
    "reportId" TEXT NOT NULL,
    "discordId" TEXT NOT NULL,
    "name" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("reportId", "discordId")
  )`);

  // --- Phase 3: cross-season person links. One row per driver row that belongs
  // to a person; all driver rows of the same person share one personId.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "PersonLink" (
    "driverId" TEXT NOT NULL PRIMARY KEY,
    "personId" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "PersonLink_personId_idx" ON "PersonLink"("personId")`
  );
  // Links whose driver row is gone. The table has no foreign key, so nothing
  // removes them when the row they name disappears, and deleting a whole season
  // used to leave one behind per driver (the delete route now clears them; this
  // is the sweep for the ones already lying about). Reading one is harmless —
  // the id resolves to nothing — but driver ids are built from the name, so a
  // rebuilt season could hand `takoda_s1` to somebody who then inherits a dead
  // note about who they are. Cheap enough to run every boot, and self-healing
  // if another path ever forgets again.
  await prisma
    .$executeRawUnsafe(`DELETE FROM "PersonLink" WHERE "driverId" NOT IN (SELECT "id" FROM "Driver")`)
    .catch(() => {});

  // --- Server tokens (migration server_tokens): the league's reward currency,
  // a trial feature behind the `tokens_enabled` Setting. Three tables and no
  // foreign keys, so the whole thing can be dropped again in one go if the
  // league decides against it. See lib/tokens.js for what each one holds.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenAccount" (
    "discordId" TEXT NOT NULL PRIMARY KEY,
    "code" TEXT NOT NULL,
    "referredBy" TEXT,
    "referredAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "TokenAccount_code_key" ON "TokenAccount"("code")`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "TokenAccount_referredBy_idx" ON "TokenAccount"("referredBy")`
  );
  // What this member has already been SHOWN (migration token_seen): the balance
  // the nav bar last told them about, and how far down the ledger that was.
  // Everything past those two is news, which is what the "+100" over the token
  // count is built out of. null = never shown anything, so the first visit
  // celebrates nothing.
  await addColumn(prisma, "TokenAccount", "seenBalance", "INTEGER");
  await addColumn(prisma, "TokenAccount", "seenRowId", "INTEGER");
  // The name Discord knows them by (migration token_discord_name), sent by the
  // bot. A member who was invited into the server and never opened the site has
  // nothing else to be called in the admin list but their id.
  await addColumn(prisma, "TokenAccount", "discordName", "TEXT");
  // How active a member is on Discord, ONE ROW PER DAY (migration
  // token_activity). The multiplier looks at the last thirty of them, so what
  // is stored has to be able to shrink again — which a running total cannot.
  // Filled by the league's Discord bot (discord-bot/). With no bot connected
  // there are no rows and every multiplier is a plain 1.0x.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenActivity" (
    "discordId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("discordId", "day")
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "TokenActivity_day_idx" ON "TokenActivity"("day")`
  );
  // A member's race-day totals as they stood when the round started. The bot
  // counts in whole days, so without this the evening itself (everybody in
  // voice for the race) would land in the multiplier the round is paid at.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenActivityCut" (
    "discordId" TEXT NOT NULL,
    "cutAt" INTEGER NOT NULL,
    "day" TEXT NOT NULL,
    "messages" INTEGER NOT NULL DEFAULT 0,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY ("discordId", "cutAt")
  )`);
  // The ledger. A balance is SUM(delta) over these rows, never a stored number:
  // the reconciliation in lib/tokens.js rewrites nothing, it only adds what is
  // missing, and the unique (discordId, refKey) is what stops it paying twice.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenLedger" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "discordId" TEXT NOT NULL,
    "delta" INTEGER NOT NULL,
    "rule" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "detail" TEXT,
    "refKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "TokenLedger_member_ref_key" ON "TokenLedger"("discordId","refKey")`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "TokenLedger_discordId_idx" ON "TokenLedger"("discordId")`
  );
  // A shop order: the member spends, an admin fills it by hand (or declines it,
  // which refunds).
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenRedemption" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "discordId" TEXT NOT NULL,
    "itemKey" TEXT NOT NULL,
    "itemName" TEXT NOT NULL,
    "cost" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "note" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "TokenRedemption_discordId_idx" ON "TokenRedemption"("discordId")`
  );
  // What a round was worth per driver (migration token_race_rate). The
  // multiplier moves every day, so the rate is fixed the first time the round
  // is saved and never rewritten: the race is worth what it was worth that
  // night, whenever the site gets round to paying it out.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenRaceRate" (
    "raceId" TEXT NOT NULL,
    "driverId" TEXT NOT NULL,
    "rate" REAL NOT NULL,
    "stampedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("raceId", "driverId")
  )`);

  // Training laps per driver per race week (migration token_practice). Written
  // by the live relay, one row per driver per week, and read back by
  // lib/practiceTokens.js to decide whether a milestone has been reached.
  // The server is part of the key, and SQLite cannot add a column to a primary
  // key in place. The table has never been anywhere but a laptop, so the old
  // shape is dropped rather than migrated: a week of practice laps is not
  // worth a copy routine that would then live here forever.
  {
    const cols = await prisma.$queryRawUnsafe(`PRAGMA table_info("TokenPractice")`).catch(() => []);
    if (cols.length && !cols.some((c) => c.name === "server")) {
      await prisma.$executeRawUnsafe(`DROP TABLE "TokenPractice"`);
    }
  }
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenPractice" (
    "steamId" TEXT NOT NULL,
    "series" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "server" TEXT NOT NULL DEFAULT '',
    "laps" INTEGER NOT NULL DEFAULT 0,
    "trackKey" TEXT,
    "car" TEXT,
    "lastAt" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("steamId", "series", "period", "server")
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "TokenPractice_period_idx" ON "TokenPractice"("series","period")`
  );

  // Race control: collisions and stopped cars spotted live (services/
  // liveIncidents.js, migration race_control_incidents). Times are epoch ms
  // as REAL, so raw reads come back as plain numbers.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "Incident" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "server" TEXT NOT NULL,
    "sessionKey" TEXT NOT NULL,
    "sessionType" INTEGER,
    "sessionStart" REAL,
    "type" TEXT NOT NULL,
    "driverGuid" TEXT,
    "driverName" TEXT,
    "carId" INTEGER,
    "otherGuid" TEXT,
    "otherName" TEXT,
    "otherCarId" INTEGER,
    "atMs" REAL NOT NULL,
    "raceMs" REAL,
    "x" REAL,
    "z" REAL,
    "spline" REAL,
    "speedKmh" REAL,
    "endedAt" REAL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "resolvedBy" TEXT,
    "createdAtMs" REAL NOT NULL,
    "updatedAtMs" REAL
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS "Incident_session_idx" ON "Incident"("server","sessionKey","atMs")`
  );
  // When a row last changed, so the TV board can ask for changes only.
  await addColumn(prisma, "Incident", "updatedAtMs", "REAL");

  // The live relay's last lap count per driver and server, so a restart picks
  // up where it left off instead of starting from zero (practiceTokens.js).
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "TokenLapMark" (
    "server" TEXT NOT NULL,
    "steamId" TEXT NOT NULL,
    "session" TEXT NOT NULL,
    "startedAt" INTEGER NOT NULL DEFAULT 0,
    "numLaps" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("server", "steamId")
  )`);

  // Profile studio: what each member has put on their profile page.
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ProfileStyle" (
    "discordId" TEXT NOT NULL PRIMARY KEY,
    "theme" TEXT, "banner" TEXT, "frame" TEXT, "nameplate" TEXT,
    "stats" TEXT, "trophies" TEXT, "showcase" TEXT, "effect" TEXT,
    "content" TEXT,
    "updatedAt" DATETIME
  )`);

  // The news desk's articles (lib/news.js, migration news_articles).
  await ensureNewsTable(prisma);
  // ...and the comments under them (lib/newsComments.js, migration news_comments).
  await ensureNewsCommentTable(prisma);
  // ...the reactions on both, and who has seen an article (lib/newsReactions.js).
  await ensureNewsReactionTables(prisma);
  // The awards the league hands out per season (lib/seasonAwards.js,
  // migration season_awards).
  await ensureSeasonAwardTable(prisma);
  await ensureWrappedViewTable(prisma);
  // Team sign-ups for a coming season (lib/teamSignups.js, migration team_signups).
  await ensureTeamSignupTable(prisma);
  // The daily games (services/gamesService.js, migration daily_games).
  await ensureGameTables(prisma);
  // Chess between members (services/chessService.js, migration chess).
  await ensureChessTable(prisma);
  await ensureEndlessTable(prisma);
  await ensureDuelTable(prisma);
  await ensureRoadTables(prisma);
  await ensurePartyTable(prisma);
  // Phones that get the bell as push messages.
  await ensurePushTable(prisma);

  await migrateLiveLinksToSeries(prisma);
  await resetReferralsOnce(prisma);
  await migrateTelemetryToSeries(prisma);
}

// --- The telemetry recorder, once per series ---------------------------------
// One key for the site and one folder of laps became one of each per series
// when the second league got its own race server (lib/telemetryKeys.js,
// lib/telemetryLaps.js). Both existing halves belong to the primary series,
// the only one that was recording: the key so the line already in its server
// config keeps working, the laps so nothing recorded so far disappears from
// its comparison. Each half is idempotent on its own terms — the key copies
// only where the series holds none, the laps move only what still sits at the
// root — so this runs on every boot and is a no-op after the first.
async function migrateTelemetryToSeries(prisma) {
  try {
    const primary = await getActiveSeries(prisma);
    if (!primary?.slug) return;
    if (await adoptBareIngestKey(prisma, primary.slug)) {
      console.log(`[telemetry] recorder key handed to series "${primary.slug}"`);
    }
    const moved = adoptRootLaps(primary.slug);
    if (moved.length) console.log(`[telemetry] laps handed to series "${primary.slug}": ${moved.join(", ")}`);
  } catch (e) {
    console.warn(`[telemetry] per-series handover skipped: ${e.message}`);
  }
}

// --- The Live page's three external links, once per series -------------------
// They used to be three settings for the whole site: the live-timing board, the
// Content Manager join link and the stream. With a second league on a second
// race server that is one set of links too few, so they are stored per series
// now (routes/settings.js).
//
// This hands the existing values to every series that exists at the moment of
// the change, which is what they were already showing. Guarded by a marker so
// it happens once: an admin who later clears a series' link means it, and a
// second run would put the old one back.
async function migrateLiveLinksToSeries(prisma) {
  const MARKER = "live_links_per_series_migrated";
  try {
    const done = await prisma.setting.findUnique({ where: { key: MARKER } });
    if (done) return;
    const slugs = (
      await prisma.$queryRawUnsafe(`SELECT "slug" FROM "Series"`).catch(() => [])
    ).map((r) => r.slug);
    const bases = ["live_timing_url", "live_cm_join_url", "live_stream_url"];
    const rows = await prisma.setting.findMany({ where: { key: { in: bases } } });
    for (const base of bases) {
      const value = rows.find((r) => r.key === base)?.value || "";
      if (!value) continue;
      for (const slug of slugs) {
        const key = `${base}:${slug}`;
        const exists = await prisma.setting.findUnique({ where: { key } });
        if (!exists) await prisma.setting.create({ data: { key, value } });
      }
    }
    await prisma.setting.upsert({
      where: { key: MARKER },
      update: {},
      create: { key: MARKER, value: new Date().toISOString() },
    });
  } catch {
    /* best-effort: a failed copy leaves every series on the built-in defaults */
  }
}

// Invites start again from zero, once. Until now a click on somebody's ?ref=
// link, or joining the Discord through an invite somebody made, credited them,
// and the Discord half credited whoever made the server's everyday link with
// every newcomer. The league's decision: invites count only when the newcomer
// names who brought them in when signing in, and only from now on. So every
// inviter recorded so far is cleared and every point paid for an invite taken
// back. Races and training laps are not touched.
async function resetReferralsOnce(prisma) {
  const MARKER = "token_referrals_reset_v1";
  try {
    const done = await prisma.setting.findUnique({ where: { key: MARKER } });
    if (done) return;
    const removed = await prisma.$executeRawUnsafe(
      `DELETE FROM "TokenLedger" WHERE "rule" IN ('referral_join','referral_race')
          OR "refKey" LIKE 'referral-join:%' OR "refKey" LIKE 'referral-race:%'`
    );
    const cleared = await prisma.$executeRawUnsafe(
      `UPDATE "TokenAccount" SET "referredBy" = NULL, "referredAt" = NULL WHERE "referredBy" IS NOT NULL`
    );
    await prisma.setting.upsert({
      where: { key: MARKER },
      update: {},
      create: { key: MARKER, value: new Date().toISOString() },
    });
    console.log(`[tokens] invites reset: ${Number(cleared) || 0} inviters cleared, ${Number(removed) || 0} payments taken back`);
  } catch (e) {
    console.warn(`[tokens] invite reset failed, will retry on the next start: ${e.message}`);
  }
}
