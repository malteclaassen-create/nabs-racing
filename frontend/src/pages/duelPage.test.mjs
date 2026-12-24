import test from "node:test";
import assert from "node:assert/strict";
import { duelDetail, duelNote, resultText, sidesOf } from "./duelPage.mjs";

const done = { status: "done", result: "by", scores: { by: 310, to: 245 }, by: { name: "Ann" }, to: { name: "Bob" }, mySide: null };

test("the result is told from your side", () => {
  assert.deepEqual(resultText(done), { title: "Ann won", score: "310 to 245" });
  assert.deepEqual(resultText({ ...done, mySide: "by" }), { title: "You won", score: "310 to 245" });
  assert.deepEqual(resultText({ ...done, mySide: "to" }), { title: "Ann won", score: "245 to 310" });
  assert.equal(resultText({ ...done, result: "draw" }).title, "A draw");
  assert.deepEqual(sidesOf({ mySide: "to" }), ["to", "by"]);
});

test("the lists say whose turn it is and how long there is", () => {
  const d = { status: "active", pack: "f1", leftMs: 172_800_000, mySide: "by", myTurn: true };
  assert.equal(duelDetail(d), "Your turn · 2 days left");
  assert.equal(duelDetail({ ...d, myTurn: false }), "Waiting for them · 2 days left");
  assert.equal(duelDetail({ ...d, status: "open" }), "Formula 1 · you have not played yet");
  assert.equal(duelDetail({ ...d, status: "open", mySide: null }), "Formula 1 · 2 days left");
});

test("the overview puts your own duels before the open ones", () => {
  assert.equal(duelNote({ waiting: 1, open: 3 }), "A quiz duel is waiting for you");
  assert.equal(duelNote({ waiting: 0, open: 2 }), "2 quiz duels are open to anyone");
  assert.equal(duelNote({ waiting: 0, open: 0 }), null);
  assert.equal(duelNote(undefined), null);
});
