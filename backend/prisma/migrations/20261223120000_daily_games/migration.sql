-- The daily games (services/gamesService.js): the answer drawn for each day,
-- and every member's plays.
CREATE TABLE IF NOT EXISTS "GamePuzzle" (
    "day" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    PRIMARY KEY ("day", "game")
);
CREATE TABLE IF NOT EXISTS "GamePlay" (
    "discordId" TEXT NOT NULL,
    "game" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "guesses" TEXT NOT NULL,
    "solved" INTEGER NOT NULL DEFAULT 0,
    "points" INTEGER NOT NULL DEFAULT 0,
    "tries" INTEGER NOT NULL DEFAULT 0,
    "finishedAt" DATETIME,
    PRIMARY KEY ("discordId", "game", "day")
);
