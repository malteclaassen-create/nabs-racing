import { describe, it, expect, vi, beforeEach } from "vitest";

const w = vi.hoisted(() => ({ devices: [], plays: [], jobs: [], settings: new Map(), games: {} }));
vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
vi.mock("../lib/push.js", () => ({
  PUSH_ENABLED: true,
  devicesWith: async () => w.devices.map((discordId) => ({ discordId })),
  sendToAll: async (_p, jobs) => (w.jobs.push(...jobs), jobs.length),
}));
vi.mock("./gamesService.js", () => ({ getToday: async () => ({ games: w.games }) }));
const { sendGameReminders } = await import("./gameReminder.js");

const ALL = ["driver", "track", "lights", "draw", "billion", "chess"];
const prisma = {
  setting: {
    findUnique: async ({ where }) => (w.settings.has(where.key) ? { value: w.settings.get(where.key) } : null),
    upsert: async ({ create }) => void w.settings.set(create.key, create.value),
  },
  $queryRawUnsafe: async (_sql, day) => w.plays.filter((p) => p.day === day),
};
const played = (discordId, games, day = "2026-12-28") => games.forEach((game) => w.plays.push({ discordId, game, day }));
const at = (hourUtc, day = 28) => new Date(Date.UTC(2026, 11, day, hourUtc, 5)); // winter: Berlin is one ahead
beforeEach(() => {
  Object.assign(w, { devices: ["ann"], plays: [], jobs: [], settings: new Map(), games: Object.fromEntries(ALL.map((g) => [g, {}])) });
});

describe("the evening reminder", () => {
  it("only rings between 18:00 and 22:00 league time", async () => {
    for (const h of [8, 16, 21, 23]) await sendGameReminders(prisma, at(h));
    expect(w.jobs).toHaveLength(0);
    await sendGameReminders(prisma, at(17));
    expect(w.jobs).toHaveLength(1);
  });
  it("rings once a day, and again the next", async () => {
    await sendGameReminders(prisma, at(17));
    await sendGameReminders(prisma, at(18));
    expect(w.jobs).toHaveLength(1);
    await sendGameReminders(prisma, at(17, 29));
    expect(w.jobs).toHaveLength(2);
  });
  it("names what is left, and leaves alone who is finished or banned", async () => {
    w.devices = ["ann", "bob", "bad", "cat"];
    played("ann", ALL);
    played("bob", ["driver", "track", "lights", "draw"]);
    played("cat", ALL, "2026-12-27");
    await sendGameReminders(prisma, at(17));
    expect(w.jobs.map((j) => [j.device.discordId, j.message.title, j.message.body])).toEqual([
      ["bob", "2 games left today", "Still to play: One in a Nabsillion and the chess puzzle."],
      ["cat", "Today's games are waiting", "You haven't finished any of them yet. New ones come at midnight."],
    ]);
  });
  it("a game that has no puzzle today does not count as open", async () => {
    w.games.draw = null;
    played("ann", ALL.filter((g) => g !== "draw"));
    await sendGameReminders(prisma, at(17));
    expect(w.jobs).toHaveLength(0);
  });
});
