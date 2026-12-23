import { test } from "node:test";
import assert from "node:assert/strict";
import { BOTTOM, NOTES, depthAt, depthOf, diveMs, tierLines, waterAt } from "./billionDive.mjs";

test("the car only ever goes down and stops exactly on its line", () => {
  let before = 300;
  for (let t = 0; t <= 1.0001; t += 0.01) {
    const d = depthAt(300, 1300, t);
    assert.ok(d >= before && d <= 1300, `${t}`);
    before = d;
  }
  assert.equal(depthAt(300, 1300, 1), tierLines(300).at(-1).depth);
  assert.equal(depthAt(300, 300, 0.5), 300);
});

test("seven answers at their rarest reach the bottom", () => {
  assert.equal(depthOf(700), BOTTOM);
  assert.ok(NOTES.every(([at]) => at > 0 && at < BOTTOM));
});

test("a dive takes between a moment and four seconds", () => {
  for (const m of [0, 150, 350, 600, 850, 1000]) assert.ok(diveMs(m) >= 700 && diveMs(m) < 4000);
});

test("the water gets darker all the way down", () => {
  const light = (d) => waterAt(d).match(/\d+/g).reduce((a, b) => a + Number(b), 0);
  for (let d = 0; d < BOTTOM; d += 100) assert.ok(light(d + 100) <= light(d), `${d}`);
  assert.equal(waterAt(-50), waterAt(0));
  assert.equal(waterAt(BOTTOM + 500), waterAt(BOTTOM));
});
