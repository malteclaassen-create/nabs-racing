import { describe, it, expect } from "vitest";
import { ballastFor, ballastRules, entryListLines } from "../src/lib/ballast.js";
import { DEFAULTS as LEAGUE } from "../src/lib/settings.js";

const SETTINGS = { ...LEAGUE, pointsTable: [25, 18, 15, 12, 10], fastestLapPoints: 0, fastestLapTopN: 0 };
const driver = (id, name) => ({ id, name, number: null, country: null });
const ann = driver(1, "Ann");
const bob = driver(2, "Bob");
const cat = driver(3, "Cat");

let rid = 0;
const res = (d, position) => ({
  id: ++rid,
  driverId: d.id,
  driver: d,
  teamId: null,
  team: null,
  position,
  status: "FIN",
  bestLapMs: null,
  pointsAdjust: 0,
  session: "R1",
});
const round = (n, order) => ({ id: 100 + n, round: n, name: `R${n}`, track: "t", raceCount: 1, pointsMultiplier: 1, results: order.map((d, i) => res(d, i + 1)), qualifying: [] });

// Ann wins round 1, Bob wins round 2 with Ann third: after two rounds the
// championship reads Bob 43 (18 + 25), Ann 40 (25 + 15), Cat 33 (15 + 18).
const r1 = round(1, [ann, bob, cat]);
const r2 = round(2, [bob, cat, ann]);
const r3 = { ...round(3, []), results: [] };
const races = [r1, r2, r3];
const season = (extra) => ({ id: 1, ballastMode: "STANDINGS", ballastTable: "[30, 20, 10]", restrictorTable: null, ...extra });

describe("ballast", () => {
  it("is off without a mode or a table", () => {
    expect(ballastRules(season({ ballastMode: "OFF" })).on).toBe(false);
    expect(ballastRules(season({ ballastTable: null })).on).toBe(false);
    expect(ballastFor(r3, races, SETTINGS, { season: season({ ballastMode: "OFF" }) }).drivers).toEqual([]);
  });

  it("carries nothing in the first round", () => {
    expect(ballastFor(r1, races, SETTINGS, { season: season() }).drivers).toEqual([]);
  });

  it("goes by the championship before the round", () => {
    const b = ballastFor(r3, races, SETTINGS, { season: season() });
    expect(b.basedOn).toEqual([1, 2]);
    expect(b.drivers.map((d) => [d.driver.name, d.position, d.kg])).toEqual([
      ["Bob", 1, 30],
      ["Ann", 2, 20],
      ["Cat", 3, 10],
    ]);
  });

  it("goes by the last round before this one", () => {
    const b = ballastFor(r3, races, SETTINGS, { season: season({ ballastMode: "LAST_ROUND" }) });
    expect(b.basedOn).toEqual([2]);
    expect(b.drivers.map((d) => [d.driver.name, d.kg])).toEqual([
      ["Bob", 30],
      ["Cat", 20],
      ["Ann", 10],
    ]);
    // round 2's ballast comes from round 1
    expect(ballastFor(r2, races, SETTINGS, { season: season({ ballastMode: "LAST_ROUND" }) }).drivers[0].driver.name).toBe("Ann");
  });

  it("adds a restrictor and leaves out who carries nothing", () => {
    const b = ballastFor(r3, races, SETTINGS, { season: season({ ballastTable: "[15]", restrictorTable: "[10, 5]" }) });
    expect(b.drivers.map((d) => [d.driver.name, d.kg, d.restrictor])).toEqual([
      ["Bob", 15, 10],
      ["Ann", 0, 5],
    ]);
  });

  it("counts manual points in the championship", () => {
    const b = ballastFor(r3, races, SETTINGS, { season: season(), manualPoints: [{ driverId: 3, points: 20 }] });
    expect(b.drivers[0].driver.name).toBe("Cat");
  });

  it("writes entry_list.ini lines", () => {
    const b = ballastFor(r3, races, SETTINGS, { season: season({ ballastTable: "[30]" }) });
    expect(entryListLines(b, (id) => (id === 2 ? "7656119" : null))).toBe("; Bob (GUID=7656119)\nBALLAST=30\nRESTRICTOR=0");
  });
});
