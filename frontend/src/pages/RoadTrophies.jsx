import { CardBar } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import { cabinetOf } from "./roadRace.mjs";

// ---------------------------------------------------------------------------
// What a career in Road to F1 has won (/games?play=road), the cups drawn here:
// after the real ones of Formula 1, the tall gold one with the band around it for
// the driver and the silver one with gold studs for the team.
// ---------------------------------------------------------------------------

const GOLD = ["#fff3bd", "#eab82f", "#8f6110"];
const SILVER = ["#ffffff", "#c3ccda", "#6b778d"];
const BRONZE = ["#ffd9b5", "#c98247", "#7d4517"];
const METAL = { driver: GOLD, team: SILVER, junior: BRONZE };
const LINE = "#141c2c";

// Half the width of the driver's trophy at a height, for the band around it.
const waist = (y) => (y < 34 ? 8.4 + ((34 - y) / 14) ** 2 * 3.4 : 8.4 - ((y - 34) / 42) * 3.2);
const BAND = Array.from({ length: 9 }, (_, k) => {
  const y = 22 + k * 6;
  return `M${24 - waist(y + 3)},${y + 3} Q24,${y + 4.6} ${24 + waist(y - 1.5)},${y - 1.5}`;
}).join(" ");
const ROPE = Array.from({ length: 13 }, (_, k) => {
  const a = (k / 12) * Math.PI;
  return [24 - Math.cos(a) * 19, 21 + Math.sin(a) * 3.2];
});
const STUDS = Array.from({ length: 7 }, (_, k) => 38 + k * 5.2);

export function Cup({ kind, color, className = "h-20 w-12" }) {
  const [light, mid, dark] = METAL[kind];
  const id = `cup-${kind}`;
  const fill = `url(#${id})`;
  return (
    <svg viewBox="0 0 48 96" preserveAspectRatio="xMidYMax meet" className={className} aria-hidden="true" strokeLinejoin="round">
      <defs>
        <linearGradient id={id} x1="0" x2="1" y1="0" y2="0">
          <stop offset="0" stopColor={dark} />
          <stop offset=".3" stopColor={light} />
          <stop offset=".62" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </linearGradient>
      </defs>
      {kind === "driver" && (
        <>
          <path d="M5,7 C11,12 14.6,21 15.6,34 L18.8,77 H29.2 L32.4,34 C33.4,21 37,12 43,7 Z" fill={fill} stroke={LINE} />
          <path d={BAND} fill="none" stroke={dark} strokeWidth="2.6" strokeLinecap="round" />
          <path d={BAND} fill="none" stroke={light} strokeWidth="1.1" strokeLinecap="round" transform="translate(0 -.5)" />
          <ellipse cx="24" cy="7" rx="19" ry="3.6" fill={mid} stroke={LINE} />
          <ellipse cx="24" cy="6.7" rx="15.8" ry="2.2" fill="#5d3f0a" />
          <ellipse cx="24" cy="16" rx="3" ry="3.4" fill={color || "#2f62c8"} stroke={dark} />
          <path d="M16.6,76 H31.4 L33,82 H15 Z" fill={dark} stroke={LINE} />
          <path d="M8,88 Q9,81.5 24,81.5 Q39,81.5 40,88 V92 Q24,96.5 8,92 Z" fill={fill} stroke={LINE} />
        </>
      )}
      {kind === "team" && (
        <>
          <path d="M5,21 C11.5,27 14.8,36 15.4,48 L16.6,77 H31.4 L32.6,48 C33.2,36 36.5,27 43,21 Z" fill={fill} stroke={LINE} />
          <path d="M20.6,76 V41 Q20.6,36 24,33 Q27.4,36 27.4,41 V76" fill="#ffffff" fillOpacity=".3" stroke={dark} strokeWidth=".9" />
          <path d="M24,38 V76" stroke={dark} strokeWidth=".9" />
          {STUDS.map((y) => [17.9, 30.1].map((x) => <circle key={`${x} ${y}`} cx={x} cy={y} r="1.5" fill={GOLD[1]} stroke={GOLD[2]} strokeWidth=".6" />))}
          <ellipse cx="24" cy="21" rx="19" ry="3.4" fill="#4b566b" stroke={LINE} />
          {ROPE.map(([x, y], k) => <circle key={k} cx={x} cy={y} r="1.9" fill={GOLD[1]} stroke={GOLD[2]} strokeWidth=".7" />)}
          <path d="M14.6,76 H33.4 L35.4,82.5 H12.6 Z" fill={GOLD[1]} stroke={LINE} />
          <path d="M17,76.5 L16,82 M20.5,76.5 L20,82 M24,76.5 V82 M27.5,76.5 L28,82 M31,76.5 L32,82" stroke={GOLD[2]} strokeWidth=".9" />
          <path d="M8,88 Q9,82 24,82 Q39,82 40,88 V92 Q24,96.5 8,92 Z" fill={fill} stroke={LINE} />
          <path d="M14,89.2 Q24,91.6 34,89.2" fill="none" stroke={color || dark} strokeWidth="2.4" strokeLinecap="round" />
        </>
      )}
      {kind === "junior" && (
        <>
          <path d="M12,40 Q1,38 3,48 Q5,57 15,58 M36,40 Q47,38 45,48 Q43,57 33,58" fill="none" stroke={mid} strokeWidth="2.6" strokeLinecap="round" />
          <path d="M10,35 H38 Q38,59 28.5,64 L27,76 H21 L19.5,64 Q10,59 10,35 Z" fill={fill} stroke={LINE} />
          <ellipse cx="24" cy="35" rx="14" ry="2.8" fill={dark} stroke={LINE} />
          <path d="M16,76 H32 L34,81 H14 Z" fill={fill} stroke={LINE} />
          <rect x="11" y="81" width="26" height="12" rx="1.6" fill="#222c42" stroke={LINE} />
          <rect x="16" y="84.2" width="16" height="5.4" rx="1" fill={color || mid} />
        </>
      )}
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
                    <Cup kind={kind} color={h.color} className="mx-auto h-24 w-12" />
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
