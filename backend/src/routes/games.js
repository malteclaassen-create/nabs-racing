// The games page's API (lib/games). Reads and practice rounds are open to
// everyone; a kept daily go, the boards' names and the duels need a Discord
// sign-in.
import { Router } from "express";
import prisma from "../lib/prisma.js";
import { optionalUser, requireUser } from "../middleware/auth.js";
import {
  GAMES,
  GameError,
  play,
  leaderboard,
  dailyKey,
  dayOf,
  createDuel,
  joinDuel,
  cancelDuel,
  rematch,
  duelView,
  duelLobby,
  myStats,
} from "../lib/games/index.js";

const router = Router();

function fail(res, next, e) {
  if (e instanceof GameError) return res.status(e.status).json({ error: e.message });
  return next(e);
}

// GET /api/games -> the games, today's day and, signed in, how you did today.
router.get("/", optionalUser, async (req, res, next) => {
  try {
    const key = dailyKey();
    const games = [];
    for (const g of Object.values(GAMES)) {
      const entry = { id: g.id, title: g.title };
      if (req.user?.discordId) {
        const stats = await myStats(prisma, req.user.discordId, g.id);
        const today = await prisma.$queryRawUnsafe(
          `SELECT "done", "won", "score" FROM "GamePlay" WHERE "discordId" = ? AND "game" = ? AND "key" = ?`,
          req.user.discordId,
          g.id,
          key
        );
        entry.today = today[0] ? { done: !!Number(today[0].done), won: !!Number(today[0].won), score: Number(today[0].score) } : null;
        entry.stats = stats;
      }
      games.push(entry);
    }
    res.json({ day: dayOf(), key, games });
  } catch (e) {
    fail(res, next, e);
  }
});

// GET /api/games/duels -> open challenges to take on, and your own duels.
router.get("/duels", optionalUser, async (req, res, next) => {
  try {
    res.json(await duelLobby(prisma, { user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

// POST /api/games/duels { game } -> a new open challenge.
router.post("/duels", requireUser, async (req, res, next) => {
  try {
    res.json(await createDuel(prisma, { game: req.body?.game, user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

// GET /api/games/duels/:id -> where the duel stands (both sides' progress).
router.get("/duels/:id", optionalUser, async (req, res, next) => {
  try {
    res.json(await duelView(prisma, req.params.id, req.user));
  } catch (e) {
    fail(res, next, e);
  }
});

router.post("/duels/:id/join", requireUser, async (req, res, next) => {
  try {
    res.json(await joinDuel(prisma, { id: req.params.id, user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

router.post("/duels/:id/rematch", requireUser, async (req, res, next) => {
  try {
    res.json(await rematch(prisma, { id: req.params.id, user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

router.delete("/duels/:id", requireUser, async (req, res, next) => {
  try {
    res.json(await cancelDuel(prisma, { id: req.params.id, user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

// GET /api/games/:game/board -> today's board, the last seven days, your numbers.
router.get("/:game/board", optionalUser, async (req, res, next) => {
  try {
    res.json(await leaderboard(prisma, req.params.game, { user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

// POST /api/games/:game/play { key, moves } -> the puzzle as it stands after
// the moves. No moves opens it.
router.post("/:game/play", optionalUser, async (req, res, next) => {
  try {
    res.json(await play(prisma, { game: req.params.game, key: req.body?.key, moves: req.body?.moves, user: req.user }));
  } catch (e) {
    fail(res, next, e);
  }
});

export default router;
