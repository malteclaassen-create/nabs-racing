// ---------------------------------------------------------------------------
// The /pace table (pages/RacePace.jsx): sorting and the ranking numbers. The
// numbers themselves are worked out ahead of time from the race server's raw
// files and shipped as data/racePace.json; nothing here recomputes them.
// ---------------------------------------------------------------------------

// Drivers with fewer rounds than this are listed but not given a rank.
export const MIN_ROUNDS = 3;

// The value a column sorts by. Season columns read the nested season block.
export function sortValue(d, key) {
  if (key === "s6" || key === "s7" || key === "s8") return d.season?.[key.slice(1)]?.gap ?? null;
  if (key === "name") return d.name.toLowerCase();
  return d[key] ?? null;
}

// Sorted copy. Blanks always go last, whichever way the column is sorted, so
// "no S6 rounds" never tops the S6 column.
export function sortDrivers(list, key, dir = "asc") {
  const sign = dir === "desc" ? -1 : 1;
  return [...list].sort((a, b) => {
    const va = sortValue(a, key);
    const vb = sortValue(b, key);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (va < vb) return -sign;
    if (va > vb) return sign;
    return 0;
  });
}

// Rank by average gap among the drivers with enough rounds: Map name -> rank.
export function ranks(list) {
  const out = new Map();
  sortDrivers(list.filter((d) => d.rounds >= MIN_ROUNDS), "gap").forEach((d, i) => out.set(d.name, i + 1));
  return out;
}

// "0.52%", "–" for none.
export function fmtPct(v, blank = "–") {
  return v == null ? blank : `${v.toFixed(2)}%`;
}

// "+0.413" seconds, "0.000" for the fastest.
export function fmtGapS(ms, blank = "–") {
  if (ms == null) return blank;
  return ms === 0 ? "0.000" : `+${(ms / 1000).toFixed(3)}`;
}
