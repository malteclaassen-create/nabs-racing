// ---------------------------------------------------------------------------
// Higher or lower: two drivers or two tracks and one number. The left one's
// number is shown; is the right one's higher or lower? Keep going until you
// are wrong, up to twenty in a row. The numbers come from this season's cards,
// the league's results (wins, podiums, poles, fastest laps in a season) and
// the circuits (length, turns, the year they opened, how often the league
// raced there). A pair never has the same number on both sides.
// ---------------------------------------------------------------------------
import { makeRng } from "./rng.js";
import { GameError } from "./errors.js";

export const HILO_ROUNDS = 20;
// What a run must reach to count as won for the streaks and the board.
export const HILO_WIN_AT = 10;

const CARD_STATS = [
  { key: "overall", label: "Overall rating" },
  { key: "pac", label: "Pace rating" },
  { key: "rac", label: "Racecraft rating" },
  { key: "aha", label: "Awareness rating" },
  { key: "exp", label: "Experience rating" },
];

const SEASON_STATS = [
  { key: "wins", label: "Wins", more: "More", less: "Fewer" },
  { key: "podiums", label: "Podiums", more: "More", less: "Fewer" },
  { key: "poles", label: "Pole positions", more: "More", less: "Fewer" },
  { key: "fastest", label: "Fastest laps", more: "More", less: "Fewer" },
];

const TRACK_STATS = [
  { key: "km", label: "Lap length", more: "Longer", less: "Shorter", show: (v) => `${v.toFixed(3)} km` },
  { key: "turns", label: "Turns", more: "More", less: "Fewer" },
  { key: "opened", label: "Year it opened", more: "Later", less: "Earlier", show: (v) => String(v) },
];

// Per season, per driver: wins, podiums, poles and fastest laps.
function seasonTallies(data) {
  const out = new Map(); // seasonId -> Map(driverId -> tally)
  for (const r of data.rounds) {
    if (!out.has(r.seasonId)) out.set(r.seasonId, new Map());
    const m = out.get(r.seasonId);
    const best = r.results.filter((x) => x.bestLapMs).sort((a, b) => a.bestLapMs - b.bestLapMs)[0];
    for (const x of r.results) {
      if (!m.has(x.driverId)) m.set(x.driverId, { starts: 0, wins: 0, podiums: 0, poles: 0, fastest: 0 });
      const t = m.get(x.driverId);
      t.starts++;
      if (x.position === 1) t.wins++;
      if (x.position != null && x.position <= 3) t.podiums++;
      if (x.grid === 1) t.poles++;
      if (best && best.driverId === x.driverId) t.fastest++;
    }
  }
  return out;
}

function driverSide(data, driverId, fallback = {}) {
  const d = data.drivers.get(driverId) || {};
  const team = data.teams.get(d.teamId) || fallback.team || null;
  return { name: d.name || fallback.name || "?", sub: team?.name || null, flag: d.country || null, color: team?.color || null };
}

// Two of `items` (each { side, value }) with different values, or null.
function pairOf(rng, items, used) {
  for (let tries = 0; tries < 30; tries++) {
    const [a, b] = rng.sample(items, 2);
    if (!a || !b || a.value === b.value) continue;
    const id = [a.id, b.id].sort().join("|");
    if (used.has(id)) continue;
    used.add(id);
    return [a, b];
  }
  return null;
}

const GENERATORS = [
  {
    kind: "card",
    weight: 3,
    make(rng, data, ctx) {
      const stat = rng.pick(CARD_STATS);
      const items = data.cards
        .filter((c) => c.ratings && Number.isFinite(c.ratings[stat.key]) && (c.starts ?? 1) > 0)
        .map((c) => ({ id: `${stat.key}:${c.driverId}`, value: c.ratings[stat.key], side: driverSide(data, c.driverId, c) }));
      const p = pairOf(rng, items, ctx.used);
      return p && { category: `${stat.label} · ${data.activeSeason?.name || "this season"}`, stat: stat.label, more: "Higher", less: "Lower", pair: p };
    },
  },
  {
    kind: "season",
    weight: 3,
    make(rng, data, ctx) {
      const seasons = data.seasons.filter((s) => (ctx.tallies.get(s.id)?.size || 0) >= 4);
      const season = rng.pick(seasons);
      if (!season) return null;
      const stat = rng.pick(SEASON_STATS);
      const items = [...ctx.tallies.get(season.id)]
        .filter(([id, t]) => data.drivers.has(id) && t.starts >= 2)
        .map(([id, t]) => ({ id: `${season.id}:${stat.key}:${id}`, value: t[stat.key], side: driverSide(data, id) }));
      // A pair of two drivers who never did it says little: one of them must have.
      const some = items.filter((i) => i.value > 0);
      if (!some.length) return null;
      for (let tries = 0; tries < 10; tries++) {
        const p = pairOf(rng, items, ctx.used);
        if (!p) return null;
        if (p[0].value > 0 || p[1].value > 0) {
          return { category: `${stat.label} in ${season.name}`, stat: stat.label, more: stat.more, less: stat.less, pair: p };
        }
      }
      return null;
    },
  },
  {
    kind: "track",
    weight: 2,
    make(rng, data, ctx) {
      const stat = rng.pick(TRACK_STATS);
      const items = data.tracks
        .filter((t) => Number.isFinite(t.facts?.[stat.key]))
        .map((t) => ({
          id: `${stat.key}:${t.key}`,
          value: t.facts[stat.key],
          shown: stat.show?.(t.facts[stat.key]),
          side: { name: t.name, sub: t.countryName || null, flag: t.country || null },
        }));
      const p = pairOf(rng, items, ctx.used);
      return p && { category: stat.label, stat: stat.label, more: stat.more, less: stat.less, pair: p };
    },
  },
  {
    kind: "history",
    weight: 1,
    make(rng, data, ctx) {
      const items = data.tracks
        .filter((t) => t.raced.length > 0)
        .map((t) => ({ id: `raced:${t.key}`, value: t.raced.length, side: { name: t.name, sub: t.countryName || null, flag: t.country || null } }));
      const p = pairOf(rng, items, ctx.used);
      return p && { category: `Rounds the league has raced here`, stat: "League rounds", more: "More", less: "Fewer", pair: p };
    },
  },
];

export function buildRounds(seed, data) {
  const rng = makeRng(`hilo|${seed}`);
  const ctx = { used: new Set(), tallies: seasonTallies(data) };
  const weighted = GENERATORS.flatMap((g) => Array(g.weight).fill(g));
  const out = [];
  let lastKind = null;
  for (let tries = 0; out.length < HILO_ROUNDS && tries < HILO_ROUNDS * 25; tries++) {
    const g = rng.pick(weighted);
    // Not the same kind twice running, while there is a choice.
    if (g.kind === lastKind && tries < HILO_ROUNDS * 20) continue;
    const q = g.make(rng, data, ctx);
    if (!q) continue;
    lastKind = g.kind;
    const [a, b] = q.pair;
    out.push({
      category: q.category,
      stat: q.stat,
      more: q.more,
      less: q.less,
      left: { ...a.side, value: a.value, shown: a.shown ?? String(a.value) },
      right: { ...b.side, value: b.value, shown: b.shown ?? String(b.value) },
    });
  }
  return out;
}

export const higherLower = {
  id: "hilo",
  title: "Higher or lower",
  needsData: true,
  maxMoves: HILO_ROUNDS,

  prepare(seed, data) {
    const rounds = buildRounds(seed, data);
    if (rounds.length < 5) throw new GameError("Not enough league data for higher or lower yet", 503);
    return { rounds };
  },

  checkMove(puzzle, moves, raw) {
    if (higherLower.state(puzzle, moves).done) throw new GameError("This run is over");
    const pick = raw?.pick;
    if (pick !== "higher" && pick !== "lower") throw new GameError("Pick higher or lower");
    return { pick };
  },

  state(puzzle, moves) {
    const rounds = puzzle.rounds;
    const answered = moves.map((m, i) => {
      const q = rounds[i];
      const higher = q.right.value > q.left.value;
      return { pick: m.pick, right: (m.pick === "higher") === higher, shown: q.right.shown };
    });
    const missed = answered.some((a) => !a.right);
    const done = missed || answered.length >= rounds.length;
    const streak = answered.filter((a) => a.right).length;
    const strip = (s, withValue) => ({ name: s.name, sub: s.sub, flag: s.flag, color: s.color || null, ...(withValue ? { shown: s.shown } : {}) });
    const current = done ? null : rounds[answered.length];
    return {
      done,
      won: done && streak >= Math.min(HILO_WIN_AT, rounds.length),
      score: streak * 100,
      view: {
        total: rounds.length,
        index: answered.length,
        streak,
        answered,
        question: current && {
          category: current.category,
          stat: current.stat,
          more: current.more,
          less: current.less,
          left: strip(current.left, true),
          right: strip(current.right, false),
        },
        // The ones played, both numbers showing, for the page to look back on.
        review: rounds.slice(0, answered.length).map((q) => ({ category: q.category, stat: q.stat, left: strip(q.left, true), right: strip(q.right, true) })),
      },
    };
  },
};
