import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
vi.mock("./gamesService.js", () => ({
  nabsDrivers: async () => [],
  membersByDiscord: async (_p, ids) => new Map(ids.map((id) => [id, { name: `Member ${id.length}`, photoUrl: null }])),
}));
const S = await import("./roadPartyService.js");

let prisma;
let writes;
beforeEach(async () => {
  const db = new DatabaseSync(":memory:");
  writes = 0;
  prisma = {
    $executeRawUnsafe: async (sql, ...a) => (/^INSERT/.test(sql) && (writes += 1), a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
    $queryRawUnsafe: async (sql, ...a) => db.prepare(sql).all(...a),
  };
  await S.ensurePartyTable(prisma);
  S.forgetRooms();
});
afterEach(() => {
  S.forgetRooms();
  vi.useRealTimers();
});

const driver = (name) => ({ name, number: 7, country: "de", style: "technical" });
async function begun(open = true) {
  const { code } = await S.openParty(prisma, "annie", { ...driver("Ann"), open });
  await S.joinParty(prisma, "bob", code, driver("Bob"));
  await S.startParty(prisma, "annie", code);
  return code;
}

describe("Road to F1 lobbies", () => {
  it("shows an open lobby to everybody, a private one only by its code", async () => {
    const a = await S.openParty(prisma, "annie", driver("Ann"));
    const b = await S.openParty(prisma, "bob", { ...driver("Bob"), open: false });
    const seen = await S.listParties(prisma, null);
    expect(seen.lobbies.map((l) => l.code)).toEqual([a.code]);
    expect(JSON.stringify(seen)).not.toContain("annie");
    expect((await S.listParties(prisma, "bob")).mine).toEqual({ code: b.code, running: false });
    expect(await S.getParty(prisma, "carl", b.code.toLowerCase())).toMatchObject({ phase: "lobby", joined: false });
    await expect(S.openParty(prisma, "annie", driver("Ann"))).rejects.toMatchObject({ status: 409 });
    await expect(S.joinParty(prisma, "carl", a.code, driver("ann"))).rejects.toMatchObject({ status: 409 });
    await expect(S.joinParty(prisma, "bad", a.code, driver("Bad"))).rejects.toMatchObject({ status: 403 });
    await expect(S.startParty(prisma, "annie", a.code)).rejects.toMatchObject({ status: 409 });
    await S.quitParty(prisma, "annie", a.code);
    await expect(S.getParty(prisma, null, a.code)).rejects.toMatchObject({ status: 404 });
    expect(writes).toBe(0);
  });

  it("answers a waiting page at once, and only with what is new", async () => {
    const code = await begun();
    const first = await S.getParty(prisma, "annie", code);
    expect(first.career.offers).toHaveLength(3);
    const waiting = S.getParty(prisma, "annie", code, `${first.v}.${first.step}`);
    await new Promise((r) => setTimeout(r, 10));
    await S.pickInParty(prisma, "bob", code, { step: 0, option: 1 });
    const tick = await waiting;
    expect(tick.same).toBe(true);
    expect(tick.career).toBeUndefined();
    expect(tick.players.map((p) => p.state)).toEqual(["thinking", "ready"]);
    const next = await S.pickInParty(prisma, "annie", code, { step: 0, option: 0 });
    expect(next).toMatchObject({ phase: "training", step: 1 });
    expect(await S.getParty(prisma, "carl", code)).toMatchObject({ phase: "closed" });
  });

  it("goes on without somebody who does not answer, stands still when nobody does, and wakes up again", async () => {
    vi.useFakeTimers();
    const code = await begun();
    await vi.advanceTimersByTimeAsync(46_000);
    expect(await S.getParty(prisma, "annie", code)).toMatchObject({ phase: "training" });
    await vi.advanceTimersByTimeAsync(46_000);
    const asleep = await S.getParty(prisma, "annie", code);
    expect(asleep).toMatchObject({ step: 1, leftMs: null });
    const before = writes;
    await vi.advanceTimersByTimeAsync(3600_000);
    expect(writes).toBe(before);
    expect(await S.pickInParty(prisma, "bob", code, { step: 1, option: 0 })).toMatchObject({ step: 2, phase: "event" });
    await vi.advanceTimersByTimeAsync(26 * 3600_000);
    await expect(S.getParty(prisma, "annie", code)).rejects.toMatchObject({ status: 404 });
  });

  it("keeps a race over a restart, writes it rarely, and forgets a deleted account", async () => {
    const code = await begun();
    writes = 0;
    let steps = 0;
    for (let v = await S.getParty(prisma, "bob", code); v.season < 3; steps++) {
      await S.pickInParty(prisma, "annie", code, { step: v.step, option: 0 });
      v = await S.pickInParty(prisma, "bob", code, { step: v.step, option: 0 });
    }
    expect(writes).toBeLessThanOrEqual(4);
    expect(steps).toBeGreaterThan(9);
    S.forgetRooms();
    expect(await S.getParty(prisma, "bob", code)).toMatchObject({ season: 3, phase: "offers" });
    await S.forgetPartyMember(prisma, "annie");
    S.forgetRooms();
    expect((await S.getParty(prisma, "bob", code)).players[0]).toMatchObject({ state: "left", member: { name: "Member" } });
    await S.quitParty(prisma, "bob", code);
    await expect(S.getParty(prisma, "bob", code)).rejects.toMatchObject({ status: 404 });
  });
});
