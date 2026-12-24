// ---------------------------------------------------------------------------
// Road to F1 (/games?play=road): keeps the career a member is in and the ones
// they finished. The game itself is lib/roadToF1.js. The dice stay here, so
// nobody can look at a season before signing for it.
//
// `n` counts every step a member ever took: a choice is only taken for the step
// it was shown on, so two taps at once count once.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import { STYLES, begin, choose, viewOf } from "../lib/roadToF1.js";
import { getBannedSet } from "../lib/members.js";
import { membersByDiscord, nabsDrivers } from "./gamesService.js";

const fail = (status, message) => Object.assign(new Error(message), { status });
const TOP = 10;

export async function ensureRoadTables(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GameRoad" (
    "discordId" TEXT NOT NULL PRIMARY KEY,
    "n" INTEGER NOT NULL,
    "state" TEXT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GameRoadResult" (
    "discordId" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "endedAt" TEXT NOT NULL,
    PRIMARY KEY ("discordId", "seed")
  )`);
}

// The circuit a race is on, for its picture; a kart track has none here.
const OUTLINES = JSON.parse(readFileSync(new URL("../data/circuitOutlines.json", import.meta.url), "utf8"));
export const outlineOf = (id) => (OUTLINES[id] ? { box: OUTLINES[id].box, path: OUTLINES[id].path } : null);
function pageOf(career) {
  const v = viewOf(career);
  for (const x of [v.day, v.film]) if (x) x.outline = outlineOf(x.circuit);
  return v;
}

async function read(prisma, discordId) {
  const rows = discordId ? await prisma.$queryRawUnsafe(`SELECT "n","state" FROM "GameRoad" WHERE "discordId" = ?`, discordId) : [];
  return rows[0] ? { n: Number(rows[0].n), career: JSON.parse(rows[0].state) } : { n: 0, career: null };
}

async function save(prisma, discordId, n, career) {
  const state = JSON.stringify(career);
  const wrote = n
    ? await prisma.$executeRawUnsafe(`UPDATE "GameRoad" SET "n" = ?, "state" = ? WHERE "discordId" = ? AND "n" = ?`, n + 1, state, discordId, n)
    : await prisma.$executeRawUnsafe(`INSERT OR IGNORE INTO "GameRoad" ("n","state","discordId") VALUES (?,?,?)`, 1, state, discordId);
  if (!Number(wrote)) throw fail(409, "Your career has moved on. Reload the page.");
  return { n: n + 1, career: pageOf(career) };
}

export async function getRoad(prisma, discordId) {
  const [now, rows, banned] = await Promise.all([
    read(prisma, discordId),
    // SQLite hands out the other columns of the row the MAX comes from.
    prisma.$queryRawUnsafe(`SELECT "discordId", MAX("score") AS "score", "summary" FROM "GameRoadResult" GROUP BY "discordId" ORDER BY "score" DESC`),
    getBannedSet(prisma),
  ]);
  const shown = rows.filter((r) => !banned.has(r.discordId)).slice(0, TOP);
  const members = await membersByDiscord(prisma, shown.map((r) => r.discordId));
  const own = rows.find((r) => r.discordId === discordId);
  return {
    n: now.n,
    career: now.career && pageOf(now.career),
    best: own ? Number(own.score) : null,
    top: shown.map((r) => ({
      ...(members.get(r.discordId) || { name: "Member", photoUrl: null, handle: null }), ...JSON.parse(r.summary), score: Number(r.score), me: r.discordId === discordId,
    })),
  };
}

// A new career. One that is still on is given up for it.
export async function beginRoad(prisma, discordId, { n, name, number, country, style }) {
  const row = await read(prisma, discordId);
  if (n !== row.n) throw fail(409, "Your career has moved on. Reload the page.");
  const driver = checkDriver({ name, number, country, style });
  const seed = randomInt(1, 2 ** 31);
  // Somebody from the league to race against all the way up.
  const league = (await nabsDrivers(prisma)).filter((d) => d.country && d.name.length <= 18 && d.name.toLowerCase() !== driver.name.toLowerCase());
  const rival = league.length ? league[randomInt(league.length)] : undefined;
  return save(prisma, discordId, row.n, { seed, ...begin({ ...driver, rival }, seed) });
}

// The driver somebody made up, or what is wrong with it.
export function checkDriver({ name, number, country, style }) {
  const surname = String(name || "").trim().replace(/\s+/g, " ");
  if (!/^[\p{L}][\p{L}\p{M}' .-]{0,15}$/u.test(surname)) throw fail(400, "A surname needs 1 to 16 letters.");
  if (!Number.isInteger(number) || number < 1 || number > 99) throw fail(400, "Pick a number from 1 to 99.");
  if (!/^[a-z]{2}(-[a-z]{3})?$/.test(country || "")) throw fail(400, "Pick a country.");
  if (!STYLES.includes(style)) throw fail(400, "Pick a driving style.");
  return { name: surname, number, country, style };
}

export async function chooseRoad(prisma, discordId, { n, option }) {
  const row = await read(prisma, discordId);
  if (!row.career || n !== row.n) throw fail(409, "Your career has moved on. Reload the page.");
  let next;
  try {
    next = choose(row.career, option);
  } catch (e) {
    if (e instanceof RangeError) throw fail(400, "That is not on the table.");
    throw e;
  }
  const out = await save(prisma, discordId, row.n, next);
  if (next.phase === "over") {
    const { titles, wins } = next.end.totals;
    await prisma.$executeRawUnsafe(
      `INSERT OR IGNORE INTO "GameRoadResult" ("discordId","seed","score","summary","endedAt") VALUES (?,?,?,?,?)`,
      discordId, next.seed, next.end.score, JSON.stringify({ titles, wins, rank: next.end.rank }), new Date().toISOString()
    );
  }
  return out;
}
