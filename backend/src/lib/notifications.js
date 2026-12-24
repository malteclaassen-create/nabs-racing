// ---------------------------------------------------------------------------
// In-site notifications: the bell in the nav bar. One row per event; a row
// with recipientId = null is a broadcast every member sees, a row with a
// discordId is personal (e.g. "you got the seat"). Read state is one
// timestamp per member (MemberAccount.notificationsSeenAt) — opening the bell
// marks everything seen, which is exactly how members use it.
//
// Like MemberAccount/Download/Series, managed via raw SQL (the running dev
// server locks the generated Prisma client on Windows). Keep in sync with the
// Notification model in prisma/schema.prisma.
//
// Every notify* helper is best-effort by design: a notification must never
// fail or slow down the admin action / member action that caused it.
// ---------------------------------------------------------------------------
import { randomUUID } from "crypto";
import { TRACK_EDITOR_ENABLED } from "./features.js";
import { raceKickoff } from "./raceKickoff.js";
import { readRaceTypes } from "./raceTypes.js";
import { readHiddenRaceIds } from "./attendanceHidden.js";
import { unlockStateFor, CARD_EDITIONS } from "./cardEditions.js";
import { getAdminDiscordIds } from "./adminUsers.js";
import { dbListSeries } from "./series.js";
import { stillToAnswer, reachableDiscordIds, splitByReach } from "./stillToAnswer.js";
import { cardUnlockInputs } from "../services/driverProfileService.js";
import { readReserveRules, seatBlock } from "./reserveRules.js";
import { pushNotification } from "./push.js";

// Type keys the frontend maps to icons: RESULTS | REMINDER | DOWNLOAD | MARKET.
// New kinds (achievements, card frames, ...) just add a key + an icon.

function shapeNotification(r) {
  return {
    id: r.id,
    type: r.type,
    title: r.title,
    body: r.body ?? null,
    link: r.link ?? null,
    createdAt: r.createdAt,
    unread: !!Number(r.unread ?? 0),
  };
}

// dedupeKey makes an event idempotent: re-saving the same race's results or
// re-registering reminders can never post twice (unique index + OR IGNORE).
export async function dbCreateNotification(
  prisma,
  { type, title, body = null, link = null, recipientId = null, dedupeKey = null }
) {
  const id = randomUUID();
  const now = new Date().toISOString();
  const added = await prisma.$executeRaw`
    INSERT OR IGNORE INTO "Notification"
      ("id","type","title","body","link","recipientId","dedupeKey","createdAt")
    VALUES (${id}, ${type}, ${title}, ${body}, ${link}, ${recipientId}, ${dedupeKey}, ${now})`;
  // Only an entry that is really new rings a phone, never a repeat.
  if (Number(added) > 0) pushNotification(prisma, { id, type, title, body, link, recipientId, dedupeKey });
}

// Admin to-dos (type ADMIN: a server reset to answer, a login without a
// driver, a raised hand, a seat given back) are not bell entries. They are
// work, and work is listed where it is done: the To do card at the top of the
// admin area (GET /api/admin/attention). In the bell they read like news, sat
// there after the job was done, and a busy week of resets buried everything a
// member is actually told there. The rows are still written — the admin card
// reads the given-back seats from them — the bell just does not show them.
const BELL_EXCLUDES_TYPE = "ADMIN";

// A driver an article names gets a personal MENTION for it (routes/news.js).
// With the "new article" broadcast on as well, that member would read about
// the same article twice, so for them the broadcast steps aside: one entry per
// article, and it is the one that says they are in it.

// Everything a member can see, newest first: broadcasts + their personal ones,
// each flagged unread relative to when they last opened the bell.
export async function dbListNotificationsFor(prisma, discordId, limit = 30) {
  const rows = await prisma.$queryRaw`
    SELECT n.*,
      CASE WHEN n."createdAt" > COALESCE(m."notificationsSeenAt", '') THEN 1 ELSE 0 END AS unread
    FROM "Notification" n
    LEFT JOIN "MemberAccount" m ON m."discordId" = ${discordId}
    WHERE (n."recipientId" IS NULL OR n."recipientId" = ${discordId})
      AND n."type" <> ${BELL_EXCLUDES_TYPE}
      AND NOT (n."type" = 'NEWS' AND n."recipientId" IS NULL AND EXISTS (
        SELECT 1 FROM "Notification" p
        WHERE p."type" = 'MENTION' AND p."recipientId" = ${discordId} AND p."link" = n."link"))
    ORDER BY n."createdAt" DESC
    LIMIT ${limit}`;
  return rows.map(shapeNotification);
}

export async function dbUnreadCount(prisma, discordId) {
  const rows = await prisma.$queryRaw`
    SELECT COUNT(*) AS n
    FROM "Notification" n
    WHERE ("recipientId" IS NULL OR "recipientId" = ${discordId})
      AND "type" <> ${BELL_EXCLUDES_TYPE}
      AND NOT (n."type" = 'NEWS' AND n."recipientId" IS NULL AND EXISTS (
        SELECT 1 FROM "Notification" p
        WHERE p."type" = 'MENTION' AND p."recipientId" = ${discordId} AND p."link" = n."link"))
      AND "createdAt" > COALESCE(
        (SELECT "notificationsSeenAt" FROM "MemberAccount" WHERE "discordId" = ${discordId}), '')`;
  return Number(rows[0]?.n || 0);
}

export async function dbMarkNotificationsSeen(prisma, discordId) {
  await prisma.$executeRaw`
    UPDATE "MemberAccount" SET "notificationsSeenAt" = ${new Date().toISOString()}
    WHERE "discordId" = ${discordId}`;
}

// --- league-wide notification settings (admin-only) ---------------------------
// Who gets notified about what is a LEAGUE decision, not a per-member one, so
// it lives in one admin-edited Setting blob (same pattern as Race Info).
// Admin tab "Notifications"; readable with a short cache since every event
// trigger consults it.

export const NOTIFY_SETTINGS_KEY = "notification_settings";

// The reminder offsets the admin can enable (hours before kickoff).
export const REMINDER_OFFSETS = [72, 24, 6, 1];

export const ATTENDANCE_STATUSES = ["ACCEPTED", "DECLINED", "TENTATIVE"];

export const NOTIFY_DEFAULTS = {
  results: true, // "results are in" broadcast
  photos: true, // "photos from the round are up" broadcast (first batch only)
  downloads: true, // "new download" broadcast
  // The news (lib/news.js). Both off until the league switches them on.
  newsPublished: false, // "new article" broadcast, once per article when it is first published
  newsDrafts: false, // personal note to writers and admins when the site has drafted a race report
  newsMentions: true, // personal note to a driver a writer's article names (routes/news.js, notifyMentions)
  seatOffers: "reserves", // who hears about seat offers: "reserves" | "all" | "off"
  seatFilled: true, // personal "you got the seat" note to the picked reserve
  adminAlerts: true, // no longer read: admin to-dos are the admin area's To do card now (kept so stored settings round-trip)
  reminders: [24], // race reminders, hours before kickoff
  trainingReminders: true, // do the reminders above also cover training sessions?
  attendanceOpenDays: null, // sign-up opens N days before race day (null = always open)
  attendanceOpenHour: 8, // ... at this hour, German time
  attendanceOpenNotify: true, // broadcast the moment the sign-up opens
  // Which answers members can give (and which columns the page shows). An
  // answer taken out of this list is gone for real: no button, the API refuses
  // it, the Discord post drops the column, and answers already given with it
  // are cleared when the setting is saved (see withdrawAnswersNoLongerOffered).
  attendanceShow: [...ATTENDANCE_STATUSES],
};

export function sanitizeNotifySettings(input) {
  const o = input && typeof input === "object" ? input : {};
  return {
    results: o.results !== false,
    photos: o.photos !== false,
    downloads: o.downloads !== false,
    newsPublished: o.newsPublished === true,
    newsDrafts: o.newsDrafts === true,
    newsMentions: o.newsMentions !== false,
    seatOffers: ["reserves", "all", "off"].includes(o.seatOffers) ? o.seatOffers : "reserves",
    seatFilled: o.seatFilled !== false,
    adminAlerts: o.adminAlerts !== false,
    reminders: REMINDER_OFFSETS.filter((h) =>
      (Array.isArray(o.reminders) ? o.reminders : NOTIFY_DEFAULTS.reminders).map(Number).includes(h)
    ),
    trainingReminders: o.trainingReminders !== false,
    attendanceOpenDays:
      Number.isFinite(Number(o.attendanceOpenDays)) && Number(o.attendanceOpenDays) >= 1
        ? Math.min(21, Math.round(Number(o.attendanceOpenDays)))
        : null,
    attendanceOpenHour:
      Number.isFinite(Number(o.attendanceOpenHour)) && Number(o.attendanceOpenHour) >= 0 && Number(o.attendanceOpenHour) <= 23
        ? Math.round(Number(o.attendanceOpenHour))
        : NOTIFY_DEFAULTS.attendanceOpenHour,
    attendanceOpenNotify: o.attendanceOpenNotify !== false,
    attendanceShow: (() => {
      const arr = Array.isArray(o.attendanceShow)
        ? ATTENDANCE_STATUSES.filter((s) => o.attendanceShow.includes(s))
        : [...ATTENDANCE_STATUSES];
      // Hiding every column would make the page pointless — fall back to all.
      return arr.length ? arr : [...ATTENDANCE_STATUSES];
    })(),
  };
}

// When the sign-up for a race opens: N days before the race DAY (not the exact
// kickoff instant), at the configured hour German time — so "5 days, 8:00" for
// a Friday-evening race means Sunday 08:00. null = no gate, always open.
export function attendanceOpensAt(race, settings) {
  if (!settings?.attendanceOpenDays) return null;
  const kick = raceKickoff(race?.date);
  if (!kick) return null;
  // The race's calendar day in Berlin, walked back N days (UTC-noon anchor so
  // DST shifts can't move the calendar date).
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", dateStyle: "short" })
    .format(kick)
    .split("-")
    .map(Number);
  const anchor = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2], 12));
  anchor.setUTCDate(anchor.getUTCDate() - settings.attendanceOpenDays);
  // That day at the configured Berlin wall-clock hour (try both DST offsets).
  const h = settings.attendanceOpenHour;
  for (const offset of [2, 1]) {
    const t = new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate(), h - offset));
    if (Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hour12: false }).format(t)) === h) {
      return t;
    }
  }
  return new Date(Date.UTC(anchor.getUTCFullYear(), anchor.getUTCMonth(), anchor.getUTCDate(), h - 1));
}

const SETTINGS_CACHE_MS = 30_000;
let settingsCache = { value: null, at: 0 };

export async function readNotifySettings(prisma) {
  const now = Date.now();
  if (!settingsCache.value || now - settingsCache.at > SETTINGS_CACHE_MS) {
    let value = { ...NOTIFY_DEFAULTS };
    try {
      const row = await prisma.setting.findUnique({ where: { key: NOTIFY_SETTINGS_KEY } });
      if (row) value = sanitizeNotifySettings(JSON.parse(row.value));
    } catch {
      /* unreadable blob: defaults */
    }
    settingsCache = { value, at: now };
  }
  return settingsCache.value;
}

export async function writeNotifySettings(prisma, input) {
  const clean = sanitizeNotifySettings(input);
  const value = JSON.stringify(clean);
  await prisma.setting.upsert({
    where: { key: NOTIFY_SETTINGS_KEY },
    update: { value },
    create: { key: NOTIFY_SETTINGS_KEY, value },
  });
  settingsCache = { value: clean, at: Date.now() }; // takes effect immediately
  return clean;
}

// An answer the admin has just switched off (say, Tentative) may already be
// sitting on upcoming races. Those answers cannot stay: the column is gone
// from the page and the post, and "maybe" is exactly the answer the admin no
// longer wants to plan around. So they are taken back, and each member who
// gave one gets a personal bell note asking them to answer again with what is
// still on offer. Completed races keep their history untouched.
//
// Returns { removed, races, members } for the admin's feedback line; `races`
// are the ids touched, so the caller can refresh their Discord posts.
export async function withdrawAnswersNoLongerOffered(prisma, statuses) {
  const gone = ATTENDANCE_STATUSES.filter((s) => statuses.includes(s));
  if (!gone.length) return { removed: 0, races: [], members: 0 };
  const where = { status: { in: gone }, race: { isCompleted: false } };
  const rows = await prisma.raceRsvp.findMany({
    where,
    include: {
      race: { select: { id: true, number: true, track: true, seasonId: true } },
      driver: { select: { id: true, name: true, discordUserId: true } },
    },
  });
  if (!rows.length) return { removed: 0, races: [], members: 0 };
  await prisma.raceRsvp.deleteMany({ where });

  const word = (s) => s[0] + s.slice(1).toLowerCase();
  const stillOffered = ATTENDANCE_STATUSES.filter((s) => !gone.includes(s)).map(word).join(" or ");
  const told = new Set();
  for (const r of rows) {
    const to = r.driver?.discordUserId;
    if (!to) continue;
    const key = `${r.race.id}:${to}`;
    if (told.has(key)) continue;
    told.add(key);
    const prefix = await seriesPrefixForSeason(prisma, r.race.seasonId);
    await dbCreateNotification(prisma, {
      type: "REMINDER",
      title: `Please answer again for ${roundName(r.race)} at ${r.race.track}`,
      body: `Your "${word(r.status)}" answer was taken back because that option is no longer offered. Please tell us ${stillOffered}.`,
      link: `${prefix}/attendance?race=${r.race.id}`,
      recipientId: to,
      dedupeKey: `answer-withdrawn:${r.race.id}:${to}:${Date.now()}`,
    }).catch(() => {});
  }
  const races = [...new Set(rows.map((r) => r.race.id))];
  return { removed: rows.length, races, members: told.size };
}

// --- helpers shared by the notify* functions --------------------------------

// The /s/<slug> URL prefix of the series a season belongs to, so notification
// links land inside the right series. "" when unresolvable (fresh DB).
async function seriesPrefixForSeason(prisma, seasonId) {
  if (!seasonId) return "";
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT se."slug" AS slug FROM "Season" s JOIN "Series" se ON se."id" = s."seriesId" WHERE s."id" = ?`,
      seasonId
    );
    return rows[0]?.slug ? `/s/${rows[0].slug}` : "";
  } catch {
    return "";
  }
}

// A PRIVATE season (an upcoming one the admin is still building) must never
// broadcast — results imports and market changes there stay invisible until
// the season is published. isPublic is a raw-SQL column -> raw read; treat a
// missing column (fresh checkout) as public, like seasonService does.
export async function seasonIsPublic(prisma, seasonId) {
  if (!seasonId) return true;
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT "isPublic" AS p FROM "Season" WHERE "id" = ?`,
      seasonId
    );
    return rows[0] ? !!Number(rows[0].p) : true;
  } catch {
    return true;
  }
}

// Filling in a PAST season is archive work, not news: an admin typing Season
// 3's results in round by round rang "Round 1 results are in" at everyone, for
// a race driven years ago. A round is archive work when its season is older
// than the one its series is running, or when it was raced more than
// FRESH_DAYS ago (the same line the news desk's automatic race report draws,
// lib/newsRaceReport.js). A late import of last week's round still rings.
const FRESH_DAYS = 14;
// `ignoreAge` drops the FRESH_DAYS half: an admin who ticks "Tell members"
// on a round's photos has said it is news, however old the round is; only a
// round of a season gone by stays quiet.
export function isArchiveRound(race, seasonNumber, activeNumber, now = Date.now(), { ignoreAge = false } = {}) {
  if (seasonNumber != null && activeNumber != null && seasonNumber < activeNumber) return true;
  if (!ignoreAge && race?.date && now - new Date(race.date).getTime() > FRESH_DAYS * 86_400_000) return true;
  return false;
}

// The bells archive work already rang before the rule above existed: every
// "results are in" / "photos are up" whose round belongs to a season older than
// the one its series is running goes again. Runs on every boot (index.js) —
// cheap, and a no-op once they are gone. Their dedupe keys go with them, which
// is safe: notifyResultsSaved / notifyRacePhotosAdded skip those rounds now.
// Returns how many entries were removed.
export async function retractArchiveRoundBells(prisma) {
  try {
    return await prisma.$executeRawUnsafe(
      `DELETE FROM "Notification"
        WHERE ("dedupeKey" LIKE 'results:%' OR "dedupeKey" LIKE 'race-photos:%')
          AND substr("dedupeKey", instr("dedupeKey", ':') + 1) IN (
            SELECT r."id" FROM "Race" r JOIN "Season" s ON s."id" = r."seasonId"
             WHERE s."number" < (SELECT MAX(a."number") FROM "Season" a
                                  WHERE a."isActive" = 1 AND a."seriesId" IS s."seriesId"))`
    );
  } catch {
    return 0;
  }
}

async function archiveRound(prisma, race, opts = {}) {
  let seasonNumber = null;
  let activeNumber = null;
  try {
    const rows = await prisma.$queryRawUnsafe(
      `SELECT s."number" AS n,
              (SELECT MAX(a."number") FROM "Season" a WHERE a."isActive" = 1 AND a."seriesId" IS s."seriesId") AS active
         FROM "Season" s WHERE s."id" = ?`,
      race.seasonId
    );
    if (rows[0]) {
      seasonNumber = rows[0].n != null ? Number(rows[0].n) : null;
      activeNumber = rows[0].active != null ? Number(rows[0].active) : null;
    }
  } catch {
    /* unreadable: fall back on the race date alone */
  }
  return isArchiveRound(race, seasonNumber, activeNumber, Date.now(), opts);
}

const roundName = (race) => (race?.number ? `Round ${race.number}` : race?.track || "the race");

// Deep link to ONE race on the calendar: series prefix, the season (the bell
// outlives a season switch, and a training result of next season must not open
// on the current one) and the race id — the Races page picks the round AND the
// right session tab (rounds/training/special) from it. Falls back to the plain
// calendar when the season row is gone.
export async function racePageLink(prisma, race) {
  const prefix = await seriesPrefixForSeason(prisma, race?.seasonId);
  if (!race?.id) return `${prefix}/races`;
  let seasonNumber = null;
  try {
    const rows = await prisma.$queryRawUnsafe(`SELECT "number" FROM "Season" WHERE "id" = ?`, race.seasonId);
    seasonNumber = rows[0]?.number ?? null;
  } catch {
    /* season lookup is a nicety; the race param alone still lands on the page */
  }
  const q = seasonNumber != null ? `season=${seasonNumber}&race=${race.id}` : `race=${race.id}`;
  return `${prefix}/races?${q}`;
}

// "Round 3" / "Training session" / "Special event" — what a notification calls
// the race. Reads the stored type so a training session is announced as one
// instead of as a bare track name.
async function raceLabel(prisma, race) {
  const type =
    (await readRaceTypes(prisma, [race.id])).get(race.id) || (race.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
  if (type === "TRAINING") return { type, label: `the training session at ${race.track}` };
  if (type === "SPECIAL") return { type, label: `the special event at ${race.track}` };
  return { type, label: roundName(race) };
}

// --- event triggers ----------------------------------------------------------
// All of these swallow their own errors: the caller's action already succeeded
// and must stay successful even if the notification write goes wrong.

// Race results stored (admin import or first-time save). Deduped per race, so
// later edits/re-imports of the same round don't ping everyone again.
export async function notifyResultsSaved(prisma, race) {
  try {
    if (!race?.id) return;
    if (!(await readNotifySettings(prisma)).results) return;
    if (!(await seasonIsPublic(prisma, race.seasonId))) return;
    if (await archiveRound(prisma, race)) return;
    const { type, label } = await raceLabel(prisma, race);
    await dbCreateNotification(prisma, {
      type: "RESULTS",
      // A training session has no round number; "Results are in from the
      // training session at Monza" beats the bare "monza results are in".
      title: type === "CHAMPIONSHIP" ? `${label} results are in` : `Results are in from ${label}`,
      body: race.track ? `Full classification from ${race.track} is up.` : null,
      // Straight to the round: right season, right session tab, row selected.
      link: await racePageLink(prisma, race),
      dedupeKey: `results:${race.id}`,
    });
  } catch {
    /* best-effort */
  }
}

// The first photos of a round's gallery. Deduped per RACE, on purpose: the
// admin uploads in batches while sorting the night's screenshots, and one
// "photos are up" is an invitation — five would be spam.
//
// It is only called when the admin left "Tell members" ticked, so a round of
// the running season rings however long ago it was raced (the 14-day archive
// rule is for the bells nobody asked for). Answers what happened, so the admin
// page can say it: { sent: true }, or { sent: false, reason } with reason one
// of "off" (switched off under Notifications), "private" (the season is not
// public), "archive" (a season gone by), "already" (this round's photos rang
// before) or "error".
export async function notifyRacePhotosAdded(prisma, race, count) {
  try {
    if (!race?.id || !count) return { sent: false, reason: "error" };
    if (!(await readNotifySettings(prisma)).photos) return { sent: false, reason: "off" };
    if (!(await seasonIsPublic(prisma, race.seasonId))) return { sent: false, reason: "private" };
    if (await archiveRound(prisma, race, { ignoreAge: true })) return { sent: false, reason: "archive" };
    const dedupeKey = `race-photos:${race.id}`;
    if (await prisma.notification.findFirst({ where: { dedupeKey }, select: { id: true } }))
      return { sent: false, reason: "already" };
    const { label } = await raceLabel(prisma, race);
    await dbCreateNotification(prisma, {
      type: "PHOTOS",
      title: `Photos from ${label} are up`,
      body: `The gallery from ${race.track} is live. See the night as it happened.`,
      link: await racePageLink(prisma, race),
      dedupeKey,
    });
    return { sent: true };
  } catch {
    return { sent: false, reason: "error" };
  }
}

// A new file/link in the member downloads. Expects the shaped download row.
export async function notifyDownloadAdded(prisma, download) {
  try {
    if (!download?.id || !download.published) return;
    if (!(await readNotifySettings(prisma)).downloads) return;
    await dbCreateNotification(prisma, {
      type: "DOWNLOAD",
      title: `New download: ${download.title}`,
      body: download.description || null,
      link: `/downloads?dl=${download.id}`,
      dedupeKey: `download:${download.id}`,
    });
  } catch {
    /* best-effort */
  }
}

// A full-time driver put their seat on the market. NOT a broadcast: the seat
// can only be taken by reserve drivers, so the default audience is the members
// linked to a reserve of the race's season. The admin can widen that to every
// member or mute it entirely (Notifications tab); one personal row per
// recipient, deduped per offer+recipient.
export async function notifySeatOffered(prisma, { race, teamName, driver }) {
  try {
    if (!race?.id) return;
    const audience = (await readNotifySettings(prisma)).seatOffers;
    if (audience === "off") return;
    if (!(await seasonIsPublic(prisma, race.seasonId))) return;

    // Discord ids of this season's reserve drivers (tier-0 team) with a linked
    // login — the default audience.
    const roster = await prisma.driver.findMany({
      where: { seasonId: race.seasonId, isActive: true, discordUserId: { not: null } },
      include: { team: { select: { tier: true } } },
    });
    const reserveIds = new Set(roster.filter((d) => d.team?.tier === 0).map((d) => d.discordUserId));

    // Reserves the admins have kept out of this seat (lib/reserveRules.js): a
    // bell for a car they are not allowed to take is noise, and an invitation
    // to press a button that says no.
    const kept = new Set();
    try {
      const reserves = roster.filter((d) => d.team?.tier === 0);
      const rules = await readReserveRules(prisma, reserves.map((d) => d.id));
      if (rules.size) {
        const team = driver?.team || (driver?.teamId ? await prisma.team.findUnique({ where: { id: driver.teamId } }) : null);
        for (const d of reserves) {
          const rule = rules.get(d.id);
          if (rule && (await seatBlock(prisma, race, team, d, { rule }))) kept.add(d.discordUserId);
        }
      }
    } catch {
      /* the rules are a filter on top; without them everybody is told, as before */
    }

    // Anyone already driving this round. A reserve who has been given a seat is
    // ON the grid, so a second offer for the same race is not an opportunity —
    // it is a message about somebody else's problem, sent to the one person who
    // definitely cannot help. Two full-time drivers dropping out of the same
    // round is exactly when this used to fire twice at the person who had just
    // taken the first seat.
    const taken = await prisma.seatOffer.findMany({
      where: { raceId: race.id, status: "FILLED", filledById: { not: null } },
      select: { filledBy: { select: { discordUserId: true } } },
    });
    const seated = new Set(taken.map((o) => o.filledBy?.discordUserId).filter(Boolean));

    const members = await prisma.$queryRawUnsafe(
      `SELECT "discordId" FROM "MemberAccount" WHERE "banned" = 0`
    );
    const recipients = members.filter((m) => {
      if (m.discordId === driver?.discordUserId) return false; // not the offerer
      if (seated.has(m.discordId)) return false; // already has a seat this round
      if (kept.has(m.discordId)) return false; // not a seat they may take
      return audience === "all" || reserveIds.has(m.discordId);
    });

    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    for (const m of recipients) {
      await dbCreateNotification(prisma, {
        type: "MARKET",
        title: `Seat available for ${roundName(race)}`,
        body: `${driver?.name || "A driver"} is offering their ${teamName ? `${teamName} ` : ""}seat at ${race.track}.`,
        link: `${prefix}/attendance`,
        recipientId: m.discordId,
        dedupeKey: `market-offer:${race.id}:${driver?.id || ""}:${m.discordId}`,
      });
    }
  } catch {
    /* best-effort */
  }
}

// The offering driver (or the admin) picked a reserve: tell that reserve
// personally. Needs the reserve's linked Discord id; silently skips otherwise.
export async function notifySeatFilled(prisma, { offerId, raceId, reserve }) {
  try {
    if (!reserve?.discordUserId || !raceId) return;
    if (!(await readNotifySettings(prisma)).seatFilled) return;
    const race = await prisma.race.findUnique({ where: { id: raceId } });
    if (!race) return;
    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    await dbCreateNotification(prisma, {
      type: "MARKET",
      title: `You're driving ${roundName(race)}`,
      body: `You've been picked to take over the seat at ${race.track}.`,
      link: `${prefix}/attendance`,
      recipientId: reserve.discordUserId,
      dedupeKey: `market-filled:${offerId}:${reserve.id}`,
    });
  } catch {
    /* best-effort */
  }
}

// The driver whose seat a reserve had been given can race after all and took
// it back (lib/seatAuto.js). Not muteable: the reserve was told they are
// driving, and somebody who does not hear this turns up for a car that is not
// theirs any more.
export async function notifySeatReclaimed(prisma, { race, reserve, openSeats = 0 }) {
  try {
    if (!reserve?.discordUserId || !race?.id) return;
    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    await dbCreateNotification(prisma, {
      type: "MARKET",
      title: `Your seat for ${roundName(race)} went back to its driver`,
      body: openSeats
        ? `They can race at ${race.track} after all. You're now down as interested in the ${openSeats === 1 ? "other open seat" : `${openSeats} other open seats`}.`
        : `They can race at ${race.track} after all. No other seat is open right now; raise your hand if one comes up.`,
      link: `${prefix}/attendance?race=${race.id}`,
      recipientId: reserve.discordUserId,
      // No dedupe key: taken back twice is two things to hear about.
    });
  } catch {
    /* best-effort */
  }
}

// A reserve's sign-up from before "reserves get in through the Driver Market"
// was taken off (lib/reserveSignupCleanup.js). Not muteable: they signed up
// and would otherwise turn up thinking they are in.
export async function notifyReserveSignupRemoved(prisma, { race, driverId, recipientId }) {
  try {
    if (!recipientId || !race?.id) return;
    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    await dbCreateNotification(prisma, {
      type: "MARKET",
      title: `Your sign-up for ${roundName(race)} was taken off`,
      body: `Reserves now get into a race through the Driver Market. Put your hand up for a free seat at ${race.track} there, and you are in once you are picked.`,
      link: `${prefix}/attendance?race=${race.id}`,
      recipientId,
      dedupeKey: `reserve-signup-removed:${race.id}:${driverId}`,
    });
  } catch {
    /* best-effort */
  }
}

// A seat came free and the front of the waiting list moved onto the grid. Not
// muteable: it is the answer to a question they asked by joining the queue, and
// somebody who does not hear it turns up to a race they think they are not in
// (or, worse, does not turn up to one they are).
export async function notifyWaitlistPromoted(prisma, { race, driver }) {
  try {
    if (!driver?.discordUserId || !race?.id) return;
    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    await dbCreateNotification(prisma, {
      type: "ATTENDANCE",
      title: `You're on the grid for ${roundName(race)}`,
      body: `A seat came free at ${race.track} and you were next on the waiting list. You're down as accepted.`,
      link: `${prefix}/attendance?race=${race.id}`,
      recipientId: driver.discordUserId,
      // No dedupe key: this only ever fires on a real move from the queue onto
      // the grid, and somebody who drops out and moves up again needs to hear
      // it the second time too.
    });
  } catch {
    /* best-effort */
  }
}

// The other direction, and only ever an admin's doing: somebody who was on the
// grid is back in the queue. Not muteable for the same reason as the promotion
// above — a driver who does not hear this turns up to a race they are no longer
// in, which is the one outcome the waiting list exists to prevent.
//
// `place` is where in the queue they landed (1 = next in line), because "you
// are off the grid" without it is the start of a Discord message rather than
// the end of one.
export async function notifyWaitlistDemoted(prisma, { race, driver, place = null }) {
  try {
    if (!driver?.discordUserId || !race?.id) return;
    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    const where =
      place === 1
        ? "You are next in line, so a single drop-out puts you back in."
        : place
          ? `You are no. ${place} on the waiting list and move up as seats come free.`
          : "You are on the waiting list and move up as seats come free.";
    await dbCreateNotification(prisma, {
      type: "ATTENDANCE",
      title: `You're on the waiting list for ${roundName(race)}`,
      body: `${race.track} is full, so an admin moved you from the grid to the waiting list. ${where}`,
      link: `${prefix}/attendance?race=${race.id}`,
      recipientId: driver.discordUserId,
    });
  } catch {
    /* best-effort */
  }
}

// --- admin alerts -------------------------------------------------------------
// Things that need a HUMAN: somebody signed in and no driver row claims them,
// somebody asked for a seat, the race server was reset, a reserve gave a seat
// back. They used to ring the admins' bell; they are now the admin area's To do
// card instead (see BELL_EXCLUDES_TYPE above), which lists what is still open
// rather than what once happened.
//
// The rows are still written, one per admin, as the record of what arrived:
// the To do card reads the given-back seats from them, the one piece of work
// nothing else in the database remembers. No longer behind the "Admin alerts"
// switch — the card must not miss a seat because a bell was muted once.
// Best-effort like every other trigger: a login must never fail because a
// notification could not be written.
async function notifyAdmins(prisma, { title, body, link, dedupeSuffix }) {
  const admins = await getAdminDiscordIds(prisma);
  for (const discordId of admins) {
    await dbCreateNotification(prisma, {
      type: "ADMIN",
      title,
      body,
      link,
      recipientId: discordId,
      // Per admin, so a second admin appointed later still hears about the
      // people already waiting the next time one comes in.
      dedupeKey: `${dedupeSuffix}:${discordId}`,
    });
  }
}

const memberName = (m) => m?.displayName || m?.username || "Someone";

// A Discord login that matched no driver row. Deduped per account for good: the
// same person logging in twenty times is still one thing to deal with.
export async function notifyAdminsUnlinkedLogin(prisma, member) {
  try {
    if (!member?.discordId) return;
    await notifyAdmins(prisma, {
      title: `New login with no driver: ${memberName(member)}`,
      body:
        "They signed in with Discord and have no driver yet. Their first race answer signs them up as a reserve. " +
        "If they raced with us before, link them to their driver in the Members tab.",
      link: "/admin?tab=members",
      dedupeSuffix: `admin-unlinked:${member.discordId}`,
    });
  } catch {
    /* best-effort */
  }
}

// Somebody pressed "I want to race". Deduped per hand-raise (the timestamp is
// part of the key), so a request withdrawn and raised again is heard again.
export async function notifyAdminsRaceRequest(prisma, member, text) {
  try {
    if (!member?.discordId) return;
    await notifyAdmins(prisma, {
      title: `${memberName(member)} wants to race`,
      body: text
        ? `They asked for a seat at ${text}. Link them to a driver in the Members tab, and that answers the request.`
        : "They asked for a seat. Link them to a driver in the Members tab, and that answers the request.",
      link: "/admin?tab=members",
      dedupeSuffix: `admin-race-request:${member.discordId}:${member.raceRequestAt || ""}`,
    });
  } catch {
    /* best-effort */
  }
}

// Somebody new signed themselves up (lib/newcomers.js): the site made their
// reserve driver on its own, so they could answer straight away. Nothing for
// the admins to DO unless the site found something about them worth a look,
// which the To do card lists (reviewNewcomers). This row is the record of the
// sign-up. Deduped per sign-up, like the hand-raise above.
export async function notifyAdminsNewDriver(prisma, member, { driver, race = null } = {}) {
  try {
    if (!member?.discordId) return;
    const where = race ? ` for ${roundName(race)}${race.track && race.number ? ` at ${race.track}` : ""}` : "";
    await notifyAdmins(prisma, {
      title: `New driver: ${driver?.name || memberName(member)}`,
      body:
        `They signed themselves up${where} and are on the reserve list now. ` +
        "If anything about them needs a look, they show up under New drivers in the Members tab.",
      link: "/admin?tab=members",
      dedupeSuffix: `admin-new-driver:${member.discordId}:${member.newDriverAt || driver?.id || ""}`,
    });
  } catch {
    /* best-effort */
  }
}

// A login the site recognised by its Steam account as a driver it already
// knew (lib/newcomers.js recogniseBySteam), and linked without asking anybody.
// Proof, not a guess, so nothing to do: the record of it, for the day somebody
// asks why a login landed on that driver.
export async function notifyAdminsRecognised(prisma, member, { driver } = {}) {
  try {
    if (!member?.discordId || !driver) return;
    await notifyAdmins(prisma, {
      title: `${memberName(member)} is ${driver.name}`,
      body: `Their Steam account is the one ${driver.name}'s race results were saved under, so their login was linked to that driver.`,
      link: "/admin?tab=members",
      dedupeSuffix: `admin-recognised:${member.discordId}:${driver.id}`,
    });
  } catch {
    /* best-effort */
  }
}

// The member side of a turn-away: their driver and their answers are gone, and
// a member who finds their name missing from the entry list with no word why
// is a Discord argument waiting to happen. Goes to the ACCOUNT, which outlives
// the deleted driver row. Not muteable, same reason as the waiting list notes.
export async function notifyTurnedAway(prisma, { discordId, races = [] }) {
  try {
    if (!discordId) return;
    const named = races.filter(Boolean).slice(0, 3).map((r) => `${roundName(r)}${r.number && r.track ? ` at ${r.track}` : ""}`);
    const answers = named.length ? ` Your answers for ${named.join(", ")}${races.length > named.length ? " and more" : ""} were removed with it.` : "";
    await dbCreateNotification(prisma, {
      type: "ATTENDANCE",
      title: "You're not on the roster",
      body: `The league admins took your driver off the reserve list.${answers} Ask on Discord if you think this is a mistake.`,
      link: "/profile",
      recipientId: discordId,
    });
  } catch {
    /* best-effort */
  }
}

// The race server was reset and the week's practice times are waiting to be
// kept or dropped (lib/liveResetKeep.js). This is the one admin alert nobody
// can see coming: it fires from the live relay rather than from something a
// person did, and until it is answered the training board is missing the week.
//
// Deduped on the waiting question's own id, so the same reset is one alert
// however many admins there are and however often the card is read.
export async function notifyAdminsServerReset(prisma, { id, drivers, before, after, trackChanged, scopes = [] }) {
  try {
    if (!id) return;
    const where = before?.layout ? `${before.track} · ${before.layout}` : before?.track || "the track";
    const count = `${drivers} driver${drivers === 1 ? "" : "s"}`;
    // WHICH board. The league runs a series per race server, so "the server
    // was reset" on its own leaves an admin looking at the wrong card: the
    // training card shows the series the admin area is pointed at, and the
    // other series' question is not on it. The name goes in the title and the
    // slug into the link, which puts the admin on the right series before the
    // card is even drawn.
    const slug = scopes[0]?.series || "";
    let name = "";
    if (slug) {
      try {
        name = (await dbListSeries(prisma, { includePrivate: true })).find((s) => s.slug === slug)?.name || "";
      } catch {
        /* the slug in the link still lands right */
      }
    }
    const board = name ? `${name}: ` : "";
    // focus=training scrolls the card into view on arrival. The Live tab is a
    // long page (links, wall, buttons, servers, and this at the bottom), so
    // landing on the right tab of the right series still left the question
    // twenty screens down from where the admin was put.
    const link = slug
      ? `/admin?tab=live&series=${encodeURIComponent(slug)}&focus=training`
      : "/admin?tab=live&focus=training";
    await notifyAdmins(prisma, {
      title: trackChanged
        ? `${board}new track version, keep the times from ${where}?`
        : `${board}server reset, keep the times from ${where}?`,
      body: trackChanged
        ? `The practice session held ${count} with a time, and the server came back on ${
            after?.layout || after?.track || "another version"
          }. If the track limits were fixed, those times may be out of reach now. Answer it under Live in the admin area.`
        : `The practice session held ${count} with a time. They are off the board until you keep them, under Live in the admin area.`,
      link,
      dedupeSuffix: `admin-server-reset:${id}`,
    });
  } catch {
    /* best-effort */
  }
}

// A reserve who had already been given a seat has stood down again. This is the
// one market event an admin has to hear about rather than discover: the grid
// they built is now a car short, and the round may be days away. Deduped per
// offer and driver, so backing out of the same seat twice (given it back, was
// re-assigned, backed out again) is heard both times only if it is a new offer.
export async function notifyAdminsSeatDropped(prisma, { race, offerId, reserve, offeredByName }) {
  try {
    if (!race?.id || !reserve) return;
    const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
    await notifyAdmins(prisma, {
      title: `${reserve.name || "A reserve"} stood down from ${roundName(race)}`,
      body: `They had the ${offeredByName ? `${offeredByName} ` : ""}seat at ${race.track} and have given it back. The seat is open again.`,
      link: `${prefix}/attendance`,
      dedupeSuffix: `admin-seat-dropped:${offerId}:${reserve.id}`,
    });
  } catch {
    /* best-effort */
  }
}

// --- manual attendance nudge ------------------------------------------------
// The admin's "send reminder" button. It used to be ONE broadcast to every
// member, with a fresh dedupe key per press — so the people who had answered
// on Monday were asked again on Wednesday, and again on Friday, which taught
// them to ignore the reminder that was never meant for them.
//
// Now it goes only to the people the "Still to answer" list shows for that race
// (lib/stillToAnswer.js — the same rule, called from both places): the race's
// season, active drivers, per person, no answer yet. Each one gets a personal
// note on the Discord login linked to them. Somebody with no linked login, or
// one that has never signed in, cannot be reached through the bell at all; they
// are counted instead, so the admin knows how many are left for a DM.
//
// Unlike the automatic triggers this THROWS on bad input: the admin pressed a
// button and deserves a real error message.

// When each race was last nudged, as { [raceId]: { at, sent, withoutLogin } }.
// A Setting blob rather than a column: it is a handful of upcoming races, read
// by one admin screen, and needs no migration.
export const ATTENDANCE_PING_KEY = "attendance_ping_log";

// A second press inside this window is treated as the first one arriving
// twice (a double click, a retried request), not as a fresh reminder.
export const ATTENDANCE_PING_REPEAT_MS = 60 * 1000;

export async function readAttendancePings(prisma) {
  try {
    const row = await prisma.setting.findUnique({ where: { key: ATTENDANCE_PING_KEY } });
    const obj = row?.value ? JSON.parse(row.value) : null;
    return obj && typeof obj === "object" && !Array.isArray(obj) ? obj : {};
  } catch {
    return {};
  }
}

async function writeAttendancePing(prisma, raceId, entry) {
  const log = await readAttendancePings(prisma);
  log[raceId] = entry;
  // Only upcoming races are ever nudged, so the log only needs the recent
  // ones. Oldest first out, so the blob cannot grow season after season.
  const keep = Object.entries(log)
    .sort((x, y) => String(y[1]?.at || "").localeCompare(String(x[1]?.at || "")))
    .slice(0, 60);
  const value = JSON.stringify(Object.fromEntries(keep));
  await prisma.setting.upsert({
    where: { key: ATTENDANCE_PING_KEY },
    update: { value },
    create: { key: ATTENDANCE_PING_KEY, value },
  });
}

async function pingableRace(prisma, raceId) {
  const race = await prisma.race.findUnique({ where: { id: raceId } });
  if (!race) throw Object.assign(new Error("Race not found"), { status: 404 });
  if (race.isCompleted) throw Object.assign(new Error("Race already completed"), { status: 400 });
  // A hidden race is off the attendance page, so there is nothing for the
  // reminder's link to open and nothing to answer.
  if ((await readHiddenRaceIds(prisma)).has(race.id)) {
    throw Object.assign(new Error("This race is hidden from the attendance page"), { status: 400 });
  }
  return race;
}

// Who a reminder for this race would reach, without sending it: what the
// admin's confirmation reads ("remind 12 drivers? 5 of them can't be reached").
export async function previewAttendancePing(prisma, raceId) {
  const race = await pingableRace(prisma, raceId);
  const { silent, discordIds } = await stillToAnswer(prisma, race);
  const reachable = await reachableDiscordIds(prisma, [...discordIds.values()]);
  const { recipients, withoutLogin } = splitByReach(silent, discordIds, reachable);
  const last = (await readAttendancePings(prisma))[race.id] || null;
  return {
    silent: silent.length,
    reachable: recipients.length,
    withoutLogin,
    lastSentAt: last?.at || null,
    lastSent: last?.sent ?? null,
  };
}

export async function sendAttendancePing(prisma, raceId) {
  const race = await pingableRace(prisma, raceId);
  const last = (await readAttendancePings(prisma))[race.id];
  if (last?.at && Date.now() - new Date(last.at).getTime() < ATTENDANCE_PING_REPEAT_MS) {
    // Answer with what the first press did, so the second one reads as the
    // same success rather than as an error the admin has to decode.
    return { sent: last.sent ?? 0, withoutLogin: last.withoutLogin ?? 0, lastSentAt: last.at, repeated: true };
  }

  const { silent, discordIds } = await stillToAnswer(prisma, race);
  const reachable = await reachableDiscordIds(prisma, [...discordIds.values()]);
  const { recipients, withoutLogin } = splitByReach(silent, discordIds, reachable);

  const types = await readRaceTypes(prisma, [race.id]);
  const isTraining = (types.get(race.id) || "CHAMPIONSHIP") === "TRAINING";
  const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
  const at = new Date().toISOString();
  for (const discordId of recipients) {
    await dbCreateNotification(prisma, {
      type: "REMINDER",
      title: `Are you racing? ${isTraining ? "Training session" : roundName(race)} at ${race.track}`,
      body: "You haven't answered the sign-up for this one yet. In, out or maybe, every answer helps the planning.",
      link: `${prefix}/attendance?race=${race.id}`,
      recipientId: discordId,
      // Per press and per person: a second reminder a day later is a new
      // note, the same press can never write two.
      dedupeKey: `attendance-ping:${race.id}:${at}:${discordId}`,
    });
  }
  await writeAttendancePing(prisma, race.id, { at, sent: recipients.length, withoutLogin });
  return { sent: recipients.length, withoutLogin, lastSentAt: at };
}

// --- card unlocks --------------------------------------------------------------
// A driver earns an unlockable rating-card edition (a milestone hit, a title
// sealed). We ping them once per edition, tracked in Driver.cardUnlocksNotified
// (a JSON key array) so re-computing never re-pings. The FIRST computation for a
// row seeds that array silently — a veteran opening the feature for the first
// time must not get their whole backlog dumped into the bell.

// key -> { name, tagline, earned } (earned = has an unlock requirement; the free
// classic/nabs/mono editions are never "unlock news").
const EDITION_META = new Map(CARD_EDITIONS.map((e) => [e.key, { name: e.name, tagline: e.tagline, earned: !!e.req }]));

// Parse the stored notified-keys array. null column = never computed (seed);
// unreadable/legacy = treat as an empty set (grow from here, never dump).
function parseNotifiedKeys(raw) {
  if (raw == null) return null;
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((k) => typeof k === "string") : [];
  } catch {
    return [];
  }
}

// Reconcile one driver row's unlocked editions against what they've been
// notified about, pinging the bell for anything genuinely new. `editions` (the
// unlockStateFor array) can be passed in to avoid recomputing when the caller
// already has it (the card-editions endpoint does).
export async function notifyCardUnlocks(prisma, driverId, editions = null) {
  try {
    if (!driverId) return;
    const rows = await prisma.$queryRaw`SELECT "discordUserId","cardUnlocksNotified" FROM "Driver" WHERE "id" = ${driverId}`;
    const row = rows[0];
    if (!row) return;

    let list = editions;
    if (!list) {
      const inputs = await cardUnlockInputs(prisma, driverId);
      if (!inputs) return;
      list = unlockStateFor(inputs.stats, inputs.badges, inputs.teamBadges, inputs.seasonNumber);
    }
    const unlocked = list.filter((e) => e.unlocked).map((e) => e.key);

    const stored = parseNotifiedKeys(row.cardUnlocksNotified);
    // First-ever computation: seed silently, no backlog dump.
    if (stored === null) {
      await prisma.$executeRaw`UPDATE "Driver" SET "cardUnlocksNotified" = ${JSON.stringify(unlocked)} WHERE "id" = ${driverId}`;
      return;
    }

    const storedSet = new Set(stored);
    // Only EARNED editions are worth a ping (free ones were never locked).
    const fresh = unlocked.filter((k) => !storedSet.has(k) && EDITION_META.get(k)?.earned);
    if (row.discordUserId) {
      for (const key of fresh) {
        const meta = EDITION_META.get(key);
        await dbCreateNotification(prisma, {
          type: "CARD",
          title: `Card unlocked: ${meta?.name || key}`,
          body: meta ? `You've earned the ${meta.name} card edition (${meta.tagline}). Choose it on your driver card.` : null,
          link: "/profile/card",
          recipientId: row.discordUserId,
          dedupeKey: `card-unlock:${driverId}:${key}`,
        });
      }
    }
    // Keep the stored set current regardless (so an unlock earned while unlinked
    // isn't announced later once they log in).
    const union = [...new Set([...stored, ...unlocked])];
    if (union.length !== stored.length) {
      await prisma.$executeRaw`UPDATE "Driver" SET "cardUnlocksNotified" = ${JSON.stringify(union)} WHERE "id" = ${driverId}`;
    }
  } catch {
    /* best-effort: a notification must never fail the caller */
  }
}

// Fan out card-unlock reconciliation across a season's drivers after results are
// saved (the moment milestones tick over and, on the finale, titles seal). Only
// linked drivers (a Discord login) can see a bell, so we skip the rest. Fire and
// forget from the admin save path — never blocks or fails the commit.
export async function notifyCardUnlocksForSeason(prisma, seasonId) {
  try {
    if (!seasonId) return;
    const drivers = await prisma.driver.findMany({
      where: { seasonId, discordUserId: { not: null } },
      select: { id: true },
    });
    for (const d of drivers) {
      await notifyCardUnlocks(prisma, d.id);
    }
  } catch {
    /* best-effort */
  }
}

// One-time catch-up: when the unlockable-card feature first ships, drivers who
// ALREADY earned editions never got told (the per-driver seed is silent by
// design). So exactly once, post a single personal "you've unlocked N designs"
// note per person with a linked login and at least one earned edition. Guarded
// by a Setting flag so it runs once ever, and deduped per person (card-intro:
// <discordId>) so a re-run — or the same person logging in again — never
// doubles it. Best-effort; never blocks boot. Future NEW unlocks still ping
// individually via notifyCardUnlocks (a different dedupeKey namespace).
export async function backfillCardIntro(prisma) {
  const FLAG = "card_intro_done";
  try {
    const done = await prisma.setting.findUnique({ where: { key: FLAG } }).catch(() => null);
    if (done) return;

    const drivers = await prisma.driver.findMany({
      where: { discordUserId: { not: null } },
      include: { season: { select: { number: true } } },
    });
    // One row per person: the newest season they have (most milestones apply
    // there), so the count in the message is the fullest.
    const newestByUser = new Map();
    for (const d of drivers) {
      const n = d.season?.number ?? -1;
      const cur = newestByUser.get(d.discordUserId);
      if (!cur || n > cur.n) newestByUser.set(d.discordUserId, { id: d.id, discordId: d.discordUserId, n });
    }

    for (const { id, discordId } of newestByUser.values()) {
      try {
        const inputs = await cardUnlockInputs(prisma, id);
        if (!inputs) continue;
        const state = unlockStateFor(inputs.stats, inputs.badges, inputs.teamBadges, inputs.seasonNumber);
        const earned = state.filter((e) => e.unlocked && e.requirement).length;
        if (earned < 1) continue; // nothing special earned yet — no catch-up
        await dbCreateNotification(prisma, {
          type: "CARD",
          title: "Your rating card can be customised now",
          body: `You've already unlocked ${earned} card ${earned === 1 ? "design" : "designs"}. Pick your favourite on your driver card.`,
          link: "/profile/card",
          recipientId: discordId,
          dedupeKey: `card-intro:${discordId}`,
        });
      } catch {
        /* one driver's failure must not abort the whole backfill */
      }
    }

    await prisma.setting.upsert({ where: { key: FLAG }, update: { value: "1" }, create: { key: FLAG, value: "1" } });
  } catch {
    /* best-effort: a catch-up must never take the server down */
  }
}

// --- achievement unlocks --------------------------------------------------------
// Same pattern as the card unlocks above: reconcile the computed achievement
// state against Driver.achievementsNotified, ping the bell only for genuinely
// new ones, and seed silently on the first-ever computation so a veteran's
// backlog never floods the bell.
export async function notifyAchievements(prisma, driverId, state) {
  try {
    if (!driverId || !Array.isArray(state)) return;
    const rows = await prisma.$queryRaw`SELECT "discordUserId","achievementsNotified" FROM "Driver" WHERE "id" = ${driverId}`;
    const row = rows[0];
    if (!row) return;

    const unlocked = state.filter((a) => a.unlocked).map((a) => a.key);
    const stored = parseNotifiedKeys(row.achievementsNotified);
    if (stored === null) {
      await prisma.$executeRaw`UPDATE "Driver" SET "achievementsNotified" = ${JSON.stringify(unlocked)} WHERE "id" = ${driverId}`;
      return;
    }
    const storedSet = new Set(stored);
    const fresh = unlocked.filter((k) => !storedSet.has(k));
    if (row.discordUserId) {
      const metaByKey = new Map(state.map((a) => [a.key, a]));
      for (const key of fresh) {
        const a = metaByKey.get(key);
        await dbCreateNotification(prisma, {
          type: "AWARD",
          title: `Achievement unlocked: ${a?.name || key}`,
          body: a?.tagline ? `${a.tagline}. See it in your Cockpit.` : null,
          link: "/cockpit?tab=achievements",
          recipientId: row.discordUserId,
          dedupeKey: `achievement:${driverId}:${key}`,
        });
      }
    }
    const union = [...new Set([...stored, ...unlocked])];
    if (union.length !== stored.length) {
      await prisma.$executeRaw`UPDATE "Driver" SET "achievementsNotified" = ${JSON.stringify(union)} WHERE "id" = ${driverId}`;
    }
  } catch {
    /* best-effort */
  }
}

// --- feature announcements ------------------------------------------------------
// One-off "look what's new" broadcasts to every member's bell. Each entry is
// posted exactly once ever, so shipping the NEXT announcement is just another
// array entry. Best-effort at boot, like the card-intro backfill.
//
// "Once ever" is kept by a ledger in Setting (ANNOUNCED_LEDGER), NOT by the
// Notification row alone: the reminder housekeeping deletes every bell entry
// older than 90 days, and the dedupe key went with it, so the next boot posted
// a months-old announcement again as brand new (Hall of Fame and the Cards
// view came back that way in October 2026).
const ANNOUNCED_LEDGER = "announcedFeatures";

// Announcements taken back out of everyone's bell. Their rows are deleted at
// every boot, so a stray copy can never come back.
const RETRACTED_ANNOUNCEMENTS = ["feature:hall-of-fame", "feature:cards-view"];

const FEATURE_ANNOUNCEMENTS = [
  {
    dedupeKey: "feature:achievements",
    type: "NEWS",
    title: "New: achievements",
    body: "Your career now earns you achievements: milestones, race-day feats and a few hidden ones to discover. Unlock them and pin up to three favourites to your public profile.",
    link: "/profile?tab=achievements",
  },
  {
    dedupeKey: "feature:quali-title-fight",
    type: "NEWS",
    title: "New: qualifying results & title fight",
    body: "Races can now show the full qualifying classification with pole times next to the race result. The driver standings mark who moved up or down after every round, and while the title is still open the home page tracks who can mathematically win it.",
    link: "/races",
  },
  {
    dedupeKey: "feature:attendance-window",
    type: "NEWS",
    title: "Attendance works a little differently now",
    body: "Sign-up for a race opens a few days before the event and you'll get a notification here the moment it does. The Attendance button only shows in the menu while a sign-up is open. You can already answer for next season's races too.",
    link: "/attendance",
  },
  {
    dedupeKey: "feature:my-rating",
    type: "CARD",
    title: "New: your private rating breakdown",
    body: "There's now a \"My Rating\" tab in your Personal Area, just for you: it shows round by round where your rating comes from, your biggest strengths and what's costing you most. Tap this to be walked there step by step.",
    // A `tour:` link starts a guided walk-through instead of jumping straight to
    // the page (see the notification bell / Tour.jsx on the frontend).
    link: "tour:my-rating",
  },
  {
    dedupeKey: "feature:install-app",
    type: "NEWS",
    title: "Put NABS on your phone",
    body: "The site can sit on your home screen like a normal app: full screen, no address bar, and still signed in. Tap here for the steps. There's a set for Android and a set for iPhone and iPad.",
    link: "/app",
  },
  {
    dedupeKey: "feature:telemetry",
    type: "NEWS",
    title: "New: lap comparison from in-game telemetry",
    body: "The race server now records throttle, brake, steering, speed and gear on every clean lap you drive, nothing to install. Under Tools you can lay your fastest lap over any other driver's, pedal for pedal, with the racing line on the track map. Tap here to go straight there.",
    // Lands on the card itself: Tools scrolls to #telemetry once it is drawn.
    link: "/tools#telemetry",
  },
  // Two entries for one release, so each can open its own page: a bell entry
  // is one button with one link. The bell lists newest first, so the second
  // one here is the one on top.
  {
    dedupeKey: "feature:changelog",
    type: "NEWS",
    title: "New: What's new",
    body: "See everything that changed on the site since June.",
    link: "/changelog",
  },
  {
    dedupeKey: "feature:designs",
    type: "NEWS",
    title: "New: designs",
    body: "Pick a design for the site in your settings.",
    link: "/profile?tab=settings",
  },
];

// The track editor's announcement goes to the members, not to the admins,
// who have had it for weeks: one personal entry per member, so an admin's
// bell stays quiet. The one admin who asked for it is on the list by id.
// Members who sign up later get theirs at the next boot, since this runs
// with every start and the dedupe key makes the rest a no-op.
const TRACK_EDITOR_ANNOUNCEMENT = {
  type: "NEWS",
  title: "New: the track editor",
  body: "Build your own circuit in the browser and export it straight into Assetto Corsa. You find it under Tools.",
  link: "/track-editor",
};
const TRACK_EDITOR_ALWAYS = new Set(["306124825439764480"]);

async function trackEditorAnnouncements(prisma) {
  const admins = await getAdminDiscordIds(prisma);
  const rows = await prisma.$queryRaw`SELECT "discordId", "banned" FROM "MemberAccount"`;
  const out = [];
  for (const r of rows) {
    const id = String(r.discordId ?? "");
    if (!id || r.banned) continue;
    if (admins.has(id) && !TRACK_EDITOR_ALWAYS.has(id)) continue;
    out.push({ ...TRACK_EDITOR_ANNOUNCEMENT, dedupeKey: `feature:track-editor:${id}`, recipientId: id });
  }
  return out;
}

export async function announceFeatures(prisma) {
  let personal = [];
  try {
    if (TRACK_EDITOR_ENABLED) {
      personal = await trackEditorAnnouncements(prisma);
    } else {
      // The editor is off the site (lib/features.js): a bell entry pointing
      // at it would lead to a not-found page, so the ones already sent go.
      await prisma.$executeRaw`DELETE FROM "Notification" WHERE "dedupeKey" LIKE 'feature:track-editor:%'`;
    }
  } catch {
    /* best-effort */
  }
  for (const key of RETRACTED_ANNOUNCEMENTS) {
    try {
      await prisma.$executeRaw`DELETE FROM "Notification" WHERE "dedupeKey" = ${key}`;
    } catch {
      /* best-effort */
    }
  }

  // The ledger of announcements already posted. Missing means this is the
  // first boot with the ledger: everything in the array has gone out before
  // (some of it may since have been swept by the 90-day housekeeping), so it
  // all counts as posted and nothing is sent again.
  let ledger = null;
  try {
    const row = await prisma.setting.findUnique({ where: { key: ANNOUNCED_LEDGER } });
    const parsed = row ? JSON.parse(row.value) : null;
    if (Array.isArray(parsed)) ledger = new Set(parsed.map(String));
  } catch {
    /* unreadable ledger: treated as missing below */
  }
  const firstRun = ledger === null;
  if (firstRun) ledger = new Set(FEATURE_ANNOUNCEMENTS.map((a) => a.dedupeKey));
  let ledgerChanged = firstRun;

  for (const a of [...FEATURE_ANNOUNCEMENTS, ...personal]) {
    try {
      // Personal entries (one per member) stay on the dedupe key alone.
      const isBroadcast = !a.recipientId;
      if (!isBroadcast || !ledger.has(a.dedupeKey)) {
        await dbCreateNotification(prisma, a); // broadcast: recipientId null
        if (isBroadcast) {
          ledger.add(a.dedupeKey);
          ledgerChanged = true;
        }
      }
      // Keep an already-posted announcement's wording in sync with the array,
      // so a copy fix here reaches bells that got the old text. Swept rows
      // are simply not there to update.
      await prisma.$executeRaw`
        UPDATE "Notification" SET "title" = ${a.title}, "body" = ${a.body}, "link" = ${a.link}
        WHERE "dedupeKey" = ${a.dedupeKey}`;
    } catch {
      /* best-effort */
    }
  }

  if (ledgerChanged) {
    try {
      const value = JSON.stringify([...ledger]);
      await prisma.setting.upsert({ where: { key: ANNOUNCED_LEDGER }, update: { value }, create: { key: ANNOUNCED_LEDGER, value } });
    } catch {
      /* best-effort: the dedupe key still stops a repeat while the row lives */
    }
  }
}

// --- race reminders ------------------------------------------------------------
// Upcoming championship races of the active public seasons get their (deduped)
// reminder broadcasts. WHEN reminders go out is admin-configured
// (settings.reminders, hours before kickoff — e.g. [72, 24, 1] posts three
// staggered notes per race). Each enabled offset only fires inside ITS slice of
// the countdown (between it and the next enabled smaller offset), so a race
// entered late doesn't dump every stage at once. Throttled to roughly one check
// per 5 minutes.
//
// This runs from two places, and it needs both. Every bell request calls it, so
// an active site keeps itself current; and index.js also runs it on a timer,
// because the request-driven path alone silently loses reminders. An offset only
// fires inside its own slice of the countdown, so if nobody happens to have a
// tab open during the "1 hour before" window, that reminder is never created for
// anyone and is never caught up afterwards — the one hour before lights out
// being exactly when members are least likely to be sitting on the website.
// The throttle and the dedupe key make the extra caller free.
const REMINDER_CHECK_MS = 5 * 60 * 1000;
let remindersCheckedAt = 0;

// League time with its abbreviation ("20:00 CEST") — reads neutrally for an
// international audience, unlike spelling out "German time".
const berlinTime = (t) =>
  new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Berlin",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(t);
const berlinDay = (t) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", dateStyle: "short" }).format(t);
const berlinWeekday = (t) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", weekday: "long" }).format(t);

// Title/body for one reminder, phrased by how far out it actually fires.
function reminderText(race, kick, now, isTraining = false) {
  const hoursOut = (kick.getTime() - now) / 3_600_000;
  const time = berlinTime(kick);
  const label = isTraining ? "Training session" : roundName(race);
  if (hoursOut <= 6) {
    return { title: `Starting soon: ${label} at ${race.track}`, body: `Lights out at ${time}.` };
  }
  if (berlinDay(kick) === berlinDay(new Date(now))) {
    return {
      title: `${isTraining ? "Training today" : "Race day"}: ${label} at ${race.track}`,
      body: `Lights out at ${time}.`,
    };
  }
  return {
    title: `Coming up: ${label} at ${race.track}`,
    body: `${berlinWeekday(kick)} at ${time}.`,
  };
}

export async function ensureRaceReminders(prisma) {
  const now = Date.now();
  if (now - remindersCheckedAt < REMINDER_CHECK_MS) return;
  remindersCheckedAt = now;
  try {
    // Enabled offsets, largest first; each fires in (next smaller, itself].
    const settings = await readNotifySettings(prisma);
    const offsets = [...settings.reminders].sort((a, b) => b - a);
    const announceOpening = !!settings.attendanceOpenDays && settings.attendanceOpenNotify;
    if (offsets.length || announceOpening) {
      // Championship rounds always; TRAINING sessions too unless the admin
      // switched them off. SPECIAL events stay announcement-only.
      //
      // EVERY season's upcoming races, not just the active one's: the
      // attendance page takes sign-ups for next season's rounds while the
      // current season finishes (eventSeasonIds does the same), and a training
      // session scheduled there was getting no reminder and no "sign-up open"
      // broadcast. Private seasons are filtered per race below, exactly like
      // before; past dates fall out of the dt<=0 check.
      const races = await prisma.race.findMany({
        where: {
          isCompleted: false,
          date: { not: null },
        },
      });
      const types = await readRaceTypes(prisma, races.map((r) => r.id));
      // A race the admin took off the attendance page must not keep pinging the
      // grid about it. Hiding it and then broadcasting "sign-up open" for a page
      // it isn't on would be worse than leaving it visible.
      const hidden = await readHiddenRaceIds(prisma);
      for (const race of races) {
        const type = types.get(race.id) || (race.isSpecialEvent ? "SPECIAL" : "CHAMPIONSHIP");
        if (type === "SPECIAL") continue;
        if (hidden.has(race.id)) continue;
        if (type === "TRAINING" && !settings.trainingReminders) continue;
        const kick = raceKickoff(race.date);
        if (!kick) continue;
        const dt = kick.getTime() - now;
        if (dt <= 0) continue;

        // "Attendance is open" broadcast: fires (once) as soon as the sign-up
        // window opens, until kickoff. Deduped per race, so enabling the gate
        // late never double-posts.
        if (announceOpening) {
          const opens = attendanceOpensAt(race, settings);
          if (opens && opens.getTime() <= now && (await seasonIsPublic(prisma, race.seasonId))) {
            const prefix = await seriesPrefixForSeason(prisma, race.seasonId);
            await dbCreateNotification(prisma, {
              type: "REMINDER",
              title: `Sign-up open: ${type === "TRAINING" ? "training session" : roundName(race)} at ${race.track}`,
              body: `Attendance for ${race.track} is open now. Let us know if you're on the grid.`,
              link: `${prefix}/attendance?race=${race.id}`,
              dedupeKey: `attendance-open:${race.id}`,
            });
          }
        }

        const idx = offsets.findIndex(
          (h, i) => dt <= h * 3_600_000 && (i === offsets.length - 1 || dt > offsets[i + 1] * 3_600_000)
        );
        if (idx === -1) continue;
        if (!(await seasonIsPublic(prisma, race.seasonId))) continue;
        await dbCreateNotification(prisma, {
          type: "REMINDER",
          ...reminderText(race, kick, now, type === "TRAINING"),
          // The round itself, not the calendar's front page — for a training
          // session that also switches the explorer onto the Training tab.
          link: await racePageLink(prisma, race),
          dedupeKey: `reminder:${race.id}:${offsets[idx]}`,
        });
      }
    }
    // Housekeeping while we're here: the bell shows the latest 30 anyway, so
    // anything older than 90 days can go.
    const cutoff = new Date(now - 90 * 24 * 60 * 60 * 1000).toISOString();
    await prisma.$executeRaw`DELETE FROM "Notification" WHERE "createdAt" < ${cutoff}`;
    await fixLegacyRaceLinks(prisma);
  } catch {
    /* reminders must never take the bell down */
  }
}

// One-shot repair for race notifications minted before their links carried the
// season and the race (they pointed at the calendar's front page, which shows
// the running season's championship rounds — a note about another season's
// training session left the reader somewhere else entirely). The dedupe key
// has always carried the race id, so the stored rows can be rewritten to the
// deep link new ones get. Runs once per boot; rows for a since-deleted race
// are left alone (their round is gone either way).
let legacyLinksChecked = false;
async function fixLegacyRaceLinks(prisma) {
  if (legacyLinksChecked) return;
  legacyLinksChecked = true;
  const rows = await prisma.notification.findMany({
    where: { type: { in: ["RESULTS", "PHOTOS", "REMINDER"] } },
    select: { id: true, link: true, dedupeKey: true },
  });
  for (const n of rows) {
    if (!n.dedupeKey || (n.link || "").includes("race=")) continue;
    const m = /^(?:results|race-photos|reminder):([^:]+)/.exec(n.dedupeKey);
    if (!m) continue;
    const race = await prisma.race.findUnique({ where: { id: m[1] }, select: { id: true, seasonId: true } });
    if (!race) continue;
    await prisma.notification.update({ where: { id: n.id }, data: { link: await racePageLink(prisma, race) } });
  }
}
