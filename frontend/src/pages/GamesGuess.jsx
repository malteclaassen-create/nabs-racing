import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, Check, Copy } from "lucide-react";
import { useDiscordLogin } from "../hooks/useDiscordLogin.js";
import { DriverAvatar } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import { StartMark } from "./GamesSkill.jsx";
import GuessForm from "./GamesGuessForm.jsx";
import { shareText } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// Guess the Driver and Guess the Track on /games, for the daily puzzle and the
// endless mode. `g` is what Games.jsx says about the game.
// ---------------------------------------------------------------------------

// One round of guessing. `after`: what comes below the form or the result.
export function GuessGame({ game, g, state, data, day, canPlay, onGuess, after }) {
  const options = game === "driver" ? data.drivers : data.tracks;
  const guessed = useMemo(() => new Set(state.guesses.map((x) => x.id)), [state.guesses]);
  // What was there when the card opened stands still; a new guess flips in.
  const [openedWith] = useState(state.guesses.length);
  const rows = state.guesses.map((x, i) => ({ ...x, n: i + 1 })).reverse();
  return (
    <>
      {!state.done && <p className="text-sm text-medium">{state.outline && !state.outline.start ? g.howNoStart : g.how}</p>}
      {game === "track" && <Outline outline={state.outline} done={state.done} />}
      {game === "track" && <Clues clues={state.clues} />}
      {state.done ? (
        <Result game={game} g={g} state={state} day={day} />
      ) : canPlay ? (
        <GuessForm options={options} guessed={guessed} placeholder={g.placeholder} onGuess={onGuess} />
      ) : null}
      {after}
      {rows.length > 0 && (
        <div>
          <ol className="space-y-3">
            {rows.map((row) => (
              <GuessRow key={row.id} row={row} columns={g.columns} fresh={row.n > openedWith} />
            ))}
          </ol>
          <p className="mt-4 text-xs leading-relaxed text-light">{g.legend}</p>
        </div>
      )}
    </>
  );
}

const MARK = {
  hit: { className: "border-ok/40 bg-ok/15 text-ok", word: "right" },
  near: { className: "border-warn/40 bg-warn/15 text-warn", word: "close" },
  miss: { className: "border-border bg-surface2 text-medium", word: "wrong" },
};

function GuessRow({ row, columns, fresh }) {
  return (
    <li>
      <div className="mb-1.5 flex items-center gap-2 text-sm font-bold text-dark">
        <span className="font-mono text-xs tabular-nums text-faint">{row.n}</span>
        <span className="min-w-0 truncate">{row.name}</span>
        {row.correct && <Check className="h-4 w-4 shrink-0 text-ok" strokeWidth={3} aria-label="correct" />}
      </div>
      <div className={`grid gap-1.5 ${columns.length > 5 ? "grid-cols-3 sm:grid-cols-6" : ""}`} style={columns.length > 5 ? undefined : { gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
        {columns.map((c, i) => {
          const { state, dir } = row.marks[c.key];
          const mark = MARK[state];
          const value = c.key === "country" ? row.countryName : row[c.key];
          return (
            <div
              key={c.key}
              className={`flex min-w-0 flex-col items-center justify-center rounded-lg border px-1 py-2 text-center ${mark.className} ${fresh ? "game-cell-in" : ""}`}
              style={{ "--i": i }}
            >
              <span className="font-mono text-[9px] font-bold uppercase tracking-wide opacity-80 sm:text-[10px]">{c.label}</span>
              <span className="mt-1 flex min-h-[2rem] max-w-full items-center justify-center gap-0.5 text-xs font-bold leading-tight sm:text-sm">
                {c.key === "country" && row.country ? (
                  <Flag code={row.country} title={row.countryName} w={26} h={19} />
                ) : (
                  <span className="line-clamp-2 min-w-0 [overflow-wrap:anywhere]">{value ?? "—"}</span>
                )}
                {dir === "up" && <ArrowUp className="h-3.5 w-3.5 shrink-0" strokeWidth={3} aria-hidden="true" />}
                {dir === "down" && <ArrowDown className="h-3.5 w-3.5 shrink-0" strokeWidth={3} aria-hidden="true" />}
              </span>
              <span className="sr-only">
                {mark.word}
                {dir === "up" ? ", the answer is higher" : dir === "down" ? ", the answer is lower" : ""}
              </span>
            </div>
          );
        })}
      </div>
    </li>
  );
}

// The part of the circuit that is out so far, from the start line on.
function Outline({ outline, done }) {
  const [x, y] = outline.path.slice(1).split(/[ ,]/).map(Number);
  const [bx, by, w, h] = outline.box.split(" ").map(Number);
  const size = Math.max(w, h);
  return (
    <div className="flex justify-center rounded-xl bg-surface2 p-5">
      <svg
        viewBox={`${bx - 8} ${by - 8} ${w + 16} ${h + 16}`}
        className="h-56 w-full max-w-md text-dark sm:h-72"
        fill="none"
        role="img"
        aria-label={done ? "The whole circuit" : "Part of the circuit"}
      >
        <path d={outline.path} stroke="currentColor" strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        {outline.start ? <StartMark start={outline.start} size={size} /> : <circle cx={x} cy={y} r={size * 0.03} className="fill-accent" />}
      </svg>
    </div>
  );
}

function Clues({ clues }) {
  const list = [
    clues.winner && { label: "Last NABS winner here", value: clues.winner },
    clues.country && { label: "Country", value: clues.country },
  ].filter(Boolean);
  if (!list.length) return null;
  return (
    <dl className="divide-y divide-border text-sm">
      {list.map((c) => (
        <div key={c.label} className="flex items-center justify-between gap-4 py-2">
          <dt className="text-light">{c.label}</dt>
          <dd className="min-w-0 truncate font-bold text-dark">{c.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SignIn() {
  const { enabled, loading, start } = useDiscordLogin(`/games${window.location.search}`);
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border bg-surface2/40 p-4 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-sm text-medium">Sign in with Discord to play and get on the leaderboard.</p>
      {!loading && enabled && (
        <button
          type="button"
          onClick={start}
          className="shrink-0 rounded-lg bg-[#5865F2] px-4 py-2 text-xs font-bold uppercase tracking-wide text-white transition hover:bg-[#4752c4]"
        >
          Sign in with Discord
        </button>
      )}
    </div>
  );
}

function Result({ game, g, state, day }) {
  const { answer } = state;
  const n = state.guesses.length;
  const [copied, setCopied] = useState(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        shareText({ title: g.title, columns: g.columns.map((c) => c.key), state, day, url: `${window.location.origin}/games` })
      );
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy");
    }
    setTimeout(() => setCopied(null), 2000);
  };
  const detail = game === "driver" ? [answer.league === "F1" && "Formula 1", answer.team, `${answer.starts} starts`, `${answer.wins} wins`, answer.titles > 0 && `${answer.titles} ${answer.titles === 1 ? "title" : "titles"}`].filter(Boolean) : [answer.countryName, `${answer.races} NABS ${answer.races === 1 ? "race" : "races"}`];
  return (
    <div className="flex flex-col gap-4 rounded-xl bg-surface2 p-4 sm:flex-row sm:items-center sm:p-5" role="status">
      {game === "driver" ? (
        <DriverAvatar name={answer.name} photoUrl={answer.photoUrl} color={answer.teamColor || "#4251a8"} size={64} />
      ) : (
        <Flag code={answer.country} title={answer.countryName} w={56} h={42} />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-sm text-medium">
          {state.solved ? `Got it in ${n} ${n === 1 ? "guess" : "guesses"}${day === "endless" ? "" : `, ${state.points} ${state.points === 1 ? "point" : "points"}`}. It was` : "Not this time. It was"}
        </div>
        <div className="break-words font-display text-2xl font-extrabold uppercase tracking-tight text-dark">
          {game === "driver" && answer.handle ? (
            <Link to={`/career/${answer.handle}`} className="hover:underline">
              {answer.name}
            </Link>
          ) : (
            answer.name
          )}
        </div>
        <div className="text-sm text-light">{detail.join(" · ")}</div>
      </div>
      <button type="button" onClick={copy} className="btn-secondary shrink-0 gap-2 border border-border">
        <Copy className="h-4 w-4" aria-hidden="true" />
        {copied || "Copy result"}
      </button>
    </div>
  );
}
