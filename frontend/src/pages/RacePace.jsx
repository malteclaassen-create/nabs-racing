import { Fragment, useMemo, useState } from "react";
import { PageHeader } from "../components/ui.jsx";
import { fmtLap, NO_VALUE } from "../utils/format.js";
import { MIN_ROUNDS, sortDrivers, ranks, fmtPct, fmtGapS } from "../utils/racePace.mjs";
import data from "../data/racePace.json";

// ---------------------------------------------------------------------------
// /pace — race pace against the fastest driver of each race, Seasons 6 to 8.
//
// Asked for in Discord to seed a special event. Not linked from anywhere and
// kept out of search engines (lib/sitemap.js, lib/seo.js): it is reachable by
// its address and nothing else. The numbers are worked out once from the race
// server's raw files (every lap of all 36 rounds) and shipped as a JSON file,
// so the page has no API behind it.
// ---------------------------------------------------------------------------

const COLUMNS = [
  { key: "rank", label: "#", sort: "gap", align: "text-right" },
  { key: "name", label: "Driver", sort: "name", align: "text-left" },
  { key: "rounds", label: "Rnds", sort: "rounds", desc: true },
  { key: "gap", label: "Gap", sort: "gap" },
  { key: "gapMs", label: "s/lap", sort: "gapMs" },
  { key: "med", label: "Median", sort: "med" },
  { key: "best", label: "Best rnd", sort: "best" },
  { key: "lapGap", label: "1 lap", sort: "lapGap" },
  { key: "sd", label: "Spread", sort: "sd" },
  { key: "fastest", label: "P1 pace", sort: "fastest", desc: true },
  { key: "s6", label: "S6", sort: "s6" },
  { key: "s7", label: "S7", sort: "s7" },
  { key: "s8", label: "S8", sort: "s8" },
];

const th = "px-2 py-2.5 font-mono text-[11px] uppercase tracking-wider text-eyebrow whitespace-nowrap";
const td = "px-2 py-2 tabular-nums whitespace-nowrap";

function seasonCell(d, s) {
  const x = d.season[s];
  return x ? (
    <>
      {fmtPct(x.gap)} <span className="text-light">({x.n})</span>
    </>
  ) : (
    NO_VALUE
  );
}

function RoundLines({ d }) {
  return (
    <tr>
      <td colSpan={COLUMNS.length} className="bg-surface2 px-2 py-2">
        <table className="w-full font-mono text-[12px]">
          <thead>
            <tr className="text-left text-light">
              <th className="px-2 py-1 font-normal">Round</th>
              <th className="px-2 py-1 font-normal">Track</th>
              <th className="px-2 py-1 text-right font-normal">Pace</th>
              <th className="px-2 py-1 text-right font-normal">Gap</th>
              <th className="px-2 py-1 text-right font-normal">s/lap</th>
              <th className="px-2 py-1 text-right font-normal">Best lap</th>
              <th className="px-2 py-1 text-right font-normal">1 lap</th>
              <th className="px-2 py-1 text-right font-normal">Spread</th>
              <th className="px-2 py-1 text-right font-normal">Laps</th>
            </tr>
          </thead>
          <tbody>
            {d.list.map((x) => (
              <tr key={`${x.s}-${x.r}`} className="text-medium">
                <td className={td}>
                  S{x.s} R{x.r}
                </td>
                <td className={td}>{x.track}</td>
                <td className={`${td} text-right`}>{fmtLap(x.pace) ?? NO_VALUE}</td>
                <td className={`${td} text-right ${x.gap === 0 ? "font-semibold text-dark" : ""}`}>{fmtPct(x.gap)}</td>
                <td className={`${td} text-right`}>{fmtGapS(x.gapMs)}</td>
                <td className={`${td} text-right`}>{fmtLap(x.best) ?? NO_VALUE}</td>
                <td className={`${td} text-right`}>{fmtPct(x.lapGap)}</td>
                <td className={`${td} text-right`}>{fmtPct(x.sd)}</td>
                <td className={`${td} text-right`}>
                  {x.laps}/{x.of}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </td>
    </tr>
  );
}

function DriverTable() {
  const [sort, setSort] = useState({ key: "gap", dir: "asc" });
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState(null);
  const rankOf = useMemo(() => ranks(data.drivers), []);
  const rows = useMemo(() => {
    const list = all ? data.drivers : data.drivers.filter((d) => d.rounds >= MIN_ROUNDS);
    return sortDrivers(list, sort.key, sort.dir);
  }, [all, sort]);

  const pick = (c) =>
    setSort((cur) =>
      cur.key === c.sort ? { key: c.sort, dir: cur.dir === "asc" ? "desc" : "asc" } : { key: c.sort, dir: c.desc ? "desc" : "asc" }
    );

  const cell = (d, c) => {
    switch (c.key) {
      case "rank":
        return rankOf.get(d.name) ?? NO_VALUE;
      case "name":
        return d.name;
      case "gap":
      case "med":
      case "best":
      case "lapGap":
      case "sd":
        return fmtPct(d[c.key]);
      case "gapMs":
        return fmtGapS(d.gapMs);
      case "s6":
        return seasonCell(d, 6);
      case "s7":
        return seasonCell(d, 7);
      case "s8":
        return seasonCell(d, 8);
      default:
        return d[c.key] || NO_VALUE;
    }
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2 text-xs text-light">
        <span>
          {rows.length} drivers. Click a driver for each round.
        </span>
        <label className="inline-flex cursor-pointer items-center gap-1.5">
          <input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />
          Show drivers with under {MIN_ROUNDS} rounds
        </label>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border">
              {COLUMNS.map((c) => (
                <th key={c.key} className={`${th} ${c.align || "text-right"}`}>
                  <button type="button" onClick={() => pick(c)} className="uppercase hover:text-dark">
                    {c.label}
                    {sort.key === c.sort && c.key !== "rank" ? (sort.dir === "asc" ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((d) => (
              <Fragment key={d.name}>
                <tr
                  className="cursor-pointer hover:bg-surface2"
                  onClick={() => setOpen((cur) => (cur === d.name ? null : d.name))}
                  aria-expanded={open === d.name}
                >
                  {COLUMNS.map((c) => (
                    <td
                      key={c.key}
                      className={`${td} ${c.align || "text-right"} ${
                        c.key === "name" ? "font-semibold text-dark" : c.key === "rank" ? "text-light" : "text-medium"
                      }`}
                    >
                      {cell(d, c)}
                    </td>
                  ))}
                </tr>
                {open === d.name && <RoundLines d={d} />}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RoundTable() {
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-border text-right">
              <th className={`${th} text-left`}>Round</th>
              <th className={`${th} text-left`}>Track</th>
              <th className={`${th} text-left`}>Fastest pace</th>
              <th className={th}>Pace</th>
              <th className={`${th} text-left`}>Fastest lap</th>
              <th className={th}>Lap</th>
              <th className={th}>Drivers</th>
              <th className={th}>Laps used</th>
              <th className={th}>SC laps out</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border text-medium">
            {data.races.map((r) => (
              <tr key={`${r.s}-${r.r}`}>
                <td className={td}>
                  S{r.s} R{r.r}
                </td>
                <td className={td}>{r.track}</td>
                <td className={`${td} font-semibold text-dark`}>{r.paceBy}</td>
                <td className={`${td} text-right font-mono text-[13px]`}>{fmtLap(r.pace)}</td>
                <td className={td}>{r.lapBy}</td>
                <td className={`${td} text-right font-mono text-[13px]`}>{fmtLap(r.lap)}</td>
                <td className={`${td} text-right`}>{r.drivers}</td>
                <td className={`${td} text-right`}>{r.laps}</td>
                <td className={`${td} text-right`}>{r.scLaps}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export default function RacePace() {
  return (
    <div>
      <PageHeader
        eyebrow="Seasons 6 to 8"
        title="Race pace"
        subtitle="Average lap per race compared with the fastest average in that race. All 36 championship rounds, from the race server files."
      />

      <DriverTable />

      <dl className="mt-4 grid gap-x-6 gap-y-1 text-xs text-light sm:grid-cols-2">
        <div>
          <dt className="inline font-semibold text-medium">Gap</dt>
          <dd className="inline"> average of the per-round gaps to the fastest pace</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-medium">s/lap</dt>
          <dd className="inline"> the same gap in seconds per lap</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-medium">Median, Best rnd</dt>
          <dd className="inline"> middle and best of the per-round gaps</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-medium">1 lap</dt>
          <dd className="inline"> best lap against the fastest lap of the round, averaged</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-medium">Spread</dt>
          <dd className="inline"> how much the counted laps vary, lower is steadier</dd>
        </div>
        <div>
          <dt className="inline font-semibold text-medium">P1 pace</dt>
          <dd className="inline"> rounds with the fastest pace of the night</dd>
        </div>
        <div className="sm:col-span-2">
          Counted laps: not lap 1, not under the safety car or the laps either side of it, not more than 7% off the
          driver's own best lap (pit stops, spins, damage). A round counts with half the leader's laps and 5 counted laps.
          Drivers are matched by Steam account.
        </div>
      </dl>

      <h2 className="mb-3 mt-10 font-display text-lg font-bold text-dark">Rounds</h2>
      <RoundTable />
    </div>
  );
}
