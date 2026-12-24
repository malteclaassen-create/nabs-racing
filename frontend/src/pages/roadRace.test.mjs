import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { KART_TRACK, cabinetOf, lapOf, logoOf, orderOf, paintOf, raceAt, windowOf } from "./roadRace.mjs";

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
  // Full fields in many orders, the last four of each out.
  for (let k = 1; k <= 60; k++) {
    const order = Array.from({ length: 22 }, (_, i) => i + 1).sort((a, b) => Math.sin(a * k * 7.3) - Math.sin(b * k * 7.3));
    const field = order.map((end, i) => ({ mid: order[(i + 5) % 22], end, out: end > 18 }));
    assert.deepEqual(orderOf(raceAt(field, 0.5)).map((i) => field[i].mid), order.map((_, i) => i + 1));
    // The first half does not know how it ends.
    const open = raceAt(field.map(({ mid }) => ({ mid })), 0.5);
    raceAt(field, 0.5).forEach((c, i) => assert.ok(Math.abs(c.lap - open[i].lap) < 1e-9));
    let before = raceAt(field, 0);
    for (let t = 0.005; t <= 1; t += 0.005) {
      const now = raceAt(field, t);
      now.forEach((c, i) => {
        assert.ok(c.lap >= before[i].lap - 1e-9, `race ${k}, car ${i} at ${t}`);
        if (before[i].stopped) assert.equal(c.lap, before[i].lap);
      });
      before = now;
    }
    assert.deepEqual(before.map((c) => c.stopped), field.map((c) => c.out));
  }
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

test("every logo is there, and a junior team has the one of its big sister", () => {
  assert.equal(logoOf("Prema F3"), logoOf("Prema"));
  assert.equal(logoOf("Jenzer"), null);
  for (const t of ["Mercedes", "Ferrari", "Red Bull", "McLaren", "Racing Bulls", "Alpine", "Haas", "Audi", "Williams", "Aston Martin", "Cadillac", "Prema", "ART", "Campos", "DAMS", "Rodin", "MP Motorsport", "Van Amersfoort F4", "Trident"])
    assert.ok(existsSync(new URL(`../../public${logoOf(t)}`, import.meta.url)), t);
});

test("the cabinet keeps a driver's titles and the team's apart", () => {
  const { shelves, firsts } = cabinetOf([
    { year: 2030, series: "f2", title: true },
    { year: 2031, series: "f1", teamTitle: true, firstPodium: "Monaco" },
    { year: 2032, series: "f1", title: true, teamTitle: true, firstWin: "Italy" },
  ]);
  assert.deepEqual([shelves.driver.length, shelves.team.length, shelves.junior.length], [1, 2, 1]);
  assert.deepEqual(firsts, [{ label: "First podium", race: "Monaco", year: 2031 }, { label: "First win", race: "Italy", year: 2032 }]);
});
