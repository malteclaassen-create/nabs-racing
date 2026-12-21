import { describe, it, expect } from "vitest";
import { makeRng, hashString } from "./rng.js";
import { wordle, markGuess, ANSWERS } from "./wordle.js";
import { trivia, buildQuestions, answerPoints, TIME_LIMIT_MS } from "./trivia.js";
import { guessTrack } from "./guessTrack.js";
import { guessDriver } from "./guessDriver.js";
import { parseKey, dailyKey, duelResult } from "./index.js";

// A small league: one season, four rounds, eight drivers on four teams.
function fakeData() {
  const season = { id: "s1", number: 7, name: "Season 7", isActive: true, complete: true, champion: { driverId: "d1", name: "Alpha" }, rounds: 4 };
  const teams = new Map(
    ["red", "blue", "green", "gold"].map((t, i) => [t, { id: t, name: `Team ${t}`, color: "#ff0000", tier: 1 + (i % 2), seasonId: "s1" }])
  );
  const names = ["Alpha", "Bravo", "Charlie", "Delta", "Echo", "Foxtrot", "Golf", "Hotel"];
  const drivers = new Map(
    names.map((n, i) => [`d${i + 1}`, { id: `d${i + 1}`, name: n, seasonId: "s1", teamId: [...teams.keys()][i % 4], tier: 1, number: i + 10, country: "de" }])
  );
  const tracks = [
    { key: "Monza", name: "Autodromo di Monza", country: "it", countryName: "Italy", path: "M0,0 L1,1", box: "0 0 1 1", types: ["Power"], facts: { km: 5.793, turns: 11, opened: 1922, corners: ["Parabolica"] } },
    { key: "Spa", name: "Spa-Francorchamps", country: "be", countryName: "Belgium", path: "M0,0 L1,1", box: "0 0 1 1", types: ["High-speed"], facts: { km: 7.004, corners: ["Eau Rouge"] } },
    { key: "Imola", name: "Imola", country: "it", countryName: "Italy", path: "M0,0 L1,1", box: "0 0 1 1", types: [], facts: {} },
    { key: "Suzuka", name: "Suzuka", country: "jp", countryName: "Japan", path: "M0,0 L1,1", box: "0 0 1 1", types: [], facts: { corners: ["130R"] } },
    { key: "Bahrain", name: "Sakhir", country: "bh", countryName: "Bahrain", path: "M0,0 L1,1", box: "0 0 1 1", types: [], facts: {} },
  ];
  const rounds = ["Monza", "Spa", "Imola", "Suzuka"].map((key, i) => ({
    id: `r${i + 1}`,
    seasonId: "s1",
    seasonNumber: 7,
    seasonName: "Season 7",
    number: i + 1,
    track: key,
    key,
    results: names.map((_, j) => ({
      driverId: `d${((j + i) % 8) + 1}`,
      position: j + 1,
      status: "FINISHED",
      grid: ((j + 1) % 8) + 1,
      bestLapMs: 80000 + j * 100,
    })),
  }));
  for (const t of tracks) t.raced = rounds.filter((r) => r.key === t.key).map((r) => ({ seasonNumber: 7, seasonName: "Season 7", number: r.number, winnerId: r.results[0].driverId }));
  const cards = names.map((n, i) => ({ driverId: `d${i + 1}`, name: n, tier: 1, starts: 4, ratings: { overall: 70 + i, pac: 71, rac: 72, aha: 73, exp: 74 }, team: teams.get([...teams.keys()][i % 4]) }));
  return { seriesName: "NABS", seasons: [season], activeSeason: season, drivers, teams, rounds, cards, tracks };
}

describe("rng", () => {
  it("is the same for the same seed and differs between seeds", () => {
    const a = makeRng("x");
    const b = makeRng("x");
    expect([a.next(), a.next(), a.next()]).toEqual([b.next(), b.next(), b.next()]);
    expect(hashString("daily:2026-12-21")).not.toBe(hashString("daily:2026-12-22"));
    expect(makeRng("y").shuffle([1, 2, 3, 4, 5]).sort()).toEqual([1, 2, 3, 4, 5]);
  });
});

describe("wordle", () => {
  it("has only five-letter answers, no repeats", () => {
    expect(ANSWERS.length).toBeGreaterThan(100);
    for (const w of ANSWERS) expect(w).toMatch(/^[a-z]{5}$/);
    expect(new Set(ANSWERS).size).toBe(ANSWERS.length);
  });

  it("marks greens, yellows and greys, a repeated letter only as often as the answer has it", () => {
    expect(markGuess("brake", "brake")).toBe("ggggg");
    expect(markGuess("speed", "spins")).toBe("ggbbb");
    expect(markGuess("eerie", "theme")).toBe("ybbbg"); // two e's left to place, one is yellow
    expect(markGuess("lever", "eerie")).toBe("bgbyy");
  });

  it("takes real words and refuses the rest", () => {
    const p = { answer: "brake" };
    expect(wordle.checkMove(p, [], { guess: "Crash" })).toEqual({ guess: "crash" });
    expect(() => wordle.checkMove(p, [], { guess: "qzxqz" })).toThrow(/word list/);
    expect(() => wordle.checkMove(p, [], { guess: "car" })).toThrow(/Five/);
  });

  it("scores by how few guesses it took and shows the word once it is over", () => {
    const p = { answer: "brake" };
    const one = wordle.state(p, [{ guess: "crash" }, { guess: "brake" }]);
    expect(one).toMatchObject({ done: true, won: true, score: 500 });
    expect(one.view.answer).toBe("brake");
    const going = wordle.state(p, [{ guess: "crash" }]);
    expect(going.done).toBe(false);
    expect(going.view.answer).toBeUndefined();
    const lost = wordle.state(p, Array(6).fill({ guess: "crash" }));
    expect(lost).toMatchObject({ done: true, won: false, score: 0 });
  });
});

describe("trivia", () => {
  it("builds ten distinct questions with four options and the answer among them", () => {
    const qs = buildQuestions("daily:2026-12-21", fakeData());
    expect(qs).toHaveLength(10);
    expect(new Set(qs.map((q) => q.text)).size).toBe(10);
    for (const q of qs) {
      expect(q.options).toHaveLength(4);
      expect(new Set(q.options).size).toBe(4);
      expect(q.answer).toBeGreaterThanOrEqual(0);
      expect(q.answer).toBeLessThan(4);
    }
  });

  it("is the same quiz for the same seed", () => {
    expect(buildQuestions("duel:abcdef", fakeData())).toEqual(buildQuestions("duel:abcdef", fakeData()));
  });

  it("asks right: the winner of a round really won it", () => {
    const data = fakeData();
    for (let i = 0; i < 20; i++) {
      for (const q of buildQuestions(`practice:seed${i}`, data)) {
        const m = q.text.match(/^Who won Round (\d+) of Season 7/);
        if (!m) continue;
        const round = data.rounds.find((r) => r.number === Number(m[1]));
        expect(q.options[q.answer]).toBe(data.drivers.get(round.results[0].driverId).name);
      }
    }
  });

  it("pays 100 plus up to 50 for speed, nothing when wrong or too late", () => {
    expect(answerPoints(true, 0)).toBe(150);
    expect(answerPoints(true, TIME_LIMIT_MS)).toBe(100);
    expect(answerPoints(true, TIME_LIMIT_MS / 2)).toBe(125);
    expect(answerPoints(false, 0)).toBe(0);
    expect(answerPoints(true, TIME_LIMIT_MS + 10_000)).toBe(0);
  });

  it("only shows the question being asked, never its answer", () => {
    const p = trivia.prepare("practice:abcdef", fakeData());
    const s = trivia.state(p, []);
    expect(s.view.question.text).toBe(p.questions[0].text);
    expect(JSON.stringify(s.view)).not.toMatch(/"answer"/);
    const after = trivia.state(p, [{ choice: p.questions[0].answer, ms: 1000 }]);
    expect(after.view.answered[0]).toMatchObject({ right: true, answer: p.questions[0].answer });
    expect(after.score).toBeGreaterThan(140);
  });
});

describe("guess the track", () => {
  it("opens one clue per wrong guess and reveals the circuit at the end", () => {
    const p = guessTrack.prepare("practice:abcdef", fakeData());
    const wrong = p.options.filter((o) => o.key !== p.answer.key).map((o) => ({ guess: o.key }));
    expect(guessTrack.state(p, []).view.clues).toHaveLength(1);
    expect(guessTrack.state(p, wrong.slice(0, 2)).view.clues).toHaveLength(3);
    const s = guessTrack.state(p, [wrong[0], { guess: p.answer.key }]);
    expect(s).toMatchObject({ done: true, won: true, score: 500 });
    expect(s.view.answer.key).toBe(p.answer.key);
    expect(() => guessTrack.checkMove(p, [wrong[0]], wrong[0])).toThrow(/already/);
    expect(() => guessTrack.checkMove(p, [], { guess: "Nowhere" })).toThrow();
  });
});

describe("guess the driver", () => {
  it("starts with the card's ratings and ends with the team", () => {
    const data = fakeData();
    const p = guessDriver.prepare("practice:abcdef", data);
    expect(p.clues[0].kind).toBe("ratings");
    expect(p.clues[5].kind).toBe("team");
    const card = data.cards.find((c) => c.driverId === p.answer.id);
    expect(p.clues[0].overall).toBe(card.ratings.overall);
    expect(guessDriver.state(p, [{ guess: p.answer.id }])).toMatchObject({ won: true, score: 600 });
    expect(JSON.stringify(guessDriver.state(p, []).view)).not.toContain(`"answer"`);
  });
});

describe("keys and duels", () => {
  it("reads the three kinds of key", () => {
    expect(parseKey("daily:2026-12-21")).toMatchObject({ mode: "daily", day: "2026-12-21" });
    expect(parseKey("practice:abc123def")).toMatchObject({ mode: "practice" });
    expect(parseKey("duel:k3x9qa")).toMatchObject({ mode: "duel", duelId: "k3x9qa" });
    expect(parseKey("daily:yesterday")).toBeNull();
    expect(parseKey("duel:../etc")).toBeNull();
  });

  it("changes day at midnight in Berlin", () => {
    expect(dailyKey(Date.UTC(2026, 11, 21, 22, 59))).toBe("daily:2026-12-21");
    expect(dailyKey(Date.UTC(2026, 11, 21, 23, 1))).toBe("daily:2026-12-22");
  });

  it("gives a duel to the higher score, then the quicker", () => {
    const side = (score, totalMs, done = true) => ({ score, totalMs, done });
    expect(duelResult(side(500, 9000), side(400, 1000))).toBe("host");
    expect(duelResult(side(500, 9000), side(500, 1000))).toBe("guest");
    expect(duelResult(side(500, 1000), side(500, 1000))).toBe("draw");
    expect(duelResult(side(500, 1000), side(0, 0, false))).toBeNull();
    expect(duelResult(side(0, 9000), side(0, 1000))).toBe("draw");
  });
});
