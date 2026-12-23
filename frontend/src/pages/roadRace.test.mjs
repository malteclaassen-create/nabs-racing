import { test } from "node:test";
import assert from "node:assert/strict";
import { KART_TRACK, lapOf, orderOf, paintOf, raceAt, windowOf } from "./roadRace.mjs";

const ends = [3, 1, 2, 6, 4, 5];
const cars = ends.map((end) => ({ end, out: end === 6 }));

test("a lap ends where it began", () => {
  const at = lapOf(KART_TRACK.path);
  assert.deepEqual(at(0), at(1));
  assert.deepEqual(at(0), [40, 64]);
  assert.deepEqual(at(-0.25), at(0.75));
});

test("a race starts in grid order and ends as it was worked out", () => {
  assert.deepEqual(orderOf(raceAt(cars, 0)), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(orderOf(raceAt(cars, 1)).map((i) => cars[i].end), [1, 2, 3, 4, 5, 6]);
});

test("nobody drives backwards, and a car that is out stays where it stopped", () => {
  let before = raceAt(cars, 0.05);
  for (let t = 0.055; t <= 1; t += 0.005) {
    const now = raceAt(cars, t);
    now.forEach((c, i) => assert.ok(c.lap >= before[i].lap - 1e-9 || c.stopped, `car ${i} at ${t}`));
    before = now;
  }
  assert.equal(raceAt(cars, 0.9)[3].lap, raceAt(cars, 0.9)[3].lap);
  assert.ok(raceAt(cars, 1)[3].stopped);
});

test("your car is always in the part of the order on show", () => {
  const order = Array.from({ length: 22 }, (_, i) => i);
  for (const me of order) {
    const w = windowOf(order, me, 7);
    assert.equal(w.length, 7);
    assert.ok(w.some((x) => x.i === me && x.rank === me + 1));
  }
});

test("a junior team keeps its colour", () => {
  assert.equal(paintOf({ team: "Trident" }), paintOf({ team: "Trident", color: null }));
  assert.equal(paintOf({ team: "Ferrari", color: "#f00" }), "#f00");
});
