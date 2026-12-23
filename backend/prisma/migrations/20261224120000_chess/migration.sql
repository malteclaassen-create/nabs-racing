-- Chess between members (services/chessService.js).
CREATE TABLE IF NOT EXISTS "ChessGame" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "byId" TEXT NOT NULL,
  "toId" TEXT,
  "whiteId" TEXT,
  "blackId" TEXT,
  "clock" TEXT NOT NULL,
  "status" TEXT NOT NULL,
  "moves" TEXT NOT NULL DEFAULT '[]',
  "whiteMs" INTEGER NOT NULL DEFAULT 0,
  "blackMs" INTEGER NOT NULL DEFAULT 0,
  "turnAt" BIGINT NOT NULL DEFAULT 0,
  "drawBy" TEXT,
  "result" TEXT,
  "reason" TEXT,
  "version" INTEGER NOT NULL DEFAULT 1,
  "createdAt" BIGINT NOT NULL,
  "updatedAt" BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS "ChessGame_status_idx" ON "ChessGame"("status");
