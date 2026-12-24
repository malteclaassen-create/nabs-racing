import { useEffect, useRef, useState } from "react";
import { Check, Clock, Eraser, Undo2, X } from "lucide-react";
import { api } from "../api/client.js";
import { Notice, Skeleton } from "../components/ui.jsx";
import Flag from "../components/Flag.jsx";
import GuessForm from "./GamesGuessForm.jsx";
import { LINE, Outer, PadStart, ROAD, SIZE, StartMark, TrackName, pathOf } from "./GamesSkill.jsx";
import { outbox, secondsLeft, withPoint } from "./gamesLive.mjs";

// ---------------------------------------------------------------------------
// A turn of Draw and guess: one chooses a circuit and draws it, the others see
// the line and guess. What the circuit is, only the page of whoever draws it is
// told before the turn is over.
// ---------------------------------------------------------------------------

const SEND_MS = 700; // a new piece of the line, at most that often

export default function LiveDraw({ room, code, tracks, busy, onAct }) {
  const { phase, game, people, offset } = room;
  const mine = !!people[game.drawer].me;
  const drawer = people[game.drawer].name;
  const log = room.log || [];
  let what;
  let body;
  if (phase === "pick") {
    what = mine ? "It is your turn. Which one can you draw?" : `${drawer} is choosing a circuit`;
    body = mine ? (
      <div className="grid gap-2 sm:grid-cols-3">
        {game.choices.map((t) => (
          <button key={t.id} type="button" className="btn-secondary min-h-[52px] gap-2.5 border border-border max-sm:justify-start" disabled={busy} onClick={() => onAct("choose", { turn: game.turn, id: t.id })}>
            <Flag code={t.country} />
            <span className="min-w-0 break-words text-left text-dark">{t.name}</span>
          </button>
        ))}
      </div>
    ) : (
      <p className="text-sm text-medium">You have a minute to find out which one it is, and five guesses.</p>
    );
  } else if (phase === "draw") {
    what = mine ? `Draw it, ${people.length === 2 ? `${people.find((p) => !p.me).name} is` : "the others are"} guessing` : `${drawer} is drawing`;
    body = mine ? (
      <>
        <TrackName track={game.track} />
        <LivePad key={game.endsAt} room={room} code={code} />
        <Guesses log={log} people={people} />
      </>
    ) : (
      <>
        <Guess room={room} log={log} code={code} tracks={tracks} />
        <Picture label={`What ${drawer} has drawn so far`} points={room.line?.points} />
        <Guesses log={log} people={people} />
      </>
    );
  } else {
    what = "The drawing is over";
    body = <Reveal room={room} />;
  }
  return (
    <>
      <div className="flex items-center justify-between gap-3 rounded-lg bg-surface2 px-3 py-2 text-xs font-semibold text-medium">
        <span className="min-w-0" role="status">{what}</span>
        <Countdown key={game.endsAt} endsAt={game.endsAt} offset={offset} quiet={phase === "show"} />
      </div>
      {body}
    </>
  );
}

function Countdown({ endsAt, offset, quiet }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const t = setInterval(() => setNow(performance.now()), 500);
    return () => clearInterval(t);
  }, []);
  const left = secondsLeft(endsAt, offset, now);
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 font-mono text-sm font-bold tabular-nums ${left <= 10 && !quiet ? "text-bad" : "text-dark"}`}>
      <Clock className="h-3.5 w-3.5" aria-hidden="true" />{left} s
    </span>
  );
}

// --- the one who draws

function LivePad({ room, code }) {
  const { turn, frame, start, max } = room.game;
  // After a reload the server has what was drawn so far.
  const [line, setLine] = useState(() => room.line?.points || []);
  const [error, setError] = useState(null);
  const now = useRef(null);
  now.current ??= { line, starts: line.length ? [0] : [], box: outbox(line.length), pointer: null, stopped: false };

  const show = (next) => {
    now.current.line = next;
    setLine(next);
  };

  useEffect(() => {
    let on = true;
    const send = async () => {
      const { box, stopped } = now.current;
      const batch = stopped ? null : box.next(now.current.line);
      if (!batch) return;
      try {
        await api.liveDo(code, "line", { turn, ...batch });
        box.sent();
        if (on) setError(null);
      } catch (e) {
        box.failed(e.status === 409);
        if (!on || e.status === 409) return; // over, or it goes out again from the start
        if (e.status >= 400 && e.status < 500) now.current.stopped = true;
        setError(e.message);
      }
    };
    const t = setInterval(send, SEND_MS);
    return () => {
      on = false;
      clearInterval(t);
    };
  }, [code, turn]);

  const place = (e, box) => [((e.clientX - box.left) / box.width) * SIZE, ((e.clientY - box.top) / box.height) * SIZE];
  const down = (e) => {
    if (now.current.pointer !== null || e.button !== 0) return;
    now.current.pointer = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    const next = withPoint(now.current.line, place(e, e.currentTarget.getBoundingClientRect()), max);
    now.current.starts.push(now.current.line.length);
    show(next);
  };
  const move = (e) => {
    if (e.pointerId !== now.current.pointer) return;
    const box = e.currentTarget.getBoundingClientRect();
    const events = e.nativeEvent.getCoalescedEvents?.() || [];
    show((events.length ? events : [e]).reduce((l, x) => withPoint(l, place(x, box), max), now.current.line));
  };
  const up = (e) => {
    if (e.pointerId !== now.current.pointer) return;
    now.current.pointer = null;
    // A tap that added nothing is nothing to undo.
    if (now.current.starts.at(-1) === now.current.line.length) now.current.starts.pop();
  };
  const cut = (n) => {
    now.current.box.cut(n);
    show(now.current.line.slice(0, n));
  };

  return (
    <div className="mx-auto w-full max-w-md">
      <svg
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        className="block aspect-square w-full cursor-crosshair touch-none select-none rounded-xl border border-border bg-surface2 text-dark"
        fill="none"
        role="img"
        aria-label={`Drawing pad for ${room.game.track.name}`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
      >
        <Outer frame={frame} width={4} dash="18 16" />
        <PadStart start={start} frame={frame} hint={!line.length} />
        <path d={pathOf(line)} stroke="currentColor" strokeWidth={LINE * SIZE} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
      <div className="mt-3 flex gap-2">
        <button type="button" className="btn-secondary h-11 gap-2 border border-border" disabled={!line.length} onClick={() => cut(now.current.starts.pop() ?? 0)}>
          <Undo2 className="h-4 w-4" aria-hidden="true" />
          Undo
        </button>
        <button
          type="button"
          className="btn-secondary h-11 gap-2 border border-border"
          disabled={!line.length}
          onClick={() => {
            now.current.starts = [];
            cut(0);
          }}
        >
          <Eraser className="h-4 w-4" aria-hidden="true" />
          Clear
        </button>
      </div>
      {line.length >= max && <p className="mt-3 text-sm text-medium">That is as long as a line can get. Undo a piece to go on.</p>}
      {error && <div className="mt-3"><Notice kind="error">{error}</Notice></div>}
      <p className="mt-3 text-xs leading-relaxed text-light">The start line and the dashed frame help you with the size. Only you see them. No letters, please.</p>
    </div>
  );
}

// --- the ones who guess

function Guess({ room, log, code, tracks }) {
  const { turn, tries } = room.game;
  const me = room.people.findIndex((p) => p.me);
  const own = log.filter((g) => g.i === me);
  const left = tries - own.filter((g) => !g.right).length;
  if (own.some((g) => g.right)) {
    return (
      <p className="flex min-h-[44px] items-center gap-2 text-sm font-bold text-dark" role="status">
        <Check className="h-4 w-4 shrink-0 text-ok" strokeWidth={3} aria-hidden="true" />
        You got it. Now the others.
      </p>
    );
  }
  if (left <= 0) return <p className="flex min-h-[44px] items-center text-sm text-medium" role="status">No guesses left for this one.</p>;
  if (!tracks) return <Skeleton className="h-11 w-full rounded-lg" />;
  // What somebody else has tried is wrong as well, so it is off the list.
  const tried = new Set(log.filter((g) => !g.right).map((g) => g.id));
  return (
    <div className="space-y-1.5">
      <GuessForm quick options={tracks} guessed={tried} placeholder="Type a circuit or a country" onGuess={(id) => api.liveDo(code, "guess", { turn, id })} />
      <p className="text-xs text-light">{left === 1 ? "One guess left" : `${left} guesses left`}. Picking a circuit sends it.</p>
    </div>
  );
}

function Picture({ label, points = [], children }) {
  return (
    <div className="mx-auto w-full max-w-md">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="block aspect-square w-full rounded-xl border border-border bg-surface2 text-dark" fill="none" role="img" aria-label={label}>
        {children}
        <path d={pathOf(points)} className={children ? "stroke-accent" : "stroke-current"} strokeWidth={LINE * SIZE} strokeLinejoin="round" strokeLinecap="round" />
      </svg>
    </div>
  );
}

// What has been said, the latest first.
function Guesses({ log, people }) {
  if (!log.length) return <p className="text-sm text-light">No guesses yet.</p>;
  return (
    <ol className="max-h-56 divide-y divide-border overflow-y-auto" aria-live="polite">
      {log.map((g, k) => (
        <li key={k} className="flex items-center gap-2 py-2 text-sm">
          {g.right ? <Check className="h-4 w-4 shrink-0 text-ok" strokeWidth={3} aria-hidden="true" /> : <X className="h-4 w-4 shrink-0 text-light" aria-hidden="true" />}
          {g.right ? <span className="min-w-0 truncate font-bold text-dark">{people[g.i].name} got it</span> : (
            <>
              <span className="max-w-[45%] shrink-0 truncate text-medium">{people[g.i].name}</span>
              <span className="min-w-0 truncate text-light">{g.name}</span>
            </>
          )}
        </li>
      )).reverse()}
    </ol>
  );
}

// --- the end of a turn: the circuit, and the drawing on it

function Reveal({ room }) {
  const { people, line, game: { track, outline, gained, drawer } } = room;
  const [x, y, size] = outline.view;
  const rows = gained.map((points, i) => ({ points, i })).filter((r) => r.points > 0).sort((a, b) => b.points - a.points);
  return (
    <>
      <TrackName track={track} />
      <Picture label="The drawing over the real circuit" points={line?.points}>
        {/* The pad again, so the circuit is where the drawer's frame was. */}
        <g transform={`scale(${SIZE / size}) translate(${-x} ${-y})`}>
          <path d={outline.path} stroke="currentColor" strokeWidth={ROAD * size} opacity={0.25} strokeLinejoin="round" />
          <StartMark start={outline.start} size={size * 0.74} className="stroke-current" />
        </g>
      </Picture>
      {rows.length ? (
        <ol className="divide-y divide-border">
          {rows.map((r) => (
            <li key={r.i} className="flex items-center gap-3 py-2 text-sm">
              <span className={`min-w-0 flex-1 truncate ${people[r.i].me ? "font-bold text-dark" : "text-medium"}`}>{people[r.i].name}{r.i === drawer && ", for the drawing"}</span>
              <span className="shrink-0 font-mono font-bold tabular-nums text-dark">+{r.points}</span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-medium">Nobody got this one.</p>
      )}
    </>
  );
}
