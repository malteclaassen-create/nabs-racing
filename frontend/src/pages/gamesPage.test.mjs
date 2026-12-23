import { test } from "node:test";
import assert from "node:assert/strict";
import { matchNames, shareText, timeLeft } from "./gamesPage.mjs";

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
