// ---------------------------------------------------------------------------
// Road to F1 together: two to four members begin in karts in the same year and
// race each other in one world, ten seasons long. No database and no clock
// here; that is services/roadPartyService.js. The rules are those of a career
// alone (lib/roadToF1.js), so a season feels the same.
//
// `w` is the world and everybody in it: what a career keeps for itself is in
// w.players[i], what they share (teams, other drivers, the year, the dice) in w.
// Everybody picks, and when all have, the world takes one step:
//   offers -> training -> event -> raceday -> call (once per big race) -> recap -> offers ... over
// They climb the ladder together, a year in each junior series, so they always
// meet on the track.
// ---------------------------------------------------------------------------
import { SERIES } from "../data/roadToF1.js";
import { EVENTS } from "../data/roadEvents.js";
import { CALLS } from "../data/roadCalls.js";
import { beginner, oddsFor, plansFor, riskFor, skillsOf, trained } from "./roadSkills.js";
import { begin, inner, rankOf, scoreOf, totalsOf, viewOf } from "./roadToF1.js";

const {
  PLANS, PROJECTS, roll, pick, bell, by, clamp, newcomer, juniorOffers, worth, wants, teamOf, seatsOf, rememberTitles, shakeUp, nextEvent, apply, changeOf, fill,
  entryOf, f1Entry, juniorEntry, bigRaces, hasLights, venue, gridOf, standings, raceValue, isOut, startOf, startView, duelOf, situationOf, nextCall, tablesOf, closeSeason, momentum, goalFor, wanted, NEW_PARTS, ageDriver, ageWorld, fillSeats, POINTS,
} = inner;

export const LADDER = ["kart", "f4", "f3", "f2", "f1", "f1", "f1", "f1", "f1", "f1"];
export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
// Ten seasons are short: everybody learns faster than in a career alone. How
// much makes up for what a style is worth over so few years.
const LEARN = { aggressive: 1.27, technical: 1.25, consistent: 1.28 };
// Fewer big races than alone: everybody waits for everybody, and it should fit
// into one evening.
const BIG_RACES = 2;
const AWAY_AFTER = 2; // steps somebody slept through before nobody waits for them

const SHARED = new Set(["dice", "year", "teams", "drivers", "past", "regs", "shaken", "crew"]);
// One player's career as the rules of lib/roadToF1.js know it.
const as = (w, p) => new Proxy(p, {
  get: (_, key) => (SHARED.has(key) ? w[key] : p[key]),
  set: (_, key, value) => ((SHARED.has(key) ? w : p)[key] = value, true),
});
const seriesOf = (w) => LADDER[w.season];

// `drivers`: [{ name, number, country, style }]
export function beginParty(drivers, seed) {
  const alone = begin(drivers[0], seed);
  const { teams, past, regs, year } = alone;
  const w = { dice: alone.dice, year, teams, drivers: alone.drivers, past, regs, crew: [], season: 0, step: 0, phase: "offers", film: null, run: null, day: null };
  // The same talent for all: who wins is up to the choices.
  const best = 91 + Math.round(roll(w) * 4);
  w.players = drivers.map((d) => ({
    me: { ...d, age: 15, ovr: 50, best, fame: 0, trust: 0, skills: beginner() }, series: null, team: null, history: [], seen: [], now: { car: 0, form: 0, risk: 0 }, picked: null, missed: 0, left: false,
  }));
  market(w);
  return w;
}

// --- picking

const optionsOf = (w, i) => {
  const p = w.players[i];
  if (w.phase === "offers") return p.offers.length;
  if (w.phase === "training") return plansFor(skillsOf(p)).length;
  if (w.phase === "event") return p.event ? p.event.options.length : 0;
  if (w.phase === "raceday") return w.day.plans.length;
  if (w.phase === "call") return callOf(w, i).options.length;
  return w.phase === "recap" ? 1 : 0;
};
const callOf = (w, i) => CALLS.find((x) => x.id === w.day.calls[i].id);
const isAway = (p) => p.left || p.missed >= AWAY_AFTER;

// What is done for somebody who does not answer: nothing brave.
function safeOption(w, i) {
  const p = w.players[i];
  if (w.phase === "offers") return p.offers.reduce((b, o, k) => ((carOf(w, o) ?? 0) > (carOf(w, p.offers[b]) ?? 0) ? k : b), 0);
  if (w.phase === "training") {
    // A bit of everything: the plan that leaves the lowest skill highest.
    const evenness = (plan) => -Object.values(trained(skillsOf(p), plan)).reduce((a, n) => a + n * n, 0);
    const plans = plansFor(skillsOf(p));
    return plans.reduce((b, plan, k) => (evenness(plan) > evenness(plans[b]) ? k : b), 0);
  }
  if (w.phase === "event") return Math.max(0, p.event.options.findIndex((o) => !o.gamble));
  if (w.phase === "raceday") return w.day.plans.indexOf("own");
  if (w.phase === "call") {
    const risk = (o) => (o.odds != null ? 9 : (o.risk ?? 1)) + Math.abs(o.pace) / 10;
    const { options } = callOf(w, i);
    return options.reduce((b, o, k) => (risk(o) < risk(options[b]) ? k : b), 0);
  }
  return 0;
}
const carOf = (w, o) => o.car ?? teamOf(w, o.team)?.car;

// Who the others are waiting for.
export const openFor = (w) => w.players.flatMap((p, i) => (!isAway(p) && p.picked == null && optionsOf(w, i) ? [i] : []));
export const isDeserted = (w) => w.players.every(isAway);

// All of these change `w`; the service holds the only copy.
// `start` as in `choose` of lib/roadToF1.js, for the plan of a big race.
export function pickFor(w, i, step, option, start) {
  const p = w.players[i];
  p.missed = 0; // back, even if it was too late
  if (step !== w.step || p.picked != null) return false;
  if (!Number.isInteger(option) || option < 0 || option >= optionsOf(w, i)) throw new RangeError("no such option");
  p.picked = option;
  p.start = w.phase === "raceday" && w.day.lights ? start : undefined;
  return true;
}
export function leaveParty(w, i) {
  w.players[i].left = true;
}
// The time is up for everybody who has not picked.
export function timeUp(w) {
  for (const i of openFor(w)) w.players[i].missed += 1;
}

// One step on, when nobody is waited for any more. True if there was one.
export function advance(w) {
  if (w.phase === "over") return false;
  w.players.forEach((p, i) => {
    if (p.picked == null && optionsOf(w, i)) p.picked = safeOption(w, i);
  });
  w.film = null;
  ({ offers: sign, training: train, event: decide, raceday: firstHalf, call: secondHalf, recap: nextYear })[w.phase](w);
  for (const p of w.players) p.picked = null;
  w.step += 1;
  return true;
}

// --- contracts

function market(w) {
  w.phase = "offers";
  const series = seriesOf(w);
  for (const p of w.players) {
    const c = as(w, p);
    const last = p.history.at(-1);
    p.event = null;
    p.note = null;
    p.unknown = false;
    if (series !== "f1") {
      p.offers = juniorOffers(c, series, PROJECTS);
      p.title = last ? `Next step: ${SERIES[series].name}` : "Your first contract";
      p.text = last ? "The three kinds of team are the same for everybody. What you make of them is not." : "Three karting teams want you. The others at this table have offers as well.";
      continue;
    }
    p.offers = f1Offers(w, p, c);
    p.unknown = w.year === w.regs;
    p.title = last.series !== "f1" ? "Formula 1 calls" : p.unknown ? "New rules" : `The market of ${w.year}`;
    p.text = (p.unknown ? "Everything about the cars changes this year, and nobody knows who got it right. " : "")
      + "A team signs one of you a winter. If two of you want the same seat, the better reputation gets it.";
  }
}

const humansAt = (w, id) => w.players.filter((p) => p.series === "f1" && p.team === id);
function f1Offers(w, p, c) {
  const own = p.series === "f1" ? teamOf(w, p.team) : null;
  const value = worth(c);
  const offer = (t, extra) => {
    const human = humansAt(w, t.id).find((x) => x !== p);
    const mate = human?.me ?? seatsOf(w, t.id).sort(by((d) => d.ovr))[0];
    return { series: "f1", team: t.id, mate: mate?.name ?? null, role: !mate || p.me.ovr >= mate.ovr ? 1 : 2, goal: goalFor(w, t, mate?.name), ...extra };
  };
  const others = w.teams.filter((t) => t !== own && seatsOf(w, t.id).length);
  const open = others.filter((t) => wants(t.car) <= value + bell(w, 1.5) && (own || t.car < 85 || value > 87)).sort(by((t) => t.car + bell(w, 4)));
  const list = own && wanted(p) && wants(own.car) - 4 <= value ? [offer(own, { renewal: true, parts: !!p.earned })] : [];
  for (const t of open.slice(0, 3 - list.length)) list.push(offer(t));
  // Nobody is left without a seat while the others drive.
  for (const t of [...others].sort((a, b) => a.car - b.car)) if (list.length < 2 && !list.some((o) => o.team === t.id)) list.push(offer(t));
  return list;
}

function sign(w) {
  const series = seriesOf(w);
  const wish = w.players.map((p) => p.offers[p.picked]);
  if (series === "f1") signF1(w, wish);
  w.players.forEach((p, i) => {
    if (series !== "f1") Object.assign(p, { contract: wish[i], team: wish[i].team });
    p.series = series;
    p.offers = null;
    p.now = { car: p.contract.parts ? NEW_PARTS : 0, form: 0, risk: 0 };
    if (!p.contract.renewal) p.misses = 0;
  });
  if (series === "f1") {
    fillSeats(w);
    shakeUp(w);
  }
  w.phase = "training";
}

function train(w) {
  const series = seriesOf(w);
  w.phase = "event";
  for (const p of w.players) {
    const plan = plansFor(skillsOf(p))[p.picked];
    if (plan) p.me.skills = trained(skillsOf(p), plan);
    const other = w.players.filter((x) => x !== p && (series !== "f1" || x.team !== p.team));
    p.rival = other.length ? { name: pick(w, other).me.name, player: true } : null;
    p.partner = series === "f1" ? humansAt(w, p.team).find((x) => x !== p)?.me ?? null : null;
    p.event = nextEvent(as(w, p), true);
    p.rival = null;
  }
}

// The best reputation signs first. Whoever is too late gets the next best of
// their own offers.
function signF1(w, wish) {
  const before = w.players.map((p) => (p.series === "f1" ? p.team : null));
  const crew = []; // [team, new there]
  const pool = [];
  const fits = (id, renewal) => renewal || (!crew.some((x) => x.id === id && x.fresh) && crew.filter((x) => x.id === id).length + staying(id) < 2);
  // Those who stay have their seat for sure.
  const staying = (id) => w.players.filter((p, i) => wish[i].renewal && p.team === id && !crew.some((x) => x.p === p)).length;
  const order = w.players.map((p, i) => i).sort((a, b) => worth(as(w, w.players[b])) - worth(as(w, w.players[a])) || a - b);
  const got = [];
  for (const i of order) {
    const p = w.players[i];
    const rest = p.offers.filter((o) => o !== wish[i]).sort(by((o) => carOf(w, o)));
    const slow = [...w.teams].sort((a, b) => a.car - b.car).map((t) => ({ series: "f1", team: t.id }));
    const o = [wish[i], ...rest, ...slow].find((x) => fits(x.team, x.renewal));
    crew.push({ id: o.team, p, fresh: before[i] !== o.team });
    got[i] = o;
  }
  w.players.forEach((p, i) => {
    const o = got[i];
    if (o.team !== wish[i].team) {
      const by_ = crew.find((x) => x.id === wish[i].team && x.p !== p);
      p.note = `${teamOf(w, wish[i].team).name} took ${by_ ? by_.p.me.name : "somebody else"}. You drive for ${teamOf(w, o.team).name}.`;
    }
    if (before[i] !== o.team) p.me.trust = 0;
    p.contract = o;
    p.team = o.team;
  });
  w.crew = w.players.map((p) => p.team);
  // Make room, and the ones who had to go look for a seat elsewhere.
  for (const t of w.teams) {
    const room = 2 - w.crew.filter((id) => id === t.id).length;
    pool.push(...seatsOf(w, t.id).sort(by((d) => d.ovr)).slice(room));
  }
  for (const d of pool.sort(by((x) => x.ovr))) {
    const free = w.teams.find((t) => seatsOf(w, t.id).filter((x) => !pool.includes(x) || x.placed).length + w.crew.filter((id) => id === t.id).length < 2);
    if (free) Object.assign(d, { team: free.id, placed: true });
  }
  w.drivers = w.drivers.filter((d) => !pool.includes(d) || d.placed || rememberTitles(w, d));
  for (const d of w.drivers) delete d.placed;
}

// --- the decision before the season

function decide(w) {
  for (const p of w.players) {
    if (!p.event) continue;
    const o = EVENTS.find((e) => e.id === p.event.id).options[p.picked];
    const out = o.odds == null || roll(w) < o.odds ? o.then : o.else;
    const by = apply(as(w, p), out);
    p.event = { ...p.event, picked: p.event.options[p.picked].label, outcome: fill(out.text, p.event), change: changeOf(out, by) };
  }
  const series = seriesOf(w);
  w.series = series;
  const s = SERIES[series];
  const own = w.players.map((p, i) => ({ ...entryOf(as(w, p)), me: undefined, p: i }));
  const taken = new Set(w.players.flatMap((p) => [p.me.name, p.mate]));
  const field = series === "f1" ? [...own, ...w.drivers.map((d) => f1Entry(w, d))] : [
    ...own,
    ...w.players.map((p) => juniorEntry(w, { name: p.mate, country: null }, p.contract.team, p.contract.car)),
    ...Array.from({ length: s.field - own.length * 2 }, () => juniorEntry(w, newcomer(w, taken), pick(w, s.teams), 72 + roll(w) * 18)),
  ];
  w.run = { field: field.map((d) => ({ ...d, points: 0, wins: 0, podiums: 0, poles: 0, out: 0, places: [] })), big: bigRaces(w, s.rounds, series === "kart" ? 1 : BIG_RACES), rounds: [] };
  raceOn(w);
}

// --- racing

const valueOf = (w, d, i, wet, sd, extra = 0) =>
  raceValue(w, d, i, wet, sd, 0) + extra + (wet && d.p != null && w.players[d.p].me.style === "technical" ? 2.5 : 0);
const retires = (w, d, wet, risk = 1) => isOut(w, { ...d, me: true }, wet, risk);

function raceOn(w) {
  const { field, rounds, big } = w.run;
  while (rounds.length < SERIES[w.series].rounds) {
    const wet = roll(w) < 0.15;
    const grid = gridOf(w);
    if (big.includes(rounds.length)) {
      w.phase = "raceday";
      w.day = { wet, grid, lights: hasLights(w), plans: PLANS.filter((x) => x.wet == null || x.wet === wet).map((x) => x.id) };
      return;
    }
    score(w, wet, grid, grid.map((k, i) => ({ d: field[k], out: retires(w, field[k], wet), v: valueOf(w, field[k], i, wet, wet ? 4.2 : 2.8) })));
  }
  w.run = null;
  w.day = null;
  w.phase = "recap";
  const { table, teams } = tablesOf(w, field);
  w.players.forEach((p, i) => {
    closeSeason(as(w, p), { field, rounds: roundsOf(rounds, i), table, teams, own: table.find((d) => d.p === i) });
  });
}

const roundsOf = (rounds, i) => rounds.map(({ at, ...r }) => ({ ...r, ...at[i] }));

function score(w, wet, start, order, big) {
  const { field, rounds } = w.run;
  order.sort((a, b) => a.out - b.out || b.v - a.v);
  order.forEach(({ d, out }, i) => {
    d.places.push(out ? null : i + 1);
    if (out) d.out += 1;
    else {
      d.points += POINTS[i] || 0;
      if (i === 0) d.wins += 1;
      if (i < 3) d.podiums += 1;
    }
  });
  const table = standings(field);
  const [name, country] = venue(w, rounds.length);
  rounds.push({
    name, country, wet, winner: order[0].d.name, ...(big ? { big: true } : {}),
    at: w.players.map((_, i) => {
      const k = order.findIndex((o) => o.d.p === i);
      return { grid: start.findIndex((x) => field[x].p === i) + 1, place: order[k].out ? null : k + 1, pos: table.findIndex((d) => d.p === i) + 1 };
    }),
  });
}

function firstHalf(w) {
  const { wet, grid, plans } = w.day;
  const { field } = w.run;
  const did = w.players.map((p) => {
    const plan = PLANS.find((x) => x.id === plans[p.picked]);
    const skills = skillsOf(p);
    return { plan, risk: riskFor(skills, plan.risk, plan.skill), lucky: plan.odds == null || roll(w) < oddsFor(skills, plan.odds, plan.skill), start: startOf(p.start) };
  });
  const cars = grid.map((k, i) => {
    const d = field[k];
    const x = did[d.p];
    return { k, i, v: valueOf(w, d, i, wet, wet ? 3.8 : 2.5, x ? (x.lucky ? x.plan.pace : x.plan.lose) + x.start.pace : 0) };
  });
  const half = [...cars].sort(by((x) => x.v - x.i * 0.3)).map((x) => x.k);
  const placeOf = (i) => half.findIndex((k) => field[k].p === i);
  const calls = w.players.map((p, i) => {
    // The nearest of the others, if they are close enough to fight.
    const near = w.players.map((_, k) => k).filter((k) => k !== i && Math.abs(placeOf(k) - placeOf(i)) <= 3).sort((a, b) => Math.abs(placeOf(a) - placeOf(i)) - Math.abs(placeOf(b) - placeOf(i)))[0];
    const mate = w.series === "f1" ? (p.partner ?? seatsOf(w, p.team)[0]) : null;
    const call = nextCall(w, p, situationOf(w, w.run.rounds.length, wet, placeOf(i) + 1, near != null));
    return { id: call.id, names: { rival: near != null ? w.players[near].me.name : null, mate: mate?.name } };
  });
  w.day = { ...w.day, half, calls, v: cars.map((x) => x.v), risk: did.map((x) => x.risk) };
  w.phase = "call";
  w.film = filmOf(w);
  for (const car of w.film.cars) if (car.p != null) car.start = startView(w.players[car.p].start);
  w.players.forEach((p) => delete p.start);
  w.players.forEach((p, i) => (p.tale = did[i].lucky ? did[i].plan.text : did[i].plan.bad));
}

// What each player sees of the fights: their own, or else the one somebody else
// starts with them. If two go for each other it is one fight for both, the one
// that fits how they finished.
function duelsOf(w, did, film) {
  const at = w.players.map((_, i) => film.cars.findIndex((c) => c.p === i));
  const own = w.players.map((_, i) => duelOf(w.day, w.run.field, at[i], did[i].call, did[i].lucky, w.day.calls[i].names));
  const fits = ({ by, on, past }) => past === film.cars[by].end < film.cars[on].end;
  return own.map((mine, i) => {
    const theirs = own.filter((d, k) => d && k !== i && (d.by === at[i] || d.on === at[i]));
    const back = mine && own.findIndex((d, k) => d && k !== i && [mine.by, mine.on].includes(at[k]) && [d.by, d.on].includes(at[i]));
    if (!mine) return theirs[0] ?? null;
    if (back == null || back < 0) return mine;
    const pair = back < i ? [own[back], mine] : [mine, own[back]];
    return pair.find(fits) ?? pair[0];
  });
}

function secondHalf(w) {
  const { wet, grid, v, risk, calls } = w.day;
  const { field } = w.run;
  const did = w.players.map((p, i) => {
    const { options, skill } = callOf(w, i);
    const call = options[p.picked];
    const skills = skillsOf(p);
    return { call, risk: riskFor(skills, call.risk, skill), lucky: call.odds == null || roll(w) < oddsFor(skills, call.odds, skill) };
  });
  const order = grid.map((k, i) => {
    const d = field[k];
    const x = did[d.p];
    return {
      d, out: retires(w, d, wet, x ? Math.max(risk[d.p], 0.15) * x.risk : 1),
      v: v[i] + bell(w, (wet ? 1.8 : 1.3) * d.spread) + (x ? (x.lucky ? x.call.pace : x.call.lose) : 0),
    };
  });
  const film = filmOf(w);
  score(w, wet, grid, order, true);
  film.cars.forEach((car, i) => {
    const at = order.findIndex((o) => o.d === field[grid[i]]);
    Object.assign(car, { end: at + 1, out: order[at].out });
  });
  film.duels = duelsOf(w, did, film);
  w.film = film;
  const moods = w.players.map((p, i) => {
    const at = order.findIndex((o) => o.d.p === i);
    return momentum(as(w, p), order[at].d, field, order[at].out ? null : at + 1);
  });
  w.players.forEach((p, i) => {
    const { call, lucky } = did[i];
    p.mood = moods[i];
    p.me.trust = clamp(p.me.trust + (call.trust || 0), -6, 6);
    p.tale = order.find((o) => o.d.p === i).out ? "It ended early, with the car beside the track." : fill(lucky ? call.text : call.bad, calls[i]);
    p.event = null; // told by now
    p.note = null;
  });
  w.day = null;
  raceOn(w);
}

function filmOf(w) {
  const { field, rounds } = w.run;
  const [name, country, circuit] = venue(w, rounds.length);
  return {
    round: rounds.length + 1, name, country, circuit, wet: w.day.wet, lights: !!w.day.lights,
    cars: w.day.grid.map((k) => {
      const { name: who, team, color, p } = field[k];
      return { name: who, team, color, p, mid: w.day.half.indexOf(k) + 1 };
    }),
  };
}

// --- the winter

function nextYear(w) {
  if (w.season === LADDER.length - 1) {
    w.phase = "over";
    for (const p of w.players) p.season = null;
    return;
  }
  for (const p of w.players) ageDriver(as(w, p), LEARN[p.me.style]);
  w.season += 1;
  w.year += 1;
  ageWorld(w);
  market(w);
}

// --- what a page gets

export const resultOf = (w) =>
  w.players.map((p, i) => {
    const totals = totalsOf(p);
    const score_ = scoreOf(totals);
    return { i, name: p.me.name, number: p.me.number, country: p.me.country, score: score_, rank: rankOf(totals, score_), totals };
  }).sort((a, b) => b.score - a.score || b.totals.titles - a.totals.titles || b.totals.wins - a.totals.wins);

// The world for player `i`, as a career of lib/roadToF1.js shows it. Nobody
// sees what the others are thinking about, only whether they are done.
export function partyView(w, i) {
  const p = w.players[i];
  const mine = (d) => ({ ...d, me: d.p === i });
  const c = {
    ...p, ...Object.fromEntries([...SHARED].map((k) => [k, w[k]])), phase: w.phase, rival: null,
    past: [...w.past, ...w.players.filter((x) => x !== p).map((x) => ({ name: x.me.name, country: x.me.country, titles: totalsOf(x).titles }))],
    run: w.run && { field: w.run.field.map(mine), rounds: roundsOf(w.run.rounds, i) },
    day: w.day && { ...w.day, call: w.day.calls?.[i].id, risk: w.day.risk?.[i], names: w.day.calls?.[i].names },
    film: w.film && { ...w.film, duels: undefined, duel: w.film.duels?.[i] ?? undefined, text: p.tale, form: w.phase === "call" ? undefined : p.mood, cars: w.film.cars.map((car) => ({ ...car, p: undefined, me: car.p === i, player: car.p != null && car.p !== i })) },
  };
  const waiting = new Set(openFor(w));
  return {
    step: w.step, season: w.season + 1, seasons: LADDER.length, picked: p.picked, note: p.note,
    last: w.season === LADDER.length - 1,
    news: w.phase === "raceday" && p.event ? { title: p.event.title, picked: p.event.picked, outcome: p.event.outcome, change: p.event.change } : null,
    career: viewOf(c),
    players: w.players.map((x, k) => {
      const totals = totalsOf(x);
      const team = x.series === "f1" ? teamOf(w, x.team) : null;
      return {
        i: k, me: k === i, name: x.me.name, number: x.me.number, country: x.me.country, team: team?.name ?? x.team, color: team?.color ?? null,
        titles: totals.titles, wins: totals.wins, score: x.history.length ? scoreOf(totals) : 0,
        state: x.left ? "left" : isAway(x) ? "away" : waiting.has(k) ? "thinking" : "ready",
      };
    }),
    result: w.phase === "over" ? resultOf(w) : null,
  };
}
