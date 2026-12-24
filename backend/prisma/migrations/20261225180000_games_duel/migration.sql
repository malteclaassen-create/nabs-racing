-- Quiz duels of One in a Nabsillion (services/duelService.js).
CREATE TABLE IF NOT EXISTS "GameDuel" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "byId" TEXT NOT NULL,
  "toId" TEXT,
  "pack" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "keys" TEXT NOT NULL,
  "byRounds" TEXT NOT NULL DEFAULT '[]',
  "toRounds" TEXT NOT NULL DEFAULT '[]',
  "result" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "endsAt" BIGINT NOT NULL,
  "updatedAt" BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS "GameDuel_status_updatedAt_idx" ON "GameDuel"("status", "updatedAt");
