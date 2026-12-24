import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { CLIP_S, makeClip, makeField, makeTrack } from "../../../frontend/src/utils/roadTrack3d.mjs";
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
  it.each(races.map((r) => [r.circuit, r]))("never puts one car inside another at %s", (_, race) => {
    const track = makeTrack(OUTLINES[race.circuit].path);
    let hits = 0, back = 0, late = 0, films = 0, held = 0;
    for (let n = 0; n < 6; n++) {
      const first = choose({ ...race.career, dice: n * 7919 }, n % 3);
      const last = choose(first, n % 2);
      for (const [half, film] of [[0, first.film], [1, last.film]]) {
        const clip = makeClip(track, film.cars, { half, launch: (n % 5) - 2, late: n % 2 ? 0.4 : 0 });
        const field = makeField(track, clip, film.cars.length);
        // A quick computer and a slow phone.
        const dt = n % 2 ? 1 / 20 : 1 / 60;
        let before = null, now;
        for (let t = 0; t < CLIP_S[half]; t += dt) {
          now = field.step(t, before ? dt : 0);
          const at = field.cars.map((c) => track.at(c.d, c.side));
          at.forEach((p, i) => at.forEach((q, k) => k > i && touching(p, q) && hits++));
          if (before) field.cars.forEach((c, i) => (back = Math.min(back, c.d - before[i])));
          before = field.cars.map((c) => c.d);
        }
        // And it still ends in the order of the result, or very nearly.
        const order = (of) => field.cars.map((_, i) => i).filter((i) => !now[i].stopped).sort(of);
        const seen = order((a, b) => field.cars[b].d - field.cars[a].d);
        const meant = order((a, b) => now[a].place - now[b].place);
        const me = film.cars.findIndex((c) => c.me);
        if (!now[me].stopped) held = Math.max(held, now[me].d - field.cars[me].d);
        late += seen.filter((i, k) => meant[k] !== i).length;
        films += 1;
      }
    }
    expect(hits).toBe(0);
    expect(back).toBeGreaterThanOrEqual(0);
    // Held up behind somebody, but never stuck there.
    expect(held).toBeLessThan(40);
    expect(late / films).toBeLessThan(3);
  });
});
