-- The endless mode of the games (services/endlessService.js): every member's
-- round that is on, and their best.
CREATE TABLE IF NOT EXISTS "GameEndless" (
    "discordId" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "streak" INTEGER NOT NULL DEFAULT 0,
    "best" INTEGER,
    PRIMARY KEY ("discordId", "game")
);
