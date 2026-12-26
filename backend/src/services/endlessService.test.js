import { describe, it, expect, vi, beforeEach } from "vitest";
// Not an import: vite does not know this module yet.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
vi.mock("./gamesService.js", async (original) => {
  const real = await original();
  const tracks = ["Monza", "Spa", "Suzuka", "Barcelona"].map((id) => ({ id, name: id, country: "it", races: 1, winner: null }));
  const track = { pool: tracks, find: (id) => tracks.find((t) => t.id === id) };
  const people = ["a", "b", "c"].map((id) => ({ id, name: id.toUpperCase() }));
  const bank = new Map(["q1", "q2", "q3", "q4"].map((key) => [key, { key, type: "driver", kind: "k", text: key, answers: [{ id: "a", n: 9 }, { id: "b", n: 1 }].map((x) => x.id) }]));
  return {
    ...real,
    getGamePools: async () => ({ track, draw: track, billion: { pool: people, bank, find: (_t, id) => people.find((p) => p.id === id) } }),
    settleAnswer: (_pool, rounds, id) => [...rounds.slice(0, -1), id === "a" ? { key: rounds.at(-1).key, id, points: 15 } : { key: rounds.at(-1).key, missed: true }],
    membersByDiscord: async (_p, ids) => new Map(ids.map((id) => [id, { name: id, photoUrl: null, handle: null }])),
  };
});
const { dayOf } = await import("../lib/games.js");
const { CHESS_POOL } = await import("./gamesService.js");
const e = await import("./endlessService.js");

let prisma;
let db;
beforeEach(async () => {
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "GamePuzzle" ("day" TEXT, "game" TEXT, "answer" TEXT)`);
  prisma = {
    $executeRawUnsafe: async (sql, ...a) => (a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
    $queryRawUnsafe: async (sql, ...a) => db.prepare(sql).all(...a),
  };
  await e.ensureEndlessTable(prisma);
});
const answerOf = (who, game) => JSON.parse(db.prepare(`SELECT "state" FROM "GameEndless" WHERE "discordId" = ? AND "game" = ?`).get(who, game).state).answer;

describe("endless mode", () => {
  it("counts solved rounds in a row, and giving up ends it", async () => {
    for (let i = 1; i <= 3; i++) {
      const { n, state } = await e.nextEndless(prisma, "ann", "track");
      expect(state).toMatchObject({ done: false, answer: null });
      expect(await e.playEndless(prisma, "ann", "track", { n, id: answerOf("ann", "track") })).toMatchObject({ streak: i, best: i, state: { solved: true } });
    }
    const { n } = await e.nextEndless(prisma, "ann", "track");
    const over = await e.playEndless(prisma, "ann", "track", { n, giveUp: true });
    expect(over).toMatchObject({ streak: 0, best: 3, state: { done: true, solved: false } });
    expect(over.state.answer.id).toBe(answerOf("ann", "track"));
    await expect(e.playEndless(prisma, "ann", "track", { n, id: "Spa" })).rejects.toMatchObject({ status: 409 });
  });

  it("keeps an open round, never draws today's circuits, and does not repeat at once", async () => {
    db.exec(`INSERT INTO "GamePuzzle" VALUES ('${dayOf()}','track','Monza'),('${dayOf()}','draw','Spa')`);
    let before = null;
    for (let i = 0; i < 12; i++) {
      const { n } = await e.nextEndless(prisma, "ann", "track");
      expect((await e.nextEndless(prisma, "ann", "track")).n).toBe(n);
      const now = answerOf("ann", "track");
      expect(["Suzuka", "Barcelona"]).toContain(now);
      expect(now).not.toBe(before);
      before = now;
      await e.playEndless(prisma, "ann", "track", { n, giveUp: true });
    }
  });

  it("lets a chess move that was wrong before be the right one later", async () => {
    const { n } = await e.nextEndless(prisma, "ann", "chess");
    const row = JSON.parse(db.prepare(`SELECT "state" FROM "GameEndless"`).get().state);
    db.prepare(`UPDATE "GameEndless" SET "state" = ?`).run(JSON.stringify({ ...row, answer: "O6nwQ" }));
    const play = (move) => e.playEndless(prisma, "ann", "chess", { n, move });
    const { moves } = CHESS_POOL.find("O6nwQ");
    expect((await play(moves[2])).state.left).toBe(2);
    await expect(play(moves[2])).rejects.toThrow("already tried");
    await play(moves[0]);
    expect((await play(moves[2])).state).toMatchObject({ found: 2, left: 2 });
  });

  it("plays a chess puzzle through", async () => {
    const { n } = await e.nextEndless(prisma, "ann", "chess");
    const { moves } = CHESS_POOL.find(answerOf("ann", "chess"));
    let r;
    for (let i = 0; i < moves.length; i += 2) r = await e.playEndless(prisma, "ann", "chess", { n, move: moves[i] });
    expect(r).toMatchObject({ streak: 1, best: 1, state: { solved: true } });
  });

  it("runs questions until one is missed, then starts a new run", async () => {
    const q = async (id) => {
      const { n } = await e.nextEndless(prisma, "ann", "billion");
      return e.playEndless(prisma, "ann", "billion", { n, id });
    };
    await q("a");
    expect(await q("a")).toMatchObject({ streak: 2, best: 2, run: 1, state: { score: 30, done: false, lost: false } });
    expect(await q(null)).toMatchObject({ streak: 0, best: 2, run: 1, state: { score: 30, lost: true } });
    expect(await q("a")).toMatchObject({ streak: 1, best: 2, run: 4, state: { score: 15 } });
  });

  it("keeps the quickest start, and refuses one that was too quick to be true", async () => {
    const { n } = await e.nextEndless(prisma, "ann", "lights");
    await expect(e.playEndless(prisma, "ann", "lights", { n, ms: 150 })).rejects.toMatchObject({ status: 400 });
    vi.useFakeTimers({ now: Date.now() + 9000 });
    try {
      expect(await e.playEndless(prisma, "ann", "lights", { n, ms: 210 })).toMatchObject({ best: 210 });
      const second = await e.nextEndless(prisma, "ann", "lights");
      vi.setSystemTime(Date.now() + 9000);
      expect(await e.playEndless(prisma, "ann", "lights", { n: second.n, ms: 300 })).toMatchObject({ best: 210, state: { done: false } });
    } finally {
      vi.useRealTimers();
    }
  });

  it("lists the best, without banned members, and names nobody's id", async () => {
    db.exec(`INSERT INTO "GameEndless" VALUES ('ann','lights','{"n":1,"guesses":[],"recent":[]}',0,250),('bob','lights','{}',0,190),('bad','lights','{}',0,101),('eve','lights','{}',0,NULL)`);
    const { top } = await e.getEndless(prisma, "ann", "lights");
    expect(top.map((r) => [r.name, r.value, r.me])).toEqual([["bob", 190, false], ["ann", 250, true]]);
    expect(top[0]).not.toHaveProperty("discordId");
  });

  it("lists everybody, not only the first ten", async () => {
    for (let i = 0; i < 14; i++) db.exec(`INSERT INTO "GameEndless" VALUES ('m${i}','lights','{}',0,${200 + i})`);
    expect((await e.getEndless(prisma, null, "lights")).top).toHaveLength(14);
  });

  it("takes two taps at once only once", async () => {
    const { n } = await e.nextEndless(prisma, "ann", "track");
    const both = await Promise.allSettled([1, 2].map(() => e.playEndless(prisma, "ann", "track", { n, giveUp: true })));
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("has packs for two games only, each with a best of its own", async () => {
    expect(["driver-f1", "driver-mixed", "billion-f1", "billion-mixed", "chess"].every(e.isEndless)).toBe(true);
    expect(["track-f1", "driver-nabs", "driver-f1-x", "driver-", "constructor", "toString-f1"].some(e.isEndless)).toBe(false);
    const { n, state } = await e.nextEndless(prisma, "ann", "driver-f1");
    expect(state).toMatchObject({ done: false, answer: null });
    const id = answerOf("ann", "driver-f1");
    expect(await e.playEndless(prisma, "ann", "driver-f1", { n, id })).toMatchObject({ best: 1, state: { solved: true, answer: { league: "F1" } } });
    expect((await e.getEndless(prisma, "ann", "driver-f1")).options.drivers.some((d) => d.id === id)).toBe(true);
    expect((await e.getEndless(prisma, "ann", "billion-f1")).best).toBeNull();
  });
});
