// ---------------------------------------------------------------------------
// Chess between members (/games?play=chess): challenges, games and their
// clocks. The rules are in lib/chess.js, the daily puzzle in gamesService.js.
//
// One row in "ChessGame" is a challenge first and the game after it is
// accepted. Every change counts "version" up and is only written onto the
// version that was read, so two moves at once cannot both count.
//
// The page follows a game by asking for it with the version it has: the answer
// waits until there is a newer one (up to WAIT_MS). So a move is on the other
// side's screen at once, and nobody asks every second. Who is waiting is kept in
// memory, which is enough for the one server process the site runs on.
//
// Discord ids stay here. An opponent is chosen by their driver's id.
// ---------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import {
  CLOCKS, isLive, isMove, turnOf, otherSide, clocksAt, deadlineOf, settle, moved, resigned, agreedDraw, positionOf,
} from "../lib/chess.js";
import { getBannedSet } from "../lib/members.js";
import { dbCreateNotification } from "../lib/notifications.js";
import { getPersonGroups } from "../lib/persons.js";
import { membersByDiscord } from "./gamesService.js";

const WAIT_MS = 25_000;
const WAITING_MAX = 300;
const OPEN_MAX = 5; // challenges one member can have out
const ACTIVE_MAX = 20;

const fail = (status, message) => Object.assign(new Error(message), { status });

export async function ensureChessTable(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "ChessGame" (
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
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "ChessGame_status_idx" ON "ChessGame"("status")`);
}

// --- rows ------------------------------------------------------------------------

const shape = (r) => ({
  ...r,
  moves: JSON.parse(r.moves),
  whiteMs: Number(r.whiteMs),
  blackMs: Number(r.blackMs),
  turnAt: Number(r.turnAt),
  version: Number(r.version),
  createdAt: Number(r.createdAt),
  updatedAt: Number(r.updatedAt),
});

async function select(prisma, where, ...args) {
  return (await prisma.$queryRawUnsafe(`SELECT * FROM "ChessGame" WHERE ${where}`, ...args)).map(shape);
}

// Writes the game as it is now, if nobody was quicker, and tells who is waiting.
async function save(prisma, before, next, now = Date.now()) {
  const wrote = await prisma.$executeRawUnsafe(
    `UPDATE "ChessGame" SET "whiteId" = ?, "blackId" = ?, "status" = ?, "moves" = ?, "whiteMs" = ?, "blackMs" = ?, "turnAt" = ?,
       "drawBy" = ?, "result" = ?, "reason" = ?, "version" = ?, "updatedAt" = ? WHERE "id" = ? AND "version" = ?`,
    next.whiteId, next.blackId, next.status, JSON.stringify(next.moves), next.whiteMs, next.blackMs, next.turnAt,
    next.drawBy ?? null, next.result ?? null, next.reason ?? null, before.version + 1, now, before.id, before.version
  );
  if (!Number(wrote)) return null;
  const saved = { ...next, version: before.version + 1, updatedAt: now };
  if (saved.status === "done") finished.delete(prisma);
  await tell(prisma, before, saved);
  wake(before.id);
  return saved;
}

// A game as it stands, its clock looked at.
async function read(prisma, id) {
  for (let i = 0; i < 3; i++) {
    const [game] = await select(prisma, `"id" = ?`, String(id || ""));
    if (!game) throw fail(404, "That game does not exist.");
    const now = settle(game, Date.now());
    if (now === game) return game;
    const saved = await save(prisma, game, now);
    if (saved) return saved;
  }
  throw fail(409, "That was two moves at once. Try again.");
}

const sideOf = (game, id) => (id && game.whiteId === id ? "white" : id && game.blackId === id ? "black" : null);

// --- who is waiting for the next move -------------------------------------------------

const waiting = new Map(); // game id -> Set of { discordId, go }
let waitingCount = 0;

function wake(id) {
  for (const w of [...(waiting.get(id) || [])]) w.go();
}
const isWatching = (id, discordId) => [...(waiting.get(id) || [])].some((w) => w.discordId === discordId);

function waitFor(id, discordId, ms, onGone) {
  return new Promise((resolve) => {
    const set = waiting.get(id) || new Set();
    waiting.set(id, set);
    const w = { discordId, go: null };
    const timer = setTimeout(() => w.go(), ms);
    w.go = () => {
      if (!set.delete(w)) return;
      waitingCount -= 1;
      clearTimeout(timer);
      if (!set.size && waiting.get(id) === set) waiting.delete(id);
      resolve();
    };
    set.add(w);
    waitingCount += 1;
    onGone?.(w.go);
  });
}

// --- the bell --------------------------------------------------------------------------

const linkTo = (id) => `/games?play=chess&match=${id}`;
const nameIn = (people, id) => people.get(id)?.name || "Somebody";

const REASON = {
  mate: "by checkmate", timeout: "on time", resign: "by resignation", stalemate: "stalemate", material: "not enough pieces left",
  repetition: "the same position three times", fifty: "fifty moves without progress", agreed: "agreed", "timeout-king": "out of time against a lone king",
};

// What a change means for the one who did not make it. Never for somebody who
// is looking at the game right now, and never in the way of the move itself.
async function tell(prisma, before, after) {
  try {
    const drop = (key) => prisma.$executeRawUnsafe(`DELETE FROM "Notification" WHERE "dedupeKey" = ?`, key);
    const say = async (to, key, title, body) => {
      await drop(key);
      if (!to || isWatching(after.id, to)) return;
      await dbCreateNotification(prisma, { type: "CHESS", title, body, link: linkTo(after.id), recipientId: to, dedupeKey: key });
    };
    if (before.status === "open") {
      if (after.toId) await drop(`chess-ask:${after.id}`);
      if (after.status !== "active") {
        if (after.reason === "declined") {
          const people = await membersByDiscord(prisma, [after.toId]);
          await say(after.byId, `chess-over:${after.id}`, `${nameIn(people, after.toId)} can't play chess right now`, "Your challenge was turned down.");
        }
        return;
      }
      const rival = after.whiteId === after.byId ? after.blackId : after.whiteId;
      const people = await membersByDiscord(prisma, [rival]);
      const first = after.whiteId === after.byId;
      await say(after.byId, `chess-turn:${after.id}:${after.byId}`, `${nameIn(people, rival)} plays chess with you`,
        `${CLOCKS[after.clock].label}. You have ${first ? "white and start" : "black"}.`);
      return;
    }
    const ids = [after.whiteId, after.blackId].filter(Boolean);
    const people = await membersByDiscord(prisma, ids);
    for (const id of ids) await drop(`chess-turn:${after.id}:${id}`);
    if (after.status === "done") {
      for (const id of ids) {
        const mine = sideOf(after, id);
        const rival = nameIn(people, after[`${otherSide(mine)}Id`]);
        // Who ended it knows: by moving, or by giving up.
        const byMove = after.moves.length > before.moves.length && turnOf(before) === mine;
        if (byMove || (after.reason === "resign" && after.result !== mine) || (after.reason === "agreed" && before.drawBy !== mine)) continue;
        const title = after.result === "draw" ? `Chess: a draw with ${rival}` : after.result === mine ? `Chess: you beat ${rival}` : `Chess: ${rival} won`;
        await say(id, `chess-over:${after.id}:${id}`, title, REASON[after.reason] ? `It ended: ${REASON[after.reason]}.` : null);
      }
      return;
    }
    // A live game is played with both at the board: no bell for every move.
    if (after.status !== "active" || isLive(after.clock) || after.moves.length === before.moves.length) return;
    const next = after[`${turnOf(after)}Id`];
    await say(next, `chess-turn:${after.id}:${next}`, `Chess: your move against ${nameIn(people, after[`${otherSide(turnOf(after))}Id`])}`,
      `They played ${positionOf(after.moves).sans.at(-1)}. You have ${CLOCKS[after.clock].label === "1 day a move" ? "a day" : "three days"}.`);
  } catch {
    /* best-effort */
  }
}

// --- what the page gets ------------------------------------------------------------------

const personOf = (people, id, me) => (id != null ? { ...(people.get(id) || { name: "Member", photoUrl: null, handle: null }), me: id === me } : null);
const peopleIn = (prisma, games) =>
  membersByDiscord(prisma, [...new Set(games.flatMap((g) => [g.byId, g.toId, g.whiteId, g.blackId]).filter(Boolean))]);

const clockView = (key) => ({ key, label: CLOCKS[key].label, live: isLive(key) });

function lineView(game, people, me, now) {
  const mySide = sideOf(game, me);
  return {
    id: game.id,
    status: game.status,
    clock: clockView(game.clock),
    by: personOf(people, game.byId, me),
    to: personOf(people, game.toId, me),
    white: personOf(people, game.whiteId, me),
    black: personOf(people, game.blackId, me),
    mySide,
    myTurn: game.status === "active" && mySide === turnOf(game),
    moves: game.moves.length,
    leftMs: game.status === "active" ? Math.max(0, deadlineOf(game) - now) : null,
    result: game.result,
    reason: game.reason,
  };
}

function gameView(game, people, me) {
  const now = Date.now();
  const { fen, last, sans } = positionOf(game.moves);
  return {
    ...lineView(game, people, me, now),
    v: game.version,
    fen,
    last,
    sans,
    turn: turnOf(game),
    clocks: clocksAt(game, now),
    // The time runs down on the page only once both have moved.
    ticking: game.status === "active" && (!isLive(game.clock) || game.moves.length >= 2),
    drawBy: game.drawBy ?? null,
    forMe: game.status === "open" && !!me && game.byId !== me && (!game.toId || game.toId === me),
    mine: game.byId === me,
  };
}
const viewOf = async (prisma, game, me) => gameView(game, await peopleIn(prisma, [game]), me);

// A private challenge is between the two of them; everything else can be watched.
function assertSeen(game, me) {
  if (game.toId && !game.whiteId && me !== game.byId && me !== game.toId) throw fail(404, "That game does not exist.");
}

export async function getChessGame(prisma, me, id, have, onGone) {
  let game = await read(prisma, id);
  assertSeen(game, me);
  if (Number(have) === game.version && (game.status === "active" || game.status === "open") && waitingCount < WAITING_MAX) {
    const end = deadlineOf(game);
    await waitFor(game.id, me, end ? Math.min(WAIT_MS, Math.max(0, end - Date.now()) + 30) : WAIT_MS, onGone);
    game = await read(prisma, id);
  }
  return viewOf(prisma, game, me);
}

// The finished games, for the table of wins: read again only when one ended.
const finished = new WeakMap(); // prisma -> promise of rows
function finishedGames(prisma) {
  if (!finished.has(prisma)) {
    const rows = select(prisma, `"status" = 'done' ORDER BY "updatedAt" DESC LIMIT 2000`);
    finished.set(prisma, rows);
    rows.catch(() => finished.delete(prisma));
  }
  return finished.get(prisma);
}

// Everything on the 1 v 1 page: what waits for you, what is open, who won most.
export async function getChessLobby(prisma, me) {
  await sweepChess(prisma);
  const [running, done, banned] = await Promise.all([
    select(prisma, `"status" IN ('open','active') ORDER BY "updatedAt" DESC`),
    finishedGames(prisma),
    getBannedSet(prisma),
  ]);
  const now = Date.now();
  const open = running.filter((g) => g.status === "open" && !banned.has(g.byId));
  const active = running.filter((g) => g.status === "active");
  const own = active.filter((g) => sideOf(g, me)).sort((a, b) => (sideOf(b, me) === turnOf(b)) - (sideOf(a, me) === turnOf(a)) || deadlineOf(a) - deadlineOf(b));
  const lists = {
    toMe: me ? open.filter((g) => g.toId === me) : [],
    anyone: open.filter((g) => !g.toId && g.byId !== me).slice(0, 10),
    waiting: me ? open.filter((g) => g.byId === me) : [],
    playing: own,
    others: active.filter((g) => !sideOf(g, me)).slice(0, 6),
    recent: done.filter((g) => (me ? sideOf(g, me) : true)).slice(0, 6),
  };
  const score = new Map();
  for (const g of done) {
    for (const side of ["white", "black"]) {
      const id = g[`${side}Id`];
      if (!id || banned.has(id)) continue;
      const s = score.get(id) || { won: 0, drawn: 0, lost: 0 };
      s[g.result === "draw" ? "drawn" : g.result === side ? "won" : "lost"] += 1;
      score.set(id, s);
    }
  }
  const ranked = [...score].sort(([, a], [, b]) => b.won - a.won || a.lost - b.lost || b.drawn - a.drawn).slice(0, 8);
  const people = await peopleIn(prisma, Object.values(lists).flat().concat(ranked.map(([id]) => ({ byId: id }))));
  const out = {};
  for (const [k, games] of Object.entries(lists)) out[k] = games.map((g) => lineView(g, people, me, now));
  return { ...out, table: ranked.map(([id, s]) => ({ ...personOf(people, id, me), ...s })), clocks: Object.keys(CLOCKS).map(clockView) };
}

// How many games wait for a move or an answer of this member.
export async function chessWaitingFor(prisma, me) {
  if (!me) return 0;
  const games = await select(prisma, `("status" = 'open' AND "toId" = ?) OR ("status" = 'active' AND ("whiteId" = ? OR "blackId" = ?))`, me, me, me);
  const now = Date.now();
  return games.filter((g) => settle(g, now) === g && (g.status === "open" || sideOf(g, me) === turnOf(g))).length;
}

// Who can be challenged by name: everybody whose driver is linked to a Discord
// account. Their names are on the site anyway.
export async function getChessOpponents(prisma, me) {
  const [drivers, banned] = await Promise.all([
    prisma.driver.findMany({ where: { discordUserId: { not: null } }, select: { id: true, discordUserId: true } }),
    getBannedSet(prisma),
  ]);
  const linked = drivers.filter((d) => d.discordUserId && !banned.has(d.discordUserId));
  const [groups, accounts] = await Promise.all([
    getPersonGroups(prisma),
    prisma.memberAccount.findMany({ where: { discordId: { in: linked.map((d) => d.discordUserId) } }, select: { discordId: true, lastLoginAt: true } }),
  ]);
  const login = new Map(accounts.map((a) => [a.discordId, new Date(a.lastLoginAt || 0).getTime()]));
  // Somebody with two Discord accounts is there once, with the one they use.
  const one = new Map();
  for (const d of linked) {
    const key = groups.byDriver.get(d.id) || d.id;
    const best = one.get(key);
    if (!best || (login.get(d.discordUserId) || 0) > (login.get(best.discordUserId) || 0)) one.set(key, d);
  }
  const rows = [...one.values()].filter((d) => d.discordUserId !== me);
  const people = await membersByDiscord(prisma, rows.map((d) => d.discordUserId));
  return rows
    .map((d) => ({ id: d.id, name: people.get(d.discordUserId)?.name || "Member" }))
    .sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
}

// --- what a member can do --------------------------------------------------------------------

export async function challenge(prisma, me, { to, clock }) {
  if (!Object.hasOwn(CLOCKS, String(clock))) throw fail(400, "Pick a clock.");
  let toId = null;
  if (to) {
    const d = await prisma.driver.findUnique({ where: { id: String(to) }, select: { discordUserId: true } });
    toId = d?.discordUserId || null;
    if (!toId || (await getBannedSet(prisma)).has(toId)) throw fail(400, "They can't be challenged.");
    if (toId === me) throw fail(400, "You can't challenge yourself.");
  }
  await sweepChess(prisma);
  const mine = await select(prisma, `"status" IN ('open','active') AND ("byId" = ? OR "whiteId" = ? OR "blackId" = ?)`, me, me, me);
  const out = mine.filter((g) => g.status === "open");
  if (out.some((g) => g.toId === toId)) {
    throw fail(409, toId ? "You have already challenged them. Wait for the answer or take it back." : "You already have an open challenge out.");
  }
  if (out.length >= OPEN_MAX) throw fail(409, `You have ${OPEN_MAX} challenges out already. Take one back first.`);
  if (mine.length - out.length >= ACTIVE_MAX) throw fail(409, `You are in ${ACTIVE_MAX} games already. Finish one first.`);
  const now = Date.now();
  const id = randomUUID();
  await prisma.$executeRawUnsafe(
    `INSERT INTO "ChessGame" ("id","byId","toId","clock","status","createdAt","updatedAt") VALUES (?,?,?,?,'open',?,?)`,
    id, me, toId, clock, now, now
  );
  if (toId) {
    try {
      const people = await membersByDiscord(prisma, [me]);
      await dbCreateNotification(prisma, {
        type: "CHESS",
        title: `${nameIn(people, me)} challenges you to chess`,
        body: isLive(clock) ? `${CLOCKS[clock].label}, live. The challenge is open for 15 minutes.` : `${CLOCKS[clock].label}. You have a week to answer.`,
        link: linkTo(id),
        recipientId: toId,
        dedupeKey: `chess-ask:${id}`,
      });
    } catch {
      /* best-effort */
    }
  }
  return viewOf(prisma, await read(prisma, id), me);
}

const change = async (prisma, me, before, next) => {
  const saved = await save(prisma, before, next);
  if (!saved) throw fail(409, "Something just changed in this game. Try again.");
  return viewOf(prisma, saved, me);
};

export async function acceptChallenge(prisma, me, id) {
  const game = await read(prisma, id);
  assertSeen(game, me);
  if (game.status !== "open") throw fail(409, "This challenge is gone.");
  if (game.byId === me) throw fail(400, "You can't accept your own challenge.");
  const active = await select(prisma, `"status" = 'active' AND ("whiteId" = ? OR "blackId" = ?)`, me, me);
  if (active.length >= ACTIVE_MAX) throw fail(409, `You are in ${ACTIVE_MAX} games already. Finish one first.`);
  const [whiteId, blackId] = randomInt(2) ? [me, game.byId] : [game.byId, me];
  const ms = CLOCKS[game.clock].base || 0;
  return change(prisma, me, game, { ...game, whiteId, blackId, status: "active", whiteMs: ms, blackMs: ms, turnAt: Date.now() });
}

// Turned down by who was asked, or taken back by who asked.
export async function declineChallenge(prisma, me, id) {
  const game = await read(prisma, id);
  assertSeen(game, me);
  if (game.status !== "open") throw fail(409, "This challenge is gone.");
  if (game.byId !== me && game.toId !== me) throw fail(403, "This is not your challenge.");
  return change(prisma, me, game, { ...game, status: "gone", reason: game.byId === me ? "withdrawn" : "declined" });
}

async function myGame(prisma, me, id) {
  const game = await read(prisma, id);
  const side = sideOf(game, me);
  if (!side) throw fail(403, "You are not in this game.");
  if (game.status !== "active") throw fail(409, "This game is over.");
  return { game, side };
}

// `n` is how many moves the page had seen: one sent twice does not count twice.
export async function makeMove(prisma, me, id, move, n) {
  const { game, side } = await myGame(prisma, me, id);
  if (turnOf(game) !== side || (n != null && Number(n) !== game.moves.length)) throw fail(409, "It is not your move.");
  const next = isMove(move) ? moved(game, move, Date.now()) : null;
  if (!next) throw fail(400, "That move is not allowed.");
  return change(prisma, me, game, next);
}

export async function resign(prisma, me, id) {
  const { game, side } = await myGame(prisma, me, id);
  return change(prisma, me, game, resigned(game, side));
}

// Offers a draw, or takes the one that is on the table. `take: false` turns it down.
export async function draw(prisma, me, id, take = true) {
  const { game, side } = await myGame(prisma, me, id);
  const theirs = game.drawBy === otherSide(side);
  if (!take) return change(prisma, me, game, { ...game, drawBy: null });
  if (theirs) return change(prisma, me, game, agreedDraw(game));
  if (game.moves.length < 2) throw fail(400, "Play a move first.");
  return change(prisma, me, game, { ...game, drawBy: side });
}

// --- housekeeping -------------------------------------------------------------------------------

// Ends what ran out of time while nobody was looking.
export async function sweepChess(prisma) {
  const now = Date.now();
  for (const game of await select(prisma, `"status" IN ('open','active')`)) {
    const next = settle(game, now);
    if (next !== game) await save(prisma, game, next, now);
  }
}

// An account that is deleted: its open games go, the finished ones keep their
// result for the other player, without the name.
export async function forgetChessMember(prisma, discordId) {
  finished.delete(prisma);
  await prisma.$executeRawUnsafe(
    `DELETE FROM "ChessGame" WHERE "status" <> 'done' AND ("byId" = ? OR "toId" = ? OR "whiteId" = ? OR "blackId" = ?)`, discordId, discordId, discordId, discordId
  );
  for (const col of ["byId", "toId", "whiteId", "blackId"]) {
    await prisma.$executeRawUnsafe(`UPDATE "ChessGame" SET "${col}" = '' WHERE "${col}" = ?`, discordId);
  }
}
