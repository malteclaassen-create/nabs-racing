// ---------------------------------------------------------------------------
// The quiz duel (/games?play=billion&view=duel): two members, the same five
// questions of One in a Nabsillion, each whenever they have time. The rules are
// in lib/duel.js, the questions and answers are the daily game's
// (gamesService.js) and the packs the endless mode's (endlessService.js).
//
// One row in "GameDuel" is an offer first and the duel after it is accepted.
// Every change counts "version" up and is only written onto the version that
// was read. Both can be playing at the same moment, so a change that was
// overtaken is worked out again on the newer row instead of being turned down.
//
// Nothing runs in the background: what ran out of time is settled when somebody
// looks. An offer that came to nothing is deleted, not kept.
//
// Discord ids stay here, and so does the other side's play until both are done.
// ---------------------------------------------------------------------------
import { randomInt, randomUUID } from "node:crypto";
import {
  DUEL_QUESTIONS, PLAY_MS, OFFER_MS, otherSide, scoreOf, isAsking, isFinished, pickQuestions, endAfterAccept, settleDuel,
} from "../lib/duel.js";
import { PACKS } from "../lib/f1Pack.js";
import { getBannedSet } from "../lib/members.js";
import { dbCreateNotification } from "../lib/notifications.js";
import { poolsFor, optionsOf, todaysKeys } from "./endlessService.js";
import { billionView, closed, membersByDiscord, settleAnswer } from "./gamesService.js";

const OPEN_MAX = 5; // offers one member can have out
const ACTIVE_MAX = 20;
const ANYONE_SHOWN = 10;
const RECENT_SHOWN = 6;
const TABLE_SHOWN = 8;
const LINK = "/games?play=billion&view=duel";

const fail = (status, message) => Object.assign(new Error(message), { status });
const gone = () => fail(404, "This duel does not exist any more.");

export async function ensureDuelTable(prisma) {
  await prisma.$executeRawUnsafe(`CREATE TABLE IF NOT EXISTS "GameDuel" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "byId" TEXT NOT NULL,
    "toId" TEXT,
    "pack" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "keys" TEXT NOT NULL,
    "byRounds" TEXT NOT NULL DEFAULT '[]',
    "toRounds" TEXT NOT NULL DEFAULT '[]',
    "result" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "endsAt" BIGINT NOT NULL,
    "updatedAt" BIGINT NOT NULL
  )`);
  await prisma.$executeRawUnsafe(`CREATE INDEX IF NOT EXISTS "GameDuel_status_updatedAt_idx" ON "GameDuel"("status", "updatedAt")`);
}

// --- rows ------------------------------------------------------------------------

const shape = (r) => ({
  ...r,
  keys: JSON.parse(r.keys),
  byRounds: JSON.parse(r.byRounds),
  toRounds: JSON.parse(r.toRounds),
  version: Number(r.version),
  endsAt: Number(r.endsAt),
  updatedAt: Number(r.updatedAt),
});
async function select(prisma, where, ...args) {
  return (await prisma.$queryRawUnsafe(`SELECT * FROM "GameDuel" WHERE ${where}`, ...args)).map(shape);
}

// Writes the duel as it is now, or deletes it when `next` is null. False when
// somebody was quicker. `me` is who did it, and needs no bell about it.
async function save(prisma, before, next, me, now, why) {
  const wrote = next
    ? await prisma.$executeRawUnsafe(
        `UPDATE "GameDuel" SET "toId" = ?, "status" = ?, "byRounds" = ?, "toRounds" = ?, "result" = ?, "endsAt" = ?, "version" = ?, "updatedAt" = ?
         WHERE "id" = ? AND "version" = ?`,
        next.toId, next.status, JSON.stringify(next.byRounds), JSON.stringify(next.toRounds), next.result ?? null, next.endsAt,
        before.version + 1, now, before.id, before.version
      )
    : await prisma.$executeRawUnsafe(`DELETE FROM "GameDuel" WHERE "id" = ? AND "version" = ?`, before.id, before.version);
  if (!Number(wrote)) return false;
  if (next?.status === "done") table = null;
  await tell(prisma, before, next, me, now, why);
  return true;
}

// Reads a duel, settles what ran out, and puts `step` on top. A step that
// returns the duel it was given changes nothing.
async function change(prisma, me, id, step = (d) => d) {
  for (let i = 0; i < 5; i++) {
    const [before] = await select(prisma, `"id" = ?`, String(id || ""));
    if (!before) throw gone();
    const now = Date.now();
    const settled = settleDuel(before, now);
    if (settled !== before) {
      if ((await save(prisma, before, settled, me, now)) && !settled) throw gone();
      continue;
    }
    const next = settleDuel(step(before, now), now);
    if (next === before) return before;
    if (await save(prisma, before, next, me, now)) return { ...next, version: before.version + 1, updatedAt: now };
  }
  throw fail(409, "That was too much at once. Try again.");
}

const sideOf = (duel, id) => (id && duel.byId === id ? "by" : id && duel.status !== "open" && duel.toId === id ? "to" : null);
const roundsOf = (duel, side) => duel[`${side}Rounds`];

// --- the bell --------------------------------------------------------------------------

const personOf = (people, id, me) => (id != null ? { ...(people.get(id) || { name: "Member", photoUrl: null, handle: null }), me: !!id && id === me } : null);
const peopleIn = async (prisma, ids) => {
  const known = [...new Set(ids.filter(Boolean))];
  return known.length ? membersByDiscord(prisma, known) : new Map();
};

// What a change means for who did not make it. Never in the way of the change.
async function tell(prisma, before, after, me, now, why) {
  try {
    const drop = (key) => prisma.$executeRawUnsafe(`DELETE FROM "Notification" WHERE "dedupeKey" = ?`, key);
    const say = (to, key, title, body, link = `${LINK}&duel=${before.id}`) =>
      dbCreateNotification(prisma, { type: "DUEL", title, body, link, recipientId: to, dedupeKey: key });
    const nameOf = (people, id) => people.get(id)?.name || "Somebody";
    const wasOpen = before.status === "open";
    if (wasOpen && before.toId && after?.status !== "open") await drop(`duel-ask:${before.id}`);
    if (!wasOpen && after?.status !== "active") await drop(`duel-turn:${before.id}`);
    if (!after) {
      if (!wasOpen || !before.toId || why === "withdrawn") return;
      const people = await peopleIn(prisma, [before.toId]);
      await say(before.byId, `duel-over:${before.id}`, `No quiz duel with ${nameOf(people, before.toId)}`,
        why === "declined" ? "They turned it down." : "They did not answer in three days.", LINK);
    } else if (wasOpen && after.status === "active") {
      if (after.byRounds.length >= DUEL_QUESTIONS) return;
      const people = await peopleIn(prisma, [after.toId]);
      await say(after.byId, `duel-turn:${after.id}`, `${nameOf(people, after.toId)} accepted your quiz duel`, "You have three days to play your five questions.");
    } else if (after.status === "done") {
      const people = await peopleIn(prisma, [after.byId, after.toId]);
      for (const side of ["by", "to"]) {
        const id = after[`${side}Id`];
        if (!id || id === me) continue;
        const rival = nameOf(people, after[`${otherSide(side)}Id`]);
        const title = after.result === "draw" ? `Quiz duel: a draw with ${rival}` : after.result === side ? `Quiz duel: you beat ${rival}` : `Quiz duel: ${rival} won`;
        await say(id, `duel-over:${after.id}:${side}`, title, `${scoreOf(roundsOf(after, side))} to ${scoreOf(roundsOf(after, otherSide(side)))}.`);
      }
    }
  } catch {
    /* best-effort */
  }
}

// --- what the page gets ------------------------------------------------------------------

function lineView(duel, people, me, now) {
  const side = sideOf(duel, me);
  const done = duel.status === "done";
  return {
    id: duel.id,
    status: duel.status,
    pack: duel.pack,
    by: personOf(people, duel.byId, me),
    to: personOf(people, duel.toId, me),
    mySide: side,
    // Something to play for this member, or to answer.
    myTurn: !done && (side ? !isFinished(roundsOf(duel, side), now) : !!me && duel.toId === me),
    leftMs: done ? null : Math.max(0, duel.endsAt - now),
    result: duel.result,
    scores: done ? { by: scoreOf(duel.byRounds), to: scoreOf(duel.toRounds) } : null,
  };
}

const poolOf = async (prisma, pack) => (await poolsFor(prisma, endlessId(pack))).billion;
const endlessId = (pack) => (pack === "nabs" ? "billion" : `billion-${pack}`);

// One side's play, like the daily game with five questions.
const playView = (pool, rounds) => {
  const { points: _, ...view } = billionView(pool, { guesses: rounds });
  return { ...view, tries: DUEL_QUESTIONS, done: view.rounds.length >= DUEL_QUESTIONS };
};

async function viewOf(prisma, duel, me) {
  const now = Date.now();
  const [people, pool] = await Promise.all([peopleIn(prisma, [duel.byId, duel.toId]), poolOf(prisma, duel.pack)]);
  const line = lineView(duel, people, me, now);
  const out = {
    ...line,
    // For anybody but the one who offered it.
    forMe: duel.status === "open" && !!me && duel.byId !== me && (!duel.toId || duel.toId === me),
    state: line.mySide ? playView(pool, roundsOf(duel, line.mySide)) : null,
    questions: null,
  };
  if (duel.status !== "done") return out;
  // Both are through: their answers side by side, in the order they were asked.
  const sides = ["by", "to"].map((side) => {
    const rounds = closed(roundsOf(duel, side));
    return playView(pool, duel.keys.map((key) => rounds.find((r) => r.key === key) || { key, missed: true })).rounds;
  });
  const said = ({ answer, tier, points }) => ({ answer, tier, points });
  out.questions = sides[0].map((r, i) => ({ text: r.text, league: r.league, rarest: r.rarest, answers: r.answers, by: said(r), to: said(sides[1][i]) }));
  return out;
}

// An offer to one member is between the two, and so is a duel until it is over.
function assertSeen(duel, me) {
  if (duel.status === "done" || duel.byId === me || (me && duel.toId === me)) return;
  if (duel.status === "active") throw fail(404, "This duel is taken. You can see it here once it is over.");
  if (duel.toId) throw gone();
}

// One duel for the page. The names to pick from come along only when the
// questions are about more than the league and there is something to play.
export async function getDuel(prisma, me, id) {
  const duel = await change(prisma, me, id, (d) => (assertSeen(d, me), d));
  assertSeen(duel, me);
  const view = await viewOf(prisma, duel, me);
  if (duel.pack !== "nabs" && me && (view.forMe || view.state)) view.options = optionsOf(endlessId(duel.pack), null);
  return view;
}

// Who won how often. Only counted again after a duel has ended.
let table = null; // { prisma, rows }
async function readTable(prisma) {
  if (table?.prisma === prisma) return table.rows;
  const mine = (table = { prisma, rows: null });
  mine.rows = prisma.$queryRawUnsafe(
    `SELECT "id", SUM("won") AS "won", SUM("drawn") AS "drawn", SUM("lost") AS "lost" FROM (
       SELECT "byId" AS "id", "result" = 'by' AS "won", "result" = 'draw' AS "drawn", "result" = 'to' AS "lost" FROM "GameDuel" WHERE "status" = 'done'
       UNION ALL
       SELECT "toId", "result" = 'to', "result" = 'draw', "result" = 'by' FROM "GameDuel" WHERE "status" = 'done'
     ) WHERE "id" <> '' GROUP BY "id" ORDER BY "won" DESC, "lost", "drawn" DESC LIMIT 50`
  );
  mine.rows.catch(() => {
    if (table === mine) table = null;
  });
  return mine.rows;
}

// Everything on the duel page: what waits for you, what is open to anyone, the
// last results and the table.
export async function getDuelLobby(prisma, me) {
  const now = Date.now();
  // Yours are looked at one by one, of the others only what is past its time.
  const due = await select(prisma, `"status" IN ('open','active') AND ("endsAt" < ? OR "byId" = ? OR "toId" = ?)`, now, me ?? "", me ?? "");
  for (const duel of due) {
    const next = settleDuel(duel, now);
    if (next !== duel) await save(prisma, duel, next, null, now);
  }
  const [mine, offers, recent, ranks, banned] = await Promise.all([
    me ? select(prisma, `"status" IN ('open','active') AND ("byId" = ? OR "toId" = ?) ORDER BY "endsAt"`, me, me) : [],
    select(prisma, `"status" = 'open' AND "toId" IS NULL AND "byId" <> ? ORDER BY "updatedAt" DESC LIMIT 50`, me ?? ""),
    me
      ? select(prisma, `"status" = 'done' AND ("byId" = ? OR "toId" = ?) ORDER BY "updatedAt" DESC LIMIT ${RECENT_SHOWN}`, me, me)
      : select(prisma, `"status" = 'done' ORDER BY "updatedAt" DESC LIMIT ${RECENT_SHOWN}`),
    readTable(prisma),
    getBannedSet(prisma),
  ]);
  const lists = {
    toMe: mine.filter((d) => d.status === "open" && d.toId === me && !banned.has(d.byId)),
    playing: mine.filter((d) => d.status === "active"),
    waiting: mine.filter((d) => d.status === "open" && d.byId === me),
    anyone: offers.filter((d) => !banned.has(d.byId)).slice(0, ANYONE_SHOWN),
    recent,
  };
  const top = ranks.filter((r) => !banned.has(r.id)).slice(0, TABLE_SHOWN);
  const people = await peopleIn(prisma, Object.values(lists).flat().flatMap((d) => [d.byId, d.toId]).concat(top.map((r) => r.id)));
  const out = {};
  for (const [k, duels] of Object.entries(lists)) out[k] = duels.map((d) => lineView(d, people, me, now));
  return { ...out, table: top.map((r) => ({ ...personOf(people, r.id, me), won: Number(r.won), drawn: Number(r.drawn), lost: Number(r.lost) })) };
}

// For the overview of the games: how many duels wait for this member, and how
// many anybody could take.
export async function duelsFor(prisma, me) {
  const now = Date.now();
  const rows = await select(
    prisma, `("status" IN ('open','active') AND ("byId" = ? OR "toId" = ?)) OR ("status" = 'open' AND "toId" IS NULL)`, me ?? "", me ?? ""
  );
  if (!rows.length) return { waiting: 0, open: 0 };
  const banned = await getBannedSet(prisma);
  const live = rows.filter((d) => settleDuel(d, now) === d && !(d.status === "open" && banned.has(d.byId)));
  const none = new Map();
  return {
    waiting: live.filter((d) => (d.status === "active" || d.byId !== me) && lineView(d, none, me, now).myTurn).length,
    open: live.filter((d) => !d.toId && d.byId !== me).length,
  };
}

// --- what a member can do --------------------------------------------------------------------

// `to` is a driver's id, or nothing for an offer to anyone.
export async function offerDuel(prisma, me, { to, pack = "nabs" }) {
  if (!PACKS.includes(pack)) throw fail(400, "Pick what the questions are about.");
  let toId = null;
  if (to) {
    const d = await prisma.driver.findUnique({ where: { id: String(to) }, select: { discordUserId: true } });
    toId = d?.discordUserId || null;
    if (!toId || (await getBannedSet(prisma)).has(toId)) throw fail(400, "They can't be challenged.");
    if (toId === me) throw fail(400, "You can't challenge yourself.");
  }
  const now = Date.now();
  const mine = (await select(prisma, `"status" IN ('open','active') AND ("byId" = ? OR "toId" = ?)`, me, me)).filter((d) => settleDuel(d, now) === d);
  const out = mine.filter((d) => d.status === "open" && d.byId === me);
  if (out.length >= OPEN_MAX) throw fail(409, `You have ${OPEN_MAX} offers out already. Take one back first.`);
  if (mine.filter((d) => d.status === "active").length >= ACTIVE_MAX) throw fail(409, `You are in ${ACTIVE_MAX} duels already. Finish one first.`);

  const [pool, today] = await Promise.all([poolOf(prisma, pack), todaysKeys(prisma, "billion")]);
  const keys = pickQuestions(pool.bank, { avoid: today, used: mine.flatMap((d) => d.keys), mixed: pack === "mixed" }, (n) => randomInt(n));
  if (keys.length < DUEL_QUESTIONS) throw fail(409, "There are not enough questions for a duel right now.");
  const id = randomUUID();
  // One offer to the same member at a time, also when the button is hit twice.
  const wrote = await prisma.$executeRawUnsafe(
    `INSERT INTO "GameDuel" ("id","byId","toId","pack","status","keys","endsAt","updatedAt")
     SELECT ?,?,?,?,'open',?,?,? WHERE NOT EXISTS (SELECT 1 FROM "GameDuel" WHERE "status" = 'open' AND "byId" = ? AND "toId" IS ? AND "endsAt" >= ?)`,
    id, me, toId, pack, JSON.stringify(keys), now + (toId ? PLAY_MS : OFFER_MS), now, me, toId, now
  );
  if (!Number(wrote)) throw fail(409, toId ? "You have already challenged them. Wait for the answer or take it back." : "You already have an offer open to anyone.");
  if (toId) {
    try {
      const people = await peopleIn(prisma, [me]);
      await dbCreateNotification(prisma, {
        type: "DUEL",
        title: `${people.get(me)?.name || "Somebody"} challenges you to a quiz duel`,
        body: "Five questions of One in a Nabsillion. You have three days.",
        link: `${LINK}&duel=${id}`,
        recipientId: toId,
        dedupeKey: `duel-ask:${id}`,
      });
    } catch {
      /* best-effort */
    }
  }
  return viewOf(prisma, await change(prisma, me, id), me);
}

export async function acceptDuel(prisma, me, id) {
  const [banned, [{ n }]] = await Promise.all([
    getBannedSet(prisma),
    prisma.$queryRawUnsafe(`SELECT COUNT(*) AS "n" FROM "GameDuel" WHERE "status" = 'active' AND ("byId" = ? OR "toId" = ?)`, me, me),
  ]);
  const duel = await change(prisma, me, id, (d, now) => {
    // The second tap of the one who has it.
    if (d.status === "active" && d.toId === me) return d;
    if (d.byId === me) throw fail(400, "You can't accept your own duel.");
    if (d.status !== "open") throw fail(409, "Somebody else was quicker.");
    if ((d.toId && d.toId !== me) || banned.has(d.byId)) throw gone();
    if (Number(n) >= ACTIVE_MAX) throw fail(409, `You are in ${ACTIVE_MAX} duels already. Finish one first.`);
    return { ...d, toId: me, status: "active", endsAt: endAfterAccept(d, now) };
  });
  return viewOf(prisma, duel, me);
}

// Turned down by who was asked, or taken back by who asked. The row goes.
export async function declineDuel(prisma, me, id) {
  const [duel] = await select(prisma, `"id" = ?`, String(id || ""));
  if (!duel) throw gone();
  if (duel.byId !== me && duel.toId !== me) throw fail(403, "This is not your duel.");
  if (duel.status !== "open") throw fail(409, "This duel has begun already.");
  if (!(await save(prisma, duel, null, me, Date.now(), duel.byId === me ? "withdrawn" : "declined"))) {
    throw fail(409, "Something just changed in this duel. Try again.");
  }
  return { ok: true };
}

const mySide = (duel, me) => {
  const side = sideOf(duel, me);
  if (!side) throw fail(403, "You are not in this duel.");
  return side;
};

// The questions of a duel this member is in.
async function packOf(prisma, me, id) {
  const [duel] = await select(prisma, `"id" = ?`, String(id || ""));
  if (!duel) throw gone();
  mySide(duel, me);
  return poolOf(prisma, duel.pack);
}

// My next question, and its time starts. Who made the offer can play before
// anybody has accepted it.
export async function nextInDuel(prisma, me, id) {
  const pool = await packOf(prisma, me, id);
  const duel = await change(prisma, me, id, (d, now) => {
    const side = mySide(d, me);
    // Asked twice, the page was reloaded, or nothing is left: it stays as it is.
    if (d.status === "done" || isAsking(roundsOf(d, side), now) || roundsOf(d, side).length >= DUEL_QUESTIONS) return d;
    const rounds = closed(roundsOf(d, side));
    // A question can go when an old result is corrected. That one is passed over.
    while (rounds.length < DUEL_QUESTIONS && !pool.bank.has(d.keys[rounds.length])) rounds.push({ key: d.keys[rounds.length], missed: true });
    if (rounds.length < DUEL_QUESTIONS) rounds.push({ key: d.keys[rounds.length], at: now, wrong: [] });
    return { ...d, [`${side}Rounds`]: rounds };
  });
  return viewOf(prisma, duel, me);
}

// An answer to my open question `n`, or null to give it up.
export async function answerInDuel(prisma, me, id, n, answer) {
  const pool = await packOf(prisma, me, id);
  const duel = await change(prisma, me, id, (d) => {
    const side = mySide(d, me);
    const rounds = roundsOf(d, side);
    // The time ran out on the page and the server had already noticed.
    if (answer == null && (d.status === "done" || !rounds.at(-1)?.at || n !== rounds.length)) return d;
    if (d.status === "done" || n !== rounds.length) throw fail(409, "That question is over already.");
    return { ...d, [`${side}Rounds`]: settleAnswer(pool, rounds, answer) };
  });
  return viewOf(prisma, duel, me);
}

// An account that is deleted: its open duels go, the finished ones keep their
// result for the other player, without the name.
export async function forgetDuelMember(prisma, discordId) {
  await prisma.$executeRawUnsafe(`DELETE FROM "GameDuel" WHERE "status" <> 'done' AND ("byId" = ? OR "toId" = ?)`, discordId, discordId);
  for (const col of ["byId", "toId"]) await prisma.$executeRawUnsafe(`UPDATE "GameDuel" SET "${col}" = '' WHERE "${col}" = ?`, discordId);
  table = null;
}
