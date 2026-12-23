// ---------------------------------------------------------------------------
// The daily games (/games): the rules, without a database.
//
// Two puzzles a day, the same for everybody: guess the driver and guess the
// circuit. And two games of skill, whose own rules are in lib/skillGames.js:
// Lights Out and Draw the Track. One in a Nabsillion is a quiz (lib/billion.js) and
// chess has a puzzle of the day (lib/chess.js). A day is a day in the league's time zone and a week runs Monday to
// Sunday. Reading the pools and storing the plays is services/gamesService.js.
// ---------------------------------------------------------------------------

export const GAMES = {
  driver: { tries: 8 },
  track: { tries: 6 },
  lights: { tries: 5 },
  draw: { tries: 1 },
  billion: { tries: 7 },
  chess: { tries: 3 },
};
// The ones with an answer to guess.
export const isPuzzle = (g) => g === "driver" || g === "track";

const ZONE = "Europe/Berlin";
const DAY_MS = 86_400_000;
const dayFmt = new Intl.DateTimeFormat("en-CA", { timeZone: ZONE, year: "numeric", month: "2-digit", day: "2-digit" });

// "2026-12-23", the league's date at that moment.
export function dayOf(now = new Date()) {
  return dayFmt.format(now);
}

export function shiftDay(day, n) {
  return new Date(Date.parse(`${day}T12:00:00Z`) + n * DAY_MS).toISOString().slice(0, 10);
}

// The Monday of that day's week.
export function weekStart(day) {
  const wd = new Date(`${day}T12:00:00Z`).getUTCDay();
  return shiftDay(day, -((wd + 6) % 7));
}

// The moment the next puzzles come out: midnight in the league's time zone,
// also in the two nights a year the clocks change.
export function nextPuzzleAt(now = new Date()) {
  const next = shiftDay(dayOf(now), 1);
  for (const hour of ["22", "23"]) {
    const t = new Date(`${shiftDay(next, -1)}T${hour}:00:00Z`);
    if (dayOf(t) === next) return t;
  }
  return new Date(`${next}T00:00:00Z`);
}

// What a solved puzzle is worth: 10 for the first guess, then 8, 6, 5, 4 …
const POINTS = [10, 8, 6, 5, 4, 3, 2, 1];
export function pointsFor(solved, guesses) {
  return solved ? POINTS[guesses - 1] ?? 1 : 0;
}

// --- comparing a guess with the answer ----------------------------------------

// A number: hit, close by or not, and which way the answer lies.
export function compareNumber(guess, answer, near) {
  if (guess == null || answer == null) return { state: guess === answer ? "hit" : "miss", dir: null };
  if (guess === answer) return { state: "hit", dir: null };
  return { state: Math.abs(guess - answer) <= near ? "near" : "miss", dir: answer > guess ? "up" : "down" };
}

// `teamKeys` is every team the driver ever raced for: guessing a driver of a
// team the answer used to be in is close.
export function compareDrivers(guess, answer) {
  const sameTeam = !!guess.teamKey && guess.teamKey === answer.teamKey;
  return {
    team: { state: sameTeam ? "hit" : answer.teamKeys.includes(guess.teamKey) ? "near" : "miss", dir: null },
    country: { state: guess.country && guess.country === answer.country ? "hit" : "miss", dir: null },
    rating: compareNumber(guess.rating, answer.rating, 3),
    starts: compareNumber(guess.starts, answer.starts, 5),
    wins: compareNumber(guess.wins, answer.wins, 2),
  };
}

const CONTINENTS = {
  Europe: "at az be ch cz de dk es fi fr gb hu it mc nl no pl pt ru se sm tr",
  "North America": "ca mx us",
  "South America": "ar br cl co uy",
  Asia: "ae bh cn id in jp kr kw my qa sa sg th vn",
  Africa: "ma za",
  Oceania: "au nz",
};
const CONTINENT_OF = new Map(
  Object.entries(CONTINENTS).flatMap(([name, codes]) => codes.split(" ").map((c) => [c, name]))
);
export const continentOf = (code) => CONTINENT_OF.get(code) || null;

export function compareTracks(guess, answer) {
  const a = continentOf(guess.country);
  return {
    country: { state: guess.country && guess.country === answer.country ? "hit" : "miss", dir: null },
    continent: { state: a && a === continentOf(answer.country) ? "hit" : "miss", dir: null },
    races: compareNumber(guess.races, answer.races, 1),
  };
}

// --- the piece of circuit on show ---------------------------------------------

// How much of the lap is drawn after that many wrong guesses.
const SHOWN = [0.15, 0.3, 0.5, 0.75, 1, 1];
export const shownFraction = (wrong) => SHOWN[Math.min(wrong, SHOWN.length - 1)];

// The first `fraction` of an outline ("M1,2 L3,4 … Z"), measured along the lap.
export function partialPath(path, fraction) {
  if (fraction >= 1) return path;
  const pts = [...path.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  if (/z\s*$/i.test(path) && pts.length) pts.push(pts[0]);
  const lens = pts.slice(1).map((p, i) => Math.hypot(p[0] - pts[i][0], p[1] - pts[i][1]));
  let left = lens.reduce((a, b) => a + b, 0) * fraction;
  const out = pts.slice(0, 1);
  for (let i = 0; i < lens.length && left > 0; i++) {
    const [a, b] = [pts[i], pts[i + 1]];
    const t = lens[i] > left ? left / lens[i] : 1;
    out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    left -= lens[i];
  }
  const r = (n) => Math.round(n * 10) / 10;
  return out.map((p, i) => `${i ? "L" : "M"}${r(p[0])},${r(p[1])}`).join(" ");
}

// --- the table ------------------------------------------------------------------

// Days in a row with at least one finished puzzle, counted back from today,
// or from yesterday while today's are still open. `days` is a Set.
export function streakOf(days, today) {
  let day = days.has(today) ? today : shiftDay(today, -1);
  let n = 0;
  while (days.has(day)) {
    n += 1;
    day = shiftDay(day, -1);
  }
  return n;
}

// Finished plays ({ discordId, day, points, solved, guesses }) as a ranking
// from `from` on (null = ever). Level on points: more puzzles solved, then
// fewer guesses; still level is a shared place.
export function rankPlays(plays, today, from = null) {
  const byMember = new Map();
  for (const p of plays) {
    const m = byMember.get(p.discordId) || { discordId: p.discordId, points: 0, solved: 0, played: 0, guesses: 0, days: new Set() };
    byMember.set(p.discordId, m);
    m.days.add(p.day);
    if (from && p.day < from) continue;
    m.played += 1;
    if (p.solved) {
      m.solved += 1;
      m.guesses += p.guesses;
    }
    m.points += p.points;
  }
  const rows = [...byMember.values()].filter((m) => m.played > 0);
  const order = (a, b) => b.points - a.points || b.solved - a.solved || a.guesses - b.guesses;
  rows.sort(order);
  let position = 0;
  return rows.map(({ days, guesses, ...m }, i) => {
    if (i === 0 || order(rows[i - 1], rows[i]) !== 0) position = i + 1;
    return { ...m, position, streak: streakOf(days, today) };
  });
}
