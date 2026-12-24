// What the Members tab's driver picker lists (DriverPicker.jsx): one entry per
// person, and which of them fit what was typed.

export const norm = (s) =>
  (s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]/g, "");

// One entry per person out of the server's unclaimed rows, which hold a row
// per running season. The row that stands for them is the one linking should
// land on:
//   1. in a season the newcomer already has a new row in (`seasonIds`): the
//      server folds the new row into it, which only works within one season,
//   2. one with a typed-in Discord id, so that the wrong id gets replaced,
//   3. else the first.
// Every entry carries `rows`, all the rows it stands for.
export function onePerPerson(rows, seasonIds = new Set()) {
  const rank = (d) => (seasonIds.has(d.seasonId) ? 2 : 0) + (d.preEnteredId ? 1 : 0);
  const groups = new Map();
  for (const d of rows) {
    const key = d.personKey || d.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(d);
  }
  return [...groups.values()].map((list) => ({
    ...list.reduce((best, d) => (rank(d) > rank(best) ? d : best)),
    rows: list,
  }));
}

// "Reserve · F1 Friday Season 8", once per season they are on.
export const rowPlace = (d) =>
  [d.team?.name, [d.seriesName, d.seasonName].filter(Boolean).join(" ")].filter(Boolean).join(" · ");

// The entries whose name or Discord name holds the typed text, names that
// start with it first. Nothing typed lists everybody.
export function matchDrivers(options, text) {
  const raw = text.trim().toLowerCase();
  if (!raw) return options;
  const q = norm(text);
  // A name can be all symbols or another alphabet, which norm() empties.
  const has = (s) => (q ? norm(s).includes(q) : (s || "").toLowerCase().includes(raw));
  const starts = (s) => (q ? norm(s).startsWith(q) : (s || "").toLowerCase().startsWith(raw));
  const names = (o) => (o.rows || [o]).flatMap((r) => [r.name, r.discordName]);
  const hits = options.filter((o) => names(o).some(has));
  return [...hits.filter((o) => starts(o.name)), ...hits.filter((o) => !starts(o.name))];
}
