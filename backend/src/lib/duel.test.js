import { describe, it, expect } from "vitest";
import { pickQuestions, settleDuel, endAfterAccept, PLAY_MS } from "./duel.js";

const NOW = 1_800_000_000_000;
const all = (points) => Array.from({ length: 5 }, (_, i) => ({ key: `q${i}`, id: "x", points }));
const duel = (d) => ({ status: "active", toId: "bob", byRounds: [], toRounds: [], endsAt: NOW + 1000, ...d });
const question = (key, i) => [key, { key, kind: `kind${i % 6}`, type: i % 4 ? "driver" : "track", about: `${key}`, answers: [] }];

describe("the questions of a duel", () => {
  const ours = Array.from({ length: 20 }, (_, i) => question(`n${i}`, i));
  const f1 = Array.from({ length: 20 }, (_, i) => question(`f1:${i}`, i));

  it("are five different ones, and never one to avoid", () => {
    const avoid = ours.slice(0, 12).map(([k]) => k);
    for (let i = 0; i < 30; i++) {
      const keys = pickQuestions(new Map(ours), { avoid, used: ["n12", "n13"] }, (n) => (i * 7) % n);
      expect(new Set(keys).size).toBe(5);
      expect(keys.some((k) => avoid.includes(k))).toBe(false);
    }
    expect(pickQuestions(new Map(ours), { avoid: ours.slice(0, 17).map(([k]) => k) }, () => 0)).toHaveLength(3);
  });

  it("take turns between the league and Formula 1 in a mixed one", () => {
    const keys = pickQuestions(new Map([...ours, ...f1]), { mixed: true }, () => 0);
    expect(keys.map((k) => k.startsWith("f1:"))).toEqual([true, false, true, false, true]);
  });
});

describe("the end of a duel", () => {
  it("comes when both are through, with the higher total or a draw", () => {
    expect(settleDuel(duel({ byRounds: all(60), toRounds: all(35) }), NOW)).toMatchObject({ status: "done", result: "by" });
    expect(settleDuel(duel({ byRounds: all(15), toRounds: all(35) }), NOW)).toMatchObject({ result: "to" });
    expect(settleDuel(duel({ byRounds: all(35), toRounds: all(35) }), NOW)).toMatchObject({ result: "draw" });
    const open = duel({ byRounds: all(60), toRounds: [...all(35).slice(1), { key: "q", at: NOW - 5000, wrong: [] }] });
    expect(settleDuel(open, NOW)).toBe(open);
    expect(settleDuel(open, NOW + 30_000)).toMatchObject({ status: "done", result: "by" });
  });

  it("comes with the time, and an offer nobody took is nothing", () => {
    const late = NOW + 2000;
    expect(settleDuel(duel({ byRounds: all(15) }), late)).toMatchObject({ status: "done", result: "by" });
    expect(settleDuel(duel({}), late)).toBeNull();
    expect(settleDuel(duel({ status: "open", byRounds: all(100) }), late)).toBeNull();
  });

  it("is three days after the challenge, or after the answer when nobody has played", () => {
    expect(endAfterAccept(duel({ status: "open", byRounds: all(15) }), NOW)).toBe(NOW + 1000);
    expect(endAfterAccept(duel({ status: "open" }), NOW)).toBe(NOW + PLAY_MS);
    expect(endAfterAccept(duel({ status: "open", toId: null, byRounds: all(15) }), NOW)).toBe(NOW + PLAY_MS);
  });
});
