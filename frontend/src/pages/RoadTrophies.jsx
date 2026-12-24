import { CardBar } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import { cabinetOf } from "./roadRace.mjs";

// ---------------------------------------------------------------------------
// What a career in Road to F1 has won (/games?play=road), the cups drawn here:
// a tall one with handles for a driver's title, a wide bowl for the team's.
// ---------------------------------------------------------------------------

const GOLD = ["#fff0b0", "#e9b52c", "#9a6a10"];
const SILVER = ["#ffffff", "#b9c3d3", "#667288"];
const BRONZE = ["#ffd9b5", "#c98247", "#7d4517"];
const METAL = { driver: GOLD, team: SILVER, junior: BRONZE };

export function Cup({ kind, color, className = "h-20 w-16" }) {
  const [light, mid, dark] = METAL[kind];
  const id = `cup-${kind}`;
  return (
    <svg viewBox="0 0 64 80" className={className} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor={dark} />
          <stop offset=".28" stopColor={light} />
          <stop offset=".6" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      </defs>
      {kind === "team" ? (
        <>
          <path d="M4,14 H60 Q58,38 38,43 L36,58 H28 L26,43 Q6,38 4,14 Z" fill={`url(#${id})`} />
          <ellipse cx="32" cy="14" rx="28" ry="5" fill={dark} />
          <ellipse cx="32" cy="13.4" rx="25" ry="3.4" fill="#0b1220" opacity=".55" />
          <path d="M9,27 Q32,36 55,27 L53.4,31.4 Q32,40 10.6,31.4 Z" fill={color || mid} />
        </>
      ) : (
        <>
          <path d="M16,14 Q2,12 4,24 Q6,35 20,37 M48,14 Q62,12 60,24 Q58,35 44,37" fill="none" stroke={mid} strokeWidth="3.4" strokeLinecap="round" />
          <path d="M14,8 H50 Q50,38 37,45 L35.5,58 H28.5 L27,45 Q14,38 14,8 Z" fill={`url(#${id})`} />
          <ellipse cx="32" cy="8" rx="18" ry="3.6" fill={dark} />
          <ellipse cx="32" cy="7.6" rx="15.6" ry="2.3" fill="#0b1220" opacity=".55" />
        </>
      )}
      <path d="M22,58 H42 L45,64 H19 Z" fill={`url(#${id})`} />
      <rect x="15" y="64" width="34" height="13" rx="2" fill="#141c2c" stroke="#46546f" strokeWidth=".8" />
      <rect x="21" y="67.5" width="22" height="6" rx="1" fill={color || mid} />
    </svg>
  );
}

const SHELVES = [
  ["driver", "Drivers' titles", "Yours alone: the most points of all drivers over a Formula 1 season."],
  ["team", "Constructors' titles", "For the team: the points of both its cars added up. A good teammate helps."],
  ["junior", "Junior titles", "Karting, Formula 4, Formula 3 and Formula 2."],
];

export function TrophyCabinet({ history }) {
  const { shelves, firsts } = cabinetOf(history);
  return (
    <section className="card">
      <CardBar title="Trophy cabinet" />
      <div className="divide-y divide-border">
        {SHELVES.map(([kind, title, text]) => (
          <div key={kind} className="px-5 py-4 sm:px-6">
            <div className="flex items-baseline justify-between gap-3">
              <h4 className="text-sm font-bold text-dark">{title}</h4>
              <span className="font-mono text-sm font-bold tabular-nums text-dark">{shelves[kind].length}</span>
            </div>
            <p className="mt-0.5 text-xs leading-relaxed text-light">{text}</p>
            {shelves[kind].length > 0 && (
              <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-3 rounded-xl bg-[#0b1220] px-3 pb-2 pt-3">
                {shelves[kind].map((h) => (
                  <li key={h.year} className="w-14 text-center" title={`${h.seriesName} ${h.year}, ${h.team}`}>
                    <Cup kind={kind} color={h.color} className="mx-auto h-16 w-12" />
                    <span className="mt-1 block font-mono text-[11px] font-bold tabular-nums text-white">{h.year}</span>
                    <span className="block truncate text-[10px] text-white/70">{kind === "junior" ? h.seriesName.replace("Formula ", "F") : h.team}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
        {firsts.length > 0 && (
          <ul className="space-y-1.5 px-5 py-4 text-sm sm:px-6">
            {firsts.map((f) => (
              <li key={f.label} className="flex items-baseline justify-between gap-3">
                <span className="text-light">{f.label}</span>
                <span className="text-right font-bold text-dark">{f.race}, {f.year}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

// Who was ahead at the end of the seasons you both drove in.
export function RivalCard({ rival }) {
  const { name, country, team, me, them, gone } = rival;
  const all = me + them;
  return (
    <section className="card">
      <CardBar title="Your rival" />
      <div className="space-y-3 px-5 py-4 sm:px-6">
        <div className="flex items-center gap-2 text-sm">
          <Flag code={country} w={18} h={13} />
          <span className="min-w-0 truncate font-bold text-dark">{name}</span>
          <span className="shrink-0 text-xs text-light">{gone ? "retired" : team}</span>
        </div>
        {all > 0 ? (
          <div>
            <div className="flex justify-between font-mono text-sm font-bold tabular-nums text-dark">
              <span>You {me}</span>
              <span>{them} {name}</span>
            </div>
            <div className="mt-1.5 flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden="true">
              <span className="bg-accent" style={{ width: `${(me / all) * 100}%` }} />
              <span className="flex-1 bg-light/60" />
            </div>
            <p className="mt-2 text-xs text-light">Seasons that one of you finished ahead of the other.</p>
          </div>
        ) : (
          <p className="text-xs leading-relaxed text-light">You will meet on the track, year after year, and probably in the press as well.</p>
        )}
      </div>
    </section>
  );
}
