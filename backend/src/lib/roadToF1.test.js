import { describe, it, expect } from "vitest";
import { EVENTS } from "../data/roadEvents.js";
import { F1_DRIVERS, F1_TEAMS } from "../data/roadToF1.js";
import { begin, choose, ordinal, rankOf, scoreOf, viewOf } from "./roadToF1.js";

const ME = { name: "Test", number: 7, country: "de", style: "consistent" };
// A whole career; `look` sees every step.
function live(seed, pick, look = () => {}) {
  let c = begin(ME, seed);
  for (let i = 0; c.phase !== "over"; i++) {
    if (i > 300) throw new Error("this career never ends");
    look(c, viewOf(c));
    const n = c.phase === "offers" ? c.offers.length : c.phase === "event" ? c.event.options.length : 1;
    c = choose(c, pick(n, i));
  }
  look(c, viewOf(c));
  return c;
}
const seats = (c) => c.teams.map((t) => c.drivers.filter((d) => d.team === t.id).length + (c.series === "f1" && c.team === t.id ? 1 : 0));

describe("Road to F1", () => {
  it("starts with a full grid", () => {
    for (const t of F1_TEAMS) expect(F1_DRIVERS.filter((d) => d[3] === t.id)).toHaveLength(2);
  });

  it("keeps two drivers per team and every number whole, whatever is chosen", () => {
    for (let seed = 1; seed <= 25; seed++) {
      live(seed, (n, i) => (i * 7 + seed) % n, (c, v) => {
        expect(seats(c).every((n) => n === 2)).toBe(true);
        expect(new Set(c.drivers.map((d) => d.name)).size).toBe(22 - (c.series === "f1" ? 1 : 0));
        expect(JSON.stringify(v)).not.toMatch(/undefined|NaN|\{(mate|rival|team)\}/);
        if (v.offers) expect(v.offers.length).toBeGreaterThan(0);
        if (v.season?.rounds) expect(v.season.points).toBe(v.season.table.find((d) => d.me).points);
      });
    }
  }, 30000);

  it("goes on the same from the same dice, and leaves the old career alone", () => {
    const c = begin(ME, 42);
    const before = JSON.stringify(c);
    expect(choose(c, 1)).toEqual(choose(JSON.parse(before), 1));
    expect(JSON.stringify(c)).toBe(before);
    expect(() => choose(c, 3)).toThrow(RangeError);
    expect(() => choose(c, "constructor")).toThrow(RangeError);
  });

  it("does not show the dice or how good anybody can get", () => {
    const text = JSON.stringify(viewOf(begin(ME, 3)));
    expect(text).not.toMatch(/"dice"|"best":9|"grow"|"odds"/);
  });

  it("ends every story of every event", () => {
    expect(new Set(EVENTS.map((e) => e.id)).size).toBe(EVENTS.length);
    for (const e of EVENTS) {
      expect(e.options.length).toBeGreaterThan(1);
      for (const o of e.options) {
        expect(o.then.text).toBeTruthy();
        expect(!!o.else).toBe(o.odds != null);
      }
    }
  });

  it("ranks a career", () => {
    const none = { races: 0, wins: 0, podiums: 0, poles: 0, points: 0, titles: 0, teamTitles: 0, juniorTitles: 0 };
    expect(rankOf(none)).toBe("The one who nearly made it");
    expect(rankOf({ ...none, races: 100 })).toBe("Formula 1 driver");
    expect(rankOf({ ...none, races: 300, wins: 50, podiums: 90 })).toBe("The best without a title");
    expect(scoreOf({ ...none, titles: 1 })).toBeGreaterThan(scoreOf({ ...none, wins: 9 }));
    expect([1, 2, 3, 11, 12, 21].map(ordinal)).toEqual(["1st", "2nd", "3rd", "11th", "12th", "21st"]);
  });
});
