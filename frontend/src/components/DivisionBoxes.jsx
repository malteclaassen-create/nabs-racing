import SlidingTabs from "./SlidingTabs.jsx";

// ---------------------------------------------------------------------------
// The round header's session switch on an evening with two divisions: the
// division's name over its own Race | Quali buttons, Div 1 and Div 2 side by
// side (13Bot's sketch, without boxes round them). Where you are shows twice:
// that division's name is the bright one, and its button carries the pill.
//
// groups: [{ div, label, items: [{ key, label }] }], value: the shown session.
// ---------------------------------------------------------------------------

export default function DivisionBoxes({ groups, value, onChange, className = "" }) {
  return (
    <span className={`flex shrink-0 items-stretch gap-5 ${className}`}>
      {groups.map((g) => {
        const on = g.items.some((it) => it.key === value);
        return (
          <span key={g.div} className="flex flex-col items-center gap-1.5 py-0.5">
            <span className={`text-xs font-bold leading-none transition-colors ${on ? "text-dark" : "text-light"}`}>
              {g.label}
            </span>
            <SlidingTabs
              wrapClassName="inline-flex gap-1.5"
              btnClassName="min-w-[56px] rounded-md border border-border px-3 py-1 text-xs"
              pillClassName="rounded-md bg-brand shadow"
              activeClassName="text-ink border-transparent"
              idleClassName="bg-surface2 text-light hover:text-dark"
              items={g.items}
              value={value}
              onChange={onChange}
            />
          </span>
        );
      })}
    </span>
  );
}
