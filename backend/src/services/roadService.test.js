import { describe, it, expect, vi, beforeEach } from "vitest";
// Not an import: vite does not know this module yet.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
vi.mock("./gamesService.js", () => ({ membersByDiscord: async (_p, ids) => new Map(ids.map((id) => [id, { name: id }])), nabsDrivers: async () => [{ name: "13bot", country: "gb" }] }));
const r = await import("./roadService.js");

let prisma;
beforeEach(async () => {
  const db = new DatabaseSync(":memory:");
  prisma = {
    $executeRawUnsafe: async (sql, ...a) => (a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
    $queryRawUnsafe: async (sql, ...a) => db.prepare(sql).all(...a),
  };
  await r.ensureRoadTables(prisma);
});
const me = { n: 0, name: "O'Neill", number: 7, country: "ie", style: "technical" };

describe("Road to F1, kept", () => {
  it("takes only a proper driver", async () => {
    for (const bad of [{ name: "" }, { name: "<b>" }, { name: "x".repeat(17) }, { number: 0 }, { number: "7" }, { country: "../x" }, { style: "fast" }])
      await expect(r.beginRoad(prisma, "ann", { ...me, ...bad })).rejects.toMatchObject({ status: 400 });
    expect((await r.getRoad(prisma, "ann")).career).toBe(null);
  });

  it("takes a choice once, and only one that is on the table", async () => {
    const { n, career } = await r.beginRoad(prisma, "ann", me);
    expect(career.rival).toMatchObject({ name: "13bot", country: "gb", me: 0, them: 0 });
    await expect(r.chooseRoad(prisma, "ann", { n, option: 9 })).rejects.toMatchObject({ status: 400 });
    const both = await Promise.allSettled([r.chooseRoad(prisma, "ann", { n, option: 0 }), r.chooseRoad(prisma, "ann", { n, option: 1 })]);
    expect(both.map((b) => b.status).sort()).toEqual(["fulfilled", "rejected"]);
    await expect(r.chooseRoad(prisma, "bob", { n, option: 0 })).rejects.toMatchObject({ status: 409 });
  });

  it("puts a finished career on the list, the best one per member, and starts again", async () => {
    const whole = async (who) => {
      let now = await r.beginRoad(prisma, who, { ...me, n: (await r.getRoad(prisma, who)).n });
      while (now.career.phase !== "over") now = await r.chooseRoad(prisma, who, { n: now.n, option: 0 });
      return now.career.end.score;
    };
    const scores = [await whole("ann"), await whole("ann")];
    await whole("bad");
    const { top, best } = await r.getRoad(prisma, "ann");
    expect(best).toBe(Math.max(...scores));
    expect(top).toHaveLength(1);
    expect(top[0]).toMatchObject({ name: "ann", me: true, score: best });
  }, 20000);

  it("takes a start with the plan of a big race, but not just anything, and only where there are lights", async () => {
    let now = await r.beginRoad(prisma, "ann", me);
    const on = async (phase) => {
      while (now.career.phase !== phase) now = await r.chooseRoad(prisma, "ann", { n: now.n, option: 0 });
    };
    await on("raceday");
    for (const start of ["fast", -1, 1.5, 99999, {}]) await expect(r.chooseRoad(prisma, "ann", { n: now.n, option: 0, start })).rejects.toMatchObject({ status: 400 });
    now = await r.chooseRoad(prisma, "ann", { n: now.n, option: 0, start: 210 });
    expect(now.career.film.cars.some((c) => c.start)).toBe(false);
    now = await r.chooseRoad(prisma, "ann", { n: now.n, option: 0 });
    await on("raceday");
    expect(now.career.day.outline).toBeTruthy();
    expect(now.career.day.cars.findIndex((c) => c.me) + 1).toBe(now.career.day.grid);
    // Only the last race of the year has lights. A page from before that rule may
    // still send a start for the others.
    expect(now.career.day.lights).toBe(false);
    now = await r.chooseRoad(prisma, "ann", { n: now.n, option: 0, start: null });
    expect(now.career.film.cars.some((c) => c.start)).toBe(false);
    now = await r.chooseRoad(prisma, "ann", { n: now.n, option: 0 });
    await on("raceday");
    expect(now.career.day).toMatchObject({ last: true, lights: true });
    now = await r.chooseRoad(prisma, "ann", { n: now.n, option: 0, start: null });
    expect(now.career.film.cars.find((c) => c.me).start).toEqual({ id: "early", ms: null });
  });
});
