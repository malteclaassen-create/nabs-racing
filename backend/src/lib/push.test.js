import { describe, it, expect, vi, beforeEach } from "vitest";
import { createECDH, randomBytes } from "node:crypto";
// Not an import: vite does not know this module yet.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

const wire = vi.hoisted(() => ({ sent: [], fail: new Map() }));
vi.mock("./members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
// The real package with only the sending taken out, so a wrong import still fails here.
vi.mock("web-push", async (original) => ({
  ...(await original()),
  sendNotification: async (sub, body, opts) => {
    const statusCode = wire.fail.get(sub.endpoint);
    if (statusCode) throw Object.assign(new Error("no"), { statusCode });
    wire.sent.push({ to: sub.endpoint, ...JSON.parse(body), ttl: opts.TTL });
  },
}));
const p = await import("./push.js");

const ecdh = createECDH("prime256v1");
ecdh.generateKeys();
const keys = { p256dh: ecdh.getPublicKey("base64url"), auth: randomBytes(16).toString("base64url") };
const at = (id) => `https://fcm.googleapis.com/fcm/send/${id}`;
const sub = (id) => p.sanitizeSubscription({ endpoint: at(id), keys });

let db;
let prisma;
beforeEach(async () => {
  wire.sent = [];
  wire.fail.clear();
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "Notification" ("id" TEXT, "type" TEXT, "link" TEXT, "recipientId" TEXT)`);
  prisma = {
    $executeRawUnsafe: async (sql, ...a) => (a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
    $queryRawUnsafe: async (sql, ...a) => db.prepare(sql).all(...a),
    setting: { upsert: async ({ create }) => create },
  };
  await p.ensurePushTable(prisma);
});
const bell = (n) => {
  const row = { id: "n1", title: "T", link: "/races", recipientId: null, ...n };
  db.prepare(`INSERT INTO "Notification" VALUES (?,?,?,?)`).run(row.id, row.type, row.link, row.recipientId);
  return row;
};
const to = () => wire.sent.map((s) => s.to.split("/").pop()).sort();

describe("what a browser may sign up with", () => {
  it("takes the browser makers' push services only", () => {
    for (const host of ["fcm.googleapis.com", "web.push.apple.com", "updates.push.services.mozilla.com", "db5p.notify.windows.com"])
      expect(p.sanitizeSubscription({ endpoint: `https://${host}/x`, keys })).toBeTruthy();
    for (const endpoint of [
      "http://fcm.googleapis.com/x", "https://localhost/x", "https://169.254.169.254/x", "https://fcm.googleapis.com:8080/x",
      "https://fcm.googleapis.com.evil.com/x", "https://evilpush.apple.com/x", "https://a@fcm.googleapis.com/x", "nonsense", "",
    ])
      expect(p.sanitizeSubscription({ endpoint, keys }), endpoint).toBeNull();
  });
  it("refuses keys of the wrong size", () => {
    expect(p.sanitizeSubscription({ endpoint: at("a"), keys: { ...keys, auth: "abc" } })).toBeNull();
    expect(p.sanitizeSubscription({ endpoint: at("a") })).toBeNull();
  });
});

describe("devices", () => {
  it("starts with the defaults, keeps the choice on a plain sync, resets for another member", async () => {
    expect(await p.savePushDevice(prisma, "ann", sub("a"))).toEqual(p.PUSH_DEFAULT_TOPICS);
    await p.savePushDevice(prisma, "ann", sub("a"), []);
    expect(await p.savePushDevice(prisma, "ann", sub("a"))).toEqual([]);
    expect(await p.savePushDevice(prisma, "bob", sub("a"))).toEqual(p.PUSH_DEFAULT_TOPICS);
    expect(db.prepare(`SELECT COUNT(*) n FROM "PushDevice"`).get().n).toBe(1);
  });
  it("keeps ten per member, the asking one always among them", async () => {
    for (let i = 0; i < 13; i++) await p.savePushDevice(prisma, "ann", sub(`d${i}`));
    const left = db.prepare(`SELECT "endpoint" FROM "PushDevice"`).all().map((r) => r.endpoint);
    expect(left).toHaveLength(10);
    expect(left).toContain(at("d12"));
  });
  it("only its owner can remove one", async () => {
    await p.savePushDevice(prisma, "ann", sub("a"));
    await p.removePushDevice(prisma, "bob", at("a"));
    expect(db.prepare(`SELECT COUNT(*) n FROM "PushDevice"`).get().n).toBe(1);
  });
});

describe("the admin's numbers", () => {
  it("count people once, whatever the number of phones, and leave banned ones out", async () => {
    db.exec(`CREATE TABLE "MemberAccount" ("discordId" TEXT, "banned" INTEGER)`);
    db.exec(`INSERT INTO "MemberAccount" VALUES ('ann',0),('bob',NULL),('cat',0),('bad',1)`);
    await p.savePushDevice(prisma, "ann", sub("a1"), ["races", "daily"]);
    await p.savePushDevice(prisma, "ann", p.sanitizeSubscription({ endpoint: "https://web.push.apple.com/a2", keys }), ["races"]);
    await p.savePushDevice(prisma, "bob", sub("b"), []);
    await p.savePushDevice(prisma, "bad", sub("x"), p.PUSH_TOPICS);
    const s = await p.pushStats(prisma);
    expect(s).toMatchObject({ accounts: 3, members: 2, devices: 3, newDevices: 3 });
    expect(Object.fromEntries(s.topics.map((t) => [t.key, t.members]))).toEqual({ races: 1, results: 0, personal: 0, newgames: 0, daily: 1, games: 0, news: 0 });
    expect(Object.fromEntries(s.platforms.map((t) => [t.key, t.devices]))).toEqual({ apple: 1, google: 2, windows: 0, firefox: 0 });
    expect(JSON.stringify(s)).not.toContain("ann");
  });
});

describe("who hears what", () => {
  beforeEach(async () => {
    await p.savePushDevice(prisma, "ann", sub("ann"));
    await p.savePushDevice(prisma, "bob", sub("bob"), ["news"]);
    await p.savePushDevice(prisma, "bad", sub("bad"), p.PUSH_TOPICS);
  });
  it("a broadcast goes to those with the switch on, never to a banned account", async () => {
    await p.deliver(prisma, bell({ type: "REMINDER" }));
    expect(to()).toEqual(["ann"]);
    expect(wire.sent[0]).toMatchObject({ title: "T", link: "/races", ttl: 3 * 3600 });
  });
  it("a personal one goes to its member only", async () => {
    await p.deliver(prisma, bell({ type: "MARKET", recipientId: "ann" }));
    expect(to()).toEqual(["ann"]);
  });
  it("admin to-dos never leave the site", async () => {
    await p.deliver(prisma, bell({ type: "ADMIN", recipientId: "ann" }));
    expect(to()).toEqual([]);
  });
  it("a member named in an article is not told about it twice", async () => {
    await p.savePushDevice(prisma, "ann", sub("ann"), ["news", "personal"]);
    bell({ id: "m", type: "MENTION", link: "/news/x", recipientId: "ann" });
    await p.deliver(prisma, bell({ type: "NEWS", link: "/news/x" }));
    expect(to()).toEqual(["bob"]);
  });
  it("a note withdrawn in the meantime is not sent", async () => {
    await p.deliver(prisma, { id: "gone", type: "REMINDER", title: "T" });
    expect(to()).toEqual([]);
  });
  it("forgets a device its push service no longer knows, keeps one that only failed", async () => {
    wire.fail.set(at("ann"), 410);
    wire.fail.set(at("bob"), 500);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    await p.deliver(prisma, bell({ type: "REMINDER" }));
    await p.deliver(prisma, bell({ id: "n2", type: "NEWS" }));
    expect(db.prepare(`SELECT "discordId" FROM "PushDevice" ORDER BY 1`).all().map((r) => r.discordId)).toEqual(["bad", "bob"]);
  });
});
