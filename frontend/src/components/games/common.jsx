import { useMemo, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { LayoutGrid, CircleHelp, Route, UserSearch, Swords, ArrowDownUp, Timer } from "lucide-react";
import { useDiscordLogin } from "../../hooks/useDiscordLogin.js";
import { SocialIcon } from "../SocialLinks.jsx";
import { copyText } from "../../utils/copyText.js";

// The games, in the order the page lists them.
export const GAME_LIST = [
  {
    id: "wordle",
    title: "Wordle",
    blurb: "Find the five-letter racing word in six tries.",
    Icon: LayoutGrid,
  },
  {
    id: "trivia",
    title: "NABS Trivia",
    blurb: "Ten questions about the league. Quick answers score more.",
    Icon: CircleHelp,
  },
  {
    id: "track",
    title: "Guess the track",
    blurb: "Name the circuit. Every wrong guess gives you another clue.",
    Icon: Route,
  },
  {
    id: "driver",
    title: "Guess the driver",
    blurb: "A driver of this season, told by their card ratings.",
    Icon: UserSearch,
  },
  {
    id: "hilo",
    title: "Higher or lower",
    blurb: "Two drivers or tracks, one number. Higher or lower? Keep going until you're wrong.",
    Icon: ArrowDownUp,
  },
  {
    id: "lights",
    title: "Start lights",
    blurb: "Five red lights. Go when they go out, but not before.",
    Icon: Timer,
  },
];

export const GAME_BY_ID = Object.fromEntries(GAME_LIST.map((g) => [g.id, g]));
// Games played for points rather than solved or not.
export const SCORED = new Set(["trivia", "hilo", "lights"]);
export const DuelIcon = Swords;

// The search box the track and driver games guess with: type, pick from the
// list (arrow keys and Enter work), done.
export function Picker({ options, exclude = [], onPick, placeholder, disabled, label = (o) => o.name, extra }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const input = useRef(null);
  const taken = useMemo(() => new Set(exclude), [exclude]);
  const list = useMemo(() => {
    const n = q.trim().toLowerCase();
    const avail = options.filter((o) => !taken.has(o.id ?? o.key));
    if (!n) return avail.slice(0, 8);
    const starts = avail.filter((o) => label(o).toLowerCase().startsWith(n));
    const has = avail.filter((o) => !label(o).toLowerCase().startsWith(n) && `${label(o)} ${o.countryName || ""}`.toLowerCase().includes(n));
    return [...starts, ...has].slice(0, 8);
  }, [q, options, taken, label]);

  const pick = (o) => {
    if (!o) return;
    onPick(o);
    setQ("");
    setHi(0);
    setOpen(false);
  };

  return (
    <div className="relative">
      <input
        ref={input}
        value={q}
        disabled={disabled}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
          setHi(0);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setHi((h) => Math.min(h + 1, list.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setHi((h) => Math.max(h - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (open && list[hi]) pick(list[hi]);
          } else if (e.key === "Escape") setOpen(false);
        }}
        placeholder={placeholder}
        className="input w-full"
        role="combobox"
        aria-label={placeholder}
        aria-expanded={open}
        aria-autocomplete="list"
      />
      {open && list.length > 0 && (
        <ul className="absolute z-20 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-border bg-card py-1 shadow-lg" role="listbox">
          {list.map((o, i) => (
            <li key={o.id ?? o.key} role="option" aria-selected={i === hi}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(o)}
                onMouseEnter={() => setHi(i)}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${i === hi ? "bg-surface2 text-dark" : "text-medium"}`}
              >
                {extra?.(o)}
                <span className="min-w-0 truncate">{label(o)}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// One clue of the guessing games, numbered, sliding in when it opens.
export function Clue({ n, title, children }) {
  return (
    <li className="card content-in flex gap-3 p-3 sm:p-4">
      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-brand/15 font-mono text-xs font-bold text-eyebrow">{n}</span>
      <div className="min-w-0 flex-1">
        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">{title}</div>
        <div className="mt-1 text-sm text-dark">{children}</div>
      </div>
    </li>
  );
}

// The box under a finished game: how it went and the points.
export function Result({ won, score, children, share, title }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className={`card content-in mt-4 border-2 p-4 sm:p-5 ${won ? "border-ok/50" : "border-bad/40"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className={`font-display text-xl font-extrabold uppercase tracking-tight ${won ? "text-ok" : "text-bad"}`}>{title || (won ? "Got it" : "Not this time")}</div>
          <div className="mt-1 text-sm text-medium">{children}</div>
        </div>
        <div className="text-right">
          <div className="font-mono text-3xl font-bold tabular-nums text-dark">{score}</div>
          <div className="text-xs text-light">points</div>
        </div>
      </div>
      {share && (
        <button
          type="button"
          className="btn-secondary mt-3"
          onClick={async () => {
            await copyText(share);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : "Copy result"}
        </button>
      )}
    </div>
  );
}

export function SignInPrompt({ title, text }) {
  const { pathname, search } = useLocation();
  const { enabled, loading, start } = useDiscordLogin(`${pathname}${search}`);
  if (loading || !enabled) return null;
  return (
    <div className="card flex flex-wrap items-center gap-x-5 gap-y-3 p-4 sm:p-5">
      <div className="min-w-0 flex-1">
        <p className="font-display text-sm font-extrabold uppercase tracking-tight text-dark sm:text-base">{title}</p>
        {text && <p className="mt-0.5 text-xs leading-relaxed text-light sm:text-sm">{text}</p>}
      </div>
      <button
        onClick={start}
        className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-lg bg-[#5865F2] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#4752c4] sm:w-auto"
      >
        <SocialIcon name="discord" className="h-5 w-5" />
        Sign in
      </button>
    </div>
  );
}

export function MoveError({ message }) {
  if (!message) return null;
  return (
    <p className="content-in mt-2 text-sm font-semibold text-bad" role="alert">
      {message}
    </p>
  );
}

// Outline of a circuit, drawn up to `part` of its length (0..1).
export function Outline({ path, box, part = 1, className = "" }) {
  const len = 1000;
  return (
    <svg viewBox={box} className={className} role="img" aria-label="Circuit outline">
      <path
        d={path}
        pathLength={len}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
        strokeLinecap="round"
        strokeDasharray={part >= 1 ? undefined : `${len * part} ${len}`}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}
