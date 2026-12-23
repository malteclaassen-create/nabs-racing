import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowDown, ArrowUp, Check, Copy } from "lucide-react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { useAuth } from "../hooks/useAuth.js";
import { useDiscordLogin } from "../hooks/useDiscordLogin.js";
import { useSpecificTitle } from "../utils/pageTitle.js";
import { CardBar, DriverAvatar, ErrorBox, Notice, PageHeader, Skeleton } from "../components/ui.jsx";
import SlidingTabs from "../components/SlidingTabs.jsx";
import Flag from "../components/Flag.jsx";
import { DrawGame, LightsGame, StartMark, TodayBest } from "./GamesSkill.jsx";
import { matchNames, shareText, timeLeft } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// /games: two puzzles and two games of skill (GamesSkill.jsx) a day, the same
// for everybody, and a table for the week.
//
// The answer is not in this page. A guess goes to the server and the
// comparison comes back (backend services/gamesService.js), so the state shown
// here is always the server's: closing the tab and playing on elsewhere works.
// ---------------------------------------------------------------------------

const GAMES = {
  driver: {
    tab: "Driver",
    title: "Guess the driver",
    how: "A NABS driver from the last year. Every guess shows how close you are.",
    placeholder: "Type a driver's name",
    columns: [
      { key: "team", label: "Team" },
      { key: "country", label: "Country" },
      { key: "rating", label: "Rating" },
      { key: "starts", label: "Starts" },
      { key: "wins", label: "Wins" },
    ],
    legend: "Yellow means close: a team they used to drive for, a rating within 3, starts within 5 or wins within 2. The arrow points to the answer.",
  },
  track: {
    tab: "Track",
    title: "Guess the track",
    how: "A circuit NABS has raced on. The lap begins at the start line and follows the arrow, and every wrong guess draws more of it.",
    placeholder: "Type a circuit or a country",
    columns: [
      { key: "country", label: "Country" },
      { key: "continent", label: "Continent" },
      { key: "races", label: "NABS races" },
    ],
    legend: "NABS races is how often the league has been there. Yellow means one off, and the arrow points to the answer.",
  },
  lights: { tab: "Lights", title: "Lights Out", Skill: LightsGame, unit: " ms" },
  draw: { tab: "Draw", title: "Draw the Track", Skill: DrawGame, unit: "%" },
};

export default function Games() {
  useSpecificTitle("Daily games · NABS Racing League");
  const { user, isLoggedIn } = useAuth();
  const who = user?.discordId || null;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const today = useApi(useCallback(() => api.gamesToday(), [who]));
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const board = useApi(useCallback(() => api.gamesLeaderboard(), [who]));
  const [game, setGame] = useState("driver");
  // Games as the last guess left them, on top of what the page loaded with.
  const [played, setPlayed] = useState({});
  useEffect(() => setPlayed({}), [today.data]);

  const data = today.data;
  const state = data && (played[game] || data.games[game]);
  const isDone = (g) => !!(played[g] || data?.games[g])?.done;

  const onGuess = async (id) => {
    const next = await api.gameGuess(game, data.day, id);
    setPlayed((p) => ({ ...p, [game]: next }));
    if (next.done) board.reload();
  };
  // Every start and every drawing counts at once.
  const onSkill = (next) => {
    setPlayed((p) => ({ ...p, [game]: next }));
    board.reload();
  };

  return (
    <div className="content-in">
      <PageHeader
        eyebrow="Daily games"
        title="Games"
        subtitle="Four small games, new every day and the same for everybody. Each one is worth up to 10 points."
        right={data && <NextPuzzle at={data.nextAt} onDue={today.reload} />}
      />
      {today.error && !data ? (
        <ErrorBox message={today.error} onRetry={today.reload} />
      ) : (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            <SlidingTabs
              value={game}
              onChange={setGame}
              items={Object.entries(GAMES).map(([key, g]) => ({
                key,
                label: (
                  <span className="inline-flex items-center gap-1.5">
                    {g.tab}
                    {isDone(key) && <Check className="h-3.5 w-3.5" strokeWidth={3} aria-label="played" />}
                  </span>
                ),
              }))}
            />
            {!data ? (
              <Skeleton className="h-96 w-full rounded-xl" />
            ) : state && GAMES[game].Skill ? (
              <SkillCard key={`${data.day}-${game}`} game={game} state={state} day={data.day} canPlay={isLoggedIn} onState={onSkill} best={board.data?.today?.[game]} />
            ) : state ? (
              <GameCard key={`${data.day}-${game}`} game={game} state={state} data={data} canPlay={isLoggedIn} onGuess={onGuess} />
            ) : (
              <div className="card px-5 py-8 text-sm text-light">There is nothing to play here today.</div>
            )}
          </div>
          <Leaderboard board={board} />
        </div>
      )}
    </div>
  );
}

// The countdown to the next day's games. When it runs out the page fetches
// them itself.
function NextPuzzle({ at, onDue }) {
  const [now, setNow] = useState(() => Date.now());
  const due = useRef(null);
  useEffect(() => {
    const t = setInterval(() => {
      setNow(Date.now());
      if (Date.now() > Date.parse(at) + 2000 && due.current !== at) {
        due.current = at;
        onDue();
      }
    }, 1000);
    return () => clearInterval(t);
  }, [at, onDue]);
  return (
    <div className="shrink-0 sm:text-right">
      <div className="font-mono text-2xl font-bold tabular-nums text-dark">{timeLeft(Date.parse(at) - now)}</div>
      <div className="text-xs text-light">until the next games</div>
    </div>
  );
}

function GameCard({ game, state, data, canPlay, onGuess }) {
  const g = GAMES[game];
  const options = game === "driver" ? data.drivers : data.tracks;
  const guessed = useMemo(() => new Set(state.guesses.map((x) => x.id)), [state.guesses]);
  // What was there when the card opened stands still; a new guess flips in.
  const [openedWith] = useState(state.guesses.length);
  const rows = state.guesses.map((x, i) => ({ ...x, n: i + 1 })).reverse();
  return (
    <section className="card">
      <CardBar
        title={g.title}
        right={
          <span className="font-mono text-xs font-bold tabular-nums text-light">
            {state.done ? `${state.guesses.length} of ${state.tries} used` : `Guess ${state.guesses.length + 1} of ${state.tries}`}
          </span>
        }
      />
      <div className="space-y-5 p-4 sm:p-6">
        {!state.done && <p className="text-sm text-medium">{g.how}</p>}
        {game === "track" && <Outline outline={state.outline} done={state.done} />}
        {game === "track" && <Clues clues={state.clues} />}
        {state.done ? (
          <Result game={game} state={state} day={data.day} />
        ) : canPlay ? (
          <GuessForm options={options} guessed={guessed} placeholder={g.placeholder} onGuess={onGuess} />
        ) : (
          <SignIn />
        )}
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
      </div>
    </section>
  );
}

function SkillCard({ game, state, day, canPlay, onState, best }) {
  const { title, Skill, unit } = GAMES[game];
  return (
    <section className="card">
      <CardBar
        title={title}
        right={
          game === "lights" && (
            <span className="font-mono text-xs font-bold tabular-nums text-light">
              {state.attempts.length} of {state.tries} used
            </span>
          )
        }
      />
      <div className="space-y-5 p-4 sm:p-6">
        <Skill state={state} day={day} canPlay={canPlay} onState={onState} />
        {!canPlay && <SignIn />}
        <TodayBest rows={best} unit={unit} />
      </div>
    </section>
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
      <div className="grid gap-1.5" style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}>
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

// A text field with the matching names under it. Picking a name only fills the
// field, the button sends it: a slip of the thumb should not cost a guess.
function GuessForm({ options, guessed, placeholder, onGuess }) {
  const [text, setText] = useState("");
  const [picked, setPicked] = useState(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const input = useRef(null);
  const listId = useId();
  const matches = useMemo(
    () => (picked ? [] : matchNames(options, text).filter((o) => !guessed.has(o.id)).slice(0, 8)),
    [options, text, picked, guessed]
  );
  const show = open && matches.length > 0;

  const pick = (o) => {
    setPicked(o);
    setText(o.name);
    setOpen(false);
    input.current?.focus();
  };
  const submit = async (e) => {
    e.preventDefault();
    if (busy || !picked) return;
    setBusy(true);
    setError(null);
    try {
      await onGuess(picked.id);
      setText("");
      setPicked(null);
      setActive(0);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  const onKeyDown = (e) => {
    if (e.key === "Escape") setOpen(false);
    // The first Enter picks the name, the next one sends it. Done here because
    // a form whose button is disabled ignores Enter.
    if (e.key === "Enter" && !picked) {
      e.preventDefault();
      if (matches.length) pick(matches[Math.min(active, matches.length - 1)]);
      return;
    }
    if (!show || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    e.preventDefault();
    setActive((a) => (a + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
  };

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <input
            ref={input}
            // 16px on phones, or iOS zooms the page in on focus.
            className="input h-11 text-base sm:text-sm"
            value={text}
            placeholder={placeholder}
            aria-label={placeholder}
            role="combobox"
            aria-expanded={show}
            aria-controls={listId}
            aria-activedescendant={show ? `${listId}-${active}` : undefined}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(e) => {
              setText(e.target.value);
              setPicked(null);
              setActive(0);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={onKeyDown}
          />
          {show && (
            <ul id={listId} role="listbox" className="absolute inset-x-0 top-full z-dropdown mt-1 max-h-72 overflow-y-auto rounded-xl border border-border bg-card p-1 shadow-lift">
              {matches.map((o, i) => (
                <li
                  key={o.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  // Keeps the field focused, so the blur does not close the
                  // list before the click arrives.
                  onMouseDown={(e) => e.preventDefault()}
                  onMouseMove={() => setActive(i)}
                  onClick={() => pick(o)}
                  className={`flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-semibold text-dark ${i === active ? "bg-surface2" : ""}`}
                >
                  <Flag code={o.country} />
                  <span className="min-w-0 truncate">{o.name}</span>
                  <span className="ml-auto max-w-[45%] shrink-0 truncate text-xs font-normal text-light">{o.team || o.countryName}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <button type="submit" className="btn-primary h-11 shrink-0 px-5" disabled={!picked || busy}>
          Guess
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </form>
  );
}

function SignIn() {
  const { enabled, loading, start } = useDiscordLogin("/games");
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

function Result({ game, state, day }) {
  const { answer } = state;
  const n = state.guesses.length;
  const [copied, setCopied] = useState(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(
        shareText({ title: GAMES[game].title, columns: GAMES[game].columns.map((c) => c.key), state, day, url: `${window.location.origin}/games` })
      );
      setCopied("Copied");
    } catch {
      setCopied("Couldn't copy");
    }
    setTimeout(() => setCopied(null), 2000);
  };
  const detail = game === "driver" ? [answer.team, `${answer.starts} starts`, `${answer.wins} wins`] : [answer.countryName, `${answer.races} NABS ${answer.races === 1 ? "race" : "races"}`];
  return (
    <div className="flex flex-col gap-4 rounded-xl bg-surface2 p-4 sm:flex-row sm:items-center sm:p-5" role="status">
      {game === "driver" ? (
        <DriverAvatar name={answer.name} photoUrl={answer.photoUrl} color={answer.teamColor || "#4251a8"} size={64} />
      ) : (
        <Flag code={answer.country} title={answer.countryName} w={56} h={42} />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-sm text-medium">
          {state.solved ? `Got it in ${n} ${n === 1 ? "guess" : "guesses"}, ${state.points} ${state.points === 1 ? "point" : "points"}. It was` : "Not this time. It was"}
        </div>
        <div className="break-words font-display text-2xl font-extrabold uppercase tracking-tight text-dark">
          {game === "driver" ? (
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

function Leaderboard({ board }) {
  const [view, setView] = useState("week");
  const rows = board.data?.[view];
  const streak = board.data?.streak || 0;
  // The top of the table, and your own line when you are further down.
  const top = rows?.slice(0, 10) || [];
  const mine = rows?.slice(10).find((r) => r.me);
  return (
    <section className="card">
      <CardBar
        title="Leaderboard"
        right={
          <SlidingTabs
            value={view}
            onChange={setView}
            btnClassName="px-2.5 py-1 text-xs"
            items={[
              { key: "week", label: "This week" },
              { key: "allTime", label: "All time" },
            ]}
          />
        }
      />
      {!board.data ? (
        <div className="p-5">{board.error ? <p className="text-sm text-light">{board.error}</p> : <Skeleton className="h-40 w-full" />}</div>
      ) : (
        <>
          {top.length === 0 ? (
            <p className="px-5 py-6 text-sm text-light">Nobody has played this week yet. The first spot is free.</p>
          ) : (
            <ol className="divide-y divide-border">
              {top.map((r, i) => (
                <BoardRow key={i} row={r} />
              ))}
              {mine && <BoardRow row={mine} />}
            </ol>
          )}
          <p className="border-t border-border px-5 py-3 text-xs leading-relaxed text-light">
            {streak > 0 && <span className="font-bold text-dark">You have played {streak} {streak === 1 ? "day" : "days"} in a row. </span>}
            In the puzzles the first guess is worth 10 points, then 8, 6, 5, 4, 3, 2 and 1. A new week starts on Monday.
          </p>
        </>
      )}
    </section>
  );
}

function BoardRow({ row }) {
  return (
    <li className={`flex items-center gap-3 px-5 py-2.5 ${row.me ? "bg-brand/10" : ""}`}>
      <span className="w-5 shrink-0 text-right font-mono text-sm font-bold tabular-nums text-light">{row.position}</span>
      <DriverAvatar name={row.name} photoUrl={row.photoUrl} color="#4251a8" size={28} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-bold text-dark">
          {row.handle ? (
            <Link to={`/career/${row.handle}`} className="hover:underline">
              {row.name}
            </Link>
          ) : (
            row.name
          )}
        </span>
        <span className="block truncate text-xs text-light">
          {row.played} {row.played === 1 ? "game" : "games"}
          {row.streak > 1 && ` · ${row.streak} days in a row`}
        </span>
      </span>
      <span className="font-mono text-base font-bold tabular-nums text-dark">{row.points}</span>
    </li>
  );
}
