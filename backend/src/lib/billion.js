// ---------------------------------------------------------------------------
// One in a Nabsillion (/games): seven questions a day with many right answers
// each, and the fewer people would think of yours, the more it is worth.
//
// The questions are made from the league's own results. How well known an
// answer is comes from there too: somebody who won at Spa four times is the
// obvious answer, somebody who did it once in Season 2 is the rare one. Nothing
// is asked that the old seasons cannot answer: starting places, fastest laps
// and nationalities have gaps, and a right answer must never be turned down.
// ---------------------------------------------------------------------------

export const QUESTIONS = 7;
export const ANSWER_MS = 25_000;
// An answer sent in the last moment is still under way when the time is up.
export const LATE_MS = 2_500;
export const WRONG_MAX = 3;

// Fewer right answers than this and there is no common and rare among them.
const MIN_ANSWERS = 6;
const MAX_PER_KIND = 2;
const TRACK_QUESTIONS = 2;

const TIERS = [
  { from: 0.95, points: 100, name: "One in a nabsillion" },
  { from: 0.75, points: 85, name: "Very rare" },
  { from: 0.5, points: 60, name: "Rare" },
  { from: 0.25, points: 35, name: "Known" },
  { from: 0, points: 15, name: "Obvious" },
];

// `answers` runs from the best known to the rarest.
export function rarityOf(answers, id) {
  const i = answers.indexOf(id);
  if (i < 0) return null;
  const { points, name } = TIERS.find((t) => i / Math.max(1, answers.length - 1) >= t.from);
  return { points, name };
}
export const tierName = (points) => TIERS.find((t) => t.points === points)?.name || null;

// 700 is all seven at their rarest; like every game it is worth 10 on the table.
export function billionPoints(score) {
  return score > 0 ? Math.max(1, Math.round(score / 70)) : 0;
}

const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] || "th"}`;

// facts: one per start, { person, name, track, trackName, continent, team,
// teamName, season, seasonName, position }. `team` is null for a reserve
// without a seat, `track` null for a circuit without a name of its own, and
// `position` only set when the race was finished. `race` and `track` are how a
// question names them, `keep` can turn one down.
export function buildQuestions(facts, { race = "a NABS race", track = "A NABS track", keep = () => true } = {}) {
  const starts = new Map();
  const visits = new Map(); // circuit -> the races held there
  const teamNames = new Map();
  for (const f of facts) {
    starts.set(f.person, (starts.get(f.person) || 0) + 1);
    if (f.track) visits.set(f.track, (visits.get(f.track) || new Set()).add(f.race));
    if (f.team) {
      const n = teamNames.get(f.team) || new Map();
      teamNames.set(f.team, n.set(f.teamName, (n.get(f.teamName) || 0) + 1));
    }
  }
  const teamName = (key) => [...teamNames.get(key)].sort((a, b) => b[1] - a[1])[0][0];
  const fame = { driver: (id) => starts.get(id), track: (id) => visits.get(id).size };

  const found = new Map();
  const count = (kind, about, type, text, id) => {
    const key = about == null ? kind : `${kind}:${about}`;
    const q = found.get(key) || { key, kind, about, type, text, hits: new Map() };
    found.set(key, q);
    q.hits.set(id, (q.hits.get(id) || 0) + 1);
  };

  const crews = new Map(); // a team's season -> who drove for it
  for (const f of facts) {
    const d = f.person;
    const won = f.position === 1;
    const podium = f.position >= 1 && f.position <= 3;
    count("season", f.season, "driver", `A driver who raced in ${f.seasonName}`, d);
    if (won) {
      count("won", null, "driver", `A driver who has won ${race}`, d);
      count("wonSeason", f.season, "driver", `A driver who won a race in ${f.seasonName}`, d);
    }
    if (podium) count("podiumSeason", f.season, "driver", `A driver who finished on the podium in ${f.seasonName}`, d);
    if (f.position >= 4 && f.position <= 20) {
      count("place", f.position, "driver", `A driver who has finished a race exactly ${ordinal(f.position)}`, d);
    }
    if (f.team) {
      const team = teamName(f.team);
      count("team", f.team, "driver", `A driver who has raced for ${team}`, d);
      if (podium) count("podiumTeam", f.team, "driver", `A driver who has finished on the podium for ${team}`, d);
      if (won) count("wonTeam", f.team, "driver", `A driver who has won a race for ${team}`, d);
      const crew = `${f.season} ${f.team}`;
      crews.set(crew, (crews.get(crew) || new Map()).set(d, f.name));
    }
    if (f.track) {
      if (podium) count("podiumTrack", f.track, "driver", `A driver who has finished on the podium at ${f.trackName}`, d);
      if (won) {
        count("wonTrack", f.track, "driver", `A driver who has won at ${f.trackName}`, d);
        count("tracksWon", d, "track", `A track where ${f.name} has won`, f.track);
        if (f.team) count("tracksTeam", f.team, "track", `A track where ${teamName(f.team)} has won`, f.track);
      }
      count("tracksSeason", f.season, "track", `A track that was raced in ${f.seasonName}`, f.track);
      // Not Asia: Istanbul Park is on that side of the city, and counts as Europe here.
      if (f.continent && f.continent !== "Asia") count("continent", f.continent, "track", `${track} in ${f.continent}`, f.track);
    }
  }
  for (const crew of crews.values()) {
    for (const [a, name] of crew) {
      for (const b of crew.keys()) if (a !== b) count("mate", a, "driver", `A driver who has been a teammate of ${name}`, b);
    }
  }

  const out = new Map();
  for (const { hits, ...q } of found.values()) {
    if (hits.size < MIN_ANSWERS) continue;
    if (!keep(q)) continue;
    // Asking about somebody nobody remembers would be a question of luck.
    if (q.kind === "mate" && starts.get(q.about) < 40) continue;
    // A season's circuits were raced once each: what counts there is how
    // often the league has been to them at all.
    const byFame = ["tracksSeason", "continent"].includes(q.kind);
    const score = (id) => (byFame ? 0 : hits.get(id));
    const answers = [...hits.keys()].sort(
      (a, b) => score(b) - score(a) || fame[q.type](b) - fame[q.type](a) || (a < b ? -1 : 1)
    );
    out.set(q.key, { ...q, answers });
  }
  return out;
}

// Seven for the day, two of them about circuits. A kind first and then one of
// its questions, so the many about circuits and teams do not crowd out the
// rest, and never two about the same season, team or driver. `keep` are the
// ones the day already has, `used` the keys of the last days.
export function drawQuestions(bank, used, pick, keep = []) {
  const chosen = keep.map((k) => bank.get(k)).filter(Boolean);
  const take = (type, wanted) => {
    for (const avoid of [used, new Set()]) {
      while (chosen.filter((c) => c.type === type).length < wanted && chosen.length < QUESTIONS) {
        const kinds = new Map();
        for (const q of bank.values()) {
          if (q.type !== type || avoid.has(q.key) || chosen.includes(q)) continue;
          if (q.about != null && chosen.some((c) => c.about === q.about)) continue;
          if (chosen.filter((c) => c.kind === q.kind).length >= MAX_PER_KIND) continue;
          kinds.set(q.kind, [...(kinds.get(q.kind) || []), q]);
        }
        if (!kinds.size) break;
        // A kind that is not in yet goes first.
        const all = [...kinds.keys()];
        const fresh = all.filter((k) => !chosen.some((c) => c.kind === k));
        const from = fresh.length ? fresh : all;
        const list = kinds.get(from[pick(from.length)]);
        // The new ones go in anywhere, the kept ones stay in their order.
        chosen.splice(pick(chosen.length + 1), 0, list[pick(list.length)]);
      }
    }
  };
  take("track", TRACK_QUESTIONS);
  take("driver", QUESTIONS);
  return chosen.map((q) => q.key);
}
