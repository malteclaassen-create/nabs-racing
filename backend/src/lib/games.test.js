import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  dayOf, weekStart, nextPuzzleAt, pointsFor, compareDrivers, compareTracks, partialPath, streakOf, rankPlays, continentOf,
} from "./games.js";
import { pathPoints } from "./skillGames.js";
import { CIRCUITS } from "../../../frontend/src/data/circuits.js";

describe("days", () => {
  it("turns over at midnight in Germany, summer and winter", () => {
    expect(dayOf(new Date("2026-12-23T22:59:00Z"))).toBe("2026-12-23");
    expect(dayOf(new Date("2026-12-23T23:00:00Z"))).toBe("2026-12-24");
    expect(dayOf(new Date("2026-07-01T22:00:00Z"))).toBe("2026-07-02");
  });
  it("knows the next midnight, also when the clocks change", () => {
    expect(nextPuzzleAt(new Date("2026-12-23T10:00:00Z")).toISOString()).toBe("2026-12-23T23:00:00.000Z");
    expect(nextPuzzleAt(new Date("2026-07-01T10:00:00Z")).toISOString()).toBe("2026-07-01T22:00:00.000Z");
    expect(nextPuzzleAt(new Date("2026-03-29T10:00:00Z")).toISOString()).toBe("2026-03-29T22:00:00.000Z");
    expect(nextPuzzleAt(new Date("2026-10-25T10:00:00Z")).toISOString()).toBe("2026-10-25T23:00:00.000Z");
  });
  it("starts the week on Monday", () => {
    expect(weekStart("2026-12-21")).toBe("2026-12-21");
    expect(weekStart("2026-12-27")).toBe("2026-12-21");
    expect(weekStart("2027-01-01")).toBe("2026-12-28");
  });
});

describe("comparing", () => {
  const answer = { teamKey: "audi", teamKeys: ["audi", "bmw"], country: "de", rating: 80, starts: 40, wins: 2 };
  it("marks teams, numbers and the way to go", () => {
    const m = compareDrivers({ teamKey: "bmw", teamKeys: ["bmw"], country: "nl", rating: 77, starts: 60, wins: 2 }, answer);
    expect(m.team.state).toBe("near");
    expect(m.country.state).toBe("miss");
    expect(m.rating).toEqual({ state: "near", dir: "up" });
    expect(m.starts).toEqual({ state: "miss", dir: "down" });
    expect(m.wins).toEqual({ state: "hit", dir: null });
  });
  it("does not call two unknown countries the same", () => {
    expect(compareDrivers({ ...answer, country: null }, { ...answer, country: null }).country.state).toBe("miss");
  });
  it("compares circuits by country, continent and races", () => {
    const m = compareTracks({ country: "it", races: 7 }, { country: "be", races: 6 });
    expect([m.country.state, m.continent.state, m.races.state, m.races.dir]).toEqual(["miss", "hit", "near", "down"]);
  });
  it("knows the continent of every circuit", () => {
    for (const [key, c] of Object.entries(CIRCUITS)) expect(continentOf(c.country), key).toBeTruthy();
  });
});

describe("the outline", () => {
  it("cuts the lap by length and closes it at the end", () => {
    const square = "M0,0 L10,0 L10,10 L0,10 Z";
    expect(partialPath(square, 0.25)).toBe("M0,0 L10,0");
    expect(partialPath(square, 0.375)).toBe("M0,0 L10,0 L10,5");
    expect(partialPath(square, 1)).toBe(square);
  });
  it("uses the same circuits as the site (else run scripts/export-circuit-outlines.mjs)", () => {
    const ours = JSON.parse(readFileSync(new URL("../data/circuitOutlines.json", import.meta.url), "utf8"));
    expect(Object.keys(ours)).toEqual(Object.keys(CIRCUITS));
    // Begun somewhere else, but the same corners.
    const corners = (path) => new Set(pathPoints(path).map(String));
    for (const [key, c] of Object.entries(CIRCUITS)) {
      const own = corners(ours[key].path);
      expect(ours[key].box, key).toBe(c.box);
      expect([...corners(c.path)].filter((p) => !own.has(p)), key).toEqual([]);
      expect(own.size - corners(c.path).size, key).toBeLessThanOrEqual(1);
    }
  });
});

describe("the table", () => {
  it("pays less for every further guess and nothing for a miss", () => {
    expect([1, 2, 8].map((n) => pointsFor(true, n))).toEqual([10, 8, 1]);
    expect(pointsFor(false, 8)).toBe(0);
  });
  it("counts a streak that is still alive", () => {
    const days = new Set(["2026-12-20", "2026-12-21", "2026-12-22"]);
    expect(streakOf(days, "2026-12-22")).toBe(3);
    expect(streakOf(days, "2026-12-23")).toBe(3);
    expect(streakOf(days, "2026-12-24")).toBe(0);
  });
  it("ranks the week, shares level places and keeps older days for the streak", () => {
    const p = (discordId, day, solved, guesses) => ({ discordId, day, solved, guesses, points: pointsFor(solved, guesses) });
    const plays = [
      p("a", "2026-12-20", true, 1), p("a", "2026-12-21", true, 2),
      p("b", "2026-12-21", true, 2), p("c", "2026-12-21", false, 8), p("d", "2026-12-20", true, 1),
    ];
    const week = rankPlays(plays, "2026-12-21", "2026-12-21");
    expect(week.map((r) => [r.discordId, r.position, r.points, r.streak])).toEqual([["a", 1, 8, 2], ["b", 1, 8, 1], ["c", 3, 0, 1]]);
    expect(rankPlays(plays, "2026-12-21")[0]).toMatchObject({ discordId: "a", points: 18, solved: 2 });
  });
});
