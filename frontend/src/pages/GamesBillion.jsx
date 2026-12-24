import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { Notice } from "../components/ui.jsx";
import { motionOff } from "../hooks/motion.js";
import BillionScene from "./BillionScene.jsx";
import GuessForm from "./GamesGuessForm.jsx";
import { CopyButton, gamesUrl } from "./GamesSkill.jsx";
import { JUMP_MS, depthOf, diveMs } from "./billionDive.mjs";
import { billionText, withDeadline } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// One in a Nabsillion on /games: seven questions, 25 seconds each, and the rarer
// the right answer the more it is worth, and the deeper the car dives
// (BillionScene.jsx). The questions, the clock that counts and the points are
// on the server (backend lib/billion.js); a question only arrives here once its
// time is running.
//
// The scene is always dark, in both themes, so what stands on it is white.
// ---------------------------------------------------------------------------

// `calls`: the endless mode's own next and answer. There one question follows
// the other until one is missed (`state.lost`), and `tries` is null.
// `pack`: what the questions are about (GamesEndless.jsx). `texts`: a quiz duel's
// own { intro, total, note } (GamesDuel.jsx).
const ABOUT = { nabs: "NABS", f1: "Formula 1", mixed: "NABS and Formula 1" };
export default function BillionGame({ pack = "nabs", state, day, data, canPlay, onState, onScored, calls, texts }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const { current, rounds } = state;
  const last = rounds.at(-1);
  // The rounds whose dive is over. Until then the result is not told.
  const [landed, setLanded] = useState(rounds.length);
  const diving = rounds.length > landed;
  const dive = useRef(null);
  const depth = useRef(null);
  const points = useRef(null);
  const [hud] = useState({ depth, score: points });

  useLayoutEffect(() => {
    if (!last) return undefined;
    const to = depthOf(last.points);
    const ms = diving && !motionOff() ? diveMs(to) : 0;
    // Only a right answer sends the car off the quay.
    const jump = ms && last.points ? JUMP_MS : 0;
    dive.current = {
      to, ms, base: state.score - last.points, points: last.points, label: last.answer || "No answer",
      at: performance.now() + (ms ? jump : -60_000),
    };
    if (!diving) return undefined;
    const t = setTimeout(() => {
      setLanded(rounds.length);
      onScored();
    }, ms ? jump + ms + 250 : 0);
    return () => clearTimeout(t);
    // Once per round that ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rounds.length]);

  const next = async () => {
    setBusy(true);
    setError(null);
    try {
      if (calls) await calls.next();
      else onState(withDeadline(await api.billionNext(day)));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const phase = current ? "ask" : diving ? "dive" : rounds.length ? "rest" : "quay";
  return (
    <>
      <div className="relative isolate -mx-1 flex min-h-[35rem] flex-col rounded-xl bg-[#0b305a] text-white sm:mx-0 sm:min-h-[31rem]">
        <BillionScene phase={phase} score={state.score} dive={dive} hud={hud} />
        <div className="relative flex items-center justify-between gap-1.5 p-2 min-[400px]:gap-3 min-[400px]:p-3">
          <Meter label="Depth" value={depth} />
          {state.tries && <Pips rounds={rounds.slice(0, landed)} total={state.tries} />}
          <Meter label="Score" value={points} right />
        </div>
        {current ? (
          <Question key={current.n} current={current} state={state} data={data} answer={calls ? calls.answer : async (id) => onState(withDeadline(await api.billionAnswer(day, id)))} />
        ) : phase === "quay" ? (
          <div className="relative mx-3 space-y-4 rounded-xl bg-[#060e1e]/85 p-4">
            <p className="text-sm text-white/85">
              {texts ? texts.intro : <>{calls ? `One question about ${ABOUT[pack]} after another, with many right answers each, until you miss one.` : "Seven questions about NABS with many right answers each."} Find one nobody else would think of: the rarer it is, the
              deeper you dive. You have {state.seconds} seconds per question, and they start when you press the button.</>}
            </p>
            {canPlay && <NextButton onClick={next} disabled={busy} label="Start" />}
          </div>
        ) : (
          !diving && (
            <div className="content-in relative mx-3 mb-3 mt-auto space-y-4 rounded-xl bg-[#060e1e]/85 p-4">
              {state.done ? texts?.total || <Total state={state} day={day} last={last} /> : <Verdict round={last} />}
              {state.lost && (
                <p className="text-sm font-bold">
                  {rounds.length > 1 ? `This run is over: ${rounds.length - 1} right in a row, ${state.score} points.` : "This run is over before it began."}
                </p>
              )}
              {!state.done && canPlay && (
                <NextButton onClick={next} disabled={busy} label={state.lost ? "New run" : `Question ${rounds.length + 1}${state.tries ? ` of ${state.tries}` : ""}`} />
              )}
            </div>
          )
        )}
      </div>
      {error && <Notice kind="error">{error}</Notice>}
      {/* The last one is written out above until all seven are done. */}
      {!current && !diving && <Rounds rounds={state.done ? rounds : rounds.slice(0, -1)} />}
      <p className="text-xs leading-relaxed text-light">
        {texts ? texts.note : <>An obvious answer is worth 15, then 35, 60, 85 and 100 for one in a nabsillion. It goes by how often somebody did it in {pack === "f1" ? "Formula 1 since 1950" : pack === "mixed" ? "all NABS seasons or in Formula 1 since 1950" : "all NABS seasons"}. Three wrong names end a question{calls ? " and the run." : ". 700 is the most you can get, and every 70 is a point on the leaderboard."}</>}
      </p>
    </>
  );
}

// The number itself is written by the scene, frame by frame.
function Meter({ label, value, right }) {
  return (
    <div className={`min-w-[4.5rem] whitespace-nowrap rounded-lg bg-[#060e1e]/80 px-1.5 py-1.5 min-[400px]:min-w-[5.25rem] min-[400px]:px-3 ${right ? "text-right" : ""}`}>
      <div className="font-mono text-[10px] font-bold uppercase tracking-wide text-white/60">{label}</div>
      <div ref={value} className="font-mono text-base font-bold tabular-nums">
        0
      </div>
    </div>
  );
}

function Pips({ rounds, total }) {
  return (
    <div className="flex gap-0.5 rounded-md bg-[#060e1e]/80 p-1.5 min-[400px]:gap-1" role="img" aria-label={`${rounds.length} of ${total} questions done`}>
      {Array.from({ length: total }, (_, i) => {
        const r = rounds[i];
        const look = !r ? "bg-white/20" : r.points === 100 ? "bg-[#ffd24a]" : r.points ? "bg-[#f9a8c9]" : "bg-[#ff5d6c]";
        return <span key={i} className={`h-2 w-2 rounded-sm min-[400px]:h-2.5 min-[400px]:w-2.5 ${look}`} />;
      })}
    </div>
  );
}

function NextButton({ onClick, disabled, label }) {
  return (
    <button type="button" className="btn-primary h-11 w-full px-6 sm:w-auto" onClick={onClick} disabled={disabled}>
      {label}
    </button>
  );
}

function Question({ current, state, data, answer }) {
  const [endsAt] = useState(current.endsAt);
  const [left, setLeft] = useState(() => Math.max(0, endsAt - Date.now()));
  const [error, setError] = useState(null);
  const over = useRef(false);

  const giveUp = async () => {
    if (over.current) return;
    over.current = true;
    setError(null);
    try {
      await answer(null);
    } catch (e) {
      over.current = false;
      setError(e.message);
    }
  };
  const giveUpRef = useRef(giveUp);
  giveUpRef.current = giveUp;
  useEffect(() => {
    const t = setInterval(() => {
      const ms = Math.max(0, endsAt - Date.now());
      setLeft(ms);
      if (ms === 0) {
        clearInterval(t);
        giveUpRef.current();
      }
    }, 100);
    return () => clearInterval(t);
  }, [endsAt]);

  // In a mixed run the question says which of the two it is about.
  const from = current.league === "F1" && data.f1 ? data.f1 : data;
  const seconds = Math.ceil(left / 1000);
  const hurry = seconds <= 5;
  return (
    <div className="relative mx-3 space-y-3 rounded-xl bg-[#060e1e]/85 p-4">
      <div>
        <div className="flex items-baseline justify-between gap-4">
          <span className="font-mono text-xs font-bold uppercase tracking-wide text-white/60">
            Question {current.n}{state.tries && ` of ${state.tries}`}{current.league && data.f1 && `, ${LEAGUE[current.league]}`}
          </span>
          <span className={`font-mono text-2xl font-bold tabular-nums ${hurry ? "text-[#ff8c98]" : "text-white"}`} aria-label={`${seconds} seconds left`}>
            {seconds}
          </span>
        </div>
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/15" aria-hidden="true">
          <div className={`h-full rounded-full ${hurry ? "bg-[#ff5d6c]" : "bg-[#f9a8c9]"}`} style={{ width: `${(left / (state.seconds * 1000)) * 100}%` }} />
        </div>
      </div>
      <h3 className="break-words font-display text-xl font-extrabold leading-tight tracking-tight sm:text-2xl">{current.text}</h3>
      {left > 0 ? (
        // Sent as soon as a name is picked, there is no time for a second tap.
        <GuessForm
          quick
          options={current.type === "driver" ? from.everybody : from.tracks}
          guessed={NONE}
          placeholder={current.type === "driver" ? "Type a driver's name" : "Type a circuit or a country"}
          onGuess={answer}
        />
      ) : (
        <p className="text-sm text-white/80">Time is up.</p>
      )}
      <div className="flex min-h-[2.5rem] items-center justify-between gap-4">
        <p className="min-w-0 break-words text-sm text-[#ff8c98]" role="status">
          {current.wrong.length > 0 &&
            `Not right: ${current.wrong.join(", ")}. ${current.wrongMax - current.wrong.length} ${current.wrongMax - current.wrong.length === 1 ? "try" : "tries"} left.`}
        </p>
        <button type="button" className="min-h-[36px] shrink-0 rounded-lg border border-white/25 px-4 text-sm font-bold text-white transition hover:bg-white/10" onClick={giveUp}>
          Skip
        </button>
      </div>
      {error && <Notice kind="error">{error}</Notice>}
    </div>
  );
}
const NONE = new Set();
const LEAGUE = { NABS: "NABS", F1: "Formula 1" };

// How the question that just ended went.
function Verdict({ round }) {
  return (
    <div role="status">
      <div className="text-sm text-white/75">{round.text}</div>
      <div className="mt-1 flex items-baseline justify-between gap-4">
        <span className={`min-w-0 break-words font-display text-2xl font-extrabold uppercase tracking-tight ${round.points === 100 ? "text-[#ffd24a]" : ""}`}>
          {round.tier || "No answer"}
        </span>
        <span className="shrink-0 font-mono text-2xl font-bold tabular-nums">{round.points}</span>
      </div>
      <div className="mt-1 text-sm text-white/75">
        {round.answer && `You said ${round.answer}. `}
        {round.answer !== round.rarest && `The rarest of ${round.answers} was ${round.rarest}, the most obvious ${round.common}.`}
        {round.answer === round.rarest && `The rarest of all ${round.answers} right answers.`}
      </div>
    </div>
  );
}

function Total({ state, day, last }) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between" role="status">
      <div>
        <div className="text-sm text-white/75">
          Last question: {last.tier || "no answer"}, {last.points}
        </div>
        <div className="font-display text-3xl font-extrabold tabular-nums tracking-tight">{state.score} of 700</div>
        <div className="text-sm text-white/75">
          {state.points} {state.points === 1 ? "point" : "points"} on the leaderboard
        </div>
      </div>
      <CopyButton label="Copy result" onCopy={() => navigator.clipboard.writeText(billionText({ state, day, url: gamesUrl() }))} />
    </div>
  );
}

function Rounds({ rounds }) {
  if (!rounds.length) return null;
  return (
    <ol className="divide-y divide-border">
      {rounds.map((r, i) => (
        <li key={i} className="flex items-start gap-3 py-2.5 text-sm">
          <span className="w-4 shrink-0 text-right font-mono text-xs font-bold leading-5 tabular-nums text-light">{i + 1}</span>
          <span className="min-w-0 flex-1">
            <span className="block break-words text-medium">{r.text}{r.league === "NABS" && " (NABS)"}</span>
            <span className="block break-words font-bold text-dark">
              {r.answer || "No answer"}
              {r.tier && <span className="font-normal text-light"> · {r.tier}</span>}
            </span>
            {r.answer !== r.rarest && <span className="block break-words text-xs text-light">Rarest: {r.rarest}</span>}
          </span>
          <span className={`font-mono font-bold tabular-nums ${r.points === 100 ? "text-ok" : "text-dark"}`}>{r.points}</span>
        </li>
      ))}
    </ol>
  );
}
