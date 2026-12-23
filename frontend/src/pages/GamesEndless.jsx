import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api/client.js";
import { useApi } from "../hooks/useApi.js";
import { CardBar, DriverAvatar, ErrorBox, Notice, Skeleton } from "../components/ui.jsx";
import { DrawGame, LightsGame } from "./GamesSkill.jsx";
import { Puzzle } from "./GamesChess.jsx";
import BillionGame from "./GamesBillion.jsx";
import GamesTabs from "./GamesTabs.jsx";
import { GuessGame, SignIn } from "./GamesGuess.jsx";
import { withDeadline } from "./gamesPage.mjs";

// ---------------------------------------------------------------------------
// The endless mode of a game (?play=…&view=endless): the daily game's own view,
// round after round (backend services/endlessService.js). Nothing here counts
// for the leaderboard; beside the game stands who went furthest.
// ---------------------------------------------------------------------------

const ROW = { now: "In a row", best: "Your best", top: "Longest runs", unit: "" };
const TEXT = {
  driver: { ...ROW, intro: "One driver after another. How many can you get in a row?", next: "Next driver", quit: true },
  track: { ...ROW, intro: "One circuit after another. How many can you get in a row?", next: "Next circuit", quit: true },
  chess: { ...ROW, intro: "One puzzle after another. How many can you solve in a row?", next: "Next puzzle", quit: true },
  billion: { ...ROW },
  draw: { best: "Your best", top: "Best drawings", unit: "%", intro: "Draw one circuit after another, as many as you like.", next: "Next circuit", swap: "Another circuit" },
  lights: { best: "Your best", top: "Quickest starts", unit: " ms" },
};

export default function EndlessGame({ game, title, guess, data, canPlay }) {
  const t = TEXT[game];
  const loaded = useApi(useCallback(async () => {
    const d = await api.endless(game);
    return { ...d, state: withDeadline(d.state) };
  }, [game]));
  const { reload } = loaded;
  const [round, setRound] = useState(null); // as the last move left it
  const [shown, setShown] = useState(null); // the numbers, once they may be told
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const cur = round || loaded.data;
  const n = useRef(0);
  useEffect(() => {
    if (cur) n.current = cur.n;
  }, [cur]);

  const take = (raw) => {
    const r = { ...raw, state: withDeadline(raw.state) };
    n.current = r.n;
    setRound(r);
    // One in a Nabsillion tells when its car has landed.
    if (game !== "billion") {
      setShown(r);
      if (r.state?.done || game === "lights") reload();
    }
    return r;
  };
  const play = async (move) => take(await api.endlessPlay(game, { n: n.current, ...move }));
  const press = (fn) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const next = press(async () => take(await api.endlessNext(game)));

  const state = cur?.state;
  const numbers = shown || loaded.data;
  const buttons = canPlay && state && t.next && (
    <div className="flex flex-wrap items-center gap-2">
      {state.done ? (
        <button type="button" className="btn-primary h-11 w-full sm:w-auto" disabled={busy} onClick={next}>
          {t.next}
        </button>
      ) : (
        <button type="button" className="btn-secondary border border-border" disabled={busy} onClick={t.quit ? press(() => play({ giveUp: true })) : next}>
          {t.quit ? "Give up" : t.swap}
        </button>
      )}
    </div>
  );

  let body;
  if (!cur) body = loaded.error ? <ErrorBox message={loaded.error} onRetry={reload} /> : <Skeleton className="h-72 w-full rounded-xl" />;
  else if (game === "lights") {
    const calls = {
      start: async () => {
        const run = await api.endlessNext(game);
        n.current = run.n;
        return run;
      },
      finish: async (ms) => (await play({ ms })).state,
    };
    body = <LightsGame state={state} day="endless" canPlay={canPlay} onState={() => {}} calls={calls} />;
  } else if (game === "billion") {
    const calls = {
      next: async () => void take(await api.endlessNext(game)),
      answer: async (id) => void (await play({ id })),
    };
    const landed = () => {
      setShown(cur);
      reload();
    };
    // A new run is a new game: the car, the score and the list start again.
    body = <BillionGame key={cur.run} state={state} day="endless" data={data} canPlay={canPlay} onState={() => {}} onScored={landed} calls={calls} />;
  } else if (!state) {
    body = (
      <>
        <p className="text-sm text-medium">{t.intro}</p>
        {canPlay && (
          <button type="button" className="btn-primary h-11 px-6" disabled={busy} onClick={next}>
            Start
          </button>
        )}
      </>
    );
  } else if (guess) {
    body = <GuessGame key={cur.n} game={game} g={guess} state={state} data={data} day="endless" canPlay={canPlay} onGuess={(id) => play({ id })} after={buttons} />;
  } else {
    body = (
      <>
        {game === "chess" ? (
          <Puzzle key={cur.n} state={state} day="endless" canPlay={canPlay} onState={() => {}} send={async (move) => (await play({ move })).state} />
        ) : (
          <DrawGame key={cur.n} state={state} day="endless" canPlay={canPlay} onState={() => {}} send={async (points) => (await play({ points })).state} />
        )}
        {buttons}
      </>
    );
  }

  return (
    <>
      <div className="min-w-0">
        <section className="card">
          <CardBar title={title} />
          <div className="space-y-5 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
              <GamesTabs game={game} value="endless" />
              {canPlay && numbers && (
                <dl className="flex gap-6">
                  {t.now && <Number label={t.now} value={numbers.streak} />}
                  <Number label={t.best} value={numbers.best == null ? "–" : `${numbers.best}${t.unit}`} />
                </dl>
              )}
            </div>
            {body}
            {error && <Notice kind="error">{error}</Notice>}
            {cur && !canPlay && <SignIn />}
          </div>
        </section>
      </div>
      <section className="card">
        <CardBar title={t.top} />
        {loaded.data?.top.length ? (
          <ol className="divide-y divide-border">
            {loaded.data.top.map((r, i) => (
              <li key={i} className={`flex items-center gap-3 px-5 py-2.5 sm:px-6 ${r.me ? "bg-brand/10" : ""}`}>
                <span className="w-5 shrink-0 text-right font-mono text-sm font-bold tabular-nums text-light">{i + 1}</span>
                <DriverAvatar name={r.name} photoUrl={r.photoUrl} color="#4251a8" size={28} />
                <span className="min-w-0 flex-1 truncate text-sm font-bold text-dark">{r.name}</span>
                <span className="font-mono text-base font-bold tabular-nums text-dark">
                  {r.value}
                  {t.unit}
                </span>
              </li>
            ))}
          </ol>
        ) : (
          loaded.data && <p className="px-5 py-5 text-sm text-light sm:px-6">Nobody is on here yet. The first spot is free.</p>
        )}
        <p className="border-t border-border px-5 py-4 text-xs leading-relaxed text-light sm:px-6">
          Endless is for fun and gives no points on the leaderboard. Today's answers never come up here.
        </p>
      </section>
    </>
  );
}

function Number({ label, value }) {
  return (
    <div>
      <dt className="font-mono text-[10px] font-bold uppercase tracking-wide text-light">{label}</dt>
      <dd className="font-mono text-lg font-bold leading-tight tabular-nums text-dark">{value}</dd>
    </div>
  );
}
