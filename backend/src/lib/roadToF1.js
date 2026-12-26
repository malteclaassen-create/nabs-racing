// ---------------------------------------------------------------------------
// Road to F1 on /games: a whole racing career, from karts to Formula 1, without
// a database. One year is one contract, sometimes a decision, and a season the
// game works out race by race. Storing it is services/roadService.js; the world
// is in data/roadToF1.js and the decisions in data/roadEvents.js.
//
// A career is one plain object. `begin` makes it, `choose` takes the number of
// the option picked and returns the next one, `viewOf` is what the page may see:
// not the dice, not how good somebody can still get.
//
// phase: "offers" -> "training" -> ("event" -> "outcome") -> "raceday" -> "call" (once per big race) -> "recap"
// -> "offers" ... "over"
// ---------------------------------------------------------------------------
import { CALENDAR, JUNIOR_CALENDAR, F1_DRIVERS, F1_TEAMS, FIRST_YEAR, NEW_NAMES, PAST_TITLES, SERIES } from "../data/roadToF1.js";
import { EVENTS } from "../data/roadEvents.js";
import { CALLS, TRACKS } from "../data/roadCalls.js";
import { MOST, SKILLS, aged, beginner, edgeOf, explained, labelOf, oddsFor, plansFor, riskFor, skillsOf, trained, typeOf } from "./roadSkills.js";

export const STYLES = ["aggressive", "technical", "consistent"];
const POINTS = [25, 18, 15, 12, 10, 8, 6, 4, 2, 1];
const START_AGE = 15;
const LAST_AGE = 45;
const RETIRE_AGE = 32;
const EVENT_ODDS = 0.7;
const REGS_EVERY = [5, 7]; // years between two new rule books
const NEXT = { kart: "f4", f4: "f3", f3: "f2" };

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const by = (f) => (a, b) => f(b) - f(a);

// --- dice, kept in the career so that it goes on the same after a save

function roll(c) {
  c.dice = (c.dice + 0x6d2b79f5) | 0;
  let t = Math.imul(c.dice ^ (c.dice >>> 15), 1 | c.dice);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const int = (c, n) => Math.floor(roll(c) * n);
const pick = (c, list) => list[int(c, list.length)];
const bell = (c, sd) => sd * Math.sqrt(-2 * Math.log(1 - roll(c))) * Math.cos(2 * Math.PI * roll(c));
function shuffled(c, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const k = int(c, i + 1);
    [out[i], out[k]] = [out[k], out[i]];
  }
  return out;
}

// --- people

function newcomer(c, taken) {
  for (let tries = 0; ; tries++) {
    const [country, ...names] = pick(c, NEW_NAMES);
    const name = `${"ABCDEFGHIJKLMNOPRSTVZ"[int(c, 21)]}. ${pick(c, names)}`;
    if (!taken.has(name) || tries > 60) {
      taken.add(name);
      return { name, country };
    }
  }
}

// How much a driver changes over one winter.
function growth(age, ovr, best) {
  if (age >= 34) return -0.9 - (age - 34) * 0.3;
  if (age >= 32) return -0.3;
  const pace = age < 20 ? 7.5 : age < 23 ? 4.2 : age < 27 ? 2.6 : 1.2;
  return pace * clamp((best - ovr) / 24, 0, 1.1);
}

export const starsOf = (car) => (car >= 92 ? 5 : car >= 86 ? 4 : car >= 79 ? 3 : car >= 72 ? 2 : 1);
export const fameOf = (n) => (n >= 85 ? "Legend" : n >= 60 ? "Star" : n >= 35 ? "Well known" : n >= 15 ? "Promising" : "Unknown");
// The car likes the style, does not mind it, or fights it.
const fitOf = (style, trait) => (style === trait ? 1 : style === "consistent" || trait === "consistent" ? 0 : -1);

const teamOf = (c, id) => c.teams.find((t) => t.id === id);
const seatsOf = (c, id) => c.drivers.filter((d) => d.team === id);

// --- a career begins

// `rival`: { name, country } of somebody to meet again and again; made up if missing.
export function begin({ name, number, country, style, rival }, seed) {
  const c = {
    dice: seed | 0,
    me: { name, number, country, style, age: START_AGE, ovr: 50, best: 0, fame: 0, trust: 0, skills: beginner() },
    year: FIRST_YEAR,
    series: null, // where the last season was
    teams: F1_TEAMS.map((t) => ({ ...t, trend: 0 })),
    drivers: F1_DRIVERS.map(([n, co, born, team, ovr, best, titles]) => ({ name: n, country: co, born, team, ovr, best, titles })),
    past: PAST_TITLES.map(([n, co, titles]) => ({ name: n, country: co, titles })),
    history: [],
    seen: [],
    now: { car: 0, form: 0, risk: 0 },
    regs: 0,
    phase: "offers",
  };
  c.me.best = 83 + Math.round(roll(c) * 10);
  const known = new Set([...c.drivers, ...c.past].map((d) => d.name));
  c.rival = { ...(rival && !known.has(rival.name) ? { name: rival.name, country: rival.country } : newcomer(c, known)), edge: 2 + roll(c) * 3, me: 0, them: 0 };
  for (const t of c.teams) t.trend = int(c, 3) - 1;
  c.regs = FIRST_YEAR + 3 + int(c, 3);
  c.offers = juniorOffers(c, "kart");
  c.title = "Your first contract";
  c.text = "Three karting teams have seen you race in the rain. They all want an answer by Monday.";
  return c;
}

// --- contracts

const PROJECTS = [
  { kind: "win", car: 88, grow: 0.85, top: 3, note: "The best kit in the field. Win with it, or people will ask why not." },
  { kind: "balanced", car: 81, grow: 1.05, top: 7, note: "A decent car and people who have time for you." },
  { kind: "learn", car: 74, grow: 1.35, top: 11, note: "A slow car and the best teachers. You leave as a better driver." },
];

function juniorOffers(c, series, projects = PROJECTS) {
  const teams = shuffled(c, SERIES[series].teams);
  // Who did what the last team asked for gets the better car of each kind.
  return projects.map((p, i) => ({ series, team: teams[i], ...p, car: p.car + int(c, 5) - 2 + (c.earned ? NEW_PARTS : 0), goal: { top: p.top } }));
}

// --- what a team expects

const NEW_PARTS = 2; // on the car, for a goal that was reached
const PATIENCE = 2; // goals missed in a row before the seat is gone
// Asked of a driver in F1: a place that fits the car, or to beat the teammate.
function goalFor(c, team, mate) {
  const rank = c.teams.filter((t) => t.car > team.car).length + 1;
  return mate && int(c, 3) === 0 ? { mate } : { top: rank === 1 ? 2 : Math.min(18, rank * 2) };
}
const goalText = (g) => (g.mate ? `Finish ahead of ${g.mate}` : g.top === 1 ? "Win the championship" : `Finish in the top ${g.top}`);
// How it went, at the end of a season. It follows the driver into the winter.
function judge(c, position, mate) {
  const goal = c.contract?.goal;
  c.earned = false;
  c.judged = null;
  if (!goal) return;
  const met = goal.mate ? !mate || position < mate : position <= goal.top;
  c.earned = met;
  c.misses = met ? 0 : (c.misses || 0) + 1;
  c.me.trust = clamp(c.me.trust + (met ? 2 : -1.5), -6, 6);
  c.me.fame = clamp(c.me.fame + (met ? 2 : 0), 0, 100);
  c.judged = { text: goalText(goal), met, misses: c.misses };
}
const wanted = (c) => (c.misses || 0) < PATIENCE;

// What the paddock thinks of the driver: how good, how the last year went
// against what the car could do, and what the last boss says.
const worth = (c) => c.me.ovr + c.me.fame / 25 + clamp(c.swing || 0, -5, 5) * 0.5 + clamp(c.me.trust, -5, 5) * 0.35;
const wants = (car) => 75 + (car - 66) * 0.47;

function f1Offer(c, team, extra = {}) {
  const mates = seatsOf(c, team.id).sort(by((d) => d.ovr));
  // Whoever is the weaker of the two has to go, unless the seat is your own.
  const mate = mates[0];
  return { series: "f1", team: team.id, mate: mate?.name ?? null, role: !mate || c.me.ovr >= mate.ovr ? 1 : 2, goal: goalFor(c, team, mate?.name), ...extra };
}

function f1Offers(c) {
  const own = c.series === "f1" ? teamOf(c, c.team) : null;
  const w = worth(c);
  const rookie = !c.history.some((h) => h.series === "f1");
  const open = c.teams
    .filter((t) => t !== own && wants(t.car) <= w + bell(c, 1.5) && (!rookie || t.car < 85 || w > 87))
    .sort(by((t) => t.car + bell(c, 4)));
  const list = [];
  if (own && wanted(c) && wants(own.car) - 4 <= w) list.push(f1Offer(c, own, { renewal: true, parts: !!c.earned }));
  for (const t of open.slice(0, 3 - list.length)) list.push(f1Offer(c, t));
  return list;
}

const stay = (c, series) => ({ ...juniorOffers(c, series, [PROJECTS[0]])[0], again: true });

// What is on the table this winter.
function openMarket(c) {
  const { me } = c;
  const last = c.history.at(-1);
  c.phase = "offers";
  c.unknown = false;
  if (me.age > LAST_AGE) return finish(c, "The rules of nature. Nobody your age has ever done this, and now nobody has to.");

  if (last.series === "f1" || last.series === "reserve") {
    c.offers = f1Offers(c);
    if (last.series === "reserve" && last.promise) {
      const t = teamOf(c, last.promise);
      c.offers = [f1Offer(c, t, { promised: true })];
      c.title = `${t.name} keep their word`;
      c.text = "A year of simulators, headsets and other people's champagne. The seat is yours.";
    } else if (c.year === c.regs) {
      c.unknown = true;
      c.title = "New rules";
      c.text = "Everything about the cars changes this year. The order of last season means nothing, and every team swears it has understood the new rules best.";
    } else {
      c.title = `The market of ${c.year}`;
      c.text = c.offers.length > 1 ? "The phone rings. Think about where a team is going, not only where it is." : "The phone is quiet this winter.";
    }
    if (last.series === "f1" && !wanted(c)) c.text = `${teamOf(c, c.team).name} do not go on with you after two goals missed in a row. ${c.text}`;
    if (!c.offers.length) {
      c.title = "No race seat";
      c.text = "All the seats are taken. A year on the bench keeps you in the paddock.";
      c.offers = reserveOffers(c, 2);
    }
    if (me.age >= RETIRE_AGE || last.series === "reserve" || c.offers.every((o) => o.series === "reserve")) c.offers.push({ retire: true });
    return c;
  }

  if (last.series === "f2") {
    const good = last.position <= 3 || (last.position <= 6 && me.ovr >= 78);
    const seats = good ? f1Offers(c).slice(0, 2) : [];
    c.title = seats.length ? "Formula 1 calls" : good || last.position <= 10 ? "So close" : "Formula 2, again?";
    c.text = seats.length
      ? "It is real. There is a car with your number on it, if you sign here."
      : "No race seat yet. A Formula 1 team would take you as a reserve, or you go for the title in Formula 2 once more.";
    c.offers = [...seats, ...(seats.length < 2 && last.position <= 10 ? reserveOffers(c, seats.length ? 1 : 2) : []), stay(c, "f2")];
    if (c.offers.length < 2) c.offers.push(juniorOffers(c, "f2", [PROJECTS[2]])[0]);
    if (me.age >= 24) c.offers.push({ retire: true });
    return c;
  }

  // Up the ladder: the best cars go to those who won something.
  const up = NEXT[last.series];
  const projects = last.position <= 6 ? PROJECTS : PROJECTS.slice(1);
  c.title = `Next step: ${SERIES[up].name}`;
  c.text = last.position <= 3 ? "People have written your name down. You can choose." : last.position <= 6 ? "A good year. There are offers." : "Not the year you wanted, but the door is open.";
  c.offers = [...juniorOffers(c, up, projects), ...(me.age <= 20 ? [stay(c, last.series)] : [])];
  return c;
}

function reserveOffers(c, n) {
  const teams = shuffled(c, c.teams.filter((t) => wants(t.car) <= worth(c) + 7));
  const list = (teams.length ? teams : [c.teams.at(-1)]).slice(0, n);
  // One of them already promises the race seat, a slower car for certainty.
  return list.map((t, i) => ({ series: "reserve", team: t.id, promise: i === list.length - 1 && t.car < 84 }));
}

// --- choosing

// `start`: the time in ms the driver took off the line of a big race, null for
// moving too early. Left out it is a start like everybody else's.
export function choose(old, option, { start } = {}) {
  if (!Number.isInteger(option)) throw new RangeError("no such option");
  const c = structuredClone(old);
  c.film = null;
  if (c.phase === "offers") {
    const o = c.offers[option];
    if (!o) throw new RangeError("no such option");
    if (o.retire) return finish(c, null);
    return sign(c, o);
  }
  if (c.phase === "training") {
    const plan = plansFor(skillsOf(c))[option];
    if (!plan) throw new RangeError("no such option");
    c.me.skills = trained(skillsOf(c), plan);
    return prepared(c);
  }
  if (c.phase === "event") {
    const o = EVENTS.find((e) => e.id === c.event.id).options[option];
    if (!o) throw new RangeError("no such option");
    const out = o.odds == null || roll(c) < o.odds ? o.then : o.else;
    const by = apply(c, out);
    c.phase = "outcome";
    c.event = { ...c.event, picked: o.label, outcome: fill(out.text, c.event), change: changeOf(out, by) };
    return c;
  }
  if (c.phase === "raceday") {
    const plan = PLANS.find((p) => p.id === c.day.plans[option]);
    if (!plan) throw new RangeError("no such option");
    return firstHalf(c, plan, start);
  }
  if (c.phase === "call") {
    const o = CALLS.find((x) => x.id === c.day.call).options[option];
    if (!o) throw new RangeError("no such option");
    secondHalf(c, o);
    return raceOn(c);
  }
  if (option !== 0) throw new RangeError("no such option");
  if (c.phase === "outcome") return race(c);
  if (c.phase === "recap") return openMarket(winter(c));
  throw new RangeError("the career is over");
}

function sign(c, o) {
  c.offers = null;
  c.now = { car: o.parts ? NEW_PARTS : 0, form: 0, risk: 0 };
  if (!o.renewal) c.misses = 0;
  c.contract = o;
  if (o.series === "f1") {
    // The seat is made free, and whoever had it takes yours or goes home.
    const before = c.series === "f1" ? c.team : null;
    if (before !== o.team) {
      const out = seatsOf(c, o.team).sort((a, b) => (a.rival ? 1 : 0) - (b.rival ? 1 : 0) || a.ovr - b.ovr)[0];
      if (before) out.team = before;
      else c.drivers = c.drivers.filter((d) => d !== out || rememberTitles(c, d));
      c.me.trust = 0;
    }
  }
  const left = c.series === "f1" && o.series !== "f1";
  c.series = o.series;
  c.team = o.team;
  if (left) fillSeats(c);
  if (o.series === "f1" || o.series === "reserve") {
    promoteRival(c);
    keepUp(c);
  }
  if (o.series === "f1" || o.series === "reserve") shakeUp(c);
  if (!plansFor(skillsOf(c)).length) return prepared(c);
  c.phase = "training";
  return c;
}

// Fit for the season: a decision, or straight to the track.
function prepared(c) {
  const e = nextEvent(c);
  if (!e) return race(c);
  c.phase = "event";
  c.event = e;
  return c;
}

// The rival makes it to Formula 1 when you do, in one of the slower teams.
function promoteRival(c) {
  const r = c.rival;
  if (!r || r.f1) return;
  r.f1 = true;
  const slow = new Set(c.teams.filter((t) => t.id !== c.team).sort((a, b) => a.car - b.car).slice(0, 6).map((t) => t.id));
  const out = c.drivers.filter((d) => slow.has(d.team)).sort((a, b) => a.ovr - b.ovr)[0];
  c.drivers = c.drivers.filter((d) => d !== out || rememberTitles(c, d));
  c.drivers.push({ name: r.name, country: r.country, rival: true, born: c.year - c.me.age, team: out.team, ovr: clamp(c.me.ovr + r.edge - 2, 78, 88), best: 89 + Math.round(roll(c) * 5), titles: 0 });
}

// A rival who has fallen behind finds a car about as good as yours, and learns
// from you: otherwise it is no contest after a few years.
function keepUp(c) {
  const d = c.drivers.find((x) => x.rival);
  const lead = c.rival ? c.rival.me - c.rival.them : 0;
  if (!d || lead < 2) return;
  d.ovr = Math.max(d.ovr, Math.min(94, c.me.ovr - 1));
  const mine = teamOf(c, c.team).car;
  if (d.team === c.team || teamOf(c, d.team).car >= mine - 1 || roll(c) > 0.7) return;
  const [to] = c.teams.filter((t) => t.id !== c.team).sort((a, b) => Math.abs(a.car - mine - 1) - Math.abs(b.car - mine - 1));
  if (to.id === d.team) return;
  const out = seatsOf(c, to.id).sort((a, b) => a.ovr - b.ovr)[0];
  [out.team, d.team] = [d.team, to.id];
}

// Drivers who leave stay on the list of champions. False, for a filter.
function rememberTitles(c, d) {
  if (d.titles) c.past.push({ name: d.name, country: d.country, titles: d.titles });
  return false;
}

// What the winter really did to the cars, found out only after signing.
function shakeUp(c) {
  if (c.shaken === c.year) return;
  c.shaken = c.year;
  const fresh = c.year === c.regs;
  for (const t of c.teams) {
    const next = fresh ? 81 + (t.car - 81) * 0.35 + bell(c, 7) : t.car + t.trend * 2.2 + (81 - t.car) * 0.06 + bell(c, 1.8);
    t.car = clamp(Math.round(next * 10) / 10, 65, 97);
    t.trend = clamp(t.car > 91 ? int(c, 3) - 2 : t.car < 72 ? int(c, 3) : int(c, 5) - 2, -2, 2);
    if (roll(c) < 0.12) t.trait = pick(c, STYLES);
  }
  if (fresh) c.regs = c.year + REGS_EVERY[0] + int(c, REGS_EVERY[1] - REGS_EVERY[0] + 1);
}

// --- decisions

const fill = (text, e) => text.replace(/\{(\w+)\}/g, (_, k) => e.names[k]);

function nextEvent(c, sure = false) {
  if (c.series === "reserve" || (!sure && roll(c) > EVENT_ODDS)) return null;
  const car = c.series === "f1" ? teamOf(c, c.team).car : c.contract.car;
  const fits = (e) =>
    e.in.includes(c.series) && !c.seen.includes(e.id) &&
    c.me.age >= (e.if?.minAge ?? 0) && car >= (e.if?.minCar ?? 0) && car <= (e.if?.maxCar ?? 100);
  let list = EVENTS.filter(fits);
  if (!list.length) {
    // All told: they may come back, the latest ones last.
    c.seen = c.seen.slice(-4);
    list = EVENTS.filter(fits);
  }
  if (!list.length) return null;
  const e = pick(c, list);
  c.seen.push(e.id);
  const taken = new Set();
  const names = c.series === "f1"
    ? { team: teamOf(c, c.team).name, mate: mateOf(c).name, rival: pick(c, c.drivers.filter((d) => d.team !== c.team).sort(by((d) => d.ovr)).slice(0, 5)).name }
    : { team: c.contract.team, mate: newcomer(c, taken).name, rival: newcomer(c, taken).name };
  if (c.rival && (c.rival.player || c.series !== "f1" || c.drivers.some((d) => d.rival && d.team !== c.team))) names.rival = c.rival.name;
  c.mate = names.mate;
  const ev = { id: e.id, names };
  return { ...ev, title: fill(e.title, ev), text: fill(e.text, ev), options: e.options.map((o) => ({ label: fill(o.label, ev), gamble: o.odds != null, ...(o.odds != null ? { chance: percent(o.odds) } : {}) })) };
}

const percent = (x) => Math.round(x * 100);

function apply(c, { ovr = 0, fame = 0, trust = 0, car = 0, form = 0, risk = 0 }) {
  const { ovr: skill, fame: known } = c.me;
  c.me.ovr = clamp(c.me.ovr + ovr, 40, Math.max(c.me.ovr, c.me.best + 3));
  c.me.fame = clamp(c.me.fame + fame, 0, 100);
  c.me.trust = clamp(c.me.trust + trust, -6, 6);
  c.now.car += car;
  c.now.form += form;
  c.now.risk += risk;
  // What really came of it: skill and fame have a ceiling.
  return { ovr: tenth(c.me.ovr - skill), form: tenth(form), fame: tenth(c.me.fame - known) };
}
const tenth = (n) => Math.round(n * 10) / 10 || 0;
// What the page says about it: which way each thing went, and by how much for
// the three that stand at the top of the page.
const LABELS = { ovr: "Skill", form: "Form", car: "Car", fame: "Fame", trust: "Team" };
const changeOf = (fx, by = {}) => [
  ...Object.entries(LABELS).filter(([k]) => fx[k]).map(([k, label]) => ({ label, up: fx[k] > 0, ...(k in by ? { by: by[k] } : {}) })),
  ...(fx.risk ? [{ label: "Reliability", up: fx.risk < 0 }] : []),
];

// --- a season

// How much of the pace is the car; the rest is the driver.
const CAR_F1 = 0.6;
const CAR_JUNIOR = 0.45;
const LIKES = 1.8; // points of skill, for a car that suits the style or fights it

// The driver of this career as an entry in the field.
function entryOf(c) {
  const { me } = c;
  const quirks = { aggressive: { quali: 1.6, spread: 1.15, risk: 1.5 }, technical: { quali: 0.3, spread: 1, risk: 1 }, consistent: { quali: -0.3, spread: 0.75, risk: 0.55 } }[me.style];
  const { quali, steady, ...edge } = edgeOf(skillsOf(c));
  const own = { me: true, name: me.name, country: me.country, ...quirks, quali: quirks.quali + quali, risk: quirks.risk * (1 + c.now.risk) * steady, ...edge };
  if (c.series !== "f1") return { ...own, team: c.contract.team, color: null, pace: (c.contract.car + c.now.car) * CAR_JUNIOR + (me.ovr + c.now.form) * (1 - CAR_JUNIOR) };
  const t = teamOf(c, c.team);
  const fit = [-LIKES, 0, LIKES][fitOf(me.style, t.trait) + 1];
  return { ...own, team: t.name, color: t.color, pace: (t.car + c.now.car) * CAR_F1 + (me.ovr + c.now.form + fit) * (1 - CAR_F1) };
}
function f1Entry(c, d) {
  const t = teamOf(c, d.team);
  return { name: d.name, country: d.country, rival: d.rival, team: t.name, color: t.color, pace: t.car * 0.6 + d.ovr * 0.4, quali: 0, spread: 1, risk: 1 };
}
const juniorEntry = (c, who, team, car) => ({ ...who, team, color: null, pace: car * 0.45 + (SERIES[c.series].level + bell(c, 4.5)) * 0.55, quali: 0, spread: 1, risk: 1 });

function fieldOf(c) {
  const own = entryOf(c);
  if (c.series === "f1") return [own, ...c.drivers.filter((d) => d.team !== c.team || d.name === mateOf(c)?.name).map((d) => f1Entry(c, d))];
  const s = SERIES[c.series];
  const taken = new Set([c.mate, c.rival?.name]);
  const elsewhere = () => pick(c, s.teams.filter((x) => x !== c.contract.team));
  const rivals = Array.from({ length: s.field - 1 }, (_, i) => {
    const project = i === 0 ? c.contract.car : 72 + roll(c) * 18;
    if (i === 1 && c.rival) {
      const { name, country, edge } = c.rival;
      return { name, country, rival: true, team: elsewhere(), color: null, pace: 84 * 0.45 + (s.level + edge + bell(c, 2)) * 0.55, quali: 0, spread: 1, risk: 1 };
    }
    const who = i === 0 && c.mate ? { name: c.mate, country: null } : newcomer(c, taken);
    return juniorEntry(c, who, i === 0 ? c.contract.team : elsewhere(), project);
  });
  return [own, ...rivals];
}
// In a shared career it can be another player (`partner`).
const mateOf = (c) => (c.series === "f1" ? seatsOf(c, c.team)[0] ?? c.partner : null);

// The weekends the driver has a say in: the last one, and the others spread over
// the year, never two in a row. Everything between is worked out at once.
const BIG = { kart: 1, f4: 2, f3: 3, f2: 4, f1: 5 };
function bigRaces(c, rounds, many = BIG[c.series]) {
  const wide = (rounds - 4) / (many - 1);
  return [...Array.from({ length: many - 1 }, (_, i) => 2 + Math.floor(i * wide) + int(c, Math.floor(wide) - 1)), rounds - 1];
}
// The driver makes the start only in the last race of the year: on the lights
// every time it wears off. The other big races are joined on the way.
const hasLights = (c) => c.series !== "kart" && c.run.rounds.length === SERIES[c.series].rounds - 1;

function race(c) {
  c.event = null;
  if (c.series === "reserve") return sitOut(c);
  c.run = {
    field: fieldOf(c).map((d) => ({ ...d, points: 0, wins: 0, podiums: 0, poles: 0, out: 0, places: [] })),
    big: bigRaces(c, SERIES[c.series].rounds),
    rounds: [],
  };
  return raceOn(c);
}

// Where that round is: [name, country, circuit].
function venue(c, r) {
  if (c.series === "f1") return CALENDAR[r];
  if (c.series === "kart") return [`Round ${r + 1}`, null, null];
  const [name, country, circuit] = JUNIOR_CALENDAR[c.series][r >> 1];
  return [`${name}, race ${(r % 2) + 1}`, country, circuit];
}

// Up to the next big race, or to the end of the season.
function raceOn(c) {
  const { rounds, big } = c.run;
  while (rounds.length < SERIES[c.series].rounds) {
    const wet = roll(c) < 0.15;
    const grid = gridOf(c);
    if (big.includes(rounds.length)) {
      c.phase = "raceday";
      c.day = { wet, grid, lights: hasLights(c), plans: PLANS.filter((p) => p.wet == null || p.wet === wet).map((p) => p.id) };
      return c;
    }
    runRace(c, wet, grid);
  }
  return endSeason(c);
}

// The start, as places in the field.
function gridOf(c) {
  const grid = c.run.field.map((d, i) => ({ i, v: d.pace + d.quali + bell(c, 2.1 * d.spread) })).sort(by((x) => x.v)).map((x) => x.i);
  c.run.field[grid[0]].poles += 1;
  return grid;
}

// Best first, and level on points it is wins, then the best result.
function standings(field) {
  const best = (d) => Math.min(...d.places.map((p) => p ?? 99));
  return [...field].sort((a, b) => b.points - a.points || b.wins - a.wins || best(a) - best(b) || b.pace - a.pace);
}

// How the driver goes about a big race. `pace` and `risk` are for that day only;
// a gamble (`odds`) pays off with `pace`, or costs `lose`.
const PLANS = [
  { id: "attack", label: "Attack from the first corner", skill: "duels", note: "Quicker, but it can end in the wall.", pace: 2.2, risk: 2.6, text: "You went for every gap." },
  { id: "own", label: "Drive your own race", note: "No heroics. See what comes.", pace: 0, risk: 1, text: "You drove your own race." },
  { id: "home", label: "Bring it home", note: "A little slower, and you will see the flag.", pace: -1.4, risk: 0.15, text: "You kept it clean, lap after lap." },
  { id: "stop", wet: false, label: "Stop once less than the others", skill: "tyres", note: "Will the tyres last? Nobody knows.", gamble: true, odds: 0.5, pace: 4, lose: -4, risk: 1, text: "The tyres lasted. The others stopped, and you did not.", bad: "The tyres gave up ten laps too soon." },
  { id: "slicks", wet: true, label: "Slicks on a wet track", skill: "wet", note: "If it dries, you are a genius.", gamble: true, odds: 0.45, pace: 6, lose: -4.5, risk: 1.5, text: "The track dried, and you were on the right tyres.", bad: "It did not dry. You skated around for an hour." },
];

// Everybody's race as a number, best first at the end; `mine` is what the driver
// makes of it.
const raceValue = (c, d, i, wet, sd, mine) =>
  d.pace - i * 0.16 * (d.climb ?? 1) + ((wet ? d.rain : d.dry) ?? 0) + bell(c, sd * d.spread) + (wet && d.me && c.me.style === "technical" ? 2.5 : 0) + (d.me ? mine : 0);
const outOdds = (d, wet, risk = 1) => 0.055 * Math.max(0.2, d.risk) * (wet ? 1.6 : 1) * (d.me ? risk : 1);
const isOut = (c, d, wet, risk = 1) => roll(c) < outOdds(d, wet, risk);

// A choice in a race as the page shows it: how likely it is to work for this
// very driver, how likely the race ends there, and which skill it hangs on.
function choiceView(c, own, wet, o, key, soFar = 1) {
  const skills = skillsOf(c);
  const risk = soFar * riskFor(skills, o.risk, key);
  const matters = key && (o.odds != null || o.risk > 1);
  return {
    label: o.label, note: o.note, gamble: o.odds != null, out: percent(Math.min(1, outOdds(own, wet, risk))),
    ...(o.odds != null ? { chance: percent(oddsFor(skills, o.odds, key)) } : {}), ...(matters ? { skill: labelOf(key), level: skills[key] } : {}),
  };
}

// A big race goes on in the head: better or worse than the car, and the rest of
// the season feels it. Returns what it did to the form.
const MOMENTUM = 0.9;
function momentum(c, own, field, place) {
  const due = field.filter((d) => d.pace > own.pace).length + 1;
  const by = tenth(place ? clamp((due - place) / 6, -1, 1) * MOMENTUM : -MOMENTUM);
  const form = clamp(c.now.form + by, -8, 8);
  own.pace += (form - c.now.form) * (c.series === "f1" ? 0.4 : 0.55);
  c.now.form = form;
  return by;
}

function runRace(c, wet, start) {
  const { field } = c.run;
  const order = start.map((k, i) => ({ d: field[k], out: isOut(c, field[k], wet), v: raceValue(c, field[k], i, wet, wet ? 4.2 : 2.8, 0) }));
  score(c, wet, start, order);
}

// Points and the line in the season's list, for an order that is still to be sorted.
function score(c, wet, start, order, big) {
  const { field, rounds } = c.run;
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
  const mine = order.findIndex((o) => o.d.me);
  const [name, country] = venue(c, rounds.length);
  rounds.push({
    name, country, wet, grid: start.findIndex((k) => field[k].me) + 1, place: order[mine].out ? null : mine + 1, winner: order[0].d.name,
    pos: standings(field).findIndex((d) => d.me) + 1, ...(big ? { big: true } : {}),
  });
  return order;
}

// A big race, first half: the plan does what it does, and then there is a call
// to make. What is still open stays open; nobody has retired yet.
// What a start is worth, in pace. Kept small: a career is made by its decisions,
// and the time comes from the browser, so nothing quicker than people are counts.
export const STARTS = [
  { under: 100, id: "early", pace: -1.6 },
  { under: 230, id: "great", pace: 1.2 },
  { under: 300, id: "good", pace: 0.6 },
  { under: 420, id: "fine", pace: 0 },
  { under: Infinity, id: "slow", pace: -0.9 },
];
export function startOf(ms) {
  if (ms === undefined) return STARTS[3];
  if (ms === null || !Number.isFinite(ms)) return STARTS[0];
  return STARTS.find((x) => ms < x.under);
}

// What a race is like halfway, for the `when` of a call.
function situationOf(c, round, wet, place, rival) {
  const [, , circuit] = venue(c, round);
  return {
    wet, rival, f1: c.series === "f1", kart: c.series === "kart", last: round === SERIES[c.series].rounds - 1, front: place <= 3, back: place >= 12,
    ...Object.fromEntries(Object.entries(TRACKS).map(([kind, list]) => [kind, list.includes(circuit)])),
  };
}

// The call for `who`, who keeps the ones they have had (`calls`, the latest
// last): first those that are new to them, then those that are longest ago. The
// more a call is about this very race, the likelier it is.
function nextCall(c, who, is) {
  const had = who.calls ?? (who.lastCall ? [who.lastCall] : []);
  const fits = CALLS.filter((x) => Object.entries(x.when || {}).every(([key, value]) => is[key] === value));
  const fresh = fits.filter((x) => !had.includes(x.id));
  const list = fresh.length ? fresh : [...fits].sort((a, b) => had.indexOf(a.id) - had.indexOf(b.id)).slice(0, Math.ceil(fits.length / 3));
  const call = pick(c, list.flatMap((x) => Array(1 + Object.values(x.when || {}).filter(Boolean).length).fill(x)));
  who.calls = [...had.filter((id) => id !== call.id), call.id];
  return call;
}

// What the page is told about a start; nothing if nobody made one.
export const startView = (ms) => (ms === undefined ? undefined : { id: startOf(ms).id, ms });
// A start as it comes from outside. It only counts where there are lights.
export const isStart = (ms) => ms == null || (Number.isInteger(ms) && ms >= 0 && ms <= 5000);

function firstHalf(c, plan, sent) {
  const ms = c.day.lights ? sent : undefined;
  const start = startOf(ms);
  const { wet, grid } = c.day;
  const { field } = c.run;
  const skills = skillsOf(c);
  const lucky = plan.odds == null || roll(c) < oddsFor(skills, plan.odds, plan.skill);
  const cars = grid.map((k, i) => ({ k, v: raceValue(c, field[k], i, wet, wet ? 3.8 : 2.5, (lucky ? plan.pace : plan.lose) + start.pace), i }));
  const half = [...cars].sort(by((x) => x.v - x.i * 0.3)).map((x) => x.k);
  const at = half.findIndex((k) => field[k].me);
  const near = half.findIndex((k) => field[k].rival);
  const names = { rival: c.rival?.name, mate: mateOf(c)?.name };
  const call = nextCall(c, c, situationOf(c, c.run.rounds.length, wet, at + 1, near >= 0 && Math.abs(near - at) <= 3));
  c.day = { ...c.day, risk: riskFor(skills, plan.risk, plan.skill), v: cars.map((x) => x.v), half, call: call.id, names };
  c.phase = "call";
  c.film = filmOf(c, plan.odds == null || lucky ? plan.text : plan.bad);
  if (ms !== undefined) c.film.cars[grid.findIndex((k) => field[k].me)].start = startView(ms);
  return c;
}

// The fight a call came down to, for the picture: who goes for it (`by`), on
// whom (`on`), as places in the film, and whether they get past. Nothing if the
// other car is not near.
export function duelOf({ grid, half }, field, i, call, lucky, names) {
  if (!call.duel) return null;
  const [kind, whom] = call.duel;
  const place = (k) => half.indexOf(grid[k]);
  const other = grid.findIndex((k, x) => (whom === "ahead" ? place(x) === place(i) - 1 : !!names[whom] && field[k].name === names[whom]));
  if (other < 0 || other === i || Math.abs(place(other) - place(i)) > 3) return null;
  return kind === "cover" ? { by: other, on: i, past: false, cover: true } : { by: i, on: other, past: lucky };
}

function secondHalf(c, call) {
  const { wet, grid, v, risk, names } = c.day;
  const { field } = c.run;
  const { skill } = CALLS.find((x) => x.id === c.day.call);
  const skills = skillsOf(c);
  const lucky = call.odds == null || roll(c) < oddsFor(skills, call.odds, skill);
  const order = grid.map((k, i) => ({
    d: field[k], out: isOut(c, field[k], wet, Math.max(risk, 0.15) * riskFor(skills, call.risk, skill)),
    v: v[i] + bell(c, (wet ? 1.8 : 1.3) * field[k].spread) + (field[k].me ? (lucky ? call.pace : call.lose) : 0),
  }));
  const film = filmOf(c, null);
  const duel = duelOf(c.day, field, grid.findIndex((k) => field[k].me), call, lucky, names);
  if (duel) film.duel = duel;
  score(c, wet, grid, order, true);
  const at = order.findIndex((o) => o.d.me);
  const { out } = order[at];
  const form = momentum(c, order[at].d, field, out ? null : at + 1);
  c.me.trust = clamp(c.me.trust + (call.trust || 0), -6, 6);
  c.film = {
    ...film, form, text: out ? "It ended early, with the car beside the track." : fill(lucky ? call.text : call.bad, { names }),
    cars: film.cars.map((x, i) => {
      const at = order.findIndex((o) => o.d === field[grid[i]]);
      return { ...x, end: at + 1, out: order[at].out };
    }),
  };
  c.day = null;
}

// What the page plays back, in grid order: where everybody was halfway, and
// after the second half (`end`) where they finished.
function filmOf(c, text) {
  const { field, rounds } = c.run;
  const [name, country, circuit] = venue(c, rounds.length);
  return {
    round: rounds.length + 1, name, country, circuit, wet: c.day.wet, lights: !!c.day.lights, text,
    cars: c.day.grid.map((k) => {
      const { name: who, team, color, me, rival } = field[k];
      return { name: who, team, color, me: !!me, rival: !!rival, mid: c.day.half.indexOf(k) + 1 };
    }),
  };
}

function endSeason(c) {
  const { field, rounds } = c.run;
  c.run = null;
  c.day = null;
  c.phase = "recap";
  const { table, teams } = tablesOf(c, field);
  return closeSeason(c, { field, rounds, table, teams, own: table.find((d) => d.me) });
}

// The final standings; the champion among the others is remembered.
function tablesOf(c, field) {
  const table = standings(field);
  if (c.series !== "f1") return { table, teams: null };
  const sum = new Map();
  for (const d of table) sum.set(d.team, (sum.get(d.team) || 0) + d.points);
  const teams = [...sum].map(([team, points]) => ({ team, points, color: c.teams.find((t) => t.name === team).color })).sort(by((t) => t.points));
  const champion = !table[0].me && table[0].p == null && c.drivers.find((d) => d.name === table[0].name);
  if (champion) champion.titles += 1;
  return { table, teams };
}

// What the season means for one driver (`own` in the table).
function closeSeason(c, { field, rounds, table, teams, own }) {
  const s = SERIES[c.series];
  const position = table.indexOf(own) + 1;
  // Where the car alone would have ended up.
  const share = c.series === "f1" ? 0.4 : 0.55;
  const skill = (c.me.ovr + c.now.form - (c.series === "f1" ? 86 : s.level)) * share;
  const due = [...field].sort(by((d) => d.pace - (d === own ? skill : 0))).indexOf(own) + 1;
  c.swing = due - position;
  const mate = c.series === "f1" ? table.find((d) => d !== own && d.team === own.team) : null;
  // Who of the two was better this year.
  const them = table.findIndex((d) => d.rival) + 1;
  if (them) c.rival[position < them ? "me" : "them"] += 1;
  const firstOf = (key, test) => (c.series === "f1" && !c.history.some((h) => h[key]) ? rounds.find(test)?.name : undefined);
  c.history.push({
    year: c.year, age: c.me.age, series: c.series, team: own.team, color: own.color, position, points: own.points, wins: own.wins,
    podiums: own.podiums, poles: own.poles, races: s.rounds, out: own.out, title: position === 1, teamTitle: teams?.[0].team === own.team,
    firstPodium: firstOf("firstPodium", (r) => r.place && r.place <= 3), firstWin: firstOf("firstWin", (r) => r.place === 1),
    ovr: Math.round(c.me.ovr),
  });
  c.season = {
    rival: them ? { name: c.rival.name, position: them, points: table[them - 1].points, me: c.rival.me, them: c.rival.them } : null,
    rounds, teams, champion: table[0].name, mate: mate && { name: mate.name, points: mate.points, position: table.indexOf(mate) + 1 },
    table: table.map((d) => ({ name: d.name, country: d.country, team: d.team, color: d.color, points: d.points, wins: d.wins, me: d === own, rival: !!d.rival, ...(d.p != null && d !== own ? { player: true } : {}) })),
  };
  const big = c.series === "f1" ? 1 : { kart: 0.15, f4: 0.25, f3: 0.4, f2: 0.6 }[c.series];
  c.me.fame = clamp(c.me.fame + big * ((position === 1 ? 22 : position <= 3 ? 9 : position <= 8 ? 3 : -2) + Math.min(10, own.wins * 1.5)), 0, 100);
  if (mate) c.me.trust = clamp(c.me.trust * 0.6 + (own.points >= mate.points ? 1.5 : -1.5), -6, 6);
  judge(c, position, mate && table.indexOf(mate) + 1);
  c.headline = headline(c, position, own, mate);
  return c;
}

// A year on the bench: Formula 1 goes on without you.
function sitOut(c) {
  c.phase = "recap";
  const t = teamOf(c, c.team);
  const order = [...c.drivers].sort(by((d) => teamOf(c, d.team).car * 0.6 + d.ovr * 0.4 + bell(c, 1.2)));
  order[0].titles += 1;
  c.swing = 0;
  c.earned = false;
  c.judged = null;
  c.history.push({ year: c.year, age: c.me.age, series: "reserve", team: t.name, color: t.color, promise: c.contract.promise ? t.id : null, ovr: Math.round(c.me.ovr) });
  c.season = { champion: order[0].name };
  c.headline = "A year behind the pit wall. You know every button on the car and have raced none of them.";
  return c;
}

function headline(c, position, own, mate) {
  const f1 = c.series === "f1";
  const before = c.history.slice(0, -1).filter((h) => h.series === "f1");
  if (position === 1) {
    if (!f1) return `Champion in ${SERIES[c.series].name}. Remember this one, they get harder.`;
    const n = before.filter((h) => h.title).length + 1;
    return n === 1 ? "World champion. The kid from the kart track is world champion." : `World champion for the ${ordinal(n)} time.`;
  }
  if (f1 && own.wins && !before.some((h) => h.wins)) return "Your first win in Formula 1. Nobody can take that one away.";
  if (f1 && own.podiums && !before.some((h) => h.podiums)) return "Your first podium in Formula 1. The champagne stings, and you do not mind.";
  if (f1 && !before.length) return "The first year in Formula 1 is done. Nobody sleeps much in it.";
  if (position <= 3) return "In the fight until the end. It is a good place to be and a bad place to finish.";
  if (own.out >= own.places.length / 4) return "Too many Sundays ended early.";
  if (c.swing >= 4) return "More than the car had in it. People noticed.";
  if (c.swing <= -4) return "The car could do more than that, and everybody knows it.";
  if (mate) return own.points >= mate.points ? `You finished ahead of ${mate.name}. In this sport that is the first question.` : `${mate.name} finished ahead of you in the same car.`;
  return position <= 8 ? "A solid year." : "A year to learn from.";
}
export const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;

// --- the winter: everybody a year older, some gone, some new

function winter(c) {
  ageDriver(c);
  c.year += 1;
  ageWorld(c);
  return c;
}

function ageDriver(c, pace = c.me.style === "technical" ? 1.12 : 1) {
  const last = c.history.at(-1);
  const { me } = c;
  const grow = (c.contract.grow || 1) * pace * (last.series === "reserve" ? 0.8 : 1);
  const g = growth(me.age, me.ovr, me.best);
  const boost = (last.title ? 0.6 : 0) + clamp((c.swing || 0) * 0.06, -0.4, 0.4);
  // Good years help, but nobody gets much further than they were made to.
  me.ovr = clamp(me.ovr + (g > 0 ? g * grow : g) + (me.ovr < me.best ? boost : Math.min(0, boost)) + bell(c, 0.4), 40, Math.max(me.ovr, me.best + 2));
  me.age += 1;
  me.skills = aged(skillsOf(c), me.age);
  c.season = null;
  c.headline = null;
  c.mate = null;
}

function ageWorld(c) {
  for (const d of c.drivers) {
    const age = c.year - d.born;
    d.ovr = clamp(d.ovr + growth(age, d.ovr, d.best) * (age >= 32 ? 0.8 : 1.5) + bell(c, 0.5), 70, 98);
  }
  c.drivers = c.drivers.filter((d) => {
    const age = c.year - d.born;
    // The rival is not the first to stop.
    const odds = d.rival && age < 37 ? 0 : age >= 46 ? 1 : age >= 41 ? 0.55 : age >= 37 ? 0.28 : age >= 32 && d.ovr < 83 ? 0.35 : d.ovr < 80 && age >= 26 ? 0.4 : 0;
    return roll(c) >= odds || rememberTitles(c, d);
  });
  fillSeats(c);
}

// Free seats go to the best driver of a slower team, and the last one free to
// somebody new. Your own seat is yours until you have signed elsewhere.
function fillSeats(c) {
  const taken = new Set([...c.drivers, ...c.past].map((d) => d.name));
  const teams = [...c.teams].sort(by((t) => t.car));
  const free = (t) => 2 - seatsOf(c, t.id).length - (c.crew ?? (c.series === "f1" ? [c.team] : [])).filter((id) => id === t.id).length;
  teams.forEach((t, i) => {
    while (free(t) > 0) {
      const below = new Set(teams.slice(i + 1).map((x) => x.id));
      const next = c.drivers.filter((d) => below.has(d.team) && d.ovr > 82).sort(by((d) => d.ovr + bell(c, 1.5)))[0];
      if (next) next.team = t.id;
      else {
        const age = 19 + int(c, 4);
        const best = 86 + Math.round(roll(c) * 11);
        c.drivers.push({ ...newcomer(c, taken), born: c.year - age, team: t.id, ovr: clamp(best - 5 - roll(c) * 5, 77, 88), best, titles: 0 });
      }
    }
  });
}

// --- the end

export function totalsOf(c) {
  const f1 = c.history.filter((h) => h.series === "f1");
  const sum = (k) => f1.reduce((n, h) => n + (h[k] || 0), 0);
  return {
    races: sum("races"), wins: sum("wins"), podiums: sum("podiums"), poles: sum("poles"), points: sum("points"),
    titles: f1.filter((h) => h.title).length, teamTitles: f1.filter((h) => h.teamTitle).length,
    juniorTitles: c.history.filter((h) => h.title && h.series !== "f1").length,
    best: Math.max(...c.history.map((h) => h.ovr), Math.round(c.me.ovr)),
  };
}

// What a career is worth: how often, and for how many of them (`per`) there is
// how much (`worth`). All but the junior titles are from Formula 1.
const WORTH = [
  ["titles", "World titles", 100], ["teamTitles", "Constructors' titles", 20], ["wins", "Wins", 10], ["podiums", "Podiums", 3], ["poles", "Poles", 3],
  ["points", "Race points", 1, 20], ["juniorTitles", "Junior titles", 10], ["races", "Races", 1, 10],
];
// The number careers are compared by.
export const scoreOf = (t) => Math.round(WORTH.reduce((sum, [key, , worth, per = 1]) => sum + (t[key] * worth) / per, 0));
// And how it comes together, for the page.
export const scoreParts = (t) => WORTH.map(([key, label, worth, per = 1]) => ({ label, count: t[key], worth, per, score: tenth((t[key] * worth) / per) }));

const RANKS = [[1500, "The greatest of all time"], [900, "All-time legend"], [500, "Hall of Famer"], [250, "Grand Prix great"], [100, "Race winner"], [30, "Points hunter"], [8, "Formula 1 driver"]];
export function rankOf(t, score = scoreOf(t)) {
  if (!t.races) return "The one who nearly made it";
  if (t.titles === 0 && score >= 500) return "The best without a title";
  if (t.wins === 0 && score >= 100) return "Always there, never first";
  return RANKS.find(([from]) => score >= from)?.[1] ?? "Formula 1 driver";
}

function finish(c, text) {
  const totals = totalsOf(c);
  c.phase = "over";
  c.offers = null;
  c.end = { totals, score: scoreOf(totals), rank: rankOf(totals), text: text || "You hang up the helmet. The phone rings twice, and you let it." };
  return c;
}

// --- what the page gets

// The decision while the cars are on the track.
function callView(c) {
  const call = CALLS.find((x) => x.id === c.day.call);
  const say = (t) => fill(t, c.day);
  const own = c.run.field.find((d) => d.me);
  return {
    title: say(call.title), text: say(call.text), place: c.day.half.findIndex((k) => c.run.field[k].me) + 1,
    options: call.options.map((o) => choiceView(c, own, c.day.wet, { ...o, label: say(o.label), note: o.note ?? "It works, or it really does not." }, call.skill, Math.max(c.day.risk ?? 1, 0.15))),
  };
}

// The one you keep meeting, and who was ahead at the end of how many seasons.
function rivalView(c) {
  const { name, country, me, them, f1 } = c.rival;
  const d = f1 && c.drivers.find((x) => x.rival);
  return { name, country, me, them, team: d ? teamOf(c, d.team).name : null, color: d ? teamOf(c, d.team).color : null, gone: !!f1 && !d };
}

// The morning of a big race: where you stand and what is at stake.
function dayView(c) {
  const { field, rounds } = c.run;
  const [name, country, circuit] = venue(c, rounds.length);
  const table = standings(field);
  const at = table.findIndex((d) => d.me);
  const me = table[at];
  const other = at ? table[0] : table[1];
  const total = SERIES[c.series].rounds;
  const left = total - rounds.length;
  const gap = Math.abs(me.points - other.points);
  const last = left === 1;
  const stake = !at
    ? (gap > left * 25 ? "The title is yours already. This one is for fun." : last ? `You lead by ${gap} from ${other.name}. Today decides the title.` : `You lead the championship by ${gap} from ${other.name}.`)
    : gap <= left * 25 ? (last ? `${other.name} leads by ${gap}. Win today, and it could still be yours.` : `${other.name} leads the championship, ${gap} points ahead of you.`)
      : last ? "The title is gone. A good last race would still look nice." : "The title is far away. A result like this one gets noticed, though.";
  return {
    round: rounds.length + 1, total, last, name, country, circuit, wet: c.day.wet, lights: !!c.day.lights, grid: c.day.grid.findIndex((k) => field[k].me) + 1,
    rival: c.day.grid.findIndex((k) => field[k].rival) + 1 || null,
    position: at + 1, points: me.points, stake, seriesName: SERIES[c.series].name, team: me.team,
    // Who stands where, for the picture of the grid.
    cars: c.day.grid.map((k) => {
      const { name: who, team, color, me: own, rival, p } = field[k];
      return { name: who, team, color, me: !!own, rival: !!rival, ...(p != null && !own ? { player: true } : {}) };
    }),
    options: c.day.plans.map((id) => PLANS.find((p) => p.id === id)).map((p) => choiceView(c, me, c.day.wet, p, p.skill)),
    rounds,
  };
}

export function viewOf(c) {
  const { me } = c;
  const seat = c.series === "f1" || c.series === "reserve" ? teamOf(c, c.team) : null;
  const offers = c.phase === "offers" ? c.offers.map((o) => {
    if (o.retire) return { retire: true };
    const goal = o.goal ? goalText(o.goal) : null;
    if (o.series !== "f1" && o.series !== "reserve") return { goal, series: SERIES[o.series].name, team: o.team, stars: starsOf(o.car), kart: o.series === "kart", kind: o.kind, note: o.again ? "One more year, in a car that can win the title." : o.note, again: !!o.again };
    const t = teamOf(c, o.team);
    return {
      goal, parts: !!o.parts, series: SERIES.f1.name, reserve: o.series === "reserve", team: t.name, color: t.color, stars: c.unknown ? null : starsOf(t.car), trend: c.unknown ? null : t.trend,
      fit: fitOf(me.style, t.trait), trait: t.trait, role: o.role ?? null, mate: o.mate ?? null, renewal: !!o.renewal, promised: !!o.promised, promise: !!o.promise,
    };
  }) : null;
  const totals = totalsOf({ ...c, history: c.history.length ? c.history : [{ ovr: 50 }] });
  const more = explained(1 - CAR_F1);
  const titles = [...c.drivers, ...c.past, { name: me.name, country: me.country, titles: totalsOf(c).titles, me: true }].filter((d) => d.titles).sort(by((d) => d.titles));
  return {
    phase: c.phase, year: c.year,
    me: { name: me.name, number: me.number, country: me.country, style: me.style, age: me.age, ovr: tenth(me.ovr), fame: Math.round(me.fame), known: fameOf(me.fame),
      // Last season's form is gone once the contracts are on the table.
      form: c.phase === "offers" ? 0 : tenth(c.now.form), team: seat?.name ?? c.team ?? null, color: seat?.color ?? null, kart: !c.series || c.series === "kart", type: typeOf(skillsOf(c)) },
    skills: SKILLS.map(({ key, label, text }) => ({ label, text, more: more[key], level: skillsOf(c)[key] })),
    rules: [
      { label: "Pace", text: `In Formula 1 the car is ${percent(CAR_F1)}% of your pace and you are ${percent(1 - CAR_F1)}%. Before that it is ${percent(CAR_JUNIOR)}% and ${percent(1 - CAR_JUNIOR)}%. Your part is Skill plus Form.` },
      { label: "Skill", text: `Grows by itself every winter, most of all when you are young, faster in a team that teaches well, and through decisions. It is not the same as Speed. A Formula 1 car that suits your style adds ${LIKES} to it, one that fights it takes ${LIKES} off.` },
      { label: "Big races", text: more.choices },
    ],
    training: c.phase === "training" ? { most: MOST, points: plansFor(skillsOf(c))[0].reduce((a, b) => a + b, 0), plans: plansFor(skillsOf(c)) } : null,
    goal: ["offers", "recap", "over"].includes(c.phase) || !c.contract?.goal ? null : goalText(c.contract.goal),
    field: SERIES[c.series]?.field ?? null,
    totals,
    score: { total: scoreOf(totals), parts: scoreParts(totals) },
    title: c.title, text: c.text, offers,
    event: c.event && { title: c.event.title, text: c.event.text, options: c.phase === "event" ? c.event.options : null, picked: c.event.picked, outcome: c.event.outcome, change: c.event.change },
    day: c.phase === "raceday" ? dayView(c) : c.phase === "call" ? callView(c) : null,
    rival: c.rival ? rivalView(c) : null,
    film: c.film ?? null,
    season: c.phase === "recap" ? { ...c.season, ...c.history.at(-1), seriesName: SERIES[c.series]?.name ?? "Formula 1 reserve", headline: c.headline, goal: c.judged ?? null } : null,
    history: c.history.map(({ ovr: _o, promise: _p, ...h }) => ({ ...h, seriesName: SERIES[h.series]?.name ?? "Reserve" })),
    records: titles.slice(0, 6).map(({ name, country, titles: n, me: own }) => ({ name, country, titles: n, me: !!own })),
    end: c.end ?? null,
  };
}

// The same rules for several drivers in one world: lib/roadParty.js.
export const inner = {
  PLANS, POINTS, PROJECTS, roll, int, pick, bell, by, clamp, newcomer, juniorOffers, worth, wants, teamOf, seatsOf, rememberTitles, shakeUp, nextEvent, apply, changeOf, fill,
  entryOf, f1Entry, juniorEntry, bigRaces, hasLights, venue, gridOf, standings, raceValue, isOut, startOf, startView, duelOf, situationOf, nextCall, tablesOf, closeSeason, momentum, goalFor, wanted, NEW_PARTS, ageDriver, ageWorld, fillSeats,
};
