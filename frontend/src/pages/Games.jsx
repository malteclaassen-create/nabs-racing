import { useCallback, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ChevronLeft, Flame } from "lucide-react";
import { api } from "../api/client.js";
import { useAuth } from "../hooks/useAuth.js";
import { useSpecificTitle } from "../utils/pageTitle.js";
import { PageHeader, DriverAvatar } from "../components/ui.jsx";
import SlidingTabs from "../components/SlidingTabs.jsx";
import { GAME_LIST, GAME_BY_ID, SignInPrompt, DuelIcon, SCORED } from "../components/games/common.jsx";
import { newPracticeKey } from "../components/games/useGame.js";
import Wordle from "../components/games/Wordle.jsx";
import Trivia from "../components/games/Trivia.jsx";
import GuessTrack from "../components/games/GuessTrack.jsx";
import GuessDriver from "../components/games/GuessDriver.jsx";
import HigherLower from "../components/games/HigherLower.jsx";
import Lights from "../components/games/Lights.jsx";
import Board from "../components/games/Board.jsx";
import Duel from "../components/games/Duel.jsx";
import NotFound from "./NotFound.jsx";
import { rememberGamesAccess, useGamesVisible } from "../hooks/useGamesVisible.js";

// ---------------------------------------------------------------------------
// /games: small games about the league, a new puzzle of each every day
// (the same for everybody, with a board), practice rounds whenever you like,
// and 1v1 duels against another member. The puzzles and the answers live on
// the server (backend lib/games); see components/games for the pieces.
//
//   /games              the games and the duels
//   /games/:game        today's puzzle; ?practice=<token> a practice one
//   /games/duel/:id     one duel
// ---------------------------------------------------------------------------

function useGamesStatus() {
  const [data, setData] = useState(null);
  const load = useCallback(() => {
    api
      .games()
      .then(setData)
      .catch(() => setData({ games: [] }));
  }, []);
  useEffect(load, [load]);
  return [data, load];
}


function todayLine(s) {
  if (!s?.today) return null;
  if (!s.today.done) return "Started";
  return s.today.won || SCORED.has(s.id) ? `Done · ${s.today.score} pts` : "Done · not solved";
}

function GameCard({ g, status, onDuel, canDuel, i }) {
  const line = todayLine(status);
  return (
    <li className="card lift flex flex-col p-4 sm:p-5" style={{ "--i": i }}>
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand/15 text-eyebrow">
          <g.Icon className="h-5 w-5" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-lg font-extrabold uppercase tracking-tight text-dark">{g.title}</h2>
          <p className="mt-0.5 text-sm text-medium">{g.blurb}</p>
        </div>
      </div>
      {(line || status?.stats?.streak > 0) && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 font-mono text-[11px] font-bold uppercase tracking-wider text-light">
          {line && <span className={status.today.done ? "text-ok" : "text-eyebrow"}>{line}</span>}
          {status?.stats?.streak > 0 && (
            <span className="inline-flex items-center gap-1">
              <Flame className="h-3.5 w-3.5 text-warn" /> {status.stats.streak} {status.stats.streak === 1 ? "day" : "days"}
            </span>
          )}
        </div>
      )}
      <div className="mt-auto flex flex-wrap gap-2 pt-4">
        <Link to={`/games/${g.id}`} className="btn-primary">
          {status?.today?.done ? "See today's" : "Play today's"}
        </Link>
        <Link to={`/games/${g.id}?practice=${newPracticeKey().slice(9)}`} className="btn-secondary">
          Practice
        </Link>
        {canDuel && (
          <button type="button" className="btn-secondary gap-1.5" onClick={() => onDuel(g.id)}>
            <DuelIcon className="h-4 w-4" /> Duel
          </button>
        )}
      </div>
    </li>
  );
}

function DuelRow({ d, children }) {
  const g = GAME_BY_ID[d.game];
  return (
    <li className="flex items-center gap-3 py-2.5">
      <DriverAvatar name={d.who?.name} photoUrl={d.who?.avatar} size={32} />
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm font-semibold text-dark">{d.title}</div>
        <div className="font-mono text-[11px] font-bold uppercase tracking-wider text-light">{g?.title}</div>
      </div>
      {children}
    </li>
  );
}

function outcomeOf(d) {
  if (d.status === "open") return "Waiting for an opponent";
  if (!d.result) return "Going on";
  if (d.result === "draw") return "Draw";
  return d.result === d.you ? "Won" : "Lost";
}

function Duels({ lobby, isLoggedIn }) {
  const open = lobby?.open || [];
  const mine = lobby?.mine || [];
  return (
    <section className="mt-8" aria-labelledby="duels-title">
      <div className="mb-3 flex items-center gap-2">
        <DuelIcon className="h-5 w-5 text-eyebrow" />
        <h2 id="duels-title" className="font-display text-xl font-extrabold uppercase tracking-tight text-dark">
          1v1 duels
        </h2>
      </div>
      <p className="mb-4 max-w-2xl text-sm text-medium">
        Challenge another driver to any of the games. You both get the same puzzle and see each other's progress as you go. More points
        wins, and on equal points the quicker one.
      </p>
      {!isLoggedIn && <SignInPrompt title="Sign in with Discord to duel" text="The daily games work without it. Duels and the leaderboard need the login." />}
      <div className="grid gap-4 md:grid-cols-2">
        <div className="card p-4 sm:p-5">
          <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-eyebrow">Open challenges</h3>
          {open.length === 0 ? (
            <p className="mt-2 text-sm text-light">Nobody is waiting right now. Start one with the Duel button on a game.</p>
          ) : (
            <ul className="mt-1 divide-y divide-border">
              {open.map((d) => (
                <DuelRow key={d.id} d={{ ...d, who: d.host, title: d.host?.name }}>
                  <Link to={`/games/duel/${d.id}`} className="btn-primary px-3 py-1.5 text-xs">
                    Take it on
                  </Link>
                </DuelRow>
              ))}
            </ul>
          )}
        </div>
        {isLoggedIn && (
          <div className="card p-4 sm:p-5">
            <h3 className="font-mono text-[11px] font-bold uppercase tracking-wider text-eyebrow">Your duels</h3>
            {mine.length === 0 ? (
              <p className="mt-2 text-sm text-light">None yet.</p>
            ) : (
              <ul className="mt-1 divide-y divide-border">
                {mine.map((d) => {
                  const other = d.you === "host" ? d.guest : d.host;
                  const mineSide = d.you === "host" ? d.host : d.guest;
                  return (
                    <DuelRow key={d.id} d={{ ...d, who: other, title: other ? `vs ${other.name}` : "Open challenge" }}>
                      <Link to={`/games/duel/${d.id}`} className="text-right">
                        <div className="text-xs font-bold text-dark">{outcomeOf(d)}</div>
                        {d.guest && (
                          <div className="font-mono text-[11px] tabular-nums text-light">
                            {mineSide?.score} : {other?.score}
                          </div>
                        )}
                      </Link>
                    </DuelRow>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

function Hub() {
  useSpecificTitle("Games · NABS Racing League");
  const { isLoggedIn } = useAuth();
  const navigate = useNavigate();
  const [status] = useGamesStatus();
  const [lobby, setLobby] = useState(null);
  const [duelError, setDuelError] = useState(null);

  useEffect(() => {
    let live = true;
    const load = () => api.gameDuels().then((d) => live && setLobby(d)).catch(() => {});
    load();
    const t = setInterval(() => document.visibilityState === "visible" && load(), 15000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [isLoggedIn]);

  const startDuel = async (game) => {
    setDuelError(null);
    try {
      const d = await api.createGameDuel(game);
      navigate(`/games/duel/${d.id}`);
    } catch (e) {
      setDuelError(e.message);
    }
  };

  const byId = Object.fromEntries((status?.games || []).map((s) => [s.id, s]));
  return (
    <div className="content-in mx-auto max-w-5xl">
      <PageHeader eyebrow="Daily puzzles" title="Games" subtitle="A new puzzle of each every day, the same for everyone. Play on your own or take on another driver." />
      {duelError && <p className="mb-3 text-sm font-semibold text-bad">{duelError}</p>}
      <ul className="cascade grid gap-4 sm:grid-cols-2">
        {GAME_LIST.map((g, i) => (
          <GameCard key={g.id} i={i} g={g} status={byId[g.id]} onDuel={startDuel} canDuel={isLoggedIn} />
        ))}
      </ul>
      <Duels lobby={lobby} isLoggedIn={isLoggedIn} />
    </div>
  );
}

function Play({ game }) {
  const meta = GAME_BY_ID[game];
  useSpecificTitle(`${meta.title} · NABS Racing League`);
  const [params, setParams] = useSearchParams();
  const { isLoggedIn } = useAuth();
  const practice = params.get("practice");
  const gameKey = practice && /^[a-z0-9]{6,20}$/.test(practice) ? `practice:${practice}` : null;
  const [status] = useGamesStatus();
  const [refresh, setRefresh] = useState(0);
  const mode = gameKey ? "practice" : "today";
  const startedToday = !!(status?.games || []).find((s) => s.id === game)?.today;

  const props = { gameKey, onDone: () => setRefresh((n) => n + 1) };
  // A header of its own rather than the usual PageHeader: on a phone the
  // Wordle grid and its keyboard have to fit on one screen, so the back link
  // and the Today / Practice switch share a row and the blurb is desktop only.
  return (
    <div className="content-in mx-auto max-w-5xl">
      <div className="mb-4 border-b border-border pb-3 sm:mb-6 sm:pb-4">
        <div className="flex items-center justify-between gap-3">
          <Link to="/games" className="inline-flex items-center gap-1 text-sm text-light hover:text-dark">
            <ChevronLeft className="h-4 w-4" /> All games
          </Link>
          <SlidingTabs
            value={mode}
            onChange={(v) => setParams(v === "practice" ? { practice: newPracticeKey().slice(9) } : {})}
            items={[
              { key: "today", label: "Today" },
              { key: "practice", label: "Practice" },
            ]}
            btnClassName="px-3 py-1.5 text-xs sm:px-3.5 sm:py-2 sm:text-sm"
          />
        </div>
        <div className="mt-2 font-mono text-[11px] font-bold uppercase tracking-widest text-eyebrow sm:text-[13px]">
          {mode === "today" ? `Today · ${status?.day || ""}` : "Practice"}
        </div>
        <h1 className="font-display text-2xl font-extrabold uppercase tracking-tight text-dark sm:text-4xl">{meta.title}</h1>
        <p className="mt-2 hidden text-[15px] text-light sm:block">{meta.blurb}</p>
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
        <div key={`${game}-${gameKey || "today"}`}>
          {game === "wordle" && <Wordle {...props} />}
          {game === "trivia" && (status ? <Trivia {...props} autoStart={!gameKey && startedToday} /> : null)}
          {game === "track" && <GuessTrack {...props} />}
          {game === "driver" && <GuessDriver {...props} />}
          {game === "hilo" && <HigherLower {...props} />}
          {game === "lights" && <Lights {...props} />}
          {mode === "practice" && (
            <p className="mt-4 text-center">
              <button type="button" className="btn-secondary" onClick={() => setParams({ practice: newPracticeKey().slice(9) })}>
                Another one
              </button>
            </p>
          )}
        </div>
        <aside className="space-y-4">
          {mode === "today" && !isLoggedIn && <SignInPrompt title="Get on the board" text="Sign in with Discord and your daily score counts." />}
          <Board game={game} refresh={refresh} />
        </aside>
      </div>
    </div>
  );
}

function DuelPage() {
  const { id } = useParams();
  useSpecificTitle("Duel · NABS Racing League");
  return (
    <div className="content-in mx-auto max-w-3xl">
      <Link to="/games" className="mb-3 inline-flex items-center gap-1 text-sm text-light hover:text-dark">
        <ChevronLeft className="h-4 w-4" /> All games
      </Link>
      <Duel id={id} />
    </div>
  );
}

export default function Games() {
  const { game, id } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  // Not public yet (hooks/useGamesVisible.js): the access link or a duel link
  // lets this browser in, before it is asked whether it may see the page.
  useState(() => rememberGamesAccess(location.pathname, location.search));
  const visible = useGamesVisible();
  // The access code has done its job; keep it out of the address bar.
  useEffect(() => {
    const q = new URLSearchParams(location.search);
    if (!q.has("access")) return;
    q.delete("access");
    navigate({ pathname: location.pathname, search: q.toString() ? `?${q}` : "" }, { replace: true });
  }, [location.pathname, location.search, navigate]);
  if (!visible) return <NotFound />;
  if (id) return <DuelPage />;
  if (game && GAME_BY_ID[game]) return <Play game={game} />;
  return <Hub />;
}
