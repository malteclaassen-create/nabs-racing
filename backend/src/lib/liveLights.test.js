import { describe, it, expect } from "vitest";
import { LEAD_MS, ROUNDS, advanceLights, allPressed, beginLights, lightsTable, press, roundPoints } from "./liveLights.js";

const random = (min) => min;
const out = LEAD_MS + 5000 + 600;

describe("Lights Out live, the rules", () => {
  it("gives 5, 3, 2, 1 and the same for the same time, nothing for a jump start", () => {
    expect(roundPoints([300, 200, null, 250, 400, 500])).toEqual([2, 5, 0, 3, 1, 0]);
    expect(roundPoints([200, 200, 300, undefined])).toEqual([5, 5, 2, 0]);
  });

  it("takes a time once, and only one that can be true", () => {
    const g = beginLights(3, 0, random);
    expect(() => press(g, 0, 1, 250, out + 50)).toThrow(/quicker/);
    expect(() => press(g, 0, 1, "250", out + 300)).toThrow(/not a time/);
    expect(() => press(g, 0, 2, 250, out + 300)).toThrow(/over/);
    expect(press(g, 0, 1, 250.4, out + 300)).toBe(250);
    expect(press(g, 0, 1, 150, out + 400)).toBe(250);
    expect(press(g, 1, 1, null, LEAD_MS + 2000)).toBe(null);
    expect(press(g, 2, 1, 99, out + 300)).toBe(null);
    expect(allPressed(g, [0, 1, 2])).toBe(true);
  });

  it("ranks by points, then by the best time", () => {
    const g = beginLights(3, 0, random);
    const rounds = [[200, 300, null], [310, 190, null]];
    for (let n = 0; n < ROUNDS; n++) {
      (rounds[n] || [null, null, null]).forEach((ms, i) => press(g, i, n + 1, ms, g.outAt + 1000));
      advanceLights(g, 3, g.outAt + 1000, random);
      advanceLights(g, 3, g.endsAt, random);
    }
    expect(g.phase).toBe("over");
    expect(lightsTable(g)).toEqual([
      { i: 1, points: 8, best: 190, place: 1 },
      { i: 0, points: 8, best: 200, place: 2 },
      { i: 2, points: 0, best: null, place: 3 },
    ]);
  });
});
