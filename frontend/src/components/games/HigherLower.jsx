import { useEffect, useState } from "react";
import { ArrowUp, ArrowDown, Check, X } from "lucide-react";
import { useGame } from "./useGame.js";
import { Result, MoveError } from "./common.jsx";
import Flag from "../Flag.jsx";
import { Skeleton, ErrorBox } from "../ui.jsx";

// How long the answer stays up before the next pair.
const REVEAL_MS = 1300;

// One side of a pair: who or what, and the number once it may be seen.
function Side({ s, value, tone = "border-border" }) {
  return (
    <div className={`card flex min-w-0 flex-col items-center border-2 p-3 text-center transition-colors sm:p-5 ${tone}`}>
      {s.color && <span className="mb-2 h-1 w-10 rounded-full" style={{ background: s.color }} aria-hidden="true" />}
      <div className="flex min-w-0 max-w-full items-center gap-1.5">
        {s.flag && <Flag code={s.flag} w={18} h={13} />}
        <span className="truncate font-display text-base font-extrabold uppercase tracking-tight text-dark sm:text-lg">{s.name}</span>
      </div>
      {s.sub && <div className="mt-0.5 max-w-full truncate text-xs text-light sm:text-sm">{s.sub}</div>}
      <div className="mt-3 font-mono text-3xl font-bold tabular-nums text-dark sm:text-4xl">{value ?? "?"}</div>
    </div>
  );
}

export default function HigherLower({ gameKey = null, label = "NABS Higher or lower", onDone }) {
  const { res, view, loadError, moveError, busy, send, reload } = useGame("hilo", gameKey, { onDone });
  const [reveal, setReveal] = useState(null); // { q, index, pick }

  useEffect(() => {
    if (!reveal) return;
    const t = setTimeout(() => setReveal(null), REVEAL_MS);
    return () => clearTimeout(t);
  }, [reveal]);

  async function pick(p) {
    if (busy || reveal || !view?.question) return;
    const q = view.question;
    const index = view.index;
    if (await send({ pick: p })) setReveal({ q, index, pick: p });
  }

  // Arrow keys work too.
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.closest?.("input, textarea")) return;
      if (e.key === "ArrowUp") pick("higher");
      else if (e.key === "ArrowDown") pick("lower");
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  if (loadError) return <ErrorBox message={loadError.message} onRetry={reload} />;
  if (!view) return <Skeleton className="mx-auto h-72 max-w-xl" />;

  if (res.done && !reveal) {
    const share = `${label} · ${view.streak} in a row\n${view.answered.map((a) => (a.right ? "🟩" : "🟥")).join("")}`;
    return (
      <div className="mx-auto max-w-xl">
        <Result won={res.won} score={res.score} share={share} title={`${view.streak} in a row`}>
          {view.streak === view.total ? "All of them. Nothing left to ask." : `Out on number ${view.index}.`}
        </Result>
        <ol className="mt-4 space-y-2">
          {view.review.map((q, i) => {
            const a = view.answered[i];
            return (
              <li key={i} className="card flex items-start gap-2 p-3 text-sm">
                {a.right ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-bad" />}
                <div className="min-w-0">
                  <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">{q.category}</div>
                  <div className="text-dark">
                    {q.left.name} <span className="font-mono font-bold">{q.left.shown}</span>
                    <span className="text-light"> vs </span>
                    {q.right.name} <span className="font-mono font-bold">{q.right.shown}</span>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  const shown = reveal ? { ...reveal, result: view.answered[reveal.index] } : view.question ? { q: view.question, index: view.index } : null;
  if (!shown) return null;
  const { q, result } = shown;
  const rightTone = result ? (result.right ? "border-ok bg-ok/10" : "border-bad bg-bad/10") : "border-border";

  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-3 flex items-center justify-between font-mono text-xs font-bold uppercase tracking-wider text-light">
        <span>
          {shown.index + 1} of {view.total}
        </span>
        <span className="tabular-nums text-dark">{view.streak} in a row</span>
      </div>
      <div className="text-center font-mono text-[11px] font-bold uppercase tracking-wider text-eyebrow sm:text-xs">{q.category}</div>
      <div className="mt-3 grid grid-cols-2 gap-3" key={shown.index}>
        <Side s={q.left} value={q.left.shown} />
        <Side s={q.right} value={result ? result.shown : null} tone={rightTone} />
      </div>
      <p className="mt-3 text-center text-sm text-medium">
        {result ? (
          <span className={`font-semibold ${result.right ? "text-ok" : "text-bad"}`}>{result.right ? "Right" : "Wrong"}</span>
        ) : (
          <>
            {q.right.name}: {q.more.toLowerCase()} or {q.less.toLowerCase()} than <span className="font-mono font-bold text-dark">{q.left.shown}</span>?
          </>
        )}
      </p>
      <div className="mt-3 grid grid-cols-2 gap-3">
        {[
          ["higher", q.more, ArrowUp],
          ["lower", q.less, ArrowDown],
        ].map(([p, text, Icon]) => {
          const picked = shown.pick === p;
          return (
            <button
              key={p}
              type="button"
              disabled={busy || !!reveal}
              onClick={() => pick(p)}
              className={`flex h-14 items-center justify-center gap-2 rounded-xl border-2 text-base font-bold transition ${
                picked ? "border-brand bg-brand/15 text-dark" : "border-border bg-surface2 text-dark hover:border-brand"
              } disabled:cursor-default`}
            >
              <Icon className="h-5 w-5" /> {text}
            </button>
          );
        })}
      </div>
      <MoveError message={moveError} />
    </div>
  );
}
