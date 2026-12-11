import { describe, it, expect } from "vitest";
import { stampReading } from "./readingClock.js";

const car = (x, vx = 50) => ({ Pos: { X: x, Y: 0, Z: 0 }, Velocity: { X: vx, Y: 0, Z: 0 } });

// Follow one car through a list of [x, arrival] readings; returns the stamps.
function stamps(readings, vx) {
  let prev = null;
  return readings.map(([x, now]) => (prev = stampReading(prev, car(x, vx), now)).at);
}

describe("readingClock", () => {
  it("takes a steady feed's arrivals as they are", () => {
    expect(stamps([[0, 1000], [10, 1200], [20, 1400]])).toEqual([1000, 1200, 1400]);
  });

  it("spreads a bunch back over the distance the car drove", () => {
    // Taken at 1000, 1200, 1400, 1600; the last three all arrived at 1600.
    const s = stamps([[0, 1000], [10, 1600], [20, 1600], [30, 1600]]);
    expect(s).toEqual([1000, 1204, 1408, 1600]);
  });

  it("leaves room for a reading the race server dropped", () => {
    // 20 m at 50 m/s is 400ms: the missing reading's time is kept.
    expect(stamps([[0, 1000], [20, 1500]])).toEqual([1000, 1408]);
  });

  it("is never later than the arrival, and always moves forwards", () => {
    const s = stamps([[0, 1000], [100, 1050], [200, 1050]]);
    expect(s[1]).toBe(1050);
    expect(s[2]).toBe(1051);
  });

  it("falls back to the race server's pace for a car standing still", () => {
    expect(stamps([[0, 1000], [0, 1900], [0, 1900]], 0)).toEqual([1000, 1204, 1408]);
  });

  it("starts over after a long silence", () => {
    expect(stamps([[0, 1000], [500, 30000]])).toEqual([1000, 30000]);
  });
});
