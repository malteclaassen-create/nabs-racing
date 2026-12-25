import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { makeClips, makeTrack } from "../../../frontend/src/utils/roadTrack3d.mjs";
import { OUTLINES } from "./outlines.js";
import { choose } from "./roadToF1.js";

// The 3D race of Road to F1 (frontend/src/utils/roadScene3d.js): the cars are
// solid. Measured on the cars themselves, 5.6 by 2 metres, on the road.
const races = JSON.parse(readFileSync(new URL("../../../frontend/preview/road3d/races.json", import.meta.url), "utf8"));
const corners = (p) => [[1, 1], [1, -1], [-1, -1], [-1, 1]].map(([a, b]) => [p.x + p.dx * 2.8 * a - p.dz * b, p.z + p.dz * 2.8 * a + p.dx * b]);
function touching(p, q) {
  if (Math.hypot(p.x - q.x, p.z - q.z) > 6) return false;
  const a = corners(p), b = corners(q);
  return [[p.dx, p.dz], [-p.dz, p.dx], [q.dx, q.dz], [-q.dz, q.dx]].every(([x, z]) => {
    const on = (c) => c.map((k) => k[0] * x + k[1] * z);
    return Math.max(...on(a)) > Math.min(...on(b)) && Math.max(...on(b)) > Math.min(...on(a));
  });
}

describe("the 3D race", () => {
  it.each(races.map((r) => [r.circuit, r]))("is driven, not animated, at %s", (_, race) => {
    const track = makeTrack(OUTLINES[race.circuit].path, race.career.day.wet);
    let hits = 0, jerks = 0, moments = 0, fastest = 0, slowest = 0, back = 0, push = 0;
    for (let n = 0; n < 6; n++) {
      const first = choose({ ...race.career, dice: n * 7919 }, n % 3, { start: [undefined, null, 200, 280, 700][n % 5] });
      const last = choose(first, n % 2);
      // From the grid, joined halfway, and to the flag.
      for (const [half, { cars }, start] of [[0, first.film, true], [0, first.film, false], [1, last.film]]) {
        const clips = makeClips(track, cars, { half, start }).map((make) => make());
        if (!half) expect(clips).toHaveLength(start ? 2 : 1);
        const me = cars.findIndex((c) => c.me);
        for (const clip of clips) {
          expect(clip.seconds).toBeLessThan(24); // nobody is stuck
          let before = null;
          for (let t = 0; t < clip.seconds; t += 1 / 30) {
            const now = clip.at(t);
            const at = now.map((c) => track.at(c.d, c.side));
            at.forEach((p, i) => at.forEach((q, k) => k > i && touching(p, q) && hits++));
            now.forEach((c, i) => {
              fastest = Math.max(fastest, c.v * 3.6);
              slowest = Math.min(slowest, c.v);
              if (!before) return;
              back = Math.min(back, c.d - before[i].d);
              push = Math.max(push, (c.v - before[i].v) * 30);
              moments += 1;
              if ((c.v - before[i].v) * 30 < -45) jerks += 1;
            });
            before = now;
          }
        }
        // You are where the result says you are.
        const end = clips.at(-1).at(Infinity)[me];
        if (!end.stopped) expect(end.place).toBe(half ? cars[me].end : cars[me].mid);
      }
    }
    expect(hits).toBe(0);
    expect({ slowest, back }).toEqual({ slowest: 0, back: 0 });
    expect(fastest).toBeLessThan(350);
    expect(push).toBeLessThan(18); // no rockets
    expect(jerks / moments).toBeLessThan(0.002);
  }, 30000);

  const cars = Array.from({ length: 22 }, (_, i) => ({ name: `C${i}`, mid: i + 1, end: i + 1, me: i === 8 }));
  it.each([["past", { by: 8, on: 7, past: true }], ["too wide", { by: 8, on: 7, past: false }], ["shut", { by: 9, on: 8, past: false, cover: true }]])("shows a fight on every circuit: %s", (_, duel) => {
    for (const [id, { path }] of Object.entries(OUTLINES)) for (const wet of [false, true]) {
      const track = makeTrack(path, wet);
      const [make, flag] = makeClips(track, cars, { half: 1, duel });
      expect(flag).toBeTruthy();
      const clip = make();
      for (let t = 0; t <= clip.seconds; t += 1 / 15) {
        const now = clip.at(t);
        const at = now.map((c) => track.at(c.d, c.side));
        expect(at.some((p, i) => at.some((q, k) => k > i && touching(p, q))), `${id} ${wet} ${t}`).toBe(false);
        expect(Math.min(...now.map((c) => c.v))).toBeGreaterThan(3);
      }
      const end = clip.at(Infinity);
      expect(end[duel.by].d > end[duel.on].d, id).toBe(duel.past);
    }
  }, 60000);
});
