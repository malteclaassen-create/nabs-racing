import { describe, it, expect, vi } from "vitest";
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
vi.mock("../lib/members.js", async (real) => ({ ...(await real()), getBannedSet: async () => new Set(["bad"]) }));
const { dayOf } = await import("../lib/games.js");
const g = await import("./gamesService.js");

describe("the drawings of the day", () => {
  it("shows the others to whoever has drawn, and keeps no line after its day", async () => {
    const db = new DatabaseSync(":memory:");
    const none = { findMany: async () => [], findFirst: async () => null, findUnique: async () => null };
    const prisma = new Proxy({
      $executeRawUnsafe: async (sql, ...a) => (a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
      $queryRawUnsafe: async (sql, ...a) => {
        try {
          return db.prepare(sql).all(...a);
        } catch {
          return []; // a table of another part of the site
        }
      },
    }, { get: (t, k) => t[k] ?? (k === "then" ? undefined : none) });
    await g.ensureGameTables(prisma);
    const add = (who, day, pct) => db.prepare(`INSERT INTO "GamePlay" ("discordId","game","day","guesses","points","finishedAt") VALUES (?,'draw',?,?,5,'x')`).run(who, day, JSON.stringify([{ pct, points: [[0, 0], [1, 2]] }]));
    const today = dayOf();
    add("ann", today, 50);
    add("bob", today, 60);
    add("cid", today, 90);
    add("bad", today, 99);
    add("ann", "2020-01-01", 77);
    await expect(g.todaysDrawings(prisma, "dee")).rejects.toMatchObject({ status: 403 });
    const { drawings } = await g.todaysDrawings(prisma, "ann");
    expect(drawings.map((d) => d.pct)).toEqual([90, 60]);
    expect(drawings[0].drawing).toBe("M0,0 L1,2 Z");
    expect(JSON.stringify(drawings)).not.toContain("cid");
    await g.forgetDrawings(prisma, today);
    const kept = (day) => JSON.parse(db.prepare(`SELECT "guesses" FROM "GamePlay" WHERE "discordId" = 'ann' AND "day" = ?`).get(day).guesses);
    expect(kept("2020-01-01")).toEqual([{ pct: 77 }]);
    expect(kept(today)[0].points).toHaveLength(2);
  });
});
