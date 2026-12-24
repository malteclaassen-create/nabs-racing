import { describe, it, expect, beforeEach } from "vitest";
import { DAY_PAGES_MAX, getTrafficDay } from "./traffic.js";
// Not an import: vite does not know this module yet.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

let db;
let prisma;
const add = (day, path, views) => db.prepare(`INSERT INTO "TrafficView" VALUES (?,?,?)`).run(day, path, views);
beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "TrafficView" ("day" TEXT, "path" TEXT, "views" INTEGER, PRIMARY KEY ("day","path"))`);
  prisma = { $queryRaw: async (parts, ...values) => db.prepare(parts.join("?")).all(...values) };
});

describe("the pages of one day", () => {
  it("lists that day only, most opened first", async () => {
    add("2026-12-21", "/news", 3);
    add("2026-12-21", "/", 9);
    add("2026-12-20", "/tools", 50);
    expect(await getTrafficDay(prisma, "2026-12-21")).toEqual({
      day: "2026-12-21",
      pageCount: 2,
      pages: [{ path: "/", views: 9 }, { path: "/news", views: 3 }],
    });
  });

  it("caps the list but still counts every page", async () => {
    for (let i = 0; i < DAY_PAGES_MAX + 7; i++) add("2026-12-21", `/p${i}`, 1);
    const out = await getTrafficDay(prisma, "2026-12-21");
    expect(out.pages).toHaveLength(DAY_PAGES_MAX);
    expect(out.pageCount).toBe(DAY_PAGES_MAX + 7);
  });

  it("is empty for a day without visits and refuses anything that is no day", async () => {
    expect(await getTrafficDay(prisma, "2026-01-01")).toMatchObject({ pageCount: 0, pages: [] });
    expect(await getTrafficDay(prisma, "monday")).toBeNull();
  });
});
