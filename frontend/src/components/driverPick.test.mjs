import test from "node:test";
import assert from "node:assert/strict";
import { matchDrivers, onePerPerson, rowPlace } from "./driverPick.mjs";

const d = (id, name, personKey, seasonId, extra = {}) => ({ id, name, personKey, seasonId, ...extra });

test("one entry per person, same-named strangers stay apart", () => {
  const list = onePerPerson([d("a", "ace", "p1", "f1"), d("b", "ace", "p1", "gt"), d("c", "ace", "row:c", "gt")]);
  assert.deepEqual(list.map((x) => x.id), ["a", "c"]);
  assert.deepEqual(list[0].rows.map((x) => x.id), ["a", "b"]);
});

test("the newcomer's season wins, then a typed id", () => {
  const rows = [d("a", "ace", "p1", "f1"), d("b", "ace", "p1", "gt"), d("c", "ace", "p1", "tc", { preEnteredId: "9" })];
  assert.equal(onePerPerson(rows)[0].id, "c");
  assert.equal(onePerPerson(rows, new Set(["gt"]))[0].id, "b");
});

test("search finds names, Discord names and symbols, best first", () => {
  const list = [d("a", "Grace", "1"), d("b", "ace", "2"), d("c", "Zoë", "3", null, { discordName: "speedy" }), d("e", "✦✦", "4")];
  const ids = (t) => matchDrivers(list, t).map((x) => x.id);
  assert.deepEqual(ids("ace"), ["b", "a"]);
  assert.deepEqual(ids("zoe"), ["c"]);
  assert.deepEqual(ids("SPEED"), ["c"]);
  assert.deepEqual(ids("✦"), ["e"]);
  assert.equal(ids(" ").length, 4);
});

test("a row says its team and season", () => {
  assert.equal(rowPlace({ team: { name: "Reserve" }, seriesName: "F1 Friday", seasonName: "Season 8" }), "Reserve · F1 Friday Season 8");
});
