import { describe, it, expect } from "vitest";
import { EVENTS } from "../data/roadEvents.js";
import { CALLS, TRACKS } from "../data/roadCalls.js";
import { CALENDAR, F1_DRIVERS, F1_TEAMS, SERIES } from "../data/roadToF1.js";
import { STARTS, begin, choose, ordinal, rankOf, scoreOf, scoreParts, viewOf } from "./roadToF1.js";

const ME = { name: "Test", number: 7, country: "de", style: "consistent" };
// A whole career; `look` sees every step.
function live(seed, pick, look = () => {}) {
  let c = begin(ME, seed);
  for (let i = 0; c.phase !== "over"; i++) {
    if (i > 600) throw new Error("this career never ends");
    look(c, viewOf(c));
    const n = c.phase === "offers" ? c.offers.length : c.phase === "training" ? viewOf(c).training.plans.length : c.phase === "event" ? c.event.options.length : c.phase === "raceday" ? c.day.plans.length : c.phase === "call" ? viewOf(c).day.options.length : 1;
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

  it("lets a start decide a place or two, never the race", () => {
    const mid = (c, start) => choose(c, 1, { start }).film.cars.find((x) => x.me).mid;
    const won = [], lost = [];
    for (let seed = 1; seed <= 25; seed++) live(seed, (n, i) => (i * 7 + seed) % n, (c) => {
      if (c.phase !== "raceday" || !c.day.lights) return;
      const plain = mid(c);
      expect(mid(c, 350)).toBe(plain);
      won.push(plain - mid(c, 180));
      lost.push(mid(c, null) - plain);
    });
    const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
    expect(Math.min(...won, ...lost)).toBeGreaterThanOrEqual(0);
    expect(mean(won)).toBeGreaterThan(0.5);
    expect(mean(won)).toBeLessThan(3);
    expect(mean(lost)).toBeLessThan(4);
    expect(STARTS.at(-1).under).toBe(Infinity);
  }, 30000);

  it("has five races a year to decide in Formula 1, and lights only in the last one", () => {
    const years = { kart: new Set(), f4: new Set(), f3: new Set(), f2: new Set(), f1: new Set() };
    for (let seed = 1; seed <= 8; seed++) {
      let days = [];
      live(seed, (n, i) => (i * 7 + seed) % n, (c, v) => {
        if (v.phase === "raceday") {
          days.push(v.day.round);
          expect(v.day.lights).toBe(v.day.last && c.series !== "kart");
          // Without lights there is no start to be good or bad at.
          if (!v.day.lights) expect(choose(c, 1, { start: 180 })).toEqual(choose(c, 1));
        }
        if (v.phase === "call") expect(v.film.lights).toBe(c.day.lights);
        if (v.phase === "recap" && v.season.rounds) {
          expect(days.at(-1)).toBe(SERIES[c.series].rounds);
          days.forEach((d, i) => i && expect(d - days[i - 1]).toBeGreaterThan(1));
          years[c.series].add(days.length);
          days = [];
        }
      });
    }
    expect(Object.values(years).map((x) => [...x])).toEqual([[1], [2], [3], [4], [5]]);
  }, 30000);

  it("goes on with a year that was begun with two big races", () => {
    let c = begin(ME, 4);
    while (c.series !== "f1" || c.phase !== "raceday") c = choose(c, 0);
    c.run.big = [c.run.rounds.length, 23];
    delete c.day.lights; // as it was stored
    expect(viewOf(c).day.lights).toBe(false);
    c = choose(choose(c, 1, { start: 200 }), 0);
    expect(viewOf(c).day).toMatchObject({ round: 24, last: true, lights: true });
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

  it("shows skill, form and fame, and what a decision did to them", () => {
    for (let seed = 1; seed <= 10; seed++) {
      let last = null;
      live(seed, (n, i) => (i * 7 + seed) % n, (c, v) => {
        const { ovr, form, fame } = v.me;
        expect(fame).toBeGreaterThanOrEqual(0);
        expect(fame).toBeLessThanOrEqual(100);
        if (v.phase === "offers") expect(form).toBe(0);
        if (v.phase === "outcome") {
          const by = (label) => v.event.change.find((x) => x.label === label)?.by ?? 0;
          expect(Math.abs(ovr - last.ovr - by("Skill"))).toBeLessThan(0.16);
          expect(form - last.form).toBeCloseTo(by("Form"), 5);
          expect(Math.abs(fame - last.fame - by("Fame"))).toBeLessThan(1.1);
        }
        last = v.me;
      });
    }
  }, 30000);

  it("judges the goal of the team, and takes the seat away after two missed in a row", () => {
    let met = 0, sacked = 0;
    for (let seed = 1; seed <= 20; seed++) {
      let two = null;
      live(seed, (n, i) => (i * 7 + seed) % n, (c, v) => {
        if (v.phase === "offers") {
          if (two && c.history.at(-1).series === "f1") {
            sacked += 1;
            expect(v.offers.some((o) => o.renewal)).toBe(false);
          }
          two = null;
        }
        if (v.phase !== "recap" || !v.season.goal) return;
        const { goal, position, mate } = v.season;
        const top = goal.text.match(/top (\d+)/);
        expect(goal.met).toBe(top ? position <= Number(top[1]) : !mate || position < mate.position);
        met += goal.met;
        two = goal.misses > 1;
      });
    }
    expect(met).toBeGreaterThan(50);
    expect(sacked).toBeGreaterThan(5);
  }, 30000);

  it("goes on with a career from before there was training", () => {
    let c = begin(ME, 4);
    while (c.series !== "f1" || c.phase !== "raceday") c = choose(c, 0);
    delete c.me.skills;
    delete c.contract.goal;
    for (const d of c.run.field) for (const k of ["dry", "rain", "climb"]) delete d[k];
    for (let i = 0; c.phase !== "offers"; i++) {
      expect(JSON.stringify(viewOf(c))).not.toMatch(/undefined|NaN|null%/);
      c = choose(c, 0);
    }
    expect(c.history.at(-1).position).toBeGreaterThan(0);
    expect(viewOf(c).skills.every((s) => s.level > 0)).toBe(true);
  });

  it("ranks a career", () => {
    const none = { races: 0, wins: 0, podiums: 0, poles: 0, points: 0, titles: 0, teamTitles: 0, juniorTitles: 0 };
    expect(rankOf(none)).toBe("The one who nearly made it");
    expect(rankOf({ ...none, races: 100 })).toBe("Formula 1 driver");
    expect(rankOf({ ...none, races: 300, wins: 50, podiums: 90 })).toBe("The best without a title");
    expect(scoreOf({ ...none, titles: 1 })).toBeGreaterThan(scoreOf({ ...none, wins: 9 }));
    expect([1, 2, 3, 11, 12, 21].map(ordinal)).toEqual(["1st", "2nd", "3rd", "11th", "12th", "21st"]);
  });

  it("shows how the score comes together", () => {
    const t = { races: 100, wins: 12, podiums: 30, poles: 9, points: 1850, titles: 2, teamTitles: 1, juniorTitles: 1 };
    const parts = scoreParts(t);
    expect(scoreOf(t)).toBe(570); // 200 + 20 + 120 + 90 + 27 + 92.5 + 10 + 10
    expect(parts.reduce((n, p) => n + p.score, 0)).toBeCloseTo(569.5);
    expect(parts.find((p) => p.label === "Race points")).toEqual({ label: "Race points", count: 1850, worth: 1, per: 20, score: 92.5 });
    live(5, () => 0, (c, v) => {
      if (v.end) expect(v.score.total).toBe(v.end.score);
      for (const s of v.skills) expect(s.more, s.label).toBeTruthy();
    });
  });

  it("stops for the big races, and the film shows the result that counted", () => {
    let days = 0;
    let before = null;
    let grid = 0;
    live(11, (n, i) => (i * 5) % n, (c, v) => {
      if (v.phase === "call") {
        expect(v.film.cars.map((x) => x.mid).sort((a, b) => a - b)).toEqual(v.film.cars.map((_, k) => k + 1));
        // Not a word yet about how it ends.
        expect(JSON.stringify(v)).not.toMatch(/"end":\d|"out":true/);
        expect(v.day.place).toBe(v.film.cars.find((x) => x.me).mid);
        grid = before.day.grid;
      } else if (v.film) {
        const round = (v.day || v.season).rounds[v.film.round - 1];
        const at = v.film.cars.findIndex((x) => x.me);
        expect(grid).toBe(at + 1);
        expect(round).toMatchObject({ grid: at + 1, place: v.film.cars[at].out ? null : v.film.cars[at].end, big: true });
        expect(v.film.cars.map((x) => x.end).sort((a, b) => a - b)).toEqual(v.film.cars.map((_, k) => k + 1));
      }
      if (v.phase === "raceday") {
        days += 1;
        expect(v.day.rounds).toHaveLength(v.day.round - 1);
        expect(v.day.options).toHaveLength(4);
      }
      if (v.season?.rounds) expect(v.season.rounds.at(-1).pos).toBe(v.season.position);
      before = v;
    });
    expect(days).toBeGreaterThan(15);
  });

  it("brings the rival along, and counts who was ahead", () => {
    const c = begin({ ...ME, rival: { name: "13bot", country: "gb" } }, 5);
    expect(viewOf(c).rival).toMatchObject({ name: "13bot", me: 0, them: 0 });
    for (let seed = 1; seed <= 12; seed++) {
      let years = 0;
      const end = live(seed, (n, i) => (i * 3 + seed) % n, (x, v) => {
        expect(x.drivers.filter((d) => d.rival).length).toBeLessThanOrEqual(1);
        if (v.phase === "recap" && v.season.rival) {
          years += 1;
          const mine = v.season.position < v.season.rival.position;
          expect(v.season.table[v.season.rival.position - 1]).toMatchObject({ name: v.rival.name, rival: true });
          expect(mine ? v.season.rival.me : v.season.rival.them).toBeGreaterThan(0);
        }
      });
      expect(years).toBeGreaterThan(3);
      expect(end.rival.me + end.rival.them).toBe(years);
    }
  });

  it("has a way out of every call in a race", () => {
    expect(new Set(CALLS.map((x) => x.id)).size).toBe(CALLS.length);
    for (const x of CALLS) for (const o of x.options) {
      expect(o.text && Number.isFinite(o.pace)).toBeTruthy();
      expect(!!o.bad && Number.isFinite(o.lose)).toBe(o.odds != null);
    }
  });

  it("tells every story sometime, where it fits, and not the same one again soon", () => {
    const circuits = new Set(CALENDAR.map((x) => x[2]));
    for (const list of Object.values(TRACKS)) for (const x of list) expect(circuits.has(x)).toBe(true);
    const told = new Set();
    let soonest = Infinity;
    for (let seed = 1; seed <= 20; seed++) {
      const had = [];
      live(seed, (n, i) => (i * 7 + seed) % n, (c, v) => {
        if (c.phase !== "call") return;
        const { id, when = {} } = CALLS.find((x) => x.id === c.day.call);
        if (when.wet != null) expect(c.day.wet).toBe(when.wet);
        if (when.kart != null) expect(c.series === "kart").toBe(when.kart);
        if (when.front != null) expect(v.day.place <= 3).toBe(when.front);
        if (when.back) expect(v.day.place).toBeGreaterThanOrEqual(12);
        for (const kind of Object.keys(TRACKS)) if (when[kind]) expect(TRACKS[kind]).toContain(v.film.circuit);
        if (had.includes(id)) soonest = Math.min(soonest, had.length - had.lastIndexOf(id));
        had.push(id);
        told.add(id);
      });
    }
    expect(CALLS.map((x) => x.id).filter((id) => !told.has(id))).toEqual([]);
    expect(soonest).toBeGreaterThan(4);
  }, 30000);
});
