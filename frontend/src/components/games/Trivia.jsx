import { useEffect, useRef, useState } from "react";
import { Check, X, Clock } from "lucide-react";
import { useGame } from "./useGame.js";
import { Result, MoveError } from "./common.jsx";
import { Skeleton, ErrorBox } from "../ui.jsx";

const LETTERS = ["A", "B", "C", "D"];
// How long the right answer stays up before the next question.
const REVEAL_MS = 1200;

// `autoStart`: open straight away (a duel, or a daily quiz already begun);
// otherwise a Start button first, because the clock starts when it opens.
export default function Trivia({ gameKey = null, autoStart = false, label = "NABS Trivia", onDone }) {
  const [started, setStarted] = useState(autoStart);
  const { res, view, loadError, moveError, busy, send, reload } = useGame("trivia", gameKey, { enabled: started, onDone });
  const [reveal, setReveal] = useState(null); // { q, choice, answer, points }
  const [left, setLeft] = useState(null);
  const deadline = useRef(0);
  const askedIndex = useRef(-1);

  useEffect(() => setStarted(autoStart), [gameKey, autoStart]);

  // A new question: its clock runs from when the server sent it.
  useEffect(() => {
    if (!view || res.done) return;
    if (askedIndex.current !== view.index) {
      askedIndex.current = view.index;
      deadline.current = performance.now() + view.timeLimitMs - (res.elapsedMs || 0);
    }
  }, [view, res]);

  useEffect(() => {
    if (!view || res?.done) return;
    const id = setInterval(() => {
      const ms = deadline.current - performance.now();
      setLeft(Math.max(0, ms));
      if (ms <= 0 && !busy) answer(-1);
    }, 100);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, res, busy]);

  useEffect(() => {
    if (!reveal) return;
    const t = setTimeout(() => setReveal(null), REVEAL_MS);
    return () => clearTimeout(t);
  }, [reveal]);

  async function answer(choice) {
    if (busy || reveal || !view?.question) return;
    const q = view.question;
    const index = view.index;
    const ok = await send({ choice });
    if (ok) setReveal({ q, index, choice });
  }

  if (!started) {
    return (
      <div className="card mx-auto max-w-xl p-5 text-center sm:p-8">
        <p className="font-display text-xl font-extrabold uppercase tracking-tight text-dark">Ten questions about the league</p>
        <p className="mt-2 text-sm text-medium">
          Four answers each and 20 seconds to pick one. A right answer is worth 100 points, plus up to 50 more the quicker you are.
          The clock starts when you press Start.
        </p>
        <button type="button" className="btn-primary mt-5 px-8" onClick={() => setStarted(true)}>
          Start
        </button>
      </div>
    );
  }
  if (loadError) return <ErrorBox message={loadError.message} onRetry={reload} />;
  if (!view) return <Skeleton className="mx-auto h-80 max-w-xl" />;

  const shown = reveal
    ? { q: reveal.q, index: reveal.index, choice: reveal.choice, result: view.answered[reveal.index] }
    : view.question
      ? { q: view.question, index: view.index }
      : null;

  if (res.done && !reveal) {
    const right = view.answered.filter((a) => a.right).length;
    const share = `${label} ${right}/${view.total} · ${res.score} points\n${view.answered.map((a) => (a.right ? "🟩" : "🟥")).join("")}`;
    return (
      <div className="mx-auto max-w-xl">
        <Result won={res.won} score={res.score} share={share}>
          {right} of {view.total} right
        </Result>
        <ol className="mt-4 space-y-2">
          {view.review.map((q, i) => {
            const a = view.answered[i];
            return (
              <li key={i} className="card p-3 text-sm sm:p-4">
                <div className="flex items-start gap-2">
                  {a.right ? <Check className="mt-0.5 h-4 w-4 shrink-0 text-ok" /> : <X className="mt-0.5 h-4 w-4 shrink-0 text-bad" />}
                  <div className="min-w-0">
                    <div className="text-dark">{q.text}</div>
                    <div className="mt-1 text-light">
                      <span className="font-semibold text-ok">{q.options[a.answer]}</span>
                      {!a.right && (
                        <span>
                          {" "}
                          · you said {a.choice >= 0 ? q.options[a.choice] : "nothing (time ran out)"}
                        </span>
                      )}
                      {a.points > 0 && <span className="ml-1 font-mono text-xs text-faint">+{a.points}</span>}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    );
  }

  if (!shown) return null;
  const pct = left == null ? 100 : Math.max(0, Math.min(100, (left / view.timeLimitMs) * 100));
  return (
    <div className="mx-auto max-w-xl">
      <div className="mb-3 flex items-center justify-between font-mono text-xs font-bold uppercase tracking-wider text-light">
        <span>
          Question {shown.index + 1} of {view.total}
        </span>
        <span className="tabular-nums text-dark">{res.score} pts</span>
      </div>
      <div className="mb-4 h-1.5 overflow-hidden rounded-full bg-surface2" aria-hidden="true">
        <div
          className={`h-full rounded-full transition-[width] duration-100 ease-linear ${pct < 25 ? "bg-bad" : "bg-brand"}`}
          style={{ width: `${reveal ? 100 : pct}%` }}
        />
      </div>
      <div className="card p-4 sm:p-6" key={shown.index}>
        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-eyebrow">{shown.q.category}</div>
        <p className="mt-2 font-display text-lg font-bold leading-snug text-dark sm:text-xl">{shown.q.text}</p>
        <div className="mt-4 grid gap-2 sm:grid-cols-2">
          {shown.q.options.map((o, i) => {
            let tone = "border-border bg-surface2 text-dark hover:border-brand";
            if (shown.result) {
              if (i === shown.result.answer) tone = "border-ok bg-ok/15 text-dark";
              else if (i === shown.choice) tone = "border-bad bg-bad/15 text-dark";
              else tone = "border-border bg-surface2 text-light opacity-60";
            }
            return (
              <button
                key={i}
                type="button"
                disabled={busy || !!reveal}
                onClick={() => answer(i)}
                className={`flex min-h-[52px] items-center gap-3 rounded-lg border-2 px-3 py-2 text-left text-sm font-semibold transition ${tone}`}
              >
                <span className="font-mono text-xs text-light">{LETTERS[i]}</span>
                <span className="min-w-0">{o}</span>
              </button>
            );
          })}
        </div>
        {shown.result && (
          <p className={`mt-3 text-sm font-semibold ${shown.result.right ? "text-ok" : "text-bad"}`}>
            {shown.result.right ? `Right, +${shown.result.points}` : shown.choice < 0 ? "Time's up" : "Wrong"}
          </p>
        )}
        {!shown.result && left != null && (
          <p className="mt-3 flex items-center gap-1.5 font-mono text-xs text-light">
            <Clock className="h-3.5 w-3.5" /> {Math.ceil(left / 1000)}s
          </p>
        )}
      </div>
      <MoveError message={moveError} />
    </div>
  );
}
