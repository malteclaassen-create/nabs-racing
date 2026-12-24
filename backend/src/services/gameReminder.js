// "You still have games to play today": once a day, in the early evening, to
// the phones that asked for it (the "daily" switch, lib/push.js) and only when
// their member has not finished every daily game. It goes to the phone alone:
// in the bell it would be a new line every day.
import { GAMES, dayOf } from "../lib/games.js";
import { getBannedSet } from "../lib/members.js";
import { PUSH_ENABLED, devicesWith, sendToAll } from "../lib/push.js";
import { getToday } from "./gamesService.js";

// League time. 18:00 leaves room before a race evening; a server that was down
// then still catches up, but nobody is rung late at night.
const FROM_HOUR = 18;
const UNTIL_HOUR = 22;
const SENT_KEY = "push_daily_sent";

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

export async function sendGameReminders(prisma, now = new Date()) {
  if (!PUSH_ENABLED) return 0;
  const hour = berlinHour(now);
  if (hour < FROM_HOUR || hour >= UNTIL_HOUR) return 0;
  const day = dayOf(now);
  const sent = await prisma.setting.findUnique({ where: { key: SENT_KEY } });
  if (sent?.value === day) return 0;
  // Noted before anything is sent: a crash halfway costs some a reminder, the
  // other way round everybody would get it twice.
  await prisma.setting.upsert({ where: { key: SENT_KEY }, update: { value: day }, create: { key: SENT_KEY, value: day } });

  const devices = await devicesWith(prisma, "daily");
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
    if (open.length) jobs.push({ device, message: { ...reminderFor(open, available.length), link: "/games", tag: "daily-games" } });
  }
  return sendToAll(prisma, jobs, { ttl: 4 * 3600, urgency: "normal" });
}
