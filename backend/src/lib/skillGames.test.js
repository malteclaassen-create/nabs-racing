import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bestStart, startPoints, drawPoints, cleanDrawing, pathPoints, scoreDrawing, fitLap, startMark, padOf } from "./skillGames.js";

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
  const at = ([x, y]) => ({ x, y });
  it("gives full marks for the right shape at any size and either way round", () => {
    for (const key of ["Zandvoort", "Melbourne", "Spa"]) {
      const pts = lap(key);
      const big = pts.map(([x, y]) => [5 * x + 40, 5 * y - 7]);
      expect(scoreDrawing(big, pts, at(big[0])).pct, key).toBeGreaterThanOrEqual(98);
      expect(scoreDrawing([...big].reverse(), pts, at(big[0])).pct, key).toBeGreaterThanOrEqual(98);
    }
  });
  it("gives little for a circle, a scribble or another circuit", () => {
    const pts = lap("Zandvoort");
    const circle = Array.from({ length: 40 }, (_, i) => [Math.cos(i * 0.157), Math.sin(i * 0.157)]);
    const scribble = Array.from({ length: 200 }, (_, i) => [(i * 37) % 101, (i * 61) % 97]);
    expect(scoreDrawing(circle, pts, at(circle[0])).pct).toBeLessThan(60);
    expect(scoreDrawing(scribble, pts, at(scribble[0])).pct).toBeLessThan(40);
    expect(scoreDrawing(lap("Monza"), pts, at(lap("Monza")[0])).pct).toBeLessThan(50);
  });
  it("leaves the drawing where it was to the start line", () => {
    const pts = lap("Zandvoort");
    // Drawn past the line at a distance, and a good deal too long.
    const own = pts.map(([x, y]) => [x * 8 + 60, y * 9]);
    const line = { x: pts[0][0] * 8 + 20, y: pts[0][1] * 9 + 10 };
    const { points } = scoreDrawing(own, pts, line);
    const k = (points[0][0] - pts[0][0]) / (own[0][0] - line.x);
    expect(k).toBeGreaterThan(0);
    expect(points[0][0]).toBeCloseTo(pts[0][0] + k * 40, 0);
    expect(points[0][1]).toBeCloseTo(pts[0][1] - k * 10, 0);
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

describe("the start line", () => {
  const square = "M0,0 L10,0 L10,10 L0,10 Z";
  it("finds where a lap begins on an outline, both ways round", () => {
    const pts = lap("Zandvoort");
    const cut = Math.floor(pts.length / 4);
    const later = [...pts.slice(cut), ...pts.slice(0, cut)];
    const share = (list, n) => {
      const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const loop = [...list, list[0]];
      const at = (m) => loop.slice(1, m + 1).reduce((s, p, i) => s + d(p, loop[i]), 0);
      return at(n) / at(list.length);
    };
    const same = fitLap(later, pts);
    expect(same.match).toBeGreaterThan(0.999);
    expect(same.reversed).toBe(false);
    expect(same.start).toBeCloseTo(share(pts, cut), 1);
    const back = fitLap([later[0], ...later.slice(1).reverse()], pts);
    expect(back.reversed).toBe(true);
    expect(Math.abs(back.start - share(pts, cut))).toBeLessThan(0.02);
  });
  it("points the way the lap goes and to the outside", () => {
    expect(startMark(square)).toEqual({ x: 0, y: 0, dx: 1, dy: 0, out: -1 });
  });
  it("sits on the pad as if the circuit lay in its middle", () => {
    const pad = padOf({ path: square });
    expect(pad.start).toMatchObject({ x: 130, y: 130, dx: 1 });
    expect(pad.frame).toEqual([130, 130, 740, 740]);
  });
  it("frames the circuit and gives a drawing back where and as big as it was drawn", () => {
    for (const key of ["Spa", "Suzuka", "Barcelona"]) {
      const { k, start, frame, view } = padOf(OUTLINES[key]);
      const pts = lap(key);
      const onPad = pts.map(([x, y]) => [(x - view[0]) * k, (y - view[1]) * k]);
      for (const i of [0, 1]) {
        expect(Math.min(...onPad.map((p) => p[i]))).toBeCloseTo(frame[i], -0.5);
        expect(Math.max(...onPad.map((p) => p[i]))).toBeCloseTo(frame[i] + frame[i + 2], -0.5);
      }
      const sized = (f) => scoreDrawing(onPad.map(([x, y]) => [start.x + (x - start.x) * f, start.y + (y - start.y) * f]), pts, { ...start, k });
      const width = (own) => Math.max(...own.points.map((p) => p[0])) - Math.min(...own.points.map((p) => p[0]));
      expect(sized(1).pct, key).toBeGreaterThanOrEqual(98);
      expect(sized(1.12).pct, key).toBeGreaterThanOrEqual(98);
      expect(sized(0.5).pct, key).toBeLessThan(75);
      expect(width(sized(0.5)) / width(sized(1))).toBeCloseTo(0.5, 1);
    }
  });
  it("runs the way the circuits are raced", () => {
    // Signed area on a screen (y down): positive is clockwise.
    const turn = (key) => Math.sign(lap(key).reduce((s, p, i, a) => s + p[0] * a[(i + 1) % a.length][1] - a[(i + 1) % a.length][0] * p[1], 0));
    for (const key of ["Monza", "Spa", "Silverstone", "PaulRicard", "Zandvoort", "Barcelona"]) expect(turn(key), key).toBe(1);
    for (const key of ["Singapore", "Interlagos", "COTA", "Imola", "Baku", "YasMarina"]) expect(turn(key), key).toBe(-1);
  });
});
