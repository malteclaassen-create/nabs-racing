import { Router } from "express";
import { randomUUID, randomBytes } from "crypto";
import multer from "multer";
import bcrypt from "bcryptjs";
import { writeFileSync, mkdirSync, existsSync, unlinkSync, renameSync, readdirSync, statSync, statfsSync, rmSync } from "fs";
import { join, extname, basename, dirname } from "path";
import { PROMO_TMP_PREFIX, sweepStalePromoUploads } from "../lib/promoUploads.js";
import { fileURLToPath } from "url";
import prisma from "../lib/prisma.js";
import { requireAdmin } from "../middleware/auth.js";
import { isSafeId, safeUploadPath } from "../lib/safeUpload.js";
import { parseAcRaceJson, parseAcQualiJson } from "../services/acJsonParser.js";
import { listRemoteResults, fetchRemoteResult, RESULT_REF_RE } from "../services/emperorResults.js";
import { saveRaceResults, checkResultsForSeason } from "../services/raceWriter.js";
import { previewRaceImpact } from "../services/previewService.js";
import { getDriverRatings, RATING_DEFAULTS } from "../services/driverRatingsService.js";
// The entry-list answer that follows a seat, shared with the driver-facing
// market routes so an admin override and a driver's own pick write the same row.
import { setSeatRsvp, readAnnounce, ANNOUNCE_KEY } from "./market.js";
import { getWebhookUrl, setWebhookUrl, getResultsRoleId, getResultsWebhookUrl, setResultsRoleId, setResultsWebhookUrl, postToResultsChannel, announce, syncRaceToDiscord } from "../services/discordService.js";
import { getChangelogWebhook, setChangelogWebhook, isDiscordWebhook, postChangelogEntry } from "../lib/changelogDiscord.js";
import { getChangelogFeed } from "../lib/changelogFeed.js";
import { buildResultsPost, buildStandingsPost, buildConstructorsPost } from "../services/resultsPostService.js";
import { resolveSeasonId, resolveSeason, invalidatePrivateSeasonCache, parseFastestLapPoints } from "../services/seasonService.js";
import { checkSeasonIntegrity } from "../services/integrityService.js";
import { createBackup, tryCreateBackup, listBackups, streamFullBackupZip, deleteBackup, pruneBackupsTo } from "../services/backupService.js";
import { memoryReport, writeHeapSnapshotFile } from "../services/memoryDiagnostics.js";
import {
  SOCIAL_KEYS, readSocialLinks, readLiveLinks, LIVE_LINK_DEFAULTS, LIVE_LINK_KEYS, liveLinkSeriesSlug,
} from "./settings.js";
import { combineQualiSplit, parseFormatNumber, parseRaceFormat, parseRacePointsTable } from "../lib/raceFormat.js";
import { parseRaceClasses, writeRaceClasses, readRaceClasses, readResultClasses, matchClass } from "../lib/raceClasses.js";
import { parseLiveryClosesAt } from "../lib/eventCars.js";
import { leagueDay } from "../lib/tokenRules.js";
import { ensureSprintChild, readSprintChildren, readParentIds, withSprintRounds, resultsBellRace } from "../lib/sprintRaces.js";
import { ensureDivisionChild, writeDriverDivision, readDivisionChildren, writeCapacity2, DIV2_TIER } from "../lib/divisions.js";
import {
  DIV1_RULES, writeReserveRule, validCoverIds, readNewDriverRule, writeNewDriverRule,
} from "../lib/reserveRules.js";
import { parseHighlightsUrl, writeRaceHighlights } from "../lib/raceHighlights.js";
import { readRaceHotlaps, writeRaceHotlaps } from "../lib/raceHotlaps.js";
import { writeRaceHero } from "../lib/raceHero.js";
import { deleteLap as deleteTelemetryLap, storedSummary as telemetryStoredSummary } from "../lib/telemetryLaps.js";
import { readTelemetryActivity } from "../lib/telemetryIngestLog.js";
import { telemetryScript } from "../lib/telemetryScript.js";
import { readIngestConfig, setIngestPaused, ensureIngestKey } from "../lib/telemetryKeys.js";
import { RACE_TYPES, writeRaceType, readRaceTypes } from "../lib/raceTypes.js";
import { overdueRounds } from "../lib/overdueRounds.js";
import { writeSeasonHero, writeSeasonCar, writeSeasonPreviewLoop } from "../lib/seasonHero.js";
import { DRIVER_ROLES, writeDriverRole } from "../lib/driverRoles.js";
import { getTrafficDay, getTrafficStats } from "../lib/traffic.js";
import { getWrappedViews, sendWrappedReminders } from "../lib/wrappedViews.js";
import { isSeasonComplete } from "../lib/seasonComplete.js";
import { readSignupSettings, writeSignupSettings, dbListSignups, dbSetSignupStatus, dbDeleteSignup } from "../lib/teamSignups.js";
import { leagueSince, setLeagueSince } from "../lib/leagueStats.js";
import {
  dbListDownloads, dbGetDownload, dbCreateDownload, dbUpdateDownload, dbDeleteDownload, ensureReplaysFolder,
  dbListFolders, dbGetFolder, dbCreateFolder, dbUpdateFolder, dbDeleteFolder,
  listDiskFiles, statFile, fmtSize, shapeDownload, ensureDownloadsDir, DOWNLOADS_DIR,
  deleteStoredFile, listOrphanFiles,
} from "../lib/downloads.js";
import { stashIncoming, archiveCommitted, refreshArchiveIndex } from "../lib/resultsArchive.js";
import { archiveFilesFor } from "../lib/cockpitArchive.js";
import { forgetRound } from "../lib/raceContacts.js";
import { rehomeWeekendReports } from "../lib/reportRehome.js";
import { rehomeDivisionReports } from "../lib/reportDivision.js";
import { readRatingWeights, writeRatingWeights } from "../lib/ratingWeights.js";
import { invalidateRatingHistoryCache } from "../services/ratingHistoryService.js";
import { invalidateCardRatingCache } from "../services/cardRatingService.js";
import { invalidateRecordsCache } from "../services/recordsService.js";
import { sanitizeAwardInput, checkWinnerInSeason, createAward, readAwardRow, updateAward, deleteAward, reorderAwards, readSeasonAwards, isAwardId } from "../lib/seasonAwards.js";
import { invalidateCareerCache } from "../services/careerService.js";
import { invalidateTeamAllTimeCache } from "../services/teamAllTimeService.js";
import { invalidateTrackStrengthCache } from "../services/trackStrengthService.js";
import { parseManualPointsEntry, writeManualPoints } from "../lib/manualPoints.js";
import { teamDeletionBlockers } from "../lib/teamDeletion.js";
import { readTeamLinks, writeTeamLinks, cleanTeamLinks, suggestTeamLinks, linkMap } from "../lib/teamLineage.js";
import { readTrackInfo, writeTrackInfo, imageSizeOf, imageKeyOf, shrinkTrackOutline } from "../lib/trackInfo.js";
import { effectiveTypes, effectiveCorners, TRACK_TYPES, cornerImageFile } from "../lib/trackProfile.js";
import { readTeamArt, writeTeamArt, writeTeamCountry, ART_KINDS, readCarFraming, writeCarFraming } from "../lib/teamArt.js";
import { checkImageUpload } from "../lib/imageIntegrity.js";
import {
  dbListReports, dbGetReport, dbMessages, dbViewers, dbDecideReport, dbAddMessage,
  dbBlocks, dbBlockPerson, dbUnblockPerson, accusedDiscordId,
  dbDecidedForRace, dbAddViewer, dbRemoveViewer, dbDeleteReport, REPORT_DECIDED, dbAttachments,
  dbThreadVoices, readFileRetentionDays, writeFileRetentionDays, RETENTION_CHOICES,
  dbSetAccused, dbRepointAccused, dbCreateReport, dbLinkedReports, dbEnsureIncidentGroup,
  dbPenaltiesForRace, dbMarkPenaltiesApplied,
  dbDriverRecord,
} from "../lib/reports.js";
import { sweepReportFiles } from "../services/reportHousekeeping.js";
import { incidentWatch, WINDOW_CHOICES } from "../lib/incidentWatch.js";
import { scoringRaces } from "../services/standingsService.js";
import { serveAttachment, saveAttachment, attachmentUpload, removeAttachmentFiles } from "../lib/reportFiles.js";
import { readTrackCountries, writeTrackCountry, seedRaceCountry, staticCountryFor } from "../lib/raceCountries.js";
import { normKey } from "../lib/trackKeys.js";
import { readRaceInfo, writeRaceInfo, raceInfoKeyFor } from "../lib/raceInfo.js";
import { readPrivacyInfo, writePrivacyInfo } from "../lib/privacyInfo.js";
import { readAndroidApp, writeAndroidApp } from "../lib/androidApp.js";
import { readWelcomeFaq, writeWelcomeFaq } from "../lib/welcomeFaq.js";
import { readHelpFaq, writeHelpFaq } from "../lib/helpFaq.js";
import {
  dbListFeedback,
  dbGetFeedback,
  dbUpdateFeedback,
  dbDeleteFeedback,
  dbAddFeedbackReply,
  notifySenderOfReply,
} from "../lib/feedback.js";
import {
  feedbackImageUpload,
  checkFeedbackImages,
  saveFeedbackImages,
  discardFeedbackImages,
  serveFeedbackImage,
} from "../lib/feedbackFiles.js";
import {
  dbListMembers, dbGetMember, dbSetBanned, dbClearRaceRequest, shapeMember, applyMemberSteamId, dbMarkManualLink,
} from "../lib/members.js";
import { isIndividualSteamId } from "./steamAuth.js";
import { ensureReservePool } from "../lib/reservePool.js";
import { readCarryOver, commitCarryOver, parsePicks, parseTeamPlan, commitTeamPlan, teamCopyId, uniqueTeamId, freshTeamId } from "../lib/seasonCarryOver.js";
import { libraryEntries, logoSourceFor, logoPatch, hasOwnLogo } from "../lib/teamLibrary.js";
import { deleteDriverOps } from "../lib/driverDeletion.js";
import {
  newcomerRows, keepNewcomer, settleNewcomer, turnAwayNewcomer, reviewNewcomers, foldNewRowInto,
} from "../lib/newcomers.js";
import { uniqueDriverId as uniqueDriverIdFor } from "../lib/driverHandles.js";
import { hotlapsShownFor, setHotlapsShown } from "../lib/attendanceHotlaps.js";
import { applyTransfer, removeTransfer, readTransfers, syncRosterToTransfers, recordRosterMove } from "../services/driverTransfers.js";
import { planMerge, mergeDrivers } from "../services/driverMerge.js";
import { linkAccounts, unlinkAccount } from "../lib/accountLinks.js";
import { unclaimedDrivers } from "../lib/unclaimedDrivers.js";
import {
  dbLinkDrivers, dbUnlinkDriver, dbListPersons, getLinkedDriverIds, getPersonGroups,
  dbMergeDuplicateAnswers,
  getNameOverrides, discordIdsForDrivers,
} from "../lib/persons.js";
import {
  dbListSeries, dbCreateSeries, dbUpdateSeries, dbActivateSeries, dbDeleteSeries,
  getSeriesById, resolveSeries, seasonIdsOfSeries, seasonSeriesMap, setSeasonSeries,
  writeSeriesLogo,
  writeSeriesPromoVideo,
  writeSeriesPromoLoop,
  writeSeriesPromoPhone,
  writeSeriesShareImage,
  SHARE_PAGES,
  parseShareText,
  writeSeriesShareText,
} from "../lib/series.js";
import { linkPreviews } from "../lib/pageMeta.js";
import { sharePictureState, sharePicturePath } from "../lib/sharePictures.js";
import { getAdminDiscordIds, setDiscordAdmin } from "../lib/adminUsers.js";
import { getStewardDiscordIds, setSteward } from "../lib/stewards.js";
import { getGraphicsIds, setGraphics } from "../lib/graphicsRole.js";
import { getRaceControlIds, setRaceControl } from "../lib/raceControl.js";
import {
  notifyResultsSaved, notifyRacePhotosAdded, notifyDownloadAdded, notifySeatFilled, notifyCardUnlocksForSeason,
  readNotifySettings, writeNotifySettings, NOTIFY_DEFAULTS, REMINDER_OFFSETS,
  sendAttendancePing, previewAttendancePing, readAttendancePings, dbCreateNotification, withdrawAnswersNoLongerOffered,
  notifyWaitlistPromoted, notifyWaitlistDemoted,
} from "../lib/notifications.js";
import { pushStats } from "../lib/push.js";
import {
  readFeedConfig, writeFeedConfig, readPosts, writePosts,
  resolveChannelId, fetchChannelVideos, lookupPost, downloadImage, extractUrls,
} from "../lib/socialFeed.js";
import { ATTENDANCE_STATES, readAttendanceOverrides, writeAttendanceOverride, attendanceGate } from "../lib/attendanceGate.js";
import { writeHiddenRace } from "../lib/attendanceHidden.js";
import { gridSizeFor, setGridSize, parseGridSize, div2GridSizeFor, setDiv2GridSize } from "../lib/gridSize.js";
import { MAX_PHOTOS, readRacePhotos, writeRacePhotos, racePhotoUrl } from "../lib/racePhotos.js";
import { anchorReports, reporterGuids } from "../lib/reportAnchor.js";
import { linkInGameReporters } from "../lib/reportReporter.js";
import { withContactSuggestions, withAccusedSuggestions } from "../lib/reportSuggest.js";
import { collapseByPerson, personKey, byNewestAnswer } from "../lib/onePerPerson.js";
import { stillToAnswer, isReserveRow, reachableDiscordIds } from "../lib/stillToAnswer.js";
import {
  cachedBriefingRaces, compareWithRoom, getBriefingRoom, inBriefingWindow, readManualUntil, setManualUntil,
  BRIEFING_WINDOW, MANUAL_MIN, STALE_MS,
} from "../lib/briefingRoom.js";
import {
  validateAnnouncement, resolveAudience, discordText, findDuplicate, readAnnouncementLog, appendAnnouncementLog,
  ANNOUNCE_AUDIENCES, ANNOUNCE_LIMITS,
} from "../lib/announcements.js";
import {
  activityFor, byNeedsAttention, tallyStates, QUIET_AFTER, INACTIVE_AFTER,
} from "../lib/attendanceActivity.js";
import {
  PROGRESS_STATES, parseProgress, readDriverProgress, writeDriverProgress,
} from "../lib/driverProgress.js";
import { isTelemetryPublic, setTelemetryPublic } from "../lib/telemetryAccess.js";
import { isWidgetsPagePublic, setWidgetsPagePublic, isAndroidWidgetsPublic, setAndroidWidgetsPublic } from "../lib/widgetsPage.js";
import { recapMode, setRecapMode, buildRaceRecap } from "../lib/raceRecap.js";
import { reviewMode, setReviewMode, reviewUntil, setReviewUntil, reviewSeasons, setReviewSeasons, invalidateSeasonReviewCache } from "../services/seasonReviewService.js";
import { draftRaceReport } from "../lib/newsRaceReport.js";
// DOWNLOADS_DIR arrives via lib/downloads.js above.
import { activityLogger, readActivity, readResultRows, diffResults, diffReport, raceTarget } from "../lib/adminActivity.js";
import { UPLOADS_DIR, LOGS_DIR, BACKUPS_DIR, RESULTS_ARCHIVE_DIR, DATA_ROOT } from "../lib/dataDirs.js";
import {
  LIVE_SERVERS, DEFAULT_SERVER_KEY, readLiveServerMap, writeLiveServerMap, serverAssignment,
  serverKeyForSeries,
} from "../lib/liveServers.js";
import { isTrackKey } from "../lib/telemetryLaps.js";
import {
  clearTrack, listTracks, circuitBests, uploadedFiles, addUploadedLaps, baseTrackOf, removeLap, restoreLap,
} from "../lib/liveBestLaps.js";
import { listBlocks, blockLap, unblockLap } from "../lib/liveLapBlocks.js";
import { lapFilter, wipePreview, wipeSeasonTimes } from "../lib/lapWipe.js";
import { groupKeyFor, trackKeyFor, displayNameFor } from "../lib/trackKeys.js";
import { listPending, pendingFor, take as takePendingReset } from "../lib/liveResetKeep.js";
import { refreshBoardScopes } from "../services/liveTiming.js";
import { parsePracticeJson } from "../lib/practiceJson.js";
import { getBoard as getLiveBoard, realGuidForPublicId, publicDriverId } from "../services/liveTiming.js";
import { telemetryIdentities } from "../lib/telemetryIdentity.js";
import { WAITLIST, promoteFromWaitlist, moveToWaitlist, queuePlace, overCapacity } from "../lib/waitlist.js";
import { clearOtherAnswers } from "./events.js";

const router = Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

// Downloads upload: the big AC files (tracks, cars, F1 2007…) can be gigabytes,
// so they must stream straight to disk in DOWNLOADS_DIR — buffering them in RAM
// (memoryStorage) would blow up the process. Used by the Admin "Downloads" tab
// so files can be added over the web on hosts where there's no SFTP access to
// the folder (e.g. Railway).
function safeUploadName(original) {
  const base =
    basename(original || "file")
      .replace(/[^A-Za-z0-9._()+-]+/g, "_")
      .replace(/^\.+/, "")
      .trim() || "file";
  // Never overwrite an existing file: append " (1)", " (2)", … before the ext.
  let name = base;
  const ext = extname(base);
  const stem = ext ? base.slice(0, -ext.length) : base;
  for (let i = 1; existsSync(join(DOWNLOADS_DIR, name)); i++) name = `${stem} (${i})${ext}`;
  return name;
}

const downloadUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        ensureDownloadsDir();
        cb(null, DOWNLOADS_DIR);
      } catch (e) {
        cb(e);
      }
    },
    filename: (req, file, cb) => cb(null, safeUploadName(file.originalname)),
  }),
  limits: { fileSize: 5 * 1024 * 1024 * 1024 }, // 5 GB ceiling
});

// Uploaded team logos live under backend/uploads (served at /api/uploads/...),
// NOT in frontend/public: a production build serves a baked dist/, so files
// written into public/ at runtime would only appear after a rebuild. The
// seeded logos keep living at /teams/<id>.png inside the frontend bundle.
const TEAMS_DIR = join(UPLOADS_DIR, "teams");
const TRACKS_DIR = join(UPLOADS_DIR, "tracks");
const SEASONS_DIR = join(UPLOADS_DIR, "seasons");
const SERIES_DIR = join(UPLOADS_DIR, "series");
// Cover images for social cards the platform gives us no thumbnail for.
const SOCIAL_DIR = join(UPLOADS_DIR, "social");
// Race-night photo galleries (one folder for all rounds; the file name carries
// the race it belongs to, and the Setting blob is the actual index).
const RACES_DIR = join(UPLOADS_DIR, "races");
// Cars and wide wordmarks for the shareable result graphic (lib/teamArt.js).
const TEAM_ART_DIR = join(UPLOADS_DIR, "team-art");
const LOGO_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/svg+xml": ".svg" };
// A track key is a slug (letters/digits only) — validate before touching the FS.
const safeTrackKey = (k) => (normKey(k) === String(k || "").toLowerCase() && k ? k : null);

// "That picture is not whole." Three routes take the same kind of upload, and
// this is also where the refusal gets LOGGED: a report of "the logo comes out
// cut off" is answered with two numbers instead of a guess, and whether they
// are the same two every time says whether the file or the connection is the
// broken one. Returns true when it has already answered the request.
function refusedBrokenImage(req, res, what) {
  const check = checkImageUpload(req.file.buffer, req.file.mimetype);
  if (check.ok) return false;
  console.warn(`[upload] refused ${what} (${req.file.mimetype}, ${req.file.size} bytes): ${check.error}`);
  res.status(400).json({ error: check.error });
  return true;
}

// All routes below require admin auth.
router.use(requireAdmin);

// Who changed what, and what it was before (lib/adminActivity.js).
router.use(activityLogger(prisma));

// GET /api/admin/activity?who=&area=&q=&offset=&limit= -> the admin log, newest
// first, with everybody who appears in it for the filter.
router.get("/activity", (req, res) => {
  try {
    const { who, area, q } = req.query;
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const limit = Math.min(2000, Math.max(1, Number(req.query.limit) || 100));
    res.json(readActivity({ who, area, q, offset, limit }));
  } catch {
    res.json({ entries: [], total: 0, people: [], areas: [] });
  }
});

// ---------------------------------------------------------------------------
// HEALTH: INTEGRITY CHECK + BACKUPS
// ---------------------------------------------------------------------------
// GET /api/admin/integrity?season=<number|id> -> full season consistency report.
router.get("/integrity", async (req, res, next) => {
  try {
    const seasonId = await resolveSeasonId(prisma, req.query.season, { includePrivate: true, series: req.query.series });
    if (!seasonId) return res.status(404).json({ error: "Season not found" });
    res.json(await checkSeasonIntegrity(prisma, seasonId));
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/memory -> live memory breakdown (total vs JS heap vs native
// buffers) plus the live-timing internals. The Health tab's "Server memory"
// card; the same report is also written to the logs every 5 minutes (see
// services/memoryDiagnostics.js for why it exists and the baseline numbers).
router.get("/memory", (_req, res) => {
  res.json(memoryReport());
});

// GET /api/admin/memory/heap-snapshot -> full V8 heap snapshot as a download.
// Writing it BLOCKS the whole site for a few seconds (the admin UI warns), and
// the file is deleted right after it has been streamed out — it is roughly
// heap-sized and has no business staying on the capped volume.
router.get("/memory/heap-snapshot", (req, res, next) => {
  try {
    const snap = writeHeapSnapshotFile();
    res.download(snap.path, snap.name, () => {
      try {
        unlinkSync(snap.path);
      } catch {
        /* the next snapshot sweeps leftovers anyway */
      }
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/backups -> list of snapshot files (newest first).
router.get("/backups", (req, res) => {
  res.json({ backups: listBackups() });
});

// POST /api/admin/backups/prune { keep } -> delete every snapshot but the
// newest `keep`. The admin's broom for "the old ones can go" — the automatic
// 40-file cap stays untouched.
router.post("/backups/prune", (req, res) => {
  const removed = pruneBackupsTo(req.body?.keep ?? 5);
  res.json({ ok: true, removed, backups: listBackups() });
});

// DELETE /api/admin/backups/:file -> delete one snapshot by name.
router.delete("/backups/:file", (req, res) => {
  if (!deleteBackup(req.params.file)) return res.status(404).json({ error: "No such backup" });
  res.json({ ok: true, backups: listBackups() });
});

// POST /api/admin/backups -> create a manual snapshot now.
router.post("/backups", async (req, res, next) => {
  try {
    const backup = await createBackup(prisma, "manual");
    res.json({ ok: true, backup });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// STORAGE OVERVIEW
// What is actually on the disk, area by area — asked for when the race photo
// galleries arrived: "how much space are the photos eating?". On Railway all
// of this lives on the mounted volume, whose size is capped, so the answer
// matters beyond curiosity.
// ---------------------------------------------------------------------------

// Total bytes + file count of a directory tree. Sync on purpose: these trees
// are a few hundred files at most (the big AC downloads are the exception, and
// even a thousand stat calls are milliseconds), and the admin taps this once.
function dirUsage(dir) {
  let bytes = 0;
  let files = 0;
  try {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      const st = statSync(p);
      if (st.isDirectory()) {
        const sub = dirUsage(p);
        bytes += sub.bytes;
        files += sub.files;
      } else {
        bytes += st.size;
        files += 1;
      }
    }
  } catch {
    /* a missing folder is simply empty */
  }
  return { bytes, files };
}

// The SQLite file behind DATABASE_URL ("file:./dev.db" resolves relative to
// backend/prisma, where the schema lives). Null when it can't be found — the
// overview then just leaves the database row out rather than guessing.
function databaseFilePath() {
  const url = process.env.DATABASE_URL || "";
  if (!url.startsWith("file:")) return null;
  const raw = url.slice(5).split("?")[0];
  const prismaDir = join(dirname(fileURLToPath(import.meta.url)), "../../prisma");
  return raw.startsWith("/") || /^[A-Za-z]:/.test(raw) ? raw : join(prismaDir, raw);
}
// The database with the files SQLite keeps beside it: the write-ahead log
// (-wal) can grow to many times the database itself before it is folded back
// in, and it lives on the same capped volume.
function databaseFileSize() {
  const p = databaseFilePath();
  if (!p) return null;
  let total = null;
  for (const f of [p, `${p}-wal`, `${p}-shm`, `${p}-journal`]) {
    try {
      total = (total || 0) + statSync(f).size;
    } catch {
      /* not there */
    }
  }
  return total;
}

// Names for the other folders the server keeps on the volume, which the
// overview used to leave out: a volume reported 490 MB used while the areas
// added up to 260.
const OTHER_AREA_LABELS = {
  "telemetry-laps": "Telemetry laps",
  "track-maps": "Track map cache",
  "report-files": "Report attachments",
  "feedback-files": "Feedback pictures",
};

// GET /api/admin/storage -> { areas: [{ key, label, bytes, files }], databaseBytes }
router.get("/storage", async (_req, res, next) => {
  try {
    // The uploads folder split by what lives in each subfolder, so "the race
    // photos" is its own line instead of hiding inside one uploads number.
    const UPLOAD_AREAS = [
      ["races", "Race photos"],
      ["avatars", "Driver photos"],
      ["teams", "Team logos"],
      ["seasons", "Season images"],
      ["series", "Series logos & promo films"],
      ["tracks", "Track maps & outlines"],
      ["social", "Social covers"],
      ["cards", "Card photos"],
    ];
    const areas = [];
    const seen = new Set(UPLOAD_AREAS.map(([key]) => key));
    for (const [key, label] of UPLOAD_AREAS) {
      areas.push({ key: `uploads/${key}`, label, ...dirUsage(join(UPLOADS_DIR, key)) });
    }
    // A future upload folder this list doesn't know yet still gets counted,
    // under its own name — the overview must never quietly omit disk usage.
    try {
      for (const name of readdirSync(UPLOADS_DIR)) {
        if (seen.has(name) || !statSync(join(UPLOADS_DIR, name)).isDirectory()) continue;
        areas.push({ key: `uploads/${name}`, label: `Uploads: ${name}`, ...dirUsage(join(UPLOADS_DIR, name)) });
      }
    } catch {
      /* no uploads folder yet */
    }
    areas.push({ key: "downloads", label: "Downloads (AC files)", ...dirUsage(DOWNLOADS_DIR) });
    areas.push({ key: "backups", label: "Backups", ...dirUsage(BACKUPS_DIR) });
    areas.push({ key: "results-archive", label: "Raw result files", ...dirUsage(RESULTS_ARCHIVE_DIR) });
    areas.push({ key: "logs", label: "Logs", ...dirUsage(LOGS_DIR) });
    // Everything else on the volume, so the total is the volume's own. Only
    // with DATA_DIR set: without it the data root is the backend folder
    // itself, source code and all.
    if (process.env.DATA_DIR) {
      const known = new Set(["uploads", "downloads", "backups", "results-archive", "logs"]);
      const db = databaseFilePath();
      const dbNames = db ? new Set([db, `${db}-wal`, `${db}-shm`, `${db}-journal`].map((f) => basename(f))) : new Set();
      try {
        for (const name of readdirSync(DATA_ROOT)) {
          if (known.has(name) || dbNames.has(name)) continue;
          const p = join(DATA_ROOT, name);
          const st = statSync(p);
          const usage = st.isDirectory() ? dirUsage(p) : { bytes: st.size, files: 1 };
          areas.push({ key: `other/${name}`, label: OTHER_AREA_LABELS[name] || `Other: ${name}`, ...usage });
        }
      } catch {
        /* unreadable data root: the known areas still stand */
      }
    }
    // The volume as the operating system sees it (Railway's own number).
    let disk = null;
    try {
      const fs = statfsSync(DATA_ROOT);
      const total = fs.blocks * fs.bsize;
      const free = fs.bavail * fs.bsize;
      disk = { totalBytes: total, freeBytes: free, usedBytes: total - fs.bfree * fs.bsize };
    } catch {
      /* not every platform answers */
    }
    res.json({ areas, databaseBytes: databaseFileSize(), disk });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/backups/download -> full backup (DB snapshot + uploads) as a
// zip, streamed while it's being built (see streamFullBackupZip for why).
// This is the copy that belongs on ANOTHER machine — everything else in
// backend/backups/ lives on the same disk as the live database.
router.get("/backups/download", async (req, res, next) => {
  try {
    await streamFullBackupZip(prisma, res);
  } catch (e) {
    // Once bytes are on the wire a clean error reply is no longer possible —
    // cut the stream so the browser reports a failed download instead of
    // saving a silently truncated zip.
    if (res.headersSent) res.destroy();
    else next(e);
  }
});

// Confirmed Driver-Market seat takeovers for races that haven't finished yet,
// plus those of the round being imported into (`raceId`) whatever its state:
// on a sprint weekend the feature's save completes the round, and the sprint
// imported right after it must still see the same takeovers.
// Returned alongside a parsed import so the review table can pre-fill the
// "team this race" (subForTeam) column for reserves who were picked to sub.
async function getSeatTakeovers(prismaClient, seasonId, raceId = null) {
  const offers = await prismaClient.seatOffer.findMany({
    where: {
      status: "FILLED",
      filledById: { not: null },
      OR: [
        { race: { isCompleted: false, ...(seasonId ? { seasonId } : {}) } },
        ...(raceId ? [{ raceId: String(raceId) }] : []),
      ],
    },
    include: { team: true, filledBy: true, driver: true, race: true },
  });
  return offers.map((o) => ({
    raceId: o.raceId,
    reserveDriverId: o.filledById,
    reserveName: o.filledBy?.name || null,
    teamId: o.teamId,
    teamName: o.team?.name || null,
    forName: o.driver?.name || null,
    raceNumber: o.race?.number ?? null,
    track: o.race?.track || null,
  }));
}

// ---------------------------------------------------------------------------
// RACE IMPORT
// ---------------------------------------------------------------------------

// Enrich a season roster with each driver's stored Steam GUID so the parser can
// do GUID-first matching. Read raw: the running dev server holds the generated
// client lock, so `findMany` may not expose Driver.steamId until a restart, but
// the column exists (migration + ensureAppSchema). Best-effort — on a fresh DB
// without the column yet, matching simply falls back to names.
async function attachSteamIds(drivers) {
  if (!drivers.length) return drivers;
  try {
    const byId = new Map();
    // Chunked: one placeholder per driver would run into SQLite's 999-variable
    // limit once the all-seasons roster grows past it (it is in the hundreds
    // already, one more season per year).
    for (let i = 0; i < drivers.length; i += 400) {
      const chunk = drivers.slice(i, i + 400);
      const rows = await prisma.$queryRawUnsafe(
        `SELECT "id", "steamId" FROM "Driver" WHERE "id" IN (${chunk.map(() => "?").join(", ")})`,
        ...chunk.map((d) => d.id)
      );
      for (const r of rows) byId.set(r.id, r.steamId ?? null);
    }
    for (const d of drivers) d.steamId = byId.get(d.id) ?? null;
  } catch {
    for (const d of drivers) d.steamId = d.steamId ?? null;
  }
  return drivers;
}

// POST /api/admin/races/import?race=<raceId>  (multipart: file=<AC json>)
// Parses the JSON and returns a fuzzy-matched mapping for the admin to confirm.
// Does NOT persist anything yet.
router.post("/races/import", upload.single("file"), async (req, res, next) => {
  try {
    let json;
    if (req.file) {
      json = JSON.parse(req.file.buffer.toString("utf-8"));
    } else if (req.body && req.body.json) {
      json = typeof req.body.json === "string" ? JSON.parse(req.body.json) : req.body.json;
    } else {
      return res.status(400).json({ error: "No file uploaded" });
    }

    // Match only against the target season's roster — with several seasons in
    // the DB, same-named drivers of old seasons must never be suggested. The
    // series param pins the lookup to the series the admin is editing, so an
    // import can never silently land in the wrong series.
    const seasonId = await resolveSeasonId(prisma, req.query.season, { includePrivate: true, series: req.query.series });
    const drivers = await attachSteamIds(await prisma.driver.findMany({ where: { seasonId }, orderBy: { name: "asc" } }));
    const parsed = parseAcRaceJson(json, drivers);
    // Keep the raw JSON so the round's telemetry can be recomputed later; the
    // key comes back with the parse and is moved into place on commit.
    const archiveKey = stashIncoming(json);
    res.json({ ...parsed, archiveKey, seatTakeovers: await getSeatTakeovers(prisma, seasonId, req.query.race) });
  } catch (e) {
    if (e instanceof SyntaxError) return res.status(400).json({ error: "Invalid JSON file" });
    next(e);
  }
});

// GET /api/admin/results/remote?type=RACE
// Lists finished sessions available on the AC Server Manager (newest first).
router.get("/results/remote", async (req, res, next) => {
  try {
    const results = await listRemoteResults({ type: req.query.type || "RACE" });
    res.json({ results });
  } catch (e) {
    res.status(502).json({ error: `Could not reach the race server: ${e.message}` });
  }
});

// POST /api/admin/results/remote/import  { id, raceId? }
// Downloads the chosen result JSON from the server and returns the same
// fuzzy-matched mapping as a manual file upload (nothing persisted yet).
router.post("/results/remote/import", async (req, res, next) => {
  try {
    const { id, season, series, raceId } = req.body || {};
    if (!id || !RESULT_REF_RE.test(id)) return res.status(400).json({ error: "Valid result id required" });
    const json = await fetchRemoteResult(id);
    const seasonId = await resolveSeasonId(prisma, season, { includePrivate: true, series });
    const drivers = await attachSteamIds(await prisma.driver.findMany({ where: { seasonId }, orderBy: { name: "asc" } }));
    const parsed = parseAcRaceJson(json, drivers);
    const archiveKey = stashIncoming(json);
    res.json({ ...parsed, archiveKey, seatTakeovers: await getSeatTakeovers(prisma, seasonId, raceId) });
  } catch (e) {
    if (e.message && e.message.startsWith("Invalid AC")) return res.status(400).json({ error: e.message });
    next(e);
  }
});

// POST /api/admin/races/commit
// Body: { number, track, date?, results: [{driverId, position, status, subForTeamId, penaltySeconds, totalTimeMs}] }
// Creates or updates the race, then stores results + recomputes constructor scores.
router.post("/races/commit", async (req, res, next) => {
  try {
    const { number, track, date, results, seasonId, archiveKey, raceId } = req.body || {};
    if (!Array.isArray(results)) {
      return res.status(400).json({ error: "results[] required" });
    }
    // Target: a round NUMBER (championship, may be created on the fly) or an
    // EXISTING race by id — that's how training/special sessions get their
    // results (they carry no round number). isSpecialEvent stays untouched, so
    // a training race can never leak into the standings via an import.
    if (!raceId && !number) {
      return res.status(400).json({ error: "number (championship round) or raceId (training/event) required" });
    }
    if (!raceId && !(Number.isInteger(Number(number)) && Number(number) >= 1)) {
      return res.status(400).json({ error: "The round number must be a whole number from 1 up" });
    }
    if (date && Number.isNaN(new Date(date).getTime())) {
      return res.status(400).json({ error: "That date can't be read" });
    }

    // Explicit seasonId wins; the fallback resolves the active season of the
    // series the admin is editing (never a foreign series' active season).
    const targetSeasonId =
      seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.body?.series }));
    let race = raceId
      ? await prisma.race.findFirst({
          where: { id: String(raceId) },
          include: { _count: { select: { results: true } } },
        })
      : await prisma.race.findFirst({
          where: { number: Number(number), seasonId: targetSeasonId },
          include: { _count: { select: { results: true } } },
        });
    if (raceId && !race) return res.status(404).json({ error: "Race not found" });
    if (!race && !targetSeasonId) return res.status(404).json({ error: "No season to put this round in" });
    // Everything below writes (the round, its rename, its sprint row) before
    // saveRaceResults would refuse a broken list: check it first.
    await checkResultsForSeason(prisma, race ? race.seasonId : targetSeasonId, results);

    // session:"SPRINT" — this file is the SPRINT of a sprint+feature weekend.
    // The classification goes onto the event's hidden child row (find-or-create,
    // lib/sprintRaces.js), so the event's own results stay the feature race and
    // one evening can hold both. Only meaningful against an existing race.
    const isSprint = req.body.session === "SPRINT";
    // session:"DIV2" — this file is the Division 2 race of the round, run on
    // the second server at the same time (lib/divisions.js). It goes onto the
    // round's own hidden Division 2 row, the same way a sprint does.
    const isDiv2 = req.body.session === "DIV2";
    // The event a sprint belongs to: the round number the sprint scores under
    // and the one the reply names (the child itself carries none).
    let sprintOf = null;
    let div2Of = null;
    if (isSprint) {
      if (!race) return res.status(400).json({ error: "A sprint result needs an existing race (raceId)" });
      sprintOf = race;
      const child = await ensureSprintChild(prisma, race);
      race = await prisma.race.findFirst({
        where: { id: child.id },
        include: { _count: { select: { results: true } } },
      });
    } else if (isDiv2) {
      if (!race) return res.status(400).json({ error: "A Division 2 result needs an existing round (raceId)" });
      div2Of = race;
      const child = await ensureDivisionChild(prisma, race);
      race = await prisma.race.findFirst({
        where: { id: child.id },
        include: { _count: { select: { results: true } } },
      });
    }

    // Overwrite guard: committing over a round that already has stored results
    // replaces them entirely. Require an explicit confirmation from the UI.
    if (race && race._count.results > 0 && !req.body.overwrite) {
      const what = isSprint
        ? `The round ${sprintOf.number ?? "?"} sprint`
        : isDiv2
        ? `The round ${div2Of.number ?? "?"} Division 2 race`
        : race.number != null
          ? `Round ${race.number}`
          : race.track;
      return res.status(409).json({
        error: `${what} already has ${race._count.results} stored results. Confirm to overwrite them.`,
        needsConfirm: true,
      });
    }

    if (!race) {
      race = await prisma.race.create({
        data: {
          number: Number(number),
          track: track || "Unknown",
          date: date ? new Date(date) : null,
          seasonId: targetSeasonId,
        },
      });
      await seedRaceCountry(prisma, race.id, race.track);
    } else if (!isSprint && !isDiv2) {
      const renamed = track && track !== race.track;
      // The results file only knows the DAY. A round that already has its start
      // time on that day keeps it: overwriting it with a bare date put every
      // imported round at the 19:00 fallback instead of the 19:30 the league
      // set, which moved its briefing after the fact and with it the NABS
      // Tokens multiplier's window (lib/tokens.js).
      const keepTime =
        race.date && /^\d{4}-\d{2}-\d{2}$/.test(String(date || "")) && leagueDay(new Date(race.date).getTime()) === date;
      race = await prisma.race.update({
        where: { id: race.id },
        data: { track: track || race.track, date: date && !keepTime ? new Date(date) : race.date },
      });
      if (renamed) await seedRaceCountry(prisma, race.id, race.track);
    }

    // Automatic pre-save snapshot: one file-copy away from undoing a mistake.
    await tryCreateBackup(
      prisma,
      `before-import-${isSprint ? `r${sprintOf.number ?? "x"}-sprint` : isDiv2 ? `r${div2Of.number ?? "x"}-div2` : race.number != null ? `r${race.number}` : "training"}`
    );
    const resultsBefore = await readResultRows(prisma, race.id);
    const saveSummary = await saveRaceResults(prisma, race.id, results);
    res.locals.activity = {
      target: await raceTarget(prisma, race, sprintOf || div2Of, { division: isDiv2 ? 2 : 1 }),
      changes: diffResults(resultsBefore, await readResultRows(prisma, race.id)),
    };
    // Bell notification (deduped per race, so re-imports stay silent). On a
    // sprint weekend it waits until both races are in and then rings once, for
    // the event, with whichever save completed the pair.
    // Division 2 stays quiet: the round's bell is the main race's.
    if (results.length && !isDiv2) {
      resultsBellRace(prisma, race, sprintOf)
        .then((bell) => {
          if (!bell) return;
          notifyResultsSaved(prisma, bell);
          // The news desk's race report, drafted from the result (lib/newsRaceReport.js).
          draftRaceReport(prisma, bell);
        })
        .catch(() => {});
    }
    // New results can tip a driver over a card-unlock threshold (and the finale
    // seals titles) — reconcile the season's linked drivers' bells. A sprint
    // scores too, so its points can be the ones that tip someone over.
    if (results.length) notifyCardUnlocksForSeason(prisma, race.seasonId);
    // Move the raw JSON into its season folder so this round's telemetry can be
    // recomputed later. Best-effort: never fails the commit.
    if (archiveKey) {
      const season = await prisma.season.findUnique({ where: { id: race.seasonId || targetSeasonId } });
      // The file goes under the season's series (lib/resultsArchive.js); the
      // index that knows the series is refreshed first, in case this season is
      // newer than the last boot.
      await refreshArchiveIndex(prisma);
      // A sprint is filed under its EVENT's round number (the child has none)
      // with a "-sprint" suffix, which is how the archive readers tell the
      // weekend's two files apart (lib/cockpitArchive.js). The suffix is the
      // archive's own doing (lib/resultsArchive.js), not a word tacked onto
      // the track name: that word was cut off long circuit names and the
      // sprint then overwrote the feature's file.
      const roundNumber = isSprint ? sprintOf.number : isDiv2 ? div2Of.number : race.number;
      archiveCommitted(archiveKey, {
        season,
        raceNumber: roundNumber,
        track: race.track,
        sprint: isSprint,
        division: isDiv2 ? 2 : 1,
      });
      // Division 2's file has its own entry with the contact reader (the
      // recap reads a Division 2 driver's contacts from it): stale as well.
      if (isDiv2) forgetRound(season, roundNumber, false, 2);
    }
    if (archiveKey && !isDiv2) {
      const season = await prisma.season.findUnique({ where: { id: race.seasonId || targetSeasonId } });
      const roundNumber = isSprint ? sprintOf.number : race.number;
      // The reports of this round anchor themselves to that file
      // (lib/reportAnchor.js); whatever the contact reader cached for the round
      // before the file existed, or for the file this one replaces, is stale now.
      forgetRound(season, roundNumber, isSprint);
      // A sprint weekend's in-game reports all arrived on the event; with the
      // files' clocks known, the sprint's move to the sprint
      // (lib/reportRehome.js). Best-effort like the archive itself.
      try {
        const parent = isSprint ? sprintOf : race;
        const childId = isSprint ? race.id : (await readSprintChildren(prisma, [race.id])).get(race.id);
        if (childId) {
          const moved = await rehomeWeekendReports(prisma, { season, parent, child: { id: childId } });
          if (moved) console.log(`reports: moved ${moved} in-game report(s) between round ${parent.number}'s feature and sprint`);
        }
      } catch (e) {
        console.error("reports: rehome after import:", e.message);
      }
    }
    // A Division 2 evening's reports all arrived on the round. With a result
    // file in, the ones filed by drivers of the other field move to that
    // field's race, where their contacts and their penalties are
    // (lib/reportDivision.js). After either file, since they come in any
    // order. Best-effort like the archive itself.
    if (archiveKey && !isSprint) {
      try {
        const parent = isDiv2 ? div2Of : race;
        const childId = isDiv2 ? race.id : (await readDivisionChildren(prisma, [race.id])).get(race.id);
        if (childId) {
          const season = await prisma.season.findUnique({ where: { id: parent.seasonId || targetSeasonId } });
          const moved = await rehomeDivisionReports(prisma, { season, parent, childId });
          if (moved) console.log(`reports: moved ${moved} report(s) between round ${parent.number}'s two divisions`);
        }
      } catch (e) {
        console.error("reports: division rehome after import:", e.message);
      }
    }
    // Steam GUID capture is best-effort; any confirmed mapping that would have
    // changed an already-stored steamId (mis-map or shared account) is reported
    // here rather than silently overwritten, so the admin can look into it.
    // A sprint answers with the CHILD row's id (that is where its results are)
    // but its EVENT's round number: the sprint scored under that round, and
    // "Round 5 sprint saved" is what the admin wants to read back.
    res.json({
      ok: true,
      raceId: race.id,
      number: isSprint ? sprintOf.number : isDiv2 ? div2Of.number : race.number,
      session: isSprint ? "SPRINT" : isDiv2 ? "DIV2" : "RACE",
      steamIdConflicts: saveSummary?.steamIdConflicts || [],
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/races/:id/quali  (multipart: file=<AC QUALIFY json>)
// Attaches a qualifying classification to an EXISTING race: parses the QUALIFY
// JSON, auto-matches entrants against the race's season roster (Steam GUID
// first, fuzzy name as fallback), stores the classification as a blob on the
// race and each matched driver's best lap in RaceResult.qualiTimeMs. Unmatched
// entrants stay in the classification under their AC name (they may have
// qualified but never started). Re-uploading replaces the previous quali.
router.post("/races/:id/quali", upload.single("file"), async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });

    let json;
    if (req.file) {
      json = JSON.parse(req.file.buffer.toString("utf-8"));
    } else if (req.body && req.body.remoteId) {
      // Pull the QUALIFY session straight from the AC Server Manager (same
      // source as the remote race import).
      if (!RESULT_REF_RE.test(String(req.body.remoteId))) {
        return res.status(400).json({ error: "Valid result id required" });
      }
      json = await fetchRemoteResult(String(req.body.remoteId));
    } else if (req.body && req.body.json) {
      json = typeof req.body.json === "string" ? JSON.parse(req.body.json) : req.body.json;
    } else {
      return res.status(400).json({ error: "No file uploaded" });
    }

    const drivers = await attachSteamIds(
      await prisma.driver.findMany({ where: { seasonId: race.seasonId }, orderBy: { name: "asc" } })
    );
    const parsed = parseAcQualiJson(json, drivers);

    const nameOf = new Map(drivers.map((d) => [d.id, d.name]));
    // The three sector times of each entrant's BEST lap, looked up in the
    // session's raw lap list (the classification itself only carries the
    // total). Keyed by AC name; missing/imcomplete laps simply have none.
    const sectorsByName = new Map();
    for (const r of json.Result || []) {
      if (!r?.DriverGuid || !Number.isFinite(r.BestLap) || r.BestLap <= 0) continue;
      const lap = (json.Laps || []).find(
        (l) =>
          l.DriverGuid === r.DriverGuid &&
          l.LapTime === r.BestLap &&
          Array.isArray(l.Sectors) &&
          l.Sectors.length === 3 &&
          l.Sectors.every((s) => s > 0)
      );
      if (lap) sectorsByName.set(r.DriverName, lap.Sectors);
    }
    const blob = {
      track: parsed.track ?? null,
      date: parsed.date ?? null,
      entries: parsed.entries.map((e) => ({
        position: e.position,
        driverId: e.suggestedDriverId,
        // Snapshot the matched roster name (or the raw AC name) so the tab can
        // render even if the roster row is renamed/removed later.
        name: e.suggestedDriverId ? nameOf.get(e.suggestedDriverId) : e.acDriverName,
        acDriverName: e.acDriverName,
        bestLapMs: e.bestLapMs,
        sectors: sectorsByName.get(e.acDriverName) ?? null,
        carModel: e.carModel,
        matchedBy: e.matchedBy,
      })),
    };

    await prisma.$executeRawUnsafe(
      `UPDATE "Race" SET "qualiJson" = ? WHERE "id" = ?`,
      JSON.stringify(blob),
      race.id
    );

    // Best-effort: matched entrants who also have a stored race result get
    // their qualiTimeMs set (feeds the ratings' gap-to-pole later). Cleared
    // first so a re-upload never leaves stale laps behind.
    try {
      await prisma.$executeRawUnsafe(`UPDATE "RaceResult" SET "qualiTimeMs" = NULL WHERE "raceId" = ?`, race.id);
      for (const e of blob.entries) {
        if (e.driverId && e.bestLapMs != null) {
          await prisma.$executeRawUnsafe(
            `UPDATE "RaceResult" SET "qualiTimeMs" = ? WHERE "raceId" = ? AND "driverId" = ?`,
            e.bestLapMs,
            race.id,
            e.driverId
          );
        }
      }
    } catch (e) {
      console.error("qualiTimeMs write skipped:", e.message);
    }

    res.json({
      ok: true,
      raceId: race.id,
      entries: blob.entries.length,
      matched: blob.entries.filter((e) => e.driverId).length,
      unmatched: blob.entries.filter((e) => !e.driverId).map((e) => e.acDriverName),
    });
  } catch (e) {
    if (e instanceof SyntaxError) return res.status(400).json({ error: "Invalid JSON file" });
    if (e.message && e.message.startsWith("Invalid AC")) return res.status(400).json({ error: e.message });
    next(e);
  }
});

// DELETE /api/admin/races/:id/quali — remove a race's qualifying classification.
router.delete("/races/:id/quali", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "qualiJson" = NULL WHERE "id" = ?`, race.id);
    await prisma
      .$executeRawUnsafe(`UPDATE "RaceResult" SET "qualiTimeMs" = NULL WHERE "raceId" = ?`, race.id)
      .catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/races/:id/archive -> { files } — the raw result files on
// record for this round: the feature race's and, on a sprint weekend, the
// sprint's, each with what it holds and whether the reports and the Cockpit
// read it (lib/cockpitArchive.js archiveFilesFor). For an admin who is being
// told "no contact in this race" by a file they cannot otherwise see.
router.get("/races/:id/archive", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({
      where: { id: req.params.id },
      select: { id: true, number: true, season: { select: { id: true, number: true } } },
    });
    if (!race) return res.status(404).json({ error: "Race not found" });
    // A sprint child has no number of its own; its files are its event's.
    const [row] = await withSprintRounds(prisma, [race]);
    if (row.number == null || !row.season) return res.json({ files: [] });
    await refreshArchiveIndex(prisma);
    res.json({ files: archiveFilesFor(row.season, row.number) });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/races/:id/hotlaps -> { videos } — the laps this ONE event
// shows under its sign-up. Empty means it has none of its own and the circuit's
// list is what members see (lib/raceHotlaps.js).
router.get("/races/:id/hotlaps", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const videos = await readRaceHotlaps(prisma, [race.id]);
    res.json({ raceId: race.id, videos: videos.get(race.id) || [] });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/races/:id/hotlaps — Body: { videos: [{ url, title }] }.
// Saving an empty list is how an event goes back to showing the circuit's laps,
// so it is a valid save and not a rejected one.
router.put("/races/:id/hotlaps", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const wanted = req.body?.videos;
    if (wanted !== undefined && !Array.isArray(wanted)) {
      return res.status(400).json({ error: "videos must be a list" });
    }
    const videos = await writeRaceHotlaps(prisma, race.id, wanted || []);
    res.json({ raceId: race.id, videos });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/races/preview
// Body: { raceId? , number?, results: [...], seasonId?, session? }
// Computes the would-be round result + driver/constructor standings for the
// given (unsaved) results. Nothing is persisted.
router.post("/races/preview", async (req, res, next) => {
  try {
    const { raceId, number, results, season, session } = req.body || {};
    if (!Array.isArray(results)) return res.status(400).json({ error: "results[] required" });
    const seasonId = await resolveSeasonId(prisma, season, { includePrivate: true, series: req.body?.series });
    const preview = await previewRaceImpact(prisma, {
      seasonId,
      raceId: raceId || null,
      number: number ?? null,
      results,
      // session:"SPRINT" — the proposal is the sprint of a sprint+feature
      // weekend, same contract as the commit below.
      session: session === "SPRINT" ? "SPRINT" : null,
    });
    res.json(preview);
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/ratings/preview
// Body: { weights?: { band, bands, window, exp, rtg, pac, rac, aha }, season? }
// Returns the driver ratings computed with the supplied weights (or the defaults
// when omitted), plus the defaults so the tuning panel can initialise itself.
// Read-only — nothing is persisted.
router.post("/ratings/preview", async (req, res, next) => {
  try {
    const { weights, season } = req.body || {};
    const seasonId = await resolveSeasonId(prisma, season, { includePrivate: true, series: req.body?.series });
    const ratings = seasonId ? await getDriverRatings(prisma, seasonId, weights || {}) : [];
    const saved = await readRatingWeights(prisma);
    res.json({ defaults: RATING_DEFAULTS, saved, ratings });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/ratings/weights -> { defaults, saved }
router.get("/ratings/weights", async (req, res, next) => {
  try {
    res.json({ defaults: RATING_DEFAULTS, saved: await readRatingWeights(prisma) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/ratings/weights  { weights | null }
// Persists the weights the public ratings use; null clears back to defaults.
router.put("/ratings/weights", async (req, res, next) => {
  try {
    const saved = await writeRatingWeights(prisma, req.body?.weights ?? null);
    // New weights bend every replayed curve — drop the cached histories and
    // the frozen card values computed from them.
    invalidateRatingHistoryCache();
    invalidateCardRatingCache();
    res.json({ ok: true, saved });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// NOTIFICATION SETTINGS (the nav-bar bell)
// League-wide: which events notify, who hears about seat offers, and when the
// race reminders go out. One Setting blob — see lib/notifications.js.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// THE RACE RECAP (lib/raceRecap.js): its switch, and a preview of any round
// from any driver's seat so the league office can see what members will.
// ---------------------------------------------------------------------------

// GET /api/admin/race-recap -> { mode }
router.get("/race-recap", async (req, res, next) => {
  try {
    res.json({ mode: await recapMode(prisma) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/race-recap { mode: off | admins | all }
router.put("/race-recap", async (req, res, next) => {
  try {
    res.json({ ok: true, mode: await setRecapMode(prisma, req.body?.mode) });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/race-recap/preview?raceId=&driverId= -> { recap } as that
// driver would see it. The points block shows what THAT member's ledger says
// for the round, which the office can see in the NABS Tokens tab anyway.
router.get("/race-recap/preview", async (req, res, next) => {
  try {
    const raceId = String(req.query.raceId || "");
    const driverId = String(req.query.driverId || "") || null;
    if (!raceId) return res.status(400).json({ error: "raceId required" });
    let discordId = null;
    if (driverId) {
      const d = await prisma.driver.findUnique({ where: { id: driverId }, select: { discordUserId: true } });
      if (!d) return res.status(404).json({ error: "Driver not found" });
      discordId = d.discordUserId || null;
    }
    const recap = await buildRaceRecap(prisma, { raceId, driverId, discordId, req, demo: true });
    if (!recap) return res.status(404).json({ error: "That round has no result yet" });
    res.json({ recap });
  } catch (e) {
    next(e);
  }
});

// THE SEASON REVIEW (services/seasonReviewService.js): its switch. Off,
// admins first (the default, so the office sees it on the live site before
// anyone else), everyone.
// The finished seasons an admin can open the Wrapped for, each marked
// whether it is open now.
async function wrappedSeasonChoice() {
  const open = await reviewSeasons(prisma);
  const seasons = await prisma.season.findMany({ orderBy: [{ number: "desc" }], select: { id: true, name: true, number: true, series: { select: { name: true } } } });
  const out = [];
  for (const s of seasons) {
    if (!(await isSeasonComplete(prisma, s.id))) continue;
    out.push({ id: s.id, name: s.name, series: s.series?.name || null, open: open.ids.includes(s.id) });
  }
  return { seasons: out, chosen: open.chosen };
}

// GET /api/admin/season-review -> { mode, until, seasons, chosen }
router.get("/season-review", async (req, res, next) => {
  try {
    res.json({ mode: await reviewMode(prisma), until: await reviewUntil(prisma), ...(await wrappedSeasonChoice()) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/season-review { mode?: off | all, until?: YYYY-MM-DD | null, seasonIds? }
// "all" is on: everybody their own Wrapped; `until` ends it after that day
// (null: no end).
router.put("/season-review", async (req, res, next) => {
  try {
    const mode = req.body && "mode" in req.body ? await setReviewMode(prisma, req.body.mode) : await reviewMode(prisma);
    const until = req.body && "until" in req.body ? await setReviewUntil(prisma, req.body.until) : await reviewUntil(prisma);
    // `seasonIds`: the seasons drivers get a Wrapped for (null: the default,
    // the newest finished season of each series).
    if (req.body && "seasonIds" in req.body) await setReviewSeasons(prisma, req.body.seasonIds);
    invalidateSeasonReviewCache();
    res.json({ ok: true, mode, until, ...(await wrappedSeasonChoice()) });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/notification-settings -> { settings, defaults, reminderOffsets }
router.get("/notification-settings", async (req, res, next) => {
  try {
    res.json({
      settings: await readNotifySettings(prisma),
      defaults: NOTIFY_DEFAULTS,
      reminderOffsets: REMINDER_OFFSETS,
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/push-stats -> how many members get the bell on a phone (lib/push.js)
router.get("/push-stats", async (req, res, next) => {
  try {
    res.json(await pushStats(prisma));
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/notification-settings  { settings } -> sanitized + saved.
//
// Switching an answer off (attendanceShow) also takes back every answer of
// that kind on the upcoming races and tells those members to answer again,
// see withdrawAnswersNoLongerOffered. `withdrawn` reports what that did.
router.put("/notification-settings", async (req, res, next) => {
  try {
    const before = await readNotifySettings(prisma);
    const settings = await writeNotifySettings(prisma, req.body?.settings);
    const dropped = before.attendanceShow.filter((s) => !settings.attendanceShow.includes(s));
    const withdrawn = await withdrawAnswersNoLongerOffered(prisma, dropped);
    // The Discord posts of the races touched lose that column now, not on
    // the next answer somebody happens to give.
    for (const raceId of withdrawn.races) syncRaceToDiscord(prisma, raceId).catch(() => {});
    res.json({ ok: true, settings, withdrawn });
  } catch (e) {
    next(e);
  }
});

// GET  /api/admin/races/:id/attendance-ping -> { silent, reachable, withoutLogin, lastSentAt }
// POST /api/admin/races/:id/attendance-ping -> { sent, withoutLogin, lastSentAt }
//
// The reminder for one upcoming race, to the drivers who have not answered it
// (lib/notifications.js sendAttendancePing). The GET is what the confirmation
// reads before anything is sent, so the admin sees "12 drivers, 5 of them
// unreachable" and not a surprise afterwards. Repeatable on purpose; a second
// press within a minute answers with the first one instead of sending twice.
//
// A race whose sign-up is not taking answers is refused: "please answer" with
// no button to press is the reminder people learn to ignore. Checked here
// rather than in lib/notifications.js, which lib/attendanceGate.js imports.
async function reminderGateError(raceId) {
  const race = await prisma.race.findUnique({ where: { id: raceId } });
  if (!race || race.isCompleted) return null; // the lib says why, in its own words
  const [notify, overrides] = await Promise.all([readNotifySettings(prisma), readAttendanceOverrides(prisma)]);
  const gate = attendanceGate(race, notify, overrides);
  if (gate.open) return null;
  if (gate.opensAt) return "Sign-up for this race hasn't opened yet, so there is nothing to answer.";
  return "Sign-up for this race is closed, so there is nothing to answer.";
}

router.get("/races/:id/attendance-ping", async (req, res) => {
  try {
    const closed = await reminderGateError(req.params.id);
    if (closed) return res.status(400).json({ error: closed });
    res.json(await previewAttendancePing(prisma, req.params.id));
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || "Failed to read" });
  }
});

router.post("/races/:id/attendance-ping", async (req, res) => {
  try {
    const closed = await reminderGateError(req.params.id);
    if (closed) return res.status(400).json({ error: closed });
    res.json({ ok: true, ...(await sendAttendancePing(prisma, req.params.id)) });
  } catch (e) {
    res.status(e.status || 500).json({ error: e.message || "Failed to send" });
  }
});

// GET /api/admin/attendance-pings -> { [raceId]: { at, sent, withoutLogin } }
// When each race was last reminded, for the "Last reminder: 2 h ago" beside
// every race's button.
router.get("/attendance-pings", async (req, res, next) => {
  try {
    res.json(await readAttendancePings(prisma));
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// ANNOUNCEMENTS (Admin -> Notifications -> "Announcement")
//
// Words the admin writes, sent to the bell and/or the Discord events channel.
// The rules — what a valid one is, who each audience reaches, the history —
// are lib/announcements.js; these two routes only put them together.
// ---------------------------------------------------------------------------

// The season "drivers of the season" means: the running season of the series
// the admin area is pointed at. Not the season switcher's pick — an
// announcement is about now, and a look back at Season 5 must not turn "to the
// drivers" into a message to last year's grid.
async function announceSeason(series) {
  return resolveSeason(prisma, null, { includePrivate: true, series: series || undefined }).catch(() => null);
}

// Announcements in flight, by id. The history only learns about one once it is
// sent, so without this two copies of the same request arriving together would
// both find nothing there and both go out.
const announcing = new Set();

// GET /api/admin/announcements?series= -> the form's context: the history,
// how many each audience reaches, the season it would go to, whether Discord
// is connected at all.
router.get("/announcements", async (req, res, next) => {
  try {
    const season = await announceSeason(req.query.series);
    const audiences = {};
    for (const key of Object.keys(ANNOUNCE_AUDIENCES)) {
      const r = await resolveAudience(prisma, { audience: key, seasonId: season?.id || null });
      audiences[key] = { label: ANNOUNCE_AUDIENCES[key], reach: r.reach, drivers: r.drivers, withoutLogin: r.withoutLogin };
    }
    res.json({
      list: await readAnnouncementLog(prisma),
      audiences,
      season: season ? { number: season.number, name: season.name } : null,
      discord: { connected: !!(await getWebhookUrl(prisma)) },
      limits: ANNOUNCE_LIMITS,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/announcements { id, title, body?, link?, audience, channels: { bell, discord }, series? }
//
// `id` is minted by the form when it is opened and kept until the send has
// gone through, which is what makes a double click, a retry after a timeout
// or a second tab pressing the same button harmless: the same id is answered
// with the earlier result and nothing is sent again.
router.post("/announcements", async (req, res, next) => {
  const checked = validateAnnouncement(req.body);
  if (checked.error) return res.status(400).json({ error: checked.error });
  const v = checked.value;
  if (announcing.has(v.id)) return res.status(409).json({ error: "This announcement is already being sent." });
  announcing.add(v.id);
  try {
    const dup = findDuplicate(await readAnnouncementLog(prisma), v);
    if (dup) return res.json({ ok: true, duplicate: true, announcement: dup });

    // Refused up front rather than half-sent: bell notes written and then
    // "Discord isn't connected" would leave the admin unsure what went out.
    const webhook = v.channels.discord ? await getWebhookUrl(prisma) : null;
    if (v.channels.discord && !webhook) {
      return res.status(400).json({
        error: "Discord isn't connected. Set the events webhook under Races & Events, or send to the bell only.",
      });
    }

    const season = v.audience === "everyone" ? null : await announceSeason(req.body?.series);
    if (v.audience !== "everyone" && !season) {
      return res.status(400).json({ error: "This series has no running season, so there are no drivers to send to." });
    }
    const who = await resolveAudience(prisma, { audience: v.audience, seasonId: season?.id || null });
    if (v.channels.bell && !who.broadcast && who.reach === 0 && !v.channels.discord) {
      return res.status(400).json({ error: "Nobody in that audience has logged in on the site, so the bell reaches no one." });
    }

    let bellSent = 0;
    if (v.channels.bell) {
      const note = { type: "ANNOUNCE", title: v.title, body: v.body, link: v.link };
      if (who.broadcast) {
        await dbCreateNotification(prisma, { ...note, dedupeKey: `announce:${v.id}` });
        bellSent = who.reach;
      } else {
        for (const discordId of who.recipients) {
          await dbCreateNotification(prisma, { ...note, recipientId: discordId, dedupeKey: `announce:${v.id}:${discordId}` });
        }
        bellSent = who.recipients.length;
      }
    }

    let discord = null;
    if (v.channels.discord) {
      const origin = `${req.protocol}://${req.get("host")}`;
      const r = await announce(prisma, discordText(v, origin));
      discord = r.ok ? "sent" : r.skipped ? "not-connected" : "failed";
    }

    const entry = {
      ...v,
      audienceLabel: ANNOUNCE_AUDIENCES[v.audience],
      season: season ? { number: season.number, name: season.name } : null,
      reach: v.channels.bell ? bellSent : 0,
      withoutLogin: v.channels.bell ? who.withoutLogin : 0,
      discord,
      by: req.user?.driverName || req.user?.discordName || req.user?.username || "Admin (PIN login)",
      at: new Date().toISOString(),
    };
    await appendAnnouncementLog(prisma, entry);
    res.json({ ok: true, announcement: entry });
  } catch (e) {
    next(e);
  } finally {
    announcing.delete(v.id);
  }
});

// ---------------------------------------------------------------------------
// DRIVER MARKET — admin override
// Admins can swap in / remove the chosen reserve (e.g. a weak reserve shouldn't
// take a Tier-1 seat) or cancel an offer outright. The driver-facing flow lives
// in routes/market.js.
// ---------------------------------------------------------------------------

// One car per driver per race: a reserve already filling another seat of the
// same round would sit in two columns of the entry list, and freeing either
// seat would then take away their only "on the grid" answer.
async function seatedElsewhere(raceId, reserveId, exceptOfferId) {
  const other = await prisma.seatOffer.findFirst({
    where: { raceId, filledById: reserveId, ...(exceptOfferId ? { id: { not: exceptOfferId } } : {}) },
    select: { id: true },
  });
  return !!other;
}

// POST /api/admin/market/:offerId/assign  { driverId | null }
// Force the chosen reserve for an offer; null clears it (back to OPEN).
// Works on completed races too — this is how the admin corrects the takeover
// record after the fact (the driver-facing pick locks at race completion).
router.post("/market/:offerId/assign", async (req, res, next) => {
  try {
    const offer = await prisma.seatOffer.findUnique({
      where: { id: req.params.offerId },
      include: { race: { select: { seasonId: true } } },
    });
    if (!offer) return res.status(404).json({ error: "Offer not found" });

    const pickId = req.body?.driverId || null;
    if (pickId) {
      const reserve = await prisma.driver.findUnique({
        where: { id: pickId },
        include: { team: true },
      });
      if (!reserve) return res.status(404).json({ error: "Driver not found" });
      if (reserve.team?.tier !== 0) {
        return res.status(400).json({ error: "Only reserve drivers can fill a seat" });
      }
      // A seat is filled from the RACE's season's reserve pool — a same-named
      // row from another season would poison the import pre-fill ids.
      if (offer.race?.seasonId && reserve.seasonId !== offer.race.seasonId) {
        return res.status(400).json({ error: "That driver belongs to another season's roster" });
      }
      if (await seatedElsewhere(offer.raceId, pickId, offer.id)) {
        return res.status(409).json({ error: `${reserve.name} already fills another seat in this race` });
      }
    }
    const previous = offer.filledById;
    await prisma.seatOffer.update({
      where: { id: offer.id },
      data: { filledById: pickId, status: pickId ? "FILLED" : "OPEN" },
    });
    // The entry list has to follow the seat. Being given a car IS the answer to
    // "are you on the grid", and the admin builds that grid from this very
    // list — a stand-in who sat in nobody's column was the one person on track
    // the list did not know about. Taking the seat away takes the answer with
    // it, back to no answer rather than to declined.
    if (previous && previous !== pickId) await setSeatRsvp(prisma, offer.raceId, previous, false);
    if (pickId) await setSeatRsvp(prisma, offer.raceId, pickId, true);
    // Tell the picked reserve personally (needs their linked Discord id).
    if (pickId) {
      const reserve = await prisma.driver.findUnique({ where: { id: pickId } });
      notifySeatFilled(prisma, { offerId: offer.id, raceId: offer.raceId, reserve });
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// GET  /api/admin/market/announce -> { openCount, announcedCount, at }
// POST /api/admin/market/announce -> point every reserve at the open seats
//
// The nudge on the members' side (the count beside Attendance, the line above
// the bottom of the attendance page, the ring around the free seats) used to
// fire on its own the moment a seat row existed. That is the site deciding to
// chase seventy-eight people, and it is not the site's decision: a seat can be
// open because the round is weeks away, or because the swap is half agreed
// somewhere else and the admin wants a word first.
//
// So it waits here. Pressing this writes down which seats are being announced
// and when, and the members' side only lights up for those. Pressing it again
// later is a fresh stamp, which is how you chase the same seat twice without
// the site doing it behind your back.
router.get("/market/announce", async (req, res, next) => {
  try {
    const openIds = await openOfferIds();
    const announced = await readAnnounce(prisma);
    res.json({
      openCount: openIds.length,
      // Only the ones that are still open — an announcement for a seat that has
      // since been filled is not something waiting to be repeated.
      announcedCount: openIds.filter((id) => announced.ids.includes(id)).length,
      at: announced.at || null,
    });
  } catch (e) {
    next(e);
  }
});

router.post("/market/announce", async (req, res, next) => {
  try {
    const ids = await openOfferIds();
    const value = JSON.stringify({ at: new Date().toISOString(), ids });
    await prisma.setting.upsert({
      where: { key: ANNOUNCE_KEY },
      update: { value },
      create: { key: ANNOUNCE_KEY, value },
    });
    res.json({ ok: true, count: ids.length });
  } catch (e) {
    next(e);
  }
});

// Every seat currently going begging on a race that has not been run.
async function openOfferIds() {
  const rows = await prisma.seatOffer.findMany({
    where: { status: "OPEN", race: { isCompleted: false, isSpecialEvent: false } },
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

// POST /api/admin/market  { raceId, driverId, filledById? }
// Enter a swap that was agreed somewhere else.
//
// Most of these deals happen on Discord: somebody says they cannot make Friday,
// somebody else says they will take it, done. Until now the only way to get
// that onto the site was to ask the two of them to repeat the whole dance here,
// which nobody does, so the entry list and the grid quietly disagreed. An admin
// can now write down what was agreed: whose seat it is, and who is taking it.
//
// It goes through the same rows as a seat offered on the site, so everything
// downstream (the takeover record, the import pre-fill, the entry list) cannot
// tell the difference and does not have to.
router.post("/market", async (req, res, next) => {
  try {
    const { raceId, driverId, filledById } = req.body || {};
    const race = await prisma.race.findUnique({ where: { id: String(raceId || "") } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    if (race.isSpecialEvent) {
      return res.status(400).json({ error: "Only championship rounds have a driver market" });
    }
    const driver = await prisma.driver.findUnique({
      where: { id: String(driverId || "") },
      include: { team: true },
    });
    if (!driver) return res.status(404).json({ error: "Driver not found" });
    if (driver.seasonId !== race.seasonId) {
      return res.status(400).json({ error: "That driver belongs to another season's roster" });
    }
    if (driver.team?.tier !== 1 && driver.team?.tier !== 2 && driver.team?.tier !== DIV2_TIER) {
      return res.status(400).json({ error: "Only a full-time driver has a seat to give up" });
    }

    let reserve = null;
    if (filledById) {
      reserve = await prisma.driver.findUnique({ where: { id: String(filledById) }, include: { team: true } });
      if (!reserve) return res.status(404).json({ error: "Reserve not found" });
      if (reserve.team?.tier !== 0) return res.status(400).json({ error: "Only reserve drivers can fill a seat" });
      if (reserve.seasonId !== race.seasonId) {
        return res.status(400).json({ error: "That reserve belongs to another season's roster" });
      }
      if (reserve.id === driver.id) return res.status(400).json({ error: "That is the same driver" });
    }

    // Re-entering the swap with somebody else (or nobody) takes the seat off
    // the reserve written down before, the same way /assign does.
    const before = await prisma.seatOffer.findUnique({
      where: { raceId_driverId: { raceId: race.id, driverId: driver.id } },
      select: { id: true, filledById: true },
    });
    if (reserve && (await seatedElsewhere(race.id, reserve.id, before?.id))) {
      return res.status(409).json({ error: `${reserve.name} already fills another seat in this race` });
    }

    const offer = await prisma.seatOffer.upsert({
      where: { raceId_driverId: { raceId: race.id, driverId: driver.id } },
      update: { status: reserve ? "FILLED" : "OPEN", filledById: reserve?.id || null, teamId: driver.teamId },
      create: {
        raceId: race.id,
        driverId: driver.id,
        teamId: driver.teamId,
        status: reserve ? "FILLED" : "OPEN",
        filledById: reserve?.id || null,
      },
      include: { team: true },
    });

    // Both answers, exactly as the driver-facing routes write them.
    await prisma.raceRsvp
      .upsert({
        where: { raceId_driverId: { raceId: race.id, driverId: driver.id } },
        update: { status: "DECLINED" },
        create: { raceId: race.id, driverId: driver.id, status: "DECLINED" },
      })
      .catch(() => {});
    if (before?.filledById && before.filledById !== reserve?.id) {
      await setSeatRsvp(prisma, race.id, before.filledById, false);
    }
    if (reserve) await setSeatRsvp(prisma, race.id, reserve.id, true);

    // No seat-offered fan-out: this is a done deal being written down, not a
    // seat going begging. The reserve is told, because being entered into a
    // race by somebody else is worth hearing about.
    if (reserve) notifySeatFilled(prisma, { offerId: offer.id, raceId: race.id, reserve });
    try {
      await syncRaceToDiscord(prisma, race.id);
    } catch {
      /* Discord is a mirror of this, not the record of it */
    }
    res.json({ ok: true, offerId: offer.id });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/market/history?season=N -> every seat offer of the season,
// grouped per race (completed rounds included) — the after-the-fact record of
// who stood in for whom. `confirmedInResult` says whether the takeover is
// actually reflected in the stored race result (the authoritative data):
// true/false once the race has results, null while it hasn't run.
router.get("/market/history", async (req, res, next) => {
  try {
    const seasonId = await resolveSeasonId(prisma, req.query.season, { includePrivate: true, series: req.query.series });
    const offers = await prisma.seatOffer.findMany({
      where: { race: { seasonId } },
      include: {
        race: { include: { _count: { select: { results: true } } } },
        team: true,
        driver: true,
        filledBy: true,
        interests: { include: { driver: true } },
      },
      orderBy: { createdAt: "asc" },
    });
    // One results lookup for all filled offers, to flag confirmed takeovers.
    const filled = offers.filter((o) => o.filledById);
    const results = filled.length
      ? await prisma.raceResult.findMany({
          where: { OR: filled.map((o) => ({ raceId: o.raceId, driverId: o.filledById })) },
          select: { raceId: true, driverId: true, subForTeamId: true },
        })
      : [];
    const resultKey = new Map(results.map((r) => [`${r.raceId}:${r.driverId}`, r]));

    const byRace = new Map();
    for (const o of offers) {
      if (!byRace.has(o.raceId)) {
        byRace.set(o.raceId, {
          id: o.race.id,
          number: o.race.number,
          track: o.race.track,
          date: o.race.date,
          isCompleted: o.race.isCompleted,
          hasResults: o.race._count.results > 0,
          offers: [],
        });
      }
      const result = o.filledById ? resultKey.get(`${o.raceId}:${o.filledById}`) : null;
      byRace.get(o.raceId).offers.push({
        id: o.id,
        status: o.status,
        createdAt: o.createdAt,
        team: { id: o.team.id, name: o.team.name, color: o.team.color },
        offeredBy: { driverId: o.driver.id, name: o.driver.name },
        filledBy: o.filledBy ? { driverId: o.filledBy.id, name: o.filledBy.name } : null,
        interests: o.interests.map((i) => i.driver.name),
        confirmedInResult:
          o.race._count.results > 0 && o.filledById
            ? !!result && result.subForTeamId === o.teamId
            : null,
      });
    }
    const races = [...byRace.values()].sort((a, b) => (a.number ?? 999) - (b.number ?? 999));
    res.json({ races });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// ATTENDANCE OVERRIDE (Admin -> Attendance -> "Grid & waiting list")
//
// The grid builds itself: members answer, the cap holds the number, and the
// waiting list moves up on its own. This is the hand on the wheel for when it
// doesn't work out. An admin can take somebody's answer away entirely, park an
// accepted driver on the waiting list, pull ONE named person out of the queue
// and onto the grid, swap those two moves into a single click, or trim a grid
// that is over its number back onto it.
//
// It used to sit on the sign-up card itself, behind the Steam IDs button —
// three icons per row, on a page members read, 43 rows of them on a phone. That
// button shows Steam ids now and nothing else, and everything that WRITES has
// moved in here, where the admin already goes to set the grid size.
//
// Two rules hold across all of it, both deliberate:
//
// The capacity does not apply. An admin who puts a 43rd car on the grid has
// decided to, and the panel says so rather than refusing.
//
// And nothing is promoted automatically behind an admin's back. Freeing a seat
// as a member does hands it to the front of the queue; freeing one from here
// leaves it open, because the point is usually to give that seat to somebody
// specific in the next click — and for the trim, auto-promotion would undo the
// very thing that was asked for.
// ---------------------------------------------------------------------------

// The one check every route below shares. A race that has RUN is not editable:
// who actually drove is in the result, and moving people around the sign-up
// behind it would only make the two disagree.
async function editableRace(raceId) {
  const race = await prisma.race.findUnique({ where: { id: raceId } });
  if (!race) return { error: 404, message: "Race not found" };
  if (race.isCompleted) {
    return { error: 400, message: "Race already completed. Its entry list is the record now" };
  }
  return { race };
}

// Told, not moved quietly. Being taken off a grid you are down for is exactly
// the kind of thing somebody needs to hear about before Sunday, so both
// directions of the move carry their notification. Best-effort, like every
// other trigger: the edit must not fail because the bell did.
async function tellThemTheyMoved(race, row, direction) {
  if (!row?.driver) return;
  try {
    if (direction === "down") {
      const place = await queuePlace(prisma, race.id, row.driverId);
      await notifyWaitlistDemoted(prisma, { race, driver: row.driver, place });
    } else {
      await notifyWaitlistPromoted(prisma, { race, driver: row.driver });
    }
  } catch {
    /* best-effort */
  }
}

// POST /api/admin/attendance/:raceId/answer  { driverId, status }
// status null / "" removes the answer entirely.
router.post("/attendance/:raceId/answer", async (req, res, next) => {
  try {
    const { driverId, status } = req.body || {};
    if (!driverId) return res.status(400).json({ error: "Which driver?" });
    const allowed = ["ACCEPTED", "DECLINED", "TENTATIVE", WAITLIST];
    const want = status ? String(status).toUpperCase() : null;
    if (want && !allowed.includes(want)) return res.status(400).json({ error: "Unknown answer" });

    const { race, error, message } = await editableRace(req.params.raceId);
    if (error) return res.status(error).json({ error: message });
    const driver = await prisma.driver.findUnique({ where: { id: driverId } });
    if (!driver) return res.status(404).json({ error: "Driver not found" });
    // Driver rows are per season: a row from another season (or series) would
    // take a seat on this grid and show up in its Discord post.
    if (driver.seasonId !== race.seasonId) {
      return res.status(400).json({ error: "That driver belongs to another season" });
    }

    const before = await prisma.raceRsvp.findUnique({
      where: { raceId_driverId: { raceId: race.id, driverId } },
      include: { driver: { select: { id: true, name: true, discordUserId: true } } },
    });

    if (want === WAITLIST && before?.status === "ACCEPTED") {
      // Down the one route that keeps their place in the queue — see
      // lib/waitlist.js. An upsert here would stamp updatedAt with now and send
      // somebody who has held a seat since Tuesday to the back of the line.
      await moveToWaitlist(prisma, race.id, driverId);
    } else if (want) {
      await prisma.raceRsvp.upsert({
        where: { raceId_driverId: { raceId: race.id, driverId } },
        update: { status: want },
        create: { raceId: race.id, driverId, status: want },
      });
    } else {
      await prisma.raceRsvp.deleteMany({ where: { raceId: race.id, driverId } });
    }
    if (want) {
      // Same tidy-up the member's own route does: one person, one answer, even
      // when they have two roster rows in this season.
      await clearOtherAnswers(race.id, driverId).catch(() => {});
    }

    // Only the two moves between the grid and the queue are announced. Taking
    // an answer away is usually an admin cleaning up a duplicate or a name that
    // should never have been in the list, and a bell for that reads as an
    // accusation; the panel says as much next to the button.
    if (before?.status === "ACCEPTED" && want === WAITLIST) {
      await tellThemTheyMoved(race, before, "down");
    } else if (before?.status === WAITLIST && want === "ACCEPTED") {
      await tellThemTheyMoved(race, before, "up");
    }

    const discord = await syncRaceToDiscord(prisma, race.id);
    res.json({ ok: true, discord });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/attendance/:raceId/swap  { outDriverId, inDriverId }
//
// One click for the pair of moves an admin was doing as two: the accepted
// driver goes to the waiting list, the waiting one takes the seat. Net zero
// against the grid size, which is why this is the safe way to do it — the
// two-step version leaves the round a seat short in between, and if the second
// click never lands (a closed tab, a refused request) it stays that way.
router.post("/attendance/:raceId/swap", async (req, res, next) => {
  try {
    const { outDriverId, inDriverId } = req.body || {};
    if (!outDriverId || !inDriverId) return res.status(400).json({ error: "Pick both drivers" });
    if (outDriverId === inDriverId) return res.status(400).json({ error: "That is the same driver twice" });

    const { race, error, message } = await editableRace(req.params.raceId);
    if (error) return res.status(error).json({ error: message });

    const rows = await prisma.raceRsvp.findMany({
      where: { raceId: race.id, driverId: { in: [outDriverId, inDriverId] } },
      include: { driver: { select: { id: true, name: true, discordUserId: true } } },
    });
    const out = rows.find((r) => r.driverId === outDriverId);
    const inc = rows.find((r) => r.driverId === inDriverId);
    // Checked against what is in the table rather than what the page believed.
    // An admin panel left open while somebody answered for themselves would
    // otherwise swap a seat that is not there any more.
    if (out?.status !== "ACCEPTED") {
      return res.status(409).json({ error: `${out?.driver?.name || "That driver"} is not on the grid any more. Reload and try again` });
    }
    if (inc?.status !== WAITLIST) {
      return res.status(409).json({ error: `${inc?.driver?.name || "That driver"} is not on the waiting list any more. Reload and try again` });
    }

    await moveToWaitlist(prisma, race.id, outDriverId);
    await prisma.raceRsvp.update({ where: { id: inc.id }, data: { status: "ACCEPTED" } });

    await tellThemTheyMoved(race, out, "down");
    await tellThemTheyMoved(race, inc, "up");

    const discord = await syncRaceToDiscord(prisma, race.id);
    res.json({ ok: true, out: out.driver.name, in: inc.driver.name, discord });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/attendance/:raceId/trim
//
// The grid is over its number and the last people in are the ones who put it
// there. Moves them to the waiting list, newest answer first, until the count
// is back on the line — which is the "43 accepted for 42 seats" this whole
// feature was built for, now that the cap only ever catches the NEXT person
// through the door and rounds that filled up before it existed are still over.
//
// They keep their own answer time, so the driver who was accepted at 17:31 sits
// in the queue ahead of anybody who joined it at 17:40. Nobody is promoted
// behind the trim: that would hand the seat straight back and put a different
// name over the line instead.
router.post("/attendance/:raceId/trim", async (req, res, next) => {
  try {
    const { race, error, message } = await editableRace(req.params.raceId);
    if (error) return res.status(error).json({ error: message });

    // Which grid to trim: 2 = Division 2's (lib/divisions.js).
    const state = await overCapacity(prisma, race, Number(req.body?.division) === 2 ? 2 : 1);
    if (!state.over) {
      return res.json({ ok: true, moved: [], ...state, tail: undefined });
    }
    const moved = [];
    for (const row of state.tail) {
      await moveToWaitlist(prisma, race.id, row.driverId);
      moved.push({ driverId: row.driverId, name: row.driver?.name || "", answeredAt: row.updatedAt });
    }
    for (const row of state.tail) {
      await tellThemTheyMoved(race, row, "down");
    }

    const discord = await syncRaceToDiscord(prisma, race.id);
    res.json({ ok: true, moved, capacity: state.capacity, discord });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/market/:offerId -> remove any offer entirely.
router.delete("/market/:offerId", async (req, res, next) => {
  try {
    const offer = await prisma.seatOffer.findUnique({ where: { id: req.params.offerId } });
    if (!offer) return res.status(404).json({ error: "Offer not found" });
    await prisma.seatOffer.delete({ where: { id: offer.id } });
    // Same as a driver withdrawing their own: the seat the offer was holding
    // open is a real free seat now (see lib/waitlist.js).
    const promoted = await promoteFromWaitlist(prisma, offer.raceId);
    if (promoted.length) await syncRaceToDiscord(prisma, offer.raceId).catch(() => {});
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// TRAFFIC (admin Traffic tab) — the self-hosted visit counter's numbers.
// ---------------------------------------------------------------------------
// GET /api/admin/wrapped-views?seasonId= -> { seasonId, seasons, complete, rows }
// Who has watched their own season Wrapped, and how far they got.
router.get("/wrapped-views", async (req, res, next) => {
  try {
    res.json(await getWrappedViews(prisma, req.query.seasonId ? String(req.query.seasonId) : null));
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/wrapped-views/remind { seasonId, driverIds } -> { sent, skipped }
// A bell reminder to the picked drivers who have a Wrapped and have not
// opened it yet (lib/wrappedViews.js sendWrappedReminders).
router.post("/wrapped-views/remind", async (req, res, next) => {
  try {
    const r = await sendWrappedReminders(prisma, {
      seasonId: req.body?.seasonId ? String(req.body.seasonId) : null,
      driverIds: req.body?.driverIds,
    });
    if (r.error) return res.status(400).json({ error: r.error });
    res.json({ ok: true, ...r });
  } catch (e) {
    next(e);
  }
});

router.get("/traffic", async (req, res, next) => {
  try {
    res.json(await getTrafficStats(prisma));
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/traffic/2026-12-21 -> which pages were opened on that day.
router.get("/traffic/:day", async (req, res, next) => {
  try {
    const out = await getTrafficDay(prisma, req.params.day);
    if (!out) return res.status(400).json({ error: "Not a day" });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// SOCIAL LINKS (footer icons + the "Join Discord" button)
// ---------------------------------------------------------------------------

// GET /api/admin/social -> current social links for the editor.
router.get("/social", async (req, res, next) => {
  try {
    // `since` rides along with the social links because it belongs with the
    // Discord invite: both are "who the league is" rather than race data, and
    // the landing page reads them together (see lib/leagueStats.js).
    res.json({ ...(await readSocialLinks(prisma)), since: await leagueSince(prisma) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/social  { discord, twitch, youtube, instagram, tiktok, x }
// Empty value clears (hides) that platform. Bare values get https:// prefixed.
router.put("/social", async (req, res, next) => {
  try {
    const body = req.body || {};
    for (const k of SOCIAL_KEYS) {
      let val = String(body[k] ?? "").trim();
      if (val && !/^https?:\/\//i.test(val)) val = `https://${val}`;
      await prisma.setting.upsert({
        where: { key: `social_${k}` },
        update: { value: val },
        create: { key: `social_${k}`, value: val },
      });
    }
    if ("since" in body) await setLeagueSince(prisma, body.since);
    res.json({ ...(await readSocialLinks(prisma)), since: await leagueSince(prisma) });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// SOCIAL WALL (the cards on the home page)
// The channel links above say where to find us; this says what we posted.
// See lib/socialFeed.js for why YouTube is automatic and the rest is not.
// ---------------------------------------------------------------------------

// GET /api/admin/social-feed -> config + every stored post, newest first, plus
// what the YouTube channel currently returns, so the editor can show the admin
// exactly which videos will appear before anything is saved.
router.get("/social-feed", async (req, res, next) => {
  try {
    const [config, posts] = await Promise.all([readFeedConfig(prisma), readPosts(prisma)]);
    const channelVideos = config.youtubeChannelId ? await fetchChannelVideos(config.youtubeChannelId) : [];
    res.json({ config, posts, channelVideos: channelVideos.slice(0, 6) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/social-feed  { config } — saves the settings and, when the
// channel URL changed, resolves it to the UC… id the RSS feed needs. A URL we
// can't resolve is saved anyway (so the typo stays visible in the field) and
// reported back, rather than silently dropped.
router.put("/social-feed", async (req, res, next) => {
  try {
    const incoming = req.body?.config || req.body || {};
    const current = await readFeedConfig(prisma);
    const url = String(incoming.youtubeChannelUrl || "").trim();
    let channelId = current.youtubeChannelId;
    let channelError = null;
    if (!url) {
      channelId = "";
    } else if (url !== current.youtubeChannelUrl || !channelId) {
      channelId = (await resolveChannelId(url)) || "";
      if (!channelId) channelError = "Couldn't read a channel from that link. Open the channel on YouTube and copy the address from the browser bar.";
    }
    const config = await writeFeedConfig(prisma, { ...incoming, youtubeChannelId: channelId });
    const channelVideos = config.youtubeChannelId ? await fetchChannelVideos(config.youtubeChannelId, { force: true }) : [];
    res.json({ config, channelError, channelVideos: channelVideos.slice(0, 6) });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/social-feed/lookup { url } -> title/thumbnail we can read for
// that link, so adding a post is "paste, check, save" instead of typing it all.
router.post("/social-feed/lookup", async (req, res, next) => {
  try {
    res.json(await lookupPost(req.body?.url));
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// Take our own copy of a card's picture. Instagram and TikTok both hand out
// links that expire within days (see lib/socialFeed.js), so a card pointing at
// one goes blank on its own. Best-effort: a picture we can't fetch just leaves
// the card on the platform's link, which the admin can still replace by hand.
// Mutates `post`: writes the local cover URL and, for a platform that told us
// nothing about the post's shape, the shape read out of the picture itself.
async function mirrorCover(post) {
  if (!post?.thumbUrl || !isSafeId(post.id)) return null;
  const img = await downloadImage(post.thumbUrl);
  if (!img) return null;
  mkdirSync(SOCIAL_DIR, { recursive: true });
  const filename = `${post.id}${img.ext}`;
  const dest = safeUploadPath(SOCIAL_DIR, filename);
  if (!dest) return null;
  writeFileSync(dest, img.buffer);
  // Instagram publishes no dimensions, so the cover's own are all we get — and
  // they're what makes a Reel stand up instead of lying down.
  if (!post.aspect && img.width && img.height) post.aspect = img.width / img.height;
  post.coverUrl = `/api/uploads/social/${filename}?v=${Date.now()}`;
  return post.coverUrl;
}

// POST /api/admin/social-feed/posts { post } -> add a card.
router.post("/social-feed/posts", async (req, res, next) => {
  try {
    const posts = await readPosts(prisma);
    const incoming = req.body?.post || req.body || {};
    // Ask the platform for anything the caller didn't bring. The editor already
    // does this through /lookup so the admin can see it first, but the route
    // must not DEPEND on that: a post added without it would otherwise be a
    // bare link with no picture and no words.
    let found = {};
    if (!incoming.thumbUrl || !incoming.title || !incoming.postedAt) {
      try {
        found = await lookupPost(incoming.url);
      } catch {
        /* an unreadable link is still allowed as a hand-written card */
      }
    }
    const post = {
      ...incoming,
      id: undefined,
      title: incoming.title || found.title || "",
      thumbUrl: incoming.thumbUrl || found.thumbUrl || null,
      embedUrl: incoming.embedUrl || found.embedUrl || null,
      aspect: incoming.aspect || found.aspect || null,
      // Cards are ordered by date. Only Instagram tells us when a post went up,
      // so anything else counts as posted now unless the admin dated it —
      // otherwise every hand-added post would sink to the bottom of the wall.
      postedAt: incoming.postedAt || found.postedAt || new Date().toISOString(),
    };
    let saved = await writePosts(prisma, [post, ...posts]);
    if (saved.length === posts.length) return res.status(400).json({ error: "That link can't be shown as a card" });
    // The card now has an id, so its picture has somewhere to live.
    const cover = await mirrorCover(saved[0]);
    if (cover) saved = await writePosts(prisma, saved);
    res.json({ ok: true, posts: saved, cover: !!cover });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/social-feed/posts/bulk { text } -> add a whole batch at once.
// Instagram and TikTok publish nothing we could subscribe to (their profile
// pages hand out no list of posts, by their own design), so the links have to
// come from a person. This is that job made cheap: paste a week's worth in one
// go, prose around them is fine, and pasting the same batch twice is harmless
// because a link already on the wall is skipped rather than doubled.
const BULK_AT_ONCE = 4; // how many we ask the platforms about in parallel

router.post("/social-feed/posts/bulk", async (req, res, next) => {
  try {
    const urls = extractUrls(req.body?.text ?? req.body?.urls);
    if (!urls.length) return res.status(400).json({ error: "No links found in what you pasted" });

    const existing = await readPosts(prisma);
    const known = new Set(existing.map((p) => p.url));
    const results = [];
    const fresh = [];

    // In small groups: each link costs the platform a request or three, and
    // firing twenty at once is both rude and a good way to get rate-limited.
    const todo = urls.filter((url) => {
      if (!known.has(url)) return true;
      results.push({ url, status: "duplicate" });
      return false;
    });
    for (let i = 0; i < todo.length; i += BULK_AT_ONCE) {
      const batch = todo.slice(i, i + BULK_AT_ONCE);
      const looked = await Promise.all(
        batch.map((url) => lookupPost(url).catch((e) => ({ url, error: e.message })))
      );
      for (const found of looked) {
        if (found.error) {
          results.push({ url: found.url, status: "failed", error: found.error });
          continue;
        }
        fresh.push({ ...found, postedAt: found.postedAt || new Date().toISOString() });
      }
    }

    // Newest additions on top, then everything that was already there.
    let saved = await writePosts(prisma, [...fresh, ...existing]);
    const added = saved.filter((p) => fresh.some((f) => f.url === p.url));
    // Ids exist now, so each picture has somewhere to live.
    for (const p of added) await mirrorCover(p);
    saved = await writePosts(prisma, saved);

    for (const p of added) {
      results.push({ url: p.url, status: "added", platform: p.platform, title: p.title, picture: !!p.coverUrl });
    }
    res.json({ ok: true, posts: saved, results });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/social-feed/posts/:id/refresh -> ask the platform again for
// the title and picture. The repair button for a card that lost its image.
router.post("/social-feed/posts/:id/refresh", async (req, res, next) => {
  try {
    const posts = await readPosts(prisma);
    const post = posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Post not found" });
    const fresh = await lookupPost(post.url);
    post.thumbUrl = fresh.thumbUrl || post.thumbUrl;
    post.embedUrl = fresh.embedUrl || post.embedUrl;
    post.aspect = fresh.aspect || null; // re-derived below from the picture
    // The admin's own title always wins — refreshing must not overwrite it.
    if (!post.title) post.title = fresh.title;
    const cover = await mirrorCover(post);
    res.json({ ok: true, posts: await writePosts(prisma, posts), cover: !!cover });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

// PUT /api/admin/social-feed/posts/:id { post } -> edit one card in place.
router.put("/social-feed/posts/:id", async (req, res, next) => {
  try {
    const posts = await readPosts(prisma);
    const idx = posts.findIndex((p) => p.id === req.params.id);
    if (idx < 0) return res.status(404).json({ error: "Post not found" });
    posts[idx] = { ...posts[idx], ...(req.body?.post || req.body), id: posts[idx].id };
    const saved = await writePosts(prisma, posts);
    res.json({ ok: true, posts: saved });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/social-feed/posts/:id
router.delete("/social-feed/posts/:id", async (req, res, next) => {
  try {
    const posts = await readPosts(prisma);
    const saved = await writePosts(prisma, posts.filter((p) => p.id !== req.params.id));
    res.json({ ok: true, posts: saved });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/social-feed/posts/:id/cover (multipart: file=<image>)
// The cover image for platforms that give us nothing — Instagram above all.
// It always wins over whatever thumbnail the platform reported.
router.post("/social-feed/posts/:id/cover", upload.single("file"), async (req, res, next) => {
  try {
    const posts = await readPosts(prisma);
    const post = posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Post not found" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or SVG)" });
    if (refusedBrokenImage(req, res, `social cover ${post.id}`)) return;
    if (!isSafeId(post.id)) return res.status(400).json({ error: "Invalid post id" });
    mkdirSync(SOCIAL_DIR, { recursive: true });
    const filename = `${post.id}${ext}`;
    const dest = safeUploadPath(SOCIAL_DIR, filename);
    if (!dest) return res.status(400).json({ error: "Invalid post id" });
    writeFileSync(dest, req.file.buffer);
    post.coverUrl = `/api/uploads/social/${filename}?v=${Date.now()}`;
    const saved = await writePosts(prisma, posts);
    res.json({ ok: true, coverUrl: post.coverUrl, posts: saved });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/social-feed/posts/:id/cover -> back to the platform's own
// thumbnail (or the plain card, when there is none).
router.delete("/social-feed/posts/:id/cover", async (req, res, next) => {
  try {
    const posts = await readPosts(prisma);
    const post = posts.find((p) => p.id === req.params.id);
    if (!post) return res.status(404).json({ error: "Post not found" });
    post.coverUrl = null;
    res.json({ ok: true, posts: await writePosts(prisma, posts) });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// LIVE TIMING PAGE LINKS (external "Full live timing" + "Join in Content Manager")
// ---------------------------------------------------------------------------

// GET /api/admin/live-links?series= -> the raw stored values OF THAT SERIES plus
// the defaults, so the editor can show the live-timing board it falls back to
// when left blank. Every series has its own three links (see readLiveLinks).
router.get("/live-links", async (req, res, next) => {
  try {
    const slug = await liveLinkSeriesSlug(prisma, req.query.series);
    const rows = await prisma.setting.findMany({
      where: { key: { in: LIVE_LINK_KEYS.map((k) => (slug ? `${k}:${slug}` : k)) } },
    });
    const get = (k) => rows.find((r) => r.key === (slug ? `${k}:${slug}` : k))?.value || "";
    res.json({
      series: slug,
      liveTimingUrl: get("live_timing_url"),
      cmJoinUrl: get("live_cm_join_url"),
      streamUrl: get("live_stream_url"),
      defaults: LIVE_LINK_DEFAULTS,
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/live-links?series=  { liveTimingUrl, cmJoinUrl, streamUrl }
// Empty live-timing URL falls back to the server-manager default; empty CM link
// hides that button, empty stream link hides the player. Bare values get
// https:// prefixed (CM's acstuff.ru scheme links are left untouched). Writes
// only the named series — the other league's live page is not this form's
// business.
router.put("/live-links", async (req, res, next) => {
  try {
    const slug = await liveLinkSeriesSlug(prisma, req.query.series);
    const body = req.body || {};
    const clean = (v) => {
      let val = String(v ?? "").trim();
      if (val && !/^[a-z]+:\/\//i.test(val)) val = `https://${val}`;
      // These land in an href on the public live page: web links only, so a
      // pasted javascript:// (or any other scheme) can never run there.
      if (val && !/^https?:\/\//i.test(val)) return null;
      return val;
    };
    const map = {
      live_timing_url: clean(body.liveTimingUrl),
      live_cm_join_url: clean(body.cmJoinUrl),
      live_stream_url: clean(body.streamUrl),
    };
    if (Object.values(map).includes(null)) {
      return res.status(400).json({ error: "Links must be http(s) addresses" });
    }
    for (const [base, value] of Object.entries(map)) {
      const key = slug ? `${base}:${slug}` : base;
      await prisma.setting.upsert({ where: { key }, update: { value }, create: { key, value } });
    }
    // The RAW values back, like the GET: an empty field means "blank" and must
    // not come back filled with the default the page falls back to.
    res.json({
      series: slug,
      liveTimingUrl: map.live_timing_url,
      cmJoinUrl: map.live_cm_join_url,
      streamUrl: map.live_stream_url,
      defaults: LIVE_LINK_DEFAULTS,
    });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/attendance-hotlaps?series= -> whether that series' sign-up
// page draws its hotlap column. Off gives the width back to the entry list.
router.get("/attendance-hotlaps", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    res.json({ series: series?.slug || null, shown: await hotlapsShownFor(prisma, series?.slug || null) });
  } catch (e) {
    next(e);
  }
});

router.put("/attendance-hotlaps", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    if (!series) return res.status(404).json({ error: "Series not found" });
    const shown = await setHotlapsShown(prisma, series.slug, !!req.body?.shown);
    res.json({ series: series.slug, shown });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/import-server-penalties?series= -> what the result import
// does with the time penalties the race server (Emperor) put into a file:
// KEEP them as normal penalties the steward can still edit, or OWN — drop
// them and let the stewards decide every penalty themselves. Per series, so
// each league sets its own rule; unset means KEEP, the behaviour from before.
const SERVER_PENALTY_MODES = ["KEEP", "OWN"];
const serverPenaltyKey = (slug) => `import_server_penalties:${slug}`;

router.get("/import-server-penalties", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    const row = series
      ? await prisma.setting.findUnique({ where: { key: serverPenaltyKey(series.slug) } })
      : null;
    res.json({ series: series?.slug || null, mode: row?.value === "OWN" ? "OWN" : "KEEP" });
  } catch (e) {
    next(e);
  }
});

router.put("/import-server-penalties", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    if (!series) return res.status(404).json({ error: "Series not found" });
    const mode = req.body?.mode;
    if (!SERVER_PENALTY_MODES.includes(mode)) return res.status(400).json({ error: "mode must be KEEP or OWN" });
    const key = serverPenaltyKey(series.slug);
    await prisma.setting.upsert({ where: { key }, update: { value: mode }, create: { key, value: mode } });
    res.json({ series: series.slug, mode });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// LIVE RACE SERVERS (which server each series' live page follows)
// ---------------------------------------------------------------------------

// GET /api/admin/live-servers -> the configured race servers, every series,
// and the current series → server assignment (missing entry = first server).
router.get("/live-servers", async (req, res, next) => {
  try {
    // includePrivate: this is the admin's own list, and a series is PRIVATE
    // exactly while it is being set up — which is when its race server gets
    // assigned. Without it a new series was missing from the panel until it was
    // published, so the one league that still needed pointing at a server was
    // the one league you could not point.
    const [series, map] = await Promise.all([
      dbListSeries(prisma, { includePrivate: true }),
      readLiveServerMap(prisma),
    ]);
    res.json({
      servers: LIVE_SERVERS.map((s) => ({ key: s.key, name: s.name, origin: s.origin })),
      defaultKey: DEFAULT_SERVER_KEY,
      series: series.map((s) => ({ slug: s.slug, name: s.name })),
      // Normalised to { key, only } per series, so the form has one shape to
      // edit whether the stored row is an old bare key or a new object.
      map: Object.fromEntries(series.map((s) => [s.slug, serverAssignment(map, s.slug)])),
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/live-servers  { map: { seriesSlug: serverKey } }
// Takes effect for newly opened live pages/sockets (a viewer mid-session picks
// it up on their next reconnect or reload).
router.put("/live-servers", async (req, res, next) => {
  try {
    const map = await writeLiveServerMap(prisma, req.body?.map || {});
    res.json({ ok: true, map });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// TRAINING BEST LAPS ON THE LIVE BOARD
// ---------------------------------------------------------------------------
// Between two race weekends the league's server sits in an open practice
// session for days, and the race server keeps exactly one session at a time:
// every restart of it takes the week's times off the live board. The server
// manager writes a result file for every session it runs, sectors and all, and
// these routes put those back on the board (lib/liveBestLaps.js): files are
// uploaded, their fastest clean lap per driver is kept for the track the file
// names, and the board reads them in the series' active season.

// The series and the season everything on this card is about. Always the
// ACTIVE season: a training time belongs to the season it was driven in, and
// the board only ever reads the active one (lib/liveBestLaps.js), so there is
// nothing an admin could usefully do to any other.
async function trainingScope(series) {
  const seriesRow = await resolveSeries(prisma, series, { includePrivate: true });
  if (!seriesRow) return null;
  const seasonRow = await resolveSeason(prisma, null, { includePrivate: true, series: seriesRow.slug });
  const seasonNumber = Number(seasonRow?.number) || 0;
  if (!seasonNumber) return null;
  return { seriesRow, seasonRow, seasonNumber, serverKey: await serverKeyForSeries(prisma, seriesRow.slug) };
}

// What one track carries, row by row, named the way the league names its
// drivers and set against what the board shows of its own accord. Plus the
// laps of the session the race server is in RIGHT NOW, because between two
// race weekends that session is days old and a time in it is as much "on the
// board" as a carried one — and is the one an admin most often wants off it.
// No Steam ids: lib/privacy.js is explicit that those never leave the
// building, so a row is handed back by the same pseudonym the board speaks in
// and the removal route walks it back.
async function trainingRows(scope, trackKey, board) {
  // Every layout of the circuit, exactly as the board merges them.
  const carried = trackKey ? circuitBests(scope.seriesRow.slug, scope.seasonNumber, trackKey).laps : [];

  // What the board shows of its own accord. An entry that is already carrying
  // a lap from here is NOT that.
  const liveBest = new Map();
  for (const e of board?.entries || []) {
    if (e.imported || !e.bestLapMs || e.isSafetyCar) continue;
    const real = realGuidForPublicId(e.guid);
    if (real) liveBest.set(real, e);
  }
  // A live lap is only a row here when the board is in a practice session on
  // this very circuit: that is the only board a removal reaches, and listing
  // a qualifying lap with a Remove button beside it would promise something
  // this does not do.
  const liveListed =
    board?.session?.type === "Practice" &&
    !!trackKey &&
    baseTrackOf(String(board.session.trackKey || "")) === baseTrackOf(trackKey)
      ? [...liveBest]
      : [];

  if (!carried.length && !liveListed.length) return [];

  const steamIds = [...new Set([...carried.map((l) => l.steamId), ...liveListed.map(([id]) => id)])];
  const known = scope.seasonRow?.id
    ? await telemetryIdentities(prisma, steamIds, scope.seasonRow.id, await getNameOverrides(prisma))
    : new Map();
  const named = (steamId, fallback) => ({
    name: known.get(steamId)?.name || fallback,
    driverId: known.get(steamId)?.driverId ?? null,
    team: known.get(steamId)?.team?.name ?? null,
    // The handle the Remove button sends back. The same pseudonym the live
    // board uses, so a row and an entry are one driver on both sides.
    driverKey: publicDriverId(steamId),
  });

  const rows = carried.map((lap) => {
    const live = liveBest.get(lap.steamId)?.bestLapMs ?? null;
    return {
      ...named(lap.steamId, lap.name),
      source: "carried",
      car: lap.car,
      lapTimeMs: lap.lapTimeMs,
      sectors: !!lap.sectorsMs,
      // The key this lap was filed under — the layout name of the day it was
      // driven, which the board ignores and the card shows.
      trackKey: lap.trackKey,
      recordedAt: lap.recordedAt,
      liveMs: live,
      // Whether this row is what the board shows, or a live lap has beaten it.
      shown: live == null || lap.lapTimeMs <= live,
    };
  });

  for (const [steamId, e] of liveListed) {
    const stored = carried.find((l) => l.steamId === steamId)?.lapTimeMs ?? null;
    rows.push({
      ...named(steamId, e.name),
      source: "live",
      car: e.carModel || e.carName || "",
      lapTimeMs: e.bestLapMs,
      sectors: !!e.sectors?.[0],
      trackKey: String(board.session.trackKey || ""),
      recordedAt: null,
      liveMs: e.bestLapMs,
      shown: stored == null || stored > e.bestLapMs,
    });
  }

  return rows.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
}

// The laps taken off this circuit by hand, for the card's "removed" list.
function removedRows(scope, trackKey) {
  if (!trackKey) return [];
  return listBlocks(scope.seriesRow.slug, scope.seasonNumber, baseTrackOf(trackKey)).map((b) => ({
    id: b.id,
    name: b.name,
    lapTimeMs: b.lapTimeMs,
    trackKey: b.trackKey,
    removedAt: b.removedAt,
    // Whether pressing "Put back" hands the lap itself back, or only lifts
    // the block: a lap removed while the race server was still holding it was
    // never in a record, so there is nothing to put back into one.
    restorable: !!(b.lap && b.trackKey),
  }));
}

// GET /api/admin/live-best-laps?series=&track=
// What this season carries for a track (the one asked for, else the one the
// series' race server is on now), what the board is showing, and every track
// the season carries anything for.
router.get("/live-best-laps", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const board = getLiveBoard(scope.serverKey);
    const asked = String(req.query.track || "");
    const trackKey = isTrackKey(asked) ? asked : String(board?.session?.trackKey || "");
    const circuit = trackKey ? circuitBests(scope.seriesRow.slug, scope.seasonNumber, trackKey) : { keys: [] };
    res.json({
      series: scope.seriesRow.slug,
      seriesName: scope.seriesRow.name,
      season: scope.seasonNumber,
      serverKey: scope.serverKey,
      trackKey,
      // The circuit the board matches on, and every key carrying laps for it.
      baseTrack: baseTrackOf(trackKey),
      carriedKeys: circuit.keys,
      // What that server is doing right now, so the card can say why a carried
      // lap will or will not be visible: the merge is practice-only by design.
      session: board?.session
        ? { type: board.session.type, trackName: board.session.trackName, trackKey: board.session.trackKey }
        : null,
      connected: !!board?.connected,
      rows: await trainingRows(scope, trackKey, board),
      // Laps an admin has taken off this circuit by hand, and can put back.
      removed: removedRows(scope, trackKey),
      // The files behind every key of the circuit, each saying which key.
      files: circuit.keys.flatMap((k) =>
        uploadedFiles(scope.seriesRow.slug, scope.seasonNumber, k).map((f) => ({ ...f, trackKey: k }))
      ),
      tracks: listTracks(scope.seriesRow.slug, scope.seasonNumber),
      // Times a server reset took off the board, waiting for an answer
      // (lib/liveResetKeep.js). Never the laps themselves: the card asks a
      // question, and the question is about a session, not a table.
      pending: pendingFor(scope.seriesRow.slug, scope.seasonNumber).map((p) => ({
        id: p.id,
        endedAt: p.endedAt,
        drivers: p.laps.length,
        before: p.before,
        after: p.after,
        trackChanged: p.trackChanged,
        // Whether anything is already carried for the circuit these times were
        // set on: the second half of the question when the track has changed,
        // because what is carried was set on the old version too.
        carried: circuitBests(scope.seriesRow.slug, scope.seasonNumber, p.before.trackKey).laps.length,
      })),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/live-best-laps/pending/:id  { keep, clearCarried? }
//
// The answer to "the server reset, keep the times?" (lib/liveResetKeep.js).
// Keeping files them exactly as an uploaded session file would be, on the
// track they were SET on rather than the one the server came back on. Dropping
// them is the other half, and with the track changed it can take what was
// already carried for that circuit with it: those laps were set on the old
// version too, and the board would otherwise put them on the new one.
router.post("/live-best-laps/pending/:id", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series || req.body?.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const { seriesRow, seasonNumber } = scope;
    const keep = !!req.body?.keep;
    const clearCarried = !!req.body?.clearCarried;

    // Read before taking: an id that belongs to another series is not this
    // admin's to answer, and taking it would drop it for the one it is for.
    const waiting = pendingFor(seriesRow.slug, seasonNumber).find((p) => p.id === req.params.id);
    if (!waiting) return res.status(404).json({ error: "Nothing waiting under that id" });

    let cleared = 0;
    if (clearCarried) {
      // Every layout of the circuit, because that is how the board reads them.
      for (const key of circuitBests(seriesRow.slug, seasonNumber, waiting.before.trackKey).keys) {
        if (clearTrack(seriesRow.slug, seasonNumber, key)) cleared += 1;
      }
    }

    let kept = null;
    if (keep) {
      const file = {
        // The line the card shows in place of a file name. It says where these
        // came from, which a file name would not.
        name: `Server reset ${new Date(waiting.endedAt).toISOString().slice(0, 16).replace("T", " ")}`,
        type: "LIVE",
        date: waiting.endedAt,
      };
      // Into EVERY series that follows this race server, not only the one the
      // admin happens to be looking at. Two series can be pointed at one
      // server (the Live tab's map allows it), the board reads the training
      // laps of all of them, and the question is taken off the pile here — so
      // filing into one would quietly lose the week for the other.
      for (const scope of waiting.scopes) {
        const one = addUploadedLaps(scope.series, scope.season, waiting.before.trackKey, {
          track: waiting.before.track,
          layout: waiting.before.layout,
          laps: waiting.laps,
          file,
        });
        if (scope.series === seriesRow.slug) kept = one;
      }
    }
    takePendingReset(waiting.id);
    await refreshBoardScopes();
    res.json({
      ok: true,
      kept: kept?.kept ?? 0,
      improved: kept?.improved ?? 0,
      drivers: waiting.laps.length,
      cleared,
      tracks: listTracks(seriesRow.slug, seasonNumber),
    });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/live-best-laps/lap?series=&track=&driver=&ms=
//
// One lap off the board. The row the admin pressed the button on: their
// handle from the card (the board's pseudonym) and the time to the
// millisecond, so what goes is what they were looking at and nothing else.
//
// Two things happen, and the second is the one that makes it stick. The lap
// comes out of the record it was filed under, AND it is blocked for this
// circuit (lib/liveLapBlocks.js): the race server is usually still sitting in
// the session the lap was set in and would put it straight back, and the next
// upload of that session's file would too. The block lifts itself the moment
// that driver sets a different time, which is the deal — a removed lap means
// "drive it again".
router.delete("/live-best-laps/lap", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const { seriesRow, seasonNumber } = scope;

    const board = getLiveBoard(scope.serverKey);
    const asked = String(req.query.track || "");
    const trackKey = isTrackKey(asked) ? asked : String(board?.session?.trackKey || "");
    if (!isTrackKey(trackKey)) return res.status(400).json({ error: "Valid track key required" });

    const steamId = realGuidForPublicId(String(req.query.driver || ""));
    if (!steamId) return res.status(404).json({ error: "That driver is not on this board any more. Reload the card." });
    const lapTimeMs = Math.round(Number(req.query.ms));
    if (!Number.isFinite(lapTimeMs) || lapTimeMs <= 0) return res.status(400).json({ error: "A lap time is required" });

    const circuit = baseTrackOf(trackKey);
    // The carried lap, if this is one: it says which layout it was filed
    // under, and it is what a "put back" would hand over.
    const lap = circuitBests(seriesRow.slug, seasonNumber, trackKey).laps.find(
      (l) => l.steamId === steamId && l.lapTimeMs === lapTimeMs
    );
    const name =
      lap?.name ||
      (board?.entries || []).find((e) => realGuidForPublicId(e.guid) === steamId)?.name ||
      "";

    const removed = lap ? removeLap(seriesRow.slug, seasonNumber, lap.trackKey, steamId, lapTimeMs) : null;
    blockLap(seriesRow.slug, seasonNumber, circuit, {
      steamId,
      name,
      lapTimeMs,
      trackKey: removed ? lap.trackKey : null,
      lap: removed,
      reason: String(req.body?.reason || ""),
    });
    res.json({
      ok: true,
      // Whether a stored lap went with it, or the block is all there was to
      // do because the lap is the race server's and not ours.
      wasCarried: !!removed,
      tracks: listTracks(seriesRow.slug, seasonNumber),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/live-best-laps/lap/restore  { id, track }
// Undo one removal. A lap that came out of a record goes back into it; one
// that was only ever the race server's is simply allowed again, and shows up
// the next time the server reports it.
router.post("/live-best-laps/lap/restore", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series || req.body?.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const { seriesRow, seasonNumber } = scope;
    const trackKey = String(req.body?.track || "");
    if (!isTrackKey(trackKey)) return res.status(400).json({ error: "Valid track key required" });

    const block = unblockLap(seriesRow.slug, seasonNumber, baseTrackOf(trackKey), String(req.body?.id || ""));
    if (!block) return res.status(404).json({ error: "Nothing removed under that id" });
    const back = block.lap && block.trackKey ? restoreLap(seriesRow.slug, seasonNumber, block.trackKey, block.lap) : false;
    res.json({ ok: true, restored: back, tracks: listTracks(seriesRow.slug, seasonNumber) });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/live-best-laps?series=&track=
// Take one track's carried times off the board for this season. The board
// goes back to showing the session the server is in and nothing else.
router.delete("/live-best-laps", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const trackKey = String(req.query.track || "");
    if (!isTrackKey(trackKey)) return res.status(400).json({ error: "Valid track key required" });
    const { seriesRow, seasonNumber } = scope;
    res.json({
      ok: true,
      removed: clearTrack(seriesRow.slug, seasonNumber, trackKey),
      tracks: listTracks(seriesRow.slug, seasonNumber),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/live-best-laps/files  (multipart: files[]=<AC session json>, series)
// Session result files from the server manager, one or several. Each is read
// for its fastest clean lap per driver (lib/practiceJson.js) and kept for the
// track the FILE names — not the track the server is on, which is what makes
// this the way to bring a session back that the server has since moved on
// from — in the series' ACTIVE season, which is the only one the board reads.
// The answer says, per file, what it was and what it gave.
router.post("/live-best-laps/files", upload.array("files", 20), async (req, res, next) => {
  try {
    const scope = await trainingScope(req.body?.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const files = Array.isArray(req.files) ? req.files : [];
    if (!files.length) return res.status(400).json({ error: "No files uploaded" });
    const { seriesRow, seasonNumber } = scope;

    const results = [];
    for (const f of files) {
      const name = String(f.originalname || "session.json").slice(0, 120);
      try {
        const parsed = parsePracticeJson(JSON.parse(f.buffer.toString("utf-8")), { fileName: name });
        if (!parsed.laps.length) {
          results.push({ name, ok: false, error: "No usable laps in this file" });
          continue;
        }
        const kept = addUploadedLaps(seriesRow.slug, seasonNumber, parsed.trackKey, {
          track: parsed.track,
          layout: parsed.layout,
          laps: parsed.laps,
          file: { name, type: parsed.type, date: parsed.date },
        });
        results.push({
          name,
          ok: true,
          type: parsed.type,
          track: parsed.track,
          layout: parsed.layout,
          trackKey: parsed.trackKey,
          date: parsed.date,
          drivers: parsed.laps.length,
          withSectors: parsed.laps.filter((l) => l.sectorsMs).length,
          improved: kept.improved,
          onBoard: kept.kept,
          // Laps in the file an admin has removed by hand: they are not put
          // back, and the line says so rather than a driver quietly missing.
          blocked: kept.blocked,
        });
      } catch (e) {
        results.push({ name, ok: false, error: e instanceof SyntaxError ? "Not valid JSON" : e.message });
      }
    }
    // Scopes are what make an upload visible on the board; a fresh read now
    // rather than within the minute, for the admin who is about to look.
    await refreshBoardScopes();
    res.json({ ok: results.some((r) => r.ok), results, season: seasonNumber, tracks: listTracks(seriesRow.slug, seasonNumber) });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// EDIT RESULTS
// ---------------------------------------------------------------------------
// PUT /api/admin/races/:id/results  { results: [...], session? }
//
// session:"SPRINT" — :id is the EVENT of a sprint+feature weekend and the
// results are its SPRINT classification. They go onto the event's hidden
// child row (find-or-create, lib/sprintRaces.js), the same split the import
// commit makes. This is how a sprint that was never imported is typed in by
// hand: until its first save the child does not exist, so there is no row
// the editor could address directly. The reply names the row the results
// went to, so the editor can move over to it.
router.put("/races/:id/results", async (req, res, next) => {
  try {
    let race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const { results } = req.body || {};
    if (!Array.isArray(results)) return res.status(400).json({ error: "results[] required" });
    const isSprint = req.body?.session === "SPRINT";
    // session:"DIV2" — the round's Division 2 race, the same split
    // (lib/divisions.js).
    const isDiv2 = req.body?.session === "DIV2";
    let sprintOf = null;
    if (isSprint || isDiv2) {
      // Checked before the child row is made, or a refused list leaves an
      // empty sprint behind.
      await checkResultsForSeason(prisma, race.seasonId, results);
      sprintOf = race;
      race = isDiv2 ? await ensureDivisionChild(prisma, race) : await ensureSprintChild(prisma, race);
    }
    // Automatic pre-save snapshot: one file-copy away from undoing a mistake.
    await tryCreateBackup(
      prisma,
      `before-edit-${isSprint ? `r${sprintOf.number ?? "x"}-sprint` : isDiv2 ? `r${sprintOf.number ?? "x"}-div2` : `r${race.number ?? "x"}`}`
    );
    const resultsBefore = await readResultRows(prisma, race.id);
    await saveRaceResults(prisma, race.id, results);
    res.locals.activity = {
      target: await raceTarget(prisma, race, sprintOf, { division: isDiv2 ? 2 : 1 }),
      changes: diffResults(resultsBefore, await readResultRows(prisma, race.id)),
    };
    // Bell notification (deduped per race: only the FIRST save of this round
    // pings the members, edits stay silent). A sprint child stays quiet, as
    // on import — the evening's bell rings once, with the feature.
    if (results.length && !isSprint && !isDiv2) notifyResultsSaved(prisma, race);
    // A round typed in by hand gets its race report too (at most once per round).
    if (results.length && !isSprint && !isDiv2) draftRaceReport(prisma, race);
    if (results.length) notifyCardUnlocksForSeason(prisma, race.seasonId);
    res.json({ ok: true, raceId: race.id, session: isSprint ? "SPRINT" : isDiv2 ? "DIV2" : "RACE" });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/races/:id/driver-of-the-day  { driverId | null, pickedBy? }
// Sets (or clears) the fan-favourite pick for a race. The driver must have a
// result row in that race. `pickedBy` records who made the call (the league's
// streamer decides each round). Written via raw SQL (new columns).
router.put("/races/:id/driver-of-the-day", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const { driverId, pickedBy } = req.body || {};
    if (driverId) {
      const has = await prisma.raceResult.findFirst({ where: { raceId: race.id, driverId } });
      if (!has) return res.status(400).json({ error: "That driver has no result in this race" });
    }
    // The picker only means something alongside a pick; clearing the pick
    // clears the name too.
    const by = driverId && typeof pickedBy === "string" && pickedBy.trim() ? pickedBy.trim().slice(0, 80) : null;
    await prisma.$executeRawUnsafe(
      `UPDATE "Race" SET "driverOfTheDayId" = ?, "driverOfTheDayBy" = ? WHERE "id" = ?`,
      driverId || null,
      by,
      race.id
    );
    invalidateSeasonReviewCache();
    res.json({ ok: true, driverOfTheDayId: driverId || null, driverOfTheDayBy: by });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/races/:id/honours
//   { poleDriverId | null, poleTimeMs | null,
//     fastestLapDriverId | null, fastestLapMs | null }
// Records a round's honours by hand — built for the archive seasons, where no
// AC data exists to derive them from. Pole is stored as grid = 1 on the chosen
// driver's row (the site's own definition of a pole everywhere: profiles,
// Hall of Fame, track history, achievements), the pole LAP as that row's
// qualiTimeMs (the column reserved for qualifying best laps — shown on the
// race facts). The fastest lap sets the raw-SQL flag (lib/raceHonours.js)
// and, when the lap time is known, the real bestLapMs — which then also joins
// the track records and season honours. Each time travels with its own honour.
// null clears an honour; clearing the fastest lap leaves imported laps alone.
router.put("/races/:id/honours", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const { poleDriverId, poleTimeMs, fastestLapDriverId, fastestLapMs } = req.body || {};
    const allRows = await prisma.raceResult.findMany({
      where: { raceId: race.id },
      select: { driverId: true, grid: true, bestLapMs: true },
    });
    // A multi-class race (lib/raceClasses.js) has a pole and a fastest lap per
    // class: the body names the class (carClass) and everything below only
    // looks at, and only clears, the rows of that class.
    const classes = (await readRaceClasses(prisma, [race.id])).get(race.id) || null;
    let rows = allRows;
    if (classes) {
      const cls = matchClass(req.body?.carClass, classes);
      if (!cls) return res.status(400).json({ error: `Say which class these honours are for (${classes.join(", ")})` });
      const classOf = await readResultClasses(prisma, race.id);
      rows = allRows.filter((r) => classOf.get(r.driverId) === cls);
    }
    const scopeIds = rows.map((r) => r.driverId);
    const inScope = scopeIds.length ? `AND "driverId" IN (${scopeIds.map(() => "?").join(",")})` : "AND 0";
    // qualiTimeMs is raw-SQL managed (the generated client may not know it),
    // so the stored pole laps ride in via their own read.
    const qualiTimes = new Map();
    try {
      const qt = await prisma.$queryRawUnsafe(
        `SELECT "driverId", "qualiTimeMs" FROM "RaceResult" WHERE "raceId" = ? AND "qualiTimeMs" IS NOT NULL`,
        race.id
      );
      for (const r of qt) qualiTimes.set(r.driverId, Number(r.qualiTimeMs));
    } catch {
      /* column missing pre-migration */
    }
    const rowIds = new Set(rows.map((r) => r.driverId));
    for (const [label, id] of [["Pole", poleDriverId], ["Fastest lap", fastestLapDriverId]]) {
      if (id && !rowIds.has(id)) {
        return res.status(400).json({
          error: `${label}: that driver has no result in this ${classes ? "class" : "race"}`,
        });
      }
    }
    const times = {};
    for (const [key, v, label] of [
      ["fl", fastestLapMs, "Fastest lap time"],
      ["pole", poleTimeMs, "Pole lap time"],
    ]) {
      if (v == null) {
        times[key] = null;
        continue;
      }
      const n = Math.round(Number(v));
      if (!Number.isFinite(n) || n <= 0 || n > 1_800_000) {
        return res.status(400).json({ error: `${label} must be under 30 minutes` });
      }
      times[key] = n;
    }
    const ms = times.fl;
    const pms = times.pole;

    // Snapshot only when the save OVERWRITES stored data (demoting a previous
    // pole holder, replacing a stored lap or quali time): backfilling a blank
    // archive round then never floods the rotating backups, a correction is
    // still one file-copy away from being undone.
    // A body WITHOUT poleDriverId leaves the pole alone (a round with an
    // imported qualifying session takes its pole from there, so the editor
    // sends only the fastest lap for it); null still clears a recorded pole.
    const prevPole = rows.find((r) => r.grid === 1)?.driverId || null;
    const poleChanges = poleDriverId !== undefined && (poleDriverId || null) !== prevPole;
    const poleRow = poleDriverId ? rows.find((r) => r.driverId === poleDriverId) : null;
    const poleTimeChanges = !!poleRow && (qualiTimes.get(poleDriverId) ?? null) !== pms;
    const flRow = fastestLapDriverId ? rows.find((r) => r.driverId === fastestLapDriverId) : null;
    const lapChanges = !!flRow && (flRow.bestLapMs ?? null) !== ms;
    if (
      (poleChanges && prevPole) ||
      (lapChanges && flRow.bestLapMs != null) ||
      (poleTimeChanges && qualiTimes.has(poleDriverId))
    ) {
      await tryCreateBackup(prisma, `before-honours-r${race.number ?? "x"}`);
    }

    // Pole: exactly one grid-1 row per race; the previous holder is demoted to
    // an unknown grid slot and loses any recorded pole lap with it, the chosen
    // driver becomes grid 1.
    if (poleChanges) {
      if (prevPole) {
        await prisma.$executeRawUnsafe(
          `UPDATE "RaceResult" SET "qualiTimeMs" = NULL WHERE "raceId" = ? AND "driverId" = ?`,
          race.id,
          prevPole
        );
      }
      await prisma.raceResult.updateMany({
        where: { raceId: race.id, grid: 1, driverId: { in: scopeIds } },
        data: { grid: null },
      });
      if (poleDriverId) {
        await prisma.raceResult.updateMany({
          where: { raceId: race.id, driverId: poleDriverId },
          data: { grid: 1 },
        });
      }
    }
    // The pole lap is written exactly as sent while a holder is set (null
    // clears a recorded time); clearing the pole was handled above.
    if (poleDriverId !== undefined && poleDriverId) {
      await prisma.$executeRawUnsafe(
        `UPDATE "RaceResult" SET "qualiTimeMs" = ? WHERE "raceId" = ? AND "driverId" = ?`,
        pms,
        race.id,
        poleDriverId
      );
    }

    // Fastest lap: clear the race's flags, then mark the holder. The time is
    // written exactly as sent (null clears a manual one) but only while a
    // holder is set; clearing the honour leaves stored lap times untouched.
    await prisma.$executeRawUnsafe(
      `UPDATE "RaceResult" SET "fastestLap" = 0 WHERE "raceId" = ? ${inScope}`,
      race.id,
      ...scopeIds
    );
    if (fastestLapDriverId) {
      await prisma.$executeRawUnsafe(
        `UPDATE "RaceResult" SET "fastestLap" = 1 WHERE "raceId" = ? AND "driverId" = ?`,
        race.id,
        fastestLapDriverId
      );
      await prisma.raceResult.updateMany({
        where: { raceId: race.id, driverId: fastestLapDriverId },
        data: { bestLapMs: ms },
      });
    }

    // Honours move career stats, the Hall of Fame and the rating curves, and
    // a first pole can unlock card editions and achievements.
    invalidateRecordsCache();
    invalidateCareerCache();
    invalidateSeasonReviewCache();
    invalidateTeamAllTimeCache();
    invalidateTrackStrengthCache();
    invalidateRatingHistoryCache();
    invalidateCardRatingCache();
    notifyCardUnlocksForSeason(prisma, race.seasonId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// DRIVERS
// ---------------------------------------------------------------------------
// Driver ids are permanent technical handles — generated from the name (slug,
// uniquified with a numeric suffix) so the admin never has to invent one.
// The rule lives in lib/driverHandles.js, shared with the newcomer sign-up.
const uniqueDriverId = (name) => uniqueDriverIdFor(prisma, name);

router.post("/drivers", async (req, res, next) => {
  try {
    const { id, name, discordName, teamId, tier, isActive, seasonId } = req.body || {};
    if (!name || !teamId || tier === undefined) {
      return res.status(400).json({ error: "name, teamId, tier required" });
    }
    // Explicit id still wins (scripted imports); otherwise derive from the name.
    const driverId = String(id || "").trim() || (await uniqueDriverId(name));
    // The id becomes the avatar's file name later on (routes/me.js).
    if (!isSafeId(driverId)) {
      return res.status(400).json({ error: "Driver id may only contain letters, digits, - and _" });
    }
    // Default to the season the chosen team belongs to (or the active season
    // of the series the admin is editing).
    let resolvedSeasonId = seasonId;
    if (!resolvedSeasonId) {
      const team = await prisma.team.findUnique({ where: { id: teamId } });
      resolvedSeasonId =
        team?.seasonId ||
        (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.body?.series }));
    }
    // Same person twice in one season is almost always a mistake (e.g. the
    // attendance sign-up already auto-created them in the Reserve pool). A
    // same-name row in the target season therefore needs an explicit confirm
    // (`force`) — the error names the team so the admin can simply move the
    // existing row instead of creating a twin.
    const dupe = await prisma.driver.findFirst({
      where: { seasonId: resolvedSeasonId, name: { equals: name } },
      include: { team: { select: { name: true, tier: true } } },
    });
    // Same name sitting in the Reserve pool (e.g. auto-created by an
    // attendance sign-up): the target team gets THAT row moved over instead
    // of a twin, so their sign-ups and links survive on the same entry.
    const targetTeam = await prisma.team.findUnique({ where: { id: teamId }, select: { tier: true, name: true } });
    const reserveMove = dupe && dupe.team?.tier === 0 && targetTeam && targetTeam.tier !== 0;
    if (dupe && !req.body?.force) {
      return res.status(409).json({
        error: reserveMove
          ? `${dupe.name} is already in this season's Reserve pool. Confirm to move that entry into ${targetTeam.name} (their sign-ups are kept) instead of creating a duplicate.`
          : `${dupe.name} is already on this season's roster (${dupe.team?.name || "no team"}). ` +
            `Move that entry to the right team instead of creating a second one, or confirm to create a true namesake.`,
        needsConfirm: true,
      });
    }
    if (reserveMove) {
      const moved = await prisma.driver.update({
        where: { id: dupe.id },
        data: { teamId, tier: targetTeam.tier, isActive: true },
      });
      return res.status(200).json({ ...moved, movedFromReserve: true });
    }
    const driver = await prisma.driver.create({
      data: {
        id: driverId,
        name,
        discordName: discordName || name,
        teamId,
        tier: Number(tier),
        isActive: isActive !== false,
        seasonId: resolvedSeasonId,
      },
    });
    res.status(201).json(driver);
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "Driver id already exists" });
    next(e);
  }
});

// GET /api/admin/driver-db?series=[&allSeries=1] — the series' all-time driver
// DATABASE: one entry per PERSON across every season (person links first, same
// name as fallback), with identity, last team/season and career starts. Powers
// the roster builder's search fields: build a new season by picking people from
// here instead of cloning a whole roster of maybe-no-shows.
//
// `allSeries=1` widens it to every series on the site, which is how a BRAND NEW
// series gets a grid. Its own database is empty by definition, and retyping
// seventy people by hand loses exactly what this route exists to keep: the
// photo, the flag, the Steam id the import matches on, and the person link that
// keeps a career together. Entries that come from elsewhere say so (`seriesName`),
// because "S8, Ferrari" means nothing without the league it happened in.
router.get("/driver-db", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    if (!series) return res.status(404).json({ error: "Series not found" });
    const wide = req.query.allSeries === "1" || req.query.allSeries === "true";
    // seasonIdsOfSeries returns {id, number} rows — we only need the ids here.
    const ownSeasonIds = (await seasonIdsOfSeries(prisma, series.id)).map((s) => s.id ?? s);
    const [bySeries, allSeries] = wide
      ? await Promise.all([seasonSeriesMap(prisma), dbListSeries(prisma, { includePrivate: true })])
      : [new Map(), []];
    const seriesNameById = new Map(allSeries.map((x) => [x.id, x.name]));
    const ownIds = new Set(ownSeasonIds);
    const [drivers, persons] = await Promise.all([
      prisma.driver.findMany({
        where: wide ? {} : { seasonId: { in: ownSeasonIds } },
        include: { team: { select: { name: true } }, season: { select: { id: true, number: true } } },
      }),
      getPersonGroups(prisma),
    ]);
    // steamId is a raw column the generated client may not know — attach raw.
    await attachSteamIds(drivers);
    // Career starts per row (DNS excluded) — summed per person below.
    const startRows = await prisma.raceResult.groupBy({
      by: ["driverId"],
      where: { driverId: { in: drivers.map((d) => d.id) }, status: { not: "DNS" } },
      _count: { driverId: true },
    });
    const startsById = new Map(startRows.map((r) => [r.driverId, r._count.driverId]));

    const groups = new Map(); // person key -> rows (newest season first)
    for (const d of drivers) {
      const key = persons.byDriver.get(d.id) || `name:${d.name.trim().toLowerCase()}`;
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(d);
    }
    const entries = [...groups.entries()].map(([key, rows]) => {
      // Newest season first — but a row of THIS series always outranks one from
      // another, or a person who raced here for years would be introduced by
      // whichever league happens to number its seasons highest.
      rows.sort(
        (a, b) =>
          Number(ownIds.has(b.seasonId)) - Number(ownIds.has(a.seasonId)) ||
          (b.season?.number ?? 0) - (a.season?.number ?? 0)
      );
      const newest = rows[0];
      const fromSeriesId = wide && !ownIds.has(newest.seasonId) ? bySeries.get(newest.seasonId) : null;
      return {
        key,
        name: newest.name,
        country: newest.country || null,
        photoUrl: newest.photoUrl || newest.discordAvatar || null,
        steamId: rows.find((r) => r.steamId)?.steamId || null,
        discordUserId: rows.find((r) => r.discordUserId)?.discordUserId || null,
        sourceDriverId: newest.id,
        lastSeasonNumber: newest.season?.number ?? null,
        lastTeamName: newest.team?.name ?? null,
        // Only set when the entry comes from ANOTHER series, so the search list
        // can name the league it is reaching into and stay quiet otherwise.
        seriesName: fromSeriesId ? seriesNameById.get(fromSeriesId) || "Other series" : null,
        starts: rows.reduce((s, r) => s + (startsById.get(r.id) || 0), 0),
        // Which seasons the person already has a row in (the builder greys
        // those out for the season being edited).
        rows: rows.map((r) => ({ seasonNumber: r.season?.number ?? null, driverId: r.id })),
      };
    });
    entries.sort((a, b) => b.starts - a.starts || a.name.localeCompare(b.name));
    res.json({ entries });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/drivers/from-db { sourceDriverId, teamId | seasonId } — put a
// person from the database into a team of the team's season: a fresh row cloned
// from their newest identity (photo, flag, number, Steam ID for import
// matching), person-linked to the source so career stats and seals carry over.
// The Discord id is NOT copied (unique across seasons; it moves on login or via
// the Drivers tab, same as always).
//
// `seasonId` instead of `teamId` means the season's Reserve pool, created on
// demand. A season being built has no teams yet, and requiring one first put
// the whole import behind an empty grid: you had to invent the teams before you
// could say who is driving. The pool takes them, and the roster list moves them
// into a car once the cars exist.
router.post("/drivers/from-db", async (req, res, next) => {
  try {
    const { sourceDriverId, teamId, seasonId } = req.body || {};
    if (!sourceDriverId || (!teamId && !seasonId)) {
      return res.status(400).json({ error: "sourceDriverId and teamId (or seasonId) required" });
    }
    const [source, pickedTeam] = await Promise.all([
      prisma.driver.findUnique({ where: { id: sourceDriverId } }),
      teamId
        ? prisma.team.findUnique({ where: { id: teamId }, include: { season: { select: { id: true, number: true } } } })
        : null,
    ]);
    let team = pickedTeam;
    if (!team && seasonId) {
      const season = await prisma.season.findUnique({
        where: { id: String(seasonId) },
        select: { id: true, number: true },
      });
      if (!season) return res.status(404).json({ error: "Season not found" });
      const pool = await ensureReservePool(prisma, season.id);
      if (!pool) return res.status(404).json({ error: "Season not found" });
      team = { ...pool, season };
    }
    if (!source) return res.status(404).json({ error: "Source driver not found" });
    if (!team?.season) return res.status(404).json({ error: "Team not found" });
    await attachSteamIds([source]);

    // Already on this season's roster (any linked row, or a same-name row)?
    const linked = await getLinkedDriverIds(prisma, source.id);
    const clash = await prisma.driver.findFirst({
      where: {
        seasonId: team.season.id,
        OR: [{ id: { in: linked } }, { name: { equals: source.name } }],
      },
      include: { team: { select: { name: true, tier: true } } },
    });
    if (clash) {
      // In the Reserve pool (e.g. auto-created by an attendance sign-up):
      // MOVE that row into the team instead of creating a twin — their
      // sign-ups, market entries and links all ride along on the same row.
      if (clash.team?.tier === 0 && team.tier !== 0) {
        const moved = await prisma.driver.update({
          where: { id: clash.id },
          data: { teamId: team.id, tier: team.tier, isActive: true },
        });
        return res.status(200).json({ ...moved, movedFromReserve: true });
      }
      return res.status(409).json({ error: `${clash.name} is already on this season's roster (${clash.team?.name || "no team"}).` });
    }

    let id = `${source.id.replace(/_s\d+$/, "")}_s${team.season.number}`;
    if (await prisma.driver.findUnique({ where: { id } })) id = await uniqueDriverId(source.name);
    const driver = await prisma.driver.create({
      data: {
        id,
        name: source.name,
        discordName: source.discordName,
        teamId: team.id,
        tier: team.tier,
        isActive: true,
        seasonId: team.season.id,
        country: source.country,
        photoUrl: source.photoUrl,
        discordAvatar: source.discordAvatar,
        bio: source.bio,
        number: source.number,
        socials: source.socials,
      },
    });
    // Steam ID for import auto-matching — a raw column (ensureAppSchema), so
    // it's written raw after the create. The source row may predate GUID
    // capture, so ANY of the person's linked rows can donate theirs. A
    // same-season duplicate just stays empty (the import captures it again).
    let steamId = source.steamId || null;
    if (!steamId && linked.length) {
      const rows = await prisma
        .$queryRawUnsafe(
          `SELECT "steamId" FROM "Driver" WHERE "id" IN (${linked.map(() => "?").join(",")}) AND "steamId" IS NOT NULL LIMIT 1`,
          ...linked
        )
        .catch(() => []);
      steamId = rows[0]?.steamId || null;
    }
    // Nothing captured from a race yet? The person may have proved their Steam
    // account themselves on the profile page while waiting for a roster row.
    // Ranked above the name fallback below: this one was confirmed by Steam.
    if (!steamId) {
      const discordId =
        source.discordUserId ||
        (linked.length
          ? (
              await prisma
                .$queryRawUnsafe(
                  `SELECT "discordUserId" FROM "Driver" WHERE "id" IN (${linked.map(() => "?").join(",")}) AND "discordUserId" IS NOT NULL LIMIT 1`,
                  ...linked
                )
                .catch(() => [])
            )[0]?.discordUserId || null
          : null);
      if (discordId) {
        const acct = await dbGetMember(prisma, discordId).catch(() => null);
        steamId = acct?.steamId || null;
      }
    }
    // Unlinked archive rows of the same name can donate too (the database
    // groups by name when no person link exists yet). Scoped to THIS series:
    // across series, two different people sharing a display name would hand
    // each other's Steam ID over, and the import only writes once, so the wrong
    // value would stick for good.
    if (!steamId) {
      const rows = await prisma
        .$queryRawUnsafe(
          `SELECT d."steamId" FROM "Driver" d
             JOIN "Season" s ON s."id" = d."seasonId"
            WHERE lower(d."name") = lower(?)
              AND d."steamId" IS NOT NULL
              AND s."seriesId" IS (SELECT "seriesId" FROM "Season" WHERE "id" = ?)
            LIMIT 1`,
          source.name,
          team.season.id
        )
        .catch(() => []);
      steamId = rows[0]?.steamId || null;
    }
    if (steamId) {
      await prisma
        .$executeRawUnsafe(`UPDATE "Driver" SET "steamId" = ? WHERE "id" = ?`, steamId, driver.id)
        .catch(() => {});
    }
    await dbLinkDrivers(prisma, [source.id, driver.id]);
    res.status(201).json({ ...driver, teamName: team.name });
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "A driver with this Steam ID already exists in that season." });
    next(e);
  }
});

router.put("/drivers/:id", async (req, res, next) => {
  try {
    const {
      name, discordName, teamId, tier, isActive, photoUrl, discordUserId, role, hideFromStandings, steamId, country, division,
      reserveRule,
    } = req.body || {};
    // Nationality is normally the driver's own to set, on their profile after a
    // Discord login. Drivers who have never logged in cannot, so they have no
    // flag anywhere on the site and none on the result poster either. This lets
    // an admin fill it in for them. Lowercase ISO 3166-1 alpha-2, or "" to clear.
    if (country !== undefined && country !== "" && !/^[a-z]{2}$/i.test(String(country))) {
      return res.status(400).json({ error: "country must be a two-letter code, or empty" });
    }
    // Special league role ('safety' = safety car driver, "" clears). Raw-SQL
    // column, so it's written after the prisma update below.
    if (role !== undefined && role !== "" && role !== null && !DRIVER_ROLES.includes(role)) {
      return res.status(400).json({ error: `role must be empty or one of: ${DRIVER_ROLES.join(", ")}` });
    }
    // Everything that can refuse the save is checked before anything is
    // written: a 400 after the name, team and Discord id were already stored
    // told the admin it failed while half of it had not.
    const current = await prisma.driver.findUnique({ where: { id: req.params.id }, select: { id: true, seasonId: true } });
    if (!current) return res.status(404).json({ error: "Driver not found" });
    if (tier !== undefined && ![0, 1, 2, DIV2_TIER].includes(Number(tier))) {
      return res.status(400).json({ error: "Tier must be 0 (Reserve), 1, 2 or 3 (Division 2)" });
    }
    if (teamId !== undefined) {
      const team = await prisma.team.findUnique({ where: { id: String(teamId) }, select: { seasonId: true, name: true } });
      if (!team) return res.status(400).json({ error: "Team not found" });
      if (team.seasonId && current.seasonId && team.seasonId !== current.seasonId) {
        return res.status(400).json({ error: `${team.name} belongs to a different season` });
      }
    }
    // Which seats this driver may take over as a reserve (lib/reserveRules.js):
    // { div1: "" | "never" | "cover", cover: [driverId], noSubIn }. Any of the
    // three can be sent alone.
    let rulePatch = null;
    if (reserveRule !== undefined) {
      const r = reserveRule || {};
      if (r.div1 !== undefined && r.div1 !== "" && r.div1 !== null && !DIV1_RULES.includes(r.div1)) {
        return res.status(400).json({ error: `reserveRule.div1 must be empty or one of: ${DIV1_RULES.join(", ")}` });
      }
      rulePatch = {};
      if (r.div1 !== undefined) rulePatch.div1 = r.div1 || null;
      if (r.noSubIn !== undefined) rulePatch.noSubIn = !!r.noSubIn;
      if (r.cover !== undefined) {
        if (!Array.isArray(r.cover)) return res.status(400).json({ error: "reserveRule.cover must be a list of driver ids" });
        // Drivers of this season with a seat of their own; anything else is
        // dropped rather than refused, so one stale id does not block the save.
        rulePatch.cover = await validCoverIds(prisma, current, r.cover);
      }
    }
    const steamVal = steamId !== undefined ? String(steamId || "").trim() : undefined;
    if (steamVal) {
      if (!isIndividualSteamId(steamVal)) {
        return res.status(400).json({
          error:
            "A Steam ID is the 17-digit number of a personal account (steamcommunity.com/profiles/7656...). Note it is not the Discord ID.",
        });
      }
      // Unique PER SEASON, so only the same season can collide. Checked here to
      // name the other driver, instead of the generic unique-violation message
      // below, which talks about Discord IDs.
      const clash = await prisma
        .$queryRawUnsafe(
          `SELECT "id", "name" FROM "Driver" WHERE "steamId" = ? AND "seasonId" IS ? AND "id" != ?`,
          steamVal,
          current.seasonId,
          current.id
        )
        .catch(() => []);
      if (clash.length) {
        return res.status(409).json({
          error: `That Steam ID is already on ${clash[0].name} in this season. Clear it there first if the two entries are the same person.`,
        });
      }
    }
    const data = {};
    if (name !== undefined) data.name = name;
    if (discordName !== undefined) data.discordName = discordName;
    if (teamId !== undefined) data.teamId = teamId;
    if (tier !== undefined) data.tier = Number(tier);
    if (isActive !== undefined) data.isActive = isActive;
    if (country !== undefined) data.country = String(country).toLowerCase() || null;
    if (photoUrl !== undefined) data.photoUrl = photoUrl || null;
    // The driver's Discord user id (the long number). Login links by exact id,
    // and the results post pings <@id> — so pre-filling it here gives drivers
    // who never signed in a working login link AND real mentions. "" clears.
    //
    // The id is unique across ALL seasons (it sits on one row per person and
    // moves on login). So when another row already holds it: if that row is
    // person-linked to this driver (same human, e.g. their last-season row),
    // MOVE the id over — that's the season-start case and always what the
    // admin means. Any other holder is a real conflict and gets named.
    if (discordUserId !== undefined) {
      const v = String(discordUserId || "").trim();
      if (v && !/^\d{15,21}$/.test(v)) {
        return res.status(400).json({ error: "A Discord user ID is a 17-20 digit number (Discord: enable Developer Mode, right-click the user, Copy User ID)" });
      }
      if (v) {
        const holder = await prisma.driver.findUnique({
          where: { discordUserId: v },
          include: { season: { select: { name: true } } },
        });
        if (holder && holder.id !== req.params.id) {
          const samePerson = (await getLinkedDriverIds(prisma, req.params.id)).includes(holder.id);
          if (!samePerson) {
            return res.status(409).json({
              error:
                `That Discord ID is already on ${holder.name}` +
                (holder.season?.name ? ` (${holder.season.name})` : "") +
                ". If that's the same person, link the two entries under Members → Same person across seasons first; saving here then moves the ID over.",
            });
          }
          await prisma.driver.update({ where: { id: holder.id }, data: { discordUserId: null } });
        }
      }
      data.discordUserId = v || null;
      // The login that sat on this row is being taken off it by hand. Steam
      // must not put it straight back (lib/newcomers.js recogniseBySteam, which
      // would find the Steam id the earlier link copied onto this row): from
      // here only an admin links that login again.
      const before = await prisma.driver.findUnique({ where: { id: req.params.id }, select: { discordUserId: true } });
      if (before?.discordUserId && before.discordUserId !== data.discordUserId) {
        await dbMarkManualLink(prisma, before.discordUserId);
      }
    }
    // A role-only change arrives with an empty prisma patch — just read the row.
    const driver = Object.keys(data).length
      ? await prisma.driver.update({ where: { id: req.params.id }, data })
      : await prisma.driver.findUnique({ where: { id: req.params.id } });
    if (!driver) return res.status(404).json({ error: "Driver not found" });

    // Saving a Discord ID makes it count in EVERY season: the ID itself lives
    // on this one row (unique), but all of the person's other season rows are
    // person-linked automatically — same Steam ID or same name, as long as no
    // OTHER Discord account has claimed them. Login handover, results-post
    // mentions and career stats then follow the person everywhere without
    // re-entering the ID per season. Best-effort: a linking hiccup must never
    // fail the save itself.
    if (data.discordUserId) {
      try {
        const own = [driver];
        await attachSteamIds(own);
        const steamId = own[0].steamId || null;
        const twins = await prisma.$queryRawUnsafe(
          `SELECT "id", "discordUserId" FROM "Driver"
            WHERE "id" != ?
              AND (lower("name") = lower(?)${steamId ? ` OR "steamId" = ?` : ""})`,
          driver.id,
          driver.name,
          ...(steamId ? [steamId] : [])
        );
        const already = new Set(await getLinkedDriverIds(prisma, driver.id));
        const fresh = twins
          .filter((t) => !already.has(t.id) && (!t.discordUserId || t.discordUserId === data.discordUserId))
          .map((t) => t.id);
        if (fresh.length) await dbLinkDrivers(prisma, [driver.id, ...fresh]);
      } catch {
        /* best-effort */
      }
    }
    if (role !== undefined) {
      driver.role = await writeDriverRole(prisma, driver.id, role);
    }
    // Which reserve pool a reserve sits in: 2 = Division 2 (lib/divisions.js).
    // A driver on a team takes the team's division, this only matters while
    // they are a reserve. Raw-SQL column like role.
    if (division !== undefined) {
      driver.division = await writeDriverDivision(prisma, driver.id, division);
    }
    if (rulePatch) {
      const saved = await writeReserveRule(prisma, driver.id, rulePatch);
      driver.reserveRule = saved.div1 || saved.noSubIn ? saved : null;
    }
    // The Steam ID (SteamID64) the result import matches on. Normally captured
    // automatically from the first AC import, or carried over from the member's
    // own Steam link — but a wrong value used to be unfixable, because the
    // import only ever writes into an EMPTY field and would then report a
    // conflict after every race. Hence this editable field; "" clears it.
    // Raw-SQL column (see the note on attachSteamIds), so it is written after
    // the prisma update, like role and hideFromStandings.
    // Validated at the top, before anything was written.
    if (steamVal !== undefined) {
      const v = steamVal;
      await prisma.$executeRawUnsafe(
        `UPDATE "Driver" SET "steamId" = ? WHERE "id" = ?`,
        v || null,
        driver.id
      );
      driver.steamId = v || null;
    }
    // Hide from the public driver standings (raw-SQL column). An explicit value
    // wins; reactivating a driver clears the flag so nobody ends up active but
    // invisible.
    const hideVal =
      hideFromStandings !== undefined ? (hideFromStandings ? 1 : 0) : isActive === true ? 0 : null;
    if (hideVal !== null) {
      await prisma.$executeRawUnsafe(
        `UPDATE "Driver" SET "hideFromStandings" = ? WHERE "id" = ?`,
        hideVal,
        driver.id
      );
      driver.hideFromStandings = !!hideVal;
    }
    res.json(driver);
  } catch (e) {
    if (e.code === "P2025") return res.status(404).json({ error: "Driver not found" });
    if (e.code === "P2002") return res.status(409).json({ error: "That Discord ID is already linked to another driver" });
    next(e);
  }
});

// GET /api/admin/reserve-rules/new-drivers -> { noDiv1 }
// PUT /api/admin/reserve-rules/new-drivers  { noDiv1 }
// Whether a newcomer who signs themselves up starts with "no Division 1 seat"
// on the Driver Market, in a season that runs Division 2
// (lib/reserveRules.js). On unless switched off.
router.get("/reserve-rules/new-drivers", async (req, res, next) => {
  try {
    res.json(await readNewDriverRule(prisma));
  } catch (e) {
    next(e);
  }
});

router.put("/reserve-rules/new-drivers", async (req, res, next) => {
  try {
    res.json(await writeNewDriverRule(prisma, { noDiv1: !!req.body?.noDiv1 }));
  } catch (e) {
    next(e);
  }
});

// Driver transfers, recorded against a ROUND (services/driverTransfers.js).
//
// POST /api/admin/drivers/:id/transfer   { teamId, fromRound, preview? }
//   "From round 5 they drive for Ferrari." teamId is a team of the driver's own
//   season or the literal "reserve"; fromRound is a round number that season
//   actually has. With preview: true nothing is written and the answer lists
//   every round that would be re-attributed and every constructor total that
//   would move, which is what the confirm dialog reads out.
//
//   A round still ahead changes nothing today: the transfer waits, and applies
//   itself when that round is saved. A round already driven is corrected, which
//   DOES move constructor points, because the old attribution was wrong.
//
// GET    /api/admin/drivers/:id/transfers          what is on record
// DELETE /api/admin/drivers/:id/transfers/:changeId  take one back (?preview=1)
router.post("/drivers/:id/transfer", async (req, res, next) => {
  try {
    const out = await applyTransfer(prisma, {
      driverId: req.params.id,
      teamId: req.body?.teamId,
      fromRound: req.body?.fromRound,
      dryRun: req.body?.preview === true,
    });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

router.get("/drivers/:id/transfers", async (req, res, next) => {
  try {
    const rows = await readTransfers(prisma, { driverId: req.params.id });
    const teams = await prisma.team.findMany({ where: { id: { in: rows.map((r) => r.teamId) } } });
    const byId = new Map(teams.map((t) => [t.id, t]));
    res.json(
      rows.map((r) => ({
        id: r.id,
        fromRound: r.fromRound,
        teamId: r.teamId,
        teamName: byId.get(r.teamId)?.name || r.teamId,
        tier: byId.get(r.teamId)?.tier ?? null,
      }))
    );
  } catch (e) {
    next(e);
  }
});

router.delete("/drivers/:id/transfers/:changeId", async (req, res, next) => {
  try {
    const out = await removeTransfer(prisma, {
      driverId: req.params.id,
      changeId: req.params.changeId,
      dryRun: req.query.preview === "1",
    });
    res.json(out);
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/drivers/:id/merge  { dropId, preview?, mainAccountId? }
//   Fold another row of the SAME driver (same season) into this one: results,
//   answers, market entries, transfers, login, Steam id and empty profile
//   fields move over, the other row is deleted. preview: true only reports
//   what would move (services/driverMerge.js). 409 when both rows have a
//   result in the same race. When the two rows sit on two Discord accounts,
//   mainAccountId joins those as well (lib/accountLinks.js).
router.post("/drivers/:id/merge", async (req, res, next) => {
  try {
    const args = { keepId: req.params.id, dropId: req.body?.dropId, mainAccountId: req.body?.mainAccountId || null };
    res.json(req.body?.preview === true ? await planMerge(prisma, args) : await mergeDrivers(prisma, args));
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/drivers/:id -> remove ONE driver row from ITS season (the
// other seasons' rows of the same person stay). Guard rails:
//   - a row with race results can never be deleted (fix the results first, or
//     set the driver inactive / hidden instead) — deleting would corrupt
//     standings and history.
//   - attendance answers and driver-market entries DO go with the row; the
//     first call reports exactly what would be lost (needsConfirm) and the
//     admin retries with ?force=1 to proceed.
router.delete("/drivers/:id", async (req, res, next) => {
  try {
    const driver = await prisma.driver.findUnique({
      where: { id: req.params.id },
      include: {
        season: { select: { name: true } },
        team: { select: { name: true, tier: true } },
        _count: {
          select: { results: true, rsvps: true, seatInterests: true, seatOffersOffered: true, seatOffersFilled: true },
        },
      },
    });
    if (!driver) return res.status(404).json({ error: "Driver not found" });

    const c = driver._count;
    if (c.results > 0) {
      return res.status(409).json({
        error:
          `${driver.name} has ${c.results} race result(s) in ${driver.season?.name || "this season"} and cannot be deleted. ` +
          `Remove the results first (Edit Results), or set the driver Inactive / hidden from standings instead.`,
      });
    }

    // A TEAM driver with attendance answers is never truly deleted: their
    // sign-ups are real intent (they may well race), so "removing" them from
    // the team DEMOTES the row to the season's Reserve pool instead — the
    // answers, market entries and person links all survive. Only a row
    // without answers (or one already in the Reserve pool, after an explicit
    // confirm with the numbers) is actually deleted.
    const demote = c.rsvps > 0 && driver.team?.tier !== 0 && driver.seasonId;

    if (!req.query.force) {
      if (demote) {
        return res.status(409).json({
          error:
            `${driver.name} (${driver.team?.name || "no team"}, ${driver.season?.name || "unknown season"}) has ` +
            `${c.rsvps} attendance answer(s), so they won't be deleted. They'll be moved to the Reserve pool instead, ` +
            `keeping their answers and market entries. Continue?`,
          needsConfirm: true,
        });
      }
      const bits = [];
      if (c.rsvps > 0) bits.push(`${c.rsvps} attendance answer(s)`);
      if (c.seatInterests > 0) bits.push(`${c.seatInterests} driver-market interest entr${c.seatInterests === 1 ? "y" : "ies"}`);
      if (c.seatOffersOffered > 0) bits.push(`${c.seatOffersOffered} seat offer(s) they made`);
      if (c.seatOffersFilled > 0) bits.push(`${c.seatOffersFilled} seat(s) they were picked to fill (those offers reopen)`);
      return res.status(409).json({
        error:
          `Remove ${driver.name} (${driver.team?.name || "no team"}, ${driver.season?.name || "unknown season"})?` +
          (bits.length ? ` This also deletes ${bits.join(", ")}.` : " No attendance answers or market entries hang on this entry.") +
          " Their entries in other seasons are not touched.",
        needsConfirm: true,
      });
    }

    if (demote) {
      const pool = await ensureReservePool(prisma, driver.seasonId);
      if (!pool) return res.status(409).json({ error: "Season not found" });
      await prisma.$transaction([
        // A demoted driver no longer holds a seat, so any offer THEY made is
        // cancelled (their interests as a reserve stay).
        prisma.seatOffer.updateMany({ where: { driverId: driver.id, status: "OPEN" }, data: { status: "CANCELLED" } }),
        prisma.driver.update({ where: { id: driver.id }, data: { teamId: pool.id, tier: 0 } }),
      ]);
      await recordRosterMove(prisma, { driverId: driver.id, seasonId: driver.seasonId, teamId: pool.id });
      return res.json({ ok: true, demoted: true, keptRsvps: c.rsvps });
    }

    // Raw references first (no FK cascade), then everything that references
    // the row, then the row itself — one transaction, so a delete the foreign
    // keys refuse leaves the person link standing (lib/driverDeletion.js).
    await prisma.$transaction(deleteDriverOps(prisma, driver.id));
    res.json({ ok: true, removed: { rsvps: c.rsvps, seatInterests: c.seatInterests, seatOffers: c.seatOffersOffered } });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/drivers/bulk-delete -> remove SEVERAL driver rows at once
// (same rules as the single delete above). Two-step like the single route:
// without force it only reports what would happen — per driver, including who
// is blocked by race results — and the UI shows that as ONE confirm; with
// force it deletes every deletable row and returns what was removed/skipped.
router.post("/drivers/bulk-delete", async (req, res, next) => {
  try {
    const ids = [...new Set((req.body?.ids || []).map(String))].filter(Boolean);
    if (!ids.length) return res.status(400).json({ error: "No drivers selected" });

    const rows = await prisma.driver.findMany({
      where: { id: { in: ids } },
      include: {
        season: { select: { name: true } },
        team: { select: { name: true, tier: true } },
        _count: {
          select: { results: true, rsvps: true, seatInterests: true, seatOffersOffered: true, seatOffersFilled: true },
        },
      },
    });
    if (!rows.length) return res.status(404).json({ error: "None of the selected drivers exist (already removed?)" });

    // Same rule as the single delete: a TEAM driver with attendance answers
    // is demoted to the Reserve pool (answers survive) instead of deleted.
    const isDemote = (d) => d._count.results === 0 && d._count.rsvps > 0 && d.team?.tier !== 0 && d.seasonId;
    const report = rows.map((d) => ({
      id: d.id,
      name: d.name,
      team: d.team?.name || null,
      season: d.season?.name || null,
      blocked: d._count.results > 0,
      demote: isDemote(d),
      results: d._count.results,
      rsvps: d._count.rsvps,
      marketEntries: d._count.seatInterests + d._count.seatOffersOffered,
      seatsToReopen: d._count.seatOffersFilled,
    }));

    if (!req.body?.force) {
      return res.status(409).json({ needsConfirm: true, drivers: report });
    }

    const demoted = [];
    const deleted = [];
    for (const d of rows) {
      if (d._count.results > 0) continue;
      if (isDemote(d)) {
        const pool = await ensureReservePool(prisma, d.seasonId);
        if (!pool) continue;
        await prisma.$transaction([
          prisma.seatOffer.updateMany({ where: { driverId: d.id, status: "OPEN" }, data: { status: "CANCELLED" } }),
          prisma.driver.update({ where: { id: d.id }, data: { teamId: pool.id, tier: 0 } }),
        ]);
        await recordRosterMove(prisma, { driverId: d.id, seasonId: d.seasonId, teamId: pool.id });
        demoted.push(d.name);
        continue;
      }
      // Same order as the single delete: person-link first (raw table, no FK),
      // then dependents, then the row. One transaction per driver keeps a
      // mid-list failure from voiding the deletions already done.
      await prisma.$transaction(deleteDriverOps(prisma, d.id));
      deleted.push(d.name);
    }
    res.json({
      ok: true,
      removed: deleted,
      demoted,
      blocked: rows.filter((d) => d._count.results > 0).map((d) => d.name),
    });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// MEMBERS (Discord login accounts)
// Every Discord account that has ever logged in — linked to a roster driver or
// not. The admin can link/unlink accounts by hand and ban accounts entirely.
// ---------------------------------------------------------------------------
// GET /api/admin/members -> { members: [...], unclaimed: [...] }
//   members   = all login accounts, each with the driver row it's linked to
//               (the ACTIVE season's row when one exists, else the newest).
//   unclaimed = active-season drivers nobody has logged in as yet, a row per
//               season; `personKey` says which rows are one person.
router.get("/members", async (req, res, next) => {
  try {
    const [rows, drivers, activeSeasons, primarySeason, adminIds, stewardIds, raceControlIds, graphicsIds] = await Promise.all([
      dbListMembers(prisma),
      prisma.driver.findMany({ include: { team: true, season: { include: { series: true } } } }),
      // One active season PER SERIES since the series model — a roster row on
      // any of them counts as "current" here.
      prisma.season.findMany({ where: { isActive: true }, select: { id: true } }),
      // The primary series' active season, preferred when a person has current
      // rows in several series.
      resolveSeasonId(prisma, undefined, { includePrivate: true }).then((id) =>
        id ? { id } : null
      ),
      getAdminDiscordIds(prisma),
      getStewardDiscordIds(prisma),
      getRaceControlIds(prisma),
      getGraphicsIds(prisma),
    ]);
    const activeIds = new Set(activeSeasons.map((s) => s.id));
    // Whether the Steam ID has actually reached the roster row (raw column, so
    // read the way every other admin path reads it).
    await attachSteamIds(drivers);
    const shapeDriver = (d) =>
      d && {
        id: d.id,
        name: d.name,
        discordName: d.discordName,
        tier: d.tier,
        team: d.team ? { id: d.team.id, name: d.team.name, color: d.team.color } : null,
        seasonId: d.seasonId,
        seasonName: d.season?.name || null,
        isActiveSeason: activeIds.has(d.seasonId),
        steamId: d.steamId || null,
      };
    const nameOf = new Map(rows.map((r) => [String(r.discordId), r.displayName || r.username]));
    const members = rows.map((r) => {
      const m = shapeMember(r);
      // A second account has no driver of its own: it acts as its main
      // account (lib/accountLinks.js), so it shows the main's driver.
      if (m.mainDiscordId) m.mainName = nameOf.get(String(m.mainDiscordId)) || null;
      const owner = m.mainDiscordId || m.discordId;
      const linked = drivers.filter((d) => d.discordUserId === owner);
      // Prefer the primary series' active row, then any active season's row,
      // else the most recent season's.
      const driver =
        linked.find((d) => primarySeason && d.seasonId === primarySeason.id) ||
        linked.find((d) => activeIds.has(d.seasonId)) ||
        linked.sort((a, b) => (b.season?.number ?? 0) - (a.season?.number ?? 0))[0] ||
        null;
      return {
        ...m,
        driver: shapeDriver(driver),
        isAdmin: adminIds.has(String(m.discordId)),
        isSteward: stewardIds.has(String(m.discordId)),
        isRaceControl: raceControlIds.has(String(m.discordId)),
        isGraphics: graphicsIds.has(String(m.discordId)),
      };
    });
    // Drivers an account can be linked to: no stored Discord ID, OR an ID that
    // no known login account carries — i.e. an admin-entered ID that might be
    // a typo. Linking such a driver simply replaces the wrong ID with the real
    // one, so a mistyped entry is one click away from being corrected once the
    // person actually logs in. Every series' active roster is listed.
    // The newcomers who signed themselves up and are not kept yet (the "New
    // drivers" card): which rows the site made for them, which upcoming races
    // they answered (so "Turn away" can say what it is about to remove), and
    // what the site found about them (lib/newcomers.js reviewNewcomers): who
    // they may already be, a brand-new Discord account, when the bot last saw
    // them. Only the ones with something found need an admin.
    const reviews = await reviewNewcomers(prisma).catch(() => new Map());
    for (const m of members) {
      if (!m.newDriverAt || m.mainDiscordId) continue;
      const fresh = await newcomerRows(prisma, m).catch(() => []);
      const answers = fresh.length
        ? await prisma.raceRsvp.findMany({
            where: { driverId: { in: fresh.map((r) => r.id) }, race: { isCompleted: false } },
            include: { race: { select: { id: true, number: true, track: true, date: true } } },
            orderBy: { race: { date: "asc" } },
          })
        : [];
      m.newcomer = {
        rows: fresh.map((r) => ({ id: r.id, name: r.name, seasonId: r.seasonId, team: r.team?.name || null, seasonName: r.season?.name || null })),
        answers: answers.map((a) => ({
          raceId: a.raceId,
          round: a.race?.number ?? null,
          track: a.race?.track || "",
          status: a.status,
        })),
        results: fresh.reduce((n, r) => n + (r._count?.results || 0), 0),
        review: reviews.get(String(m.discordId)) || null,
      };
    }
    const knownIds = new Set(rows.map((r) => String(r.discordId)));
    const { byDriver } = await getPersonGroups(prisma);
    const unclaimed = unclaimedDrivers({ drivers, activeIds, knownIds, byDriver }).map(({ driver: d, personKey }) => ({
      ...shapeDriver(d),
      seriesName: d.season?.series?.name || null,
      personKey,
      preEnteredId: d.discordUserId || null,
    }));
    res.json({ members, unclaimed });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/members/pending -> { unlinked, requests, newDrivers }
// Just the numbers the admin navigation puts on the Members tab, so the
// badge doesn't have to pull the whole member list (every driver of every
// season) on each admin page load.
//   unlinked   = login accounts no driver row carries the Discord id of,
//                leaving out the ones an admin already decided about (turned
//                away, or taken off their driver by hand) unless they asked
//                to race since,
//   requests   = how many of those pressed "I want to race",
//   newDrivers = newcomers who signed themselves up and nobody has kept or
//                turned away yet (lib/newcomers.js).
router.get("/members/pending", async (req, res, next) => {
  try {
    const rows = await prisma.$queryRaw`
      SELECT COUNT(*) AS n,
             SUM(CASE WHEN m."raceRequestAt" IS NOT NULL THEN 1 ELSE 0 END) AS r
      FROM "MemberAccount" m
      WHERE m."mainDiscordId" IS NULL
        AND (m."raceRequestAt" IS NOT NULL OR (m."turnedAwayAt" IS NULL AND m."manualLinkAt" IS NULL))
        AND NOT EXISTS (
        SELECT 1 FROM "Driver" d WHERE d."discordUserId" = m."discordId"
      )`;
    res.json({
      unlinked: Number(rows[0]?.n || 0),
      requests: Number(rows[0]?.r || 0),
      newDrivers: await countNewDrivers(),
    });
  } catch (e) {
    next(e);
  }
});

// Newcomers an admin should look at: marked as new, still holding a driver
// (an admin who deleted the row by hand in the Drivers tab has answered the
// question too), and with something the site found about them, a possible
// existing entry or a brand-new Discord account (lib/newcomers.js
// reviewNewcomers). The rest signed up cleanly and need nobody. Never throws:
// a badge is not worth a 500.
async function countNewDrivers() {
  try {
    let n = 0;
    for (const r of (await reviewNewcomers(prisma)).values()) if (r.needsCheck) n++;
    return n;
  } catch {
    return 0;
  }
}

// POST /api/admin/members/:discordId/keep
// A newcomer who signed themselves up stays: off the "New drivers" list.
router.post("/members/:discordId/keep", async (req, res, next) => {
  try {
    const account = await dbGetMember(prisma, req.params.discordId);
    if (!account) return res.status(404).json({ error: "Account not found" });
    await keepNewcomer(prisma, req.params.discordId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/turn-away
// A newcomer who signed themselves up is not taken on: the driver rows the
// site made for them and every answer on them go, the waiting list moves up
// into any seat that frees, the race posts on Discord are redone and the
// member is told (lib/newcomers.js). 409 once they have race results.
router.post("/members/:discordId/turn-away", async (req, res, next) => {
  try {
    res.json({ ok: true, ...(await turnAwayNewcomer(prisma, req.params.discordId)) });
  } catch (e) {
    next(e);
  }
});

// Which races belong to the series the admin is currently looking at.
//
// Two of the desks in here are league-wide by nature — an incident report and
// an offered seat belong to a RACE, not to a season — and both used to be read
// and counted across everything ever run. With a second series on the site that
// is simply the wrong desk: switching the series at the top of the admin left
// the other league's reports in the list and its open seats in the badge.
//
// A report that names no round can't be claimed by any series, so it stays
// visible in all of them rather than disappearing. Returns null when no series
// resolves at all, which means "don't narrow anything" — the old behaviour.
async function adminSeriesScope(seriesSlug) {
  const series = await resolveSeries(prisma, seriesSlug, { includePrivate: true });
  if (!series) return null;
  const seasonIds = (await seasonIdsOfSeries(prisma, series.id)).map((s) => s.id ?? s);
  const races = seasonIds.length
    ? await prisma.race.findMany({ where: { seasonId: { in: seasonIds } }, select: { id: true } })
    : [];
  return { series, seasonIds, raceIds: new Set(races.map((r) => r.id)) };
}

// GET /api/admin/todo -> { resets, requests, givenBack, overdue, newDrivers }
// The To do card at the top of the admin area: the pieces of work that used to
// arrive as bell notifications, listed where they are done and only for as
// long as they are open. The counts beside them (bug reports, logins, seats)
// come from /attention, which the rest of the site polls; this is the detail,
// asked for once when the admin area opens.
//
//   resets    every server reset still waiting for keep-or-drop, in EVERY
//             series — the question belongs to a board, and an admin looking
//             at Friday must still see that Sunday's times are waiting.
//   requests  who pressed "I want to race" and is not linked to a driver yet.
//   newDrivers newcomers who signed themselves up and are not kept or turned
//             away yet (lib/newcomers.js).
//   givenBack seats a reserve gave back that are still open on a race that has
//             not been run. Nothing else in the database remembers that a seat
//             was once filled, so these come from the admin rows written when
//             it happened (lib/notifications.js, notifyAdminsSeatDropped).
//   overdue   championship rounds of the ?series= series' ACTIVE season that
//             were run more than twelve hours ago and still have no result
//             (lib/overdueRounds.js). Only the series being edited: the import
//             they point at works on that series' calendar.
router.get("/todo", async (req, res, next) => {
  try {
    const series = await dbListSeries(prisma, { includePrivate: true }).catch(() => []);
    const nameOf = new Map(series.map((s) => [s.slug, s.name]));
    // A series switched to "no live server" is not asked about a server's
    // reset any more, including a question already waiting from before.
    const liveMap = await readLiveServerMap(prisma);
    const offline = new Set(series.filter((s) => serverAssignment(liveMap, s.slug).off).map((s) => s.slug));
    const resets = listPending().flatMap((p) => {
      const scoped = (p.scopes || []).map((sc) => sc?.series).filter(Boolean);
      const slug = scoped.find((sl) => !offline.has(sl)) ?? (scoped.length ? null : "");
      if (slug === null) return [];
      return [{
        id: p.id,
        series: slug,
        seriesName: nameOf.get(slug) || slug,
        track: p.before?.track || "",
        layout: p.before?.layout || "",
        drivers: p.laps?.length || 0,
        trackChanged: !!p.trackChanged,
        // The server moving on to qualifying on the same track (race night)
        // rather than coming back from a restart.
        raceNight: !p.trackChanged && Number(p.after?.sessionType) > 1,
        endedAt: p.endedAt,
      }];
    });

    const requestRows = await prisma.$queryRaw`
      SELECT m."discordId", m."displayName", m."username", m."raceRequestText", m."raceRequestAt"
      FROM "MemberAccount" m
      WHERE m."raceRequestAt" IS NOT NULL
        AND m."mainDiscordId" IS NULL
        AND NOT EXISTS (SELECT 1 FROM "Driver" d WHERE d."discordUserId" = m."discordId")
      ORDER BY m."raceRequestAt" DESC`.catch(() => []);
    const requests = requestRows.map((m) => ({
      discordId: String(m.discordId),
      name: m.displayName || m.username || "Someone",
      text: m.raceRequestText || null,
      at: m.raceRequestAt,
    }));

    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const dropRows = await prisma.$queryRaw`
      SELECT "title", "body", "link", "dedupeKey", "createdAt"
      FROM "Notification"
      WHERE "type" = 'ADMIN' AND "dedupeKey" LIKE 'admin-seat-dropped:%' AND "createdAt" > ${since}
      ORDER BY "createdAt" DESC`.catch(() => []);
    // One row per admin was written; one entry per seat is wanted.
    const byOffer = new Map();
    for (const r of dropRows) {
      const offerId = String(r.dedupeKey || "").split(":")[1];
      if (offerId && !byOffer.has(offerId)) byOffer.set(offerId, r);
    }
    const stillOpen = byOffer.size
      ? await prisma.seatOffer
          .findMany({
            where: { id: { in: [...byOffer.keys()] }, status: "OPEN", race: { isCompleted: false } },
            select: { id: true },
          })
          .catch(() => [])
      : [];
    const givenBack = stillOpen.map(({ id }) => {
      const r = byOffer.get(id);
      return { offerId: id, title: r.title, body: r.body, link: r.link, at: r.createdAt };
    });

    // A failure here must not cost the admin the rest of the card.
    const overdue = await overdueOfActiveSeason(req.query.series).catch(() => []);

    // Newcomers who signed themselves up (lib/newcomers.js) and need a look:
    // the site found who they may already be, or a brand-new Discord account.
    // Same rule as the Members tab's badge; the clean ones are not work.
    const reviews = await reviewNewcomers(prisma).catch(() => new Map());
    const newRows = await prisma.$queryRaw`
      SELECT m."discordId", m."displayName", m."username", m."newDriverAt", d."name" AS "driverName"
      FROM "MemberAccount" m
      JOIN "Driver" d ON d."discordUserId" = m."discordId"
      WHERE m."newDriverAt" IS NOT NULL AND m."mainDiscordId" IS NULL
      ORDER BY m."newDriverAt" DESC`.catch(() => []);
    const newDrivers = newRows
      .filter((m) => reviews.get(String(m.discordId))?.needsCheck)
      .map((m) => {
        const r = reviews.get(String(m.discordId));
        return {
          discordId: String(m.discordId),
          name: m.driverName || m.displayName || m.username || "Someone",
          at: m.newDriverAt,
          // What to say on the card: the likeliest existing entry, and/or how
          // new the Discord account was.
          maybe: r.matches[0] ? { name: r.matches[0].name, why: r.matches[0].why, claimed: r.matches[0].claimed } : null,
          newAccountDays: r.newAccountDays,
        };
      });

    res.json({ resets, requests, givenBack, overdue, newDrivers });
  } catch (e) {
    next(e);
  }
});

// The overdue rounds of a series' running season, for the To do card. The
// season number and id ride along so the card can open the import on the right
// season even while the admin is looking at an archive one.
async function overdueOfActiveSeason(seriesSlug) {
  const season = await resolveSeason(prisma, null, { includePrivate: true, series: seriesSlug || undefined });
  if (!season?.isActive) return [];
  const rows = await prisma.race.findMany({
    where: { seasonId: season.id },
    select: {
      id: true,
      number: true,
      track: true,
      date: true,
      isCompleted: true,
      isSpecialEvent: true,
      _count: { select: { results: true } },
    },
  });
  const ids = rows.map((r) => r.id);
  const [typeOf, parentOf] = await Promise.all([readRaceTypes(prisma, ids), readParentIds(prisma, ids)]);
  return overdueRounds(
    rows.map((r) => ({ ...r, resultCount: r._count.results })),
    { typeOf, sprintChildIds: new Set(parentOf.keys()) }
  ).map((r) => ({ ...r, seasonId: season.id, seasonNumber: season.number }));
}

// GET /api/admin/attention -> { feedback, members, market, resets, reports, total }
// Everything waiting on an admin, as numbers and their sum.
//
// REPORTS ARE IN THE PAYLOAD BUT NOT IN THE SUM, and that is the league's own
// decision. They arrive in a clump on a race night and are worked through
// together on the Monday, so a count that means "act now" sat at "several" for
// four days at a time and the dot beside the profile picture never went out. A
// signal that is always on is not a signal, and it was drowning the ones that
// do mean somebody is waiting today.
//
// The NUMBER is still worth having, just not in red and not on the profile
// chip: the Reports tab carries it the way the nav carries "how many cars are
// on track", which is a fact you might like to know rather than a thing
// demanding to be dealt with. `total` is what the dot reads, and reports are
// deliberately no part of it.
//
// The admin's own navigation fetches its badges tab by tab, which is right
// there: it needs the lists anyway. This is for the rest of the site, where a
// dot in the corner has to say "there is work" without pulling four lists on
// every page an admin loads. Numbers only, and one round trip.
//
// The rules are the ones the tabs themselves use, taken from the same helpers,
// because a dot that disagrees with the tab it points at is worse than no dot.
router.get("/attention", async (req, res, next) => {
  try {
    // Reports and the market belong to a race and therefore to ONE series, so
    // both numbers follow the series the caller is looking at (adminSeriesScope).
    // Feedback and unlinked logins deliberately don't: a bug in the website and
    // a Discord account without a driver belong to no league in particular.
    const scope = await adminSeriesScope(req.query.series).catch(() => null);
    const [feedbackItems, reportRows, memberRows, market] = await Promise.all([
      dbListFeedback(prisma).catch(() => []),
      dbListReports(prisma).catch(() => []),
      prisma.$queryRaw`
        SELECT COUNT(*) AS n
        FROM "MemberAccount" m
        WHERE m."mainDiscordId" IS NULL
          AND (m."raceRequestAt" IS NOT NULL OR (m."turnedAwayAt" IS NULL AND m."manualLinkAt" IS NULL))
          AND NOT EXISTS (
          SELECT 1 FROM "Driver" d WHERE d."discordUserId" = m."discordId"
        )`.catch(() => []),
      // A seat still on the market that somebody has actually put their hand up
      // for, on a race that has not been run. An offer nobody wants is not work,
      // and neither is one whose race is over: the market ignores those too.
      //
      // `isSpecialEvent: false` is here for the same reason the market page has
      // it: a training race has no driver market, so an offer left on one (a
      // round turned into a special event after the fact) is a seat the tab
      // will never list. Counting it lit the dot beside the profile picture and
      // sent an admin to a page with nothing on it, which is the exact thing
      // the note at the top of this route promises not to do.
      prisma.seatOffer
        .count({
          where: {
            status: "OPEN",
            race: {
              isCompleted: false,
              isSpecialEvent: false,
              ...(scope ? { seasonId: { in: scope.seasonIds } } : {}),
            },
            interests: { some: {} },
          },
        })
        .catch(() => 0),
    ]);
    // Same predicate as GET /feedback: untouched, or the sender replied last.
    const feedback = feedbackItems.filter((i) => {
      if (i.status === "NEW") return true;
      const last = i.replies?.[i.replies.length - 1];
      return !!last && last.author === "SENDER";
    }).length;
    // Open reports, for the tab's own quiet number. Same rule the tab uses.
    const reports = reportRows.filter(
      (r) => !REPORT_DECIDED.includes(r.status) && (!scope || !r.raceId || scope.raceIds.has(r.raceId))
    ).length;
    const members = Number(memberRows[0]?.n || 0);
    // Newcomers who signed themselves up and wait for a keep or a turn-away.
    const newDrivers = await countNewDrivers();
    // A server reset whose times nobody has kept or dropped yet. It is work in
    // the same sense the rest of this is: until it is answered the training
    // board is missing the week, and the times age out after a fortnight.
    const training = await trainingScope(req.query.series).catch(() => null);
    const resets = training ? pendingFor(training.seriesRow.slug, training.seasonNumber).length : 0;
    res.json({
      feedback,
      members,
      newDrivers,
      market,
      resets,
      // Not added in. See the note above.
      reports,
      total: feedback + members + newDrivers + market + resets,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/ban { banned, reason? }
router.post("/members/:discordId/ban", async (req, res, next) => {
  try {
    const { banned, reason } = req.body || {};
    const existing = await dbGetMember(prisma, req.params.discordId);
    if (!existing) return res.status(404).json({ error: "Account not found" });
    const row = await dbSetBanned(prisma, req.params.discordId, !!banned, reason || null);
    // Banning a newcomer nobody has kept yet turns them away as well: the rows
    // the site made for them and their answers go, and the seats they held
    // move to the waiting list (lib/newcomers.js). A ban alone would leave a
    // stranger's name on the entry list. Rows with race results stay (the
    // turn-away refuses then); the ban itself holds either way.
    let turnedAway = null;
    if (banned && existing.newDriverAt) {
      turnedAway = await turnAwayNewcomer(prisma, req.params.discordId).catch(() => null);
    }
    res.json({ ok: true, member: shapeMember(await dbGetMember(prisma, req.params.discordId)) || shapeMember(row), turnedAway });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/steward { isSteward }
// Appoint somebody to steward: they can read EVERY incident report and answer
// in any of them, and nothing else changes for them. Judging incidents and
// running a league are different jobs, and handing over the PIN so somebody can
// look at a report hands over the results editor with it.
router.post("/members/:discordId/steward", async (req, res, next) => {
  try {
    const existing = await dbGetMember(prisma, req.params.discordId);
    if (!existing) return res.status(404).json({ error: "Account not found" });
    const on = !!req.body?.isSteward;
    await setSteward(prisma, req.params.discordId, on);
    res.json({ ok: true, isSteward: on });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/race-control { isRaceControl }
// Race control watches the race live: the TV board's race control view and a
// pairing code for the game app, in an admin area that holds only that.
router.post("/members/:discordId/race-control", async (req, res, next) => {
  try {
    const existing = await dbGetMember(prisma, req.params.discordId);
    if (!existing) return res.status(404).json({ error: "Account not found" });
    const on = !!req.body?.isRaceControl;
    await setRaceControl(prisma, req.params.discordId, on);
    res.json({ ok: true, isRaceControl: on });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/graphics { isGraphics }
// The result and standings posters to look at and download, nothing else
// (lib/graphicsRole.js).
router.post("/members/:discordId/graphics", async (req, res, next) => {
  try {
    const existing = await dbGetMember(prisma, req.params.discordId);
    if (!existing) return res.status(404).json({ error: "Account not found" });
    const on = !!req.body?.isGraphics;
    await setGraphics(prisma, req.params.discordId, on);
    res.json({ ok: true, isGraphics: on });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/admin { isAdmin }
// Grant or revoke admin access for a Discord account. On their next request /
// login they gain (or lose) the admin area without needing the PIN. Takes effect
// live (the admin write-gate re-checks this set on every request).
router.post("/members/:discordId/admin", async (req, res, next) => {
  try {
    const { isAdmin } = req.body || {};
    const existing = await dbGetMember(prisma, req.params.discordId);
    if (!existing) return res.status(404).json({ error: "Account not found" });
    await setDiscordAdmin(prisma, req.params.discordId, !!isAdmin);
    res.json({ ok: true, isAdmin: !!isAdmin });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/link { driverId }
// Hand-links an account to a roster driver (e.g. when the name matcher failed).
// The unique discordUserId moves: any other driver row holding it is cleared.
router.post("/members/:discordId/link", async (req, res, next) => {
  try {
    const { driverId } = req.body || {};
    if (!driverId) return res.status(400).json({ error: "driverId required" });
    const [account, driver] = await Promise.all([
      dbGetMember(prisma, req.params.discordId),
      prisma.driver.findUnique({ where: { id: driverId } }),
    ]);
    if (!account) return res.status(404).json({ error: "Account not found" });
    if (!driver) return res.status(404).json({ error: "Driver not found" });
    // Its logins act as the main account, so a driver on it would never be
    // reached. The main account is the one to link.
    if (account.mainDiscordId) {
      return res.status(400).json({ error: "This is a second account. Link its main account to the driver instead, or make it stand on its own first." });
    }
    // A newcomer who signed themselves up and turns out to be somebody we
    // know: a driver from the roster who had simply never logged in. The row
    // the site made for them in the same season is folded into this one, with
    // their answers (services/driverMerge.js), so the season does not end up
    // with the same person twice. Rows it made in other seasons stay, linked
    // to this driver as the same person.
    let merged = null;
    if (account.newDriverAt) {
      const fresh = (await newcomerRows(prisma, account)).filter((r) => r.id !== driver.id);
      const twin = fresh.find((r) => r.seasonId === driver.seasonId);
      if (twin) {
        // The newer answer wins where both rows answered a race, and the seat
        // and the race posts follow (lib/newcomers.js foldNewRowInto).
        await foldNewRowInto(prisma, driver.id, twin.id);
        merged = { id: twin.id, name: twin.name };
      }
      // Their rows of other seasons stay, as the same person, and go by the
      // name and handle this driver has always had rather than the ones the
      // newcomer's Discord account gave them.
      const others = fresh.filter((r) => r.id !== twin?.id).map((r) => r.id);
      if (others.length) {
        await prisma.driver.updateMany({
          where: { id: { in: others } },
          data: { name: driver.name, ...(driver.discordName ? { discordName: driver.discordName } : {}) },
        });
        await dbLinkDrivers(prisma, [driver.id, ...others]).catch(() => {});
      }
    }
    await prisma.$transaction([
      prisma.driver.updateMany({
        where: { discordUserId: req.params.discordId },
        data: { discordUserId: null },
      }),
      prisma.driver.update({
        where: { id: driverId },
        data: { discordUserId: req.params.discordId, discordAvatar: account.avatarUrl ?? undefined },
      }),
    ]);
    // Linked = their "I want to race" hand-raise (if any) is answered, and an
    // admin has decided who they are: neither "new" nor "turned away" now.
    await dbClearRaceRequest(prisma, req.params.discordId);
    await settleNewcomer(prisma, req.params.discordId);
    // If they linked their Steam account while waiting for a driver row, the
    // proved id moves onto that row now, so the next result import matches them
    // by Steam GUID instead of by name.
    const steam = await applyMemberSteamId(prisma, req.params.discordId, driverId);
    res.json({ ok: true, steam, merged });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/create-driver { name?, teamId }
// One-step onboarding for someone who logged in but isn't on the roster at all:
// creates a new driver on the chosen team (tier + season follow the team) and
// links the account to it in the same go. Name defaults to the Discord display
// name; the driver id is a slug of the name (uniquified if taken).
router.post("/members/:discordId/create-driver", async (req, res, next) => {
  try {
    const account = await dbGetMember(prisma, req.params.discordId);
    if (!account) return res.status(404).json({ error: "Account not found" });
    if (account.mainDiscordId) {
      return res.status(400).json({ error: "This is a second account. It drives as its main account and gets no driver of its own." });
    }
    const { teamId } = req.body || {};
    if (!teamId) return res.status(400).json({ error: "teamId required" });
    const team = await prisma.team.findUnique({ where: { id: teamId } });
    if (!team) return res.status(404).json({ error: "Team not found" });

    const name = String(req.body?.name || account.displayName || account.username).trim();
    if (!name) return res.status(400).json({ error: "name required" });
    const id = await uniqueDriverId(name);

    const [, driver] = await prisma.$transaction([
      // discordUserId is unique — clear any row that still holds it.
      prisma.driver.updateMany({
        where: { discordUserId: req.params.discordId },
        data: { discordUserId: null },
      }),
      prisma.driver.create({
        data: {
          id,
          name,
          discordName: account.username,
          teamId: team.id,
          tier: team.tier,
          seasonId: team.seasonId,
          discordUserId: req.params.discordId,
          discordAvatar: account.avatarUrl ?? null,
        },
      }),
    ]);
    // A fresh driver answers their "I want to race" hand-raise (if any), and
    // settles a turn-away: an admin made this driver by hand.
    await dbClearRaceRequest(prisma, req.params.discordId);
    await settleNewcomer(prisma, req.params.discordId);
    // This is the main case for the member-side Steam link: they proved their
    // account weeks ago, the driver row only exists now. Seed it here.
    const steam = await applyMemberSteamId(prisma, req.params.discordId, driver.id);
    res.status(201).json({ ok: true, driver, steam });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/second-account  { mainId }
// One driver, two Discord accounts: this account becomes a second account of
// `mainId` and from then on signs in as it (lib/accountLinks.js). Its driver
// row moves to the main account, or joins the main's person when the main
// already has one.
router.post("/members/:discordId/second-account", async (req, res, next) => {
  try {
    res.json({ ok: true, ...(await linkAccounts(prisma, { altId: req.params.discordId, mainId: req.body?.mainId })) });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/members/:discordId/second-account
// The account stands on its own again, without a driver.
router.delete("/members/:discordId/second-account", async (req, res, next) => {
  try {
    res.json({ ok: true, ...(await unlinkAccount(prisma, req.params.discordId)) });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/members/:discordId/unlink
router.post("/members/:discordId/unlink", async (req, res, next) => {
  try {
    // Take back what the link put there. The account's own Steam claim was
    // copied onto the driver row when it was linked; leaving it behind would
    // strand it on a row that is no longer this person's, and the per-season
    // uniqueness would then block linking them anywhere else. Only an id that
    // still MATCHES the claim is cleared, so a value captured from a real race
    // import (which may differ) is never touched.
    const account = await dbGetMember(prisma, req.params.discordId).catch(() => null);
    if (account?.steamId) {
      await prisma
        .$executeRawUnsafe(
          `UPDATE "Driver" SET "steamId" = NULL WHERE "discordUserId" = ? AND "steamId" = ?`,
          req.params.discordId,
          account.steamId
        )
        .catch(() => {});
    }
    await prisma.driver.updateMany({
      where: { discordUserId: req.params.discordId },
      data: { discordUserId: null },
    });
    // Taken off by hand: only an admin links this login again. Without the
    // mark, the Steam id the link copied onto the driver would hand it straight
    // back on the next login (lib/newcomers.js recogniseBySteam), and a
    // newcomer would sign themselves up afresh beside the row they just lost.
    await dbMarkManualLink(prisma, req.params.discordId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// CROSS-SEASON PERSON LINKS
// Group a person's per-season Driver rows so career stats aggregate and archive
// tables show the person's current name with a "raced as <old>" note.
// ---------------------------------------------------------------------------
const personNorm = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");

// Clusters of driver rows that plausibly belong to one person. Rows connect
// when they share a normalized display name OR Discord handle — the handle
// usually survives a rename ("mtimmis" replaced "Timmy 'Bunker' Gilmore" as
// display name, but the Discord name stayed), so photos and the current name
// can follow the person into old seasons without manual work. Already-linked
// rows keep their group together, letting a newly matched old row attach to
// the group it belongs to. Returns { linkable, ambiguous }: a cluster is
// ambiguous when it would merge two DIFFERENT existing groups (an admin may
// have split those on purpose), or when one season holds two rows that aren't
// already linked to each other — nobody can tell which row is the person.
// Those stay manual jobs.
function buildPersonClusters(drivers, groups) {
  const parent = new Map(drivers.map((d) => [d.id, d.id]));
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const firstByKey = new Map();
  for (const d of drivers) {
    for (const key of [personNorm(d.name), personNorm(d.discordName)]) {
      if (!key) continue;
      if (firstByKey.has(key)) union(d.id, firstByKey.get(key));
      else firstByKey.set(key, d.id);
    }
  }
  const personOf = new Map();
  for (const g of groups) {
    const present = g.driverIds.filter((id) => parent.has(id));
    for (const id of present) personOf.set(id, g.personId);
    for (let i = 1; i < present.length; i++) union(present[0], present[i]);
  }
  const byRoot = new Map();
  for (const d of drivers) {
    const r = find(d.id);
    if (!byRoot.has(r)) byRoot.set(r, []);
    byRoot.get(r).push(d);
  }
  const linkable = [];
  const ambiguous = [];
  for (const rows of byRoot.values()) {
    if (rows.length < 2) continue;
    const personIds = new Set(rows.map((d) => personOf.get(d.id)).filter(Boolean));
    const hasUnlinked = rows.some((d) => !personOf.get(d.id));
    if (!hasUnlinked && personIds.size <= 1) continue; // fully linked already
    // Two rows in ONE season with nothing else is the deliberate same-season
    // merge feature — that call stays with the admin.
    if (new Set(rows.map((d) => d.seasonId)).size < 2) continue;
    let amb = personIds.size > 1;
    if (!amb) {
      const bySeason = new Map();
      for (const d of rows) {
        if (!bySeason.has(d.seasonId)) bySeason.set(d.seasonId, []);
        bySeason.get(d.seasonId).push(d);
      }
      for (const seasonRows of bySeason.values()) {
        if (seasonRows.length < 2) continue;
        const pids = new Set(seasonRows.map((d) => personOf.get(d.id) || null));
        if (pids.size > 1 || pids.has(null)) {
          amb = true;
          break;
        }
      }
    }
    (amb ? ambiguous : linkable).push(rows);
  }
  return { linkable, ambiguous };
}

// GET /api/admin/persons -> { persons: [{personId, drivers:[...]}], candidates }
// candidates = clusters sharing a display name or Discord handle across
// seasons that aren't fully linked yet.
router.get("/persons", async (req, res, next) => {
  try {
    const [groups, drivers, seasons] = await Promise.all([
      dbListPersons(prisma),
      prisma.driver.findMany({ include: { season: { select: { number: true, name: true } }, team: { select: { name: true } } } }),
      prisma.season.findMany({ select: { id: true, number: true } }),
    ]);
    const byId = new Map(drivers.map((d) => [d.id, d]));
    const shape = (d) =>
      d && {
        id: d.id,
        name: d.name,
        seasonId: d.seasonId,
        seasonNumber: d.season?.number ?? null,
        seasonName: d.season?.name ?? null,
        teamName: d.team?.name ?? null,
      };
    const persons = groups
      .map((g) => ({
        personId: g.personId,
        drivers: g.driverIds.map((id) => shape(byId.get(id))).filter(Boolean).sort((a, b) => (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0)),
      }))
      .filter((p) => p.drivers.length);

    // Suggestions: clusters that share a display name OR Discord handle across
    // seasons and aren't fully linked yet (see buildPersonClusters). A cluster
    // may include an existing group — linking it pulls the new rows in.
    // Ambiguous clusters are listed too (flagged), so the admin can settle
    // them by hand; the auto-link button skips them.
    const { linkable, ambiguous } = buildPersonClusters(drivers, groups);
    const shapeCluster = (rows, amb) => ({
      ambiguous: amb,
      drivers: rows.map(shape).sort((a, b) => (a.seasonNumber ?? 0) - (b.seasonNumber ?? 0)),
    });
    const candidates = [
      ...linkable.map((rows) => shapeCluster(rows, false)),
      ...ambiguous.map((rows) => shapeCluster(rows, true)),
    ];
    // Compact roster (all seasons) for the manual two-step linker.
    const allDrivers = drivers
      .map(shape)
      .sort((a, b) => (b.seasonNumber ?? 0) - (a.seasonNumber ?? 0) || a.name.localeCompare(b.name));
    res.json({ persons, candidates, drivers: allDrivers });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/persons/link { driverIds: [...] }
router.post("/persons/link", async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.driverIds) ? req.body.driverIds.filter(Boolean) : [];
    if (ids.length < 2) return res.status(400).json({ error: "Pick at least two driver rows to link" });
    const found = await prisma.driver.findMany({ where: { id: { in: ids } }, select: { id: true } });
    if (found.length !== ids.length) return res.status(400).json({ error: "One or more driver ids don't exist" });
    const personId = await dbLinkDrivers(prisma, ids);
    // Now that these rows are one person, their duplicated sign-ups are one
    // answer. Linking used to leave them behind, which is why an entry list
    // could still show the same driver twice under two handles after the admin
    // had said they were the same human (see lib/persons.js).
    const mergedAnswers = await dbMergeDuplicateAnswers(prisma, ids);
    res.json({ ok: true, personId, mergedAnswers });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/persons/link-auto
// Links every candidate cluster the GET above lists, in one go — rows that
// share a display name OR Discord handle across seasons (see
// buildPersonClusters). Ambiguous clusters (a duplicate row inside one season,
// or two existing groups that would merge) stay manual jobs.
router.post("/persons/link-auto", async (req, res, next) => {
  try {
    const [groups, drivers] = await Promise.all([
      dbListPersons(prisma),
      prisma.driver.findMany({ select: { id: true, name: true, discordName: true, seasonId: true } }),
    ]);
    const { linkable, ambiguous } = buildPersonClusters(drivers, groups);
    let mergedAnswers = 0;
    for (const rows of linkable) {
      const ids = rows.map((r) => r.id);
      await dbLinkDrivers(prisma, ids);
      mergedAnswers += await dbMergeDuplicateAnswers(prisma, ids);
    }
    res.json({ ok: true, linked: linkable.length, skippedAmbiguous: ambiguous.length, mergedAnswers });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/persons/unlink { driverId }
router.post("/persons/unlink", async (req, res, next) => {
  try {
    const { driverId } = req.body || {};
    if (!driverId) return res.status(400).json({ error: "driverId required" });
    await dbUnlinkDriver(prisma, driverId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// SETTINGS
// ---------------------------------------------------------------------------
// GET /api/admin/security -> launch-checklist check: are the shipped dev
// defaults (seed PIN "nabs2026", fallback JWT secret) still in use? The admin
// UI shows a red banner until both are changed.
router.get("/security", async (req, res, next) => {
  try {
    const setting = await prisma.setting.findUnique({ where: { key: "admin_pin_hash" } });
    const pinIsDefault = setting ? await bcrypt.compare("nabs2026", setting.value) : false;
    const jwtIsDefault = !process.env.JWT_SECRET || process.env.JWT_SECRET === "dev-secret-change-me";
    res.json({ pinIsDefault, jwtIsDefault });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/settings/pin  { newPin }
router.put("/settings/pin", async (req, res, next) => {
  try {
    const { newPin } = req.body || {};
    if (!newPin || String(newPin).length < 4) {
      return res.status(400).json({ error: "newPin must be at least 4 characters" });
    }
    const hash = await bcrypt.hash(String(newPin), 10);
    await prisma.setting.upsert({
      where: { key: "admin_pin_hash" },
      update: { value: hash },
      create: { key: "admin_pin_hash", value: hash },
    });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// DISCORD WEBHOOK + EVENTS
// ---------------------------------------------------------------------------
// GET current webhook config (returns whether one is set, masked)
router.get("/discord/webhook", async (req, res, next) => {
  try {
    const url = await getWebhookUrl(prisma);
    res.json({ configured: !!url, preview: url ? url.replace(/\/[^/]+$/, "/•••") : null });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/discord/webhook  { url }   ("" clears it)
router.put("/discord/webhook", async (req, res, next) => {
  try {
    const { url } = req.body || {};
    if (url && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) {
      return res.status(400).json({ error: "Not a valid Discord webhook URL" });
    }
    await setWebhookUrl(prisma, url || "");
    res.json({ ok: true, configured: !!url });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/discord/test  -> send a test message
router.post("/discord/test", async (req, res, next) => {
  try {
    const result = await announce(prisma, "✅ NABS Racing website is connected to this channel.");
    if (result.skipped) return res.status(400).json({ error: "No webhook configured" });
    if (!result.ok) return res.status(502).json({ error: result.reason || "Discord rejected the message" });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// The channel the site's changelog is posted to, every new entry by itself
// (lib/changelogDiscord.js). GET answers whether one is set, masked.
router.get("/discord/changelog-webhook", async (req, res, next) => {
  try {
    const url = await getChangelogWebhook(prisma);
    res.json({ configured: !!url, preview: url ? url.replace(/\/[^/]+$/, "/•••") : null });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/discord/changelog-webhook  { url }   ("" clears it)
router.put("/discord/changelog-webhook", async (req, res, next) => {
  try {
    const url = String(req.body?.url || "").trim();
    if (url && !isDiscordWebhook(url)) return res.status(400).json({ error: "Not a valid Discord webhook URL" });
    await setChangelogWebhook(prisma, url);
    res.json({ ok: true, configured: !!url });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/discord/changelog-test -> the newest changelog entry, posted
// now, so the admin sees what the channel will get.
router.post("/discord/changelog-test", async (req, res, next) => {
  try {
    const url = await getChangelogWebhook(prisma);
    if (!url) return res.status(400).json({ error: "No webhook configured" });
    const { entries } = await getChangelogFeed();
    const newest = entries?.[0];
    if (!newest) return res.status(400).json({ error: "The changelog has no update to show yet. Try again in a while" });
    try {
      await postChangelogEntry(url, newest);
    } catch (e) {
      return res.status(502).json({ error: e.message || "Discord rejected the message" });
    }
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// GET current RESULTS-channel webhook config (separate from the events one).
router.get("/discord/results-webhook", async (req, res, next) => {
  try {
    const url = await getResultsWebhookUrl(prisma);
    res.json({ configured: !!url, preview: url ? url.replace(/\/[^/]+$/, "/•••") : null });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/discord/results-webhook  { url }   ("" clears it)
router.put("/discord/results-webhook", async (req, res, next) => {
  try {
    const { url } = req.body || {};
    if (url && !/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) {
      return res.status(400).json({ error: "Not a valid Discord webhook URL" });
    }
    await setResultsWebhookUrl(prisma, url || "");
    res.json({ ok: true, configured: !!url });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/discord/results-role -> { roleId }
// PUT /api/admin/discord/results-role  { roleId }   ("" clears it)
// The role every driver has, pinged at the top of a results post so the whole
// grid gets a notification. A snowflake id and nothing else: a role NAME does
// not ping, and anything that is not digits would go out as literal text.
router.get("/discord/results-role", async (req, res, next) => {
  try {
    res.json({ roleId: await getResultsRoleId(prisma) });
  } catch (e) {
    next(e);
  }
});

router.put("/discord/results-role", async (req, res, next) => {
  try {
    const raw = String(req.body?.roleId || "").trim();
    // Paste-friendly: accept the id, or the <@&id> Discord copies when you type
    // the role into a message and copy the text back out.
    const id = (/^<@&(\d+)>$/.exec(raw)?.[1] ?? raw).trim();
    if (id && !/^\d{5,25}$/.test(id)) {
      return res.status(400).json({
        error: "A role ID is the long number from Server Settings -> Roles -> Copy Role ID, not the role's name.",
      });
    }
    await setResultsRoleId(prisma, id);
    res.json({ ok: true, roleId: id || null });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/races/:id/results-post -> { text, short, mentions }
// Generated drafts of the Discord results message for this round, in both
// lengths, plus the names behind the mention ids so the admin's preview can
// show what Discord will show. Both are sent at once: the admin flips between
// them while writing, and a round trip per flip would make an editor that
// stutters. The admin edits before posting either way.
//
// The origin for the short version's link is the address the admin is LOOKING
// at, falling back to the one this request arrived on. In production they are
// the same string (one origin serves the site and the API), so the fallback is
// what normally runs. They differ only in development, where the API answers on
// its own port and the request-derived link would point at a page nobody visits.
//
// Taken as a bare origin and rebuilt from its parts, so what reaches the message
// is scheme + host + port and nothing else — never a path, query or credentials
// smuggled in through the parameter.
const postOrigin = (req) => {
  const asked = String(req.query.origin || "");
  if (asked) {
    try {
      const u = new URL(asked);
      if (u.protocol === "http:" || u.protocol === "https:") return u.origin;
    } catch {
      /* fall through to the request's own host */
    }
  }
  return `${req.protocol}://${req.get("host")}`;
};

router.get("/races/:id/results-post", async (req, res, next) => {
  try {
    const origin = postOrigin(req);
    const post = await buildResultsPost(prisma, req.params.id, {
      origin,
      roleId: await getResultsRoleId(prisma),
    });
    if (post == null) return res.status(404).json({ error: "Race not found or has no results yet" });
    res.json({ text: post.full, short: post.short, mentions: post.mentions });
  } catch (e) {
    next(e);
  }
});

// The championship table as a post, to the same channel and by the same rules.
// GET  /api/admin/standings-post?upTo=<round> -> { text, short, mentions }
// POST /api/admin/standings-post  (multipart: content + image0..imageN)
//
// The sheets are drawn in the BROWSER and sent along, exactly as the round's
// poster is — see the note on the results-post route below for why. A table
// longer than one sheet arrives as several pictures on ONE message, which is
// how a reader sees "places 1 to 20" rather than two posts an hour apart.
router.get("/standings-post", async (req, res, next) => {
  try {
    const seasonId = await resolveSeasonId(prisma, req.query.season, { includePrivate: true, series: req.query.series });
    const upTo = Number(req.query.upTo);
    const upToRound = Number.isFinite(upTo) && upTo > 0 ? Math.floor(upTo) : null;
    const origin = postOrigin(req);
    const roleId = await getResultsRoleId(prisma);
    const spots = (v, def) => {
      const n = Number(v);
      return Number.isFinite(n) && n > 0 ? Math.min(12, Math.floor(n)) : def;
    };
    // Which championship, and for the drivers' one which group and whether the
    // people who have not driven are on it — so the text is the same table the
    // sheets above it are.
    // Division 2's own tables (a season's second field), when asked for.
    const division = req.query.division === "2" ? 2 : 1;
    const post =
      req.query.of === "constructors"
        ? await buildConstructorsPost(prisma, seasonId, {
            upToRound,
            division,
            t1Rows: spots(req.query.t1Rows, 5),
            t2Rows: spots(req.query.t2Rows, 8),
            origin,
            roleId,
          })
        : await buildStandingsPost(prisma, seasonId, {
            upToRound,
            tier: ["all", "0", "1", "2"].includes(String(req.query.tier)) ? String(req.query.tier) : "all",
            withoutStarts: req.query.withoutStarts === "1",
            division,
            origin,
            roleId,
          });
    if (post == null) return res.status(404).json({ error: "No standings for this season yet" });
    res.json({ text: post.full, short: post.short, mentions: post.mentions });
  } catch (e) {
    next(e);
  }
});

router.post("/standings-post", upload.array("images", 10), async (req, res, next) => {
  try {
    const content = String(req.body?.content || "").trim();
    const files = req.files || [];
    if (!content && !files.length) return res.status(400).json({ error: "Message is empty" });
    if (files.some((f) => f.mimetype !== "image/png")) {
      return res.status(400).json({ error: "The sheets must be PNGs" });
    }
    const images = files.map((f, i) => ({ buffer: f.buffer, filename: `standings-${i + 1}.png` }));
    const result = await postToResultsChannel(prisma, content, images);
    if (result.skipped) return res.status(400).json({ error: "No results webhook configured" });
    if (!result.ok) return res.status(502).json({ error: result.reason || "Discord rejected the message" });
    res.json({ ok: true, messages: result.messages, attached: result.files });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/races/:id/results-post { content } -> send the (possibly
// edited) message to the results-channel webhook.
// Accepts JSON ({ content }) or multipart ({ content, images[] }). The images
// are the round's poster, drawn in the BROWSER and sent along with the message
// — one sheet for a normal top ten, or several once a long classification is
// cut into "1-10" and "11-20". `image` is still taken singular, because an
// older tab left open is not a reason to lose a post.
//
// Drawn there rather than here on purpose. Rendering it server-side would mean
// a headless Chromium living next to the site for one picture a week. And
// nothing is stored: each post draws the poster again from the current design
// and the current artwork, so changing either changes what goes out next time,
// including for a round that ran months ago.
const resultPostImages = upload.fields([
  { name: "images", maxCount: 10 },
  { name: "image", maxCount: 1 },
]);

router.post("/races/:id/results-post", resultPostImages, async (req, res, next) => {
  try {
    const content = String(req.body?.content || "").trim();
    const files = [...(req.files?.images || []), ...(req.files?.image || [])];
    if (!content && !files.length) return res.status(400).json({ error: "Message is empty" });
    if (files.some((f) => f.mimetype !== "image/png")) {
      return res.status(400).json({ error: "The sheets must be PNGs" });
    }
    const images = files.map((f, i) => ({
      buffer: f.buffer,
      filename: `${req.params.id}-result-${i + 1}.png`,
    }));
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const result = await postToResultsChannel(prisma, content, images);
    if (result.skipped) return res.status(400).json({ error: "No results webhook configured" });
    if (!result.ok) return res.status(502).json({ error: result.reason || "Discord rejected the message" });
    // A count rather than a yes/no, so the page can say "2 sheets attached" the
    // way the standings post already does. Still falsy when nothing went with
    // it, which is all the caller ever asked of it before.
    res.json({ ok: true, messages: result.messages, attached: result.files });
  } catch (e) {
    next(e);
  }
});

// Validate the optional announcement fields shared by create & edit below:
// info (free text for rules/mods), qualiMinutes (+ the optional tier split
// qualiT2Minutes/qualiT1Minutes), raceLaps, and the race-day
// shape (raceFormat + sprintLaps). Returns { error } or
// { info?, qualiMinutes?, raceLaps?, raceFormat?, sprintLaps? } with only the
// supplied keys set.
function parseEventExtras(body) {
  const out = {};
  if (body.info !== undefined) {
    const info = String(body.info || "").trim();
    if (info.length > 1500) return { error: "Details must be 1500 characters or fewer" };
    out.info = info || null;
  }
  const quali = parseFormatNumber(body.qualiMinutes, "Qualifying minutes", 240);
  if (quali.error) return { error: quali.error };
  if (quali.ok) out.qualiMinutes = quali.value;
  // Tier split (T2 first, T1 last). A set split also sets the total above.
  const t2 = parseFormatNumber(body.qualiT2Minutes, "Tier 2 qualifying minutes", 240);
  if (t2.error) return { error: t2.error };
  const t1 = parseFormatNumber(body.qualiT1Minutes, "Tier 1 qualifying minutes", 240);
  if (t1.error) return { error: t1.error };
  const split = combineQualiSplit(t2, t1);
  if (split.error) return { error: split.error };
  Object.assign(out, split);
  const laps = parseFormatNumber(body.raceLaps, "Race laps", 999);
  if (laps.error) return { error: laps.error };
  if (laps.ok) out.raceLaps = laps.value;
  const shape = parseRaceFormat(body.raceFormat);
  if (shape.error) return { error: shape.error };
  if (shape.ok) out.raceFormat = shape.value;
  const sprint = parseFormatNumber(body.sprintLaps, "Sprint laps", 999);
  if (sprint.error) return { error: sprint.error };
  if (sprint.ok) out.sprintLaps = sprint.value;
  // The round's own points table (null = the season's).
  const table = parseRacePointsTable(body.pointsTable);
  if (table.error) return { error: table.error };
  if (table.ok) out.pointsTable = table.value;
  const highlights = parseHighlightsUrl(body.highlightsUrl);
  if (highlights.error) return { error: highlights.error };
  if (highlights.ok) out.highlightsUrl = highlights.value;
  // A special event's own livery deadline (null = 25 hours before the start).
  const liveryClose = parseLiveryClosesAt(body.liveryClosesAt);
  if (liveryClose.error) return { error: liveryClose.error };
  if (liveryClose.ok) out.liveryClosesAt = liveryClose.value;
  // Car classes of a multi-class race ("GTP, GT3"), null = one field.
  const classes = parseRaceClasses(body.carClasses);
  if (classes.error) return { error: classes.error };
  if (classes.ok) out.carClasses = classes.value;
  return out;
}

// qualiMinutes/raceLaps/raceFormat/sprintLaps live outside the generated
// client -> raw write.
async function writeRaceFormat(raceId, extras) {
  if (extras.qualiMinutes !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "qualiMinutes" = ? WHERE "id" = ?`, extras.qualiMinutes, raceId);
  }
  if (extras.qualiT2Minutes !== undefined) {
    await prisma.$executeRawUnsafe(
      `UPDATE "Race" SET "qualiT2Minutes" = ?, "qualiT1Minutes" = ? WHERE "id" = ?`,
      extras.qualiT2Minutes, extras.qualiT1Minutes, raceId
    );
  }
  if (extras.raceLaps !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "raceLaps" = ? WHERE "id" = ?`, extras.raceLaps, raceId);
  }
  if (extras.raceFormat !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "raceFormat" = ? WHERE "id" = ?`, extras.raceFormat, raceId);
  }
  // Turning the sprint back off takes its distance with it, so a weekend that
  // ran the format once cannot come back as "one race" still carrying a sprint
  // distance nobody can see or clear.
  if (extras.raceFormat === "SINGLE") {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "sprintLaps" = NULL WHERE "id" = ?`, raceId);
  } else if (extras.sprintLaps !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "sprintLaps" = ? WHERE "id" = ?`, extras.sprintLaps, raceId);
  }
  if (extras.pointsTable !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "pointsTable" = ? WHERE "id" = ?`, extras.pointsTable, raceId);
  }
  if (extras.highlightsUrl !== undefined) {
    await writeRaceHighlights(prisma, raceId, extras.highlightsUrl);
  }
  if (extras.liveryClosesAt !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Race" SET "liveryClosesAt" = ? WHERE "id" = ?`, extras.liveryClosesAt, raceId);
  }
  if (extras.carClasses !== undefined) {
    await writeRaceClasses(prisma, raceId, extras.carClasses);
  }
}

// POST /api/admin/events  { number?, track, date?, seasonId?, type?,
//                           isSpecialEvent?, info?, qualiMinutes?, raceLaps?,
//                           raceFormat?, sprintLaps? }
// Creates an upcoming race. `type` picks what it is: CHAMPIONSHIP (scored
// round, needs a number), TRAINING (practice session — no number, not scored,
// RSVP works) or SPECIAL (special event). The legacy isSpecialEvent flag still
// works as an alias for SPECIAL. The optional extras feed the Discord
// announcement and the site's upcoming-race panels.
router.post("/events", async (req, res, next) => {
  try {
    const { number, track, date, seasonId, isSpecialEvent } = req.body || {};
    if (!track) return res.status(400).json({ error: "track required" });
    const type = req.body?.type || (isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
    if (!RACE_TYPES.includes(type)) {
      return res.status(400).json({ error: `type must be one of: ${RACE_TYPES.join(", ")}` });
    }
    const isChampionship = type === "CHAMPIONSHIP";
    if (isChampionship && !number) return res.status(400).json({ error: "number required" });
    const extras = parseEventExtras(req.body || {});
    if (extras.error) return res.status(400).json({ error: extras.error });
    const targetSeasonId =
      seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.body?.series }));
    // A series without a season (a special event not set up yet) has nowhere
    // to put a race: say so instead of a database error.
    if (!targetSeasonId) {
      return res.status(400).json({ error: "This series has no season yet. Set it up on the Seasons tab first." });
    }
    // The grid size the league is on right now (Attendance tab), so a new round
    // is born with the same number of seats as the rest of the calendar.
    const season = await prisma.season.findUnique({ where: { id: targetSeasonId }, select: { seriesId: true } });
    const seriesOfSeason = season?.seriesId ? await getSeriesById(prisma, season.seriesId) : null;
    const capacity = await gridSizeFor(prisma, seriesOfSeason?.slug || null);
    const race = await prisma.race.create({
      data: {
        number: isChampionship ? Number(number) : null,
        track,
        date: date ? new Date(date) : null,
        isCompleted: false,
        capacity,
        // Derived flag every scoring read filters on: TRAINING carries it too,
        // so a session can never sneak into standings or round numbering.
        isSpecialEvent: !isChampionship,
        seasonId: targetSeasonId,
        info: extras.info ?? null,
      },
    });
    // Division 2's grid size, when the series set one (lib/divisions.js).
    const size2 = await div2GridSizeFor(prisma, seriesOfSeason?.slug || null);
    if (size2) await writeCapacity2(prisma, race.id, size2);
    await seedRaceCountry(prisma, race.id, race.track);
    race.type = await writeRaceType(prisma, race.id, type);
    await writeRaceFormat(race.id, extras);
    res.status(201).json(race);
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "Round number already exists in this season" });
    next(e);
  }
});

// PUT /api/admin/events/:id  { track?, date?, type?, number?, info?,
//                              qualiMinutes?, raceLaps?, raceFormat?,
//                              sprintLaps? }
// Edit a race's details AFTER the fact — e.g. rename the raw AC track id
// ("acu_cota_2021") to a display name ("COTA") once the round is imported.
// Works for completed rounds too; results and scoring are untouched. Changing
// the type re-derives number/isSpecialEvent: switching to CHAMPIONSHIP needs a
// round number, switching away clears it.
router.put("/events/:id", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const { track, date, type, number } = req.body || {};
    const extras = parseEventExtras(req.body || {});
    if (extras.error) return res.status(400).json({ error: extras.error });
    const data = {};
    if (track !== undefined) {
      if (!String(track).trim()) return res.status(400).json({ error: "Track name cannot be empty" });
      data.track = String(track).trim();
    }
    if (date !== undefined) data.date = date ? new Date(date) : null;
    if (extras.info !== undefined) data.info = extras.info;
    if (type !== undefined) {
      if (!RACE_TYPES.includes(type)) {
        return res.status(400).json({ error: `type must be one of: ${RACE_TYPES.join(", ")}` });
      }
      if (type === "CHAMPIONSHIP") {
        const n = number !== undefined ? Number(number) : race.number;
        if (!n) return res.status(400).json({ error: "A championship round needs a round number" });
        data.number = n;
      } else {
        // A race with stored results keeps its identity — retyping it would
        // silently pull its points out of the standings.
        const count = await prisma.raceResult.count({ where: { raceId: race.id } });
        if (count > 0) {
          return res.status(409).json({ error: "This race has stored results and must stay a championship round" });
        }
        data.number = null;
      }
    } else if (number !== undefined && race.number != null) {
      const n = Number(number);
      if (!n) return res.status(400).json({ error: "Round number cannot be empty" });
      data.number = n;
    }
    const updated = await prisma.race.update({ where: { id: race.id }, data });
    if (data.track && data.track !== race.track) await seedRaceCountry(prisma, race.id, updated.track);
    if (type !== undefined) updated.type = await writeRaceType(prisma, race.id, type);
    await writeRaceFormat(race.id, extras);
    // The Discord post mirrors these details — keep an already-announced
    // message in sync without the admin having to hit Announce again.
    if (race.discordMessageId) syncRaceToDiscord(prisma, race.id).catch(() => {});
    // Renumbering or retyping a round can change which round is next, and
    // with it which recorded transfers have come (driverTransfers.js).
    if (data.number !== undefined || type !== undefined) await syncRosterToTransfers(prisma, race.seasonId);
    res.json({ ok: true, race: { id: updated.id, number: updated.number, track: updated.track, date: updated.date } });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/events/:id/announce -> (re)post the event message to Discord
router.post("/events/:id/announce", async (req, res, next) => {
  try {
    const result = await syncRaceToDiscord(prisma, req.params.id);
    if (result.skipped) return res.status(400).json({ error: "No webhook configured" });
    if (!result.ok) return res.status(502).json({ error: result.reason || "Discord error" });
    res.json(result);
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/events/:id -> remove an upcoming race / special event.
// Refuses to delete a race that already has stored results, UNLESS ?force=1
// (the Edit-Results editor's explicit "delete this race" action): then an
// automatic backup is written first and the round goes away with everything
// attached to it — results, constructor scores, RSVPs, seat offers. Standings
// recompute themselves from the remaining rounds. Replay downloads pointing at
// the race survive; they just lose their race link.
// DELETE /api/admin/races/:id/results — wipe ONLY the stored results of a
// round: the race itself (date, track, sign-ups, quali) stays on the calendar
// as if the results were never imported. Standings recalculate without it.
// A backup is written first, exactly like the full delete.
router.delete("/races/:id/results", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { results: true } } },
    });
    if (!race) return res.status(404).json({ error: "Race not found" });
    if (race._count.results === 0) {
      return res.status(409).json({ error: "This race has no stored results." });
    }
    await tryCreateBackup(prisma, `before-clear-results-r${race.number ?? "x"}`);
    res.locals.activity = { changes: [{ field: "Results", from: `${race._count.results} drivers`, to: "none" }] };
    await prisma.$transaction([
      prisma.raceResult.deleteMany({ where: { raceId: race.id } }),
      prisma.constructorRaceScore.deleteMany({ where: { raceId: race.id } }),
      // Back to "not run yet": the calendar card flips to upcoming and the
      // fan-favourite pick belongs to the deleted classification.
      prisma.race.update({ where: { id: race.id }, data: { isCompleted: false } }),
    ]);
    await prisma
      .$executeRawUnsafe(
        `UPDATE "Race" SET "driverOfTheDayId" = NULL, "driverOfTheDayBy" = NULL WHERE "id" = ?`,
        race.id
      )
      .catch(() => {});
    // The steward penalties that had been written into the deleted
    // classification are not in any classification now: marked as still to
    // apply, the results editor offers them again on the re-import instead of
    // counting them as already entered (lib/reports.js dbPenaltiesForRace).
    await prisma
      .$executeRawUnsafe(`UPDATE "Report" SET "appliedSeconds" = NULL, "appliedAt" = NULL WHERE "raceId" = ?`, race.id)
      .catch(() => {});
    // "The next round" has moved back, and a transfer recorded for the round
    // just wiped has not happened yet: the roster follows (driverTransfers.js).
    await syncRosterToTransfers(prisma, race.seasonId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.delete("/events/:id", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { results: true } } },
    });
    if (!race) return res.status(404).json({ error: "Race not found" });
    // A sprint weekend's hidden child goes wherever its event goes — and its
    // stored sprint results count against the delete guard exactly like the
    // event's own, so "no results" really means the whole evening is empty.
    const childId = (await readSprintChildren(prisma, [race.id])).get(race.id) || null;
    // So does its Division 2 race (lib/divisions.js).
    const div2Id = (await readDivisionChildren(prisma, [race.id])).get(race.id) || null;
    const childResults = await prisma.raceResult.count({ where: { raceId: { in: [childId, div2Id].filter(Boolean) } } });
    const force = req.query.force === "1" || req.query.force === "true";
    if (race._count.results + childResults > 0 && !force) {
      return res.status(409).json({ error: "Race has results; edit them instead of deleting." });
    }
    if (race._count.results + childResults > 0) {
      await tryCreateBackup(prisma, `before-delete-r${race.number ?? "x"}`);
    }
    // Raw column without a foreign key (see lib/downloads.js) — unlink by hand.
    // .catch: the Download table is created lazily and may not exist yet.
    for (const id of [race.id, childId, div2Id].filter(Boolean)) {
      await prisma
        .$executeRawUnsafe(`UPDATE "Download" SET "raceId" = NULL WHERE "raceId" = ?`, id)
        .catch(() => {});
    }
    if (childId) await prisma.race.delete({ where: { id: childId } });
    if (div2Id) await prisma.race.delete({ where: { id: div2Id } });
    await prisma.race.delete({ where: { id: race.id } });
    // The calendar changed, so "the next round" may have: the roster follows
    // the recorded transfers (driverTransfers.js).
    await syncRosterToTransfers(prisma, race.seasonId);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// SERIES
// The level above seasons: several independent championships in one deploy.
// The slug (URL identity) is set once at creation and never changes — renames
// only touch the display name, so shared /s/<slug>/ links keep working.
// ---------------------------------------------------------------------------
// GET /api/admin/series -> all series (private included) with season counts.
router.get("/series", async (req, res, next) => {
  try {
    const [series, bySeries] = await Promise.all([
      dbListSeries(prisma, { includePrivate: true }),
      seasonSeriesMap(prisma),
    ]);
    const counts = new Map();
    for (const sid of bySeries.values()) counts.set(sid, (counts.get(sid) || 0) + 1);
    res.json(series.map((s) => ({ ...s, seasonCount: counts.get(s.id) || 0 })));
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/series  { name, game?, description?, accentColor?, kind? }
// The slug is derived from the name once and then frozen.
router.post("/series", async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "name required" });
    const series = await dbCreateSeries(prisma, {
      name,
      slug: req.body?.slug,
      game: req.body?.game,
      description: req.body?.description,
      accentColor: req.body?.accentColor,
      kind: req.body?.kind,
    });
    res.status(201).json(series);
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/series/:id  { name?, game?, description?, order?, isPublic?, accentColor?, kind?, promo?, promoRepeat?, promoCaptions?, promoTagline? }
// The slug is deliberately NOT editable (bookmarked URLs must keep working).
router.put("/series/:id", async (req, res, next) => {
  try {
    const existing = await getSeriesById(prisma, req.params.id);
    if (!existing) return res.status(404).json({ error: "Series not found" });
    if (req.body?.name !== undefined && !String(req.body.name).trim()) {
      return res.status(400).json({ error: "Series name cannot be empty" });
    }
    // Hiding the ACTIVE (primary) series would blank the public site.
    if (req.body?.isPublic === false && existing.isActive) {
      return res.status(409).json({ error: "The active series cannot be hidden. Activate another series first" });
    }
    const series = await dbUpdateSeries(prisma, req.params.id, req.body || {});
    res.json(series);
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/series/:id/activate -> make this the primary series ("/"
// redirects here). Forced public, exactly one active at a time.
router.post("/series/:id/activate", async (req, res, next) => {
  try {
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });
    await dbActivateSeries(prisma, series.id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/series/:id[?force=1] -> remove a series.
// The ACTIVE series and the last remaining series can never be deleted. An
// empty series goes right away; one that still holds seasons requires the
// explicit force flag — then every season (with all its teams/drivers/races)
// is removed, right after an automatic DB backup. Backup failure aborts.
router.delete("/series/:id", async (req, res, next) => {
  try {
    const [series, all] = await Promise.all([
      getSeriesById(prisma, req.params.id),
      dbListSeries(prisma, { includePrivate: true }),
    ]);
    if (!series) return res.status(404).json({ error: "Series not found" });
    if (series.isActive) return res.status(409).json({ error: "The active series cannot be deleted" });
    if (all.length <= 1) return res.status(409).json({ error: "The last series cannot be deleted" });

    const seasons = await seasonIdsOfSeries(prisma, series.id);
    if (seasons.length && !req.query.force) {
      return res.status(409).json({
        error: `${series.name} still holds ${seasons.length} season(s) with all their teams, drivers and races. Deleting removes ALL of it.`,
        needsConfirm: true,
      });
    }

    if (seasons.length) {
      // Safety net first: this wipes real data.
      await createBackup(prisma, `before-delete-series-${series.slug}`);
      for (const s of seasons) {
        await prisma.$transaction([
          // Races first: results, constructor scores, RSVPs and seat offers
          // (with their interests) cascade off them.
          prisma.race.deleteMany({ where: { seasonId: s.id } }),
          prisma.driver.deleteMany({ where: { seasonId: s.id } }),
          prisma.team.deleteMany({ where: { seasonId: s.id } }),
          prisma.season.delete({ where: { id: s.id } }),
        ]);
      }
    }
    await dbDeleteSeries(prisma, series.id);
    res.json({ ok: true, deletedSeasons: seasons.length });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/series/:id/promo-video[?kind=loop|phone]  (multipart: file=<mp4|webm>)
// Uploads (or replaces) one of the series' two films:
//   - the promo film (default): the full film of its promo page, and what the
//     main card plays while no loop is uploaded;
//   - ?kind=loop: a short loop the main card plays over and over (an event
//     page's main card, a championship's idle film).
// Far
// too big for the 10 MB in-memory image upload, so it streams to disk like a
// download does, under a temporary name, and is renamed into place only once
// it is complete and of the right type.
const PROMO_VIDEO_EXT = { "video/mp4": ".mp4", "video/webm": ".webm" };
const PROMO_VIDEO_MAX_BYTES = 300 * 1024 * 1024;
// Which film a request is about: its file name stem and where its URL is kept.
function promoFilmKind(req) {
  if (req.query.kind === "loop") return { stem: "loop", write: writeSeriesPromoLoop, field: "promoLoopUrl" };
  // The promo film for a phone held upright (9:16).
  if (req.query.kind === "phone") return { stem: "phone", write: writeSeriesPromoPhone, field: "promoPhoneUrl" };
  return { stem: "promo", write: writeSeriesPromoVideo, field: "promoVideoUrl" };
}
// Half-written film uploads left by a dropped upload: swept at start and
// before every new film (lib/promoUploads.js).
sweepStalePromoUploads(SERIES_DIR);

const promoVideoUpload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => {
      try {
        mkdirSync(SERIES_DIR, { recursive: true });
        sweepStalePromoUploads(SERIES_DIR);
        cb(null, SERIES_DIR);
      } catch (e) {
        cb(e);
      }
    },
    filename: (req, file, cb) => cb(null, `${PROMO_TMP_PREFIX}${Date.now()}-${Math.random().toString(36).slice(2)}`),
  }),
  limits: { fileSize: PROMO_VIDEO_MAX_BYTES },
});
// The app-wide error handler names the 20 MB attachment limit; a film has its own.
function takePromoVideo(req, res, next) {
  promoVideoUpload.single("file")(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: `The film is too big. The limit is ${PROMO_VIDEO_MAX_BYTES / 1024 / 1024} MB.` });
    }
    next(err);
  });
}
router.post("/series/:id/promo-video", takePromoVideo, async (req, res, next) => {
  const tmp = req.file?.path;
  const dropTmp = () => {
    try {
      if (tmp && existsSync(tmp)) unlinkSync(tmp);
    } catch {
      /* best effort */
    }
  };
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = PROMO_VIDEO_EXT[req.file.mimetype];
    if (!ext) {
      dropTmp();
      return res.status(400).json({ error: "Unsupported video type (use MP4 or WebM)" });
    }
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) {
      dropTmp();
      return res.status(404).json({ error: "Series not found" });
    }
    const kind = promoFilmKind(req);
    const filename = `${series.id}-${kind.stem}${ext}`;
    const dest = safeUploadPath(SERIES_DIR, filename);
    if (!dest) {
      dropTmp();
      return res.status(400).json({ error: "This series' id can't be used as a file name" });
    }
    renameSync(tmp, dest);
    // The other format's file from an earlier upload would otherwise linger.
    for (const other of Object.values(PROMO_VIDEO_EXT)) {
      if (other === ext) continue;
      const old = safeUploadPath(SERIES_DIR, `${series.id}-${kind.stem}${other}`);
      if (old && existsSync(old)) unlinkSync(old);
    }
    const url = `/api/uploads/series/${filename}?v=${Date.now()}`;
    await kind.write(prisma, series.id, url);
    res.json({ ok: true, [kind.field]: url });
  } catch (e) {
    dropTmp();
    next(e);
  }
});

// DELETE /api/admin/series/:id/promo-video[?kind=loop|phone] -> remove that film
// (without a loop the main card falls back to the promo film, without either
// to its still picture).
router.delete("/series/:id/promo-video", async (req, res, next) => {
  try {
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });
    const kind = promoFilmKind(req);
    for (const ext of Object.values(PROMO_VIDEO_EXT)) {
      const file = safeUploadPath(SERIES_DIR, `${series.id}-${kind.stem}${ext}`);
      if (file && existsSync(file)) unlinkSync(file);
    }
    await kind.write(prisma, series.id, null);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/series/:id/logo  (multipart: file=<image>)
// Uploads (or replaces) this series' dark-mode logo mark (the nav wordmark on
// dark backgrounds). Light mode always uses the shared logo-light.png — a
// plain black mark reads fine on any series' colour, so it has no override.
// An upload works with no file-system access (Railway has none), unlike the
// /logo-dark-<slug>.png drop-in convention it replaces, which silently failed
// whenever a series' real slug differed from the one a file was named after.
router.post("/series/:id/logo", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, WEBP or SVG)" });
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });

    mkdirSync(SERIES_DIR, { recursive: true });
    const filename = `${series.id}${ext}`;
    const dest = safeUploadPath(SERIES_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This series' id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    // Cache-bust the URL so an updated logo shows immediately.
    const logoDarkUrl = `/api/uploads/series/${filename}?v=${Date.now()}`;
    await writeSeriesLogo(prisma, series.id, logoDarkUrl);
    res.json({ ok: true, logoDarkUrl });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/series/:id/logo -> clear the override (back to the shared
// default logo-dark.png).
router.delete("/series/:id/logo", async (req, res, next) => {
  try {
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });
    await writeSeriesLogo(prisma, series.id, null);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/series/:id/link-previews -> every page of the series as a
// pasted link would show it (lib/pageMeta.js linkPreviews), for the Link
// previews view in the Site tab.
router.get("/series/:id/link-previews", async (req, res, next) => {
  try {
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });
    const pages = await linkPreviews(prisma, series);
    // A page without an uploaded picture of its own gets one the server draws
    // (lib/sharePictures.js), so its card shows that drawing rather than the
    // fallback the page would otherwise use.
    await Promise.all(
      pages.map(async (p) => {
        if (p.imageSource === "page") return;
        const state = await sharePictureState(prisma, p.path).catch(() => null);
        if (state) {
          p.image = sharePicturePath(state);
          p.imageSource = "drawn";
        }
      })
    );
    res.json({
      series: { id: series.id, name: series.name, slug: series.slug, shareImageUrl: series.shareImageUrl },
      pages,
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/series/:id/share-text/:page  { title, description }
// The page's own wording on a pasted link (og:/twitter: tags only; the page
// title and search snippet keep theirs). Blank = the automatic text; both
// blank clears the override.
router.put("/series/:id/share-text/:page", async (req, res, next) => {
  try {
    const page = req.params.page;
    if (!SHARE_PAGES[page]) return res.status(400).json({ error: "Unknown page" });
    const parsed = parseShareText(req.body);
    if (!parsed.ok) return res.status(400).json({ error: parsed.error });
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });
    await writeSeriesShareText(prisma, series.id, page, parsed.value);
    res.json({ ok: true, ...parsed.value });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/series/:id/share-image[/:page]  (multipart: file=<image>)
// Uploads (or replaces) the picture a pasted link into this series unfurls
// with on Discord & co (og:image; lib/pageMeta.js applyShareImage). Without a
// page it is the series-wide picture; with one (a lib/series.js SHARE_PAGES
// key: attendance, drivers, …) it is that page's own, which wins over the
// series-wide one. PNG or JPEG only: WEBP and SVG don't unfurl everywhere.
// 1200x630 is the size the unfurlers are built around; anything else gets
// cropped or letterboxed.
const SHARE_IMAGE_EXT = { "image/png": ".png", "image/jpeg": ".jpg" };
router.post("/series/:id/share-image/:page?", upload.single("file"), async (req, res, next) => {
  try {
    const page = req.params.page || null;
    if (page && !SHARE_PAGES[page]) return res.status(400).json({ error: "Unknown page" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = SHARE_IMAGE_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use JPG or PNG)" });
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });

    mkdirSync(SERIES_DIR, { recursive: true });
    const filename = `${series.id}-share${page ? `-${page}` : ""}${ext}`;
    const dest = safeUploadPath(SERIES_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This series' id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    // Cache-bust: Discord caches an unfurl's picture by its URL.
    const shareImageUrl = `/api/uploads/series/${filename}?v=${Date.now()}`;
    await writeSeriesShareImage(prisma, series.id, shareImageUrl, page);
    res.json({ ok: true, shareImageUrl });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/series/:id/share-image[/:page] -> clear it: a page falls
// back to the series-wide picture, the series-wide one to og-image.jpg.
router.delete("/series/:id/share-image/:page?", async (req, res, next) => {
  try {
    const page = req.params.page || null;
    if (page && !SHARE_PAGES[page]) return res.status(400).json({ error: "Unknown page" });
    const series = await getSeriesById(prisma, req.params.id);
    if (!series) return res.status(404).json({ error: "Series not found" });
    await writeSeriesShareImage(prisma, series.id, null, page);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// SEASONS
// ---------------------------------------------------------------------------
// GET /api/admin/seasons[?series=<slug>] -> seasons with content counts —
// scoped to one series when asked (the admin UI edits one series at a time),
// otherwise all of them (each row says which series it belongs to).
router.get("/seasons", async (req, res, next) => {
  try {
    const [seasons, raw, bySeries, allSeries] = await Promise.all([
      prisma.season.findMany({
        orderBy: { number: "desc" },
        include: { _count: { select: { teams: true, drivers: true, races: true } } },
      }),
      // teamDropWorst / teamDropMode / isPublic / isAnnounced / heroImageUrl /
      // cardsEnabled aren't in the generated client yet -> raw read.
      prisma.$queryRawUnsafe(`SELECT "id", "teamDropWorst", "teamDropMode", "fastestLapPoints", "championDriverId", "isPublic", "isAnnounced", "heroImageUrl", "previewLoopUrl", "carImageUrl", "cardsEnabled", "division2" FROM "Season"`).catch(() => []),
      seasonSeriesMap(prisma),
      dbListSeries(prisma, { includePrivate: true }),
    ]);
    const rawById = new Map(raw.map((r) => [r.id, r]));
    const seriesById = new Map(allSeries.map((s) => [s.id, s]));
    let filterSeriesId = null;
    if (req.query.series !== undefined && req.query.series !== "") {
      const target = await resolveSeries(prisma, req.query.series, { includePrivate: true });
      if (!target) return res.json([]);
      filterSeriesId = target.id;
    }
    res.json(
      seasons
        .filter((s) => !filterSeriesId || bySeries.get(s.id) === filterSeriesId)
        .map((s) => {
          const extra = rawById.get(s.id) || {};
          const seriesId = bySeries.get(s.id) || null;
          const series = seriesId ? seriesById.get(seriesId) : null;
          return {
            ...s,
            seriesId,
            seriesName: series?.name || null,
            seriesSlug: series?.slug || null,
            seriesKind: series?.kind || null,
            teamDropWorst: extra.teamDropWorst == null ? null : Number(extra.teamDropWorst),
            teamDropMode: extra.teamDropMode === "rounds" ? "rounds" : null,
            fastestLapPoints: parseFastestLapPoints(extra.fastestLapPoints),
            // The champion when decided by a rule the points do not express;
            // null = most points wins.
            championDriverId: extra.championDriverId || null,
            isPublic: extra.isPublic == null ? true : !!Number(extra.isPublic),
            isAnnounced: !!Number(extra.isAnnounced ?? 0),
            heroImageUrl: extra.heroImageUrl || null,
            previewLoopUrl: extra.previewLoopUrl || null,
            carImageUrl: extra.carImageUrl || null,
            cardsEnabled: extra.cardsEnabled == null ? true : !!Number(extra.cardsEnabled),
            // Division 2 runs this season (lib/divisions.js).
            division2: !!Number(extra.division2),
          };
        })
    );
  } catch (e) {
    next(e);
  }
});

// Validate the admin-supplied scoring fields and add them to `data`.
// dropWorst: integer 0..10 (0 = every round counts).
// pointsTable: array of non-negative integers for P1..Pn (max 40 entries),
//              or null / [] to fall back to the league default table.
// Returns an error string, or null when everything checked out.
function applyScoringInput(body, data) {
  if (body.dropWorst !== undefined) {
    const n = Number(body.dropWorst);
    if (!Number.isInteger(n) || n < 0 || n > 10) {
      return "dropWorst must be a whole number between 0 and 10";
    }
    data.dropWorst = n;
  }
  if (body.pointsTable !== undefined) {
    const raw = body.pointsTable;
    if (raw === null || (Array.isArray(raw) && raw.length === 0)) {
      data.pointsTable = null; // back to the league default
    } else {
      if (!Array.isArray(raw) || raw.length > 40) {
        return "pointsTable must be a list of up to 40 point values";
      }
      const nums = raw.map(Number);
      if (nums.some((v) => !Number.isInteger(v) || v < 0 || v > 1000)) {
        return "pointsTable may only contain whole numbers from 0 to 1000";
      }
      data.pointsTable = JSON.stringify(nums);
    }
  }
  return null;
}

// teamDropWorst / isPublic live in columns the generated client may not know
// yet, so they're written via raw SQL after the prisma create/update instead of
// through `data`. Returns { error?, teamDropWorst?, isPublic? } where a present
// key means "write this value" (teamDropWorst null = legacy inheritance).
function parseSeasonRawFields(body) {
  const out = {};
  if (body.teamDropWorst !== undefined) {
    const raw = body.teamDropWorst;
    if (raw === null || raw === "") out.teamDropWorst = null; // legacy inheritance
    else {
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > 24) {
        return { error: "Team dropped rounds must be a whole number between 0 and 24, or blank" };
      }
      out.teamDropWorst = n;
    }
  }
  if (body.teamDropMode !== undefined) {
    const m = body.teamDropMode;
    if (m === null || m === "" || m === "results") out.teamDropMode = null; // default: single-driver results
    else if (m === "rounds") out.teamDropMode = "rounds"; // whole team rounds (sheet style)
    else return { error: "teamDropMode must be 'results', 'rounds' or blank" };
  }
  if (body.fastestLapPoints !== undefined) {
    // Bonus for the fastest race lap; blank/null = none.
    const raw = body.fastestLapPoints;
    const n = raw === null || raw === "" ? 0 : Number(raw);
    if (!Number.isInteger(n) || n < 0 || n > 100) {
      return { error: "Fastest lap points must be a whole number between 0 and 100" };
    }
    out.fastestLapPoints = n;
  }
  if (body.championDriverId !== undefined) {
    // A driver id of this season (checked by the route) or null = most points.
    const raw = body.championDriverId;
    if (raw === null || raw === "") out.championDriverId = null;
    else if (typeof raw === "string" && raw.length <= 64) out.championDriverId = raw;
    else return { error: "championDriverId must be a driver id or blank" };
  }
  if (body.isPublic !== undefined) out.isPublic = body.isPublic ? 1 : 0;
  if (body.isAnnounced !== undefined) out.isAnnounced = body.isAnnounced ? 1 : 0;
  if (body.cardsEnabled !== undefined) out.cardsEnabled = body.cardsEnabled ? 1 : 0;
  if (body.division2 !== undefined) out.division2 = body.division2 ? 1 : 0;
  return out;
}

// Apply the raw-SQL season fields to a season id (no-op when none supplied).
async function writeSeasonRawFields(seasonId, raw) {
  if (raw.teamDropWorst !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "teamDropWorst" = ? WHERE "id" = ?`, raw.teamDropWorst, seasonId);
  }
  if (raw.teamDropMode !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "teamDropMode" = ? WHERE "id" = ?`, raw.teamDropMode, seasonId);
  }
  if (raw.fastestLapPoints !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "fastestLapPoints" = ? WHERE "id" = ?`, raw.fastestLapPoints, seasonId);
  }
  if (raw.championDriverId !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "championDriverId" = ? WHERE "id" = ?`, raw.championDriverId, seasonId);
  }
  if (raw.isPublic !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "isPublic" = ? WHERE "id" = ?`, raw.isPublic, seasonId);
    invalidatePrivateSeasonCache();
  }
  if (raw.isAnnounced !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "isAnnounced" = ? WHERE "id" = ?`, raw.isAnnounced, seasonId);
  }
  if (raw.division2 !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "division2" = ? WHERE "id" = ?`, raw.division2, seasonId);
  }
  if (raw.cardsEnabled !== undefined) {
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "cardsEnabled" = ? WHERE "id" = ?`, raw.cardsEnabled, seasonId);
  }
}


// A season number off the wire. Both endpoints take it as free text typed in
// the admin (the season list can renumber a season now, not just the create
// form), and Number("") is 0 while Number("six") is NaN — either would sail
// past the "is it taken?" check and land in the row, where every label built
// from the number reads back as nonsense.
function parseSeasonNumber(value) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1 || n > 999) return null;
  return n;
}

// Season numbers are unique PER SERIES now. The DB enforces it via the
// composite index, but the seriesId is written in a second raw step (the
// generated client doesn't know the column), so check up front for a clean
// error instead of a failed raw UPDATE halfway through.
async function seasonNumberTaken(seriesId, number, exceptSeasonId = null) {
  const rows = await prisma
    .$queryRawUnsafe(
      `SELECT "id" FROM "Season" WHERE "seriesId" = ? AND "number" = ?`,
      seriesId,
      Number(number)
    )
    .catch(() => []);
  return rows.some((r) => r.id !== exceptSeasonId);
}

// POST /api/admin/seasons  { number, name, game?, series?, dropWorst?, pointsTable? }
// `series` (a slug) says which series the season belongs to — default: the
// series the admin is editing / the active one.
router.post("/seasons", async (req, res, next) => {
  try {
    const { number, name, game } = req.body || {};
    if (number === undefined || !name) return res.status(400).json({ error: "number and name required" });
    const n = parseSeasonNumber(number);
    if (n === null) return res.status(400).json({ error: "number must be a whole number between 1 and 999" });
    const series = await resolveSeries(prisma, req.body?.series, { includePrivate: true });
    if (!series) return res.status(400).json({ error: "Unknown series" });
    if (await seasonNumberTaken(series.id, n)) {
      return res.status(409).json({ error: `A season with that number already exists in ${series.name}` });
    }
    const data = { number: n, name, game: game || null };
    // A special event is one race: dropping a competitor's worst rounds would
    // drop the only one there is. Its season counts every round unless the
    // admin says otherwise.
    if (series.kind === "event" && req.body?.dropWorst === undefined) data.dropWorst = 0;
    const scoringError = applyScoringInput(req.body || {}, data);
    if (scoringError) return res.status(400).json({ error: scoringError });
    const raw = parseSeasonRawFields(req.body || {});
    if (raw.error) return res.status(400).json({ error: raw.error });
    const season = await prisma.season.create({ data });
    await setSeasonSeries(prisma, season.id, series.id);
    // New seasons are created PRIVATE by default (hidden until the admin
    // publishes them), unless the request explicitly set isPublic.
    if (raw.isPublic === undefined) raw.isPublic = 0;
    await writeSeasonRawFields(season.id, raw);
    res.status(201).json({ ...season, seriesId: series.id, seriesSlug: series.slug });
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "A season with that number already exists in this series" });
    next(e);
  }
});

// ---------------------------------------------------------------------------
// SEASON AWARDS (lib/seasonAwards.js): the honours the league hands out at the
// end of a season, typed in here and shown in the Hall of Fame and on Home.
// ---------------------------------------------------------------------------

// GET /api/admin/seasons/:id/awards -> the season's awards, in order.
router.get("/seasons/:id/awards", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    const [awards, drivers, teams, races] = await Promise.all([
      readSeasonAwards(prisma, [season.id]),
      prisma.driver.findMany({
        where: { seasonId: season.id },
        select: { id: true, name: true, tier: true, team: { select: { name: true } } },
        orderBy: { name: "asc" },
      }),
      prisma.team.findMany({ where: { seasonId: season.id }, select: { id: true, name: true, tier: true }, orderBy: { name: "asc" } }),
      prisma.race.findMany({
        where: { seasonId: season.id },
        select: { id: true, number: true, track: true, isSpecialEvent: true },
        orderBy: [{ number: "asc" }, { date: "asc" }],
      }),
    ]);
    // What the winner pickers offer: this season's drivers, teams and races.
    res.json({
      awards: awards.get(season.id) || [],
      choices: {
        drivers: drivers.map((d) => ({ id: d.id, name: d.name, tier: d.tier, team: d.team?.name || null })),
        teams: teams.map((t) => ({ id: t.id, name: t.name, tier: t.tier })),
        races: races.map((r) => ({ id: r.id, round: r.number, track: r.track })),
      },
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/awards  { title, kind, winnerId?, winnerText?, note? }
router.post("/seasons/:id/awards", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    const input = sanitizeAwardInput(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    if (!(await checkWinnerInSeason(prisma, season.id, input.value))) {
      return res.status(400).json({ error: "The winner must be from this season" });
    }
    const made = await createAward(prisma, season.id, input.value);
    if (made.error) return res.status(400).json({ error: made.error });
    invalidateSeasonReviewCache();
    res.json({ ok: true, id: made.id });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/seasons/:id/awards/order  { ids: [...] } -> new order.
router.put("/seasons/:id/awards/order", async (req, res, next) => {
  try {
    await reorderAwards(prisma, req.params.id, req.body?.ids);
    invalidateSeasonReviewCache();
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/seasons/:id/awards/:awardId  { title, kind, winnerId?, winnerText?, note? }
router.put("/seasons/:id/awards/:awardId", async (req, res, next) => {
  try {
    if (!isAwardId(req.params.awardId)) return res.status(404).json({ error: "Award not found" });
    const row = await readAwardRow(prisma, req.params.awardId);
    if (!row || row.seasonId !== req.params.id) return res.status(404).json({ error: "Award not found" });
    const input = sanitizeAwardInput(req.body);
    if (input.error) return res.status(400).json({ error: input.error });
    if (!(await checkWinnerInSeason(prisma, row.seasonId, input.value))) {
      return res.status(400).json({ error: "The winner must be from this season" });
    }
    await updateAward(prisma, row.id, input.value);
    invalidateSeasonReviewCache();
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/seasons/:id/awards/:awardId
router.delete("/seasons/:id/awards/:awardId", async (req, res, next) => {
  try {
    if (!isAwardId(req.params.awardId)) return res.status(404).json({ error: "Award not found" });
    const row = await readAwardRow(prisma, req.params.awardId);
    if (!row || row.seasonId !== req.params.id) return res.status(404).json({ error: "Award not found" });
    await deleteAward(prisma, row.id);
    invalidateSeasonReviewCache();
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/seasons/:id  { number?, name?, game?, dropWorst?, pointsTable? }
router.put("/seasons/:id", async (req, res, next) => {
  try {
    const { number, name, game } = req.body || {};
    const data = {};
    if (number !== undefined) {
      const n = parseSeasonNumber(number);
      if (n === null) return res.status(400).json({ error: "number must be a whole number between 1 and 999" });
      data.number = n;
    }
    if (name !== undefined) {
      if (!String(name).trim()) return res.status(400).json({ error: "name cannot be empty" });
      data.name = String(name).trim();
    }
    if (game !== undefined) data.game = game || null;
    const scoringError = applyScoringInput(req.body || {}, data);
    if (scoringError) return res.status(400).json({ error: scoringError });
    const raw = parseSeasonRawFields(req.body || {});
    if (raw.error) return res.status(400).json({ error: raw.error });
    // The champion override must name a driver OF THIS SEASON: the standings
    // move that row to the top, and a foreign id would move nothing.
    if (raw.championDriverId) {
      const champ = await prisma.driver.findFirst({ where: { id: raw.championDriverId, seasonId: req.params.id }, select: { id: true } });
      if (!champ) return res.status(400).json({ error: "The champion must be a driver of this season" });
    }
    if (number !== undefined) {
      // Numbers are unique per series — check against THIS season's series.
      const bySeries = await seasonSeriesMap(prisma);
      const seriesId = bySeries.get(req.params.id) || null;
      if (seriesId && (await seasonNumberTaken(seriesId, data.number, req.params.id))) {
        return res.status(409).json({ error: "A season with that number already exists in this series" });
      }
    }
    const season = await prisma.season.update({ where: { id: req.params.id }, data });
    await writeSeasonRawFields(season.id, raw);
    invalidateSeasonReviewCache();
    res.json(season);
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "A season with that number already exists in this series" });
    if (e.code === "P2025") return res.status(404).json({ error: "Season not found" });
    next(e);
  }
});

// PUT /api/admin/seasons/:id/manual-points  { entries: [{ driverId, adjust, override }] }
// Points the league sets by hand for a season (lib/manualPoints.js): a bonus
// or deduction on top of what the results pay, or a total typed in whole.
// The whole season is saved in one call — the admin edits the table as a table
// — and an entry with both fields blank clears that driver's row again.
router.put("/seasons/:id/manual-points", async (req, res, next) => {
  try {
    const entries = req.body?.entries;
    if (!Array.isArray(entries)) return res.status(400).json({ error: "entries must be a list" });
    if (entries.length > 500) return res.status(400).json({ error: "Too many entries in one save" });
    const season = await prisma.season.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    // Every id must be a driver OF THIS SEASON: the columns sit on the driver
    // row, so a foreign id would quietly rewrite another season's table.
    const own = new Set(
      (await prisma.driver.findMany({ where: { seasonId: season.id }, select: { id: true } })).map((d) => d.id)
    );
    const parsed = [];
    for (const e of entries) {
      if (!own.has(e?.driverId)) {
        return res.status(400).json({ error: "Every entry must name a driver of this season" });
      }
      const p = parseManualPointsEntry(e);
      if (p.error) return res.status(400).json({ error: `${p.error} (${e.driverId})` });
      parsed.push({ driverId: e.driverId, ...p.value });
    }
    for (const p of parsed) {
      await writeManualPoints(prisma, p.driverId, { adjust: p.adjust, override: p.override });
    }
    // The Hall of Fame caches its walk over every season for a few minutes.
    invalidateRecordsCache();
    invalidateCareerCache();
    invalidateSeasonReviewCache();
    invalidateTeamAllTimeCache();
    invalidateTrackStrengthCache();
    res.json({ saved: parsed.length });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/seasons/:id[?force=1] -> remove a season.
// The ACTIVE season can never be deleted. An empty season is removed straight
// away. A season that still holds teams/drivers/races requires the explicit
// force flag (the UI asks the admin to type the season's name first) — then
// everything belonging to it is removed, right after an automatic DB backup.
// If the backup fails, the deletion is aborted.
router.delete("/seasons/:id", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({
      where: { id: req.params.id },
      include: { _count: { select: { teams: true, drivers: true, races: true } } },
    });
    if (!season) return res.status(404).json({ error: "Season not found" });
    if (season.isActive) return res.status(409).json({ error: "The active season cannot be deleted" });

    const { teams, drivers, races } = season._count;
    const hasContent = teams > 0 || drivers > 0 || races > 0;
    if (hasContent && !req.query.force) {
      return res.status(409).json({
        error: `${season.name} still holds ${teams} team(s), ${drivers} driver(s) and ${races} race(s). Deleting removes ALL of it.`,
        needsConfirm: true,
      });
    }

    if (hasContent) {
      // Safety net first: this wipes real data.
      await createBackup(prisma, `before-delete-${season.name}`);
      // The person links of this season's drivers, first and outside the
      // transaction: PersonLink is a raw table with no foreign key, so nothing
      // takes its rows away when the driver rows go, and what stays behind is a
      // note saying "this entry is the same human as that one" about an entry
      // that no longer exists. Harmless to read (the id resolves to nothing),
      // but driver ids are derived from the name, so a later season that
      // rebuilds `takoda_s1` would silently inherit the dead note. The
      // single-driver and bulk deletes already do this; only this one did not.
      const doomed = await prisma.driver.findMany({
        where: { seasonId: season.id },
        select: { id: true },
      });
      if (doomed.length) {
        const ph = doomed.map(() => "?").join(",");
        await prisma
          .$executeRawUnsafe(`DELETE FROM "PersonLink" WHERE "driverId" IN (${ph})`, ...doomed.map((d) => d.id))
          .catch(() => {});
      }
      await prisma.$transaction([
        // Races first: results, constructor scores, RSVPs and seat offers
        // (with their interests) cascade off them.
        prisma.race.deleteMany({ where: { seasonId: season.id } }),
        prisma.driver.deleteMany({ where: { seasonId: season.id } }),
        prisma.team.deleteMany({ where: { seasonId: season.id } }),
        prisma.season.delete({ where: { id: season.id } }),
      ]);
    } else {
      await prisma.season.delete({ where: { id: season.id } });
    }
    // Its awards go with it (lib/seasonAwards.js).
    await prisma.$executeRawUnsafe(`DELETE FROM "SeasonAward" WHERE "seasonId" = ?`, season.id).catch(() => {});
    res.json({ ok: true, deleted: { teams, drivers, races } });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/activate -> make this the active (public
// default) season OF ITS SERIES. The invariant is "max. one active season per
// series" — activating the GT series' season never deactivates the F1 one.
router.post("/seasons/:id/activate", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    const bySeries = await seasonSeriesMap(prisma);
    const seriesId = bySeries.get(season.id) || null;
    if (seriesId) {
      await prisma.$executeRawUnsafe(
        `UPDATE "Season" SET "isActive" = 0 WHERE "seriesId" = ? AND "id" != ?`,
        seriesId,
        season.id
      );
    } else {
      // Unmigrated row (no series yet): fall back to the old global behaviour.
      await prisma.season.updateMany({ where: { id: { not: season.id } }, data: { isActive: false } });
    }
    await prisma.season.update({ where: { id: season.id }, data: { isActive: true } });
    // An active season is always public — publishing it is the whole point.
    await prisma.$executeRawUnsafe(`UPDATE "Season" SET "isPublic" = 1 WHERE "id" = ?`, season.id);
    invalidatePrivateSeasonCache();
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/clone-teams  { fromSeasonId }
// Copies the teams of another season into this one as a starting point. New team
// ids are suffixed with the target season number to keep them globally unique.
router.post("/seasons/:id/clone-teams", async (req, res, next) => {
  try {
    const { fromSeasonId } = req.body || {};
    const target = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    if (!fromSeasonId) return res.status(400).json({ error: "fromSeasonId required" });
    const sourceTeams = await prisma.team.findMany({ where: { seasonId: fromSeasonId } });
    if (sourceTeams.length === 0) return res.status(400).json({ error: "Source season has no teams" });

    // Copied already = the same name in the same tier in this season. A taken
    // id is not that (season numbers repeat across series): it gets a free one.
    const have = await prisma.team.findMany({ where: { seasonId: target.id } });
    const sameTeam = (a, b) => a.tier === b.tier && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
    let created = 0;
    for (const t of sourceTeams) {
      if (have.some((x) => sameTeam(x, t))) continue;
      const id = await uniqueTeamId(prisma, teamCopyId(t.id, t.tier, target.number));
      const row = await prisma.team.create({
        data: { id, name: t.name, tier: t.tier, color: t.color, logoUrl: t.logoUrl, seasonId: target.id },
      });
      have.push(row);
      created++;
    }
    res.json({ ok: true, created });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/clone-roster  { fromSeasonId }
// Copies teams AND drivers of another season into this one — the one-click
// starting point for a new season. Ids get a season suffix to stay globally
// unique; drivers keep name/discord/country/photo but start with a clean
// season (no results). Safe to re-run: existing ids are skipped.
router.post("/seasons/:id/clone-roster", async (req, res, next) => {
  try {
    const { fromSeasonId } = req.body || {};
    const target = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    if (!fromSeasonId) return res.status(400).json({ error: "fromSeasonId required" });
    if (fromSeasonId === target.id) return res.status(400).json({ error: "Source and target season are the same" });
    const [sourceTeams, sourceDrivers] = await Promise.all([
      prisma.team.findMany({ where: { seasonId: fromSeasonId } }),
      prisma.driver.findMany({ where: { seasonId: fromSeasonId } }),
    ]);
    if (sourceTeams.length === 0) return res.status(400).json({ error: "Source season has no teams" });

    const suffix = `_s${target.number}`;
    let teamsCreated = 0;
    const teamIdMap = new Map(); // old id -> new id
    // Copied already = the same name in the same tier in this season, and its
    // drivers go there. A taken id is not that (season numbers repeat across
    // series, so `ferrari_s9` may be another series' team): a free one instead.
    const have = await prisma.team.findMany({ where: { seasonId: target.id } });
    const sameTeam = (a, b) => a.tier === b.tier && a.name.trim().toLowerCase() === b.name.trim().toLowerCase();
    for (const t of sourceTeams) {
      const there = have.find((x) => sameTeam(x, t));
      if (there) {
        teamIdMap.set(t.id, there.id);
        continue;
      }
      const id = await uniqueTeamId(prisma, teamCopyId(t.id, t.tier, target.number));
      const row = await prisma.team.create({
        data: { id, name: t.name, tier: t.tier, color: t.color, logoUrl: t.logoUrl, seasonId: target.id },
      });
      have.push(row);
      teamIdMap.set(t.id, id);
      teamsCreated++;
    }

    let driversCreated = 0;
    // Steam ids ride along (raw column, read the way the rest of this file does).
    // Without them the cloned roster starts every season blind: the result
    // import would fall back to matching display names until it re-captured a
    // GUID per driver, which is exactly what the id is meant to avoid. No
    // collision is possible, the target season is empty and the source already
    // holds at most one row per id.
    await attachSteamIds(sourceDrivers);
    for (const d of sourceDrivers) {
      const newId = `${d.id}${suffix}`;
      const newTeamId = teamIdMap.get(d.teamId);
      if (!newTeamId) continue; // driver of a team that wasn't cloned
      const exists = await prisma.driver.findUnique({ where: { id: newId } });
      if (exists) continue;
      await prisma.driver.create({
        data: {
          id: newId,
          name: d.name,
          discordName: d.discordName,
          teamId: newTeamId,
          tier: d.tier,
          isActive: d.isActive,
          seasonId: target.id,
          // Identity travels with the person; per-season stats start fresh.
          country: d.country,
          photoUrl: d.photoUrl,
          discordAvatar: d.discordAvatar,
          bio: d.bio,
          number: d.number,
          socials: d.socials,
        },
      });
      if (d.steamId) {
        await prisma
          .$executeRawUnsafe(`UPDATE "Driver" SET "steamId" = ? WHERE "id" = ?`, d.steamId, newId)
          .catch(() => {});
      }
      // Same person as the source row, as clone-drivers links it: careers,
      // the login's season hand-over and the token payouts go by these links.
      await dbLinkDrivers(prisma, [d.id, newId]).catch(() => {});
      driversCreated++;
    }
    res.json({ ok: true, teamsCreated, driversCreated });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/seasons/:id/carry-over?from=<seasonId>
// The wizard's "who comes back?" list: the source season's people per team,
// with seat, starts and a default tick (lib/seasonCarryOver.js).
router.get("/seasons/:id/carry-over", async (req, res, next) => {
  try {
    const fromSeasonId = String(req.query.from || "");
    const target = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    if (!fromSeasonId) return res.status(400).json({ error: "from required" });
    if (fromSeasonId === target.id) return res.status(400).json({ error: "Source and target season are the same" });
    const source = await prisma.season.findUnique({ where: { id: fromSeasonId } });
    if (!source) return res.status(404).json({ error: "Source season not found" });
    res.json(await readCarryOver(prisma, { fromSeasonId, target }));
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/carry-over/teams
//   { fromSeasonId, teams: [{ sourceId, tier }], newTeams: [{ name, tier, color }], division2 }
// The wizard's teams step: which of last season's teams carry on and in which
// division, which teams are new, and whether the season runs Division 2. The
// Reserve pool comes along by itself (lib/seasonCarryOver.js).
router.post("/seasons/:id/carry-over/teams", async (req, res, next) => {
  try {
    const { fromSeasonId } = req.body || {};
    const target = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    if (fromSeasonId && fromSeasonId === target.id) return res.status(400).json({ error: "Source and target season are the same" });
    const plan = parseTeamPlan(req.body);
    if (plan.error) return res.status(400).json({ error: plan.error });
    if (!plan.teams.length && !plan.newTeams.length) return res.status(400).json({ error: "Pick at least one team" });
    res.json({ ok: true, ...(await commitTeamPlan(prisma, { target, fromSeasonId: fromSeasonId || null, plan })) });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/carry-over  { fromSeasonId, picks: [{ driverId, to: "team" | "reserve" }] }
// Copies the teams as clone-roster does, then only the picked people, each
// person-linked to the row they came from. Safe to re-run.
router.post("/seasons/:id/carry-over", async (req, res, next) => {
  try {
    const { fromSeasonId } = req.body || {};
    const target = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    if (!fromSeasonId) return res.status(400).json({ error: "fromSeasonId required" });
    if (fromSeasonId === target.id) return res.status(400).json({ error: "Source and target season are the same" });
    const teamCount = await prisma.team.count({ where: { seasonId: fromSeasonId } });
    if (!teamCount) return res.status(400).json({ error: "Source season has no teams" });
    const picks = parsePicks(req.body?.picks);
    res.json({ ok: true, ...(await commitCarryOver(prisma, { target, fromSeasonId, picks })) });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/clone-drivers  { fromSeasonId, toReservePool?, onlyActive? }
// Copies only the DRIVERS of another season into this one, into the teams that
// are already here.
//
// The other two copy buttons both bring the teams along, which is right for a
// season that is still an empty page. It is wrong for the usual case: the grid
// has been rebuilt, the entry list has not, and cloning the whole roster would
// put last season's teams next to the ones just entered by hand. So this one
// never creates a team. Each driver goes to the team of the SAME NAME in this
// season (ids are per-season, names are what travel), the Reserve pool takes
// whoever sat in the source's Reserve pool, and anybody whose team does not
// exist here is left alone and named in the reply — a driver quietly filed
// under the wrong badge is worse than one the admin still has to place.
//
// Person-linked to the row it was copied from, so career, login and @mentions
// follow. Safe to re-run: somebody already on this season's roster (by person
// link or by name) is skipped rather than duplicated.
router.post("/seasons/:id/clone-drivers", async (req, res, next) => {
  try {
    const { fromSeasonId } = req.body || {};
    // Everybody straight into the Reserve pool instead of into same-named teams.
    // That is what a season with no grid yet needs: the question "who is racing"
    // comes before "for whom", and answering it should not wait on the teams
    // being invented. It also crosses series, where team names mean nothing to
    // each other anyway.
    const toPool = !!req.body?.toReservePool;
    // Only the drivers still racing in the source: a special event invites the
    // league as it is today, not everybody who ever held a seat there.
    const onlyActive = !!req.body?.onlyActive;
    const target = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    if (!fromSeasonId) return res.status(400).json({ error: "fromSeasonId required" });
    if (fromSeasonId === target.id) return res.status(400).json({ error: "Source and target season are the same" });

    const [sourceDrivers, targetTeams, present, persons] = await Promise.all([
      prisma.driver.findMany({
        where: { seasonId: fromSeasonId, ...(onlyActive ? { isActive: true } : {}) },
        include: { team: true },
      }),
      prisma.team.findMany({ where: { seasonId: target.id } }),
      prisma.driver.findMany({ where: { seasonId: target.id }, select: { id: true, name: true } }),
      getPersonGroups(prisma),
    ]);
    if (!sourceDrivers.length) return res.status(400).json({ error: "Source season has no drivers" });
    if (!toPool && !targetTeams.some((t) => t.tier !== 0)) {
      return res.status(400).json({
        error: "This season has no teams yet. Copy the teams first (or add them), then copy the drivers into them.",
      });
    }

    const norm = (v) =>
      String(v || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");
    // By name AND division: a season with Division 2 has a team of the same
    // name in each, and a Division 1 driver must not land in the Division 2 one.
    const divOf = (t) => (t?.tier === 3 ? 2 : 1);
    const teamByName = new Map(targetTeams.filter((t) => t.tier !== 0).map((t) => [`${norm(t.name)}|${divOf(t)}`, t]));
    // Who is on this season's roster already, by person and by name — the same
    // two tests the single-driver import uses, so both agree about "already here".
    const takenNames = new Set(present.map((d) => norm(d.name)));
    const takenPersons = new Set(present.map((d) => persons.byDriver.get(d.id)).filter(Boolean));

    await attachSteamIds(sourceDrivers);
    let pool = targetTeams.find((t) => t.tier === 0) || null;
    const created = [];
    const skipped = [];
    for (const d of sourceDrivers) {
      const personId = persons.byDriver.get(d.id) || null;
      if ((personId && takenPersons.has(personId)) || takenNames.has(norm(d.name))) {
        skipped.push({ name: d.name, reason: "already on this season's roster" });
        continue;
      }
      let team;
      if (toPool || d.team?.tier === 0) {
        // The source's reserves stay reserves. Creating the pool on demand is
        // the one exception to "never creates a team": it is not a competitor,
        // it is where a season keeps the people without a seat.
        pool = pool || (await ensureReservePool(prisma, target.id));
        team = pool;
      } else {
        team = teamByName.get(`${norm(d.team?.name)}|${divOf(d.team)}`);
      }
      if (!team) {
        skipped.push({ name: d.name, reason: `no team called "${d.team?.name || "?"}" in this season` });
        continue;
      }

      let id = `${d.id.replace(/_s\d+$/, "")}_s${target.number}`;
      if (await prisma.driver.findUnique({ where: { id } })) id = await uniqueDriverId(d.name);
      await prisma.driver.create({
        data: {
          id,
          name: d.name,
          discordName: d.discordName,
          teamId: team.id,
          tier: team.tier,
          isActive: d.isActive,
          seasonId: target.id,
          // Identity travels with the person; the season starts with no results.
          // The Discord id stays behind on purpose (unique site-wide) — the
          // person link below is what makes the login reach this row.
          country: d.country,
          photoUrl: d.photoUrl,
          discordAvatar: d.discordAvatar,
          bio: d.bio,
          number: d.number,
          socials: d.socials,
        },
      });
      // Raw column (ensureAppSchema), written after the create like everywhere
      // else. Without it the first import of the season matches names again.
      if (d.steamId) {
        await prisma
          .$executeRawUnsafe(`UPDATE "Driver" SET "steamId" = ? WHERE "id" = ?`, d.steamId, id)
          .catch(() => {});
      }
      await dbLinkDrivers(prisma, [d.id, id]).catch(() => {});
      takenNames.add(norm(d.name));
      if (personId) takenPersons.add(personId);
      created.push({ name: d.name, teamName: team.name });
    }
    res.json({ created: created.length, drivers: created, skipped });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/hero  (multipart: file=<image>)
// Uploads (or replaces) the season's Home/Welcome main-card photo. Works
// without file-system access (Railway has none), unlike the static
// /heroes/s<number>.jpg drop-in convention it overrides for seasons that use it.
router.post("/seasons/:id/hero", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG or WEBP)" });
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) return res.status(404).json({ error: "Season not found" });

    mkdirSync(SEASONS_DIR, { recursive: true });
    const filename = `${season.id}${ext}`;
    const dest = safeUploadPath(SEASONS_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This season's id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    // Cache-bust the URL so an updated photo shows immediately.
    const heroImageUrl = `/api/uploads/seasons/${filename}?v=${Date.now()}`;
    await writeSeasonHero(prisma, season.id, heroImageUrl);
    res.json({ ok: true, heroImageUrl });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/seasons/:id/hero -> clear the override (falls back to the
// static /heroes/s<number>.jpg drop-in convention, then /hero.jpg).
router.delete("/seasons/:id/hero", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    await writeSeasonHero(prisma, season.id, null);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/preview-loop  (multipart: file=<mp4|webm>)
// The season's preview loop: a short film the "coming soon" main card plays
// muted, over and over, from the moment the season is previewed until its
// first result is in. Streams to disk like the series' films (same size
// limit, same temporary name), then moves into the seasons folder.
router.post("/seasons/:id/preview-loop", takePromoVideo, async (req, res, next) => {
  const tmp = req.file?.path;
  const dropTmp = () => {
    try {
      if (tmp && existsSync(tmp)) unlinkSync(tmp);
    } catch {
      /* best effort */
    }
  };
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = PROMO_VIDEO_EXT[req.file.mimetype];
    if (!ext) {
      dropTmp();
      return res.status(400).json({ error: "Unsupported video type (use MP4 or WebM)" });
    }
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) {
      dropTmp();
      return res.status(404).json({ error: "Season not found" });
    }
    mkdirSync(SEASONS_DIR, { recursive: true });
    const filename = `${season.id}-loop${ext}`;
    const dest = safeUploadPath(SEASONS_DIR, filename);
    if (!dest) {
      dropTmp();
      return res.status(400).json({ error: "This season's id can't be used as a file name" });
    }
    renameSync(tmp, dest);
    for (const other of Object.values(PROMO_VIDEO_EXT)) {
      if (other === ext) continue;
      const old = safeUploadPath(SEASONS_DIR, `${season.id}-loop${other}`);
      if (old && existsSync(old)) unlinkSync(old);
    }
    const previewLoopUrl = `/api/uploads/seasons/${filename}?v=${Date.now()}`;
    await writeSeasonPreviewLoop(prisma, season.id, previewLoopUrl);
    res.json({ ok: true, previewLoopUrl });
  } catch (e) {
    dropTmp();
    next(e);
  }
});

// DELETE /api/admin/seasons/:id/preview-loop -> the card shows its photo again.
router.delete("/seasons/:id/preview-loop", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    for (const ext of Object.values(PROMO_VIDEO_EXT)) {
      const file = safeUploadPath(SEASONS_DIR, `${season.id}-loop${ext}`);
      if (file && existsSync(file)) unlinkSync(file);
    }
    await writeSeasonPreviewLoop(prisma, season.id, null);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/seasons/:id/car  (multipart: file=<image>)
// Uploads (or replaces) the season's car image, shown in the "coming soon"
// hero panel. Same mechanics as the hero photo above.
router.post("/seasons/:id/car", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG or WEBP)" });
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) return res.status(404).json({ error: "Season not found" });

    mkdirSync(SEASONS_DIR, { recursive: true });
    const filename = `${season.id}-car${ext}`;
    const dest = safeUploadPath(SEASONS_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This season's id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    const carImageUrl = `/api/uploads/seasons/${filename}?v=${Date.now()}`;
    await writeSeasonCar(prisma, season.id, carImageUrl);
    res.json({ ok: true, carImageUrl });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/seasons/:id/car -> clear the override (falls back to the
// static /cars/s<number>.jpg convention; without that the panel just stays away).
router.delete("/seasons/:id/car", async (req, res, next) => {
  try {
    const season = await prisma.season.findUnique({ where: { id: req.params.id } });
    if (!season) return res.status(404).json({ error: "Season not found" });
    await writeSeasonCar(prisma, season.id, null);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// TEAMS
// ---------------------------------------------------------------------------
// POST /api/admin/teams  { id, name, tier, color, seasonId? }
// GET /api/admin/teams/library?q=&seasonId=   -> teams from EVERY OTHER season
// Building next season's grid meant retyping each team by hand (name, a
// hand-invented unique id, tier, colour) and re-uploading its logo, for teams
// that already exist in the archive with all of that filled in. Cloning a whole
// season is the other extreme and drags along teams that are not coming back.
// This is the middle: search what the league has ever run and take the ones you
// want. Newest seasons first, and a team whose NAME is already on the target
// season is marked so it can be greyed out rather than imported twice.
router.get("/teams/library", async (req, res, next) => {
  try {
    const q = String(req.query.q || "").trim().toLowerCase();
    const targetSeasonId =
      req.query.seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.query.series }));
    const target = await prisma.season.findUnique({ where: { id: targetSeasonId } });
    // Same series only: a team from another championship is not a suggestion,
    // it is a mistake waiting to happen.
    const seasons = await prisma.season.findMany({
      where: { seriesId: target?.seriesId ?? null },
      orderBy: { number: "desc" },
    });
    const seasonById = new Map(seasons.map((s) => [s.id, s]));
    const numberOf = new Map(seasons.map((s) => [s.id, s.number]));
    // This season's own teams are in too: Division 2 often wants the Division 1
    // team of the same season (Porsche with this year's logo). One entry per
    // team name, newest copy first, with `here` per division (lib/teamLibrary.js).
    const teams = await prisma.team.findMany({ where: { seasonId: { in: seasons.map((s) => s.id) } } });
    const rows = libraryEntries(teams, numberOf, targetSeasonId, q).map((r) => ({
      ...r,
      seasonName: seasonById.get(r.seasonId)?.name ?? null,
      // Older clients read this: the name is taken in the team's own division.
      alreadyHere: r.here[r.tier === DIV2_TIER ? 2 : 1],
    }));
    res.json(rows);
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/team-links?series=   -> { links, names, suggestions }
// PUT /api/admin/team-links  { links: [{ from, to }] }
// "Volvo Racing is the same team as Volvo": joins a renamed team's seasons up
// on its team page (lib/teamLineage.js). The links are global; `names` and
// `suggestions` come from the series being edited, to pick from.
router.get("/team-links", async (req, res, next) => {
  try {
    const seasonId = await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.query.series });
    const season = seasonId ? await prisma.season.findUnique({ where: { id: seasonId } }) : null;
    const [links, teams] = await Promise.all([
      readTeamLinks(prisma),
      prisma.team.findMany({ where: { season: { seriesId: season?.seriesId ?? null } }, select: { name: true } }),
    ]);
    const names = [...new Set(teams.map((t) => t.name.trim()))].sort((a, b) => a.localeCompare(b));
    res.json({ links, names, suggestions: suggestTeamLinks(names, linkMap(links)) });
  } catch (e) {
    next(e);
  }
});

router.put("/team-links", async (req, res, next) => {
  try {
    const out = cleanTeamLinks(req.body?.links);
    if (out.error) return res.status(400).json({ error: out.error });
    const links = await writeTeamLinks(prisma, out.links);
    invalidateTeamAllTimeCache();
    invalidateRecordsCache();
    res.json({ links });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/teams/import  { fromTeamId, seasonId? }
// Copies ONE archived team into the season being edited, keeping its name, tier,
// colour and logo. The new id gets the target season's suffix so ids stay unique
// across seasons (same convention as clone-teams).
router.post("/teams/import", async (req, res, next) => {
  try {
    const { fromTeamId, seasonId, division } = req.body || {};
    if (!fromTeamId) return res.status(400).json({ error: "fromTeamId required" });
    const targetSeasonId =
      seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.body?.series }));
    const target = await prisma.season.findUnique({ where: { id: targetSeasonId } });
    if (!target) return res.status(404).json({ error: "Target season not found" });
    const source = await prisma.team.findUnique({ where: { id: fromTeamId } });
    if (!source) return res.status(404).json({ error: "Team not found" });

    // Which division the copy races in: the one asked for, else the source's.
    // Into Division 2 = tier 3; into Division 1 keeps the source's tier, and a
    // Division 2 team moving up starts in Tier 2.
    const sourceDiv = source.tier === DIV2_TIER ? 2 : 1;
    const div = Number(division) === 2 ? 2 : Number(division) === 1 ? 1 : sourceDiv;
    const tier = div === 2 ? DIV2_TIER : source.tier === 1 || source.tier === 2 ? source.tier : 2;

    // Division 1 and Division 2 each have their own McLaren, so a name is only
    // taken within the same division. Spelling aside ("Red Bull" / "RedBull").
    // This also stops a team being copied onto itself.
    const squashName = (n) => String(n || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const clash = (await prisma.team.findMany({ where: { seasonId: targetSeasonId } })).find(
      (t) => t.tier !== 0 && squashName(t.name) === squashName(source.name) && (t.tier === DIV2_TIER ? 2 : 1) === div
    );
    if (clash) {
      return res.status(409).json({
        error: `${source.name} is already in this season${div === 2 ? " (Division 2)" : ""}`,
      });
    }

    // Strip what earlier copies added (season, Division 2 mark) before adding
    // this season, so a team travelling S6 -> S7 -> S8 does not end up as
    // "mclaren_s7_s8".
    const newId = await uniqueTeamId(prisma, teamCopyId(source.id, tier, target.number));
    const team = await prisma.team.create({
      data: {
        id: newId,
        name: source.name,
        tier,
        color: source.color,
        logoUrl: source.logoUrl,
        seasonId: targetSeasonId,
      },
    });
    res.status(201).json(team);
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "Team id already exists" });
    next(e);
  }
});

// Every team of the series `seasonId` belongs to, with season numbers and the
// admin's team links: what a name is looked up in for its logo.
async function seriesTeamsOf(seasonId) {
  const season = seasonId ? await prisma.season.findUnique({ where: { id: seasonId } }) : null;
  if (!season) return { teams: [], numberOf: new Map(), links: undefined };
  const seasons = await prisma.season.findMany({ where: { seriesId: season.seriesId ?? null } });
  const [teams, links] = await Promise.all([
    prisma.team.findMany({ where: { seasonId: { in: seasons.map((s) => s.id) } } }),
    readTeamLinks(prisma).then(linkMap).catch(() => undefined),
  ]);
  return { teams, numberOf: new Map(seasons.map((s) => [s.id, s.number])), links };
}

// Give `team` the logo (and, while it is plain grey, the colour) of the
// league's newest team of the same name. Returns the updated row and where the
// logo came from, or the team as it was when no team of that name has one.
async function takeLogoByName(team) {
  if (!team || team.tier === 0) return { team, from: null };
  const { teams, numberOf, links } = await seriesTeamsOf(team.seasonId);
  const source = logoSourceFor(teams, numberOf, team.name, { excludeId: team.id, links });
  const patch = logoPatch(team, source);
  if (!patch) return { team, from: null };
  const updated = await prisma.team.update({ where: { id: team.id }, data: patch });
  return { team: updated, from: { id: source.id, name: source.name, seasonNumber: numberOf.get(source.seasonId) ?? null } };
}

router.post("/teams", async (req, res, next) => {
  try {
    const { name, tier, color, seasonId } = req.body || {};
    let id = String(req.body?.id || "").trim();
    if (!name || tier === undefined || !color) {
      return res.status(400).json({ error: "name, tier, color required" });
    }
    if (![0, 1, 2, DIV2_TIER].includes(Number(tier))) {
      return res.status(400).json({ error: "Tier must be 0 (Reserve), 1, 2 or 3 (Division 2)" });
    }
    // The id becomes the logo's file name later on, so keep it to plain
    // characters. Every existing team already fits this.
    if (id && !isSafeId(id)) {
      return res.status(400).json({ error: "Team id may only contain letters, digits, - and _" });
    }
    const targetSeasonId =
      seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.body?.series }));
    const target = await prisma.season.findUnique({ where: { id: targetSeasonId } });
    // No id typed: made from the name like every copy is (`porsche_d2_s9`).
    if (!id) id = await freshTeamId(prisma, name, Number(tier), target?.number ?? 0);
    const created = await prisma.team.create({
      data: { id, name: String(name).trim(), tier: Number(tier), color, seasonId: targetSeasonId },
    });
    // A team the league has run before arrives with its logo.
    const { team, from } = await takeLogoByName(created);
    res.status(201).json({ ...team, logoFrom: from });
  } catch (e) {
    if (e.code === "P2002") return res.status(409).json({ error: "Team id already exists" });
    next(e);
  }
});

// PUT /api/admin/teams/:id  { name?, tier?, color?, logoUrl? }
router.put("/teams/:id", async (req, res, next) => {
  try {
    const { name, tier, color, logoUrl } = req.body || {};
    const data = {};
    if (name !== undefined) {
      data.name = String(name).trim();
      if (!data.name) return res.status(400).json({ error: "A team needs a name" });
    }
    if (tier !== undefined) {
      data.tier = Number(tier);
      if (![0, 1, 2, DIV2_TIER].includes(data.tier)) return res.status(400).json({ error: "Tier must be 0 (Reserve), 1, 2 or 3 (Division 2)" });
    }
    if (color !== undefined) data.color = color;
    if (logoUrl !== undefined) data.logoUrl = logoUrl || null;
    // Driver.tier is a copy of the team's (every move sets it from the team),
    // and the standings read the driver's: a retiered team takes its drivers
    // along, or they stay listed in the old tier's table.
    const before = data.name !== undefined ? await prisma.team.findUnique({ where: { id: req.params.id } }) : null;
    const [saved] = await prisma.$transaction([
      prisma.team.update({ where: { id: req.params.id }, data }),
      ...(data.tier !== undefined
        ? [prisma.driver.updateMany({ where: { teamId: req.params.id }, data: { tier: data.tier } })]
        : []),
    ]);
    // Renamed to a team the league knows ("Porsche"): it takes that team's
    // logo, unless it has a logo uploaded for it alone, or the same request
    // sets one.
    let team = saved;
    let logoFrom = null;
    if (before && before.name !== saved.name && logoUrl === undefined && !hasOwnLogo(saved)) {
      ({ team, from: logoFrom } = await takeLogoByName(saved));
    }
    res.json({ ...team, logoFrom });
  } catch (e) {
    if (e.code === "P2025") return res.status(404).json({ error: "Team not found" });
    next(e);
  }
});

// GET  /api/admin/teams/logo-matches?seasonId=  -> [{ teamId, name, from }]
// POST /api/admin/teams/fill-logos { seasonId }  -> { filled: [...] }
// Teams of the season without a logo whose name another team of the league
// has one for: the Division 2 copies typed in by hand, mostly. The list is
// what the Teams tab offers; the POST takes them all in one go.
async function logoMatches(seasonId) {
  const { teams, numberOf, links } = await seriesTeamsOf(seasonId);
  const out = [];
  for (const t of teams) {
    if (t.seasonId !== seasonId || t.tier === 0 || t.logoUrl) continue;
    const source = logoSourceFor(teams, numberOf, t.name, { excludeId: t.id, links });
    if (source) out.push({ team: t, source, seasonNumber: numberOf.get(source.seasonId) ?? null });
  }
  return out;
}

router.get("/teams/logo-matches", async (req, res, next) => {
  try {
    const seasonId =
      req.query.seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.query.series }));
    const list = await logoMatches(seasonId);
    res.json(
      list.map(({ team, source, seasonNumber }) => ({
        teamId: team.id,
        name: team.name,
        tier: team.tier,
        from: { id: source.id, name: source.name, seasonNumber, logoUrl: source.logoUrl },
      }))
    );
  } catch (e) {
    next(e);
  }
});

router.post("/teams/fill-logos", async (req, res, next) => {
  try {
    const seasonId =
      req.body?.seasonId || (await resolveSeasonId(prisma, undefined, { includePrivate: true, series: req.body?.series }));
    const list = await logoMatches(seasonId);
    const filled = [];
    for (const { team, source } of list) {
      const patch = logoPatch(team, source);
      if (!patch) continue;
      await prisma.team.update({ where: { id: team.id }, data: patch });
      filled.push({ teamId: team.id, name: team.name, from: source.name });
    }
    res.json({ filled });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/teams/:id/logo  (multipart: file=<image>)
// Saves the image into the public teams folder and stores its path on the team.
router.post("/teams/:id/logo", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or SVG)" });
    if (refusedBrokenImage(req, res, `team logo ${req.params.id}`)) return;
    const team = await prisma.team.findUnique({ where: { id: req.params.id } });
    if (!team) return res.status(404).json({ error: "Team not found" });

    mkdirSync(TEAMS_DIR, { recursive: true });
    const filename = `${team.id}${ext}`;
    const dest = safeUploadPath(TEAMS_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This team's id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    // Cache-bust the URL so an updated logo shows immediately.
    const logoUrl = `/api/uploads/teams/${filename}?v=${Date.now()}`;
    await prisma.team.update({ where: { id: team.id }, data: { logoUrl } });
    res.json({ ok: true, logoUrl });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// TEAM ART — the car and the wide wordmark the result graphic draws with.
// See lib/teamArt.js for why this is a Setting blob and not two more columns.
// ---------------------------------------------------------------------------

// GET /api/admin/team-art -> { "<teamId>": { car, mark, badge } }
router.get("/team-art", async (req, res, next) => {
  try {
    res.json(await readTeamArt(prisma));
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/team-art/:id/:kind   (multipart: file=<image>)
// DELETE /api/admin/team-art/:id/:kind
router.post("/team-art/:id/:kind", upload.single("file"), async (req, res, next) => {
  try {
    const { id, kind } = req.params;
    if (!ART_KINDS.includes(kind)) return res.status(400).json({ error: "Unknown art kind" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or SVG)" });
    // A picture that only half arrived is stored happily by everything below
    // and drawn with its bottom missing by everything above.
    if (refusedBrokenImage(req, res, `team art ${id}/${kind}`)) return;
    const team = await prisma.team.findUnique({ where: { id } });
    if (!team) return res.status(404).json({ error: "Team not found" });

    mkdirSync(TEAM_ART_DIR, { recursive: true });
    const filename = `${team.id}-${kind}${ext}`;
    const dest = safeUploadPath(TEAM_ART_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This team's id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    // Cache-bust, so replacing a car shows the new one straight away. The
    // graphic reads these through a canvas, where a stale cached image would
    // otherwise survive until the browser felt like letting go of it.
    const url = `/api/uploads/team-art/${filename}?v=${Date.now()}`;
    res.json({ ok: true, art: await writeTeamArt(prisma, team.id, kind, url) });
  } catch (e) {
    next(e);
  }
});

router.delete("/team-art/:id/:kind", async (req, res, next) => {
  try {
    const { id, kind } = req.params;
    if (!ART_KINDS.includes(kind)) return res.status(400).json({ error: "Unknown art kind" });
    // The file is left on disk: the Health tab's clean-up already lists unused
    // uploads, and deleting here would race a graphic still being drawn.
    res.json({ ok: true, art: await writeTeamArt(prisma, id, kind, null) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/team-art/:id/country { country: "de" | "" }
// The flag a team flies on the constructors poster. Teams have no nationality
// of their own in the database, so it is kept with their pictures.
router.put("/team-art/:id/country", async (req, res, next) => {
  try {
    res.json({ ok: true, art: await writeTeamCountry(prisma, req.params.id, req.body?.country) });
  } catch (e) {
    next(e);
  }
});

// How those cars are cropped in the podium tiles. One setting for all three,
// read by the poster and written by the sliders beside the preview, plus the
// framings that were worth keeping. The PUT patches, so the sliders and the
// preset list can each save their own half without erasing the other.
// GET /api/admin/poster-framing -> { zoom, x, y, presets: [{ name, zoom, x, y }] }
// PUT /api/admin/poster-framing   { zoom?, x?, y?, presets? }
router.get("/poster-framing", async (req, res, next) => {
  try {
    res.json(await readCarFraming(prisma));
  } catch (e) {
    next(e);
  }
});

router.put("/poster-framing", async (req, res, next) => {
  try {
    res.json(await writeCarFraming(prisma, req.body));
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// TRACK INFO — admin-editable fun facts + custom map image per circuit, layered
// on top of the computed track history (routes/tracks.js).
// ---------------------------------------------------------------------------
router.get("/tracks/:key/info", async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    const [info, countries] = await Promise.all([readTrackInfo(prisma, key), readTrackCountries(prisma)]);
    // Effective flag country: admin-stored code on the races, else the static
    // circuit table. countrySource tells the UI whether it's an override.
    // The circuit's types as the site applies them: the admin's pick, else
    // the default reading of a circuit it knows (lib/trackProfile.js).
    const eff = effectiveTypes(info, key);
    res.json({
      ...info,
      country: countries[key] || staticCountryFor(key) || null,
      countryStored: countries[key] || null,
      typesEffective: eff.types,
      typesSource: eff.source,
      defaultTypes: effectiveTypes(null, key).types,
      typeDefs: TRACK_TYPES,
      // The same for the corner names: stored list, or the circuit's default.
      cornersSource: effectiveCorners(info, key).source,
      defaultCorners: effectiveCorners(null, key).corners,
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/tracks/:key/country { country: "gb" | null } — set the flag
// country of every race at this circuit, across all seasons.
router.put("/tracks/:key/country", async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    const updated = await writeTrackCountry(prisma, key, req.body?.country ?? null);
    res.json({ ok: true, updated });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

router.put("/tracks/:key/info", async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    const content = req.body?.content ?? req.body ?? {};
    // The per-series map images are uploaded through the map endpoint below,
    // not typed into this form; a client that sends the blob without them
    // (an older page, a tab opened before they existed) must not wipe them.
    // The same goes for the circuit's types and corner names (lib/trackProfile.js):
    // a form that does not carry them leaves them as they are.
    const stored = await readTrackInfo(prisma, key);
    const merged = { ...content };
    if (content.mapImages === undefined) merged.mapImages = stored.mapImages;
    if (content.types === undefined) merged.types = stored.types;
    if (content.corners === undefined) merged.corners = stored.corners;
    // The outline has its own upload below and is never typed in here.
    if (content.outlineUrl === undefined) {
      merged.outlineUrl = stored.outlineUrl;
      merged.outlineLine = stored.outlineLine;
      merged.outlineSize = stored.outlineSize;
    }
    const saved = await writeTrackInfo(prisma, key, merged);
    sweepCornerImages(key, saved.corners);
    // A circuit's types are what the track strengths group by.
    invalidateTrackStrengthCache();
    res.json({ ok: true, content: saved });
  } catch (e) {
    next(e);
  }
});

// Corner pictures of this circuit that no corner shows any more (the corner
// was removed, or its picture replaced): deleted, but only once they are an
// hour old, so a picture uploaded in the form and not saved yet survives a
// save from another tab. Best-effort.
const CORNER_IMAGE_KEEP_MS = 60 * 60 * 1000;
function sweepCornerImages(key, corners) {
  try {
    const used = new Set((corners || []).map((c) => cornerImageFile(c.image)).filter(Boolean));
    for (const name of readdirSync(TRACKS_DIR)) {
      if (!name.startsWith(`${key}__corner-`) || used.has(name)) continue;
      const file = safeUploadPath(TRACKS_DIR, name);
      if (file && Date.now() - statSync(file).mtimeMs > CORNER_IMAGE_KEEP_MS) rmSync(file, { force: true });
    }
  } catch {
    /* no folder yet, nothing to sweep */
  }
}

// POST /api/admin/tracks/:key/corner-image (multipart "file") -> { url }: a
// picture for one corner's highlight on the live map. Shrunk to a WebP no
// wider than the card it shows in needs. It belongs to no corner until the
// track info is saved with this url on one (lib/trackProfile.js).
const CORNER_IMAGE_MAX = 960;
router.post("/tracks/:key/corner-image", upload.single("file"), async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    if (!["image/png", "image/jpeg", "image/webp"].includes(req.file.mimetype))
      return res.status(400).json({ error: "Unsupported image type (use PNG, JPG or WEBP)" });
    if (refusedBrokenImage(req, res, "corner picture")) return;
    let buffer;
    try {
      const { loadImage, createCanvas } = await import("@napi-rs/canvas");
      const img = await loadImage(req.file.buffer);
      const scale = Math.min(1, CORNER_IMAGE_MAX / Math.max(img.width, img.height));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = createCanvas(w, h);
      canvas.getContext("2d").drawImage(img, 0, 0, w, h);
      buffer = await canvas.encode("webp", 82);
    } catch {
      return res.status(400).json({ error: "That picture didn't open. Try another one" });
    }
    mkdirSync(TRACKS_DIR, { recursive: true });
    const filename = `${key}__corner-${randomBytes(6).toString("hex")}.webp`;
    const dest = safeUploadPath(TRACKS_DIR, filename);
    if (!dest) return res.status(400).json({ error: "Invalid track key" });
    writeFileSync(dest, buffer);
    res.json({ ok: true, url: `/api/uploads/tracks/${filename}?v=${Date.now()}` });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/tracks/:key/map  (multipart: file=<image>, series?=<slug>)
// — custom track map. With a series slug the picture is that series' own
// (shown on its pages only); without, it is the shared one every series
// without a picture of its own shows (lib/trackInfo.js).
router.post("/tracks/:key/map", upload.single("file"), async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = LOGO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or SVG)" });
    const seriesSlug = String(req.body?.series || "").trim();
    const series = seriesSlug ? await resolveSeries(prisma, seriesSlug, { includePrivate: true }) : null;
    if (seriesSlug && !series) return res.status(400).json({ error: "Unknown series" });
    mkdirSync(TRACKS_DIR, { recursive: true });
    // One file per scope, so a series' picture never overwrites the shared one.
    const filename = `${key}${series ? `--${series.slug}` : ""}${ext}`;
    const dest = safeUploadPath(TRACKS_DIR, filename);
    if (!dest) return res.status(400).json({ error: "Invalid track key" });
    writeFileSync(dest, req.file.buffer);
    const mapImageUrl = `/api/uploads/tracks/${filename}?v=${Date.now()}`;
    const current = await readTrackInfo(prisma, key);
    // Measured now, so the page can hold the picture's height open before it
    // has loaded (lib/trackInfo.js). A picture we cannot measure keeps no size.
    const size = imageSizeOf(req.file.buffer);
    const mapImageSizes = { ...current.mapImageSizes };
    if (size) mapImageSizes[imageKeyOf(mapImageUrl)] = size;
    else delete mapImageSizes[imageKeyOf(mapImageUrl)];
    const updated = series
      ? { ...current, mapImages: { ...current.mapImages, [series.slug]: mapImageUrl }, mapImageSizes }
      : { ...current, mapImageUrl, mapImageSizes };
    const saved = await writeTrackInfo(prisma, key, updated);
    res.json({ ok: true, mapImageUrl, series: series?.slug || null, content: saved });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/tracks/:key/outline (multipart "file") -> the circuit's
// outline, a line drawing on a transparent background for a circuit the site
// has no outline of its own for (lib/trackInfo.js). Shrunk to a small WebP
// before it is written, one file per circuit.
router.post("/tracks/:key/outline", upload.single("file"), async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    if (!["image/png", "image/webp"].includes(req.file.mimetype))
      return res.status(400).json({ error: "Use a PNG or WEBP with a transparent background" });
    let outline;
    try {
      outline = await shrinkTrackOutline(req.file.buffer);
    } catch {
      return res.status(400).json({ error: "That picture didn't open. Try another one" });
    }
    if (!outline.transparent)
      return res.status(400).json({ error: "The background has to be transparent: only the lines of the track, nothing behind them" });
    mkdirSync(TRACKS_DIR, { recursive: true });
    const filename = `${key}__outline.webp`;
    const dest = safeUploadPath(TRACKS_DIR, filename);
    if (!dest) return res.status(400).json({ error: "Invalid track key" });
    writeFileSync(dest, outline.buffer);
    // The first version of this upload was stored under another name.
    const legacy = safeUploadPath(TRACKS_DIR, `${key}__photo.webp`);
    if (legacy) rmSync(legacy, { force: true });
    const outlineUrl = `/api/uploads/tracks/${filename}?v=${Date.now()}`;
    const saved = await writeTrackInfo(prisma, key, {
      ...(await readTrackInfo(prisma, key)),
      outlineUrl,
      outlineLine: outline.line,
      outlineSize: { w: outline.width, h: outline.height },
    });
    res.json({ ok: true, outline: { url: outlineUrl, line: outline.line, w: outline.width, h: outline.height }, content: saved });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/tracks/:key/outline -> remove the outline, file and all.
router.delete("/tracks/:key/outline", async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    for (const name of [`${key}__outline.webp`, `${key}__photo.webp`]) {
      const dest = safeUploadPath(TRACKS_DIR, name);
      if (dest) rmSync(dest, { force: true });
    }
    const saved = await writeTrackInfo(prisma, key, {
      ...(await readTrackInfo(prisma, key)),
      outlineUrl: null,
      outlineLine: null,
      outlineSize: null,
    });
    res.json({ ok: true, content: saved });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/races/:id/attendance { state: "auto" | "open" | "closed" }
// Decide by hand whether a race takes sign-ups, whatever the general rule says.
router.put("/races/:id/attendance", async (req, res, next) => {
  try {
    const state = String(req.body?.state || "auto");
    if (!ATTENDANCE_STATES.includes(state)) return res.status(400).json({ error: "Unknown state" });
    const race = await prisma.race.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    res.json({ ok: true, overrides: await writeAttendanceOverride(prisma, race.id, state) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/races/:id/attendance-visibility { hidden: true | false }
// Take a race off the attendance page altogether, or put it back. Nothing else
// about the race changes: it keeps its date, its calendar card and its results.
router.put("/races/:id/attendance-visibility", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    const hidden = req.body?.hidden === true;
    const list = await writeHiddenRace(prisma, race.id, hidden);
    res.json({ ok: true, hidden, hiddenRaceIds: list });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// RACE PHOTOS
// The gallery for a round: an admin uploads the night's screenshots, the round
// page shows them as a carousel. Files on disk under uploads/races, the order
// and the captions in a Setting blob (lib/racePhotos.js).
// ---------------------------------------------------------------------------

// No SVG here, unlike the logo uploads: a gallery is photographs, and an SVG is
// a document that can carry script. GIF is in, because a three-second clip of
// the crash is exactly what people post.
const PHOTO_EXT = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp", "image/gif": ".gif" };
// Uploads are named by us. The race id only rides along to make the folder
// readable by hand; the Setting blob is what actually maps file -> round.
const photoFileTag = (raceId) => String(raceId).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40) || "race";

async function loadRace(id) {
  // Enough of the race for the "photos are up" notification to name and link it.
  return prisma.race.findUnique({
    where: { id },
    select: { id: true, number: true, track: true, seasonId: true, isSpecialEvent: true, isCompleted: true },
  });
}

// The admin's view of a gallery: the public shape plus each file's size on
// disk, so the Photos tab can say what a picture actually costs. Only here —
// the public round page has no use for byte counts.
function withAdminPhotoInfo(photos) {
  return photos.map((p) => {
    let bytes = null;
    try {
      const dest = safeUploadPath(RACES_DIR, p.file);
      if (dest && existsSync(dest)) bytes = statSync(dest).size;
    } catch {
      /* a missing file shows as size unknown, not as a broken tab */
    }
    return { id: p.id, url: racePhotoUrl(p.file), caption: p.caption, bytes };
  });
}

// GET /api/admin/races/:id/photos -> { photos: [{ id, url, caption, bytes }] }
router.get("/races/:id/photos", async (req, res, next) => {
  try {
    res.json({ photos: withAdminPhotoInfo(await readRacePhotos(prisma, req.params.id)) });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/races/:id/photos  (multipart: files=<image>[]) — add to the
// gallery. Appends, so uploading a second batch keeps the first one.
router.post("/races/:id/photos", upload.array("files", MAX_PHOTOS), async (req, res, next) => {
  try {
    const race = await loadRace(req.params.id);
    if (!race) return res.status(404).json({ error: "Race not found" });
    const files = req.files || [];
    if (!files.length) return res.status(400).json({ error: "No file uploaded" });

    const current = await readRacePhotos(prisma, race.id);
    const room = MAX_PHOTOS - current.length;
    if (room <= 0) {
      return res.status(400).json({ error: `This round already has the maximum of ${MAX_PHOTOS} photos` });
    }
    // Everything that doesn't fit is refused by name rather than dropped in
    // silence — an admin who picked 20 files needs to know which 5 missed out.
    const taking = files.slice(0, room);
    const skipped = files.slice(room).map((f) => f.originalname);

    mkdirSync(RACES_DIR, { recursive: true });
    const added = [];
    const rejected = [];
    for (const file of taking) {
      const ext = PHOTO_EXT[file.mimetype];
      if (!ext) {
        rejected.push(file.originalname);
        continue;
      }
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
      const filename = `${photoFileTag(race.id)}-${id}${ext}`;
      const dest = safeUploadPath(RACES_DIR, filename);
      if (!dest) {
        rejected.push(file.originalname);
        continue;
      }
      writeFileSync(dest, file.buffer);
      added.push({ id, file: filename, caption: "" });
    }
    if (!added.length) {
      return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or GIF)" });
    }
    const saved = await writeRacePhotos(prisma, race.id, [...current, ...added]);
    // Ring the bell — once per race (deduped), and only when the round already
    // has its result: the gallery renders under the results, so on an upcoming
    // round the link would lead to a page without it.
    //
    // ?silent=1 skips it. Filling in the galleries of seasons gone by is not
    // news, and without this every old round the admin works through would
    // ring the whole grid's bell. Nothing is recorded either, so the round can
    // still announce itself later if it ever earns it.
    //
    // The answer says what became of it (`notified`), so the admin is never
    // left guessing whether the bell rang: { sent } or { sent: false, reason }.
    const silent = req.query.silent === "1";
    const notified = silent
      ? { sent: false, reason: "silent" }
      : !race.isCompleted
        ? { sent: false, reason: "no-results" }
        : await notifyRacePhotosAdded(prisma, race, added.length);
    res.json({
      ok: true,
      photos: withAdminPhotoInfo(saved),
      added: added.length,
      notified,
      // Named so the admin UI can say exactly what didn't make it.
      rejected,
      skipped,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/races/:id/photos/:photoId/replace  (multipart: file=<image>)
// Swap the FILE behind one gallery entry, keeping its id, caption and place in
// the running order. The admin tab uses it to re-upload a shrunk copy of a
// photo that went up at full weight: without this, fixing one picture would
// mean deleting it and adding it again at the end of the gallery.
router.post("/races/:id/photos/:photoId/replace", upload.single("file"), async (req, res, next) => {
  try {
    const race = await loadRace(req.params.id);
    if (!race) return res.status(404).json({ error: "Race not found" });
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const ext = PHOTO_EXT[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG, WEBP or GIF)" });

    const current = await readRacePhotos(prisma, race.id);
    const idx = current.findIndex((p) => p.id === String(req.params.photoId));
    if (idx === -1) return res.status(404).json({ error: "No such photo" });

    mkdirSync(RACES_DIR, { recursive: true });
    // A NEW file name, never the old one: the served URL carries no cache
    // buster, so writing over the same name would leave every browser showing
    // the old picture for as long as its 30-day cache lasts.
    const fresh = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const filename = `${photoFileTag(race.id)}-${fresh}${ext}`;
    const dest = safeUploadPath(RACES_DIR, filename);
    if (!dest) return res.status(400).json({ error: "Could not store the file" });
    writeFileSync(dest, req.file.buffer);

    const old = current[idx];
    const next_ = current.map((p, i) => (i === idx ? { ...p, file: filename } : p));
    const saved = await writeRacePhotos(prisma, race.id, next_);
    // The old file goes only once the blob points at the new one.
    try {
      const prev = safeUploadPath(RACES_DIR, old.file);
      if (prev && existsSync(prev)) unlinkSync(prev);
    } catch {
      /* an orphan file is not worth failing the swap over */
    }
    res.json({ ok: true, photos: withAdminPhotoInfo(saved) });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/races/:id/photos  { photos: [{ id, caption }] }
// The whole gallery in one go: the order is the order sent, a caption is
// whatever is sent with it, and anything left out is deleted (file included).
router.put("/races/:id/photos", async (req, res, next) => {
  try {
    const race = await loadRace(req.params.id);
    if (!race) return res.status(404).json({ error: "Race not found" });
    const current = await readRacePhotos(prisma, race.id);
    const byId = new Map(current.map((p) => [p.id, p]));

    const wanted = Array.isArray(req.body?.photos) ? req.body.photos : [];
    const next_ = [];
    const keptIds = new Set();
    for (const w of wanted) {
      const known = byId.get(String(w?.id));
      // Only rows that already exist survive: a client cannot invent a file
      // name and have the gallery point at it.
      if (!known || keptIds.has(known.id)) continue;
      keptIds.add(known.id);
      next_.push({ ...known, caption: typeof w?.caption === "string" ? w.caption : known.caption });
    }

    const saved = await writeRacePhotos(prisma, race.id, next_);
    // Files only go once the blob no longer references them, so a failed write
    // can never leave the gallery pointing at something that isn't there.
    for (const p of current) {
      if (keptIds.has(p.id)) continue;
      const dest = safeUploadPath(RACES_DIR, p.file);
      try {
        if (dest && existsSync(dest)) unlinkSync(dest);
      } catch {
        /* the row is gone either way; an orphan file is not worth a 500 */
      }
    }
    res.json({ ok: true, photos: withAdminPhotoInfo(saved) });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// RACE MAIN-CARD PHOTO
// The picture behind the Home hero while this round is the latest one. Same
// mechanics as the season photo it overrides (POST /seasons/:id/hero above),
// one folder further along: the file lives with the round's gallery photos and
// the URL on Race.heroImageUrl (lib/raceHero.js).
// ---------------------------------------------------------------------------

// POST /api/admin/races/:id/hero  (multipart: file=<image>)
router.post("/races/:id/hero", upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    // The gallery's list, minus GIF: this one is a background behind text, and
    // an animation under the podium is a different decision from a clip in the
    // gallery. No SVG either, for the reason given there.
    const ext = { "image/png": ".png", "image/jpeg": ".jpg", "image/webp": ".webp" }[req.file.mimetype];
    if (!ext) return res.status(400).json({ error: "Unsupported image type (use PNG, JPG or WEBP)" });
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });

    mkdirSync(RACES_DIR, { recursive: true });
    const filename = `${photoFileTag(race.id)}-hero${ext}`;
    const dest = safeUploadPath(RACES_DIR, filename);
    if (!dest) return res.status(400).json({ error: "This race's id can't be used as a file name" });
    writeFileSync(dest, req.file.buffer);
    // Cache-bust, or a replaced photo keeps showing the old one.
    const heroImageUrl = `/api/uploads/races/${filename}?v=${Date.now()}`;
    await writeRaceHero(prisma, race.id, heroImageUrl);
    res.json({ ok: true, heroImageUrl });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/races/:id/hero -> back to the season's photo. The file is
// left where it is, exactly like the season photo's clear: a replacement
// overwrites it, and an orphan costs nothing.
router.delete("/races/:id/hero", async (req, res, next) => {
  try {
    const race = await prisma.race.findUnique({ where: { id: req.params.id } });
    if (!race) return res.status(404).json({ error: "Race not found" });
    await writeRaceHero(prisma, race.id, null);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/attendance-history -> what people answered for the races that
// have already run. The answers are never deleted when a result is saved, so
// this is a straight read of what was there at the time.
//
// The reason to keep it rather than just count it: an answer is a promise, and
// the interesting column is where the promise and the result disagree. Someone
// who accepted and never appeared cost the grid a seat; someone who raced
// without ever answering is a planning problem of a different kind. Both are
// worked out here by comparing the sign-up against the classification.
router.get("/attendance-history", async (req, res, next) => {
  try {
    const seasonId = await resolveSeasonId(prisma, req.query.season, { includePrivate: true, series: req.query.series });
    if (!seasonId) return res.json({ races: [] });

    const races = await prisma.race.findMany({
      where: { seasonId, isCompleted: true },
      orderBy: [{ date: "desc" }, { number: "desc" }],
      include: {
        rsvps: { include: { driver: { select: { id: true, name: true } } } },
        // The driver comes along because the "raced without answering" list can
        // only get its names from here — those people have no sign-up row.
        results: { select: { driverId: true, status: true, driver: { select: { name: true } } } },
      },
    });
    const types = await readRaceTypes(prisma, races.map((r) => r.id));
    // People, not rows (lib/onePerPerson.js). Somebody with two roster rows in
    // one season answered on one and raced on the other, which put them in the
    // counts twice and then accused them of both no-showing and racing
    // unannounced — for the same evening, in the same table.
    const people = await getPersonGroups(prisma);
    const who = (driverId) => personKey(driverId, people.byDriver);

    const out = races
      // A race nobody ever answered has nothing to show; listing it would bury
      // the ones that do under a wall of empty rows.
      .filter((race) => race.rsvps.length > 0)
      .map((race) => {
        const grouped = { ACCEPTED: [], DECLINED: [], TENTATIVE: [] };
        for (const r of collapseByPerson(race.rsvps, people.byDriver, byNewestAnswer).kept) {
          (grouped[r.status] || (grouped[r.status] = [])).push({ driverId: r.driverId, name: r.driver.name });
        }
        // "Raced" means classified in any way — a DNF still turned up.
        const started = new Set(race.results.filter((r) => r.status !== "DNS").map((r) => who(r.driverId)));
        const answered = new Set(race.rsvps.map((r) => who(r.driverId)));
        return {
          id: race.id,
          number: race.number,
          type: types.get(race.id) || (race.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP"),
          track: race.track,
          date: race.date,
          counts: {
            ACCEPTED: grouped.ACCEPTED.length,
            DECLINED: grouped.DECLINED.length,
            TENTATIVE: grouped.TENTATIVE.length,
          },
          rsvps: grouped,
          // Said yes, never started.
          noShows: grouped.ACCEPTED.filter((d) => !started.has(who(d.driverId))).map((d) => d.name),
          // Started without ever answering.
          unannounced: race.results
            .filter((r) => r.status !== "DNS" && !answered.has(who(r.driverId)))
            .map((r) => r.driver?.name)
            .filter(Boolean),
          starters: started.size,
        };
      });
    res.json({ races: out });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/attendance-missing?raceId=<id> -> who is still silent.
//
// The attendance page answers "who is coming". The question an admin actually
// acts on the night before is the other one: who has said nothing at all, so
// they can be chased in Discord. That cannot be read off the sign-up lists,
// because silence leaves no row anywhere — it is the roster MINUS the answers.
//
// Split into full-timers and reserves because they mean different things: a
// Tier-1/2 driver not answering is a hole in the grid, a reserve not answering
// is just a reserve who isn't needed. Deactivated rows are left out entirely —
// nobody should be chased for a season they are no longer in.
//
// The Discord id per driver is their EFFECTIVE one (own row, or inherited
// through the person links), the same value the results post @mentions with —
// so a member whose login still points at last season's row is still reachable.
router.get("/attendance-missing", async (req, res, next) => {
  try {
    const raceId = String(req.query.raceId || "");
    const race = await prisma.race.findUnique({ where: { id: raceId } });
    if (!race) return res.status(404).json({ error: "Race not found" });

    // The roster minus the answers, per person — lib/stillToAnswer.js, shared
    // with the reminder so the two can never disagree about who is silent.
    const [{ roster, answered, silent, discordIds }, nameOverrides] = await Promise.all([
      stillToAnswer(prisma, race),
      getNameOverrides(prisma),
    ]);
    // Whose bell a reminder reaches. A Discord id alone is not enough: an
    // account that has never logged in has no bell to ring, and the reminder's
    // confirmation counts those people separately — so the list says which
    // ones they are.
    const reachable = await reachableDiscordIds(prisma, [...discordIds.values()]).catch(() => new Set());

    const shape = (d) => ({
      driverId: d.id,
      name: nameOverrides.get(d.id)?.displayName || d.name,
      discordName: d.discordName,
      // null = no login of theirs is known, so they cannot be @mentioned. The
      // admin can still search the handle above by hand.
      discordUserId: discordIds.get(d.id) || null,
      canNotify: reachable.has(discordIds.get(d.id)),
      team: d.team?.name || null,
      teamColor: d.team?.color || null,
      tier: d.team?.tier ?? d.tier,
    });
    // Tier 1 first, then Tier 2, teammates together, alphabetical inside a team.
    // Sorted here rather than in the browser so the list arrives in the order it
    // is read in: chasing is a per-team job ("Renault: both of them"), and an
    // alphabetical mix of the whole grid hides exactly that.
    const byTeamThenName = (a, b) =>
      (a.tier ?? 9) - (b.tier ?? 9) ||
      (a.team || "").localeCompare(b.team || "") ||
      a.name.localeCompare(b.name);

    res.json({
      race: { id: race.id, number: race.number, track: race.track, date: race.date },
      counts: {
        answered: answered.size,
        roster: roster.length,
        fullTime: roster.filter((d) => !isReserveRow(d)).length,
        reserve: roster.filter(isReserveRow).length,
      },
      missing: {
        fullTime: silent.filter((d) => !isReserveRow(d)).map(shape).sort(byTeamThenName),
        // The reserve pool is one "team", so a team sort would say nothing —
        // they stay alphabetical, which is how you look a name up in a list.
        reserve: silent.filter(isReserveRow).map(shape),
      },
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/briefing -> who is in the briefing channel (the bot reports
// it) against the grid of the next races of every series. One briefing room
// for all series, so this isn't scoped to the admin's current series.
router.get("/briefing", async (req, res, next) => {
  try {
    const room = getBriefingRoom();
    const [races, manual] = await Promise.all([cachedBriefingRaces(prisma), readManualUntil(prisma)]);
    // the bot says whether it's watching, the window has to agree too, in
    // case the bot went away mid-briefing without saying so
    const open = !!manual || inBriefingWindow(races.map((r) => r.kickoff));
    const watching = !!room?.watching && open;
    const members = watching ? room.members : [];
    res.json({
      window: BRIEFING_WINDOW,
      manualUntil: manual ? new Date(manual).toISOString() : null,
      manualMin: MANUAL_MIN,
      room: room && {
        watching,
        channelName: room.channelName,
        at: new Date(room.at).toISOString(),
        stale: Date.now() - room.at > STALE_MS,
        count: members.length,
      },
      races: races.map(({ grid, ...race }) => ({ ...race, onGrid: grid.length, ...compareWithRoom(grid, members) })),
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/briefing/watch { on } -> "Start now" / "Stop". On = the bot
// watches the briefing channel for the next hour, whatever the start times say.
router.post("/briefing/watch", async (req, res, next) => {
  try {
    const until = req.body?.on ? await setManualUntil(prisma, Date.now() + MANUAL_MIN * 60_000) : await setManualUntil(prisma, null);
    res.json({ manualUntil: until ? new Date(until).toISOString() : null });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/attendance-activity -> the season's roster against the season's
// rounds: who is still turning up, and who has quietly stopped.
//
// The other attendance views each look at ONE race. This one looks down the
// season instead, because the question it answers is about the person, not the
// round: a seat held by somebody who last raced in round 2 is a seat nobody is
// using, and until now the only way to see that was to open every past round
// and compare the lists by eye.
//
// Split into Tier 1, Tier 2 and the reserve pool because a silence means a
// different thing in each: a missing full-timer is a hole in a car, a missing
// reserve is a name you can stop counting on. The verdict itself is
// lib/attendanceActivity.js — kept out of here so its rules can be tested.
router.get("/attendance-activity", async (req, res, next) => {
  try {
    const seasonId = await resolveSeasonId(prisma, req.query.season, { includePrivate: true, series: req.query.series });
    const empty = { rounds: [], groups: { tier1: [], tier2: [], reserve: [] }, totals: {} };
    if (!seasonId) return res.json(empty);

    const raceRows = await prisma.race.findMany({
      where: { seasonId, isCompleted: true },
      orderBy: [{ date: "asc" }, { number: "asc" }],
      select: { id: true, number: true, track: true, date: true, isSpecialEvent: true },
    });
    const raceIds = raceRows.map((r) => r.id);
    const [parentOf, types] = await Promise.all([readParentIds(prisma, raceIds), readRaceTypes(prisma, raceIds)]);

    // A round with no date goes last rather than first: a comparison against
    // NULL is what SQLite would have sorted to the FRONT, opening the season
    // with it and putting every "rounds since" out by one.
    const when = (r) => (r.date ? new Date(r.date).getTime() : Number.MAX_SAFE_INTEGER);
    // The rounds of the season as an evening each. A sprint weekend's sprint is
    // a child row (lib/sprintRaces.js), not a round of its own, so it is folded
    // back into its parent below rather than listed; training sessions are
    // practice and say nothing about whether somebody still races.
    const rounds = raceRows
      .filter((r) => !parentOf.get(r.id))
      .map((r) => ({
        id: r.id,
        number: r.number,
        type: types.get(r.id) || (r.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP"),
        track: r.track,
        date: r.date,
      }))
      .filter((r) => r.type !== "TRAINING")
      // Calendar order, decided here rather than left to the database: SQLite
      // sorts a NULL date to the FRONT, so one round saved without a date used
      // to open the season and put every "rounds since" out by one.
      .sort((a, b) => when(a) - when(b) || (a.number ?? 9999) - (b.number ?? 9999));

    // raceId -> the round it belongs to, so a driver who did the sprint and not
    // the feature still counts as having been there that evening.
    const roundOf = new Map(rounds.map((r) => [r.id, r.id]));
    for (const [childId, parentId] of parentOf) if (roundOf.has(parentId)) roundOf.set(childId, parentId);

    const [driverRows, resultRows, rsvpRows, nameOverrides, people, progress] = await Promise.all([
      prisma.driver.findMany({
        where: { seasonId },
        include: { team: { select: { name: true, tier: true, color: true } } },
        orderBy: { name: "asc" },
      }),
      prisma.raceResult.findMany({
        where: { raceId: { in: [...roundOf.keys()] } },
        select: { raceId: true, driverId: true, status: true },
      }),
      prisma.raceRsvp.findMany({
        where: { raceId: { in: rounds.map((r) => r.id) } },
        select: { raceId: true, driverId: true, status: true, updatedAt: true },
      }),
      getNameOverrides(prisma),
      getPersonGroups(prisma),
      readDriverProgress(prisma, seasonId),
    ]);

    // People, not rows (lib/onePerPerson.js). Somebody with two roster rows in
    // one season raced on one and answered on the other, which would show them
    // twice — once racing, once looking like they had disappeared. The row that
    // survives is the one in a real team, the same rule the chase list follows.
    const who = (driverId) => personKey(driverId, people.byDriver);
    const isReserve = (d) => (d.team?.tier ?? d.tier) === 0;
    const roster = collapseByPerson(
      driverRows.filter((d) => d.isActive).map((d) => ({ ...d, driverId: d.id })),
      people.byDriver,
      (d) => (isReserve(d) ? 0 : 1)
    ).kept;

    // personKey -> roundId -> what happened. Both halves are merged across all
    // of the person's rows, deactivated ones included: the result is theirs
    // whichever row it was saved against.
    const startedStatus = (s) => !!s && s !== "DNS";
    const resultsBy = new Map();
    for (const r of resultRows) {
      const roundId = roundOf.get(r.raceId);
      if (!roundId) continue;
      const key = who(r.driverId);
      if (!resultsBy.has(key)) resultsBy.set(key, new Map());
      const seen = resultsBy.get(key).get(roundId);
      // Turning up beats not turning up: a DNS on one row and a finish on the
      // other is a person who raced.
      if (!seen || (!startedStatus(seen) && startedStatus(r.status))) resultsBy.get(key).set(roundId, r.status);
    }
    const rsvpsBy = new Map();
    const answeredAt = new Map();
    for (const r of rsvpRows) {
      const key = who(r.driverId);
      const cellKey = `${key}|${r.raceId}`;
      // Two rows, two answers, one person: the later one is what they meant.
      if (answeredAt.has(cellKey) && answeredAt.get(cellKey) >= r.updatedAt) continue;
      answeredAt.set(cellKey, r.updatedAt);
      if (!rsvpsBy.has(key)) rsvpsBy.set(key, new Map());
      rsvpsBy.get(key).set(r.raceId, r.status);
    }

    const shape = (d) => {
      const key = who(d.id);
      return {
        driverId: d.id,
        name: nameOverrides.get(d.id)?.displayName || d.name,
        discordName: d.discordName,
        team: d.team?.name || null,
        teamColor: d.team?.color || null,
        // The row's TEAM tier decides, not the driver's own: a Tier-2 driver
        // parked in the Reserve pool is a reserve this season.
        tier: d.team?.tier ?? d.tier,
        // The staff's own verdict (lib/driverProgress.js), set by hand and
        // never computed. It rides along with the numbers because the two are
        // read together: the evidence, and what the league decided about it.
        progress: progress.get(d.id) || null,
        ...activityFor(rounds, resultsBy.get(key), rsvpsBy.get(key)),
      };
    };
    const group = (pick) => roster.filter(pick).map(shape).sort(byNeedsAttention);
    const groups = {
      tier1: group((d) => (d.team?.tier ?? d.tier) === 1),
      tier2: group((d) => (d.team?.tier ?? d.tier) === 2),
      reserve: group(isReserve),
    };

    res.json({
      rounds,
      groups,
      totals: {
        tier1: tallyStates(groups.tier1),
        tier2: tallyStates(groups.tier2),
        reserve: tallyStates(groups.reserve),
      },
      // The thresholds travel with the data so the page explains itself with
      // the same numbers it was judged by.
      thresholds: { quietAfter: QUIET_AFTER, inactiveAfter: INACTIVE_AFTER },
      // The dropdown's contents come from the server too, so the labels are
      // written down once: a sixth one added in lib/driverProgress.js appears
      // in the page without the browser having to be told about it.
      progressOptions: PROGRESS_STATES,
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/drivers/:id/progress { progress: "<key>" | null }
//
// The one thing on the Activity view that is written rather than read. It sits
// beside that route rather than with the other driver edits because it is
// edited from there — the judgement is only worth making with the season's
// numbers on the same line, which is the whole reason it stopped being a
// spreadsheet. Clearing it (null) has to stay reachable: "nobody has decided
// yet" is a real answer and the state every row starts in.
router.put("/drivers/:id/progress", async (req, res, next) => {
  try {
    const parsed = parseProgress(req.body?.progress);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    const driver = await prisma.driver.findUnique({ where: { id: req.params.id }, select: { id: true } });
    if (!driver) return res.status(404).json({ error: "Driver not found" });
    await writeDriverProgress(prisma, driver.id, parsed.value);
    res.json({ ok: true, driverId: driver.id, progress: parsed.value });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/attendance-gates -> the per-race overrides an admin has set.
router.get("/attendance-gates", async (req, res, next) => {
  try {
    res.json(await readAttendanceOverrides(prisma));
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/attendance-grid?series= -> how many seats this series'
// sign-up counts up to ("Accepted 28/40"). Saving it stamps every round that
// has not been run yet and becomes the number new rounds are created with;
// finished rounds keep the grid they actually ran with.
router.get("/attendance-grid", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    res.json({
      series: series?.slug || null,
      size: await gridSizeFor(prisma, series?.slug || null),
      // Division 2's grid, null = same as the main one (lib/divisions.js).
      size2: await div2GridSizeFor(prisma, series?.slug || null),
    });
  } catch (e) {
    next(e);
  }
});

router.put("/attendance-grid", async (req, res, next) => {
  try {
    const series = await resolveSeries(prisma, req.query.series, { includePrivate: true });
    if (!series) return res.status(404).json({ error: "Series not found" });
    const parsed = parseGridSize(req.body?.size);
    if (parsed.error) return res.status(400).json({ error: parsed.error });
    // size2: Division 2's grid. Optional; "" or null = same as the main grid.
    let size2;
    if (req.body?.size2 !== undefined) {
      if (req.body.size2 === "" || req.body.size2 === null) size2 = null;
      else {
        const p2 = parseGridSize(req.body.size2);
        if (p2.error) return res.status(400).json({ error: `Division 2: ${p2.error}` });
        size2 = p2.value;
      }
    }
    const size = await setGridSize(prisma, series.slug, parsed.value);
    const { count } = await prisma.race.updateMany({
      where: { isCompleted: false, season: { seriesId: series.id } },
      data: { capacity: size },
    });
    if (size2 !== undefined) {
      await setDiv2GridSize(prisma, series.slug, size2);
      const open = await prisma.race.findMany({
        where: { isCompleted: false, season: { seriesId: series.id } },
        select: { id: true },
      });
      for (const r of open) await writeCapacity2(prisma, r.id, size2);
    }
    // A bigger grid is seats coming free: whoever is waiting for this series'
    // rounds moves up right away rather than on the next answer somebody gives.
    const affected = await prisma.race.findMany({
      where: { isCompleted: false, season: { seriesId: series.id } },
      select: { id: true },
    });
    for (const r of affected) await promoteFromWaitlist(prisma, r.id);
    // An already-announced round shows the count in its Discord embed, so the
    // posts that are still up follow along instead of drifting.
    const announced = await prisma.race.findMany({
      where: { isCompleted: false, season: { seriesId: series.id }, discordMessageId: { not: null } },
      select: { id: true },
    });
    for (const r of announced) syncRaceToDiscord(prisma, r.id).catch(() => {});
    res.json({ series: series.slug, size, size2: await div2GridSizeFor(prisma, series.slug), updated: count });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/tracks/:key/map[?series=<slug>] -> clear the custom map
// image: a series' own with ?series=, the shared one without.
router.delete("/tracks/:key/map", async (req, res, next) => {
  try {
    const key = safeTrackKey(req.params.key);
    if (!key) return res.status(400).json({ error: "Invalid track key" });
    const seriesSlug = String(req.query?.series || "").trim();
    const current = await readTrackInfo(prisma, key);
    let updated;
    if (seriesSlug) {
      const mapImages = { ...current.mapImages };
      delete mapImages[seriesSlug];
      updated = { ...current, mapImages };
    } else {
      updated = { ...current, mapImageUrl: null };
    }
    const saved = await writeTrackInfo(prisma, key, updated);
    res.json({ ok: true, content: saved });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/teams/:id -> remove a team (only if it has no drivers, no
// results and never scored; the blank standings rows go with it).
router.delete("/teams/:id", async (req, res, next) => {
  try {
    const team = await prisma.team.findUnique({
      where: { id: req.params.id },
      include: {
        season: { select: { name: true } },
        // seatOffers used to be missing here, and it is the one relation that
        // routinely survives a team with nothing else on it: a Driver Market
        // listing stays on file after it is filled or cancelled. The guard
        // passed, the delete hit the foreign key, and the admin got a raw
        // "Foreign key constraint violated" with nothing to act on.
        _count: { select: { drivers: true, results: true, seatOffers: true } },
      },
    });
    if (!team) return res.status(404).json({ error: "Team not found" });

    const c = team._count;
    const where = `${team.name}${team.season?.name ? ` (${team.season.name})` : ""}`;

    // Only a constructor row that MOVED points is history: every tier team also
    // gets a blank row per round so the standings columns line up, and counting
    // those was what made a team with no drivers, no results and 0 points
    // undeletable (see lib/teamDeletion.js). The blanks go with the team.
    //
    // Results are counted from both sides: the `results` relation is only the
    // reserve-sub link (RaceResult.subForTeamId), while the team a round was
    // actually scored under is the plain `RaceResult.teamId` stamp raceWriter
    // leaves. That one has no foreign key, so nothing in the database would
    // stop the delete from orphaning a real classification.
    const [scoredRounds, blankRounds, stampedResults, transfers] = await Promise.all([
      prisma.constructorRaceScore.count({ where: { teamId: team.id, points: { not: 0 } } }),
      prisma.constructorRaceScore.count({ where: { teamId: team.id, points: 0 } }),
      prisma.raceResult.count({ where: { teamId: team.id } }),
      prisma
        .$queryRawUnsafe(`SELECT COUNT(*) AS n FROM "DriverTeamChange" WHERE "teamId" = ?`, team.id)
        .then((rows) => Number(rows[0]?.n) || 0)
        .catch(() => 0), // table not created yet
    ]);

    // Real history. None of this may be thrown away by deleting a team, and
    // the message names what it actually found instead of a vague "or".
    const hard = teamDeletionBlockers({
      drivers: c.drivers,
      subResults: c.results,
      stampedResults,
      scoredRounds,
      transfers,
    });
    if (hard.length) {
      return res.status(409).json({
        error: `${where} still has ${hard.join(" and ")}. Move those first, then delete the team.`,
      });
    }

    // Driver Market listings are the team's own paperwork: an offer for a seat
    // at a team that no longer exists is meaningless, and leaving it behind
    // would put a phantom team on the market page. So it goes WITH the team —
    // after the admin has been told it exists.
    if (c.seatOffers > 0 && !req.query.force) {
      return res.status(409).json({
        error:
          `Delete ${where}? It has no drivers and no results, but ${c.seatOffers} driver-market seat ` +
          `offer(s) point at it. Those will be deleted with the team.`,
        needsConfirm: true,
      });
    }

    await prisma.$transaction(async (tx) => {
      // Blank rows only: anything that scored has already been refused above.
      await tx.constructorRaceScore.deleteMany({ where: { teamId: team.id } });
      await tx.seatOffer.deleteMany({ where: { teamId: team.id } });
      await tx.team.delete({ where: { id: team.id } });
    });
    res.json({ ok: true, seatOffersRemoved: c.seatOffers, blankRoundsRemoved: blankRounds });
  } catch (e) {
    // Belt and braces for a relation nobody has added to the count above yet:
    // an admin should never be handed a raw Prisma foreign-key message.
    if (e?.code === "P2003" || /Foreign key constraint/i.test(e?.message || "")) {
      return res.status(409).json({
        error: "Something in the league still points at this team, so it can't be deleted yet.",
      });
    }
    next(e);
  }
});

// --- Downloads (self-hosted AC resources) ---------------------------------
// The admin drops big files into backend/downloads/ on the server, then
// registers each here with its metadata. `diskFiles` surfaces what's actually
// on disk (registered or not) so the admin can pick a file and spot orphans.

// GET /api/admin/downloads -> { downloads: [...], folders: [...], diskFiles: [...] }
router.get("/downloads", async (req, res, next) => {
  try {
    const rows = await dbListDownloads(prisma);
    const downloads = rows.map((r) => {
      const st = statFile(r.fileName);
      return {
        ...shapeDownload(r),
        fileExists: r.externalUrl ? true : st.exists,
        size: st.size,
        sizeText: fmtSize(st.size),
      };
    });
    const registered = new Set(downloads.map((d) => d.fileName).filter(Boolean));
    const diskFiles = listDiskFiles().map((f) => ({ ...f, registered: registered.has(f.fileName) }));
    res.json({ downloads, folders: await dbListFolders(prisma), diskFiles });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/downloads/upload  (multipart: file=<any>)
// Streams a file straight into backend/downloads/ so it can be registered below.
// Nothing is added to the catalogue here — the admin still fills in the metadata.
router.post("/downloads/upload", downloadUpload.single("file"), (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "No file uploaded" });
    const size = req.file.size;
    res.json({ ok: true, fileName: req.file.filename, size, sizeText: fmtSize(size) });
  } catch (e) {
    next(e);
  }
});

// Shared validation for create & update: a race-linked entry (replay) must
// point at a real race, and lands in the auto-created "Replays" folder unless
// the admin picked a folder themselves.
async function prepareDownloadInput(b) {
  if (b.raceId) {
    const race = await prisma.race.findUnique({ where: { id: b.raceId } });
    if (!race) return { error: "That race no longer exists" };
    if (!b.folderId) b.folderId = (await ensureReplaysFolder(prisma)).id;
  }
  if (b.folderId && !(await dbGetFolder(prisma, b.folderId))) {
    return { error: "That folder no longer exists" };
  }
  return { ok: true };
}

// POST /api/admin/downloads -> create a catalogue entry.
router.post("/downloads", async (req, res, next) => {
  try {
    const b = req.body || {};
    if (!b.title) return res.status(400).json({ error: "Title is required" });
    if (!b.fileName && !b.externalUrl) return res.status(400).json({ error: "Pick a file or give an external link" });
    const check = await prepareDownloadInput(b);
    if (check.error) return res.status(400).json({ error: check.error });
    const created = await dbCreateDownload(prisma, b);
    const shaped = shapeDownload(created);
    // Bell notification for the members (skipped for unpublished entries).
    notifyDownloadAdded(prisma, shaped);
    res.json({ ok: true, download: shaped });
  } catch (e) {
    next(e);
  }
});

// PATCH /api/admin/downloads/:id -> update (merges over the existing row).
router.patch("/downloads/:id", async (req, res, next) => {
  try {
    const existing = await dbGetDownload(prisma, req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    const merged = { ...shapeDownload(existing), ...(req.body || {}) };
    const check = await prepareDownloadInput(merged);
    if (check.error) return res.status(400).json({ error: check.error });
    const updated = await dbUpdateDownload(prisma, req.params.id, merged);
    res.json({ ok: true, download: shapeDownload(updated) });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/downloads/:id[?file=1] -> remove the catalogue entry, and
// with ?file=1 the uploaded file as well.
//
// Removing the entry alone stays the default and stays non-destructive. But it
// was the ONLY option, and uploads never overwrite, so every replaced pack and
// every mistaken multi-gigabyte upload stayed on the volume forever with nothing
// in the admin able to see it, let alone remove it. External links have no file
// of their own, so `file=1` is simply a no-op for them.
router.delete("/downloads/:id", async (req, res, next) => {
  try {
    const alsoFile = req.query.file === "1" || req.query.file === "true";
    const row = alsoFile ? await dbGetDownload(prisma, req.params.id) : null;
    await dbDeleteDownload(prisma, req.params.id);
    // Same guard as the orphan clean-up below: a file another catalogue entry
    // still offers stays on disk, or removing a duplicate breaks the live one.
    const stillUsed =
      alsoFile && row?.fileName ? (await dbListDownloads(prisma)).some((r) => r.fileName === row.fileName) : false;
    const fileDeleted = alsoFile && row?.fileName && !stillUsed ? deleteStoredFile(row.fileName) : false;
    res.json({ ok: true, fileDeleted });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/downloads/orphans -> files on disk no catalogue entry uses.
// The clean-up view for everything the old delete left behind.
router.get("/downloads/orphans", async (req, res, next) => {
  try {
    const rows = await dbListDownloads(prisma);
    const files = listOrphanFiles(rows.map((r) => r.fileName));
    res.json({ files, totalBytes: files.reduce((a, f) => a + (f.size || 0), 0) });
  } catch (e) {
    next(e);
  }
});

// DELETE /api/admin/downloads/orphans/:fileName -> delete one unused file.
// Guarded twice: resolveDownloadPath refuses anything that escapes the folder,
// and a file still referenced by a catalogue entry is rejected outright, so a
// stale list in a long-open tab can never take out a live download.
router.delete("/downloads/orphans/:fileName", async (req, res, next) => {
  try {
    const name = req.params.fileName;
    const rows = await dbListDownloads(prisma);
    if (rows.some((r) => r.fileName === name)) {
      return res.status(409).json({ error: "That file belongs to a download in the catalogue" });
    }
    if (!deleteStoredFile(name)) return res.status(404).json({ error: "File not found" });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// --- Download folders -------------------------------------------------------
// Folders group the catalogue on the public page (Tracks, Cars, one folder per
// event...). Deleting a folder unfiles its downloads; it never deletes files.

router.post("/download-folders", async (req, res, next) => {
  try {
    const name = String(req.body?.name || "").trim();
    if (!name) return res.status(400).json({ error: "Folder name is required" });
    const folder = await dbCreateFolder(prisma, {
      name,
      description: String(req.body?.description || "").trim() || null,
      sortOrder: Number(req.body?.sortOrder) || 0,
    });
    res.json({ ok: true, folder });
  } catch (e) {
    next(e);
  }
});

router.patch("/download-folders/:id", async (req, res, next) => {
  try {
    const existing = await dbGetFolder(prisma, req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    const merged = { ...existing, ...(req.body || {}) };
    merged.name = String(merged.name || "").trim();
    if (!merged.name) return res.status(400).json({ error: "Folder name is required" });
    merged.description = String(merged.description || "").trim() || null;
    res.json({ ok: true, folder: await dbUpdateFolder(prisma, req.params.id, merged) });
  } catch (e) {
    next(e);
  }
});

router.delete("/download-folders/:id", async (req, res, next) => {
  try {
    await dbDeleteFolder(prisma, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// --- Race Info page content -------------------------------------------------
// The public Race Info page (rule cards, sporting regulations, footnotes) is
// editable here; while nothing is saved the frontend shows its built-in
// defaults. PUT { content: null } clears the override.

router.get("/race-info", async (req, res, next) => {
  try {
    // ?series=<slug>: a special event edits its own page.
    const { key, event } = await raceInfoKeyFor(prisma, req.query.series, { includePrivate: true });
    res.json({ content: await readRaceInfo(prisma, key), event });
  } catch (e) {
    next(e);
  }
});

router.put("/race-info", async (req, res, next) => {
  try {
    const { key } = await raceInfoKeyFor(prisma, req.query.series, { includePrivate: true });
    const content = await writeRaceInfo(prisma, req.body?.content ?? null, key);
    res.json({ ok: true, content });
  } catch (e) {
    next(e);
  }
});

// --- Welcome-page FAQ -------------------------------------------------------
// The public newcomer FAQ is editable here; while nothing is saved the frontend
// shows its built-in, season-aware defaults. PUT { content: null } clears it.

router.get("/welcome-faq", async (req, res, next) => {
  try {
    res.json({ content: await readWelcomeFaq(prisma) });
  } catch (e) {
    next(e);
  }
});

router.put("/welcome-faq", async (req, res, next) => {
  try {
    const content = await writeWelcomeFaq(prisma, req.body?.content ?? null);
    res.json({ ok: true, content });
  } catch (e) {
    next(e);
  }
});

// --- Help & troubleshooting page --------------------------------------------
// /help, the page admins point people at instead of answering the same
// question again. PUT { content: null } goes back to the built-in questions.

router.get("/help", async (req, res, next) => {
  try {
    res.json({ content: await readHelpFaq(prisma) });
  } catch (e) {
    next(e);
  }
});

router.put("/help", async (req, res, next) => {
  try {
    const content = await writeHelpFaq(prisma, req.body?.content ?? null);
    res.json({ ok: true, content });
  } catch (e) {
    next(e);
  }
});

// --- Privacy page contact + app name -----------------------------------------
// The four fields on /privacy that are a league decision rather than a
// description of the software (see lib/privacyInfo.js).

router.get("/privacy-info", async (req, res, next) => {
  try {
    res.json(await readPrivacyInfo(prisma));
  } catch (e) {
    next(e);
  }
});

router.put("/privacy-info", async (req, res, next) => {
  try {
    res.json({ ok: true, info: await writePrivacyInfo(prisma, req.body?.info ?? null) });
  } catch (e) {
    next(e);
  }
});

// The Android app's package name and signing fingerprints, which is what
// /.well-known/assetlinks.json is built from (see lib/androidApp.js).
router.get("/android-app", async (req, res, next) => {
  try {
    res.json(await readAndroidApp(prisma));
  } catch (e) {
    next(e);
  }
});

router.put("/android-app", async (req, res, next) => {
  try {
    res.json({ ok: true, info: await writeAndroidApp(prisma, req.body?.info ?? null) });
  } catch (e) {
    next(e);
  }
});

// --- Incident reports (stewarding) -------------------------------------------
// Filed by members (routes/reports.js) or, later, by the in-game webPenalty
// app. The office reads the thread, decides, and records the decision here.
//
// Deciding does NOT write the penalty into the classification. What is stored
// is what was decided; putting the seconds on the driver stays a separate act
// in the results editor, which is the one place that owns the points. See the
// note at the top of lib/reports.js.

// What the stewards' desk reads on top of the stored row: where in the session
// it happened, and — for a report that never pinned a contact of its own — what
// the result file has on that lap that could be it.
//
// The suggestion is the after-the-race half of the same idea as the in-game
// match. A driver who files afterwards can pick their contact off a list, and
// the report then carries the moment exactly; most do not, and write "lap 32,
// he hit me in the esses" instead. The file can still be asked, because the
// report says a lap and usually a name.
async function stewardView(rows, races) {
  const guids = await reporterGuids(prisma, rows, races).catch(() => new Map());
  // The same map also names the driver behind an in-game press that came in
  // without an account, so the thread reaches them and it lands in their list.
  const reports = await linkInGameReporters(prisma, rows, races, guids).catch(() => rows);
  // `withOther` only here: the matched contact's other car is what the desk
  // offers as "who this was probably about", and the member API deliberately
  // never carries it (lib/reportAnchor.js).
  const anchored = await anchorReports(prisma, reports, races, guids, { withOther: true });
  const suggested = await withContactSuggestions(prisma, anchored, races, guids).catch(() => anchored);
  // And who the file says was on the other side of the ones that name nobody,
  // so a round's in-game presses can be worked through in one pass after the
  // race instead of one thread at a time.
  return withAccusedSuggestions(prisma, suggested).catch(() => suggested);
}

router.get("/reports", async (req, res, next) => {
  try {
    // Only this series' incidents — see adminSeriesScope.
    const scope = await adminSeriesScope(req.query.series);
    const all = await dbListReports(prisma);
    const reports = scope ? all.filter((r) => !r.raceId || scope.raceIds.has(r.raceId)) : all;
    // The races they belong to, so the tab can group by round without the
    // browser fetching the calendar and joining it by hand.
    const ids = [...new Set(reports.map((r) => r.raceId).filter(Boolean))];
    // Through withSprintRounds, so a sprint's reports read the sprint's own
    // file and the tab can label the group "R5 Spa Sprint".
    const races = ids.length
      ? await withSprintRounds(
          prisma,
          await prisma.race.findMany({
            where: { id: { in: ids } },
            select: { id: true, number: true, track: true, date: true, season: { select: { id: true, number: true } } },
          })
        )
      : [];
    res.json({
      // Who filed what, once: the anchor needs it to pin an in-game press to a
      // recorded contact, and the suggestions need it to ask the file what this
      // driver was in on that lap. Two resolutions would read the roster twice
      // to reach the same map.
      reports: await stewardView(reports, races),
      races,
      open: reports.filter((r) => !REPORT_DECIDED.includes(r.status)).length,
      // Which of the decided ones still have to be entered in a classification.
      // Counted here rather than in the browser so the tab badge and the panel
      // in the results editor cannot disagree about it. A penalty the editor
      // has already written is done with, however it was typed.
      // Time penalties only: a warning, grid drop or disqualification never
      // reaches the editor, so it is never "not yet entered" either.
      pendingPenalties: reports.filter(
        (r) =>
          r.status === "PENALTY" &&
          r.penaltyKind === "TIME" &&
          r.penaltySeconds > 0 &&
          (r.appliedSeconds ?? null) !== r.penaltySeconds
      ).length,
      // And how many still have nobody on the other side of them. Every one of
      // those is a driver who cannot see the thread they are the subject of.
      unnamed: reports.filter((r) => !r.accusedDriverId && !REPORT_DECIDED.includes(r.status)).length,
    });
  } catch (e) {
    next(e);
  }
});

router.get("/reports/:id", async (req, res, next) => {
  try {
    const report = await dbGetReport(prisma, req.params.id);
    if (!report) return res.status(404).json({ error: "Report not found" });
    const voices = await dbThreadVoices(prisma, report.id, report);
    // The same replay anchor the list carries, so opening a report never shows
    // less than the row it was opened from. Through withSprintRounds like the
    // list: a sprint's or a Division 2 race's row has no round number of its
    // own, and without its round's the anchor had no file to read.
    const race = report.raceId
      ? await prisma.race
          .findUnique({
            where: { id: report.raceId },
            select: { id: true, number: true, track: true, date: true, season: { select: { id: true, number: true } } },
          })
          .catch(() => null)
      : null;
    const [anchored] = await stewardView([report], race ? await withSprintRounds(prisma, [race]) : []);
    res.json({
      report: { ...anchored, reporterTeam: voices.get(String(report.reporterDiscordId || "")) || null },
      // At the desk, "mine" means the office: a PIN admin has no Discord id
      // to match on, and every message written from here is the stewards'.
      messages: (
        await dbMessages(prisma, report.id, req.user?.discordId || null, voices)
      ).map((m) => ({ ...m, mine: m.mine || m.author === "ADMIN" })),
      viewers: await dbViewers(prisma, report.id),
      // The two people a report has by definition, so the desk can shut one of
      // them out of it without going to look up a Discord id. Whoever has no
      // account (a driver who has never signed in) has nothing to shut out and
      // is handed over as null.
      participants: [
        report.reporterDiscordId
          ? { discordId: String(report.reporterDiscordId), name: report.reporterName || "The reporter", role: "REPORTER" }
          : null,
        await accusedDiscordId(prisma, report)
          .then((id) => (id ? { discordId: String(id), name: report.accusedName || "The driver named", role: "ACCUSED" } : null))
          .catch(() => null),
      ].filter(Boolean),
      blocked: await dbBlocks(prisma, report.id),
      attachments: await dbAttachments(prisma, report.id),
      // The same incident's OTHER reports — the ones split off so each driver
      // involved has their own thread. The desk draws a decision box for each,
      // so a two-penalty crash is decided on one screen.
      linked: (await dbLinkedReports(prisma, report).catch(() => [])).map((l) => ({
        id: l.id,
        accusedDriverId: l.accusedDriverId,
        accusedName: l.accusedName,
        status: l.status,
        verdict: l.verdict,
        penaltySeconds: l.penaltySeconds,
        penaltyKind: l.penaltyKind,
      })),
      // The named driver's season so far — their other reports and how each was
      // decided — so a third incident is never decided without the first two
      // in view. Admin-only: the member API never carries it, a driver's
      // record being nobody else's business.
      record: await dbDriverRecord(prisma, report).catch(() => null),
    });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/incident-watch?series=&season=N&last=N -> per person, the
// contacts, wall hits, cuts and in-game penalties the result files counted in
// the season's championship rounds, and the steward reports that named them.
// The arithmetic and the reasons it has no threshold are in
// lib/incidentWatch.js.
//
// The season is the edited series' active one unless ?season= names another,
// and the series' seasons come back with it for the card's switcher. `last`
// narrows it to the latest 3 or 5 rounds that have been run; anything else is
// the whole season.
router.get("/incident-watch", async (req, res, next) => {
  try {
    const scope = await adminSeriesScope(req.query.series);
    const slug = scope?.series?.slug;
    const season = await resolveSeason(prisma, req.query.season, { includePrivate: true, series: slug });
    const seasons = scope ? await seasonIdsOfSeries(prisma, scope.series.id) : [];
    const n = Number(req.query.last);
    const last = WINDOW_CHOICES.includes(n) ? n : 0;
    if (!season) return res.json({ season: null, seasons, last, rounds: [], drivers: [] });

    // The rounds that have been run, in the order they were raced, and the
    // sprint classification of a sprint weekend folded into its event
    // (scoringRaces) — the same races the standings score.
    const rounds = await prisma.race.findMany({
      where: { seasonId: season.id, isSpecialEvent: false, isCompleted: true },
      orderBy: [{ number: "asc" }, { date: "asc" }],
      select: { id: true, number: true, track: true, date: true },
    });
    const { raceIds, sprintChildOf } = await scoringRaces(prisma, rounds);
    const roundOf = new Map(rounds.map((r) => [r.id, r.id]));
    for (const [parentId, childId] of sprintChildOf) roundOf.set(childId, parentId);
    // The reports of a round's Division 2 race are on that race's own row
    // (lib/reportDivision.js) and count under the round like the rest.
    const div2ChildOf = await readDivisionChildren(prisma, rounds.map((r) => r.id));
    for (const [parentId, childId] of div2ChildOf) roundOf.set(childId, parentId);
    const reportRaceIds = [...raceIds, ...div2ChildOf.values()];

    const ph = raceIds.map(() => "?").join(",");
    // Raw like every telemetry read (lib/telemetryRead.js): the columns come
    // from ensureAppSchema and the generated client may not know them.
    const [results, reports, people, nameOverrides] = await Promise.all([
      raceIds.length
        ? prisma.$queryRawUnsafe(
            `SELECT "raceId", "driverId", "status", "contacts", "envContacts", "cuts", "gamePenalties"
             FROM "RaceResult" WHERE "raceId" IN (${ph})`,
            ...raceIds
          )
        : [],
      reportRaceIds.length
        ? prisma
            .$queryRawUnsafe(
              `SELECT "raceId", "accusedDriverId", "status" FROM "Report" WHERE "raceId" IN (${reportRaceIds.map(() => "?").join(",")})`,
              ...reportRaceIds
            )
            .catch(() => [])
        : [],
      getPersonGroups(prisma).catch(() => ({ byDriver: new Map() })),
      getNameOverrides(prisma),
    ]);

    // Every row that has something on the card, whichever season it is from,
    // so a line is never shown as "Unknown driver" for want of a name.
    const involved = new Set([...results.map((r) => r.driverId), ...reports.map((r) => r.accusedDriverId)]);
    const driverRows = await prisma.driver.findMany({
      where: { OR: [{ seasonId: season.id }, { id: { in: [...involved].filter(Boolean) } }] },
      include: { team: { select: { name: true, tier: true, color: true } } },
    });
    const rows = driverRows.map((d) => ({
      id: d.id,
      name: nameOverrides.get(d.id)?.displayName || d.name,
      team: d.team?.name || null,
      teamColor: d.team?.color || null,
      // The TEAM's tier decides, as on the Activity view: a Tier-2 driver
      // parked in the reserve pool is a reserve this season.
      tier: d.team?.tier ?? d.tier,
      isActive: d.isActive,
      // A row of another season is only a name to show; this season's row
      // wins whenever the person has one.
      current: d.seasonId === season.id,
    }));

    const watch = incidentWatch({
      rounds,
      roundOf,
      results,
      reports,
      rows,
      personOf: (id) => personKey(id, people.byDriver),
      last,
    });
    res.json({ season: { id: season.id, number: season.number }, seasons, last, ...watch });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/reports/:id  { status, verdict?, penaltySeconds?, penaltyKind? }
// The whole decision in ONE call, deliberately: the drivers are told the moment
// this lands, and a decision sent in three pieces means they are told the
// outcome before the reasoning has been typed.
router.put("/reports/:id", async (req, res, next) => {
  try {
    const report = await dbGetReport(prisma, req.params.id);
    if (!report) return res.status(404).json({ error: "Report not found" });
    const b = req.body || {};
    const decided = await dbDecideReport(prisma, report, b);
    res.locals.activity = { changes: diffReport(report, decided) };
    res.json({ ok: true, report: decided });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// POST /api/admin/reports/:id/messages  { body }
// The stewards writing in a thread. Its own endpoint rather than the member
// one, because a PIN admin has no Discord login behind them: the member route
// works out who you are from your account and would turn them away. Here the
// office is the author by definition.
router.post("/reports/:id/messages", attachmentUpload.array("files", 4), async (req, res, next) => {
  try {
    const report = await dbGetReport(prisma, req.params.id);
    if (!report) return res.status(404).json({ error: "Report not found" });
    const { messageId } = await dbAddMessage(prisma, report, {
      author: "ADMIN",
      discordId: req.user?.discordId || null,
      name: req.user?.driverName || req.user?.discordName || null,
      body: req.body?.body,
      allowEmpty: (req.files || []).length > 0,
    });
    for (const f of req.files || []) {
      await saveAttachment(prisma, { report, messageId, file: f, uploaderDiscordId: req.user?.discordId || null });
    }
    res.json({
      ok: true,
      messages: (
        await dbMessages(prisma, report.id, req.user?.discordId || null, await dbThreadVoices(prisma, report.id, report))
      ).map((m) => ({ ...m, mine: m.mine || m.author === "ADMIN" })),
      attachments: await dbAttachments(prisma, report.id),
    });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// GET /api/admin/reports/:id/files/:attId — the stewards' side of the same
// gated download. Behind requireAdmin like everything else in this router, so
// a PIN admin (who has no Discord login) can open what the drivers attached.
router.get("/reports/:id/files/:attId", async (req, res, next) => {
  try {
    const report = await dbGetReport(prisma, req.params.id);
    if (!report) return res.status(404).json({ error: "Not found" });
    await serveAttachment(prisma, res, report.id, req.params.attId);
  } catch (e) {
    next(e);
  }
});

// --- saying who a report is about -------------------------------------------
//
// The reports that arrive with nobody named are the in-game presses: webPenalty
// tells the site who pressed the button and nothing else. Until somebody says
// who it was about, that report is a dead end — the other driver cannot see the
// thread they are the subject of, cannot answer it, and a steward has half an
// incident.
//
// The driver who filed it can name them, from their own page (routes/reports.js
// PUT /:id/accused). The stewards can too, and this is that: an evening's
// presses are worked through here, after the race, against the round's own
// result file. Nobody waits for a driver who has gone to bed.
//
// The desk can also CORRECT a name that is already there — a dropdown worked
// through after a long evening will sometimes have the wrong row clicked. The
// reporter's own naming stays once-only (lib/reports.js dbSetAccused); a
// steward's correction goes through dbRepointAccused, which tells the driver
// named by mistake as well as the right one, so nothing is quietly re-aimed.

// One report, one driver. Returns the report as it now stands.
async function nameAccused(reportId, driverId) {
  const report = await dbGetReport(prisma, reportId);
  if (!report) throw Object.assign(new Error("Report not found"), { status: 404 });
  const driver = await prisma.driver
    .findUnique({ where: { id: String(driverId || "") }, select: { id: true, name: true } })
    .catch(() => null);
  if (!driver) throw Object.assign(new Error("No such driver"), { status: 400 });
  // The NAME comes from the roster row, never from the request: it is the
  // byline the thread is read under for the rest of its life.
  const named = { accusedDriverId: driver.id, accusedName: driver.name };
  return report.accusedDriverId
    ? dbRepointAccused(prisma, report, named)
    : dbSetAccused(prisma, report, { ...named, by: "STEWARD" });
}

// PUT /api/admin/reports/:id/accused  { accusedDriverId }
router.put("/reports/:id/accused", async (req, res, next) => {
  try {
    const was = await dbGetReport(prisma, req.params.id);
    const report = await nameAccused(req.params.id, req.body?.accusedDriverId);
    res.locals.activity = { changes: [{ field: "Accused", from: was?.accusedName || "none", to: report?.accusedName || "none" }] };
    res.json({ ok: true, report });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// POST /api/admin/reports/:id/split  { accusedDriverId }
//
// The same incident, about ONE MORE driver. A first-corner mess regularly ends
// with two penalties, and a report can only ever name one driver — a report is
// a private thread between the reporter, ONE accused and the stewards, and its
// decision is one verdict about one driver. Widening either would break both.
// So the second penalty gets a report of its own: this copies the incident —
// round, lap, moment, matched contact, the reporter's own words — into a new
// report naming the second driver, who is let in and told exactly as a fresh
// report tells them. Each driver keeps their own thread and their own decision,
// and the penalties arithmetic (one row per report) never learns anything new.
router.post("/reports/:id/split", async (req, res, next) => {
  try {
    const src = await dbGetReport(prisma, req.params.id);
    if (!src) return res.status(404).json({ error: "Report not found" });
    const driver = await prisma.driver
      .findUnique({ where: { id: String(req.body?.accusedDriverId || "") }, select: { id: true, name: true } })
      .catch(() => null);
    if (!driver) return res.status(400).json({ error: "No such driver" });
    if (String(driver.id) === String(src.accusedDriverId || "")) {
      return res.status(400).json({ error: "This report is already about them" });
    }
    // The two reports stay one incident at the desk: the group id is what lets
    // the open report show a decision box for every driver involved.
    const groupId = await dbEnsureIncidentGroup(prisma, src);
    const report = await dbCreateReport(prisma, {
      incidentGroupId: groupId,
      raceId: src.raceId,
      lap: src.lap,
      reporterDiscordId: src.reporterDiscordId,
      reporterName: src.reporterName,
      accusedDriverId: driver.id,
      accusedName: driver.name,
      // The reporter's own words, with one line under them saying why this
      // thread reads like it was written about the incident as a whole: it was.
      body: `${src.body}\n\n— The stewards split this incident into one report per driver involved; this thread is about ${driver.name}.`,
      source: src.source,
      incidentAt: src.incidentAt,
      contactKph: src.contactKph,
      contactSecond: src.contactSecond,
      contactIndex: src.contactIndex,
    });
    res.json({ ok: true, report });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// GET /api/admin/races/:id/report-penalties -> what the stewards decided for
// this round, and how much of it has actually reached the classification.
//
// `decided` is the reports themselves, unchanged, and `perDriver` is the same
// thing grouped the way the results editor is shaped — one penalty cell per
// driver, two incidents in an evening adding up in it — with what is still
// OUTSTANDING against what has already been written.
//
// That last figure is what the editor fills in with. Deciding a penalty in the
// Reports tab still never writes into a classification by itself; the editor
// types the seconds and a human saves them, the same as always. It just no
// longer depends on anybody remembering that they agreed to five.
router.get("/races/:id/report-penalties", async (req, res, next) => {
  try {
    const [decided, perDriver] = await Promise.all([
      dbDecidedForRace(prisma, req.params.id),
      dbPenaltiesForRace(prisma, req.params.id),
    ]);
    res.json({ decided, perDriver });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/races/:id/report-penalties/applied  { reportIds }
//
// "Those seconds are in the classification now." Sent by the results editor
// AFTER a save has gone through, never before — what is stored on the report
// has to follow what is stored on the race, or a save that failed would leave
// the penalty marked as entered and it would never be typed again.
//
// Idempotent by construction (lib/reports.js stamps the decided figure rather
// than adding to it), so an editor that saves twice, or two admins saving the
// same round, cannot make a penalty count twice.
router.post("/races/:id/report-penalties/applied", async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.reportIds) ? req.body.reportIds : [];
    // Only reports of THIS round. The editor sends back what it filled in, and
    // that list has no business reaching another race's reports.
    const mine = new Set((await dbDecidedForRace(prisma, req.params.id)).map((r) => r.id));
    const marked = await dbMarkPenaltiesApplied(prisma, ids.filter((id) => mine.has(String(id))));
    res.json({ ok: true, marked, perDriver: await dbPenaltiesForRace(prisma, req.params.id) });
  } catch (e) {
    next(e);
  }
});

// Letting somebody else into one thread (a witness, a team mate). Per report,
// never a blanket permission.
router.post("/reports/:id/viewers", async (req, res, next) => {
  try {
    let { discordId, name, driverId } = req.body || {};
    // Picked from the roster: resolve the driver to the id their login uses,
    // through the person links like everything else, so an admin never has to
    // go and copy an 18-digit number out of Discord.
    if (driverId) {
      const d = await prisma.driver.findUnique({ where: { id: String(driverId) }, select: { id: true, name: true } });
      if (!d) return res.status(400).json({ error: "No such driver" });
      const map = await discordIdsForDrivers(prisma, [d.id]).catch(() => new Map());
      discordId = map.get(d.id) || null;
      name = name || d.name;
      if (!discordId) {
        return res.status(400).json({
          error: `${d.name} has never signed in with Discord, so there is no account to let in.`,
        });
      }
    }
    if (!/^\d{5,25}$/.test(String(discordId || ""))) {
      return res.status(400).json({ error: "That is not a Discord user ID" });
    }
    // Like the block route: no viewer row (and no bell) for a report that isn't there.
    if (!(await dbGetReport(prisma, req.params.id))) return res.status(404).json({ error: "Report not found" });
    const viewers = await dbAddViewer(prisma, req.params.id, discordId, name);
    // Tell them, otherwise being let in is a thing that happened silently and
    // they only find out if they happen to look.
    await dbCreateNotification(prisma, {
      type: "REPORT",
      title: "You were added to an incident report",
      body: "The stewards have let you read an incident report.",
      link: `/reports?id=${req.params.id}`,
      recipientId: String(discordId),
      dedupeKey: `report_viewer:${req.params.id}:${discordId}`,
    }).catch(() => {});
    res.json({ ok: true, viewers });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

// Shutting somebody OUT of one thread. Stronger than removing a viewer: this
// beats being the reporter or the driver the report names, which are the two
// claims on a thread that nothing else can take away. It exists because a
// report is a conversation between two people who have just crashed into each
// other, and now and then one of them writes something that has no business
// being in it.
//
// What it does NOT do is delete what they wrote. The thread is the record of
// how a decision was reached, and an admin removing the evidence of the reason
// they removed somebody is the one thing this must not quietly do.
router.post("/reports/:id/blocks", async (req, res, next) => {
  try {
    const { discordId, name } = req.body || {};
    if (!/^\d{5,25}$/.test(String(discordId || ""))) {
      return res.status(400).json({ error: "That is not a Discord user ID" });
    }
    const report = await dbGetReport(prisma, req.params.id);
    if (!report) return res.status(404).json({ error: "Report not found" });
    const blocked = await dbBlockPerson(prisma, req.params.id, discordId, name);
    // Not told. Being shut out of a thread is not a conversation, and a
    // notification saying so is an invitation to carry it on somewhere else.
    res.json({ ok: true, blocked, viewers: await dbViewers(prisma, req.params.id) });
  } catch (e) {
    next(e);
  }
});

router.delete("/reports/:id/blocks/:discordId", async (req, res, next) => {
  try {
    res.json({ ok: true, blocked: await dbUnblockPerson(prisma, req.params.id, req.params.discordId) });
  } catch (e) {
    next(e);
  }
});

router.delete("/reports/:id/viewers/:discordId", async (req, res, next) => {
  try {
    res.json({ ok: true, viewers: await dbRemoveViewer(prisma, req.params.id, req.params.discordId) });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/reports-retention { days }
// How long a DECIDED report keeps its pictures. 0 = forever, the default.
// Sweeping on save means "did that work" is answered immediately rather than
// within the hour.
router.get("/reports-retention", async (req, res, next) => {
  try {
    res.json({ days: await readFileRetentionDays(prisma), choices: RETENTION_CHOICES });
  } catch (e) {
    next(e);
  }
});

router.put("/reports-retention", async (req, res, next) => {
  try {
    const days = await writeFileRetentionDays(prisma, req.body?.days);
    const swept = await sweepReportFiles(prisma).catch(() => ({ removed: 0 }));
    res.json({ ok: true, days, removed: swept.removed });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/reports-ingest — the in-game webPenalty app's key.
//
// Until a key is saved, POST /api/reports/ingest answers 503 to everything, so
// this switch IS the feature's on/off. Generated here rather than typed: it is
// a bearer token that has to travel in a URL (the app cannot set headers), so
// it should be long and random and never something a human chose.
router.get("/reports-ingest", async (req, res, next) => {
  try {
    const row = await prisma.setting.findUnique({ where: { key: "report_ingest_key" } }).catch(() => null);
    const key = row?.value || "";
    res.json({ configured: !!key, key: key || null });
  } catch (e) {
    next(e);
  }
});

router.put("/reports-ingest", async (req, res, next) => {
  try {
    // "" switches in-game reporting off again.
    const on = req.body?.enabled !== false;
    const value = on ? randomUUID().replace(/-/g, "") : "";
    await prisma.setting.upsert({
      where: { key: "report_ingest_key" },
      create: { key: "report_ingest_key", value },
      update: { value },
    });
    res.json({ ok: true, configured: !!value, key: value || null });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/telemetry-ingest — the in-game telemetry recorder's key.
//
// THE KEY IS PERMANENT. It rides inside a config line that lives in the race
// server's hosting panel, written by whoever runs that server — usually not
// the person clicking here. The first design cleared the key on "switch off"
// and minted a fresh one on "switch on", which silently invalidated that
// config line; the league asked for the opposite guarantee: one key, forever.
// So off/on is now a separate flag (Setting telemetry_ingest_off) and the key,
// once minted, is never replaced from this UI. If a leaked key ever forces a
// rotation, that is a deliberate database edit, not a button.
//
// ONE PER SERIES (lib/telemetryKeys.js): the key is how a lap says which
// league's server it came from, so each league mints its own and pastes its
// own line into its own server. ?series= names the league, as everywhere.
router.get("/telemetry-ingest", async (req, res, next) => {
  try {
    const series = await telemetrySeries(req);
    if (!series) return res.status(404).json({ error: "Series not found" });
    const { key, paused } = await readIngestConfig(prisma, series.slug);
    res.json({
      series: series.slug,
      seriesName: series.name,
      configured: !!key && !paused,
      key: key || null,
      // The card needs to know "off but the key survives" apart from "never
      // had one": the first switches back on with the same key, the second
      // mints the one key this league will ever have.
      keyKept: !!key,
      // scriptVersion rides along so the snippet the card prints carries the
      // current &v= — the drivers' game caches the script by URL, so a changed
      // recorder is only reachable through a changed line (lib/telemetryScript.js).
      scriptVersion: telemetryScript().version,
    });
  } catch (e) {
    next(e);
  }
});

// A key may be GIVEN once — only while none exists yet (settled up front, or
// re-entered after a database loss). The shape rule, the permanence rule and
// the one new rule — no two series on one key, or their laps could not be told
// apart — live in lib/telemetryKeys.js next to the reverse lookup the ingest
// does, the one place that has to agree with itself about what a key is.
router.put("/telemetry-ingest", async (req, res, next) => {
  try {
    const series = await telemetrySeries(req);
    if (!series) return res.status(404).json({ error: "Series not found" });
    const on = req.body?.enabled !== false;
    const given = typeof req.body?.key === "string" ? req.body.key : "";

    if (!on) {
      // Pause, never forget: the key stays put so the race server's config
      // line stays valid for the day recording is switched back on.
      const { key } = await readIngestConfig(prisma, series.slug);
      await setIngestPaused(prisma, series.slug, true);
      return res.json({ ok: true, series: series.slug, configured: false, key: null, keyKept: !!key });
    }

    const made = await ensureIngestKey(prisma, series.slug, given);
    if (!made.ok) return res.status(made.status).json({ error: made.error });
    res.json({ ok: true, series: series.slug, configured: true, key: made.key, keyKept: true });
  } catch (e) {
    next(e);
  }
});

// GET /api/admin/telemetry-activity — is anything actually arriving.
//
// The recording half of this feature is silent by design: the in-game script
// draws nothing, and a refused post is a status code nobody sees. So an empty
// comparison looked identical whether the race server never handed the script
// out, the key had been re-minted underneath it, or the cars were posting and
// nobody had set a clean lap yet. This is what tells those apart — counters
// since the process started (lib/telemetryIngestLog.js), plus what is on disk,
// which is the part that survives a restart.
router.get("/telemetry-activity", async (req, res, next) => {
  try {
    const series = await telemetrySeries(req);
    if (!series) return res.status(404).json({ error: "Series not found" });
    const season = await activeSeasonForTelemetry(series.slug);
    res.json({
      season,
      ...readTelemetryActivity(series.slug),
      // `legacy` for the same reason the read endpoints pass it: laps recorded
      // before the store had seasons can only belong to the one running now.
      stored: telemetryStoredSummary(series.slug, season, true),
    });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/telemetry-visibility — who may READ the recorded laps.
//
// Separate from the key above, and that separation is the feature: the key
// decides whether cars record, this decides whether the league gets to look.
// Recording runs for a while at the stewards' desk first, and when the
// comparison has proved itself this opens the same view to the members' side
// without a deploy.
router.get("/telemetry-visibility", async (req, res, next) => {
  try {
    res.json({ public: await isTelemetryPublic(prisma) });
  } catch (e) {
    next(e);
  }
});

router.put("/telemetry-visibility", async (req, res, next) => {
  try {
    const on = await setTelemetryPublic(prisma, req.body?.public === true);
    res.json({ ok: true, public: on });
  } catch (e) {
    next(e);
  }
});

// GET/PUT /api/admin/widgets-visibility — the Widgets section of the profile:
// admins only while the widgets are tried out, then everyone's
// (lib/widgetsPage.js). Its Android half has a switch of its own; a PUT changes
// whichever of `public` and `androidPublic` it names.
router.get("/widgets-visibility", async (req, res, next) => {
  try {
    res.json({ public: await isWidgetsPagePublic(prisma), androidPublic: await isAndroidWidgetsPublic(prisma) });
  } catch (e) {
    next(e);
  }
});

router.put("/widgets-visibility", async (req, res, next) => {
  try {
    if (typeof req.body?.public === "boolean") await setWidgetsPagePublic(prisma, req.body.public);
    if (typeof req.body?.androidPublic === "boolean") await setAndroidWidgetsPublic(prisma, req.body.androidPublic);
    res.json({ ok: true, public: await isWidgetsPagePublic(prisma), androidPublic: await isAndroidWidgetsPublic(prisma) });
  } catch (e) {
    next(e);
  }
});

// The series a telemetry request is about: ?series=, or the primary one. The
// admin's own list, so a private series — which is what a league is while its
// recorder is being set up — resolves like any other.
async function telemetrySeries(req) {
  return resolveSeries(prisma, req.query.series, { includePrivate: true });
}

// The season a lap sits in, when the caller did not name one. Telemetry is
// stored per season because the cars change with it (lib/telemetryLaps.js).
async function activeSeasonForTelemetry(series) {
  try {
    return Number((await resolveSeason(prisma, null, { includePrivate: true, series }))?.number) || 0;
  } catch {
    return 0;
  }
}

// Without a lap id: every lap that driver has at this track. With one: that
// lap alone. Removing a modded-car time is one lap; removing somebody who
// should not be in the list at all is all of them.
router.delete("/telemetry-laps/:trackKey/:steamId/:lapId?", async (req, res, next) => {
  try {
    const series = await telemetrySeries(req);
    if (!series) return res.status(404).json({ error: "Series not found" });
    // ?season=<n>, the same parameter the read endpoints take; without one,
    // the season running now.
    const ok = deleteTelemetryLap(
      series.slug,
      Number(req.query.season) || (await activeSeasonForTelemetry(series.slug)),
      req.params.trackKey,
      req.params.steamId,
      req.params.lapId ?? null
    );
    if (!ok) return res.status(404).json({ error: "No lap stored there" });
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// ---------------------------------------------------------------------------
// ONE TRACK'S TIMES OUT AFTER A CAR CHANGE (lib/lapWipe.js)
// ---------------------------------------------------------------------------
// The car's data file changed while the server sat on a track: the telemetry
// laps and carried training times of that circuit go, narrowed by car and by
// "recorded before" so laps already driven with the new data stay.

// GET /api/admin/lap-wipe?series=  -> the season's times, circuit by circuit
// and car by car, and what the server is on now
router.get("/lap-wipe", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const board = getLiveBoard(scope.serverKey);
    const trackKey = String(board?.session?.trackKey || "");
    res.json({
      series: scope.seriesRow.slug,
      seriesName: scope.seriesRow.name,
      season: scope.seasonNumber,
      // Each circuit under the name the rest of the site uses for it, where it
      // has one, rather than the game's folder name.
      circuits: wipePreview(scope.seriesRow.slug, scope.seasonNumber).circuits.map((c) => {
        let pretty = null;
        try {
          pretty = trackKeyFor(c.name) ? displayNameFor(groupKeyFor(c.name)) : null;
        } catch {
          pretty = null;
        }
        return { ...c, name: pretty || c.name };
      }),
      // The circuit the card opens on, and when the session the server is in
      // began: a data file only takes effect after a restart, so that moment
      // (or an earlier one) is the line between old and new laps.
      current: trackKey
        ? {
            circuit: baseTrackOf(trackKey),
            trackName: board.session.trackName || "",
            sessionType: board.session.type || "",
            startedAt: Number.isFinite(board.session.startedAt) ? new Date(board.session.startedAt).toISOString() : null,
          }
        : null,
    });
  } catch (e) {
    next(e);
  }
});

// POST /api/admin/lap-wipe?series=  { circuit, cars: [..], before?, dryRun? }
// Takes the telemetry laps and carried training times on that circuit (every
// layout) of the picked cars, only those recorded before `before` when given.
// `dryRun` counts and changes nothing.
router.post("/lap-wipe", async (req, res, next) => {
  try {
    const scope = await trainingScope(req.query.series || req.body?.series);
    if (!scope) return res.status(404).json({ error: "Series not found, or it has no season" });
    const { seriesRow, seasonNumber } = scope;
    const circuit = String(req.body?.circuit || "");
    if (!isTrackKey(circuit)) return res.status(400).json({ error: "Pick the track" });
    const cars = Array.isArray(req.body?.cars) ? req.body.cars.map((c) => String(c ?? "")).slice(0, 50) : [];
    if (!cars.length) return res.status(400).json({ error: "Pick the car whose times should go" });
    const before = req.body?.before ? String(req.body.before) : null;
    if (before && !Number.isFinite(Date.parse(before))) return res.status(400).json({ error: "That date is not a date" });
    const dryRun = !!req.body?.dryRun;

    const done = wipeSeasonTimes(seriesRow.slug, seasonNumber, lapFilter({ circuit, cars, before }), { dryRun });
    if (!dryRun) {
      await refreshBoardScopes();
      console.log(
        `[lap-wipe] ${seriesRow.slug} season ${seasonNumber}, ${circuit}, cars ${cars.join(", ")}` +
          `${before ? ` before ${before}` : ""}: ${done.telemetryLaps} telemetry laps, ${done.boardLaps} carried times; ` +
          `kept in ${done.archivedTo || "-"}`
      );
    }
    res.json({ ok: true, dryRun, season: seasonNumber, telemetryLaps: done.telemetryLaps, boardLaps: done.boardLaps });
  } catch (e) {
    next(e);
  }
});

// The pictures go with it. A private conversation that has been deleted but
// left its clips in a folder has not been deleted.
router.delete("/reports/:id", async (req, res, next) => {
  try {
    removeAttachmentFiles(req.params.id, await dbDeleteReport(prisma, req.params.id));
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// Several at once, ticked in the list. A race night can leave a dozen in-game
// reports nobody wants, and clicking through them one by one is the whole
// evening again.
router.post("/reports/bulk-delete", async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))].slice(0, 500) : [];
    if (!ids.length) return res.status(400).json({ error: "No reports picked" });
    for (const id of ids) removeAttachmentFiles(id, await dbDeleteReport(prisma, id));
    res.json({ ok: true, deleted: ids.length });
  } catch (e) {
    next(e);
  }
});

// --- Team sign-ups (lib/teamSignups.js) -------------------------------------
// The form on a series' home page where members ask for a team for the coming
// season. Here: open or close it, and read what came in.

// GET /api/admin/team-signups -> { settings, series, items, newCount }
router.get("/team-signups", async (req, res, next) => {
  try {
    const [settings, series, items] = await Promise.all([
      readSignupSettings(prisma),
      dbListSeries(prisma, { includePrivate: true }),
      dbListSignups(prisma),
    ]);
    res.json({
      settings,
      series: series.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
      items,
      newCount: items.filter((i) => i.status === "NEW" && !i.coveredBy).length,
    });
  } catch (e) {
    next(e);
  }
});

// PUT /api/admin/team-signups/settings { open?, seriesId?, label? }
router.put("/team-signups/settings", async (req, res, next) => {
  try {
    const patch = {};
    for (const k of ["open", "seriesId", "label"]) if (req.body && k in req.body) patch[k] = req.body[k];
    if (patch.seriesId) {
      const all = await dbListSeries(prisma, { includePrivate: true });
      if (!all.some((s) => s.id === patch.seriesId)) return res.status(400).json({ error: "Unknown series" });
    }
    res.json({ ok: true, settings: await writeSignupSettings(prisma, patch) });
  } catch (e) {
    next(e);
  }
});

// PATCH /api/admin/team-signups/:id { status: NEW | DONE }
router.patch("/team-signups/:id", async (req, res, next) => {
  try {
    await dbSetSignupStatus(prisma, String(req.params.id), req.body?.status);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

router.delete("/team-signups/:id", async (req, res, next) => {
  try {
    await dbDeleteSignup(prisma, String(req.params.id));
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// --- Feedback (bug reports & feature wishes from the site) -------------------
// Written by anyone through the floating Feedback button (routes/feedback.js);
// read, sorted and worked through here. Private throughout — a report can name
// a driver or quote something said in Discord, so it never leaves this tab.

router.get("/feedback", async (req, res, next) => {
  try {
    const items = await dbListFeedback(prisma);
    // The tab's badge counts everything the office still owes an answer: reports
    // nobody has touched, plus threads where the sender wrote back last (which
    // can sit under an entry that was long since marked done).
    const needsAttention = (i) => {
      if (i.status === "NEW") return true;
      const last = i.replies[i.replies.length - 1];
      return !!last && last.author === "SENDER";
    };
    res.json({ items, newCount: items.filter(needsAttention).length });
  } catch (e) {
    next(e);
  }
});

router.patch("/feedback/:id", async (req, res, next) => {
  try {
    const existing = await dbGetFeedback(prisma, req.params.id);
    if (!existing) return res.status(404).json({ error: "Not found" });
    const item = await dbUpdateFeedback(prisma, req.params.id, {
      status: req.body?.status,
      adminNote: req.body?.adminNote,
    });
    res.json({ ok: true, item });
  } catch (e) {
    next(e);
  }
});

router.delete("/feedback/:id", async (req, res, next) => {
  try {
    await dbDeleteFeedback(prisma, req.params.id);
    res.json({ ok: true });
  } catch (e) {
    next(e);
  }
});

// Answer a piece of feedback. The reply lands in the sender's notification bell
// with a link to their own /feedback page, where they can write back — so this
// is a conversation, not a receipt. Only works for a sender who was signed in;
// a logged-out one left a contact line instead and has to be reached there.
// `status` may ride along, since answering and filing usually happen in one go.
// Pictures come as multipart field "images" (up to four), with or without words.
router.post("/feedback/:id/reply", feedbackImageUpload, async (req, res, next) => {
  try {
    const entry = await dbGetFeedback(prisma, req.params.id);
    if (!entry) return res.status(404).json({ error: "Not found" });
    if (!entry.discordId) {
      return res.status(400).json({
        error: "This was sent without a login, so there's no account to answer to.",
      });
    }
    const images = saveFeedbackImages(entry.id, checkFeedbackImages(req.files));
    let reply;
    try {
      reply = await dbAddFeedbackReply(prisma, {
        feedbackId: entry.id,
        author: "ADMIN",
        // A designated Discord admin signs with their name; the PIN admin has no
        // name to give, so the thread simply says it came from the league office.
        authorName: req.user?.driverName || req.user?.discordName || null,
        body: req.body?.body,
        images,
      });
    } catch (e) {
      discardFeedbackImages(entry.id, images);
      throw e;
    }
    if (req.body?.status !== undefined) {
      await dbUpdateFeedback(prisma, entry.id, { status: req.body.status });
    }
    // Never make the admin's request wait on (or fail with) a bell write.
    notifySenderOfReply(prisma, entry, reply).catch(() => {});
    res.json({ ok: true, item: await dbGetFeedback(prisma, entry.id) });
  } catch (e) {
    next(e);
  }
});

// A picture from a feedback thread, for the Feedback tab. Behind requireAdmin
// like the rest of this router; fetched with the admin's token and shown from
// memory, never linked.
router.get("/feedback/:id/images/:imageId", async (req, res, next) => {
  try {
    const entry = await dbGetFeedback(prisma, req.params.id);
    if (!entry) return res.status(404).json({ error: "Not found" });
    serveFeedbackImage(res, entry, req.params.imageId);
  } catch (e) {
    next(e);
  }
});

export default router;
