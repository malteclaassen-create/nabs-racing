import { describe, it, expect, beforeEach, vi } from "vitest";

const store = new Map();
const prisma = {
  setting: {
    findUnique: vi.fn(async ({ where }) => (store.has(where.key) ? { key: where.key, value: store.get(where.key) } : null)),
    upsert: vi.fn(async ({ where, create, update }) => {
      store.set(where.key, store.has(where.key) ? update.value : create.value);
      return {};
    }),
  },
};
vi.mock("./prisma.js", () => ({ default: prisma }));
vi.mock("./adminUsers.js", () => ({ isDiscordAdmin: vi.fn(async (_p, id) => id === "admin1") }));
vi.mock("./teamArt.js", () => ({ readTeamArt: async () => ({ t: {} }), readCarFraming: async () => ({ zoom: 1 }) }));
vi.mock("../middleware/auth.js", () => ({
  optionalUser: (req, _res, next) => {
    const id = req.headers["x-user"];
    if (id) req.user = { discordId: id };
    next();
  },
  isAdminRequest: () => false,
}));

const g = await import("./graphicsRole.js");
const { default: router } = await import("../routes/graphics.js");
const { default: express } = await import("express");

beforeEach(() => {
  store.clear();
  g.invalidateGraphicsCache();
});

async function call(path, user, method = "GET") {
  const app = express();
  app.use(router);
  const server = await new Promise((r) => {
    const s = app.listen(0, "127.0.0.1", () => r(s));
  });
  try {
    const res = await fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, headers: user ? { "x-user": user } : {} });
    return res.status;
  } finally {
    server.close();
  }
}

describe("graphics role", () => {
  it("admins count, listed members count, others do not", async () => {
    await g.setGraphics(prisma, "m1", true);
    await g.setGraphics(prisma, "m2", true);
    await g.setGraphics(prisma, "m2", false);
    expect(await g.isGraphics(prisma, "m1")).toBe(true);
    expect(await g.isGraphics(prisma, "admin1")).toBe(true);
    expect(await g.isGraphics(prisma, "m2")).toBe(false);
    expect(await g.isGraphics(prisma, null)).toBe(false);
  });

  it("a failed read does not wipe the list", async () => {
    await g.setGraphics(prisma, "m1", true);
    prisma.setting.findUnique.mockRejectedValueOnce(new Error("db"));
    await expect(g.setGraphics(prisma, "m2", true)).rejects.toThrow("db");
    expect(await g.isGraphics(prisma, "m1")).toBe(true);
  });

  it("opens the poster reads to the role only, and never a write", async () => {
    await g.setGraphics(prisma, "m1", true);
    for (const path of ["/team-art", "/poster-framing"]) {
      expect(await call(path, "m1")).toBe(200);
      expect(await call(path, "m2")).toBe(403);
      expect(await call(path, null)).toBe(403);
    }
    expect(await call("/poster-framing", "m1", "PUT")).toBe(404);
  });
});
