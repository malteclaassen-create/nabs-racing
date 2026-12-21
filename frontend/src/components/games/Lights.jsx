import { useCallback, useEffect, useRef, useState } from "react";
import { useGame } from "./useGame.js";
import { Result, MoveError } from "./common.jsx";
import { Skeleton, ErrorBox } from "../ui.jsx";

// A start's reaction as the page shows it: 0.213 s.
const secs = (ms) => (ms / 1000).toFixed(3);
// After a start, how long before a tap may line up the next one (so a quick
// second tap does not start it by accident).
const SETTLE_MS = 700;

// The gantry: five columns of two lights, the top ones red when lit.
function Gantry({ lit, jump }) {
  return (
    <div className="mx-auto flex max-w-sm justify-center gap-2 rounded-2xl bg-[#0b0d12] p-3 sm:gap-3 sm:p-4" aria-hidden="true">
      {[1, 2, 3, 4, 5].map((n) => {
        const on = n <= lit;
        return (
          <div key={n} className="flex flex-col gap-2 rounded-lg bg-[#1a1d25] p-1.5 sm:p-2">
            {[0, 1].map((row) => (
              <span
                key={row}
                className={`block h-9 w-9 rounded-full sm:h-11 sm:w-11 ${
                  on ? (jump ? "bg-amber-400 shadow-[0_0_18px_4px_rgba(251,191,36,0.55)]" : "bg-red-600 shadow-[0_0_18px_4px_rgba(220,38,38,0.6)]") : "bg-[#2a2e38]"
                }`}
              />
            ))}
          </div>
        );
      })}
    </div>
  );
}

export default function Lights({ gameKey = null, label = "NABS Start lights", onDone }) {
  const { res, view, loadError, moveError, busy, send, reload } = useGame("lights", gameKey, { onDone });
  // ready → lights (lit 1..5) → out → ready again, with `last` showing how it went.
  const [phase, setPhase] = useState("ready");
  const [lit, setLit] = useState(0);
  const [last, setLast] = useState(null); // { reaction } | { jump: true } | { late: true }
  const timers = useRef([]);
  const outAt = useRef(0);
  const settledAt = useRef(0);
  const phaseRef = useRef(phase);
  phaseRef.current = phase;

  const clearTimers = () => {
    timers.current.forEach(clearTimeout);
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

  const finish = useCallback(
    async (move, shownAs) => {
      clearTimers();
      setPhase("sending");
      setLast(shownAs);
      await send(move);
      settledAt.current = performance.now();
      setPhase("ready");
    },
    [send]
  );

  const tap = useCallback(() => {
    if (!view || res?.done || busy) return;
    const p = phaseRef.current;
    if (p === "ready") {
      if (performance.now() - settledAt.current < SETTLE_MS || view.hold == null) return;
      setLast(null);
      setLit(0);
      setPhase("lights");
      const every = view.lightEveryMs;
      for (let n = 1; n <= 5; n++) timers.current.push(setTimeout(() => setLit(n), n * every));
      timers.current.push(
        setTimeout(() => {
          setLit(0);
          setPhase("out");
          // Time from the frame the lights are seen going out.
          requestAnimationFrame(() => {
            outAt.current = performance.now();
          });
          timers.current.push(setTimeout(() => finish({ reaction: view.maxReactionMs }, { late: true }), view.maxReactionMs + 20));
        }, 5 * every + view.hold)
      );
    } else if (p === "lights") {
      finish({ jump: true }, { jump: true });
    } else if (p === "out") {
      const reaction = Math.round(performance.now() - (outAt.current || performance.now()));
      finish({ reaction }, reaction < view.minReactionMs ? { jump: true } : { reaction });
    }
  }, [view, res, busy, finish]);

  // Space or Enter works as the tap.
  useEffect(() => {
    const onKey = (e) => {
      if (e.repeat || (e.key !== " " && e.key !== "Enter")) return;
      if (e.target.closest?.("input, textarea, a, button:not([data-gantry])")) return;
      e.preventDefault();
      tap();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tap]);

  if (loadError) return <ErrorBox message={loadError.message} onRetry={reload} />;
  if (!view) return <Skeleton className="mx-auto h-72 max-w-xl" />;

  const max = view.maxReactionMs;
  const clean = view.starts.filter((s) => !s.jump && s.reaction < max);
  const jumps = view.starts.filter((s) => s.jump).length;

  if (res.done && phase === "ready") {
    const avg = clean.length ? clean.reduce((t, s) => t + s.reaction, 0) / clean.length : null;
    const best = clean.length ? Math.min(...clean.map((s) => s.reaction)) : null;
    const share = `${label} · ${res.score} points\n${view.starts.map((s) => (s.jump ? "🟥 jump" : s.reaction < max ? `🟩 ${secs(s.reaction)}` : "⬛ no reaction")).join("\n")}`;
    return (
      <div className="mx-auto max-w-xl">
        <StartsRow starts={view.starts} total={view.total} max={max} />
        <Result won={res.won} score={res.score} share={share} title={avg != null ? `Average ${secs(avg)} s` : "No clean start"}>
          {best != null && <>Best {secs(best)} s</>}
          {best != null && jumps > 0 && " · "}
          {jumps > 0 && `${jumps} jump ${jumps === 1 ? "start" : "starts"}`}
        </Result>
      </div>
    );
  }

  let message;
  if (phase === "lights") message = "Wait for it";
  else if (phase === "out") message = "Go";
  else if (last?.jump) message = "Jump start. No points for that one";
  else if (last?.late) message = "Too slow, no points";
  else if (last?.reaction != null) message = `${secs(last.reaction)} s`;
  else message = view.index === 0 ? "Tap to line up on the grid" : "Tap for the next start";

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-3 flex items-center justify-between font-mono text-xs font-bold uppercase tracking-wider text-light">
        <span>
          Start {Math.min(view.index + 1, view.total)} of {view.total}
        </span>
        <span className="tabular-nums text-dark">{res.score} pts</span>
      </div>
      <button
        type="button"
        data-gantry
        onPointerDown={(e) => {
          e.preventDefault();
          tap();
        }}
        className="card block w-full touch-manipulation select-none p-4 text-center sm:p-6"
        aria-label="Start lights. Tap when the lights go out"
      >
        <Gantry lit={lit} jump={!!last?.jump && phase !== "lights"} />
        <p
          className={`mt-4 font-display text-xl font-extrabold uppercase tracking-tight sm:text-2xl ${
            last?.jump ? "text-bad" : last?.reaction != null && phase !== "lights" ? "text-ok" : "text-dark"
          }`}
          aria-live="polite"
        >
          {message}
        </p>
        <p className="mt-1 text-xs text-light">
          {phase === "ready" ? "Or press Space. Tap again the moment all five lights go out." : "Tap when the lights go out"}
        </p>
      </button>
      <StartsRow starts={view.starts} total={view.total} max={max} />
      <p className="mt-3 text-center text-xs text-light">500 points per start minus your reaction in milliseconds. A tap before the lights go out, or within 0.1 s of it, is a jump start.</p>
      <MoveError message={moveError} />
    </div>
  );
}

function StartsRow({ starts, total, max }) {
  return (
    <ol className="mt-3 grid grid-cols-5 gap-2">
      {Array.from({ length: total }, (_, i) => {
        const s = starts[i];
        const tone = !s ? "border-border text-faint" : s.jump ? "border-bad/50 text-bad" : s.points > 0 ? "border-ok/50 text-dark" : "border-border text-light";
        const text = !s ? "–" : s.jump ? "Jump" : s.reaction >= max ? "Late" : secs(s.reaction);
        return (
          <li key={i} className={`rounded-lg border-2 px-1 py-2 text-center ${tone}`}>
            <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-light">{i + 1}</div>
            <div className="font-mono text-sm font-bold tabular-nums">{text}</div>
          </li>
        );
      })}
    </ol>
  );
}
