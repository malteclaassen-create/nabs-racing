import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bestStart, startPoints, drawPoints, cleanDrawing, pathPoints, scoreDrawing } from "./skillGames.js";

const OUTLINES = JSON.parse(readFileSync(new URL("../data/circuitOutlines.json", import.meta.url), "utf8"));
const lap = (key) => pathPoints(OUTLINES[key].path);

describe("Lights Out", () => {
  it("takes the best valid start and ignores jumps and lost ones", () => {
    expect(bestStart([{ ms: 260 }, { jump: true }, { ms: 231 }, { lost: true }])).toBe(231);
    expect(bestStart([{ jump: true }])).toBe(null);
  });
  it("pays more the quicker it was, and nothing without a time", () => {
    expect([null, 180, 200, 259, 349, 900].map(startPoints)).toEqual([0, 10, 8, 5, 2, 1]);
  });
});

describe("Draw the Track", () => {
  it("gives full marks for the right shape at any size, angle, start and direction", () => {
    for (const key of ["Zandvoort", "Melbourne", "Spa"].filter((k) => OUTLINES[k])) {
      const pts = lap(key);
      const cut = Math.floor(pts.length / 3);
      const turned = [...pts.slice(cut), ...pts.slice(0, cut)].reverse().map(([x, y]) => [5 * (x * 0.6 - y * 0.8) + 40, 5 * (x * 0.8 + y * 0.6) - 7]);
      expect(scoreDrawing(turned, pts).pct, key).toBeGreaterThanOrEqual(97);
    }
  });
  it("gives little for a circle and next to nothing for a scribble", () => {
    const circle = Array.from({ length: 40 }, (_, i) => [Math.cos(i * 0.157), Math.sin(i * 0.157)]);
    const scribble = Array.from({ length: 200 }, (_, i) => [(i * 37) % 101, (i * 61) % 97]);
    expect(scoreDrawing(circle, lap("Zandvoort")).pct).toBeLessThan(50);
    expect(scoreDrawing(scribble, lap("Zandvoort")).pct).toBeLessThan(20);
  });
  it("lays the drawing over the circuit", () => {
    const pts = lap("Zandvoort");
    const { points } = scoreDrawing(pts.map(([x, y]) => [x * 9 + 100, y * 9]), pts);
    const mid = (list, i) => list.reduce((a, p) => a + p[i], 0) / list.length;
    const [, , w, h] = OUTLINES.Zandvoort.box.split(" ").map(Number);
    for (const [x, y] of points) expect(x > -5 && y > -5 && x < w + 5 && y < h + 5).toBe(true);
    expect(mid(points, 0)).toBeGreaterThan(0);
  });
  it("turns down what is not a drawing", () => {
    expect(cleanDrawing("x")).toBe(null);
    expect(cleanDrawing(Array(20).fill([1, 1]))).toBe(null);
    expect(cleanDrawing(Array(20).fill([1, null]))).toBe(null);
    expect(cleanDrawing(Array(5000).fill([1, 2]))).toBe(null);
    expect(cleanDrawing(Array.from({ length: 20 }, (_, i) => [i, i * i]))).toHaveLength(20);
  });
  it("pays by the percentage", () => {
    expect([100, 85, 84, 25, 3].map(drawPoints)).toEqual([10, 10, 8, 2, 1]);
  });
});
