// The daily games (services/gamesService.js). Looking is public, playing
// takes a signed-in member: the table needs somebody to put a score to.
import { Router } from "express";
import prisma from "../lib/prisma.js";
import { optionalUser, requireUser } from "../middleware/auth.js";
import { isGame } from "../lib/games.js";
import { getToday, makeGuess, getLeaderboard } from "../services/gamesService.js";

const router = Router();

// GET /api/games/today -> both puzzles as they stand for this member
router.get("/today", optionalUser, async (req, res, next) => {
  try {
    res.json(await getToday(prisma, req.user?.discordId || null));
  } catch (e) {
    next(e);
  }
});

// GET /api/games/leaderboard -> this week's table and the all-time one
router.get("/leaderboard", optionalUser, async (req, res, next) => {
  try {
    res.json(await getLeaderboard(prisma, req.user?.discordId || null));
  } catch (e) {
    next(e);
  }
});

// POST /api/games/:game/guess { day, id } -> that game after the guess
router.post("/:game/guess", requireUser, async (req, res, next) => {
  try {
    if (!isGame(req.params.game)) return res.status(404).json({ error: "No such game" });
    if (!req.user.discordId) return res.status(401).json({ error: "Sign in with Discord first" });
    res.json(await makeGuess(prisma, req.user.discordId, req.params.game, req.body?.day, req.body?.id));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
});

export default router;
