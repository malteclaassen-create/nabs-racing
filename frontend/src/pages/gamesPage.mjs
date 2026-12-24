// The parts of the games page (Games.jsx) that need no React.

const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

// The options whose name fits what was typed, names that START with it first.
// A circuit is also found by its country. Nothing typed, nothing suggested.
export function matchNames(options, text) {
  const q = norm(text).trim();
  if (!q) return [];
  const rank = (o) => {
    const name = norm(o.name);
    if (name.startsWith(q)) return 0;
    if (name.split(/[^a-z0-9]+/).some((w) => w.startsWith(q))) return 1;
    if (name.includes(q)) return 2;
    return norm(o.countryName).startsWith(q) || norm(o.id).startsWith(q) ? 3 : null;
  };
  return options
    .map((o) => ({ o, r: rank(o) }))
    .filter((x) => x.r !== null)
    .sort((a, b) => a.r - b.r)
    .map((x) => x.o);
}

// "05:12:09"
export function timeLeft(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(s / 3600), Math.floor(s / 60) % 60, s % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

const SQUARE = { hit: "🟩", near: "🟨", miss: "⬛" };

// "23 Dec", or "endless" for a round of the endless mode.
const shortDate = (day) =>
  day === "endless" ? day : new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

// Lights Out as a Discord message.
export function lightsText({ state, day, url }) {
  const starts = state.attempts.map((a) => a.ms ?? (a.jump ? "jump" : "lost")).join(" · ");
  return [`NABS Lights Out, ${shortDate(day)}: ${state.best == null ? "no time" : `${state.best} ms`}`, starts, url].join("\n");
}

// Notes when the open question of One in a Nabsillion ends, the moment the server's
// answer is in. The question may only be looked at later (another tab of the
// page was open, or the page was reloaded), and its time runs on meanwhile.
export function withDeadline(game, now = Date.now()) {
  return game?.current ? { ...game, current: { ...game.current, endsAt: now + game.current.leftMs } } : game;
}

// One in a Nabsillion as a Discord message: the points of every question, but not
// what was asked or said.
export function billionText({ state, day, url }) {
  const rounds = state.rounds.map((r) => r.points || "0").join(" · ");
  return [`NABS One in a Nabsillion, ${shortDate(day)}: ${state.score} of 700`, rounds, url].join("\n");
}

// The chess puzzle as a Discord message: how it went, not which moves.
export function chessText({ state, day, url }) {
  const marks = SQUARE.miss.repeat(state.wrong.length) + (state.solved ? SQUARE.hit : "");
  return [`NABS Chess puzzle, ${shortDate(day)}: ${state.solved ? "solved" : "not solved"}`, marks, url].join("\n");
}

// The line under a drawing that is shared as a picture.
export const drawText = ({ day }) => `NABS Draw the Track, ${shortDate(day)}`;

// At most `max` points of a line, evenly picked, the last one always kept.
export function thinned(pts, max) {
  if (pts.length <= max) return pts;
  return Array.from({ length: max }, (_, i) => pts[Math.round((i * (pts.length - 1)) / (max - 1))]);
}

// The result as a Discord message that gives nothing away: one line of
// squares per guess.
export function shareText({ title, columns, state, day, url }) {
  const score = `${state.solved ? state.guesses.length : "X"}/${state.tries}`;
  const lines = state.guesses.map((g) => columns.map((c) => (g.correct ? SQUARE.hit : SQUARE[g.marks[c].state])).join(""));
  return [`NABS ${title}, ${shortDate(day)}: ${score}`, ...lines, url].join("\n");
}

// How far the piece of road on the empty pad reaches behind the start line and
// ahead of it: no further than the frame, the circuit never leaves that.
export function roadInFrame({ x, y, dx, dy }, [fx, fy, w, h]) {
  const room = (sx, sy) =>
    Math.min(sx > 0 ? (fx + w - x) / sx : sx < 0 ? (fx - x) / sx : Infinity, sy > 0 ? (fy + h - y) / sy : sy < 0 ? (fy - y) / sy : Infinity);
  return [Math.max(0, Math.min(60, room(-dx, -dy))), Math.max(0, Math.min(170, room(dx, dy)))].map(Math.round);
}

// --- Road to F1

export const ordinal = (n) => `${n}${n % 100 > 10 && n % 100 < 14 ? "th" : { 1: "st", 2: "nd", 3: "rd" }[n % 10] || "th"}`;

export const trendOf = (t) => (t >= 2 ? "Improving fast" : t === 1 ? "Improving" : t === 0 ? "Stable" : t === -1 ? "Getting slower" : "Falling back fast");

// A finished career as a Discord message.
export function roadText({ career: { me, end }, url }) {
  const { titles, wins, podiums, races } = end.totals;
  const some = (n, one) => `${n} ${one}${n === 1 ? "" : "s"}`;
  return [`NABS Road to F1: ${me.name} #${me.number}, ${end.rank}`, `${some(titles, "title")}, ${some(wins, "win")}, ${some(podiums, "podium")} in ${some(races, "race")}. Score ${end.score}`, url].join("\n");
}

// Road to F1 together: what the server just said on top of what the page has.
// `idle` is nothing new, `same` only who has picked. An answer that was
// overtaken by a newer one is dropped, unless the server has restarted since.
export function mergeParty(old, next, now) {
  if (next.idle && old) return old;
  const [boot, v] = next.v.split(".");
  const [oldBoot, oldV] = (old?.v || "").split(".");
  if (boot === oldBoot && Number(v) < Number(oldV)) return old;
  return next.same ? { ...old, ...next, at: now } : { ...next, at: now };
}

// How a race of several careers ended, as a Discord message.
export function partyText({ result, url }) {
  const line = (r, i) => `${i + 1}. ${r.name} #${r.number}: ${r.score} (${r.totals.titles} ${r.totals.titles === 1 ? "title" : "titles"}, ${r.totals.wins} ${r.totals.wins === 1 ? "win" : "wins"})`;
  return ["NABS Road to F1, together", ...result.map(line), url].join("\n");
}
