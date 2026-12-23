-- Road to F1 (services/roadService.js): the career a member is in, and the
-- ones they finished.
CREATE TABLE IF NOT EXISTS "GameRoad" (
    "discordId" TEXT NOT NULL PRIMARY KEY,
    "n" INTEGER NOT NULL,
    "state" TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS "GameRoadResult" (
    "discordId" TEXT NOT NULL,
    "seed" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,
    "endedAt" TEXT NOT NULL,
    PRIMARY KEY ("discordId", "seed")
);
