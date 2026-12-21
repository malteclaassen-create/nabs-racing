// ---------------------------------------------------------------------------
// NABS trivia: ten questions about the league, four answers each, 20 seconds
// per question. The questions are made from the league's own results (who won
// where, who took pole, who drove for which team, who won the title) with a
// few about the circuits mixed in. A right answer is worth 100, plus up to 50
// for answering quickly.
// ---------------------------------------------------------------------------
import { makeRng } from "./rng.js";
import { GameError } from "./errors.js";

export const QUESTIONS = 10;
export const TIME_LIMIT_MS = 20_000;
// A little slack for the network before an answer counts as too late.
const GRACE_MS = 3_000;

const fmtLap = (ms) => {
  const m = Math.floor(ms / 60000);
  const s = ((ms % 60000) / 1000).toFixed(3).padStart(6, "0");
  return `${m}:${s}`;
};

function trackLabel(data, round) {
  return data.tracks.find((t) => t.key === round.key)?.name || round.track;
}

// Four options with the right one somewhere among them, or null when there
// are not three distinct wrong ones to go with it.
function options(rng, right, wrongPool) {
  const wrong = [...new Set(wrongPool.filter((w) => w && w !== right))];
  if (wrong.length < 3) return null;
  const opts = rng.shuffle([right, ...rng.sample(wrong, 3)]);
  return { options: opts, answer: opts.indexOf(right) };
}

const name = (data, id) => data.drivers.get(id)?.name || null;

function roundsWithWinner(data) {
  return data.rounds.filter((r) => r.results.some((x) => x.position === 1) && r.results.length >= 4);
}

const GENERATORS = [
  {
    kind: "winner",
    weight: 3,
    make(rng, data) {
      const r = rng.pick(roundsWithWinner(data));
      if (!r) return null;
      const win = r.results.find((x) => x.position === 1);
      const o = options(rng, name(data, win.driverId), r.results.map((x) => name(data, x.driverId)));
      return o && { category: "Race results", text: `Who won Round ${r.number} of ${r.seasonName} at ${trackLabel(data, r)}?`, ...o };
    },
  },
  {
    kind: "pole",
    weight: 2,
    make(rng, data) {
      const r = rng.pick(data.rounds.filter((x) => x.results.some((y) => y.grid === 1) && x.results.length >= 4));
      if (!r) return null;
      const pole = r.results.find((x) => x.grid === 1);
      const o = options(rng, name(data, pole.driverId), r.results.map((x) => name(data, x.driverId)));
      return o && { category: "Qualifying", text: `Who started from pole at ${trackLabel(data, r)} in ${r.seasonName}?`, ...o };
    },
  },
  {
    kind: "fastest",
    weight: 2,
    make(rng, data) {
      const r = rng.pick(data.rounds.filter((x) => x.results.filter((y) => y.bestLapMs).length >= 4));
      if (!r) return null;
      const best = r.results.filter((x) => x.bestLapMs).sort((a, b) => a.bestLapMs - b.bestLapMs)[0];
      const o = options(rng, name(data, best.driverId), r.results.map((x) => name(data, x.driverId)));
      return (
        o && {
          category: "Lap times",
          text: `Who set the fastest lap at ${trackLabel(data, r)} in ${r.seasonName} (${fmtLap(best.bestLapMs)})?`,
          ...o,
        }
      );
    },
  },
  {
    kind: "podium",
    weight: 2,
    make(rng, data) {
      const r = rng.pick(roundsWithWinner(data).filter((x) => x.results.filter((y) => y.position != null).length >= 6));
      if (!r) return null;
      const podium = r.results.filter((x) => x.position != null && x.position <= 3);
      const pick = rng.pick(podium);
      // Wrong answers: finishers who were not on the podium.
      const off = r.results.filter((x) => x.position == null || x.position > 3).map((x) => name(data, x.driverId));
      const podiumNames = new Set(podium.map((x) => name(data, x.driverId)));
      const o = options(rng, name(data, pick.driverId), off.filter((n) => !podiumNames.has(n)));
      return o && { category: "Race results", text: `Who was on the podium at ${trackLabel(data, r)} in ${r.seasonName}?`, ...o };
    },
  },
  {
    kind: "roundTrack",
    weight: 2,
    make(rng, data) {
      const r = rng.pick(data.rounds);
      if (!r) return null;
      const right = trackLabel(data, r);
      const pool = [...data.rounds.map((x) => trackLabel(data, x)), ...data.tracks.map((t) => t.name)];
      const o = options(rng, right, pool);
      return o && { category: "Calendar", text: `Where was Round ${r.number} of ${r.seasonName} raced?`, ...o };
    },
  },
  {
    kind: "champion",
    weight: 2,
    make(rng, data) {
      const s = rng.pick(data.seasons.filter((x) => x.champion));
      if (!s) return null;
      const field = [...data.drivers.values()].filter((d) => d.seasonId === s.id && d.tier > 0).map((d) => d.name);
      const o = options(rng, s.champion.name, field);
      return o && { category: "Champions", text: `Who won the drivers' title in ${s.name}?`, ...o };
    },
  },
  {
    kind: "team",
    weight: 2,
    make(rng, data) {
      const drivers = [...data.drivers.values()].filter((d) => {
        const t = data.teams.get(d.teamId);
        return t && t.tier > 0 && data.rounds.some((r) => r.seasonId === d.seasonId && r.results.some((x) => x.driverId === d.id));
      });
      const d = rng.pick(drivers);
      if (!d) return null;
      const season = data.seasons.find((s) => s.id === d.seasonId);
      const teams = [...data.teams.values()].filter((t) => t.seasonId === d.seasonId && t.tier > 0).map((t) => t.name);
      const o = options(rng, data.teams.get(d.teamId).name, teams);
      return o && { category: "Teams", text: `Which team did ${d.name} drive for in ${season?.name || "that season"}?`, ...o };
    },
  },
  {
    kind: "mostWins",
    weight: 1,
    make(rng, data) {
      const candidates = [];
      for (const s of data.seasons) {
        const wins = new Map();
        for (const r of data.rounds.filter((x) => x.seasonId === s.id)) {
          const w = r.results.find((x) => x.position === 1);
          if (w) wins.set(w.driverId, (wins.get(w.driverId) || 0) + 1);
        }
        const sorted = [...wins.entries()].sort((a, b) => b[1] - a[1]);
        if (sorted.length >= 2 && sorted[0][1] >= 2 && sorted[0][1] > sorted[1][1]) candidates.push({ s, id: sorted[0][0], n: sorted[0][1] });
      }
      const c = rng.pick(candidates);
      if (!c) return null;
      const field = [...data.drivers.values()].filter((d) => d.seasonId === c.s.id).map((d) => d.name);
      const o = options(rng, name(data, c.id), field);
      return o && { category: "Race results", text: `Who won the most races in ${c.s.name}?`, ...o };
    },
  },
  {
    kind: "winCount",
    weight: 1,
    make(rng, data) {
      const counts = new Map(); // `${seasonId}|${name}` -> wins
      for (const r of data.rounds) {
        const w = r.results.find((x) => x.position === 1);
        if (!w) continue;
        const k = `${r.seasonId}|${name(data, w.driverId)}`;
        counts.set(k, (counts.get(k) || 0) + 1);
      }
      const pick = rng.pick([...counts.entries()]);
      if (!pick) return null;
      const [k, n] = pick;
      const [seasonId, who] = k.split("|");
      const season = data.seasons.find((s) => s.id === seasonId);
      const pool = [n - 2, n - 1, n + 1, n + 2, n + 3].filter((x) => x >= 1).map(String);
      const o = options(rng, String(n), pool);
      return o && { category: "Race results", text: `How many races did ${who} win in ${season?.name || "that season"}?`, ...o };
    },
  },
  {
    kind: "rounds",
    weight: 1,
    make(rng, data) {
      const s = rng.pick(data.seasons.filter((x) => x.complete && x.rounds >= 4));
      if (!s) return null;
      const n = s.rounds;
      const o = options(rng, String(n), [n - 3, n - 2, n - 1, n + 1, n + 2].map(String));
      return o && { category: "Calendar", text: `How many rounds did ${s.name} have?`, ...o };
    },
  },
  {
    kind: "country",
    weight: 1,
    make(rng, data) {
      const raced = data.tracks.filter((t) => t.raced.length);
      const t = rng.pick(raced.length >= 4 ? raced : data.tracks);
      if (!t) return null;
      const o = options(rng, t.countryName, data.tracks.map((x) => x.countryName));
      return o && { category: "Circuits", text: `Which country is ${t.name} in?`, ...o };
    },
  },
  {
    kind: "corner",
    weight: 2,
    make(rng, data) {
      const t = rng.pick(data.tracks.filter((x) => (x.facts.corners || []).length));
      if (!t) return null;
      const corner = rng.pick(t.facts.corners);
      const o = options(rng, t.name, data.tracks.map((x) => x.name));
      return o && { category: "Circuits", text: `Which circuit has "${corner}"?`, ...o };
    },
  },
  {
    kind: "opened",
    weight: 1,
    make(rng, data) {
      const t = rng.pick(data.tracks.filter((x) => x.facts.opened && x.raced.length));
      if (!t) return null;
      const y = t.facts.opened;
      const o = options(rng, String(y), [y - 12, y - 7, y - 3, y + 4, y + 9, y + 15].map(String));
      return o && { category: "Circuits", text: `In which year did ${t.name} first hold a race?`, ...o };
    },
  },
];

export function buildQuestions(seed, data, count = QUESTIONS) {
  const rng = makeRng(`trivia|${seed}`);
  const weighted = GENERATORS.flatMap((g) => Array(g.weight).fill(g));
  const out = [];
  const seen = new Set();
  const perKind = new Map();
  for (let tries = 0; out.length < count && tries < count * 25; tries++) {
    const g = rng.pick(weighted);
    // No more than three of one kind in a round.
    if ((perKind.get(g.kind) || 0) >= 3) continue;
    const q = g.make(rng, data);
    if (!q || seen.has(q.text)) continue;
    seen.add(q.text);
    perKind.set(g.kind, (perKind.get(g.kind) || 0) + 1);
    out.push(q);
  }
  return out;
}

// What an answer earns: nothing when wrong or too late, else 100 and up to 50
// more the quicker it came.
export function answerPoints(correct, ms) {
  if (!correct) return 0;
  const t = Math.max(0, Number(ms) || 0);
  if (t > TIME_LIMIT_MS + GRACE_MS) return 0;
  return 100 + Math.round(50 * Math.max(0, 1 - t / TIME_LIMIT_MS));
}

export const trivia = {
  id: "trivia",
  title: "Trivia",
  needsData: true,
  maxMoves: QUESTIONS,
  timed: true,

  prepare(seed, data) {
    const questions = buildQuestions(seed, data);
    if (questions.length < 3) throw new GameError("Not enough league data for a quiz yet", 503);
    return { questions };
  },

  checkMove(puzzle, moves, raw) {
    if (moves.length >= puzzle.questions.length) throw new GameError("The quiz is over");
    const choice = Number(raw?.choice);
    if (!Number.isInteger(choice) || choice < -1 || choice > 3) throw new GameError("Pick an answer");
    return { choice };
  },

  state(puzzle, moves) {
    const qs = puzzle.questions;
    const answered = moves.map((m, i) => {
      const right = m.choice === qs[i].answer;
      const points = answerPoints(right, m.ms);
      return { choice: m.choice, answer: qs[i].answer, right: right && points > 0, points };
    });
    const done = answered.length >= qs.length;
    const score = answered.reduce((s, a) => s + a.points, 0);
    const current = done ? null : qs[answered.length];
    return {
      done,
      won: done && answered.filter((a) => a.right).length >= Math.ceil(qs.length / 2),
      score,
      view: {
        total: qs.length,
        index: answered.length,
        timeLimitMs: TIME_LIMIT_MS,
        answered,
        question: current ? { category: current.category, text: current.text, options: current.options } : null,
        // The answered ones, so the page can show what was asked and what was right.
        review: qs.slice(0, answered.length).map((q) => ({ category: q.category, text: q.text, options: q.options })),
      },
    };
  },
};
