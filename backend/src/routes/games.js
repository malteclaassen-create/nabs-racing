// The daily games (services/gamesService.js). Looking is public, playing
// takes a signed-in member: the table needs somebody to put a score to.
import { Router } from "express";
import prisma from "../lib/prisma.js";
import { optionalUser, requireUser } from "../middleware/auth.js";
import { isPuzzle } from "../lib/games.js";
import { getToday, makeGuess, startLights, finishLights, handInDrawing, todaysDrawings, nextBillion, answerBillion, playChessPuzzle, getLeaderboard } from "../services/gamesService.js";
import {
  getChessLobby, getChessGame, getChessOpponents, challenge, acceptChallenge, declineChallenge, makeMove, resign, draw, chessWaitingFor,
} from "../services/chessService.js";

import { getRoad, beginRoad, chooseRoad } from "../services/roadService.js";
import { listParties, openParty, getParty, joinParty, startParty, pickInParty, quitParty } from "../services/roadPartyService.js";
import { getDuelLobby, getDuel, offerDuel, acceptDuel, declineDuel, nextInDuel, answerInDuel, duelsFor } from "../services/duelService.js";
import { listLive, openLive, getLive, actLive } from "../services/liveGamesService.js";
import { isEndless, getEndless, nextEndless, playEndless } from "../services/endlessService.js";

const router = Router();

// GET /api/games/today -> all the games as they stand for this member
router.get("/today", optionalUser, async (req, res, next) => {
  try {
    const who = req.user?.discordId || null;
    const [today, chessWaiting, duels] = await Promise.all([getToday(prisma, who), chessWaitingFor(prisma, who), duelsFor(prisma, who)]);
    res.json({ ...today, chessWaiting, duels });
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

// GET /api/games/draw/others -> { drawings } of today, once you have handed in yours
router.get("/draw/others", requireUser, play((id) => todaysDrawings(prisma, id)));

// POST /api/games/billion/next { day } -> the game with its next question open
router.post("/billion/next", requireUser, play((id, req) => nextBillion(prisma, id, req.body?.day)));

// POST /api/games/billion/answer { day, id } -> the game; id null = no answer
router.post("/billion/answer", requireUser, play((id, req) => answerBillion(prisma, id, req.body?.day, req.body?.id ?? null)));

// --- chess: the puzzle of the day, and games between members

// POST /api/games/chess/puzzle { day, move } -> the puzzle after the move
router.post("/chess/puzzle", requireUser, play((id, req) => playChessPuzzle(prisma, id, req.body?.day, req.body?.move)));

const look = (read) => async (req, res, next) => {
  try {
    const out = await read(req.user?.discordId || null, req);
    if (!res.destroyed) res.json(out);
  } catch (e) {
    if (e.status) return res.status(e.status).json({ error: e.message });
    next(e);
  }
};

// GET /api/games/chess -> challenges, games and the table of wins
router.get("/chess", optionalUser, look((id) => getChessLobby(prisma, id)));

// GET /api/games/chess/opponents -> who can be challenged by name
router.get("/chess/opponents", requireUser, look((id) => getChessOpponents(prisma, id)));

// GET /api/games/chess/match/:id?v=3 -> the game; with the version the page
// already has, the answer waits for the next one
router.get("/chess/match/:id", optionalUser, (req, res, next) =>
  look((id) => getChessGame(prisma, id, req.params.id, req.query.v, (stop) => res.once("close", stop)))(req, res, next));

// POST /api/games/chess/challenge { to: driver id or null for anyone, clock }
router.post("/chess/challenge", requireUser, play((id, req) => challenge(prisma, id, req.body || {})));
router.post("/chess/match/:id/accept", requireUser, play((id, req) => acceptChallenge(prisma, id, req.params.id)));
router.post("/chess/match/:id/decline", requireUser, play((id, req) => declineChallenge(prisma, id, req.params.id)));
// { move: "e2e4", n: how many moves the page had seen }
router.post("/chess/match/:id/move", requireUser, play((id, req) => makeMove(prisma, id, req.params.id, req.body?.move, req.body?.n)));
router.post("/chess/match/:id/resign", requireUser, play((id, req) => resign(prisma, id, req.params.id)));
// { take: false } turns an offered draw down
router.post("/chess/match/:id/draw", requireUser, play((id, req) => draw(prisma, id, req.params.id, req.body?.take !== false)));

// --- the endless mode of every game: rounds for a member's own best

const endlessOf = (req) => {
  if (!isEndless(req.params.game)) throw Object.assign(new Error("No such game"), { status: 404 });
  return req.params.game;
};

// GET /api/games/endless/:game -> { n, run, state, streak, best, top }
router.get("/endless/:game", optionalUser, look((id, req) => getEndless(prisma, id, endlessOf(req))));
// POST .../next -> the next round (for Lights Out a start: { n, hold })
router.post("/endless/:game/next", requireUser, play((id, req) => nextEndless(prisma, id, endlessOf(req))));
// POST .../play { n, id | move | points | ms | giveUp } -> the round after it
router.post("/endless/:game/play", requireUser, play((id, req) => playEndless(prisma, id, endlessOf(req), req.body || {})));

// --- the quiz duel of One in a Nabsillion

// GET /api/games/duel -> offers, duels and the table of wins
router.get("/duel", optionalUser, look((id) => getDuelLobby(prisma, id)));
// GET /api/games/duel/:id -> one duel; the other side's play only once both are done
router.get("/duel/:id", optionalUser, look((id, req) => getDuel(prisma, id, req.params.id)));
// POST /api/games/duel { to: driver id or null for anyone, pack }
router.post("/duel", requireUser, play((id, req) => offerDuel(prisma, id, req.body || {})));
router.post("/duel/:id/accept", requireUser, play((id, req) => acceptDuel(prisma, id, req.params.id)));
router.post("/duel/:id/decline", requireUser, play((id, req) => declineDuel(prisma, id, req.params.id)));
router.post("/duel/:id/next", requireUser, play((id, req) => nextInDuel(prisma, id, req.params.id)));
// { n: which question, id: the answer, null = none }
router.post("/duel/:id/answer", requireUser, play((id, req) => answerInDuel(prisma, id, req.params.id, req.body?.n, req.body?.id ?? null)));

// --- Road to F1: a career, one choice at a time

// GET /api/games/road -> { n, career, top, best }
router.get("/road", optionalUser, look((id) => getRoad(prisma, id)));
// POST /api/games/road/begin { n, name, number, country, style }
router.post("/road/begin", requireUser, play((id, req) => beginRoad(prisma, id, req.body || {})));
// POST /api/games/road/choose { n, option, start } -> the career after it
router.post("/road/choose", requireUser, play((id, req) => chooseRoad(prisma, id, req.body || {})));

// --- Road to F1 together

// GET /api/games/road/parties -> { lobbies, mine }, straight from memory
router.get("/road/parties", optionalUser, look((id) => listParties(prisma, id)));
// POST /api/games/road/party { open, name, number, country, style }
router.post("/road/party", requireUser, play((id, req) => openParty(prisma, id, req.body || {})));
// GET /api/games/road/party/:code?v=..&step=3 -> the lobby or the race. With the
// version the page has, the answer waits for the next one.
router.get("/road/party/:code", optionalUser, (req, res, next) =>
  look((id) => getParty(prisma, id, req.params.code, req.query.v, (stop) => res.once("close", stop)))(req, res, next));
router.post("/road/party/:code/join", requireUser, play((id, req) => joinParty(prisma, id, req.params.code, req.body || {})));
router.post("/road/party/:code/start", requireUser, play((id, req) => startParty(prisma, id, req.params.code)));
// { step, option }
router.post("/road/party/:code/pick", requireUser, play((id, req) => pickInParty(prisma, id, req.params.code, req.body || {})));
router.post("/road/party/:code/leave", requireUser, play((id, req) => quitParty(prisma, id, req.params.code)));

// --- Lights Out live, and Draw and guess

// GET /api/games/live -> { lobbies, mine } of both games, straight from memory
router.get("/live", optionalUser, look((id) => listLive(id)));
// POST /api/games/live { kind: "lights" | "draw", open } -> { code }
router.post("/live", requireUser, play((id, req) => openLive(prisma, id, req.body || {})));
// GET /api/games/live/:code?v=..&line=.. -> what is new since that version. The
// answer waits until there is something.
router.get("/live/:code", optionalUser, (req, res, next) =>
  look((id) => getLive(id, req.params.code, req.query, (stop) => res.once("close", stop)))(req, res, next));
// POST .../join | start | again | leave, .../press { n, ms }, .../choose { turn, id },
// .../line { turn, from, points }, .../guess { turn, id }
router.post("/live/:code/:what", requireUser, play((id, req) => actLive(prisma, id, req.params.code, req.params.what, req.body || {})));

// POST /api/games/:game/guess { day, id } -> that puzzle after the guess
router.post("/:game/guess", requireUser, play((id, req) => {
  if (!isPuzzle(req.params.game)) throw Object.assign(new Error("No such game"), { status: 404 });
  return makeGuess(prisma, id, req.params.game, req.body?.day, req.body?.id);
}));

export default router;
