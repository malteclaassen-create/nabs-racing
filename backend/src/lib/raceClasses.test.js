import { describe, it, expect } from "vitest";
import { parseRaceClasses, parseStoredClasses, matchClass, sortByClass } from "./raceClasses.js";
import {
  classifyResults,
  applyPenalties,
  getDriverResultPoints,
  stampFastestLapBonus,
} from "../services/pointsCalculator.js";

describe("the classes setting", () => {
  it("reads a typed list, fastest class first", () => {
    expect(parseRaceClasses("GTP, GT3")).toEqual({ ok: true, value: ["GTP", "GT3"] });
    expect(parseRaceClasses(["  LMP2 ", "GT3", ""])).toEqual({ ok: true, value: ["LMP2", "GT3"] });
  });

  it("an empty field is one field, a missing key leaves the race alone", () => {
    expect(parseRaceClasses("")).toEqual({ ok: true, value: null });
    expect(parseRaceClasses(null)).toEqual({ ok: true, value: null });
    expect(parseRaceClasses(undefined)).toEqual({ ok: false });
  });

  it("refuses one class, a class twice and names that are too long", () => {
    expect(parseRaceClasses("GT3").error).toMatch(/at least two/);
    expect(parseRaceClasses("GT3, gt3").error).toMatch(/twice/);
    expect(parseRaceClasses("GTP, A very long class name").error).toMatch(/at most/);
  });

  it("reads back only a real list of two or more", () => {
    expect(parseStoredClasses('["GTP","GT3"]')).toEqual(["GTP", "GT3"]);
    expect(parseStoredClasses('["GT3"]')).toBe(null);
    expect(parseStoredClasses("not json")).toBe(null);
    expect(parseStoredClasses(null)).toBe(null);
  });

  it("matches a class in the race's own spelling", () => {
    expect(matchClass("gt3", ["GTP", "GT3"])).toBe("GT3");
    expect(matchClass("LMP2", ["GTP", "GT3"])).toBe(null);
    expect(matchClass("GT3", null)).toBe(null);
  });

  it("orders rows by class, keeping the order inside a class", () => {
    const rows = [
      { id: "x", carClass: "GT3" },
      { id: "a", carClass: "GTP" },
      { id: "z", carClass: null },
      { id: "y", carClass: "GT3" },
      { id: "b", carClass: "GTP" },
    ];
    expect(sortByClass(rows, ["GTP", "GT3"]).map((r) => r.id)).toEqual(["a", "b", "x", "y", "z"]);
    expect(sortByClass(rows, null)).toBe(rows);
  });
});

// Le Mans 2026 as the results post has it: every class counts from P1.
const lemans = [
  { driverId: "gtp1", carClass: "GTP", position: 1, status: "FINISHED" },
  { driverId: "gtp2", carClass: "GTP", position: 2, status: "FINISHED" },
  { driverId: "gtpOut", carClass: "GTP", position: 3, status: "DNF" },
  { driverId: "gt31", carClass: "GT3", position: 1, status: "FINISHED" },
  { driverId: "gt32", carClass: "GT3", position: 2, status: "FINISHED" },
];

describe("a multi-class classification", () => {
  it("counts positions within each class", () => {
    const c = classifyResults(lemans);
    expect(c.get("gtp1")).toBe(1);
    expect(c.get("gtp2")).toBe(2);
    expect(c.get("gt31")).toBe(1);
    expect(c.get("gt32")).toBe(2);
    expect(c.has("gtpOut")).toBe(false);
  });

  it("reads overall finishing positions the same way", () => {
    const overall = [
      { driverId: "gtp1", carClass: "GTP", position: 1, status: "FINISHED" },
      { driverId: "gt31", carClass: "GT3", position: 2, status: "FINISHED" },
      { driverId: "gtp2", carClass: "GTP", position: 3, status: "FINISHED" },
      { driverId: "gt32", carClass: "GT3", position: 4, status: "FINISHED" },
    ];
    const c = classifyResults(overall);
    expect([c.get("gtp1"), c.get("gtp2"), c.get("gt31"), c.get("gt32")]).toEqual([1, 2, 1, 2]);
  });

  it("pays each class winner the winner's points", () => {
    const applied = applyPenalties(lemans);
    const pts = (id) => getDriverResultPoints(applied.find((r) => r.driverId === id));
    expect(pts("gtp1")).toBe(35);
    expect(pts("gt31")).toBe(35);
    expect(pts("gt32")).toBe(30);
  });

  it("moves a penalised car only among its own class", () => {
    const timed = [
      { driverId: "gtp1", carClass: "GTP", position: 1, status: "FINISHED", totalTimeMs: 100_000, penaltySeconds: 0 },
      { driverId: "gt31", carClass: "GT3", position: 2, status: "FINISHED", totalTimeMs: 101_000, penaltySeconds: 10 },
      { driverId: "gt32", carClass: "GT3", position: 3, status: "FINISHED", totalTimeMs: 105_000, penaltySeconds: 0 },
      { driverId: "gtp2", carClass: "GTP", position: 4, status: "FINISHED", totalTimeMs: 106_000, penaltySeconds: 0 },
    ];
    const c = classifyResults(timed);
    expect(c.get("gt32")).toBe(1);
    expect(c.get("gt31")).toBe(2);
    expect(c.get("gtp1")).toBe(1);
    expect(c.get("gtp2")).toBe(2);
  });

  it("leaves a race in one field exactly as it was", () => {
    const one = lemans.map(({ carClass, ...r }) => r);
    const c = classifyResults(one.filter((r) => r.driverId.startsWith("gtp")));
    expect(c.get("gtp1")).toBe(1);
    expect(c.get("gtp2")).toBe(2);
  });

  it("gives each class its own fastest lap, recorded or from the laps", () => {
    const rows = lemans.map((r) => ({ ...r, raceId: "lm", bestLapMs: { gtp1: 206_432, gtp2: 207_000, gt31: 230_000, gt32: 229_500 }[r.driverId] }));
    const derived = stampFastestLapBonus(rows, 1);
    const holders = derived.filter((r) => r.fastestLapBonus).map((r) => r.driverId).sort();
    expect(holders).toEqual(["gt32", "gtp1"]);
    const recorded = stampFastestLapBonus(rows, 1, new Map([["lm", ["gtp2", "gt31"]]]));
    expect(recorded.filter((r) => r.fastestLapBonus).map((r) => r.driverId).sort()).toEqual(["gt31", "gtp2"]);
  });
});
