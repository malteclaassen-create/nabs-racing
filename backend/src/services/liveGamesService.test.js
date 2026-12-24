import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const IDS = ["Monza", "Spa", "Suzuka", "Silverstone", "Imola", "Barcelona", "Montreal", "Monaco", "Zandvoort", "Hungaroring", "Interlagos", "COTA", "Baku", "Singapore", "Shanghai", "Miami", "Losail", "YasMarina", "Bahrain", "Jeddah", "Melbourne"];
const tracks = new Map(IDS.map((id) => [id, { id, name: `The ${id} Circuit`, country: "it" }]));
vi.mock("../lib/members.js", () => ({ getBannedSet: async () => new Set(["bad-id"]) }));
vi.mock("./gamesService.js", () => ({
  answersOf: (_game, pool) => pool,
  getGamePools: async () => ({ draw: { pool: [...tracks.values()], find: (id) => tracks.get(id) } }),
  membersByDiscord: async (_p, ids) => new Map(ids.map((id) => [id, { name: id.split("-")[0], photoUrl: null, handle: "x" }])),
}));
const S = await import("./liveGamesService.js");
const { mergeLive, lineCursor } = await import("../../../frontend/src/pages/gamesLive.mjs");

const sql = [];
const prisma = { $queryRawUnsafe: async (q) => (sql.push(q), [{ answer: "Melbourne" }]) };
const act = (id, code, what, body) => S.actLive(prisma, id, code, what, body || {});

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  S.forgetLiveRooms();
  vi.useRealTimers();
  sql.length = 0;
});

// A page as it is: it asks, waits for the answer, puts it on top and asks again.
function page(id, code) {
  const p = { id, room: null, raw: [], gone: null, closed: false };
  p.stop = () => {
    p.closed = true;
    p.hangUp?.();
  };
  p.done = (async () => {
    while (!p.closed) {
      try {
        const next = await S.getLive(id, code, { v: p.room?.v, line: lineCursor(p.room) }, (go) => (p.hangUp = go));
        if (p.closed) return;
        p.raw.push(JSON.stringify(next));
        p.room = mergeLive(p.room, JSON.parse(p.raw.at(-1)), Date.now());
        await new Promise((r) => setTimeout(r, 50));
      } catch (e) {
        p.gone = e;
        return;
      }
    }
  })();
  return p;
}
const pass = (ms) => vi.advanceTimersByTimeAsync(ms);

async function room(kind, names, open = true) {
  const ids = names.map((n) => `${n}-id`);
  const { code } = await S.openLive(prisma, ids[0], { kind, open });
  for (const id of ids.slice(1)) await act(id, code, "join");
  const pages = ids.map((id) => page(id, code));
  await pass(100);
  return { code, ids, pages };
}

describe("the lobbies", () => {
  it("shows an open one to everybody and a private one only by its code, without Discord ids", async () => {
    const a = await S.openLive(prisma, "ann-id", { kind: "lights" });
    const b = await S.openLive(prisma, "bob-id", { kind: "draw", open: false });
    const seen = S.listLive(null);
    expect(seen).toEqual({ mine: null, lobbies: [{ code: a.code, kind: "lights", max: 8, players: [{ name: "ann", photoUrl: null }] }] });
    expect(S.listLive("bob-id").mine).toEqual({ code: b.code, kind: "draw", running: false });
    const look = await S.getLive(null, b.code.toLowerCase(), {});
    expect(look).toMatchObject({ phase: "lobby", joined: false, kind: "draw", people: [{ name: "bob" }] });
    expect(JSON.stringify([seen, look])).not.toContain("-id");
    await expect(S.openLive(prisma, "ann-id", { kind: "draw" })).rejects.toMatchObject({ status: 409 });
    await expect(S.openLive(prisma, "cat-id", { kind: "constructor" })).rejects.toMatchObject({ status: 404 });
    await expect(act("bad-id", a.code, "join")).rejects.toMatchObject({ status: 403 });
    await expect(act("cat-id", a.code, "start")).rejects.toMatchObject({ status: 403 });
    await expect(act("ann-id", a.code, "start")).rejects.toMatchObject({ status: 409 });
    await expect(act("ann-id", a.code, "guess", { turn: 1, id: "Spa" })).rejects.toMatchObject({ status: 409 });
  });

  it("takes one seat for two taps, and no more than eight people", async () => {
    const { code } = await S.openLive(prisma, "p0-id", { kind: "lights" });
    await Promise.all([act("p1-id", code, "join"), act("p1-id", code, "join")]);
    expect((await S.getLive("p1-id", code, {})).people).toHaveLength(2);
    for (let i = 2; i < 8; i++) await act(`p${i}-id`, code, "join");
    await expect(act("p8-id", code, "join")).rejects.toMatchObject({ status: 409 });
    expect(S.listLive(null).lobbies).toEqual([]);
  });

  it("goes to the next in line when the host leaves, and closes with the last one", async () => {
    const { code, pages } = await room("lights", ["ann", "bob"]);
    await act("ann-id", code, "leave");
    await pass(100);
    expect(pages[1].room).toMatchObject({ phase: "lobby", people: [{ name: "bob", me: true }] });
    expect(pages[0].room.joined).toBe(false);
    await act("bob-id", code, "leave");
    await pass(100);
    expect(pages[1].gone).toMatchObject({ status: 404 });
  });

  it("has no timer while it waits, drops who is gone and closes after a while", async () => {
    const { code } = await S.openLive(prisma, "ann-id", { kind: "lights" });
    await act("bob-id", code, "join");
    expect(vi.getTimerCount()).toBe(0);
    const bob = page("bob-id", code);
    await pass(6 * 60_000);
    expect(bob.room.people).toEqual([{ name: "bob", photoUrl: null, me: true }]);
    // Nothing new: an answer is a line, not the lobby again.
    expect(bob.raw.at(-1).length).toBeLessThan(120);
    await pass(20 * 60_000);
    expect(bob.gone).toMatchObject({ status: 404 });
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("Lights Out live", () => {
  // Everybody presses `ms` after the lights went out, or jumps (null).
  async function round(code, pages, times) {
    const { game } = pages.find((p) => !p.closed).room;
    await pass(game.startAt + 5000 + game.hold - Date.now());
    const order = pages.map((p, i) => [p, times[i]]).filter(([, ms]) => ms !== undefined).sort((a, b) => a[1] - b[1]);
    let at = 0;
    for (const [p, ms] of order) {
      await pass((ms || 0) - at);
      at = Math.max(at, ms || 0);
      await act(p.id, code, "press", { n: game.n, ms });
    }
    await pass(60);
  }

  it("plays five rounds by itself and ranks them", async () => {
    const { code, pages, ids } = await room("lights", ["ann", "bob", "cat"]);
    await act("ann-id", code, "start");
    await pass(60);
    const games = pages.map((p) => p.room.game);
    expect(games[0]).toMatchObject({ n: 1, of: 5, points: [0, 0, 0] });
    expect(games[1]).toEqual(games[0]);
    await expect(act("bob-id", code, "press", { n: 1, ms: 180 })).rejects.toMatchObject({ status: 400 });
    await round(code, pages, [250, 200, null]);
    expect(pages[2].room).toMatchObject({ phase: "result", game: { last: { times: [250, 200, null], jumped: [2], points: [3, 5, 0] }, points: [3, 5, 0] } });
    await expect(act("cat-id", code, "press", { n: 1, ms: 200 })).rejects.toMatchObject({ status: 409 });
    for (let n = 2; n <= 5; n++) {
      await pass(5600);
      expect(pages[0].room.game.n).toBe(n);
      await round(code, pages, [210, 300, 400]);
    }
    await pass(5600);
    expect(pages[1].room).toMatchObject({ phase: "over", game: { table: [{ i: 0, points: 23, best: 210, place: 1 }, { i: 1, points: 17 }, { i: 2, points: 8 }] } });
    expect(pages.flatMap((p) => p.raw).join()).not.toContain("-id");
    expect(sql).toEqual([]);
    // Once more, in the same lobby.
    await act("cat-id", code, "again");
    await act("cat-id", code, "again");
    await pass(100);
    expect(pages[0].room).toMatchObject({ phase: "lobby", game: null });
    expect(S.listLive("dan-id").lobbies).toHaveLength(1);
    ids.forEach((_, i) => pages[i].stop());
  });

  it("does not wait for ever for somebody who does not press", async () => {
    const { code, pages } = await room("lights", ["ann", "bob"]);
    await act("ann-id", code, "start");
    await pass(60);
    await round(code, pages, [250]);
    expect(pages[0].room.phase).toBe("lit");
    await pass(4000);
    expect(pages[0].room.game.last).toEqual({ times: [250, null], jumped: [], points: [5, 0] });
  });

  it("goes on without who leaves, also the host, and ends with one", async () => {
    const { code, pages } = await room("lights", ["ann", "bob", "cat"]);
    await act("ann-id", code, "start");
    await pass(60);
    await round(code, pages, [undefined, 200, 220]);
    expect(pages[1].room.phase).toBe("lit");
    await act("ann-id", code, "leave");
    await pass(100);
    expect(pages[1].room).toMatchObject({ phase: "result", people: [{ left: true }, { me: true }, {}] });
    expect(pages[0].room.phase).toBe("closed");
    await act("bob-id", code, "leave");
    await pass(100);
    expect(pages[2].room.phase).toBe("over");
    expect((await S.openLive(prisma, "cat-id", { kind: "lights" })).code).not.toBe(code);
  });

  it("stands still without anybody, wakes up again, and is gone after a while", async () => {
    const { code, pages } = await room("lights", ["ann", "bob"]);
    await act("ann-id", code, "start");
    await pass(60);
    pages.forEach((p) => p.stop());
    await pass(2 * 60_000);
    expect(vi.getTimerCount()).toBe(0);
    const n = (await S.getLive("ann-id", code, {})).game.n;
    expect(n).toBeLessThanOrEqual(5);
    expect(vi.getTimerCount()).toBe(1);
    await pass(8 * 60_000);
    expect(vi.getTimerCount()).toBe(0);
    await expect(S.getLive("ann-id", code, {})).rejects.toMatchObject({ status: 404 });
  });
});

describe("Draw and guess", () => {
  async function begun(names = ["ann", "bob", "cat"]) {
    const r = await room("draw", names);
    await Promise.all([act(r.ids[0], r.code, "start"), act(r.ids[0], r.code, "start")]);
    await pass(60);
    return { ...r, now: () => {
      const d = r.pages[0].room?.game?.drawer ?? r.pages.at(-1).room.game.drawer;
      return { drawer: r.pages[d], others: r.pages.filter((_, i) => i !== d) };
    } };
  }
  const choose = async (r, k = 0) => {
    const { drawer } = r.now();
    const { turn, choices } = drawer.room.game;
    await act(drawer.id, r.code, "choose", { turn, id: choices[k].id });
    await pass(60);
    return { turn, id: choices[k].id, name: choices[k].name, choices };
  };

  it("plays a whole game: everybody draws twice with three", async () => {
    const r = await begun();
    const drew = [];
    const offered = [];
    for (let t = 1; t <= 6; t++) {
      const { drawer, others } = r.now();
      drew.push(drawer.id);
      const { turn, id, name, choices } = await choose(r);
      expect(turn).toBe(t);
      offered.push(...choices.map((c) => c.id));
      expect(drawer.room.game).toMatchObject({ track: { name }, frame: expect.any(Array), start: expect.any(Object) });
      await act(drawer.id, r.code, "line", { turn, from: 0, points: [[1, 2], [3, 4]] });
      await pass(60);
      expect(others[0].room.line.points).toEqual([[1, 2], [3, 4]]);
      expect(await act(others[0].id, r.code, "guess", { turn, id })).toEqual({ right: true, left: 0 });
      await pass(60);
      expect(others[1].room.log).toEqual([{ i: r.pages.indexOf(others[0]), right: true }]);
      await act(others[1].id, r.code, "guess", { turn, id });
      await pass(60);
      expect(others[1].room).toMatchObject({ phase: "show", game: { track: { name }, outline: { path: expect.stringMatching(/^M/) } } });
      await pass(9000);
    }
    expect(r.pages[0].room).toMatchObject({ phase: "over", game: { table: [{ points: 52, place: 1 }, { points: 52, place: 1 }, { points: 52, place: 1 }] } });
    expect(new Set(drew).size).toBe(3);
    expect(new Set(offered).size).toBe(18);
    expect(offered).not.toContain("Melbourne");
    expect(sql).toHaveLength(2); // both taps looked, one of them started
  });

  it("tells nobody but the drawer which circuit it is", async () => {
    const r = await begun();
    const { drawer, others } = r.now();
    const { turn, id, name, choices } = await choose(r, 1);
    const wrong = IDS.find((x) => !choices.some((c) => c.id === x) && x !== "Melbourne");
    await act(drawer.id, r.code, "line", { turn, from: 0, points: [[5, 5]] });
    const said = [await act(others[0].id, r.code, "guess", { turn, id: wrong }), await act(others[0].id, r.code, "guess", { turn, id })];
    await pass(200);
    // Also for a page that was just reloaded, and one that is not in the game.
    said.push(await S.getLive(others[1].id, r.code, {}), await S.getLive("dan-id", r.code, {}));
    for (const text of [...others.flatMap((p) => p.raw), ...said.map((x) => JSON.stringify(x))]) {
      for (const c of choices) {
        expect(text).not.toContain(c.id);
        expect(text).not.toContain(c.name);
      }
      expect(text).not.toMatch(/outline|frame|"start"|choices|"track"|-id/);
    }
    expect(others[1].room.log).toEqual([{ i: expect.any(Number), id: wrong, name: `The ${wrong} Circuit` }, { i: expect.any(Number), right: true }]);
    await pass(62_000);
    expect(others[1].room.game.track.name).toBe(name);
  });

  it("sends only the new points, and nothing to the drawer", async () => {
    const r = await begun();
    const { drawer, others } = r.now();
    const { turn } = await choose(r);
    const mark = drawer.raw.length;
    const line = [];
    for (let k = 0; k < 10; k++) {
      const points = [[k, k], [k, 500]];
      await act(drawer.id, r.code, "line", { turn, from: line.length, points });
      line.push(...points);
      await pass(700);
      expect(JSON.parse(others[0].raw.at(-1)).line).toMatchObject({ from: k * 2, points });
      expect(others[0].raw.at(-1).length).toBeLessThan(220);
    }
    expect(drawer.raw).toHaveLength(mark);
    await act(drawer.id, r.code, "line", { turn, from: 3, points: [] });
    await pass(100);
    expect(others[1].room.line.points).toEqual(line.slice(0, 3));
    await expect(act(others[0].id, r.code, "line", { turn, from: 0, points: [] })).rejects.toMatchObject({ status: 403 });
    // The drawer after a reload has the line again.
    expect((await S.getLive(drawer.id, r.code, {})).line.points).toEqual(line.slice(0, 3));
  });

  it("chooses for a drawer who does not, and turns late answers away", async () => {
    const r = await begun();
    const { drawer, others } = r.now();
    const { choices, turn } = drawer.room.game;
    await pass(15_100);
    expect(drawer.room.game.track.id).toBe(choices[0].id);
    await pass(61_600);
    expect(drawer.room.phase).toBe("show");
    await expect(act(others[0].id, r.code, "guess", { turn, id: choices[0].id })).rejects.toMatchObject({ status: 409 });
    await expect(act(drawer.id, r.code, "line", { turn, from: 0, points: [[1, 1]] })).rejects.toMatchObject({ status: 409 });
    await pass(9100);
    await expect(act(others[0].id, r.code, "guess", { turn, id: choices[0].id })).rejects.toMatchObject({ status: 409 });
  });

  it("goes on when the drawer leaves, before and while drawing, and ends with one", async () => {
    const r = await begun(["ann", "bob", "cat", "dan"]);
    const first = r.now().drawer;
    await act(first.id, r.code, "leave");
    await pass(100);
    const left = r.pages.filter((p) => p !== first);
    const g = left[0].room.game;
    expect(left[0].room.phase).toBe("pick");
    const second = r.pages[g.drawer];
    expect(second).not.toBe(first);
    const { turn, choices } = second.room.game;
    await act(second.id, r.code, "choose", { turn, id: choices[2].id });
    await pass(60);
    const rest = left.filter((p) => p !== second);
    await act(rest[0].id, r.code, "guess", { turn, id: choices[2].id });
    await act(second.id, r.code, "leave");
    await pass(100);
    expect(rest[1].room).toMatchObject({ phase: "show", game: { track: { id: choices[2].id } } });
    await act(rest[0].id, r.code, "leave");
    await pass(100);
    expect(rest[1].room).toMatchObject({ phase: "over", game: { table: expect.any(Array) } });
    await act(rest[1].id, r.code, "leave");
    await expect(S.getLive(rest[1].id, r.code, {})).rejects.toMatchObject({ status: 404 });
  });

  it("does not wait for a guess from who closed the page, and forgets a deleted account", async () => {
    const r = await begun();
    const { others } = r.now();
    const { turn, id } = await choose(r);
    others[1].stop();
    await pass(41_000);
    await act(others[0].id, r.code, "guess", { turn, id });
    await pass(100);
    expect(others[0].room.phase).toBe("show");
    S.forgetLiveMember(others[1].id);
    await pass(100);
    expect(others[0].room.people[r.pages.indexOf(others[1])]).toEqual({ name: "Member", photoUrl: null, left: true });
  });
});
