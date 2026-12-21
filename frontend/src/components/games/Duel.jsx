import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../../api/client.js";
import { useAuth } from "../../hooks/useAuth.js";
import { copyText } from "../../utils/copyText.js";
import { DriverAvatar, ErrorBox, Skeleton } from "../ui.jsx";
import { GAME_BY_ID, SignInPrompt, DuelIcon, SCORED } from "./common.jsx";
import Wordle from "./Wordle.jsx";
import Trivia from "./Trivia.jsx";
import GuessTrack from "./GuessTrack.jsx";
import GuessDriver from "./GuessDriver.jsx";
import HigherLower from "./HigherLower.jsx";
import Lights from "./Lights.jsx";

// How often the duel is asked for while something is happening.
const POLL_MS = 1500;

function GameFor({ game, gameKey, onDone }) {
  if (game === "wordle") return <Wordle gameKey={gameKey} onDone={onDone} label="NABS Wordle duel" />;
  if (game === "trivia") return <Trivia gameKey={gameKey} autoStart onDone={onDone} label="NABS Trivia duel" />;
  if (game === "track") return <GuessTrack gameKey={gameKey} onDone={onDone} />;
  if (game === "driver") return <GuessDriver gameKey={gameKey} onDone={onDone} />;
  if (game === "hilo") return <HigherLower gameKey={gameKey} onDone={onDone} label="NABS Higher or lower duel" />;
  if (game === "lights") return <Lights gameKey={gameKey} onDone={onDone} label="NABS Start lights duel" />;
  return null;
}

// One side of the duel, with how far they are.
function Side({ p, label, total, highlight }) {
  if (!p) {
    return (
      <div className="flex flex-1 flex-col items-center gap-2 rounded-xl border-2 border-dashed border-border p-4 text-center">
        <div className="h-12 w-12 rounded-full bg-surface2" />
        <div className="text-sm text-light">Waiting for an opponent</div>
      </div>
    );
  }
  const pct = total ? Math.min(100, (p.moves / total) * 100) : 0;
  return (
    <div className={`flex flex-1 flex-col items-center gap-2 rounded-xl border-2 p-4 text-center ${highlight ? "border-ok/60 bg-ok/10" : "border-border"}`}>
      <DriverAvatar name={p.name} photoUrl={p.avatar} size={48} />
      <div className="min-w-0 max-w-full truncate text-sm font-bold text-dark">
        {p.name}
        {label && <span className="ml-1 font-normal text-light">({label})</span>}
      </div>
      <div className="font-mono text-2xl font-bold tabular-nums text-dark">{p.score}</div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface2" aria-hidden="true">
        <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${p.done ? 100 : pct}%` }} />
      </div>
      <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">
        {p.done ? (p.won && !SCORED.has(p.game) ? "Finished · solved" : "Finished") : p.moves ? `${p.moves} ${MOVE_WORD[p.game] || "moves"}` : "Not started"}
      </div>
    </div>
  );
}

const MOVE_WORD = { wordle: "guesses", trivia: "answered", track: "guesses", driver: "guesses", hilo: "answered", lights: "starts" };
const TOTAL = { wordle: 6, trivia: 10, track: 6, driver: 6, hilo: 20, lights: 5 };

export default function Duel({ id }) {
  const { isLoggedIn } = useAuth();
  const navigate = useNavigate();
  const [duel, setDuel] = useState(null);
  const [error, setError] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [copied, setCopied] = useState(false);
  const [clock, setClock] = useState(Date.now());
  const offset = useRef(0); // server time minus ours

  const load = useCallback(async () => {
    try {
      const d = await api.gameDuel(id);
      offset.current = d.now - Date.now();
      setDuel(d);
      setError(null);
    } catch (e) {
      setError(e);
    }
  }, [id]);

  useEffect(() => {
    setDuel(null);
    load();
  }, [load]);

  // Keep asking while the duel is going; slower once it is decided (a
  // rematch offer can still come in).
  useEffect(() => {
    if (!duel) return;
    const ms = duel.result ? 5000 : POLL_MS;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") load();
    }, ms);
    return () => clearInterval(t);
  }, [duel, load]);

  // The countdown before the start.
  useEffect(() => {
    if (!duel?.startAt) return;
    const t = setInterval(() => setClock(Date.now()), 200);
    return () => clearInterval(t);
  }, [duel?.startAt]);

  const act = async (fn) => {
    setActionError(null);
    try {
      return await fn();
    } catch (e) {
      setActionError(e.message);
      return null;
    }
  };

  if (error) return <ErrorBox message={error.message} onRetry={load} />;
  if (!duel) return <Skeleton className="h-64" />;

  const meta = GAME_BY_ID[duel.game];
  const total = TOTAL[duel.game];
  const host = duel.host && { ...duel.host, game: duel.game };
  const guest = duel.guest && { ...duel.guest, game: duel.game };
  const now = clock + offset.current;
  const countdown = duel.startAt ? Math.ceil((duel.startAt - now) / 1000) : null;
  const started = duel.status === "live" && countdown != null && countdown <= 0;
  const mine = duel.you ? (duel.you === "host" ? host : guest) : null;
  const theirs = duel.you ? (duel.you === "host" ? guest : host) : null;
  const link = `${window.location.origin}/games/duel/${duel.id}`;
  const winnerSide = duel.result && duel.result !== "draw" ? duel.result : null;

  return (
    <div className="space-y-4">
      <div className="card p-4 sm:p-5">
        <div className="flex items-center gap-2 font-mono text-[11px] font-bold uppercase tracking-wider text-eyebrow">
          <DuelIcon className="h-4 w-4" /> 1v1 · {meta?.title}
        </div>
        <div className="mt-3 flex items-stretch gap-3">
          <Side p={host} label={duel.you === "host" ? "you" : null} total={total} highlight={winnerSide === "host"} />
          <div className="flex items-center font-display text-lg font-extrabold uppercase text-faint">vs</div>
          <Side p={guest} label={duel.you === "guest" ? "you" : null} total={total} highlight={winnerSide === "guest"} />
        </div>

        {duel.result && (
          <p className="mt-4 text-center font-display text-xl font-extrabold uppercase tracking-tight text-dark">
            {duel.result === "draw"
              ? "A draw"
              : duel.you
                ? duel.result === duel.you
                  ? "You won the duel"
                  : `${theirs?.name} won the duel`
                : `${(duel.result === "host" ? host : guest).name} won`}
          </p>
        )}
        {duel.result && duel.result !== "draw" && host.score === guest.score && (
          <p className="text-center text-xs text-light">Same points, decided on time</p>
        )}

        {duel.status === "open" && duel.you === "host" && (
          <div className="mt-4 space-y-2">
            <p className="text-sm text-medium">Send this link to the driver you want to play, or wait for somebody to pick it from the list.</p>
            <div className="flex flex-wrap gap-2">
              <input readOnly value={link} className="input min-w-0 flex-1 font-mono text-xs" onFocus={(e) => e.target.select()} />
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  await copyText(link);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                }}
              >
                {copied ? "Copied" : "Copy link"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => act(async () => {
                  await api.cancelGameDuel(duel.id);
                  navigate("/games");
                })}
              >
                Call it off
              </button>
            </div>
          </div>
        )}

        {duel.status === "open" && duel.you !== "host" && (
          <div className="mt-4 text-center">
            {isLoggedIn ? (
              <button type="button" className="btn-primary px-8" onClick={() => act(async () => setDuel(await api.joinGameDuel(duel.id)))}>
                Take it on
              </button>
            ) : (
              <SignInPrompt title={`Sign in to take on ${host.name}`} text="Duels are between league members, so they need the Discord login." />
            )}
          </div>
        )}

        {duel.status === "live" && countdown > 0 && (
          <p className="mt-4 text-center font-display text-4xl font-extrabold tabular-nums text-dark" aria-live="polite">
            {countdown}
          </p>
        )}

        {duel.result && duel.you && (
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {duel.rematchId ? (
              <Link to={`/games/duel/${duel.rematchId}`} className="btn-primary">
                Go to the rematch
              </Link>
            ) : (
              <button
                type="button"
                className="btn-primary"
                onClick={() => act(async () => {
                  const next = await api.rematchGameDuel(duel.id);
                  navigate(`/games/duel/${next.id}`);
                })}
              >
                Rematch
              </button>
            )}
            <Link to="/games" className="btn-secondary">
              Back to the games
            </Link>
          </div>
        )}
        {actionError && <p className="mt-3 text-center text-sm font-semibold text-bad">{actionError}</p>}
      </div>

      {started && duel.you && (
        <>
          {mine?.done && !duel.result && (
            <p className="text-center text-sm text-medium">You're done. Waiting for {theirs?.name} to finish.</p>
          )}
          <GameFor game={duel.game} gameKey={duel.key} onDone={load} />
        </>
      )}
    </div>
  );
}
