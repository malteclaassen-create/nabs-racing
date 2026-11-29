import { describe, it, expect } from "vitest";
import { achievementStateFor, mergeAchievementInputs } from "./achievements.js";

// A driver signed in through their Friday row who also races on Sundays: the
// Friday series knows nothing of the Sunday race where they gained 12 places.
const friday = {
  starts: 9,
  wins: 1,
  podiums: 2,
  points: 120,
  bestComeback: 4,
  longestPointsStreak: 3,
  longestPodiumStreak: 1,
  distinctWinTracks: 1,
  winTracks: ["spa"],
};
const sunday = {
  starts: 1,
  wins: 1,
  podiums: 1,
  points: 19,
  bestComeback: 12,
  longestPointsStreak: 1,
  longestPodiumStreak: 2,
  distinctWinTracks: 1,
  winTracks: ["spa"],
};

const unlocked = (inputs, key) => achievementStateFor(inputs).find((a) => a.key === key).unlocked;

describe("mergeAchievementInputs", () => {
  it("unlocks a comeback driven in the driver's other series", () => {
    expect(unlocked(friday, "comeback-10")).toBe(false);
    expect(unlocked(mergeAchievementInputs([friday, sunday]), "comeback-10")).toBe(true);
  });

  it("adds counts up across series", () => {
    const m = mergeAchievementInputs([friday, sunday]);
    expect(m.starts).toBe(10);
    expect(m.wins).toBe(2);
    expect(m.points).toBe(139);
    expect(unlocked(m, "starts-10")).toBe(true);
  });

  it("takes the best run of any one series instead of adding runs together", () => {
    const m = mergeAchievementInputs([friday, sunday]);
    expect(m.longestPointsStreak).toBe(3);
    expect(m.longestPodiumStreak).toBe(2);
    expect(m.bestComeback).toBe(12);
  });

  it("counts a circuit won at in two series once", () => {
    const m = mergeAchievementInputs([friday, { ...sunday, winTracks: ["spa", "monza"], distinctWinTracks: 2 }]);
    expect(m.distinctWinTracks).toBe(2);
  });

  it("hands a single series back as it is", () => {
    expect(mergeAchievementInputs([friday])).toBe(friday);
    expect(mergeAchievementInputs([])).toEqual({});
  });
});
