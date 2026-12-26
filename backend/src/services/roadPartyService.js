// ---------------------------------------------------------------------------
// Road to F1 together (/games?play=road&view=together): lobbies, and the races
// that come out of them. The game is lib/roadParty.js.
//
// Built to cost next to nothing:
//  - A lobby and a race live in memory, which is enough for the one server
//    process the site runs on. The database gets a race at the start and at the
//    end of a season, so a restart costs the players half a season at most.
//  - Nobody asks every second. A page sends the version it has and the answer
//    waits (WAIT_MS) until there is a newer one. If only somebody's tick
//    changed, the answer is just that, not the whole race again.
//  - A race nobody plays any more stands still: no timer, no writes.
//
// Discord ids stay here.
// ---------------------------------------------------------------------------
import { randomInt } from "node:crypto";
import { MAX_PLAYERS, MIN_PLAYERS, advance, beginParty, isDeserted, leaveParty, openFor, partyView, pickFor, timeUp } from "../lib/roadParty.js";
import { getBannedSet } from "../lib/members.js";
import { isStart } from "../lib/roadToF1.js";
import { membersByDiscord } from "./gamesService.js";
import { checkDriver, outlineOf } from "./roadService.js";

const WAIT_MS = 25_000;
const ROOMS_MAX = 60;
const LOBBY_MS = 10 * 60_000; // a lobby whose people have not been seen for that long
const KEEP_MS = 24 * 3600_000; // a race that is over, or stands still
// How long there is for a step, with what there is to watch before it.
const LIMIT_MS = { offers: 45_000, training: 45_000, event: 40_000, raceday: 65_000, call: 60_000, recap: 60_000 };
const SAVED_AT = new Set(["offers", "recap", "over"]);
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

const fail = (status, message) => Object.assign(new Error(message), { status });
const BOOT = randomInt(1, 2 ** 31).toString(36); // versions from before a restart are no use

// code -> { code, open, players: [{ id, member, driver, seenAt }], w, v, endsAt, timer, waiting, touchedAt }
const rooms = new Map();
let loading = null;

export async function ensurePartyTable(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GameRoadParty" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "players" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "updatedAt" BIGINT NOT NULL
  )`);
}

// Races from before a restart, once.
function load(prisma) {
  loading ??= (async () => {
    await prisma.$executeRawUnsafe(`DELETE FROM "GameRoadParty" WHERE "updatedAt" < ?`, Date.now() - KEEP_MS);
    for (const r of await prisma.$queryRawUnsafe(`SELECT * FROM "GameRoadParty"`)) {
      const now = Date.now();
      const room = { code: r.code, open: false, players: JSON.parse(r.players).map((p) => ({ ...p, seenAt: now })), w: JSON.parse(r.state), v: 1, waiting: new Set(), touchedAt: Number(r.updatedAt) };
      rooms.set(room.code, room);
      clock(prisma, room);
    }
  })().catch((e) => {
    loading = null;
    throw e;
  });
  return loading;
}

const save = (prisma, room) =>
  prisma.$executeRawUnsafe(
    `INSERT INTO "GameRoadParty" ("code","players","state","updatedAt") VALUES (?,?,?,?)
     ON CONFLICT("code") DO UPDATE SET "players" = excluded."players", "state" = excluded."state", "updatedAt" = excluded."updatedAt"`,
    room.code, JSON.stringify(room.players.map(({ id, member, driver }) => ({ id, member, driver }))), JSON.stringify(room.w), room.touchedAt
  ).catch((e) => console.error("[road party]", e?.message || e));

function drop(prisma, room) {
  clearTimeout(room.timer);
  rooms.delete(room.code);
  changed(room);
  if (room.w) prisma.$executeRawUnsafe(`DELETE FROM "GameRoadParty" WHERE "code" = ?`, room.code).catch(() => {});
}

function changed(room) {
  room.v += 1;
  for (const go of [...room.waiting]) go();
}

// Sets off the timer that is due next: the end of the step, or the end of a
// room nobody comes back to.
function clock(prisma, room) {
  clearTimeout(room.timer);
  room.endsAt = null;
  let ms = room.w ? KEEP_MS : LOBBY_MS / 4;
  if (room.w && room.w.phase !== "over" && !isDeserted(room.w)) {
    ms = LIMIT_MS[room.w.phase];
    room.endsAt = Date.now() + ms;
  }
  room.timer = setTimeout(() => {
    if (!room.w) {
      const here = room.players.filter((p) => Date.now() - p.seenAt < LOBBY_MS);
      if (!here.length) return drop(prisma, room);
      if (here.length < room.players.length) {
        room.players = here;
        changed(room);
      }
      return clock(prisma, room);
    }
    if (!room.endsAt) return drop(prisma, room);
    timeUp(room.w);
    // Everybody is gone: it waits for the first who comes back.
    if (isDeserted(room.w)) {
      clock(prisma, room);
      return changed(room);
    }
    return goOn(prisma, room, true);
  }, ms);
  room.timer.unref?.();
}

// `late`: the time is up, whoever has not picked.
function goOn(prisma, room, late = false) {
  const { step } = room.w;
  if (late) advance(room.w);
  // Not a loop without an end: somebody is there, or nobody is waited for.
  while (!openFor(room.w).length && !isDeserted(room.w) && advance(room.w));
  if (room.w.step !== step) {
    room.touchedAt = Date.now();
    if (SAVED_AT.has(room.w.phase)) save(prisma, room);
    clock(prisma, room);
  }
  changed(room);
}

// --- what a page gets

const find = async (prisma, code) => {
  await load(prisma);
  const room = rooms.get(String(code || "").toUpperCase());
  if (!room) throw fail(404, "This lobby is closed.");
  return room;
};
const roomOf = (id) => (id ? [...rooms.values()].find((r) => r.players.some((p, i) => p.id === id && (!r.w || (r.w.phase !== "over" && !r.w.players[i].left)))) : null);
const versionOf = (room) => `${BOOT}.${room.v}`;

function viewFor(room, id, haveStep) {
  const i = room.players.findIndex((p) => p.id === id);
  const base = { code: room.code, v: versionOf(room), joined: i >= 0 };
  if (!room.w) {
    return {
      ...base, phase: "lobby", open: room.open, host: i === 0, min: MIN_PLAYERS, max: MAX_PLAYERS,
      players: room.players.map((p, k) => ({ member: p.member, name: p.driver.name, number: p.driver.number, country: p.driver.country, me: k === i })),
    };
  }
  if (i < 0) return { ...base, phase: "closed" };
  const leftMs = room.endsAt ? Math.max(0, room.endsAt - Date.now()) : null;
  const view = partyView(room.w, i);
  const players = view.players.map((p) => ({ ...p, member: room.players[p.i].member }));
  if (haveStep === view.step) return { ...base, phase: room.w.phase, step: view.step, same: true, picked: view.picked, leftMs, players };
  for (const x of [view.career.day, view.career.film]) if (x) x.outline = outlineOf(x.circuit);
  return { ...base, ...view, phase: room.w.phase, leftMs, players };
}

export async function getParty(prisma, id, code, have, onGone) {
  const room = await find(prisma, code);
  const me = room.players.find((p) => p.id === id);
  if (me) me.seenAt = Date.now();
  // "boot.version.step"
  const [boot, v, step] = String(have || "").split(".");
  if (boot === BOOT && Number(v) === room.v && room.w?.phase !== "over") {
    await new Promise((resolve) => {
      const go = () => {
        clearTimeout(timer);
        room.waiting.delete(go);
        resolve();
      };
      const timer = setTimeout(go, WAIT_MS);
      room.waiting.add(go);
      onGone?.(go);
    });
    if (!rooms.has(room.code)) throw fail(404, "This lobby is closed.");
    // Nothing new after all that time: say so in as few words as possible.
    if (Number(v) === room.v) return { v: versionOf(room), idle: true };
  }
  return viewFor(room, id, boot === BOOT && step ? Number(step) : null);
}

// The lobbies anybody can join, and the one you are in.
export async function listParties(prisma, id) {
  await load(prisma);
  const mine = roomOf(id);
  return {
    mine: mine ? { code: mine.code, running: !!mine.w } : null,
    lobbies: [...rooms.values()].filter((r) => !r.w && r.open && r !== mine && r.players.length < MAX_PLAYERS).slice(-10).reverse()
      .map((r) => ({ code: r.code, max: MAX_PLAYERS, players: r.players.map((p) => p.member) })),
  };
}

// --- what a member can do

async function playerFrom(prisma, id, body) {
  const driver = checkDriver(body);
  const [people, banned] = await Promise.all([membersByDiscord(prisma, [id]), getBannedSet(prisma)]);
  if (banned.has(id)) throw fail(403, "You can't join a lobby.");
  const { name, photoUrl } = people.get(id) || { name: "Member", photoUrl: null };
  return { id, driver, member: { name, photoUrl }, seenAt: Date.now() };
}

export async function openParty(prisma, id, body) {
  await load(prisma);
  const player = await playerFrom(prisma, id, body);
  if (roomOf(id)) throw fail(409, "You are in a lobby or a race already. Leave it first.");
  if (rooms.size >= ROOMS_MAX) throw fail(409, "There are too many lobbies right now. Join one of them.");
  let code;
  do code = Array.from({ length: 5 }, () => LETTERS[randomInt(LETTERS.length)]).join("");
  while (rooms.has(code));
  const room = { code, open: body.open !== false, players: [player], w: null, v: 1, waiting: new Set(), touchedAt: Date.now() };
  rooms.set(code, room);
  clock(prisma, room);
  return viewFor(room, id);
}

export async function joinParty(prisma, id, code, body) {
  const room = await find(prisma, code);
  const player = await playerFrom(prisma, id, body);
  if (room.players.some((p) => p.id === id)) return viewFor(room, id);
  if (roomOf(id)) throw fail(409, "You are in another lobby or race. Leave it first.");
  if (room.w) throw fail(409, "They have started without you.");
  if (room.players.length >= MAX_PLAYERS) throw fail(409, "This lobby is full.");
  if (room.players.some((p) => p.driver.name.toLowerCase() === player.driver.name.toLowerCase())) throw fail(409, "Somebody here has that surname already. Pick another one.");
  room.players.push(player);
  changed(room);
  return viewFor(room, id);
}

export async function startParty(prisma, id, code) {
  const room = await find(prisma, code);
  if (room.w) return viewFor(room, id);
  if (room.players[0].id !== id) throw fail(403, "Whoever opened the lobby starts the race.");
  if (room.players.length < MIN_PLAYERS) throw fail(409, "You need at least two drivers.");
  room.w = beginParty(room.players.map((p) => p.driver), randomInt(1, 2 ** 31));
  room.touchedAt = Date.now();
  clock(prisma, room);
  save(prisma, room);
  changed(room);
  return viewFor(room, id);
}

export async function pickInParty(prisma, id, code, { step, option, start }) {
  const room = await find(prisma, code);
  const i = room.players.findIndex((p) => p.id === id);
  if (!room.w || i < 0 || room.w.players[i].left) throw fail(403, "You are not in this race.");
  if (!isStart(start)) throw fail(400, "That start does not count.");
  const asleep = isDeserted(room.w);
  try {
    pickFor(room.w, i, step, option, start);
  } catch (e) {
    if (e instanceof RangeError) throw fail(400, "That is not on the table.");
    throw e;
  }
  if (asleep) clock(prisma, room);
  goOn(prisma, room);
  return viewFor(room, id, step);
}

export async function quitParty(prisma, id, code) {
  const room = await find(prisma, code);
  const i = room.players.findIndex((p) => p.id === id);
  if (i < 0) return { left: true };
  if (!room.w) {
    room.players.splice(i, 1);
    if (room.players.length) changed(room);
    else drop(prisma, room);
  } else if (room.w.phase !== "over") {
    leaveParty(room.w, i);
    if (room.w.players.every((p) => p.left)) drop(prisma, room);
    else {
      save(prisma, room);
      if (isDeserted(room.w)) {
        clock(prisma, room);
        changed(room);
      } else goOn(prisma, room);
    }
  }
  return { left: true };
}

// An account that is deleted takes its lobby along; a race goes on without it.
export async function forgetPartyMember(prisma, id) {
  await load(prisma);
  for (const room of [...rooms.values()]) {
    const p = room.players.find((x) => x.id === id);
    if (!p) continue;
    await quitParty(prisma, id, room.code);
    Object.assign(p, { id: "", member: { name: "Member", photoUrl: null } });
    if (room.w && rooms.has(room.code)) await save(prisma, room);
  }
}

// For the tests: as after a restart.
export function forgetRooms() {
  for (const r of rooms.values()) clearTimeout(r.timer);
  rooms.clear();
  loading = null;
}
