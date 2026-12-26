// ---------------------------------------------------------------------------
// What a driver of Road to F1 (lib/roadToF1.js) trains in the winter, and what
// it is worth on the road. Five skills from 0 to 10, two points a winter.
//
//   speed    qualifying            wet      pace in the rain
//   tyres    pace in the dry       duels    coming through the field
//   fitness  fewer retirements
// Each of them also decides how the choices of a race turn out: a plan or a
// call names its `skill`, and that makes a gamble likelier and a risk smaller.
// ---------------------------------------------------------------------------
export const MOST = 10;
export const POINTS_A_WINTER = 2;
export const SKILLS = [
  { key: "speed", label: "Speed", text: "Better places on the grid.", type: "Qualifying specialist" },
  { key: "wet", label: "Rain", text: "Quicker when it is wet.", type: "Rain specialist" },
  { key: "tyres", label: "Tyres", text: "Quicker in the dry, better strategy.", type: "Tyre whisperer" },
  { key: "duels", label: "Duels", text: "Comes through the field.", type: "Wheel-to-wheel fighter" },
  { key: "fitness", label: "Fitness", text: "Fewer mistakes, fewer retirements.", type: "Iron driver" },
];
const KEYS = SKILLS.map((s) => s.key);
// Where a driver of average training stands: nobody gains anything here.
const PAR = 7.5;
const TIRED_FROM = 33;
// Pace per level, on the day it counts.
const GAIN = { speed: 0.52, tyres: 0.14, wet: 0.75 };
const climbAt = (level) => Math.max(0, 1.3 - level * 0.1);
const steadyAt = (level) => 1.35 - level * 0.095;
const ODDS_A_LEVEL = 0.038;

export const beginner = () => Object.fromEntries(KEYS.map((k) => [k, 0]));
// A career from before there was training has done a bit of everything.
export const skillsOf = (c) => c.me.skills ?? Object.fromEntries(KEYS.map((k) => [k, Math.min(MOST, Math.round((c.history.length * POINTS_A_WINTER) / KEYS.length))]));

// Every way to spend the points of a winter, as points per skill.
export function plansFor(skills) {
  const room = KEYS.map((k) => MOST - skills[k]);
  const points = Math.min(POINTS_A_WINTER, room.reduce((a, b) => a + b, 0));
  const out = [];
  const go = (i, left, plan) => {
    if (i === KEYS.length) return void (left || out.push(plan));
    for (let n = Math.min(left, room[i]); n >= 0; n--) go(i + 1, left - n, [...plan, n]);
  };
  if (points) go(0, points, []);
  return out;
}
export const trained = (skills, plan) => Object.fromEntries(KEYS.map((k, i) => [k, skills[k] + plan[i]]));
// The body goes first.
export const aged = (skills, age) => (age < TIRED_FROM ? skills : { ...skills, speed: Math.max(0, skills.speed - 1), fitness: Math.max(0, skills.fitness - 1) });

// What they are worth to an entry in the field; see raceValue and gridOf.
export const edgeOf = (s) => ({
  quali: (s.speed - PAR) * GAIN.speed,
  dry: (s.tyres - PAR) * GAIN.tyres,
  rain: (s.wet - PAR) * GAIN.wet,
  climb: climbAt(s.duels),
  steady: steadyAt(s.fitness),
});
export const oddsFor = (skills, odds, key) => (odds == null ? null : key ? Math.min(0.92, Math.max(0.1, odds - 0.12 + skills[key] * ODDS_A_LEVEL)) : odds);
export const riskFor = (skills, risk = 1, key) => (risk > 1 && key ? 1 + (risk - 1) * (1.2 - skills[key] * 0.09) : risk);

export const typeOf = (skills) => {
  const best = Math.max(...KEYS.map((k) => skills[k]));
  const top = SKILLS.filter((s) => skills[s.key] === best);
  return best < 4 ? null : top.length > 1 ? "All-rounder" : top[0].type;
};
export const labelOf = (key) => SKILLS.find((s) => s.key === key)?.label ?? null;

// The same numbers in words, for the page. `share` is how much of the pace in
// Formula 1 is the driver: it turns pace into points of Skill, which people see.
const than = (x) => `${Math.abs(Math.round((x - 1) * 100))}% ${x > 1 ? "more" : "less"}`;
export function explained(share) {
  const skill = (key) => Math.round((GAIN[key] / share) * 10) / 10;
  return {
    speed: `Only for qualifying: each level is worth ${skill("speed")} points of Skill there. It does not make you quicker in the race, but you start further up.`,
    wet: `Only for wet races: each level is worth ${skill("wet")} points of Skill in the rain. In the dry it does nothing.`,
    tyres: `Your pace in dry races: each level is worth ${skill("tyres")} points of Skill. That is small, but most races are dry.`,
    duels: `How much a bad grid place holds you back. At level 0 it costs you ${than(climbAt(0))} than the others, at level ${MOST} ${than(climbAt(MOST))}.`,
    fitness: `How often you retire. At level 0 it is ${than(steadyAt(0))} often than the others, at level ${MOST} ${than(steadyAt(MOST))}.`,
    choices: `In the big races a choice can name one of the five. Each level then adds about ${Math.round(ODDS_A_LEVEL * 100)}% to the chance that a gamble works, and makes a risky move less likely to end your race.`,
  };
}
