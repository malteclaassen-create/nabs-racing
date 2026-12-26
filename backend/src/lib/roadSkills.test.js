import { describe, it, expect } from "vitest";
import { MOST, POINTS_A_WINTER, SKILLS, aged, beginner, explained, oddsFor, plansFor, riskFor, skillsOf, trained, typeOf } from "./roadSkills.js";
import { CALLS } from "../data/roadCalls.js";

const at = (n) => Object.fromEntries(SKILLS.map((s) => [s.key, n]));

describe("the winter training", () => {
  it("offers every way to spend the points once, and never above the top", () => {
    const plans = plansFor(beginner());
    expect(plans).toHaveLength(15);
    expect(new Set(plans.map(String)).size).toBe(15);
    for (const p of plans) expect(p.reduce((a, b) => a + b)).toBe(POINTS_A_WINTER);
    const nearly = { ...at(MOST), wet: MOST - 1 };
    expect(plansFor(nearly)).toEqual([[0, 1, 0, 0, 0]]);
    expect(trained(nearly, [0, 1, 0, 0, 0])).toEqual(at(MOST));
    expect(plansFor(at(MOST))).toEqual([]);
  });

  it("makes gambles likelier and risks smaller, and leaves the rest alone", () => {
    for (const { key } of SKILLS) {
      expect(oddsFor(at(9), 0.5, key)).toBeGreaterThan(oddsFor(at(1), 0.5, key));
      expect(riskFor(at(9), 2.5, key)).toBeLessThan(riskFor(at(1), 2.5, key));
    }
    expect(oddsFor(at(9), 0.5)).toBe(0.5);
    expect(riskFor(at(9), 0.5, "wet")).toBe(0.5);
    for (const c of CALLS) if (c.skill) expect(SKILLS.some((s) => s.key === c.skill), c.id).toBe(true);
  });

  it("puts the numbers into words", () => {
    const say = explained(0.4);
    expect(say.speed).toContain("1.3 points of Skill");
    expect(say.duels).toContain("30% more than the others, at level 10 70% less");
    expect(say.fitness).toContain("35% more often than the others, at level 10 60% less");
  });

  it("knows a career from before there was training, and what kind of driver it is", () => {
    expect(skillsOf({ me: {}, history: Array(10) })).toEqual(at(4));
    expect(typeOf(beginner())).toBe(null);
    expect(typeOf({ ...at(2), wet: 6 })).toBe("Rain specialist");
    expect(aged(at(5), 25)).toEqual(at(5));
    expect(aged(at(5), 34)).toEqual({ ...at(5), speed: 4, fitness: 4 });
  });
});
