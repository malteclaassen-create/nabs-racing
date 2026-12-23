import { describe, it, expect } from "vitest";
import { f1Pools, mixedPools, teamKeyOf } from "./f1Pack.js";

const f1 = f1Pools();
const driver = (id) => f1.driver.find(`f1:${id}`);

describe("the Formula 1 pack", () => {
  it("knows the numbers of real careers", () => {
    expect(driver("michael-schumacher")).toMatchObject({ wins: 91, titles: 7, country: "de", lastSeason: 2012 });
    expect(f1.driver.pool.every((d) => d.lastSeason >= 2000 && d.country && d.team)).toBe(true);
    expect(f1.driver.answers.length).toBeGreaterThan(60);
  });

  it("compares two drivers", () => {
    const m = f1.driver.compare(driver("rubens-barrichello"), driver("michael-schumacher"));
    expect(m).toMatchObject({ team: { state: "miss" }, country: { state: "miss" }, lastSeason: { state: "near", dir: "up" }, wins: { dir: "up" }, titles: { dir: "up" } });
  });

  it("asks questions with right answers and marks all of them as its own", () => {
    for (const [key, q] of f1.billion.bank) {
      expect(key.startsWith("f1:") && q.key === key).toBe(true);
      expect(q.text).not.toContain("NABS");
      expect(q.answers.every((id) => f1.billion.find(q.type, id))).toBe(true);
    }
    const monza = f1.billion.bank.get("f1:wonTrack:f1:monza");
    expect(monza.answers).toContain("f1:pierre-gasly");
    expect(monza.answers).not.toContain("f1:mark-webber");
  });

  it("mixes the league in, and finds everybody as one and the same", () => {
    const ann = { id: "a", name: "Ann", country: "de", team: "Red Bull Racing", teamKey: "x", teamKeys: ["Red Bull Racing"], starts: 20, wins: 2 };
    const nabs = { driver: { pool: [ann], find: (id) => (id === "a" ? ann : undefined) }, billion: { bank: new Map([["won", { key: "won" }]]), find: () => ann } };
    const { driver: d, billion } = mixedPools(nabs, [ann]);
    expect(d.answers[0]).toBe(d.find("a"));
    expect(d.compare(d.find("a"), d.find("f1:mark-webber"))).toMatchObject({ league: { state: "miss" }, team: { state: "hit" } });
    expect(d.find("nobody")).toBeUndefined();
    expect(billion.bank.get("won").league).toBe("NABS");
    expect(teamKeyOf("Haas F1 Team")).toBe(teamKeyOf("Haas"));
  });
});
