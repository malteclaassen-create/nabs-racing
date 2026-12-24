import { useState } from "react";

// ---------------------------------------------------------------------------
// What the tables on /games share: each one shows its top few and folds out to
// everybody.
// ---------------------------------------------------------------------------

// `shown` are the rows to draw, `more` the button to put under them (null when
// everybody fits anyway).
export function useFold(rows, top, className = "border-t border-border px-5") {
  const [all, setAll] = useState(false);
  const list = rows || [];
  return {
    all,
    shown: all ? list : list.slice(0, top),
    more: list.length > top && (
      <button
        type="button"
        onClick={() => setAll((v) => !v)}
        aria-expanded={all}
        className={`block w-full py-3 text-center text-xs font-semibold text-link transition hover:bg-surface2 ${className}`}
      >
        {all ? `Show top ${top}` : `Show all ${list.length}`}
      </button>
    ),
  };
}

// Who won how often, for chess and the quiz duel.
export function WinsTable({ rows }) {
  const { shown, more } = useFold(rows, 8, "border-t border-border");
  return (
    <>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-right text-xs text-light">
            <th className="py-1 text-left font-normal">Player</th>
            <th className="w-12 font-normal">Won</th>
            <th className="w-14 font-normal">Drawn</th>
            <th className="w-12 font-normal">Lost</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {shown.map((r, i) => (
            <tr key={i} className="text-right font-mono tabular-nums text-medium">
              <td className={`max-w-0 truncate py-2 text-left font-sans ${r.me ? "font-bold text-dark" : ""}`}>{r.name}</td>
              <td className="font-bold text-dark">{r.won}</td>
              <td>{r.drawn}</td>
              <td>{r.lost}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {more}
    </>
  );
}
