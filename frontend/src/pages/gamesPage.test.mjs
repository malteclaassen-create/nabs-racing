import { test } from "node:test";
import assert from "node:assert/strict";
import { billionText, lightsText, matchNames, shareText, thinned, timeLeft, withDeadline } from "./gamesPage.mjs";

const names = (list) => list.map((o) => o.name);

test("names that start with the text come first, accents do not matter", () => {
  const options = [{ id: "a", name: "Van Ek" }, { id: "b", name: "Joran" }, { id: "c", name: "Ánders" }, { id: "d", name: "Big Anton" }];
  assert.deepEqual(names(matchNames(options, "an")), ["Ánders", "Big Anton", "Van Ek", "Joran"]);
  assert.deepEqual(matchNames(options, "  "), []);
});

test("a circuit is found by its country and by its usual name", () => {
  const options = [{ id: "Interlagos", name: "Interlagos", countryName: "Brazil" }, { id: "COTA", name: "Circuit of the Americas", countryName: "United States" }];
  assert.deepEqual(names(matchNames(options, "braz")), ["Interlagos"]);
  assert.deepEqual(names(matchNames(options, "cota")), ["Circuit of the Americas"]);
});

test("the countdown never runs below zero", () => {
  assert.equal(timeLeft(5 * 3600e3 + 12 * 60e3 + 9e3), "05:12:09");
  assert.equal(timeLeft(-5), "00:00:00");
});

test("a shared result names no name", () => {
  const marks = (a, b) => ({ x: { state: a }, y: { state: b } });
  const state = { solved: true, tries: 8, guesses: [{ name: "Secret", marks: marks("miss", "near") }, { name: "Answer", correct: true, marks: marks("hit", "miss") }] };
  const text = shareText({ title: "Guess the driver", columns: ["x", "y"], state, day: "2026-12-23", url: "u" });
  assert.equal(text, "NABS Guess the driver, 23 Dec: 2/8\n⬛🟨\n🟩🟩\nu");
  assert.match(shareText({ title: "t", columns: ["x", "y"], state: { ...state, solved: false }, day: "2026-12-23", url: "u" }), /X\/8/);
});

test("Lights Out is shared with every start", () => {
  const state = { best: 231, attempts: [{ ms: 231 }, { ms: null, jump: true }, { ms: null }] };
  assert.equal(lightsText({ state, day: "2026-12-23", url: "u" }), "NABS Lights Out, 23 Dec: 231 ms\n231 · jump · lost\nu");
  assert.match(lightsText({ state: { best: null, attempts: [] }, day: "2026-12-23", url: "u" }), /no time/);
});

test("a long line is thinned and keeps both ends", () => {
  const line = Array.from({ length: 1000 }, (_, i) => [i, 0]);
  const short = thinned(line, 100);
  assert.equal(short.length, 100);
  assert.deepEqual([short[0], short.at(-1)], [line[0], line.at(-1)]);
  assert.equal(thinned(short, 400), short);
});

test("One in a Billion is shared without questions or answers", () => {
  const state = { score: 115, rounds: [{ points: 100, text: "Q", answer: "Secret" }, { points: 15 }, { points: 0 }] };
  assert.equal(billionText({ state, day: "2026-12-23", url: "u" }), "NABS One in a Billion, 23 Dec: 115 of 700, 1150 m deep\n100 · 15 · 0\nu");
});

test("a question keeps running from the moment it arrived", () => {
  assert.equal(withDeadline({ current: { leftMs: 9000 } }, 1000).current.endsAt, 10000);
  assert.deepEqual(withDeadline({ current: null }), { current: null });
  assert.equal(withDeadline(null), null);
});
