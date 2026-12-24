// ---------------------------------------------------------------------------
// The live games (/games?play=lights&view=live and ?play=draw&view=live): what
// the pages get and what a player can do. The rooms are liveRooms.js, the rules
// lib/liveLights.js and lib/liveDraw.js.
//
// Nothing is written anywhere and nothing counts for the leaderboard. A move is
// answered with a word or two; what it changed goes to everybody by the answer
// their page is waiting for.
//
// Two things stay here: Discord ids, and the circuit that is being drawn. Only
// the page of whoever draws it is told, and the frame and the start line that
// help with it go only there too: they would give the circuit away.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { readFileSync } from "node:fs";
import * as L from "../lib/liveLights.js";
import * as D from "../lib/liveDraw.js";
import { padOf, startMark } from "../lib/skillGames.js";
import { dayOf } from "../lib/games.js";
import { countryNameOf } from "../lib/raceCountries.js";
import { getBannedSet } from "../lib/members.js";
import { answersOf, getGamePools, membersByDiscord } from "./gamesService.js";
import { fail, liveRooms } from "./liveRooms.js";

const ROOMS_MAX = 40;
const LISTED = 10;
const OUTLINES = JSON.parse(readFileSync(new URL("../data/circuitOutlines.json", import.meta.url), "utf8"));
const random = (min, max) => randomInt(min, max + 1);

const rooms = liveRooms({ max: ROOMS_MAX, onTime: (room) => KINDS[room.kind].next(room) });
const leftIn = (room) => room.players.filter((p) => !p.left).length;

// The game has moved on: the timer for its next step, and everybody hears of it.
function moved(room, parts = ["game"]) {
  rooms.touch(room);
  rooms.alarm(room, room.game.endsAt);
  rooms.changed(room, parts);
}

// --- the two games

const KINDS = {
  lights: {
    min: L.MIN_PLAYERS,
    max: L.MAX_PLAYERS,
    begin(room) {
      room.game = L.beginLights(room.players.length, Date.now(), random);
      moved(room);
    },
    next(room) {
      L.advanceLights(room.game, leftIn(room), Date.now(), random);
      moved(room);
    },
    // Somebody has left, or was the last one everybody waited for.
    settle(room) {
      if (leftIn(room) < L.MIN_PLAYERS) {
        L.endLights(room.game);
        moved(room);
      } else if (L.allPressed(room.game, rooms.here(room))) KINDS.lights.next(room);
    },
    view(g, me) {
      if (g.phase === "over") return { table: L.lightsTable(g) };
      const base = { n: g.n, of: L.ROUNDS, points: g.points };
      if (g.phase === "result") {
        const { times, points } = g.rounds.at(-1);
        return { ...base, last: { times: times.map((ms) => ms ?? null), jumped: times.flatMap((ms, i) => (ms === null ? [i] : [])), points } };
      }
      return { ...base, startAt: g.startAt, hold: g.hold, pressed: g.times[me] !== undefined, ms: g.times[me] ?? null };
    },
  },

  draw: {
    min: D.MIN_PLAYERS,
    max: D.MAX_PLAYERS,
    async begin(room, prisma) {
      const { draw } = await getGamePools(prisma);
      // Today's circuits are for the daily games.
      const rows = await prisma.$queryRawUnsafe(`SELECT "answer" FROM "GamePuzzle" WHERE "day" = ? AND "game" IN ('track','draw')`, dayOf());
      const today = new Set(rows.map((r) => r.answer));
      const all = answersOf("draw", draw.pool, Date.now()).filter((t) => !today.has(t.id));
      if (all.length < D.CHOICES) throw fail(409, "There are no circuits to draw right now.");
      if (room.game) return; // tapped twice, the other one was quicker
      if (leftIn(room) < D.MIN_PLAYERS) throw fail(409, "You need at least three players.");
      room.tracks = draw;
      room.circuits = all.map((t) => t.id);
      const order = room.players.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) {
        const k = random(0, i);
        [order[i], order[k]] = [order[k], order[i]];
      }
      room.game = D.beginDraw(order);
      room.games = (room.games || 0) + 1;
      KINDS.draw.turn(room);
    },
    turn(room) {
      D.nextTurn(room.game, rooms.here(room), leftIn(room), room.circuits, Date.now(), random);
      moved(room, ["game", "log"]);
    },
    next(room) {
      const g = room.game;
      const now = Date.now();
      // Not chosen in time: the first one it is, if they are still there.
      if (g.phase === "pick" && rooms.here(room).includes(g.drawer)) D.chooseTrack(g, g.drawer, g.turn, g.choices[0], now);
      else if (g.phase === "draw") D.showTrack(g, now);
      else return KINDS.draw.turn(room);
      return moved(room);
    },
    settle(room) {
      const g = room.game;
      if (leftIn(room) < 2) {
        D.endDraw(g);
        moved(room, ["game", "log"]);
      } else if (g.phase === "pick" && room.players[g.drawer].left) KINDS.draw.turn(room);
      else if (g.phase === "draw" && (room.players[g.drawer].left || D.allGuessed(g, rooms.here(room)))) KINDS.draw.next(room);
    },
    view(g, me, room) {
      if (g.phase === "over") return { table: D.drawTable(g) };
      const base = { turn: g.turn, of: g.order.length, drawer: g.drawer, points: g.points };
      const mine = me === g.drawer;
      const trackOf = (id) => {
        const { name, country } = room.tracks.find(id);
        return { id, name, country, countryName: country ? countryNameOf(country) : null };
      };
      if (g.phase === "pick") return mine ? { ...base, choices: g.choices.map(trackOf) } : base;
      if (g.phase === "draw") {
        const drawing = { ...base, endsAt: g.endsAt - D.LATE_MS };
        if (!mine) return { ...drawing, tries: D.TRIES };
        const { start, frame } = padOf(OUTLINES[g.track]);
        return { ...drawing, max: D.LINE_MAX, track: trackOf(g.track), start, frame };
      }
      const { path } = OUTLINES[g.track];
      return { ...base, track: trackOf(g.track), gained: g.gained, outline: { path, view: padOf({ path }).view, start: startMark(path) } };
    },
    // A wrong guess by its name, a right one only as one.
    log: (g, room) => g.guesses.map(({ i, id, right }) => (right ? { i, right } : { i, id, name: room.tracks.find(id)?.name ?? null })),
  },
};

// --- what a page gets

// "game.turn.cuts.count": what the page has of the line (lib/liveDraw.js
// lineSince). `game` counts the games of a room, each begins with turn 1.
function lineFor(room, me, raw) {
  const g = room.game;
  if (room.kind !== "draw" || me < 0 || (g?.phase !== "draw" && g?.phase !== "show")) return null;
  const [game, was, cuts, count] = String(raw || "").split(".").map((x) => (/^\d+$/.test(x) ? Number(x) : -1));
  const turn = game === room.games ? was : -1;
  // The page it is drawn on has it already, except after a reload.
  if (g.phase === "draw" && me === g.drawer && turn === g.turn) return null;
  const more = D.lineSince(g, turn, cuts, count);
  return more && { game: room.games, ...more };
}

function viewFor(room, id, have, line) {
  const me = rooms.indexOf(room, id);
  const phase = room.game?.phase ?? "lobby";
  const base = { v: rooms.versionOf(room), now: Date.now() };
  const out = { ...base, code: room.code, kind: room.kind, phase, joined: me >= 0 };
  if (me < 0 && room.game) return { ...out, phase: "closed" };
  const kind = KINDS[room.kind];
  if (room.at.people > have) {
    out.people = room.players.map((p, i) => ({ ...p.member, ...(i === me && { me: true }), ...(p.left && { left: true }) }));
    Object.assign(out, { open: room.open, min: kind.min, max: kind.max });
  }
  if (room.at.game > have) out.game = room.game && { endsAt: room.game.endsAt, ...kind.view(room.game, me, room) };
  if (room.at.log > have && room.game) out.log = kind.log(room.game, room);
  const more = lineFor(room, me, line);
  if (more) out.line = more;
  return out;
}

export async function getLive(id, code, query, onGone) {
  const room = rooms.find(code);
  const i = rooms.indexOf(room, id);
  rooms.seen(room, i);
  const have = rooms.haveOf(query.v);
  await rooms.wait(room, i, id, () => have !== room.v || !!lineFor(room, rooms.indexOf(room, id), query.line), onGone);
  return viewFor(room, id, have, query.line);
}

// The lobbies anybody can join, and the room you are in.
export function listLive(id) {
  const mine = rooms.roomOf(id);
  return {
    mine: mine ? { code: mine.code, kind: mine.kind, running: rooms.running(mine) } : null,
    lobbies: rooms.all().filter((r) => !r.game && r.open && r !== mine && r.players.length < KINDS[r.kind].max).slice(-LISTED).reverse()
      .map((r) => ({ code: r.code, kind: r.kind, max: KINDS[r.kind].max, players: r.players.map((p) => p.member) })),
  };
}

// --- what a member can do

async function playerFrom(prisma, id) {
  const [people, banned] = await Promise.all([membersByDiscord(prisma, [id]), getBannedSet(prisma)]);
  if (banned.has(id)) throw fail(403, "You can't join a lobby.");
  const { name, photoUrl } = people.get(id) || { name: "Member", photoUrl: null };
  return { id, member: { name, photoUrl } };
}

export async function openLive(prisma, id, { kind, open }) {
  if (!Object.hasOwn(KINDS, String(kind))) throw fail(404, "No such game");
  const player = await playerFrom(prisma, id);
  return { code: rooms.open(kind, open !== false, player).code };
}

const ACTIONS = {
  async start(room, i, _body, prisma) {
    if (room.game) return;
    if (i !== 0) throw fail(403, "Whoever opened the lobby starts the game.");
    const { min, begin } = KINDS[room.kind];
    if (room.players.length < min) throw fail(409, `You need at least ${min === 2 ? "two" : "three"} players.`);
    await begin(room, prisma);
  },
  again(room) {
    if (room.game?.phase === "over") rooms.again(room);
  },
  press(room, i, { n, ms }) {
    const counted = L.press(room.game, i, n, ms ?? null, Date.now());
    KINDS.lights.settle(room);
    return { ms: counted };
  },
  choose(room, i, { turn, id }) {
    const was = room.game.phase;
    D.chooseTrack(room.game, i, turn, id, Date.now());
    if (was !== room.game.phase) moved(room);
  },
  line(room, i, body) {
    D.addLine(room.game, i, body);
    // Only for those who watch, and without a new version: they say themselves
    // how much of the line they have.
    rooms.changed(room, [], (id) => id !== room.players[i].id);
  },
  guess(room, i, { turn, id }) {
    const track = room.tracks.find(String(id || ""));
    if (!track) throw fail(400, "Pick a circuit from the list.");
    const before = room.game.guesses.length;
    const said = D.guessTrack(room.game, i, turn, track.id, Date.now());
    if (room.game.guesses.length > before) {
      rooms.changed(room, ["log"]);
      KINDS.draw.settle(room);
    }
    return said;
  },
};
const MOVES = { press: "lights", choose: "draw", line: "draw", guess: "draw" };

export async function actLive(prisma, id, code, what, body) {
  const room = rooms.find(code);
  if (what === "join") {
    // Looked up first: joining twice at once must not take two seats.
    const player = await playerFrom(prisma, id);
    rooms.join(room, player, KINDS[room.kind].max);
    return { ok: true };
  }
  const i = rooms.indexOf(room, id);
  if (what === "leave") {
    if (rooms.leave(room, i)) KINDS[room.kind].settle(room);
    return { left: true };
  }
  if (!Object.hasOwn(ACTIONS, what)) throw fail(404, "No such move");
  if (i < 0) throw fail(403, "You are not in this lobby.");
  if (MOVES[what] && (MOVES[what] !== room.kind || !rooms.running(room))) throw fail(409, "That is over already.");
  rooms.seen(room, i);
  if (MOVES[what] && !rooms.running(room)) throw fail(409, "That is over already.");
  return (await ACTIONS[what](room, i, body, prisma)) || { ok: true };
}

// An account that is deleted leaves, and its name goes from what is still on.
export function forgetLiveMember(id) {
  for (const room of rooms.all()) {
    const p = room.players.find((x) => x.id === id);
    if (!p) continue;
    if (!p.left && rooms.leave(room, room.players.indexOf(p))) KINDS[room.kind].settle(room);
    Object.assign(p, { id: "", member: { name: "Member", photoUrl: null } });
    rooms.changed(room, ["people"]);
  }
}

// For the tests: as after a restart.
export const forgetLiveRooms = () => rooms.clear();
