import { describe, it, expect } from "vitest";
import { LADDER, advance, beginParty, isDeserted, leaveParty, openFor, partyView, pickFor, timeUp } from "./roadParty.js";
import { SERIES } from "../data/roadToF1.js";

const FOUR = [["Ann", "aggressive"], ["Bob", "technical"], ["Cid", "consistent"], ["Dee", "aggressive"]].map(([name, style], i) => ({ name, style, number: i + 1, country: "de" }));
const count = (v) => (v.career.offers || v.career.training?.plans || v.career.day?.options || (v.career.phase === "event" && v.career.event?.options) || [1]).length;

// A whole party; `how(n, step, i)` picks, `look(w, views)` sees every step.
function play(n, seed, how, look = () => {}) {
  const w = beginParty(FOUR.slice(0, n), seed);
  for (let k = 0; w.phase !== "over" && k < 200; k++) {
    const views = w.players.map((_, i) => partyView(w, i));
    look(w, views);
    for (const i of openFor(w)) pickFor(w, i, w.step, how(count(views[i]), w.step, i));
    advance(w);
  }
  look(w, w.players.map((_, i) => partyView(w, i)));
  return w;
}

describe("Road to F1 together", () => {
  it("keeps everybody in the same races, one place and one seat each, for ten seasons", () => {
    for (let seed = 1; seed <= 16; seed++) {
      const n = 2 + (seed % 3);
      const w = play(n, seed, (m, s, i) => (seed % 4 ? s * 3 + i + seed : 0) % m, (x, views) => {
        if (x.year && x.phase !== "offers" && x.players[0].series === "f1") {
          const seats = [...x.drivers.map((d) => d.team), ...x.players.map((p) => p.team)];
          for (const t of x.teams) expect(seats.filter((s) => s === t.id).length, `${t.id} ${x.year}`).toBe(2);
        }
        if (x.run) expect(x.run.field).toHaveLength(SERIES[x.series].field);
        if (x.film) for (const v of views) {
          expect(v.career.film.cars.filter((c) => c.me)).toHaveLength(1);
          expect(v.career.film.cars.filter((c) => c.player)).toHaveLength(n - 1);
        }
        if (x.phase === "recap") {
          expect(new Set(views.map((v) => v.career.season.position)).size).toBe(n);
          for (const v of views) expect(v.career.season.table.map((r) => r.name)).toEqual(views[0].career.season.table.map((r) => r.name));
        }
      });
      expect(w.phase).toBe("over");
      for (const p of w.players) expect(p.history.map((h) => h.series)).toEqual(LADDER);
      const { result } = partyView(w, 0);
      expect(result.map((r) => r.score)).toEqual(result.map((r) => r.score).sort((a, b) => b - a));
    }
  });

  it("gives a seat two want to the better reputation, and the other one another seat", () => {
    let seen = 0;
    for (let seed = 1; seed < 60 && seen < 5; seed++) {
      const w = beginParty(FOUR, seed);
      while (w.season < 4 || w.phase !== "offers") advance(w);
      const wish = (p) => p.offers.findIndex((o) => w.players.some((x) => x !== p && x.offers.some((y) => y.team === o.team)));
      const both = w.players.map(wish);
      const team = w.players.map((p, i) => p.offers[both[i]]?.team);
      const twice = team.find((t, i) => t && team.indexOf(t) !== i);
      if (!twice) continue;
      seen += 1;
      w.players.forEach((_, i) => both[i] >= 0 && pickFor(w, i, w.step, both[i]));
      advance(w);
      expect(w.players.filter((p) => p.team === twice)).toHaveLength(1);
      expect(w.players.some((p) => p.note)).toBe(true);
    }
    expect(seen).toBe(5);
  });

  it("does not tell what the others picked or what comes next", () => {
    play(3, 5, (m, s, i) => (s + i) % m, (w, views) => {
      const text = JSON.stringify(views[0]);
      expect(text).not.toMatch(/"(dice|odds|missed|half|lose|trust|contract)":/);
      if (w.phase === "call") expect(text).not.toMatch(/"end":\d|"out":true/);
    });
  });

  it("takes a pick once and for its own step, and does not wait for somebody asleep", () => {
    const w = beginParty(FOUR.slice(0, 2), 3);
    expect(() => pickFor(w, 0, 0, 7)).toThrow(RangeError);
    expect(pickFor(w, 0, 0, 1)).toBe(true);
    expect(pickFor(w, 0, 0, 2)).toBe(false);
    expect(openFor(w)).toEqual([1]);
    timeUp(w);
    advance(w);
    expect(pickFor(w, 0, 0, 1)).toBe(false);
    timeUp(w);
    advance(w);
    expect(openFor(w)).toEqual([0]);
    pickFor(w, 1, 0, 0); // too late, but back
    expect(openFor(w)).toEqual([0, 1]);
    leaveParty(w, 1);
    expect(isDeserted(w)).toBe(false);
    leaveParty(w, 0);
    expect(isDeserted(w)).toBe(true);
  });

  it("counts the start of everybody who made one, and shows it to all", () => {
    const at = (starts) => {
      const w = beginParty(FOUR.slice(0, 3), 5);
      while (w.phase !== "raceday" || !w.day.lights) advance(w);
      expect(partyView(w, 1).career.day.cars.filter((c) => c.player)).toHaveLength(2);
      starts.forEach((ms, i) => pickFor(w, i, w.step, w.day.plans.indexOf("own"), ms));
      const value = () => w.players.map((_, i) => w.day.v[w.day.grid.findIndex((k) => w.run.field[k].p === i)]);
      advance(w);
      return { v: value(), cars: partyView(w, 0).career.film.cars.filter((c) => c.start) };
    };
    const plain = at([undefined, undefined, undefined]);
    const raced = at([200, null, undefined]);
    expect(plain.cars).toEqual([]);
    expect(raced.v[0] - plain.v[0]).toBeCloseTo(1.2);
    expect(raced.v[1] - plain.v[1]).toBeCloseTo(-1.6);
    expect(raced.v[2]).toBe(plain.v[2]);
    expect(raced.cars.map((c) => c.start.id).sort()).toEqual(["early", "great"]);
  });

  it("fits into one evening: two big races a year, the start only in the last", () => {
    const days = [];
    play(2, 9, (m, s) => s % m, (w, views) => {
      if (w.phase !== "raceday") return;
      const { day } = views[0].career;
      (days[w.season] ??= []).push(day.lights);
      if (day.lights) return;
      pickFor(w, 0, w.step, 0, 200);
      expect(w.players[0].start).toBeUndefined();
    });
    expect(days).toEqual(LADDER.map((s) => (s === "kart" ? [false] : [false, true])));
  });

  it("shows two players who fight the same fight", () => {
    let both = 0, seen = 0;
    for (let seed = 1; seed <= 60; seed++) play(2, seed, (m, s, i) => (s * 5 + i * seed) % m, (w, views) => {
      const [a, b] = views.map((v) => v.career.film);
      for (const f of [a, b]) if (f?.duel) {
        seen += 1;
        const me = f.cars.findIndex((c) => c.me);
        expect([f.duel.by, f.duel.on]).toContain(me);
        expect(Math.abs(f.cars[f.duel.by].mid - f.cars[f.duel.on].mid)).toBeLessThanOrEqual(3);
      }
      const at = a?.cars.findIndex((c) => c.player);
      if (a?.duel && b?.duel && [a.duel.by, a.duel.on].includes(at)) {
        both += 1;
        const me = a.cars.findIndex((c) => c.me);
        if ([b.duel.by, b.duel.on].includes(me)) expect(b.duel).toEqual(a.duel);
      }
    });
    expect(seen).toBeGreaterThan(20);
    expect(both).toBeGreaterThan(3);
  }, 30000);
});
