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
// phase: "offers" -> ("event" -> "outcome") -> "raceday" (once or twice) -> "recap"
// -> "offers" ... "over"
// ---------------------------------------------------------------------------
import { CALENDAR, JUNIOR_CALENDAR, F1_DRIVERS, F1_TEAMS, FIRST_YEAR, NEW_NAMES, PAST_TITLES, SERIES } from "../data/roadToF1.js";
import { EVENTS } from "../data/roadEvents.js";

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

export function begin({ name, number, country, style }, seed) {
  const c = {
    dice: seed | 0,
    me: { name, number, country, style, age: START_AGE, ovr: 50, best: 0, fame: 0, trust: 0 },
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
  c.me.best = 81 + Math.round(roll(c) * 11);
  for (const t of c.teams) t.trend = int(c, 3) - 1;
  c.regs = FIRST_YEAR + 3 + int(c, 3);
  c.offers = juniorOffers(c, "kart");
  c.title = "Your first contract";
  c.text = "Three karting teams have seen you race in the rain. They all want an answer by Monday.";
  return c;
}

// --- contracts

const PROJECTS = [
  { kind: "win", car: 88, grow: 0.85, note: "The best kit in the field. Win with it, or people will ask why not." },
  { kind: "balanced", car: 81, grow: 1.05, note: "A decent car and people who have time for you." },
  { kind: "learn", car: 74, grow: 1.35, note: "A slow car and the best teachers. You leave as a better driver." },
];

function juniorOffers(c, series, projects = PROJECTS) {
  const teams = shuffled(c, SERIES[series].teams);
  return projects.map((p, i) => ({ series, team: teams[i], ...p, car: p.car + int(c, 5) - 2 }));
}

// What the paddock thinks of the driver: how good, how the last year went
// against what the car could do, and what the last boss says.
const worth = (c) => c.me.ovr + c.me.fame / 25 + clamp(c.swing || 0, -5, 5) * 0.5 + clamp(c.me.trust, -5, 5) * 0.35;
const wants = (car) => 75 + (car - 66) * 0.47;

function f1Offer(c, team, extra = {}) {
  const mates = seatsOf(c, team.id).sort(by((d) => d.ovr));
  // Whoever is the weaker of the two has to go, unless the seat is your own.
  const mate = mates[0];
  return { series: "f1", team: team.id, mate: mate?.name ?? null, role: !mate || c.me.ovr >= mate.ovr ? 1 : 2, ...extra };
}

function f1Offers(c) {
  const own = c.series === "f1" ? teamOf(c, c.team) : null;
  const w = worth(c);
  const rookie = !c.history.some((h) => h.series === "f1");
  const open = c.teams
    .filter((t) => t !== own && wants(t.car) <= w + bell(c, 1.5) && (!rookie || t.car < 85 || w > 87))
    .sort(by((t) => t.car + bell(c, 4)));
  const list = [];
  if (own && wants(own.car) - 4 <= w) list.push(f1Offer(c, own, { renewal: true }));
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

export function choose(old, option) {
  if (!Number.isInteger(option)) throw new RangeError("no such option");
  const c = structuredClone(old);
  c.film = null;
  if (c.phase === "offers") {
    const o = c.offers[option];
    if (!o) throw new RangeError("no such option");
    if (o.retire) return finish(c, null);
    return sign(c, o);
  }
  if (c.phase === "event") {
    const o = EVENTS.find((e) => e.id === c.event.id).options[option];
    if (!o) throw new RangeError("no such option");
    const out = o.odds == null || roll(c) < o.odds ? o.then : o.else;
    apply(c, out);
    c.phase = "outcome";
    c.event = { ...c.event, picked: o.label, outcome: fill(out.text, c.event), change: changeOf(out) };
    return c;
  }
  if (c.phase === "raceday") {
    const plan = PLANS.find((p) => p.id === c.day.plans[option]);
    if (!plan) throw new RangeError("no such option");
    const { wet, grid } = c.day;
    c.day = null;
    runRace(c, wet, grid, plan);
    return raceOn(c);
  }
  if (option !== 0) throw new RangeError("no such option");
  if (c.phase === "outcome") return race(c);
  if (c.phase === "recap") return openMarket(winter(c));
  throw new RangeError("the career is over");
}

function sign(c, o) {
  c.offers = null;
  c.now = { car: 0, form: 0, risk: 0 };
  c.contract = o;
  if (o.series === "f1") {
    // The seat is made free, and whoever had it takes yours or goes home.
    const before = c.series === "f1" ? c.team : null;
    if (before !== o.team) {
      const out = seatsOf(c, o.team).sort((a, b) => a.ovr - b.ovr)[0];
      if (before) out.team = before;
      else c.drivers = c.drivers.filter((d) => d !== out || rememberTitles(c, d));
      c.me.trust = 0;
    }
  }
  const left = c.series === "f1" && o.series !== "f1";
  c.series = o.series;
  c.team = o.team;
  if (left) fillSeats(c);
  if (o.series === "f1" || o.series === "reserve") shakeUp(c);
  const e = nextEvent(c);
  if (!e) return race(c);
  c.phase = "event";
  c.event = e;
  return c;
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

function nextEvent(c) {
  if (c.series === "reserve" || roll(c) > EVENT_ODDS) return null;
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
    ? { team: teamOf(c, c.team).name, mate: seatsOf(c, c.team)[0].name, rival: pick(c, c.drivers.filter((d) => d.team !== c.team).sort(by((d) => d.ovr)).slice(0, 5)).name }
    : { team: c.contract.team, mate: newcomer(c, taken).name, rival: newcomer(c, taken).name };
  c.mate = names.mate;
  const ev = { id: e.id, names };
  return { ...ev, title: fill(e.title, ev), text: fill(e.text, ev), options: e.options.map((o) => ({ label: fill(o.label, ev), gamble: o.odds != null })) };
}

function apply(c, { ovr = 0, fame = 0, trust = 0, car = 0, form = 0, risk = 0 }) {
  c.me.ovr = clamp(c.me.ovr + ovr, 40, Math.max(c.me.ovr, c.me.best + 3));
  c.me.fame = clamp(c.me.fame + fame, 0, 100);
  c.me.trust = clamp(c.me.trust + trust, -6, 6);
  c.now.car += car;
  c.now.form += form;
  c.now.risk += risk;
}
// What the page says about it: which way each thing went, not by how much.
const LABELS = { ovr: "Skill", form: "Form", car: "Car", fame: "Fame", trust: "Team" };
const changeOf = (fx) => [
  ...Object.entries(LABELS).filter(([k]) => fx[k]).map(([k, label]) => ({ label, up: fx[k] > 0 })),
  ...(fx.risk ? [{ label: "Reliability", up: fx.risk < 0 }] : []),
];

// --- a season

function fieldOf(c) {
  const { me } = c;
  const quirks = { aggressive: { quali: 1.6, spread: 1.15, risk: 1.5 }, technical: { quali: 0.3, spread: 1, risk: 1 }, consistent: { quali: -0.3, spread: 0.75, risk: 0.55 } }[me.style];
  const own = { me: true, name: me.name, country: me.country, ...quirks };
  if (c.series === "f1") {
    const t = teamOf(c, c.team);
    const fit = [-1.8, 0, 1.8][fitOf(me.style, t.trait) + 1];
    return [
      { ...own, team: t.name, color: t.color, pace: (t.car + c.now.car) * 0.6 + (me.ovr + c.now.form + fit) * 0.4, risk: own.risk * (1 + c.now.risk) },
      ...c.drivers.filter((d) => d.team !== c.team || d.name === mateOf(c)?.name).map((d) => {
        const dt = teamOf(c, d.team);
        return { name: d.name, country: d.country, team: dt.name, color: dt.color, pace: dt.car * 0.6 + d.ovr * 0.4, quali: 0, spread: 1, risk: 1 };
      }),
    ];
  }
  const s = SERIES[c.series];
  const taken = new Set([c.mate]);
  const rivals = Array.from({ length: s.field - 1 }, (_, i) => {
    const project = i === 0 ? c.contract.car : 72 + roll(c) * 18;
    const who = i === 0 && c.mate ? { name: c.mate, country: null } : newcomer(c, taken);
    return { ...who, team: i === 0 ? c.contract.team : pick(c, s.teams.filter((x) => x !== c.contract.team)), color: null, pace: project * 0.45 + (s.level + bell(c, 4.5)) * 0.55, quali: 0, spread: 1, risk: 1 };
  });
  return [{ ...own, team: c.contract.team, color: null, pace: (c.contract.car + c.now.car) * 0.45 + (me.ovr + c.now.form) * 0.55, risk: own.risk * (1 + c.now.risk) }, ...rivals];
}
const mateOf = (c) => (c.series === "f1" ? seatsOf(c, c.team)[0] : null);

// The weekends the driver has a say in: one in karts, else one on the way and
// the last one. Everything between is worked out at once.
function bigRaces(c, rounds) {
  return c.series === "kart" ? [rounds - 1] : [2 + int(c, rounds - 5), rounds - 1];
}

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
      c.day = { wet, grid, plans: PLANS.filter((p) => p.wet == null || p.wet === wet).map((p) => p.id) };
      return c;
    }
    runRace(c, wet, grid, null);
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
  { id: "attack", label: "Attack from the first corner", note: "Quicker, but it can end in the wall.", pace: 2.2, risk: 2.6, text: "You went for every gap." },
  { id: "own", label: "Drive your own race", note: "No heroics. See what comes.", pace: 0, risk: 1, text: "You drove your own race." },
  { id: "home", label: "Bring it home", note: "A little slower, and you will see the flag.", pace: -1.4, risk: 0.15, text: "You kept it clean, lap after lap." },
  { id: "stop", wet: false, label: "Stop once less than the others", note: "Will the tyres last? Nobody knows.", gamble: true, odds: 0.5, pace: 4, lose: -4, risk: 1, text: "The tyres lasted. The others stopped, and you did not.", bad: "The tyres gave up ten laps too soon." },
  { id: "slicks", wet: true, label: "Slicks on a wet track", note: "If it dries, you are a genius.", gamble: true, odds: 0.45, pace: 6, lose: -4.5, risk: 1.5, text: "The track dried, and you were on the right tyres.", bad: "It did not dry. You skated around for an hour." },
];

function runRace(c, wet, start, plan) {
  const { field, rounds } = c.run;
  const lucky = plan?.odds == null || roll(c) < plan.odds;
  const extra = plan ? (lucky ? plan.pace : plan.lose) : 0;
  const order = start
    .map((k, i) => {
      const d = field[k];
      return {
        d, out: roll(c) < 0.055 * Math.max(0.2, d.risk) * (wet ? 1.6 : 1) * (d.me && plan ? plan.risk : 1),
        v: d.pace - i * 0.16 + bell(c, (wet ? 4.2 : 2.8) * d.spread) + (wet && d.me && c.me.style === "technical" ? 2.5 : 0) + (d.me ? extra : 0),
      };
    })
    .sort((a, b) => a.out - b.out || b.v - a.v);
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
  const [name, country, circuit] = venue(c, rounds.length);
  rounds.push({
    name, country, wet, grid: start.findIndex((k) => field[k].me) + 1, place: order[mine].out ? null : mine + 1, winner: order[0].d.name,
    pos: standings(field).findIndex((d) => d.me) + 1, ...(plan ? { big: true } : {}),
  });
  if (!plan) return;
  // What the page plays back: where everybody started and where they ended up.
  c.film = {
    round: rounds.length, name, country, circuit, wet, plan: plan.label,
    text: order[mine].out ? "It ended early, with the car beside the track." : lucky ? plan.text : plan.bad,
    cars: start.map((k) => {
      const at = order.findIndex((o) => o.d === field[k]);
      return { name: field[k].name, team: field[k].team, color: field[k].color, me: !!field[k].me, end: at + 1, out: order[at].out };
    }),
  };
}

function endSeason(c) {
  const s = SERIES[c.series];
  const { field, rounds } = c.run;
  c.run = null;
  c.day = null;
  c.phase = "recap";
  const table = standings(field);
  const own = table.find((d) => d.me);
  const position = table.indexOf(own) + 1;
  // Where the car alone would have ended up.
  const due = [...field].sort(by((d) => d.pace - (d.me ? (c.me.ovr + c.now.form) * (c.series === "f1" ? 0.4 : 0.55) - (c.series === "f1" ? 86 : s.level) * (c.series === "f1" ? 0.4 : 0.55) : 0))).indexOf(own) + 1;
  c.swing = due - position;
  const mate = c.series === "f1" ? table.find((d) => !d.me && d.team === own.team) : null;

  let teams = null;
  if (c.series === "f1") {
    const sum = new Map();
    for (const d of table) sum.set(d.team, (sum.get(d.team) || 0) + d.points);
    teams = [...sum].map(([team, points]) => ({ team, points, color: c.teams.find((t) => t.name === team).color })).sort(by((t) => t.points));
    if (position > 1) c.drivers.find((d) => d.name === table[0].name).titles += 1;
  }
  const teamName = c.series === "f1" ? own.team : c.contract.team;
  c.history.push({
    year: c.year, age: c.me.age, series: c.series, team: teamName, color: own.color, position, points: own.points, wins: own.wins,
    podiums: own.podiums, poles: own.poles, races: s.rounds, out: own.out, title: position === 1, teamTitle: teams?.[0].team === teamName,
    ovr: Math.round(c.me.ovr),
  });
  c.season = {
    rounds, teams, champion: table[0].name, mate: mate && { name: mate.name, points: mate.points, position: table.indexOf(mate) + 1 },
    table: table.map((d) => ({ name: d.name, country: d.country, team: d.team, color: d.color, points: d.points, wins: d.wins, me: !!d.me })),
  };
  const big = c.series === "f1" ? 1 : { kart: 0.15, f4: 0.25, f3: 0.4, f2: 0.6 }[c.series];
  c.me.fame = clamp(c.me.fame + big * ((position === 1 ? 22 : position <= 3 ? 9 : position <= 8 ? 3 : -2) + Math.min(10, own.wins * 1.5)), 0, 100);
  if (mate) c.me.trust = clamp(c.me.trust * 0.6 + (own.points >= mate.points ? 1.5 : -1.5), -6, 6);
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
  const last = c.history.at(-1);
  const { me } = c;
  const grow = (c.contract.grow || 1) * (me.style === "technical" ? 1.12 : 1) * (last.series === "reserve" ? 0.8 : 1);
  const g = growth(me.age, me.ovr, me.best);
  const boost = (last.title ? 0.6 : 0) + clamp((c.swing || 0) * 0.06, -0.4, 0.4);
  // Good years help, but nobody gets much further than they were made to.
  me.ovr = clamp(me.ovr + (g > 0 ? g * grow : g) + (me.ovr < me.best ? boost : Math.min(0, boost)) + bell(c, 0.4), 40, Math.max(me.ovr, me.best + 2));
  me.age += 1;
  c.year += 1;
  c.season = null;
  c.headline = null;
  c.mate = null;
  for (const d of c.drivers) {
    const age = c.year - d.born;
    d.ovr = clamp(d.ovr + growth(age, d.ovr, d.best) * (age >= 32 ? 0.8 : 1.5) + bell(c, 0.5), 70, 98);
  }
  c.drivers = c.drivers.filter((d) => {
    const age = c.year - d.born;
    const odds = age >= 46 ? 1 : age >= 41 ? 0.55 : age >= 37 ? 0.28 : age >= 32 && d.ovr < 83 ? 0.35 : d.ovr < 80 && age >= 26 ? 0.4 : 0;
    return roll(c) >= odds || rememberTitles(c, d);
  });
  fillSeats(c);
  return c;
}

// Free seats go to the best driver of a slower team, and the last one free to
// somebody new. Your own seat is yours until you have signed elsewhere.
function fillSeats(c) {
  const taken = new Set([...c.drivers, ...c.past].map((d) => d.name));
  const teams = [...c.teams].sort(by((t) => t.car));
  const free = (t) => 2 - seatsOf(c, t.id).length - (c.series === "f1" && c.team === t.id ? 1 : 0);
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

// The number careers are compared by.
export function scoreOf(t) {
  return Math.round(t.titles * 100 + t.teamTitles * 20 + t.wins * 10 + t.podiums * 3 + t.poles * 3 + t.points / 20 + t.juniorTitles * 10 + t.races / 10);
}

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
    round: rounds.length + 1, total, last, name, country, circuit, wet: c.day.wet, grid: c.day.grid.findIndex((k) => field[k].me) + 1,
    position: at + 1, points: me.points, stake, seriesName: SERIES[c.series].name, team: me.team,
    options: c.day.plans.map((id) => PLANS.find((p) => p.id === id)).map(({ label, note, gamble }) => ({ label, note, gamble: !!gamble })),
    rounds,
  };
}

export function viewOf(c) {
  const { me } = c;
  const seat = c.series === "f1" || c.series === "reserve" ? teamOf(c, c.team) : null;
  const offers = c.phase === "offers" ? c.offers.map((o) => {
    if (o.retire) return { retire: true };
    if (o.series !== "f1" && o.series !== "reserve") return { series: SERIES[o.series].name, team: o.team, stars: starsOf(o.car), kart: o.series === "kart", kind: o.kind, note: o.again ? "One more year, in a car that can win the title." : o.note, again: !!o.again };
    const t = teamOf(c, o.team);
    return {
      series: SERIES.f1.name, reserve: o.series === "reserve", team: t.name, color: t.color, stars: c.unknown ? null : starsOf(t.car), trend: c.unknown ? null : t.trend,
      fit: fitOf(me.style, t.trait), trait: t.trait, role: o.role ?? null, mate: o.mate ?? null, renewal: !!o.renewal, promised: !!o.promised, promise: !!o.promise,
    };
  }) : null;
  const titles = [...c.drivers, ...c.past, { name: me.name, country: me.country, titles: totalsOf(c).titles, me: true }].filter((d) => d.titles).sort(by((d) => d.titles));
  return {
    phase: c.phase, year: c.year,
    me: { name: me.name, number: me.number, country: me.country, style: me.style, age: me.age, ovr: Math.round(me.ovr), fame: fameOf(me.fame), team: seat?.name ?? c.team ?? null, color: seat?.color ?? null, kart: !c.series || c.series === "kart" },
    field: SERIES[c.series]?.field ?? null,
    totals: totalsOf({ ...c, history: c.history.length ? c.history : [{ ovr: 50 }] }),
    title: c.title, text: c.text, offers,
    event: c.event && { title: c.event.title, text: c.event.text, options: c.phase === "event" ? c.event.options : null, picked: c.event.picked, outcome: c.event.outcome, change: c.event.change },
    day: c.phase === "raceday" ? dayView(c) : null,
    film: c.film ?? null,
    season: c.phase === "recap" ? { ...c.season, ...c.history.at(-1), seriesName: SERIES[c.series]?.name ?? "Formula 1 reserve", headline: c.headline } : null,
    history: c.history.map(({ ovr: _o, promise: _p, ...h }) => ({ ...h, seriesName: SERIES[h.series]?.name ?? "Reserve" })),
    records: titles.slice(0, 6).map(({ name, country, titles: n, me: own }) => ({ name, country, titles: n, me: !!own })),
    end: c.end ?? null,
  };
}
