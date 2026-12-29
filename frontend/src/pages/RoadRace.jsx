import { useEffect, useMemo, useRef, useState } from "react";
import { CloudRain } from "lucide-react";
import Flag from "../components/Flag.jsx";
import { motionOff } from "../hooks/motion.js";
import { ordinal } from "./gamesPage.mjs";
import { Cup } from "./RoadTrophies.jsx";
import { KART_TRACK, lapOf, orderOf, paintOf, raceAt, windowOf } from "./roadRace.mjs";

// ---------------------------------------------------------------------------
// What there is to see in Road to F1: the car in its team's colour, a big race
// played back on its circuit, the season round by round, and the party.
// The result of a race is there before the film starts (backend
// lib/roadToF1.js); the film only shows how it came about.
// ---------------------------------------------------------------------------

const HALF_MS = 5000;
const ROUND_MS = 170;
const SHOWN = 7;

// The car from the side, 112 by 42, with the number on it.
export function TeamCar({ color, team, number, kart = false, className = "h-9 w-24" }) {
  const paint = paintOf({ color, team });
  const wheels = kart ? [-27, 27] : [-32, 31];
  return (
    <svg viewBox="-56 -24 112 42" className={className} aria-hidden="true">
      {kart ? (
        <>
          <path d="M-42,8 H44 V11 H-42 Z M-40,-9 h5 v18 h-5 Z M12,-9 l9,-3 l1.5,3 l-9,3 Z" fill="#7d8798" />
          <path d="M-34,8 L-30,-7 L-22,-7 L-18,3 L18,3 L30,-2 L46,5 L46,9 Z" fill={paint} />
          <path d="M-20,3 L-17,-9 Q-10,-13 -4,-8 L2,3 Z" fill="#2b3446" />
        </>
      ) : (
        <>
          <path d="M-51,-19 h5 v20 h-5 Z M-54,-21 h17 v4 h-17 Z M38,9 h17 v3 h-17 Z M-26,9 h52 v3 h-52 Z" fill="#7d8798" />
          <path d="M-46,0 Q-28,-16 -9,-18 L-4,-18 L-1,-8 L13,-7 Q36,-3 53,6 L50,9 L-44,9 Z" fill={paint} stroke="rgba(127,135,152,.55)" strokeWidth=".8" />
        </>
      )}
      <circle cx={kart ? -9 : 5} cy={kart ? -15 : -10} r="5.5" fill="#ffd24a" stroke="#1a2233" strokeWidth="1" />
      {wheels.map((x) => (
        <g key={x} transform={`translate(${x} 7)`}>
          <circle r={kart ? 8 : 10} fill="#0a0e17" stroke="#7d8798" strokeWidth="1.5" />
          <circle r={kart ? 3.4 : 4.4} fill="#7d8798" />
        </g>
      ))}
      {number != null && (
        <g transform={kart ? "translate(8 2)" : "translate(-12 0)"}>
          <rect x="-8.5" y="-6.5" width="17" height="13" rx="3" fill="#ffffff" />
          <text textAnchor="middle" y="4" fontSize="11" fontWeight="800" fill="#0a0e17">{number}</text>
        </g>
      )}
    </svg>
  );
}

// The circuit with a line for the start; `children` are drawn on top of it.
export function Circuit({ outline, className, label, children }) {
  const { box, path } = outline || KART_TRACK;
  const [, , w, h] = box.split(" ").map(Number);
  const [x, y] = lapOf(path)(0);
  const [x2, y2] = lapOf(path)(0.004);
  const turn = (Math.atan2(y2 - y, x2 - x) * 180) / Math.PI;
  return (
    <svg viewBox={`-7 -7 ${w + 14} ${h + 14}`} className={className} role="img" aria-label={label} fill="none" strokeLinejoin="round">
      <path d={path} stroke="#46546f" strokeWidth="4.6" />
      <path d={path} stroke="#222c42" strokeWidth="3.4" />
      <path d="M0,-3 V3" stroke="#ffffff" strokeWidth="1.1" transform={`translate(${x} ${y}) rotate(${turn})`} />
      {children}
    </svg>
  );
}

const PANEL = "overflow-hidden rounded-xl bg-[#0b1220] text-white";

// Half a race: up to the call in the middle, or from there to the flag. With
// `still` the cars wait where the first half left them.
export function RaceFilm({ film, number, still = false, onDone }) {
  const from = film.cars[0].end == null ? 0 : 0.5;
  const lap = useMemo(() => lapOf((film.outline || KART_TRACK).path), [film]);
  const me = film.cars.findIndex((c) => c.me);
  const dots = useRef([]);
  const bar = useRef(null);
  const [order, setOrder] = useState(() => film.cars.map((_, i) => i));
  const [stopped, setStopped] = useState(() => new Set());
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let raf = 0;
    let told = 0;
    const began = performance.now();
    const draw = (part) => {
      const t = from + part / 2;
      const now = raceAt(film.cars, t);
      now.forEach((c, i) => {
        const [x, y] = lap(c.lap);
        const dot = dots.current[i];
        if (!dot) return;
        dot.setAttribute("transform", `translate(${x.toFixed(2)} ${y.toFixed(2)})`);
        dot.style.opacity = c.stopped ? 0.25 : 1;
      });
      if (bar.current) bar.current.style.transform = `scaleX(${from + part / 2})`;
      return now;
    };
    const tick = (ms) => {
      const t = Math.min(1, Math.max(0, (ms - began) / HALF_MS));
      const now = draw(t);
      // The list need not follow every frame.
      if (ms - told > 130 || t === 1) {
        told = ms;
        setOrder(orderOf(now));
        setStopped(new Set(now.flatMap((c, i) => (c.stopped ? [i] : []))));
      }
      if (t < 1) raf = requestAnimationFrame(tick);
    };
    if (still) {
      const now = draw(1);
      setOrder(orderOf(now));
      return undefined;
    }
    draw(0);
    raf = requestAnimationFrame(tick);
    // Also when the tab is in the background and no frames come.
    const end = setTimeout(() => done.current(), HALF_MS + 900);
    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(end);
    };
  }, [film, lap, from, still]);

  const rank = order.indexOf(me) + 1;
  const rows = windowOf(order, me, SHOWN);
  return (
    <div className={PANEL}>
      <div className="flex items-center justify-between gap-3 px-4 pt-3">
        <div className="flex min-w-0 items-center gap-2 text-sm font-bold">
          {film.country && <Flag code={film.country} w={18} h={13} />}
          <span className="truncate">{film.name}</span>
          {film.wet && <CloudRain className="h-4 w-4 shrink-0 text-[#8fc7ff]" aria-label="wet" />}
        </div>
        {still ? (
          <span className="flex min-h-[36px] items-center text-xs font-bold text-white/70">Halfway</span>
        ) : (
          <button type="button" className="min-h-[36px] shrink-0 rounded-lg border border-white/25 px-4 text-sm font-bold transition hover:bg-white/10" onClick={onDone}>
            Skip
          </button>
        )}
      </div>
      <div className="grid items-center gap-x-4 gap-y-2 p-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
        <Circuit outline={film.outline} className="h-56 w-full sm:h-72" label={`The race at ${film.name}`}>
          {/* Your car last, so it is on top. */}
          {[...film.cars.keys()].sort((a, b) => (a === me) - (b === me) || !!film.cars[a].player - !!film.cars[b].player).map((i) => (
            <g key={i} ref={(el) => (dots.current[i] = el)}>
              <circle r={i === me ? 3.4 : film.cars[i].player ? 2.9 : 1.9} fill={paintOf(film.cars[i])} stroke={i === me ? "#ffffff" : film.cars[i].rival || film.cars[i].player ? "#ffd24a" : "#0b1220"} strokeWidth={i === me || film.cars[i].rival || film.cars[i].player ? 1 : 0.5} />
            </g>
          ))}
        </Circuit>
        <div>
          <div className="flex items-baseline justify-between gap-2 sm:block">
            <span className="font-display text-4xl font-extrabold leading-none tabular-nums">{stopped.has(me) ? "Out" : `P${rank}`}</span>
            <span className="text-xs text-white/70 sm:mt-1 sm:block">started {ordinal(me + 1)}</span>
          </div>
          <ol className="relative mt-3" style={{ height: SHOWN * 24 }} aria-hidden="true">
            {rows.map(({ i, rank: r }, k) => {
              const car = film.cars[i];
              return (
                <li
                  key={i}
                  className={`absolute inset-x-0 flex h-[22px] items-center gap-2 rounded px-1.5 text-xs transition-transform duration-300 ${i === me ? "bg-white/15 font-bold" : ""} ${stopped.has(i) ? "opacity-40" : ""}`}
                  style={{ transform: `translateY(${k * 24}px)` }}
                >
                  <span className="w-4 text-right font-mono tabular-nums text-white/70">{r}</span>
                  <span className="h-3 w-1 rounded-sm" style={{ background: paintOf(car) }} />
                  <span className={`min-w-0 truncate ${car.player ? "font-bold text-[#ffd24a]" : ""}`}>{car.name}{i === me && ` #${number}`}</span>
                  {car.rival && <span className="ml-auto shrink-0 text-[10px] font-bold text-[#ffd24a]">Rival</span>}
                </li>
              );
            })}
          </ol>
        </div>
      </div>
      <div className="h-1 bg-white/10" aria-hidden="true">
        <div ref={bar} className="h-full origin-left scale-x-0 bg-accent" />
      </div>
    </div>
  );
}

// How that race went, once it is over.
export function RaceResult({ film }) {
  const grid = film.cars.findIndex((c) => c.me) + 1;
  const { end, out } = film.cars[grid - 1];
  const moved = grid - end;
  return (
    <div className={`${PANEL} content-in flex items-center gap-4 p-4`} role="status">
      <div className={`shrink-0 font-display text-4xl font-extrabold leading-none tabular-nums ${!out && end === 1 ? "text-[#ffd24a]" : out ? "text-[#ff8c98]" : ""}`}>{out ? "Out" : `P${end}`}</div>
      <div className="min-w-0">
        <div className="text-sm font-bold">
          {out ? `Not finished: ${film.name}` : end === 1 ? `You won: ${film.name}` : film.name}
          {!out && moved !== 0 && <span className="font-normal text-white/70">, {moved > 0 ? `${moved} up` : `${-moved} down`} from the grid</span>}
        </div>
        <p className="mt-0.5 text-sm leading-relaxed text-white/80">{film.text}</p>
        {!!film.form && <p className="mt-1 text-xs font-bold text-white/80">{film.form > 0 ? "Better than the car. Your form goes up" : "Below what the car can do. Your form goes down"} by {Math.abs(film.form)} for the rest of the season.</p>}
      </div>
    </div>
  );
}

// --- the season, round by round

const placeTone = (p) => (p === 1 ? "bg-[#EAB308] text-[#1a1300]" : p && p <= 3 ? "bg-accent/25 text-dark" : p && p <= 10 ? "bg-ok/15 text-dark" : p ? "bg-surface2 text-medium" : "bg-bad/15 text-bad");

// `from`: how many rounds were on show already; the others come one by one, and
// `onDone` is called after the last.
export function SeasonSoFar({ rounds, total, field, from, onDone }) {
  const [n, setN] = useState(from);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (n >= rounds.length) {
      done.current?.();
      return undefined;
    }
    const t = setTimeout(() => setN(n + 1), ROUND_MS);
    return () => clearTimeout(t);
  }, [n, rounds.length]);

  const shown = rounds.slice(0, n);
  const running = n < rounds.length;
  // Seasons from before there was a line for them only have the results.
  const line = rounds.every((r) => r.pos);
  const x = (i) => 4 + (i / Math.max(1, total - 1)) * 292;
  const y = (p) => 6 + ((p - 1) / (field - 1)) * 62;
  const last = shown.at(-1);
  // Side by side where there is room, so that what comes below is in sight.
  return (
    <div className="space-y-3">
      <div className={line ? "grid items-center gap-x-6 gap-y-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]" : undefined}>
        {line && (
          <div>
            <div className="flex items-baseline justify-between gap-3 text-xs text-light">
              <span>Championship position</span>
              <span className="font-mono text-base font-bold tabular-nums text-dark">{last && ordinal(last.pos)}</span>
            </div>
            <svg viewBox="0 0 300 74" className="mt-1 block w-full" role="img" aria-label={`Championship position after each round${last ? `, now ${ordinal(last.pos)}` : ""}`}>
              {[1, Math.round(field / 2), field].map((p) => (
                <line key={p} x1="0" x2="300" y1={y(p)} y2={y(p)} className="stroke-border" strokeWidth="0.6" />
              ))}
              <polyline points={shown.map((r, i) => `${x(i)},${y(r.pos)}`).join(" ")} fill="none" className="stroke-accent" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
              {last && <circle cx={x(shown.length - 1)} cy={y(last.pos)} r="3.4" className="fill-accent" />}
            </svg>
          </div>
        )}
        <ol className="grid grid-cols-[repeat(auto-fill,minmax(2.125rem,1fr))] gap-1.5" aria-label="Race by race">
          {rounds.map((r, i) => (
            <li
              key={i}
              className={`flex flex-col items-center rounded-md py-1.5 ${i < n ? placeTone(r.place) : "invisible"} ${i >= from && i < n ? "road-cell" : ""}`}
              title={`${r.name}${r.wet ? " (wet)" : ""}: started ${ordinal(r.grid)}, won by ${r.winner}`}
            >
              {r.country ? <Flag code={r.country} title={r.name} w={16} h={11} /> : <span className="font-mono text-[10px] leading-[11px]">{i + 1}</span>}
              <span className="mt-1 font-mono text-xs font-bold tabular-nums">{r.place ? `P${r.place}` : "Out"}</span>
            </li>
          ))}
        </ol>
      </div>
      {running && (
        <button type="button" className="btn-secondary border border-border" onClick={() => setN(rounds.length)}>
          Skip
        </button>
      )}
    </div>
  );
}

// --- the party

const PAPER = ["#ffd24a", "#f9a8c9", "#ffffff", "#5b8cff", "#35c28a"];
export function TitleParty({ text, kind = "driver", color }) {
  return (
    <div className={`${PANEL} relative flex items-center justify-center gap-4 px-4 py-8`}>
      {!motionOff() &&
        Array.from({ length: 36 }, (_, i) => (
          <span
            key={i}
            aria-hidden="true"
            className="road-paper absolute -top-3 h-3 w-1.5"
            style={{ left: `${(i * 37) % 100}%`, background: PAPER[i % PAPER.length], animationDelay: `${(i * 53) % 900}ms`, animationDuration: `${1800 + ((i * 71) % 1300)}ms` }}
          />
        ))}
      <span className="road-trophy shrink-0"><Cup kind={kind} color={color} className="h-32 w-16" /></span>
      <span className="relative font-display text-lg font-extrabold uppercase leading-tight tracking-tight min-[430px]:text-2xl sm:text-3xl">{text}</span>
    </div>
  );
}
