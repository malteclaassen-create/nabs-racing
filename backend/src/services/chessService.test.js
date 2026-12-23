import { describe, it, expect, vi, beforeEach } from "vitest";
// Not an import: vite does not know this module yet.
const { DatabaseSync } = process.getBuiltinModule("node:sqlite");

const bell = vi.hoisted(() => ({ sent: [] }));
vi.mock("../lib/notifications.js", () => ({ dbCreateNotification: async (_p, n) => void bell.sent.push(n) }));
vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad"]) }));
vi.mock("./gamesService.js", () => ({
  membersByDiscord: async (_p, ids) => new Map(ids.map((id) => [id, { name: id.toUpperCase(), photoUrl: null, handle: null }])),
}));
const chess = await import("./chessService.js");

let prisma;
beforeEach(async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "Notification" ("dedupeKey" TEXT)`);
  prisma = {
    $executeRawUnsafe: async (sql, ...a) => (a.length ? db.prepare(sql).run(...a).changes : (db.exec(sql), 0)),
    $queryRawUnsafe: async (sql, ...a) => db.prepare(sql).all(...a),
    driver: { findUnique: async ({ where }) => ({ discordUserId: where.id.replace("driver-", "") }) },
  };
  await chess.ensureChessTable(prisma);
  bell.sent = [];
});

// A game that has begun, and who plays which side.
async function begun(clock = "d1") {
  const { id } = await chess.challenge(prisma, "ann", { to: "driver-bob", clock });
  const g = await chess.acceptChallenge(prisma, "bob", id);
  return g.mySide === "white" ? { id, white: "bob", black: "ann" } : { id, white: "ann", black: "bob" };
}

describe("chess between members", () => {
  it("goes from a challenge to a mate, and tells the other side", async () => {
    const { id, white, black } = await begun();
    expect(bell.sent.map((n) => [n.recipientId, n.title])).toEqual([["bob", "ANN challenges you to chess"], ["ann", "BOB plays chess with you"]]);
    bell.sent = [];
    await chess.makeMove(prisma, white, id, "f2f3", 0);
    expect(bell.sent[0]).toMatchObject({ recipientId: black, body: "They played f3. You have a day." });
    await expect(chess.makeMove(prisma, white, id, "g2g4", 1)).rejects.toMatchObject({ status: 409 });
    await expect(chess.makeMove(prisma, "eve", id, "e7e5", 1)).rejects.toMatchObject({ status: 403 });
    await chess.makeMove(prisma, black, id, "e7e5", 1);
    await chess.makeMove(prisma, white, id, "g2g4", 2);
    bell.sent = [];
    const end = await chess.makeMove(prisma, black, id, "d8h4", 3);
    expect(end).toMatchObject({ status: "done", result: "black", reason: "mate" });
    expect(bell.sent.map((n) => n.recipientId)).toEqual([white]);
    const lobby = await chess.getChessLobby(prisma, white);
    expect(lobby.table.map((r) => [r.name, r.won, r.lost])).toEqual([[black.toUpperCase(), 1, 0], [white.toUpperCase(), 0, 1]]);
    expect(JSON.stringify(lobby)).not.toContain(`"${black}"`);
  });

  it("answers a waiting page the moment the other side moves", async () => {
    const { id, white, black } = await begun("b3");
    const v = (await chess.getChessGame(prisma, black, id)).v;
    const waiting = chess.getChessGame(prisma, black, id, v);
    await new Promise((r) => setTimeout(r, 20));
    await chess.makeMove(prisma, white, id, "e2e4", 0);
    expect(await waiting).toMatchObject({ last: "e2e4", myTurn: true, v: v + 1 });
  });

  it("counts two moves at once only once", async () => {
    const { id, white } = await begun();
    const both = await Promise.allSettled([chess.makeMove(prisma, white, id, "e2e4", 0), chess.makeMove(prisma, white, id, "d2d4", 0)]);
    expect(both.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  it("keeps a private challenge private and gives an open one to anybody else", async () => {
    const priv = await chess.challenge(prisma, "ann", { to: "driver-bob", clock: "d1" });
    await expect(chess.getChessGame(prisma, "eve", priv.id)).rejects.toMatchObject({ status: 404 });
    await expect(chess.acceptChallenge(prisma, "eve", priv.id)).rejects.toMatchObject({ status: 404 });
    await expect(chess.challenge(prisma, "ann", { to: "driver-bob", clock: "d3" })).rejects.toMatchObject({ status: 409 });
    await expect(chess.challenge(prisma, "ann", { to: "driver-ann", clock: "d1" })).rejects.toMatchObject({ status: 400 });
    await expect(chess.challenge(prisma, "ann", { to: "driver-bad", clock: "d1" })).rejects.toMatchObject({ status: 400 });
    const open = await chess.challenge(prisma, "ann", { to: null, clock: "r10" });
    await expect(chess.acceptChallenge(prisma, "ann", open.id)).rejects.toMatchObject({ status: 400 });
    expect(await chess.acceptChallenge(prisma, "eve", open.id)).toMatchObject({ status: "active", clocks: { white: 600_000, black: 600_000 } });
    expect(await chess.declineChallenge(prisma, "bob", priv.id)).toMatchObject({ status: "gone", reason: "declined" });
  });

  it("agrees a draw, and takes the name out when an account goes", async () => {
    const { id, white, black } = await begun();
    await chess.makeMove(prisma, white, id, "e2e4", 0);
    await chess.makeMove(prisma, black, id, "e7e5", 1);
    expect((await chess.draw(prisma, white, id)).drawBy).toBe("white");
    expect((await chess.draw(prisma, black, id, false)).drawBy).toBe(null);
    await chess.draw(prisma, white, id);
    expect(await chess.draw(prisma, black, id)).toMatchObject({ result: "draw", reason: "agreed" });
    await chess.forgetChessMember(prisma, white);
    expect((await chess.getChessGame(prisma, black, id)).white).toMatchObject({ name: "Member", me: false });
    expect(await chess.chessWaitingFor(prisma, black)).toBe(0);
  });
});
