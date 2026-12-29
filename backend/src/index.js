import "dotenv/config";
import express from "express";
import cors from "cors";
import compression from "compression";
import { dirname, join } from "path";
import { fileURLToPath } from "url";
import { existsSync, readFileSync } from "fs";

import standingsRoutes from "./routes/standings.js";
import driversRoutes from "./routes/drivers.js";
import careerRoutes from "./routes/career.js";
import racesRoutes from "./routes/races.js";
import tracksRoutes from "./routes/tracks.js";
import telemetryLapsRoutes from "./routes/telemetryLaps.js";
import eventsRoutes from "./routes/events.js";
import marketRoutes from "./routes/market.js";
import meRoutes from "./routes/me.js";
import cockpitRoutes from "./routes/cockpit.js";
import teamsRoutes from "./routes/teams.js";
import seasonsRoutes from "./routes/seasons.js";
import seriesRoutes from "./routes/series.js";
import settingsRoutes from "./routes/settings.js";
import authRoutes from "./routes/auth.js";
import discordAuthRoutes from "./routes/discordAuth.js";
import steamAuthRoutes from "./routes/steamAuth.js";
import downloadsRoutes from "./routes/downloads.js";
import notificationsRoutes from "./routes/notifications.js";
import feedbackRoutes from "./routes/feedback.js";
import teamSignupRoutes from "./routes/teamSignup.js";
import reportsRoutes from "./routes/reports.js";
import liveIncidentsRoutes from "./routes/liveIncidents.js";
import raceControlRoutes from "./routes/raceControl.js";
import graphicsRoutes from "./routes/graphics.js";
import { clearReserveSignupsOnce } from "./lib/reserveSignupCleanup.js";
import { offerDeclinedDivision2SeatsOnce } from "./lib/division2SeatBackfill.js";
import { rehomeDivisionReportsOnce } from "./lib/reportDivision.js";
import devLoginRoutes from "./routes/devLogin.js";
import { sweepReportFiles } from "./services/reportHousekeeping.js";
import { compressOldBackups } from "./services/backupService.js";
import { startDbMaintenance } from "./services/dbMaintenance.js";
import { IS_DEPLOYED } from "./lib/deployment.js";
import searchRoutes from "./routes/search.js";
import widgetRoutes from "./routes/widget.js";
import shareRoutes from "./routes/share.js";
import contentCheckRoutes from "./routes/contentCheck.js";
import changelogRoutes from "./routes/changelog.js";
import newsRoutes from "./routes/news.js";
import gamesRoutes from "./routes/games.js";
import { sweepChess } from "./services/chessService.js";
import tokensRoutes, { adminRouter as adminTokensRoutes } from "./routes/tokens.js";
import adminRoutes from "./routes/admin.js";
import { initLiveTiming, getBoard, getTrackMapPng, getTrackIds, publicDriverId } from "./services/liveTiming.js";
import { ownSteamIds } from "./lib/liveOwnCar.js";
import { liveCentreLine, liveTrackRoad } from "./lib/trackMaps.js";
import { startMemoryLog } from "./services/memoryDiagnostics.js";
import { serverKeyForSeries, serverConfigForSeries, resolveServerKey, LIVE_SERVERS } from "./lib/liveServers.js";
import {
  seasonHasDivision2, readDivision2Drivers, readReserveDrivers, filledDivision1Seats, division2OnAir, sameSetup,
} from "./lib/divisions.js";
import { getLinkedDriverIds } from "./lib/persons.js";
import { resolveSeasonId as resolveSeasonForLive } from "./services/seasonService.js";
import { boardLiveryColors, boardSkins, getLivery } from "./lib/liveryPreview.js";
import { recordHit } from "./lib/traffic.js";
import { buildLiveChampionship } from "./services/liveChampionshipService.js";
import { isAdminRequest, resolveAdminContext, optionalUser, resolveDriverId } from "./middleware/auth.js";
import {
  buildPageMeta,
  applyPageMeta,
  buildOrganizationJsonLd,
  applyJsonLd,
  pageThemeColor,
  applyThemeColor,
  applyShareImage,
  applyShareText,
  pageShareText,
} from "./lib/pageMeta.js";
import { shareImageFor } from "./lib/sharePictures.js";
import { newsPreview, applyNewsPreview } from "./lib/newsMeta.js";
import { buildRobotsTxt, buildSitemapXml } from "./lib/sitemap.js";
import { readAndroidApp, buildAssetLinks } from "./lib/androidApp.js";
import { APK_URL, publishedRelease } from "./lib/androidRelease.js";
import { buildCrawlLinks, applyCrawlLinks } from "./lib/crawlLinks.js";
import { legacyRedirects, railwayHostRedirect, canonicalUrl, applyCanonical, isKnownRoute, seriesSlugKnown, applyNoindex, isUnlisted } from "./lib/seo.js";
import prisma from "./lib/prisma.js";
import { ensureDownloadTables } from "./lib/downloads.js";
import { ensureAppSchema } from "./lib/ensureSchema.js";
import { refreshArchiveIndex, migrateArchiveLayout } from "./lib/resultsArchive.js";
import { TRACK_EDITOR_ENABLED } from "./lib/features.js";
import { sendGameReminders, sendNewGames } from "./services/gameReminder.js";
import { backfillCardIntro, announceFeatures, ensureRaceReminders, retractArchiveRoundBells } from "./lib/notifications.js";
import { recomputeStintsOnce } from "./lib/stintRecompute.js";
import { syncAllRostersToTransfers } from "./services/driverTransfers.js";
import { moveLentServerLapsOnce } from "./lib/practiceTokens.js";
import { repairImportedRaceTimesOnce, dropPreStartPayoutsOnce } from "./lib/tokens.js";
import { ensureTuning } from "./lib/tokenTuning.js";
import { UPLOADS_DIR } from "./lib/dataDirs.js";
import { avatarThumbRoute } from "./lib/avatarThumbs.js";
import { contentEtag } from "./lib/contentEtag.js";
import { syncChangelogToDiscord, CHANGELOG_POLL_MS } from "./lib/changelogDiscord.js";

// Schema upkeep that runs outside `prisma migrate` (raw SQL — see the comment
// in lib/downloads.js). Idempotent, so it's safe on every boot. Chained so the
// app-wide columns/tables exist before the download tables' backfill runs, and
// the one-time card-unlock catch-up (guarded by its own flag) runs last, once
// the columns it reads are guaranteed to exist.
ensureAppSchema(prisma)
  // The token start day and prices, before anything can pay out on defaults.
  .then(() => ensureTuning(prisma))
  .then(() => ensureDownloadTables(prisma))
  // The results archive is filed per series; learn which season belongs to
  // which, and move the pre-series folders under the first series once.
  .then(() => refreshArchiveIndex(prisma))
  .then(() => migrateArchiveLayout())
  .then(() => backfillCardIntro(prisma))
  // One-time stint recompute, S8 onwards (flag-guarded): carries the stint fix
  // to databases whose races were imported under the old rule — this is the
  // only way it reaches the hosted instance, which has no shell for scripts.
  .then(() => recomputeStintsOnce(prisma))
  // Transfers recorded against a round: the roster catches up with any whose
  // round has come while the server was down (services/driverTransfers.js).
  .then(() => syncAllRostersToTransfers(prisma))
  // Once: the week Server 2 was lent to the Friday league, its laps join the
  // Friday server's week (lib/practiceTokens.js, flag-guarded).
  .then(() => moveLentServerLapsOnce(prisma))
  // Once: imported rounds get their 19:30 back, and a multiplier that was
  // stamped too low because of it is raised and the difference paid
  // (lib/tokens.js, flag-guarded).
  .then(() => repairImportedRaceTimesOnce(prisma))
  // Once: what a restart paid for rounds before the token start day is taken
  // back (lib/tokens.js, flag-guarded).
  .then(() => dropPreStartPayoutsOnce(prisma))
  // Once: the sign-ups reserves had made before they could only get in through
  // the Driver Market are taken off (lib/reserveSignupCleanup.js, flag-guarded).
  .then(() => clearReserveSignupsOnce(prisma))
  // Once: Division 2 drivers who had declined before their no put the seat on
  // the Driver Market get it put up now (lib/division2SeatBackfill.js,
  // flag-guarded). After the line above, so no reserve is told about a seat
  // while still down as signed up.
  .then(() => offerDeclinedDivision2SeatsOnce(prisma))
  // Once: the reports Division 2 drivers filed about rounds already raced move
  // onto their Division 2 race (lib/reportDivision.js, flag-guarded).
  .then(() => rehomeDivisionReportsOnce(prisma))
  // One-off feature announcements (broadcasts, deduped so reboots never repeat).
  .then(() => announceFeatures(prisma))
  // Bells rung by filling in a past season's results go again (lib/notifications.js).
  .then(() => retractArchiveRoundBells(prisma))
  .catch((e) => console.error("schema upkeep:", e));

const app = express();
const PORT = process.env.PORT || 4000;

// In production a reverse proxy / hosting edge (Railway, Cloudflare, Caddy, a
// dev tunnel) sits in front, so the direct peer is the proxy. Trust its
// X-Forwarded-* headers so req.ip is the real visitor — otherwise the admin
// login limiter would count ALL visitors as one IP and lock everyone out
// together after a few failed attempts.
app.set("trust proxy", 1);

// The Railway address sends every page to the league domain, so search
// engines stop keeping a second copy of the site there (lib/seo.js). First,
// so robots.txt and the sitemap redirect too.
app.use(railwayHostRedirect());

const origins = (process.env.CORS_ORIGIN || "http://localhost:5173")
  .split(",")
  .map((s) => s.trim());

app.use(cors({ origin: origins }));

// Gzip everything compressible on the way out. The built frontend bundle alone
// is ~980 kB of JavaScript and was being sent verbatim; compressed it is ~275 kB,
// so this saves roughly 700 kB on every first visit — the single biggest win for
// anyone loading the site on phone data. Already-compressed formats (png, jpg,
// woff2, zip) are skipped automatically, and a response can opt out with the
// header `Cache-Control: no-transform`.
app.use(
  compression({
    filter(req, res) {
      // The mod catalogue streams with HTTP range support so a multi-gigabyte
      // download can be paused and resumed. Compression rewrites the body and
      // drops Content-Length, which breaks resuming — and those files (zip/7z)
      // are already compressed anyway. Never touch that route, whatever the
      // file inside happens to be.
      if (req.path.startsWith("/api/downloads/") && req.path.endsWith("/file")) return false;
      return compression.filter(req, res);
    },
  })
);

// Baseline browser protections. Deliberately NOT a full Content-Security-Policy
// for the site itself: profile pictures come straight from Discord's CDN and
// the theme switch runs an inline script in index.html, so a strict policy
// would need a careful allowlist first. These four are safe as they stand.
app.use((req, res, next) => {
  // Don't let a browser guess a file's type against what we declared.
  res.setHeader("X-Content-Type-Options", "nosniff");
  // Clickjacking: nobody may frame the site to trick members into clicking.
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  // Don't hand full URLs (which can name a driver or a race) to other sites.
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  // No page here needs the camera, microphone or location.
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  next();
});

// A live game sends little and often, so nothing big gets in there.
app.use("/api/games/live", express.json({ limit: "16kb" }));
app.use(express.json({ limit: "12mb" }));

// Works out once per request whether this caller is currently an admin, so the
// public read routes can show private seasons to an admin without a database
// round trip each time they ask. Must sit ahead of every router below.
app.use(resolveAdminContext);

app.get("/api/health", (req, res) => res.json({ ok: true }));

// Anonymous page-view beacon for the admin Traffic tab (see lib/traffic.js:
// no cookies, nothing personal stored, bots and admin pages filtered out).
// Always answers 204 — analytics must never break or slow the site.
app.post("/api/hit", (req, res) => {
  recordHit(prisma, {
    path: req.body?.path,
    ip: req.ip,
    userAgent: req.headers["user-agent"],
  }).catch(() => {});
  res.status(204).end();
});

// User-uploaded files (e.g. driver profile pictures from /api/me/photo). Served
// under /api/* on purpose so they go through the Vite proxy in both dev and the
// shared preview build — see the comment in routes/me.js. Long cache is safe:
// the stored URLs carry a ?v=<timestamp> that changes on every re-upload.
const __dir = dirname(fileURLToPath(import.meta.url));
// Small copies of profile pictures (?w=96|192|384) for the avatar discs; any
// other request falls through to the originals below. See lib/avatarThumbs.js.
app.get("/api/uploads/avatars/:file", avatarThumbRoute);
app.use("/api/uploads", express.static(UPLOADS_DIR, {
  maxAge: "30d",
  immutable: true,
  // These files are uploaded through the admin area and then served from the
  // SAME origin as the site. An SVG is allowed to contain <script>, so opening
  // a booby-trapped logo URL directly would run that script as if the league
  // site had written it. The sandbox + locked-down CSP below neutralises that
  // while leaving the file perfectly usable as an <img> (image rendering never
  // executes scripts anyway), so SVG logos keep working as before.
  setHeaders(res) {
    res.setHeader("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    res.setHeader("X-Content-Type-Options", "nosniff");
  },
}));

// The API answers questions, it is not a set of pages. robots.txt opens the
// public read endpoints for CRAWLING, because a crawler that cannot fetch
// /api/standings/drivers renders this site as a heading above nothing (the whole
// story is in lib/sitemap.js, API_ALLOW). This header is the other half of that
// deal: fetch it to render a page, never list the raw JSON as a result of its
// own. Deliberately mounted BELOW /api/uploads, whose driver photos and team
// logos are the one thing here that IS worth turning up in a search.
app.use("/api", (req, res, next) => {
  res.setHeader("X-Robots-Tag", "noindex");
  next();
});

// Live timing (Assetto Corsa Server Manager relay). REST snapshot for fallback/
// debugging; the live stream is the WebSocket at /api/live/ws (set up below).
// Every live read resolves WHICH race server through the series it's for
// (?series=<slug>, admin-assigned; none = the first server).
app.get("/api/live/timing", async (req, res) =>
  res.json(getBoard(await resolveServerKey(prisma, { series: req.query.series, server: req.query.server })))
);

// Is anything actually happening right now? Two numbers and a word, so the nav
// bar can carry a live dot on its Live item without every page pulling the whole
// timing board (which is the full grid with sectors, stints and positions —
// kilobytes, several times a minute, on every page of the site).
//
// Nothing anywhere told a visitor a session was running: Live Timing sat in the
// nav looking exactly the same on a Tuesday afternoon as it does mid-race, so
// the one moment the page is worth opening was the one moment nothing pointed
// at it. `stale` is the relay's own "no upstream data for 75 seconds" flag, and
// a quiet server still reports every ~30s, so this only says live when it is.
app.get("/api/live/status", async (req, res) => {
  try {
    const board = getBoard(await resolveServerKey(prisma, { series: req.query.series, server: req.query.server }));
    const onTrack = (board.entries || []).filter((e) => e.onTrack).length;
    res.json({
      live: !!board.ok && !board.stale && !!board.session,
      onTrack,
      session: board.session?.type || null,
      track: board.session?.trackName || board.session?.track || null,
    });
  } catch {
    // Never let a decoration break a page: unknown simply reads as "not live".
    res.json({ live: false, onTrack: 0, session: null, track: null });
  }
});

// Every race server at once, so the Live page's switch can say which of them
// has somebody out on track. Two servers means two boards, and until now a
// viewer could only ever see the one their series is assigned to: a session
// running on the other was invisible, on the very page whose job is to say
// whether anything is happening.
//
// Cheap on purpose, because the page polls it: both boards are already in
// memory (the relays hold them open regardless of who is watching), so this
// reads them and counts. No upstream call is made here.
app.get("/api/live/servers", async (req, res) => {
  try {
    // The series' assignment is the default the switch opens on, and stays the
    // one a fresh visitor gets. `only` means this league races on that board and
    // nowhere else: the other server is then left out entirely, and the page's
    // switch disappears by itself (it hides below two servers).
    const { key: defaultKey, only, off } = await serverConfigForSeries(prisma, req.query.series);
    // A series on no server has no board to switch between.
    if (off) return res.json({ defaultKey: null, noServer: true, servers: [] });
    // Division 2 (lib/divisions.js) races on the other server at the same
    // time. `division2Key` says which server that is for the whole season (the
    // admin import finds Division 2's result there, days after the race too).
    const seasonId = await resolveSeasonForLive(prisma, undefined, { series: req.query.series }).catch(() => null);
    const div2 = seasonId ? await seasonHasDivision2(prisma, seasonId) : false;
    const div2Key = div2 ? LIVE_SERVERS.find((srv) => srv.key !== defaultKey)?.key || null : null;
    // The PAGE offers the two boards by division only while that race is on:
    // race day, and the same circuit on both servers (division2OnAir). Then
    // both are shown whatever `only` says, because the second one is not
    // somebody else's race. The rest of the week the second server is a
    // practice server again and the series' own assignment decides, as it did
    // before Division 2 existed.
    const setupOf = (key) => ({ track: getTrackIds(key), entries: getBoard(key).entries });
    const onAir = div2Key
      ? await division2OnAir(prisma, seasonId, {
          mainTrack: getTrackIds(defaultKey),
          otherTrack: getTrackIds(div2Key),
          mainCars: getBoard(defaultKey).entries,
          otherCars: getBoard(div2Key).entries,
        })
      : false;
    // Outside of that, a second server only shows up beside the series' own
    // when it runs the same circuit with the same car. Anything else on it is
    // not this league's session, and the page stays on one board.
    const main = setupOf(defaultKey);
    const shown = onAir
      ? [LIVE_SERVERS.find((srv) => srv.key === defaultKey), LIVE_SERVERS.find((srv) => srv.key === div2Key)].filter(Boolean)
      : only
        ? LIVE_SERVERS.filter((srv) => srv.key === defaultKey)
        : LIVE_SERVERS.filter((srv) => srv.key === defaultKey || sameSetup(main, setupOf(srv.key)));
    res.json({
      defaultKey,
      division2Key: div2Key,
      divisionsOnAir: onAir,
      servers: shown.map((srv) => {
        const board = getBoard(srv.key);
        return {
          key: srv.key,
          name: onAir ? (srv.key === div2Key ? "Division 2" : "Division 1") : srv.name,
          division: onAir ? (srv.key === div2Key ? 2 : 1) : null,
          isDefault: srv.key === defaultKey,
          // Same test the nav bar's dot uses: connected, not stale, and a
          // session actually loaded. A quiet server still reports in, so this
          // says live only when it is.
          live: !!board.ok && !board.stale && !!board.session,
          onTrack: (board.entries || []).filter((e) => e.onTrack).length,
          session: board.session?.type || null,
          track: board.session?.trackName || board.session?.track || null,
        };
      }),
    });
  } catch {
    // A switch that cannot answer should disappear, not break the page.
    res.json({ defaultKey: null, servers: [] });
  }
});

// The real overhead track map (proxied + cached from the server manager's public
// content), drawn under the live car dots. 404 until a track with a usable map is
// loaded; the frontend then falls back to the stylised outline. The ?v= token in
// the board's session.map busts the browser cache when the track changes.
app.get("/api/live/map.png", async (req, res) => {
  const png = getTrackMapPng(await resolveServerKey(prisma, { series: req.query.series, server: req.query.server }));
  if (!png) return res.status(404).json({ error: "No track map" });
  res.setHeader("Content-Type", "image/png");
  res.setHeader("Cache-Control", "public, max-age=300");
  res.send(png);
});

// The cars on the board as they look: a special event has no teams, so its live
// page colours and pictures each car by its skin (lib/liveryPreview.js). The
// colours are a separate read and not part of the board because they only change
// when somebody new joins, and the board goes out several times a second.
app.get("/api/live/liveries", async (req, res) => {
  try {
    const key = await resolveServerKey(prisma, { series: req.query.series, server: req.query.server });
    const server = LIVE_SERVERS.find((s) => s.key === key);
    res.json(server ? await boardLiveryColors(server, getBoard(key)) : {});
  } catch {
    // Colour is a decoration: without it the rows stay as they were.
    res.json({});
  }
});

// One car's picture. Only for a skin on that server's board right now, so this
// cannot be used to pull anything else through us.
app.get("/api/live/livery.jpg", async (req, res) => {
  const { car, skin } = req.query;
  const key = await resolveServerKey(prisma, { series: req.query.series, server: req.query.server });
  const server = LIVE_SERVERS.find((s) => s.key === key);
  const onBoard = server && boardSkins(getBoard(key)).some((c) => c.car === car && c.skin === skin);
  const livery = onBoard ? await getLivery(server, car, skin) : null;
  if (!livery?.image) return res.status(404).json({ error: "No picture of that car" });
  res.setHeader("Content-Type", "image/jpeg");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(livery.image);
});

// The circuit's AI line (what the map.png band is drawn around) as a line in
// world metres, starting at the start line, so the live map can colour it by sector (lib/trackMaps.js). Kept
// off the board on purpose: it is a few hundred points that never change, and
// the board goes out to every viewer several times a second. 404 when the
// track's AI line is not served; the map then draws the track as before.
app.get("/api/live/track-line", async (req, res) => {
  try {
    const ids = getTrackIds(await resolveServerKey(prisma, { series: req.query.series, server: req.query.server }));
    // `road=1`: the road's two edges instead, for the map's 3D view
    // ({ road: { track: { left, right }, pit } }, [x, z] pairs in world
    // metres, counted from the start line like the line above). 404 without
    // them; the 3D view then lays a road of standard width along the line.
    if (req.query.road === "1") {
      const road = ids ? await liveTrackRoad(ids.track, ids.layout) : null;
      if (!road) return res.status(404).json({ error: "No track edges" });
      res.setHeader("Cache-Control", "public, max-age=300");
      return res.json({ road });
    }
    const line = ids ? await liveCentreLine(ids.track, ids.layout) : null;
    if (!line) return res.status(404).json({ error: "No track line" });
    res.setHeader("Cache-Control", "public, max-age=300");
    res.json({ line });
  } catch {
    res.status(404).json({ error: "No track line" });
  }
});

// Which cars on the live board are the signed-in member's own, as the
// pseudonymous ids the board uses, so the map's pit window can open on their
// car by itself. Only ever their own ids, and only to them: the real Steam
// ids stay here. Signed out (or no Steam id on file) is an empty list, not a
// 401, so a visitor's page never treats it as a dead session.
//
// `division` is the field they race in this season when it runs Division 2
// (lib/divisions.js): 2 sends a Division 2 driver to their own race's board
// when they open the page, instead of Division 1's (the Live page does that
// only while that race is on, see /api/live/servers; the standings and results
// pages follow it all season). null when the season has one field or they
// race in none.
app.get("/api/live/me", optionalUser, async (req, res) => {
  res.setHeader("Cache-Control", "private, no-store");
  let guids = [];
  try {
    guids = (await ownSteamIds(prisma, req.user)).map((id) => publicDriverId(id));
  } catch {
    /* no Steam ids: no own cars */
  }
  let division = null;
  try {
    const driverId = req.user ? await resolveDriverId(prisma, req.user) : null;
    const seasonId = driverId
      ? await resolveSeasonForLive(prisma, undefined, { series: req.query.series }).catch(() => null)
      : null;
    if (seasonId && (await seasonHasDivision2(prisma, seasonId))) {
      const [mine, div2, reserves] = await Promise.all([
        getLinkedDriverIds(prisma, driverId),
        readDivision2Drivers(prisma, seasonId),
        readReserveDrivers(prisma, seasonId),
      ]);
      const rows = await prisma.driver.findMany({ where: { id: { in: mine }, seasonId }, select: { id: true } });
      if (rows.length) division = rows.some((r) => div2.has(r.id)) ? 2 : 1;
      // A reserve races in Division 2, except on a night they took over a
      // Division 1 seat: the season's next open round decides.
      if (division === 1 && rows.some((r) => reserves.has(r.id))) {
        const next = await prisma.race.findFirst({
          where: { seasonId, isCompleted: false, isSpecialEvent: false },
          orderBy: [{ date: "asc" }, { number: "asc" }],
          select: { id: true },
        });
        const filled = next ? await filledDivision1Seats(prisma, next.id) : new Set();
        if (!rows.some((r) => filled.has(r.id))) division = 2;
      }
    }
  } catch {
    /* unknown: the page opens on the series' own board, as before */
  }
  res.json({ guids, division });
});

// Race control: incidents (collisions, stopped cars) for stewards.
app.use("/api/live/incidents", liveIncidentsRoutes);
// Race control: pairing code and the game app's collision line.
app.use("/api/race-control", raceControlRoutes);
// The posters, read only, for members with the graphics role.
app.use("/api/graphics", graphicsRoutes);

// Live championship projection: standings as if the RUNNING race ended in the
// current order. Only active while a league race is on (see the service's
// guards); otherwise { active: false }. Admins can demo it off race day with
// ?simulate=1 (uses the next uncompleted race + a reshuffled current top).
app.get("/api/live/championship", async (req, res, next) => {
  try {
    const simulate = req.query.simulate === "1" && isAdminRequest(req);
    const serverKey = await resolveServerKey(prisma, { series: req.query.series, server: req.query.server });
    // The Division 2 board (lib/divisions.js) is a field of its own: the
    // projection reads the main race's standings, so it does not apply there.
    const { key: mainKey } = await serverConfigForSeries(prisma, req.query.series);
    if (serverKey !== mainKey) {
      const seasonId = await resolveSeasonForLive(prisma, undefined, { series: req.query.series }).catch(() => null);
      if (seasonId && (await seasonHasDivision2(prisma, seasonId))) return res.json({ active: false, reason: "division-2" });
    }
    const board = getBoard(serverKey);
    res.json(await buildLiveChampionship(prisma, board, { simulate }));
  } catch (e) {
    next(e);
  }
});

// Public
app.use("/api/standings", standingsRoutes);
app.use("/api/drivers", driversRoutes);
app.use("/api/career", careerRoutes);
app.use("/api/races", racesRoutes);
app.use("/api/tracks", tracksRoutes);
// Telemetry laps: the in-game recorder posts here (key-gated), /tools reads.
app.use("/api/telemetry-laps", telemetryLapsRoutes);
app.use("/api/events", eventsRoutes);
app.use("/api/market", marketRoutes);
app.use("/api/me/cockpit", cockpitRoutes); // before /api/me: the more specific mount wins
app.use("/api/me", meRoutes);
app.use("/api/teams", teamsRoutes);
app.use("/api/seasons", seasonsRoutes);
app.use("/api/series", seriesRoutes);
app.use("/api/settings", settingsRoutes);
app.use("/api/auth/discord", discordAuthRoutes);
app.use("/api/auth/steam", steamAuthRoutes);
app.use("/api/downloads", downloadsRoutes);
// "Checksum failed" self-service: the race server's own file hashes.
app.use("/api/content-check", contentCheckRoutes);
app.use("/api/notifications", notificationsRoutes);
app.use("/api/feedback", feedbackRoutes);
app.use("/api/team-signup", teamSignupRoutes);
app.use("/api/reports", reportsRoutes);
// The league's articles and the desk they are written at (routes/news.js).
app.use("/api/news", newsRoutes);
app.use("/api/games", gamesRoutes);
// Signing in as any driver, for testing both sides of a report on one machine.
// The router refuses to mount on anything that looks like a deployment, and
// refuses every request that did not come from the loopback address. See the
// note at the top of routes/devLogin.js — it is an authentication bypass and it
// is treated as one.
if (!IS_DEPLOYED) app.use("/api/dev", devLoginRoutes);
app.use("/api/search", searchRoutes);
// The iPhone home screen widget: next round, last podium, top five (public).
app.use("/api/widget", widgetRoutes);
app.use("/api/share", shareRoutes);
// The site's own changelog, from merged pull requests on GitHub.
app.use("/api/changelog", changelogRoutes);
// Server tokens — the reward currency. A trial feature: while its switch is off
// the member routes answer "not available" and the site shows no door to them
// (see lib/tokens.js). The admin half carries the switch, so it always mounts.
app.use("/api/tokens", tokensRoutes);
app.use("/api/admin/tokens", adminTokensRoutes);

// Admin
app.use("/api/admin", authRoutes); // /api/admin/login
app.use("/api/admin", adminRoutes); // everything else (auth-guarded)

// Search engines: what may be crawled, and the list of pages worth crawling.
// Generated per request because the site's address is not fixed (localhost, a
// tunnel, the league domain, and whatever the admin uses after the handover) —
// a sitemap naming the wrong host is worse than none. `trust proxy` is set
// above, so the protocol is the one the visitor actually used.
const publicOrigin = (req) => `${req.protocol}://${req.get("host")}`;

// Digital Asset Links: the domain vouching for the Android app, which is what
// lets the Play Store version run without a browser bar across the top (see
// lib/androidApp.js). Chrome and Google's verifier fetch this exact path.
//
// It sits HERE, above the static handler and the SPA fallback, for two reasons:
// a dot-folder is not something express.static reliably serves, and the
// catch-all below would hand out index.html for it — a verifier reading HTML
// where it expects JSON simply reports the app as unverified, with no clue why.
//
// 404 while the league has not published an app yet: honest, and easy to tell
// apart from a file that exists but disagrees with the app.
app.get("/.well-known/assetlinks.json", async (req, res, next) => {
  try {
    const links = buildAssetLinks(await readAndroidApp(prisma));
    if (!links) return res.status(404).json({ error: "No Android app is configured for this site" });
    res.type("application/json");
    // Short, not immutable: a re-signed app needs its new fingerprint to take
    // effect the same day, not next week.
    res.setHeader("Cache-Control", "public, max-age=300");
    res.send(JSON.stringify(links, null, 2));
  } catch (e) {
    next(e);
  }
});

// The Android app as a download (lib/androidRelease.js): /android.apk is the
// short address to hand out, and the app asks /api/app/android whether it is
// still the newest. A version whose file is still being built is not named yet:
// the link gives the one before it, and no app is told to update.
app.get("/android.apk", async (req, res) => {
  const release = await publishedRelease();
  // Not cached: the next release has to be what the link gives the same day.
  res.setHeader("Cache-Control", "no-cache");
  res.redirect(302, release?.url || APK_URL);
});

app.get("/api/app/android", async (req, res) => {
  const release = await publishedRelease();
  if (!release) return res.status(404).json({ error: "There is no new Android app yet" });
  res.setHeader("Cache-Control", "public, max-age=300");
  res.json(release);
});

app.get("/robots.txt", (req, res) => {
  res.type("text/plain");
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(buildRobotsTxt(publicOrigin(req)));
});

app.get("/sitemap.xml", async (req, res, next) => {
  try {
    const xml = await buildSitemapXml(prisma, publicOrigin(req));
    res.type("application/xml");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(xml);
  } catch (e) {
    next(e);
  }
});

// Optionally serve the built frontend from this same process, so the whole site
// (website + API + downloads) runs as ONE program under ONE origin — no separate
// web server needed. Only kicks in when a production build exists
// (frontend/dist); local dev has no dist, so nothing changes there (the Vite dev
// server keeps serving the site and proxying /api here).
const DIST_DIR = join(__dir, "../../frontend/dist");
// The file types the build precompresses, mapped to the Content-Type the
// browser must still see. Written out rather than guessed from the name,
// because the name it would guess from ends in ".br".
// (res.type() appends the charset for the text formats, same as express.static.)
const PRECOMPRESSED_TYPES = {
  js: "application/javascript",
  mjs: "application/javascript",
  css: "text/css",
  json: "application/json",
  map: "application/json",
  svg: "image/svg+xml",
  txt: "text/plain",
  xml: "application/xml",
};
if (existsSync(join(DIST_DIR, "index.html"))) {
  // Old flat addresses (/drivers, /races, …) answer with a real redirect into
  // the series they belong to, instead of the app rewriting the address after
  // it has loaded. Before the static files, so it also catches a crawler.
  app.use(legacyRedirects(prisma));
  // Hand out the ready-made .br / .gz copies the build wrote next to each
  // hashed asset (frontend/scripts/precompress-assets.mjs). The compression
  // middleware above would otherwise gzip the same unchanged bundle again for
  // every visitor, at zlib's fast-and-weak default level; brotli-11 from the
  // build is both smaller and free at request time.
  //
  // Only /assets/ — those names carry a content hash, so the pair of files can
  // never drift apart. Everything else (API answers, uploads, index.html, which
  // is rewritten per request) keeps going through compression() as before.
  app.use("/assets", (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();

    let rel;
    try {
      rel = decodeURIComponent(req.path);
    } catch {
      return next(); // malformed escape: let express.static deal with it
    }
    // Nothing may reach outside the assets folder, and only the file types the
    // build actually precompresses are worth looking up.
    if (rel.includes("\0") || rel.includes("..")) return next();
    const type = PRECOMPRESSED_TYPES[(rel.match(/\.([a-z0-9]+)$/i)?.[1] || "").toLowerCase()];
    if (!type) return next();

    // Brotli first where the client takes it (smaller), gzip otherwise. Asked
    // one at a time on purpose: acceptsEncodings() with a list answers with the
    // client's own order, and browsers list "gzip, deflate, br" — which would
    // hand out the bigger file to everyone. Both calls still honour a "br;q=0".
    const encoding = req.acceptsEncodings("br") ? "br" : req.acceptsEncodings("gzip") ? "gzip" : null;
    if (!encoding) return next();

    const original = join(DIST_DIR, "assets", rel);
    const file = original + (encoding === "br" ? ".br" : ".gz");
    if (!existsSync(file)) return next(); // older build, or a file not worth compressing

    // Content-Type must stay the ORIGINAL one: the browser has to run this as
    // JavaScript, not download it as an octet-stream. Setting it here also stops
    // sendFile from guessing "br"/"gz" from the extension.
    res.type(type);
    res.setHeader("Content-Encoding", encoding);
    // Caches must key on the encoding, or a gzip copy could be replayed to a
    // client that only speaks identity.
    res.setHeader("Vary", "Accept-Encoding");
    // Same rule express.static applies to /assets/ below — hashed names never
    // go stale.
    res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
    // compression() skips any response that already carries a Content-Encoding,
    // so the body is sent exactly as it lies on disk (no double compression).
    res.sendFile(file, (err) => {
      if (!err) return;
      if (res.headersSent) return res.end(); // mid-stream: nothing left to do
      // Never let a half-set Content-Encoding follow us into the plain
      // delivery below, or the browser would try to un-brotli a raw file.
      res.removeHeader("Content-Encoding");
      res.removeHeader("Content-Type");
      next();
    });
  });
  app.use(express.static(DIST_DIR, {
    // Do NOT answer "/" with index.html from here. The handler below adds the
    // link preview and the canonical address, and static delivery would skip
    // both on the one page that needs them most.
    index: false,
    // No Last-Modified: it is the build's time, new on every deploy, and a
    // browser revalidating with it would download unchanged files again. The
    // content ETag below carries the revalidation on its own.
    lastModified: false,
    // Tell browsers to keep static files instead of re-asking on every page
    // switch (matters a lot over a tunnel, where each request costs ~0.5s).
    setHeaders(res, filePath, stat) {
      if (/[\\/]assets[\\/]/.test(filePath)) {
        // Vite build output has a content hash in the file name -> can never
        // go stale, cache "forever".
        res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        return;
      }
      // Everything else keeps its name from build to build, so its tag has to
      // come from the content to survive a deploy (lib/contentEtag.js).
      const etag = contentEtag(filePath, stat);
      if (etag) res.setHeader("ETag", etag);
      if (/\.(png|jpe?g|webp|svg|gif|ico|woff2?)$/i.test(filePath)) {
        // Flags, team logos, fonts, hero images: stable files, 7 days.
        res.setHeader("Cache-Control", "public, max-age=604800");
      } else {
        // index.html and friends: always revalidate so a new build shows up.
        res.setHeader("Cache-Control", "no-cache");
      }
    },
  }));
  // The track editor (track-editor/, built into dist/track-editor by the root
  // build). Its bundle, fonts and the showcase project are plain files and the
  // static handler above already serves them; this is only about the ONE
  // address people actually type.
  //
  // It needs saying because express.static runs with `index: false` — set for
  // the site's own "/" a few lines up, but it applies to every folder, this one
  // included. So /track-editor/ matched no file, fell through to the SPA
  // fallback below, and answered with the WEBSITE's index.html: the league site
  // booted, found no route for the path and drew its 404. A missing page, from
  // a folder that was sitting right there.
  //
  // Deliberately NOT behind an auth check. Nothing here reads league data — it
  // is a static app that runs entirely in the visitor's browser — and the
  // "admins only" of the moment is that nothing links to it (the card on /tools
  // is admin-gated). A real lock wants the ticket-and-cookie dance that
  // downloads use, because a plain navigation carries no Authorization header.
  const EDITOR_DIR = join(__dir, "../../track-editor/dist");
  const EDITOR_INDEX = join(EDITOR_DIR, "index.html");
  // Off the site for now (lib/features.js): the address falls through to the
  // SPA fallback below and shows the site's not-found page.
  if (TRACK_EDITOR_ENABLED && existsSync(EDITOR_INDEX)) {
    // Its own mount rather than a folder inside frontend/dist, because the
    // website's build empties that folder and would carry the editor off with
    // it on every deploy (see track-editor/vite.config.ts).
    app.use("/track-editor", express.static(EDITOR_DIR, {
      // Same reason as the site's own mount above: the index is served by the
      // handler below, which sets its own caching.
      index: false,
      setHeaders(res, filePath) {
        if (/[\\/]assets[\\/]/.test(filePath)) {
          // Hashed by the build, so it can never go stale.
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        } else {
          // Fonts, the logo, and the showcase project: stable files, 7 days.
          res.setHeader("Cache-Control", "public, max-age=604800");
        }
      },
    }));
    // ONE handler, and it answers both /track-editor and /track-editor/.
    //
    // The obvious version -- redirect the bare path to the trailing-slash one,
    // then serve that -- is an infinite redirect here. Express runs with strict
    // routing OFF, so "/track-editor" and "/track-editor/" are the same route
    // to it: the redirect matched its own target and the browser gave up after
    // twenty hops. Nothing is lost by serving both, because the page's asset
    // URLs are absolute (vite `base`), so nothing depends on which of the two
    // the address bar happens to be showing.
    app.get("/track-editor", (req, res) => {
      // Same rule as the site's own index.html: never cached, so a rebuilt
      // editor reaches people on their next visit instead of whenever the
      // browser next felt like asking.
      res.setHeader("Cache-Control", "no-cache");
      // The editor is meant to be found through a search (it is listed in
      // sitemap.xml), and this one handler answers under two addresses —
      // with and without the trailing slash (see above). A canonical tag
      // picks the slashed one, matching the sitemap, so a search engine
      // sees one page instead of two duplicates. Injected here rather than
      // written into track-editor/index.html because the origin is not
      // fixed (localhost, tunnel, the real domain).
      const canonical = `<link rel="canonical" href="${publicOrigin(req)}/track-editor/" />`;
      const html = readFileSync(EDITOR_INDEX, "utf8").replace("</head>", `${canonical}\n  </head>`);
      res.type("html").send(html);
    });
  }
  // SPA fallback: any non-API GET returns index.html so client-side routes work
  // on refresh / deep links (e.g. /downloads). API paths fall through to the 404.
  //
  // Shareable routes get their link preview filled in first (see lib/pageMeta):
  // Discord and friends don't run the app's JavaScript, so without this every
  // pasted driver or team link unfurled as the same generic site card.
  app.get("*", async (req, res, next) => {
    if (req.path.startsWith("/api")) return next();
    const indexPath = join(DIST_DIR, "index.html");
    let html;
    try {
      html = readFileSync(indexPath, "utf8");
    } catch {
      return res.sendFile(indexPath); // unreadable for once: at least send the file
    }
    // Title and description for the routes that have something of their own to
    // say (a driver, a team, a season's tables, a single round). The query is
    // part of that: ?season= and ?race= are what select which season's tables
    // and which round the page shows.
    try {
      const meta = await buildPageMeta(prisma, req.path, req.query);
      if (meta) html = applyPageMeta(html, meta);
    } catch {
      /* a preview must never cost us the page */
    }
    // The phone's status bar, in the colour of the series the address belongs
    // to (lib/pageMeta.js, pageThemeColor). The Play Store app paints the bar
    // in the colour of the document it loaded and does not follow the tag as
    // the page later changes it, so the colour has to be right in the HTML.
    try {
      html = applyThemeColor(html, await pageThemeColor(prisma, req.path));
    } catch {
      /* same rule */
    }
    // The picture on the unfurl: the page's or series' own, when one was
    // uploaded (Site texts -> Link previews), else the picture the server
    // draws for the page (lib/sharePictures.js), else the series default or
    // the shipped og-image.jpg.
    try {
      html = applyShareImage(html, await shareImageFor(prisma, req.path, req.query, publicOrigin(req)));
      // And the admin's own wording for it (Site texts -> Link previews),
      // in the og:/twitter: tags only, never the page title.
      html = applyShareText(html, await pageShareText(prisma, req.path));
    } catch {
      /* same rule */
    }
    // A news article: its headline, summary and cover picture, so a pasted
    // article link unfurls as the article rather than as the site.
    try {
      html = applyNewsPreview(html, await newsPreview(prisma, req.path, publicOrigin(req)));
    } catch {
      /* same rule */
    }
    // Who the league is, in machine-readable form, on the one page everything
    // else links to. Google currently answers "what is NABS Racing" out of
    // SimGrid for want of the league saying so itself.
    if (req.path === "/" || req.path === "/join") {
      try {
        html = applyJsonLd(html, await buildOrganizationJsonLd(prisma, publicOrigin(req)));
      } catch {
        /* same rule */
      }
    }
    // An address the app has no page for. It still gets index.html (the app
    // renders its own 404 screen, which is friendlier than a server error page),
    // but with the honest status and without a canonical tag telling a crawler
    // this nonsense URL is a real page worth keeping.
    const known = isKnownRoute(req.path) && (await seriesSlugKnown(prisma, req.path));
    if (!known) {
      html = applyNoindex(html);
      res.status(404);
    } else {
      if (isUnlisted(req.path)) html = applyNoindex(html);
      // The official address of whatever this renders. Every page gets one: it
      // settles which of several spellings of the same page counts (/races vs
      // /calendar, /drivers vs /drivers?season=<the active one>), and equally
      // which parameters do name a page of their own (an archived season's
      // tables, a single round).
      try {
        html = applyCanonical(html, await canonicalUrl(req, prisma));
      } catch {
        /* same rule: never lose the page over a tag */
      }
      // The links this page renders, written into the root element so they are
      // in the delivered HTML rather than only in the browser's memory once
      // React has run (see lib/crawlLinks.js for why that mattered). Only for
      // addresses that ARE a page: the 404 branch above has nothing to link to.
      try {
        html = applyCrawlLinks(html, await buildCrawlLinks(prisma, req.path, req.query));
      } catch {
        /* same rule again */
      }
    }
    res.setHeader("Cache-Control", "no-cache"); // matches the static index.html
    res.type("html").send(html);
  });
  console.log("Serving built frontend from", DIST_DIR);
}

// 404
app.use((req, res) => res.status(404).json({ error: "Not found" }));

// Error handler. Errors may carry an explicit HTTP status (e.g. validation
// failures throw with err.status = 400); everything else is a 500.
//
// Only DELIBERATE errors (4xx, thrown by our own validation) show their text to
// the caller. An unexpected 500 keeps its message on the server: a Prisma
// failure spells out table and column names, and those would otherwise be
// readable by anyone who can trigger the error. The full error still goes to
// the log above, so nothing is lost for debugging.
app.use((err, req, res, next) => {
  console.error(err);
  // multer speaks in codes, and the one that matters here is a file over the
  // limit. Without this it arrives as an unexplained 500, and "something went
  // wrong on our side" is the wrong thing to tell somebody who attached a
  // 40 MB clip.
  if (err?.code === "LIMIT_FILE_SIZE") {
    return res.status(413).json({ error: "That file is too big. The limit is 20 MB." });
  }
  if (err?.code === "LIMIT_FILE_COUNT" || err?.code === "LIMIT_UNEXPECTED_FILE") {
    return res.status(400).json({ error: "Too many files at once." });
  }
  const status = err.status || 500;
  // Deliberate 4xx keep their text. An unexpected 500 shows its real message
  // only to a signed-in admin — they are the one who has to fix it, and losing
  // the cause in the UI would make the admin area harder to work with than it
  // was before. Everyone else gets the neutral line.
  const showDetail = (status < 500 || isAdminRequest(req)) && err.message;
  res.status(status).json({ error: showDetail ? err.message : "Something went wrong on our side." });
});

// Last-resort net. This one process is the entire site: the pages, the API, the
// downloads and the live relay. Node's default for an unhandled rejection is to
// end the process, so a single forgotten .catch() somewhere off the request path
// (a background timer, a fire-and-forget write) would take the league offline
// mid-race with nothing in the log to explain it.
//
// Staying up is the right trade here rather than the usual "log and exit": the
// specific failure this was written for, a client socket dying mid-frame, is now
// handled where it happens (see initLiveTiming), so anything reaching this point
// is already unexpected, and a hobby league is better served by a site that is
// still answering than by a clean shutdown nobody is watching for. Express keeps
// its own per-request error handling either way — these only catch what escapes
// it entirely. Anything logged here is a real bug and should be chased down.
process.on("unhandledRejection", (reason) => {
  console.error("[fatal] unhandled promise rejection:", reason?.stack || reason);
});
process.on("uncaughtException", (err) => {
  console.error("[fatal] uncaught exception:", err?.stack || err);
});

const server = app.listen(PORT, () => {
  console.log(`NABS Racing API listening on http://localhost:${PORT}`);
});

// A listen failure is the one error we must NOT survive. The handlers above
// deliberately keep the process alive through unexpected faults, but if the port
// could not be taken there is nothing to keep alive: the process would sit there
// answering nothing while a supervisor (Railway, node --watch) believes it is up.
// Say why and stop, so the restart actually happens.
server.on("error", (e) => {
  if (e.code === "EADDRINUSE") {
    console.error(`[fatal] port ${PORT} is already in use. Is another copy of the server running?`);
  } else {
    console.error("[fatal] server error:", e?.stack || e);
  }
  process.exit(1);
});

// Live timing relay + frontend WebSocket (/api/live/ws).
initLiveTiming(server);

// A [mem] line every 5 minutes: total memory vs JS heap vs native buffers,
// plus live-timing sizes. Exists so the next unexplained memory climb (like
// race night 2026-08-07) can be read straight out of the Railway logs instead
// of being reconstructed from guesses. Same report as GET /api/admin/memory.
startMemoryLog();

// Race reminders on a clock of their own. They used to exist only as a side
// effect of somebody's bell polling, which meant the reminder that matters most
// (the one an hour before lights out) was never created at all if no member
// happened to have a tab open in that hour — and it is never caught up later,
// because each offset only fires inside its own slice of the countdown.
// ensureRaceReminders throttles itself to one real check per 5 minutes and
// dedupes what it posts, so calling it here as well costs nothing and simply
// removes the dependency on someone being online. unref() so this timer never
// holds the process open on its own.
// Housekeeping for report attachments. Hourly is plenty for a window measured
// in days, and once at boot so a freshly-changed setting takes effect without
// waiting. unref() so it never holds the process open on its own.
const REPORT_SWEEP_MS = 60 * 60 * 1000;
const sweepReports = () =>
  sweepReportFiles(prisma).catch((e) => console.error("[reports]", e?.message || e));
setTimeout(sweepReports, 20_000).unref();
setInterval(sweepReports, REPORT_SWEEP_MS).unref();

// Chess games whose time ran out with nobody looking (services/chessService.js).
setInterval(() => sweepChess(prisma).catch((e) => console.error("[chess]", e?.message || e)), 60_000).unref();

// Database snapshots older than the newest few are kept gzipped
// (services/backupService.js). Each new snapshot packs the ones behind it; this
// one pass a minute after boot catches up with whatever an older version of
// the server left behind as plain files.
setTimeout(() => compressOldBackups(), 60_000).unref();

// Nightly database upkeep (services/dbMaintenance.js): month-old live
// incidents out, the WAL cut back, a VACUUM when deletions have left the file
// half empty. The VACUUM waits for a night when nobody is out on any server.
startDbMaintenance(prisma, {
  isQuiet: () =>
    LIVE_SERVERS.every((srv) => {
      const board = getBoard(srv.key);
      return !(board.ok && !board.stale && (board.entries || []).some((e) => e.onTrack));
    }),
});

const REMINDER_TICK_MS = 5 * 60 * 1000;
setInterval(() => {
  sendGameReminders(prisma).catch((e) => console.error("[game reminders]", e?.message || e));
  sendNewGames(prisma).catch((e) => console.error("[new games]", e?.message || e));
  ensureRaceReminders(prisma).catch((e) => console.error("[reminders]", e?.message || e));
}, REMINDER_TICK_MS).unref();

// New changelog entries to their Discord channel, when one is set up
// (lib/changelogDiscord.js). A first look a minute after start, then every 15.
const syncChangelog = () =>
  syncChangelogToDiscord(prisma)
    .then((r) => r?.posted && console.log(`[changelog] posted ${r.posted} update(s) to Discord`))
    .catch((e) => console.error("[changelog→discord]", e?.message || e));
setTimeout(syncChangelog, 60_000).unref();
setInterval(syncChangelog, CHANGELOG_POLL_MS).unref();
