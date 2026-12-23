import { describe, it, expect } from "vitest";
import { QUESTIONS, billionPoints, buildQuestions, drawQuestions, rarityOf } from "./billion.js";

const start = (o) => ({
  person: "a", name: "Anna", race: "r1", track: "Spa", trackName: "Spa", continent: "Europe", team: "ferrari", teamName: "Ferrari",
  season: "s1", seasonName: "Season 1", position: null, ...o,
});
// Eight winners in one season; p0 won eight times, p7 once.
const facts = Array.from({ length: 8 }, (_, d) =>
  Array.from({ length: 8 - d }, (_, i) =>
    start({ person: `p${d}`, name: `Driver ${d}`, race: `r${d}-${i}`, track: `t${i}`, trackName: `Track ${i}`, team: `team${d}`, teamName: `Team ${d}`, position: 1 })
  )
).flat();

describe("One in a Nabsillion", () => {
  it("runs the answers from the best known to the rarest", () => {
    const q = buildQuestions(facts).get("won");
    expect(q.answers).toEqual(["p0", "p1", "p2", "p3", "p4", "p5", "p6", "p7"]);
    expect(rarityOf(q.answers, "p0")).toEqual({ points: 15, name: "Obvious" });
    expect(rarityOf(q.answers, "p7")).toEqual({ points: 100, name: "One in a nabsillion" });
    expect(rarityOf(q.answers, "nobody")).toBeNull();
  });
  it("asks nothing with only a few right answers", () => {
    const bank = buildQuestions(facts);
    expect(bank.has("team:team0")).toBe(false);
    for (const q of bank.values()) expect(q.answers.length, q.text).toBeGreaterThanOrEqual(6);
  });
  it("does not count a race that was not finished as a place", () => {
    const more = facts.concat(start({ person: "x", name: "Xaver", position: null }));
    const bank = buildQuestions(more);
    expect(bank.get("won").answers).not.toContain("x");
    expect(bank.get("season:s1").answers).toContain("x");
  });
  it("counts whoever shared a team in a season as teammates, both ways", () => {
    const crew = Array.from({ length: 8 }, (_, d) => Array.from({ length: 40 }, (_, i) => start({ person: `p${d}`, name: `Driver ${d}`, race: `r${i}` }))).flat();
    const bank = buildQuestions(crew.concat(start({ person: "y", name: "Yann", season: "s2" })));
    expect(bank.get("mate:p0").answers).toHaveLength(7);
    expect(bank.get("mate:p0").answers).not.toContain("p0");
    expect(bank.get("mate:p0").answers).not.toContain("y");
  });
  it("gives ten points for all seven at their rarest and none for nothing", () => {
    expect([0, 15, 105, 350, 700].map(billionPoints)).toEqual([0, 1, 2, 5, 10]);
  });

  const bank = new Map(
    ["a", "b", "c", "d", "e"].flatMap((kind) =>
      Array.from({ length: 6 }, (_, i) => ({ key: `${kind}:${i}`, kind, about: `${kind}${i}`, type: kind === "a" ? "track" : "driver" }))
    ).map((q) => [q.key, q])
  );
  let seed = 1;
  const pick = (n) => (seed = (seed * 16807) % 2147483647) % n;
  it("draws seven different ones, two about circuits and two of a kind at most", () => {
    for (let i = 0; i < 200; i++) {
      const keys = drawQuestions(bank, new Set(["b:1"]), pick);
      expect(new Set(keys).size).toBe(QUESTIONS);
      expect(keys).not.toContain("b:1");
      const kinds = keys.map((k) => k[0]);
      expect(kinds.filter((k) => k === "a")).toHaveLength(2);
      for (const k of "abcde") expect(kinds.filter((x) => x === k).length).toBeLessThanOrEqual(2);
    }
  });
  it("keeps what the day already has when one question is gone", () => {
    const keys = drawQuestions(bank, new Set(), pick);
    const now = drawQuestions(bank, new Set(), pick, [...keys.slice(0, 6), "gone:1"]);
    expect(now).toHaveLength(QUESTIONS);
    for (const k of keys.slice(0, 6)) expect(now).toContain(k);
  });
});
