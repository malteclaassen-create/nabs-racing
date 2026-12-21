-- The games page (lib/games/store.js): built daily and duel puzzles, each
-- member's go at one, and the 1v1 duels. Times are epoch milliseconds (BIGINT: Prisma reads INTEGER as 32-bit).
CREATE TABLE IF NOT EXISTS "GamePuzzle" (
  "game" TEXT NOT NULL,
  "key" TEXT NOT NULL,
  "puzzle" TEXT NOT NULL,
  "createdAt" BIGINT NOT NULL,
  PRIMARY KEY ("game", "key")
);

CREATE TABLE IF NOT EXISTS "GamePlay" (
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
);
CREATE UNIQUE INDEX IF NOT EXISTS "GamePlay_member_game_key" ON "GamePlay"("discordId", "game", "key");
CREATE INDEX IF NOT EXISTS "GamePlay_game_key" ON "GamePlay"("game", "key");

CREATE TABLE IF NOT EXISTS "GameDuel" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "game" TEXT NOT NULL,
  "hostId" TEXT NOT NULL,
  "guestId" TEXT,
  "status" TEXT NOT NULL DEFAULT 'open',
  "startAt" BIGINT,
  "rematchId" TEXT,
  "createdAt" BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS "GameDuel_status" ON "GameDuel"("status", "createdAt");
