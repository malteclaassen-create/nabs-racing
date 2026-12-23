import { test } from "node:test";
import assert from "node:assert/strict";
import { BOTTOM, LINES, NOTES, JUMP_MS, depthAt, diveMs, waterAt } from "./billionDive.mjs";

test("the car only ever goes down and stops exactly on its line", () => {
  for (const line of LINES) {
    let before = 0;
    for (let t = 0; t <= 1.0001; t += 0.01) {
      const d = depthAt(line.depth, t);
      assert.ok(d >= before && d <= line.depth, `${line.name} ${t}`);
      before = d;
    }
    assert.equal(depthAt(line.depth, 1), line.depth);
  }
  assert.equal(depthAt(0, 0.5), 0);
});

test("one in a nabsillion is the bottom, and no note sits on a line", () => {
  assert.equal(LINES.at(-1).depth, BOTTOM);
  for (const [at] of NOTES) assert.ok(at > 0 && at < BOTTOM && LINES.every((l) => Math.abs(l.depth - at) > 40), `${at}`);
});

test("a dive takes between a moment and five seconds, jump included", () => {
  for (const m of [0, 150, 350, 600, 850, 1000]) assert.ok(diveMs(m) >= 700 && diveMs(m) + JUMP_MS < 5000);
});

test("the water gets darker all the way down", () => {
  const light = (d) => waterAt(d).match(/\d+/g).reduce((a, b) => a + Number(b), 0);
  for (let d = 0; d < BOTTOM; d += 20) assert.ok(light(d + 20) <= light(d), `${d}`);
  assert.equal(waterAt(-50), waterAt(0));
  assert.equal(waterAt(BOTTOM + 500), waterAt(BOTTOM));
});
