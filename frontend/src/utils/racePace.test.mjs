import { test } from "node:test";
import assert from "node:assert/strict";
import { sortDrivers, ranks, fmtPct, fmtGapS, MIN_ROUNDS } from "./racePace.mjs";
import data from "../data/racePace.json" with { type: "json" };

const list = [
  { name: "b", rounds: 10, gap: 0.5, season: { 6: { gap: 0.4, n: 4 }, 7: null, 8: null } },
  { name: "a", rounds: 2, gap: 0.1, season: { 6: null, 7: { gap: 0.1, n: 2 }, 8: null } },
  { name: "c", rounds: 5, gap: 1.2, season: { 6: { gap: 0.9, n: 5 }, 7: null, 8: null } },
];

test("sorts either way and keeps blanks last", () => {
  assert.deepEqual(sortDrivers(list, "gap").map((d) => d.name), ["a", "b", "c"]);
  assert.deepEqual(sortDrivers(list, "gap", "desc").map((d) => d.name), ["c", "b", "a"]);
  assert.deepEqual(sortDrivers(list, "s6").map((d) => d.name), ["b", "c", "a"]);
  assert.deepEqual(sortDrivers(list, "s6", "desc").map((d) => d.name), ["c", "b", "a"]);
  assert.deepEqual(sortDrivers(list, "name").map((d) => d.name), ["a", "b", "c"]);
});

test("only drivers with enough rounds get a rank", () => {
  const r = ranks(list);
  assert.equal(r.get("a"), undefined);
  assert.equal(r.get("b"), 1);
  assert.equal(r.get("c"), 2);
});

test("formats", () => {
  assert.equal(fmtPct(0.5), "0.50%");
  assert.equal(fmtPct(null), "–");
  assert.equal(fmtGapS(0), "0.000");
  assert.equal(fmtGapS(413), "+0.413");
});

test("the shipped data holds together", () => {
  assert.equal(data.races.length, 36);
  const ranked = data.drivers.filter((d) => d.rounds >= MIN_ROUNDS);
  assert.ok(ranked.length > 50);
  for (const d of data.drivers) {
    assert.equal(d.list.length, d.rounds, d.name);
    // A gap is never below the fastest pace of its race.
    for (const x of d.list) assert.ok(x.gap >= 0 && x.gapMs >= 0, `${d.name} S${x.s} R${x.r}`);
    // Every round's fastest driver has a 0 gap there.
    assert.equal(d.list.filter((x) => x.gap === 0).length, d.fastest, d.name);
  }
  for (const r of data.races) {
    const zero = data.drivers.filter((d) => d.list.some((x) => x.s === r.s && x.r === r.r && x.gap === 0));
    // Exactly one league driver holds the fastest pace, unless a guest did.
    assert.ok(zero.length <= 1, `S${r.s} R${r.r}`);
    if (zero.length) assert.equal(zero[0].name, r.paceBy, `S${r.s} R${r.r}`);
  }
});
