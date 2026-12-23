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

// The result as a Discord message that gives nothing away: one line of
// squares per guess.
export function shareText({ title, columns, state, day, url }) {
  const date = new Date(`${day}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const score = `${state.solved ? state.guesses.length : "X"}/${state.tries}`;
  const lines = state.guesses.map((g) => columns.map((c) => (g.correct ? SQUARE.hit : SQUARE[g.marks[c].state])).join(""));
  return [`NABS ${title}, ${date}: ${score}`, ...lines, url].join("\n");
}
