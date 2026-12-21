// ---------------------------------------------------------------------------
// Tables of the games, raw-SQL managed like the news tables
// (ensureGameTables, called from ensureAppSchema; mirrored by migration
// 20261221120000_games):
//
//   GamePuzzle  one built puzzle per (game, key): the daily one and each
//               duel's, so a race imported halfway through the day cannot
//               swap the questions under somebody who is mid-quiz, and both
//               sides of a duel always play the same thing.
//   GamePlay    one member's go at one puzzle: their moves so far (each with
//               the time it took, measured here), the score, whether done.
//   GameDuel    a 1v1: who challenged, who took it on, when it starts.
//
// Times are milliseconds since the epoch, in BIGINT columns: Prisma reads an
// INTEGER column as a 32-bit number and fails on anything that large.
// ---------------------------------------------------------------------------
import { randomUUID, randomBytes } from "node:crypto";

export async function ensureGameTables(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GamePuzzle" (
    "game" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "puzzle" TEXT NOT NULL,
    "createdAt" BIGINT NOT NULL,
    PRIMARY KEY ("game", "key")
  )`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GamePlay" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "discordId" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "moves" TEXT NOT NULL DEFAULT '[]',
    "score" INTEGER NOT NULL DEFAULT 0,
    "won" INTEGER NOT NULL DEFAULT 0,
    "done" INTEGER NOT NULL DEFAULT 0,
    "totalMs" INTEGER NOT NULL DEFAULT 0,
    "startedAt" BIGINT NOT NULL,
    "lastAt" BIGINT NOT NULL,
    "finishedAt" BIGINT
  )`);
  await prisma.$executeRawUnsafe(
    `CREATE UNIQUE INDEX IF NOT EXISTS "GamePlay_member_game_key" ON "GamePlay"("discordId", "game", "key")`
  );
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "GamePlay_game_key" ON "GamePlay"("game", "key")`);
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GameDuel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "game" TEXT NOT NULL,
    "hostId" TEXT NOT NULL,
    "guestId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "startAt" BIGINT,
    "rematchId" TEXT,
    "createdAt" BIGINT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "GameDuel_status" ON "GameDuel"("status", "createdAt")`);
}

// --- puzzles ------------------------------------------------------------------

export async function readPuzzle(prisma, game, key) {
  const rows = await prisma.$queryRawUnsafe(`SELECT "puzzle" FROM "GamePuzzle" WHERE "game" = ? AND "key" = ?`, game, key);
  return rows[0] ? JSON.parse(rows[0].puzzle) : null;
}

// First writer wins: two people opening the daily puzzle at the same moment
// both end up with the one that was stored.
export async function savePuzzle(prisma, game, key, puzzle) {
  await prisma.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "GamePuzzle" ("game", "key", "puzzle", "createdAt") VALUES (?, ?, ?, ?)`,
    game,
    key,
    JSON.stringify(puzzle),
    Date.now()
  );
  return readPuzzle(prisma, game, key);
}

// --- plays ----------------------------------------------------------------------

function shapePlay(r) {
  if (!r) return null;
  return {
    id: r.id,
    discordId: r.discordId,
    game: r.game,
    key: r.key,
    moves: JSON.parse(r.moves || "[]"),
    score: Number(r.score),
    won: !!Number(r.won),
    done: !!Number(r.done),
    totalMs: Number(r.totalMs),
    startedAt: Number(r.startedAt),
    lastAt: Number(r.lastAt),
    finishedAt: r.finishedAt == null ? null : Number(r.finishedAt),
  };
}

export async function readPlay(prisma, discordId, game, key) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT * FROM "GamePlay" WHERE "discordId" = ? AND "game" = ? AND "key" = ?`,
    discordId,
    game,
    key
  );
  return shapePlay(rows[0]);
}

export async function startPlay(prisma, discordId, game, key, now = Date.now()) {
  await prisma.$executeRawUnsafe(
    `INSERT OR IGNORE INTO "GamePlay" ("id", "discordId", "game", "key", "startedAt", "lastAt") VALUES (?, ?, ?, ?, ?, ?)`,
    randomUUID(),
    discordId,
    game,
    key,
    now,
    now
  );
  return readPlay(prisma, discordId, game, key);
}

// Write the moves and the result. `expectedCount` guards against two tabs
// answering at once: only the write that saw the old move count lands.
export async function savePlay(prisma, play, { moves, score, won, done, now = Date.now() }, expectedCount) {
  const totalMs = moves.reduce((s, m) => s + (Number(m.ms) || 0), 0);
  const changed = await prisma.$executeRawUnsafe(
    `UPDATE "GamePlay" SET "moves" = ?, "score" = ?, "won" = ?, "done" = ?, "totalMs" = ?, "lastAt" = ?, "finishedAt" = ?
     WHERE "id" = ? AND json_array_length("moves") = ?`,
    JSON.stringify(moves),
    score,
    won ? 1 : 0,
    done ? 1 : 0,
    totalMs,
    now,
    done ? now : null,
    play.id,
    expectedCount
  );
  return changed > 0;
}

export async function playsFor(prisma, game, key) {
  const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "GamePlay" WHERE "game" = ? AND "key" = ?`, game, key);
  return rows.map(shapePlay);
}

export async function dailyBoard(prisma, game, key, limit = 25) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT * FROM "GamePlay" WHERE "game" = ? AND "key" = ? AND "done" = 1
     ORDER BY "score" DESC, "totalMs" ASC, "finishedAt" ASC LIMIT ?`,
    game,
    key,
    limit
  );
  return rows.map(shapePlay);
}

// Daily scores added up over every day since `fromKey` (inclusive; keys sort
// by date because they are "daily:YYYY-MM-DD").
export async function totalsBoard(prisma, game, fromKey, limit = 25) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT "discordId", SUM("score") AS "points", COUNT(*) AS "played", SUM("won") AS "wins"
     FROM "GamePlay" WHERE "game" = ? AND "done" = 1 AND "key" LIKE 'daily:%' AND "key" >= ?
     GROUP BY "discordId" ORDER BY "points" DESC, "wins" DESC LIMIT ?`,
    game,
    fromKey,
    limit
  );
  return rows.map((r) => ({ discordId: r.discordId, points: Number(r.points), played: Number(r.played), wins: Number(r.wins) }));
}

export async function myDailyKeys(prisma, discordId, game) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT "key", "won", "score" FROM "GamePlay" WHERE "discordId" = ? AND "game" = ? AND "done" = 1 AND "key" LIKE 'daily:%' ORDER BY "key" DESC LIMIT 400`,
    discordId,
    game
  );
  return rows.map((r) => ({ key: r.key, won: !!Number(r.won), score: Number(r.score) }));
}

// --- duels ------------------------------------------------------------------------

function shapeDuel(r) {
  if (!r) return null;
  return {
    id: r.id,
    game: r.game,
    hostId: r.hostId,
    guestId: r.guestId || null,
    status: r.status,
    startAt: r.startAt == null ? null : Number(r.startAt),
    rematchId: r.rematchId || null,
    createdAt: Number(r.createdAt),
  };
}

// Six characters, no look-alikes, easy to read out in a voice channel.
const CODE_CHARS = "abcdefghjkmnpqrstuvwxyz23456789";
export function newDuelId() {
  const bytes = randomBytes(6);
  return [...bytes].map((b) => CODE_CHARS[b % CODE_CHARS.length]).join("");
}

export async function createDuel(prisma, { game, hostId, now = Date.now() }) {
  const id = newDuelId();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "GameDuel" ("id", "game", "hostId", "status", "createdAt") VALUES (?, ?, ?, 'open', ?)`,
    id,
    game,
    hostId,
    now
  );
  return readDuel(prisma, id);
}

export async function readDuel(prisma, id) {
  const rows = await prisma.$queryRawUnsafe(`SELECT * FROM "GameDuel" WHERE "id" = ?`, String(id));
  return shapeDuel(rows[0]);
}

// Take an open duel. Only one person gets it: the update only lands while the
// seat is still empty.
export async function joinDuel(prisma, id, guestId, startAt) {
  const changed = await prisma.$executeRawUnsafe(
    `UPDATE "GameDuel" SET "guestId" = ?, "status" = 'live', "startAt" = ? WHERE "id" = ? AND "status" = 'open' AND "guestId" IS NULL AND "hostId" <> ?`,
    guestId,
    startAt,
    id,
    guestId
  );
  return changed > 0;
}

export async function setRematch(prisma, id, rematchId) {
  const changed = await prisma.$executeRawUnsafe(
    `UPDATE "GameDuel" SET "rematchId" = ? WHERE "id" = ? AND "rematchId" IS NULL`,
    rematchId,
    id
  );
  return changed > 0;
}

export async function deleteOpenDuel(prisma, id, hostId) {
  const changed = await prisma.$executeRawUnsafe(
    `DELETE FROM "GameDuel" WHERE "id" = ? AND "hostId" = ? AND "status" = 'open'`,
    id,
    hostId
  );
  return changed > 0;
}

export async function openDuels(prisma, since, limit = 20) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT * FROM "GameDuel" WHERE "status" = 'open' AND "createdAt" >= ? ORDER BY "createdAt" DESC LIMIT ?`,
    since,
    limit
  );
  return rows.map(shapeDuel);
}

export async function myDuels(prisma, discordId, limit = 15) {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT * FROM "GameDuel" WHERE "hostId" = ? OR "guestId" = ? ORDER BY "createdAt" DESC LIMIT ?`,
    discordId,
    discordId,
    limit
  );
  return rows.map(shapeDuel);
}
