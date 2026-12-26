// "You still have games to play today": once a day, in the early evening, to
// the phones that asked for it (the "daily" switch, lib/push.js) and only when
// their member has not finished every daily game. It goes to the phone alone:
// in the bell it would be a new line every day.
//
// And "Today's games are out" right after midnight, for the switch "newgames".
import { GAMES, dayOf } from "../lib/games.js";
import { getBannedSet } from "../lib/members.js";
import { PUSH_ENABLED, devicesWith, sendToAll } from "../lib/push.js";
import { getToday } from "./gamesService.js";

// League time. 18:00 leaves room before a race evening; a server that was down
// then still catches up, but nobody is rung late at night.
const FROM_HOUR = 18;
const UNTIL_HOUR = 22;
const SENT_KEY = "push_daily_sent";
// The new games come at midnight. A server that was down then has until 02:00.
const NEW_UNTIL_HOUR = 2;
const NEW_SENT_KEY = "push_newgames_sent";

const NAMES = {
  driver: "Guess the Driver", track: "Guess the Track", lights: "Lights Out",
  draw: "Draw the Track", billion: "One in a Nabsillion", chess: "the chess puzzle",
};

const berlinHour = (now) =>
  Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Berlin", hour: "2-digit", hourCycle: "h23" }).format(now));

// What the phone says about the games still open. Pure.
export function reminderFor(open, total) {
  const names = open.map((g) => NAMES[g] || g);
  if (open.length === total) return { title: "Today's games are waiting", body: "You haven't finished any of them yet. New ones come at midnight." };
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
  return {
    title: names.length === 1 ? "One game left today" : `${names.length} games left today`,
    body: `Still to play: ${list}.`,
  };
}

// One round a day between two hours, to the devices with that switch on.
// `messageFor(open, total)`: what a member with those games open is told, or null.
async function ringOnce(prisma, now, { from, until, key, topic, ttl, messageFor }) {
  if (!PUSH_ENABLED) return 0;
  const hour = berlinHour(now);
  if (hour < from || hour >= until) return 0;
  const day = dayOf(now);
  const sent = await prisma.setting.findUnique({ where: { key } });
  if (sent?.value === day) return 0;
  // Noted before anything is sent: a crash halfway costs some a reminder, the
  // other way round everybody would get it twice.
  await prisma.setting.upsert({ where: { key }, update: { value: day }, create: { key, value: day } });

  const devices = await devicesWith(prisma, topic);
  if (!devices.length) return 0;
  const banned = await getBannedSet(prisma);
  const { games } = await getToday(prisma, null);
  const available = Object.keys(GAMES).filter((g) => games[g]);
  const rows = await prisma.$queryRawUnsafe(
    `SELECT "discordId", "game" FROM "GamePlay" WHERE "day" = ? AND "finishedAt" IS NOT NULL`, day
  );
  const done = new Set(rows.map((r) => `${r.discordId}:${r.game}`));

  const jobs = [];
  for (const device of devices) {
    if (banned.has(device.discordId)) continue;
    const open = available.filter((g) => !done.has(`${device.discordId}:${g}`));
    const message = open.length ? messageFor(open, available.length) : null;
    if (message) jobs.push({ device, message: { ...message, link: "/games", tag: "daily-games" } });
  }
  const arrived = await sendToAll(prisma, jobs, { ttl, urgency: "normal" });
  console.log(`[game reminders] ${topic}: ${devices.length} switched on, ${jobs.length} to ring, ${arrived} sent`);
  return arrived;
}

export const sendGameReminders = (prisma, now = new Date()) =>
  ringOnce(prisma, now, { from: FROM_HOUR, until: UNTIL_HOUR, key: SENT_KEY, topic: "daily", ttl: 4 * 3600, messageFor: reminderFor });

export const sendNewGames = (prisma, now = new Date()) =>
  ringOnce(prisma, now, {
    from: 0, until: NEW_UNTIL_HOUR, key: NEW_SENT_KEY, topic: "newgames", ttl: 12 * 3600,
    // Whoever has finished one already knows.
    messageFor: (open, total) =>
      open.length === total ? { title: "Today's games are out", body: `${total} new ones to play.` } : null,
  });
