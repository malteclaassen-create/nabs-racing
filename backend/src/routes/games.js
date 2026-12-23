// The daily games (services/gamesService.js). Looking is public, playing
// takes a signed-in member: the table needs somebody to put a score to.
import { Router } from "express";
import prisma from "../lib/prisma.js";
import { optionalUser, requireUser } from "../middleware/auth.js";
import { isPuzzle } from "../lib/games.js";
import { getToday, makeGuess, startLights, finishLights, handInDrawing, nextBillion, answerBillion, getLeaderboard } from "../services/gamesService.js";

const router = Router();

// GET /api/games/today -> all the games as they stand for this member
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

// A move in a game: `move(discordId, req)` says how the game stands after it.
const play = (move) => async (req, res, next) => {
  try {
    if (!req.user.discordId) return res.status(401).json({ error: "Sign in with Discord first" });
    res.json(await move(req.user.discordId, req));
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
};

// POST /api/games/lights/start { day } -> { n, hold }: which start this is and
// how long the five lights stay on
router.post("/lights/start", requireUser, play((id, req) => startLights(prisma, id, req.body?.day)));

// POST /api/games/lights/finish { day, ms } -> the game; ms null = jump start
router.post("/lights/finish", requireUser, play((id, req) => finishLights(prisma, id, req.body?.day, req.body?.ms)));

// POST /api/games/draw/hand-in { day, points: [[x, y], ...] } -> the game
router.post("/draw/hand-in", requireUser, play((id, req) => handInDrawing(prisma, id, req.body?.day, req.body?.points)));

// POST /api/games/billion/next { day } -> the game with its next question open
router.post("/billion/next", requireUser, play((id, req) => nextBillion(prisma, id, req.body?.day)));

// POST /api/games/billion/answer { day, id } -> the game; id null = no answer
router.post("/billion/answer", requireUser, play((id, req) => answerBillion(prisma, id, req.body?.day, req.body?.id ?? null)));

// POST /api/games/:game/guess { day, id } -> that puzzle after the guess
router.post("/:game/guess", requireUser, play((id, req) => {
  if (!isPuzzle(req.params.game)) throw Object.assign(new Error("No such game"), { status: 404 });
  return makeGuess(prisma, id, req.params.game, req.body?.day, req.body?.id);
}));

export default router;
