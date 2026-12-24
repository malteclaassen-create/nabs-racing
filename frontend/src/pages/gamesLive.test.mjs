import { test } from "node:test";
import assert from "node:assert/strict";
import { byTime, lineCursor, liveText, mergeLive, outbox, secondsLeft, withPoint } from "./gamesLive.mjs";

test("an answer only replaces what it holds, and the clock goes by the quickest one", () => {
  const a = mergeLive(null, { v: "x.1", now: 5000, phase: "lobby", people: [1], game: null }, 1200);
  const b = mergeLive(a, { v: "x.2", now: 6000, phase: "lit", game: { n: 1 } }, 2100);
  assert.deepEqual(b, { v: "x.2", now: 6000, phase: "lit", people: [1], game: { n: 1 }, offset: 3900 });
  assert.equal(mergeLive(b, { now: 7000, phase: "lit" }, 3500).offset, 3900);
  assert.equal(secondsLeft(10_000, 3900, 2100), 4);
  assert.equal(secondsLeft(10_000, 3900, 9000), 0);
});

test("a line grows by its new points, is cut back, and is gone with its turn", () => {
  const line = (from, points, cuts = 0) => ({ phase: "draw", now: 0, line: { game: 1, turn: 2, cuts, from, points } });
  let room = mergeLive(null, line(0, [[1, 1], [2, 2]]), 0);
  assert.equal(lineCursor(room), "1.2.0.2");
  room = mergeLive(room, line(2, [[3, 3]]), 0);
  room = mergeLive(room, { phase: "draw", now: 0, log: [] }, 0);
  assert.equal(room.line.points.length, 3);
  room = mergeLive(room, line(1, [[9, 9]], 1), 0);
  assert.deepEqual(room.line.points, [[1, 1], [9, 9]]);
  assert.equal(lineCursor(room), "1.2.1.2");
  room = mergeLive(room, { phase: "pick", now: 0 }, 0);
  assert.equal(lineCursor(room), undefined);
});

test("points stay on the pad, and close ones are left out", () => {
  const line = withPoint([], [10.4, -3], 3);
  assert.deepEqual(line, [[10, 0]]);
  assert.equal(withPoint(line, [12, 2], 3), line);
  assert.deepEqual(withPoint(line, [1200, 0], 3).at(-1), [1000, 0]);
  assert.equal(withPoint(line, [500, 0], 1), line);
});

test("only what is new goes out, one message at a time", () => {
  const box = outbox();
  const line = Array.from({ length: 400 }, (_, i) => [i, 0]);
  assert.equal(box.next([]), null);
  assert.equal(box.next(line).points.length, 300);
  assert.equal(box.next(line), null);
  box.sent();
  assert.deepEqual([box.next(line).from, box.next(line)], [300, null]);
  box.sent();
  assert.equal(box.next(line), null);
});

test("an undo is sent as well, also one while a message is out", () => {
  const box = outbox();
  const line = Array.from({ length: 10 }, (_, i) => [i, 0]);
  box.next(line);
  box.cut(4);
  box.sent();
  assert.deepEqual(box.next(line.slice(0, 4)), { from: 4, points: [] });
  box.sent();
  box.cut(0);
  assert.deepEqual(box.next([]), { from: 0, points: [] });
  box.sent();
  assert.equal(box.next([]), null);
});

test("what did not get through is sent again, all of it if a piece is missing", () => {
  const box = outbox();
  const line = [[1, 1], [9, 9]];
  box.next(line);
  box.sent();
  const more = [...line, [20, 20]];
  assert.equal(box.next(more).from, 2);
  box.failed(false);
  assert.deepEqual(box.next(more), { from: 2, points: [[20, 20]] });
  box.failed(true);
  assert.equal(box.next(more).from, 0);
});

test("the quickest comes first, without a time last", () => {
  assert.deepEqual(byTime([300, null, 200, null]).map((r) => r.i), [2, 0, 1, 3]);
});

test("a result as a message", () => {
  const people = [{ name: "Ann" }, { name: "Bob" }];
  assert.equal(
    liveText({ kind: "lights", people, url: "u", table: [{ i: 1, points: 9, best: 201, place: 1 }, { i: 0, points: 4, best: null, place: 2 }] }),
    "NABS Lights Out live\n1. Bob: 9 (best 201 ms)\n2. Ann: 4\nu"
  );
});
