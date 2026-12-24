import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
// Not an import: vite does not know this module yet.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

const bell = vi.hoisted(() => ({ sent: [] }));
vi.mock("../lib/notifications.js", () => ({ dbCreateNotification: async (_p, n) => void bell.sent.push(n) }));
vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
// Twelve questions with the same ten answers, d0 the best known and d9 the rarest.
vi.mock("./gamesService.js", async (original) => {
  const people = Array.from({ length: 12 }, (_, i) => ({ id: `d${i}`, name: `Driver ${i}` }));
  const answers = people.slice(0, 10).map((p) => p.id);
  const bank = new Map(Array.from({ length: 12 }, (_, i) => [`q${i}`, { key: `q${i}`, type: i % 4 ? "driver" : "track", kind: `k${i % 6}`, about: `a${i}`, text: `Question ${i}`, answers }]));
  return {
    ...(await original()),
    getGamePools: async () => ({ driver: { pool: [], find: () => null }, billion: { pool: people, bank, find: (_t, id) => people.find((p) => p.id === id) } }),
    membersByDiscord: async (_p, ids) => new Map(ids.map((id) => [id, { name: id.toUpperCase(), photoUrl: null, handle: null }])),
  };
});
const { dayOf } = await import("../lib/games.js");
const s = await import("./duelService.js");

const DAY = 86_400_000;
let prisma;
let db;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 28, 12) });
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "Notification" ("dedupeKey" TEXT); CREATE TABLE "GamePuzzle" ("day" TEXT, "game" TEXT, "answer" TEXT)`);
  prisma = {
    $executeRawUnsafe: async (sql, ...a) => (a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
    $queryRawUnsafe: async (sql, ...a) => db.prepare(sql).all(...a),
    driver: { findUnique: async ({ where }) => ({ discordUserId: where.id.replace("driver-", "") }) },
  };
  await s.ensureDuelTable(prisma);
  bell.sent = [];
});
afterEach(() => vi.useRealTimers());
const pass = (ms) => vi.setSystemTime(Date.now() + ms);
const ask = (to = null, me = "ann", pack) => s.offerDuel(prisma, me, { to: to && `driver-${to}`, pack });
const count = () => db.prepare(`SELECT COUNT(*) AS n FROM "GameDuel"`).get().n;

// All five questions, with the same answer to each.
async function playAll(me, id, answer) {
  let v;
  for (let n = 1; n <= 5; n++) {
    expect((await s.nextInDuel(prisma, me, id)).state.current).toMatchObject({ n });
    v = await s.answerInDuel(prisma, me, id, n, answer);
  }
  return v;
}

describe("a quiz duel", () => {
  it("is played at different times, and nobody sees the other side before both are done", async () => {
    const { id } = await ask("bob");
    expect(bell.sent).toMatchObject([{ recipientId: "bob", title: "ANN challenges you to a quiz duel" }]);
    const mine = await playAll("ann", id, "d9");
    expect(mine).toMatchObject({ status: "open", myTurn: false, scores: null, questions: null, state: { tries: 5, done: true, score: 500 } });

    pass(2 * DAY);
    const seen = await s.getDuel(prisma, "bob", id);
    expect(seen).toMatchObject({ forMe: true, state: null, questions: null, scores: null });
    expect(JSON.stringify(seen)).not.toMatch(/Question|Driver|\b500\b|"ann"|"bob"/);
    await expect(s.nextInDuel(prisma, "bob", id)).rejects.toMatchObject({ status: 403 });
    await s.acceptDuel(prisma, "bob", id);
    // Ann has played already: the time of the challenge stays, and no bell for her.
    expect(bell.sent).toHaveLength(1);
    const first = await s.nextInDuel(prisma, "bob", id);
    expect(first.leftMs).toBe(DAY);
    expect(first.state).toMatchObject({ rounds: [], current: { n: 1, wrong: [] } });
    expect(JSON.stringify(first)).not.toMatch(/rarest|common|\b500\b|"key"/);
    expect(JSON.stringify(await s.getDuelLobby(prisma, "bob"))).not.toMatch(/\b500\b/);
    await s.answerInDuel(prisma, "bob", id, 1, "d0");
    expect(await s.getDuel(prisma, "ann", id)).toMatchObject({ status: "active", scores: null, questions: null });
    for (let n = 2; n <= 5; n++) {
      await s.nextInDuel(prisma, "bob", id);
      await s.answerInDuel(prisma, "bob", id, n, "d0");
    }
    const end = await s.getDuel(prisma, "eve", id);
    expect(end).toMatchObject({ status: "done", result: "by", mySide: null, scores: { by: 500, to: 75 } });
    expect(end.questions).toHaveLength(5);
    expect(end.questions[0]).toMatchObject({ rarest: "Driver 9", by: { answer: "Driver 9", points: 100 }, to: { answer: "Driver 0", points: 15 } });
    expect(bell.sent.slice(1)).toMatchObject([{ recipientId: "ann", title: "Quiz duel: you beat BOB", body: "500 to 75." }]);
    const { table } = await s.getDuelLobby(prisma, "ann");
    expect(table.map((r) => [r.name, r.won, r.drawn, r.lost, r.me])).toEqual([["ANN", 1, 0, 0, true], ["BOB", 0, 0, 1, false]]);
  });

  it("asks both the same questions and can end in a draw", async () => {
    const { id } = await ask();
    await s.acceptDuel(prisma, "bob", id);
    expect(bell.sent).toMatchObject([{ recipientId: "ann", title: "BOB accepted your quiz duel" }]);
    const texts = async (me) => (await playAll(me, id, "d5"));
    const a = await texts("ann");
    const b = await texts("bob");
    expect(b).toMatchObject({ status: "done", result: "draw" });
    expect(b.questions.map((q) => q.text)).toEqual(a.state.rounds.map((r) => r.text));
    expect((await s.getDuelLobby(prisma, null)).table.map((r) => r.drawn)).toEqual([1, 1]);
  });

  it("lets both play at the same moment", async () => {
    const { id } = await ask();
    await s.acceptDuel(prisma, "bob", id);
    await Promise.all([s.nextInDuel(prisma, "ann", id), s.nextInDuel(prisma, "bob", id)]);
    const both = await Promise.all([s.answerInDuel(prisma, "ann", id, 1, "d9"), s.answerInDuel(prisma, "bob", id, 1, "d0")]);
    expect(both.map((v) => v.state.score)).toEqual([100, 15]);
  });

  it("keeps the time and the three tries", async () => {
    const { id } = await ask();
    await s.nextInDuel(prisma, "ann", id);
    pass(28_000);
    expect((await s.answerInDuel(prisma, "ann", id, 1, "d9")).state).toMatchObject({ score: 0, rounds: [{ points: 0, answer: null }] });
    await s.nextInDuel(prisma, "ann", id);
    for (const wrong of ["d10", "d11"]) await s.answerInDuel(prisma, "ann", id, 2, wrong);
    await expect(s.answerInDuel(prisma, "ann", id, 2, "d11")).rejects.toMatchObject({ status: 400 });
    await expect(s.answerInDuel(prisma, "ann", id, 2, "nobody")).rejects.toMatchObject({ status: 400 });
    // Reloading does not start the time again.
    pass(10_000);
    const again = await s.nextInDuel(prisma, "ann", id);
    expect(again.state.current).toMatchObject({ n: 2, leftMs: 15_000, wrong: ["Driver 10", "Driver 11"] });
    pass(28_000);
    expect((await s.nextInDuel(prisma, "ann", id)).state).toMatchObject({ rounds: [{}, { points: 0 }], current: { n: 3 } });
  });

  it("ends when the last question runs out with nobody there", async () => {
    const { id } = await ask();
    await s.acceptDuel(prisma, "bob", id);
    await playAll("ann", id, "d0");
    for (let n = 1; n < 5; n++) {
      await s.nextInDuel(prisma, "bob", id);
      await s.answerInDuel(prisma, "bob", id, n, null);
    }
    await s.nextInDuel(prisma, "bob", id);
    expect((await s.getDuel(prisma, "ann", id)).status).toBe("active");
    pass(28_000);
    expect(await s.getDuel(prisma, "ann", id)).toMatchObject({ status: "done", result: "by" });
    // The page's own "time is up" comes in late and changes nothing.
    expect(await s.answerInDuel(prisma, "bob", id, 5, null)).toMatchObject({ status: "done" });
  });

  it("counts double taps once", async () => {
    const offers = await Promise.allSettled([ask("bob"), ask("bob")]);
    expect(offers.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect(count()).toBe(1);
    const { id } = offers.find((r) => r.value).value;
    const opened = await Promise.all([s.nextInDuel(prisma, "ann", id), s.nextInDuel(prisma, "ann", id)]);
    expect(opened.map((v) => v.state.current.n)).toEqual([1, 1]);
    const said = await Promise.allSettled([s.answerInDuel(prisma, "ann", id, 1, "d9"), s.answerInDuel(prisma, "ann", id, 1, "d9")]);
    expect(said.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((await s.getDuel(prisma, "ann", id)).state).toMatchObject({ score: 100, rounds: [{}] });
    // An answer to the last question does not land in the next one.
    await s.nextInDuel(prisma, "ann", id);
    await expect(s.answerInDuel(prisma, "ann", id, 1, "d9")).rejects.toMatchObject({ status: 409 });
  });

  it("gives an open offer to the first one only", async () => {
    const { id } = await ask();
    expect(await s.duelsFor(prisma, "bob")).toEqual({ waiting: 0, open: 1 });
    expect((await s.getDuelLobby(prisma, "bob")).anyone).toMatchObject([{ id, by: { name: "ANN" }, scores: null }]);
    await expect(s.acceptDuel(prisma, "ann", id)).rejects.toMatchObject({ status: 400 });
    const two = await Promise.allSettled([s.acceptDuel(prisma, "bob", id), s.acceptDuel(prisma, "eve", id)]);
    expect(two.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    const [has, not] = two[0].value ? ["bob", "eve"] : ["eve", "bob"];
    expect((await s.acceptDuel(prisma, has, id)).status).toBe("active");
    expect(await s.duelsFor(prisma, has)).toEqual({ waiting: 1, open: 0 });
    await expect(s.getDuel(prisma, not, id)).rejects.toMatchObject({ status: 404 });
    await expect(s.answerInDuel(prisma, not, id, 1, "d9")).rejects.toMatchObject({ status: 403 });
  });

  it("keeps a named challenge between the two and shuts out who is banned", async () => {
    const { id } = await ask("bob");
    await expect(s.getDuel(prisma, "eve", id)).rejects.toMatchObject({ status: 404 });
    await expect(s.getDuel(prisma, null, id)).rejects.toMatchObject({ status: 404 });
    await expect(s.acceptDuel(prisma, "eve", id)).rejects.toMatchObject({ status: 404 });
    await expect(s.declineDuel(prisma, "eve", id)).rejects.toMatchObject({ status: 403 });
    await expect(ask("ann")).rejects.toMatchObject({ status: 400 });
    await expect(ask("bad")).rejects.toMatchObject({ status: 400 });
    await expect(ask("eve", "ann", "toString")).rejects.toMatchObject({ status: 400 });
    bell.sent = [];
    await s.declineDuel(prisma, "bob", id);
    expect(count()).toBe(0);
    expect(bell.sent).toMatchObject([{ recipientId: "ann", body: "They turned it down.", link: "/games?play=billion&view=duel" }]);
    const bad = await ask(null, "bad");
    expect((await s.getDuelLobby(prisma, "ann")).anyone).toEqual([]);
    expect(await s.duelsFor(prisma, "ann")).toEqual({ waiting: 0, open: 0 });
    await expect(s.acceptDuel(prisma, "ann", bad.id)).rejects.toMatchObject({ status: 404 });
  });

  it("goes away when nobody answers, and counts for who played when the other did not", async () => {
    const named = await ask("bob");
    await ask();
    pass(3 * DAY + 1);
    await expect(s.acceptDuel(prisma, "bob", named.id)).rejects.toMatchObject({ status: 404 });
    expect(bell.sent.at(-1)).toMatchObject({ recipientId: "ann", body: "They did not answer in three days." });
    expect(count()).toBe(1);
    pass(4 * DAY);
    expect((await s.getDuelLobby(prisma, null)).anyone).toEqual([]);
    expect(count()).toBe(0);

    const { id } = await ask();
    await s.acceptDuel(prisma, "bob", id);
    await playAll("ann", id, "d0");
    pass(3 * DAY + 1);
    bell.sent = [];
    expect((await s.getDuelLobby(prisma, "eve")).table[0]).toMatchObject({ name: "ANN", won: 1 });
    expect(bell.sent.map((n) => [n.recipientId, n.title])).toEqual([["ann", "Quiz duel: you beat BOB"], ["bob", "Quiz duel: ANN won"]]);
  });

  it("never takes one of today's questions", async () => {
    const today = ["q0", "q1", "q2", "q3", "q4", "q5"];
    db.prepare(`INSERT INTO "GamePuzzle" VALUES (?, 'billion', ?)`).run(dayOf(), JSON.stringify(today));
    for (const who of ["ann", "bob", "eve"]) await ask(null, who);
    const drawn = db.prepare(`SELECT "keys" FROM "GameDuel"`).all().flatMap((r) => JSON.parse(r.keys));
    expect(drawn).toHaveLength(15);
    expect(drawn.some((k) => today.includes(k))).toBe(false);
  });

  it("brings the Formula 1 names only with a pack that needs them", async () => {
    const { id } = await ask(null, "ann", "f1");
    const f1 = await s.getDuel(prisma, "ann", id);
    expect(f1.options.everybody.length).toBeGreaterThan(500);
    expect((await s.nextInDuel(prisma, "ann", f1.id)).options).toBeUndefined();
    expect((await s.getDuel(prisma, "bob", (await ask("bob")).id)).options).toBeUndefined();
    expect((await ask("eve", "ann", "mixed")).pack).toBe("mixed");
  });

  it("takes out who deletes their account", async () => {
    const { id } = await ask();
    await s.acceptDuel(prisma, "bob", id);
    await playAll("ann", id, "d0");
    await playAll("bob", id, "d9");
    await ask("bob");
    await ask(null, "bob");
    await s.forgetDuelMember(prisma, "bob");
    expect(count()).toBe(1);
    expect(await s.getDuel(prisma, "ann", id)).toMatchObject({ result: "to", to: { name: "Member", me: false } });
    expect((await s.getDuelLobby(prisma, "ann")).table.map((r) => r.name)).toEqual(["ANN"]);
  });
});
