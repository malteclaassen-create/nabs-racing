import test from "node:test";
import assert from "node:assert/strict";
import { afterMove, clockText, endText, leftNow, longText, moveRows } from "./chessPage.mjs";

test("a clock reads like a chess clock", () => {
  assert.deepEqual([600_000, 59_999, 9_949, -5].map(clockText), ["10:00", "0:59", "0:09.9", "0:00.0"]);
  assert.deepEqual([200_000_000, 86_400_000, 3_600_000, 5].map(longText), ["2 days", "24 hours", "1 hour", "1 minute"]);
});

test("only the side to move loses time, and only once it runs", () => {
  const m = { ticking: true, turn: "white", clocks: { white: 5000, black: 7000 } };
  assert.deepEqual([leftNow(m, "white", 2000), leftNow(m, "black", 2000), leftNow({ ...m, ticking: false }, "white", 2000)], [3000, 7000, 5000]);
});

test("the end is told from your side", () => {
  const m = { status: "done", result: "white", reason: "resign", white: { name: "Ann" }, black: { name: "Bob", me: true } };
  assert.deepEqual(endText({ ...m, mySide: "black" }), { title: "You lost", detail: "You resigned" });
  assert.deepEqual(endText({ ...m, black: { name: "Bob" } }), { title: "Ann won", detail: "Bob resigned" });
});

test("a move is shown before the server answers", () => {
  const a = afterMove("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1", "g1f3");
  assert.deepEqual([a.last, a.san], ["g1f3", "Nf3"]);
  assert.deepEqual(moveRows(["e4", "e5", "Nf3"]).at(-1), { n: 2, white: "Nf3", black: null });
});
